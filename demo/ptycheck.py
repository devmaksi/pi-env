"""PTY-регрессия собранного pi-env: настоящий `dist/index.js` в настоящем PTY.

Сквозные тесты `test/*.test.ts` эмулируют и терминал, и файловую систему. Здесь
и то и другое настоящее: бинарь из `dist/`, PTY вместо фейкового терминала и
песочница вместо живых каталогов. Проверяются три вещи:

* кадр рисуется — alt-screen, координаты курсора внутри кадра, дифф-репок вместо
  полной перерисовки каждого кадра;
* клавиши работают — TAB по вкладкам, ↓+Enter в суб-экран «Корзина», Esc назад,
  печатные клавиши не-ASCII доходят до текстового поля и попадают в кадр;
* именованные клавиши привязки (карточка «Привязать delete/home/end/pageup/pagedown в
  текстовых полях») меняют значение в настоящем TUI: Home/End двигают каретку, Delete
  стирает символ после неё — позитивная сторона, `caret_checks` (отрицательная — `csi_checks`);
* пагинация списка (карточка «PTY-проверка PgUp/PgDn (pageJump) в списках»): PgDn/PgUp
  шагают списком «Окружения» длиннее кадра на страницу, окно списка (scrollTop)
  прокручивается — позитивная сторона, `page_checks` (отрицательная — `csi_checks`:
  PageUp в текстовом поле — мусор);
* pageJump вне reducerMain (карточка «PTY-проверка pageJump на экранах вне reducerMain»):
  PgDn/PgUp в суб-экране «Корзина» со списком длиннее кадра — привязка живёт в машине
  суб-экрана (`trashMachine`, `src/state-trash.ts`), а не в `reducerMain`, и мутация
  этой ветки фазой «пагинация» не ловится — позитивная сторона, `sub_page_checks`;
* pageJump в пикере формы (карточка «PTY-покрытие pageJump на формах и пикерах»):
  PgDn/PgUp в пикере «Свои инструменты» формы создания со списком длиннее кадра —
  привязка живёт в `listViewReducer` (`src/state-form.ts`), а не в `reducerMain` и не
  в машине суб-экрана, и мутация этой ветки фазами «пагинация»/«pgsub» не ловится —
  позитивная сторона, `form_page_checks` (фаза `pgform`, свой корень и каталог агента);
* CJK в текстовом поле на собранном бинаре (карточка «PTY-фаза: закрепить CJK в полях
  на собранном бинаре»): 环×17 + 😀 (символ вне BMP) набираются в поле имени копии —
  путь parseKeys → isPrintable → поле → кадр на настоящем PTY; имя не влезает в левую
  колонку, и обрезка (`truncateVisible` по графемным кластерам) режет его на 48 клетках —
  эмодзи и каретка не влезают; границы кадра стоят на своих колонках в обеих моделях
  клеток (резерв CUP для широких символьных последовательностей) — `cjk_checks`
  (фаза `cjk`);
* суб-экран «Общий состав артефактов» (карточка «PTY-фаза суб-экрана «Общий состав
  артефактов»»): строка вкладки → Enter → суб-экран → Enter по предмету → подтверждение
  → второй Enter → запись состава (`doComposeArtifacts` пишет `settings.json` всем
  связанным окружениям): парные проверки кадра и диска, молчание `agents/` (Enter по
  предмету без состава подтверждения не открывает), object-форма вне жертв и не
  перезаписана, ноль pi-команд (синхронная операция) — `compose_checks` (фаза
  `compose`, свой корень песочницы: связанные артефактные корни и предметы в общем
  каталоге);
* текстовое поле честно говорит причину отказа — Enter по имени с кириллицей даёт
  строку `err.name-invalid`, а не молчаливое копирование;
* операция общего хранилища (строка «Хранилище» формы окружения) делает симлинки
  в песочнице и не трогает живой каталог агента;
* вкладка «Расширения» честно называет состояние реестра хранилища: пустой реестр — не
  «не подключено», а нечитаемый (висячая ссылка, каталог вместо файла) не обещает
  установку там, где pi по этому состоянию файла ничего не создаст; битое содержимое
  (`<store>/settings.json` = «{ не json», файл читаем) — не «реестр пуст», а та же строка
  «не читается» с путём файла и причиной разбора (карточка «PTY-фаза «битый реестр»»);
  файл без прав (chmod 000) советует восстановить доступ, а не «пересоздайте вручную»,
  и фаза пропускается под root — root не слушает права
  (фазы `registry-*`, `registry_frame_checks`);
* `R` на строке окружения чинит оборванные связи: между фазами симлинки `models.json` и
  всех семи корней становятся висячими, клавиша обязана восстановить их и сказать об этом
  (фаза `repair`, `repair_checks`);
* `R` на строке окружения чинит и висячую ссылку реестра: `<store>/settings.json` —
  висячая симлинк-ссылка при связном хранилище (зависимость «on»), клавиша обязана снять
  её, донести объявления связанных агентов и сказать об этом статусом
  «Реестр хранилища восстановлен», а кадр вкладки «Расширения» после TAB — без
  «не читается» и со строкой пакета из объявления (фаза `registry-repair`,
  `registry_repair_checks`);
* `R` на строке окружения снимает и петлю ссылок реестра (ELOOP): `<store>/settings.json` —
  петля из двух узлов (a→b→a) при связном хранилище, `stat` по цепи падает с ELOOP — тот же
  класс dangling, что и висячая ссылка (`storeRegistryDanglingLink`: петля лечится снятием),
  и та же починка `R` (`repairStoreRegistry`); маркеры и корпус проверок фазы те же, что у
  `registry-repair`, плюс на диске — отсутствие хвоста двухузловой петли (`loop-b` снимается
  вместе с реестром; фаза `registry-loop`, `registry_loop_checks`); root-гард не нужен —
  ELOOP не зависит от прав (chmod в фикстуре нет);
* `R` на строке окружения при chmod 000 на КАТАЛОГЕ хранилища говорит правду: связи целы,
  нечитаем лишь путь хранилища — рапорт «связь восстановлена» был бы ложным успехом,
  фаза ждёт статус «Хранилище не читается…» и проверяет, что `R` не тронул симлинки
  (фаза `store-unreadable`, `store_unreadable_checks`);
* вкладка «Расширения» честно называет нечитаемый путь хранилища: chmod 000 на каталоге
  `<store>` — кадр говорит «Реестр хранилища не читается» с подсказкой восстановить
  доступ и НЕ говорит «Хранилище не подключено» (прежний дефект читал отказ в доступе
  как отсутствие: совет включить уже включённое скрыл бы настоящую причину); фаза
  пропускается под root — root не слушает права (фаза `store-unreadable-ext`,
  `store_unreadable_ext_checks`);
* `S` во вкладке «Расширения» приводит хранилище к объявлениям: конфликт источников
  (суб-экран выбора победителя с подтверждением и предпросмотром жертв) и разрыв реестра
  (`view gap`) — `pi remove` проигравшего и `pi install` победителя в `<store>` с
  перезаписью объявлений окружений (фазы `conflict`/`gap`, `conflict_checks`/`gap_checks`,
  журнал вызовов подставки `pi`);
* guard нечитаемого реестра на операции (карточка «PTY-фаза: guard нечитаемого реестра
  на собранном бинаре»): внешний chmod 000 на `<store>/settings.json` МЕЖДУ загрузкой
  списка и нажатием `S` (hook шага, как в app-store.test.ts) — `doResolveConflict`
  отказывает: статус с причиной err.store-registry-unreadable в шаблоне отказа, объявлений
  и pi-команд нет, ложный рапорт «победитель» исключён; включение хранилища при нечитаемом реестре
  (свой корень песочницы) не запускает докачку объявлений и говорит причину
  (фаза `enable-unreadable`); обе фазы пропускаются под root — root не слушает права
  (фаза `conflict-unreadable`, `conflict_unreadable_checks`);
* guard неразбираемого реестра на операции (карточка «PTY-фаза: операции в хранилище при
  реестре, который pi не разберёт»): `<store>/settings.json` с trailing commas — терпимый
  парсер pi-env видит объявления (список вкладки грузится, `S` открывает суб-экран), а
  строгий JSON.parse pi на нём падает (эмпирика pi 1.8.0: `pi install` — код 0 «Installed»
  и ноль записанных байт, `pi remove` — код 1): обе операции отказывают ДО pi-команд —
  фаза `conflict-unparsable` (статус с причиной err.store-registry-unparsable, ложный
  рапорт «победитель…» исключён, объявления и реестр целы) и фаза `enable-unparsable`
  (включение состоялось, докачка отказана — причина в статусе, ноль pi-команд);
  файл читаем, важна содержимое: без chmod и без root-гарда
  (`conflict_unparsable_checks`, `enable_unparsable_checks`);
* узкий кадр 40×10: правая колонка с подсказками не рисуется, таб-бар и футер переходят на
  короткие формы — отдельный набор маркеров одноколоночной раскладки (фаза `narrow`,
  `narrow_layout_checks`);
* закрытие терминала (карточка «PTY-фаза hangup»): `scripts/mutate.mjs` под PTY с
  detached-деревом `--run`, master-сторона закрыта — SIGHUP уходит в fg-группу
  терминала, и handler обязан поймать его сам и снять дерево (detached-дерево fg-сигнал
  ядра не получает): маркер в stderr процесса, код выхода 130, pgid-разделение,
  мёртвое дерево, восстановленный fixture (фаза `hangup`, `hangup_checks`,
  `ptycast.record_hangup`);
* Ctrl+C (карточка «путь доставки SIGINT»): тот же стенд, что и у hangup, но путь
  доставки — ISIG: \x03, записанный в master, ядро превращает в SIGINT fg-группы
  терминала; detached-дерево fg-сигнал не получает — handler обязан снять группу сам
  (фаза `sigint`, `sigint_checks`, `ptycast.record_ctrlc`).

Внешние бинарники подменяются подставными из песочницы (`home/bin/pi`, `home/bin/npm`,
первый в `PATH` прогона): подставка `pi` журналирует вызовы и правит настоящий
`<agent>/settings.json` и дерево `npm/` так же, как pi (идентичность = имя npm без версии),
а `npm outdated` получает пустую карту — прогон не ходит в сеть и не требует настоящего pi.

`PI_CODING_AGENT_DIR` всегда указывает на каталог агента внутри песочницы, а
«живые» каталог агента и корень окружений — подставные: прогон создаёт для них
фикстуру вне песочницы (временный каталог) и закрепляет на неё
`PI_CODING_AGENT_DIR` / `PI_ENV_ROOT`, потому что на раннере живых каталогов нет
и пустой снимок делал бы проверку «живые каталоги не тронуты» вакантной.
Снимок (симлинк-против-каталога у npm/ и git/, хеши конфигов) сравнивается до и
после прогона: именно так регрессия ловит возврат к дефекту, когда диалог
«Хранилища» переносил npm/ и git/ живого агента в `<root>/.store`.
"""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import re
import shlex
import shutil
import signal
import stat
import sys
import tempfile
import time
import unicodedata
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from demo.ptycast import (ALT_SCREEN_OFF, ALT_SCREEN_ON, DOWN, ENTER, ESC, TAB, UP, HangupRun,
                          Step, record, record_ctrlc, record_hangup, write_cast)

REPO = Path(__file__).resolve().parent.parent
SANDBOX = REPO / "demo" / "out" / "ptycheck"

COLS, ROWS = 100, 32
# Кадр фазы «узкий»: одноколоночная раскладка (порог WIDE_MIN = 62 в `src/layout.ts`),
# правая колонка не рисуется. Фиксированные размеры — Purpose фазы, а не параметр прогона.
NARROW_COLS, NARROW_ROWS = 40, 10
# Дифф-репок узкого кадра меньше (короткие строки, мало вкладок за прогон): порог
# позиционирующих последовательностей ниже общего.
NARROW_MIN_CUPS = 8
UP_CLAMP = 12
ENV_NAME = "e0"
MAIN_PKG = "npm:main-pkg@1.0.0"
ENV_PKG = "npm:demo-pkg@1.0.0"
# Конфликт источников: та же идентичность `npm:main-pkg`, но объявление без версии —
# второй источник группы (суб-экран выбора победителя, фаза `conflict`).
PI_UNPINNED = "npm:main-pkg"
# Разрыв реестра: пакеты, объявленные окружением, которых в реестре нет (или он стоит
# на другом источнике той же идентичности) — фаза `gap`.
GAP_NEW = "npm:gap-pkg@2.0.0"
GAP_OLD = "npm:gap-pkg@1.0.0"
# Пакет фикстуры фазы «включение при нечитаемом реестре»: объявление окружения, которое
# ушло бы в докачку `pi install`, читайся реестр (фаза `enable-unreadable`, свой корень).
ENABLE_PKG = "npm:enable-pkg@1.0.0"
ENABLE_PKG_NAME = "enable-pkg"  # имя каталога `npm/node_modules/<имя>` (как его кладёт pi)
PI_LOG_NAME = "pi-invocations.log"
EXIT_MARK = "PIENV_EXIT=0"
# Порог непустоты прогона — снизу от фактического числа проверок, с запасом на легитимные
# правки аппарата. Если хуки проверок перестанут добавляться (рефакторинг stream_checks/
# store_linked_checks, пропавший expect), прогон напечатает «проверок: N, падений: 0» и
# выйдет с кодом 0 — ложная уверенность того же класса, что регистр буквенных клавиш;
# ниже порога прогон обязан упасть (код 1).
MIN_CHECKS = 40

# Фаза «hangup» (закрытие терминала): mutate гоняется под PTY с detached-деревом
# `--run`; закрытие master-стороны доставляет SIGHUP в fg-группу терминала (mutate),
# а handler обязан убить дерево сам (`killRunGroup`) — detached-дерево fg-сигнал ядра
# не получает. Маркер — строка handler'а в stderr процесса (ФАЙЛ, не PTY: после
# закрытия master slave-сторона мертва, вывод после hangup потоком не снимается);
# связь с источником `scripts/mutate.mjs` держит тест.
#
# Фаза «sigint» (Ctrl+C) — тот же стенд и те же тайминги, но путь доставки другой:
# \x03 в master превращает ядро (ISIG) в SIGINT fg-группы терминала. Detached-дерево
# fg-сигнал не получает — handler обязан снять группу сам. Маркер — та же строка
# handler'а `scripts/mutate.mjs` с другим именем сигнала.
#
# Обе фазы проверяют и пересборку dist после сигнала (карточка «Пересборка dist при
# мёртвом терминале»): предупреждения «пересборка dist не удалась» в stderr нет, а
# dist/index.js переписан (mtime СТРОГО новее снимка до фазы: файл, который не переписали,
# остаётся равным снимку, и «>=» пропустило бы его вакуумно — закреплено мутацией «handler
# не ловит сигнал»); при мёртвом терминале сборка идёт со stdio: ignore, и мёртвый tty
# не должен ронять пересборку кодом 1.
HANGUP_DIR = "hangup"
HANGUP_MARKER = "mutate: получен SIGHUP"
HANGUP_SLEEP = 30            # время жизни внука `--run`; на сорванном пути живёт до cleanup
HANGUP_READY_TIMEOUT = 15.0  # ожидание pidfile: старт node + mutate + sh
HANGUP_EXIT_GRACE = 10.0     # waitpid после сигнала: handler обязан завершиться
HANGUP_FIXTURE_NAME = "fixture.txt"
HANGUP_FIXTURE_TEXT = "line-one\nhangup-block\nline-three\n"
HANGUP_OLD = "hangup-block"
HANGUP_NEW = "MUTATED"

SIGINT_DIR = "sigint"
SIGINT_MARKER = "mutate: получен SIGINT"
SIGINT_FIXTURE_TEXT = "line-one\nsigint-block\nline-three\n"
SIGINT_OLD = "sigint-block"
SIGINT_NEW = "MUTATED"
# Внук `--run` фазы sigint — node, а не sleep: sh ставит фонового потомка (`&`)
# с SIG_IGN на SIGINT/SIGQUIT (правило POSIX для оболочки без job control; SigIgn
# в /proc потомка подтверждает: 0x6), и sleep пережил бы групповой SIGINT
# handler'а — проверка «handler снял группу, а не только sh» стала бы
# невыполнимой. Node перебивает унаследованный игнор (своя обработка SIGINT),
# и настоящий `--run` mutate — как раз дерево npm/node. Внук hangup-фазы
# (sleep) от SIGHUP не игнорирует — там прежний фикстур.
SIGINT_GRANDCHILD = "node -e 'setInterval(()=>{},1000)'"

# Маркеры кадра: русские строки из src/locales/ru.json (язык песочницы закреплен в
# `<root>/.pi-env.json`, как это делает съёмка демо). Язык кадра здесь не проверяется.
M_LIST = "Создать"                    # строка списка окружений: «Создать» есть только в нём
M_EXT = "Расширения (общее хранилище)"
M_MCP = "MCP (основной агент)"
M_SETTINGS = "Корневой каталог:"
M_ABOUT = "CLI для управления окружениями pi"
M_TRASH = "Esc — назад"          # пустая корзина: подсказка суб-экрана
M_STORE_OFF = "Хранилище: свои каталоги"
M_STORE_LINKED = "Хранилище: общие каталоги"
M_STORE_CONFIRM = "Общее: модели, пакеты, артефакты?"
M_STORE_ON = "Хранилище включено: модели, пакеты и артефакты общие"
M_CLONE = "Клонирование окружения"
M_NAME_INVALID = "Имя: только латинские буквы, цифры, «_» и «-»"
# Фазы реестра (кадр вкладки «Расширения» для состояния `<store>/settings.json`): живые
# строки из src/locales/ru.json, согласие маркеров со словарём стережёт demo/test_ptycheck.py.
M_REGISTRY_EMPTY = "Реестр хранилища пуст: пакетов нет"  # ext.store.registry-empty
M_REGISTRY_BROKEN = "Реестр хранилища не читается"  # ext.store.registry-broken
M_INSTALL_BTN = "＋ Установить"  # строка кнопки: '＋ ' + btn.install
M_INSTALL_HINT = "＋ Установить — добавить пакет в хранилище"  # ext.store.registry-empty.hint
M_MANUAL_HINT = "Пересоздайте <store>/settings.json вручную"  # ext.store.registry-broken.hint (литерал <store>)
M_REPAIR_HINT = "R на вкладке «Окружения» — восстановить реестр"  # ext.store.registry-broken.hint-repair
M_UNREADABLE_HINT = "Восстановите доступ к <store>/settings.json"  # ext.store.registry-broken.hint-unreadable (литерал <store>)
M_STORE_NOT_CONNECTED = "Хранилище не подключено"  # ext.store.empty
M_REGISTRY_PATH = "Реестр: "  # префикс ext.store.registry-broken.path: '{v}' — цель ссылки
# Фаза `registry-corrupt`: причина разбора битого содержимое — начало строки
# envs.problem.settings («settings.json не читается: {v}", '{v}' — текст сбоя JSON.parse):
# колонка режет остаток по ширине, поэтому маркер — видимое начало (тот же расчёт, что у
# M_CONFLICT_UNRESOLVED). Появление строки доказывает, что причина напечатана: при
# `reason === null` секция не пушит её вовсе (src/sections.ts).
M_CORRUPT_REASON = "settings.json не читается:"
# Фаза `repair`: статус починки связей (начало status.store-repaired — полный текст с
# «(модели, пакеты и артефакты)» в футер влезает, но префикс не зависит от его длины).
M_STORE_REPAIRED = "Связь с хранилищем восстановлена"
# Фаза `registry-repair` (карточка «PTY-фаза: R чинит висячую ссылку реестра»): статус
# status.registry-restored — R починил ТОЛЬКО реестр: связи целы (setup фазы вешает
# висячую ссылку только на реестр), и рапорт «связь восстановлена» был бы неправдой
# (конвенция «рапортим только починенное», `src/run.ts`). Полный текст в футер влезает,
# маркер — префикс (конвенция M_STORE_REPAIRED).
M_REGISTRY_RESTORED = "Реестр хранилища восстановлен"  # status.registry-restored
# Кадр вкладки «Расширения» после починки: строка пакета из объявления окружения — имя
# + два пробела + счётчик использования (`extList` склеивает их «  », композиция
# раскладки, как у «>   tool11» фазы «pgform»). Счётчик «1 окр.» детерминирован: пакет
# объявлен ровно одним агентом (e0); TAB сбрасывает курсор на 0, поэтому первой строкой
# (и выделенной) стоит main-pkg — из объявления основного агента.
M_PKG_ROW = "demo-pkg  1 окр."
# Фаза `store-unreadable` (карточка «PTY-фаза «хранилище без прав»»): chmod 000 на КАТАЛОГЕ
# <store> — путь не читается (EACCES при обходе), связи целы (`unreadable` в `linkStateTo`):
# `R` обязан сказать status.store-unreadable, рапорт починки (M_STORE_REPAIRED) — ложный
# успех. Строки инфо-панели — из того же снимка: envs.problem.models-unreadable и начало
# envs.problem.store-unreadable («{v}» — список корней, строка длинная и режется колонкой).
M_STORE_UNREADABLE = "Хранилище не читается"  # начало status.store-unreadable
M_MODELS_UNREADABLE = "каталог моделей не читается"  # envs.problem.models-unreadable
M_NO_ACCESS_STORE = "нет прав на хранилище"  # начало envs.problem.store-unreadable
# Метки двух ⚠-состояний в строке списка пакета вкладки «Расширения» (карточки eb8c0631
# и 2237d27c): список говорит сам, без инфо-панели, поэтому метка обязана быть видна
# в кадре ДО нажатия S — фазы conflict/gap вкладку уже открывают. Парные негативы держат
# conflict_checks/gap_checks: после разрешения состояние исчезает и метка в поток не
# возвращается (иначе конфликтная строка показывала бы чужую «не в хранилище» и наоборот —
# состояния лечатся РАЗНЫМИ экранами S). Композиция раскладки: '⚠ ' + значение словаря
# (extList склеивает « ⚠ »), согласие со словарём держит MarkerLocaleTest.
M_CONFLICT_ROW = "⚠ конфликт источников"  # ext.store.conflict.row
M_GAP_ROW = "⚠ не в хранилище"  # ext.store.gap.row.short
# Фазы `conflict`/`gap`: кадры суб-экранов выбора и приведения (ext.conflict.*, busy.resolving,
# ext.gap.*, статусы status.conflict-resolved / status.registry-repaired — по префиксу).
# Предпросмотр жертв (in-store / will-remove / will-install) — обязанность разрушительной
# операции показывать, что уйдёт и что встанет; маркеры фиксируют именно их.
M_CONFLICT_TITLE = f"Конфликт «{PI_UNPINNED}»: источник-победитель"  # ext.conflict.title
M_CONFLICT_IN_STORE = f"В хранилище сейчас: {MAIN_PKG}"  # ext.conflict.in-store
M_CONFLICT_WILL_REMOVE = f"Уйдёт из хранилища: {MAIN_PKG}"  # ext.conflict.will-remove
M_CONFLICT_WILL_INSTALL = f"Будет установлено: {PI_UNPINNED}"  # ext.conflict.will-install
M_CONFLICT_CONFIRM = f"Применить «{PI_UNPINNED}»?"  # ext.conflict.confirm
M_CONFLICT_BUSY = f"Приведение хранилища к {PI_UNPINNED}…"  # busy.resolving
M_CONFLICT_DONE = f"Конфликт «{PI_UNPINNED}»: победитель {PI_UNPINNED}"  # начало status.conflict-resolved
# Фаза `conflict-unreadable`: отказ guard'а нечитаемого реестра — начало status.conflict-error
# с утверждением причины err.store-registry-unreadable (до « — »): полный текст с причиной
# длиннее футера, и кадр режет статус-строку по ширине, поэтому маркер — видимое начало
# (тот же расчёт, что в app-store.test.ts). Негатив фазы — M_CONFLICT_DONE: ложный рапорт
# «победитель» без guard'а.
M_CONFLICT_UNRESOLVED = (f"Конфликт «{PI_UNPINNED}» в хранилище не разрешён: "
                         "реестр хранилища не читается")
M_GAP_TITLE = "Приведение реестра хранилища: 1"  # ext.gap.title, n=1
M_GAP_DECLARED = f"Объявлено: {GAP_NEW}"  # ext.gap.declared
M_GAP_CONFIRM = f"Применить «{GAP_NEW}»?"  # ext.conflict.confirm на разрыве
M_GAP_WILL_REMOVE = f"Уйдёт из хранилища: {GAP_OLD}"  # ext.conflict.will-remove
M_GAP_WILL_INSTALL = f"Будет установлено: {GAP_NEW}"  # ext.conflict.will-install
M_GAP_BUSY = f"Приведение хранилища к {GAP_NEW}…"  # busy.resolving на приведении
M_GAP_DONE = f"Реестр хранилища приведён к {GAP_NEW}"  # начало status.registry-repaired
# Фаза `enable-unreadable`: статус guard'а докачки при нечитаемом реестре — весь
# status.store-registry-unreadable: в футер влезает целиком (короче внутренней ширины),
# поэтому маркер не режется префиксом. Негатив фазы — M_STORE_ON: общий факт включения
# («Хранилище включено…») неважнее причины.
M_ENABLE_UNREADABLE = ("Реестр хранилища не читается — объявления пакетов не добавлены "
                       "в хранилище; восстановите доступ")
# Фаза `conflict-unparsable`: отказ guard'а неразбираемого реестра — начало status.conflict-error
# с утверждением причины err.store-registry-unparsable (до « — »): полный текст с причиной
# длиннее футера, и кадр режет статус-строку по ширине, поэтому маркер — видимое начало
# (тот же расчёт, что у M_CONFLICT_UNRESOLVED). Негатив фазы — M_CONFLICT_DONE: ложный
# рапорт «победитель…» без guard'а.
M_CONFLICT_UNPARSED = (f"Конфликт «{PI_UNPINNED}» в хранилище не разрешён: "
                       "реестр хранилища не разбирается")
# Фаза `enable-unparsable`: статус guard'а докачки при неразбираемом реестре — начало
# status.store-registry-unparsable (полный текст с «; исправьте файл реестра вручную»
# длиннее внутренней ширины футера, поэтому маркер — префикс). Негатив фазы — M_STORE_ON:
# общий факт включения («Хранилище включено…») неважнее причины.
M_ENABLE_UNPARSED = ("Реестр хранилища не разбирается — объявления пакетов не добавлены "
                     "в хранилище")
# Фаза `compose` (общий состав артефактов): песочница со своим корнем — связанные
# артефактные корни и предметы в общем каталоге (фикстура-образец —
# `rootWithLinkedSkills()` в test/app-store.test.ts, расширенная вторым корнем):
# c0 снял предмет `skills/e2e` `-`-записью, c1 держит object-форму `settings.skills`
# (deprecated-запись pi мигрирует сам: виден, но вне жертв и помечен), предмет
# `agents/doc` состава не имеет — Enter по нему молчит. Маркеры — живые строки
# src/locales/ru.json; длинные (заметка agents/, object-форма) режутся колонкой,
# поэтому маркер — видимое начало (тот же расчёт, что у M_STORE_UNREADABLE).
COMP_ENVS = ("c0", "c1")
COMP_SKILL_ITEM = "e2e"
COMP_AGENTS_ITEM = "doc"
COMP_DISABLED_ENTRY = "-skills/e2e"
COMP_OBJECT_FORM = {"customDirectories": []}
M_COMP_ROW = "Общий состав артефактов (2)"  # btn.artifact-comp {n: 2}: предмета два
M_COMP_INFO = "Предметы общего каталога: кто их видит"  # начало ext.comp.info: строка переносится
# по ширине панели (pushInfoLine), полный текст не появляется непрерывным — маркер — первый
# фрагмент (тот же расчёт, что у M_STORE_UNREADABLE)
M_COMP_SKILL_ROW = "> skills/e2e"  # суб-экран: выделенная строка предмета (префикс "> ")
M_COMP_DISABLED_SUFFIX = "⚠ снято: 1"  # ext.comp.row-disabled {n: 1} (композиция: '  ⚠ ' + значение)
M_COMP_VIA_ENTRY = "c0: -запись"  # ext.comp.via.entry: механизм снятия '-записью'
M_COMP_OBJECT_FORM = "settings.skills в объектной форме"  # начало ext.comp.object-form {root: skills}
M_COMP_HINT = "Enter — отметить состав для всех окружений"  # ext.comp.hint.enter
M_AGENTS_ROW = "> agents/doc"  # суб-экран: курсор на предмете без состава
M_AGENTS_NOTE = "agents/ — общий каталог"  # начало envs.artifacts.agents (строка длинная)
M_COMP_TARGET = "Включить во всех окружениях: skills/e2e"  # ext.comp.target-on + ': ' + корень/предмет
M_COMP_CONFIRM_HINT = "↑↓ — цель, Enter — применить"  # ext.comp.target.hint
M_COMP_WILL = "Изменят записи 1 окружений:"  # ext.comp.will-change {n: 1}: object-форма вне жертв
M_COMP_DONE = "Состав записан: 1 окружений"  # начало status.comp-applied {n: 1}
M_COMP_SKIP = "Пропущено (object-форма settings): 1"  # status.comp-skipped {n: 1}
# Реестры фаз unparsable: файл ЧИТАЕТСЯ терпимым парсером pi-env (trailing commas —
# политика терпимости читателя pi-env), но строгий JSON.parse pi на нём падает:
# `storeRegistryUnparsable` → true. Guard обязан отказать операции до pi-команд и сам
# файл не трогать: объявление, записанное guard'ом, скрыло бы класс «pi не разберёт».
UNPARSED_REGISTRY_CONFLICT = '{\n  "packages": ["npm:main-pkg@1.0.0"],\n}\n'
UNPARSED_REGISTRY_ENABLE = '{"packages": [],}'
# Фаза `narrow`: маркеры ОДНОКОЛОНОЧНОЙ раскладки. Таб-бар при внутренней ширине 38
# (40 - 2) не вмещает полных имён и переключается на короткие (`tabBarPlan`, `src/render.ts`):
# активная вкладка берётся в квадратные скобки, поэтому «[Окр]» и «[Окружения]» — разные
# строки. Футер при inner < LEGEND_WIDE_MIN печатает короткую легенду.
# Позитивная сторона слияния инфо-панели: при 40×10 в окне кадра видна лишь ПЕРВАЯ строка
# панели (контентных строк 6, список занимает 5), а она текстово совпадает со строкой списка,
# поэтому маркер — строка панели режима «Создать» («Выберите окружение», `envs.pick`): её
# печатает ТОЛЬКО инфо-панель, и без слияния right→left (`renderEnvList`) её в потоке нет.
# Отрицательная половина: строки, которые при двух колонках были бы в потоке — «Путь:»
# (правая колонка списка окружений; в фазе окружение не выбрано, поэтому её нет и при
# одноколоночности); «Space — переключить» после слияния в `renderSettings` стал
# ПОЗИТИВНЫМ: вкладка «Настройки» посещается TAB-циклом, и без слияния строки в потоке нет.
M_NARROW_ENVS = "[Окр]"  # tab.envs.short в скобках
M_NARROW_EXT = "[Расш]"  # tab.extensions.short
M_NARROW_SETTINGS = "[Настр]"  # tab.settings.short
M_NARROW_ABOUT = "[Справка]"  # tab.about.short
M_NARROW_FOOT = "↑↓ TAB Enter Space Esc"  # footer.legend1.narrow
M_NARROW_PICK = "Выберите окружение"  # envs.pick: строка ТОЛЬКО инфо-панели списка окружений
M_NARROW_SPACE_HINT = "Space — переключить"  # settings.hint.space: строка ТОЛЬКО инфо-панели настроек
M_NO_INFO_PATH = "Путь:"  # начало envs.path: строка ТОЛЬКО правой колонки списка окружений
# Кириллица, которую прогон набирает в поле имени копии. Со снятой правкой `isPrintable`
# (ASCII 0x21..0x7e) эти клавиши исчезали молча: имя осталось бы «e0-copy», Enter
# скопировал бы окружение, и ни `M_CLONE_NAME`, ни `M_NAME_INVALID` в потоке не появились бы.
TYPED = "хплохо"
COPY_BASE = f"{ENV_NAME}-copy"  # имя копии по умолчанию: `clone.name-default` с подставленным именем
M_CLONE_NAME = f"{COPY_BASE}{TYPED}"  # кадр: напечатанное имя целиком в левой колонке
# Позитивная сторона привязки именованных клавиш (карточка «Привязать delete/home/end…»):
# строка имени рисуется глифом каретки `▌` на месте каретки (`sections.ts`), поэтому маркер —
# непрерывный участок строки: в нём видно и значение, и положение каретки на момент репака.
# Вторая сессия «Клонирования» набирает в поле: Home+X, End, «abc», ←, Delete, End+z.
CARET = "▌"
M_HOME_SPLIT = f"X{CARET}{COPY_BASE}"   # X напечатан в НАЧАЛЕ имени (Home двигает каретку)
M_END_CONTIG = f"X{COPY_BASE}{CARET}"   # End вернул каретку в конец: имя непрерывно
M_TYPE_ABC = f"{COPY_BASE}abc{CARET}"   # «abc» набраны в конец имени
M_LEFT_MID = f"{COPY_BASE}ab{CARET}c"   # ← поставил каретку между «b» и «c»
# Итог «abc»+←+Delete при верном Delete (стёр символ ПОСЛЕ каретки — «c»): имя «…copyab»,
# набранный затем «z» даёт этот непрерывный участок. Мутации дают другие строки: привязка
# Delete снята — «…copyabcz» («z» встаёт за «c» конца «…abc»), Delete==Backspace — «…copyacz».
M_DELETE_Z = f"{COPY_BASE}abz"

# Фаза «cjk» (карточка «PTY-фаза: закрепить CJK в полях на собранном бинаре»): в поле
# имени копии печатаются CJK (环, U+73AF, East Asian Width W — две клетки в 2-клеточной
# модели) и символ вне BMP (😀, U+1F600 — в JS пара суррогатов). Имя доводится до границы
# обрезки кадра: строка имени «> Имя: » + «e0-copy» + 环×17 + 😀 + каретка `▌`, левая
# колонка = (100-2)//2 = 49 клеток; префикс 14 клеток + 34 клетки 环×17 = 48 = leftWidth-1 —
# ни эмодзи (2 клетки), ни каретка (широкий глиф) не влезают, и обрезка по графемным
# кластерам (`truncateVisible`) режет строку на 48 клетках: маркер — видимое начало
# непрерывного участка. Мутация «вернуть обрезку по кодовым блокам» (старый
# `truncateVisible` до карточки b34f827, счёт в единицах UTF-16: 14+17+2+1 = 34 < 49)
# строку НЕ режет — за непрерывным участком становятся видимы эмодзи/каретка, и это
# отрицательные маркеры. Мутация «EAW-ветка wideCount → WIDE_CHARS-only» теряет CUP-резерв
# на строке, где широкие только пользовательские символы (каранет отрезан) — граница
# «│» печатается без CUP и уходит со своей колонки (`stray_border_columns`).
CJK_CHAR = '环'
CJK_N = 17
CJK_EMOJI = '\U0001F600'  # символ вне BMP: в JS UTF-16 это пара суррогатов
M_CJK_TRUNCATED = f"{COPY_BASE}{CJK_CHAR * CJK_N}"       # видимый после обрезки непрерывный участок
M_CJK_OVERFLOW_EMOJI = f"{CJK_CHAR * CJK_N}{CJK_EMOJI}"  # эмодзи за участком: строка НЕ обрезана
M_CJK_OVERFLOW_CARET = f"{CJK_CHAR * CJK_N}{CARET}"      # каретка за участком: обрезка не отрезала её

# Фаза «пагинация»: свой песочный корень (`page/`) со списком «Окружения» длиннее
# кадра: основной + p01..p27 + сепаратор + «Создать» + «Корзина» = 31 строка против 28 строк
# контента (кадр 100×32, CHROME_ROWS = 4 в src/render.ts). PgDn×3 ведёт курсор 0→10→20→29
# (зажим: listLength = 30) и прокручивает окно до [3..30] — «Создать» (строка 29) и «Корзина»
# (строка 30) видны в кадре только при scrollTop > 0; в первом кадре (окно [0..27]) их нет,
# поэтому появление «Создать» в потоке доказывает прокрутку. Выделенная строка — единственная
# с префиксом «> », поэтому «> p10» — непрерывный участок потока с конкретным курсором.
# Имена p01..p27 — с нулём: scan() сортирует localeCompare, и без выравнивания разрядов
# p10 встал бы между p1 и p2 (индексы маркеров разъехались бы).
PAGE_ENVS = 27
M_PAGE_FIRST = "p27"           # первый кадр: окно [0..27], последнее имя списка видно
M_PGD1 = "> p10"               # PgDn×1: выделенная строка p10 (индекс 10)
M_PGD2 = "> p20"               # PgDn×2: выделенная строка p20 (индекс 20)
M_CORZINA = "> Корзина (0)"    # PgDn×3: зажим на последней строке + окно прокручено
M_PGUP2 = "> p09"              # PgUp×2 от «Корзина» (29→19→9): выделенная строка p09

# Фаза «pgsub» (pageJump вне reducerMain): суб-экран «Корзина» со списком длиннее кадра.
# pageJump привязан и в машинах суб-экранов (trashMachine, src/state-trash.ts) — мутация
# этой ветки фазой «пагинация» (reducerMain) не ловится. Запись корзины — каталог
# `<имя>@<unix-мс>` (parseDirName); метки фиксированные и убывающие: sortEntries ставит
# новые сверху, поэтому индекс i списка — всегда t{i+1:02d}, независимо от часов прогона.
# Содержимое записей listTrash не смотрит — достаточно каталогов.
PGSUB_ENVS = 3                 # g01..g03: список «Окружения» короткий — «Корзина» на ↓×(PGSUB_ENVS+2)
PGSUB_TRASH = 30               # t01..t30: заголовок + 30 записей + сепаратор = 32 строки против 28 строк контента
PGSUB_TS_BASE = 1735689600000  # 2025-01-01T00:00:00Z — метки не зависят от времени прогона
M_T01 = "> t01"                # суб-экран открыт: курсор 0 — выбрана первая (самая новая) запись
M_SP1 = "> t11"                # PgDn×1: курсор 10
M_SP2 = "> t21"                # PgDn×2: курсор 20
M_SP3 = "> t30"                # PgDn×3: зажим конца (29) + прокрутка окна (строка t30 вне первого окна [0..27])
M_SPUP = "> t10"               # PgUp×2: 29→19→9

# Фаза «pgform» (pageJump в пикере формы): пикер «Свои инструменты» формы создания со
# списком длиннее кадра. Ветку держит `listViewReducer` (`src/state-form.ts`) — ни
# `reducerMain`, ни машина суб-экрана, поэтому мутацию этой ветки фазы «пагинация»
# (reducerMain) и «pgsub» (trashMachine) не ловят. Инструменты — файлы верхнего уровня
# `extensions/` main-агента (`listCustomTools` в `src/catalog.ts`): 30 файлов с нулевым
# выравниванием — индекс i списка всегда tool{i+1:02d} (сортировка localeCompare).
# Маркеры — точный текст выделенной строки: `createSelects` печатает предмет с префиксом
# отметки («✓ »/«  »), поэтому выделенная неотмеченная строка — «> » + «  toolNN»
# (три пробела между «>» и именем); Space в фазе не жмётся, отметка всегда «  ».
# У фазы СВОИ корень и каталог агента: extensions/ агента фикстуры переезжает в хранилище
# на фазе «включение», и другие агенты получают снятие этих инструментов записями —
# store_linked_checks фазы «включение» ожидал бы пустых отметок окружения.
PGFORM_TOOLS = 30
M_FORM_ROW = "Свои инструменты: 0"  # форма создания: строка «Свои инструменты» со счётчиком 0 (у заголовка пикера двоеточия нет)
M_FT01 = ">   tool01"           # пикер открыт: курсор 0 — выбран первый инструмент
M_FT11 = ">   tool11"           # PgDn×1: курсор 10
M_FT21 = ">   tool21"           # PgDn×2: курсор 20
M_FT30 = ">   tool30"           # PgDn×3: зажим конца (29) + прокрутка окна (строка tool30 вне первого окна [0..27])
M_FTUP = ">   tool10"           # PgUp×2: 29→19→9

# CSI-клавиши, которые рассыпались на печатные символы (карточка про escape-последовательности):
# `Delete` → `~`, `Shift+Right` → `;`, `5`, `C`, `PageUp` → `~`. В поле имени копии это мусор,
# а отказ валидации имени на Enter выглядел неправдой.
CSI_DELETE = "\x1b[3~"
CSI_SHIFT_RIGHT = "\x1b[1;5C"
CSI_PAGE_UP = "\x1b[5~"
CSI_PAGE_DOWN = "\x1b[6~"  # позитивная сторона для списков (фаза «пагинация»)
# Те же семейства последовательностей — но позитивно (карточка «Привязать delete/home/end…»):
# Home/End/← обязаны двигать каретку поля имени копии, а не становиться мусором.
CSI_HOME = "\x1b[1~"
CSI_END = "\x1b[4~"
CSI_LEFT = "\x1b[D"
# Хвост Delete, разрезанный на границе ESC: `ESC` — отдельная запись stdin, а `[3~` приходит
# следующим чтением (карточка «Одиночная ESC на границе чанка»). Пауза между записями короче
# escape delay (`ESCAPE_TIMEOUT_MS` = 30 мс в `src/terminal.ts`) и достаточна, чтобы
# приложение прочитало первую запись отдельно.
CSI_DELETE_TAIL = "[3~"
SPLIT_GAP = 0.005
# Мусор сразу за напечатанным именем: эти клавиши вставляли его в конец значения;
# `[` — хвост разрезанной на ESC Delete, если pending-состояние не разрешено.
JUNK_AFTER_NAME_RE = re.compile(re.escape(M_CLONE_NAME) + r"[\[~;5C]")

CUP_RE = re.compile(r"\x1b\[(\d+);(\d+)[Hf]")
FINGERPRINT_FILES = ("settings.json", "models.json", "models-store.json", "mcp.json")
FINGERPRINT_DIRS = ("npm", "git")


# ---------------------------------------------------------------- песочница

def write_json(path: Path, obj: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def add_pkg(root: Path, name: str, version: str) -> None:
    """Пакет как его кладёт pi: `<agent>/npm/node_modules/<имя>/package.json`.

    Без `package.json` pi-env считает объявление «нет файлов», и фикстура
    проверяла бы не то состояние.
    """

    write_json(root / "npm" / "node_modules" / name / "package.json",
               {"name": name, "version": version})


def make_page_root(path: Path) -> None:
    """Корень фазы «пагинация»: список «Окружения» длиннее кадра — основной + p01..p27.

    Пустой каталог — полноценное окружение (любая подпапка корня — окружение, её файлы
    не важны), поэтому список строится одними mkdir. Язык закреплён тем же файлом, что и
    у основного корня: маркеры фазы — русские строки.
    """

    path.mkdir(parents=True, exist_ok=True)
    write_json(path / ".pi-env.json", {"language": "ru"})
    for i in range(1, PAGE_ENVS + 1):
        (path / f"p{i:02d}").mkdir(exist_ok=True)


FAKE_PI_SCRIPT = """#!/usr/bin/env node
// Подставка `pi` для PTY-регрессии (демо/ptycheck.py): журналирует вызов и правит настоящий
// <agent>/settings.json и дерево npm/ так же, как pi (идентичность = имя npm без версии).
// Зачем: pi-env обязан звать именно эти команды в каталог хранилища с этими аргументами —
// проверка живёт на настоящей файловой системе, но без сети и без настоящего pi (его в CI нет).
const fs = require('node:fs');
const path = require('node:path');

const log = process.env.PIENV_PI_LOG;
if (log) {
  fs.appendFileSync(log, JSON.stringify({
    agent: process.env.PI_CODING_AGENT_DIR ?? '', argv: process.argv.slice(2),
  }) + '\\n');
}

const [cmd, source] = process.argv.slice(2);
if (cmd !== 'install' && cmd !== 'remove') process.exit(0);
const agent = process.env.PI_CODING_AGENT_DIR;
if (!agent || !source) process.exit(1);

const identity = (s) => {
  if (!s.startsWith('npm:')) return s;
  const rest = s.slice(4);
  const at = rest.startsWith('@') ? rest.indexOf('@', 1) : rest.indexOf('@');
  return at < 0 ? rest : rest.slice(0, at);
};

const settingsPath = path.join(agent, 'settings.json');
let settings = {};
try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch {}
const own = identity(source);
const packages = (Array.isArray(settings.packages) ? settings.packages : [])
  .filter((p) => typeof p === 'string' && identity(p) !== own);
if (cmd === 'install') packages.push(source);
settings.packages = packages;
fs.mkdirSync(agent, { recursive: true });
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\\n');

if (source.startsWith('npm:')) {
  const dir = path.join(agent, 'npm', 'node_modules', own);
  if (cmd === 'install') {
    const version = (source.match(/@(\\d[^@]*)$/) ?? [])[1] ?? '0.0.0';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'),
      JSON.stringify({ name: own, version }, null, 2) + '\\n');
  } else {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('Installed');
"""

FAKE_NPM_SCRIPT = """#!/bin/sh
# Подставка `npm` для PTY-регрессии: `npm outdated --json` возвращает пустую карту —
# прогон не ходит в сеть, маркеры обновлений детерминированы.
echo '{}'
"""


def make_sandbox_bin(fx: dict[str, Path]) -> None:
    """Подставные `pi` и `npm` в `<home>/bin`: первый каталог PATH прогона (child_env).

    Без них фазы `conflict`/`gap` звали бы настоящий `pi` (в CI его нет: прогон обязана
    работать на голом раннере), а `npm outdated` — сеть.
    """

    bin_dir = fx["home"] / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    # package.json рядом со скриптами: песочница лежит ВНУТРИ репозитория pi-env, а его
    # package.json объявляет "type": "module" — Node берёт ближайший package.json и без
    # этого файла объявил бы бесфиксовый скрипт `pi` ESM-модулем, и `require` в нём упал бы
    # с ReferenceError (раньше так и сорвался прогонConflict-фазы на маркере M_CONFLICT_DONE)
    (bin_dir / "package.json").write_text('{"type": "commonjs"}\n', encoding="utf-8")
    (bin_dir / "pi").write_text(FAKE_PI_SCRIPT, encoding="utf-8")
    (bin_dir / "npm").write_text(FAKE_NPM_SCRIPT, encoding="utf-8")
    (bin_dir / "pi").chmod(0o755)
    (bin_dir / "npm").chmod(0o755)


def make_pgsub_root(path: Path) -> None:
    """Корень фазы «pgsub»: окружения g01..g03 и `.trash` с записями t01..t30.

    Список суб-экрана «Корзина» длиннее кадра (заголовок + 30 записей + сепаратор =
    32 строки против 28 строк контента), поэтому PgDn/PgUp видны и выделенной строкой,
    и прокруткой окна. Метки записей фиксированные и убывающие — порядок списка
    (новые сверху) детерминирован: индекс i — t{i+1:02d}.
    """

    path.mkdir(parents=True, exist_ok=True)
    write_json(path / ".pi-env.json", {"language": "ru"})
    for i in range(1, PGSUB_ENVS + 1):
        (path / f"g{i:02d}").mkdir(exist_ok=True)
    trash = path / ".trash"
    for i in range(1, PGSUB_TRASH + 1):
        ts = PGSUB_TS_BASE - (i - 1) * 60_000
        (trash / f"t{i:02d}@{ts}").mkdir(parents=True, exist_ok=True)


def make_pgform_root(path: Path) -> None:
    """Корень фазы «pgform»: окружений нет — список «Основной», «Создать», «Корзина (0)».

    Длинный список фазы живёт не в списке окружений, а в пикере формы, поэтому корню
    достаточно быть чистым: язык закреплён тем же файлом, что и у основного корня.
    """

    path.mkdir(parents=True, exist_ok=True)
    write_json(path / ".pi-env.json", {"language": "ru"})


def make_pgform_agent(path: Path) -> None:
    """Каталог агента фазы «pgform»: 30 инструментов в `extensions/` — список пикера длиннее кадра.

    Инструмент — файл верхнего уровня `extensions/` (без расширения: `listCustomTools`
    берёт все файлы, а имена с нулевым выравниванием сортируются localeCompare по
    порядку creation). Свой каталог — потому что extensions/ агента фикстуры переезжает
    в хранилище на фазе «включение» (см. комментарий к константам фазы).
    """

    ext = path / "extensions"
    ext.mkdir(parents=True, exist_ok=True)
    for i in range(1, PGFORM_TOOLS + 1):
        (ext / f"tool{i:02d}").write_text("", encoding="utf-8")


def make_enable_root(path: Path) -> None:
    """Корень guard-фаз реестра («включение при нечитаемом/неразбираемом реестре»):
    окружение `e0` с объявлением пакета.

    Своего пакетного корня у окружения нет: включение доказывается симлинком `npm/` на
    общий корень (та же фикстура, что в app-store.test.ts). Корень общий у двух фаз
    (`enable-unreadable`, `enable-unparsable`): их setup'ы полностью сбрасывают состояние
    хранилища перед каждым прогоном, поэтому фаза не видит остатков другой.
    """

    path.mkdir(parents=True, exist_ok=True)
    write_json(path / ".pi-env.json", {"language": "ru"})
    write_json(path / ENV_NAME / "settings.json", {"packages": [ENABLE_PKG]})


def make_enable_agent(path: Path) -> None:
    """Каталог агента фазы «включение при нечитаемом реестре»: свой, как у «pgform».

    Общий агент фикстуры остаётся в хранилище после фазы «включение» — диалог включения
    фазы не имеет права видеть состояние чужих фаз. `models.json` — источник общего
    каталога моделей (`enableModelsStorage` читает его при включении).
    """

    write_json(path / "settings.json", {"packages": []})
    write_json(path / "models.json", {"providers": {"p1": {"models": [{"id": "m1"}]}}})


def make_compose_root(path: Path) -> None:
    """Корень фазы «compose»: связанные артефактные корни с предметами в общем каталоге.

    Фикстура-образец — `rootWithLinkedSkills()` в test/app-store.test.ts, расширенная
    вторым корнем: `skills/` с предметом `e2e` (c0 снял его `-`-записью) и `agents/`
    с предметом `doc` (состава нет — Enter по нему молчит). c1 держит object-форму
    `settings.skills`: она видима, но вне жертв глобальной отметки и помечена в кадре.
    Свой корень — потому что артефактные корни общего агента фикстуры переезжают в
    хранилище на фазе «включение», и состав фазы не имеет права видеть их состояние.
    """

    path.mkdir(parents=True, exist_ok=True)
    write_json(path / ".pi-env.json", {"language": "ru"})
    store = path / ".store"
    (store / "skills" / COMP_SKILL_ITEM).mkdir(parents=True)
    (store / "skills" / COMP_SKILL_ITEM / "SKILL.md").write_text("# e2e\n", encoding="utf-8")
    (store / "agents").mkdir(parents=True)
    (store / "agents" / f"{COMP_AGENTS_ITEM}.md").write_text("# doc\n", encoding="utf-8")
    write_json(store / "settings.json", {"packages": []})
    for name in COMP_ENVS:
        env = path / name
        env.mkdir(parents=True)
        (env / "skills").symlink_to(store / "skills", target_is_directory=True)
        (env / "agents").symlink_to(store / "agents", target_is_directory=True)
    write_json(path / COMP_ENVS[0] / "settings.json", {"skills": [COMP_DISABLED_ENTRY]})
    write_json(path / COMP_ENVS[1] / "settings.json", {"skills": COMP_OBJECT_FORM})


def make_compose_agent(path: Path) -> None:
    """Каталог агента фазы «compose»: свой, чистый (как у «pgform»/«enable»): артефактные
    корни общего агента фикстуры переезжают в хранилище на фазе «включение», и состав
    фазы не имеет права видеть их состояние. Предметов общего каталога фазы у агента нет —
    состав строят только связанные окружения (`rootLinks[root] === 'linked'`)."""

    write_json(path / "settings.json", {"packages": []})


def make_fixture(sandbox: Path) -> dict[str, Path]:
    """Чистая песочница: корень окружений, каталог «основного агента», окружение `e0`,
    корень фазы «пагинация» `page/` (p01..p27 — список длиннее кадра).

    Оба каталога несут свои пакетные корни, чтобы первое включение хранилища
    переезжало содержимое основного агента, а лишняя копия окружения уходила в
    снимок внутри хранилища.
    """

    # Прежний (в т.ч. сорванный) прогон мог оставить хранилище без прав (фаза
    # `store-unreadable`): rmtree с ignore_errors молча проскочил бы такой каталог, и
    # старое содержимое хранилища испортило бы новую фикстуру — режим возвращаем до сноса.
    leftover_store = sandbox / "root" / ".store"
    try:
        if leftover_store.is_dir() and not leftover_store.is_symlink():
            leftover_store.chmod(0o755)
    except OSError:
        pass
    shutil.rmtree(sandbox, ignore_errors=True)
    root = sandbox / "root"
    agent = sandbox / "agent"
    home = sandbox / "home"
    env = root / ENV_NAME

    # Язык кадра закреплен, чтобы маркеры не зависели от локали запуска.
    write_json(root / ".pi-env.json", {"language": "ru"})

    models = {"providers": {"p1": {"models": [{"id": "m1"}, {"id": "m2"}]}}}
    write_json(agent / "settings.json", {"packages": [MAIN_PKG]})
    write_json(agent / "models.json", models)
    add_pkg(agent, "main-pkg", "1.0.0")
    # git-корень с содержимым: тогда переезд в хранилище настоящий, а пустой git
    # окружения — лишняя копия, которая обязана стать снимком
    # `<root>.from-<ключ агента>-<мс>` (ключ — каталог агента, см. `storeAgentKey`).
    gitext = agent / "git" / "github.com" / "acme" / "main-ext"
    write_json(gitext / "package.json", {"name": "main-ext", "version": "1.0.0"})

    write_json(env / "settings.json",
               {"defaultProvider": "p1", "defaultModel": "m1", "packages": [ENV_PKG]})
    write_json(env / "models.json", models)
    add_pkg(env, "demo-pkg", "1.0.0")
    (env / "git").mkdir(parents=True)
    (env / "extensions").mkdir(parents=True)
    (env / "extensions" / "tool.ts").write_text("export default {};\n", encoding="utf-8")
    (env / "skills" / "sk").mkdir(parents=True)
    (env / "skills" / "sk" / "SKILL.md").write_text("# sk\n", encoding="utf-8")

    home.mkdir(parents=True)
    make_sandbox_bin(fx={"home": home})
    page_root = sandbox / "page"
    make_page_root(page_root)
    pgsub_root = sandbox / "pgsub"
    make_pgsub_root(pgsub_root)
    pgform_root = sandbox / "pgform"
    make_pgform_root(pgform_root)
    pgform_agent = sandbox / "pgform-agent"
    make_pgform_agent(pgform_agent)
    enable_root = sandbox / "enable-unreadable"
    make_enable_root(enable_root)
    enable_agent = sandbox / "enable-unreadable-agent"
    make_enable_agent(enable_agent)
    compose_root = sandbox / "compose"
    make_compose_root(compose_root)
    compose_agent = sandbox / "compose-agent"
    make_compose_agent(compose_agent)
    return {"root": root, "agent": agent, "env": env, "home": home,
            "store": root / ".store", "page_root": page_root, "pgsub_root": pgsub_root,
            "pgform_root": pgform_root, "pgform_agent": pgform_agent,
            "enable_root": enable_root, "enable_agent": enable_agent,
            "compose_root": compose_root, "compose_agent": compose_agent,
            "hangup": sandbox / HANGUP_DIR, "sigint": sandbox / SIGINT_DIR}


def child_env(fx: dict[str, Path], root: Path, agent: Path | None = None) -> dict[str, str]:
    """Окружение процесса: временные HOME и каталог агента, подставные `pi`/`npm` в PATH,
    без сетевого запроса о версии. `agent` — каталог агента фазы (по умолчанию — общий
    `fx['agent']`; фаза «pgform» несёт свой: extensions/ общего агента переехал в хранилище)."""

    path = f"{fx['home'] / 'bin'}:{os.environ.get('PATH', '/usr/bin:/bin')}"
    return {
        "PATH": path,
        "PIENV_PI_LOG": str(fx["home"] / PI_LOG_NAME),
        "HOME": str(fx["home"]),
        "USER": os.environ.get("USER", "user"),
        "TERM": "xterm-256color",
        "COLORTERM": "truecolor",
        "LANG": "ru_RU.UTF-8",
        "HISTFILE": "/dev/null",
        "PI_CODING_AGENT_DIR": str(agent or fx["agent"]),
        "PI_ENV_NO_UPDATE_CHECK": "1",
        "PI_ENV_DEBUG": "1",
    }


def launch(argv_root: Path, dist: Path) -> list[str]:
    """Оболочка вокруг бинаря: код выхода pi-env печатается в поток и проверяется."""

    return ["bash", "--norc", "--noprofile", "-c",
            f"node {dist} --root {argv_root}; printf 'PIENV_EXIT=%s\\n' $?"]


def break_links(fx: dict[str, Path]) -> None:
    """Состояние перед фазой `repair`: связи окружения оборваны — висячие симлинки.

    `modelsLinkState`/`rootLinkState` (`src/store.ts`) считают связь `broken`, когда путь —
    симлинк, чья цель отсутствует: именно так выглядит переезд `PI_ENV_STORE` или чистка
    хранилища. Цель — заведомо отсутствующий относительный путь. Прежнее состояние
    (связанное или своё) снимается: песочница фикстуры, а фаза обязана стартовать
    с одного и того же разлома независимо от того, что осталось от предыдущих фаз.
    """

    env = fx["env"]
    for path in [env / name for name in ALL_ROOTS] + [env / "models.json"]:
        if path.is_symlink() or path.is_file():
            path.unlink()
        elif path.is_dir():
            shutil.rmtree(path)
        path.symlink_to(f"gone-{path.name}")


def truncate_pi_log(fx: dict[str, Path]) -> None:
    """Журнал вызовов подставки `pi` обнуляется setup'ом фазы: проверка читает только свои записи."""

    (fx["home"] / PI_LOG_NAME).write_text("", encoding="utf-8")


def read_pi_log(fx: dict[str, Path]) -> list[tuple[str, list[str]]]:
    """Записи журнала подставки `pi`: (каталог агента процесса, аргументы вызова)."""

    path = fx["home"] / PI_LOG_NAME
    if not path.is_file():
        return []
    out: list[tuple[str, list[str]]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if isinstance(rec, dict):
            out.append((str(rec.get("agent", "")), list(rec.get("argv", []))))
    return out


def conflict_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой `conflict`: идентичность `npm:main-pkg` объявлена двумя источниками.

    Основное окружение-агент держит закреплённое `npm:main-pkg@1.0.0` (оно же в реестре),
    окружение e0 — `npm:main-pkg` без версии: у pi это РАЗНЫЕ источники одной идентичности,
    то есть конфликт (`packageConflicts`). Реестр сужен до одного объявления, чтобы строка
    списка вкладки была ровно одна и курсор 0 попадал в конфликтную строку.
    """

    write_json(fx["env"] / "settings.json",
               {"defaultProvider": "p1", "defaultModel": "m1", "packages": [PI_UNPINNED]})
    write_json(fx["store"] / "settings.json", {"packages": [MAIN_PKG]})
    truncate_pi_log(fx)


def conflict_unreadable_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой «конфликт при нечитаемом реестре»: конфликт + ЧИТАЕМЫЙ реестр.

    Конфликт тот же, что у фазы `conflict` (идентичность `npm:main-pkg`, два источника), но
    chmod здесь НЕ ставится: список вкладки грузится на TAB, пока реестр ещё читается, а
    права снимает hook шага МЕЖДУ TAB и `S` — внешний chmod между нажатиями, как в
    app-store.test.ts. setup с chmod сломал бы саму фазу: при реестре-000 список загрузился
    бы с TAB пустым, и `S` не открыл бы суб-экран выбора. Объявления основного агента
    возвращаются к фикстурным: после фаз `conflict`/`gap` полного прогона агент нёс бы
    победителя (тот же источник, что и у окружения, — конфликта нет, и `S` ничего не открыл).
    """

    conflict_setup(fx)
    agent_settings = read_json(fx["agent"] / "settings.json")
    agent_settings["packages"] = [MAIN_PKG]
    write_json(fx["agent"] / "settings.json", agent_settings)


def enable_unreadable_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой «включение при нечитаемом реестре»: наполненное хранилище + реестр без прав.

    Общий корень фазы наполнен (`npm/node_modules` + `package.json` — фикстура как в
    app-store.test.ts): включение НЕ первое, реестр не дописывается `mergeStoreRegistry`,
    и объявление окружения идёт в очередь докачки `pi install` — ровно тот шаг, на котором
    guard обязан отказать. Файл реестра существует, но без прав (chmod 000):
    `storeRegistryUnreadable` → guard глушит докачку и говорит причину. Окружение — в своём
    состоянии: симлинки от прежнего прогона (если остался) снимаются, чтобы включение было
    настоящим. Реестр, оставшийся без прав сорванным прогоном, возвращается в читаемый
    перед перезаписью.
    """

    root, env = fx["enable_root"], fx["enable_root"] / ENV_NAME
    store = root / ".store"
    reg = store / "settings.json"
    for name in ALL_ROOTS:
        p = env / name
        if p.is_symlink():
            p.unlink()
        elif p.is_dir():
            shutil.rmtree(p)
    if (env / "models.json").is_symlink():
        (env / "models.json").unlink()
    try:
        if reg.is_file() and not reg.is_symlink():
            reg.chmod(0o644)
    except OSError:
        pass
    if store.is_dir():
        shutil.rmtree(store)
    add_pkg(store, ENABLE_PKG_NAME, "1.0.0")
    write_json(reg, {"packages": []})
    reg.chmod(0o000)
    truncate_pi_log(fx)


def conflict_unparsable_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой «конфликт при неразбираемом реестре»: конфликт + trailing commas.

    Конфликт тот же, что у фазы `conflict` (идентичность `npm:main-pkg`, два источника),
    но реестр записан с trailing comma: терпимый парсер pi-env видит объявления (список
    вкладки грузится с TAB, `S` открывает суб-экран выбора), а строгий JSON.parse pi на
    файле падает — `storeRegistryUnparsable` читает его с диска на Enter. chmod здесь
    НЕ нужен: файл читаем, важно содержимое, и под root фаза не вакуумна. Объявления
    основного агента возвращаются к фикстурным: после фаз `conflict`/`gap` полного
    прогона агент нёс бы победителя (того же источника, что и у окружения, — конфликта
    нет, и `S` ничего не открыл).
    """

    conflict_setup(fx)
    agent_settings = read_json(fx["agent"] / "settings.json")
    agent_settings["packages"] = [MAIN_PKG]
    write_json(fx["agent"] / "settings.json", agent_settings)
    (fx["store"] / "settings.json").write_text(UNPARSED_REGISTRY_CONFLICT, encoding="utf-8")


def enable_unparsable_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой «включение при неразбираемом реестре»: наполненное хранилище
    + реестр с trailing commas.

    Зеркало `enable_unreadable_setup`, но вместо chmod 000 — неразбираемое содержимое
    (`UNPARSED_REGISTRY_ENABLE`): включение НЕ первое (общий корень наполнен), реестр не
    дописывается `mergeStoreRegistry`, и объявление окружения ушло бы в очередь докачки
    `pi install` — ровно тот шаг, на котором guard обязан отказать (pi на таком файле
    выходит кодом 0 «Installed» и ничего не пишет — ложный успех). Корень общий с
    `enable-unreadable`: setup полностью сбрасывает состояние хранилища, режим файла
    возвращается перед сносом (сорванный прогон другой фазы мог оставить chmod 000).
    """

    root, env = fx["enable_root"], fx["enable_root"] / ENV_NAME
    store = root / ".store"
    reg = store / "settings.json"
    for name in ALL_ROOTS:
        p = env / name
        if p.is_symlink():
            p.unlink()
        elif p.is_dir():
            shutil.rmtree(p)
    if (env / "models.json").is_symlink():
        (env / "models.json").unlink()
    try:
        if reg.is_file() and not reg.is_symlink():
            reg.chmod(0o644)
    except OSError:
        pass
    if store.is_dir():
        shutil.rmtree(store)
    add_pkg(store, ENABLE_PKG_NAME, "1.0.0")
    reg.write_text(UNPARSED_REGISTRY_ENABLE, encoding="utf-8")
    truncate_pi_log(fx)


def gap_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой `gap`: e0 объявляет `npm:gap-pkg@2.0.0`, реестр стоит на
    `npm:gap-pkg@1.0.0` (другой источник той же идентичности, файлы есть).

    `storeRegistryGaps` даёт разрыв: объявления согласованы у окружений, реестр — нет.
    Приведение обязано снять проигравшего (`pi remove`) и поставить победителя (`pi install`).
    """

    write_json(fx["env"] / "settings.json",
               {"defaultProvider": "p1", "defaultModel": "m1",
                "packages": [PI_UNPINNED, GAP_NEW]})
    write_json(fx["store"] / "settings.json", {"packages": [PI_UNPINNED, GAP_OLD]})
    # Объявления основного агента — часть базы фазы: проверка «режим 'store' не
    # перезаписывает объявления» обязана стартовать с того же состояния, что и в полном
    # прогоне, где его оставляет разрешение конфликта (победитель PI_UNPINNED). Вне
    # полного прогона (`--only gap`) агент нёс бы [MAIN_PKG] фикстуры — иную identity
    # против объявления окружения и чужой конфликт в кадре. Прочие поля settings
    # (отметки состава артефактов) сохраняются.
    agent_settings = read_json(fx["agent"] / "settings.json")
    agent_settings["packages"] = [PI_UNPINNED]
    write_json(fx["agent"] / "settings.json", agent_settings)
    add_pkg(fx["store"], "gap-pkg", "1.0.0")
    truncate_pi_log(fx)


def registry_repair_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой `registry-repair`: связанное хранилище + висячая ссылка реестра.

    Корень — фикстурный: фаза зависит от «on» (окружение и основной агент связаны с
    общими корнями), а связи ЦЕЛЫ — setup вешает висячую ссылку только на реестр, поэтому
    единственная починка `R` — `repairStoreRegistry`, а рапорт «связь восстановлена»
    был бы неправдой. Объявления — фикстурные: фазы conflict/gap перед этой перезаписывают
    их, а доноска реестра (`mergeStoreRegistry` — те же источники, что при первом
    включению) обязана дать детерминированный результат. Реестр — висячая симлинк-ссылка
    с доказанно отсутствующей целью (ENOENT): единственное состояние `broken`, которое
    чинит `R` (`storeRegistryDanglingLink`). Журнал вызовов `pi` обнуляется: починка —
    файловая операция, и фаза проверяет, что pi-команд не было.
    """

    write_json(fx["env"] / "settings.json",
               {"defaultProvider": "p1", "defaultModel": "m1", "packages": [ENV_PKG]})
    agent_settings = read_json(fx["agent"] / "settings.json")
    agent_settings["packages"] = [MAIN_PKG]
    write_json(fx["agent"] / "settings.json", agent_settings)
    reg = fx["store"] / "settings.json"
    if reg.is_symlink():
        reg.unlink()
    elif reg.is_dir():
        shutil.rmtree(reg)
    elif reg.exists():
        reg.unlink()
    reg.symlink_to("gone/settings.json")
    truncate_pi_log(fx)


def registry_loop_setup(fx: dict[str, Path]) -> None:
    """Состояние перед фазой `registry-loop`: связанное хранилище + петля ссылок реестра.

    Корень и объявления — как у `registry_repair_setup` (фаза зависит от «on», связи ЦЕЛЫ —
    единственная починка `R` снова `repairStoreRegistry`). Отличие одно: реестр — петля
    из двух узлов (`settings.json` → `loop-b` → `settings.json`), а не висячая ссылка:
    `stat` по цепи падает с ELOOP, цель НЕ отсутствует (ENOENT дал бы тот же класс
    dangling, но другой errno — фаза обязана проверять петлю, а не её более частный случай).
    `repairStoreRegistry` петлю снимает unlink-ом (unlink по цепи не идёт). Журнал вызовов
    `pi` обнуляется: починка — файловая операция, pi-команд быть не должно.
    """

    write_json(fx["env"] / "settings.json",
               {"defaultProvider": "p1", "defaultModel": "m1", "packages": [ENV_PKG]})
    agent_settings = read_json(fx["agent"] / "settings.json")
    agent_settings["packages"] = [MAIN_PKG]
    write_json(fx["agent"] / "settings.json", agent_settings)
    reg = fx["store"] / "settings.json"
    loopb = fx["store"] / "loop-b"
    for path in (reg, loopb):
        if path.is_symlink() or path.exists():
            path.unlink()
    reg.symlink_to("loop-b")
    loopb.symlink_to("settings.json")
    truncate_pi_log(fx)


def apply_phase_setup(fx: dict[str, Path], name: str) -> None:
    """Файловое состояние песочницы перед фазой (до запуска бинаря)."""

    if name == "repair":
        break_links(fx)
    elif name == "conflict":
        conflict_setup(fx)
    elif name == "gap":
        gap_setup(fx)
    elif name == "conflict-unreadable":
        conflict_unreadable_setup(fx)
    elif name == "enable-unreadable":
        enable_unreadable_setup(fx)
    elif name == "conflict-unparsable":
        conflict_unparsable_setup(fx)
    elif name == "enable-unparsable":
        enable_unparsable_setup(fx)
    elif name == "registry-repair":
        registry_repair_setup(fx)
    elif name == "registry-loop":
        registry_loop_setup(fx)
    elif name in ("store-unreadable", "store-unreadable-ext"):
        store_dir_setup_unreadable(fx)
    elif name == "compose":
        # Журнал вызовов подставки `pi` общий с предыдущими фазами (conflict/gap), а фаза
        # сама pi звать не обязана (состав — синхронная файловая операция): журнал обнуляется,
        # и проверка читает только свои записи.
        truncate_pi_log(fx)
    elif name in (HANGUP_DIR, SIGINT_DIR):
        mutate_setup(fx, name)
    else:
        setup = PHASE_SETUPS.get(name)
        if setup is not None:
            apply_registry_state(fx, setup)


def apply_registry_state(fx: dict[str, Path], kind: str) -> None:
    """Файловое состояние `<store>/settings.json` для фазы реестра (до запуска бинаря).

    Каждое состояние сначала снимает прежнее (файл, симлинк или каталог): фазы делят
    песочницу, и следующее состояние не имеет права видеть остатки прежнего.
    «restore» возвращает реестр в состояние после «включения» — фаза «выключение»
    не имеет права стартовать с «каталога вместо файла».
    """

    store, reg = fx["store"], fx["store"] / "settings.json"
    if reg.is_symlink():
        reg.unlink()
    elif reg.is_dir():
        shutil.rmtree(reg)
    elif reg.exists():
        reg.unlink()
    if kind == "empty":
        write_json(reg, {"packages": []})
    elif kind == "dangling":
        (store / "sub").mkdir(parents=True, exist_ok=True)
        reg.symlink_to("sub/settings.json")
    elif kind == "dangling-gone":
        reg.symlink_to("gone/settings.json")
    elif kind == "dir":
        reg.mkdir()
    elif kind == "corrupt":
        # Файл на месте и ЧИТАЕТСЯ, но содержимое не разбирается (терпимый парсер
        # readJsonFileDetailed не спасает): `storeRegistryFileState` → `present`,
        # `storeRegistryCorruptInfo` → путь файла и текст сбоя разбора.
        reg.write_text("{ не json", encoding="utf-8")
    elif kind == "unreadable":
        # Файл на месте, но без прав (chmod 000): `storeRegistryFileState` → `broken`
        # (accessSync R_OK ловит EACCES), `storeRegistryBrokenInfo` → цель null + unreadable.
        # Режим возвращает `restore_registry_mode` после фазы: следующий setup и разборка
        # песочницы не должны спотыкаться о права.
        write_json(reg, {"packages": [ENV_PKG, MAIN_PKG]})
        reg.chmod(0o000)
    elif kind == "restore":
        write_json(reg, {"packages": [ENV_PKG, MAIN_PKG]})
    else:
        raise ValueError(f"неизвестное состояние реестра: {kind}")


def store_dir_setup_unreadable(fx: dict[str, Path]) -> None:
    """Состояние перед фазой `store-unreadable`: каталог хранилища без прав (chmod 000).

    В отличие от `registry-unreadable` (права на САМОМ файле реестра) здесь закрыт путь:
    обход дерева падает в EACCES (`isNoAccess` в `src/store.ts`), поэтому связи корней и
    models.json читаются как `unreadable` — цель симлинка цела, а stat на последнем
    компоненте прав на цель не требует. `R` обязан сообщить status.store-unreadable и не
    имеет права пересоздавать связи: пересоздание на нечитаемом пути вернуло бы им
    видимость «прочитано» ложным рапортом починки. Режим возвращает cleanup
    (`restore_registry_mode`) после фазы. Фаза требует включённого хранилища (зависимость
    `on` создаёт каталог; mkdir здесь — защита от запуска без зависимости).

    Тот же setup служит фазе `store-unreadable-ext`: там состояние читает не `R`, а кадр
    вкладки «Расширения» — `storeRegistryFileState` на пути с закрытым промежуточным
    компонентом даёт `broken`, `storeRegistryBrokenInfo` — `unreadable: true`, и вкладка
    обязана назвать нечитаемость, а не «не подключено».
    """

    fx["store"].mkdir(parents=True, exist_ok=True)
    fx["store"].chmod(0o000)


# Фазы, которые под root вакуумны или ложны: root не слушает права, поэтому chmod 000 не
# создаёт нечитаемого состояния — фаза упала бы на далёком маркере вместо чистого пропуска.
# Прогон обычно не под root (раннеры CI — не root), но фикстура обязана быть защищена.
ROOT_SENSITIVE_PHASES = ("registry-unreadable", "store-unreadable", "store-unreadable-ext",
                         "conflict-unreadable", "enable-unreadable")


def current_euid() -> int | None:
    """UID процесса (None — платформа без geteuid: root-сценария там нет)."""

    return os.geteuid() if hasattr(os, "geteuid") else None


def phase_skip_reason(name: str, euid: int | None = None) -> str | None:
    """Почему фазу нельзя гнать под данным uid; None — гнать. euid инжектится тестами."""

    if name not in ROOT_SENSITIVE_PHASES:
        return None
    uid = current_euid() if euid is None else euid
    if uid == 0:
        return "root не слушает chmod 000: нечитаемое состояние не возникает"
    return None


def restore_registry_mode(fx: dict[str, Path], name: str) -> None:
    """Cleanup фаз без прав: вернуть режим файлу реестра или каталогу хранилища.

    chmod 000 ставит setup фазы; если прогон оборвался (таймаут) или фаза была последней
    в поднаборе (--only), файл/каталог остался бы без прав — следующий setup и разборка
    песочницы спотыкались бы о них (полный прогон песочницу пересоздаёт, а --keep и
    постмортем — нет). Фазы `store-unreadable`/`store-unreadable-ext` закрывают не файл,
    а каталог хранилища:
    без возврата режима `shutil.rmtree` в `make_fixture` (ignore_errors) молча оставил
    бы старое хранилище. `conflict-unreadable` снимает права hook шага (chmod между
    нажатиями), `enable-unreadable` — свой setup: возврат тот же.
    """

    if name in ("store-unreadable", "store-unreadable-ext"):
        store = fx["store"]
        try:
            if store.is_dir() and not store.is_symlink():
                store.chmod(0o755)
        except OSError:
            pass
        return
    if name == "enable-unreadable":
        reg_path = fx["enable_root"] / ".store" / "settings.json"
    elif name == "conflict-unreadable" or PHASE_SETUPS.get(name) == "unreadable":
        reg_path = fx["store"] / "settings.json"
    else:
        return
    try:
        if reg_path.is_file() and not reg_path.is_symlink():
            reg_path.chmod(0o644)
    except OSError:
        pass


# ---------------------------------------------------------------- шаги клавиш

def steps_on() -> list[Step]:
    """Фаза 1: вкладки по TAB, суб-экран «Корзина», включение хранилища, выход.

    `wait_for` шага читается ДО его клавиш (стенд ждёт состояние, потом набирает),
    поэтому маркер шага — это кадр, из которого клавиши уходят: «я на «О программе»,
    жму TAB». Что появился кадр каждой следующей вкладки, проверяет маркер следующего
    шага, а итог по всему потоку — `stream_checks`.

    Список перед каждым выбором прокручивается вверх запасом: курсор не должен
    влиять на счёт шагов.
    """

    clamp = (UP,) * UP_CLAMP
    return [
        # Первый кадр: список окружений «Основной», «e0», «Создать», «Корзина (0)».
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        # TAB по вкладкам: заголовок печатается только на своей вкладке, а маркер шага —
        # кадр ПРЕДЫДУЩЕЙ вкладки: первый TAB подтверждает «Расширения», а не ждёт его.
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_EXT, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_MCP, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_SETTINGS, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_ABOUT, per_key=0.0, after=0.4),
        # ↓×3 → строка «Корзина (0)» → Enter: возврат на «Окружения» виден по строке списка.
        Step(keys=clamp + (DOWN,) * 3 + (ENTER,), wait_for=M_LIST, per_key=0.08, after=0.5),
        # Esc из суб-экрана пустой корзины (его подсказка — «Esc — назад»). 
        Step(keys=(ESC,), wait_for=M_TRASH, per_key=0.0, after=0.5),
        # Печатный не-ASCII на настоящем PTY: ↓+C → суб-экран «Клонирование» → кириллица в
        # поле имени обязана появиться в кадре, а Enter — объяснить отказ вместо копирования.
        Step(keys=clamp + (DOWN, "C"), wait_for=M_LIST, per_key=0.08, after=0.6),
        Step(keys=tuple(TYPED), wait_for=M_CLONE, per_key=0.08, after=0.4),
        # CSI на настоящем PTY: Delete/Shift+Right/PageUp в поле имени. Разобранная CSI имя не
        # меняет (проверка `csi_checks`), неразобранная дописала бы к нему `~;5C~`.
        Step(keys=(CSI_DELETE, CSI_SHIFT_RIGHT, CSI_PAGE_UP), wait_for=M_CLONE_NAME,
             per_key=0.08, after=0.4),
        # Одиночная ESC на границе чанка: `ESC` — отдельная запись stdin, хвост `[ 3 ~` приходит
        # следующим чтением. Escape delay обязан склеить пару в `delete`; без pending-состояния
        # ESC вернулся бы клавишей (суб-экран «Клонирование» закрылся бы), а `[3~` просочился бы
        # в поле. Кадр на этом шаге не меняется и потому идёт без wait_for, но НЕ потому, что
        # `delete` ни к одному экрану не привязан: в суб-экране «Клонирование» он стирает символ
        # ПОСЛЕ каретки (`deleteAfter`, `src/state-clone.ts`), а каретка здесь стоит в конце
        # значения — no-op, reducer возвращает тот же state (вторая сессия ниже проверяет привязку
        # позитивно). Проверка — следующий шаг Enter: `M_NAME_INVALID` появляется, только если
        # суб-экран всё ещё открыт (мутация «вернуть прежний выброс esc» валит прогон здесь).
        Step(keys=(ESC, CSI_DELETE_TAIL), wait_for=None, per_key=SPLIT_GAP, after=0.4),
        # Enter без маркера: разобранная CSI не перерисовывает кадр, поэтому нового вывода между
        # шагами нет и ждать в нём нечего (имя проверяет `csi_checks` по всему потоку).
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.6),
        Step(keys=(ESC,), wait_for=M_NAME_INVALID, per_key=0.0, after=0.6),
        # Вторая сессия «Клонирования» — позитивная сторона привязки именованных клавиш:
        # первая проверила отрицательную (CSI не оставляет мусор в имени), здесь клавиши
        # обязаны двигать каретку и менять значение; строку имени рисует глиф `▌` на месте
        # каретки (`sections.ts`), итог проверяет `caret_checks` по всему потоку.
        Step(keys=clamp + (DOWN, "C"), wait_for=M_LIST, per_key=0.08, after=0.6),
        # Home — каретка в начало значения, X — печать в начале: кадр «X▌e0-copy».
        Step(keys=(CSI_HOME, "X"), wait_for=None, per_key=0.08, after=0.4),
        # End — каретка обратно в конец: имя непрерывно, «Xe0-copy▌».
        Step(keys=(CSI_END,), wait_for=M_HOME_SPLIT, per_key=0.0, after=0.4),
        # «abc» в конец имени (каретка после X — End уже поставил её на край значения).
        Step(keys=("a", "b", "c"), wait_for=M_END_CONTIG, per_key=0.08, after=0.4),
        # ← + Delete: Delete стирает символ ПОСЛЕ каретки — «c», имя становится «…copyab».
        Step(keys=(CSI_LEFT, CSI_DELETE), wait_for=M_TYPE_ABC, per_key=0.08, after=0.4),
        # End здесь no-op (каретка уже в конце), а «z» даёт unique-маркер верного Delete:
        # «e0-copyabz». Мутации дают другие строки: привязка Delete снята — «…copyabcz»,
        # Delete==Backspace — «…copyacz» (см. `caret_checks`).
        Step(keys=(CSI_END, "z"), wait_for=M_LEFT_MID, per_key=0.08, after=0.4),
        # Esc — закрыть суб-экран без копирования (Enter не нажимался): список перерисовывается.
        Step(keys=(ESC,), wait_for=M_DELETE_Z, per_key=0.0, after=0.5),
        # E на окружении → форма (курсор на «Имя») → ↓×3 до строки «Хранилище».
        # Клавиша набирается ЗАГЛАВНОЙ, как её печатает подсказка «E — редактировать»:
        # со строчной этот шаг проходил и тогда, когда `Shift+E` ничего не открывал (дефект
        # регистра). Строчная форма той же клавиши проверяется фазой 2 (`steps_off`).
        Step(keys=clamp + (DOWN, "E"), wait_for=M_LIST, per_key=0.08, after=0.6),
        Step(keys=(DOWN,) * 3, wait_for=M_STORE_OFF, per_key=0.08, after=0.4),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.6),
        Step(keys=(ENTER,), wait_for=M_STORE_CONFIRM, per_key=0.0, after=1.6),
        # Esc — из формы в список, Esc — выход из pi-env; код выхода печатает оболочка.
        Step(keys=(ESC, ESC), wait_for=M_STORE_ON, per_key=0.3, after=1.0),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_off() -> list[Step]:
    """Фаза 2: тот же бинарь, тот же корень — окружение уже «общие каталоги».

    Проверка не только выключения: второй процесс перечитывает состояние связи с диска,
    и строка формы обязана показать «общие каталоги».
    """

    clamp = (UP,) * UP_CLAMP
    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.6),
        # строчная «e» на окружении → форма; что она открылась на связанном окружении, видно
        # по строке «Хранилище: общие каталоги» — она же гейтит следующие клавиши.
        Step(keys=clamp + (DOWN, "e"), wait_for=None, per_key=0.08, after=0.8),
        Step(keys=(DOWN,) * 3, wait_for=M_STORE_LINKED, per_key=0.08, after=0.5),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.6),
        Step(keys=(ENTER,), wait_for=M_STORE_CONFIRM, per_key=0.0, after=1.6),
        Step(keys=(ESC, ESC), wait_for=M_STORE_OFF, per_key=0.3, after=1.0),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_registry(marker: str) -> list[Step]:
    """Фаза реестра: список → TAB → «Расширения» → кадр состояния → Esc (выход).

    `wait_for` шага читается ДО его клавиш, поэтому маркер состояния ждать обязан
    следующий шаг без клавиш: TAB уходит из кадра, где список уже отрисован.
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=marker, per_key=0.0, after=0.4),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_repair() -> list[Step]:
    """Фаза `repair`: `R` на строке окружения чинит оборванные связи (setup `break_links`).

    Курсор — на e0 (строка 0 списка — «Основной», ↓ ставит курсор на окружение фикстуры).
    `R` синхронно правит симлинки и печатает статус в футер; гейт статуса идёт следующим
    шагом без клавиш (кадр появляется после нажатия, а не до).
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(DOWN,), wait_for=None, per_key=0.08, after=0.3),
        Step(keys=("R",), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_STORE_REPAIRED, per_key=0.0, after=0.4),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.2),
    ]


def steps_registry_repair() -> list[Step]:
    """Фаза `registry-repair`: `R` на строке окружения чинит висячую ссылку реестра.

    Путь как у `repair` (курсор на e0, `R`, гейт статуса следующим шагом без клавиш),
    но состояние другое: связи целы (setup `registry_repair_setup` вешает висячую
    ссылку только на реестр), поэтому статус обязан быть status.registry-restored —
    рапорт «связь восстановлена» был бы неправдой (негатив фазы его исключает).
    После статуса — TAB в «Расширения»: реестр там уже разобран, и кадр показывает
    пакет из объявления (хук `registry_repair_checks` проверяет его вместе с
    негативами: нет «не читается», нет подсказки про R).
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(DOWN,), wait_for=None, per_key=0.08, after=0.3),
        Step(keys=("R",), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_REGISTRY_RESTORED, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_EXT, per_key=0.0, after=0.4),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_store_unreadable() -> list[Step]:
    """Фаза `store-unreadable`: `R` на строке окружения при chmod 000 на каталоге <store>.

    Как у `repair` — `R` на строку окружения, но setup другой: там связи оборваны
    (`break_links`) и `R` их чинит (статус store-repaired), здесь связи ЦЕЛЫ и нечитаем
    лишь путь хранилища — `R` обязан сказать status.store-unreadable, рапорт починки
    был бы ложным успехом. Гейты — следующим шагом без клавиш: `wait_for` шага читается
    ДО его клавиш, поэтому маркер панели ждёт шаг после «↓» (курсор уже на окружении),
    а статус — шаг после «R» (кадр появляется после нажатия).
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(DOWN,), wait_for=None, per_key=0.08, after=0.4),
        Step(keys=(), wait_for=M_MODELS_UNREADABLE, per_key=0.0, after=0.4),
        Step(keys=("R",), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_STORE_UNREADABLE, per_key=0.0, after=0.4),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.2),
    ]


def steps_conflict() -> list[Step]:
    """Фаза `conflict`: `S` на строке пакета — суб-экран выбора источника-победителя.

    Гейт читается ДО клавиш шага: заголовок конфликта ждёт следующий шаг после «S»,
    подтверждение — шаг после первого Enter, статус разрешения — шаг после второго.
    Между первым и вторым Enter суб-экран только спрашивает (операция разрушительная:
    снимает объявление с общего хранилища), поэтому подтверждение — отдельный гейт.
    Клавиши на экране процесса (`resolving`) не отправляются: их не обрабатывают.
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_EXT, per_key=0.0, after=0.4),
        Step(keys=("S",), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_CONFLICT_TITLE, per_key=0.0, after=0.4),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=M_CONFLICT_CONFIRM, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.2),
        Step(keys=(), wait_for=M_CONFLICT_DONE, per_key=0.0, after=0.5),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.2),
    ]


def steps_gap() -> list[Step]:
    """Фаза `gap`: `S` без конфликта — суб-экран приведения реестра к объявлениям.

    Цикл тот же, что у разрешения конфликта: первый Enter спрашивает подтверждение,
    второй запускает процесс (`pi remove` проигравшего + `pi install` победителя в `<store>`),
    итог — статус `status.registry-repaired` (режим `'store'` не перезаписывает объявления).
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_EXT, per_key=0.0, after=0.4),
        Step(keys=("S",), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_GAP_TITLE, per_key=0.0, after=0.4),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=M_GAP_CONFIRM, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.2),
        Step(keys=(), wait_for=M_GAP_DONE, per_key=0.0, after=0.5),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.2),
    ]


def steps_conflict_unreadable(fx: dict[str, Path]) -> list[Step]:
    """Фаза `conflict-unreadable`: `S` при правах, снятых с файла реестра hook'ом между нажатиями.

    Путь тот же, что у `conflict` (список → TAB → «Расширения» → `S` → два Enter), но
    реестр становится нечитаемым только ПОСЛЕ загрузки списка: hook снимает права между
    гейтом M_EXT и клавишей `S` — внешний chmod между нажатиями, как в app-store.test.ts.
    Guard читает права с диска на Enter: `doResolveConflict` отказывает до pi-команд и
    перезаписи объявлений — статус с причиной (игла `M_CONFLICT_UNRESOLVED`), а рапорт
    «победитель» (`M_CONFLICT_DONE`) был бы ложью.
    """

    reg = fx["store"] / "settings.json"

    def close_registry() -> None:
        reg.chmod(0o000)

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_EXT, per_key=0.0, after=0.4),
        # Hook срабатывает после гейта M_EXT (список загружен на TAB — reloadCatalog
        # синхронен), до клавиши `S`: права сняты между нажатиями.
        Step(keys=("S",), hook=close_registry, wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_CONFLICT_TITLE, per_key=0.0, after=0.4),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=M_CONFLICT_CONFIRM, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.2),
        Step(keys=(), wait_for=M_CONFLICT_UNRESOLVED, per_key=0.0, after=0.5),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.2),
    ]


def steps_conflict_unparsable() -> list[Step]:
    """Фаза `conflict-unparsable`: `S` при реестре, который pi не разберёт.

    Путь тот же, что у `conflict-unreadable` (список → TAB → «Расширения» → `S` → два
    Enter), но hook'а chmod нет: файл реестра читаем с самого начала (setup записал
    trailing commas — `conflict_unparsable_setup`), важно содержимое: guard читает его
    с диска на Enter (`storeRegistryUnparsable`) и отказывает ДО pi-команд и перезаписи
    объявлений — статус с причиной (игла `M_CONFLICT_UNPARSED`), а рапорт «победитель…»
    (`M_CONFLICT_DONE`) был бы ложью: pi на неразбираемом файле выходит кодом 0
    «Installed» и ничего не пишет (эмпирика pi 1.8.0).
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_EXT, per_key=0.0, after=0.4),
        Step(keys=("S",), wait_for=None, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=M_CONFLICT_TITLE, per_key=0.0, after=0.4),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=M_CONFLICT_CONFIRM, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.2),
        Step(keys=(), wait_for=M_CONFLICT_UNPARSED, per_key=0.0, after=0.5),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.2),
    ]


def steps_enable_unreadable() -> list[Step]:
    """Фаза `enable-unreadable`: включение хранилища при реестре без прав (свой корень песочницы).

    Путь — блок включения `steps_on` (список → E → форма → «Хранилище» → Enter
    подтверждения → Enter), но файл реестра своего хранилища имеет chmod 000 (setup
    `enable_unreadable_setup`). Включение само состоялось (связи на месте), а докачка
    `pi install` объявления окружения отказана guard'ом: статус с причиной
    `M_ENABLE_UNREADABLE`, а `M_STORE_ON` (рапорт успеха без причины) — ложь.
    """

    clamp = (UP,) * UP_CLAMP
    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=clamp + (DOWN, "E"), wait_for=None, per_key=0.08, after=0.8),
        Step(keys=(DOWN,) * 3, wait_for=M_STORE_OFF, per_key=0.08, after=0.4),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.6),
        Step(keys=(ENTER,), wait_for=M_STORE_CONFIRM, per_key=0.0, after=1.6),
        Step(keys=(ESC, ESC), wait_for=M_ENABLE_UNREADABLE, per_key=0.3, after=1.0),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_enable_unparsable() -> list[Step]:
    """Фаза `enable-unparsable`: включение хранилища при реестре, который pi не разберёт
    (свой корень песочницы, общий с `enable-unreadable`).

    Путь — блок включения `steps_on` (список → E → форма → «Хранилище» → Enter
    подтверждения → Enter), но реестр своего хранилища содержит trailing commas (setup
    `enable_unparsable_setup`). Включение само состоялось (связи на месте), а докачка
    `pi install` объявления окружения отказана guard'ом: статус с причиной
    `M_ENABLE_UNPARSED`, а `M_STORE_ON` (рапорт успеха без причины) — ложь.
    """

    clamp = (UP,) * UP_CLAMP
    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=clamp + (DOWN, "E"), wait_for=None, per_key=0.08, after=0.8),
        Step(keys=(DOWN,) * 3, wait_for=M_STORE_OFF, per_key=0.08, after=0.4),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.6),
        Step(keys=(ENTER,), wait_for=M_STORE_CONFIRM, per_key=0.0, after=1.6),
        Step(keys=(ESC, ESC), wait_for=M_ENABLE_UNPARSED, per_key=0.3, after=1.0),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_narrow() -> list[Step]:
    """Фаза `narrow`: ↓↓ + TAB по всем вкладкам при 40×10 — одноколоночная раскладка.

    Гейт шага — кадр ПРЕДЫДУЩЕГО TAB (заголовок левой колонки влезает в ширину 38:
    «Расширения (общее хранилище)», «MCP (основной агент)», «Корневой каталог: …»,
    центрированный «CLI для управления окружениями pi»). Короткий таб-бар и футер
    проверяет `narrow_layout_checks` по всему потоку, а не гейты шагов.

    ↓↓ переводит список на «Создать»: в окне кадра (6 контентных строк, список занимает 5)
    видна лишь ПЕРВАЯ строка инфо-панели, и для режима «Создать» это «Выберите окружение»
    (`envs.pick`) — строка, которую печатает ТОЛЬКО панель. Гейт первого TAB читает именно
    её: без слияния right→left в `renderEnvList` её в потоке нет.
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(DOWN, DOWN), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_NARROW_PICK, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_EXT, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_MCP, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_SETTINGS, per_key=0.0, after=0.4),
        Step(keys=(TAB,), wait_for=M_ABOUT, per_key=0.0, after=0.4),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.2),
    ]


def steps_page() -> list[Step]:
    """Фаза «пагинация»: PgDn/PgUp в списке «Окружения» длиннее кадра — позитивная сторона.

    Гейт шага читается ДО его клавиш, поэтому маркер шага — кадр, из которого клавиши
    уходят: PgDn×1 уходит из первого кадра (diff не перерисовывает неизменные строки,
    «p27» в новый окно не вернётся — wait_for=None), PgDn×2 — из «> p10», PgDn×3 — из
    «> p20» (зажим конца: 29), PgUp×2 — из «> Корзина (0)», Esc — из «> p09».
    «Создать» и «> Корзина (0)» появляются только в прокрученном окне (scrollTop=3
    после PgDn×3): в первом кадре (окно [0..27]) их нет — проверку прокрутки держит
    `page_checks` по всему потоку, а не гейт шага.
    """

    return [
        Step(keys=(), wait_for=M_PAGE_FIRST, per_key=0.0, after=0.5),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=None, per_key=0.08, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=M_PGD1, per_key=0.08, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=M_PGD2, per_key=0.08, after=0.5),
        Step(keys=(CSI_PAGE_UP, CSI_PAGE_UP), wait_for=M_CORZINA, per_key=0.08, after=0.4),
        Step(keys=(ESC,), wait_for=M_PGUP2, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_pgsub() -> list[Step]:
    """Фаза «pgsub»: PgDn/PgUp в суб-экране «Корзина» — pageJump вне reducerMain.

    Ветку pageup/pagedown держит `trashMachine` (`src/state-trash.ts`), а не `reducerMain`:
    снятие этой ветки роняет клавиши шага в общую машину (кадр не перерисовывается — прогон
    падает по wait_for). Гейт шага читается ДО его клавиш: PgDn×1 уходит из ПЕРВОГО кадра
    суб-экрана (diff не перерисовывает неизменные строки — wait_for=None), PgDn×2 — из
    «> t11», PgDn×3 — из «> t21» (зажим конца: 29), PgUp×2 — из «> t30». Дальше Esc закрывает
    суб-экран (гейт — список окружений, перерисованный после закрытия), второй Esc — выход.
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        # ↓×(PGSUB_ENVS+2) → «Корзина (30)» → Enter: суб-экран открывается.
        Step(keys=(DOWN,) * (PGSUB_ENVS + 2) + (ENTER,), wait_for=None, per_key=0.08, after=0.6),
        Step(keys=(), wait_for=M_T01, per_key=0.0, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=None, per_key=0.08, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=M_SP1, per_key=0.08, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=M_SP2, per_key=0.08, after=0.5),
        Step(keys=(CSI_PAGE_UP, CSI_PAGE_UP), wait_for=M_SP3, per_key=0.08, after=0.4),
        Step(keys=(ESC,), wait_for=M_SPUP, per_key=0.0, after=0.5),
        Step(keys=(ESC,), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_pgform() -> list[Step]:
    """Фаза «pgform»: PgDn/PgUp в пикере «Свои инструменты» формы создания — pageJump
    в `listViewReducer` (`src/state-form.ts`), вне `reducerMain` и машин суб-экранов.

    Ветку pageup/pagedown держит НЕ `reducerMain` и НЕ `trashMachine`: снятие этой ветки
    роняет клавиши шага в общую машину (кадр не перерисовывается — прогон падает по
    wait_for). Гейт шага читается ДО его клавиш: PgDn×1 уходит из ПЕРВОГО кадра пикера
    (diff не перерисовывает неизменные строки — wait_for=None), PgDn×2 — из «>   tool11»,
    PgDn×3 — из «>   tool21» (зажим конца: 29), PgUp×2 — из «>   tool30». Дальше Esc закрывает
    пикер (гейт — кадр «>   tool10», появившийся от PgUp×2), второй Esc — форму (гейт —
    список окружений, перерисованный после закрытия формы), третий — выход.
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        # ↓ → «Создать» → Enter: форма создания открывается (курсор на строке «Имя»).
        Step(keys=(DOWN, ENTER), wait_for=None, per_key=0.08, after=0.8),
        Step(keys=(), wait_for=M_FORM_ROW, per_key=0.0, after=0.4),
        # ↓×4 → строка «Свои инструменты» (ROW_TOOLS) → Enter: пикер открывается (курсор 0).
        Step(keys=(DOWN,) * 4 + (ENTER,), wait_for=None, per_key=0.08, after=0.6),
        Step(keys=(), wait_for=M_FT01, per_key=0.0, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=None, per_key=0.08, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=M_FT11, per_key=0.08, after=0.4),
        Step(keys=(CSI_PAGE_DOWN,), wait_for=M_FT21, per_key=0.08, after=0.5),
        Step(keys=(CSI_PAGE_UP, CSI_PAGE_UP), wait_for=M_FT30, per_key=0.08, after=0.4),
        # Esc из пикера в форму: гейт «>   tool10» — кадр, появившийся от PgUp×2.
        Step(keys=(ESC,), wait_for=M_FTUP, per_key=0.0, after=0.5),
        # Esc из формы в список окружений; следующий Esc — выход из pi-env.
        Step(keys=(ESC,), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_cjk() -> list[Step]:
    """Фаза «cjk»: CJK и символ вне BMP в поле имени копии на настоящем PTY.

    ↓+C → суб-экран «Клонирование» (имя по умолчанию `e0-copy`) → 环×17+😀: печатный
    не-ASCII обязан дойти до поля (`parseKeys` → `isPrintable`) и попасть в кадр;
    имя не влезает в левую колонку — обрезка режет его на 48 клетках (эмодзи и каретка
    не влезают), Enter объясняет отказ (`err.name-invalid`) и копию не создаёт.
    Гейт шага читается ДО его клавиш: набор уходит из кадра суб-экрана с дефолтным
    именем, маркерный шаг — из кадра с обрезанным участком; первый Esc закрывает
    суб-экран (гейт — кадр с отказом валидации), второй выходит из pi-env (гейт —
    список, перерисованный после закрытия); EXIT_MARK печатается оболочкой уже после
    выхода и его ждёт финальный шаг.
    """

    clamp = (UP,) * UP_CLAMP
    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        # Навигация без гейта: между ожиданием первого кадра и клавишами нового вывода
        # нет (приложение молчит), а маркер шага читается из вывода ПРЕДЫДУЩИХ шагов.
        Step(keys=clamp + (DOWN, "C"), wait_for=None, per_key=0.08, after=0.6),
        Step(keys=(CJK_CHAR,) * CJK_N + (CJK_EMOJI,), wait_for=M_CLONE, per_key=0.08, after=0.5),
        Step(keys=(), wait_for=M_CJK_TRUNCATED, per_key=0.0, after=0.4),
        # Enter без маркера: отказ валидации рисуется в кадре, его ждёт следующий шаг.
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.6),
        # Esc закрывает суб-экран (гейт — кадр с отказом), список перерисовывается;
        # второй Esc выходит из pi-env (гейт — перерисованный список).
        Step(keys=(ESC,), wait_for=M_NAME_INVALID, per_key=0.0, after=0.6),
        Step(keys=(ESC,), wait_for=M_LIST, per_key=0.0, after=0.8),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.4),
    ]


def steps_compose() -> list[Step]:
    """Фаза «compose»: суб-экран «Общий состав артефактов» — от строки вкладки до записи.

    Путь: TAB → «Расширения» → ↓↓ (строка состава; гейт — панель строки, которая
    появляется только при курсоре на ней) → Enter (суб-экран, курсор на `skills/e2e`)
    → Enter (подтверждение: цель «включить», жертва c0) → Enter (запись состава:
    c0 — `-`-запись снята, c1 object-форма пропущена). Зеркало `agents/` проверяет
    молчание: Enter по предмету без состава не открывает подтверждение (кадр не
    перерисовывается — шаг без гейта), Esc возвращает на вкладку (гейт — строка
    состава, появившаяся в НОВОМ выводе), второй Enter перерисовывает суб-экран
    (гейт — строка предмета). Статус записи ждёт шаг после второго Enter: операция
    синхронная, экран `composing` даже не успевает отрисоваться.
    """

    return [
        Step(keys=(), wait_for=M_LIST, per_key=0.0, after=0.5),
        Step(keys=(TAB,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_EXT, per_key=0.0, after=0.4),
        # ↓↓ → строка «Общий состав артефактов (2)»: гейт — панель строки в правой
        # колонке (при курсоре на других строках её строки нет вовсе).
        Step(keys=(DOWN, DOWN), wait_for=None, per_key=0.1, after=0.3),
        Step(keys=(), wait_for=M_COMP_INFO, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_COMP_SKILL_ROW, per_key=0.0, after=0.3),
        # ↓ → `agents/doc`: Enter по нему молчит (состава нет) — шаг без гейта,
        # заметку кадра ждёт следующий шаг.
        Step(keys=(DOWN,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=M_AGENTS_ROW, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_COMP_ROW, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_COMP_SKILL_ROW, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.4),
        Step(keys=(), wait_for=M_COMP_TARGET, per_key=0.0, after=0.3),
        Step(keys=(ENTER,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=M_COMP_DONE, per_key=0.0, after=0.5),
        Step(keys=(ESC,), wait_for=None, per_key=0.0, after=0.3),
        Step(keys=(), wait_for=EXIT_MARK, per_key=0.0, after=0.3),
    ]


# ---------------------------------------------------------------- проверки

def expect(checks: list[tuple[bool, str]], ok: bool, label: str) -> None:
    checks.append((bool(ok), label))


def tag(checks: list[tuple[bool, str]], start: int, phase: str) -> None:
    """Метка фазы прогона у проверок, добавленных начиная с `start`."""

    for i in range(start, len(checks)):
        ok, label = checks[i]
        checks[i] = (ok, f"{phase}: {label}")


def too_few_checks(checks: list[tuple[bool, str]]) -> bool:
    """Список проверок ниже порога непустоты (`MIN_CHECKS`): аппарат проверок не добавился.

    Почти пустой список — не «всё хорошо», а сломанный аппарат: при таком списке
    «0 падений» ничего не доказывает, поэтому main по этому признаку обязан выйти
    с кодом 1. Функция чистая — порог проверяется тестами без настоящего PTY.
    """

    return len(checks) < MIN_CHECKS


def stream_checks(checks: list[tuple[bool, str]], text: str, cols: int, rows: int,
                  needles: Sequence[str], min_cups: int = 20) -> None:
    expect(checks, ALT_SCREEN_ON in text, "alt-screen включён (вход в кадре)")
    expect(checks, ALT_SCREEN_OFF in text, "alt-screen выключен по Esc (терминал восстановлен)")
    outside = [(int(r), int(c)) for r, c in CUP_RE.findall(text)
               if not (1 <= int(r) <= rows and 1 <= int(c) <= cols)]
    expect(checks, not outside,
           f"все CUP-координаты внутри кадра {cols}×{rows}"
           + ("" if not outside else f": вне {outside[:5]}"))
    clears = text.count("\x1b[2J")
    cups = len(CUP_RE.findall(text))
    expect(checks, cups > min_cups, f"дифф-репок: {cups} позиционирующих последовательностей")
    expect(checks, clears <= 5, f"полная перерисовка не чаще старта: {clears} раз(а) экр. очищен")
    for needle in needles:
        expect(checks, needle in text, f"в потоке кадр/строка «{needle}»")
    for bad in ("undefined", "NaN", "crash.terminal"):
        expect(checks, bad not in text, f"в кадре нет «{bad}»")
    expect(checks, EXIT_MARK in text, "pi-env вышел с кодом 0")


def csi_checks(checks: list[tuple[bool, str]], text: str) -> None:
    """CSI в текстовом поле: `Delete`/`Shift+Arrow`/`PageUp` не оставляют в имени мусора.

    Проверка отрицательная: позитивный маркер `M_CLONE_NAME` мусора не ловит — имя
    `e0-copyхплохо~;5C~` содержит маркер как подстроку, поэтому шаг проходил бы и с
    неразобранной CSI. В набор мусора входит и `[` — хвост Delete, разрезанного на ESC
    (карточка «Одиночная ESC на границе чанка»): без pending-состояния пара дала бы
    `esc` + печатные `[`, `3`, `~`.
    """

    hit = JUNK_AFTER_NAME_RE.search(text)
    expect(checks, hit is None,
           "CSI (Delete/Shift+Right/PageUp и хвост разрезанной на ESC Delete) не напечатала мусора в имени копии"
           + ("" if hit is None else f": кадр показывает «{hit.group(0)}»"))


def caret_checks(checks: list[tuple[bool, str]], text: str) -> None:
    """Позитивная сторона привязки именованных клавиш в поле имени копии.

    `csi_checks` — отрицательная сторона: CSI не оставляет в имени мусора. Здесь клавиши
    обязаны менять кадр. Имя рисуется глифом каретки `▌` на месте каретки (`sections.ts`),
    поэтому каждый маркер — непрерывный участок строки с конкретной позицией каретки.
    Проверка Delete — на итоговом значении: после «abc»+←+Delete имя «…copyab», а набранный
    «z» даёт «e0-copyabz»; снятая привязка Delete оставила бы «…copyabcz» («z» за «c»
    конца «…abc»), Delete==Backspace — «…copyacz» (стёр бы «b» до каретки).
    """

    expect(checks, M_HOME_SPLIT in text,
           "Home двигает каретку в начало: символ «X» напечатан в НАЧАЛЕ имени")
    expect(checks, M_END_CONTIG in text,
           "End возвращает каретку в конец имени (имя непрерывно, каретка за ним)")
    expect(checks, M_DELETE_Z in text,
           "Delete стирает символ после каретки: после «abc»+←+Delete имя продолжается «z» "
           "(не «copyabcz» — привязка снята, и не «copyacz» — это Backspace)")


# Глифы приложения из `WIDE_CHARS` (`src/render.ts`): в 2-клеточной модели приложения
# они рисуются в две клетки. Список дублируется здесь намеренно (прогон не читает TS):
# согласие со значением `WIDE_CHARS` держит `test_app_glyphs_match_render_wide_chars`.
APP_GLYPHS = frozenset('↑↓←→—…✓⚠▌＋⏳')

# Токены потока кадра: CUP с параметрами, CUP в начало, OSC, прочие CSI/ESC-последовательности,
# переводы строки и одиночные символы. Все управляющие последовательности трекер пропускает
# без движения колонки (кроме CUP/\r/\n — они позицию задают).
STREAM_TOKEN_RE = re.compile(
    r'\x1b\[(\d+);(\d+)[Hf]'                        # CUP: строка;колонка
    r'|\x1b\[H'                                     # CUP в начало
    r'|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?'         # OSC (копирование OSC 52 и т.п.)
    r'|\x1b\[[0-9;?]*[ -/]*[@-~]'                   # прочие CSI (SGR, erase, режимы)
    r'|\x1b[@-Z\\-_]'                              # прочие ESC-последовательности
    r'|[\r\n]'
    r'|.',
    re.S)


def cell_width(ch: str, two_cell_model: bool) -> int:
    """Ширина символа в клетках модели кадра.

    `two_cell_model=False` — терминал рисует всё в одну клетку (1-клеточная фикция);
    иначе — приближение модели приложения (`src/width.ts` + `clusterWidth` в
    `src/render.ts`): глифы приложения (APP_GLYPHS — согласие с WIDE_CHARS держит
    test_app_glyphs_match_render_wide_chars) и EAW W/F — две клетки, комбинированные
    знаки (Mn/Me/Cf) — ноль, остальное — одна (узкие символы вне BMP — ровно одна
    клетка, счёт точен и без резерва).

    Граница: модель ПОКОДПОИНТОВАЯ, без графемной кластеризации (UAX#29). TS считает
    целый кластер — последовательность с маркером (ZWJ/VS16/тон/keycap/тег) это один
    глиф в две клетки (`clusterWidth`: isEmojiSequenceMarker → 2 всему кластеру), а
    здесь каждый кодпоинт отдельно: семейный эмодзи (U+1F468 ZWJ U+1F469 ZWJ U+1F467) —
    Python 6 клеток (2+0+2+0+2), TS 2. Расхождение нейтрализовано резервом CUP: при
    TS wideCount > 0 приложение рисует границу CUP-ом, трекер сбрасывает колонку, и
    ошибка счёта на позицию границы не влияет; контент фазы «cjk» последовательностей
    не содержит (环, 😀, одиночные глифы). Открытое окно — дрейф данных EAW между
    unicodedata Python и закреплённой таблицей Unicode 15.0 для не-маркерных
    символов (EAW 环 пинит test_truncation_geometry; расхождение «TS широко, Python
    узко» нейтрализовано CUP, «TS узко, Python широко» дал бы ложную границю).
    Кластеризация здесь сознательно не реализуется: вторая копия модели клеток
    разошлась бы с src/width.ts без пинающего теста.
    """

    if not two_cell_model:
        return 1
    if ch in APP_GLYPHS:
        return 2
    if unicodedata.category(ch) in ('Mn', 'Me', 'Cf'):
        return 0
    return 2 if unicodedata.east_asian_width(ch) in ('W', 'F') else 1


def stray_border_columns(text: str, cols: int, two_cell_model: bool) -> list[tuple[int, int]]:
    """Позиции (строка, колонка), где граница `│` нарисована не на своей колонке.

    Обход потока трекером: CUP (`\x1b[r;cH/f`, `\x1b[H`) ставит позицию, `\r` — начало
    строки, `\n` — перевод строки, прочие последовательности — мимо, печатный символ
    двигает колонку на свою ширину в модели клеток (`cell_width`). Ожидаемые колонки
    границ двухколоночной раскладки: 1, leftWidth+2 и cols (leftWidth = (cols-2)//2).
    Строка кадра при широких символах дорисовывает границы CUP-ом (`cupBorder` в
    `src/render.ts`), поэтому блуждающая `│` — признак того, что резерв потерялся
    (мутация «EAW-ветка wideCount → WIDE_CHARS-only» печатает границу inline после
    пользовательских широких символов). Чистая функция.
    """

    expected = {1, (cols - 2) // 2 + 2, cols}
    row = col = 1
    strays: list[tuple[int, int]] = []
    for match in STREAM_TOKEN_RE.finditer(text):
        token = match.group(0)
        if match.group(1) is not None:
            row, col = int(match.group(1)), int(match.group(2))
        elif token == '\x1b[H':
            row, col = 1, 1
        elif token == '\r':
            col = 1
        elif token == '\n':
            row += 1
            col = 1
        elif token and not token.startswith('\x1b'):
            for ch in token:
                if ch == '│' and col not in expected:
                    strays.append((row, col))
                col += cell_width(ch, two_cell_model)
    return strays


def cjk_checks(checks: list[tuple[bool, str]], text: str, fx: dict[str, Path], cols: int) -> None:
    """CJK в поле имени копии (фаза «cjk»): парные проверки кадра и диска.

    Позитив: 环×17 дошли до поля имени и кадр показывает обрезанный непрерывный участок
    (эмодзи и каретка не влезают перед границей колонки — `truncateVisible` режет по
    графемным кластерам). Негативы: мутация «вернуть обрезку по кодовым блокам» (счёт
    единиц UTF-16 как клеток) строку НЕ режет — эмодзи/каретка за непрерывным участком
    стали бы видимыми; одинокий суррогат в потоке (U+FFFD) — обрезка разрезала бы пару;
    «EAW-ветка wideCount → WIDE_CHARS-only» теряет CUP-резерв — границы уходят со своих
    колонок в обеих моделях клеток. Диск: Enter с невалидным именем копию не создаёт.
    """

    expect(checks, M_CJK_TRUNCATED in text,
           "环×17 (EAW W, две клетки) дошли до поля имени копии: кадр показывает "
           "обрезанный непрерывный участок")
    expect(checks, M_CJK_OVERFLOW_EMOJI not in text,
           "обрезка не оставила строку целой: эмодзи (символ вне BMP) не виден за "
           "непрерывным участком 环×17"
           + ("" if M_CJK_OVERFLOW_EMOJI not in text
              else f": в потоке виден «{M_CJK_OVERFLOW_EMOJI}» — обрезка по кодовым блокам"))
    expect(checks, M_CJK_OVERFLOW_CARET not in text,
           "обрезка отрезала каретку `▌` (она не влезает перед границей колонки): за "
           "участком 环×17 каретки нет"
           + ("" if M_CJK_OVERFLOW_CARET not in text
              else f": в потоке виден «{M_CJK_OVERFLOW_CARET}» — обрезка не отрезала каретку"))
    expect(checks, '\ufffd' not in text,
           "в потоке нет одинокого суррогата (U+FFFD): обрезка не режет пару суррогатов")
    left_width = (cols - 2) // 2
    for model in (False, True):
        strays = stray_border_columns(text, cols, model)
        model_name = "2-клеточная модель" if model else "1-клеточная модель"
        expect(checks, not strays,
               f"границы кадра стоят на своих колонках ({model_name}): `│` только на "
               f"1/{left_width + 2}/{cols} (резерв CUP для широких символьных последовательностей)"
               + ("" if not strays else f": блуждающие на {strays[:5]}"))
    copies = sorted(p.name for p in fx["root"].iterdir() if p.name.startswith(COPY_BASE))
    expect(checks, not copies,
           "Enter с невалидным именем (环 и 😀 — не латиница) не создал копию окружения"
           + ("" if not copies else f": на диске {copies}"))


def compose_checks(checks: list[tuple[bool, str]], text: str, fx: dict[str, Path],
                   pi_log: list[tuple[str, list[str]]]) -> None:
    """Общий состав артефактов (фаза «compose»): парные проверки кадра и диска.

    Позитив: строка вкладки обещает работу (счётчик предметов), суб-экран показывает
    предмет, кто его видит, кто снял и чем; подтверждение перечисляет жертвы до
    применения (object-форма вне жертв — иначе запись стёрла бы её молча); статус
    рапортует запись и пропуск object-формы. Негативы: на `agents/` подсказки Enter
    и подтверждения нет — Enter по предмету без состава молчит (иначе мутация,
    открывающая подтверждение на agents/, прошла бы). Окно негативов: от заметки
    agents/ (якорь) до возврата на вкладку; якорь не найден — проверка падает
    громко, а не вакуумно. Диск: `-`-запись c0 снята (patchSettings снимает ключ,
    когда список пуст), object-форма c1 не перезаписана, симлинки корней целы
    (состав — не переезд), pi-команд нет (операция синхронная).
    """

    root = fx["compose_root"]
    c0 = root / COMP_ENVS[0]
    c1 = root / COMP_ENVS[1]
    store = root / ".store"
    # — Кадр: строка вкладки, суб-экран, подтверждение, статус —
    expect(checks, M_COMP_ROW in text,
           "строка вкладки «Общий состав артефактов (2)»: строка обещает работу,"
           " пока в общем каталоге есть предметы")
    expect(checks, M_COMP_SKILL_ROW in text,
           "суб-экран: выделенная строка предмета skills/e2e")
    expect(checks, M_COMP_DISABLED_SUFFIX in text,
           "суффикс строки предмета: кто снял (⚠ снято: 1)")
    expect(checks, M_COMP_VIA_ENTRY in text,
           "механизм снятия: c0 снял предмет `-`-записью (ext.comp.via.entry)")
    expect(checks, M_COMP_OBJECT_FORM in text,
           "object-форма settings.skills помечена (pi мигрирует её сам, состав не пишется)")
    expect(checks, M_COMP_HINT in text,
           "подсказка Enter на управляемом предмете")
    expect(checks, M_AGENTS_ROW in text,
           "курсор дошёл до предмета agents/doc (состава нет)")
    expect(checks, M_AGENTS_NOTE in text,
           "заметка agents/: общий каталог целиком, pi не читает его состав")
    expect(checks, M_COMP_TARGET in text,
           "подтверждение: цель «включить во всех окружениях: skills/e2e»")
    expect(checks, M_COMP_WILL in text,
           "подтверждение: список жертв до применения (object-форма вне жертв)")
    expect(checks, M_COMP_CONFIRM_HINT in text,
           "подсказка подтверждения (↑↓ — цель, Enter — применить)")
    expect(checks, M_COMP_DONE in text,
           "статус: состав записан (1 окружений)")
    expect(checks, M_COMP_SKIP in text,
           "статус: object-форма пропущена (1)")
    # — Негативное окно: от заметки agents/ (якорь) до возврата на вкладку —
    anchor = text.find(M_AGENTS_NOTE)
    expect(checks, anchor >= 0, "негативное окно: якорь — заметка agents/ найдена")
    end = text.find(M_COMP_ROW, anchor) if anchor >= 0 else -1
    expect(checks, end >= 0,
           "негативное окно: возврат на вкладку после предмета agents/ найден"
           " (строка «Общий состав артефактов (2)» в НОВОМ выводе)")
    window = text[anchor:end] if end >= 0 else (text[anchor:] if anchor >= 0 else "")
    expect(checks, M_COMP_HINT not in window,
           "на agents/ подсказки Enter нет: Enter по предмету без состава молчит"
           + ("" if M_COMP_HINT not in window
              else f": в окне видна подсказка «{M_COMP_HINT}» — Enter открыл бы действия"))
    expect(checks, M_COMP_CONFIRM_HINT not in window,
           "Enter по agents/ не открыл подтверждение: подсказки подтверждения в окне нет"
           + ("" if M_COMP_CONFIRM_HINT not in window
              else f": в окне видна подсказка «{M_COMP_CONFIRM_HINT}»"))
    # — Диск: состав записан, object-форма и симлинки целы, pi не вызван —
    s0 = read_json(c0 / "settings.json")
    entry_gone = COMP_DISABLED_ENTRY not in (s0.get("skills") or [])
    expect(checks, entry_gone,
           "c0: `-`-запись снята (patchSettings снимает ключ, когда список пуст)"
           + ("" if entry_gone else
              f": settings.json всё ещё содержит «{COMP_DISABLED_ENTRY}»: "
              + json.dumps(s0, ensure_ascii=False)))
    s1 = read_json(c1 / "settings.json")
    form_ok = s1.get("skills") == COMP_OBJECT_FORM
    expect(checks, form_ok,
           "c1: object-форма settings.skills не перезаписана (comp-skipped)"
           + ("" if form_ok else
              ": settings.skills = " + json.dumps(s1.get("skills"), ensure_ascii=False)))
    for env in (c0, c1):
        intact = all((env / name).is_symlink()
                     and (env / name).resolve() == (store / name).resolve()
                     for name in ("skills", "agents"))
        expect(checks, intact,
               f"{env.name}: симлинки skills/agents на общий корень целы"
               " (состав — запись, а не переезд корней)")
    expect(checks, not pi_log,
           "состав — синхронная файловая операция: ноль pi-команд"
           + ("" if not pi_log else f": журнал: {pi_log[:3]}"))


def page_checks(checks: list[tuple[bool, str]], text: str) -> None:
    """Позитивная сторона PgUp/PgDn в списке «Окружения» (фаза «пагинация»).

    Список длиннее кадра (31 строка против 28 строк контента), поэтому PgDn/PgUp видны
    в кадре двумя признаками: выделенная строка (префикс «> » — только у выделенной)
    и прокрутка окна (scrollTop): «Создать» (строка 29) и «Корзина» (строка 30)
    попадают в окно только когда курсор у конца списка. Мутации: снятая ветка
    pageup/pagedown в `reducerMain` — клавиши шага не перерисовывают кадр (прогон падает
    по wait_for); ±PAGE_SIZE→±1 — выделенная строка другое имя («> p03» вместо «> p10»);
    scrollTop→0 — «Создать» и «> Корзина (0)» в поток не попадают; переход по кругу
    вместо зажима — PgDn×3 вернул бы курсор в начало («> Корзина (0)» пропала бы).
    """

    expect(checks, M_PGD1 in text,
           "PgDn ставит курсор на страницу вниз: выделенная строка «> p10» (индекс 10)")
    expect(checks, M_LIST in text,
           "окно списка прокрутилось: «Создать» (строка 29) видна в кадре только при "
           "scrollTop>0 (после PgDn×3 окно = [3..30], первый кадр — [0..27])")
    expect(checks, M_CORZINA in text,
           "PgDn×3 зажат на границе: 20+10=30 > 29 — курсор на последней строке "
           "«> Корзина (0)», а не переход по кругу")
    expect(checks, M_PGUP2 in text,
           "PgUp двигает курсор на страницу вверх: 29→19→9 — выделенная строка «> p09»")


def sub_page_checks(checks: list[tuple[bool, str]], text: str) -> None:
    """Позитивная сторона PgUp/PgDn ВНЕ reducerMain: суб-экран «Корзина» (фаза «pgsub»).

    Привязка страницы живёт в машине суб-экрана (`trashMachine`, `src/state-trash.ts`):
    ветку pageup/pagedown держит НЕ `reducerMain`, и её мутация фазой «пагинация»
    (список «Окружения») не ловится. Список длиннее кадра (заголовок + 30 записей +
    сепаратор = 32 строки против 28 строк контента), поэтому PgDn/PgUp видны двумя
    признаками: выделенная строка (префикс «> » — только у выделенной) и прокрутка окна:
    строка t30 (индекс списка 30) попадает в окно только когда курсор у конца (scrollTop=3,
    первое окно [0..27] её не содержит). Мутации: снятая ветка pageup/pagedown в
    `trashMachine` — клавиши шага не перерисовывают кадр (прогон падает по wait_for);
    ±PAGE_SIZE→±1 — выделенная строка другое имя («> t02» вместо «> t11»); круг вместо
    зажима — PgDn×3 вернул бы курсор в начало («> t30» пропала бы); scrollTop→0 —
    «> t30» в поток не попала бы.
    """

    expect(checks, M_T01 in text,
           "суб-экран «Корзина» открыт и список не пуст: курсор 0 — выбрана первая запись «> t01»")
    expect(checks, M_SP1 in text,
           "PgDn в trashMachine двигает курсор на страницу вниз: выделенная строка «> t11» (индекс 10)")
    expect(checks, M_SP2 in text,
           "PgDn×2: выделенная строка «> t21» (индекс 20)")
    expect(checks, M_SP3 in text,
           "PgDn×3 зажат на границе: 20+10=30 > 29 — курсор на последней записи «> t30», "
           "и окно прокрутилось (строка t30 вне первого окна [0..27])")
    expect(checks, M_SPUP in text,
           "PgUp двигает курсор на страницу вверх: 29→19→9 — выделенная строка «> t10»")


def form_page_checks(checks: list[tuple[bool, str]], text: str) -> None:
    """Позитивная сторона PgUp/PgDn в пикере формы (фаза «pgform»).

    Ветку страницы держит `listViewReducer` (`src/state-form.ts`) — ни `reducerMain`,
    ни машина суб-экрана: её мутацию фазы «пагинация» (reducerMain) и «pgsub»
    (trashMachine) не ловятся. Список длиннее кадра (заголовок + 30 инструментов =
    31 строка против 28 строк контента), поэтому PgDn/PgUp видны двумя признаками:
    выделенная строка (префикс «> » — только у выделенной; `createSelects` печатает
    предмет с префиксом отметки «  », поэтому выделенная неотмеченная строка —
    «> » + «  toolNN») и прокрутка окна: строка
    tool30 (индекс списка 30) попадает в окно только когда курсор у конца (scrollTop=3,
    первое окно [0..27] её не содержит). Мутации: снятая ветка pageup/pagedown в
    `listViewReducer` — клавиши шага не перерисовывают кадр (прогон падает по wait_for);
    ±PAGE_SIZE→±1 — выделенная строка другое имя («>   tool02» вместо «>   tool11»);
    круг вместо зажима — PgDn×3 вернул бы курсор в начало («>   tool30» пропала бы);
    scrollTop→0 — «>   tool30» в поток не попала бы.
    """

    expect(checks, M_FT01 in text,
           "пикер «Свои инструменты» открыт и список не пуст: курсор 0 — выбран первый инструмент «>   tool01»")
    expect(checks, M_FT11 in text,
           "PgDn в listViewReducer двигает курсор на страницу вниз: выделенная строка «>   tool11» (индекс 10)")
    expect(checks, M_FT21 in text,
           "PgDn×2: выделенная строка «>   tool21» (индекс 20)")
    expect(checks, M_FT30 in text,
           "PgDn×3 зажат на границе: 20+10=30 > 29 — курсор на последнем инструменте «>   tool30», "
           "и окно прокрутилось (строка tool30 вне первого окна [0..27])")
    expect(checks, M_FTUP in text,
           "PgUp двигает курсор на страницу вверх: 29→19→9 — выделенная строка «>   tool10»")


def tab_checks(checks: list[tuple[bool, str]], text: str) -> None:
    """Обход TAB: порядок первой встречи заголовков вкладок и замкнутый цикл.

    Порядок — не просто «все заголовки где-то были»: перепутанные вкладки или пропущенный
    TAB дают другой порядок первой встречи.
    """

    tabs = (M_EXT, M_MCP, M_SETTINGS, M_ABOUT)
    order = [text.find(x) for x in tabs]
    expect(checks, all(i >= 0 for i in order) and order == sorted(order),
           f"TAB проходит вкладки по порядку «{' → '.join(tabs)}»")
    back = text.find(M_LIST, (order[-1] if order[-1] >= 0 else 0) + 1)
    expect(checks, back != -1, "TAB замкнул цикл: список окружений перерисовался после «О программе»")


def repair_checks(checks: list[tuple[bool, str]], fx: dict[str, Path]) -> None:
    """Состояние после `R`: связи окружения восстановлены на реальной файловой системе.

    Отрицательная сторона фазы — setup `break_links` (висячие симлинки): если `R` ничего
    не сделал, симлинки остаются битыми (цель отсутствует) и каждая проверка падает;
    если сработал только статус, а файлы не починены — здесь же. Гейт статуса в потоке
    (`M_STORE_REPAIRED`) и эти проверки ловят разные половины дефекта.
    """

    store, env = fx["store"], fx["env"]
    models = store / "models" / "models.json"
    expect(checks, (env / "models.json").is_symlink() and models.is_file()
           and models.resolve() == (env / "models.json").resolve(),
           f"R восстановил связь models.json: {env / 'models.json'} → {link_target(env / 'models.json')}")
    for name in ALL_ROOTS:
        expect(checks, (env / name).is_symlink()
               and (store / name).is_dir() and not (store / name).is_symlink()
               and (store / name).resolve() == (env / name).resolve(),
               f"R восстановил связь корня {name}: {env / name} → {link_target(env / name)}")


def _registry_repair_common(checks: list[tuple[bool, str]], text: str,
                            fx: dict[str, Path], subject: str) -> None:
    """Общий корпус фаз починки реестра (`registry-repair` / `registry-loop`): кадр
    ПОСЛЕ починки и диск.

    Пара не декоративная: если `R` ничего не сделал, статус не появится, кадр вкладки
    всё ещё говорит «не читается» и советует `R`, а на диске висит то самое состояние
    (висячая ссылка или петля) без дописанных объявлений; если `R` дорапортовал бы
    и починку связей — они целы (setup вешает состояние только на реестр), и
    «рапортим только починенное» (`src/run.ts`) нарушено. Диск: реестр — обычный файл
    с дописанными объявлениями (`mergeStoreRegistry` — те же источники, что при первом
    включении), связи пакетных корней не тронуты, а починка — файловая операция
    (ноль pi-команд).

    `subject` — что именно снял `R`: подписи проверок обязаны называть состояние своей
    фазы (починка одна — `repairStoreRegistry`, но состояния dangling разные: ENOENT
    и ELOOP).
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_REGISTRY_RESTORED, True,
         f"R починил {subject}: статус «Реестр хранилища восстановлен»"),
        (M_PKG_ROW, True, "кадр вкладки после TAB: строка пакета из объявления «demo-pkg  1 окр.»"),
        (M_REGISTRY_BROKEN, False, "после починки: «Реестр хранилища не читается» отсутствует"),
        (M_REPAIR_HINT, False, "после починки: подсказка про R отсутствует (состояние больше не битое)"),
        (M_STORE_REPAIRED, False,
         "рапорт только починенного: связи целы — «Связь с хранилищем восстановлена» отсутствует"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    reg = fx["store"] / "settings.json"
    expect(checks, reg.is_file() and not reg.is_symlink(),
           f"R снял {subject}: реестр — обычный файл ({link_target(reg)})")
    declared = read_json(reg).get("packages")
    expect(checks, isinstance(declared, list) and ENV_PKG in declared and MAIN_PKG in declared,
           f"реестр дописан объявлениями связанных агентов: {declared}")
    for name in ("npm", "git"):
        path = fx["env"] / name
        expect(checks, path.is_symlink(),
               f"R не тронул связь корня {name}: {path} → {link_target(path)}")
    ops = _pi_ops(read_pi_log(fx))
    expect(checks, ops == [], f"починка — файловая операция: pi-команд не было: {ops}")


def registry_repair_checks(checks: list[tuple[bool, str]], text: str,
                           fx: dict[str, Path]) -> None:
    """Итог фазы `registry-repair`: `R` снял висячую ссылку реестра, кадр и диск говорят правду."""

    _registry_repair_common(checks, text, fx, "висячую ссылку реестра")


def registry_loop_checks(checks: list[tuple[bool, str]], text: str,
                         fx: dict[str, Path]) -> None:
    """Итог фазы `registry-loop`: `R` снял петлю ссылок реестра (ELOOP), кадр и диск говорят правду.

    Отрицательная сторона — setup `registry_loop_setup` (петля a→b→a при ЦЕЛЫХ связях):
    мутация ELOOP-ветки `storeRegistryDanglingLink` («петля — не dangling») оставляла бы
    петлю на диске без статуса и без дописанных объявлений — обе половины ловят это.
    Дисковая половина дополнительно проверяет отсутствие хвоста двухузловой петли (`loop-b`):
    `repairStoreRegistry` снимает его вместе с реестром (иначе в каталоге хранилища
    остаётся симлинк на уже восстановленный файл — безвредный мусор); мутация «хвост
    не снимать» роняет именно эту проверку. Корпус проверок общий с `registry-repair`
    (починка одна — `repairStoreRegistry`), подписи называют состояние этой фазы.
    """

    _registry_repair_common(checks, text, fx, "петлю ссылок реестра (ELOOP)")
    loopb = fx["store"] / "loop-b"
    tail = f" (loop-b → {link_target(loopb)})" if loopb.is_symlink() else ""
    expect(checks, not loopb.is_symlink(),
           f"R снял хвост двухузловой петли: loop-b не остаётся в каталоге хранилища{tail}")


def store_unreadable_checks(checks: list[tuple[bool, str]], text: str,
                            fx: dict[str, Path]) -> None:
    """Кадр и диск фазы `store-unreadable`: состояние видно до R, `R` говорит правду,
    связи целы, cleanup вернул режим.

    Отрицательная половина не декоративная: мутация, читающая нечитаемый путь как
    `broken` (или позволяющая `R` пересоздать связи), рапортует ложный успех — статус
    store-repaired и подменённые симлинки, — и обе половины ловят это здесь. Гейт
    статуса в потоке (`M_STORE_UNREADABLE`, игла фазы) и эти проверки ловят разные
    половины дефекта. Диск-проверки идут после cleanup: состояние симлинков от режима
    не зависит, а проверка режима фиксирует, что cleanup в живом прогоне отработал.
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_STORE_UNREADABLE, True, "R на нечитаемом пути: статус «Хранилище не читается…»"),
        (M_STORE_REPAIRED, False, "R не рапортует починку: «Связь с хранилищем восстановлена» отсутствует"),
        (M_MODELS_UNREADABLE, True, "инфо-панель: «каталог моделей не читается»"),
        (M_NO_ACCESS_STORE, True, "инфо-панель: «нет прав на хранилище: …»"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    store, env = fx["store"], fx["env"]
    expect(checks, (env / "models.json").is_symlink()
           and os.readlink(env / "models.json") == str(store / "models" / "models.json"),
           f"R не тронул связь models.json: {env / 'models.json'} → {link_target(env / 'models.json')}")
    for name in ALL_ROOTS:
        expect(checks, (env / name).is_symlink() and os.readlink(env / name) == str(store / name),
               f"R не тронул связь корня {name}: {env / name} → {link_target(env / name)}")
    # Режим каталога проверяется через доступ: stat на `<store>/npm` при chmod 000 на
    # <store> бросает PermissionError (pathlib не гасит EACCES), и это как раз состояние
    # «cleanup не отработал» — оно обязано уронить проверку, а не прогон.
    try:
        store_readable = (store / "npm").is_dir()
    except OSError:
        store_readable = False
    expect(checks, store_readable,
           "cleanup вернул режим каталогу хранилища (следующая фаза его читает)")


def store_unreadable_ext_checks(checks: list[tuple[bool, str]], text: str,
                                fx: dict[str, Path]) -> None:
    """Кадр вкладки «Расширения» фазы `store-unreadable-ext`: chmod 000 на каталоге <store>.

    Путь хранилища не читается: `storeRegistryFileState` на пути с закрытым
    промежуточным компонентом даёт `broken`, `storeRegistryBrokenInfo` —
    `unreadable: true`, и вкладка обязана назвать нечитаемость. Проверка в кадре стоит
    ПЕРЕД веткой подключённости (`storeEmptyState`, `src/sections.ts`): «не подключено»
    скрыло бы настоящую причину — каталог есть, его не прочесть. Отрицательная половина
    не декоративная: прежний дефект (отказ в доступе как «отсутствует») показывал бы
    «Хранилище не подключено» с советом включить уже включённое, а «пересоздайте
    вручную» — средство не по причине (пересоздание без прав чтение не возвращает).
    Диск-проверка — режим cleanup: следующая фаза и разборка песочницы обязаны найти
    каталог читаемым.
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_REGISTRY_BROKEN, True, "хранилище без прав (вкладка): строка «Реестр хранилища не читается»"),
        (M_UNREADABLE_HINT, True, "хранилище без прав (вкладка): подсказка «Восстановите доступ…»"),
        (M_MANUAL_HINT, False, "хранилище без прав (вкладка): «Пересоздайте… вручную» исключена"),
        (M_INSTALL_HINT, False, "хранилище без прав (вкладка): установка не обещается"),
        (M_REGISTRY_PATH, False, "хранилище без прав (вкладка): цели записи нет — «Реестр: …» не появляется"),
        (M_STORE_NOT_CONNECTED, False, "хранилище без прав (вкладка): «Хранилище не подключено» не появляется"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    store = fx["store"]
    try:
        store_readable = (store / "npm").is_dir()
    except OSError:
        store_readable = False
    expect(checks, store_readable,
           "cleanup вернул режим каталогу хранилища (следующая фаза его читает)")


def _pi_ops(invocations: list[tuple[str, list[str]]]) -> list[tuple[str, str, str]]:
    """Записи журнала подставки `pi`, свёрнутые в (каталог агента, команда, источник).

    Служебные вызовы (проверка MCP и прочие) отбрасываются: проверка фазы касается только
    `install`/`remove` — команд, которые меняют хранилище.
    """

    ops: list[tuple[str, str, str]] = []
    for agent, argv in invocations:
        if len(argv) >= 2 and argv[0] in ("install", "remove"):
            ops.append((agent, argv[0], argv[1]))
    return ops


def conflict_checks(checks: list[tuple[bool, str]], text: str, fx: dict[str, Path],
                    invocations: list[tuple[str, list[str]]]) -> None:
    """Итог разрешения конфликта (фаза `conflict`): метка строки списка, объявления едины,
    хранилище приведено, команды ушли в каталог хранилища в правильном порядке.

    Метка строки (M_CONFLICT_ROW) обязана быть видна в кадре ДО нажатия S: смысл карточки
    eb8c0631 — список говорит сам, без инфо-панели, и голый ⚠ был бы неразличим на узком
    терминале. Пара замкнута негативом: у конфликта разрыва нет, поэтому чужая метка
    «⚠ не в хранилище» (M_GAP_ROW) в потоке отсутствовать обязан — перестановка меток в
    extList дала бы строке конфликта чужой диагноз (лечится другим экраном S).

    Порядок в журнале принципиален: `doResolveConflict` сначала снимает проигравшего
    (`pi remove`), потом ставит победителя (`pi install`) — обратный порядок оставил бы
    пакет неустановленным ни у кого на середине операции. Каталог агента команды обязаны
    носить `PI_CODING_AGENT_DIR=<store>`: в каталог окружения `pi remove` стёр бы общие
    файлы, не тронув реестр.
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_CONFLICT_ROW, True,
         "строка списка до нажатия S: метка «⚠ конфликт источников» видна (список говорит сам, без инфо-панели)"),
        (M_GAP_ROW, False,
         "чужая метка «⚠ не в хранилище» исключена: у конфликта разрыва нет (лечится другим экраном S)"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    store_dir = str(fx["store"])
    agent_packages = read_json(fx["agent"] / "settings.json").get("packages")
    env_packages = read_json(fx["env"] / "settings.json").get("packages")
    registry = read_json(fx["store"] / "settings.json").get("packages")
    expect(checks, agent_packages == [PI_UNPINNED],
           f"основной агент перезаписан на победителя: {agent_packages}")
    expect(checks, env_packages == [PI_UNPINNED],
           f"окружение перезаписано на победителя: {env_packages}")
    expect(checks, read_json(fx["agent"] / "settings.json").get("extensions") == ["-extensions/tool.ts"],
           "точечная запись сохранила состав артефактов основного агента")
    expect(checks, registry == [PI_UNPINNED],
           f"реестр хранилища приведён к победителю: {registry}")
    ops = _pi_ops(invocations)
    expect(checks, [(cmd, source) for _, cmd, source in ops]
           == [("remove", MAIN_PKG), ("install", PI_UNPINNED)],
           f"порядок команд хранилища: remove проигравшего → install победителя, получено {ops}")
    expect(checks, bool(ops) and all(agent == store_dir for agent, _, _ in ops),
           f"обе команды ушли в каталог хранилища {store_dir}: {[a for a, _, _ in ops]}")


def gap_checks(checks: list[tuple[bool, str]], text: str, fx: dict[str, Path],
               invocations: list[tuple[str, list[str]]]) -> None:
    """Итог приведения реестра (фаза `gap`, режим `'store'`): метка строки списка,
    реестр приведён к объявлениям, объявления окружений НЕ перезаписаны (режим `'store'`
    их не трогает — `sameSources`).

    Метка строки (M_GAP_ROW) обязана быть видна в кадре ДО нажатия S: разрыв — состояние
    списка, а не суб-экрана, и голый ⚠ был бы неразличим без инфо-панели. Пара замкнута
    негативом: у разрыва конфликта нет (объявления окружений едины), поэтому чужая метка
    «⚠ конфликт источников» (M_CONFLICT_ROW) в потоке отсутствовать обязан.
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_GAP_ROW, True,
         "строка списка до нажатия S: метка «⚠ не в хранилище» видна (список говорит сам, без инфо-панели)"),
        (M_CONFLICT_ROW, False,
         "чужая метка «⚠ конфликт источников» исключена: у разрыва конфликта нет (объявления едины)"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    store_dir = str(fx["store"])
    env_packages = read_json(fx["env"] / "settings.json").get("packages")
    agent_packages = read_json(fx["agent"] / "settings.json").get("packages")
    registry = read_json(fx["store"] / "settings.json").get("packages")
    expect(checks, registry == [PI_UNPINNED, GAP_NEW],
           f"реестр приведён к объявлениям (проигравший снят, победитель поставлен): {registry}")
    expect(checks, env_packages == [PI_UNPINNED, GAP_NEW],
           f"объявления окружения не перезаписаны режимом 'store': {env_packages}")
    expect(checks, agent_packages == [PI_UNPINNED],
           f"объявления основного агента не тронуты: {agent_packages}")
    ops = _pi_ops(invocations)
    expect(checks, [(cmd, source) for _, cmd, source in ops]
           == [("remove", GAP_OLD), ("install", GAP_NEW)],
           f"порядок команд хранилища: remove зарегистрированного → install объявленного, получено {ops}")
    expect(checks, bool(ops) and all(agent == store_dir for agent, _, _ in ops),
           f"обе команды ушли в каталог хранилища {store_dir}: {[a for a, _, _ in ops]}")


def conflict_unreadable_checks(checks: list[tuple[bool, str]], text: str,
                               fx: dict[str, Path],
                               invocations: list[tuple[str, list[str]]]) -> None:
    """Итог guard'а фазы `conflict-unreadable`: операции в нечитаемый реестр нет.

    Пара не декоративная: без guard'а `doResolveConflict` поверил бы пустому
    `storeRegistrySources` (losers не с чем сравнить), перезаписал бы объявления вполсилы
    и запустил `pi remove`/`pi install` на недоступный путь — pi завершается кодом 0
    с «Installed», и `status.conflict-resolved` стал бы ложным рапортом (хранилище
    осталось бы неприведённым). Диск: объявления не переписаны (конфликт видим, повтор
    операции идемпотентен), pi-команд в хранилище нет. Режим — cleanup: hook снял
    chmod 000 между нажатиями, следующая фаза обязана найти файл читаемым.
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_CONFLICT_UNRESOLVED, True,
         "конфликт при нечитаемом реестре: статус «Конфликт … не разрешён: реестр хранилища не читается»"),
        (M_CONFLICT_DONE, False,
         "ложный рапорт разрешения исключён: «победитель …» отсутствует"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    env_packages = read_json(fx["env"] / "settings.json").get("packages")
    agent_packages = read_json(fx["agent"] / "settings.json").get("packages")
    registry = read_json(fx["store"] / "settings.json").get("packages")
    expect(checks, env_packages == [PI_UNPINNED],
           f"guard не перезаписал объявления окружения (конфликт остаётся видимым): {env_packages}")
    expect(checks, agent_packages == [MAIN_PKG],
           f"guard не перезаписал объявления основного агента: {agent_packages}")
    expect(checks, registry == [MAIN_PKG],
           f"хранилище не приведено (ни remove, ни install): {registry}")
    ops = _pi_ops(invocations)
    expect(checks, ops == [],
           f"pi-команды в нечитаемое хранилище не запускаются: {ops}")
    # Режим — не «ровно 0644», а бит чтения: cleanup обязан вернуть файлу читаемость
    # (chmod 000 его не имеет), а umask песочницы числа режима не диктует.
    reg = fx["store"] / "settings.json"
    try:
        mode_ok = bool(reg.stat().st_mode & 0o400)
    except OSError:
        mode_ok = False
    expect(checks, mode_ok,
           "cleanup вернул файлу реестра право чтения (следующая фаза его читает)")


def conflict_unparsable_checks(checks: list[tuple[bool, str]], text: str,
                               fx: dict[str, Path],
                               invocations: list[tuple[str, list[str]]]) -> None:
    """Итог guard'а фазы `conflict-unparsable`: операции в неразбираемый реестр нет.

    Пара не декоративная: без guard'а `doResolveConflict` поверил бы терпимому разбору
    (объявления реестра видны), перезаписал бы объявления группы и запустил `pi remove`
    проигравшего / `pi install` победителя: на неразбираемом файле `pi remove` выходит
    кодом 1 «No matching package» (в статус попал бы stack из stderr pi), `pi install` —
    кодом 0 «Installed» и ноль записанных байт (эмпирика pi 1.8.0): рапорт «победитель»
    оставил бы хранилище неприведённым. Диск: объявления не переписаны (конфликт видим,
    повтор операции идемпотентен после починки файла), реестр не тронут (guard не имеет
    права дописывать объявление сам — это скрыло бы класс «pi не разберёт»), pi-команд нет.
    Cleanup-проверки режима нет: setup не снимал прав (важно содержимое, а не доступ).
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_CONFLICT_UNPARSED, True,
         "конфликт при неразбираемом реестре: статус «Конфликт … не разрешён: реестр хранилища не разбирается…»"),
        (M_CONFLICT_DONE, False,
         "ложный рапорт разрешения исключён: «победитель …» отсутствует"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    env_packages = read_json(fx["env"] / "settings.json").get("packages")
    agent_packages = read_json(fx["agent"] / "settings.json").get("packages")
    expect(checks, env_packages == [PI_UNPINNED],
           f"guard не перезаписал объявления окружения (конфликт остаётся видимым): {env_packages}")
    expect(checks, agent_packages == [MAIN_PKG],
           f"guard не перезаписал объявления основного агента: {agent_packages}")
    registry_text = (fx["store"] / "settings.json").read_text(encoding="utf-8")
    expect(checks, registry_text == UNPARSED_REGISTRY_CONFLICT,
           f"guard не тронул реестр (trailing commas остались): {registry_text!r}")
    ops = _pi_ops(invocations)
    expect(checks, ops == [],
           f"pi-команды в хранилище, которое pi не разберёт, не запускаются: {ops}")


def enable_unreadable_checks(checks: list[tuple[bool, str]], text: str,
                             fx: dict[str, Path]) -> None:
    """Итог guard'а фазы `enable-unreadable`: включение состоялось, докачка отказана.

    Пара не декоративная: без guard'а объявление окружения ушло бы в фоновую очередь
    `pi install` — на недоступный путь pi завершается кодом 0 с «Installed» и ничего не
    пишет, и включение рапортовало бы успех (`M_STORE_ON`) без причины, оставив пакет
    без докачки молча. Диск: само включение состоялось (guard глушит только докачку —
    симлинк `npm/` на общий корень на месте), реестр guard'ом не перезаписан.
    Режим — cleanup: setup снял chmod 000, следующая фаза обязана найти файл читаемым.
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_ENABLE_UNREADABLE, True,
         "включение при нечитаемом реестре: статус «Реестр хранилища не читается — объявления пакетов не добавлены в хранилище…»"),
        (M_STORE_ON, False,
         "причина важнее рапорта успеха: «Хранилище включено…» отсутствует"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    env = fx["enable_root"] / ENV_NAME
    store = fx["enable_root"] / ".store"
    expect(checks, (env / "npm").is_symlink()
           and os.readlink(env / "npm") == str(store / "npm"),
           f"включение состоялось (guard глушит только докачку): {env / 'npm'} → {link_target(env / 'npm')}")
    ops = _pi_ops(read_pi_log(fx))
    expect(checks, ops == [],
           f"pi-команды в нечитаемый реестр не запускаются (докачка не стартовала): {ops}")
    registry = read_json(store / "settings.json")
    expect(checks, registry.get("packages") == [],
           f"guard не писал в реестр (объявление не добавлено): {registry}")
    # Режим — бит чтения, не «ровно 0644»: umask песочницы числа режима не диктует.
    reg = store / "settings.json"
    try:
        mode_ok = bool(reg.stat().st_mode & 0o400)
    except OSError:
        mode_ok = False
    expect(checks, mode_ok,
           "cleanup вернул файлу реестра право чтения (следующая фаза его читает)")


def enable_unparsable_checks(checks: list[tuple[bool, str]], text: str,
                             fx: dict[str, Path]) -> None:
    """Итог guard'а фазы `enable-unparsable`: включение состоялось, докачка отказана.

    Пара не декоративная: без guard'а объявление окружения ушло бы в фоновую очередь
    `pi install` — на неразбираемый файл pi завершается кодом 0 «Installed» и ничего не
    пишет (эмпирика pi 1.8.0): включение рапортовало бы успех (`M_STORE_ON`) без причины,
    а пакет остался бы без докачки молча. Диск: само включение состоялось (guard глушит
    только докачку — симлинк `npm/` на общий корень на месте), реестр не тронут (guard не
    имеет права дописывать объявление сам). Cleanup-проверки режима нет: setup не снимал
    прав (важно содержимое, а не доступ).
    """

    pairs: list[tuple[str, bool, str]] = [
        (M_ENABLE_UNPARSED, True,
         "включение при неразбираемом реестре: статус «Реестр хранилища не разбирается — объявления пакетов не добавлены в хранилище…»"),
        (M_STORE_ON, False,
         "причина важнее рапорта успеха: «Хранилище включено…» отсутствует"),
    ]
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))
    env = fx["enable_root"] / ENV_NAME
    store = fx["enable_root"] / ".store"
    expect(checks, (env / "npm").is_symlink()
           and os.readlink(env / "npm") == str(store / "npm"),
           f"включение состоялось (guard глушит только докачку): {env / 'npm'} → {link_target(env / 'npm')}")
    ops = _pi_ops(read_pi_log(fx))
    expect(checks, ops == [],
           f"pi-команды в хранилище, которое pi не разберёт, не запускаются (докачка не стартовала): {ops}")
    registry_text = (store / "settings.json").read_text(encoding="utf-8")
    expect(checks, registry_text == UNPARSED_REGISTRY_ENABLE,
           f"guard не писал в реестр (объявление не добавлено): {registry_text!r}")


def narrow_layout_checks(checks: list[tuple[bool, str]], text: str) -> None:
    """Одноколоночная раскладка 40×10: позитив — короткие формы таб-бара и футера и
    слитые в левую колонку инфо-панели списка окружений («Выберите окружение») и настроек
    («Space — переключить»), отрицание — строка, которой при двух колонках в потоке не было бы.

    Позитивные маркеры панелей непустотны: без слияния right→left в `renderEnvList` /
    `renderSettings` их строк в кадре нет вовсе. Отрицательная половина не декоративная:
    «Путь:» — строка ТОЛЬКО правой колонки списка окружений, а в фазе окружение не выбрано
    (панель в режиме «Создать»), поэтому она отсутствует и при одноколоночности; при двух
    колонках (прогон 100×32) она была бы в потоке. Снятая одноколоночность (`WIDE_MIN`
    ниже 40) обязана ронять её.
    """

    for marker in (M_NARROW_ENVS, M_NARROW_EXT, M_NARROW_SETTINGS, M_NARROW_ABOUT):
        expect(checks, marker in text,
               f"узкий таб-бар: короткое имя активной вкладки «{marker}» в кадре")
    expect(checks, M_NARROW_FOOT in text,
           f"узкий футер: короткая легенда «{M_NARROW_FOOT}» (inner < LEGEND_WIDE_MIN)")
    expect(checks, M_NARROW_PICK in text,
           f"одноколоночная раскладка: инфо-панель окружений слита в левую колонку — «{M_NARROW_PICK}» в кадре")
    expect(checks, M_NARROW_SPACE_HINT in text,
           f"одноколоночная раскладка: инфо-панель настроек слита в левую колонку — «{M_NARROW_SPACE_HINT}» в кадре")
    expect(checks, M_NO_INFO_PATH not in text,
           f"одноколоночная раскладка: правая колонка не рисуется — «{M_NO_INFO_PATH}» отсутствует")


def registry_path_marker(target: str, cols: int) -> str:
    """«Реестр: <target>» таким, каким его показывает кадр: правая колонка режет строку
    по своей ширине (`padRight`/`truncateVisible`, `src/render.ts`), а ширина —
    `computeLayout` (`src/layout.ts`): inner = cols - 2, leftWidth = inner // 2,
    rightWidth = inner - leftWidth - 1; перед строкой два пробела, поэтому видимая
    часть — `rightWidth - 2` символов. Маркер — видимый участок, а не полный путь:
    при смене --cols расхождение видно прогону сразу (маркер не находится). Путь
    песочницы — ASCII (иначе ширина клетки считалась бы не по числу символов).
    """

    inner = cols - 2
    cut = inner - inner // 2 - 1 - 2
    return (M_REGISTRY_PATH + target)[:cut]


def registry_frame_checks(checks: list[tuple[bool, str]], text: str, fx: dict[str, Path],
                          kind: str, cols: int) -> None:
    """Кадр вкладки «Расширения» для состояния реестра `kind` (фаза до запуска бинаря).

    Проверки парные: кроме обязательной строки состояния обязано отсутствовать то, что
    состояние исключает, — «Хранилище не подключено» при включённом хранилище и обещание
    установки там, где pi по этому состоянию файла ничего не создаст (`installRepairs`,
    `src/store.ts`: висячая ссылка чинится установкой лишь когда каталог цели на месте;
    каталог вместо файла не чинится вовсе). Позитивный маркер один мусор не ловит:
    отрицательная половина здесь не декоративная.
    """

    store = fx["store"]
    targets = {"dangling": str(store / "sub" / "settings.json"),
               "dangling-gone": str(store / "gone" / "settings.json")}
    pairs: list[tuple[str, bool, str]]
    if kind == "empty":
        pairs = [
            (M_REGISTRY_EMPTY, True, "пустой реестр: строка «Реестр хранилища пуст: пакетов нет»"),
            (M_INSTALL_BTN, True, "пустой реестр: кнопка «＋ Установить»"),
            (M_STORE_NOT_CONNECTED, False, "пустой реестр: «Хранилище не подключено» не появляется"),
        ]
    elif kind in targets:
        # Подсказка broken-ветки различает состояния: каталог цели на месте — установка (pi
        # пересоздаст файл по ссылке); цели нет (висячая ссылка) — чинит `R` на вкладке
        # «Окружения» (storeRegistryDanglingLink → repairStoreRegistry). Пара обязательна:
        # чужие подсказки обязаны отсутствовать — совет R там, где клавиша молчит (и наоборот),
        # и ложное обещание установки — оба дефект одного класса.
        if kind == "dangling":
            hint, others = M_INSTALL_HINT, (M_MANUAL_HINT, M_REPAIR_HINT)
        else:
            hint, others = M_REPAIR_HINT, (M_MANUAL_HINT, M_INSTALL_HINT)
        pairs = [
            (M_REGISTRY_BROKEN, True, "строка «Реестр хранилища не читается»"),
            (registry_path_marker(targets[kind], cols), True,
             f"цель ссылки показана: «{targets[kind]}»"),
            (hint, True, "подсказка под это состояние показана"),
            (others[0], False, "чужая подсказка исключена"),
            (others[1], False, "вторая чужая подсказка исключена"),
            (M_STORE_NOT_CONNECTED, False, "«Хранилище не подключено» не появляется"),
        ]
    elif kind == "dir":
        pairs = [
            (M_REGISTRY_BROKEN, True, "каталог вместо файла: строка «Реестр хранилища не читается»"),
            (M_REGISTRY_PATH, False, "каталог вместо файла: цели ссылки нет — «Реестр: …» не появляется"),
            (M_MANUAL_HINT, True, "каталог вместо файла: подсказка ручной починки"),
            (M_INSTALL_HINT, False, "каталог вместо файла: установка не обещается"),
            (M_STORE_NOT_CONNECTED, False, "каталог вместо файла: «Хранилище не подключено» не появляется"),
        ]
    elif kind == "unreadable":
        # Файл на месте, но без прав (chmod 000): подсказка — про восстановление доступа,
        # а не про «пересоздайте вручную» (пересоздание без прав чтение не возвращает);
        # цели у записи нет, установка не обещается (права она не чинит), и «не подключено»
        # здесь было бы неправдой — корень существует, его просто не прочесть.
        pairs = [
            (M_REGISTRY_BROKEN, True, "нечитаемый реестр (нет прав): строка «Реестр хранилища не читается»"),
            (M_UNREADABLE_HINT, True, "нечитаемый реестр (нет прав): подсказка «Восстановите доступ…»"),
            (M_MANUAL_HINT, False, "нечитаемый реестр (нет прав): старая подсказка «Пересоздайте… вручную» исключена"),
            (M_INSTALL_HINT, False, "нечитаемый реестр (нет прав): установка не обещается"),
            (M_REGISTRY_PATH, False, "нечитаемый реестр (нет прав): цели записи нет — «Реестр: …» не появляется"),
            (M_STORE_NOT_CONNECTED, False, "нечитаемый реестр (нет прав): «Хранилище не подключено» не появляется"),
        ]
    elif kind == "corrupt":
        # Файл на месте и читается, но содержимое не разбирается: строка та же, что у
        # нечитаемого реестра, путь — сам файл реестра, причина — текст сбоя разбора.
        # «Реестр хранилища пуст…» было бы неправдой — объявлений нет не потому, что их нет,
        # а потому что реестр не разобрать; установка не обещается (pi битый settings.json
        # не перезаписывает: код 0, «Installed» и ноль записей — ложный успех), и
        # «Восстановите доступ…» — не про права: файл читается. Маркер причины — видимое
        # начало строки: текст JSON.parse длинный, колонка режет остаток по ширине.
        pairs = [
            (M_REGISTRY_BROKEN, True, "битое содержимое: строка «Реестр хранилища не читается»"),
            (registry_path_marker(str(store / "settings.json"), cols), True,
             "битое содержимое: путь показан — сам файл реестра"),
            (M_CORRUPT_REASON, True, "битое содержимое: причина разбора печатается («settings.json не читается: …»)"),
            (M_MANUAL_HINT, True, "битое содержимое: подсказка ручной починки"),
            (M_INSTALL_HINT, False, "битое содержимое: установка не обещается (pi битый файл не перезапишет)"),
            (M_UNREADABLE_HINT, False, "битое содержимое: «Восстановите доступ…» — не про права"),
            (M_REGISTRY_EMPTY, False, "битое содержимое: «Реестр хранилища пуст…» не появляется (прежний дефект)"),
            (M_STORE_NOT_CONNECTED, False, "битое содержимое: «Хранилище не подключено» не появляется"),
        ]
    else:
        raise ValueError(f"неизвестное состояние реестра: {kind}")
    for marker, present, label in pairs:
        found = marker in text
        expect(checks, found == present, label
               + ("" if found == present else
                  (f": в кадре есть «{marker}»" if found else f": в кадре нет «{marker}»")))


def link_target(path: Path) -> str | None:
    if not path.is_symlink():
        return None
    return os.readlink(path)


ALL_ROOTS = ("npm", "git", "extensions", "skills", "prompts", "themes", "agents")
# Корни, которые песочница наполняет содержимым: пустой общий prompts/themes/agents цел, но пуст.
CONTENT_ROOTS = ("npm", "git", "extensions", "skills")


def read_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _marks(settings: dict, root: str) -> list[str]:
    value = settings.get(root)
    return [str(x) for x in value] if isinstance(value, list) else []


def store_linked_checks(checks: list[tuple[bool, str]], fx: dict[str, Path]) -> None:
    """Состояние после включения: общие корни, симлинки окружения и подключённый основной агент."""

    store, env, agent = fx["store"], fx["env"], fx["agent"]

    for name in ALL_ROOTS:
        expect(checks, (store / name).is_dir() and not (store / name).is_symlink(),
               f"общий корень {store / name} — обычный каталог")
        expect(checks, (env / name).is_symlink()
               and (store / name).resolve() == (env / name).resolve(),
               f"{env / name} — симлинк на общий корень (→ {link_target(env / name)})")
        expect(checks, (agent / name).is_symlink()
               and (store / name).resolve() == (agent / name).resolve(),
               f"первое включение подключило основного агента: {agent / name} → "
               f"{link_target(agent / name)}")

    # Состав артефактов — записи pi относительно каталога агента: основной агент не получает
    # чужие файлы молча, а своё окружение видимого не теряет.
    env_settings = read_json(env / "settings.json")
    agent_settings = read_json(agent / "settings.json")
    expect(checks, (store / "extensions" / "tool.ts").is_file()
           and (store / "skills" / "sk" / "SKILL.md").is_file(),
           "свои артефакты окружения переехали в общий каталог хранилища")
    expect(checks, _marks(agent_settings, "extensions") == ["-extensions/tool.ts"]
           and _marks(agent_settings, "skills") == ["-skills/sk"],
           f"основной агент снял чужие артефакты записями pi: {agent_settings.get('extensions')} "
           f"{agent_settings.get('skills')}")
    expect(checks, not _marks(env_settings, "extensions") and not _marks(env_settings, "skills"),
           f"окружение не сняло собственные артефакты: {env_settings.get('extensions')} "
           f"{env_settings.get('skills')}")

    models = store / "models" / "models.json"
    expect(checks, models.is_file(), f"общий каталог моделей создан: {models}")
    expect(checks, (env / "models.json").is_symlink()
           and models.resolve() == (env / "models.json").resolve(),
           f"{env / 'models.json'} — симлинк на общий файл (→ {link_target(env / 'models.json')})")
    expect(checks, (agent / "models.json").is_file() and not (agent / "models.json").is_symlink(),
           "models.json основного агента остался своей копией")

    trash = sorted(p.name for p in (fx["root"] / ".trash" / "files").glob("*")
                   ) if (fx["root"] / ".trash" / "files").is_dir() else []
    expect(checks, any("e0--models.json" in name for name in trash),
           f"своя копия моделей окружения ушла в файловую корзину: {trash}")

    snapshots = sorted(p.name for p in store.glob("*.from-e0*"))
    # снимок именуется ключом каталога агента (`storeAgentKey`): `<корень>.from-<окр>.h<хеш6>-<мс>`
    key_named = re.compile(r"^(npm|git)\.from-e0\.h[0-9a-f]{6}-\d+$")
    expect(checks, any(key_named.match(name) for name in snapshots),
           f"лишние свои копии пакетных корней окружения — снимки в хранилище: {snapshots}")

    registry = {}
    try:
        registry = json.loads((store / "settings.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    declared = registry.get("packages") if isinstance(registry, dict) else None
    expect(checks, isinstance(declared, list) and ENV_PKG in declared and MAIN_PKG in declared,
           f"реестр хранилища дописан объявлениями окружения и основного агента: {declared}")


def store_off_checks(checks: list[tuple[bool, str]], fx: dict[str, Path]) -> None:
    """Состояние после выключения: у окружения свои копии, хранилище и основной агент целы."""

    store, env, agent = fx["store"], fx["env"], fx["agent"]

    for name in ALL_ROOTS:
        expect(checks, (env / name).is_dir() and not (env / name).is_symlink(),
               f"выключение вернуло окружению свой каталог {env / name} "
               f"(→ {link_target(env / name)})")
        if name in CONTENT_ROOTS:
            expect(checks, (store / name).is_dir() and any((store / name).iterdir()),
                   f"общий корень после выключения цел: {store / name}")
        expect(checks, (agent / name).is_symlink(),
               f"основной агент остался в хранилище: {agent / name} → {link_target(agent / name)}")
    expect(checks, (env / "npm" / "node_modules").is_dir()
           and (env / "git" / "github.com" / "acme" / "main-ext").is_dir(),
           "свои копии пакетных деревьев не пустые: в npm есть node_modules, в git — пакет "
           "из хранилища")
    expect(checks, (env / "models.json").is_file() and not (env / "models.json").is_symlink(),
           "models.json окружения снова обычный файл")
    expect(checks, (env / "extensions" / "tool.ts").is_file()
           and (env / "skills" / "sk" / "SKILL.md").is_file()
           and (store / "extensions" / "tool.ts").is_file(),
           "артефакты окружения вернулись своей копией, общий каталог хранилища цел")


def proc_stat_state(raw: str) -> str | None:
    """Состояние процесса из строки /proc/<pid>/stat: символ после ПОСЛЕДНЕЙ ')'.

    comm может содержать пробелы и скобки (имя процесса в скобках), поэтому состояние
    ищется после последней закрывающей скобки, а не после первой. None — строка
    без поля состояния.
    """

    at = raw.rfind(")")
    if at < 0 or len(raw) <= at + 2:
        return None
    return raw[at + 2].strip()


def proc_state(pid: int) -> str | None:
    """Состояние процесса /proc/<pid> ('R', 'S', 'Z', ...) или None — процесса нет."""

    try:
        raw = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    return proc_stat_state(raw)


def proc_dead(state: str | None) -> bool:
    """Процесс мёртв: отсутствует в /proc либо зомби (Z — ещё не собран родителем)."""

    return state is None or state in ("Z", "X")


# Сколько ждать наблюдаемой смерти потомка группы: сигнал доставлен handler'ом
# ещё до выхода mutate (waitpid), а смерть видна с задержкой — особенно у node,
# который обрабатывает SIGINT сам и завершается в тик event loop'а. Ждать
# обязательно: немедленная проверка ловила бы узкое окно «сигнал уже был,
# процесс ещё доживает» — ложнокрасный прогон; провал по таймауту означает,
# что потомок выжил.
DEAD_WAIT_TIMEOUT = 1.0


def proc_dead_within(pid: int, timeout: float = DEAD_WAIT_TIMEOUT) -> bool:
    """Процесс мёртв; смерть ждётся до `timeout` (наблюдаемая с задержкой)."""

    deadline = time.monotonic() + timeout
    while True:
        if proc_dead(proc_state(pid)):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.05)


def mutate_setup(fx: dict[str, Path], dir_name: str) -> None:
    """Состояние перед фазой mutate (`hangup`/`sigint`): свежий каталог и fixture.

    Каталог пересоздаётся с нуля: предыдущий прогон (или сорванный путь mutate)
    мог оставить мутированный fixture, pidfile или errlog — фаза обязана стартовать
    с известного состояния.
    """

    text = SIGINT_FIXTURE_TEXT if dir_name == SIGINT_DIR else HANGUP_FIXTURE_TEXT
    ddir = fx[dir_name]
    shutil.rmtree(ddir, ignore_errors=True)
    ddir.mkdir(parents=True, exist_ok=True)
    (ddir / HANGUP_FIXTURE_NAME).write_text(text, encoding="utf-8")


@dataclass(frozen=True)
class HangupPhaseRun:
    """Всё, что нужно проверкам фаз mutate (`hangup`/`sigint`): итог стенда, наблюдения
    до сигнала (mutate_pid, sleep_pid, sh_pgid — int; tree_alive — bool), fixture,
    его исходное содержимое, stderr процесса и снимок dist до запуска mutate
    (`dist` — файл, который пересборка обязана переписать; `dist_before` — его mtime
    до фазы; None — файла не было или песочница вне дерева репозитория, где
    findProjectRoot mutate нашёл бы проект с build-скриптом)."""

    run: HangupRun
    obs: dict[str, int | bool]
    fixture: Path
    original: bytes
    errlog: Path
    dist: Path | None = None
    dist_before: float | None = None


def run_mutate_phase(fx: dict[str, Path], args: argparse.Namespace, *, ctrlc: bool) -> HangupPhaseRun:
    """Фаза mutate под PTY: `hangup` (закрытие master → SIGHUP) или `sigint`
    (Ctrl+C: \x03 в master → ISIG → SIGINT в fg-группу).

    Команда `--run` — detached-дерево: sh (лидер группы) + внук
    (`sleep 30 & echo $! > pidfile; wait` для hangup; для sigint внук — node:
    sleep унаследовал бы SIG_IGN на SIGINT от фонового запуска sh и пережил бы
    групповой сигнал — см. `SIGINT_GRANDCHILD`). Наблюдение ждёт pidfile и
    записывает структуру ДО сигнала: pgid внука (= pid sh) обязан отличаться от
    pgid mutate — это доказательство, что detached-дерево fg-сигнал терминала не
    получает и что сигнал handler ловит сам.
    """

    dir_name = SIGINT_DIR if ctrlc else HANGUP_DIR
    fixture_text = SIGINT_FIXTURE_TEXT if ctrlc else HANGUP_FIXTURE_TEXT
    old, new = (SIGINT_OLD, SIGINT_NEW) if ctrlc else (HANGUP_OLD, HANGUP_NEW)
    grandchild = SIGINT_GRANDCHILD if ctrlc else f"sleep {HANGUP_SLEEP}"
    hdir = fx[dir_name]
    fixture = hdir / HANGUP_FIXTURE_NAME
    pidfile = hdir / "run.pid"
    errlog = hdir / "mutate.err"
    obs: dict[str, int | bool] = {}

    def before_signal(mutate_pid: int) -> None:
        deadline = time.monotonic() + HANGUP_READY_TIMEOUT
        while not pidfile.exists():
            if time.monotonic() > deadline:
                raise RuntimeError(
                    f"pidfile не появился за {HANGUP_READY_TIMEOUT} с: {pidfile}")
            time.sleep(0.05)
        try:
            sleep_pid = int(pidfile.read_text(encoding="utf-8").strip())
            sh_pgid = os.getpgid(sleep_pid)
        except (ValueError, OSError) as exc:
            raise RuntimeError(f"дерево --run не наблюдалось: {exc}") from exc
        obs["mutate_pid"] = mutate_pid
        obs["sleep_pid"] = sleep_pid
        obs["sh_pgid"] = sh_pgid
        obs["tree_alive"] = proc_state(sleep_pid) is not None

    runner = record_ctrlc if ctrlc else record_hangup
    signal_kwarg = {"before_signal": before_signal} if ctrlc else {"before_hangup": before_signal}
    # Снимок dist до mutate: пересборка после сигнала обязана переписать его — иначе
    # dist остался бы от мутированной сборки (тот же класс, что ложный PTY-прогон по
    # устаревшему бинарю). Проверка свежести законна, когда песочница лежит под
    # деревом репозитория: findProjectRoot mutate от fixture поднимается до REPO
    # (package.json со build-скриптом — там; между песочницей и REPO package.json нет)
    # и пересборка переписывает именно REPO/dist/index.js. Для --sandbox вне дерева
    # проект не находится, пересборки нет — снимка тоже нет, проверка не применяется.
    dist_path = REPO / "dist" / "index.js"
    under_repo = REPO in hdir.parents
    dist_before = dist_path.stat().st_mtime if under_repo and dist_path.is_file() else None
    run = runner(
        ["node", str(REPO / "scripts" / "mutate.mjs"),
         "--file", str(fixture), "--old", old, "--new", new,
         "--run", f"{grandchild} & echo $! > {shlex.quote(str(pidfile))}; wait"],
        cwd=REPO, env=dict(os.environ), cols=args.cols, rows=args.rows,
        stderr_path=errlog, exit_grace=HANGUP_EXIT_GRACE, **signal_kwarg)
    return HangupPhaseRun(run=run, obs=obs, fixture=fixture,
                          original=fixture_text.encode("utf-8"), errlog=errlog,
                          dist=dist_path if under_repo else None,
                          dist_before=dist_before)


def signal_checks(checks: list[tuple[bool, str]], phase: HangupPhaseRun, *,
                  marker: str, signal_name: str, trigger: str) -> None:
    """Общее ядро проверок фаз mutate (`hangup`/`sigint`): handler поймал сигнал,
    снял detached-дерево `--run` и восстановил fixture.

    Маркер читается из stderr процесса (ФАЙЛ, не PTY): вывод после сигнала потоком
    не снимается (в режиме hangup slave-сторона после закрытия master мертва). Проверки
    «дерево detached» (pgid ≠ pgid mutate) и «дерево живо до сигнала» исключают ложную
    зелень: без detached дерево получило бы fg-сигнал ядра само (маркер и восстановление
    были бы — а убийство группы handler'ом не проверяется), а дерево, никогда не жившее,
    делало бы «мертво после» вакуумным.

    Пересборка dist после сигнала проверяется парой: предупреждения «пересборка dist не
    удалась» в stderr нет (иначе мёртвый tty уронил бы сборку кодом 1 — тот же класс, что
    ложный PTY-прогон по устаревшему бинарю), а dist переписан (mtime СТРОГО новее снимка
    до фазы). Строгость не косметика: файл, который не переписали, остаётся равным снимку,
    и «>=» пропустило бы и «пересборку не вызвали», и «handler умер до пересборки» вакуумно
    (закреплено мутацией «убрать SIGHUP из списка handler'а»: без строгого «>» она роняет
    5 проверок вместо 6 — проверка свежести проходила бы вакуумно).
    """

    run, obs = phase.run, phase.obs
    errtext = ""
    if phase.errlog.is_file():
        errtext = phase.errlog.read_text(encoding="utf-8", errors="replace")
    expect(checks, marker in errtext,
           f"handler поймал {signal_name} ({trigger}): маркер в stderr процесса")
    expect(checks, run.exit_code == 130 and run.signaled is None,
           f"mutate завершён handler'ом кодом 130, а не сигналом ядра: "
           f"exit={run.exit_code} signal={run.signaled}")
    expect(checks, obs.get("sh_pgid") != obs.get("mutate_pid"),
           "дерево --run detached: его pgid ≠ pgid mutate — fg-сигнал терминала его "
           "не берёт, его снял handler (killRunGroup)")
    expect(checks, obs.get("tree_alive") is True,
           f"дерево --run живо до сигнала ({trigger}); иначе «мертво после» вакуумно")
    sleep_pid = obs.get("sleep_pid")
    expect(checks, isinstance(sleep_pid, int) and proc_dead_within(sleep_pid),
           "внук (процесс --run) мёртв после сигнала: handler снял группу, а не только sh")
    sh_pgid = obs.get("sh_pgid")
    expect(checks, isinstance(sh_pgid, int) and proc_dead_within(sh_pgid),
           "sh (лидер группы --run) мёртв после сигнала")
    restored = phase.fixture.is_file() and phase.fixture.read_bytes() == phase.original
    expect(checks, restored, "fixture восстановлен байт в байт handler'ом до выхода")
    expect(checks, "пересборка dist не удалась" not in errtext,
           f"пересборка dist после сигнала не провалилась ({signal_name}): "
           "предупреждения в stderr нет")
    dist, dist_before = phase.dist, phase.dist_before
    if dist is not None and dist_before is not None:
        mtime = dist.stat().st_mtime if dist.is_file() else None
        expect(checks, mtime is not None and mtime > dist_before,
               "dist свежий: пересборка после сигнала переписала его "
               "(mtime строго новее снимка до фазы — «не переписан» вакуумно не проходит), "
               "а не оставлена мутированной сборкой")


def hangup_checks(checks: list[tuple[bool, str]], phase: HangupPhaseRun) -> None:
    """Фаза `hangup`: терминал закрыт (master-сторона) — handler поймал SIGHUP."""

    signal_checks(checks, phase, marker=HANGUP_MARKER, signal_name="SIGHUP",
                  trigger="закрытие master-стороны")


def sigint_checks(checks: list[tuple[bool, str]], phase: HangupPhaseRun) -> None:
    """Фаза `sigint`: Ctrl+C — \x03 в master, ISIG доставляет SIGINT fg-группе."""

    signal_checks(checks, phase, marker=SIGINT_MARKER, signal_name="SIGINT",
                  trigger="Ctrl+C: \x03 в master, ISIG → fg-группа")


def mutate_cleanup(phase: HangupPhaseRun) -> None:
    """Best-effort зачистка дерева `--run` после проверок: на сорванном пути handler
    не сработал, и дерево могло выжить (sleep доживёт свои HANGUP_SLEEP секунд).
    Проверки уже увидели состояние — убивать сейчас безопасно.
    """

    for key in ("sleep_pid", "sh_pgid"):
        pid = phase.obs.get(key)
        if isinstance(pid, int) and pid > 0:
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass


def debug_log_check(checks: list[tuple[bool, str]], fx: dict[str, Path]) -> None:
    for key in ("root", "page_root", "pgsub_root", "pgform_root", "enable_root",
                "compose_root"):
        root = fx.get(key)
        if root is None:
            continue
        log = root / ".pi-env.log"
        lines = log.read_text(encoding="utf-8").splitlines() if log.is_file() else []
        expect(checks, not lines,
               f"журнал отладки {root.name} пуст (скан песочницы без проблем): {lines[:3]}")


def fingerprint(dirs: Sequence[Path]) -> dict[str, str]:
    """Дешёвый снимок каталога агента: симлинки пакетных корней и хеши конфигов.

    Именно эти артефакты портятся, если операция хранилища уходит в живой каталог.
    """

    out: dict[str, str] = {}
    for base in dirs:
        for name in FINGERPRINT_DIRS:
            path = base / name
            try:
                st = path.lstat()
            except OSError:
                out[f"{base}:{name}"] = "missing"
                continue
            if path.is_symlink():
                out[f"{base}:{name}"] = f"symlink->{os.readlink(path)}"
            elif stat.S_ISDIR(st.st_mode):
                out[f"{base}:{name}"] = "dir"
            else:
                out[f"{base}:{name}"] = "other"
        for name in FINGERPRINT_FILES:
            path = base / name
            try:
                out[f"{base}:{name}"] = hashlib.sha256(path.read_bytes()).hexdigest()
            except OSError:
                out[f"{base}:{name}"] = "missing"
    return out


def lock_path_for(sandbox: Path) -> Path:
    """Файл лока прогона — СОСЕДНИЙ песочнице, а не внутри неё: `make_fixture` сносит
    песочницу rmtree'ом, и лок внутри неё пережил бы только случайный порядок.
    Лок производен от пути песочницы: разные `--sandbox` не конфликтуют, у дефолтной
    песочницы один лок на все прогоны в дереве."""

    return sandbox.with_name(sandbox.name + ".lock")


def cast_pattern_for(sandbox: Path) -> str:
    """Шаблон пути cast-файла каждого прогона — ТА ЖЕ схема, что у лока: сосед
    песочницы, имя производно от пути песочницы (`<песочница>-<фаза>.cast`).

    Лок сериализует только прогоны с ОДИНАКОВЫМ `--sandbox`, поэтому общий
    дефолтный путь cast'ов заставлял бы параллельные прогоны с разными песочницами
    затирать cast-файлы друг друга (касты — артефакты разбора, не гейт, но затёртый
    непригоден для разбора). У дефолтной песочницы путь не меняется:
    `demo/out/ptycheck-<фаза>.cast`.

    Каталог-родитель существует к моменту записи: его создаёт `try_lock_run` (mkdir
    родителя файла лока — тот же каталог, что и у cast'ов).
    """

    return str(sandbox.with_name(sandbox.name + "-{phase}.cast"))


def try_lock_run(sandbox: Path) -> int | None:
    """Advisory-лок прогона: fd с захваченным `flock`, либо `None` — песочница занята.

    Две сессии на общем дереве не имеют права делить одну песочницу: `make_fixture`
    одной делает rmtree посреди прогона другой (наблюдено 10.12: `<store>` исчез под
    курсором — FileNotFoundError в `apply_registry_state`). `flock` освобождается
    смертью процесса — устаревшего лока не бывает (в отличие от лок-файла, созданного
    вручную и забытого убитым прогоном), а второй прогон выходит сразу с ясной причиной
    вместо тихой порчи чужой песочницы и общих cast-файлов.

    Ошибка создания самого файла лока (mkdir/open: путь внутри файла, нет прав) —
    НЕ «занята»: OSError наружу, вызывающий превращает её в чистый выход с причиной.
    """

    path = lock_path_for(sandbox)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        os.close(fd)
        return None
    return fd


def live_dirs() -> list[Path]:
    """Живые каталоги, которые прогон не имеет права трогать."""

    agent = Path(os.environ.get("PI_CODING_AGENT_DIR") or (Path.home() / ".pi" / "agent"))
    root = Path(os.environ.get("PI_ENV_ROOT") or (Path.home() / ".pi-env"))
    return [d for d in (agent, root) if d.is_dir()]


def make_live_fixture() -> Path:
    """Подставные «живые» каталоги ВНЕ песочницы: каталог агента и корень окружений.

    На раннере нет ни `PI_CODING_AGENT_DIR`/`PI_ENV_ROOT`, ни `~/.pi/agent` /
    `~/.pi-env`, поэтому `live_dirs()` вернул бы пустой список и fingerprint
    сравнивал два пустых снимка — проверка «живые каталоги не тронуты» была бы
    вакантной. Фикстура даёт снимку содержимое на любой машине: подставной агент
    несёт пакетные корни (`npm/`, `git/`) и конфиги, и если прогон тронет
    «живого» агента (дефект, который регрессия обязана ловить — диалог
    «Хранилища» переносит `npm/` и `git/` в `<root>/.store`), fingerprint
    увидит симлинк вместо каталога.

    Фикстура намеренно герметична (свой временный каталог, а не настоящие
    каталоги машины): настоящие может менять посторонняя активность во время
    прогона, и снимок был бы флакающим; подставной стабилен.
    """

    base = Path(tempfile.mkdtemp(prefix="pi-env-live-"))
    agent = base / "agent"
    root = base / "root"
    write_json(agent / "settings.json", {"packages": ["npm:live-pkg@1.0.0"]})
    write_json(agent / "models.json", {"providers": {"p1": {"models": [{"id": "m1"}]}}})
    add_pkg(agent, "live-pkg", "1.0.0")
    gitext = agent / "git" / "github.com" / "live" / "ext"
    write_json(gitext / "package.json", {"name": "ext", "version": "1.0.0"})
    write_json(root / ".pi-env.json", {"language": "ru"})
    return base


@contextmanager
def pinned_live_dirs() -> Iterator[Path]:
    """Фикстура «живых» каталогов, закреплённая на переменные окружения на время прогона.

    `PI_CODING_AGENT_DIR` / `PI_ENV_ROOT` закрепляются на каталоги фикстуры — их
    читает `live_dirs()` — а после выхода из контекста окружение процесса
    восстанавливается (переменные снимаются, если их не было), и временный
    каталог удаляется; очистка происходит и при исключении (`finally`). Дочерние
    процессы прогона закрепления не видят: `child_env` собирает собственное
    окружение с `PI_CODING_AGENT_DIR=<агент песочницы>`.
    """

    base = make_live_fixture()
    keys = ("PI_CODING_AGENT_DIR", "PI_ENV_ROOT")
    prev = {k: os.environ.get(k) for k in keys}
    os.environ["PI_CODING_AGENT_DIR"] = str(base / "agent")
    os.environ["PI_ENV_ROOT"] = str(base / "root")
    try:
        yield base
    finally:
        for k, v in prev.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(base, ignore_errors=True)


# ---------------------------------------------------------------- прогон

def parse_args(argv: Sequence[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="PTY-регрессия собранного pi-env")
    parser.add_argument("--dist", default=str(REPO / "dist" / "index.js"),
                        help="проверяемый бинарь (по умолчанию dist/index.js)")
    parser.add_argument("--sandbox", default=str(SANDBOX), help="каталог песочницы")
    parser.add_argument("--cols", type=int, default=COLS)
    parser.add_argument("--rows", type=int, default=ROWS)
    parser.add_argument("--marker-timeout", type=float, default=40.0, dest="marker_timeout")
    parser.add_argument("--cast", default=None,
                        help="куда писать cast каждого прогона ({phase}); по умолчанию — "
                             "от пути песочницы: <песочница>-<фаза>.cast соседним песочнице "
                             "(та же схема, что у лока)")
    parser.add_argument("--keep", action="store_true", help="не пересоздавать песочницу")
    parser.add_argument("--only", default=None,
                        help="прогнать только перечисленные фазы через запятую (например "
                             "on,repair); зависимости фаз включаются автоматически")
    return parser.parse_args(argv)


PHASES = (
    ("on", "включение", (M_EXT, M_MCP, M_SETTINGS, M_ABOUT, M_TRASH, M_CLONE, M_CLONE_NAME,
                         M_NAME_INVALID, M_STORE_CONFIRM, M_STORE_ON)),
    ("repair", "починка связи (R)", (M_STORE_REPAIRED,)),
    ("conflict", "конфликт источников (S)",
     (M_CONFLICT_ROW, M_CONFLICT_TITLE, M_CONFLICT_IN_STORE, M_CONFLICT_WILL_REMOVE,
      M_CONFLICT_WILL_INSTALL, M_CONFLICT_CONFIRM, M_CONFLICT_BUSY, M_CONFLICT_DONE)),
    ("gap", "разрыв реестра (S)",
     (M_GAP_ROW, M_GAP_TITLE, M_GAP_DECLARED, M_GAP_WILL_REMOVE, M_GAP_WILL_INSTALL,
      M_GAP_CONFIRM, M_GAP_BUSY, M_GAP_DONE)),
    ("conflict-unreadable", "конфликт при нечитаемом реестре (S)",
     (M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_UNRESOLVED)),
    ("conflict-unparsable", "конфликт при неразбираемом реестре (S)",
     (M_CONFLICT_TITLE, M_CONFLICT_CONFIRM, M_CONFLICT_UNPARSED)),
    ("registry-empty", "пустой реестр", (M_REGISTRY_EMPTY,)),
    ("registry-dangling", "нечитаемый реестр: цель на месте", (M_REGISTRY_BROKEN,)),
    ("registry-dangling-gone", "нечитаемый реестр: цели нет", (M_REGISTRY_BROKEN, M_REPAIR_HINT)),
    ("registry-dir", "каталог вместо файла", (M_REGISTRY_BROKEN,)),
    ("registry-unreadable", "нечитаемый реестр: нет прав", (M_REGISTRY_BROKEN, M_UNREADABLE_HINT)),
    ("registry-corrupt", "битое содержимое реестра",
     (M_REGISTRY_BROKEN, M_CORRUPT_REASON, M_MANUAL_HINT)),
    ("registry-repair", "R чинит висячую ссылку реестра",
     (M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW)),
    ("registry-loop", "R снимает петлю ссылок реестра (ELOOP)",
     (M_REGISTRY_RESTORED, M_EXT, M_PKG_ROW)),
    ("store-unreadable", "хранилище без прав (R)", (M_STORE_UNREADABLE,)),
    ("store-unreadable-ext", "хранилище без прав (вкладка «Расширения»)",
     (M_REGISTRY_BROKEN, M_UNREADABLE_HINT)),
    ("enable-unreadable", "включение при нечитаемом реестре",
     (M_STORE_OFF, M_STORE_CONFIRM, M_ENABLE_UNREADABLE)),
    ("enable-unparsable", "включение при неразбираемом реестре",
     (M_STORE_OFF, M_STORE_CONFIRM, M_ENABLE_UNPARSED)),
    ("off", "выключение", (M_STORE_LINKED, M_STORE_CONFIRM, M_STORE_OFF)),
    ("page", "пагинация", (M_PAGE_FIRST,)),
    ("narrow", "узкий кадр 40×10", (M_LIST, M_NARROW_PICK, M_NARROW_SPACE_HINT, M_EXT, M_MCP, M_SETTINGS, M_ABOUT)),
    ("pgsub", "pageJump суб-экрана", (M_T01,)),
    ("pgform", "pageJump пикера формы", (M_FT01,)),
    ("cjk", "CJK в поле имени копии", (M_CLONE, M_CJK_TRUNCATED, M_NAME_INVALID)),
    ("compose", "общий состав артефактов",
     (M_EXT, M_COMP_ROW, M_COMP_INFO, M_COMP_SKILL_ROW, M_COMP_DISABLED_SUFFIX,
      M_COMP_VIA_ENTRY, M_COMP_OBJECT_FORM, M_COMP_HINT, M_AGENTS_ROW, M_AGENTS_NOTE,
      M_COMP_TARGET, M_COMP_CONFIRM_HINT, M_COMP_WILL, M_COMP_DONE, M_COMP_SKIP)),
    (HANGUP_DIR, "закрытие терминала (SIGHUP)", (HANGUP_MARKER,)),
    (SIGINT_DIR, "Ctrl+C (SIGINT)", (SIGINT_MARKER,)),
)

# Файловое состояние `<store>/settings.json` перед фазой (`apply_registry_state`).
# «Выключение» восстанавливает реестр: предыдущая фаза оставляет «каталог вместо
# файла», и фаза не имеет права стартовать с него.
PHASE_SETUPS = {
    "registry-empty": "empty",
    "registry-dangling": "dangling",
    "registry-dangling-gone": "dangling-gone",
    "registry-dir": "dir",
    "registry-unreadable": "unreadable",
    "registry-corrupt": "corrupt",
    "off": "restore",
}

# Маркер-гейт фаз реестра: строка кадра, которую шаг ждёт после TAB.
REGISTRY_MARKERS = {
    "registry-empty": M_REGISTRY_EMPTY,
    "registry-dangling": M_REGISTRY_BROKEN,
    # гейт фазы «цели нет» — именно подсказка про R: шаг ждёт не просто строку состояния, а
    # работающее средство кадра (кадр без подсказки фаза не должна считать пройденным)
    "registry-dangling-gone": M_REPAIR_HINT,
    "registry-dir": M_REGISTRY_BROKEN,
    "registry-unreadable": M_REGISTRY_BROKEN,
    "registry-corrupt": M_REGISTRY_BROKEN,
}

# Зависимости фаз: песочница общая, фаза стартует с состояния, которое создаёт зависимая.
# repair/conflict/conflict-unreadable/conflict-unparsable/gap/off/registry-*/store-unreadable/store-unreadable-ext требуют
# включённого хранилища (фаза «on»): без ссылок на общие корни кадр реестра, проверки
# конфликта/разрыва и состояние «путь не читается» вакуумны или падают на далёкой проверке;
# «off» гасит то, что включил «on»; «page» сверяет состояние ПОСЛЕ «off»
# (окружение со своими копиями, основной агент в хранилище). Фазы с собственными корнями
# (page_root/pgsub_root/pgform_root/enable_root/compose_root) и раскладочная «narrow»
# ни от чего не зависят.
PHASE_DEPS: dict[str, tuple[str, ...]] = {
    "repair": ("on",),
    "conflict": ("on",),
    "gap": ("on",),
    "conflict-unreadable": ("on",),
    "conflict-unparsable": ("on",),
    "off": ("on",),
    "registry-empty": ("on",),
    "registry-dangling": ("on",),
    "registry-dangling-gone": ("on",),
    "registry-dir": ("on",),
    "registry-unreadable": ("on",),
    "registry-corrupt": ("on",),
    "registry-repair": ("on",),
    "registry-loop": ("on",),
    "store-unreadable": ("on",),
    "store-unreadable-ext": ("on",),
    "page": ("off",),
}


def select_phases(only: str) -> tuple[tuple[str, str, tuple[str, ...]], ...]:
    """Выбор фаз для `--only`: список имён через запятую, зависимости включаются сами.

    Порядок канонический (PHASES), а не пользовательский: фазы делят песочницу, и
    «repair,on» обязана гонять «on» первой. Неизвестное имя — ошибка со списком
    допустимых фаз: опечатка в `--only` не имеет права молча пропустить фазу.
    Чистая функция — тесты без настоящего PTY.
    """

    known = [name for name, _, _ in PHASES]
    names = [part.strip() for part in only.split(",")]
    names = [name for name in names if name]
    if not names:
        raise ValueError("--only: укажите имена фаз через запятую, например on,repair")
    unknown = [name for name in names if name not in known]
    if unknown:
        raise ValueError(f"--only: неизвестные фазы: {', '.join(unknown)}; "
                         f"доступные: {', '.join(known)}")
    selected: set[str] = set()
    stack = list(names)
    while stack:
        current = stack.pop()
        if current in selected:
            continue
        selected.add(current)
        stack.extend(PHASE_DEPS.get(current, ()))
    return tuple(phase for phase in PHASES if phase[0] in selected)


def steps_of(name: str, fx: dict[str, Path] | None = None) -> list[Step]:
    if name == "on":
        return steps_on()
    if name == "off":
        return steps_off()
    if name == "page":
        return steps_page()
    if name == "repair":
        return steps_repair()
    if name == "registry-repair":
        return steps_registry_repair()
    if name == "registry-loop":
        # Путь идентичен `registry-repair` (↓ + R, статус, TAB): состояние другое —
        # петля ссылок вместо висячей (setup `registry_loop_setup`), а не клавиши.
        return steps_registry_repair()
    if name == "conflict":
        return steps_conflict()
    if name == "gap":
        return steps_gap()
    if name == "narrow":
        return steps_narrow()
    if name == "pgsub":
        return steps_pgsub()
    if name == "pgform":
        return steps_pgform()
    if name == "cjk":
        return steps_cjk()
    if name == "compose":
        return steps_compose()
    if name == "store-unreadable":
        return steps_store_unreadable()
    if name == "store-unreadable-ext":
        # Тот же путь к вкладке, что у фаз реестра: список → TAB → «Расширения» → Esc.
        # Гейт — строка состояния кадра; подсказку и отрицания проверяет хук фазы.
        return steps_registry(M_REGISTRY_BROKEN)
    if name == "conflict-unreadable":
        if fx is None:
            raise ValueError("steps_of('conflict-unreadable') требует песочницу: hook chmod замыкает на <store>/settings.json")
        return steps_conflict_unreadable(fx)
    if name == "enable-unreadable":
        return steps_enable_unreadable()
    if name == "conflict-unparsable":
        return steps_conflict_unparsable()
    if name == "enable-unparsable":
        return steps_enable_unparsable()
    return steps_registry(REGISTRY_MARKERS[name])


def phase_dims(name: str, args: argparse.Namespace) -> tuple[int, int]:
    """Размеры кадра фазы: «узкий» зафиксирован на 40×10 (в этом его смысл), остальные
    берут --cols/--rows прогона."""

    if name == "narrow":
        return NARROW_COLS, NARROW_ROWS
    return args.cols, args.rows


def run_phase(name: str, fx: dict[str, Path], dist: Path, args: argparse.Namespace) -> str:
    # Фазы «пагинация», «pgsub» и «pgform» живут на своих корнях: списки длиннее кадра
    # (p01..p27, 30 записей корзины и 30 инструментов пикера), окно прокручивается.
    # На корне фикстуры списки короткие (основной + e0, пустая корзина), scrollTop
    # всегда 0 — проверки прокрутки были бы вакуумными. «pgform» несёт и свой каталог
    # агента: extensions/ общего агента переехало в хранилище на фазе «включение».
    # «compose» живёт на своём корне: состав строят связанные артефактные корни фазы,
    # а артефактные корни общего агента переезжают в хранилище на фазе «включение».
    if name == "page":
        root = fx["page_root"]
    elif name == "pgsub":
        root = fx["pgsub_root"]
    elif name == "pgform":
        root = fx["pgform_root"]
    elif name in ("enable-unreadable", "enable-unparsable"):
        root = fx["enable_root"]
    elif name == "compose":
        root = fx["compose_root"]
    else:
        root = fx["root"]
    if name == "pgform":
        agent = fx["pgform_agent"]
    elif name in ("enable-unreadable", "enable-unparsable"):
        # Свой каталог агента, как у «pgform»: общий агент фикстуры остаётся в хранилище
        # после фазы «включение» — диалог включения фазы не имеет права видеть его состояние.
        agent = fx["enable_agent"]
    elif name == "compose":
        # Свой каталог агента, как у «pgform»: состав фазы не имеет права видеть
        # состояние артефактных корней общего агента (они переехали в хранилище).
        agent = fx["compose_agent"]
    else:
        agent = fx["agent"]
    cols, rows = phase_dims(name, args)
    cast = Path(args.cast.replace("{phase}", name))
    chunks = record(launch(root, dist), cwd=REPO, cols=cols, rows=rows,
                    env=child_env(fx, root, agent), steps=steps_of(name, fx),
                    marker_timeout=args.marker_timeout)
    write_cast(chunks, cast, width=cols, height=rows, title=f"pi-env ptycheck · {name}")
    return "".join(chunk for _, chunk in chunks)


def main(argv: Sequence[str]) -> int:
    args = parse_args(argv)
    dist = Path(args.dist).resolve()
    if not dist.is_file():
        print(f"нет {dist} — сначала npm run build", file=sys.stderr)
        return 2

    # Выбор фаз — до создания песочницы: неизвестное имя в --only не имеет права
    # стереть песочницу полного прогона.
    try:
        phases = select_phases(args.only) if args.only else PHASES
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    # resolve — защита от относительного --sandbox: --root уходит в бинарь как есть, и
    # относительный корень заставляет pi-env ставить симлинки с относительной целью —
    # они висячие (цель резолвится от каталога ссылки, а не от CWD прогона).
    sandbox = Path(args.sandbox).resolve()
    # Дефолтный путь cast'ов — от пути песочницы (та же схема, что у лока): прогоны
    # с разными --sandbox не затирают cast-файлы друг друга. Выводится из RESOLVED
    # песочницы — как лок; явный --cast не трогается.
    if args.cast is None:
        args.cast = cast_pattern_for(sandbox)
    (REPO / "demo" / "out").mkdir(parents=True, exist_ok=True)
    # Лок — ДО любых файловых операций прогона (rmtree фикстуры, setup фаз): второй
    # одновременный прогон обязан выйти сразу, а не стереть песочницу первого.
    # fd держим до конца процесса — flock живёт, пока жив дескриптор.
    # OSError на создании файла лока (путь внутри файла, нет прав) — не «занята»:
    # чистый выход с причиной вместо traceback.
    try:
        lock_fd = try_lock_run(sandbox)
    except OSError as exc:
        print(f"не удалось взять лок песочницы {sandbox}: {exc}", file=sys.stderr)
        return 2
    if lock_fd is None:
        print(f"песочница {sandbox} занята другим прогоном demo.ptycheck — дождитесь его "
              f"окончания или укажите свой --sandbox", file=sys.stderr)
        return 2
    if args.keep:
        sandbox.mkdir(parents=True, exist_ok=True)
        fx = {"root": sandbox / "root", "agent": sandbox / "agent",
              "env": sandbox / "root" / ENV_NAME, "home": sandbox / "home",
              "store": sandbox / "root" / ".store", "page_root": sandbox / "page",
              "pgsub_root": sandbox / "pgsub", "pgform_root": sandbox / "pgform",
              "pgform_agent": sandbox / "pgform-agent",
              "enable_root": sandbox / "enable-unreadable",
              "enable_agent": sandbox / "enable-unreadable-agent",
              "compose_root": sandbox / "compose",
              "compose_agent": sandbox / "compose-agent",
              "hangup": sandbox / HANGUP_DIR, "sigint": sandbox / SIGINT_DIR}
        make_sandbox_bin(fx)
        make_page_root(sandbox / "page")
        make_pgsub_root(sandbox / "pgsub")
        make_pgform_root(sandbox / "pgform")
        make_pgform_agent(sandbox / "pgform-agent")
        make_enable_root(sandbox / "enable-unreadable")
        make_enable_agent(sandbox / "enable-unreadable-agent")
        make_compose_root(sandbox / "compose")
        make_compose_agent(sandbox / "compose-agent")
    else:
        fx = make_fixture(sandbox)

    version = json.loads((REPO / "package.json").read_text(encoding="utf-8"))["version"]
    print(f"pi-env {version}, {dist}, кадр {args.cols}×{args.rows}, песочница {sandbox}")
    print(f"каталог агента прогона: {fx['agent']}")

    # «Живые» каталоги — подставные фикстуры, закреплённые на переменные:
    # на раннере живых каталогов нет, и пустой снимок делал бы проверку
    # «живые каталоги не тронуты» вакантной (см. `pinned_live_dirs`).
    with pinned_live_dirs():
        watched = live_dirs()
        print(f"живые каталоги под защитой: {', '.join(str(p) for p in watched) or 'нет'}")
        before = fingerprint(watched)

        checks: list[tuple[bool, str]] = []
        casts: list[Path] = []
        for name, label, needles in phases:
            skip = phase_skip_reason(name)
            if skip is not None:
                print(f"фаза «{label}» пропущена: {skip}", file=sys.stderr)
                continue
            apply_phase_setup(fx, name)
            cols, rows = phase_dims(name, args)
            if name in (HANGUP_DIR, SIGINT_DIR):
                # Фаза не гоняет бинарь: mutate под PTY + сигнал терминала (hangup —
                # закрытие master, sigint — \x03 в master). Потока кадра у фазы нет
                # (вывод после сигнала потоком не снимается), поэтому ни run_phase, ни
                # stream_checks — только проверки по файлам и наблюдениям.
                ctrlc = name == SIGINT_DIR
                start = len(checks)
                try:
                    mphase = run_mutate_phase(fx, args, ctrlc=ctrlc)
                except (TimeoutError, RuntimeError) as exc:
                    broken = Path(args.cast.replace("{phase}", f"{name}-failed"))
                    write_cast(getattr(exc, "chunks", []) or [], broken, width=cols, height=rows,
                               title=f"pi-env ptycheck — сорванный прогон ({name})")
                    expect(checks, False, f"{label}: прогон сорван — {exc}")
                    casts.append(broken)
                    break
                cast = Path(args.cast.replace("{phase}", name))
                write_cast(mphase.run.chunks, cast, width=cols, height=rows,
                           title=(f"pi-env ptycheck · {name} (Ctrl+C)" if ctrlc
                                  else f"pi-env ptycheck · {name} (закрытие master)"))
                casts.append(cast)
                if ctrlc:
                    sigint_checks(checks, mphase)
                else:
                    hangup_checks(checks, mphase)
                mutate_cleanup(mphase)
                tag(checks, start, label)
                continue
            setup = PHASE_SETUPS.get(name)
            try:
                text = run_phase(name, fx, dist, args)
            except (TimeoutError, RuntimeError) as exc:
                chunks = getattr(exc, "chunks", []) or []
                broken = Path(args.cast.replace("{phase}", f"{name}-failed"))
                write_cast(chunks, broken, width=cols, height=rows,
                           title=f"pi-env ptycheck — сорванный прогон ({name})")
                expect(checks, False, f"{label}: прогон сорван — {exc}")
                casts.append(broken)
                restore_registry_mode(fx, name)
                break
            restore_registry_mode(fx, name)
            casts.append(Path(args.cast.replace("{phase}", name)))
            start = len(checks)
            stream_checks(checks, text, cols, rows, needles,
                          min_cups=NARROW_MIN_CUPS if name == "narrow" else 20)
            if name == "on":
                tab_checks(checks, text)
                csi_checks(checks, text)
                caret_checks(checks, text)
                store_linked_checks(checks, fx)
            elif name == "repair":
                repair_checks(checks, fx)
            elif name == "registry-repair":
                # Setup фазы — висячая ссылка реестра при ЦЕЛЫХ связях (registry_repair_setup,
                # не PHASE_SETUPS): хук проверяет кадр ПОСЛЕ починки и диск (реестр — обычный
                # файл с дописанными объявлениями, связи целы, pi-команд нет).
                registry_repair_checks(checks, text, fx)
            elif name == "registry-loop":
                # Setup фазы — петля ссылок реестра (ELOOP) при ЦЕЛЫХ связях
                # (registry_loop_setup, не PHASE_SETUPS): хук проверяет кадр ПОСЛЕ починки
                # и диск (петля снята — реестр обычный файл с объявлениями, связи целы,
                # pi-команд нет; root-гард не нужен — ELOOP не зависит от прав).
                registry_loop_checks(checks, text, fx)
            elif name == "conflict":
                # Хук проверяет и кадр ДО нажатия S (метка «⚠ конфликт источников» видна,
                # чужой «не в хранилище» нет), и итог операции (объявления, реестр,
                # порядок и каталог команд).
                conflict_checks(checks, text, fx, read_pi_log(fx))
            elif name == "gap":
                # Зеркально: метка «⚠ не в хранилище» видна, чужого конфликта нет + итог
                # приведения (реестр, объявления не перезаписаны, порядок, каталог).
                gap_checks(checks, text, fx, read_pi_log(fx))
            elif name == "conflict-unreadable":
                # Права снял hook шага (chmod между нажатиями), а не setup: хук проверяет кадр
                # отказа И диск (объявления не переписаны, pi-команд в хранилище нет).
                conflict_unreadable_checks(checks, text, fx, read_pi_log(fx))
            elif name == "off":
                store_off_checks(checks, fx)
            elif name == "page":
                page_checks(checks, text)
                # Фаза «пагинация» гоняет и store-проверки «выключения»: фаза делит каталог
                # агента фикстуры, и они гарантируют, что прогон страницы её не тронул.
                store_off_checks(checks, fx)
            elif name == "narrow":
                narrow_layout_checks(checks, text)
            elif name == "pgsub":
                sub_page_checks(checks, text)
            elif name == "pgform":
                form_page_checks(checks, text)
            elif name == "cjk":
                # Хук фазы: кадр (обрезанный участок, отрицательные переполнения, границы
                # в обеих моделях клеток) и диск (Enter с невалидным именем не создал копию).
                cjk_checks(checks, text, fx, cols)
            elif name == "compose":
                # Хук фазы: кадр (строка, суб-экран, подтверждение, статус; негативное окно
                # agents/) и диск (`-`-запись снята, object-форма цела, симлинки целы,
                # pi-команд нет — журнал обнулён setup'ом фазы).
                compose_checks(checks, text, fx, read_pi_log(fx))
            elif name == "store-unreadable":
                store_unreadable_checks(checks, text, fx)
            elif name == "store-unreadable-ext":
                # Setup фазы — chmod 000 на каталоге хранилища, а не состояние файла реестра
                # (PHASE_SETUPS сюда не входит): хук проверяет кадр этого же состояния.
                store_unreadable_ext_checks(checks, text, fx)
            elif name == "enable-unreadable":
                # Setup фазы — свой корень песочницы с реестром без прав (PHASE_SETUPS сюда не
                # входит): хук проверяет статус guard'а и диск (включение состоялось, докачки нет).
                enable_unreadable_checks(checks, text, fx)
            elif name == "conflict-unparsable":
                # Setup фазы — trailing-comma реестр (PHASE_SETUPS сюда не входит): хук проверяет
                # статус отказа и диск (объявления и реестр целы, pi-команд нет; режима cleanup нет —
                # setup прав не снимал).
                conflict_unparsable_checks(checks, text, fx, read_pi_log(fx))
            elif name == "enable-unparsable":
                # Setup фазы — свой корень песочницы с неразбираемым реестром (PHASE_SETUPS сюда не
                # входит): хук проверяет статус guard'а и диск (включение состоялось, докачки нет).
                enable_unparsable_checks(checks, text, fx)
            else:
                # `setup` фазы реестра — она же состояние кадра (`apply_registry_state` ставит
                # файл, хук проверяет кадр этого же состояния)
                registry_frame_checks(checks, text, fx, setup, args.cols)
            tag(checks, start, label)

        debug_log_check(checks, fx)
        after = fingerprint(watched)
        expect(checks, before == after,
               "живые каталоги не тронуты"
               + ("" if before == after else
                  f": различия {[k for k in before if before[k] != after.get(k)]}"))

        failed = [label for ok, label in checks if not ok]
        for ok, label in checks:
            print(f"{'ok  ' if ok else 'FAIL'} {label}")
        print(f"проверок: {len(checks)}, падений: {len(failed)}")
        if failed:
            print("постмортем-касты: " + ", ".join(str(p) for p in casts), file=sys.stderr)
            return 1
        if args.only:
            # Порог непустоты защищает ПОЛНЫЙ прогон от сломанного аппарата проверок;
            # выбранный поднабор фаз — намеренное сокращение (мутационный прогон), а не
            # обвал хуков, поэтому порог здесь не применялся бы по делу.
            print("порог непустоты пропущен: --only выбрал не все фазы")
        elif too_few_checks(checks):
            print(f"порог непустоты: проверок {len(checks)} < {MIN_CHECKS} — хуки проверок "
                  "не добавились, зелёный результат лжив", file=sys.stderr)
            return 1
        print("песочница: " + str(sandbox))
        return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
