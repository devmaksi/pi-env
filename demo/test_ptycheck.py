"""Тесты PTY-регрессии (`demo/ptycheck.py`): её проверки на синтетических данных.

Настоящий прогон требует собранного `dist/` и настоящего PTY, поэтому в наборе он не
участвует. Здесь проверяется сам аппарат проверок: он обязан падать на битом кадре,
видеть разницу «хранилище включено / выключено» в дереве песочницы, не расходиться со
словарём `src/locales/ru.json` (маркеры кадра — русские строки интерфейса), непустоту
кадров состояний реестра вкладки «Расширения» (позитив и отрицание подсказки на каждое
состояние, мутации `installRepairs` и «каталог = пустой реестр», нечитаемый файл без прав
(chmod 000 — подсказка про восстановление доступа, root-гард фазы и cleanup режима),
обвязка фаз и файловые состояния `apply_registry_state`), непустоту фаз `repair`/`conflict`/`gap` (каждая связь
после `R`, объявления и порядок `pi remove`/`pi install` после `S`, отрицательная
проверка каталога команд, метки строк списка «⚠ конфликт источников» / «⚠ не в хранилище»
до нажатия S — парно, с мутациями «голый ⚠» и «перестановка меток»), непустоту фазы `registry-repair` (висячая ссылка реестра:
парный кадр после `R` — статус и строка пакета из объявления, без «не читается» и без
рапорта связей; диск — реестр обычный файл с объявлениями, связи целы, pi-команд нет),
не-вакуумность фазы `store-unreadable` (chmod 000 на
каталоге `<store>`: `R` сообщает status.store-unreadable и не пересоздаёт связи,
cleanup возвращает режим, root-гард фазы), фазы `store-unreadable-ext` (то же
состояние читает кадр вкладки «Расширения»: «Реестр хранилища не читается» без
«Хранилище не подключено», свои мутации подсказок и cleanup) и узкого кадра (короткий таб-бар и футер, отсутствие правой
колонки, каждая мутация роняет свой check), не выходить зелёным при списке проверок ниже порога
`MIN_CHECKS` (порог непустоты прогона), не быть вакуумным passing-тесту группы проверок
(каждая группа хуков держит свой счётчик `*_CHECKS`: хук, ставший no-op, роняет свой тест,
а не проходит с пустым списком), не быть вакуумной позитивной проверке привязки клавиш
(`caret_checks`: каждый маркер ловит свою мутацию — снятая привязка Home/End/Delete и
Delete==Backspace), позитивной стороне пагинации (`page_checks`: страница PgDn, прокрутка
окна, зажим конца и страница PgUp — каждая со своей мутацией: снятая привязка, ±1 вместо
страницы, пропавшая прокрутка, круг), стороне pageJump ВНЕ reducerMain (`sub_page_checks`:
суб-экран «Корзина» — привязка в `trashMachine`, а не в `reducerMain`) и подставным `pi`/`npm`
песочницы (установка и удаление правят настоящий `<agent>/settings.json` и дерево `npm/`,
журнал вызовов пишется) и не-вакуумность фазы «hangup» (маркер связан с источником
`scripts/mutate.mjs`, каждая мутация пути hangup роняет ровно свой check, обвязка фаз
и setup-фикстура) и фазы «sigint» (тот же стенд, другой путь доставки: Ctrl+C → ISIG →
SIGINT в fg-группу; маркер привязан к списку сигналов handler'а, каждая мутация пути
роняет ровно свой check, фаза в PHASES и её setup пересоздаёт каталог), непустоту фазы
«compose» (общий состав артефактов: `-`-запись снята, object-форма не перезаписана,
на agents/ Enter молчит, связи целы, pi-команд нет — каждая мутация роняет свою
проверку) и пересборку dist
после сигнала в обеих фазах (предупреждение «пересборка dist не удалась» в stderr и
свежесть mtime — каждая мутация роняет ровно свою проверку).
"""

import argparse
import contextlib
import errno
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import unittest
from pathlib import Path

from demo.ptycast import ALT_SCREEN_OFF, ALT_SCREEN_ON, DOWN, ENTER, ESC, TAB, HangupRun
from demo.ptycheck import (APP_GLYPHS, CARET, COPY_BASE, CJK_CHAR, CJK_EMOJI, CJK_N,
                           CSI_DELETE, CSI_DELETE_TAIL, CSI_END, CSI_HOME,
                           CSI_LEFT, CSI_PAGE_DOWN, CSI_PAGE_UP, CSI_SHIFT_RIGHT, GAP_NEW,
                           GAP_OLD, HANGUP_FIXTURE_TEXT, HANGUP_MARKER, HangupPhaseRun,
                           SIGINT_FIXTURE_TEXT, SIGINT_MARKER,
                           M_ABOUT, M_AGENTS_NOTE, M_AGENTS_ROW, M_CLONE, M_CLONE_NAME, M_CJK_OVERFLOW_CARET, M_CJK_OVERFLOW_EMOJI, M_CJK_TRUNCATED, M_CONFLICT_BUSY,
                           M_CONFLICT_CONFIRM, M_CONFLICT_DONE, M_CONFLICT_IN_STORE,
                           M_CONFLICT_ROW, M_CONFLICT_TITLE, M_CONFLICT_UNPARSED,
                           M_CONFLICT_UNRESOLVED, M_CONFLICT_WILL_INSTALL,
                           M_CONFLICT_WILL_REMOVE, M_GAP_ROW,
                           M_COMP_CONFIRM_HINT, M_COMP_DISABLED_SUFFIX, M_COMP_DONE, M_COMP_HINT,
                           M_COMP_INFO, M_COMP_OBJECT_FORM, M_COMP_ROW, M_COMP_SKIP,
                           M_COMP_SKILL_ROW, M_COMP_TARGET, M_COMP_VIA_ENTRY, M_COMP_WILL,
                           M_CORZINA, M_CORRUPT_REASON, M_DELETE_Z, M_ENABLE_UNPARSED, M_ENABLE_UNREADABLE, M_END_CONTIG, M_EXT, M_FORM_ROW,
                           M_FT01, M_FT11, M_FT21, M_FT30, M_FTUP, M_GAP_BUSY,
                           M_GAP_CONFIRM, M_GAP_DECLARED, M_GAP_DONE, M_GAP_TITLE,
                           M_GAP_WILL_INSTALL, M_GAP_WILL_REMOVE, M_HOME_SPLIT, M_INSTALL_BTN,
                           M_INSTALL_HINT, M_LEFT_MID, M_LIST, M_MANUAL_HINT, M_MCP, M_MODELS_UNREADABLE, M_NAME_INVALID, M_NARROW_ABOUT, M_NARROW_ENVS,
                           M_NARROW_EXT, M_NARROW_FOOT, M_NARROW_PICK, M_NARROW_SETTINGS, M_NARROW_SPACE_HINT,
                           M_NO_ACCESS_STORE, M_NO_INFO_PATH,
                           M_PAGE_FIRST, M_PGD1, M_PGD2, M_PGUP2, M_PKG_ROW,
                           M_REGISTRY_BROKEN, M_REGISTRY_EMPTY, M_REGISTRY_PATH, M_REGISTRY_RESTORED, M_REPAIR_HINT, M_SETTINGS,
                           M_SP1, M_SP2, M_SP3, M_SPUP, M_STORE_CONFIRM, M_STORE_LINKED,
                           M_STORE_NOT_CONNECTED, M_STORE_OFF, M_STORE_ON, M_STORE_REPAIRED,
                           M_STORE_UNREADABLE,
                           M_T01, M_TRASH, M_TYPE_ABC, M_UNREADABLE_HINT, NARROW_COLS,
                           NARROW_MIN_CUPS,
                           NARROW_ROWS, PAGE_ENVS, PGSUB_ENVS, PGSUB_TRASH, PHASES, PHASE_DEPS,
                           PHASE_SETUPS, PI_LOG_NAME, PI_UNPINNED, REPO, REGISTRY_MARKERS,
                           TYPED, ENV_NAME, ENV_PKG, ENABLE_PKG, ENABLE_PKG_NAME,
                           COMP_AGENTS_ITEM, COMP_DISABLED_ENTRY, COMP_ENVS, COMP_OBJECT_FORM,
                           COMP_SKILL_ITEM,
                           PGFORM_TOOLS, ROOT_SENSITIVE_PHASES, UNPARSED_REGISTRY_CONFLICT,
                           UNPARSED_REGISTRY_ENABLE, select_phases,
                           ALL_ROOTS, EXIT_MARK, MAIN_PKG, MIN_CHECKS, apply_phase_setup,
                           apply_registry_state, break_links, caret_checks, cast_pattern_for,
                           conflict_checks,
                           conflict_setup, conflict_unparsable_checks, conflict_unparsable_setup,
                           conflict_unreadable_checks, conflict_unreadable_setup,
                           cjk_checks, cell_width, compose_checks, csi_checks, debug_log_check,
                           enable_unparsable_checks,
                           enable_unparsable_setup, enable_unreadable_checks,
                           enable_unreadable_setup, expect, fingerprint,
                           form_page_checks, gap_checks, gap_setup, hangup_checks, lock_path_for,
                           live_dirs, make_compose_agent, make_compose_root,
                           make_fixture, make_live_fixture,
                           narrow_layout_checks, page_checks, pinned_live_dirs, sigint_checks,
                           phase_dims, phase_skip_reason, proc_dead, proc_state,
                           proc_stat_state, read_json, read_pi_log,
                           registry_frame_checks,
                           registry_loop_checks, registry_loop_setup,
                           registry_path_marker, registry_repair_checks, registry_repair_setup,
                           repair_checks, restore_registry_mode,
                           steps_cjk, steps_compose, steps_conflict, steps_conflict_unparsable, steps_conflict_unreadable,
                           steps_enable_unparsable, steps_enable_unreadable,
                           steps_gap, steps_narrow, steps_of, steps_on, steps_page, steps_pgform,
                           steps_pgsub,
                           steps_registry_repair,
                           steps_repair, steps_store_unreadable, store_linked_checks, store_off_checks,
                           store_unreadable_checks, store_unreadable_ext_checks, stream_checks,
                           sub_page_checks, tab_checks, too_few_checks, try_lock_run, write_json,
                           child_env)

COLS, ROWS = 100, 32
RU = Path(__file__).resolve().parent.parent / "src" / "locales" / "ru.json"

# Ожидаемое число проверок каждой группы — не-вакуумность passing-тестов: хук, ставший
# no-op (или потерявший цикл/проверку при рефакторинге), обязан ронять свой тест, а не
# проходить вакуумно с пустым списком. Сводный порог `MIN_CHECKS` ловит только полный
# обвал аппарата: потеря одной группы (например, `store_off_checks`) оставляет список
# выше порога и не валит ни прогон, ни тесты. Числа сверены с `demo/ptycheck.py`;
# правка хука обязана быть правкой и соответствующего счётчика.
STREAM_CHECKS = 11  # stream_checks: 9 фиксированных + 2 иглы test_good_stream_passes
TAB_CHECKS = 2      # tab_checks: порядок первой встречи вкладок + замыкание цикла
CSI_CHECKS = 1      # csi_checks: одна отрицательная проверка мусора в имени
CARET_CHECKS = 3    # caret_checks: Home, End, Delete
CJK_CHECKS = 7     # cjk_checks: обрезанный участок, 2 отрицания переполнения, одинокий суррогат, границы ×2 моделей, диск
LINKED_CHECKS = 30  # store_linked_checks: 7 корней × 3 связи + состав + модели + корзина + снимки + реестр
OFF_CHECKS = 21     # store_off_checks: 7 корней + 4 содержимых + деревья пакетов + models.json + артефакты
# registry_frame_checks: число проверок на состояние реестра (пара «позитив + отрицание»)
REGISTRY_CHECKS = {"empty": 3, "dangling": 6, "dangling-gone": 6, "dir": 5, "unreadable": 6,
                   "corrupt": 8}
PAGE_CHECKS = 4     # page_checks: страница PgDn, прокрутка окна, зажим конца, страница PgUp
REPAIR_CHECKS = 8   # repair_checks: models.json + 7 корней
REGISTRY_REPAIR_CHECKS = 10  # registry_repair_checks: 5 пар кадра + реестр-файл + объявления + 2 связи + pi-команды
REGISTRY_LOOP_CHECKS = 11    # registry_loop_checks: тот же корпус, что registry_repair_checks (общий _registry_repair_common) + отсутствие хвоста loop-b, подписи — про петлю
STORE_UNREADABLE_CHECKS = 13  # store_unreadable_checks: 4 пары кадра + models.json + 7 корней + режим cleanup
STORE_UNREADABLE_EXT_CHECKS = 7  # store_unreadable_ext_checks: 6 пар кадра вкладки + режим cleanup
CONFLICT_CHECKS = 8 # conflict_checks: 2 пары меток строки списка + объявления двух агентов + состав + реестр + порядок + каталог
GAP_CHECKS = 7      # gap_checks: 2 пары меток строки списка + реестр + объявления не перезаписаны + порядок + каталог
CONFLICT_UNREADABLE_CHECKS = 7  # conflict_unreadable_checks: 2 пары кадра + объявления env/агента + реестр + pi-команды + режим cleanup
ENABLE_UNREADABLE_CHECKS = 6   # enable_unreadable_checks: 2 пары кадра + связь включения + pi-команды + реестр + режим cleanup
CONFLICT_UNPARSED_CHECKS = 6  # conflict_unparsable_checks: 2 пары кадра + объявления env/агента + реестр + pi-команды (cleanup-режима нет: setup прав не снимал)
ENABLE_UNPARSED_CHECKS = 5    # enable_unparsable_checks: 2 пары кадра + связь включения + pi-команды + реестр (cleanup-режима нет: setup прав не снимал)
COMP_CHECKS = 22              # compose_checks: 13 проверок кадра (строка/суб-экран/подтверждение/статус) + 2 окна (якорь+возврат) + 2 негатива окна + c0 + c1 + 2 симлинка + pi-команды
NARROW_CHECKS = 8   # narrow_layout_checks: 4 коротких имени + футер + панели окружений и настроек + отрицание «Путь:»
SUB_PAGE_CHECKS = 5  # sub_page_checks: суб-экран открыт, страница PgDn, PgDn×2, зажим+прокрутка, PgUp
FORM_PAGE_CHECKS = 5  # form_page_checks: пикер открыт, страница PgDn, PgDn×2, зажим+прокрутка, PgUp
HANGUP_CHECKS = 9    # hangup_checks: маркер, выход 130, pgid-разделение, живость до сигнала,
                     # внук мёртв, sh мёртв, fixture восстановлен, пересборка без предупреждения,
                     # dist свежий
SIGINT_CHECKS = 9    # sigint_checks: тот же набор через signal_checks (маркер SIGINT,
                     # триггер Ctrl+C): каждая проверка — своя


def fake_stream(markers=(M_STORE_CONFIRM, M_STORE_ON), cups: int = 30, clears: int = 1,
                cup_seq: str | None = None, exit_mark: bool = True) -> str:
    """Похожий на правду поток: alt-screen, один полный кадр, пачка дифф-патчей, выход."""

    cup = cup_seq or "\x1b[3;1H"
    return (ALT_SCREEN_ON + "\x1b[2J" * clears + "\x1b[H"
            + M_LIST + "│" + "│".join(markers) + "│" + cup * cups + ALT_SCREEN_OFF
            + (EXIT_MARK if exit_mark else ""))


def failures(checks: list[tuple[bool, str]]) -> list[str]:
    return [label for ok, label in checks if not ok]


# Здоровые кадры фаз conflict/gap (до нажатия S) для проверки меток строки списка:
# строка пакета как её рисует extList (имя + «  » + счётчик + метки), у конфликта
# разрыва нет и наоборот. Мутации «голый ⚠» и «перестановка меток» в src/sections.ts
# дают кадры без своей метки / с чужой — каждый обязан ронять свою проверку фазы.
CONFLICT_FRAME = "main-pkg  1 окр. " + M_CONFLICT_ROW
GAP_FRAME = "gap-pkg  ⚠ 0 окр. " + M_GAP_ROW

# Здоровый поток фазы «compose»: порядок маркеров совпадает с порядком реальных кадров —
# заметка agents/ (якорь негативного окна) идёт ДО возврата на строку вкладки (конец
# окна). Мутации моделируются флагами: подсказка/подтверждение на agents/ и неверное
# число жертв (object-форма попала бы в жертвы).


def compose_frames(hint_on_agents: bool = False, confirm_on_agents: bool = False,
                   will_n: int = 1) -> str:
    first = (M_EXT, M_COMP_ROW, M_COMP_INFO, M_COMP_SKILL_ROW, M_COMP_DISABLED_SUFFIX,
             M_COMP_VIA_ENTRY, M_COMP_OBJECT_FORM, M_COMP_HINT)
    agents = [M_AGENTS_ROW, M_AGENTS_NOTE]
    if hint_on_agents:
        agents.append(M_COMP_HINT)
    if confirm_on_agents:
        agents += [M_COMP_TARGET, M_COMP_CONFIRM_HINT]
    third = (M_COMP_ROW, M_COMP_SKILL_ROW, M_COMP_TARGET,
             "Изменят записи " + str(will_n) + " окружений:", M_COMP_CONFIRM_HINT,
             M_COMP_DONE, M_COMP_SKIP)
    return fake_stream(markers=first + tuple(agents) + third)


def rm(path: Path) -> None:
    if path.is_symlink():
        path.unlink()
    elif path.is_dir():
        shutil.rmtree(path)


def link_store(fx: dict[str, Path]) -> None:
    """Состояние после включения: общие корни, симлинки окружения и основного агента."""

    store, env, agent = fx["store"], fx["env"], fx["agent"]
    for name in ALL_ROOTS:
        (store / name).mkdir(parents=True, exist_ok=True)
        rm(env / name)
        (env / name).symlink_to(store / name, target_is_directory=True)
        rm(agent / name)
        (agent / name).symlink_to(store / name, target_is_directory=True)
    # содержимое общего корня как его кладёт pi: npm/node_modules/<имя>, git/<host>/<путь>,
    # а артефакты — файлы (скилл — каталог с SKILL.md)
    (store / "npm" / "node_modules").mkdir(parents=True, exist_ok=True)
    (store / "git" / "github.com" / "acme" / "main-ext").mkdir(parents=True, exist_ok=True)
    (store / "skills" / "sk").mkdir(parents=True, exist_ok=True)
    (store / "skills" / "sk" / "SKILL.md").write_text("# sk\n", encoding="utf-8")
    (store / "extensions" / "tool.ts").write_text("export default {};\n", encoding="utf-8")
    # состав — записи pi относительно каталога агента
    write_json(agent / "settings.json", {**(read_json(agent / "settings.json")),
                                         "extensions": ["-extensions/tool.ts"],
                                         "skills": ["-skills/sk"]})
    (store / "models").mkdir(parents=True, exist_ok=True)
    (store / "models" / "models.json").write_text('{"providers": {}}', encoding="utf-8")
    (env / "models.json").unlink()
    (env / "models.json").symlink_to(store / "models" / "models.json")
    (store / "settings.json").write_text(
        json.dumps({"packages": [ENV_PKG, MAIN_PKG]}), encoding="utf-8")
    (fx["root"] / ".trash" / "files" / "e0--models.json@1").mkdir(parents=True)
    (store / "npm.from-e0.h0000ff-1").mkdir()
    (store / "git.from-e0.h0000ff-1").mkdir()


def unlink_store(fx: dict[str, Path]) -> None:
    """Состояние после выключения: окружение снова со своими копиями, хранилище целое."""

    store, env = fx["store"], fx["env"]
    for name in ALL_ROOTS:
        (env / name).unlink()
        shutil.copytree(store / name, env / name)
    (env / "models.json").unlink()
    (env / "models.json").write_text('{"providers": {}}', encoding="utf-8")


class StreamChecksTest(unittest.TestCase):
    def test_good_stream_passes(self):
        checks: list[tuple[bool, str]] = []
        stream_checks(checks, fake_stream(), COLS, ROWS, (M_STORE_CONFIRM, M_STORE_ON))
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), STREAM_CHECKS)

    def test_cup_outside_frame_fails(self):
        checks: list[tuple[bool, str]] = []
        stream_checks(checks, fake_stream(cup_seq=f"\x1b[{ROWS + 4};1H"), COLS, ROWS,
                      (M_STORE_CONFIRM,))
        self.assertTrue(any("CUP" in f for f in failures(checks)))

    def test_missing_alt_screen_off_fails(self):
        checks: list[tuple[bool, str]] = []
        stream_checks(checks, fake_stream().replace(ALT_SCREEN_OFF, ""), COLS, ROWS,
                      (M_STORE_CONFIRM,))
        self.assertTrue(any("alt-screen" in f for f in failures(checks)))

    def test_full_repaint_every_frame_fails(self):
        """Дифф-отрисовка выключена: каждый репок начинается с очистки экрана."""

        checks: list[tuple[bool, str]] = []
        stream_checks(checks, fake_stream(clears=12, cups=0), COLS, ROWS, (M_STORE_CONFIRM,))
        self.assertEqual(len(failures(checks)), 2)

    def test_absent_marker_fails(self):
        checks: list[tuple[bool, str]] = []
        stream_checks(checks, fake_stream(), COLS, ROWS, (M_STORE_ON, "нет такой строки"))
        self.assertTrue(any("нет такой строки" in f for f in failures(checks)))

    def test_crash_text_fails(self):
        checks: list[tuple[bool, str]] = []
        stream_checks(checks, fake_stream() + "undefined", COLS, ROWS, (M_STORE_CONFIRM,))
        self.assertTrue(any("undefined" in f for f in failures(checks)))

    def test_exit_code_marker_required(self):
        checks: list[tuple[bool, str]] = []
        stream_checks(checks, fake_stream(exit_mark=False), COLS, ROWS, (M_STORE_CONFIRM,))
        self.assertTrue(any("вышел с кодом" in f for f in failures(checks)))


class TabChecksTest(unittest.TestCase):
    def test_ordered_tabs_pass(self):
        checks: list[tuple[bool, str]] = []
        tab_checks(checks, " ".join([M_LIST, M_EXT, M_MCP, M_SETTINGS, M_ABOUT, M_LIST]))
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), TAB_CHECKS)

    def test_reordered_tabs_fail(self):
        checks: list[tuple[bool, str]] = []
        tab_checks(checks, " ".join([M_LIST, M_MCP, M_EXT, M_SETTINGS, M_ABOUT, M_LIST]))
        self.assertEqual(len(failures(checks)), 1)

    def test_unclosed_cycle_fails(self):
        checks: list[tuple[bool, str]] = []
        tab_checks(checks, " ".join([M_LIST, M_EXT, M_MCP, M_SETTINGS, M_ABOUT]))
        self.assertTrue(any("цикл" in f for f in failures(checks)))


class CsiChecksTest(unittest.TestCase):
    """Проверка CSI непустая: кадр с мусором после имени обязан её валить."""

    def test_clean_name_passes(self):
        checks: list[tuple[bool, str]] = []
        csi_checks(checks, f"{M_CLONE} │ {M_CLONE_NAME} │")
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), CSI_CHECKS)

    def test_junk_after_name_fails(self):
        # неразобранная CSI: `Delete` → `~`, `Shift+Right` → `;5C`, `PageUp` → `~`
        checks: list[tuple[bool, str]] = []
        csi_checks(checks, f"{M_CLONE} │ {M_CLONE_NAME}~;5C~ │")
        self.assertEqual(len(failures(checks)), 1)

    def test_split_csi_junk_fails(self):
        # карточка «Одиночная ESC на границе чанка»: без pending-состояния хвост разрезанной
        # на ESC Delete (`[`, `3`, `~`) просочился бы в поле — `[` сразу за именем обязан её валить
        checks: list[tuple[bool, str]] = []
        csi_checks(checks, f"{M_CLONE} │ {M_CLONE_NAME}[3~ │")
        self.assertEqual(len(failures(checks)), 1)

    def test_clone_step_sends_csi_bytes(self):
        # без шага с этими байтами проверка была бы вакуумной
        keys = [k for step in steps_on() for k in step.keys]
        for seq in (CSI_DELETE, CSI_SHIFT_RIGHT, CSI_PAGE_UP):
            self.assertIn(seq, keys, "шаг CSI не набирается в PTY")

    def test_split_esc_step_shape(self):
        # хвост `[3~` обязан идти ОТДЕЛЬНОЙ записью сразу за ESC (иначе шаг не проверял бы
        # pending-состояние, а просто печатал CSI в одном чанке), пауза — короче escape delay,
        # и шаг не может ждать маркер: `delete` кадр не перерисовывает
        split = [s for s in steps_on() if s.keys == (ESC, CSI_DELETE_TAIL)]
        self.assertEqual(len(split), 1, "шаг «ESC + хвост `[3~` двумя записями» не найден")
        self.assertIsNone(split[0].wait_for, "шаг без перерисовки кадра обязан идти без wait_for")
        # 0.030 — escape delay из `src/terminal.ts` (`ESCAPE_TIMEOUT_MS`, 30 мс)
        self.assertLess(split[0].per_key, 0.030, "пауза между записями не короче escape delay")


def caret_frames() -> list[str]:
    """Кадры строки имени копии healthy-прогона (каретка `▌` — как её рисует `sections.ts`)."""

    return [
        f"Имя: {ENV_NAME}-copy{CARET}",       # первый кадр суб-экрана: каретка в конце
        f"Имя: {CARET}{ENV_NAME}-copy",       # Home — каретка в начало значения
        f"Имя: X{CARET}{ENV_NAME}-copy",      # X напечатан в НАЧАЛЕ имени
        f"Имя: X{ENV_NAME}-copy{CARET}",      # End — каретка в конец: имя непрерывно
        f"Имя: X{ENV_NAME}-copya{CARET}",     # «abc» в конец имени
        f"Имя: X{ENV_NAME}-copyab{CARET}",
        f"Имя: X{ENV_NAME}-copyabc{CARET}",
        f"Имя: X{ENV_NAME}-copyab{CARET}c",   # ← — каретка между «b» и «c»
        f"Имя: X{ENV_NAME}-copyab{CARET}",    # Delete стёр «c» ПОСЛЕ каретки
        f"Имя: X{ENV_NAME}-copyabz{CARET}",   # End (no-op) + «z»: итог «…copyabz»
    ]


class CaretChecksTest(unittest.TestCase):
    """Позитивная сторона привязки не вакуумна: каждый маркер ловит свою мутацию.

    Мутации берутся из карточки «Привязать delete/home/end…»: снятая привязка Home
    оставила бы X в конце имени, снятая привязка End — разорванное «X▌e0-copy»,
    снятая привязка Delete — «…copyabcz» после «z», а Delete==Backspace — «…copyacz».
    """

    def test_healthy_stream_passes(self):
        checks: list[tuple[bool, str]] = []
        caret_checks(checks, "│".join(caret_frames()))
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), CARET_CHECKS)

    def test_home_binding_missing_fails(self):
        # без кадров «▌e0-copy» и «X▌e0-copy» (мутация: Home не двигает каретку,
        # X печатается в конец) падает только проверка Home
        frames = caret_frames()
        del frames[1:3]
        checks: list[tuple[bool, str]] = []
        caret_checks(checks, "│".join(frames))
        self.assertEqual(len(failures(checks)), 1)
        self.assertIn("Home", failures(checks)[0])

    def test_end_binding_missing_fails(self):
        # без кадра «Xe0-copy▌» (мутация: End не двигает каретку, имя осталось разорванным)
        frames = caret_frames()
        del frames[3]
        checks: list[tuple[bool, str]] = []
        caret_checks(checks, "│".join(frames))
        self.assertEqual(len(failures(checks)), 1)
        self.assertTrue(any("End" in f for f in failures(checks)))

    def test_delete_unbound_mutation_fails(self):
        # привязка Delete снята: «z» встал за «c» конца «…abc» — «copyabcz» не содержит маркер
        frames = caret_frames()
        frames[-1] = f"Имя: X{ENV_NAME}-copyabcz{CARET}"
        checks: list[tuple[bool, str]] = []
        caret_checks(checks, "│".join(frames))
        self.assertEqual(len(failures(checks)), 1)
        self.assertTrue(any("Delete" in f for f in failures(checks)))

    def test_backspace_mutation_fails(self):
        # Delete==Backspace: стёрт «b» ДО каретки — «copyacz» не содержит маркер
        frames = caret_frames()
        frames[-1] = f"Имя: X{ENV_NAME}-copyacz{CARET}"
        checks: list[tuple[bool, str]] = []
        caret_checks(checks, "│".join(frames))
        self.assertEqual(len(failures(checks)), 1)
        self.assertTrue(any("Delete" in f for f in failures(checks)))

    def test_steps_send_named_keys(self):
        # без шагов с этими байтами проверка была бы вакуумной (как `test_clone_step_sends_csi_bytes`)
        keys = [k for step in steps_on() for k in step.keys]
        for seq in (CSI_HOME, CSI_END, CSI_LEFT, CSI_DELETE):
            self.assertIn(seq, keys, "шаг с именованной клавишей привязки не набирается в PTY")
        for ch in ("X", "a", "b", "c", "z"):
            self.assertIn(ch, keys)

    def test_session_two_step_order_and_gates(self):
        # порядок шагов второй сессии и её wait_for-гейты: сценарий «Home+X → End → abc →
        # ←+Delete → End+z → Esc» обязан идти в этом порядке, а гейты обязаны ждать кадры
        # ПРЕДЫДУЩЕГО шага (иначе шаг ждал бы перерисовки, которой ещё не было)
        steps = steps_on()

        def only(keys: tuple[str, ...]):
            hits = [s for s in steps if s.keys == keys]
            self.assertEqual(len(hits), 1, f"шаг {keys!r} не найден или неоднозначен")
            return hits[0]

        home = only((CSI_HOME, "X"))
        end = only((CSI_END,))
        abc = only(("a", "b", "c"))
        dele = only((CSI_LEFT, CSI_DELETE))
        zed = only((CSI_END, "z"))
        ordered = [home, end, abc, dele, zed]
        positions = [steps.index(s) for s in ordered]
        self.assertEqual(positions, sorted(positions), "шаги второй сессии перепутаны")
        self.assertIsNone(home.wait_for, "шаг Home+X не может ждать свой же кадр")
        self.assertEqual(end.wait_for, M_HOME_SPLIT)
        self.assertEqual(abc.wait_for, M_END_CONTIG)
        self.assertEqual(dele.wait_for, M_TYPE_ABC)
        self.assertEqual(zed.wait_for, M_LEFT_MID)

    def test_caret_glyph_is_the_one_sections_draws(self):
        sections = (Path(__file__).resolve().parent.parent / "src" / "sections.ts").read_text(
            encoding="utf-8")
        self.assertIn(f"'{CARET}'", sections,
                      "глиф каретки маркеров не совпадает с тем, что рисует `sections.ts`")


def cjk_name_row() -> str:
    """Строка имени healthy-кадра фазы «cjk»: префикс курсора, подпись формы из словаря,
    дефолтное имя и 环×17 — 48 клеток левой колонки (эмодзи и каретка не влезают перед
    границей: 48+2 > leftWidth = 49)."""

    ru = json.loads(RU.read_text(encoding="utf-8"))
    return "> " + ru["form.name"] + COPY_BASE + CJK_CHAR * CJK_N


def cjk_frames() -> str:
    """Кадр healthy-прогона фазы «cjk»: обрезанный участок имени, границы на своих
    колонках, отказ валидации, выход.

    Границы нарисованы CUP-ом (так приложение печатает строку с широкими пользовательскими
    символами — резерв `cupBorder`), поэтому трекер блуждающих границ обязан их принять.
    Без CUP-резерва (мутация «EAW-ветка wideCount → WIDE_CHARS-only») средняя граница
    строки имени ушла бы со своей колонки — их ловит `test_stray_border_mutation_fails`.
    В потоке нет эмодзи/каретки за участком (обрезка их отрезала) и нет U+FFFD.
    """

    ru = json.loads(RU.read_text(encoding="utf-8"))
    rows = [
        (3, "Окружения  Расширения  MCP  Настройки  О программе"),
        (4, M_CLONE),
        (5, "Из: " + ENV_NAME),
        (6, cjk_name_row()),
        (7, "⚠ " + M_NAME_INVALID),
        (8, ""),
        (9, M_LIST),
        (10, ""),
    ]
    parts = [ALT_SCREEN_ON, "\x1b[2J", "\x1b[H"]
    for row_no, content in rows:
        parts.append(f"\x1b[{row_no};1H│{content}\x1b[{row_no};51H│Модель: p1/m1"
                     f"\x1b[{row_no};100H│")
    parts.append(ALT_SCREEN_OFF)
    parts.append(EXIT_MARK)
    return "".join(parts)


class CjkChecksTest(unittest.TestCase):
    """Не-вакуумность фазы «cjk»: каждая мутация — свой вердикт кадра или диска.

    Мутации — из карточки «Кадр не знает ширину пользовательских символов» и её
    follow-up: «вернуть обрезку по кодовым блокам» (строка не режется — за участком
    видны эмодзи/каретка), «EAW-ветка wideCount → WIDE_CHARS-only» (потерян CUP-резерв —
    граница уходит со своей колонки в обеих моделях клеток), «обрезка режет пару
    суррогатов» (U+FFFD в потоке), «Enter/copирование не проверило имя» (копия на диске).
    """

    def _fx_root(self, tmp: Path) -> dict[str, Path]:
        root = tmp / "root"
        root.mkdir(parents=True, exist_ok=True)
        return {"root": root}

    def test_healthy_stream_passes(self):
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            cjk_checks(checks, cjk_frames(), self._fx_root(Path(d)), COLS)
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), CJK_CHECKS)

    def test_truncated_marker_missing_fails(self):
        # ввод не дошёл до поля (или обрезки нет вовсе): непрерывного участка в потоке нет
        text = cjk_frames().replace(cjk_name_row(), cjk_name_row().replace(CJK_CHAR * CJK_N, ""))
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            cjk_checks(checks, text, self._fx_root(Path(d)), COLS)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("дошли до поля имени копии", failures(checks)[0])

    def test_emoji_overflow_mutation_fails(self):
        # мутация «вернуть обрезку по кодовым блокам» (34 единицы < 49 — строка не режется):
        # эмодзи становится видимым за непрерывным участком
        text = cjk_frames().replace(cjk_name_row(), cjk_name_row() + CJK_EMOJI)
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            cjk_checks(checks, text, self._fx_root(Path(d)), COLS)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("эмодзи (символ вне BMP) не виден", failures(checks)[0])

    def test_caret_overflow_mutation_fails(self):
        # мутация «каретка не отрезана» (charWidth недомеряет широкий глиф перед границей):
        # каретка становится видимой за непрерывным участком
        text = cjk_frames().replace(cjk_name_row(), cjk_name_row() + CARET)
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            cjk_checks(checks, text, self._fx_root(Path(d)), COLS)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("обрезка отрезала каретку", failures(checks)[0])

    def test_lone_surrogate_fails(self):
        # мутация «обрезка режет пару суррогатов»: в потоке появляется U+FFFD
        text = cjk_frames().replace(cjk_name_row(), cjk_name_row() + "\ufffd")
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            cjk_checks(checks, text, self._fx_root(Path(d)), COLS)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("одинокого суррогата", failures(checks)[0])

    def test_stray_border_mutation_fails(self):
        # мутация «EAW-ветка wideCount → WIDE_CHARS-only»: на строке имени широкие только
        # пользовательские символы (каранет отрезан) — резерв теряется, средняя граница
        # печатается inline и уходит со своей колонки: 48 клеток → колонка 50 в 2-клеточной
        # модели, 31 символ → колонка 33 в 1-клеточной. Падут обе проверки границ.
        text = cjk_frames().replace("\x1b[6;51H", "")
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            cjk_checks(checks, text, self._fx_root(Path(d)), COLS)
            failed = failures(checks)
            self.assertEqual(len(failed), 2)
            self.assertTrue(all("границы кадра стоят" in f for f in failed))

    def test_copy_created_fails(self):
        # Enter с невалидным именем создал копию (мутация валидации/клонирования)
        with tempfile.TemporaryDirectory() as d:
            fx = self._fx_root(Path(d))
            (Path(d) / "root" / (COPY_BASE + CJK_CHAR)).mkdir()
            checks: list[tuple[bool, str]] = []
            cjk_checks(checks, cjk_frames(), fx, COLS)
            self.assertEqual(len(failures(checks)), 1)
            self.assertTrue(failures(checks)[0].startswith("Enter с невалидным именем"))

    def test_steps_send_cjk_keys(self):
        # без шагов с этими клавишами проверка была бы вакуумной: 环×17 и 😀 обязаны
        #печататься в PTY, а выходной шаг обязан ждать EXIT_MARK без своих клавиш
        steps = steps_cjk()
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(sum(1 for k in keys if k == CJK_CHAR), CJK_N)
        self.assertIn(CJK_EMOJI, keys)
        self.assertIn("C", keys)
        self.assertIn(ENTER, keys)
        self.assertEqual(sum(1 for k in keys if k == ESC), 2)
        typing = next(s for s in steps if CJK_CHAR in s.keys)
        self.assertEqual(typing.wait_for, M_CLONE, "набор обязан уходить из кадра суб-экрана")
        self.assertEqual(steps[-1].keys, ())
        self.assertEqual(steps[-1].wait_for, EXIT_MARK)
        for step in steps:
            if step.wait_for == EXIT_MARK:
                self.assertEqual(step.keys, (), "шаг ожидания выхода не имеет права печатать")

    def test_truncation_geometry(self):
        # Геометрия сценария закреплена: правка CJK_N, размеров кадра, словаря или
        # `MAX_NAME` обязана быть правкой и этого теста — иначе фаза ищет участок,
        # которого в кадре нет, или мутация его не режет
        ru = json.loads(RU.read_text(encoding="utf-8"))
        left_width = (COLS - 2) // 2
        prefix = "> " + ru["form.name"] + COPY_BASE
        # все символы префикса узкие в обеих моделях (иначе арифметика клеток не сходится)
        self.assertEqual(sum(cell_width(ch, True) for ch in prefix), len(prefix))
        self.assertEqual(len(prefix) + 2 * CJK_N, left_width - 1)   # 48 = 49 - 1: участок виден
        self.assertGreater(len(prefix) + 2 * CJK_N + 2, left_width)  # эмодзи не влезает
        self.assertLess(len(prefix) + CJK_N + 2 + 1, left_width)     # мутация не режет: 34 < 49
        self.assertEqual(unicodedata.east_asian_width(CJK_CHAR), "W")
        self.assertGreater(ord(CJK_EMOJI), 0xFFFF)
        form_src = (REPO / "src" / "state-form.ts").read_text(encoding="utf-8")
        max_name = int(re.search(r"MAX_NAME = (\d+)", form_src).group(1))
        self.assertLessEqual(len(COPY_BASE) + CJK_N + 1, max_name)  # 25 ≤ 40: лимит не мешает

    def test_app_glyphs_match_render_wide_chars(self):
        # APP_GLYPHS — дубль `WIDE_CHARS` из `src/render.ts` (прогон не читает TS):
        # новый глиф приложения обязан попасть в обе стороны, иначе трекер меряет его
        # клетку неверно и границы «блуждают» ложно (или молча проходят)
        render_src = (REPO / "src" / "render.ts").read_text(encoding="utf-8")
        m = re.search(r"WIDE_CHARS = new Set\(\[(.*?)\]\)", render_src, re.S)
        self.assertIsNotNone(m, "WIDE_CHARS не найден в src/render.ts")
        glyphs = set(re.findall(r"'(.)'", m.group(1)))
        self.assertEqual(glyphs, set(APP_GLYPHS))

    def test_phase_registered(self):
        # фаза в PHASES с иглами и шаг через steps_of: иначе проверка живёт только в тестах
        names = [name for name, _, _ in PHASES]
        self.assertIn("cjk", names)
        needles = {name: ns for name, _, ns in PHASES}
        for marker in (M_CLONE, M_CJK_TRUNCATED, M_NAME_INVALID):
            self.assertIn(marker, needles["cjk"])
        self.assertEqual(steps_of("cjk"), steps_cjk())


class PageChecksTest(unittest.TestCase):
    """Позитивная сторона PgUp/PgDn не вакуумна: каждый маркер ловит свою мутацию.

    Мутации фазы «пагинация»: снятая ветка pageup/pagedown в `reducerMain` (клавиши шага
    не перерисовывают кадр), ±PAGE_SIZE→±1 (выделенная строка — другое имя), scrollTop→0
    («Создать» и «> Корзина (0)» не попадают в кадр) и переход по кругу вместо зажима конца.
    """

    CHECKED = (M_PGD1, M_LIST, M_CORZINA, M_PGUP2)

    @staticmethod
    def stream(*markers: str):
        return "│".join(markers)

    def test_healthy_stream_passes(self):
        checks: list[tuple[bool, str]] = []
        page_checks(checks, self.stream(M_PAGE_FIRST, *self.CHECKED))
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), PAGE_CHECKS)

    def test_each_marker_missing_fails_own_check(self):
        # снятие каждого маркера роняет РОВНО свой check: остальные три в потоке есть
        for gone in self.CHECKED:
            checks: list[tuple[bool, str]] = []
            page_checks(checks,
                        self.stream(M_PAGE_FIRST, *[m for m in self.CHECKED if m != gone]))
            self.assertEqual(len(failures(checks)), 1,
                             f"пропажа «{gone}» обязана ронять один check")

    def test_unbound_page_keys_mutation_fails(self):
        # ветка pageup/pagedown снята: клавиши шага не перерисовывают кадр — в потоке
        # только первый кадр (окно [0..27]: без «Создать», без «> Корзина (0)», без страниц)
        checks: list[tuple[bool, str]] = []
        page_checks(checks, self.stream(M_PAGE_FIRST))
        self.assertEqual(len(failures(checks)), 4)

    def test_page_size_one_mutation_fails(self):
        # ±PAGE_SIZE→±1: PgDn×3 дал курсор 3 («> p03»), PgUp×2 — 1 («> p01»): маркеров
        # страницы и прокрутки в потоке нет
        checks: list[tuple[bool, str]] = []
        page_checks(checks, self.stream(M_PAGE_FIRST, "> p03", "> p01"))
        self.assertEqual(len(failures(checks)), 4)

    def test_scroll_broken_mutation_fails(self):
        # scrollTop→0: PgDn/PgUp работают («> p10», «> p09» есть), но окно не прокручивается —
        # «Создать» (строка 29) и «> Корзина (0)» (строка 30) в кадр не попадают
        checks: list[tuple[bool, str]] = []
        page_checks(checks, self.stream(M_PAGE_FIRST, M_PGD1, M_PGUP2))
        self.assertEqual(len(failures(checks)), 2)
        self.assertTrue(all(("прокрут" in f or "Корзина" in f) for f in failures(checks)))

    def test_wrap_mutation_fails(self):
        # переход по кругу вместо зажима: PgDn×3 с конца вернул бы курсор в начало —
        # «Создать», «> Корзина (0)» и «> p09» пропали бы (курсор так и не доехал до конца)
        checks: list[tuple[bool, str]] = []
        page_checks(checks, self.stream(M_PAGE_FIRST, M_PGD1, M_PGD2))
        self.assertEqual(len(failures(checks)), 3)

    def test_page_list_geometry(self):
        # список фазы обязан быть длиннее кадра: иначе прокрутки нет и проверка вакуумна;
        # «Создать» обязана быть ЗА окном первого кадра, иначе её появление не доказывает прокрутку
        rows = 1 + PAGE_ENVS + 3          # основной + p01..p27 + сепаратор + «Создать» + «Корзина»
        content = ROWS - 4                # CHROME_ROWS = 4 (src/render.ts)
        self.assertGreater(rows, content)
        self.assertGreater(1 + PAGE_ENVS + 1, content - 1)   # индекс «Создать» > последнего окна

    def test_page_steps_send_page_keys(self):
        # без шагов с этими байтами проверка фазы «пагинация» была бы вакуумной
        keys = [k for step in steps_page() for k in step.keys]
        self.assertGreaterEqual(keys.count(CSI_PAGE_DOWN), 3)
        self.assertGreaterEqual(keys.count(CSI_PAGE_UP), 2)

    def test_page_step_order_and_gates(self):
        # гейт шага читается ДО его клавиш: PgDn×1 уходит из первого кадра (diff не
        # вернёт «p27» — wait_for=None), PgDn×2 из «> p10», PgDn×3 из «> p20», PgUp×2
        # из «> Корзина (0)» (29→19→9), Esc из «> p09» → выход
        steps = steps_page()
        self.assertEqual([s.wait_for for s in steps],
                         [M_PAGE_FIRST, None, M_PGD1, M_PGD2, M_CORZINA, M_PGUP2, EXIT_MARK])
        self.assertEqual([s.keys for s in steps],
                         [(), (CSI_PAGE_DOWN,), (CSI_PAGE_DOWN,), (CSI_PAGE_DOWN,),
                          (CSI_PAGE_UP, CSI_PAGE_UP), (ESC,), ()])


class RepairChecksTest(unittest.TestCase):
    """Фаза `repair` не вакуумна: битые связи обязаны ронять все проверки, починенные — проходить."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)
        return fx

    def test_repaired_state_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks: list[tuple[bool, str]] = []
            repair_checks(checks, fx)
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REPAIR_CHECKS)

    def test_broken_state_fails_every_check(self):
        # мутация «R ничего не сделал»: setup фазы оставил висячие симлинки —
        # каждая связь (models.json и все 7 корней) обязана упасть
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            break_links(fx)
            checks: list[tuple[bool, str]] = []
            repair_checks(checks, fx)
            self.assertEqual(len(failures(checks)), REPAIR_CHECKS)

    def test_partial_repair_fails(self):
        # мутация «починены только корни, models.json остался битым» — падает одна проверка
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            break_links(fx)
            store, env = fx["store"], fx["env"]
            for name in ALL_ROOTS:
                (env / name).unlink()
                (env / name).symlink_to(store / name, target_is_directory=True)
            checks: list[tuple[bool, str]] = []
            repair_checks(checks, fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("models.json", failures(checks)[0])

    def test_break_links_makes_dangling(self):
        # состояние до R: каждый путь — симлинк в никуда (связь «broken» по `linkStateTo`)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            break_links(fx)
            for name in (*ALL_ROOTS, "models.json"):
                path = fx["env"] / name
                self.assertTrue(path.is_symlink(), f"{name} не симлинк")
                self.assertFalse(path.exists(), f"{name} не битый")

    def test_repair_steps_send_r_and_down(self):
        # без клавиш «R» и «↓» фаза была бы вакуумной: гейты и порядок шагов
        steps = steps_repair()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, None, M_STORE_REPAIRED, None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertIn("R", keys)
        self.assertIn(DOWN, keys)
        r_step = next(s for s in steps if "R" in s.keys)
        down_step = next(s for s in steps if DOWN in s.keys)
        self.assertLess(steps.index(down_step), steps.index(r_step),
                        "курсор обязан встать на окружение до R")


class RegistryRepairChecksTest(unittest.TestCase):
    """Фаза `registry-repair` не вакуумна: непочинённое состояние роняет пару кадра
    и диск, ложный рапорт связей роняет негатив, смоделированная починка проходит."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)  # состояние после «on»: корни связаны с хранилищем
        return fx

    def repaired_disk(self, fx: dict[str, Path], packages: list[str] | None = None) -> None:
        """Смоделированный итог `R` на диске: ссылка снята, реестр — обычный файл.

        `packages` — что дописал `mergeStoreRegistry` (None — реестр не создан:
        мутация «ссылку сняли, а объявления не дописали»).
        """

        registry_repair_setup(fx)
        reg = fx["store"] / "settings.json"
        reg.unlink()
        if packages is not None:
            write_json(reg, {"packages": packages})

    def healthy_text(self) -> str:
        """Кадр после `R`: статус починки, заголовок вкладки, строка пакета из объявления."""

        return fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW))

    def test_repaired_state_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            checks: list[tuple[bool, str]] = []
            registry_repair_checks(checks, self.healthy_text(), fx)
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_REPAIR_CHECKS)

    def test_unrepaired_state_fails(self):
        # мутация «R ничего не сделал»: статуса нет, кадр всё ещё говорит «не читается»
        # и советует R, на диске — висячая ссылка без объявлений
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            registry_repair_setup(fx)
            text = fake_stream(markers=(M_EXT, M_REGISTRY_BROKEN, M_REPAIR_HINT))
            checks: list[tuple[bool, str]] = []
            registry_repair_checks(checks, text, fx)
            failed = failures(checks)
            self.assertEqual(len(failed), 6)
            self.assertTrue(any("восстановлен" in f for f in failed))
            self.assertTrue(any("строка пакета" in f for f in failed))
            self.assertTrue(any("не читается" in f for f in failed))
            self.assertTrue(any("подсказка про R" in f for f in failed))
            self.assertTrue(any("обычный файл" in f for f in failed))
            self.assertTrue(any("дописан" in f for f in failed))

    def test_false_links_report_fails(self):
        # мутация «R дорапортовал и починку связей»: связи целы — рапорт
        # «Связь с хранилищем восстановлена» был бы неправдой
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            text = fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW, M_STORE_REPAIRED))
            checks: list[tuple[bool, str]] = []
            registry_repair_checks(checks, text, fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_STORE_REPAIRED, failures(checks)[0])

    def test_broken_row_after_repair_fails(self):
        # мутация «кадр после починки всё ещё говорит «не читается»» — негатив ловит
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            text = fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW, M_REGISTRY_BROKEN))
            checks: list[tuple[bool, str]] = []
            registry_repair_checks(checks, text, fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_REGISTRY_BROKEN, failures(checks)[0])

    def test_declaration_not_merged_fails(self):
        # мутация «реестр не дописан»: обычный файл, но без объявлений связанных
        # агентов — пакет стал бы «пропавшим» у всех
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [])
            checks: list[tuple[bool, str]] = []
            registry_repair_checks(checks, self.healthy_text(), fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("дописан", failures(checks)[0])

    def test_links_touched_fails(self):
        # R тронул связь пакетного корня — проверка ловит подмену
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            (fx["env"] / "npm").unlink()
            (fx["env"] / "npm").mkdir()
            checks: list[tuple[bool, str]] = []
            registry_repair_checks(checks, self.healthy_text(), fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("npm", failures(checks)[0])

    def test_pi_commands_fail(self):
        # починка ушла через pi — проверка ловит: repairStoreRegistry файловая
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            (fx["home"] / PI_LOG_NAME).write_text(
                json.dumps({"agent": str(fx["store"]), "argv": ["install", "npm:x@1.0.0"]}) + "\n",
                encoding="utf-8")
            checks: list[tuple[bool, str]] = []
            registry_repair_checks(checks, self.healthy_text(), fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("pi-команд", failures(checks)[0])

    def test_setup_state(self):
        # setup фазы: висячая ссылка реестра (цель доказано отсутствует), объявления —
        # фикстурные (конфликт/gap их перезаписали), журнал пуст
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            write_json(fx["env"] / "settings.json", {"packages": [PI_UNPINNED]})
            write_json(fx["agent"] / "settings.json",
                       {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
            registry_repair_setup(fx)
            reg = fx["store"] / "settings.json"
            self.assertTrue(reg.is_symlink())
            self.assertFalse(reg.exists())  # цель доказано отсутствует (ENOENT)
            self.assertEqual(os.readlink(reg), "gone/settings.json")
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [ENV_PKG])
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_pi_log(fx), [])

    def test_steps_shape(self):
        # гейты и порядок: ↓ до R, статус — следующий шаг, вкладка открывается после статуса
        steps = steps_registry_repair()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, None, M_REGISTRY_RESTORED, None, M_EXT, None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertIn("R", keys)
        self.assertIn(DOWN, keys)
        self.assertIn(TAB, keys)
        down_step = next(s for s in steps if DOWN in s.keys)
        r_step = next(s for s in steps if "R" in s.keys)
        self.assertLess(steps.index(down_step), steps.index(r_step),
                        "курсор обязан встать на окружение до R")
        status_step = next(s for s in steps if s.wait_for == M_REGISTRY_RESTORED)
        tab_step = next(s for s in steps if TAB in s.keys)
        self.assertLess(steps.index(status_step), steps.index(tab_step),
                        "вкладка открывается после статуса починки")

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("registry-repair", names)
        # порядок: между состояниями реестра и «хранилищем без прав»
        self.assertLess(names.index("registry-corrupt"), names.index("registry-repair"))
        self.assertLess(names.index("registry-repair"), names.index("store-unreadable"))
        needles = next(ns for name, _, ns in PHASES if name == "registry-repair")
        for marker in (M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW):
            self.assertIn(marker, needles)
        # зависимость: включённое хранилище создаёт фаза «on»
        self.assertEqual(PHASE_DEPS["registry-repair"], ("on",))
        # setup фазы — свой (registry_repair_setup), а не состояние файла реестра
        self.assertNotIn("registry-repair", PHASE_SETUPS)
        self.assertEqual([s.wait_for for s in steps_of("registry-repair")],
                         [M_LIST, None, None, M_REGISTRY_RESTORED, None, M_EXT, None, EXIT_MARK])


class RegistryLoopChecksTest(unittest.TestCase):
    """Фаза `registry-loop` не вакуумна: непочинённая петля (мутация ELOOP-ветки
    `storeRegistryDanglingLink`) роняет пару кадра и диск, ложный рапорт связей роняет
    негатив, смоделированная починка проходит. Корпус проверок общий у
    `registry-repair` и `registry-loop` (починка одна), поэтому обе группы счётчиков
    нужны: мутация «хук → no-op» обязана ронять свой тест, а не только общий порог."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)  # состояние после «on»: корни связаны с хранилищем
        return fx

    def repaired_disk(self, fx: dict[str, Path], packages: list[str] | None = None) -> None:
        """Смоделированный итог `R` на диске: петля снята вместе с хвостом, реестр — обычный файл.

        `packages` — что дописал `mergeStoreRegistry` (None — реестр не создан:
        мутация «петлю сняли, а объявления не дописали»). Хвост (`loop-b`) снимает сама
        реализация (`repairStoreRegistry` убирает хвост двухузловой петли вместе с
        реестром), и проверка `registry_loop_checks` утверждает его отсутствие —
        мутация «хвост не снимать» роняет именно её (см. `test_tail_left_fails`).
        """

        registry_loop_setup(fx)
        reg = fx["store"] / "settings.json"
        reg.unlink()
        loopb = fx["store"] / "loop-b"
        if loopb.is_symlink():
            loopb.unlink()
        if packages is not None:
            write_json(reg, {"packages": packages})

    def healthy_text(self) -> str:
        """Кадр после `R`: статус починки, заголовок вкладки, строка пакета из объявления."""

        return fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW))

    def test_repaired_state_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, self.healthy_text(), fx)
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_LOOP_CHECKS)

    def test_unrepaired_state_fails(self):
        # мутация «ELOOP-ветка dangling=false» / «R ничего не сделал»: статуса нет,
        # кадр всё ещё говорит «не читается» и советует R, на диске — петля без объявлений
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            registry_loop_setup(fx)
            text = fake_stream(markers=(M_EXT, M_REGISTRY_BROKEN, M_REPAIR_HINT))
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, text, fx)
            failed = failures(checks)
            self.assertEqual(len(failed), 7)
            self.assertTrue(any("восстановлен" in f for f in failed))
            self.assertTrue(any("строка пакета" in f for f in failed))
            self.assertTrue(any("не читается" in f for f in failed))
            self.assertTrue(any("подсказка про R" in f for f in failed))
            self.assertTrue(any("обычный файл" in f for f in failed))
            self.assertTrue(any("дописан" in f for f in failed))
            self.assertTrue(any("loop-b" in f for f in failed))

    def test_tail_left_fails(self):
        # мутация «repairStoreRegistry не снимает хвост»: петля формально снята (реестр —
        # обычный файл с объявлениями), но loop-b остаётся в каталоге хранилища —
        # роняет ровно проверку хвоста, остальные десять проверок кадра/диска зелёны
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            registry_loop_setup(fx)
            reg = fx["store"] / "settings.json"
            reg.unlink()
            write_json(reg, {"packages": [MAIN_PKG, ENV_PKG]})
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, self.healthy_text(), fx)
            failed = failures(checks)
            self.assertEqual(len(failed), 1)
            self.assertTrue(any("loop-b" in f for f in failed))

    def test_false_links_report_fails(self):
        # мутация «R дорапортовал и починку связей»: связи целы — рапорт
        # «Связь с хранилищем восстановлена» был бы неправдой
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            text = fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW, M_STORE_REPAIRED))
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, text, fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_STORE_REPAIRED, failures(checks)[0])

    def test_broken_row_after_repair_fails(self):
        # мутация «кадр после починки всё ещё говорит «не читается»» — негатив ловит
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            text = fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW, M_REGISTRY_BROKEN))
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, text, fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_REGISTRY_BROKEN, failures(checks)[0])

    def test_declaration_not_merged_fails(self):
        # мутация «реестр не дописан»: обычный файл, но без объявлений связанных
        # агентов — пакет стал бы «пропавшим» у всех
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [])
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, self.healthy_text(), fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("дописан", failures(checks)[0])

    def test_links_touched_fails(self):
        # R тронул связь пакетного корня — проверка ловит подмену
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            (fx["env"] / "npm").unlink()
            (fx["env"] / "npm").mkdir()
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, self.healthy_text(), fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("npm", failures(checks)[0])

    def test_pi_commands_fail(self):
        # починка ушла через pi — проверка ловит: repairStoreRegistry файловая
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_disk(fx, [MAIN_PKG, ENV_PKG])
            (fx["home"] / PI_LOG_NAME).write_text(
                json.dumps({"agent": str(fx["store"]), "argv": ["install", "npm:x@1.0.0"]}) + "\n",
                encoding="utf-8")
            checks: list[tuple[bool, str]] = []
            registry_loop_checks(checks, self.healthy_text(), fx)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("pi-команд", failures(checks)[0])

    def test_setup_state(self):
        # setup фазы: петля a→b→a (stat по цепи — ELOOP; цель НЕ отсутствует, в отличие
        # от «gone/settings.json» фазы registry-repair), объявления фикстурные, журнал пуст
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            write_json(fx["env"] / "settings.json", {"packages": [PI_UNPINNED]})
            write_json(fx["agent"] / "settings.json",
                       {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
            registry_loop_setup(fx)
            reg = fx["store"] / "settings.json"
            loopb = fx["store"] / "loop-b"
            self.assertTrue(reg.is_symlink())
            self.assertEqual(os.readlink(reg), "loop-b")
            self.assertTrue(loopb.is_symlink())
            self.assertEqual(os.readlink(loopb), "settings.json")
            self.assertFalse(reg.exists())  # stat по цепи: ELOOP
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [ENV_PKG])
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_pi_log(fx), [])

    def test_setup_state_is_loop_not_dangling(self):
        # петля обязана быть ПЕТЛЁЙ: мутация setup'а «висячая ссылка вместо петли»
        # (цель отсутствует) давала бы фазе другой errno и другой класс — фаза
        # обязана проверять ELOOP, а не его частный случай
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            registry_loop_setup(fx)
            reg = fx["store"] / "settings.json"
            # цель петли существует как имя в том же каталоге (loop-b) — это не ENOENT
            self.assertTrue((fx["store"] / "loop-b").is_symlink())
            try:
                reg.stat()
                self.fail("stat по цепи петли обязан падать")
            except OSError as exc:
                self.assertEqual(exc.errno, errno.ELOOP)

    def test_steps_shape(self):
        # путь идентичен registry-repair: ↓ до R, статус — следующий шаг, вкладка после статуса
        steps = steps_of("registry-loop")
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, None, M_REGISTRY_RESTORED, None, M_EXT, None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertIn("R", keys)
        self.assertIn(DOWN, keys)
        self.assertIn(TAB, keys)
        down_step = next(s for s in steps if DOWN in s.keys)
        r_step = next(s for s in steps if "R" in s.keys)
        self.assertLess(steps.index(down_step), steps.index(r_step),
                        "курсор обязан встать на окружение до R")
        status_step = next(s for s in steps if s.wait_for == M_REGISTRY_RESTORED)
        tab_step = next(s for s in steps if TAB in s.keys)
        self.assertLess(steps.index(status_step), steps.index(tab_step),
                        "вкладка открывается после статуса починки")

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("registry-loop", names)
        # порядок: сразу после registry-repair и до «хранилища без прав»
        self.assertLess(names.index("registry-repair"), names.index("registry-loop"))
        self.assertLess(names.index("registry-loop"), names.index("store-unreadable"))
        needles = next(ns for name, _, ns in PHASES if name == "registry-loop")
        for marker in (M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW):
            self.assertIn(marker, needles)
        # зависимость: включённое хранилище создаёт фаза «on»
        self.assertEqual(PHASE_DEPS["registry-loop"], ("on",))
        # setup фазы — свой (registry_loop_setup), а не состояние файла реестра
        self.assertNotIn("registry-loop", PHASE_SETUPS)
        self.assertEqual([s.wait_for for s in steps_of("registry-loop")],
                         [M_LIST, None, None, M_REGISTRY_RESTORED, None, M_EXT, None, EXIT_MARK])


class StoreUnreadableChecksTest(unittest.TestCase):
    """Фаза `store-unreadable` не вакуумна: ложный рапорт починки (R), подменённые связи
    и незакрытый cleanup обязаны ронять проверки, целое состояние — проходить."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)
        return fx

    def healthy_text(self) -> str:
        return fake_stream(markers=(M_STORE_UNREADABLE, M_MODELS_UNREADABLE, M_NO_ACCESS_STORE))

    def check(self, fx: dict[str, Path], text: str) -> list[tuple[bool, str]]:
        checks: list[tuple[bool, str]] = []
        store_unreadable_checks(checks, text, fx)
        return checks

    def test_healthy_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), STORE_UNREADABLE_CHECKS)

    def test_repaired_report_fails(self):
        # мутация: R рапортует починку вместо нечитаемости (ложный успех: пересоздание
        # связей на нечитаемом пути вернуло бы им видимость «прочитано») — статус и
        # негативная половина падают
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_STORE_REPAIRED, M_MODELS_UNREADABLE,
                                                         M_NO_ACCESS_STORE)))
            self.assertEqual(len(failures(checks)), 2)
            self.assertIn(M_STORE_UNREADABLE, failures(checks)[0])
            self.assertIn(M_STORE_REPAIRED, failures(checks)[1])

    def test_status_missing_fails_own_check(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_MODELS_UNREADABLE, M_NO_ACCESS_STORE)))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_STORE_UNREADABLE, failures(checks)[0])

    def test_panel_lines_missing_fail(self):
        # состояние обязано быть видно до R: строки панели — из того же снимка, мутация,
        # читающая нечитаемый путь как `broken`, лишила бы их (и R ушёл бы чинить)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_STORE_UNREADABLE,)))
            self.assertEqual(len(failures(checks)), 2)

    def test_replaced_links_fail_disk_checks(self):
        # мутация: R пересоздал связи вместо рапорта о состоянии — у окружения свои
        # файлы/каталоги вместо симлинков: все 8 проверок связей падают
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            env = fx["env"]
            (env / "models.json").unlink()
            (env / "models.json").write_text('{"providers": {}}', encoding="utf-8")
            for name in ALL_ROOTS:
                (env / name).unlink()
                (env / name).mkdir()
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(len(failures(checks)), 8)

    # Под root chmod 000 не ограничивает доступ (root прав не слушает — тот же факт, что
    # гонит фазу store-unreadable в ROOT_SENSITIVE_PHASES): cleanup-проверка проходит,
    # failures=0, и тест падал бы на своём же ожидании. Образец RegistryChecksTest root-safe
    # (его root-проверки — чистые функции с инжектируемым euid), поэтому здесь честный
    # пропуск, а не перестройка теста под обход прав.
    @unittest.skipIf(os.geteuid() == 0,
                     "root не слушает права: chmod 000 не ограничивает доступ")
    def test_store_left_unreadable_fails_cleanup_check(self):
        # cleanup не отработал: каталог оставлен без прав — следующая фаза и разборка
        # спотыкались бы о него
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            fx["store"].chmod(0o000)
            try:
                checks = self.check(fx, self.healthy_text())
                self.assertEqual(len(failures(checks)), 1)
                self.assertIn("cleanup", failures(checks)[0])
            finally:
                fx["store"].chmod(0o755)

    def test_setup_chmods_store_dir_and_cleanup_restores(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            store = fx["store"]
            apply_phase_setup(fx, "store-unreadable")
            self.assertEqual(store.stat().st_mode & 0o777, 0)
            restore_registry_mode(fx, "store-unreadable")
            self.assertEqual(store.stat().st_mode & 0o777, 0o755)
            # фаза без этого setup режим каталога не трогает
            restore_registry_mode(fx, "on")
            self.assertEqual(store.stat().st_mode & 0o777, 0o755)

    def test_root_guard_skips_store_unreadable_under_root(self):
        # root не слушает права: chmod 000 на каталоге не создаёт нечитаемого состояния —
        # фаза под root обязана пропускаться
        self.assertIsNotNone(phase_skip_reason("store-unreadable", euid=0))
        self.assertIsNone(phase_skip_reason("store-unreadable", euid=1000))
        self.assertIn("store-unreadable", ROOT_SENSITIVE_PHASES)

    def test_steps_gate_panel_then_status(self):
        # без клавиш и гейтов фаза была бы вакуумной: «↓» ставит курсор на окружение
        # (панель показывает состояние), статус говорит R после нажатия
        steps = steps_store_unreadable()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_MODELS_UNREADABLE, None, M_STORE_UNREADABLE,
                          None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertIn("R", keys)
        self.assertIn(DOWN, keys)
        down_step = next(s for s in steps if DOWN in s.keys)
        r_step = next(s for s in steps if "R" in s.keys)
        self.assertLess(steps.index(down_step), steps.index(r_step),
                        "курсор обязан встать на окружение до R")

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("store-unreadable", names)
        self.assertLess(names.index("registry-unreadable"), names.index("store-unreadable"))
        self.assertLess(names.index("store-unreadable"), names.index("off"))
        self.assertEqual(PHASE_DEPS["store-unreadable"], ("on",))
        needles = next(ns for name, _, ns in PHASES if name == "store-unreadable")
        self.assertIn(M_STORE_UNREADABLE, needles)
        steps = steps_of("store-unreadable")
        self.assertEqual(steps[2].wait_for, M_MODELS_UNREADABLE)
        self.assertEqual(steps[4].wait_for, M_STORE_UNREADABLE)


class StoreUnreadableExtChecksTest(unittest.TestCase):
    """Фаза `store-unreadable-ext` не вакуумна: кадр вкладки «Расширения» при chmod 000 на
    каталоге `<store>` обязан честно назвать нечитаемый путь — «не подключено», чужая
    подсказка, обещание установки, утечка цели и невыполненный cleanup роняют свои проверки."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)
        return fx

    def healthy_text(self) -> str:
        return fake_stream(markers=(M_REGISTRY_BROKEN, M_UNREADABLE_HINT))

    def check(self, fx: dict[str, Path], text: str) -> list[tuple[bool, str]]:
        checks: list[tuple[bool, str]] = []
        store_unreadable_ext_checks(checks, text, fx)
        return checks

    def test_healthy_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), STORE_UNREADABLE_EXT_CHECKS)

    def test_not_connected_lie_fails(self):
        # мутация прежнего дефекта: отказ в доступе читается как отсутствие — вкладка
        # говорит «Хранилище не подключено» и скрывает настоящую причину (каталог есть,
        # его не прочесть); совет включить уже включённое — та же ложь
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_REGISTRY_BROKEN, M_UNREADABLE_HINT,
                                                         M_STORE_NOT_CONNECTED)))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("не подключено", failures(checks)[0])

    def test_manual_hint_fails(self):
        # мутация: старая подсказка в unreadable-ветке — «пересоздайте вручную» без прав
        # чтение не возвращает (средство не по причине)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_REGISTRY_BROKEN, M_MANUAL_HINT)))
            self.assertEqual(len(failures(checks)), 2)

    def test_install_promise_fails(self):
        # мутация: установка обещана при нечитаемом пути — pi по недоступному пути
        # ничего не создаст (код 0 и «Installed»), обещание было бы неправдой
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_REGISTRY_BROKEN, M_UNREADABLE_HINT,
                                                         M_INSTALL_HINT)))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_INSTALL_HINT, failures(checks)[0])

    def test_path_leak_fails(self):
        # у нечитаемого пути цели записи нет: строка «Реестр: …» обязана отсутствовать
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_REGISTRY_BROKEN, M_UNREADABLE_HINT,
                                                         M_REGISTRY_PATH + "/some/path")))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("Реестр:", failures(checks)[0])

    # Под root chmod 000 не ограничивает доступ (тот же факт, что гонит фазу
    # store-unreadable-ext в ROOT_SENSITIVE_PHASES): cleanup-проверка проходит и тест
    # падал бы на своём же ожидании — честный пропуск, образец StoreUnreadableChecksTest.
    @unittest.skipIf(os.geteuid() == 0,
                     "root не слушает права: chmod 000 не ограничивает доступ")
    def test_cleanup_not_run_fails(self):
        # cleanup не отработал: каталог оставлен без прав — следующая фаза и разборка
        # спотыкались бы о него
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            fx["store"].chmod(0o000)
            try:
                checks = self.check(fx, self.healthy_text())
                self.assertEqual(len(failures(checks)), 1)
                self.assertIn("cleanup", failures(checks)[0])
            finally:
                fx["store"].chmod(0o755)

    def test_setup_chmods_store_dir_and_cleanup_restores(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            store = fx["store"]
            apply_phase_setup(fx, "store-unreadable-ext")
            self.assertEqual(store.stat().st_mode & 0o777, 0)
            restore_registry_mode(fx, "store-unreadable-ext")
            self.assertEqual(store.stat().st_mode & 0o777, 0o755)
            # фаза без этого setup режим каталога не трогает
            restore_registry_mode(fx, "on")
            self.assertEqual(store.stat().st_mode & 0o777, 0o755)

    def test_root_guard_skips_phase_under_root(self):
        # root не слушает права: chmod 000 на каталоге не создаёт нечитаемого состояния —
        # фаза под root обязана пропускаться
        self.assertIsNotNone(phase_skip_reason("store-unreadable-ext", euid=0))
        self.assertIsNone(phase_skip_reason("store-unreadable-ext", euid=1000))
        self.assertIn("store-unreadable-ext", ROOT_SENSITIVE_PHASES)

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("store-unreadable-ext", names)
        self.assertLess(names.index("store-unreadable"), names.index("store-unreadable-ext"))
        self.assertLess(names.index("store-unreadable-ext"), names.index("off"))
        self.assertEqual(PHASE_DEPS["store-unreadable-ext"], ("on",))
        # фаза НЕ входит в PHASE_SETUPS: её setup — chmod на каталоге, а не состояние файла
        self.assertNotIn("store-unreadable-ext", PHASE_SETUPS)
        needles = next(ns for name, _, ns in PHASES if name == "store-unreadable-ext")
        self.assertIn(M_REGISTRY_BROKEN, needles)
        self.assertIn(M_UNREADABLE_HINT, needles)
        steps = steps_of("store-unreadable-ext")
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_REGISTRY_BROKEN, None, EXIT_MARK])


class ConflictChecksTest(unittest.TestCase):
    """Фаза `conflict` не вакуумна: каждый итог операции ловит свою мутацию."""

    INVOCATIONS = [(None, ["remove", MAIN_PKG]), (None, ["install", PI_UNPINNED])]

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)
        conflict_setup(fx)
        return fx

    @staticmethod
    def store_invocations(fx: dict[str, Path]):
        return [(str(fx["store"]), argv) for _, argv in ConflictChecksTest.INVOCATIONS]

    @staticmethod
    def resolved_fs(fx: dict[str, Path]) -> None:
        """Итог разрешения: объявления едины (победитель `npm:main-pkg`), реестр приведён,
        состав артефактов основного агента сохранён точечной записью."""

        write_json(fx["env"] / "settings.json",
                   {"defaultProvider": "p1", "defaultModel": "m1", "packages": [PI_UNPINNED]})
        write_json(fx["agent"] / "settings.json",
                   {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
        write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED]})

    def test_resolved_state_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, CONFLICT_FRAME, fx, self.store_invocations(fx))
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), CONFLICT_CHECKS)

    def test_row_label_missing_fails(self):
        # мутация «голый ⚠» (возврат прежнего неразличимого маркера): метка конфликта
        # не видна — список молчит без инфо-панели, падает ровно позитивная проверка
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, "main-pkg  1 окр.  ⚠", fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("конфликт источников", failures(checks)[0])

    def test_swapped_labels_fails(self):
        # мутация «перестановка меток»: строка конфликта получила чужой диагноз
        # «не в хранилище» — падают обе половины пары (позитив и негатив)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, "main-pkg  1 окр. " + M_GAP_ROW,
                            fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 2)

    def test_loser_left_in_registry_fails(self):
        # мутация «реестр не приведён»: победитель не поставлен, проигравший остался
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            write_json(fx["store"] / "settings.json", {"packages": [MAIN_PKG]})
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, CONFLICT_FRAME, fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("реестр", failures(checks)[0])

    def test_env_not_rewritten_fails(self):
        # мутация «объявления не перезаписаны»: e0 остался на своём источнике
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            write_json(fx["env"] / "settings.json",
                       {"defaultProvider": "p1", "defaultModel": "m1", "packages": [ENV_PKG]})
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, CONFLICT_FRAME, fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 1)

    def test_marks_lost_fails(self):
        # мутация «перезапись стёрла чужие поля»: состав артефактов основного агента пропал
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            write_json(fx["agent"] / "settings.json", {"packages": [PI_UNPINNED]})
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, CONFLICT_FRAME, fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("артефактов", failures(checks)[0])

    def test_wrong_order_fails(self):
        # мутация «install раньше remove»: обратный порядок оставил бы пакет
        # неустановленным ни у кого на середине операции
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            invocations = [(str(fx["store"]), ["install", PI_UNPINNED]),
                           (str(fx["store"]), ["remove", MAIN_PKG])]
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, CONFLICT_FRAME, fx, invocations)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("порядок", failures(checks)[0])

    def test_wrong_agent_dir_fails(self):
        # мутация «команды ушли не в хранилище»: pi remove в каталог окружения стёр бы
        # общие файлы, не тронув реестр
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.resolved_fs(fx)
            invocations = [(str(fx["env"]), ["remove", MAIN_PKG]),
                           (str(fx["store"]), ["install", PI_UNPINNED])]
            checks: list[tuple[bool, str]] = []
            conflict_checks(checks, CONFLICT_FRAME, fx, invocations)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("каталог хранилища", failures(checks)[0])

    def test_conflict_steps_gate_and_confirm(self):
        # два Enter с подтверждением между ними и гейты кадров PREVIOUS-шага
        steps = steps_conflict()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_EXT, None, M_CONFLICT_TITLE, None,
                          M_CONFLICT_CONFIRM, None, M_CONFLICT_DONE, None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(keys.count("S"), 1)
        self.assertEqual(keys.count(ENTER), 2)

    def test_conflict_setup_state(self):
        # состояние до фазы: e0 на unpinned-источнике, реестр на закреплённом —
        # одна и та же идентичность, два источника (иначе конфликта нет и S вакуумно молчит)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [PI_UNPINNED])
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_json(fx["store"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_pi_log(fx), [])


class GapChecksTest(unittest.TestCase):
    """Фаза `gap` не вакуумна: приведение реестра и запрет перезаписи объявлений ловятся."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)
        # состояние после conflict-фазы: объявления едины на `npm:main-pkg`
        conflict_setup(fx)
        write_json(fx["agent"] / "settings.json",
                   {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
        gap_setup(fx)
        return fx

    @staticmethod
    def store_invocations(fx: dict[str, Path]):
        return [(str(fx["store"]), ["remove", GAP_OLD]), (str(fx["store"]), ["install", GAP_NEW])]

    @staticmethod
    def repaired_fs(fx: dict[str, Path]) -> None:
        write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED, GAP_NEW]})

    def test_repaired_state_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_fs(fx)
            checks: list[tuple[bool, str]] = []
            gap_checks(checks, GAP_FRAME, fx, self.store_invocations(fx))
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), GAP_CHECKS)

    def test_row_label_missing_fails(self):
        # мутация «голый ⚠»: метка разрыва не видна — падает ровно позитивная проверка
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_fs(fx)
            checks: list[tuple[bool, str]] = []
            gap_checks(checks, "gap-pkg  ⚠ 0 окр.  ⚠", fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("не в хранилище", failures(checks)[0])

    def test_swapped_labels_fails(self):
        # мутация «перестановка меток»: строка разрыва получила чужой диагноз
        # «конфликт источников» — падают обе половины пары (позитив и негатив)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_fs(fx)
            checks: list[tuple[bool, str]] = []
            gap_checks(checks, "gap-pkg  ⚠ 0 окр. " + M_CONFLICT_ROW,
                       fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 2)

    def test_registry_not_aligned_fails(self):
        # мутация «реестр не приведён»: разрыв остался (проигравший на месте)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED, GAP_OLD]})
            checks: list[tuple[bool, str]] = []
            gap_checks(checks, GAP_FRAME, fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("реестр", failures(checks)[0])

    def test_env_rewritten_fails(self):
        # мутация «режим 'store' перезаписал объявления» (он не имеет права):
        # e0 лишился своего источника
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_fs(fx)
            write_json(fx["env"] / "settings.json",
                       {"defaultProvider": "p1", "defaultModel": "m1", "packages": [GAP_NEW]})
            checks: list[tuple[bool, str]] = []
            gap_checks(checks, GAP_FRAME, fx, self.store_invocations(fx))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("не перезаписаны", failures(checks)[0])

    def test_wrong_order_fails(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.repaired_fs(fx)
            invocations = [(str(fx["store"]), ["install", GAP_NEW]),
                           (str(fx["store"]), ["remove", GAP_OLD])]
            checks: list[tuple[bool, str]] = []
            gap_checks(checks, GAP_FRAME, fx, invocations)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("порядок", failures(checks)[0])

    def test_gap_steps_gate_and_confirm(self):
        steps = steps_gap()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_EXT, None, M_GAP_TITLE, None,
                          M_GAP_CONFIRM, None, M_GAP_DONE, None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(keys.count("S"), 1)
        self.assertEqual(keys.count(ENTER), 2)

    def test_gap_setup_state(self):
        # до фазы: e0 объявил победителя, реестр стоит на зарегистрированном источнике
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"),
                             [PI_UNPINNED, GAP_NEW])
            self.assertEqual(read_json(fx["store"] / "settings.json").get("packages"),
                             [PI_UNPINNED, GAP_OLD])
            # объявления основного агента — часть базы фазы: вне полного прогона
            # (`--only gap`) агент нёс бы [MAIN_PKG] фикстуры, и проверка
            # «режим 'store' не перезаписывает объявления» стартовала бы с чужого
            # состояния (иная identity против env — и конфликт в кадре)
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"),
                             [PI_UNPINNED])
            self.assertTrue((fx["store"] / "npm" / "node_modules" / "gap-pkg" / "package.json").is_file())


class ComposeChecksTest(unittest.TestCase):
    """Фаза `compose` не вакуумна: каждый итог операции состава ловит свою проверку.

    Мутации фазы: `-`-запись не снята (`doComposeArtifacts` не пишет), object-форма
    перезаписана (`setItemGlobal` не уважает форму), подсказка Enter появилась на
    agents/ (Enter молчащего предмета обещал бы действие), подтверждение открылось
    на agents/, число жертв неверно (object-форма попала бы в жертвы), связи порваны
    (состав приняли за переезд корней), pi-команды появились (операция стала
    асинхронной), статус без счётчика пропуска.
    """

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        apply_phase_setup(fx, "compose")
        return fx

    @staticmethod
    def composed_fs(fx: dict[str, Path]) -> None:
        """Итог операции: `-`-запись c0 снята (patchSettings снимает ключ, когда
        список пуст), c1 (object-форма) не тронут."""

        write_json(fx["compose_root"] / COMP_ENVS[0] / "settings.json", {})

    def test_composed_state_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(), fx, [])
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), COMP_CHECKS)

    def test_entry_not_removed_fails(self):
        # мутация «setItemGlobal не снял запись»: `-`-запись c0 осталась — состав
        # не записан, но кадр рапортует успех
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(), fx, [])
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("c0", failures(checks)[0])

    def test_object_form_overwritten_fails(self):
        # мутация «setItemGlobal не уважает object-форму»: settings.skills c1
        # перезаписан списком — deprecated-запись pi стёрлась бы молча
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            write_json(fx["compose_root"] / COMP_ENVS[1] / "settings.json",
                       {"skills": ["-skills/" + COMP_SKILL_ITEM]})
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(), fx, [])
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("object-форма", failures(checks)[0])

    def test_victim_count_wrong_fails(self):
        # мутация «object-форма в жертвах»: подтверждение обещало бы изменение
        # записей 2 окружений, а реально меняется 1 (c1 пропускается)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(will_n=2), fx, [])
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("жертв", failures(checks)[0])

    def test_hint_on_agents_fails(self):
        # мутация «подсказка Enter всегда»: на agents/ подсказка появилась — Enter,
        # который молчит для предмета без состава, обещал бы действие
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(hint_on_agents=True), fx, [])
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("подсказки Enter нет", failures(checks)[0])

    def test_confirm_on_agents_fails(self):
        # мутация «Enter открыл подтверждение на agents/»: подсказка подтверждения
        # в окне между заметкой и возвратом на вкладку
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(confirm_on_agents=True), fx, [])
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("подтверждение", failures(checks)[0])

    def test_links_broken_fails(self):
        # мутация «состав приняли за переезд корней»: симлинки сняты — окружение
        # читает свои копии, и состав ни к чему не привязан
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            (fx["compose_root"] / COMP_ENVS[0] / "skills").unlink()
            (fx["compose_root"] / COMP_ENVS[1] / "agents").unlink()
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(), fx, [])
            self.assertEqual(len(failures(checks)), 2)

    def test_pi_commands_fails(self):
        # мутация «операция стала асинхронной»: pi-команда появилась — состав
        # синхронная файловая операция и pi звать не обязана
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames(), fx,
                           [(str(fx["compose_root"]), ["install", "npm:x@1.0.0"])])
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("pi-команд", failures(checks)[0])

    def test_status_without_skip_fails(self):
        # мутация «ложный рапорт без счётчика пропуска»: статус не обещает,
        # что object-форма пропущена
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.composed_fs(fx)
            checks: list[tuple[bool, str]] = []
            compose_checks(checks, compose_frames().replace(M_COMP_SKIP, "—"), fx, [])
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("object-форма пропущена", failures(checks)[0])

    def test_compose_steps_gate_and_confirm(self):
        # гейты кадров PREVIOUS-шага: суб-экран, подтверждение и статус — отдельные
        # гейты (операция разрушительная: запись уходит во все связанные сразу);
        # Enter по agents/ — шаг без гейта (кадр не перерисовывается)
        steps = steps_compose()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_EXT, None, M_COMP_INFO, None, M_COMP_SKILL_ROW,
                          None, M_AGENTS_ROW, None, None, M_COMP_ROW, None, M_COMP_SKILL_ROW,
                          None, M_COMP_TARGET, None, M_COMP_DONE, None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(keys.count(TAB), 1)
        # Enter по agents/ — тоже шаг (кадр не перерисовывается, гейта нет),
        # поэтому пять: суб-экран ×2, предмет, подтверждение, плюс Enter по agents/
        self.assertEqual(keys.count(ENTER), 5)
        self.assertEqual(keys.count(ESC), 2)

    def test_compose_setup_state(self):
        # состояние до фазы: связанные корни с предметами, c0 со `-`-записью,
        # c1 с object-формой, журнал вызовов пуст
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            root = fx["compose_root"]
            self.assertEqual(read_json(root / COMP_ENVS[0] / "settings.json").get("skills"),
                             [COMP_DISABLED_ENTRY])
            self.assertEqual(read_json(root / COMP_ENVS[1] / "settings.json").get("skills"),
                             COMP_OBJECT_FORM)
            self.assertTrue((root / ".store" / "skills" / COMP_SKILL_ITEM / "SKILL.md").is_file())
            self.assertTrue((root / ".store" / "agents" / f"{COMP_AGENTS_ITEM}.md").is_file())
            for name in COMP_ENVS:
                self.assertTrue((root / name / "skills").is_symlink())
                self.assertTrue((root / name / "agents").is_symlink())
            self.assertEqual(read_pi_log(fx), [])

    def test_compose_setup_truncates_pi_log(self):
        # журнал общий с предыдущими фазами (conflict/gap): setup обязан его
        # обнулить, иначе проверка «ноль pi-команд» читала бы чужие записи
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            (fx["home"] / PI_LOG_NAME).write_text(
                '{"agent": "x", "argv": ["mcp", "list"]}\n', encoding="utf-8")
            apply_phase_setup(fx, "compose")
            self.assertEqual(read_pi_log(fx), [])

    def test_compose_phase_wired(self):
        # фаза в PHASES с иглами, шаги через steps_of, зависимостей нет (свой корень
        # песочницы и каталог агента), root-гард не нужен (chmod фазы нет)
        names = [name for name, _, _ in PHASES]
        self.assertIn("compose", names)
        needles = {name: ns for name, _, ns in PHASES}
        for marker in (M_COMP_ROW, M_COMP_SKILL_ROW, M_COMP_TARGET, M_COMP_WILL,
                       M_COMP_DONE, M_COMP_SKIP, M_AGENTS_NOTE):
            self.assertIn(marker, needles["compose"])
        self.assertEqual(steps_of("compose"), steps_compose())
        self.assertNotIn("compose", PHASE_DEPS)
        self.assertIsNone(phase_skip_reason("compose"))


class ConflictUnreadableChecksTest(unittest.TestCase):
    """Фаза `conflict-unreadable` не вакуумна: ложный рапорт разрешения, полуперевисанные
    объявления, pi-команды в нечитаемый реестр и незакрытый cleanup роняют свои проверки."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)
        apply_phase_setup(fx, "conflict-unreadable")
        return fx

    def healthy_text(self) -> str:
        return fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_UNRESOLVED))

    def check(self, fx: dict[str, Path], text: str,
              invocations: list[tuple[str, list[str]]] | None = None) -> list[tuple[bool, str]]:
        checks: list[tuple[bool, str]] = []
        conflict_unreadable_checks(checks, text, fx, invocations or [])
        return checks

    def test_guard_result_passes(self):
        # итог полного прогона после фазы: hook снял права между нажатиями, cleanup вернул;
        # guard отказал операции — объявления и реестр целы, pi-команд нет
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            restore_registry_mode(fx, "conflict-unreadable")
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), CONFLICT_UNREADABLE_CHECKS)

    def test_false_resolved_report_fails(self):
        # мутация «убрать guard»: doResolveConflict поверил бы пустому storeRegistrySources,
        # pi на недоступном пути завершился бы кодом 0 с «Installed», и рапорт
        # «победитель…» стал бы ложью (хранилище осталось бы неприведённым);
        # полуперевисанные объявления и журнал команд роняют остальные проверки
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            restore_registry_mode(fx, "conflict-unreadable")
            write_json(fx["agent"] / "settings.json",
                       {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
            write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED]})
            # Мутация «убрать guard» в реальности: losers не с чем сравнить (пустой
            # storeRegistrySources), поэтому remove не запускается — только install
            # победителя в хранилище (код 0 и «Installed» на недоступный путь).
            invocations = [(str(fx["store"]), ["install", PI_UNPINNED])]
            text = fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_DONE))
            checks = self.check(fx, text, invocations)
            # 5: причина кадра + ложный рапорт + объявления агента + реестр + pi-команды
            # (объявления окружения совпадают с победителем — их проверка проходит)
            self.assertEqual(len(failures(checks)), 5)

    def test_success_report_alone_fails(self):
        # кадр лжёт об разрешении (диск цел): негативная половина падает
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            restore_registry_mode(fx, "conflict-unreadable")
            text = fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM,
                                        M_CONFLICT_UNRESOLVED, M_CONFLICT_DONE))
            checks = self.check(fx, text)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_CONFLICT_DONE, failures(checks)[0])

    def test_status_missing_fails_own_check(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            restore_registry_mode(fx, "conflict-unreadable")
            checks = self.check(fx, fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM)))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_CONFLICT_UNRESOLVED, failures(checks)[0])

    # Под root chmod 000 не ограничивает чтение (тот же факт, что гонит фазу в
    # ROOT_SENSITIVE_PHASES): реестр остался бы читаемым, и проверка режима была бы
    # вакуумной — честный пропуск по образцу StoreUnreadableChecksTest.
    @unittest.skipIf(os.geteuid() == 0,
                     "root не слушает права: chmod 000 не ограничивает доступ")
    def test_cleanup_not_run_fails(self):
        # hook снял права, cleanup не вернул: файл реестра нечитаем для следующей фазы
        # и разборки (содержимое не прочесть + режим)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            reg = fx["store"] / "settings.json"
            reg.chmod(0o000)
            try:
                checks = self.check(fx, self.healthy_text())
                self.assertEqual(len(failures(checks)), 2)
                self.assertIn("cleanup", failures(checks)[1])
            finally:
                reg.chmod(0o644)

    def test_setup_leaves_registry_readable(self):
        # setup НЕ имеет права ставить chmod: при реестре-000 список загрузился бы с TAB
        # пустым, и `S` не открыл бы суб-экран выбора (фаза повисла бы на гейте заголовка);
        # права снимает hook между нажатиями
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            reg = fx["store"] / "settings.json"
            self.assertNotEqual(reg.stat().st_mode & 0o777, 0)
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [PI_UNPINNED])
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_json(reg).get("packages"), [MAIN_PKG])
            self.assertEqual(read_pi_log(fx), [])

    def test_root_guard_skips_under_root(self):
        # root не слушает права: нечитаемое состояние не возникает — фаза пропускается
        self.assertIsNotNone(phase_skip_reason("conflict-unreadable", euid=0))
        self.assertIsNone(phase_skip_reason("conflict-unreadable", euid=1000))
        self.assertIn("conflict-unreadable", ROOT_SENSITIVE_PHASES)

    def test_steps_hook_chmod_between_tab_and_s(self):
        # гейты и клавиши — как у `conflict`, но hook снимает права МЕЖДУ TAB и `S`
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            steps = steps_conflict_unreadable(fx)
            self.assertEqual([s.wait_for for s in steps],
                             [M_LIST, None, M_EXT, None, M_CONFLICT_TITLE, None,
                              M_CONFLICT_CONFIRM, None, M_CONFLICT_UNRESOLVED, None, EXIT_MARK])
            keys = [k for step in steps for k in step.keys]
            self.assertEqual(keys.count("S"), 1)
            self.assertEqual(keys.count(ENTER), 2)
            hooked = [s for s in steps if s.hook is not None]
            self.assertEqual(len(hooked), 1)
            tab_i = next(i for i, s in enumerate(steps) if TAB in s.keys)
            s_i = next(i for i, s in enumerate(steps) if "S" in s.keys)
            self.assertLess(tab_i, s_i, "список обязан загрузиться до снятия прав (TAB)")
            self.assertIs(steps[s_i], hooked[0], "hook стоит на шаге с `S`")
            # hook действительно снимает права с файла реестра песочницы
            reg = fx["store"] / "settings.json"
            self.assertNotEqual(reg.stat().st_mode & 0o777, 0)
            hooked[0].hook()
            self.assertEqual(reg.stat().st_mode & 0o777, 0)
            restore_registry_mode(fx, "conflict-unreadable")
            self.assertNotEqual(reg.stat().st_mode & 0o777, 0)

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("conflict-unreadable", names)
        self.assertLess(names.index("gap"), names.index("conflict-unreadable"))
        self.assertLess(names.index("conflict-unreadable"), names.index("registry-empty"))
        self.assertEqual(PHASE_DEPS["conflict-unreadable"], ("on",))
        needles = next(ns for name, _, ns in PHASES if name == "conflict-unreadable")
        for marker in (M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_UNRESOLVED):
            self.assertIn(marker, needles)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.assertEqual(len(steps_of("conflict-unreadable", fx)), 11)

    def test_steps_of_requires_sandbox_for_hook_phase(self):
        # hook'у chmod нужен путь песочницы: шаги без неё замкнули бы chmod на чужой
        # путь — ValueError вместо молчаливой подмены
        with self.assertRaises(ValueError):
            steps_of("conflict-unreadable")


class EnableUnreadableChecksTest(unittest.TestCase):
    """Фаза `enable-unreadable` не вакуумна: рапорт успеха без причины, запущенная
    докачка, несостоявшееся включение и незакрытый cleanup роняют свои проверки."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        apply_phase_setup(fx, "enable-unreadable")
        return fx

    def enable_done_fs(self, fx: dict[str, Path]) -> None:
        """Итог включения: связи на месте (guard глушит только докачку)."""

        env = fx["enable_root"] / ENV_NAME
        store = fx["enable_root"] / ".store"
        (env / "npm").symlink_to(store / "npm", target_is_directory=True)
        (store / "models").mkdir(parents=True, exist_ok=True)
        (store / "models" / "models.json").write_text('{"providers": {}}', encoding="utf-8")
        (env / "models.json").symlink_to(store / "models" / "models.json")

    def healthy_text(self) -> str:
        return fake_stream(markers=(M_STORE_OFF, M_STORE_CONFIRM, M_ENABLE_UNREADABLE))

    def check(self, fx: dict[str, Path], text: str) -> list[tuple[bool, str]]:
        checks: list[tuple[bool, str]] = []
        enable_unreadable_checks(checks, text, fx)
        return checks

    def log_install(self, fx: dict[str, Path]) -> None:
        """Запись `pi install` в журнал подставки (строка JSON, как её пишет подставка)."""

        rec = {"agent": str(fx["enable_root"] / ".store"), "argv": ["install", ENABLE_PKG]}
        with (fx["home"] / PI_LOG_NAME).open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    def test_guard_result_passes(self):
        # включение состоялось (guard глушит только докачку), pi-команд нет, причина в статусе
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            restore_registry_mode(fx, "enable-unreadable")
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), ENABLE_UNREADABLE_CHECKS)

    def test_success_report_fails(self):
        # мутация «убрать guard» (ветка включения): докачка запустила бы pi install на
        # недоступный путь (код 0 и «Installed», пакет остался бы без докачки), а включение
        # рапортовало бы успех без причины — «Хранилище включено…» важнее причины
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            self.log_install(fx)
            restore_registry_mode(fx, "enable-unreadable")
            checks = self.check(fx, fake_stream(markers=(M_STORE_OFF, M_STORE_CONFIRM, M_STORE_ON)))
            self.assertEqual(len(failures(checks)), 3)

    def test_status_missing_fails_own_check(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            restore_registry_mode(fx, "enable-unreadable")
            checks = self.check(fx, fake_stream(markers=(M_STORE_OFF, M_STORE_CONFIRM)))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_ENABLE_UNREADABLE, failures(checks)[0])

    def test_not_enabled_fails(self):
        # guard глушит ТОЛЬКО докачку: включения не состоялось (нет связи) — диск падает
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            restore_registry_mode(fx, "enable-unreadable")
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("включение состоялось", failures(checks)[0])

    def test_registry_written_fails(self):
        # реестр пишут сами pi-команды, а не pi-env: guard не имеет права дописать
        # объявление сам
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            restore_registry_mode(fx, "enable-unreadable")
            write_json(fx["enable_root"] / ".store" / "settings.json", {"packages": [ENABLE_PKG]})
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("реестр", failures(checks)[0])

    @unittest.skipIf(os.geteuid() == 0,
                     "root не слушает права: chmod 000 не ограничивает доступ")
    def test_cleanup_not_run_fails(self):
        # setup снял права, cleanup не вернул: реестр нечитаем для следующей фазы
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            try:
                checks = self.check(fx, self.healthy_text())
                self.assertEqual(len(failures(checks)), 2)
                self.assertIn("cleanup", failures(checks)[1])
            finally:
                restore_registry_mode(fx, "enable-unreadable")

    def test_setup_state(self):
        # до фазы: общий корень фазы наполнен (включение не первое), реестр существует
        # но без прав, окружение в своём состоянии, журнал пуст
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            reg = fx["enable_root"] / ".store" / "settings.json"
            self.assertEqual(reg.stat().st_mode & 0o777, 0)
            self.assertTrue((fx["enable_root"] / ".store" / "npm" / "node_modules"
                             / ENABLE_PKG_NAME / "package.json").is_file())
            self.assertFalse((fx["enable_root"] / ENV_NAME / "npm").is_symlink())
            restore_registry_mode(fx, "enable-unreadable")
            self.assertEqual(read_json(reg).get("packages"), [])
            self.assertEqual(read_json(fx["enable_root"] / ENV_NAME / "settings.json")
                             .get("packages"), [ENABLE_PKG])
            self.assertEqual(read_pi_log(fx), [])

    def test_root_guard_skips_under_root(self):
        self.assertIsNotNone(phase_skip_reason("enable-unreadable", euid=0))
        self.assertIsNone(phase_skip_reason("enable-unreadable", euid=1000))
        self.assertIn("enable-unreadable", ROOT_SENSITIVE_PHASES)

    def test_steps_gate_confirm_and_status(self):
        steps = steps_enable_unreadable()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_STORE_OFF, None, M_STORE_CONFIRM,
                          M_ENABLE_UNREADABLE, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(keys.count("E"), 1)
        self.assertEqual(keys.count(ENTER), 2)
        self.assertFalse(any(s.hook is not None for s in steps),
                         "состояние реестра фазы ставит setup, а не нажатия")

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("enable-unreadable", names)
        self.assertLess(names.index("store-unreadable-ext"), names.index("enable-unreadable"))
        self.assertLess(names.index("enable-unreadable"), names.index("off"))
        self.assertNotIn("enable-unreadable", PHASE_DEPS,
                         "фаза живёт на своём корне песочницы — зависимостей нет")
        needles = next(ns for name, _, ns in PHASES if name == "enable-unreadable")
        for marker in (M_STORE_OFF, M_STORE_CONFIRM, M_ENABLE_UNREADABLE):
            self.assertIn(marker, needles)
        self.assertEqual(len(steps_of("enable-unreadable")), 7)


class ConflictUnparsableChecksTest(unittest.TestCase):
    """Фаза `conflict-unparsable` не вакуумна: ложный рапорт разрешения, полуперевисанные
    объявления, тронутый реестр и pi-команды в неразбираемый реестр роняют свои проверки."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)
        apply_phase_setup(fx, "conflict-unparsable")
        return fx

    def healthy_text(self) -> str:
        return fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_UNPARSED))

    def check(self, fx: dict[str, Path], text: str,
              invocations: list[tuple[str, list[str]]] | None = None) -> list[tuple[bool, str]]:
        checks: list[tuple[bool, str]] = []
        conflict_unparsable_checks(checks, text, fx, invocations or [])
        return checks

    def test_guard_result_passes(self):
        # итог полного прогона после фазы: guard отказал операции — объявления и реестр
        # целы (trailing commas на месте), pi-команд нет
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), CONFLICT_UNPARSED_CHECKS)

    def test_false_resolved_report_fails(self):
        # мутация «убрать guard»: doResolveConflict поверил бы терпимому разбору (объявления
        # реестра видны), перезаписал бы объявления группы и запустил pi-команды: `pi remove`
        # проигравшего — exit 1 «No matching package» со stack'ом pi в статусе, `pi install`
        # победителя — exit 0 «Installed» и ноль записанных байт (эмпирика pi 1.8.0):
        # рапорт «победитель…» оставил бы хранилище неприведённым
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            write_json(fx["agent"] / "settings.json",
                       {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
            write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED]})
            invocations = [(str(fx["store"]), ["remove", MAIN_PKG]),
                           (str(fx["store"]), ["install", PI_UNPINNED])]
            text = fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_DONE))
            checks = self.check(fx, text, invocations)
            # 5: причина кадра + ложный рапорт + объявления агента + реестр + pi-команды
            # (объявления окружения совпадают с победителем — их проверка проходит)
            self.assertEqual(len(failures(checks)), 5)

    def test_success_report_alone_fails(self):
        # кадр лжёт об разрешении (диск цел): негативная половина падает
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            text = fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM,
                                        M_CONFLICT_UNPARSED, M_CONFLICT_DONE))
            checks = self.check(fx, text)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_CONFLICT_DONE, failures(checks)[0])

    def test_status_missing_fails_own_check(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, fake_stream(markers=(M_CONFLICT_TITLE, M_CONFLICT_CONFIRM)))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_CONFLICT_UNPARSED, failures(checks)[0])

    def test_registry_written_fails(self):
        # guard не имеет права трогать файл сам: дописанное объявление скрыло бы класс
        # «pi не разберёт» (терпимый разбор и строгий — разошлись бы молча)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED]})
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("реестр", failures(checks)[0])

    def test_setup_state(self):
        # до фазы: конфликт (два источника одной идентичности), реестр — trailing commas
        # (терпимый парсер видит объявления, строгий разбор pi падает — файл именно того
        # класса), файл читаем (chmod не нужен: важно содержимое, а не доступ), журнал пуст
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            reg = fx["store"] / "settings.json"
            reg_text = reg.read_text(encoding="utf-8")
            self.assertEqual(reg_text, UNPARSED_REGISTRY_CONFLICT)
            with self.assertRaises(json.JSONDecodeError):
                json.loads(reg_text)
            self.assertNotEqual(reg.stat().st_mode & 0o777, 0)
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [PI_UNPINNED])
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_pi_log(fx), [])

    def test_root_not_sensitive(self):
        # без chmod фаза не вакуумна под root: состояние создаёт содержимое файла, а не права
        self.assertNotIn("conflict-unparsable", ROOT_SENSITIVE_PHASES)
        self.assertIsNone(phase_skip_reason("conflict-unparsable", euid=0))

    def test_steps_shape(self):
        # гейты и клавиши — как у `conflict`, но hook'а нет: состояние ставит setup
        steps = steps_conflict_unparsable()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_EXT, None, M_CONFLICT_TITLE, None,
                          M_CONFLICT_CONFIRM, None, M_CONFLICT_UNPARSED, None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(keys.count("S"), 1)
        self.assertEqual(keys.count(ENTER), 2)
        self.assertFalse(any(s.hook is not None for s in steps),
                         "состояние фазы ставит setup, а не нажатия: файл читаем, важно содержимое")

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("conflict-unparsable", names)
        self.assertLess(names.index("conflict-unreadable"), names.index("conflict-unparsable"))
        self.assertLess(names.index("conflict-unparsable"), names.index("registry-empty"))
        self.assertEqual(PHASE_DEPS["conflict-unparsable"], ("on",))
        needles = next(ns for name, _, ns in PHASES if name == "conflict-unparsable")
        for marker in (M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_UNPARSED):
            self.assertIn(marker, needles)
        self.assertEqual(len(steps_of("conflict-unparsable")), 11)


class EnableUnparsableChecksTest(unittest.TestCase):
    """Фаза `enable-unparsable` не вакуумна: рапорт успеха без причины, запущенная
    докачка, несостоявшееся включение и тронутый реестр роняют свои проверки."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        apply_phase_setup(fx, "enable-unparsable")
        return fx

    def enable_done_fs(self, fx: dict[str, Path]) -> None:
        """Итог включения: связи на месте (guard глушит только докачку)."""

        env = fx["enable_root"] / ENV_NAME
        store = fx["enable_root"] / ".store"
        (env / "npm").symlink_to(store / "npm", target_is_directory=True)
        (store / "models").mkdir(parents=True, exist_ok=True)
        (store / "models" / "models.json").write_text('{"providers": {}}', encoding="utf-8")
        (env / "models.json").symlink_to(store / "models" / "models.json")

    def healthy_text(self) -> str:
        return fake_stream(markers=(M_STORE_OFF, M_STORE_CONFIRM, M_ENABLE_UNPARSED))

    def check(self, fx: dict[str, Path], text: str) -> list[tuple[bool, str]]:
        checks: list[tuple[bool, str]] = []
        enable_unparsable_checks(checks, text, fx)
        return checks

    def log_install(self, fx: dict[str, Path]) -> None:
        """Запись `pi install` в журнал подставки (строка JSON, как её пишет подставка)."""

        rec = {"agent": str(fx["enable_root"] / ".store"), "argv": ["install", ENABLE_PKG]}
        with (fx["home"] / PI_LOG_NAME).open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    def test_guard_result_passes(self):
        # включение состоялось (guard глушит только докачку), pi-команд нет, причина в статусе
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), ENABLE_UNPARSED_CHECKS)

    def test_success_report_fails(self):
        # мутация «убрать guard» (ветка включения): докачка запустила бы pi install на
        # неразбираемый реестр (exit 0 «Installed», ноль записанных байт — эмпирика
        # pi 1.8.0): пакет остался бы без докачки молча, а включение рапортовало бы
        # успех без причины — «Хранилище включено…» важнее причины
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            self.log_install(fx)
            checks = self.check(fx, fake_stream(markers=(M_STORE_OFF, M_STORE_CONFIRM, M_STORE_ON)))
            self.assertEqual(len(failures(checks)), 3)

    def test_status_missing_fails_own_check(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            checks = self.check(fx, fake_stream(markers=(M_STORE_OFF, M_STORE_CONFIRM)))
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn(M_ENABLE_UNPARSED, failures(checks)[0])

    def test_not_enabled_fails(self):
        # guard глушит ТОЛЬКО докачку: включения не состоялось (нет связи) — диск падает
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("включение состоялось", failures(checks)[0])

    def test_registry_written_fails(self):
        # реестр пишут сами pi-команды, а не pi-env: guard не имеет права дописать
        # объявление сам — это скрыло бы класс «pi не разберёт»
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            self.enable_done_fs(fx)
            write_json(fx["enable_root"] / ".store" / "settings.json", {"packages": [ENABLE_PKG]})
            checks = self.check(fx, self.healthy_text())
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("реестр", failures(checks)[0])

    def test_setup_state(self):
        # до фазы: общий корень фазы наполнен (включение не первое), реестр существует
        # и именно того класса (терпимый парсер видит, строгий разбор pi падает),
        # окружение в своём состоянии, журнал пуст
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            reg = fx["enable_root"] / ".store" / "settings.json"
            reg_text = reg.read_text(encoding="utf-8")
            self.assertEqual(reg_text, UNPARSED_REGISTRY_ENABLE)
            with self.assertRaises(json.JSONDecodeError):
                json.loads(reg_text)
            self.assertTrue((fx["enable_root"] / ".store" / "npm" / "node_modules"
                             / ENABLE_PKG_NAME / "package.json").is_file())
            self.assertFalse((fx["enable_root"] / ENV_NAME / "npm").is_symlink())
            self.assertEqual(read_json(fx["enable_root"] / ENV_NAME / "settings.json")
                             .get("packages"), [ENABLE_PKG])
            self.assertEqual(read_pi_log(fx), [])

    def test_root_not_sensitive(self):
        # без chmod фаза не вакуумна под root: состояние создаёт содержимое файла, а не права
        self.assertNotIn("enable-unparsable", ROOT_SENSITIVE_PHASES)
        self.assertIsNone(phase_skip_reason("enable-unparsable", euid=0))

    def test_steps_gate_confirm_and_status(self):
        steps = steps_enable_unparsable()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_STORE_OFF, None, M_STORE_CONFIRM,
                          M_ENABLE_UNPARSED, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(keys.count("E"), 1)
        self.assertEqual(keys.count(ENTER), 2)
        self.assertFalse(any(s.hook is not None for s in steps),
                         "состояние реестра фазы ставит setup, а не нажатия")

    def test_phase_wired(self):
        names = [name for name, _, _ in PHASES]
        self.assertIn("enable-unparsable", names)
        self.assertLess(names.index("enable-unreadable"), names.index("enable-unparsable"))
        self.assertLess(names.index("enable-unparsable"), names.index("off"))
        self.assertNotIn("enable-unparsable", PHASE_DEPS,
                         "фаза живёт на своём корне песочницы — зависимостей нет")
        needles = next(ns for name, _, ns in PHASES if name == "enable-unparsable")
        for marker in (M_STORE_OFF, M_STORE_CONFIRM, M_ENABLE_UNPARSED):
            self.assertIn(marker, needles)
        self.assertEqual(len(steps_of("enable-unparsable")), 7)


class NarrowLayoutTest(unittest.TestCase):
    """Узкий кадр: каждый маркер одноколоночной раскладки ловит свою мутацию.

    `M_NARROW_PICK` и `M_NARROW_SPACE_HINT` — позитивная сторона слияния инфо-панели
    в левую колонку (`renderEnvList`/`renderSettings`): без слияния их строк в потоке нет вовсе.
    """

    POSITIVES = (M_NARROW_ENVS, M_NARROW_EXT, M_NARROW_SETTINGS, M_NARROW_ABOUT, M_NARROW_FOOT,
                 M_NARROW_PICK, M_NARROW_SPACE_HINT)
    NEGATIVES = (M_NO_INFO_PATH,)

    @staticmethod
    def stream(*markers: str) -> str:
        return "│".join(markers)

    def test_healthy_stream_passes(self):
        checks: list[tuple[bool, str]] = []
        narrow_layout_checks(checks,
                             self.stream(M_LIST, M_EXT, M_MCP, M_SETTINGS, M_ABOUT, *self.POSITIVES))
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), NARROW_CHECKS)

    def test_each_positive_missing_fails_own_check(self):
        # снятие каждого маркера роняет РОВНО свой check (короткий таб-бар не включился,
        # короткий футер не включился)
        for gone in self.POSITIVES:
            checks: list[tuple[bool, str]] = []
            narrow_layout_checks(checks,
                                 self.stream(M_LIST, *[m for m in self.POSITIVES if m != gone]))
            self.assertEqual(len(failures(checks)), 1,
                             f"пропажа «{gone}» обязана ронять один check")

    def test_each_negative_present_fails_own_check(self):
        # мутация «двухколоночность включилась» (WIDE_MIN ниже 40): строки правой колонки
        # попадают в поток — каждая отрицательная проверка обязана упасть
        for present in self.NEGATIVES:
            checks: list[tuple[bool, str]] = []
            narrow_layout_checks(checks, self.stream(*self.POSITIVES, present))
            self.assertEqual(len(failures(checks)), 1,
                             f"наличие «{present}» обязано ронять один check")

    def test_narrow_steps_cycle_tabs(self):
        # ↓↓ (панель в режим «Создать» — её строка видна в окне 40×10) + 5 TAB по вкладкам
        # + Esc; гейты — кадры ПРЕДЫДУЩЕГО TAB, первый TAB гейтится на панели
        steps = steps_narrow()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_NARROW_PICK, M_EXT, M_MCP, M_SETTINGS, M_ABOUT,
                          None, EXIT_MARK])
        keys = [k for step in steps for k in step.keys]
        self.assertEqual(keys.count(TAB), 5)
        self.assertEqual(keys.count(DOWN), 2)
        self.assertIn(ESC, keys)

    def test_narrow_dims_are_fixed(self):
        # размеры фазы «узкий» не зависят от --cols/--rows прогона: в этом её смысл
        args = argparse.Namespace(cols=100, rows=32)
        self.assertEqual(phase_dims("narrow", args), (NARROW_COLS, NARROW_ROWS))
        self.assertEqual(phase_dims("on", args), (100, 32))


class FakePiTest(unittest.TestCase):
    """Подставные `pi`/`npm` песочницы: без них фазы conflict/gap звали бы настоящий pi
    (в CI его нет), а `npm outdated` — сеть."""

    def test_install_and_remove_manipulate_real_fs(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("node недоступен")
        with tempfile.TemporaryDirectory() as d:
            fx = make_fixture(Path(d) / "sandbox")
            store = fx["store"]
            # маркер обвязки: package.json песочницы держит скрипты от ESM-режима репозитория
            self.assertEqual(json.loads((fx["home"] / "bin" / "package.json").read_text()),
                             {"type": "commonjs"})
            (store / "npm").mkdir(parents=True, exist_ok=True)
            write_json(store / "settings.json",
                       {"packages": [MAIN_PKG, ENV_PKG, "git:github.com/acme/main-ext"]})
            log = fx["home"] / PI_LOG_NAME
            env = {**os.environ, "PI_CODING_AGENT_DIR": str(store), "PIENV_PI_LOG": str(log)}
            pi = fx["home"] / "bin" / "pi"

            r = subprocess.run([node, str(pi), "remove", MAIN_PKG], env=env,
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(read_json(store / "settings.json").get("packages"),
                             [ENV_PKG, "git:github.com/acme/main-ext"])
            self.assertFalse((store / "npm" / "node_modules" / "main-pkg").exists())

            r = subprocess.run([node, str(pi), "install", PI_UNPINNED], env=env,
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(read_json(store / "settings.json").get("packages"),
                             [ENV_PKG, "git:github.com/acme/main-ext", PI_UNPINNED])
            pkg = read_json(store / "npm" / "node_modules" / "main-pkg" / "package.json")
            self.assertEqual(pkg.get("name"), "main-pkg")

            # журнал: каталог агента и аргументы каждого вызова — по чем сверяет прогон
            records = read_pi_log(fx)
            self.assertEqual([rec for rec in records],
                             [(str(store), ["remove", MAIN_PKG]),
                              (str(store), ["install", PI_UNPINNED])])

            # служебный вызов (проверка MCP) не должен ронять процесс
            r = subprocess.run([node, str(pi), "mcp", "list", "--json"], env=env,
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0)

    def test_fake_npm_answers_empty_map(self):
        with tempfile.TemporaryDirectory() as d:
            fx = make_fixture(Path(d) / "sandbox")
            npm = fx["home"] / "bin" / "npm"
            r = subprocess.run([str(npm), "outdated", "--json", "--prefix", str(fx["store"])],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads(r.stdout), {})

    def test_child_env_puts_sandbox_bin_first(self):
        with tempfile.TemporaryDirectory() as d:
            fx = make_fixture(Path(d) / "sandbox")
            env = child_env(fx, fx["root"])
            self.assertTrue(env["PATH"].startswith(str(fx["home"] / "bin")))
            self.assertEqual(env["PIENV_PI_LOG"], str(fx["home"] / PI_LOG_NAME))


class SubPageChecksTest(unittest.TestCase):
    """Позитивная сторона PgUp/PgDn ВНЕ reducerMain не вакуумна: каждый маркер ловит свою мутацию.

    Мутации фазы «pgsub»: снятая ветка pageup/pagedown в `trashMachine` (клавиши шага уходят
    в общую машину, кадр не перерисовывается — прогон падает по wait_for), ±PAGE_SIZE→±1
    (выделенная строка — другое имя), круг вместо зажима конца (PgDn×3 вернул бы курсор
    в начало) и scrollTop→0 (строка t30 не попадает в окно [0..27]).
    """

    CHECKED = (M_T01, M_SP1, M_SP2, M_SP3, M_SPUP)

    @staticmethod
    def stream(*markers: str):
        return "│".join(markers)

    def test_healthy_stream_passes(self):
        checks: list[tuple[bool, str]] = []
        sub_page_checks(checks, self.stream(*self.CHECKED))
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), SUB_PAGE_CHECKS)

    def test_each_marker_missing_fails_own_check(self):
        # снятие каждого маркера роняет РОВНО свой check: остальные в потоке есть
        for gone in self.CHECKED:
            checks: list[tuple[bool, str]] = []
            sub_page_checks(checks,
                            self.stream(*[m for m in self.CHECKED if m != gone]))
            self.assertEqual(len(failures(checks)), 1,
                             f"пропажа «{gone}» обязана ронять один check")

    def test_unbound_page_keys_mutation_fails(self):
        # ветка pageup/pagedown снята в trashMachine: клавиши шага не перерисовывают кадр —
        # в потоке только первый кадр суб-экрана («> t01»)
        checks: list[tuple[bool, str]] = []
        sub_page_checks(checks, self.stream(M_T01))
        self.assertEqual(len(failures(checks)), 4)

    def test_page_size_one_mutation_fails(self):
        # ±PAGE_SIZE→±1: PgDn×3 дал курсор 3 («> t04»), PgUp×2 — 1 («> t02»):
        # маркеров страницы и прокрутки в потоке нет
        checks: list[tuple[bool, str]] = []
        sub_page_checks(checks, self.stream(M_T01, "> t02", "> t03", "> t04"))
        self.assertEqual(len(failures(checks)), 4)

    def test_wrap_mutation_fails(self):
        # круг вместо зажима: PgDn×3 (20+10=30 > 29) вернул бы курсор в начало —
        # «> t30» (зажим+прокрутка) и «> t10» (PgUp от конца) пропали бы
        checks: list[tuple[bool, str]] = []
        sub_page_checks(checks, self.stream(M_T01, M_SP1, M_SP2))
        self.assertEqual(len(failures(checks)), 2)

    def test_scroll_broken_mutation_fails(self):
        # scrollTop→0: PgDn/PgUp работают («> t11», «> t21», «> t10» есть), но строка t30
        # (индекс списка 30) в окно [0..27] не попадает — «> t30» в поток не попала бы
        checks: list[tuple[bool, str]] = []
        sub_page_checks(checks, self.stream(M_T01, M_SP1, M_SP2, M_SPUP))
        self.assertEqual(len(failures(checks)), 1)
        self.assertIn("t30", failures(checks)[0])

    def test_pgsub_list_geometry(self):
        # список суб-экрана обязан быть длиннее кадра: заголовок + записи + сепаратор;
        # строка последней записи обязана быть ЗА окном первого кадра — иначе проверка
        # прокрутки вакуумна; «Корзина» обязана быть достижима ↓ за PGSUB_ENVS+2 шагов
        rows = 1 + PGSUB_TRASH + 1          # заголовок + t01..t30 + сепаратор
        content = ROWS - 4                  # CHROME_ROWS = 4 (src/render.ts)
        self.assertGreater(rows, content)
        self.assertGreater(1 + PGSUB_TRASH - 1, content - 1)   # индекс строки t30 > первого окна

    def test_pgsub_phase_wired(self):
        # фаза обязана быть в PHASES (иначе проверка живёт только в тестах)
        names = [name for name, _, _ in PHASES]
        self.assertIn("pgsub", names)
        needles = next(ns for name, _, ns in PHASES if name == "pgsub")
        self.assertIn(M_T01, needles)
        steps = steps_of("pgsub")
        self.assertEqual(steps[0].wait_for, M_LIST)
        self.assertEqual(steps[-1].wait_for, EXIT_MARK)

    def test_pgsub_steps_send_page_keys(self):
        # без шагов с этими байтами проверка фазы «pgsub» была бы вакуумной;
        # курсор обязан доходить до «Корзина»: список = основной + g01..g03 + «Создать» + «Корзина»
        steps = steps_pgsub()
        keys = [k for step in steps for k in step.keys]
        self.assertGreaterEqual(keys.count(CSI_PAGE_DOWN), 3)
        self.assertGreaterEqual(keys.count(CSI_PAGE_UP), 2)
        enter_step = next(s for s in steps if ENTER in s.keys)
        self.assertEqual(enter_step.keys[:PGSUB_ENVS + 2], (DOWN,) * (PGSUB_ENVS + 2))

    def test_pgsub_step_order_and_gates(self):
        # гейт шага читается ДО его клавиш: PgDn×1 уходит из первого кадра суб-экрана
        # (diff не вернёт «> t01» — wait_for=None), PgDn×2 из «> t11», PgDn×3 из «> t21»,
        # PgUp×2 из «> t30», Esc из «> t10» (закрывает суб-экран), второй Esc — выход
        steps = steps_pgsub()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_T01, None, M_SP1, M_SP2, M_SP3, M_SPUP, M_LIST,
                          EXIT_MARK])
        self.assertEqual([s.keys for s in steps],
                         [(), (DOWN,) * (PGSUB_ENVS + 2) + (ENTER,), (), (CSI_PAGE_DOWN,),
                          (CSI_PAGE_DOWN,), (CSI_PAGE_DOWN,), (CSI_PAGE_UP, CSI_PAGE_UP),
                          (ESC,), (ESC,), ()])


class FormPageChecksTest(unittest.TestCase):
    """Позитивная сторона PgUp/PgDn в пикере формы не вакуумна: каждый маркер ловит свою мутацию.

    Мутации фазы «pgform»: снятая ветка pageup/pagedown в `listViewReducer`
    (`src/state-form.ts`; клавиши шага уходят в общую машину, кадр не перерисовывается —
    прогон падает по wait_for), ±PAGE_SIZE→±1 (выделенная строка — другое имя), круг
    вместо зажима конца (PgDn×3 вернул бы курсор в начало) и scrollTop→0 (строка tool30
    не попадает в окно [0..27]). Ветку ни «пагинация» (reducerMain), ни «pgsub»
    (trashMachine) не мутируют — фаза единственная, где она被执行яется.
    """

    CHECKED = (M_FT01, M_FT11, M_FT21, M_FT30, M_FTUP)

    @staticmethod
    def stream(*markers: str):
        return "│".join(markers)

    def test_healthy_stream_passes(self):
        checks: list[tuple[bool, str]] = []
        form_page_checks(checks, self.stream(*self.CHECKED))
        self.assertEqual(failures(checks), [])
        self.assertGreaterEqual(len(checks), FORM_PAGE_CHECKS)

    def test_each_marker_missing_fails_own_check(self):
        # снятие каждого маркера роняет РОВНО свой check: остальные в потоке есть
        for gone in self.CHECKED:
            checks: list[tuple[bool, str]] = []
            form_page_checks(checks,
                             self.stream(*[m for m in self.CHECKED if m != gone]))
            self.assertEqual(len(failures(checks)), 1,
                             f"пропажа «{gone}» обязана ронять один check")

    def test_unbound_page_keys_mutation_fails(self):
        # ветка pageup/pagedown снята в listViewReducer: клавиши шага не перерисовывают
        # кадр — в потоке только первый кадр пикера («>   tool01»)
        checks: list[tuple[bool, str]] = []
        form_page_checks(checks, self.stream(M_FT01))
        self.assertEqual(len(failures(checks)), 4)

    def test_page_size_one_mutation_fails(self):
        # ±PAGE_SIZE→±1: PgDn×3 дал курсор 3 («>   tool04»), PgUp×2 — 1 («>   tool02»):
        # маркеров страницы и прокрутки в потоке нет
        checks: list[tuple[bool, str]] = []
        form_page_checks(checks,
                         self.stream(M_FT01, ">   tool02", ">   tool03", ">   tool04"))
        self.assertEqual(len(failures(checks)), 4)

    def test_wrap_mutation_fails(self):
        # круг вместо зажима: PgDn×3 (20+10=30 > 29) вернул бы курсор в начало —
        # «>   tool30» (зажим+прокрутка) и «>   tool10» (PgUp от конца) пропали бы
        checks: list[tuple[bool, str]] = []
        form_page_checks(checks, self.stream(M_FT01, M_FT11, M_FT21))
        self.assertEqual(len(failures(checks)), 2)

    def test_scroll_broken_mutation_fails(self):
        # scrollTop→0: PgDn/PgUp работают («>   tool11», «>   tool21», «>   tool10» есть),
        # но строка tool30 (индекс списка 30) в окно [0..27] не попадает — «>   tool30»
        # в поток не попала бы
        checks: list[tuple[bool, str]] = []
        form_page_checks(checks, self.stream(M_FT01, M_FT11, M_FT21, M_FTUP))
        self.assertEqual(len(failures(checks)), 1)
        self.assertIn("tool30", failures(checks)[0])

    def test_pgform_list_geometry(self):
        # список пикера обязан быть длиннее кадра: заголовок + инструменты;
        # строка последнего инструмента обязана быть ЗА окном первого кадра —
        # иначе проверка прокрутки вакуумна
        rows = 1 + PGFORM_TOOLS          # заголовок + tool01..tool30
        content = ROWS - 4                # CHROME_ROWS = 4 (src/render.ts)
        self.assertGreater(rows, content)
        self.assertGreater(1 + PGFORM_TOOLS - 1, content - 1)   # индекс строки tool30 > первого окна

    def test_pgform_phase_wired(self):
        # фаза обязана быть в PHASES (иначе проверка живёт только в тестах)
        names = [name for name, _, _ in PHASES]
        self.assertIn("pgform", names)
        needles = next(ns for name, _, ns in PHASES if name == "pgform")
        self.assertIn(M_FT01, needles)
        steps = steps_of("pgform")
        self.assertEqual(steps[0].wait_for, M_LIST)
        self.assertEqual(steps[-1].wait_for, EXIT_MARK)

    def test_pgform_steps_send_page_keys(self):
        # без шагов с этими байтами проверка фазы «pgform» была бы вакуумной;
        # курсор обязан доходить до строки «Свои инструменты» формы: ROW_TOOLS = 4
        steps = steps_pgform()
        keys = [k for step in steps for k in step.keys]
        self.assertGreaterEqual(keys.count(CSI_PAGE_DOWN), 3)
        self.assertGreaterEqual(keys.count(CSI_PAGE_UP), 2)
        form_step = next(s for s in steps if len(s.keys) == 5)
        self.assertEqual(form_step.keys[:4], (DOWN,) * 4)
        self.assertEqual(form_step.keys[4], ENTER)

    def test_pgform_step_order_and_gates(self):
        # гейт шага читается ДО его клавиш: PgDn×1 уходит из первого кадра пикера
        # (diff не вернёт «>   tool01» — wait_for=None), PgDn×2 из «>   tool11», PgDn×3
        # из «>   tool21» (зажим конца даёт «>   tool30»), PgUp×2 — из «>   tool30»,
        # Esc из «>   tool10» (закрывает пикер), Esc — форму, Esc — выход
        steps = steps_pgform()
        self.assertEqual([s.wait_for for s in steps],
                         [M_LIST, None, M_FORM_ROW, None, M_FT01, None, M_FT11, M_FT21,
                          M_FT30, M_FTUP, M_LIST, None, EXIT_MARK])
        self.assertEqual([s.keys for s in steps],
                         [(), (DOWN, ENTER), (), (DOWN,) * 4 + (ENTER,), (),
                          (CSI_PAGE_DOWN,), (CSI_PAGE_DOWN,), (CSI_PAGE_DOWN,),
                          (CSI_PAGE_UP, CSI_PAGE_UP),
                          (ESC,), (ESC,), (ESC,), ()])


def synthetic_signal_phase(tmp: Path, *, dir_name: str, fixture_text: str, marker: str,
                           errtext: str | None = None, exit_code: int | None = 130,
                           signaled: int | None = None, sleep_pid: int | None = None,
                           sh_pgid: int | None = None, mutate_pid: int | None = None,
                           tree_alive: bool = True,
                           original_text: str | None = None,
                           rebuild_warning: bool = False,
                           dist_stale: bool = False,
                           dist_equal: bool = False) -> HangupPhaseRun:
    """Синтетический HangupPhaseRun фазы mutate (`hangup`/`sigint`) без PTY.

    Мёртвые pid — реально завершённые и уже собранные потомки, «живой» — этот
    процесс; `mutate_pid` по умолчанию — pid, которого не существует (2**30 выше
    любого pid): он не опрашивается в /proc, только сравнивается с pgid.
    `original_text` — эталон для проверки восстановления (по умолчанию — содержимое
    fixture: мутация «fixture не восстановлен» передаёт мутированный `fixture_text`
    и чистый `original_text`). `rebuild_warning` — в stderr процесса есть
    предупреждение про провал пересборки; `dist_stale` — dist не переписан
    (mtime старше снимка до фазы); `dist_equal` — mtime ровно равен снимку (файл
    вообще не переписывали: строгое «>» не должно пропускать это вакуумно — «не
    переписан» и «переписан» под «>=» неразличимы). Общее для HangupChecksTest
    и SigintChecksTest: одна фабрика — один набор мутаций на две фазы.
    """

    no_process_pid = 2**30
    ddir = tmp / dir_name
    ddir.mkdir(parents=True, exist_ok=True)
    fixture = ddir / "fixture.txt"
    fixture.write_text(fixture_text, encoding="utf-8")
    errlog = ddir / "mutate.err"
    default_err = f"mutate: мутация применена\n{marker}, файл восстановлен из копии\n"
    if rebuild_warning:
        default_err += ("mutate: ВНИМАНИЕ: пересборка dist не удалась (код 1) — "
                        "dist может содержать мутированную сборку\n")
    errlog.write_text(errtext if errtext is not None else default_err, encoding="utf-8")
    # dist под пересборку: mtime управляется мутациями («застарел» — старше, «равен» —
    # ровно снимок). Метки фиксированные и точно представимые (1000.0/2000.0/500.0):
    # с time.time() кейс «равно» мог бы разъехаться на 1 ulp через ns-округление,
    # и строгое «>» стало бы непроверяемым
    dist_file = tmp / "dist" / "index.js"
    dist_file.parent.mkdir(parents=True, exist_ok=True)
    dist_file.write_text("// dist\n", encoding="utf-8")
    dist_before = 1000.0
    at = 2000.0
    if dist_stale:
        at = 500.0
    elif dist_equal:
        at = dist_before
    os.utime(dist_file, (at, at))
    dead: list[int] = []
    for _ in range(2):
        pid = os.fork()
        if pid == 0:
            os._exit(0)
        os.waitpid(pid, 0)
        dead.append(pid)
    obs: dict[str, int | bool] = {
        "mutate_pid": no_process_pid if mutate_pid is None else mutate_pid,
        "sleep_pid": dead[0] if sleep_pid is None else sleep_pid,
        "sh_pgid": dead[1] if sh_pgid is None else sh_pgid,
        "tree_alive": tree_alive,
    }
    run = HangupRun(chunks=[], pid=os.getpid(), exit_code=exit_code, signaled=signaled)
    return HangupPhaseRun(
        run=run, obs=obs, fixture=fixture,
        original=(fixture_text if original_text is None else original_text).encode("utf-8"),
        errlog=errlog, dist=dist_file, dist_before=dist_before)


class HangupChecksTest(unittest.TestCase):
    """Не-вакуумность `hangup_checks`: каждая мутация пути hangup роняет ровно свой check.

    Синтетический HangupPhaseRun (без PTY, фабрика `synthetic_signal_phase`): мёртвые
    pid — реальные завершённые и собранные потомки, «живой» — этот процесс. Мутации
    повторяют сорванные пути фазы: нет маркера (SIGHUP ушёл бы без handler'а), выход
    сигналом ядра (handler не сработал), pgid не разделены (нет detached — дерево
    убил бы fg-сигнал ядра, а не killRunGroup), дерево живо (handler не снял группу),
    fixture не восстановлен, дерево не жило до сигнала (иначе «мертво после» вакуумно).
    """

    # pid, которого не существует: mutate_pid не опрашивается в /proc, только
    # сравнивается с pgid — гарантированно «не процесс» (2**30 выше любого pid)
    NO_PROCESS_PID = 2**30

    def make_phase(self, tmp: Path, *, errtext: str | None = None,
                   exit_code: int | None = 130, signaled: int | None = None,
                   sleep_pid: int | None = None, sh_pgid: int | None = None,
                   mutate_pid: int | None = None, tree_alive: bool = True,
                   fixture_text: str | None = None,
                   original_text: str | None = None,
                   rebuild_warning: bool = False,
                   dist_stale: bool = False,
                   dist_equal: bool = False) -> HangupPhaseRun:
        return synthetic_signal_phase(
            tmp, dir_name="hangup",
            fixture_text=HANGUP_FIXTURE_TEXT if fixture_text is None else fixture_text,
            marker=HANGUP_MARKER, errtext=errtext, exit_code=exit_code, signaled=signaled,
            sleep_pid=sleep_pid, sh_pgid=sh_pgid, mutate_pid=mutate_pid, tree_alive=tree_alive,
            original_text=original_text,
            rebuild_warning=rebuild_warning, dist_stale=dist_stale, dist_equal=dist_equal)

    def test_healthy_synthetic_passes(self):
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            hangup_checks(checks, self.make_phase(Path(d)))
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), HANGUP_CHECKS)

    def test_marker_missing_fails_own_check(self):
        # handler не поймал SIGHUP: маркера в stderr нет — падает РОВНО проверка маркера
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), errtext="mutate: мутация применена\n")
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("маркер в stderr", failures(checks)[0])

    def test_kernel_signal_exit_fails_own_check(self):
        # процесс убит сигналом ядра (handler не сработал), остальное «здорово» —
        # падает РОВНО проверка кода выхода
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), exit_code=None, signaled=1)
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("кодом 130", failures(checks)[0])

    def test_not_detached_fails_own_check(self):
        # мутация «убрать detached»: sh остался бы в группе mutate — pgid совпали, и
        # «дерево мертво» объяснялось бы fg-сигналом ядра, а не killRunGroup handler'а
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d))
            phase.obs["mutate_pid"] = phase.obs["sh_pgid"]
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("detached", failures(checks)[0])

    def test_sleep_alive_fails_own_check(self):
        # handler снял только sh: внук жив — падает РОВНО проверка внука
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), sleep_pid=os.getpid())
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("внук", failures(checks)[0])

    def test_sh_alive_fails_own_check(self):
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), sh_pgid=os.getpid())
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("лидер группы", failures(checks)[0])

    def test_tree_not_alive_before_fails_own_check(self):
        # дерево никогда не жило: «мертво после» вакуумно — падает РОВНО предпроверка
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), tree_alive=False)
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("живо до сигнала", failures(checks)[0])

    def test_fixture_not_restored_fails_own_check(self):
        # fixture остался мутированным: handler не восстановил — падает РОВНО проверка
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(
                Path(d), fixture_text="line-one\nMUTATED\nline-three\n",
                original_text=HANGUP_FIXTURE_TEXT)
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("fixture восстановлен", failures(checks)[0])

    def test_rebuild_warning_fails_own_check(self):
        # пересборка провалилась (мёртвый tty уронил бы сборку кодом 1): предупреждение
        # в stderr — падает РОВНО проверка пересборки; без неё dist остался бы от
        # мутированной сборки, а остальные проверки прошли бы
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), rebuild_warning=True)
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("пересборка", failures(checks)[0])

    def test_dist_stale_fails_own_check(self):
        # dist не переписан (mtime старше снимка до фазы): пересборка не состоялась —
        # падает РОВНО проверка свежести (без mtime «пересборку не вызвали» прошло бы
        # вакуумно: предупреждения нет, и остальные проверки зелёные)
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), dist_stale=True)
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("dist свежий", failures(checks)[0])

    def test_dist_equal_fails_own_check(self):
        # mtime ровно равен снимку: файл вообще не переписывали — строгое «>» не должно
        # пропустить это вакуумно (под «>=» «не переписан» неразличим с «переписан» —
        # именно вакуумный проход вскрыла мутация «handler не ловит сигнал»)
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), dist_equal=True)
            hangup_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("dist свежий", failures(checks)[0])

    def test_proc_stat_state_parsing(self):
        # comm со скобками и пробелами: состояние — после ПОСЛЕДНЕЙ ')' (как /proc)
        self.assertEqual(proc_stat_state("1234 (node) S 1 1234 0 -1 4194560"), "S")
        self.assertEqual(proc_stat_state("1234 (my (weird) proc) Z 1"), "Z")
        self.assertEqual(proc_stat_state("1234 (a b) R"), "R")
        self.assertIsNone(proc_stat_state("без скобок"))
        self.assertIsNone(proc_stat_state("1234 (a)"))
        self.assertIsNotNone(proc_state(os.getpid()))
        self.assertIsNone(proc_state(self.NO_PROCESS_PID))
        self.assertTrue(proc_dead(None))
        self.assertTrue(proc_dead("Z"))
        self.assertTrue(proc_dead("X"))
        self.assertFalse(proc_dead("S"))
        self.assertFalse(proc_dead("R"))

    def test_marker_tied_to_mutate_script(self):
        # маркер фазы — строка handler'а `scripts/mutate.mjs`: связь с источником,
        # чтобы правка списка сигналов или шаблона console.error была видна тесту
        src = (REPO / "scripts" / "mutate.mjs").read_text(encoding="utf-8")
        signals = re.search(r"for \(const signal of \[([^\]]+)\]\)", src)
        self.assertIsNotNone(signals, "в mutate.mjs нет списка сигналов handler'а")
        self.assertIn("mutate: получен ${signal}", src)
        prefix, _, sig = HANGUP_MARKER.partition("получен ")
        self.assertEqual(prefix, "mutate: ")
        self.assertIn(f"'{sig}'", signals.group(1))
        # проверка пересборки ищет строку предупреждения `scripts/mutate.mjs`
        self.assertIn("пересборка dist не удалась", src)

    def test_hangup_phase_wired(self):
        # фаза обязана быть в PHASES (иначе проверка живёт только в тестах); она
        # независима: свой каталог, без зависимостей (в отличие от фаз реестра)
        names = [name for name, _, _ in PHASES]
        self.assertIn("hangup", names)
        needles = next(ns for name, _, ns in PHASES if name == "hangup")
        self.assertIn(HANGUP_MARKER, needles)
        self.assertEqual(select_phases("hangup"),
                         tuple(p for p in PHASES if p[0] == "hangup"))
        self.assertNotIn("hangup", PHASE_DEPS)
        # setup пересоздаёт каталог с fixture: сорванный путь mutate мог оставить
        # мутированный fixture — фаза обязана стартовать с известного состояния
        with tempfile.TemporaryDirectory() as d:
            fx = make_fixture(Path(d) / "sandbox")
            hdir = fx["hangup"]
            hdir.mkdir(parents=True, exist_ok=True)
            (hdir / "fixture.txt").write_text("MUTATED-остаток", encoding="utf-8")
            apply_phase_setup(fx, "hangup")
            self.assertEqual((hdir / "fixture.txt").read_text(encoding="utf-8"),
                             HANGUP_FIXTURE_TEXT)


class SigintChecksTest(unittest.TestCase):
    """Не-вакуумность `sigint_checks`: каждая мутация пути Ctrl+C роняет ровно свой check.

    Стенд тот же, что у `hangup`, путь доставки — другой: \x03 в master превращает
    ядро (ISIG) в SIGINT fg-группы терминала, а detached-дерево fg-сигнал не получает.
    Мутации повторяют сорванные пути фазы: нет маркера (SIGINT ушёл бы без handler'а —
    дефолтное действие ядра), выход сигналом ядра (handler не сработал), pgid не
    разделены (нет detached — дерево убил бы fg-сигнал ядра сам, а не killRunGroup),
    дерево живо (handler не снял группу), fixture не восстановлен, дерево не жило до
    сигнала (иначе «мертво после» вакуумно). Фабрика — общая с HangupChecksTest.
    """

    NO_PROCESS_PID = 2**30

    def make_phase(self, tmp: Path, *, errtext: str | None = None,
                   exit_code: int | None = 130, signaled: int | None = None,
                   sleep_pid: int | None = None, sh_pgid: int | None = None,
                   mutate_pid: int | None = None, tree_alive: bool = True,
                   fixture_text: str | None = None,
                   original_text: str | None = None,
                   rebuild_warning: bool = False,
                   dist_stale: bool = False,
                   dist_equal: bool = False) -> HangupPhaseRun:
        return synthetic_signal_phase(
            tmp, dir_name="sigint",
            fixture_text=SIGINT_FIXTURE_TEXT if fixture_text is None else fixture_text,
            marker=SIGINT_MARKER, errtext=errtext, exit_code=exit_code, signaled=signaled,
            sleep_pid=sleep_pid, sh_pgid=sh_pgid, mutate_pid=mutate_pid, tree_alive=tree_alive,
            original_text=original_text,
            rebuild_warning=rebuild_warning, dist_stale=dist_stale, dist_equal=dist_equal)

    def test_healthy_synthetic_passes(self):
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            sigint_checks(checks, self.make_phase(Path(d)))
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), SIGINT_CHECKS)

    def test_marker_missing_fails_own_check(self):
        # handler не поймал SIGINT (дефолтное действие ядра): маркера в stderr нет —
        # падает РОВНО проверка маркера
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), errtext="mutate: мутация применена\n")
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("маркер в stderr", failures(checks)[0])

    def test_kernel_signal_exit_fails_own_check(self):
        # процесс убит сигналом ядра (SIGINT без handler'а), остальное «здорово» —
        # падает РОВНО проверка кода выхода
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), exit_code=None, signaled=2)
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("кодом 130", failures(checks)[0])

    def test_not_detached_fails_own_check(self):
        # мутация «убрать detached»: sh остался бы в группе mutate — pgid совпали, и
        # «дерево мертво» объяснялось бы fg-сигналом ядра, а не killRunGroup handler'а
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d))
            phase.obs["mutate_pid"] = phase.obs["sh_pgid"]
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("detached", failures(checks)[0])

    def test_sleep_alive_fails_own_check(self):
        # handler снял только sh: внук жив — падает РОВНО проверка внука
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), sleep_pid=os.getpid())
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("внук", failures(checks)[0])

    def test_sh_alive_fails_own_check(self):
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), sh_pgid=os.getpid())
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("лидер группы", failures(checks)[0])

    def test_tree_not_alive_before_fails_own_check(self):
        # дерево никогда не жило: «мертво после» вакуумно — падает РОВНО предпроверка
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), tree_alive=False)
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("живо до сигнала", failures(checks)[0])

    def test_fixture_not_restored_fails_own_check(self):
        # fixture остался мутированным: handler не восстановил — падает РОВНО проверка
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(
                Path(d), fixture_text="line-one\nMUTATED\nline-three\n",
                original_text=SIGINT_FIXTURE_TEXT)
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("fixture восстановлен", failures(checks)[0])

    def test_rebuild_warning_fails_own_check(self):
        # пересборка провалилась: предупреждение в stderr — падает РОВНО проверка
        # пересборки (тот же набор, что у hangup: фабрика и signal_checks общие)
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), rebuild_warning=True)
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("пересборка", failures(checks)[0])

    def test_dist_stale_fails_own_check(self):
        # dist не переписан (mtime старше снимка до фазы) — падает РОВНО проверка свежести
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), dist_stale=True)
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("dist свежий", failures(checks)[0])

    def test_dist_equal_fails_own_check(self):
        # mtime ровно равен снимку — строгое «>» не должно пропустить это вакуумно
        # (тот же кейс, что у hangup: фабрика и signal_checks общие)
        with tempfile.TemporaryDirectory() as d:
            checks: list[tuple[bool, str]] = []
            phase = self.make_phase(Path(d), dist_equal=True)
            sigint_checks(checks, phase)
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("dist свежий", failures(checks)[0])

    def test_marker_tied_to_mutate_script(self):
        # маркер фазы — строка handler'а `scripts/mutate.mjs`: связь с источником,
        # чтобы правка списка сигналов или шаблона console.error была видна тесту
        src = (REPO / "scripts" / "mutate.mjs").read_text(encoding="utf-8")
        signals = re.search(r"for \(const signal of \[([^\]]+)\]\)", src)
        self.assertIsNotNone(signals, "в mutate.mjs нет списка сигналов handler'а")
        self.assertIn("mutate: получен ${signal}", src)
        prefix, _, sig = SIGINT_MARKER.partition("получен ")
        self.assertEqual(prefix, "mutate: ")
        self.assertIn(f"'{sig}'", signals.group(1))
        # проверка пересборки ищет строку предупреждения `scripts/mutate.mjs`: правка
        # текста предупреждения была видна тесту, а не только прогону
        self.assertIn("пересборка dist не удалась", src)

    def test_sigint_phase_wired(self):
        # фаза обязана быть в PHASES (иначе проверка живёт только в тестах); она
        # независима: свой каталог, без зависимостей (в отличие от фаз реестра)
        names = [name for name, _, _ in PHASES]
        self.assertIn("sigint", names)
        needles = next(ns for name, _, ns in PHASES if name == "sigint")
        self.assertIn(SIGINT_MARKER, needles)
        self.assertEqual(select_phases("sigint"),
                         tuple(p for p in PHASES if p[0] == "sigint"))
        self.assertNotIn("sigint", PHASE_DEPS)
        # setup пересоздаёт каталог с fixture: сорванный путь mutate мог оставить
        # мутированный fixture — фаза обязана стартовать с известного состояния
        with tempfile.TemporaryDirectory() as d:
            fx = make_fixture(Path(d) / "sandbox")
            sdir = fx["sigint"]
            sdir.mkdir(parents=True, exist_ok=True)
            (sdir / "fixture.txt").write_text("MUTATED-остаток", encoding="utf-8")
            apply_phase_setup(fx, "sigint")
            self.assertEqual((sdir / "fixture.txt").read_text(encoding="utf-8"),
                             SIGINT_FIXTURE_TEXT)


class FingerprintTest(unittest.TestCase):
    def test_symlink_dir_and_content_are_distinguished(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d) / "agent"
            (base / "npm").mkdir(parents=True)
            (base / "git").symlink_to(base / "npm", target_is_directory=True)
            (base / "settings.json").write_text('{"packages": []}', encoding="utf-8")
            (base / "mcp.json").write_text('{"servers": {}}', encoding="utf-8")

            before = fingerprint([base])
            self.assertEqual(before[f"{base}:npm"], "dir")
            self.assertTrue(before[f"{base}:git"].startswith("symlink->"))
            self.assertNotEqual(before[f"{base}:mcp.json"], "missing")

            (base / "mcp.json").write_text('{"servers": {"x": 1}}', encoding="utf-8")
            self.assertNotEqual(fingerprint([base])[f"{base}:mcp.json"],
                                before[f"{base}:mcp.json"])

            rm(base / "npm")
            self.assertEqual(fingerprint([base])[f"{base}:npm"], "missing")


class LiveFixtureTest(unittest.TestCase):
    """Подставные «живые» каталоги (карточка «Проверка „живые каталоги не тронуты“
    в CI вакантна»): фикстура даёт снимку содержимое на любой машине — на раннере
    нет ни живых `PI_CODING_AGENT_DIR`/`PI_ENV_ROOT`, ни `~/.pi/agent` / `~/.pi-env`,
    и `live_dirs()` возвращал пустой список: проверка сравнивала два пустых
    снимка и была вакантной.
    """

    KEYS = ("PI_CODING_AGENT_DIR", "PI_ENV_ROOT")

    def setUp(self):
        self._saved = {k: os.environ.get(k) for k in self.KEYS}

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def clear_env(self):
        for k in self.KEYS:
            os.environ.pop(k, None)

    def test_fixture_gives_substantive_snapshot(self):
        self.clear_env()
        with pinned_live_dirs() as base:
            watched = live_dirs()
            self.assertEqual(watched, [base / "agent", base / "root"])
            snap = fingerprint(watched)
            # Снимок содержательный, не два пустых словаря: пакетные корни
            # подставного агента — каталоги, конфиги — хеши.
            agent = base / "agent"
            self.assertTrue(snap)
            self.assertEqual(snap[f"{agent}:npm"], "dir")
            self.assertEqual(snap[f"{agent}:git"], "dir")
            self.assertNotEqual(snap[f"{agent}:settings.json"], "missing")
            self.assertNotEqual(snap[f"{agent}:models.json"], "missing")

    def test_damage_to_stand_in_changes_snapshot(self):
        # Мутация-доказательство: тот самый дефект, который регрессия обязана
        # ловить — диалог «Хранилища» переносит npm/ подставного агента в
        # симлинк. Снимок обязан его заметить (иначе проверка вакантна даже
        # с фикстурой).
        self.clear_env()
        with pinned_live_dirs() as base:
            agent = base / "agent"
            watched = live_dirs()
            before = fingerprint(watched)
            (agent / "npm").rename(agent / "npm-moved")
            os.symlink(agent / "npm-moved", agent / "npm")
            after = fingerprint(watched)
            self.assertNotEqual(before, after)
            self.assertEqual([k for k in before if before[k] != after[k]],
                             [f"{agent}:npm"])
            self.assertTrue(after[f"{agent}:npm"].startswith("symlink->"))

    def test_env_pinned_for_duration_then_restored(self):
        # Закрепление перезаписывает настоящие значения (герметичность: снимок
        # не зависит от состояния машины), а после выхода из контекста
        # прежние значения возвращены.
        os.environ["PI_CODING_AGENT_DIR"] = "/real/agent"
        os.environ["PI_ENV_ROOT"] = "/real/root"
        with pinned_live_dirs() as base:
            self.assertEqual(os.environ["PI_CODING_AGENT_DIR"], str(base / "agent"))
            self.assertEqual(os.environ["PI_ENV_ROOT"], str(base / "root"))
            self.assertEqual(live_dirs(), [base / "agent", base / "root"])
            self.assertTrue(base.is_dir())
        self.assertEqual(os.environ["PI_CODING_AGENT_DIR"], "/real/agent")
        self.assertEqual(os.environ["PI_ENV_ROOT"], "/real/root")
        self.assertFalse(base.exists())

    def test_env_unset_before_stays_unset_after(self):
        # Сценарий раннера: переменных не было — после прогона их снова нет
        # (оставить — значит закрепить пути фикстуры на процессе-вызывающем).
        self.clear_env()
        with pinned_live_dirs():
            self.assertIn("PI_CODING_AGENT_DIR", os.environ)
            self.assertIn("PI_ENV_ROOT", os.environ)
        self.assertNotIn("PI_CODING_AGENT_DIR", os.environ)
        self.assertNotIn("PI_ENV_ROOT", os.environ)

    def test_fixture_removed_on_exception(self):
        # Падение прогона не должно оставлять временный каталог и закрепление.
        self.clear_env()
        base = None
        with self.assertRaises(RuntimeError):
            with pinned_live_dirs() as b:
                base = b
                raise RuntimeError("прогон упал")
        self.assertFalse(base.exists())
        self.assertNotIn("PI_CODING_AGENT_DIR", os.environ)
        self.assertNotIn("PI_ENV_ROOT", os.environ)

    def test_main_pins_live_dirs(self):
        # Обвязка: main обязан держать тело прогона внутри pinned_live_dirs —
        # мутация «убрать вызов» в юнит-тестах не ловится (полный прогон
        # бинаря его ловит, но unittest-шаг его не гоняет).
        src = (REPO / "demo" / "ptycheck.py").read_text(encoding="utf-8")
        self.assertIn("with pinned_live_dirs():", src)
        self.assertIn("watched = live_dirs()", src)


class StoreChecksTest(unittest.TestCase):
    def sandbox(self, tmp: str) -> dict[str, Path]:
        return make_fixture(Path(tmp) / "sandbox")

    def test_linked_state_passes_linked_checks(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            link_store(fx)
            checks: list[tuple[bool, str]] = []
            store_linked_checks(checks, fx)
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), LINKED_CHECKS)

    def test_off_checks_are_not_vacuous_on_linked_state(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            link_store(fx)
            checks: list[tuple[bool, str]] = []
            store_off_checks(checks, fx)
            self.assertTrue(failures(checks))

    def test_unlinked_state_passes_off_checks(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            link_store(fx)
            unlink_store(fx)
            checks: list[tuple[bool, str]] = []
            store_off_checks(checks, fx)
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), OFF_CHECKS)


class RegistryChecksTest(unittest.TestCase):
    """Кадр состояний реестра вкладки «Расширения»: непусты и позитив, и отрицание."""

    def sandbox(self, tmp: str) -> dict[str, Path]:
        fx = make_fixture(Path(tmp) / "sandbox")
        link_store(fx)  # состояние после «включения»: корни связаны с хранилищем
        return fx

    def check(self, fx: dict[str, Path], text: str, kind: str) -> list[tuple[bool, str]]:
        checks: list[tuple[bool, str]] = []
        registry_frame_checks(checks, text, fx, kind, COLS)
        return checks

    def test_empty_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "empty")
            checks = self.check(fx, fake_stream((M_REGISTRY_EMPTY, M_INSTALL_BTN,
                                                 M_INSTALL_HINT)), "empty")
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_CHECKS["empty"])

    def test_empty_says_not_connected_fails(self):
        # мутация прежнего дефекта: пустой список → «Хранилище не подключено»
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "empty")
            checks = self.check(fx, fake_stream((M_REGISTRY_EMPTY, M_INSTALL_BTN,
                                                 M_STORE_NOT_CONNECTED)), "empty")
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("не подключено", failures(checks)[0])

    def test_dangling_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dangling")
            target = str(fx["store"] / "sub" / "settings.json")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN,
                                                 registry_path_marker(target, COLS),
                                                 M_INSTALL_HINT)), "dangling")
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_CHECKS["dangling"])

    def test_dangling_manual_instead_of_install_fails(self):
        # мутация: installRepairs всегда false — кадр обещает ручную починку вместо установки
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dangling")
            target = str(fx["store"] / "sub" / "settings.json")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN,
                                                 registry_path_marker(target, COLS),
                                                 M_MANUAL_HINT)), "dangling")
            self.assertEqual(len(failures(checks)), 2)

    def test_dangling_gone_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dangling-gone")
            target = str(fx["store"] / "gone" / "settings.json")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN,
                                                 registry_path_marker(target, COLS),
                                                 M_REPAIR_HINT)), "dangling-gone")
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_CHECKS["dangling-gone"])

    def test_dangling_gone_manual_instead_of_repair_fails(self):
        # мутация: вернуть ручную подсказку в ветку висячей ссылки — совет R исчезает из кадра,
        # хотя клавиша чинит именно это состояние (прежний дефект карточки)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dangling-gone")
            target = str(fx["store"] / "gone" / "settings.json")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN,
                                                 registry_path_marker(target, COLS),
                                                 M_MANUAL_HINT)), "dangling-gone")
            self.assertEqual(len(failures(checks)), 2)
            self.assertIn(M_REPAIR_HINT, failures(checks)[0])
            self.assertIn(M_MANUAL_HINT, failures(checks)[1])

    def test_dangling_gone_install_promise_fails(self):
        # мутация: installRepairs всегда true — установка обещана там, где pi ничего не создаст
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dangling-gone")
            target = str(fx["store"] / "gone" / "settings.json")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN,
                                                 registry_path_marker(target, COLS),
                                                 M_INSTALL_HINT)), "dangling-gone")
            self.assertEqual(len(failures(checks)), 2)

    def test_dir_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dir")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN, M_MANUAL_HINT)), "dir")
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_CHECKS["dir"])

    def test_dir_path_leak_fails(self):
        # у каталога нет цели: строка «Реестр: …» обязана отсутствовать
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dir")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN,
                                                 M_REGISTRY_PATH + "/some/path",
                                                 M_MANUAL_HINT)), "dir")
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("Реестр:", failures(checks)[0])

    def test_path_marker_is_the_visible_part_of_the_line(self):
        # раскладка реза — в одном месте с хуком: короткий путь виден целиком, длинный
        # режется по ширине правой колонки (computeLayout при COLS=100: rightWidth 48,
        # минус два пробела строки — 46 видимых символов)
        self.assertEqual(registry_path_marker("/s/settings.json", COLS),
                         "Реестр: /s/settings.json")
        cut = registry_path_marker("/" + "d" * 200, COLS)
        self.assertEqual(len(cut), 46)
        self.assertTrue(cut.startswith(M_REGISTRY_PATH))

    def test_dir_says_empty_registry_fails(self):
        # мутация storeRegistryFileState: каталог не «broken» — кадр звал бы «реестр пуст»
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "dir")
            checks = self.check(fx, fake_stream((M_REGISTRY_EMPTY, M_INSTALL_BTN)), "dir")
            self.assertTrue(failures(checks))

    def test_unreadable_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "unreadable")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN, M_UNREADABLE_HINT)),
                                "unreadable")
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_CHECKS["unreadable"])

    def test_unreadable_old_hint_fails(self):
        # мутация: вернуть старую подсказку в unreadable-ветке — кадр советовал бы
        # «пересоздайте вручную» вместо «восстановите доступ» (пересоздание без прав
        # чтение не возвращает)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "unreadable")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN, M_MANUAL_HINT)), "unreadable")
            self.assertEqual(len(failures(checks)), 2)

    def test_unreadable_path_leak_fails(self):
        # у нечитаемого файла нет цели ссылки: строка «Реестр: …» обязана отсутствовать
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "unreadable")
            checks = self.check(fx, fake_stream((M_REGISTRY_BROKEN, M_UNREADABLE_HINT,
                                                 M_REGISTRY_PATH + "/some/path")), "unreadable")
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("Реестр:", failures(checks)[0])

    def test_unreadable_cleanup_restores_mode(self):
        # cleanup: после фазы режим возвращается (иначе сорванный прогон или --only
        # оставил бы файл без прав); фазы без setup режим не трогают
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)  # link_store уже выполнен внутри sandbox()
            apply_phase_setup(fx, "registry-unreadable")
            reg = fx["store"] / "settings.json"
            self.assertEqual(reg.stat().st_mode & 0o777, 0)
            restore_registry_mode(fx, "registry-unreadable")
            self.assertEqual(reg.stat().st_mode & 0o777, 0o644)
            restore_registry_mode(fx, "on")
            self.assertEqual(reg.stat().st_mode & 0o777, 0o644)

    def corrupt_stream(self, fx: dict[str, Path], extra: tuple[str, ...] = ()) -> str:
        """Полный кадр corrupt-состояния плюс `extra` маркеры (для мутаций)."""

        return fake_stream((M_REGISTRY_BROKEN,
                            registry_path_marker(str(fx["store"] / "settings.json"), COLS),
                            M_CORRUPT_REASON, M_MANUAL_HINT) + extra)

    def test_corrupt_frame_passes(self):
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "corrupt")
            checks = self.check(fx, self.corrupt_stream(fx), "corrupt")
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), REGISTRY_CHECKS["corrupt"])

    def test_corrupt_says_empty_registry_fails(self):
        # мутация прежнего дефекта: неразобранное содержимое → «реестр пуст» — вкладка
        # врала бы о причине (объявлений нет не потому, что их нет, а потому что не разобрать)
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "corrupt")
            checks = self.check(fx, self.corrupt_stream(fx, extra=(M_REGISTRY_EMPTY,)), "corrupt")
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("пуст", failures(checks)[0])

    def test_corrupt_reason_missing_fails(self):
        # мутация: «причина не печатается» — подсказка вела бы к файлу, который на вид исправен
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "corrupt")
            stream = self.corrupt_stream(fx).replace(M_CORRUPT_REASON, "")
            checks = self.check(fx, stream, "corrupt")
            self.assertEqual(len(failures(checks)), 1)
            self.assertIn("прич", failures(checks)[0])

    def test_corrupt_install_promise_fails(self):
        # мутация: установка обещана битому содержимому — pi битый settings.json не
        # перезаписывает (код 0, «Installed», ноль записей): подсказка была бы ложью
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            apply_registry_state(fx, "corrupt")
            stream = self.corrupt_stream(fx).replace(M_MANUAL_HINT, M_INSTALL_HINT)
            checks = self.check(fx, stream, "corrupt")
            self.assertEqual(len(failures(checks)), 2)

    def test_root_guard_skips_unreadable_under_root(self):
        # root не слушает права: фаза под root вакуумна (chmod 000 файл не ограничивает) —
        # её пропуск обязателен; другие фазы гардом не затрагиваются
        self.assertIsNotNone(phase_skip_reason("registry-unreadable", euid=0))
        self.assertIsNone(phase_skip_reason("registry-unreadable", euid=1000))
        self.assertIsNone(phase_skip_reason("registry-dir", euid=0))
        self.assertIn("registry-unreadable", ROOT_SENSITIVE_PHASES)

    def test_main_skips_root_sensitive_phase(self):
        """main пропускает фазу с причиной: run_phase её не зовёт, о пропуске сказано.

        Причина инжектится через `phase_skip_reason` (root для теста не нужен).
        """

        import demo.ptycheck as pc

        stubbed = ("run_phase", "stream_checks", "tab_checks", "csi_checks", "caret_checks",
                   "page_checks", "sub_page_checks", "form_page_checks", "cjk_checks",
                   "store_linked_checks", "store_off_checks",
                   "registry_frame_checks", "repair_checks", "conflict_checks", "gap_checks",
                   "narrow_layout_checks", "compose_checks",
                   "debug_log_check")
        saved = {name: getattr(pc, name) for name in stubbed}
        saved_skip = pc.phase_skip_reason
        ran: list[str] = []

        def fake_run_phase(name_: str, fx_: dict, dist_: Path, args_: argparse.Namespace) -> str:
            ran.append(name_)
            return ""

        out, err = io.StringIO(), io.StringIO()
        try:
            for name in stubbed:
                setattr(pc, name, lambda *a, **k: None)
            setattr(pc, "run_phase", fake_run_phase)
            setattr(pc, "phase_skip_reason",
                    lambda name_, euid=None: "тест" if name_ == "registry-unreadable" else None)
            with tempfile.TemporaryDirectory() as d:
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    code = pc.main(["--dist", str(pc.REPO / "package.json"),
                                    "--sandbox", str(Path(d) / "sandbox"), "--cast",
                                    str(Path(d) / "c.cast"),
                                    "--only", "registry-unreadable"])
        finally:
            for name, value in saved.items():
                setattr(pc, name, value)
            pc.phase_skip_reason = saved_skip
        self.assertEqual(code, 0)
        self.assertEqual(ran, ["on"])
        self.assertIn("пропущена", err.getvalue())

    def test_apply_registry_state_file_states(self):
        # каждое состояние снимает прежнее (файл, симлинк или каталог): фазы делят песочницу
        with tempfile.TemporaryDirectory() as d:
            fx = self.sandbox(d)
            reg = fx["store"] / "settings.json"
            apply_registry_state(fx, "empty")
            self.assertTrue(reg.is_file() and not reg.is_symlink())
            self.assertEqual(read_json(reg), {"packages": []})
            apply_registry_state(fx, "dangling")
            self.assertTrue(reg.is_symlink())
            self.assertTrue((fx["store"] / "sub").is_dir())
            self.assertFalse((fx["store"] / "sub" / "settings.json").exists())
            apply_registry_state(fx, "dangling-gone")
            self.assertTrue(reg.is_symlink())
            self.assertFalse((fx["store"] / "gone").exists())
            apply_registry_state(fx, "dir")
            self.assertTrue(reg.is_dir() and not reg.is_symlink())
            apply_registry_state(fx, "corrupt")
            self.assertTrue(reg.is_file() and not reg.is_symlink())
            # читаемый файл: причина — содержимое, а не права (режим не тронут setup'ом)
            self.assertNotEqual(reg.stat().st_mode & 0o777, 0)
            self.assertEqual(reg.read_text(encoding="utf-8"), "{ не json")
            apply_registry_state(fx, "unreadable")
            self.assertTrue(reg.is_file() and not reg.is_symlink())
            self.assertEqual(reg.stat().st_mode & 0o777, 0)
            apply_registry_state(fx, "restore")
            self.assertEqual(read_json(reg), {"packages": [ENV_PKG, MAIN_PKG]})

    def test_phases_wired(self):
        # фазы реестра обязаны быть в PHASES (иначе проверка живёт только в тестах),
        # между «включением» (нужны связанные корни) и «выключением»
        names = [name for name, _, _ in PHASES]
        self.assertLess(names.index("on"), names.index("registry-empty"))
        self.assertLess(names.index("registry-dir"), names.index("off"))
        for phase in ("registry-empty", "registry-dangling", "registry-dangling-gone",
                      "registry-dir", "registry-unreadable", "registry-corrupt"):
            self.assertIn(phase, PHASE_SETUPS)
            self.assertIn(phase, REGISTRY_MARKERS)
            steps = steps_of(phase)
            self.assertEqual(steps[0].wait_for, M_LIST)
            self.assertIn(TAB, steps[1].keys)
            self.assertEqual(steps[2].wait_for, REGISTRY_MARKERS[phase])
            self.assertIn(ESC, steps[3].keys)
            self.assertEqual(steps[-1].wait_for, EXIT_MARK)
            needles = next(ns for name, _, ns in PHASES if name == phase)
            self.assertIn(REGISTRY_MARKERS[phase], needles)
        self.assertEqual(PHASE_SETUPS["off"], "restore")

    def test_new_phase_order_and_needles(self):
        # порядок фаз карточки: «включение» → починка связи (R) → конфликт и разрыв (S)
        # (им нужны связанные корни и живое хранилище) → конфликт при нечитаемом реестре
        # → состояния реестра → хранилище без прав → включение при нечитаемом реестре
        # → «выключение» → «пагинация» → «узкий кадр». Иглы каждой новой фазы —
        # её ключевые маркеры.
        names = [name for name, _, _ in PHASES]
        order = ("on", "repair", "conflict", "gap", "conflict-unreadable", "registry-empty",
                 "registry-dir", "registry-unreadable", "registry-corrupt", "registry-repair", "store-unreadable",
                 "store-unreadable-ext", "enable-unreadable", "off", "page", "narrow", "pgsub",
                 "pgform", "cjk", "compose")
        for a, b in zip(order, order[1:]):
            self.assertLess(names.index(a), names.index(b), f"{a} обязана идти раньше {b}")
        needles = {name: ns for name, _, ns in PHASES}
        self.assertIn(M_STORE_REPAIRED, needles["repair"])
        for marker in (M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_DONE):
            self.assertIn(marker, needles["conflict"])
        for marker in (M_GAP_TITLE, M_GAP_DECLARED, M_GAP_DONE):
            self.assertIn(marker, needles["gap"])
        for marker in (M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_UNRESOLVED):
            self.assertIn(marker, needles["conflict-unreadable"])
        for marker in (M_STORE_OFF, M_STORE_CONFIRM, M_ENABLE_UNREADABLE):
            self.assertIn(marker, needles["enable-unreadable"])
        self.assertIn(M_LIST, needles["narrow"])
        self.assertIn(M_NARROW_SPACE_HINT, needles["narrow"])
        self.assertIn(M_UNREADABLE_HINT, needles["registry-unreadable"])
        # фаза «цели нет»: игла — подсказка про R (работающее средство кадра, а не только
        # строка состояния): её исчезновение из PHASES роняет и гейт шага (REGISTRY_MARKERS)
        self.assertIn(M_REPAIR_HINT, needles["registry-dangling-gone"])
        # фаза «битое содержимое»: иглы — строка состояния, причина разбора и ручная подсказка
        for marker in (M_REGISTRY_BROKEN, M_CORRUPT_REASON, M_MANUAL_HINT):
            self.assertIn(marker, needles["registry-corrupt"])
        # фаза «R чинит висячую ссылку реестра»: иглы — статус починки, заголовок
        # вкладки и строка пакета из объявления
        for marker in (M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW):
            self.assertIn(marker, needles["registry-repair"])
        self.assertIn(M_STORE_UNREADABLE, needles["store-unreadable"])
        # фаза «cjk»: иглы — суб-экран клонирования, обрезанный участок имени и отказ валидации
        for marker in (M_CLONE, M_CJK_TRUNCATED, M_NAME_INVALID):
            self.assertIn(marker, needles["cjk"])
        # фаза «compose»: иглы — строка вкладки, суб-экран, подтверждение, статусы и
        # якорь негативного окна (заметка agents/)
        for marker in (M_COMP_ROW, M_COMP_SKILL_ROW, M_COMP_TARGET, M_COMP_WILL,
                       M_COMP_DONE, M_COMP_SKIP, M_AGENTS_NOTE):
            self.assertIn(marker, needles["compose"])

    def test_phase_setup_dispatch(self):
        # apply_phase_setup обязан ставить файловое состояние каждой новой фазы:
        # repair — висячие симлинки, conflict/gap — объявления и реестр с пустым журналом
        with tempfile.TemporaryDirectory() as d:
            fx = make_fixture(Path(d) / "sandbox")
            link_store(fx)
            apply_phase_setup(fx, "repair")
            self.assertTrue((fx["env"] / "npm").is_symlink())
            self.assertFalse((fx["env"] / "npm").exists())
            apply_phase_setup(fx, "conflict")
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [PI_UNPINNED])
            self.assertEqual(read_pi_log(fx), [])
            apply_phase_setup(fx, "gap")
            self.assertEqual(read_json(fx["store"] / "settings.json").get("packages"),
                             [PI_UNPINNED, GAP_OLD])
            # фаза «конфликт при нечитаемом реестре»: setup оставляет реестр ЧИТАЕМЫМ
            # (права снимает hook между нажатиями), объявления — как у конфликта
            apply_phase_setup(fx, "conflict-unreadable")
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [PI_UNPINNED])
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_json(fx["store"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertNotEqual((fx["store"] / "settings.json").stat().st_mode & 0o777, 0)
            # фаза «включение при нечитаемом реестре»: свой корень, реестр без прав,
            # cleanup его возвращает
            apply_phase_setup(fx, "enable-unreadable")
            reg2 = fx["enable_root"] / ".store" / "settings.json"
            self.assertEqual(reg2.stat().st_mode & 0o777, 0)
            restore_registry_mode(fx, "enable-unreadable")
            self.assertEqual(reg2.stat().st_mode & 0o777, 0o644)
            # фаза «нечитаемый реестр»: setup снимает права, cleanup их возвращает
            apply_phase_setup(fx, "registry-unreadable")
            reg = fx["store"] / "settings.json"
            self.assertEqual(reg.stat().st_mode & 0o777, 0)
            restore_registry_mode(fx, "registry-unreadable")
            self.assertEqual(reg.stat().st_mode & 0o777, 0o644)
            # фаза «битое содержимое»: setup кладёт неразобранное содержимое в ЧИТАЕМЫЙ
            # файл (причина — содержимое, а не права); cleanup режим не нужен
            apply_phase_setup(fx, "registry-corrupt")
            self.assertEqual(reg.read_text(encoding="utf-8"), "{ не json")
            # фаза «registry-repair»: свой setup — висячая ссылка реестра при фикстурных
            # объявлениях (конфликт/gap их перезаписали) и ЦЕЛЫХ связях
            write_json(fx["agent"] / "settings.json",
                       {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
            apply_phase_setup(fx, "registry-repair")
            self.assertTrue(reg.is_symlink())
            self.assertFalse(reg.exists())
            self.assertEqual(read_json(fx["env"] / "settings.json").get("packages"), [ENV_PKG])
            self.assertEqual(read_json(fx["agent"] / "settings.json").get("packages"), [MAIN_PKG])
            self.assertEqual(read_pi_log(fx), [])
            # фаза без setup (например «on») песочницу не трогает
            before = read_json(fx["env"] / "settings.json")
            apply_phase_setup(fx, "on")
            self.assertEqual(read_json(fx["env"] / "settings.json"), before)
            # фаза «compose»: журнал общий с предыдущими фазами — setup его обнуляет
            (fx["home"] / PI_LOG_NAME).write_text(
                '{"agent": "x", "argv": ["mcp", "list"]}\n', encoding="utf-8")
            apply_phase_setup(fx, "compose")
            self.assertEqual(read_pi_log(fx), [])


class MarkerLocaleTest(unittest.TestCase):
    """Маркеры кадра — строки русского словаря: проверка против его расхождения."""

    def setUp(self):
        self.ru = json.loads(RU.read_text(encoding="utf-8"))

    def test_markers_match_locale(self):
        ru = self.ru
        self.assertEqual(M_LIST, ru["form.create"])
        self.assertEqual(M_EXT, ru["ext.title.store"])
        self.assertEqual(M_MCP, ru["mcp.title"])
        self.assertEqual(M_SETTINGS, ru["settings.root"].replace(" {root}", ""))
        self.assertEqual(M_ABOUT, ru["about.subtitle"])
        self.assertEqual(M_TRASH, ru["hint.back"])
        self.assertEqual(M_STORE_CONFIRM, ru["busy.store-confirm"])
        self.assertEqual(M_STORE_ON, ru["status.store-enabled"])
        self.assertEqual(M_STORE_OFF, ru["form.store"] + ru["store.off"])
        self.assertEqual(M_STORE_LINKED, ru["form.store"] + ru["store.linked"])
        self.assertEqual(M_CLONE, ru["clone.title"])
        self.assertEqual(M_NAME_INVALID, ru["err.name-invalid"])
        # имя копии строится из словаря: правка `clone.name-default` обязана править и маркер
        self.assertEqual(M_CLONE_NAME,
                         ru["clone.name-default"].replace("{name}", ENV_NAME) + TYPED)
        # маркеры фаз реестра (кадр вкладки «Расширения») — тоже из словаря
        self.assertEqual(M_REGISTRY_EMPTY, ru["ext.store.registry-empty"])
        self.assertEqual(M_REGISTRY_BROKEN, ru["ext.store.registry-broken"])
        self.assertEqual(M_INSTALL_HINT, ru["ext.store.registry-empty.hint"])
        self.assertEqual(M_MANUAL_HINT, ru["ext.store.registry-broken.hint"])
        self.assertEqual(M_REPAIR_HINT, ru["ext.store.registry-broken.hint-repair"])
        self.assertEqual(M_UNREADABLE_HINT, ru["ext.store.registry-broken.hint-unreadable"])
        self.assertEqual(M_INSTALL_BTN, "＋ " + ru["btn.install"])
        self.assertEqual(M_STORE_NOT_CONNECTED, ru["ext.store.empty"])
        self.assertEqual(M_REGISTRY_PATH, ru["ext.store.registry-broken.path"].replace("{v}", ""))
        # фаза «битое содержимое»: причина — начало строки envs.problem.settings
        # («{v}' — текст сбоя разбора, длинный и режется колонкой — маркер виден не весь)
        self.assertEqual(M_CORRUPT_REASON, ru["envs.problem.settings"].replace("{v}", "").strip())
        # маркеры фаз «починка связи» и «S» — тоже из словаря (статусы — по префиксу:
        # полный текст в футер влезает, но маркер не обязан нести его всю длину)
        self.assertTrue(ru["status.store-repaired"].startswith(M_STORE_REPAIRED))
        # фаза «registry-repair»: статус и строка пакета кадра вкладки «Расширения» —
        # из словаря (строка — композиция раскладки: имя + два пробела + счётчик
        # использования, `extList` склеивает их «  »; счётчик «1 окр.» — пакет объявлен
        # ровно одним агентом)
        self.assertEqual(M_REGISTRY_RESTORED, ru["status.registry-restored"])
        self.assertEqual(M_PKG_ROW, ENV_PKG.split("@")[0].removeprefix("npm:") + "  "
                         + ru["ext.store.usage"].replace("{n}", "1"))
        # фаза «хранилище без прав»: статус и строки инфо-панели — тоже из словаря
        # (по префиксу: строка со списком корней длинная и режется колонкой, а полный
        # текст статуса в футер не влезает)
        self.assertTrue(ru["status.store-unreadable"].startswith(M_STORE_UNREADABLE))
        self.assertEqual(M_MODELS_UNREADABLE, ru["envs.problem.models-unreadable"])
        self.assertTrue(ru["envs.problem.store-unreadable"].startswith(M_NO_ACCESS_STORE))
        # метки строк списка вкладки «Расширения» (фазы conflict/gap): композиция раскладки
        # «⚠ » + значение словаря (extList склеивает « ⚠ »), как у M_PKG_ROW
        self.assertEqual(M_CONFLICT_ROW, "⚠ " + ru["ext.store.conflict.row"])
        self.assertEqual(M_GAP_ROW, "⚠ " + ru["ext.store.gap.row.short"])
        self.assertEqual(M_CONFLICT_TITLE, ru["ext.conflict.title"].replace("{name}", PI_UNPINNED))
        self.assertEqual(M_CONFLICT_IN_STORE, ru["ext.conflict.in-store"].replace("{v}", MAIN_PKG))
        self.assertEqual(M_CONFLICT_WILL_REMOVE,
                         ru["ext.conflict.will-remove"].replace("{v}", MAIN_PKG))
        self.assertEqual(M_CONFLICT_WILL_INSTALL,
                         ru["ext.conflict.will-install"].replace("{v}", PI_UNPINNED))
        self.assertEqual(M_CONFLICT_CONFIRM, ru["ext.conflict.confirm"].replace("{v}", PI_UNPINNED))
        self.assertEqual(M_CONFLICT_BUSY, ru["busy.resolving"].replace("{name}", PI_UNPINNED))
        self.assertTrue(ru["status.conflict-resolved"]
                        .replace("{name}", PI_UNPINNED).replace("{winner}", PI_UNPINNED)
                        .startswith(M_CONFLICT_DONE))
        # маркеры guard'а нечитаемого реестра: причина отказа в шаблоне конфликта
        # (кадр режет статус-строку по ширине — маркер есть видимое начало: шаблон
        # + причина до « — ») и весь статус отказа докачки — из словаря
        self.assertEqual(
            M_CONFLICT_UNRESOLVED,
            ru["status.conflict-error"].replace("{name}", PI_UNPINNED)
            .replace("{v}", ru["err.store-registry-unreadable"].split(" — ")[0]))
        self.assertEqual(M_ENABLE_UNREADABLE, ru["status.store-registry-unreadable"])
        # маркеры guard'а неразбираемого реестра: причина отказа конфликта — шаблон +
        # утверждение err.store-registry-unparsable (до « — »), статус отказа докачки —
        # префикс status.store-registry-unparsable (полный текст длиннее футера)
        self.assertEqual(
            M_CONFLICT_UNPARSED,
            ru["status.conflict-error"].replace("{name}", PI_UNPINNED)
            .replace("{v}", ru["err.store-registry-unparsable"].split(" — ")[0]))
        self.assertTrue(ru["status.store-registry-unparsable"].startswith(M_ENABLE_UNPARSED))
        self.assertEqual(M_GAP_TITLE, ru["ext.gap.title"].replace("{n}", "1"))
        self.assertEqual(M_GAP_DECLARED, ru["ext.gap.declared"].replace("{v}", GAP_NEW))
        self.assertEqual(M_GAP_CONFIRM, ru["ext.conflict.confirm"].replace("{v}", GAP_NEW))
        self.assertEqual(M_GAP_WILL_REMOVE, ru["ext.conflict.will-remove"].replace("{v}", GAP_OLD))
        self.assertEqual(M_GAP_WILL_INSTALL, ru["ext.conflict.will-install"].replace("{v}", GAP_NEW))
        self.assertEqual(M_GAP_BUSY, ru["busy.resolving"].replace("{name}", GAP_NEW))
        self.assertTrue(ru["status.registry-repaired"]
                        .replace("{winner}", GAP_NEW).replace("{name}", "npm:gap-pkg")
                        .startswith(M_GAP_DONE))
        # маркеры фазы «compose»: строка вкладки, предметы и механизм снятия, подтверждение
        # и статусы — из словаря; длинные строки режет колонка или переносит панель —
        # маркер — видимое начало
        self.assertEqual(M_COMP_ROW, ru["btn.artifact-comp"].replace("{n}", "2"))
        self.assertTrue(ru["ext.comp.info"].startswith(M_COMP_INFO))
        self.assertEqual(M_COMP_SKILL_ROW, "> " + "skills/" + COMP_SKILL_ITEM)
        self.assertEqual(M_COMP_DISABLED_SUFFIX,
                         "⚠ " + ru["ext.comp.row-disabled"].replace("{n}", "1"))
        self.assertEqual(M_COMP_VIA_ENTRY, COMP_ENVS[0] + ": " + ru["ext.comp.via.entry"])
        self.assertTrue(ru["ext.comp.object-form"].replace("{root}", "skills")
                        .startswith(M_COMP_OBJECT_FORM))
        self.assertEqual(M_COMP_HINT, ru["ext.comp.hint.enter"])
        self.assertEqual(M_AGENTS_ROW, "> " + "agents/" + COMP_AGENTS_ITEM)
        self.assertTrue(ru["envs.artifacts.agents"].startswith(M_AGENTS_NOTE))
        self.assertEqual(M_COMP_TARGET,
                         ru["ext.comp.target-on"] + ": skills/" + COMP_SKILL_ITEM)
        self.assertEqual(M_COMP_CONFIRM_HINT, ru["ext.comp.target.hint"])
        self.assertEqual(M_COMP_WILL, ru["ext.comp.will-change"].replace("{n}", "1"))
        self.assertTrue(ru["status.comp-applied"].replace("{n}", "1").startswith(M_COMP_DONE))
        self.assertEqual(M_COMP_SKIP, ru["status.comp-skipped"].replace("{n}", "1"))
        # маркеры узкого кадра: короткие имена вкладок и футер — из словаря,
        # отрицательные — строки ТОЛЬКО правой колонки
        self.assertEqual(M_NARROW_ENVS, "[" + ru["tab.envs.short"] + "]")
        self.assertEqual(M_NARROW_EXT, "[" + ru["tab.extensions.short"] + "]")
        self.assertEqual(M_NARROW_SETTINGS, "[" + ru["tab.settings.short"] + "]")
        self.assertEqual(M_NARROW_ABOUT, "[" + ru["tab.about.short"] + "]")
        self.assertEqual(M_NARROW_FOOT, ru["footer.legend1.narrow"])
        self.assertEqual(M_NARROW_PICK, ru["envs.pick"])
        self.assertEqual(M_NO_INFO_PATH, ru["envs.path"].split(" {")[0])
        self.assertEqual(M_NARROW_SPACE_HINT, ru["settings.hint.space"])

    def test_caret_markers_use_locale_default_name(self):
        # маркеры позитивной стороны привязки живут на том же имени из словаря:
        # правка `clone.name-default` обязана быть видна и им
        ru = self.ru
        base = ru["clone.name-default"].replace("{name}", ENV_NAME)
        self.assertEqual(COPY_BASE, base)
        for marker in (M_HOME_SPLIT, M_END_CONTIG, M_TYPE_ABC, M_LEFT_MID, M_DELETE_Z):
            self.assertIn(base, marker)

    def test_cjk_markers_use_locale_default_name(self):
        # маркеры фазы «cjk» живут на том же имени из словаря: правка `clone.name-default`
        # обязана быть видна и им; 环×N и эмодзи — фикстура набора, а не словарь
        ru = self.ru
        base = ru["clone.name-default"].replace("{name}", ENV_NAME)
        self.assertEqual(M_CJK_TRUNCATED, base + CJK_CHAR * CJK_N)
        self.assertEqual(M_CJK_OVERFLOW_EMOJI, CJK_CHAR * CJK_N + CJK_EMOJI)
        self.assertEqual(M_CJK_OVERFLOW_CARET, CJK_CHAR * CJK_N + CARET)

    def test_page_markers_use_locale_and_fixture(self):
        # «> Корзина (0)» построен из словаря: правка `envs.trash` обязана править и маркер;
        # имена p01..p27 и префикс «> » — фикстура и раскладка списка, не словарь
        ru = self.ru
        self.assertEqual(M_CORZINA, "> " + ru["envs.trash"].replace("{n}", "0"))
        self.assertEqual(M_PAGE_FIRST, f"p{PAGE_ENVS:02d}")

    def test_pgsub_markers_use_fixture(self):
        # имена t01..t30 и префикс «> » — фикстура и раскладка списка, не словарь;
        # но маркер последней записи обязан быть связан с числом записей фикстуры:
        # правка PGSUB_TRASH без правки маркера сломала бы фазу видимым образом
        self.assertEqual(M_T01, "> t01")
        self.assertEqual(M_SP1, "> t11")
        self.assertEqual(M_SP3, f"> t{PGSUB_TRASH:02d}")

    def test_markers_are_distinct(self):
        markers = (M_LIST, M_EXT, M_MCP, M_SETTINGS, M_ABOUT, M_TRASH, M_STORE_OFF,
                   M_STORE_LINKED, M_STORE_CONFIRM, M_STORE_ON, M_CLONE, M_CLONE_NAME,
                   M_NAME_INVALID, M_REGISTRY_EMPTY, M_REGISTRY_BROKEN, M_INSTALL_BTN,
                   M_INSTALL_HINT, M_MANUAL_HINT, M_REPAIR_HINT, M_UNREADABLE_HINT, M_STORE_NOT_CONNECTED,
                   M_REGISTRY_PATH, M_CORRUPT_REASON,
                   M_PAGE_FIRST, M_PGD1, M_PGD2, M_CORZINA, M_PGUP2, M_STORE_REPAIRED,
                   M_REGISTRY_RESTORED, M_PKG_ROW,
                   M_STORE_UNREADABLE, M_MODELS_UNREADABLE, M_NO_ACCESS_STORE,
                   M_CONFLICT_TITLE, M_CONFLICT_IN_STORE, M_CONFLICT_WILL_REMOVE,
                   M_CONFLICT_WILL_INSTALL, M_CONFLICT_CONFIRM, M_CONFLICT_BUSY,
                   M_CONFLICT_ROW, M_GAP_ROW,
                   M_CONFLICT_DONE, M_CONFLICT_UNRESOLVED, M_CONFLICT_UNPARSED,
                   M_ENABLE_UNPARSED, M_ENABLE_UNREADABLE,
                   M_GAP_TITLE, M_GAP_DECLARED, M_GAP_CONFIRM,
                   M_GAP_WILL_REMOVE, M_GAP_WILL_INSTALL, M_GAP_BUSY, M_GAP_DONE,
                   M_NARROW_ENVS, M_NARROW_EXT, M_NARROW_SETTINGS, M_NARROW_ABOUT,
                   M_NARROW_FOOT, M_NARROW_PICK, M_NARROW_SPACE_HINT, M_NO_INFO_PATH,
                   M_T01, M_SP1, M_SP2, M_SP3, M_SPUP, M_CJK_TRUNCATED, M_CJK_OVERFLOW_EMOJI,
                   M_CJK_OVERFLOW_CARET, HANGUP_MARKER,
                   M_COMP_ROW, M_COMP_INFO, M_COMP_SKILL_ROW, M_COMP_DISABLED_SUFFIX,
                   M_COMP_VIA_ENTRY, M_COMP_OBJECT_FORM, M_COMP_HINT, M_AGENTS_ROW,
                   M_AGENTS_NOTE, M_COMP_TARGET, M_COMP_CONFIRM_HINT, M_COMP_WILL,
                   M_COMP_DONE, M_COMP_SKIP)
        self.assertEqual(len(set(markers)), len(markers))
        self.assertNotIn("", markers)

    def test_typing_step_and_needles_are_wired(self):
        """Шаг с кириллицей и его маркеры обязаны быть в фазе «включение».

        Иначе проверка «печатный не-ASCII доходит до поля» выпадает из прогона незаметно:
        сам она падает только на настоящем PTY, а её отсутствие — нигде.
        """

        keys = [k for step in steps_on() for k in step.keys]
        self.assertIn("C", keys)
        for ch in TYPED:
            self.assertIn(ch, keys)
        needles = next(needles for name, _, needles in PHASES if name == "on")
        for marker in (M_CLONE, M_CLONE_NAME, M_NAME_INVALID):
            self.assertIn(marker, needles)


class ThresholdTest(unittest.TestCase):
    """Порог непустоты прогона: «проверок: 0, падений: 0» — не зелёный прогон.

    Если хуки проверок перестанут добавляться (рефакторинг stream_checks/
    store_linked_checks, пропавший expect), прогон напечатает нули и выйдет с кодом 0 —
    ложная уверенность. Порог обязан ловить обвал аппарата, но не валить здоровый
    прогон из-за пары удалённых проверок.
    """

    def test_empty_list_is_below_threshold(self):
        self.assertTrue(too_few_checks([]))

    def test_threshold_boundary(self):
        self.assertTrue(too_few_checks([(True, "ok")] * (MIN_CHECKS - 1)))
        self.assertFalse(too_few_checks([(True, "ok")] * MIN_CHECKS))

    def test_main_returns_1_on_empty_checks(self):
        """main обязан выйти с кодом 1 при списке проверок ниже порога.

        Аппарат проверок заглушён (хуки не добавляются) — ровно тот случай, ради
        которого порог существует: прогон без проверок не имеет права быть зелёным.
        """

        import demo.ptycheck as pc

        stubbed = ("run_phase", "stream_checks", "tab_checks", "csi_checks", "caret_checks",
                   "page_checks", "sub_page_checks", "form_page_checks", "cjk_checks",
                   "store_linked_checks", "store_off_checks",
                   "registry_frame_checks", "repair_checks", "registry_repair_checks",
                   "registry_loop_checks", "store_unreadable_checks",
                   "store_unreadable_ext_checks", "conflict_checks", "gap_checks",
                   "conflict_unreadable_checks", "enable_unreadable_checks",
                   "conflict_unparsable_checks", "enable_unparsable_checks",
                   "narrow_layout_checks", "compose_checks",
                   "debug_log_check")
        saved = {name: getattr(pc, name) for name in stubbed}
        out, err = io.StringIO(), io.StringIO()
        try:
            for name in stubbed:
                setattr(pc, name, lambda *a, **k: None)
            with tempfile.TemporaryDirectory() as d:
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    code = pc.main(["--dist", str(pc.REPO / "package.json"),
                                    "--sandbox", str(Path(d) / "sandbox"), "--cast",
                                    str(Path(d) / "c.cast")])
        finally:
            for name, value in saved.items():
                setattr(pc, name, value)
        self.assertEqual(code, 1)
        self.assertIn("порог непустоты", err.getvalue())

    def test_healthy_run_is_above_threshold(self):
        """Синтетическая сборка всех фаз прогона добавляет не меньше MIN_CHECKS.

        Ловит обвал аппарата без настоящего PTY: если хуки перестанут добавляться и
        список опустится ниже порога, тест падает здесь, а зелёный CI-прогон стал бы
        ложью. Заодно порог нельзя задирать выше фактического числа проверок.
        """

        with tempfile.TemporaryDirectory() as d:
            fx = make_fixture(Path(d) / "sandbox")
            link_store(fx)
            needles = {name: ns for name, _, ns in PHASES}
            # Кадр-заглушка со всеми маркерами этих фаз: порядок первых четырёх
            # вкладок держит tab_checks, а M_LIST обязана появиться после «О программе».
            page_markers = (M_PAGE_FIRST, M_PGD1, M_PGD2, M_CORZINA, M_PGUP2,
                            M_T01, M_SP1, M_SP2, M_SP3, M_SPUP,
                            M_FT01, M_FT11, M_FT21, M_FT30, M_FTUP)
            head = (M_EXT, M_MCP, M_SETTINGS, M_ABOUT, M_LIST)
            markers = head + tuple(m for m in dict.fromkeys(
                needles["on"] + needles["off"] + page_markers) if m not in head)
            text = fake_stream(markers=markers)
            checks: list[tuple[bool, str]] = []
            stream_checks(checks, text, COLS, ROWS, needles["on"])
            tab_checks(checks, text)
            csi_checks(checks, text)
            store_linked_checks(checks, fx)
            # фаза «починка связи»: состояние после R — связи восстановлены (link_store)
            stream_checks(checks, fake_stream(markers=(M_STORE_REPAIRED,)), COLS, ROWS,
                          needles["repair"])
            repair_checks(checks, fx)
            # фаза «registry-repair»: R починил висячую ссылку реестра — смоделированный
            # итог на диске (setup фазы вешает ссылку, «починка» — обычный файл с
            # дописанными объявлениями); фикстура в состоянии link_store — связи целы,
            # как после «on»
            registry_repair_setup(fx)
            reg_rr = fx["store"] / "settings.json"
            reg_rr.unlink()
            write_json(reg_rr, {"packages": [MAIN_PKG, ENV_PKG]})
            repair2_text = fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW))
            stream_checks(checks, repair2_text, COLS, ROWS, needles["registry-repair"])
            registry_repair_checks(checks, repair2_text, fx)
            # фаза «registry-loop»: R снял петлю ссылок реестра (ELOOP) — тот же
            # смоделированный итог на диске (петля снята вместе с хвостом — так же,
            # как делает реализация: обычный файл с дописанными объявлениями,
            # loop-b отсутствует); корпус общий у registry-repair
            # и registry-loop, подписи называют состояние фазы
            registry_loop_setup(fx)
            reg_rl = fx["store"] / "settings.json"
            reg_rl.unlink()
            (fx["store"] / "loop-b").unlink()
            write_json(reg_rl, {"packages": [MAIN_PKG, ENV_PKG]})
            loop_text = fake_stream(markers=(M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW))
            stream_checks(checks, loop_text, COLS, ROWS, needles["registry-loop"])
            registry_loop_checks(checks, loop_text, fx)
            # фаза «хранилище без прав»: состояние видно до R (панель), честный рапорт,
            # связи целы, режим cleanup (фикстура в состоянии link_store — как после «on»)
            unreadable_text = fake_stream(markers=(M_STORE_UNREADABLE, M_MODELS_UNREADABLE,
                                                   M_NO_ACCESS_STORE))
            stream_checks(checks, unreadable_text, COLS, ROWS, needles["store-unreadable"])
            store_unreadable_checks(checks, unreadable_text, fx)
            # фаза «хранилище без прав (вкладка)»: то же состояние читает кадр «Расширения»
            # (фикстура в состоянии link_store — каталог хранилища читаем, cleanup прошёл)
            ext_text = fake_stream(markers=(M_REGISTRY_BROKEN, M_UNREADABLE_HINT))
            stream_checks(checks, ext_text, COLS, ROWS, needles["store-unreadable-ext"])
            store_unreadable_ext_checks(checks, ext_text, fx)
            # фаза «конфликт»: setup + итог работы подставки pi + журнал вызовов
            conflict_setup(fx)
            write_json(fx["env"] / "settings.json",
                       {"defaultProvider": "p1", "defaultModel": "m1", "packages": [PI_UNPINNED]})
            write_json(fx["agent"] / "settings.json",
                       {**read_json(fx["agent"] / "settings.json"), "packages": [PI_UNPINNED]})
            write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED]})
            conflict_stream = fake_stream(markers=needles["conflict"])
            stream_checks(checks, conflict_stream, COLS, ROWS, needles["conflict"])
            conflict_checks(checks, conflict_stream, fx,
                            [(str(fx["store"]), ["remove", MAIN_PKG]),
                             (str(fx["store"]), ["install", PI_UNPINNED])])
            # фаза «разрыв реестра»: тот же цикл, итог — реестр приведён
            gap_setup(fx)
            write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED, GAP_NEW]})
            gap_stream = fake_stream(markers=needles["gap"])
            stream_checks(checks, gap_stream, COLS, ROWS, needles["gap"])
            gap_checks(checks, gap_stream, fx,
                       [(str(fx["store"]), ["remove", GAP_OLD]),
                        (str(fx["store"]), ["install", GAP_NEW])])
            # фаза «конфликт при нечитаемом реестре»: setup оставляет реестр читаемым
            # (права снимает hook между нажатиями), guard отказал — объявления целы,
            # pi-команд нет (cleanup в синтетике не нужен: setup не делал chmod)
            conflict_unreadable_setup(fx)
            conflict_text = fake_stream(markers=needles["conflict-unreadable"])
            stream_checks(checks, conflict_text, COLS, ROWS, needles["conflict-unreadable"])
            conflict_unreadable_checks(checks, conflict_text, fx, [])
            # фаза «включение при нечитаемом реестре»: свой корень песочницы; включение
            # состоялось (связь на месте), setup снял права — cleanup их возвращает
            apply_phase_setup(fx, "enable-unreadable")
            restore_registry_mode(fx, "enable-unreadable")
            enable_env = fx["enable_root"] / ENV_NAME
            (enable_env / "npm").symlink_to(fx["enable_root"] / ".store" / "npm",
                                            target_is_directory=True)
            enable_text = fake_stream(markers=needles["enable-unreadable"])
            stream_checks(checks, enable_text, COLS, ROWS, needles["enable-unreadable"])
            enable_unreadable_checks(checks, enable_text, fx)
            # фаза «конфликт при неразбираемом реестре»: setup пишет trailing commas
            # (файл читаем, важно содержимое), guard отказал — объявления и реестр целы,
            # pi-команд нет (cleanup-проверок режима нет: setup прав не снимал)
            conflict_unparsable_setup(fx)
            cup_text = fake_stream(markers=needles["conflict-unparsable"])
            stream_checks(checks, cup_text, COLS, ROWS, needles["conflict-unparsable"])
            conflict_unparsable_checks(checks, cup_text, fx, [])
            # фаза «включение при неразбираемом реестре»: общий корень с enable-unreadable;
            # включение состоялось (связь на месте), guard отказал докачку
            apply_phase_setup(fx, "enable-unparsable")
            enable_env2 = fx["enable_root"] / ENV_NAME
            (enable_env2 / "npm").symlink_to(fx["enable_root"] / ".store" / "npm",
                                             target_is_directory=True)
            unpars_text = fake_stream(markers=needles["enable-unparsable"])
            stream_checks(checks, unpars_text, COLS, ROWS, needles["enable-unparsable"])
            enable_unparsable_checks(checks, unpars_text, fx)
            unlink_store(fx)
            stream_checks(checks, text, COLS, ROWS, needles["off"])
            store_off_checks(checks, fx)
            stream_checks(checks, text, COLS, ROWS, needles["page"])
            page_checks(checks, text)
            # фаза «pgsub»: pageJump на суб-экране «Корзина» (вне reducerMain)
            stream_checks(checks, text, COLS, ROWS, needles["pgsub"])
            sub_page_checks(checks, text)
            # фаза «pgform»: pageJump в пикере формы (listViewReducer — ни reducerMain,
            # ни машина суб-экрана)
            stream_checks(checks, text, COLS, ROWS, needles["pgform"])
            form_page_checks(checks, text)
            # фаза «cjk»: CJK в поле имени копии — синтетический healthy-кадр (обрезанный
            # участок, границы на своих колонках) и чистый диск (копий нет)
            cjk_text = cjk_frames()
            stream_checks(checks, cjk_text, COLS, ROWS, needles["cjk"])
            cjk_checks(checks, cjk_text, fx, COLS)
            # фаза «compose»: общий состав артефактов — синтетический healthy-кадр
            # (порядок маркеров совпадает с реальным кадром: заметка agents/ до возврата
            # на вкладку) и итог операции на диске (`-`-запись c0 снята)
            compose_text = compose_frames()
            stream_checks(checks, compose_text, COLS, ROWS, needles["compose"])
            write_json(fx["compose_root"] / COMP_ENVS[0] / "settings.json", {})
            compose_checks(checks, compose_text, fx, [])
            # фаза «узкий кадр»: свои размеры (40×10), свои маркеры одноколоночной раскладки
            narrow_text = fake_stream(markers=(M_LIST, M_EXT, M_MCP, M_SETTINGS, M_ABOUT,
                                               M_NARROW_ENVS, M_NARROW_EXT, M_NARROW_SETTINGS,
                                               M_NARROW_ABOUT, M_NARROW_FOOT, M_NARROW_PICK,
                                               M_NARROW_SPACE_HINT))
            stream_checks(checks, narrow_text, NARROW_COLS, NARROW_ROWS, needles["narrow"],
                          min_cups=NARROW_MIN_CUPS)
            narrow_layout_checks(checks, narrow_text)
            # фаза «hangup»: закрытие терминала — синтетический прогон (мёртвые pid,
            # восстановленный fixture); потока кадра у фазы нет, stream_checks не зовётся.
            # Фаза «sigint»: Ctrl+C — тот же стенд, другой путь доставки сигнала.
            hangup_checks(checks, synthetic_signal_phase(
                Path(d), dir_name="hangup", fixture_text=HANGUP_FIXTURE_TEXT,
                marker=HANGUP_MARKER))
            sigint_checks(checks, synthetic_signal_phase(
                Path(d), dir_name="sigint", fixture_text=SIGINT_FIXTURE_TEXT,
                marker=SIGINT_MARKER))
            debug_log_check(checks, fx)
            expect(checks, True, "живые каталоги не тронуты")
            self.assertEqual(failures(checks), [])
            self.assertGreaterEqual(len(checks), MIN_CHECKS)
            self.assertFalse(too_few_checks(checks))


class SelectPhasesTest(unittest.TestCase):
    """`--only`: выбор фаз мутационного прогона — чистое ядро выбора.

    Мутационные прогоны стенда обязаны быть штатной частью: флаг гоняет поднабор фаз,
    но зависимости фаз включаются сами (песочница общая, фаза стартует с состояния
    зависимой), а опечатка в имени не имеет права молча пропустить фазу.
    """

    def names_of(self, only: str) -> list[str]:
        return [name for name, _, _ in select_phases(only)]

    def test_full_selection_equals_phases(self):
        all_names = ",".join(name for name, _, _ in PHASES)
        self.assertEqual(select_phases(all_names), PHASES)

    def test_unknown_name_raises_with_available_list(self):
        with self.assertRaises(ValueError) as ctx:
            select_phases("on,repait")
        message = str(ctx.exception)
        self.assertIn("repait", message)
        # список допустимых фаз — чтобы опечатку было чем исправить, и порядок
        # канонический (HashSet строк в Python рантайм-порядок не даёт)
        self.assertIn("repair", message)
        canonical = ", ".join(name for name, _, _ in PHASES)
        self.assertIn(canonical, message)

    def test_empty_selection_raises(self):
        for value in ("", "   ", ",", " , "):
            with self.assertRaises(ValueError):
                select_phases(value)

    def test_trailing_comma_is_tolerated(self):
        # хвостовая/двойная запятая — не ошибка: пустые части отбрасываются
        self.assertEqual(self.names_of("on,repair,"), ["on", "repair"])

    def test_dependencies_are_included_transitively(self):
        # repair/conflict/gap/off/registry-* требуют включённого хранилища
        self.assertEqual(self.names_of("repair"), ["on", "repair"])
        self.assertEqual(self.names_of("conflict"), ["on", "conflict"])
        self.assertEqual(self.names_of("gap"), ["on", "gap"])
        self.assertEqual(self.names_of("off"), ["on", "off"])
        self.assertEqual(self.names_of("registry-empty"), ["on", "registry-empty"])
        self.assertEqual(self.names_of("registry-unreadable"), ["on", "registry-unreadable"])
        # page сверяет состояние ПОСЛЕ off: зависимости транзитивны (page → off → on)
        self.assertEqual(self.names_of("page"), ["on", "off", "page"])
        # фазы с собственными корнями и раскладочная — независимы
        self.assertEqual(self.names_of("pgsub"), ["pgsub"])
        self.assertEqual(self.names_of("narrow"), ["narrow"])

    def test_canonical_order_and_dedupe_and_spaces(self):
        # пользовательский порядок не нарушает канонический: on обязана идти первой
        self.assertEqual(self.names_of("repair, on ,on"), ["on", "repair"])
        # перекрывающиеся зависимости не дублируются
        self.assertEqual(self.names_of("repair,off"), ["on", "repair", "off"])

    def test_phase_deps_reference_known_phases(self):
        # опечатка в таблице зависимостей молча пропустила бы фазу: каждое имя
        # в PHASE_DEPS обязано быть именем из PHASES
        known = {name for name, _, _ in PHASES}
        for name, deps in PHASE_DEPS.items():
            self.assertIn(name, known)
            for dep in deps:
                self.assertIn(dep, known)

    def test_main_rejects_unknown_only_without_sandbox_wipe(self):
        """main при неизвестном имени выходит с кодом 2 и НЕ создаёт песочницу."""

        import demo.ptycheck as pc

        out, err = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as d:
            sandbox = Path(d) / "sandbox"
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = pc.main(["--dist", str(pc.REPO / "package.json"),
                                "--sandbox", str(sandbox), "--only", "repait"])
            self.assertEqual(code, 2)
            self.assertIn("repait", err.getvalue())
            self.assertFalse(sandbox.exists())

    def test_main_skips_threshold_with_only(self):
        """Поднабор фаз не валится порогом непустоты: это намеренное сокращение.

        Аппарат проверок здесь заглушён (список пуст) — без пропуска порога такой
        прогон вышел бы с кодом 1 и текстом «порог непустоты», хотя --only выбрал
        фазы намеренно.
        """

        import demo.ptycheck as pc

        stubbed = ("run_phase", "stream_checks", "tab_checks", "csi_checks", "caret_checks",
                   "page_checks", "sub_page_checks", "form_page_checks", "cjk_checks",
                   "store_linked_checks", "store_off_checks",
                   "registry_frame_checks", "repair_checks", "conflict_checks", "gap_checks",
                   "narrow_layout_checks", "compose_checks",
                   "debug_log_check")
        saved = {name: getattr(pc, name) for name in stubbed}
        out, err = io.StringIO(), io.StringIO()
        try:
            for name in stubbed:
                setattr(pc, name, lambda *a, **k: None)
            with tempfile.TemporaryDirectory() as d:
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    code = pc.main(["--dist", str(pc.REPO / "package.json"),
                                    "--sandbox", str(Path(d) / "sandbox"), "--cast",
                                    str(Path(d) / "c.cast"),
                                    "--only", "on,repair"])
        finally:
            for name, value in saved.items():
                setattr(pc, name, value)
        self.assertEqual(code, 0)
        self.assertIn("порог непустоты пропущен", out.getvalue())
        self.assertNotIn("порог непустоты", err.getvalue())


class RunLockTest(unittest.TestCase):
    """Advisory-лок прогона: два параллельных demo.ptycheck не делят одну песочницу.

    Гонка, закреплённая карточкой: `make_fixture` одной сессии делает rmtree посреди
    прогона другой (наблюдено 10.12: `<store>` исчез под курсором — FileNotFoundError
    в `apply_registry_state`). Дерево общее для параллельных карточек, столкновение
    воспроизводимо.
    """

    def test_lock_file_is_a_sibling_of_the_sandbox(self):
        # лок — сосед песочницы, а не её содержимое: rmtree фикстуры песочницу сносит,
        # лок переживает; разные --sandbox дают разные локи
        self.assertEqual(lock_path_for(Path("/tmp/x/demo/out/ptycheck")),
                         Path("/tmp/x/demo/out/ptycheck.lock"))

    def test_acquire_then_release(self):
        with tempfile.TemporaryDirectory() as d:
            sandbox = Path(d) / "sandbox"
            fd = try_lock_run(sandbox)
            self.assertIsNotNone(fd)
            os.close(fd)
            fd2 = try_lock_run(sandbox)
            self.assertIsNotNone(fd2)
            os.close(fd2)

    def test_held_lock_blocks_second_acquire(self):
        with tempfile.TemporaryDirectory() as d:
            sandbox = Path(d) / "sandbox"
            fd = try_lock_run(sandbox)
            self.assertIsNotNone(fd)
            self.assertIsNone(try_lock_run(sandbox))
            os.close(fd)
            self.assertIsNotNone(try_lock_run(sandbox))

    def test_different_sandboxes_do_not_conflict(self):
        with tempfile.TemporaryDirectory() as d:
            a = try_lock_run(Path(d) / "sa")
            b = try_lock_run(Path(d) / "sb")
            self.assertIsNotNone(a)
            self.assertIsNotNone(b)
            os.close(a)
            os.close(b)

    def test_lock_released_on_process_death(self):
        # flock живёт, пока жив дескриптор процесса: убитый прогон не оставляет
        # устаревшего лока (в отличие от лок-файла, созданного вручную)
        with tempfile.TemporaryDirectory() as d:
            sandbox = Path(d) / "sandbox"
            child = subprocess.Popen(
                [sys.executable, "-c",
                 "import sys, time\n"
                 "sys.path.insert(0, sys.argv[1])\n"
                 "from pathlib import Path\n"
                 "from demo.ptycheck import try_lock_run\n"
                 "fd = try_lock_run(Path(sys.argv[2]))\n"
                 "print(fd is not None, flush=True)\n"
                 "time.sleep(30)\n", str(REPO), str(sandbox)],
                stdout=subprocess.PIPE, text=True)
            try:
                self.assertEqual(child.stdout.readline().strip(), "True")
                self.assertIsNone(try_lock_run(sandbox))
            finally:
                child.kill()
                child.wait(timeout=10)
                if child.stdout:
                    child.stdout.close()
            fd = try_lock_run(sandbox)
            self.assertIsNotNone(fd)
            os.close(fd)

    def test_main_exits_2_when_sandbox_busy(self):
        """main при занятом локаке выходит с кодом 2 и ясной причиной — песочницу не трогает."""

        import demo.ptycheck as pc

        out, err = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as d:
            sandbox = Path(d) / "sandbox"
            fd = try_lock_run(sandbox)
            self.assertIsNotNone(fd)
            try:
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    code = pc.main(["--dist", str(pc.REPO / "package.json"),
                                    "--sandbox", str(sandbox), "--only", "on"])
            finally:
                os.close(fd)
            self.assertEqual(code, 2)
            self.assertIn("занята", err.getvalue())
            self.assertFalse(sandbox.exists())

    def test_main_reports_lock_error_cleanly(self):
        """Ошибка создания файла лока (путь внутри файла — не «занята») — чистый выход с причиной.

        ENOTDIR/EEXIST на mkdir/open — не занятость: traceback или молчаливый выход
        был бы неправдой о состоянии песочницы. Под root работает: ошибка не про права.
        """

        import demo.ptycheck as pc

        out, err = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as d:
            blocker = Path(d) / "blocker"
            blocker.write_text("не каталог", encoding="utf-8")
            sandbox = blocker / "sandbox"  # лок = blocker/sandbox.lock:mkdir цепочки падает на файле
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = pc.main(["--dist", str(pc.REPO / "package.json"),
                                "--sandbox", str(sandbox), "--only", "on"])
            self.assertEqual(code, 2)
            self.assertIn("не удалось взять лок", err.getvalue())
            self.assertNotIn("занята", err.getvalue())
            self.assertNotIn("Traceback", err.getvalue())


class RunCastPathTest(unittest.TestCase):
    """Дефолтный путь cast'ов производен от песочницы — та же схема, что у лока.

    Лок сериализует только прогоны с ОДИНАКОВЫМ --sandbox: два прогона с разными
    песочницами идут параллельно и не имеют права писать в одни и те же cast-файлы
    (касты — артефакты разбора; затёртый непригоден для разбора).
    """

    def test_default_sandbox_cast_path_is_unchanged(self):
        # путь дефолтного прогона закреплён: demo/out/ptycheck-<фаза>.cast (его
        # упоминают AGENTS.md и docs/development*.md — молчаливый сдвиг разойшёлся бы с докой)
        self.assertEqual(cast_pattern_for(REPO / "demo" / "out" / "ptycheck"),
                         str(REPO / "demo" / "out" / "ptycheck-{phase}.cast"))

    def test_cast_is_a_sibling_of_the_sandbox(self):
        # та же схема, что у лока: сосед песочницы, имя от пути песочницы
        self.assertEqual(cast_pattern_for(Path("/tmp/x/sb")), "/tmp/x/sb-{phase}.cast")
        self.assertEqual(lock_path_for(Path("/tmp/x/sb")), Path("/tmp/x/sb.lock"))

    def test_different_sandboxes_give_different_cast_paths(self):
        # равные имена в разных каталогах не делят cast'ы: лок производен от ПОЛНОГО пути
        self.assertNotEqual(cast_pattern_for(Path("/tmp/a/sb")),
                            cast_pattern_for(Path("/tmp/b/sb")))

    def _run_main_capturing_cast(self, extra: list[str]) -> tuple[list[str], str]:
        """main с заглушённым аппаратом проверок; run_phase записывает args.cast.

        Возвращает (список шаблонов cast'ов, который получила бы каждая фаза, RESOLVED
        путь песочницы прогона).
        """

        import demo.ptycheck as pc

        captured: list[str] = []
        stubbed = ("run_phase", "stream_checks", "tab_checks", "csi_checks", "caret_checks",
                   "page_checks", "sub_page_checks", "form_page_checks", "cjk_checks",
                   "store_linked_checks", "store_off_checks",
                   "registry_frame_checks", "repair_checks", "conflict_checks", "gap_checks",
                   "narrow_layout_checks", "compose_checks",
                   "debug_log_check")
        saved = {name: getattr(pc, name) for name in stubbed}
        out, err = io.StringIO(), io.StringIO()

        def fake_run_phase(name, fx, dist, args):
            captured.append(args.cast)
            return ""

        try:
            for name in stubbed:
                setattr(pc, name, fake_run_phase if name == "run_phase"
                        else (lambda *a, **k: None))
            with tempfile.TemporaryDirectory() as d:
                sandbox = Path(d) / "sandbox"
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    code = pc.main(["--dist", str(pc.REPO / "package.json"),
                                    "--sandbox", str(sandbox),
                                    "--only", "on,repair", *extra])
                resolved = str(sandbox.resolve())
        finally:
            for name, value in saved.items():
                setattr(pc, name, value)
        self.assertEqual(code, 0, err.getvalue())
        return captured, resolved

    def test_main_derives_default_cast_from_sandbox(self):
        """main без --cast выводит путь из песочницы: фазы получают <песочница>-<фаза>.cast.

        Мутация «убрать вывод дефолта» оставила бы args.cast = None — прогон упал бы
        на .replace, а этот тест не дошёл бы до ассерта.
        """

        captured, resolved = self._run_main_capturing_cast([])
        self.assertEqual(captured, [resolved + "-{phase}.cast"] * 2)

    def test_main_keeps_explicit_cast(self):
        """Явный --cast переопределяет вывод: мутация «выводить всегда» (игнорировать
        явный путь) обязана падать здесь — фазы получили бы шаблон песочницы вместо заданного.
        """

        with tempfile.TemporaryDirectory() as d:
            explicit = str(Path(d) / "c.cast")
            captured, _ = self._run_main_capturing_cast(["--cast", explicit])
        self.assertEqual(captured, [explicit] * 2)


if __name__ == "__main__":
    unittest.main()
