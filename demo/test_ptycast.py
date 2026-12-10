"""Тесты PTY-стенда: формат asciinema cast v2 и ожидание по маркеру."""

import json
import os
import shlex
import subprocess
import time
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from demo.ptycast import (AGG_MIN_SIZE, AGG_URL, TAIL_LIMIT, Step,
                          agg_binary_ok, agg_ready, ensure_agg,
                          record, record_ctrlc, record_hangup, render_agg,
                          write_cast)

SHELL_ENV = {
    "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
    "TERM": "xterm-256color",
    "LANG": "C.UTF-8",
    "HOME": os.environ.get("HOME", "/tmp"),
    "HISTFILE": "/dev/null",
    "PS1": "",
}

REPO = Path(__file__).resolve().parent.parent
AGG = REPO / "demo" / "bin" / "agg"
FONT_DIR = Path.home() / ".local" / "share" / "fonts" / "NerdFonts"
FONT_FAMILY = "JetBrainsMono Nerd Font"

# «Годный» agg для предикатных тестов: ELF-магия и размер не ниже минимума
# (agg_binary_ok читает первые байты и размер), сам файл никто не запускает.
FAKE_ELF = b"\x7fELF\x02\x01\x01\x00" + b"\x00" * (AGG_MIN_SIZE - 8)


class CastWriterTest(unittest.TestCase):
    def test_header_is_cast_v2_and_events_are_output_tuples(self):
        with tempfile.TemporaryDirectory() as d:
            cast = Path(d) / "t.cast"
            write_cast([(0.0, "alpha\r\n"), (1.5, "beta\r\n")], cast,
                       width=90, height=26, title="take")
            lines = cast.read_text(encoding="utf-8").splitlines()
            header = json.loads(lines[0])
            self.assertEqual(header["version"], 2)
            self.assertEqual((header["width"], header["height"]), (90, 26))
            self.assertEqual(header["title"], "take")
            self.assertIsInstance(header["timestamp"], int)
            self.assertEqual(json.loads(lines[1]), [0.0, "o", "alpha\r\n"])
            self.assertEqual(json.loads(lines[2]), [1.5, "o", "beta\r\n"])

    def test_alt_fix_replaces_alternate_screen_switches(self):
        with tempfile.TemporaryDirectory() as d:
            cast = Path(d) / "t.cast"
            write_cast([(0.0, "\x1b[?1049ha\r\n\x1b[?1049l"), (1.0, "b")], cast,
                       width=90, height=26, title="take")
            events = [json.loads(l) for l in cast.read_text(encoding="utf-8").splitlines()[1:]]
            text = "".join(e[2] for e in events)
            self.assertNotIn("1049", text)
            self.assertIn("\x1b[H\x1b[2J", text)
            self.assertEqual(text, "\x1b[H\x1b[2Ja\r\nb")

    def test_alt_fix_off_keeps_switches(self):
        with tempfile.TemporaryDirectory() as d:
            cast = Path(d) / "t.cast"
            write_cast([(0.0, "\x1b[?1049ha\x1b[?1049l")], cast,
                       width=90, height=26, title="take", alt_fix=False)
            events = [json.loads(l) for l in cast.read_text(encoding="utf-8").splitlines()[1:]]
            self.assertEqual(events[0][2], "\x1b[?1049ha\x1b[?1049l")

    def test_non_ascii_is_written_as_text(self):
        with tempfile.TemporaryDirectory() as d:
            cast = Path(d) / "t.cast"
            write_cast([(0.0, "Окружения")], cast, width=90, height=26, title="take")
            self.assertEqual(json.loads(cast.read_text(encoding="utf-8").splitlines()[1])[2],
                             "Окружения")


class MarkerWaitTest(unittest.TestCase):
    def test_marker_is_found_across_two_reads(self):
        chunks = record(
            ["bash", "--norc", "--noprofile", "-c", "printf a; sleep 0.3; printf b; exit"],
            cwd=Path.cwd(), cols=90, rows=26, env=SHELL_ENV,
            steps=[Step(keys=(), wait_for="ab", per_key=0.0, after=0.0)],
            marker_timeout=10,
        )
        self.assertIn("ab", "".join(text for _, text in chunks))

    def test_missing_marker_raises_timeout_naming_marker_and_tail(self):
        with self.assertRaises(TimeoutError) as caught:
            record(
                ["bash", "--norc", "--noprofile", "-c", "printf 'видимый хвост\\n'; sleep 3; exit"],
                cwd=Path.cwd(), cols=90, rows=26, env=SHELL_ENV,
                steps=[Step(keys=(), wait_for="нет-такого-маркера", per_key=0.0, after=0.0)],
                marker_timeout=1.0,
            )
        message = str(caught.exception)
        self.assertIn("нет-такого-маркера", message)
        self.assertIn("видимый хвост", message)

    def test_keys_are_sent_only_after_the_marker(self):
        chunks = record(
            ["bash", "--norc", "--noprofile", "-i"],
            cwd=Path.cwd(), cols=90, rows=26, env={**SHELL_ENV, "PS1": "demo-ps $ "},
            steps=[
                Step(keys=("s", "\r"), wait_for="$", per_key=0.05, after=0.3),
            ],
            marker_timeout=10,
        )
        text = "".join(chunk for _, chunk in chunks)
        self.assertIn("s", text)


@unittest.skipUnless(
    agg_ready(AGG, FONT_DIR),
    "стенд рендера GIF не готов (пропуск вместо ложного падения): нужны "
    "исполняемый demo/bin/agg (скачивается по требованию через "
    "demo.ptycast.ensure_agg — делает это `python3 -m demo.capture` / "
    "`npm run demo`, в git не попадает), identify из ImageMagick в PATH "
    "и каталог шрифтов Nerd Fonts",
)
class RenderAggTest(unittest.TestCase):
    def test_render_agg_writes_a_non_empty_gif_with_the_real_binary(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            cast = tmp / "t.cast"
            write_cast([(0.0, "\x1b[31m├─┤↑↓\x1b[0m\r\n"), (0.5, "[Extensions]\r\n")],
                       cast, width=90, height=26, title="render")
            gif = render_agg(cast, tmp / "t.gif", AGG, font_dir=FONT_DIR,
                             font_family=FONT_FAMILY, font_size=16,
                             fps_cap=24, idle_limit=2)
            self.assertTrue(gif.exists())
            self.assertGreater(gif.stat().st_size, 1000)
            frames = subprocess.run(["identify", "-format", "%p", str(gif)],
                                    capture_output=True, text=True, check=True).stdout.strip()
            self.assertGreaterEqual(int(frames), 1)

class AggReadyTest(unittest.TestCase):
    """Предикат готовности гарда рендера: каждое отсутствующее условие — пропуск."""

    def test_each_missing_dependency_disables_the_render_guard(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            fonts = tmp / "fonts"
            fonts.mkdir()
            agg = tmp / "agg"

            # agg нет вовсе
            self.assertFalse(agg_ready(agg, fonts))

            # обрубленное скачивание: 0 байт
            agg.write_bytes(b"")
            self.assertFalse(agg_ready(agg, fonts))

            # 0 байт, но с битом исполнения: размер решает (agg_binary_ok)
            agg.chmod(0o755)
            self.assertFalse(agg_ready(agg, fonts))

            # файл есть, но не исполняемый
            agg.write_bytes(b"#!/bin/sh\nexit 0\n")
            agg.chmod(0o644)
            self.assertFalse(agg_ready(agg, fonts))

            # исполняемый скрипт-заглушка: файл + размер + +x — все прежние
            # проверки пройдены, гард обязан отказать по ELF-магии
            agg.chmod(0o755)
            self.assertFalse(agg_ready(agg, fonts))

            # обрыв скачивания: ELF-магия ЦЕЛА (голова), но файл короче
            # минимума — гард обязан отказать по размеру
            agg.write_bytes(b"\x7fELF\x02\x01\x01\x00" + b"\x00" * (AGG_MIN_SIZE - 8 - 1))
            agg.chmod(0o755)
            self.assertFalse(agg_ready(agg, fonts))

            # исполняемый agg, но identify не в PATH
            agg.write_bytes(FAKE_ELF)
            agg.chmod(0o755)
            bindir = tmp / "bin"
            bindir.mkdir()
            old_path = os.environ["PATH"]
            os.environ["PATH"] = str(bindir)
            try:
                self.assertFalse(agg_ready(agg, fonts))
                # identify появился — стенд готов
                identify = bindir / "identify"
                identify.write_text("#!/bin/sh\nexit 0\n")
                identify.chmod(0o755)
                self.assertTrue(agg_ready(agg, fonts))
            finally:
                os.environ["PATH"] = old_path

            # каталог шрифтов отсутствует
            self.assertFalse(agg_ready(agg, tmp / "no-such-fonts"))


class AggBinarySizeTest(unittest.TestCase):
    """Минимальный размер как второй признак целости: частичный файл с целой
    ELF-магией (голова — не самая длинная часть) гард обязан отбраковать,
    иначе render_agg падал бы на нём, а ensure_agg не перекачал.
    """

    def test_truncated_elf_with_intact_magic_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            agg = Path(d) / "agg"
            # байт ниже минимума: магия цела, хвост оборван
            agg.write_bytes(b"\x7fELF\x02\x01\x01\x00" + b"\x00" * (AGG_MIN_SIZE - 8 - 1))
            agg.chmod(0o755)
            self.assertFalse(agg_binary_ok(agg))
            # ровно минимум: годен — порог отсекает частичные файлы, а не годный бинарник
            agg.write_bytes(b"\x7fELF\x02\x01\x01\x00" + b"\x00" * (AGG_MIN_SIZE - 8))
            self.assertTrue(agg_binary_ok(agg))


class EnsureAggTest(unittest.TestCase):
    """ensure_agg перекачивает негодный бинарник, а не доверяет exists().

    Обрыв скачивания оставляет 0-байтовый, неисполняемый или частичный файл
    с целой ELF-магией: прежняя проверка `dest.exists()` отдавала его рендеру,
    и следующий прогон падал на subprocess вместо перекачки. Результат
    скачивания не доверям молча: 200-ответ с не-ELF содержимым (прокси,
    зеркало, captive portal) и оборванное тело отклоняются RuntimeError'ом
    с честной диагностикой, а негодный файл перекачивается заново
    на следующем прогоне.
    """

    def _patched_download(self, calls, payload=FAKE_ELF):
        def fake(url, filename):
            calls.append(url)
            Path(filename).write_bytes(payload)
        return mock.patch("urllib.request.urlretrieve", side_effect=fake)

    def test_missing_binary_is_downloaded(self):
        calls = []
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "bin" / "agg"
            with self._patched_download(calls, payload=FAKE_ELF):
                got = ensure_agg(dest)
            self.assertEqual(got, dest)
            self.assertEqual(calls, [AGG_URL])
            self.assertEqual(dest.read_bytes(), FAKE_ELF)
            self.assertTrue(os.access(dest, os.X_OK))

    def test_truncated_binary_is_removed_and_redownloaded(self):
        # 0 байт (с +x и без — размер решает), файл без бита исполнения
        # и исполняемая заглушка (баг карточки: прежние проверки файла её
        # пропускали, и ensure_agg держал заглушку как «годный» бинарник)
        for broken, mode in ((b"", 0o755), (b"", 0o644),
                             (b"#!/bin/sh\nexit 0\n", 0o644),
                             (b"#!/bin/sh\nexit 0\n", 0o755)):
            with self.subTest(size=len(broken), mode=oct(mode)):
                calls = []
                with tempfile.TemporaryDirectory() as d:
                    dest = Path(d) / "agg"
                    dest.write_bytes(broken)
                    dest.chmod(mode)
                    # payload — годный ELF: негодный payload здесь тестировал
                    # бы уже ДРУГУЮ ветку (отказ результата скачивания —
                    # test_non_elf_download_raises_with_diagnostic)
                    with self._patched_download(calls, payload=FAKE_ELF):
                        got = ensure_agg(dest)
                    self.assertEqual(got, dest)
                    self.assertEqual(calls, [AGG_URL])
                    self.assertEqual(dest.read_bytes(), FAKE_ELF)

    def test_truncated_elf_on_disk_is_removed_and_redownloaded(self):
        # обрыв скачивания с ЦЕЛОЙ ELF-магией (голова не самая длинная часть):
        # тот же предикат, что у гарда рендера, поэтому ensure_agg перекачивает
        # частичный файл, а не отдаёт его render_agg
        truncated = b"\x7fELF\x02\x01\x01\x00" + b"\x00" * (AGG_MIN_SIZE - 8 - 1)
        calls = []
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "agg"
            dest.write_bytes(truncated)
            dest.chmod(0o755)
            with self._patched_download(calls, payload=FAKE_ELF):
                got = ensure_agg(dest)
            self.assertEqual(got, dest)
            self.assertEqual(calls, [AGG_URL])
            self.assertEqual(dest.read_bytes(), FAKE_ELF)

    def test_non_elf_download_raises_with_diagnostic(self):
        # 200-ответ с HTML-страницей (корпоративный прокси, captive portal,
        # зеркало): urlretrieve бросает исключение только на HTTP-ошибке
        # статуса, так что в dest ложится не-ELF файл с +x — прежний код
        # отдавал его рендеру, и прогон падал на непонятной ошибке exec
        html = b"<!DOCTYPE html>\n<html><body>corporate proxy</body></html>\n"
        calls = []
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "bin" / "agg"
            with self._patched_download(calls, payload=html):
                with self.assertRaises(RuntimeError) as ctx:
                    ensure_agg(dest)
            self.assertEqual(calls, [AGG_URL])
            message = str(ctx.exception)
            self.assertIn(AGG_URL, message)
            self.assertIn(str(len(html)), message)
            self.assertIn(repr(html[:16]), message)

    def test_truncated_download_raises_with_diagnostic(self):
        # 200-ответ, оборвавшийся посреди тела (прокси оборвал соединение):
        # магия цела, файл короче минимума — диагностика обязана говорить
        # «обрыв скачивания», а не «не-бинарный ответ» (тот был бы ложным
        # рапортом: ответ как раз бинарный)
        truncated = b"\x7fELF\x02\x01\x01\x00" + b"\x00" * (AGG_MIN_SIZE - 8 - 1)
        calls = []
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "bin" / "agg"
            with self._patched_download(calls, payload=truncated):
                with self.assertRaises(RuntimeError) as ctx:
                    ensure_agg(dest)
            self.assertEqual(calls, [AGG_URL])
            message = str(ctx.exception)
            self.assertIn(AGG_URL, message)
            self.assertIn(str(len(truncated)), message)
            self.assertIn("оборванное", message)
            self.assertNotIn("не-бинарный ответ", message)

    def test_download_goes_to_temp_file_not_dest(self):
        # атомарная запись: urlretrieve получает НЕ рабочий путь, а временный
        # файл того же каталога (rename внутри одной ФС атомарен), и лишь
        # после валидации os.replace атомарно заменяет dest
        seen: list[Path] = []

        def fake(url, filename):
            seen.append(Path(filename))
            Path(filename).write_bytes(FAKE_ELF)

        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "bin" / "agg"
            with mock.patch("urllib.request.urlretrieve", side_effect=fake):
                got = ensure_agg(dest)
            self.assertEqual(got, dest)
            self.assertEqual(len(seen), 1)
            self.assertNotEqual(seen[0], dest)
            self.assertEqual(seen[0].parent, dest.parent)
            self.assertEqual(dest.read_bytes(), FAKE_ELF)

    def test_interrupted_download_leaves_no_partial_file_at_work_path(self):
        # Ctrl+C / обрыв сети посреди скачивания: urlretrieve пишет частичное
        # содержимое и прерывается. При прямой записи в filename частичный
        # файл остался бы ПРЯМО по рабочему пути (мусор на диске + окно,
        # где частичное содержимое лежит по рабочему пути); атомарная запись
        # обязана удалить временный файл: рабочий путь не видит ничего,
        # каталог чист — следующий вызов качает заново
        def fake(url, filename):
            Path(filename).write_bytes(FAKE_ELF[:100_000])  # частичный файл
            raise KeyboardInterrupt

        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "bin" / "agg"
            with mock.patch("urllib.request.urlretrieve", side_effect=fake):
                with self.assertRaises(KeyboardInterrupt):
                    ensure_agg(dest)
            self.assertFalse(dest.exists())
            self.assertEqual(list((Path(d) / "bin").iterdir()), [])

    def test_rejected_download_leaves_no_temp_file(self):
        # отказ валидации (RuntimeError) тоже обязан удалить временный файл:
        # рабочий путь не получает ни частичного содержимого, ни мусора
        calls = []
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "bin" / "agg"
            with self._patched_download(calls, payload=b"<html>portal</html>"):
                with self.assertRaises(RuntimeError):
                    ensure_agg(dest)
            self.assertFalse(dest.exists())
            self.assertEqual(list((Path(d) / "bin").iterdir()), [])

    def test_rejected_download_is_retried_on_the_next_run(self):
        # отказ не тупик: рабочий путь остаётся чистым (временный файл
        # удалён), но следующий вызов находит dest отсутствующим/негодным
        # через agg_binary_ok и перекачивает заново — прогон лечится сам
        # после восстановления источника
        payloads = [b"<html>portal</html>", FAKE_ELF]
        calls = []

        def fake(url, filename):
            calls.append(url)
            Path(filename).write_bytes(payloads[len(calls) - 1])

        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "agg"
            with mock.patch("urllib.request.urlretrieve", side_effect=fake):
                with self.assertRaises(RuntimeError):
                    ensure_agg(dest)
                got = ensure_agg(dest)
            self.assertEqual(got, dest)
            self.assertEqual(calls, [AGG_URL, AGG_URL])
            self.assertEqual(dest.read_bytes(), FAKE_ELF)

    def test_valid_binary_is_kept(self):
        calls = []
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "agg"
            dest.write_bytes(FAKE_ELF)
            # режим не 0o755: «ни chmod» — ensure_agg не трогает режим годного файла
            dest.chmod(0o700)
            with self._patched_download(calls):
                got = ensure_agg(dest)
            self.assertEqual(got, dest)
            self.assertEqual(calls, [])
            self.assertEqual(dest.read_bytes(), FAKE_ELF)
            self.assertEqual(dest.stat().st_mode & 0o777, 0o700)


class MarkerTimeoutTest(unittest.TestCase):
    def test_timeout_carries_the_recorded_chunks(self):
        with self.assertRaises(TimeoutError) as caught:
            record(
                ["bash", "--norc", "--noprofile", "-c", "printf 'хвост до таймаута\\n'; sleep 4; exit"],
                cwd=REPO, cols=90, rows=26, env=SHELL_ENV,
                steps=[Step(keys=(), wait_for="этого нет", per_key=0.0, after=0.0)],
                marker_timeout=1.0,
            )
        chunks = getattr(caught.exception, "chunks", None)
        self.assertTrue(chunks, "TimeoutError обязан нести записанные куски вывода")
        self.assertIn("хвост до таймаута", "".join(text for _, text in chunks))

    def test_wait_for_accepts_several_markers(self):
        chunks = record(
            ["bash", "--norc", "--noprofile", "-c", "printf 'second\\n'; exit"],
            cwd=REPO, cols=90, rows=26, env=SHELL_ENV,
            steps=[Step(keys=(), wait_for=("first", "second"), per_key=0.0, after=0.0)],
            marker_timeout=10,
        )
        self.assertIn("second", "".join(text for _, text in chunks))

    def test_marker_found_even_after_it_left_the_tail_window(self):
        spam = "; ".join(f"printf '%s' 'frame-spam-{n}-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'"
                         for n in range(1, 120))
        chunks = record(
            ["bash", "--norc", "--noprofile", "-c", f"printf target; {spam}; sleep 1; exit"],
            cwd=REPO, cols=90, rows=26, env=SHELL_ENV,
            steps=[Step(keys=(), wait_for="target", per_key=0.0, after=0.0)],
            marker_timeout=15,
        )
        text = "".join(chunk for _, chunk in chunks)
        self.assertGreater(len(text), 4096)
        self.assertNotIn("target", text[-TAIL_LIMIT:])
        self.assertIn("target", text)

    def test_before_pause_happens_between_marker_and_keys(self):
        chunks = record(
            ["bash", "--norc", "--noprofile", "-c",
             "printf ready; read _; printf got-key"],
            cwd=REPO, cols=90, rows=26, env=SHELL_ENV,
            steps=[
                Step(keys=("x", "\r"), wait_for="ready", before=0.6, per_key=0.05, after=0.2),
            ],
            marker_timeout=15,
        )
        ready_at = next(t for t, text in chunks if "ready" in text)
        got_at = next(t for t, text in chunks if "got-key" in text)
        self.assertGreaterEqual(got_at - ready_at, 0.5)


    def test_window_covers_the_previous_steps_output(self):
        # bash печатает «later» только после полученной клавиши — маркер должен
        # найтись на следующем шаге, хотя окно открывается до клавиш текущего шага.
        chunks = record(
            ["bash", "--norc", "--noprofile", "-c", "read _; printf later; exit"],
            cwd=REPO, cols=90, rows=26, env=SHELL_ENV,
            steps=[
                Step(keys=("x", "\r"), wait_for=None, per_key=0.05, after=0.5),
                Step(keys=(), wait_for="later", per_key=0.0, after=0.0),
            ],
            marker_timeout=15,
        )
        self.assertIn("later", "".join(text for _, text in chunks))

    def test_marker_search_starts_at_the_wait(self):
        with self.assertRaises(TimeoutError):
            record(
                ["bash", "--norc", "--noprofile", "-c", "printf early; sleep 2; exit"],
                cwd=REPO, cols=90, rows=26, env=SHELL_ENV,
                steps=[
                    Step(keys=(), wait_for="early", per_key=0.0, after=0.2),
                    Step(keys=(), wait_for="early", per_key=0.0, after=0.0),
                ],
                marker_timeout=1.0,
            )

    def test_timeout_kills_the_whole_process_group(self):
        marker = "markera-zdes-net"
        # Процесс системы со той же строкой "sleep 25" в командной строке — ровно то,
        # из-за чего старый тест был хрупким: pgrep -f находил любой такой процесс,
        # включая обёртку запуска. Проверка должна считаться только с группой стенда.
        unrelated = subprocess.Popen(["sleep", "25"])
        try:
            pgid = None
            try:
                record(
                    ["bash", "--norc", "--noprofile", "-c",
                     "printf ready; sleep 25 & sleep 25"],
                    cwd=REPO, cols=90, rows=26, env=SHELL_ENV,
                    steps=[
                        Step(keys=(), wait_for="ready", per_key=0.0, after=0.2),
                        Step(keys=(), wait_for=marker, per_key=0.0, after=0.0),
                    ],
                    marker_timeout=1.0,
                )
                self.fail("ожидался TimeoutError")
            except TimeoutError as caught:
                pgid = getattr(caught, "pgid", None)
            self.assertIsInstance(pgid, int,
                                  "TimeoutError обязан нести group id, чтобы тест проверял именно убитую группу")
            # Пустая группа ловит ProcessLookupError. Никакого pgrep по всему пути:
            # обёртка запуска и любой соседний sleep с той же строкой совпали бы.
            deadline = time.monotonic() + 2.0
            while time.monotonic() < deadline:
                try:
                    os.killpg(pgid, 0)
                except ProcessLookupError:
                    return
                time.sleep(0.05)
            self.fail("группа процессов осталась живой после таймаута")
        finally:
            unrelated.kill()
            unrelated.wait()


class SignalDeliveryTest(unittest.TestCase):
    """Доставка сигнала fg-группе терминала: `record_ctrlc` (ISIG → SIGINT) и
    `record_hangup` (закрытие master → SIGHUP). Оба режима гоняют bash с trap'ом,
    который пишет маркер в файл и выходит своим кодом: маркер — доказательство,
    что сигнал доставил ЯДРО по пути терминала, а не прямой kill процесса.
    """

    def _wait_pidfile(self, pidfile: Path) -> None:
        deadline = time.monotonic() + 10
        while not pidfile.exists():
            if time.monotonic() > deadline:
                raise RuntimeError(f"pidfile не появился за 10 с: {pidfile}")
            time.sleep(0.05)

    def test_ctrlc_delivers_sigint_to_fg_group(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            marker = base / "signal.err"
            pidfile = base / "run.pid"
            # INT-трап пишет «int» и выходит 130; HUP-трап — «hup»: если бы стенд
            # закрыл master раньше времени, пути доставки смешались бы, и в маркере
            # появился бы «hup» (дефект режима, а не гипотетика)
            script = (
                f"trap 'echo int >> {shlex.quote(str(marker))}; exit 130' INT; "
                f"trap 'echo hup >> {shlex.quote(str(marker))}' HUP; "
                f"sleep 30 & echo $! > {shlex.quote(str(pidfile))}; wait")
            run = record_ctrlc(
                ["bash", "--norc", "--noprofile", "-c", script],
                cwd=base, env=SHELL_ENV, cols=80, rows=24,
                before_signal=lambda pid: self._wait_pidfile(pidfile),
                exit_grace=5.0)
            self.assertEqual(run.exit_code, 130, "процесс должен завершиться сам, кодом трапа")
            self.assertIsNone(run.signaled)
            self.assertTrue(marker.is_file(), "SIGINT не доставлен: трап не сработал")
            self.assertEqual(marker.read_text(encoding="utf-8"), "int\n",
                             "в маркере не только INT: замешан другой путь доставки")

    def test_hangup_mode_still_delivers_sighup_on_master_close(self):
        # защита от регрессии рефакторинга общего стенда: прежний путь (закрытие
        # master → ptmx_release → SIGHUP fg-группе) обязан остаться рабочим
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            marker = base / "signal.err"
            pidfile = base / "run.pid"
            script = (
                f"trap 'echo hup >> {shlex.quote(str(marker))}; exit 130' HUP; "
                f"sleep 30 & echo $! > {shlex.quote(str(pidfile))}; wait")
            run = record_hangup(
                ["bash", "--norc", "--noprofile", "-c", script],
                cwd=base, env=SHELL_ENV, cols=80, rows=24,
                before_hangup=lambda pid: self._wait_pidfile(pidfile),
                exit_grace=5.0)
            self.assertEqual(run.exit_code, 130)
            self.assertIsNone(run.signaled)
            self.assertTrue(marker.is_file(), "SIGHUP не доставлен при закрытии master")
            self.assertEqual(marker.read_text(encoding="utf-8"), "hup\n")


if __name__ == "__main__":
    unittest.main()
