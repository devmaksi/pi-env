#!/usr/bin/env node
/**
 * Мутационная проверка непустоты тестов.
 *
 * Применяет точечную замену --old → --new в --file, запускает --run и
 * ВОЗВРАЩАЕТ из копии во временном каталоге — НИКОГДА git checkout:
 * дерево pi-env общее для параллельных сессий карточек, и `git checkout --`
 * стёр бы чужие незакоммиченные правки (урок памяти d7be1e8a/30779e2b).
 *
 * Вызов:
 *   npm run mutate -- --file src/store.ts --old "<точный блок>" \
 *     --new "<блок-мутация>" --run "npm test -- test/store.test.ts"
 *
 * --expect fail (по умолчанию): мутация «убита», если тест упал (код ≠ 0).
 * --expect pass: обратный случай — мутация безвредна, тест должен пройти.
 * Код выхода скрипта = код команды --run (проброс); 2 — ошибка самого скрипта
 * (аргументы, --old найден не ровно один раз, файл не читается).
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
 * (`PI_ENV_MUTATE_REBUILD_TIMEOUT_MS`, по умолчанию 30 с): finally и сигнальный handler
 * блокируют цикл на время пересборки, и после Ctrl+C процесс обязан выйти быстро —
 * таймаут ограничивает это ожидание, а текст предупреждения называет причину (таймаут,
 * сбой запуска, код/сигнал сборки).
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const USAGE = 'использование: node scripts/mutate.mjs --file <файл> --old "<блок>" --new "<мутация>" --run "<команда>" [--expect fail|pass]';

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
    child.on('exit', (code, signal) => resolvePromise({ code, signal }));
    child.on('error', (err) => {
      console.error(`mutate: не удалось запустить команду: ${err.message}`);
      resolvePromise({ code: 2, signal: null });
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

function rebuildDist() {
  if (projectRoot === null) return;
  const distPath = join(projectRoot, 'dist');
  // Пересобираем, только если dist существует на конец прогона: до мутации или появился
  // во время --run (сборка в --run компилирует МУТИРОВАННЫЙ src в dist — на чистом дереве
  // dist появляется именно тогда). --run снял dist — отсутствие не устаревшая сборка,
  // пересобирать нечего.
  if (!existsSync(distPath)) return;
  console.log('mutate: пересборка dist из восстановленного src...');
  // npm запускается напрямую, БЕЗ shell:true: kill по таймауту достаётся САМОМУ npm —
  // прямой ребёнок и есть npm, SIGTERM снимает его сразу. При shell:true прямым ребёнком
  // является промежуточный слой sh, kill достаётся только ему, а npm переживает таймаут
  // сиротой и висит дальше (эмпирика: shell:true + висящий fake npm + timeout 300 —
  // spawnSync вернулся ~300 мс, но процесс npm ЖИВ сиротой; прямой запуск — npm мёртв).
  // Плюс: при отсутствии npm spawnSync возвращает r.error (ENOENT) вместо кода 127 от
  // shell (находка 3 ревью 997344e).
  // Граница: таймаут убивает только прямого ребёнка — потомки сборки (npm run build →
  // sh → tsc/node) переживают kill сиротами и продолжают работать после выхода mutate
  // (эмпирика: sleep-внук убитого родителя жив). Это свойство kill без группы процессов:
  // путь --run снимает группу (detached + kill(-pid)), а синхронному spawnSync пересборки
  // не за что зацепиться между таймаутом и возвратом. restore() выполняется ДО rebuildDist,
  // поэтому сиротский tsc компилирует уже восстановленный src — результат верный, но dist
  // может быть дописан асинхронно уже после выхода mutate.
  const r = spawnSync('npm', ['run', 'build'], {
    stdio: 'inherit',
    cwd: projectRoot,
    timeout: REBUILD_TIMEOUT_MS,
  });
  if (r.status !== 0) {
    // Причина честная: таймаут — таймаут (иначе «код SIGTERM» вводил бы в заблуждение),
    // сбой запуска (r.error: отсутствие npm — ENOENT) — текст ошибки,
    // остальное — код/сигнал сборки. «код null» не остаётся ни одной из веток.
    const reason = r.error
      ? (r.error.code === 'ETIMEDOUT' ? `превышен таймаут ${REBUILD_TIMEOUT_MS} мс` : r.error.message)
      : `код ${r.status ?? r.signal ?? '?'}`;
    console.error(`mutate: ВНИМАНИЕ: пересборка dist не удалась (${reason}) — dist может содержать мутированную сборку`);
  }
}

const hits = countOccurrences(content, oldText);
if (hits !== 1) fail(`--old найден ${hits} раз(а), нужен ровно один — замена не применена, файл не тронут`);

// Копия во временный каталог — единственный источник восстановления.
const backupDir = mkdtempSync(join(tmpdir(), 'pi-env-mutate-'));
const backup = join(backupDir, 'file.orig');
copyFileSync(filePath, backup);

let child;
let restoreDone = false;
function restore() {
  if (restoreDone) return;
  restoreDone = true;
  copyFileSync(backup, filePath);
  rmSync(backupDir, { recursive: true, force: true });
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
  if (!c || c.pid === undefined) return;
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
// ловить и его): снять группу команды, восстановить файл, уйти.
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    killRunGroup(signal);
    restore();
    rebuildDist();
    console.error(`\nmutate: получен ${signal}, файл восстановлен из копии`);
    process.exit(130);
  });
}

try {
  // Replacement-функция: `$` в --new не интерпретируется как паттерн замены.
  writeFileSync(filePath, content.replace(oldText, () => newText), 'utf8');
  console.log(`mutate: мутация применена к ${file} (замена на ${newText.length} симв.)`);
  const result = await runCommand(run);
  const killed = result.code !== 0;
  const ok = expect === 'fail' ? killed : !killed;
  console.log(
    `мутация ${killed ? 'убита' : 'выжила'} (тест ${killed ? `упал, код ${result.code}` : result.signal ? `убит сигналом ${result.signal}` : 'прошёл, код 0'}; ожидание: ${expect}) — ${ok ? 'ожидание подтверждено' : 'ожидание НЕ подтверждено'}`,
  );
  process.exitCode = result.code ?? (result.signal ? 1 : 0);
} finally {
  restore();
  rebuildDist();
  console.log(`mutate: ${file} восстановлен из копии ${backup}`);
}