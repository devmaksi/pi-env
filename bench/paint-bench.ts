/**
 * Замер кадра — это уже проверка, а не только числа: пороги байт/репок, «репок идентичного
 * состояния = 1 репок» и инвариант кадра (ровно height строк фиксированной видимой ширины,
 * длинные строки инфо-панели включительно) утверждаются здесь же, а `npm run bench` стоит
 * шагом в реюз-воркфлоу tests.yml (после сборки) — регрессия байт или кадра видна как
 * красный CI, а не молча уехавшие числа.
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

import assert from 'node:assert/strict';
import { render, visibleWidth, charWidth, type RenderArgs } from '../src/render.js';
import { diffFrames, type FrameKey, type FramePatch, type PrevFrame } from '../src/diff.js';
import { computeLayout } from '../src/layout.js';
import type { Environment } from '../src/environments.js';
import { initialState, emptyCatalog, freshExt, type AppState } from '../src/state.js';

const WIDTH = 100;
const HEIGHT = 40;
const CLEAR = '\x1b[2J\x1b[H'.length;
const CUP_K = 3; // \x1b[K

// Пороги с запасом над текущим замером (числа — в AGENTS.md, «Дифф-отрисовка кадра»):
// гейт обязан ловить деградацию, но не падать на безобидном изменении UI. Мутация порога
// (порог ниже текущего замера) обязана ронять прогон — иначе гейт пуст.
const CURSOR_SHARE_MAX = 0.5;        // сдвиг курсора: доля байт diff от full (сейчас ~0.3)
const PROGRESS_PER_REPAINT_MAX = 500; // прогресс каталога: байт/репок (сейчас ~325)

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
// Срез хранилища: `scan` отдаёт его всегда, кадр их читает — фикстура обязана соответствовать.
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
    missingPackages: [], artifactConflicts: [],
  },
}));

/**
 * Финальная колонка строки при данной модели клеток: правая граница обязана приходить ровно
 * на колонку `width` — и в 1-клеточном, и в 2-клеточном терминале (AGENTS.md «Конвенции»:
 * резерв под широкие символы и граница через CUP). CUP (`\x1b[<строка>;<колонка>H`) переносит
 * курсор — именно там граница дорисована; модель повторяет `lastCol` тестов рендера.
 */
function lastCol(line: string, cells: (ch: string) => number, width: number): number {
  let col = 1;
  let i = 0;
  while (i < line.length) {
    if (line[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*[a-zA-Z]/.exec(line.slice(i));
      if (m) { if (m[0].endsWith('H')) col = Number(m[0].slice(2, -1).split(';')[1] ?? 1); i += m[0].length; continue; }
    }
    if (col > width) col = 1;
    col += cells(line[i]);
    i++;
  }
  return col - 1;
}

/** Инвариант кадра: ровно HEIGHT строк фиксированной видимой ширины (обе модели клеток). */
function assertFrameInvariant(lines: string[]): void {
  assert.equal(lines.length, HEIGHT, `кадр: ожидалось ${HEIGHT} строк, получено ${lines.length}`);
  for (const [idx, line] of lines.entries()) {
    assert.equal(lastCol(line, () => 1, WIDTH), WIDTH, `строка ${idx + 1}: 1-клеточная модель: ${JSON.stringify(line)}`);
    assert.equal(lastCol(line, charWidth, WIDTH), WIDTH, `строка ${idx + 1}: 2-клеточная модель: ${JSON.stringify(line)}`);
    assert.ok(visibleWidth(line) <= WIDTH, `строка ${idx + 1}: шире ${WIDTH}: ${JSON.stringify(line)}`);
  }
}

const frame = (state: AppState): string[] => {
  const lines = render({ state, envs, root: '/root', width: WIDTH, height: HEIGHT, useColor: true, status: null }).split('\n');
  assertFrameInvariant(lines);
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

interface Measured { repaints: number; bytes: number }

const scenarios: Array<{ name: string; frames: () => string[][]; check(full: Measured, diff: Measured): void }> = [
  {
    name: 'первый кадр (список окружений)', frames: () => [frame(base())],
    check(full, diff) {
      // Первый кадр всегда полный — и в дифф-режиме тоже: меньше не бывает.
      assert.equal(diff.bytes, full.bytes, 'первый кадр: diff обязан совпадать с full (один полный кадр)');
    },
  },
  {
    name: 'сдвиг курсора (↑↓ в списке)',
    frames: () => [frame(withCursor(0)), frame(withCursor(1)), frame(withCursor(2)), frame(withCursor(3))],
    check(full, diff) {
      // Дифф не хуже X% от полного кадра: сдвиг курсора меняет пару строк, полный переписал бы все.
      assert.ok(diff.bytes <= full.bytes * CURSOR_SHARE_MAX,
        `сдвиг курсора: diff ${diff.bytes} байт — больше ${Math.round(CURSOR_SHARE_MAX * 100)}% от full ${full.bytes}`);
    },
  },
  {
    name: 'смена вкладок (envs → ext → mcp)',
    frames: () => [frame(base()), frame(tabExt()), frame(tabMcp())],
    check(full, diff) {
      // Смена вкладок меняет много строк, но не все: дифф обязан экономить (иначе он инвалидируется).
      assert.ok(diff.bytes < full.bytes, 'смена вкладок: diff обязан экономить байты против full');
    },
  },
  {
    name: 'репок идентичного состояния',
    frames: () => [frame(base()), frame(base()), frame(base())],
    check(full, diff) {
      // Идентичный кадр не пишется вовсе: один полный кадр, остальные — ноль записей.
      // Full-режим за те же кадры платит целиком — экономия здесь максимальная.
      assert.equal(diff.repaints, 1, 'идентичное состояние: ожидался ровно 1 репок (полный кадр), остальные не пишутся');
      assert.ok(full.bytes > diff.bytes, 'идентичное состояние: full обязан платить за каждый кадр');
    },
  },
  {
    name: 'прогресс каталога (20 страниц)',
    frames: () => Array.from({ length: 20 }, (_, i) => frame(progress(i + 1))),
    check(full, diff) {
      // Один номер страницы — одна строка: порог с запасом над текущим замером.
      const perRepaint = diff.bytes / Math.max(diff.repaints, 1);
      assert.ok(perRepaint <= PROGRESS_PER_REPAINT_MAX,
        `прогресс каталога: ${Math.round(perRepaint)} байт/репок — больше порога ${PROGRESS_PER_REPAINT_MAX}`);
      assert.ok(diff.bytes < full.bytes, 'прогресс каталога: diff обязан экономить байты против full');
    },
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
