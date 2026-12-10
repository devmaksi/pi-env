#!/usr/bin/env node
/**
 * Мутационная проверка непустоты тестов.
 *
 * Применяет точечную замену --old → --new в --file, запускает --run и
 * ВОЗВРАЩАЕТ из копии во временном каталоге — НИКОГДА git checkout:
 * дерево pi-env общее для параллельных сессий карточек, и `git checkout --`
 * стёр бы чужие незакоммиченные правки (урок памяти d7be1e8a/30779e2b).
 *
 * Перед восстановлением хеш файла сверяется с тем, что записала мутация (sha256): за время
 * --run параллельная сессия могла править тот же файл, и вслепую восстановиться нельзя —
 * файл остаётся как есть, предупреждение с путём копии уходит в stderr, копия сохраняется
 * на диске (код выхода — вердикт, конфликт его не меняет; см. restore()).
 * Сразу за предупреждением в stderr печатается ДИФФ копии и файла на диске
 * (`git diff --no-index`, направление копия → файл; обрезка по строкам и символам —
 * не залить терминал): без сравнения содержимого «чьей правка свежее и как объединить»
 * не решается; файл удалён — диффается нечего, предупреждение уже сказало про удаление.
 *
 * Вызов:
 *   npm run mutate -- --file src/store.ts --old "<точный блок>" \
 *     --new "<блок-мутация>" --run "npm test -- test/store.test.ts"
 *
 * --expect fail (по умолчанию): мутация «убита», если тест упал (код ≠ 0).
 * --expect pass: обратный случай — мутация безвредна, тест должен пройти.
 * Сбой запуска --run — НЕ «убита» мутация: код 127 от shell (команда не найдена) или
 * код 126 (команда найдена, но не исполняема — например, скрипт без флага +x;
 * эвристика: тест, вышедший сам с 127/126, неотличим, и ошибка эвристики направлена
 * в безопасную сторону — гейт блокируется) и ошибка spawn (процесс не запустился,
 * child.on('error')) дают отдельный вердикт «тесты не запускались» и код выхода 2:
 * иначе гейт по коду выхода видел бы успех, хотя тесты не запускались вовсе (тот же
 * класс ложного успеха, что починила вердикт-карточка, только в другую сторону).
 * Вердикт вычисляет чистая функция verdictOf вынесенного модуля
 * scripts/mutate-verdict.mjs (ветка spawn-ошибки практически недостижима фикстурой —
 * покрыта синтетикой test/mutate-verdict.test.ts, по образцу mutate-kill.mjs).
 * Код выхода скрипта — ВЕРДИКТ: 0 — ожидание подтверждено (гейт по коду выхода
 * принимает убитую мутацию за успех), 1 — ожидание НЕ подтверждено (выжившая мутация —
 * провал проверки непустоты), 2 — ошибка скрипта (аргументы, --old найден не
 * ровно один раз, файл не читается) ИЛИ сбой запуска --run (проверка не состоялась),
 * 130 — сигнал. Прежний проброс кода --run давал при
 * --expect fail выжившей мутации код 0 — гейт по коду выхода принимал её за успех (ложный
 * успех; ловушка встречена на практике в ревью eb8c0631). Код теста не потерян: он в
 * вердикт-строке («тест упал, код N»).
 *
 * После восстановления src dist пересобирается (`npm run build` в корне проекта):
 * если --run включает сборку (например `npm run build && python3 -m demo.ptycheck`),
 * она компилирует МУТИРОВАННЫЙ src в dist, и без пересборки dist остаётся от мутации —
 * следующий обычный PTY-прогон по устаревшему бинарю падает ЛОЖНО (дефект не виден
 * в git и в js-тестах: они ходят по src через tsx). Пересборка условна: только если
 * проект мутируемого файла (ближайший package.json со скриптом build вверх по дереву)
 * имеет dist на конец прогона — существовавший до мутации ИЛИ появившийся во время
 * --run (сборка в --run создаёт dist именно из мутированного src, в том числе на чистом
 * дереве); фикстуры во временных каталогах её не получают. Провал пересборки код выхода
 * не меняет — предупреждение в stderr. У пересборки есть таймаут
 * (`PI_ENV_MUTATE_REBUILD_TIMEOUT_MS`, по умолчанию 30 с), а текст предупреждения
 * называет причину (таймаут, сбой запуска, код/сигнал сборки).
 *
 * Пересборка асинхронная (spawn, `detached: true`) и при таймауте снимает ГРУППУ
 * сборки `kill(-pid)`: SIGTERM группе, через `REBUILD_KILL_GRACE_MS` — SIGKILL группе.
 * Ядро группового kill и жёсткий горизонт фазы снятя — в `scripts/mutate-kill.mjs`
 * (импортируемый модуль с инжектом {kill, groupAlive, setTimer, clearTimer, now}:
 * ветки, недостижимые фикстурой дочернего процесса, покрыты синтетикой
 * `test/mutate-kill.test.ts`).
 * Прямой kill снимал только npm, а потомки сборки (npm → sh → tsc/node) переживали
 * его сиротами: минута-две CPU и допись dist уже после выхода инструмента
 * (проба: `spawnSync` с таймаутом вернулся за 302 мс, фоновый `sleep` того же sh жил;
 * а член дерева с SIG_IGN на SIGTERM не снят и прямким kill — spawnSync ждал его
 * все 4 с вместо таймаута в 300 мс). Сигнальный handler поэтому больше не выходит
 * сам: он снимает группу --run, восстанавливает файл и уходит кодом 130 ПОСЛЕ
 * пересборки, иначе сиротская сборка дописала бы dist после выхода. Ожидание
 * ограничено таймаутом пересборки; `INTERRUPT_GRACE_MS` — страховка от --run,
 * который не снят SIGTERM'ом, и она заводится ТОЛЬКО пока --run в полёте: сигнал,
 * пришедший во время пересборки, не имеет права её оборвать (finally снимает таймер
 * до `await rebuildDist()`, и заведённый в этой фазе он выстрелил бы посреди сборки —
 * сиротская допись dist, неполный dist без предупреждения, неправда про --run).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createExitHorizon, killBuildTree } from './mutate-kill.mjs';
import { verdictOf } from './mutate-verdict.mjs';

const USAGE = 'использование: node scripts/mutate.mjs --file <файл> --old "<блок>" --new "<мутация>" --run "<команда>" [--expect fail|pass]';

// Мёртвый терминал не имеет права менять код выхода. При закрытии терминала (hangup)
// запись в PTY даёт EIO, а необработанный 'error' потока роняет процесс кодом 1 — и
// это ловит PTY-фаза hangup: раньше выход уходил из handler'а синхронно, и отложенная
// ошибка не успевала выстрелить, теперь же поток жив до конца пересборки. Вывод в
// мёртвый терминал молча пропускается: код выхода — продукт инструмента, а не эхо.
// Граница той же сцены закрыта: при непригодном собственном stdout (терминал мёртв —
// EIO, pipe без читателя — EPIPE) пересборка dist запускается со stdio: ignore —
// терминал сборке не нужен, dist нужен. npm/tsc, унаследовавшие мёртвый tty, писали
// в него и выходили с кодом 1 — dist оставался от мутированной сборки, а предупреждение
// лишь констатировало. Детект — синхронная пустая запись-зонд (stdoutUnwritable):
// событие 'error' потока асинхронно и прилетает уже после spawn пересборки.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', () => {});
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith('--') || i + 1 >= argv.length) fail(`ожидался аргумент ${key} <значение>\n${USAGE}`);
    const name = key.slice(2);
    if (name in args) fail(`дублирующийся аргумент ${key}`);
    args[name] = argv[i + 1];
    i++;
  }
  return args;
}

/**
 * Завершить инструмент с кодом 2. `@returns {never}` — не украшение: process.exit
 * не возвращается, и без этого хинта анализ присваивания (TS2454) не видит, что
 * ветка catch с fail() не может завершиться, и считает значения за try/catch
 * «возможно не присвоены» (гейт tsconfig.scripts.json).
 * @returns {never}
 */
function fail(message) {
  console.error(`mutate: ${message}`);
  process.exit(2);
}

function countOccurrences(content, needle) {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = content.indexOf(needle, from);
    if (at === -1) return count;
    count++;
    from = at + needle.length;
  }
}

function runCommand(command) {
  return new Promise((resolvePromise) => {
    // Внешняя переменная `child` (не локальная): сигнальный handler убивает именно её.
    // detached: true — на POSIX ребёнок становится лидером СВОЕЙ группы процессов
    // (pgid = pid), поэтому внуки команды (npm → node в реальном `--run`) живут в той же
    // группе, и handler снимает её kill(-pid), а не только sh: child.kill(signal) убивал
    // прямой ребёнок, а внуки переживали сигнал и работали до конца.
    child = spawn(command, { shell: true, stdio: 'inherit', cwd: process.cwd(), detached: true });
    // --run в полёте: по этому признаку handler решает, снимать ли группу и заводить ли
    // страховку. Снимается в обеих ветках разрешения промиса — после них pid ребёнка пожат
    // Node, и kill(-pid) означал бы сигнал группе с переиспользованным pid (чужой).
    runPending = true;
    child.on('exit', (code, signal) => {
      runPending = false;
      resolvePromise({ code, signal });
    });
    child.on('error', (err) => {
      runPending = false;
      console.error(`mutate: не удалось запустить команду: ${err.message}`);
      // Процесс НЕ запустился: это не результат теста, а сбой запуска — вердикт
      // «тесты не запускались» (verdictOf). Прежний resolve с code 2 попадал в формулу
      // `killed = code !== 0` как «тест упал»: при --expect fail мутация считалась
      // «убита», инструмент выходил с 0 — гейт видел успех, хотя тестов не было.
      resolvePromise({ code: null, signal: null, launchError: err.message });
    });
  });
}

const args = parseArgs(process.argv.slice(2));
const file = args.file;
const oldText = args.old;
const newText = args.new;
const run = args.run;
const expect = args.expect ?? 'fail';

if (file === undefined || oldText === undefined || newText === undefined || run === undefined) fail(USAGE);
if (oldText === '') fail('--old не может быть пустым');
if (expect !== 'fail' && expect !== 'pass') fail(`--expect должен быть fail или pass, получен «${expect}»`);

const filePath = resolve(file);
/** @type {string} */
let content;
try {
  content = readFileSync(filePath, 'utf8');
} catch {
  fail(`не читается файл ${file}`);
}

/** Ближайший вверх package.json со скриптом build — корень проекта мутации. */
function findProjectRoot(startDir) {
  let dir = startDir;
  for (;;) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      if (pkg && pkg.scripts && typeof pkg.scripts.build === 'string') return dir;
    } catch {
      // нет файла или он не разбирается — поднимаемся выше
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const projectRoot = findProjectRoot(dirname(filePath));

// Таймаут пересборки: переопределение нужно медленным машинам и закреплению ветки в тестах.
const rebuildTimeoutRaw = Number(process.env.PI_ENV_MUTATE_REBUILD_TIMEOUT_MS);
const REBUILD_TIMEOUT_MS = rebuildTimeoutRaw > 0 ? rebuildTimeoutRaw : 30000;
// Сколько ждать дерево сборки после SIGTERM перед SIGKILL: член дерева может нести
// SIG_IGN на SIGTERM (игнор наследуется через exec), а сирота дописывает dist после
// выхода инструмента. Механика группового kill с опросом живости — в
// scripts/mutate-kill.mjs (чистое ядро с инжектом часов/таймеров/сигналов).
const REBUILD_KILL_GRACE_MS = 1000;
// Горизонт ожидания ВЫХОДА сборки после SIGKILL группе. Член, переживший SIGKILL,
// — непрерываемый сон (NFS/FUSE, ошибка ввода-вывода): SIGKILL его не берёт, и
// держать инструмент вечно он не имеет права. Тихий выход в такой ветке был бы
// неправдой — dist остаётся от мутированной сборки, поэтому причина уходит в предупреждение.
const REBUILD_EXIT_GRACE_MS = 2000;
// Сколько ждать, что SIGTERM снял --run, прежде чем снять его дерево SIGKILL'ом и уйти:
// страховка от зависшего Ctrl+C — handler больше не выходит посреди пересборки.
const INTERRUPT_GRACE_MS = 2000;

/**
 * Собственный stdout не пишется: терминал мёртв (запись даёт EIO) или pipe без
 * читателя (EPIPE). Зонд — ПУСТАЯ запись через fs.writeSync: синхронный syscall,
 * не замусоривает вывод и не зависит от буферизации потока; эмпирика (прогон под
 * PTY): пустая запись на мёртвом PTY и на pipe без читателя бросает синхронно,
 * а событие 'error' потока асинхронно — для решения ДО spawn годится только зонд.
 * Любая ошибка записи — «не пишется»: EBADF/ENXIO делают fd непригодным для
 * наследования так же, как EIO/EPIPE.
 */
function stdoutUnwritable() {
  try {
    writeSync(1, '');
    return false;
  } catch {
    return true;
  }
}

function rebuildDist() {
  if (projectRoot === null) return;
  const distPath = join(projectRoot, 'dist');
  // Пересобираем, только если dist существует на конец прогона: до мутации или появился
  // во время --run (сборка в --run компилирует МУТИРОВАННЫЙ src в dist — на чистом дереве
  // dist появляется именно тогда). --run снял dist — отсутствие не устаревшая сборка,
  // пересобирать нечего.
  if (!existsSync(distPath)) return;
  console.log('mutate: пересборка dist из восстановленного src...');
  // Мёртвый терминал сборке не нужен, dist нужен: при непригодном собственном stdout
  // сборка идёт со stdio: ignore — иначе npm/tsc наследуют мёртвый tty, пишут в него
  // и выходят с кодом 1, а dist остаётся от мутированной сборки.
  // npm запускается напрямую, БЕЗ shell:true: прямой ребёнок — сам npm, поэтому группа
  // (detached) — сама сборка, а не промежуточный слой sh вокруг неё, и при отсутствии
  // npm событие 'error' несёт ENOENT, а не код 127 от shell (находка 3 ревью 997344e).
  const build = spawn('npm', ['run', 'build'], {
    stdio: stdoutUnwritable() ? 'ignore' : 'inherit',
    cwd: projectRoot,
    detached: true,
  });
  let timedOut = false;
  let settled = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killBuildTree(build, REBUILD_KILL_GRACE_MS);
  }, REBUILD_TIMEOUT_MS);
  // JSDoc-хинт обязателен: без него resolvePromise в TS2810 требует аргумент,
  // а finish() разрешает промис без значения (гейт tsconfig.scripts.json).
  return /** @type {Promise<void>} */ (new Promise((resolvePromise) => {
    const finish = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Горизонт снимается выходом сборки: иначе каждый прогон с таймаутом висел бы
      // ещё REBUILD_EXIT_GRACE_MS впустую — инструмент обязан выйти, как только сборка вышла.
      horizon.clear();
      if (reason !== null) {
        console.error(`mutate: ВНИМАНИЕ: пересборка dist не удалась (${reason}) — dist может содержать мутированную сборку`);
      }
      resolvePromise();
    };
    // Жёсткий горизонт фазы снятя (ядро — scripts/mutate-kill.mjs): выход сборки ждём не
    // дольше таймаута + grace эскалации + горизонта. Дедлайн у него АБСОЛЮТНЫЙ от старта
    // сборки, поэтому заводится он здесь же, в области видимости finish, а не из колбэка
    // таймаута: вложенный колбэк не видит finish, объявленного ниже в этом экзекьюторе, и
    // при выстреле давал ReferenceError (ревью 8e0645d, находка 1). Снимает его finish
    // (выход сборки), поэтому стреляет он ровно там, где фаза снятя не закончилась: член
    // группы пережил SIGKILL (непрерываемый сон — NFS/FUSE). Сигнальная страховка в этой
    // фазе уже не заводится (она только пока --run в полёте), поэтому горизонт —
    // единственная гарантия, что инструмент выйдет. Выстрел печатает честную причину и
    // снимает handle сборки через build.unref() — обоснование в модуле.
    const horizon = createExitHorizon({
      build,
      horizonMs: REBUILD_TIMEOUT_MS + REBUILD_KILL_GRACE_MS + REBUILD_EXIT_GRACE_MS,
      reason: `после SIGKILL группе выхода сборки не дождались за ${REBUILD_EXIT_GRACE_MS} мс`,
      onExpire: finish,
    });
    build.on('exit', (code, signal) => {
      // Причина честная: таймаут — таймаут (иначе «код SIGTERM» вводил бы в заблуждение),
      // остальное — код или сигнал сборки. «код null» не остаётся ни одной из веток.
      if (timedOut) finish(`превышен таймаут ${REBUILD_TIMEOUT_MS} мс`);
      else if (code !== 0) finish(code === null ? `сигнал ${signal ?? '?'}` : `код ${code}`);
      else finish(null);
    });
    build.on('error', (/** @type {{ code?: string; message: string }} */ err) => {
      finish(err.code === 'ETIMEDOUT' ? `превышен таймаут ${REBUILD_TIMEOUT_MS} мс` : err.message);
    });
  }));
}

const hits = countOccurrences(content, oldText);
if (hits !== 1) fail(`--old найден ${hits} раз(а), нужен ровно один — замена не применена, файл не тронут`);

// Копия во временный каталог — единственный источник восстановления.
const backupDir = mkdtempSync(join(tmpdir(), 'pi-env-mutate-'));
const backup = join(backupDir, 'file.orig');
copyFileSync(filePath, backup);

let child;
/** sha256 (hex) того, что записала мутация: restore() сверяет с ним файл перед перезаписью; null — мутация ещё не применена. */
/** @type {string | null} */
let mutatedHash = null;
/** Результат вызова restore() (кэш: handler и finally вызывают его по разу, оба получают одно и то же). */
/** @type {'restored' | 'conflict' | null} */
let restoreResult = null;
/** Сигнал во время прогона: { signal } — выход отложен до конца пересборки. */
let interrupted = null;
let forceExit = null;
/** --run в полёте (см. runCommand): признак «группа ребёнка ещё есть и её что-то ждёт». */
let runPending = false;
/**
 * Восстановить файл из копии. 'restored' — восстановлен; 'conflict' — файл изменился во
 * время прогона, НЕ тронут, копия сохранена на диске (путь — в предупреждении).
 *
 * Перед перезаписью хеш текущего файла сверяется с хешем того, что записала мутация:
 * дерево pi-env общее для параллельных сессий (потому здесь НИКОГДА git checkout --), и
 * прогон по одному файлу не имеет права молча затирать чужую правку этого же файла,
 * сделанную за время --run — восстановилась бы копия на момент старта (наблюдалось вживую:
 * во время ревью 70529f6 параллельная сессия правила этот же scripts/mutate.mjs).
 * Расхождение (или файл не читается: удалён/недоступен — доказать, что файл наш, нельзя)
 * — вслепую восстановиться нельзя: файл оставлен как есть (в нём может остаться мутация),
 * предупреждение с путём копии — в stderr, копия НЕ удаляется. Код выхода не меняется
 * (его даёт вердикт из результата --run — конфликт его не отменяет), предупреждение — не
 * молчание. Сразу за предупреждением печатается
 * дифф копии и файла на диске (printConflictDiff): без сравнения содержимого
 * «чьей правка свежее и как объединить» не решается.
 */
/**
 * Потолки обрезки диффа ветки конфликта restore(): показать разницу, а не залить
 * терминал — строка заголовка git и контекст в обрезку не входят как отдельный класс.
 */
const DIFF_MAX_LINES = 40;
const DIFF_MAX_LINE_CHARS = 200;

/**
 * Напечатать в stderr дифф копии (оригинал на момент мутации) и файла, который сейчас
 * на диске: `git diff --no-index` — путь от «конфликт» до решения становится одной
 * командой. Направление: копия → файл (`-` строки оригинала, `+` одновременная правка).
 * Обрезка: DIFF_MAX_LINES строк (включая заголовки git) и DIFF_MAX_LINE_CHARS символов
 * строки; при обрезке — маркер и команда полного диффа.
 *
 * current === null (файл удалён во время прогона) — диффовать не с чем: предупреждение
 * уже сказало, что файла нет. Сбой получения диффа (git недоступен, иной код) —
 * честное сообщение с командой ручного сравнения; вердикт конфликта и код выхода
 * не меняются.
 *
 * @param {Buffer | null} current - содержимое файла на диске (null — файл пропал)
 * @returns {void}
 */
function printConflictDiff(current) {
  if (current === null) return;
  let git = null;
  try {
    git = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--', backup, filePath], { encoding: 'utf8' });
  } catch {
    git = null;
  }
  // status 1 — «различия найдены» (наш случай), 0 — Identical (недостижим: хеши
  // разошлись); error (например, нет git в PATH) или иной код — дифф не получен.
  if (git === null || git.error != null || (git.status !== 0 && git.status !== 1)) {
    console.error(`mutate: дифф получить не удалось — сравните вручную: git diff --no-index ${backup} ${filePath}`);
    return;
  }
  const lines = (git.stdout ?? '').split('\n');
  if (lines[lines.length - 1] === '') lines.pop(); // остаток split'а строкой не является
  for (const line of lines.slice(0, DIFF_MAX_LINES)) {
    console.error(line.length > DIFF_MAX_LINE_CHARS ? `${line.slice(0, DIFF_MAX_LINE_CHARS)}…` : line);
  }
  if (lines.length > DIFF_MAX_LINES) {
    console.error(`… дифф обрезан: показаны первые ${DIFF_MAX_LINES} из ${lines.length} строк — полный: git diff --no-index ${backup} ${filePath}`);
  }
}
function restore() {
  if (restoreResult !== null) return restoreResult;
  if (mutatedHash === null) {
    // Мутация ещё не применена (сигнал до записи): файл — оригинал, восстанавливать нечего.
    rmSync(backupDir, { recursive: true, force: true });
    restoreResult = 'restored';
    return restoreResult;
  }
  let current = null;
  try {
    current = readFileSync(filePath);
  } catch {
    current = null;
  }
  if (current === null || createHash('sha256').update(current).digest('hex') !== mutatedHash) {
    console.error(`mutate: ВНИМАНИЕ: файл ${file} не совпадает с записанной мутацией (изменён или пропал во время прогона) — вслепую восстановиться нельзя; копия оригинала сохранена: ${backup}`);
    printConflictDiff(current);
    restoreResult = 'conflict';
    return restoreResult;
  }
  copyFileSync(backup, filePath);
  rmSync(backupDir, { recursive: true, force: true });
  restoreResult = 'restored';
  return restoreResult;
}

/**
 * Снять команду целиком: сигналом по ГРУППЕ процессов ребёнка (внуки переживают kill
 * прямого sh). Группа ребёнка = child.pid — при detached: true ребёнок ВСЕГДА лидер
 * своей новой группы, и члены этой группы — команда --run и её потомки.
 * Проверки «своя ли это группа» нет: process.getpgrp в Node не существует (прежний
 * check с ним был мёртвым кодом и никогда не исполнялся), а чтобы группа ребёнка
 * совпала с собственной группой mutate'а, ядру пришлось бы переиспользовать pid
 * умершего лидера группы mutate'а под ребёнка — mutate жив, выдача pid последовательная,
 * случай практически недостижим. Отказ kill(-pid) (ESRCH — группы уже нет,
 * платформа без групп) — откат на прямой kill ребёнка.
 */
function killRunGroup(signal) {
  const c = child;
  // Только пока --run в полёте: после его выхода pid пожат Node, и kill(-pid) по группе
  // с этим pgid мог бы достаться чужому процессу, переиспользовавшему pid. Сигнал по
  // мёртвой команде не нужен никому — включая отложенную страховку handler'а.
  if (!runPending || !c || c.pid === undefined) return;
  try {
    process.kill(-c.pid, signal);
    return;
  } catch {
    // ESRCH (группы уже нет) или платформа без групп — падаем на прямой kill.
  }
  try {
    c.kill(signal);
  } catch {
    // Ребёнок уже мёртв — signal некому доставить.
  }
}

// Сигнал во время прогона (SIGHUP — закрытие терминала: при detached дерево --run живёт
// в своей сессии и fg-сигнал группы не получает — осталось бы сиротой, handler обязан
// ловить и его): снять группу команды и восстановить файл. Выход ОТЛОЖЕН: процесс уходит
// кодом 130 после пересборки в finally, иначе сиротская сборка дописала бы dist уже после
// выхода инструмента. Повторный сигнал игнорируется — пересборка уже идёт или дойдёт, и
// её ожидание ограничено таймаутом.
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (interrupted !== null) return;
    interrupted = { signal };
    killRunGroup(signal);
    const restored = restore();
    console.error(
      `\nmutate: получен ${signal}` +
      (restored === 'restored'
        ? ', файл восстановлен из копии'
        : ' — файл не восстановлен, см. предупреждение выше'),
    );
    // Страховка от --run, который не снят SIGTERM'ом: без неё ожидание его выхода
    // висело бы вечность. Ведётся ТОЛЬКО пока --run в полёте: сигнал, пришедший во время
    // ПЕРЕСБОРКИ, не имеет права её оборвать — finally снимает таймер до await
    // rebuildDist(), и заведённый в этой фазе он выстрелил бы посреди сборки (сиротская
    // допись dist после выхода, неполный dist без предупреждения, да и сообщение про
    // --run было бы неправдой: --run завершился давно). Ожидание сборки ограничено своим
    // таймаутом, так что вечности здесь нет и без страховки.
    if (runPending) {
      forceExit = setTimeout(() => {
        killRunGroup('SIGKILL');
        console.error(`mutate: --run не снят SIGTERM'ом за ${INTERRUPT_GRACE_MS} мс — дерево снято SIGKILL`);
        process.exit(130);
      }, INTERRUPT_GRACE_MS);
    }
  });
}

let exitCode;
try {
  // Replacement-функция: `$` в --new не интерпретируется как паттерн замены.
  const mutated = content.replace(oldText, () => newText);
  // Хеш того, что записали: restore() сверяет с ним файл перед перезаписью (общее дерево —
  // чужую правку за время --run молча затирать нельзя).
  mutatedHash = createHash('sha256').update(mutated, 'utf8').digest('hex');
  writeFileSync(filePath, mutated, 'utf8');
  console.log(`mutate: мутация применена к ${file} (замена на ${newText.length} симв.)`);
  const result = await runCommand(run);
  if (interrupted === null) {
    // Вердикт — в чистом ядре verdictOf (scripts/mutate-verdict.mjs): сбой запуска
    // (ошибка spawn или код 127 от shell) — НЕ «убита» мутация, а отдельный вердикт
    // «тесты не запускались» (код выхода 2): гейт по коду выхода не имеет права
    // видеть успех, хотя тесты не запускались вовсе. Граница эвристики 127 —
    // в шапке модуля и в AGENTS.md.
    const verdict = verdictOf(result, expect);
    console.log(verdict.line);
    exitCode = verdict.code;
  }
} finally {
  if (forceExit !== null) {
    clearTimeout(forceExit);
    forceExit = null;
  }
  const restored = restore();
  await rebuildDist();
  if (restored === 'restored') {
    console.log(`mutate: ${file} восстановлен из копии ${backup}`);
  }
}
// Сигнал важнее кода теста: и во время прогона, и во время пересборки выход — 130.
process.exitCode = interrupted !== null ? 130 : (exitCode ?? 0);