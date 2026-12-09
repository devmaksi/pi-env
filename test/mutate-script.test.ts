/**
 * Юнит-тесты scripts/mutate.mjs: ветки, которые раньше проверялись только ручными прогонами.
 * Скрипт запускается как дочерний процесс (process.execPath + абсолютный путь), фикстура —
 * временный файл в tmpdir, --run — короткие команды вида `node -e "process.exit(1)"`.
 * Покрываются: ошибки аргументов (выход 2, файл не тронут), восстановление из копии байт
 * в байт после успешного и упавшего --run, проброс кода выхода, --expect pass, однократность
 * замены и неинтерпретация `$` в --new.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../scripts/mutate.mjs', import.meta.url));

interface MutateResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runMutate(args: string[]): MutateResult {
  const r = spawnSync(process.execPath, [scriptPath, ...args], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** Фикстура: временный каталог с файлом, `OLD` встречается в нём ровно один раз. */
function fixture(t: { after: (fn: () => void) => void }): { dir: string; file: string; original: string } {
  const dir = mkdtempSync(join(tmpdir(), 'pi-env-mutate-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'fixture.txt');
  const original = 'line one\nconst X = 1;\nline three\n';
  writeFileSync(file, original, 'utf8');
  return { dir, file, original };
}

const read = (file: string): string => readFileSync(file, 'utf8');

// --- Ветки ошибок аргументов: выход 2, файл не тронут -----------------------------------

test('mutate: --old не найден — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', 'NO SUCH BLOCK', '--new', 'y', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /найден 0 раз/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --old найден дважды — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  writeFileSync(fx.file, 'a\nconst X = 1;\nb\nconst X = 1;\n', 'utf8');
  const r = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'y', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /найден 2 раз/);
  assert.match(read(fx.file), /const X = 1;\nb\nconst X = 1;/); // обе копии на месте
});

test('mutate: пустой --old — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', '', '--new', 'y', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--old не может быть пустым/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: невалидный --expect — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'y', '--run', 'true', '--expect', 'maybe']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--expect должен быть fail или pass/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: недостающий аргумент и дубль аргумента — выход 2', (t) => {
  const fx = fixture(t);
  const noRun = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'y']);
  assert.equal(noRun.code, 2);
  assert.match(noRun.stderr, /использование:/);
  const dangling = runMutate(['--file', fx.file, '--old']);
  assert.equal(dangling.code, 2);
  assert.match(dangling.stderr, /ожидался аргумент --old/);
  const dup = runMutate(['--file', fx.file, '--file', fx.file, '--old', 'const X = 1;', '--new', 'y', '--run', 'true']);
  assert.equal(dup.code, 2);
  assert.match(dup.stderr, /дублирующийся аргумент --file/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: нечитаемый файл — выход 2', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', join(fx.dir, 'no-such-file.txt'), '--old', 'a', '--new', 'b', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /не читается файл/);
});

// --- Основной путь: замена, --run, восстановление байт в байт ----------------------------

test('mutate: --run упал (ожидание fail) — «убита», код проброшен, файл восстановлен байт в байт', (t) => {
  const fx = fixture(t);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `${process.execPath} -e "process.exit(1)"`,
  ]);
  assert.equal(r.code, 1); // проброс кода --run
  assert.match(r.stdout, /мутация применена/);
  assert.match(r.stdout, /убита/);
  assert.match(r.stdout, /ожидание подтверждено/);
  assert.match(r.stdout, /восстановлен из копии/);
  assert.equal(read(fx.file), fx.original); // байт в байт
});

test('mutate: --run прошёл, но ожидание fail — «выжила», «ожидание НЕ подтверждено», файл восстановлен', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /выжила/);
  assert.match(r.stdout, /ожидание НЕ подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --expect pass — безвредная мутация, «ожидание подтверждено», код 0, файл восстановлен', (t) => {
  const fx = fixture(t);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', 'true', '--expect', 'pass',
  ]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /выжила/);
  assert.match(r.stdout, /ожидание подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --expect pass, но --run упал — «ожидание НЕ подтверждено», код проброшен', (t) => {
  const fx = fixture(t);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `${process.execPath} -e "process.exit(3)"`, '--expect', 'pass',
  ]);
  assert.equal(r.code, 3); // проброс кода --run, а не 2: это не ошибка скрипта
  assert.match(r.stdout, /убита/);
  assert.match(r.stdout, /ожидание НЕ подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: замена ровно один раз, $ в --new не интерпретируется', (t) => {
  const fx = fixture(t);
  // --run печатает файл: видно, что замена aplicada и `$&` остался литералом
  // (строчная замена паттерном подставила бы сюда найденный текст `const X = 1;`).
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', '$&Y',
    '--run', `cat "${fx.file}"`, '--expect', 'pass',
  ]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /\$&Y/); // литерал, не подстановка
  assert.doesNotMatch(r.stdout, /const X = 1;/); // оригинал в файле заменён
  assert.equal(read(fx.file), fx.original);
});