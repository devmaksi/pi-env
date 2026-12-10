import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repo = (rel: string): string => {
  const path = fileURLToPath(new URL(`../${rel}`, import.meta.url));
  assert.ok(existsSync(path), `нет файла ${rel}`);
  return readFileSync(path, 'utf8');
};

const enginesMajor = (): number => {
  const m = /"engines"\s*:\s*\{\s*"node"\s*:\s*">=\s*(\d+)/.exec(repo('package.json'));
  assert.ok(m, 'package.json: нет engines.node');
  return Number(m[1]);
};

const DOCS = ['README.md', 'README.ru.md', 'docs/installation.md', 'docs/installation.ru.md',
  'docs/development.md', 'docs/development.ru.md', 'AGENTS.md'];

// «Node.js ≥ 20», «Node LTS 20», «Node >= 20.6.0», «node -v (must be ≥ 20)» —
// любая форма, где документ обещает Node-линию 20
const STALE_FLOOR = /Node(?:\.js)?[^\n]{0,24}?\b20\b[.\d]*/gi;

const staleFloorClaims = (text: string): string[] =>
  [...text.matchAll(STALE_FLOOR)].map((m) => m[0].trim());

test('engines: минимальная Node — 22.19.0 (как у pi)', () => {
  assert.match(repo('package.json'), /"node":\s*">=22\.19\.0"/);
});

/**
 * `bin` указывает на `dist/index.js`, а `tsc` не ставит исполняющий бит emitted-файлу.
 * Без `chmod` в скрипте сборки `pi-env`, установленный через `npm link` (или из локальной
 * сборки), перестаёт запускаться: `bash: …/bin/pi-env: Отказано в доступе`.
 */
test('build: скрипт сборки оставляет bin исполняемым', () => {
  const pkg = JSON.parse(repo('package.json')) as { bin?: Record<string, string>; scripts?: Record<string, string> };
  const bins = Object.values(pkg.bin ?? {});
  assert.ok(bins.length > 0, 'package.json: нет поля bin');
  const build = pkg.scripts?.build ?? '';
  for (const bin of bins) {
    assert.ok(build.includes(`chmod +x ${bin}`), `scripts.build не ставит exec-бит на ${bin}: ${build}`);
  }
});

test('dist: собранный bin действительно исполняемый', () => {
  const pkg = JSON.parse(repo('package.json')) as { bin?: Record<string, string> };
  for (const bin of Object.values(pkg.bin ?? {})) {
    const path = fileURLToPath(new URL(`../${bin}`, import.meta.url));
    if (!existsSync(path)) continue; // сборки не было — проверять нечего
    assert.ok((statSync(path).mode & 0o111) !== 0, `${bin}: после сборки нет exec-бита`);
  }
});

test('доки не обещают Node ниже engines', () => {
  const floor = enginesMajor();
  assert.equal(floor, 22);
  for (const f of DOCS) {
    const text = repo(f);
    for (const claim of staleFloorClaims(text)) {
      assert.fail(`${f}: обещает Node 20 — «${claim}»`);
    }
    assert.match(text, /22\.19/, `${f}: нет упоминания 22.19`);
  }
});

test('страховка доков ловит обещание Node 20 в разной форме', () => {
  const forms = [
    '**Требования:** Node.js ≥ 20 и установленный CLI',
    'Check: `node -v` (must be >= 20) and `npm -v`.',
    '**Stack:** Node LTS 20, TypeScript',
    'Node.js >= 20.6.0',
  ];
  for (const form of forms) {
    assert.ok(staleFloorClaims(form).length > 0, `не поймано: ${form}`);
  }
  assert.deepEqual(staleFloorClaims('Node.js ≥ 22.19 (как у pi 1.3/1.4)'), []);
});

const WORKFLOWS = ['.github/workflows/ci.yml', '.github/workflows/publish.yml'];

const matrixNodes = (): number[] => {
  const m = /node:\s*\[([\d,\s]+)\]/.exec(repo('.github/workflows/tests.yml'));
  assert.ok(m, 'tests.yml: нет матрицы node');
  return m[1].split(',').map((s) => Number(s.trim()));
};

test('tests.yml: реюз-воркфлоу проверки с матрицей 22/24', () => {
  const y = repo('.github/workflows/tests.yml');
  assert.match(y, /^on:\s*workflow_call$/m);
  assert.match(y, /runs-on:\s*ubuntu-24\.04/);
  assert.deepEqual(matrixNodes(), [22, 24]);
  for (const step of ['npm ci', 'npm run build', 'npm test']) {
    assert.match(y, new RegExp(`run:\\s*${step.replace(' ', '\\s')}`));
  }
});

/**
 * Типы тестов: сборочный гейт (`tsc -p .`, include только src/) не видит фикстуры test/,
 * и дрейф типов (PkgItem против CatalogPkg, CmdResult против code и т.п.) невидим до первого
 * прогона тестов — а те падают уже на рантайме, без указания на причину. Шаг стоит в том же
 * реюз-воркфлоу, поэтому его получают и ci.yml, и гейт публикации.
 *
 * В include перечислены ВСЕ не-`dist` каталоги с типизируемым кодом: `bench/` тоже там был
 * (замер кадра), и type-only импорт из него стирался tsx, а гейт его не видел.
 */
test('tests.yml: typecheck тестов — шаг после npm ci и до сборки', () => {
  const y = repo('.github/workflows/tests.yml');
  assert.match(y, /run:\s*npm run typecheck/);
  const at = y.indexOf('npm run typecheck');
  assert.ok(y.indexOf('npm ci') < at, 'tests.yml: typecheck обязан идти после npm ci');
  assert.ok(at < y.indexOf('npm run build'), 'tests.yml: typecheck обязан идти до сборки');
  for (const f of WORKFLOWS) {
    assert.doesNotMatch(repo(f), /typecheck/, `${f}: свой typecheck-шаг — источник правды снова два`);
  }
});

test('typecheck: скрипт и tsconfig.test.json на месте', () => {
  const pkg = JSON.parse(repo('package.json')) as { scripts?: Record<string, string> };
  assert.equal(pkg.scripts?.typecheck, 'tsc -p tsconfig.test.json');
  const cfg = JSON.parse(repo('tsconfig.test.json')) as {
    compilerOptions?: { lib?: string[]; noEmit?: boolean };
    include?: string[];
  };
  assert.ok(cfg.compilerOptions?.lib?.includes('ES2024'),
    'tsconfig.test.json: без ES2024 isWellFormed в фикстурах не типизируется');
  assert.ok(cfg.include?.includes('src') && cfg.include?.includes('test') && cfg.include?.includes('bench'),
    'tsconfig.test.json: обязан проверять src/, test/ и bench/ разом (bench — замер кадра, его type-only импорты гейт иначе не видит)');
  assert.equal(cfg.compilerOptions?.noEmit, true);
});

/**
 * Типы мутационного скрипта: scripts/ не входит ни в один tsconfig (src/test/bench),
 * а недостижимые фикстурой ветки (член группы, переживший SIGKILL — непрерываемый сон)
 * без гейта проверялись бы только мутациями. Исходный дефект (ReferenceError в
 * rebuildDist, ревью 8e0645d) дошёл до коммита именно потому, что файл был вне гейта.
 * СЛАБЫЙ strict: noImplicitAny выключен (замер на скрипте до хинтов b8d66b2 при
 * --strict NodeNext: 28 ошибок, 20 — implicit-any; с --noImplicitAny false остаются
 * TS18046/TS18048/TS2810 — их закрывают JSDoc-хинты), но strictNullChecks сохранён — ценный класс
 * (TS18048/TS2454 «использовано до присваивания» и TS2810 «Promise без хинта»)
 * ловится именно им; невакуумность гейта доказана зондами: снятие JSDoc-хинтов
 * воспроизводит TS18048/TS2454/TS2810 с ненулевым кодом tsc.
 */
test('tests.yml: typecheck scripts/ — шаг после npm ci и до сборки, дублей нет', () => {
  const y = repo('.github/workflows/tests.yml');
  assert.match(y, /run:\s*npm run typecheck:scripts/);
  const at = y.indexOf('npm run typecheck:scripts');
  assert.ok(y.indexOf('npm ci') < at, 'tests.yml: typecheck:scripts обязан идти после npm ci');
  assert.ok(at < y.indexOf('npm run build'), 'tests.yml: typecheck:scripts обязан идти до сборки');
  for (const f of WORKFLOWS) {
    assert.doesNotMatch(repo(f), /typecheck:scripts/, `${f}: свой typecheck:scripts-шаг — источник правды снова два`);
  }
});

test('typecheck:scripts: скрипт и tsconfig.scripts.json на месте', () => {
  const pkg = JSON.parse(repo('package.json')) as { scripts?: Record<string, string> };
  assert.equal(pkg.scripts?.['typecheck:scripts'], 'tsc -p tsconfig.scripts.json');
  const cfg = JSON.parse(repo('tsconfig.scripts.json')) as {
    compilerOptions?: { allowJs?: boolean; checkJs?: boolean; noEmit?: boolean; noImplicitAny?: boolean; strict?: boolean };
    include?: string[];
  };
  assert.ok(cfg.include?.includes('scripts'), 'tsconfig.scripts.json: обязан проверять scripts/');
  assert.equal(cfg.compilerOptions?.allowJs, true);
  assert.equal(cfg.compilerOptions?.checkJs, true);
  assert.equal(cfg.compilerOptions?.noEmit, true);
  assert.equal(cfg.compilerOptions?.noImplicitAny, false,
    'tsconfig.scripts.json: слабый strict — унаследованный noImplicitAny топил бы ценный класс implicit-any шумом');
  assert.equal(cfg.compilerOptions?.strict, true,
    'tsconfig.scripts.json: strictNullChecks обязан остаться — ценный класс (TS18048/TS2454/TS2810) ловится им');
});

/**
 * PTY-регрессия (`demo/ptycheck.py`) — часть проверки, а не «ручная команда перед тегом»:
 * шаг стоит в реюз-воркфлоу, поэтому его получают и `ci.yml` (push/PR), и гейт публикации.
 * Порядок шагов важен: прогону нужен собранный `dist/index.js`.
 */
test('tests.yml: PTY-регрессия собранного бинаря — шаг проверки после сборки', () => {
  const y = repo('.github/workflows/tests.yml');
  assert.match(y, /python3 -m unittest demo\.test_ptycheck/,
    'tests.yml: нет demo.test_ptycheck — расхождение маркеров со словарём всплывёт таймаутом, а не падением теста');
  assert.match(y, /python3 -m demo\.ptycheck/);
  const at = y.indexOf('python3 -m demo.ptycheck');
  for (const before of ['npm run build', 'npm test']) {
    assert.ok(y.indexOf(before) < at, `tests.yml: PTY-прогон обязан идти после «${before}»`);
  }
  // Единственный источник правды: ни один из вызывающих воркфлоу не гоняет её заново.
  for (const f of WORKFLOWS) {
    assert.doesNotMatch(repo(f), /ptycheck/, `${f}: своя PTY-регрессия — источник правды снова два`);
  }
});

/**
 * Юнит-тесты PTY-стенда (`demo/test_ptycast.py`, `demo/test_capture.py`) — часть проверки,
 * а не «ручная команда»: тест таймаута группы процессов проверял убийство pgrep'ом по системе
 * и молча ломался, когда его никто не гонял; тесты съёмки (формат каста, закреплённые
 * настройки, гард «нет открытого pi-env») выпали из покрытия и проверялись только ручным
 * `npm run demo`.
 * Порядок важен: шаг идёт после `npm test` и перед PTY-регрессией (быстрый красный тест ловится раньше).
 */
test('tests.yml: юнит-тесты PTY-стенда — шаг проверки после npm test', () => {
  const y = repo('.github/workflows/tests.yml');
  const step = 'python3 -m unittest demo.test_ptycast demo.test_capture';
  assert.ok(y.includes(step),
    'tests.yml: в шаге юнит-тестов нет «demo.test_ptycast demo.test_capture» — регрессии cast-формата и CLI съёмки снова проверяются только вручную');
  const at = y.indexOf(step);
  assert.ok(y.indexOf('npm test') < at, 'tests.yml: тесты стенда обязаны идти после «npm test»');
  assert.ok(at < y.indexOf('python3 -m unittest demo.test_ptycheck'),
    'tests.yml: тесты стенда обязаны идти перед PTY-регрессией собранного бинаря');
  for (const f of WORKFLOWS) {
    assert.doesNotMatch(repo(f), /ptycast|test_capture/, `${f}: своя копия юнит-тестов стенда — источник правды снова два`);
  }
});

/**
 * Замер кадра — часть гейта качества кадра, а не «ручная команда»: `bench/paint-bench.ts`
 * утверждает пороги байт/репок, «репок идентичного состояния = 1 репок» и инвариант кадра
 * (ровно height строк фиксированной видимой ширины), а шаг стоит в реюз-воркфлоу, поэтому
 * его получают и `ci.yml`, и гейт публикации. Замер детерминирован (`render()` чиста,
 * язык закреплён в `initialState`), поэтому пороги безопасны на раннере; `dist/` ему не
 * нужен (tsx идёт из `src/`), но по порядку он стоит после сборки и тестов.
 */
test('tests.yml: замер кадра — шаг проверки после сборки', () => {
  const y = repo('.github/workflows/tests.yml');
  assert.match(y, /run:\s*npm run bench/, 'tests.yml: нет шага замера кадра — регрессия байт/репок и кадра снова молчит');
  const at = y.indexOf('npm run bench');
  for (const before of ['npm run build', 'npm test']) {
    assert.ok(y.indexOf(before) < at, `tests.yml: прогон замера обязан идти после «${before}»`);
  }
  // Единственный источник правды: ни один из вызывающих воркфлоу не гоняет его заново.
  for (const f of WORKFLOWS) {
    assert.doesNotMatch(repo(f), /npm run bench/, `${f}: свой замер кадра — источник правды снова два`);
  }
});

test('bench: скрипт и шаг на месте, проверки — чистые функции и юнит-тест', () => {
  const pkg = JSON.parse(repo('package.json')) as { scripts?: Record<string, string> };
  assert.equal(pkg.scripts?.bench, 'tsx bench/paint-bench.ts');
  // Текстовая страховка (ревью f8ce6f9, находка 1): замер обязан быть привязан к чистым
  // проверкам, а не к инлайн-телам. Семантика проверяется НЕ здесь, а юнит-тестом
  // test/bench-checks.test.ts (битые измерения и битые кадры) — он и ловит опустошённый гейт.
  const bench = repo('bench/paint-bench.ts');
  // Требуется VALUE-импорт проверок: type-only импорт (`import type { Measured }`) плюс
  // локальные но-описания тех же имён обманывали более слабый regex — мутация М3 ревью.
  assert.match(bench, /import\s*\{[^}]*checkCursorMove[^}]*\}\s*from\s*'\.\/frame-checks\.js'/,
    'замер не привязан к чистым проверкам bench/frame-checks.ts');
  const checks = repo('bench/frame-checks.ts');
  assert.match(checks, /from 'node:assert\/strict'/);
  assert.match(checks, /export function assertFrameInvariant/);
  // Юнит-тест проверок обязан существовать и цепляться к тем же функциям.
  const unit = repo('test/bench-checks.test.ts');
  assert.match(unit, /from '\.\.\/bench\/frame-checks\.js'/);
  assert.match(unit, /checkCursorMove/);
  assert.match(unit, /assertFrameInvariant/);
});

test('матрица tests.yml покрывает engines', () => {
  const floor = enginesMajor();
  const nodes = matrixNodes();
  assert.ok(nodes.length >= 2, 'матрица должна покрывать больше одной Node-линии');
  for (const n of nodes) assert.ok(n >= floor, `tests.yml: Node ${n} младше engines ${floor}`);
});

test('ci.yml и publish.yml вызывают tests.yml и не дублируют матрицу', () => {
  for (const f of WORKFLOWS) {
    const y = repo(f);
    assert.match(y, /uses:\s*\.\/\.github\/workflows\/tests\.yml/);
    assert.doesNotMatch(y, /matrix:/, `${f}: своя матрица — источник правды снова два`);
  }
});

test('tests.yml: least privilege — без write и id-token', () => {
  const y = repo('.github/workflows/tests.yml');
  assert.match(y, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(y, /id-token|contents:\s*write/);
});

test('publish.yml: публикация заперта тестами', () => {
  const y = repo('.github/workflows/publish.yml');
  const jobs = y.slice(y.indexOf('\njobs:'));
  const body = jobs.slice(jobs.indexOf('\n  publish:'));
  assert.ok(jobs.includes('\n  publish:'), 'publish.yml: нет джоба publish');
  assert.match(y, /uses:\s*\.\/\.github\/workflows\/tests\.yml/);
  assert.match(body, /needs:\s*test/);
  assert.ok(
    body.indexOf('needs:') < body.indexOf('npm publish'),
    'publish.yml: needs: test должен стоять до npm publish',
  );
});

test('publish.yml: ловушки публикации не потеряны', () => {
  const y = repo('.github/workflows/publish.yml');
  assert.match(y, /id-token:\s*write/);
  assert.match(y, /npm publish --provenance --access public/);
  assert.match(y, /npm install -g npm@11/);
  assert.match(y, /runs-on:\s*ubuntu-24\.04/);
  assert.match(y, /registry-url:\s*https:\/\/registry\.npmjs\.org/);
});
