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
 */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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
    child = spawn(command, { shell: true, stdio: 'inherit', cwd: process.cwd() });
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

// Сигнал во время прогона: снять ребёнка, восстановить файл, уйти.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child?.kill(signal);
    restore();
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
  console.log(`mutate: ${file} восстановлен из копии ${backup}`);
}