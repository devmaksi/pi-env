/**
 * Замер кадра — это уже проверка, а не только числа: пороги байт/репок на сценарий,
 * «репок идентичного состояния = 1 репок» и инвариант кадра (ровно height строк
 * фиксированной видимой ширины, длинные строки инфо-панели включительно) утверждаются
 * в `bench/frame-checks.ts` (чистые функции — их юнит-тестит test/bench-checks.test.ts
 * на битых измерениях), а `npm run bench` стоит шагом в реюз-воркфлоу tests.yml
 * (после сборки) — регрессия байт или кадра видна как красный CI, а не молча уехавшие числа.
 *
 * Этот файл — слой побочных эффектов: фикстуры, счётчик записанного (meter), сводная
 * таблица и код выхода. Логика проверок — в frame-checks.ts.
 *
 * Режим «full» — как было до диффа (каждый репок = clear + весь кадр),
 * режим «diff» — тот же кадр через построчный дифф (src/diff.ts).
 * Запускается как `npm run bench`, в dist не попадает (сборочный tsconfig — только src),
 * но типы обязательны: `bench` стоит в include у `tsconfig.test.json` (`npm run typecheck`),
 * поэтому тип Environment берётся из канонического модуля, а не из `state.js`.
 *
 * Детерминизм: `render()` чиста, язык закреплён в `initialState` ('ru'), фикстуры фиксированы —
 * байты не зависят от машины, локали и времени, поэтому пороги безопасны на раннере CI.
 */

import { render, type RenderArgs } from '../src/render.js';
import { diffFrames, type FrameKey, type FramePatch, type PrevFrame } from '../src/diff.js';
import { computeLayout } from '../src/layout.js';
import type { Environment } from '../src/environments.js';
import { initialState, emptyCatalog, freshExt, type AppState } from '../src/state.js';
import {
  assertFrameInvariant, checkFirstFrame, checkCursorMove, checkTabSwitch, checkIdentical, checkProgress,
  type Measured,
} from './frame-checks.js';

const WIDTH = 100;
const HEIGHT = 40;
const CLEAR = '\x1b[2J\x1b[H'.length;
const CUP_K = 3; // \x1b[K

const KEY: FrameKey = (() => {
  const L = computeLayout({ width: WIDTH, height: HEIGHT });
  return { width: WIDTH, height: HEIGHT, twoColumns: L.twoColumns };
})();

/** Счётчик записанного: байты и число репаков. */
function meter() {
  const m = {
    repaints: 0,
    bytes: 0,
    write(patch: FramePatch): void {
      m.repaints++;
      m.bytes += patch.kind === 'full'
        ? CLEAR + patch.lines.join('\n').length
        : patch.rows.reduce((n, r) => n + `\x1b[${r.row};1H`.length + r.text.length + CUP_K, 0);
    },
  };
  return m;
}

// Длинные строки инфо-панели — самый вероятный способ сломать фиксированную ширину кадра
// (правая колонка режет их padRight/truncateVisible): путь, модель, инструменты, скиллы,
// пакеты и MCP длиннее правой колонки, поэтому обрезка гоняется на каждом кадре.
// Срезы хранилища: `scan` отдаёт их всегда, кадр их читает — фикстура обязана соответствовать.
const envs: Environment[] = Array.from({ length: 8 }, (_, i) => ({
  name: 'env-' + i,
  path: '/root/' + 'nested/'.repeat(6) + 'env-' + i,
  details: {
    hasSettings: true,
    model: 'anthropic:claude-sonnet-4-5-20250929-with-a-very-long-model-name',
    tools: ['read', 'bash', 'grep', 'find', 'edit', 'write', 'ls'],
    skills: ['flowly-design', 'flowly-dev', 'flowly-review', 'ponytail-audit'],
    packages: ['npm:@scope/very-long-package-name@1.2.3', 'npm:pi-open-tui'],
    mcp: ['very-long-mcp-server-name-for-truncation'],
    settingsError: null, mcpError: null, mcpSkipped: [],
    modelsLink: 'off',
    rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' },
    missingPackages: [], artifactConflicts: [], storeDir: null,
  },
}));

const frame = (state: AppState): string[] => {
  const lines = render({ state, envs, root: '/root', width: WIDTH, height: HEIGHT, useColor: true, status: null }).split('\n');
  assertFrameInvariant(lines, WIDTH, HEIGHT);
  return lines;
};

const base = (): AppState => ({ ...initialState(emptyCatalog()), selected: 0 });
const withCursor = (n: number): AppState => ({ ...base(), selected: n });
const tabExt = (): AppState => ({ ...base(), tab: 'extensions', ext: freshExt({ view: 'catalog', catalogStatus: 'ready', cursor: 3 }) });
const tabMcp = (): AppState => ({ ...base(), tab: 'mcp' });
const progress = (loaded: number): AppState => ({
  ...base(),
  tab: 'extensions',
  ext: freshExt({ view: 'catalog', catalogStatus: 'loading' }),
  catalogProgress: { loaded, total: 20 },
});

const scenarios: Array<{ name: string; frames: () => string[][]; check(full: Measured, diff: Measured): void }> = [
  { name: 'первый кадр (список окружений)', frames: () => [frame(base())], check: checkFirstFrame },
  {
    name: 'сдвиг курсора (↑↓ в списке)',
    frames: () => [frame(withCursor(0)), frame(withCursor(1)), frame(withCursor(2)), frame(withCursor(3))],
    check: checkCursorMove,
  },
  {
    name: 'смена вкладок (envs → ext → mcp)',
    frames: () => [frame(base()), frame(tabExt()), frame(tabMcp())],
    check: checkTabSwitch,
  },
  {
    name: 'репок идентичного состояния',
    frames: () => [frame(base()), frame(base()), frame(base())],
    check: checkIdentical,
  },
  {
    name: 'прогресс каталога (20 страниц)',
    frames: () => Array.from({ length: 20 }, (_, i) => frame(progress(i + 1))),
    check: checkProgress,
  },
];

/** Один кадр целиком (то, что было до диффа). */
function runFull(frames: string[][]): Measured {
  const m = meter();
  for (const lines of frames) m.write({ kind: 'full', lines });
  return m;
}

/** Только отличающиеся строки (то, что стало). */
function runDiff(frames: string[][]): Measured {
  const m = meter();
  let prev: PrevFrame | null = null;
  for (const lines of frames) {
    const d = diffFrames(prev, lines, KEY);
    if (!d.full && d.ops.length === 0) continue; // писать нечего — repaint не считается
    m.write(d.full ? { kind: 'full', lines } : { kind: 'rows', rows: d.ops });
    prev = { lines, key: KEY };
  }
  return m;
}

const rows: Array<Record<string, string | number>> = [];
const failures: string[] = [];
for (const s of scenarios) {
  const full: Measured = { repaints: 0, bytes: 0 };
  const diff: Measured = { repaints: 0, bytes: 0 };
  let frameCount = 0;
  try {
    const frames = s.frames();
    frameCount = frames.length;
    Object.assign(full, runFull(frames));
    Object.assign(diff, runDiff(frames));
    s.check(full, diff);
  } catch (err) {
    failures.push(`${s.name}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const perRepaint = (m: Measured): string => String(Math.round(m.bytes / Math.max(m.repaints, 1)));
  rows.push({
    'сценарий': s.name,
    'кадров': frameCount,
    'full: репаков': full.repaints,
    'full: байт': full.bytes,
    'full: байт/репок': perRepaint(full),
    'diff: репаков': diff.repaints,
    'diff: байт': diff.bytes,
    'diff: байт/репок': perRepaint(diff),
    'экономия': full.bytes === 0 ? '—' : Math.round((1 - diff.bytes / full.bytes) * 100) + '%',
  });
}

console.table(rows);
const args: RenderArgs = { state: base(), envs, root: '/root', width: WIDTH, height: HEIGHT, useColor: true, status: null };
console.log(`кадр: ${render(args).split('\n').length} строк, ${WIDTH}×${HEIGHT}, раскладка twoColumns=${KEY.twoColumns}`);

if (failures.length > 0) {
  console.error(`замер кадра — падений: ${failures.length}`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`замер кадра: сценариев ${scenarios.length}, пороги байт/репок и инвариант кадра (${HEIGHT} строк × ${WIDTH}) — OK`);
