import { Environment } from './environments.js';
import { computeLayout, NARROW_MIN, LOW_MIN, type Layout } from './layout.js';
import { type AppState, type PkgCheck, tabsOf, type Tab } from './state.js';
import { renderCloneTab, renderCreate, renderExtTab, renderEnvList, renderMcpTab, renderSettings, renderTrashTab, renderUpdateTab, type Ctx, type Section } from './sections.js';
import type { PkgItem, CatalogPkg } from './catalog.js';
import type { McpLiveStatus, McpServer } from './mcp.js';
import type { TrashEntry } from './trash.js';
import { t, type StrKey } from './i18n.js';
import { installedVersion } from './selfupdate.js';
import { graphemes, clusterStarts, clusterEndAt, isEastAsianWide, isZeroWidthCp, isEmojiSequenceMarker } from './width.js';
import { charCount } from './text.js';

export const ANSI = {
  bright: '\x1b[96m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  inverse: '\x1b[7m',
  reset: '\x1b[0m',
};

export function c(code: string, on: boolean): string {
  return on ? code : '';
}

// Символы, которые терминал может нарисовать в две клетки (зависит от
// шрифта/локали): стрелки, тире, многоточие, галочка, предупреждение,
// fullwidth-плюс, caret. Box-drawing (─│├┬┤) и «·» не входят: во всех
// терминалах это одна клетка. Для строк с такими символами перед правой
// границей оставляем резерв n клеток, а саму границу дорисовываем по CUP —
// рамка цела и на 1-клеточном, и на 2-клеточном терминале.
// Пользовательские широкие символы (CJK, пиктограммы — Восточноазиатская
// ширина W/F, src/width.ts) и эмодзи-последовательности (VS16/ZWJ/флаги/тона
// кожи/keycap/теги — в терминале один глиф) проходят тем же резервом через wideCount.
const WIDE_CHARS = new Set(['↑', '↓', '←', '→', '—', '…', '✓', '⚠', '▌', '＋', '⏳']);

/** Число графемных кластеров строки, которые модель рисует в ДВЕ клетки (ANSI-коды
 * не учитываются): глифы приложения, широкие символы пользователя (EAW W/F) и
 * эмодзи-последовательности. Это резерв CUP-границы: при k > 0 модель и «1-клеточная
 * терминал» фикция расходятся, и границу дорисовывает CUP. Узкие символы вне BMP
 * (Linear B, исторические письмена — EAW N) в резерв не входят: модель даёт им
 * одну клетку — ровно что рисует терминал, счёт точен и без резерва. */
export function wideCount(s: string): number {
  const plain = s.replace(/\x1b\[[0-9;]*m/g, '');
  let n = 0;
  for (const g of graphemes(plain)) if (clusterWidth(g) > 1) n++;
  return n;
}

/** CUP: курсор на строку row (номер на экране) в колонку width. */
function cupBorder(row: number, width: number): string {
  return `\x1b[${row};${width}H`;
}

/** Видимая ширина строки в клетках (ANSI- и позиционирующие коды не учитываются):
 * графемные кластеры считаются charWidth (широкие символы и последовательности —
 * две клетки, узкие вне BMP — одна, комбинированные знаки — ноль). Это ширина
 * 2-клеточной модели: padRight/center выравнивают строку по ней, 1-клеточная
 * фикция сходится резервом и CUP-границей. */
export function visibleWidth(s: string): number {
  return charWidth(s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, ''));
}

// Обрезка по видимым клеткам: точка разреза не делит ANSI-последовательность и не
// делит графемный кластер — символ, который не влез (в том числе широкий или
// последовательность, занимающие две клетки), в обрез не берётся. Шаг — графемный
// кластер (UAX#29): пара суррогатов, последовательность VS16/ZWJ, флаг — одно
// целое, и его ширина не меряется по блокам UTF-16.
export function truncateVisible(s: string, w: number): string {
  const starts = clusterStarts(s);
  let visible = 0;
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*[a-zA-Z]/.exec(s.slice(i));
      if (m) {
        i += m[0].length;
        continue;
      }
    }
    const end = clusterEndAt(starts, s.length, i);
    const cw = charWidth(s.slice(i, end));
    if (visible + cw > w) break;
    visible += cw;
    i = end;
  }
  return s.slice(0, i);
}

export function padRight(s: string, w: number): string {
  const v = visibleWidth(s);
  if (v <= w) return s + ' '.repeat(w - v);
  // Обрезка не срезает завершающие SGR-коды (например, \x1b[0m после инверсии
  // курсорной строки): потерянный сброс уводит активный стиль в правую колонку
  // и в строки ниже.
  const m = /^(.*?)(\x1b\[[0-9;]*m)+$/.exec(s);
  if (m) return truncateVisible(m[1], w) + m[2];
  return truncateVisible(s, w);
}

/** Экспортируется ради юнит-теста: на кадре эквивалентные мутации ветки обрезки невидимы —
 * padRight сам режет результат center до клеток (находка 1 ревью fa13469). */
export function center(s: string, w: number): string {
  const v = visibleWidth(s);
  if (v > w) return truncateVisible(s, w);
  if (v >= w) return s;
  const left = Math.floor((w - v) / 2);
  return ' '.repeat(left) + s + ' '.repeat(w - v - left);
}

/** Ширина строки как последовательности графемных кластеров (один кластер —
 * один глиф терминала). Обёртка над clusterWidth; экспортируется: модель клеток
 * нужна замеру кадра (`bench/paint-bench.ts`) для инварианта «правая граница на
 * колонке width» в 1- и 2-клеточном терминале — список широких символов
 * (`WIDE_CHARS`), таблица ширины и сегментация кластеров (`src/width.ts`)
 * обязаны жить в одном месте — копия разойдётся. Вызывается по кластеру (обход
 * кадра) и по строке целиком (перенос, тесты): сумма кластеров даёт ширину. */
export function charWidth(s: string): number {
  let n = 0;
  for (const g of graphemes(s)) n += clusterWidth(g);
  return n;
}

/** Клетки одного графемного кластера (одномерное правило — см. charWidth):
 * маркер эмодзи-последовательности → 2 (весь кластер — один глиф), кодовая
 * точка нулевой ширины (Mn/Me/Cf) → 0, иначе WIDE_CHARS/EAW W/F → 2, остальное → 1.
 * Узкий символ вне BMP (Linear B) попадает в последнее правило — одна клетка. */
function clusterWidth(g: string): number {
  let n = 0;
  for (const ch of g) {
    const cp = ch.codePointAt(0) as number;
    if (isEmojiSequenceMarker(cp)) return 2;
    if (isZeroWidthCp(cp)) continue;
    n += WIDE_CHARS.has(ch) || isEastAsianWide(cp) ? 2 : 1;
  }
  return n;
}

function wordWidth(word: string): number {
  return charWidth(word);
}

/**
 * Перенос текста по пробелам в колонку ширины `width` (ANSI в тексте нет):
 * слово длиннее ширины — режется по клеткам. Пустая строка → `['']`.
 */
export function wrapVisible(text: string, width: number): string[] {
  if (text === '') return [''];
  const limit = Math.max(1, width);
  const lines: string[] = [];
  let line = '';
  let used = 0;
  const flush = () => { if (line !== '') { lines.push(line); line = ''; used = 0; } };
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    const w = wordWidth(word);
    if (used === 0 ? w <= limit : used + 1 + w <= limit) {
      line = used === 0 ? word : line + ' ' + word;
      used += used === 0 ? w : 1 + w;
      continue;
    }
    flush();
    if (w <= limit) { line = word; used = w; continue; }
    let piece = '';
    let pieceW = 0;
    for (const ch of graphemes(word)) {
      const cw = charWidth(ch);
      if (pieceW + cw > limit) { lines.push(piece); piece = ''; pieceW = 0; }
      piece += ch;
      pieceW += cw;
    }
    line = piece;
    used = pieceW;
  }
  flush();
  return lines.length > 0 ? lines : [''];
}

/** Ширина строки инфо-панели: в двухколоночной раскладке — правая колонка, в одноколоночной —
 * вся внутренняя ширина кадра (правая колонка не рисуется, и диспетчеры секций дописывают
 * эти строки в левую, где `padRight` режет их по внутренней ширине). */
export function infoLineWidth(L: Layout): number {
  return L.twoColumns ? L.rightWidth : L.leftWidth;
}

/**
 * Дописывает в `lines` строку инфо-панели, перенесённую по ширине `width`: длинные значения
 * (git:-источник пакета, команда/аргументы MCP-сервера, текст ошибки) переносятся на новые
 * строки, а не обрезаются — оборванная строка теряет смысл там, где описано разрушительное
 * действие. Перенос — по видимым клеткам (`wrapVisible`) и ДО стилей: в переносимом тексте
 * нет ANSI, и каждый кусок получает тот же стиль, что и целая строка. `width <= 0`
 * (патологическая раскладка) — дописывает как есть: хвост отрежет кадр.
 */
export function pushInfoLines(lines: string[], text: string, width: number, style?: (s: string) => string): void {
  const styled = style === undefined ? (s: string): string => s : style;
  if (width <= 0) {
    lines.push(styled(text));
    return;
  }
  for (const piece of wrapVisible(text, width)) lines.push(styled(piece));
}

export type TabBarPlan = { mode: 'full' | 'short' | 'minimal'; sep: number };

const SEP_FULL = 4;
const SEP_SHORT = 2;

function rowWidth(names: string[], sep: number): number {
  return names.reduce((n, name) => n + wordWidth(name), 0) + Math.max(0, names.length - 1) * sep;
}

/** Полные имена → короткие имена → «активная вкладка N/M»: выбор по внутренней ширине кадра. */
export function tabBarPlan(full: string[], short: string[], inner: number): TabBarPlan {
  if (rowWidth(full, SEP_FULL) + 2 <= inner) return { mode: 'full', sep: SEP_FULL };
  if (rowWidth(short, SEP_SHORT) + 2 <= inner) return { mode: 'short', sep: SEP_SHORT };
  return { mode: 'minimal', sep: SEP_SHORT };
}

export function tabLabel(tab: Tab, lang: string, mode: TabBarPlan['mode']): string {
  return mode === 'full' ? t(lang, TAB_KEYS[tab]) : t(lang, TAB_SHORT_KEYS[tab]);
}

/** Строка таб-бара: содержимое внутренней части кадра (рамочные `│` добавляет render). */
export function tabBarRow(state: AppState, lang: string, inner: number, useColor: boolean): string {
  const tabs = tabsOf(state);
  const full = tabs.map((tab) => t(lang, TAB_KEYS[tab]));
  const short = tabs.map((tab) => t(lang, TAB_SHORT_KEYS[tab]));
  const plan = tabBarPlan(full, short, inner);
  const active = tabs.indexOf(state.tab);
  const mark = (label: string): string =>
    c(ANSI.bright, useColor) + c(ANSI.bold, useColor) + label + c(ANSI.reset, useColor);
  if (plan.mode === 'minimal') {
    return padRight(mark(`${tabLabel(tabs[active], lang, 'short')} ${active + 1}/${tabs.length}`), inner);
  }
  const names = plan.mode === 'full' ? full : short;
  const sep = ' '.repeat(plan.sep);
  return padRight(
    names.map((name, i) => (i === active ? mark(`[${name}]`) : c(ANSI.dim, useColor) + name + c(ANSI.reset, useColor))).join(sep),
    inner,
  );
}

export interface RenderArgs {
  state: AppState;
  envs: Environment[];
  root: string;
  width: number;
  height: number;
  useColor: boolean;
  status: string | null;
  /** Снимок `.trash` корня: число записей в списке окружений и содержимое суб-экрана корзины. */
  trashEntries?: TrashEntry[];
}

const TAB_KEYS = { envs: 'tab.envs', extensions: 'tab.extensions', mcp: 'tab.mcp', settings: 'tab.settings', update: 'tab.update', about: 'tab.about' } as const;
const TAB_SHORT_KEYS = { envs: 'tab.envs.short', extensions: 'tab.extensions.short', mcp: 'tab.mcp.short', settings: 'tab.settings.short', update: 'tab.update.short', about: 'tab.about.short' } as const;

/** Число хромовых строк: таб-бар + разделитель + футер из двух строк. */
const CHROME_ROWS = 4;
/** Минимальная внутренняя ширина для полной легенды статус-строки. */
const LEGEND_WIDE_MIN = 49;
/** Максимальная длина имени пакета в списках (дальше — многоточие). */
export const PKG_NAME_MAX = 22;
/** Максимальная длина имени пакета в пикере каталога (дальше — многоточие). */
const CATALOG_NAME_MAX = 24;

/**
 * Смещение окна для списка длиннее кадра: верх стоит, пока курсор не
 * достигнет последней видимой строки, затем окно скроллится и курсор
 * удерживается на нижней границе. Курсора нет (−1) или список короткий — 0.
 */
export function scrollTop(cursorRow: number, len: number, height: number): number {
  if (cursorRow < 0 || len <= height) return 0;
  return Math.max(0, Math.min(cursorRow - (height - 1), len - height));
}

/**
 * Контекст секций из размеров кадра: ЕДИНОЕ место, где производные размеры (`inner`,
 * `contentRows`, `twoCol`) считаются из `width`/`height`.
 *
 * Тесты секций строят свой Ctx этой же функцией (`test/helpers-ctx.ts`). Своя арифметика
 * в тесте (`inner = width - 2`, `contentRows = height - 4`) ничем не связана с источником:
 * при изменении числа служебных строк кадра такие тесты остаются зелёными на раскладке,
 * которой больше нет.
 */
export function frameCtx(a: Pick<RenderArgs, 'state' | 'envs' | 'root' | 'width' | 'height' | 'useColor'>): Ctx {
  const L = computeLayout({ width: a.width, height: a.height });
  // «О программе» — центрированный текст на всю ширину, двухколоночная сетка его режет пополам
  // «О программе» и «Обновление» — текст на всю ширину: двухколоночная сетка их режет пополам
  const twoCol = L.twoColumns && a.state.tab !== 'about' && a.state.tab !== 'update';
  return {
    state: a.state, envs: a.envs, L, useColor: a.useColor,
    inner: a.width - 2,
    contentRows: a.height - CHROME_ROWS, // таб-бар(1) + разделитель(1) + футер(2)
    twoCol, root: a.root, lang: a.state.language,
  };
}

export function render(a: RenderArgs): string {
  const { state, envs, width, height, useColor } = a;

  if (width < NARROW_MIN || height < LOW_MIN) {
    return center(t(state.language, 'terminal.too-small'), width);
  }

  const ctx = frameCtx(a);
  const { L, twoCol, inner, contentRows } = ctx;
  const lines: string[] = [];

  // Таб-бар
  const tabRow = tabBarRow(state, state.language, inner, useColor);
  const tabWide = wideCount(tabRow);
  lines.push('│' + padRight(tabRow, inner) + (tabWide > 0 ? cupBorder(1, width) : '') + '│');

  // Разделитель под таб-баром
  if (twoCol) {
    lines.push('├' + '─'.repeat(L.leftWidth) + '┬' + '─'.repeat(L.rightWidth) + '┤');
  } else {
    lines.push('├' + '─'.repeat(inner) + '┤');
  }

  const section = state.sub === 'create' && state.create
    ? renderCreate(state.create, ctx)
    : state.tab === 'envs'
      ? state.clone !== null
        ? renderCloneTab(state.clone, envs.find((e) => e.name === state.clone!.srcName), ctx)
        : state.trash !== null
          ? renderTrashTab(state.trash, a.trashEntries ?? [], ctx)
          : renderEnvList(envs, state, ctx, a.trashEntries?.length ?? 0)
    : state.tab === 'extensions' ? renderExtTab(state.ext, ctx)
    : state.tab === 'mcp' ? renderMcpTab(state.mcp, ctx)
    : state.tab === 'settings' ? renderSettings(state, ctx)
    : state.tab === 'update' && state.updateUi !== null && state.selfUpdate !== null
      ? renderUpdateTab(state.selfUpdate, state.updateUi, ctx)
      : renderAbout(ctx);
  const { left, right, cursorRow } = section;
  const top = scrollTop(cursorRow, left.length, contentRows);

  for (let i = 0; i < contentRows; i++) {
    const row = i + 3; // таб-бар(1) + разделитель(2) + строка контента
    if (twoCol) {
      const lRaw = left[top + i] ?? '';
      const rRaw = i < right.length ? right[i] : '';
      const dl = wideCount(lRaw);
      const dr = wideCount(rRaw);
      const l = padRight(lRaw, L.leftWidth);
      const r = padRight(rRaw, L.rightWidth);
      const hl = state.tab === 'envs' && state.sub === null && state.focus === 'left' && useColor;
      const hr = state.tab === 'envs' && state.sub === null && state.focus === 'right' && useColor;
      const bl = c(ANSI.bold, hl) + '│' + c(ANSI.reset, hl);
      const bm = c(ANSI.bold, hl || hr) + '│' + c(ANSI.reset, hl || hr);
      const br = c(ANSI.bold, hr) + '│' + c(ANSI.reset, hr);
      const cupM = dl > 0 ? cupBorder(row, L.leftWidth + 2) : '';
      const cupR = dr > 0 ? cupBorder(row, width) : '';
      lines.push(bl + l + cupM + bm + r + cupR + br);
    } else {
      const lRaw = left[top + i] ?? '';
      const d = wideCount(lRaw);
      const l = padRight(lRaw, inner);
      lines.push('│' + l + (d > 0 ? cupBorder(row, width) : '') + '│');
    }
  }

  lines.push(...renderFooter(a, inner, contentRows + 3, contentRows + 4));

  return lines.join('\n');
}

/** Версия приложения — из package.json (общая точка правды с проверкой обновления). */
const VERSION = installedVersion();
const SUPPORT_URL = 'https://boosty.to/devmaksi';
/** Вкладка «О программе»: центрированный блок на всю ширину. */
function renderAbout(ctx: Ctx): Section {
  const block = [
    c(ANSI.bold, ctx.useColor) + `pi-env ${VERSION}` + c(ANSI.reset, ctx.useColor),
    t(ctx.lang, 'about.subtitle'),
    '',
    t(ctx.lang, 'about.support'),
    SUPPORT_URL,
    t(ctx.lang, 'about.keys'),
  ];
  const top = Math.max(0, Math.floor((ctx.contentRows - block.length) / 2));
  const left: string[] = [];
  for (let i = 0; i < ctx.contentRows; i++) {
    left.push(i - top >= 0 && i - top < block.length ? center(block[i - top], ctx.inner) : '');
  }
  return { left, right: [], cursorRow: -1 };
}

/** Статус-строка: легенда (или статус) + вторая легенда. */
function renderFooter(a: RenderArgs, inner: number, row1: number, row2: number): string[] {
  const legend1 = inner >= LEGEND_WIDE_MIN ? t(a.state.language, 'footer.legend1') : t(a.state.language, 'footer.legend1.narrow');
  const legend2 = t(a.state.language, 'footer.legend2');
  const f2text = a.status !== null ? a.status : legend2;
  const f1 = c(ANSI.dim, a.useColor) + legend1 + c(ANSI.reset, a.useColor);
  const f2 = (a.status !== null ? c(ANSI.bold, a.useColor) : c(ANSI.dim, a.useColor)) + f2text + c(ANSI.reset, a.useColor);
  const line = (text: string, styled: string, row: number): string => {
    const d = wideCount(text);
    if (d === 0) return '│' + padRight(styled, inner) + '│';
    return '│' + padRight(styled, inner) + cupBorder(row, a.width) + '│';
  };
  return [line(legend1, f1, row1), line(f2text, f2, row2)];
}

/** Имя с многоточием при превышении длины (обрез по кодowym точкам: пара суррогатов не режется). */
export function truncateName(name: string, max: number): string {
  return charCount(name) > max ? [...name].slice(0, max - 1).join('') + '…' : name;
}

/** Строка списка: «> » у курсорной, «  » у остальных; курсорная строка инвертируется. */
export function listRow(i: number, cursor: number, text: string, w: number, useColor: boolean): string {
  const line = (i === cursor ? '> ' : '  ') + text;
  return i === cursor ? c(ANSI.inverse, useColor) + padRight(line, w) + c(ANSI.reset, useColor) : line;
}

/** Инфо-панель пакета для правой колонки. */
/** Инфо-панель MCP-сервера для правой колонки. */
export function mcpInfoLines(
  s: McpServer | null,
  L: Layout,
  useColor: boolean,
  lang: string = 'ru',
  live: McpLiveStatus | null = null,
): string[] {
  // Строки переносятся по ширине панели (`pushInfoLines`), а не режутся: команда/аргументы
  // сервера и ошибки могут быть длинными, и оборванный хвост теряет смысл.
  const width = infoLineWidth(L);
  // Имя сервера переносится по ширине панели, а не режется: длинное имя обрезало бы хвост
  // идентификатора (тот же класс, что у команды/аргументов ниже). Стиль — каждый кусок отдельно.
  const lines: string[] = [];
  pushInfoLines(lines, s?.name ?? live?.name ?? '', width, (x): string => c(ANSI.bold, useColor) + x + c(ANSI.reset, useColor));
  if (s !== null) {
    pushInfoLines(lines, t(lang, 'mcp.info.type', { v: s.type }), width);
    if (s.type === 'stdio') {
      const cmd = [s.command ?? '', ...s.args].filter((x) => x !== '').join(' ');
      if (cmd !== '') pushInfoLines(lines, t(lang, 'mcp.info.command', { v: cmd }), width);
      for (const [k, v] of Object.entries(s.env)) pushInfoLines(lines, t(lang, 'mcp.info.env', { v: k + '=' + v }), width);
      if (s.cwd !== undefined) pushInfoLines(lines, t(lang, 'mcp.info.cwd', { v: s.cwd }), width);
    } else if (s.url !== undefined) {
      pushInfoLines(lines, t(lang, 'mcp.info.url', { v: s.url }), width);
    }
    if (s.exposure !== undefined) pushInfoLines(lines, t(lang, 'mcp.info.exposure', { v: s.exposure }), width);
    if (s.enabled !== undefined) lines.push(t(lang, 'mcp.info.enabled', { m: s.enabled ? '✓' : '—' }));
    if (s.description !== undefined) pushInfoLines(lines, s.description, width);
  }
  if (live !== null) {
    const state = t(lang, ('mcp.state.' + live.state) as StrKey, { n: live.tools.length });
    lines.push(t(lang, 'mcp.info.state', { v: state }));
    if (s === null && live.transport !== '') pushInfoLines(lines, t(lang, 'mcp.info.transport', { v: live.transport }), width);
    if (live.error !== undefined) pushInfoLines(lines, t(lang, 'mcp.info.error', { v: live.error }), width);
    if (live.override !== undefined) pushInfoLines(lines, t(lang, 'mcp.info.override', { v: live.override }), width);
  }
  return lines;
}

export function pkgInfoLines(p: PkgItem, check: PkgCheck, latest: Record<string, string>, L: Layout, useColor: boolean, lang: string = 'ru'): string[] {
  // Строки переносятся по ширине панели (`pushInfoLines`), а не режутся: длинный git:-источник
  // резался padRight и в правой колонке, и в левой (одноколоночная раскладка), и хвост терялся.
  const width = infoLineWidth(L);
  // Имя пакета переносится по ширине панели, а не режется: длинное scoped-имя теряет хвост,
  // если его печатать сырым push (тот же класс, что у pkg.source ниже).
  const lines: string[] = [];
  pushInfoLines(lines, p.name, width, (x): string => c(ANSI.bold, useColor) + x + c(ANSI.reset, useColor));
  pushInfoLines(lines, t(lang, 'pkg.source', { v: p.source }), width);
  pushInfoLines(lines, t(lang, 'pkg.version', { v: p.version ?? '—' }), width);
  pushInfoLines(lines, updateLine(p, check, latest, lang), width);
  // Строка счётчиков не переносится: `wrapVisible` сворачивает двойной пробел-разделитель,
  // а длина её ограничена числами.
  lines.push(t(lang, 'pkg.extensions', { n: p.extensions.length }) + '  ' + t(lang, 'pkg.skills', { n: p.skills.length }));
  if (p.description) pushInfoLines(lines, p.description, width);
  return lines;
}

/** Пикер каталога pi.dev: список слева и инфо-панель справа (общий для вкладки и формы). */
export function catalogPickerLines(
  pkgs: CatalogPkg[],
  query: string,
  status: 'idle' | 'loading' | 'ready' | 'error',
  cursor: number,
  L: Layout,
  useColor: boolean,
  progress: { loaded: number; total: number } | null,
  lang: string = 'ru',
): { left: string[]; right: string[] } {
  const left: string[] = [];
  const right: string[] = [];
  left.push(t(lang, 'picker.search', { q: query }));
  if (query.trim() !== '') right.push(t(lang, 'picker.found', { n: pkgs.length }));
  if (status === 'loading') {
    const text = progress !== null
      ? t(lang, 'picker.loading.progress', { loaded: progress.loaded, total: progress.total })
      : t(lang, 'picker.loading');
    left.push(c(ANSI.dim, useColor) + text + c(ANSI.reset, useColor));
  } else if (status === 'error') {
    left.push(c(ANSI.bold, useColor) + t(lang, 'picker.error') + c(ANSI.reset, useColor));
  } else {
    if (pkgs.length === 0) {
      const empty = query.trim() !== '' ? t(lang, 'picker.nothing') : t(lang, 'empty');
      left.push(c(ANSI.dim, useColor) + empty + c(ANSI.reset, useColor));
    }
    pkgs.forEach((p, i) => left.push(listRow(i, cursor, truncateName(p.name, CATALOG_NAME_MAX), L.leftWidth, useColor)));
    const cur = pkgs[cursor];
    if (cur !== undefined) {
      // Строки переносятся по ширине панели (`pushInfoLines`), а не режутся: длинное имя
      // (scoped), типы, автор и команда установки с длинным/scoped именем резались padRight
      // на границе колонки — терялся хвост, а хвост команды часть синтаксиса, который
      // пользователь копирует. infoLineWidth даёт правую колонку в двухколоночной и всю
      // внутреннюю ширину кадра в одноколоночной (секция дописывает эти строки в левую,
      // где padRight режет по inner). Строка счётчика загрузок НЕ переносится: её длина
      // ограничена числом и колонку не переполняет (тот же прецедент, что в pkgInfoLines).
      const width = infoLineWidth(L);
      pushInfoLines(right, cur.name, width, (s): string => c(ANSI.bold, useColor) + s + c(ANSI.reset, useColor));
      if (cur.types.length > 0) pushInfoLines(right, t(lang, 'picker.types', { v: cur.types.join(', ') }), width);
      right.push(t(lang, 'picker.downloads', { n: cur.downloads }));
      if (cur.author !== null) pushInfoLines(right, t(lang, 'picker.author', { v: cur.author }), width);
      // Описание переносится по ширине панели, а не режется: в одноколоночной раскладке
      // rightWidth = 0, и truncateVisible(desc, -1) возвращал пустую строку — описание терялось
      // молча.
      if (cur.description !== null) pushInfoLines(right, cur.description, width);
      pushInfoLines(right, 'pi install npm:' + cur.name, width);
      right.push(c(ANSI.dim, useColor) + t(lang, 'picker.hint.install') + c(ANSI.reset, useColor));
    }
  }
  return { left, right };
}

function isPinned(source: string): boolean {
  // npm:name@ver или npm:@scope/name@ver; скоуп без версии — не pinned
  return new RegExp('^npm:(?:@[^/]+/)?[^@]+@[^@/]+$').test(source);
}

export function pkgMarker(p: PkgItem, check: PkgCheck, latest: Record<string, string>, lang: string = 'ru'): string {
  if (isPinned(p.source)) return t(lang, 'pkg.pinned');
  if (!p.source.startsWith('npm:')) return t(lang, 'pkg.local');
  if (check === 'checking') return '…';
  if (check === 'error') return '?';
  const latestVer = latest[p.name];
  return latestVer !== undefined && latestVer !== p.version ? '↑ ' + latestVer : '·';
}

/**
 * Маркер пакета в форме окружения: карта outdated строится по npm-каталогу
 * самого окружения, поэтому наличие имени в карте = обновление доступно
 * (версию каталога main-агента сравнивать нельзя).
 * Актуальны: «·» у пакета каталога, «в окружении» у env-only.
 */
export function formPkgMarker(
  source: string,
  name: string,
  inCatalog: boolean,
  check: PkgCheck,
  latest: Record<string, string>,
  lang: string = 'ru',
): string {
  if (isPinned(source)) return t(lang, 'pkg.pinned');
  if (!source.startsWith('npm:')) return t(lang, 'pkg.local');
  if (check === 'checking') return '…';
  if (check === 'error') return '?';
  const latestVer = latest[name];
  return latestVer !== undefined ? '↑ ' + latestVer : inCatalog ? '·' : t(lang, 'pkg.in-env');
}

function updateLine(p: PkgItem, check: PkgCheck, latest: Record<string, string>, lang: string = 'ru'): string {
  if (isPinned(p.source)) return t(lang, 'pkg.pinned');
  if (!p.source.startsWith('npm:')) return t(lang, 'pkg.local');
  if (check === 'checking') return '…';
  if (check === 'error') return t(lang, 'pkg.check-failed');
  const latestVer = latest[p.name];
  if (latestVer !== undefined && latestVer !== p.version) return t(lang, 'pkg.update', { latest: latestVer, version: p.version ?? '?' });
  return t(lang, 'pkg.up-to-date');
}
