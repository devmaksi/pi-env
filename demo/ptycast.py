"""PTY-стенд съёмки: реальная сессия в настоящем PTY → asciinema cast v2.

Модуль не знает ни про pi-env, ни про сценарий дубля: он умеет только
запустить программу в PTY, отправлять клавиши по маркерам вывода, записать
поток в формате cast v2 для рендера `agg` и — режимами `record_hangup` /
`record_ctrlc` — привязать управляющий терминал и доставить сигнал fg-группе:
закрытием master-стороны (hangup → SIGHUP) или записью \x03 в master
(ctrlc → ISIG → SIGINT).
"""

from __future__ import annotations

import fcntl
import json
import os
import pty
import select
import signal
import shutil
import struct
import subprocess
import tempfile
import termios
import threading
import time
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

AGG_URL = "https://github.com/asciinema/agg/releases/download/v1.9.0/agg-x86_64-unknown-linux-gnu"

DOWN = "\x1b[B"
UP = "\x1b[A"
ENTER = "\r"
ESC = "\x1b"
TAB = "\t"

TAIL_LIMIT = 4096
ERROR_TAIL_LIMIT = 2000
WAIT_SEARCH_LIMIT = 300_000   # как далеко искать маркер: pi перерисовывает весь кадр
ALT_SCREEN_ON = "\x1b[?1049h"
ALT_SCREEN_OFF = "\x1b[?1049l"
ALT_SCREEN_REPLACEMENT = "\x1b[H\x1b[2J"

Chunk = tuple[float, str]


@dataclass(frozen=True)
class Step:
    """Один шаг сценария: дождаться маркера, потом набрать клавиши.

    `hook` — внешнее файловое действие между нажатиями (после маркера, перед
    клавишами): состояние песочницы, которое процесс не создаёт сам, но которое
    обязан измениться между двумя клавишами (например, chmod 000 на реестр
    между загрузкой списка и нажатием `S`). None — действие не нужно.
    """

    keys: tuple[str, ...]
    wait_for: str | tuple[str, ...] | None = None
    per_key: float = 0.08
    before: float = 0.0   # пауза между найденным маркером и клавишами: время прочитать кадр
    after: float = 0.0
    hook: Callable[[], None] | None = None


@dataclass(frozen=True)
class HangupRun:
    """Итог `record_hangup`/`record_ctrlc`: поток до сигнала и судьба процесса под PTY.

    `exit_code` — код выхода (None — процесс не завершился за отведённое время и
    был снят); `signaled` — сигнал, которым процесс убит ядром (None — завершился
    сам). Процесс, переживший hangup без кода и сигнала, означает, что fg-сигнал
    ядра его не достал — это отдельная проверка сценария, а не ошибка стенда.
    """

    chunks: list[Chunk]
    pid: int
    exit_code: int | None
    signaled: int | None


def _terminate_process_group(proc: subprocess.Popen) -> None:
    """Остановить всю группу процессов: оболочку, pi-env и дочерний pi.

    Оболочка запускается с `start_new_session=True`. Прежний `proc.terminate()`
    убивал только оболочку, и сорванный дубль оставлял висящий `pi-env` без
    терминала (проверено на живом примере: он переживал уничтожение оболочки).
    """

    try:
        pgid = os.getpgid(proc.pid)
    except (ProcessLookupError, PermissionError):
        pgid = None

    if pgid is not None:
        for sig, limit in ((signal.SIGTERM, 0.4), (signal.SIGKILL, 0.3)):
            try:
                os.killpg(pgid, sig)
            except ProcessLookupError:
                break
            deadline = time.monotonic() + limit
            alive = True
            while alive and time.monotonic() < deadline:
                try:
                    os.killpg(pgid, 0)
                except ProcessLookupError:
                    alive = False
                    break
                time.sleep(0.05)
            if not alive:
                break

    try:
        proc.wait(timeout=1)
    except subprocess.TimeoutExpired:
        pass

def _kill_hangup_child(pid: int) -> None:
    """Снять процесс под PTY и его группу (процесс — лидер сессии и группы)."""

    for target in (pid, -pid):
        try:
            os.kill(target, signal.SIGKILL)
        except OSError:
            pass


def _reap_hangup_child(pid: int) -> None:
    """Забрать зомби процесса под PTY (уже снятого или завершившегося)."""

    try:
        os.waitpid(pid, 0)
    except ChildProcessError:
        pass


def _record_session(
    argv: list[str],
    cwd: Path,
    env: dict[str, str],
    cols: int,
    rows: int,
    *,
    stderr_path: Path | None = None,
    before_signal: Callable[[int], None] | None = None,
    drain: float = 0.5,
    exit_grace: float = 10.0,
    ctrlc: bool = False,
) -> HangupRun:
    """Общий стенд `record_hangup`/`record_ctrlc`: argv в PTY с привязкой
    управляющего терминала, наблюдение до сигнала и доставка сигнала ядра в fg-группу.

    Отличие от `record()`: нет ни reader-потока, ни клавиш. Поток, заблокированный
    на os.read(master), держит ссылку на файл, и ptmx_release — то, что доставляет
    SIGHUP при закрытии master, — не срабатывает: сигнал не доходит (проверено
    экспериментом). Поток сливается синхронно ДО сигнала; в режиме hangup после
    закрытия master slave-сторона мертва (записи дают EIO), поэтому вывод после
    него здесь не ловится — сценарий даёт ему отдельное место (`stderr_path`).

    Путь доставки (`ctrlc`):
    * `False` (hangup): master закрывается после drain — ptmx_release доставляет
      SIGHUP fg-группе терминала.
    * `True` (ctrlc): в master записывается \x03 — линейный дисциплин при ISIG
      доставляет SIGINT fg-группе. Master остаётся открытым до выхода процесса:
      преждевременное закрытие добавило бы второй путь (SIGHUP) и смешало бы его
      с SIGINT — режим обязана проверять именно доставку SIGINT.

    Дочерний процесс становится лидером сессии (setsid + TIOCSCTTY + TIOCSPGRP):
    fg-группой терминала является его собственная группа, и ядро доставляет
    сигнал ей — тот же путь доставки, каким сигнал шлётся в настоящем терминале.

    `before_signal(pid)` зовётся после запуска и до доставки сигнала (сценарий
    наблюдает там процесс: pidfile, группы, живость). Исключение из него
    прерывает прогон: процесс снимается, master закрывается, зомби забирается,
    ошибка (с полем `.chunks`) идёт наружу.
    """

    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    if ctrlc:
        # Доставка \x03 — суть режима: ISIG выставляется явно (у нового PTY он и
        # так включён, но полагаться на дефолт ядра — значит прятать дефект в
        # «почему-то сработало»).
        attrs = termios.tcgetattr(slave)
        attrs[3] |= termios.ISIG
        termios.tcsetattr(slave, termios.TCSANOW, attrs)
    started = time.monotonic()
    err_fd = None
    if stderr_path is not None:
        err_fd = os.open(str(stderr_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
    try:
        pid = os.fork()
    except OSError:
        os.close(master)
        os.close(slave)
        if err_fd is not None:
            os.close(err_fd)
        raise
    if pid == 0:
        try:
            os.close(master)
            os.dup2(slave, 0)
            os.dup2(slave, 1)
            if err_fd is not None:
                os.dup2(err_fd, 2)
            os.setsid()
            fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
            # TIOCSPGRP требует упакованный int: голое число даёт EFAULT
            fcntl.ioctl(slave, termios.TIOCSPGRP, struct.pack("i", os.getpgid(0)))
            os.chdir(str(cwd))
            os.execvpe(argv[0], argv, env)
        except OSError as exc:
            try:
                os.write(2, f"PTY-стенд: не удалось запустить: {exc}\n".encode())
            except OSError:
                pass
        os._exit(127)
    os.close(slave)
    if err_fd is not None:
        os.close(err_fd)

    chunks: list[Chunk] = []
    try:
        if before_signal is not None:
            before_signal(pid)
        if ctrlc:
            os.write(master, b"\x03")
        deadline = time.monotonic() + drain
        while time.monotonic() < deadline:
            ready, _, _ = select.select([master], [], [], 0.1)
            if not ready:
                continue
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            if not data:
                break
            chunks.append((time.monotonic() - started,
                           data.decode("utf-8", errors="replace")))
        if not ctrlc:
            # hangup: закрытие master и есть доставка SIGHUP (ptmx_release).
            os.close(master)
    except BaseException as exc:
        _kill_hangup_child(pid)
        try:
            os.close(master)
        except OSError:
            pass
        _reap_hangup_child(pid)
        if not hasattr(exc, "chunks"):
            exc.chunks = list(chunks)
        raise

    deadline = time.monotonic() + exit_grace
    status = (0, 0)
    while time.monotonic() < deadline:
        status = os.waitpid(pid, os.WNOHANG)
        if status != (0, 0):
            break
        time.sleep(0.05)
    if status == (0, 0):
        # Не завершился за отведённое время: снять процесс с группой и забрать зомби.
        _kill_hangup_child(pid)
        _reap_hangup_child(pid)
    if ctrlc:
        # Процесс уже не жив (или снят выше): закрывать master безопасно — раньше
        # было нельзя, закрытие доставило бы SIGHUP и смешало пути доставки.
        try:
            os.close(master)
        except OSError:
            pass
    exit_code: int | None = None
    signaled: int | None = None
    if status != (0, 0):
        if os.WIFEXITED(status[1]):
            exit_code = os.WEXITSTATUS(status[1])
        elif os.WIFSIGNALED(status[1]):
            signaled = os.WTERMSIG(status[1])
    return HangupRun(chunks=chunks, pid=pid, exit_code=exit_code, signaled=signaled)


def record_hangup(
    argv: list[str],
    cwd: Path,
    env: dict[str, str],
    cols: int,
    rows: int,
    *,
    stderr_path: Path | None = None,
    before_hangup: Callable[[int], None] | None = None,
    drain: float = 0.5,
    exit_grace: float = 10.0,
) -> HangupRun:
    """Запустить argv в PTY с привязкой управляющего терминала, закрыть master (hangup).

    Закрытие master-стороны доставляет SIGHUP fg-группе терминала — тот же путь
    доставки, каким ядро шлёт сигнал при закрытии настоящего терминала.
    `before_hangup(pid)` зовётся после запуска и до закрытия master (наблюдение:
    pidfile, группы, живость).
    """

    return _record_session(argv, cwd, env, cols, rows, stderr_path=stderr_path,
                           before_signal=before_hangup, drain=drain,
                           exit_grace=exit_grace, ctrlc=False)


def record_ctrlc(
    argv: list[str],
    cwd: Path,
    env: dict[str, str],
    cols: int,
    rows: int,
    *,
    stderr_path: Path | None = None,
    before_signal: Callable[[int], None] | None = None,
    drain: float = 0.5,
    exit_grace: float = 10.0,
) -> HangupRun:
    """Запустить argv в PTY с привязкой управляющего терминала, доставить SIGINT.

    Сигнал доставляет ядро по ISIG: \x03, записанный в master, превращается в
    SIGINT fg-группы терминала — тот же путь, каким его доставляет Ctrl+C в
    настоящем терминале. Master остаётся открытым до выхода процесса: закрытие
    добавило бы SIGHUP и смешало бы два пути доставки в один.
    `before_signal(pid)` зовётся после запуска и до сигнала (наблюдение:
    pidfile, группы, живость).
    """

    return _record_session(argv, cwd, env, cols, rows, stderr_path=stderr_path,
                           before_signal=before_signal, drain=drain,
                           exit_grace=exit_grace, ctrlc=True)


def record(
    argv: list[str],
    cwd: Path,
    cols: int,
    rows: int,
    env: dict[str, str],
    steps: list[Step],
    *,
    marker_timeout: float = 25.0,
    exit_grace: float = 2.0,
) -> list[Chunk]:
    """Запустить argv в PTY размером cols×rows, отработать steps, вернуть поток вывода.

    Каждый кусок — (секунды от старта, декодированный текст). Маркер ищется по
    накопленному хвосту всего потока, а не по одному куску: ANSI и UTF-8 приходят
    разрезанными.
    """

    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    proc = subprocess.Popen(
        argv, stdin=slave, stdout=slave, stderr=slave,
        close_fds=True, cwd=str(cwd), env=env, start_new_session=True,
    )
    os.close(slave)

    chunks: list[Chunk] = []
    lock = threading.Lock()
    eof = threading.Event()
    started = time.monotonic()

    def reader() -> None:
        try:
            while True:
                data = os.read(master, 65536)
                if not data:
                    break
                with lock:
                    chunks.append((time.monotonic() - started,
                                   data.decode("utf-8", errors="replace")))
        except OSError:
            pass
        finally:
            eof.set()

    thread = threading.Thread(target=reader, daemon=True)
    thread.start()

    def tail(limit: int = TAIL_LIMIT) -> str:
        with lock:
            text = "".join(chunk for _, chunk in chunks)
        return text[-limit:]

    def wait_for(marker: str | tuple[str, ...], start: int) -> None:
        markers = (marker,) if isinstance(marker, str) else tuple(marker)
        deadline = time.monotonic() + marker_timeout
        while time.monotonic() < deadline:
            with lock:
                window = "".join(text for _, text in chunks[start:])
            if len(window) > WAIT_SEARCH_LIMIT:
                window = window[-WAIT_SEARCH_LIMIT:]
            if any(item in window for item in markers):
                return
            time.sleep(0.05)
        error = TimeoutError(
            f"маркер {markers!r} не появился за {marker_timeout} с; "
            f"хвост вывода: {tail(ERROR_TAIL_LIMIT)!r}"
        )
        error.chunks = list(chunks)
        # Группа процессов, которую убил стенд: тест проверяет именно её (killpg),
        # а не pgrep по всей системе — pgrep -f совпал бы с любой командой,
        # чья строка содержит фразу (включая обёртку запуска теста). pgid снимается
        # в момент raise, до kill в finally: процесс ещё жив и является лидером группы.
        try:
            error.pgid = os.getpgid(proc.pid)
        except (ProcessLookupError, PermissionError):
            error.pgid = None
        raise error

    window_start = 0
    try:
        for step in steps:
            if step.wait_for is not None:
                wait_for(step.wait_for, window_start)
            window_start = len(chunks)
            if step.before > 0:
                time.sleep(step.before)
            if step.hook is not None:
                step.hook()
            for key in step.keys:
                if eof.is_set() and proc.poll() is not None:
                    raise RuntimeError(
                        f"процесс завершился до отправки клавиш {key!r}; "
                        f"хвост вывода: {tail(ERROR_TAIL_LIMIT)!r}"
                    )
                try:
                    os.write(master, key.encode())
                except OSError as exc:
                    raise RuntimeError(
                        f"PTY закрылся при отправке {key!r}: {exc}; "
                        f"хвост вывода: {tail(ERROR_TAIL_LIMIT)!r}"
                    ) from exc
                if step.per_key:
                    time.sleep(step.per_key)
            if step.after:
                time.sleep(step.after)
        eof.wait(timeout=exit_grace)
    finally:
        _terminate_process_group(proc)
        try:
            os.close(master)
        except OSError:
            pass
        thread.join(timeout=2)

    return chunks


def write_cast(
    chunks: list[Chunk],
    path: Path,
    *,
    width: int,
    height: int,
    title: str,
    alt_fix: bool = True,
) -> None:
    """Записать поток как asciinema cast v2 (заголовок + события [time, "o", text]).

    alt_fix=True меняет переходы в alt-буфер на «очистить экран и писать в тот же
    экран»: agg рисует терминальный поток, и alt-буфер ему не нужен — картинка та же.
    """

    lines = [json.dumps(
        {"version": 2, "width": width, "height": height,
         "timestamp": int(time.time()), "title": title},
        ensure_ascii=False,
    )]
    for at, text in chunks:
        if alt_fix:
            text = text.replace(ALT_SCREEN_ON, ALT_SCREEN_REPLACEMENT).replace(ALT_SCREEN_OFF, "")
        lines.append(json.dumps([round(at, 6), "o", text], ensure_ascii=False))
    Path(path).write_text("\n".join(lines) + "\n", encoding="utf-8")


# Цель скачивания — linux-gnu бинарник (AGG_URL): настоящий agg всегда ELF.
_AGG_ELF_MAGIC = b"\x7fELF"
_AGG_HEAD_LIMIT = 16   # сколько байт скачанного файла показать в диагностике отказа
# Минимальный размер — второй признак целости: реальный agg v1.9.0 весит
# 15.9 МБ, а обрыв скачивания (Ctrl+C, обрыв сети) оставляет частичный файл
# с ЦЕЛОЙ ELF-магией (голова — не самая длинная часть). Порог порядка 1 МБ
# отсекает любые частичные файлы; цена ложного срабатывания — перекачка
# вместо падения. Публичная константа: тесты строят по ней фикстуры.
AGG_MIN_SIZE = 1_000_000


def agg_binary_ok(agg: Path) -> bool:
    """Годен ли бинарник agg: файл, исполняемый, НАСТОЯЩИЙ бинарник и не частичный.

    Один предикат на два места — гард рендера (`agg_ready`) и перекачку
    (`ensure_agg`): «файл лежит» ≠ «годен». Два признака целости, каждый
    против своего отказа:
    - ELF-магия — содержимое: скрипт-заглушка («#!/bin/sh» с парой десятков
      байт и +x) проходит проверки файла и бита, но не agg; без магии гард
      пропускал её и RenderAggTest падал на render_agg вместо штатного
      skipUnless — ложное падение по состоянию среды.
    - Минимальный размер — целость: обрыв скачивания оставляет частичный
      файл с целой ELF-магией; одна магия его пропускала бы, и render_agg
      падал бы на нём, а ensure_agg не перекачал. Заглушка может быть любой
      длины, поэтому размер по себе содержимое не доказывает — только оба
      признака вместе.
    """
    if not (agg.is_file() and agg.stat().st_size >= AGG_MIN_SIZE
            and os.access(agg, os.X_OK)):
        return False
    try:
        with agg.open("rb") as f:
            return f.read(4) == _AGG_ELF_MAGIC
    except OSError:
        return False


def agg_ready(agg: Path, font_dir: Path) -> bool:
    """Готов ли стенд рендера GIF: исполняемый agg, identify и каталог шрифтов.

    Гард `RenderAggTest` в `demo.test_ptycast`: тест гоняется только при всех
    трёх зависимостях, иначе пропускается вместо ложного падения — обрубленное
    скачивание (0-байтовый, неисполняемый или частичный бинарник с целой
    ELF-магией), скрипт-заглушка вместо бинарника (файл, размер и бит
    исполнения — все прежние проверки пройдены, но это не ELF), отсутствие
    ImageMagick (`identify`) и отсутствие каталога Nerd Fonts — состояние
    окружения, а не изменения в коде.
    """
    return (agg_binary_ok(agg)
            and shutil.which("identify") is not None
            and font_dir.is_dir())


def ensure_agg(dest: Path) -> Path:
    """Скачать готовый бинарник agg, если его нет или он не годен.

    `dest.exists()` доверять нельзя: обрыв скачивания оставляет 0-байтовый
    или неисполняемый файл, и прежняя проверка отдавала его рендеру —
    следующий `npm run demo` падал на subprocess вместо перекачки.
    Негодный файл удаляется и скачивается заново.

    Скачивание атомарное: `urlretrieve` пишет напрямую в filename, и обрыв
    (Ctrl+C, обрыв сети) оставил бы частичный файл ПРЯМО по рабочему пути —
    мусор на диске и окно, где частичное содержимое лежит по рабочему пути.
    Поэтому скачивание идёт во временный файл ТОГО ЖЕ каталога (rename внутри
    одной ФС атомарен), результат проверяется `agg_binary_ok`, и лишь затем
    `os.replace` атомарно заменяет рабочий путь; при ЛЮБОМ отказе —
    KeyboardInterrupt, обрыв сети, отказ валидации — временный файл удаляется,
    и рабочий путь никогда не видит частичное содержимое.

    Результат скачивания тоже не доверям: `urlretrieve` бросает исключение
    только на HTTP-ошибке статуса, и 200-ответ с HTML-страницей (корпоративный
    прокси, captive portal, зеркало) — не-ELF файл; обрыв посреди тела (прокси
    оборвал соединение, сеть) оставляет частичный ELF: магия цела, файл
    короче минимума. Порог AGG_MIN_SIZE нужен и при атомарной записи: такой
    200-ответ «успешен» с точки зрения urlretrieve. После скачивания файл
    перепроверяется `agg_binary_ok`; при отказе — RuntimeError с URL, размером
    и ЧЕСТНОЙ причиной (магия цела и файл мал — «обрыв скачивания», магии нет
    — «не-бинарный ответ») вместо молчаливой выдачи файла в рендер. Отказ
    удаляет временный файл: рабочий путь остаётся чистым, а следующий вызов
    отбракует его состояние `agg_binary_ok` и перекачает заново — прогон
    лечится сам.
    """

    dest = Path(dest)
    if not agg_binary_ok(dest):
        dest.unlink(missing_ok=True)
        dest.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=dest.name + ".", suffix=".part",
                                        dir=dest.parent)
        os.close(fd)
        tmp = Path(tmp_name)
        try:
            urllib.request.urlretrieve(AGG_URL, tmp)
            os.chmod(tmp, 0o755)
            if not agg_binary_ok(tmp):
                data = tmp.read_bytes()
                if len(data) < AGG_MIN_SIZE and data.startswith(_AGG_ELF_MAGIC):
                    # магия цела, файл мал: частичный файл (обрыв посреди тела)
                    reason = (f"ELF-магия цела, но файл короче минимального размера "
                              f"{AGG_MIN_SIZE} байт — оборванное скачивание")
                elif not data.startswith(_AGG_ELF_MAGIC):
                    reason = (f"начало файла {data[:_AGG_HEAD_LIMIT]!r} — не ELF-бинарник; "
                              "вместо бинарника пришёл не-бинарный ответ (прокси, зеркало, "
                              "captive portal)")
                else:
                    # магия цела и размер в норме, а предикат отказал: после
                    # chmod(0o755) остаётся только бит исполнения — noexec-монтирование
                    reason = ("ELF-магия и размер в норме, но файл не исполняемый — "
                              "проверьте монтирование каталога (noexec) и права")
                raise RuntimeError(
                    f"скачивание agg отклонено ({AGG_URL}): получено {len(data)} байт; {reason}"
                )
            os.replace(tmp, dest)
        except BaseException:
            # Ctrl+C, обрыв сети, отказ валидации: рабочий путь никогда
            # не увидит частичное содержимое — временный файл удаляется,
            # исключение уходит наверх без изменений
            tmp.unlink(missing_ok=True)
            raise
    return dest


def render_agg(
    cast: Path,
    out: Path,
    agg: Path,
    *,
    font_dir: Path,
    font_family: str,
    font_size: int,
    fps_cap: int,
    idle_limit: float,
) -> Path:
    """Отрендерить cast в GIF готовым agg (флаги — из `agg --help` 1.9.0)."""

    subprocess.run(
        [str(agg),
         "--font-dir", str(font_dir),
         "--font-family", font_family,
         "--font-size", str(font_size),
         "--fps-cap", str(fps_cap),
         "--idle-time-limit", str(idle_limit),
         str(cast), str(out)],
        check=True,
    )
    return Path(out)
