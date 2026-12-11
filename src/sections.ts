import { dirname } from 'node:path';
import type { Layout } from './layout.js';
import {
  enumValues,
  modelRows,
  defaultModelRef,
  mcpFormRows,
  mcpListNames,
  packageListSources,
  TEXT_ROWS,
  compVictims,
  findCompItem,
  type AppState,
  type CreateState,
  type ExtState,
  type McpFormAdd,
  type McpTab,
  type TrashState,
  type CloneState,
  type SelfUpdate,
  type UpdateUi,
  UPDATE_ROW_COMMANDS,
  storeSummaryOf,
} from './state.js';
import type { Environment } from './environments.js';
import type { PkgItem } from './catalog.js';
import { conflictSources, foreignSources, hasBrokenRoot, packageConflicts, pkgIdentity, storePackageUsage, usesPackageStore, linkedArtifactRoots } from './environments.js';
import { filterPackages } from './catalog.js';
import { liveMarker, mergeLive } from './mcp.js';
import { formatTs, trashLabel, type TrashEntry } from './trash.js';
import {
  c,
  ANSI,
  padRight,
  listRow,
  truncateName,
  visibleWidth,
  pkgInfoLines,
  pkgMarker,
  formPkgMarker,
  catalogPickerLines,
  PKG_NAME_MAX,
  mcpInfoLines,
  wrapVisible,
  pushInfoLines,
} from './render.js';
import { updateCommands } from './selfupdate.js';
import { t, nativeName, type StrKey } from './i18n.js';

/** Контекст рендера: раскладка и параметры кадра, общие для всех секций. */
export interface Ctx {
  state: AppState;
  /** Снимок окружений — из него вкладка «Расширения» считает, кто использует пакет. */
  envs: Environment[];
  L: Layout;
  useColor: boolean;
  inner: number;
  contentRows: number;
  twoCol: boolean;
  root: string;
  lang: string;
}

/**
 * Результат секции: колонки и позиция курсора.
 *
 * `cursorRow` — 0-based индекс курсорной строки в `left` (−1 — списка нет): так его понимает
 * `scrollTop`. Секция обязана брать этот индекс из строк, которые нарисовала сама
 * (`renderEnvList` — `state.selected`, списки с заголовком — `1 + курсор`, строка кнопки —
 * `left.length - 1` сразу после `push`): между списком и кнопкой стоит то строка-разделитель,
 * то строка пустого списка, и арифметика по числу элементов этого не видит.
 * Значение обязано быть НЕ МЕНЬШЕ фактического индекса строки, иначе `scrollTop` опустит окно
 * ниже курсора и строка окажется за нижней границей кадра.
 * Арифметика по курсору обёрнута в `Math.min(..., left.length - 1)`: курсор за нарисованным
 * списком (клампы редьюсеров туда не ходят — страховка секции) не выводит `cursorRow` за кадр.
 */
export interface Section {
  left: string[];
  right: string[];
  cursorRow: number;
}
/** Суб-экран создания/редактирования окружения: диспетчер по view. */
export function renderCreate(cr: CreateState, ctx: Ctx): Section {
  const r =
    cr.view === 'form' ? createForm(cr, ctx)
    : cr.view === 'packages' ? createPackages(cr, ctx)
    : cr.view === 'mcp' ? createMcp(cr, ctx)
    : cr.view === 'install' ? createInstall(cr, ctx)
    : cr.view === 'model-list' ? createModelList(cr, ctx)
    : cr.view === 'providers' || cr.view === 'models' || cr.view === 'tools' || cr.view === 'skills'
      || cr.view === 'prompts' || cr.view === 'themes'
      ? createSelects(cr, ctx)
      : busySection(CREATE_BUSY, cr.view, cr, ctx);
  if (!ctx.twoCol) r.left.push(...r.right);
  return r;
}

/** Форма создания: поля и действия. */
function createForm(cr: CreateState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const caret = cr.caret < cr.name.length
    ? cr.name.slice(0, cr.caret) + '▌' + cr.name.slice(cr.caret)
    : cr.name + '▌';
  const model = cr.provider && cr.model ? cr.provider + '/' + cr.model : cr.provider ?? '—';
  const rows = [
    t(ctx.lang, cr.main ? 'form.name-main' : 'form.name') + (cr.main ? cr.name : caret),
    t(ctx.lang, 'form.model') + model,
    t(ctx.lang, 'form.models') + modelsSummary(cr, ctx.lang),
    t(ctx.lang, 'form.store') + t(ctx.lang, ('store.' + storeSummaryOf(cr)) as StrKey),
    t(ctx.lang, 'form.tools') + cr.tools.length,
    t(ctx.lang, 'form.packages') + cr.packages.length,
    t(ctx.lang, 'form.skills') + cr.skills.length,
  ];
  if (cr.promptsLinked) rows.push(t(ctx.lang, 'form.prompts') + cr.prompts.length);
  if (cr.themesLinked) rows.push(t(ctx.lang, 'form.themes') + cr.themes.length);
  rows.push(
    t(ctx.lang, 'form.mcp') + (cr.mode === 'edit' ? cr.envMcp.length : cr.mcp.length),
    cr.done !== null ? t(ctx.lang, 'form.done') : cr.mode === 'edit' ? t(ctx.lang, 'form.save') : t(ctx.lang, 'form.create'),
  );
  if (cr.mode === 'edit' && cr.done === null && !cr.main) rows.push(t(ctx.lang, 'form.delete'));
  rows.forEach((t, i) => left.push(listRow(i, cr.cursor, t, ctx.L.leftWidth, ctx.useColor)));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'form.hint.enter') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'form.hint.space') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'form.hint.esc') + c(ANSI.reset, ctx.useColor));
  if (cr.error) pushInfoLine(right, ctx, '⚠ ' + cr.error, (s): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
  if (cr.done !== null) right.push(c(ANSI.bold, ctx.useColor) + (cr.mode === 'edit' ? t(ctx.lang, 'form.updated', { v: cr.done }) : t(ctx.lang, 'form.created', { v: cr.done })) + c(ANSI.reset, ctx.useColor));
  // Артефактные корни связаны: отметки — это состав общего каталога, а не файлы окружения.
  if (cr.artifactsLinked) right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'form.hint.marks') + c(ANSI.reset, ctx.useColor));
  // Курсор за нарисованной формой (редьюсер клампит, но секция обязана держать границу сама) —
  // страховка: последняя нарисованная строка.
  return { left, right, cursorRow: Math.min(cr.cursor, left.length - 1) };
}

/** Список пакетов окружения: маркеры, кнопки, инфо-панель. */
function createPackages(cr: CreateState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const latest = cr.latest;
  const check = cr.check;
  const sources = packageListSources(cr, ctx.state.catalog);
  left.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'pkgs.title') + c(ANSI.reset, ctx.useColor));
  if (sources.length === 0) left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'empty') + c(ANSI.reset, ctx.useColor));
  sources.forEach((src, i) => {
    const p = ctx.state.catalog.packages.find((x) => x.source === src);
    const name = p !== undefined ? p.name : src.replace(/^npm:/, '');
    const marker = formPkgMarker(src, name, p !== undefined, check, latest, ctx.lang);
    const text = (cr.packages.includes(src) ? '✓ ' : '  ') + truncateName(name, PKG_NAME_MAX) + '  ' + marker;
    left.push(listRow(i, cr.cursor, text, ctx.L.leftWidth, ctx.useColor));
  });
  const buttons: Array<[string, string]> = [['↑', t(ctx.lang, 'btn.update-all')]];
  if (cr.mode === 'edit') buttons.push(['＋', t(ctx.lang, 'btn.install')]);
  // Фактический индекс каждой кнопки в `left` (см. `Section.cursorRow`): перед кнопками стоит
  // строка пустого списка, поэтому ряд кнопки не выводится из числа пакетов.
  const buttonRows: number[] = [];
  buttons.forEach(([icon, label], j) => {
    left.push(listRow(sources.length + j, cr.cursor, icon + ' ' + label, ctx.L.leftWidth, ctx.useColor));
    buttonRows.push(left.length - 1);
  });
  const curSrc = sources[cr.cursor];
  const cur = curSrc !== undefined ? ctx.state.catalog.packages.find((x) => x.source === curSrc) : undefined;
  if (cur !== undefined) {
    right.push(...pkgInfoLines(cur, check, latest, ctx.L, ctx.useColor, ctx.lang));
    right.push(t(ctx.lang, 'pkgs.in-env', { m: cr.packages.includes(cur.source) ? '✓' : '—' }));
  } else if (curSrc !== undefined) {
    pushInfoLine(right, ctx, curSrc.replace(/^npm:/, ''), (s): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
    right.push(t(ctx.lang, 'pkgs.env-only'));
    right.push(t(ctx.lang, 'pkgs.in-env', { m: '✓' }));
  } else if (cr.cursor === sources.length) {
    right.push(t(ctx.lang, 'btn.update-all'));
    right.push('pi update --extensions');
    right.push(t(ctx.lang, 'pkgs.hint.run'));
  } else if (cr.mode === 'edit') {
    right.push(t(ctx.lang, 'install.title'));
    right.push(t(ctx.lang, 'install.catalog'));
    right.push(t(ctx.lang, 'install.hint.open'));
  }
  if (cr.error) pushInfoLine(right, ctx, '⚠ ' + cr.error, (s): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.select') + c(ANSI.reset, ctx.useColor));
  // Подсказка X — только на строке пакета каталога: `viewPackages` требует
  // `cursor < sources.length` И найденный в каталоге пакет, поэтому на кнопках
  // «Обновить все»/«Установить» и на env-only строке X ничего не удаляет.
  if (cur !== undefined) {
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.delete') + c(ANSI.reset, ctx.useColor));
  }
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.back') + c(ANSI.reset, ctx.useColor));
  // 0-based индекс курсорной строки (см. `Section.cursorRow`): заголовок занимает индекс 0,
  // поэтому строка списка `i` — это `1 + i`, а кнопки — их фактические индексы из `left`.
  // Курсор вне нарисованного списка — страховка: последняя нарисованная строка.
  const cursorRow = cr.cursor < sources.length
    ? 1 + cr.cursor
    : (buttonRows[cr.cursor - sources.length] ?? left.length - 1);
  return { left, right, cursorRow };
}

/** Пикер каталога pi.dev: установка в окружение. */
function createInstall(cr: CreateState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  left.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'install.env', { name: cr.name }) + c(ANSI.reset, ctx.useColor));
  const pkgs = filterPackages(cr.installCatalog, cr.query);
  const picker = catalogPickerLines(pkgs, cr.query, cr.installStatus, cr.cursor, ctx.L, ctx.useColor, ctx.state.catalogProgress, ctx.lang);
  left.push(...picker.left);
  right.push(...picker.right);
  if (cr.error) pushInfoLine(right, ctx, '⚠ ' + cr.error, (s): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.back') + c(ANSI.reset, ctx.useColor));
  // Список каталога начинается после заголовка окружения и строки поиска (ряд 2); курсор за
  // списком каталога — страховка: последняя нарисованная строка.
  return { left, right, cursorRow: cr.installStatus === 'ready' ? Math.min(2 + cr.cursor, left.length - 1) : -1 };
}

/** Список MCP в форме окружения: create — отметки, edit — union + copy/remove. */
function createMcp(cr: CreateState, ctx: Ctx): Section {
  if (cr.mcpAdd !== null) {
    return renderMcpForm(cr.mcpAdd, ctx, t(ctx.lang, 'mcp.form.title-env', { name: cr.name }));
  }
  const left: string[] = [];
  const right: string[] = [];
  const mainMcp = ctx.state.catalog.mcp;
  const names = cr.mode === 'edit' ? mcpListNames(cr.envMcp, mainMcp) : mainMcp.map((s) => s.name);
  const liveOf = (n: string) => cr.mcpLive?.servers.find((s) => s.name === n) ?? null;
  const liveSuffix = (n: string) => { const l = liveOf(n); return l === null ? '' : ' ' + liveMarker(l, ctx.lang); };
  const inEnv = (n: string) => cr.envMcp.some((s) => s.name === n);
  const inMain = (n: string) => mainMcp.some((s) => s.name === n);
  const title = cr.mode === 'edit' ? t(ctx.lang, 'mcp.env-title', { name: cr.name }) : t(ctx.lang, 'mcp.title');
  left.push(c(ANSI.bold, ctx.useColor) + title + c(ANSI.reset, ctx.useColor));
  if (names.length === 0) left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'empty') + c(ANSI.reset, ctx.useColor));
  names.forEach((n, i) => {
    const checked = cr.mode === 'edit' ? inEnv(n) : cr.mcp.includes(n);
    const marker = cr.mode === 'edit' && inMain(n) && !inEnv(n) ? '  ' + t(ctx.lang, 'mcp.in-main') : '';
    left.push(listRow(i, cr.cursor, (checked ? '✓ ' : '  ') + n + liveSuffix(n) + marker, ctx.L.leftWidth, ctx.useColor));
  });
  let buttonRow = -1;
  if (cr.mode === 'edit') {
    left.push(listRow(names.length, cr.cursor, '＋ ' + t(ctx.lang, 'mcp.add'), ctx.L.leftWidth, ctx.useColor));
    // Фактический индекс кнопки в `left` (см. `Section.cursorRow`): перед ней стоит строка
    // пустого списка, поэтому ряд кнопки не выводится из числа серверов.
    buttonRow = left.length - 1;
  }
  const curName = names[cr.cursor];
  if (curName !== undefined) {
    const cfg = mainMcp.find((s) => s.name === curName) ?? cr.envMcp.find((s) => s.name === curName) ?? null;
    right.push(...mcpInfoLines(cfg, ctx.L, ctx.useColor, ctx.lang, liveOf(curName)));
    if (cr.mode === 'edit') right.push(t(ctx.lang, 'mcp.in-env', { m: inEnv(curName) ? '✓' : '—' }));
  }
  if (curName === undefined && cr.mode === 'edit' && cr.cursor === names.length) {
    right.push(t(ctx.lang, 'mcp.hint.add'));
  }
  if (cr.mcpCheck === 'checking') right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.live.checking') + elapsedSuffix(ctx) + c(ANSI.reset, ctx.useColor));
  if (cr.mcpCheck === 'error') right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.live.error') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.select') + c(ANSI.reset, ctx.useColor));
  // X убирает только запись окружения (`viewMcp`: `cursor < names.length` И `inEnv(name)`),
  // поэтому на кнопке «＋ Добавить» и на сервере, которого в окружении нет, подсказки нет.
  if (cr.mode === 'edit' && curName !== undefined && inEnv(curName)) {
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.delete') + c(ANSI.reset, ctx.useColor));
  }
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.back') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.hint.refresh') + c(ANSI.reset, ctx.useColor));
  // 0-based индекс курсорной строки (см. `Section.cursorRow`): строка сервера `i` — это `1 + i`,
  // кнопка «＋ Добавить» — её фактический индекс `buttonRow` (он есть только в edit-режиме).
  // Курсор вне нарисованного списка — страховка: последняя нарисованная строка.
  const cursorRow = cr.cursor < names.length ? 1 + cr.cursor : (buttonRow >= 0 ? buttonRow : left.length - 1);
  return { left, right, cursorRow };
}

/** Форма добавления MCP (общая для вкладки и формы окружения). */
export function renderMcpForm(f: McpFormAdd, ctx: Ctx, title: string): Section {
  const left: string[] = [];
  const right: string[] = [];
  const rows = mcpFormRows(f.type);
  const textRows = new Set<string>(TEXT_ROWS);
  left.push(c(ANSI.bold, ctx.useColor) + title + c(ANSI.reset, ctx.useColor));
  rows.forEach((row, i) => {
    let label = '';
    let value = '';
    switch (row) {
      case 'name':
        label = t(ctx.lang, 'form.mcp.name');
        value = f.name;
        break;
      case 'type':
        label = t(ctx.lang, 'form.mcp.type');
        value = t(ctx.lang, ('form.mcp.type.' + f.type) as StrKey);
        break;
      case 'command':
        label = t(ctx.lang, 'form.mcp.command');
        value = f.command;
        break;
      case 'args':
        label = t(ctx.lang, 'form.mcp.args');
        value = f.args;
        break;
      case 'url':
        label = t(ctx.lang, 'form.mcp.url');
        value = f.url;
        break;
      case 'env':
        label = t(ctx.lang, 'form.mcp.env');
        value = f.env;
        break;
      case 'cwd':
        label = t(ctx.lang, 'form.mcp.cwd');
        value = f.cwd;
        break;
      case 'description':
        label = t(ctx.lang, 'form.mcp.description');
        value = f.description;
        break;
      case 'exposure':
        label = t(ctx.lang, 'form.mcp.exposure');
        value = t(ctx.lang, ('form.mcp.exposure.' + (f.exposure ?? 'codemode')) as StrKey);
        break;
      case 'action':
        value = t(ctx.lang, 'form.mcp.action');
        break;
    }
    if (textRows.has(row) && i === f.cursor) {
      value = value.slice(0, f.caret) + '▌' + value.slice(f.caret);
    }
    left.push(listRow(i, f.cursor, label + value, ctx.L.leftWidth, ctx.useColor));
  });
  if (f.error) pushInfoLine(right, ctx, '⚠ ' + f.error, (s): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
  if (enumValues(rows[f.cursor]) !== null) {
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.hint.value') + c(ANSI.reset, ctx.useColor));
  }
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.hint.submit') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'form.hint.esc') + c(ANSI.reset, ctx.useColor));
  // Курсор за строками формы (редьюсер клампит, но секция обязана держать границу сама) —
  // страховка: последняя нарисованная строка.
  return { left, right, cursorRow: Math.min(1 + f.cursor, left.length - 1) };
}

/** Списки выбора: провайдер / модель / инструменты / скиллы. */
/** Значение строки «Модели»: пустой выбор — все модели каталога. */
function modelsSummary(cr: CreateState, lang: string): string {
  if (cr.modelsSel.length === 0) return t(lang, 'form.models-all');
  return `${cr.modelsSel.length}/${modelRows(cr).length}`;
}

/** Пикер моделей, доступных окружению: галки, устаревшие ссылки помечены. */
function createModelList(cr: CreateState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const rows = modelRows(cr);
  left.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'sel.models') + c(ANSI.reset, ctx.useColor));
  if (rows.length === 0) left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'empty') + c(ANSI.reset, ctx.useColor));
  const def = defaultModelRef(cr);
  rows.forEach((r, i) => {
    const mark = cr.modelsSel.includes(r.ref) ? '✓ ' : '  ';
    const note = r.missing ? '  ' + t(ctx.lang, 'form.models-missing') : r.ref === def ? '  ' + t(ctx.lang, 'form.models-default') : '';
    left.push(listRow(i, cr.cursor, mark + r.ref + note, ctx.L.leftWidth, ctx.useColor));
  });
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.select') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.back') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'sel.models.none') + c(ANSI.reset, ctx.useColor));
  if (cr.modelsSel.length > 0) {
    right.push(t(ctx.lang, 'sel.models.count', { n: cr.modelsSel.length, m: rows.length }));
  }
  // Курсор за списком моделей (редьюсер клампит, но секция обязана держать границу сама) —
  // страховка: последняя нарисованная строка.
  return { left, right, cursorRow: Math.min(1 + cr.cursor, left.length - 1) };
}

function createSelects(cr: CreateState, ctx: Ctx): Section {
  // вызывается диспетчером только для списочных view
  if (cr.view !== 'providers' && cr.view !== 'models' && cr.view !== 'tools' && cr.view !== 'skills' && cr.view !== 'prompts' && cr.view !== 'themes') {
    return { left: [], right: [], cursorRow: -1 };
  }
  const left: string[] = [];
  const right: string[] = [];
  const items: string[] =
    cr.view === 'providers' ? ctx.state.catalog.providers.map((p) => p.name)
    : cr.view === 'models' ? (ctx.state.catalog.providers.find((p) => p.name === cr.provider)?.models ?? []).map((m) => m.id)
    : cr.view === 'tools' ? cr.toolItems ?? ctx.state.catalog.tools.map((t) => t.name)
    : cr.view === 'skills' ? cr.skillItems ?? ctx.state.catalog.skills.map((sk) => sk.name)
    : cr.view === 'prompts' ? cr.promptItems
    : cr.themeItems;
  const titles = {
    providers: t(ctx.lang, 'sel.providers'),
    models: cr.provider ? t(ctx.lang, 'sel.model', { p: cr.provider }) : t(ctx.lang, 'sel.model.plain'),
    tools: t(ctx.lang, 'sel.tools'),
    skills: t(ctx.lang, 'sel.skills'),
    prompts: t(ctx.lang, 'sel.prompts'),
    themes: t(ctx.lang, 'sel.themes'),
  } as const;
  left.push(c(ANSI.bold, ctx.useColor) + titles[cr.view] + c(ANSI.reset, ctx.useColor));
  const current = cr.view === 'providers' ? cr.provider : cr.view === 'models' ? cr.model : null;
  const checked = new Set(
    cr.view === 'tools' ? cr.tools
    : cr.view === 'skills' ? cr.skills
    : cr.view === 'prompts' ? cr.prompts
    : cr.themes,
  );
  if (items.length === 0) left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'empty') + c(ANSI.reset, ctx.useColor));
  items.forEach((n, i) => {
    const sel = (current !== null && current === n) || checked.has(n);
    left.push(listRow(i, cr.cursor, (sel ? '✓ ' : '  ') + n, ctx.L.leftWidth, ctx.useColor));
  });
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.select') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.back') + c(ANSI.reset, ctx.useColor));
  // Курсор за списком выбора (редьюсер клампит, но секция обязана держать границу сама) —
  // страховка: последняя нарисованная строка.
  return { left, right, cursorRow: Math.min(1 + cr.cursor, left.length - 1) };
}

/** Суффикс «⏳ N с» для индикаторов процесса; пусто, когда секунд в состоянии нет. */
function elapsedSuffix(ctx: Ctx): string {
  return ctx.state.opSeconds === null
    ? ''
    : ' ' + t(ctx.lang, 'busy.elapsed', { sec: ctx.state.opSeconds });
}

// Заглушки и подтверждения создания: view → [текст, bold?, подсказки]
const CREATE_BUSY: Record<string, { text: (cr: CreateState, lang: string) => string; bold?: boolean; hints: StrKey[] }> = {
  'store-confirm': { text: (_cr, lang) => t(lang, 'busy.store-confirm'), bold: true, hints: ['hint.confirm', 'hint.cancel'] },
  // Синхронная операция (свои файловые переходы, не дочерний процесс): прерывать нечего.
  'store-op': { text: (_cr, lang) => t(lang, 'busy.store-op'), hints: [] },
  'confirm-delete': { text: (cr, lang) => t(lang, 'busy.delete-env', { name: cr.name }), bold: true, hints: ['hint.confirm', 'hint.cancel'] },
  'deleting': { text: (_cr, lang) => t(lang, 'busy.deleting'), hints: ['hint.cancel'] },
  'submitting': { text: (_cr, lang) => t(lang, 'busy.creating'), hints: ['hint.cancel'] },
  'confirm-remove': { text: (cr, lang) => t(lang, 'busy.delete-ext', { name: cr.removing ?? '' }), bold: true, hints: ['hint.confirm', 'hint.cancel'] },
  'removing': { text: (_cr, lang) => t(lang, 'busy.deleting'), hints: ['hint.kill'] },
  'updating': { text: (_cr, lang) => t(lang, 'busy.updating'), hints: ['hint.kill'] },
  'installing': { text: (cr, lang) => t(lang, 'busy.installing', { name: cr.installing ?? '' }), hints: ['hint.kill'] },
  'mcp-op': {
    text: (cr, lang) => (cr.mcpOp?.kind === 'remove' ? t(lang, 'busy.mcp-deleting') : t(lang, 'busy.mcp-add', { name: cr.mcpOp?.name ?? '' })),
    hints: ['hint.back'],
  },
  'mcp-submitting': { text: (cr, lang) => t(lang, 'busy.mcp-add', { name: cr.mcpAdd?.name ?? '' }), hints: ['hint.kill'] },
  'mcp-confirm-remove': { text: (cr, lang) => t(lang, 'busy.mcp-remove', { name: cr.removingMcp ?? '' }), bold: true, hints: ['hint.confirm', 'hint.cancel'] },
};

function busySection<S>(
  busy: Record<string, { text: (s: S, lang: string) => string; bold?: boolean; hints: StrKey[]; extra?: (s: S, ctx: Ctx) => string[] }>,
  view: string,
  s: S,
  ctx: Ctx,
): Section {
  const b = busy[view];
  // Заголовок переносится по ширине колонки, а не режется: текст несёт имя предмета/пакета,
  // которое может быть длинным, а это первая строка, которую читает пользователь перед
  // подтверждением (находка 2 ревью c446cdf — тот же класс, что инфо-панель). busySection
  // общая для всех busy-видов: у коротких текстов перенос даёт один кусок, кадр не меняется.
  const width = ctx.twoCol ? ctx.L.leftWidth : ctx.inner;
  const style = (piece: string): string => c(b.bold ? ANSI.bold : ANSI.dim, ctx.useColor) + piece + c(ANSI.reset, ctx.useColor);
  const left = wrapVisible(b.text(s, ctx.lang) + elapsedSuffix(ctx), width).map(style);
  left.push(...(b.extra?.(s, ctx) ?? []));
  const right = b.hints.map((h) => c(ANSI.dim, ctx.useColor) + t(ctx.lang, h) + c(ANSI.reset, ctx.useColor));
  return { left, right, cursorRow: -1 };
}

/** Число позиций секции детализации, показываемых в инфо-панели. */
const MAX_DETAIL_ITEMS = 4;

/** Строка детализации: какие артефактные корни окружение берёт из хранилища. */
function pushArtifactRoots(d: Environment['details'], right: string[], ctx: Ctx): void {
  const roots = linkedArtifactRoots(d);
  if (roots.length === 0) return;
  right.push(t(ctx.lang, 'envs.artifacts', { v: t(ctx.lang, 'envs.artifacts-store') }));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'envs.artifacts.list', { v: roots.join(', ') }) + c(ANSI.reset, ctx.useColor));
  // `agents/` — исключение: pi читает состав только у четырёх корней, поэтому этот делится
  // каталогом целиком, и снять в нём отдельный предмет нельзя.
  if (roots.includes('agents')) {
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'envs.artifacts.agents') + c(ANSI.reset, ctx.useColor));
  }
}

/** Секция детализации: счётчик + до MAX_DETAIL_ITEMS позиций, дальше «+N ещё». */
function detailSection(title: string, items: string[], lines: string[], w: number, lang: string): void {
  lines.push(title + ': ' + items.length);
  for (const it of items.slice(0, MAX_DETAIL_ITEMS)) {
    lines.push('  ' + truncateName(it, Math.max(8, w - 4)));
  }
  if (items.length > MAX_DETAIL_ITEMS) {
    lines.push('  ' + t(lang, 'detail.more', { n: items.length - MAX_DETAIL_ITEMS }));
  }
}

/**
 * Проблемы конфигурации окружения (битые settings.json/mcp.json, неразобранные записи):
 * тексты для инфо-панели; непустой список даёт маркер `⚠` у имени в списке.
 */
function envProblems(d: Environment['details'], lang: string): string[] {
  const out: string[] = [];
  if (d.settingsError) out.push(t(lang, 'envs.problem.settings', { v: d.settingsError }));
  if (d.mcpError) out.push(t(lang, 'envs.problem.mcp', { v: d.mcpError }));
  if (d.mcpSkipped.length > 0) out.push(t(lang, 'envs.problem.mcp-skipped', { v: d.mcpSkipped.join(', ') }));
  if (d.modelsLink === 'broken') out.push(t(lang, 'envs.problem.models'));
  else if (d.modelsLink === 'unreadable') out.push(t(lang, 'envs.problem.models-unreadable'));
  const brokenRoots = Object.entries(d.rootLinks).filter(([, s]) => s === 'broken').map(([r]) => r);
  if (brokenRoots.length > 0) out.push(t(lang, 'envs.problem.store', { v: brokenRoots.join(', ') }));
  // Связь цела, но путь хранилища не читается: это тоже проблема (⚠ и строка инфо-панели).
  // «Проблем нет» означало бы, что всё в порядке, а «связь оборвана» — послало бы к `R`,
  // который права не чинит.
  const unreadableRoots = Object.entries(d.rootLinks).filter(([, s]) => s === 'unreadable').map(([r]) => r);
  if (unreadableRoots.length > 0) out.push(t(lang, 'envs.problem.store-unreadable', { v: unreadableRoots.join(', ') }));
  if (d.missingPackages.length > 0) out.push(t(lang, 'envs.problem.missing', { v: d.missingPackages.join(', ') }));
  if (d.artifactConflicts.length > 0) out.push(t(lang, 'envs.problem.artifact', { v: d.artifactConflicts.join(', ') }));
  return out;
}

/**
 * Подсказка к строке «артефакты не переехали»: где копия (снимок в <store>) и что снимает
 * метку. Сама строка перечисляет только имена — без подсказки пользователь не знает, что
 * делать с `⚠` (карточка b96e85d3, follow-up b975de9f): `R` чинит только связи.
 * Текст длинный — переносится по ширине панели (`pushInfoLine`), сырая печать резала бы хвост.
 */
function pushArtifactConflictHint(right: string[], ctx: Ctx, d: Environment['details']): void {
  if (d.artifactConflicts.length === 0 || d.storeDir === null) return;
  const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  pushInfoLine(right, ctx, t(ctx.lang, 'envs.problem.artifact.hint', { v: d.storeDir }), dim);
}

/**
 * Подпись строки окружения: обычно — имя каталога; основной агент вне `<root>` —
 * ярлык; основной агент, который и так лежит в `<root>`, — своё имя и пометка.
 */
function envRowLabel(e: Environment, ctx: Ctx): string {
  if (e.main !== true) return e.name;
  return dirname(e.path) === ctx.root ? `${e.name} · ${t(ctx.lang, 'envs.row-main')}` : t(ctx.lang, 'envs.main');
}

/**
 * Вкладка «Окружения»: список + инфо-панель выбранного. В одноколоночной раскладке
 * правая колонка сливается в левую (тот же паттерн, что у `renderExtTab`/`renderMcpTab`):
 * иначе вся инфо-панель проблем (`envs.problem.*`, подсказка конфликта артефактов) была
 * невидима в узком терминале — карточка «Инфо-панель вкладки «Окружения» в одноколоночной
 * раскладке». Ширина детализации — колонки под раскладку: в узкой строки идут в левую,
 * где `padRight` режет по внутренней ширине кадра.
 */
export function renderEnvList(envs: Environment[], state: AppState, ctx: Ctx, trashCount: number): Section {
  const left: string[] = [];
  const right: string[] = [];
  interface Row { text: string; selected: boolean; isSep: boolean }
  const rows: Row[] = [];
  envs.forEach((e, i) => {
    rows.push({ text: (i === state.selected ? '> ' : '  ') + envRowLabel(e, ctx) + (envProblems(e.details, ctx.lang).length > 0 ? ' ⚠' : ''), selected: i === state.selected, isSep: false });
    if (i === envs.length - 1) {
      rows.push({ text: '─'.repeat(ctx.L.leftWidth - 2), selected: false, isSep: true });
    }
  });
  rows.push({ text: (state.selected === envs.length ? '> ' : '  ') + t(ctx.lang, 'form.create'), selected: state.selected === envs.length, isSep: false });
  rows.push({
    text: (state.selected === envs.length + 1 ? '> ' : '  ') + t(ctx.lang, 'envs.trash', { n: trashCount }),
    selected: state.selected === envs.length + 1,
    isSep: false,
  });

  for (const r of rows) {
    if (r.isSep) {
      left.push(c(ANSI.dim, ctx.useColor) + r.text + c(ANSI.reset, ctx.useColor));
    } else if (r.selected) {
      left.push(c(ANSI.inverse, ctx.useColor) + padRight(r.text, ctx.L.leftWidth) + c(ANSI.reset, ctx.useColor));
    } else {
      left.push(r.text);
    }
  }

  if (state.selected === envs.length + 1) {
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'envs.trash', { n: trashCount }) + c(ANSI.reset, ctx.useColor));
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'envs.trash.pick') + c(ANSI.reset, ctx.useColor));
  } else if (state.selected < envs.length) {
    const e = envs[state.selected];
    const d = e.details;
    right.push(c(ANSI.bold, ctx.useColor) + envRowLabel(e, ctx) + c(ANSI.reset, ctx.useColor));
    // Путь переносится по ширине панели, а не режется padRight: глубокий каталог
    // (PI_ENV_ROOT вне корня) легко длиннее колонки — тот же класс, что у строк проблем.
    pushInfoLine(right, ctx, t(ctx.lang, 'envs.path', { v: e.path }));
    if (e.main === true) right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'envs.main-note') + c(ANSI.reset, ctx.useColor));
    right.push('settings.json ' + (d.settingsError ? '⚠' : d.hasSettings ? '✓' : '—'));
    right.push(t(ctx.lang, 'form.model') + (d.model ?? '—'));
    if (d.modelsLink === 'linked') {
      right.push(t(ctx.lang, 'envs.models', { v: t(ctx.lang, 'envs.models-store') }));
    }
    if (usesPackageStore(d)) {
      right.push(t(ctx.lang, 'envs.pkgs', { v: t(ctx.lang, 'envs.pkgs-store') }));
    }
    pushArtifactRoots(d, right, ctx);
    // Строки проблем переносятся по ширине панели, а не режутся padRight: текст ошибки
    // JSON.parse несёт сниппет содержимого (легко > 40 клеток), списки mcpSkipped и
    // missingPackages длинные — хвост терялся бы в двухколоночной раскладке (тот же класс,
    // что закрыт для ext/mcp/create: перенос через pushInfoLine по ширине панели).
    const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
    for (const problem of envProblems(d, ctx.lang)) pushInfoLine(right, ctx, problem, dim);
    pushArtifactConflictHint(right, ctx, d);
    const detailW = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    detailSection(t(ctx.lang, 'envs.tools'), d.tools, right, detailW, ctx.lang);
    detailSection(t(ctx.lang, 'envs.skills'), d.skills, right, detailW, ctx.lang);
    detailSection(t(ctx.lang, 'envs.extensions'), d.packages.map((s) => s.replace(/^npm:/, '')), right, detailW, ctx.lang);
    detailSection(t(ctx.lang, 'envs.mcp'), d.mcp, right, detailW, ctx.lang);
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'envs.hint.edit') + c(ANSI.reset, ctx.useColor));
    right.push(c(ANSI.dim, ctx.useColor)
      + t(ctx.lang, e.main === true ? 'envs.hint.clone-main' : 'envs.hint.clone') + c(ANSI.reset, ctx.useColor));
  } else {
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'envs.pick') + c(ANSI.reset, ctx.useColor));
  }
  // Курсор за нарисованным списком (редьюсер клампит, но секция обязана держать границу сама) —
  // страховка: последняя нарисованная строка.
  // Слияние в одноколоночной раскладке — ДО страховки курсора: за списком она обязана
  // держать последнюю НАРИСОВАННУЮ строку, а после слияния это последняя строка панели.
  const r = { left, right, cursorRow: 0 };
  if (!ctx.twoCol) r.left.push(...r.right);
  r.cursorRow = Math.min(
    state.selected < envs.length
      ? state.selected
      : envs.length === 0 ? state.selected          // сепаратора нет: 0 → «Создать», 1 → «Корзина»
      : state.selected + 1,                         // сепаратор сдвигает «Создать» и «Корзина»
    r.left.length - 1);
  return r;
}

/**
 * Суб-экран «Корзина»: список перенесённых окружений. Правки содержимого нет —
 * только восстановить (Enter) и удалить совсем (X + подтверждение в инфо-панели).
 * В одноколоночной раскладке инфо-панель сливается в левую — как `renderEnvList`.
 */
export function renderTrashTab(tr: TrashState, entries: TrashEntry[], ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const bold = (s: string): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  left.push(dim(t(ctx.lang, 'trash.title')));
  if (entries.length === 0) left.push(dim(t(ctx.lang, 'empty')));
  entries.forEach((e, i) => {
    left.push(listRow(i, tr.cursor, trashLabel({ ...e, name: truncateName(e.name, PKG_NAME_MAX) }), ctx.L.leftWidth, ctx.useColor));
  });
  if (entries.length > 0) left.push(dim('─'.repeat(ctx.L.leftWidth - 2)));

  const asked = tr.confirm === null ? undefined : entries.find((e) => e.dirName === tr.confirm);
  const cur = entries[tr.cursor];
  if (tr.confirm !== null) {
    const name = asked !== undefined ? asked.name : (tr.confirm.split('@')[0] ?? tr.confirm);
    right.push(bold(t(ctx.lang, 'busy.trash-delete', { name })));
    right.push(dim(t(ctx.lang, 'hint.confirm')));
    right.push(dim(t(ctx.lang, 'hint.cancel')));
  } else if (cur !== undefined) {
    right.push(bold(cur.kind === 'file' && cur.fileName ? `${cur.name} · ${cur.fileName}` : cur.name));
    if (cur.kind === 'file' && cur.fileName) right.push(t(ctx.lang, 'trash.file', { v: cur.fileName }));
    right.push(t(ctx.lang, 'trash.deleted-at', { v: cur.ts === null ? '—' : formatTs(cur.ts) }));
    pushInfoLine(right, ctx, t(ctx.lang, 'envs.path', { v: cur.path }));
    right.push(dim(t(ctx.lang, 'hint.trash-restore')));
    right.push(dim(t(ctx.lang, 'hint.trash-delete')));
  } else {
    right.push(dim(t(ctx.lang, 'hint.back')));
  }
  // Слияние в одноколоночной раскладке — ДО страховки курсора: за списком она обязана
  // держать последнюю НАРИСОВАННУЮ строку, а после слияния это строка панели (паттерн renderEnvList).
  const r = { left, right, cursorRow: entries.length === 0 ? -1 : 1 + Math.min(tr.cursor, entries.length - 1) };
  if (!ctx.twoCol) r.left.push(...r.right);
  return r;
}

/**
 * Суб-экран «Клонирование окружения»: имя копии слева, инфо-панель источника справа
 * (в одноколоночной раскладке сливается в левую — как `renderEnvList`).
 * Содержимое источника показывается как есть (оно и копируется как есть), списки
 * обрезаны по 4 позиции — как в детализации окружения.
 */
export function renderCloneTab(cl: CloneState, source: Environment | undefined, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const bold = (s: string): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const caret = cl.caret < cl.name.length
    ? cl.name.slice(0, cl.caret) + '▌' + cl.name.slice(cl.caret)
    : cl.name + '▌';
  left.push(dim(t(ctx.lang, 'clone.title')));
  left.push(dim(t(ctx.lang, 'clone.from', { name: cl.srcName })));
  left.push(dim('─'.repeat(ctx.L.leftWidth - 2)));
  left.push(listRow(0, 0, t(ctx.lang, 'form.name') + caret, ctx.L.leftWidth, ctx.useColor));
  // Длинная ошибка (текст сбоя может нести stderr) переносится по ширине левой колонки, а не
  // режется padRight: в одноколоночной раскладке leftWidth равен внутренней ширине кадра
  if (cl.error !== null) pushInfoLines(left, '⚠ ' + cl.error, ctx.L.leftWidth, dim);

  if (source !== undefined) {
    const d = source.details;
    right.push(bold(source.name));
    // Тот же перенос, что в renderEnvList: путь источника — не сырой push.
    pushInfoLine(right, ctx, t(ctx.lang, 'envs.path', { v: source.path }));
    right.push('settings.json ' + (d.settingsError ? '⚠' : d.hasSettings ? '✓' : '—'));
    right.push(t(ctx.lang, 'form.model') + (d.model ?? '—'));
    if (d.modelsLink === 'linked') {
      right.push(t(ctx.lang, 'envs.models', { v: t(ctx.lang, 'envs.models-store') }));
    }
    if (usesPackageStore(d)) {
      right.push(t(ctx.lang, 'envs.pkgs', { v: t(ctx.lang, 'envs.pkgs-store') }));
    }
    pushArtifactRoots(d, right, ctx);
    // Тот же перенос, что в renderEnvList: строки проблем — не сырой push.
    for (const problem of envProblems(d, ctx.lang)) pushInfoLine(right, ctx, problem, dim);
    pushArtifactConflictHint(right, ctx, d);
    const detailW = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    detailSection(t(ctx.lang, 'envs.tools'), d.tools, right, detailW, ctx.lang);
    detailSection(t(ctx.lang, 'envs.skills'), d.skills, right, detailW, ctx.lang);
    detailSection(t(ctx.lang, 'envs.extensions'), d.packages.map((s) => s.replace(/^npm:/, '')), right, detailW, ctx.lang);
    detailSection(t(ctx.lang, 'envs.mcp'), d.mcp, right, detailW, ctx.lang);
  }
  right.push(dim(t(ctx.lang, 'clone.info')));
  right.push(dim(t(ctx.lang, cl.pending ? 'clone.copying' : 'clone.hint.enter')));
  right.push(dim(t(ctx.lang, 'hint.cancel')));
  const r = { left, right, cursorRow: 3 };
  if (!ctx.twoCol) r.left.push(...r.right);
  return r;
}

/** Вкладка «Расширения»: диспетчер по состоянию ext. */
export function renderExtTab(ext: ExtState | null, ctx: Ctx): Section {
  const r =
    ext === null ? extList(ctx)
    : ext.view === 'catalog' ? extCatalogView(ext, ctx)
    : ext.view === 'resolve' ? extResolveView(ext, ctx)
    : ext.view === 'gap' ? extGapView(ext, ctx)
    : ext.view === 'artifacts' ? extArtifactsView(ext, ctx)
    : busySection(EXT_BUSY, ext.view, ext, ctx);
  if (!ctx.twoCol) r.left.push(...r.right);
  return r;
}

/** Вкладка «MCP»: диспетчер по состоянию mcp. */
export function renderMcpTab(mt: McpTab | null, ctx: Ctx): Section {
  const r =
    mt === null ? mcpList(ctx)
    : mt.view === 'add' && mt.form !== null
      ? renderMcpForm(mt.form, ctx, t(ctx.lang, 'mcp.form.title-main'))
      : busySection(MCP_TAB_BUSY, mt.view, mt, ctx);
  if (!ctx.twoCol) r.left.push(...r.right);
  return r;
}

// Вкладка «MCP»: список серверов main-агента + кнопка «Добавить»
function mcpList(ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const state = ctx.state;
  const entries = mergeLive(state.catalog.mcp, state.mcpLive);
  left.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'mcp.title') + c(ANSI.reset, ctx.useColor));
  if (entries.length === 0) left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'empty') + c(ANSI.reset, ctx.useColor));
  entries.forEach((e, i) => {
    const marker = e.live === null ? '' : ' ' + liveMarker(e.live, ctx.lang);
    left.push(listRow(i, state.selected, e.name + marker, ctx.L.leftWidth, ctx.useColor));
  });
  if (entries.length > 0) left.push(c(ANSI.dim, ctx.useColor) + '─'.repeat(ctx.L.leftWidth - 2) + c(ANSI.reset, ctx.useColor));
  left.push(listRow(entries.length, state.selected, '＋ ' + t(ctx.lang, 'mcp.add'), ctx.L.leftWidth, ctx.useColor));
  // Индекс строки кнопки в `left`: после заголовка идут строки списка, при непустом списке —
  // строка-разделитель, при пустом — «— пусто —». Берём из `left`, а не из арифметики по `n`
  // (арифметика и дала прошлый промах: при пустом списке кнопки ряд 2, а считалось 1).
  const buttonRow = left.length - 1;
  const cur = entries[state.selected];
  if (cur !== undefined) {
    right.push(...mcpInfoLines(cur.config, ctx.L, ctx.useColor, ctx.lang, cur.live));
  } else {
    right.push(t(ctx.lang, 'mcp.hint.add'));
  }
  if (state.mcpCheck === 'checking') right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.live.checking') + elapsedSuffix(ctx) + c(ANSI.reset, ctx.useColor));
  if (state.mcpCheck === 'error') right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.live.error') + c(ANSI.reset, ctx.useColor));
  for (const err of state.mcpLive?.errors ?? []) {
    pushInfoLine(right, ctx, t(ctx.lang, 'mcp.config.error', { v: err }), (s): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
  }
  // Подсказка X — только на строке сервера из mcp.json: на кнопке «＋ Добавить» и на живой
  // строке вне конфига (`onX` требует `entry.config !== null`) удалять нечего.
  if (cur !== undefined && cur.config !== null) {
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.delete') + c(ANSI.reset, ctx.useColor));
  }
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'mcp.hint.refresh') + c(ANSI.reset, ctx.useColor));
  const n = entries.length;
  const sel = state.selected;
  // 0-based индекс курсорной строки (см. `Section.cursorRow`): заголовок занимает индекс 0,
  // поэтому строка списка `i` — это `1 + i`, а кнопка — её фактический индекс `buttonRow`.
  const cursorRow = sel < n ? 1 + sel : buttonRow;
  return { left, right, cursorRow };
}

// Вкладка «MCP»: состояния добавления/удаления
const MCP_TAB_BUSY: Record<string, { text: (mt: McpTab, lang: string) => string; bold?: boolean; hints: StrKey[] }> = {
  'submitting': { text: (mt, lang) => t(lang, 'busy.mcp-add', { name: mt.form?.name ?? '' }), hints: ['hint.kill'] },
  'removing': { text: (_mt, lang) => t(lang, 'busy.mcp-deleting'), hints: ['hint.kill'] },
  'confirm-remove': { text: (mt, lang) => t(lang, 'busy.mcp-remove', { name: mt.removing ?? '' }), bold: true, hints: ['hint.confirm', 'hint.cancel'] },
};

/** Имя пакета по строке-объявлению реестра; объявления без строки списка отдаётся как есть. */
function nameOfSourceIn(pkgs: PkgItem[], src: string): string {
  return pkgs.find((p) => p.source === src)?.name ?? src;
}

/**
 * Размер снимка для кадра: «12.3 МБ», «512 КБ», «?» — не читается (суб-экран подтверждения
 * показывает жертву, а удаление от размера не зависит). Единицы — по языку кадра.
 */
export function formatSize(bytes: number | null, lang: string): string {
  if (bytes === null) return '?';
  const units = lang === 'ru' ? ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (i === 0 ? String(v) : v.toFixed(1)) + ' ' + units[i];
}

/**
 * Почему список вкладки пуст. Длина списка об этом не говорит: pi оставляет в реестре
 * `{"packages": []}` после удаления последнего пакета (`X` по последнему пакету, чистка
 * осиротевших), и прежняя одна ветка называла это «хранилище не подключено» с подсказкой
 * «включите хранилище» — пользователь шёл включать уже включённое.
 * Битое содержимое — не «реестр пуст» тоже: та же функция отдаёт строку, путь и причину.
 * `line` и `hint` отдаются одной функцией: строка списка и подсказка обязаны описывать одно
 * состояние, иначе метка и совет разойдутся.
 */
function storeEmptyState(ctx: Ctx): { line: StrKey; hint: StrKey; warn: boolean; path: string | null; reason: string | null } {
  // `present` — файл реестра на месте и читается; `broken` — симлинк на отсутствующую цель либо
  // запись-не-файл на пути реестра; `absent` — файла нет вовсе.
  const reg = ctx.state.storeRegistryFile;
  // Путь хранилища не читается (EACCES/EPERM: нет прав на каталог, на сам файл реестра либо
  // симлинк на нечитаемую запись): это факт о самом пути, независимый от связи окружений,
  // поэтому проверяется раньше подключённости. «Не подключено»/«включите хранилище» здесь скрыли
  // бы настоящую причину (каталог есть, его не прочесть), а «нет общего каталога» была бы
  // неправдой — корень существует, просто недоступен. Подсказка — про восстановление доступа:
  // файл на месте, и «пересоздайте вручную» вело бы к средству не по причине (пересоздание
  // без прав чтение не возвращает); ни установка, ни `R` права не чинят. Цель ссылки (если
  // она известна) показывается, как у broken-ветки ниже.
  if (reg === 'broken' && ctx.state.storeRegistryBroken?.unreadable === true) {
    return {
      line: 'ext.store.registry-broken',
      hint: 'ext.store.registry-broken.hint-unreadable',
      warn: true,
      path: ctx.state.storeRegistryBroken.target ?? null,
      reason: null,
    };
  }
  // Хранилище подключено, если окружение смотрит в общие пакетные корни (живая связь `linked`
  // или битая, которую чинит `R`) либо если на месте читаемый реестр: пустой `packages` в нём —
  // штатный след pi после удаления последнего пакета, то есть хранилище включали.
  // Нечитаемый файл сам по себе ничего не подключает: на этом пути мог встать каталог или
  // остаться ссылка после переезда `PI_ENV_STORE`, когда к хранилищу не связан никто.
  const linked = ctx.envs.some((e) => usesPackageStore(e.details));
  const brokenLinks = ctx.envs.some((e) => hasBrokenRoot(e.details));
  const storeOn = linked || brokenLinks || reg === 'present';
  // Ни связи, ни читаемого реестра: хранилище пакетов правда не подключено — лечится формой
  if (!storeOn) return { line: 'ext.store.empty', hint: 'ext.hint.store-off', warn: false, path: null, reason: null };
  // Хранилище подключено, а общего каталога пакетов нет. `R` на окружении восстанавливает связь,
  // поэтому он и подсказка про него честны только там, где связь есть (живая или битая); если
  // окружение с корнями ни одно, чинить нечего и ответ — про включение.
  if (ctx.state.storeNpmRoot === false) {
    return linked || brokenLinks
      ? { line: 'ext.store.noroot', hint: 'ext.store.noroot.hint', warn: true, path: null, reason: null }
      : { line: 'ext.store.empty', hint: 'ext.hint.store-off', warn: false, path: null, reason: null };
  }
  // Реестр на месте, но не читается: висячая симлинк-ссылка либо каталог (иная запись-не-файл)
  // на пути `<store>/settings.json`. «Реестр пуст» было бы неправдой: объявлений нет не потому,
  // что реестр пуст, а потому, что его не прочесть.
  if (reg === 'broken') {
    // Подсказка обязана вести к работающему средству (конвенция: подсказка печатается только
    // там, где клавиша что-то делает). Порядок: установка — когда pi действительно пересоздаст
    // файл по ссылке (проверено на pi 1.7.0: он пишет реестр по оборванной ссылке, лишь когда
    // каталог цели на месте и записываем; иначе код 0, «Installed» и ноль созданных файлов);
    // `R` на вкладке «Окружения» — когда состояние чинит именно он (висячая ссылка: цель
    // доказано отсутствует, `storeRegistryDanglingLink` → `repairStoreRegistry`); остальное
    // (каталог на пути, ссылка на каталог-цель, нет деталей) — ручная починка: `R` там
    // no-op, а установка ничего не создаст. Нет деталей (`null`) — тоже самая осторожная ветка.
    const info = ctx.state.storeRegistryBroken;
    const hint: StrKey = info?.installRepairs === true ? 'ext.store.registry-empty.hint'
      : info?.dangling === true ? 'ext.store.registry-broken.hint-repair'
        : 'ext.store.registry-broken.hint';
    return { line: 'ext.store.registry-broken', hint, warn: true, path: info?.target ?? null, reason: null };
  }
  // Реестр на месте и читается, но содержимое не разбирается: «реестр пуст» было бы неправдой —
  // объявлений нет не потому, что реестр пуст, а потому что его не разобрать. Строка та же, что
  // у нечитаемого реестра; путь — сам файл реестра, причина — текст сбоя разбора. Подсказка —
  // ручная починка: `pi install` битый settings.json не чинит (проверено на pi 1.8.0: код 0,
  // «Installed», предупреждение о файле и ноль перезаписей), поэтому «＋ Установить» было бы ложью.
  const corrupt = ctx.state.storeRegistryCorrupt;
  if (corrupt !== null) {
    return { line: 'ext.store.registry-broken', hint: 'ext.store.registry-broken.hint', warn: true, path: corrupt.path, reason: corrupt.error };
  }
  // Реестр и корень на месте, объявлений нет: это не поломка, так ставить `⚠` нельзя
  return { line: 'ext.store.registry-empty', hint: 'ext.store.registry-empty.hint', warn: false, path: null, reason: null };
}

// Вкладка «Расширения»: список пакетов main-агента + кнопки
function extList(ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const pkgs = ctx.state.storePackages;
  const conflicts = new Map(packageConflicts(ctx.envs).map((k) => [k.name, k]));
  // Ключ строки — идентичность её источника реестра: имя из package.json не различает
  // `npm:x` и `npm:@scope/x`, а это разные пакеты (pi кладёт их в разные `node_modules`).
  const pkey = (p: PkgItem): string => pkgIdentity(p.source);
  // Осиротевшие: объявлены реестром хранилища, но не объявлены ни одним агентом.
  // Снимок `storeOrphans` пересчитывает цикл (`run.ts`) — по нему помечены строки, считается
  // сводка и строка чистки. Своё вычисление здесь было бы вторым списком: счётчик строки
  // «Убрать осиротевшие пакеты (N)» разошёлся бы с пометками `⚠`.
  const orphansSrc = ctx.state.storeOrphans ?? [];
  const orphans = new Set(orphansSrc);
  // Снимки-сироты `<store>`: снимок `orphanSnapshots` пересчитывает цикл (`run.ts`) — по нему
  // считаются строка чистки и сводка. Своё вычисление здесь было бы вторым списком.
  const snapSrc = ctx.state.orphanSnapshots ?? [];
  // Разрыв реестра: пакет объявлен окружениями хранилища, но не установлен в нём (`S` лечит).
  const gaps = ctx.state.storeGaps ?? [];
  const gapOf = new Map(gaps.map((g) => [g.identity, g]));
  // Объявление реестра без файлов пакета в <store>/npm: строка есть, разобрать пакет нельзя.
  // Отдельный счёт — «каталог не читается» (EACCES/EPERM): файлы могут быть на месте, и
  // сводка «пакетов без файлов» скрывала бы права за отсутствием.
  const nofiles = pkgs.filter((p) => p.missing === true);
  const unreadablePkgs = pkgs.filter((p) => p.unreadable === true);
  left.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'ext.title.store') + c(ANSI.reset, ctx.useColor));
  const empty = storeEmptyState(ctx);
  if (pkgs.length === 0) {
    left.push(c(ANSI.dim, ctx.useColor) + (empty.warn ? '⚠ ' : '') + t(ctx.lang, empty.line) + c(ANSI.reset, ctx.useColor));
  }
  pkgs.forEach((p, i) => {
    const users = storePackageUsage(ctx.envs, p.source);
    // «нет файлов» заменяет маркер обновления: сравнивать с latest нечего, пакета нет;
    // «каталог не читается» — своя пометка: absence не доказан, файлы могут быть на месте
    const marker = p.unreadable === true
      ? '⚠ ' + t(ctx.lang, 'ext.store.unreadable.row')
      : p.missing === true
        ? '⚠ ' + t(ctx.lang, 'ext.store.nofiles.row')
        : pkgMarker(p, ctx.state.pkgCheck, ctx.state.pkgLatest, ctx.lang);
    // Два разных ⚠-состояния получают две разные метки: конфликт источников (лечит `S`
    // выбором победителя) и «не в хранилище» (лечит `S` приведением реестра). Общий
    // голый маркер был неразличим без инфо-панели, а на узком терминале она видна не
    // всегда. Состояния могут совпасть на одной строке: конфликт считает объявления
    // ВСЕХ окружений, разрыв — только связанных с хранилищем, поэтому при обоих
    // истинах печатаются обе метки.
    const pk = pkey(p);
    const flags = (conflicts.has(pk) ? ' ⚠ ' + t(ctx.lang, 'ext.store.conflict.row') : '')
      + (gapOf.has(pk) ? ' ⚠ ' + t(ctx.lang, 'ext.store.gap.row.short') : '');
    const text = truncateName(p.name, PKG_NAME_MAX) + '  ' + (orphans.has(p.source) ? '⚠ ' : '')
      + t(ctx.lang, 'ext.store.usage', { n: users.length }) + flags + '  '
      + marker;
    left.push(listRow(i, ctx.state.selected, text, ctx.L.leftWidth, ctx.useColor));
  });
  if (pkgs.length > 0) left.push(c(ANSI.dim, ctx.useColor) + '─'.repeat(ctx.L.leftWidth - 2) + c(ANSI.reset, ctx.useColor));
  const buttons: Array<[string, string]> = [['↑', t(ctx.lang, 'btn.update-all')], ['＋', t(ctx.lang, 'btn.install')]];
  // Строка «Общий состав артефактов» — только когда в общем каталоге есть предметы (иначе
  // строка обещала бы работу без работы). Стоит между кнопками установки и строками чистки:
  // управление составом — не разрушительная операция, чистки остаются внизу.
  const comp = ctx.state.artifactComp ?? [];
  const compShown = comp.length > 0;
  if (compShown) buttons.push(['✓', t(ctx.lang, 'btn.artifact-comp', { n: comp.length })]);
  // Строка чистки — только когда чистить есть что: иначе кнопка обещала бы работу без работы.
  if (orphans.size > 0) buttons.push(['⚠', t(ctx.lang, 'btn.purge-orphans', { n: orphans.size })]);
  if (snapSrc.length > 0) buttons.push(['⚠', t(ctx.lang, 'btn.purge-snapshots', { n: snapSrc.length })]);
  // Фактический индекс каждой кнопки в `left` (см. `Section.cursorRow`): перед кнопками стоит
  // строка пустого реестра либо строка-разделитель, поэтому ряд кнопки не выводится из числа
  // пакетов (на пустом реестре арифметика давала 1 и 2 вместо 2 и 3).
  const buttonRows: number[] = [];
  buttons.forEach(([icon, label], j) => {
    left.push(listRow(pkgs.length + j, ctx.state.selected, icon + ' ' + label, ctx.L.leftWidth, ctx.useColor));
    buttonRows.push(left.length - 1);
  });
  // Имя пакета по объявлению реестра: чистить пользователь должен понимать за что.
  const nameOfSource = (src: string): string => nameOfSourceIn(pkgs, src);
  // Индексы строк управления и чистки считаются от НАЛИЧНЫХ строк: без осиротевших пакетов
  // строка снимков встаёт на место строки пакетов, без предметов общего каталога строки
  // чистки встают на место строки состава (кнопки пушатся только когда есть что показывать —
  // та же условность, что у `listLength('extensions')` и `enterExtensions`).
  const compRow = compShown ? pkgs.length + 2 : -1;
  const purgeRow = orphans.size > 0 ? pkgs.length + 2 + (compShown ? 1 : 0) : -1;
  const snapRow = (orphans.size > 0 ? pkgs.length + 3 : pkgs.length + 2) + (compShown ? 1 : 0);
  const p = pkgs[ctx.state.selected];
  if (p !== undefined) {
    if (p.missing === true || p.unreadable === true) {
      // версий, ресурсов и обновлений у такого пакета нет — только имя и объявление реестра
      right.push(c(ANSI.bold, ctx.useColor) + p.name + c(ANSI.reset, ctx.useColor));
      pushInfoLine(right, ctx, t(ctx.lang, 'pkg.source', { v: p.source }));
    } else {
      right.push(...pkgInfoLines(p, ctx.state.pkgCheck, ctx.state.pkgLatest, ctx.L, ctx.useColor, ctx.lang));
    }
  } else if (ctx.state.selected === pkgs.length) {
    right.push(t(ctx.lang, 'btn.update-all'));
    right.push('pi update --extensions');
    right.push(t(ctx.lang, 'pkgs.hint.run'));
  } else if (compShown && ctx.state.selected === compRow) {
    // Строка состава: что показывает и чем открывается (суб-экран живёт на снимке
    // `AppState.artifactComp`, принцип осиротевших: один снимок на все слои).
    right.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'ext.comp.title') + c(ANSI.reset, ctx.useColor));
    pushInfoLine(right, ctx, t(ctx.lang, 'ext.comp.info'));
    pushInfoLine(right, ctx, t(ctx.lang, 'ext.comp.items', { n: comp.length }));
  } else if (ctx.state.selected === purgeRow) {
    // Разрушительная операция обязана показать жертву до подтверждения: список того, что
    // уйдёт из реестра `<store>/settings.json` (очередь `pi remove` идёт ровно по нему).
    right.push(t(ctx.lang, 'ext.purge.will-remove', { n: orphans.size }));
    const nameMax = Math.max(8, ctx.L.rightWidth - 4);
    for (const src of orphansSrc) right.push('  ' + truncateName(nameOfSource(src), nameMax));
  } else if (ctx.state.selected === snapRow && snapSrc.length > 0) {
    // Та же обязанность перед удалением: список уходящих копий (очередь `rmSync` в `<store>`
    // идёт ровно по нему). Размеры — на суб-экране подтверждения: обход дерева снимков
    // дорог, и на панель вкладки (перерисовку каждого нажатия) он вынесен не может.
    right.push(t(ctx.lang, 'ext.purge-snapshots.will-remove', { n: snapSrc.length }));
    const nameMax = Math.max(8, ctx.L.rightWidth - 4);
    for (const s of snapSrc) right.push('  ' + truncateName(s.name, nameMax));
  } else {
    right.push(t(ctx.lang, 'install.title'));
    right.push(t(ctx.lang, 'install.catalog'));
    right.push(t(ctx.lang, 'install.hint.open'));
  }
  const selectedPkg = pkgs[ctx.state.selected];
  if (selectedPkg !== undefined) {
    const conf = conflicts.get(pkey(selectedPkg));
    if (conf !== undefined) {
      right.push(c(ANSI.bold, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.conflict', { name: conf.name }) + c(ANSI.reset, ctx.useColor));
      // Сырая печать резала длинный git-источник padRight по ширине панели: терялся хвост —
      // само перечисляемое объявление. Перенос — по ширине панели минус отступ, висячий отступ
      for (const d of conf.declarations) pushIndentedLine(right, ctx, d.env + ': ' + d.source);
      // Та же страховка, что и на суб-экране: объявления с другой идентичностью — другие
      // пакеты, и разрешение конфликта их не объединит.
      const foreign = foreignSources(conf.name, conf.declarations.map((d) => d.source));
      if (foreign.length > 0) {
        right.push(c(ANSI.bold, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.conflict.foreign', { v: foreign.join(', ') }) + c(ANSI.reset, ctx.useColor));
      }
      right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'ext.conflict.hint') + c(ANSI.reset, ctx.useColor));
    }
    const gap = gapOf.get(pkey(selectedPkg));
    if (gap !== undefined) {
      right.push(c(ANSI.bold, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.gap.row') + c(ANSI.reset, ctx.useColor));
      pushIndentedLine(right, ctx, t(ctx.lang, 'ext.gap.declared', { v: gap.declared }));
      pushIndentedLine(right, ctx, gap.registered.length === 0
        ? t(ctx.lang, 'ext.gap.absent')
        : t(ctx.lang, 'ext.gap.registered', { v: gap.registered.join(', ') }));
    }
    if (selectedPkg.missing === true) {
      right.push(c(ANSI.bold, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.nofiles') + c(ANSI.reset, ctx.useColor));
      pushIndentedLine(right, ctx, t(ctx.lang, 'ext.store.nofiles.path', { v: selectedPkg.path }));
    } else if (selectedPkg.unreadable === true) {
      // «нет файлов» было бы неправдой: каталог существует, его просто не прочесть — и
      // переустановка не починит права, поэтому без обещания Enter-переустановки.
      // Своя подпись пути («Каталог», а не «Файлы»): файлы тут как раз на месте
      right.push(c(ANSI.bold, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.unreadable') + c(ANSI.reset, ctx.useColor));
      pushIndentedLine(right, ctx, t(ctx.lang, 'ext.store.unreadable.path', { v: selectedPkg.path }));
    }
    for (const u of storePackageUsage(ctx.envs, selectedPkg.source)) right.push('  ' + u);
    if (orphans.has(selectedPkg.source)) {
      right.push(c(ANSI.bold, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.orphan') + c(ANSI.reset, ctx.useColor));
    }
  }
  if (pkgs.length === 0) {
    // Нечитаемый реестр: цель ссылки показывается рядом с подсказкой — чинить путь хранилища
    // пользователю руками, и без пути подсказка была бы бесполезной подсказкой.
    if (empty.path !== null) right.push('  ' + t(ctx.lang, 'ext.store.registry-broken.path', { v: empty.path }));
    // Причина — текст сбоя разбора битого содержимого: диагностика это данные (та же строка,
    // что у битого settings.json окружения); без неё подсказка вела бы к файлу,
    // который на вид исправен
    if (empty.reason !== null) right.push('  ' + t(ctx.lang, 'envs.problem.settings', { v: empty.reason }));
    // Подсказка — та же самая ветка, что и строка списка: «включите хранилище» здесь звучит
    // только когда реестра действительно нет
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, empty.hint) + c(ANSI.reset, ctx.useColor));
  } else {
    // Для строки без файлов Enter — переустановка, а не обновление; для строки чистки —
    // одна команда на всех осиротевших, а не поштучный `X`; строка «каталог не читается»
    // переустановки НЕ обещает: Enter на ней молчит (права установка не чинит), и подсказка
    // говорит правду о причине вместо несуществующего действия.
    const enterKey: StrKey = selectedPkg !== undefined
      ? (selectedPkg.unreadable === true
        ? 'ext.store.unreadable.hint'
        : selectedPkg.missing === true ? 'ext.store.nofiles.hint' : 'ext.hint.enter')
      : (compShown && ctx.state.selected === compRow ? 'ext.comp.row.hint'
        : ctx.state.selected === purgeRow ? 'ext.purge.hint.row'
          : ctx.state.selected === snapRow && snapSrc.length > 0 ? 'ext.purge-snapshots.hint.row'
            : 'ext.hint.enter');
    right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, enterKey) + c(ANSI.reset, ctx.useColor));
    // Подсказка X — только там, где X удаляет: на кнопках «Обновить все», «Установить» и
    // «Убрать осиротевшие пакеты» она обещала бы поштучное удаление, которого нет
    // (`onX` требует `selected < pkgs.length`).
    // `orphans` держит строки-объявления, поэтому поиск — по `source`, как у строки списка
    if (selectedPkg !== undefined) {
      const removeKey: StrKey = orphans.has(selectedPkg.source) || selectedPkg.missing === true || selectedPkg.unreadable === true
        ? 'ext.store.hint.remove' : 'hint.delete';
      right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, removeKey) + c(ANSI.reset, ctx.useColor));
    }
    if (gaps.length > 0) {
      right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'ext.store.hint.gap') + c(ANSI.reset, ctx.useColor));
    }
  }
  // Общая сводка: чистить хранилище нужно не только у выбранного пакета.
  if (orphans.size > 0) {
    right.push(c(ANSI.dim, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.orphans', { n: orphans.size }) + c(ANSI.reset, ctx.useColor));
  }
  if (snapSrc.length > 0) {
    right.push(c(ANSI.dim, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.snapshots', { n: snapSrc.length }) + c(ANSI.reset, ctx.useColor));
  }
  if (gaps.length > 0) {
    right.push(c(ANSI.dim, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.gaps', { n: gaps.length }) + c(ANSI.reset, ctx.useColor));
  }
  if (nofiles.length > 0) {
    // Пропавший общий корень объясняет сразу все строки: сводка «N пакетов без файлов»
    // прятала бы одну общую причину за N пометками
    const line = ctx.state.storeNpmRoot === false
      ? 'ext.store.noroot'
      : 'ext.store.nofiles.summary';
    right.push(c(ANSI.dim, ctx.useColor) + '⚠ ' + t(ctx.lang, line, { n: nofiles.length }) + c(ANSI.reset, ctx.useColor));
    if (ctx.state.storeNpmRoot === false) {
      right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'ext.store.noroot.hint') + c(ANSI.reset, ctx.useColor));
    }
  }
  if (unreadablePkgs.length > 0) {
    // Своя сводка: «без файлов» считал бы нечитаемость отсутствием
    right.push(c(ANSI.dim, ctx.useColor) + '⚠ ' + t(ctx.lang, 'ext.store.unreadable.summary', { n: unreadablePkgs.length }) + c(ANSI.reset, ctx.useColor));
  }
  const n = pkgs.length;
  const s = ctx.state.selected;
  // 0-based индекс курсорной строки (см. `Section.cursorRow`): заголовок занимает индекс 0,
  // поэтому строка списка `i` — это `1 + i`, а кнопки — их фактические индексы из `left`.
  // Курсор вне нарисованного списка (`selected` больше длины списка, которую клампит
  // редьюсер) — страховка: последняя нарисованная строка, а не ряд за ней.
  const cursorRow = s < n ? 1 + s : (buttonRows[s - n] ?? left.length - 1);
  return { left, right, cursorRow };
}

// Вкладка «Расширения»: пикер каталога pi.dev
function extCatalogView(ext: ExtState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  left.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'install.title') + c(ANSI.reset, ctx.useColor));
  const pkgs = filterPackages(ext.catalog, ext.query);
  const picker = catalogPickerLines(pkgs, ext.query, ext.catalogStatus, ext.cursor, ctx.L, ctx.useColor, ctx.state.catalogProgress, ctx.lang);
  left.push(...picker.left);
  right.push(...picker.right);
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'hint.back') + c(ANSI.reset, ctx.useColor));
  // Список каталога начинается после заголовка и строки поиска (ряд 2); курсор за списком
  // каталога (редьюсер клампит, но секция обязана держать границу сама) — страховка:
  // последняя нарисованная строка.
  return { left, right, cursorRow: ext.catalogStatus === 'ready' ? Math.min(2 + ext.cursor, left.length - 1) : -1 };
}

/**
 * Строка инфо-панели: длинный текст переносится по ширине колонки, а не режется —
 * оборванная подсказка теряет смысл там, где описано разрушительное действие
 * (`ext.gap.apply`, git:-источники в «В хранилище сейчас / Уйдёт из хранилища»). Перенос
 * — по видимым клеткам (`wrapVisible`) и ДО стилей: ANSI в тексте переноса нет, а каждый
 * кусок строки получает тот же стиль, что и целая. В одноколоночной раскладке правая
 * колонка не рисуется (`rightWidth` = 0), и диспетчеры секций (`renderExtTab`, `renderEnvList`,
 * `renderCloneTab`, `renderCreate`, `renderMcpTab`) дописывают эти строки в левую,
 * где `padRight` режет их по внутренней ширине кадра — перенос идёт по `ctx.inner`:
 * иначе длинная подсказка теряла бы хвост и в узком терминале (та же причина, что и
 * у переноса по правой колонке).
 */
function pushInfoLine(right: string[], ctx: Ctx, text: string, style?: (s: string) => string): void {
  pushInfoLines(right, text, ctx.twoCol ? ctx.L.rightWidth : ctx.inner, style);
}

/**
 * Строка инфо-панели с отступом: содержимое переносится по ширине панели минус два пробела
 * отступа, и каждый кусок получает отступ — висячий отступ (тот же паттерн, что у списка
 * «  • »). Сырая печать (`lines.push('  ' + text)`) резала длинный git-источник или путь
 * padRight по ширине панели, и терялся хвост — само перечисляемое значение.
 */
function pushIndentedLine(lines: string[], ctx: Ctx, text: string): void {
  const width = (ctx.twoCol ? ctx.L.rightWidth : ctx.inner) - 2;
  if (width <= 0) { lines.push('  ' + text); return; }
  for (const piece of wrapVisible(text, width)) lines.push('  ' + piece);
}

/**
 * Что выбранный источник сделает с общим хранилищем: какие объявления этого пакета стоят
 * в `<store>/settings.json` сейчас, какие из них уйдут (`pi remove`) и что будет
 * установлено (`pi install`). Отбор — по идентичности (`pkgIdentity`) и по правилу «не
 * победитель», как в `doResolveConflict`, поэтому панель обещает ровно то, что произойдёт.
 * `showStore` — нужна ли строка «в хранилище сейчас» (у суб-экрана разрыва она уже есть
 * под своим ключом `ext.gap.registered`).
 */
function applyPreview(ctx: Ctx, right: string[], inStore: string[], winner: string | null, showStore: boolean): void {
  const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  if (showStore) {
    if (inStore.length === 0) {
      pushInfoLine(right, ctx, t(ctx.lang, 'ext.conflict.no-store'), dim);
    } else {
      pushInfoLine(right, ctx, t(ctx.lang, 'ext.conflict.in-store', { v: inStore.join(', ') }));
    }
  }
  const losers = winner === null ? [] : inStore.filter((s) => s !== winner);
  if (losers.length > 0) pushInfoLine(right, ctx, t(ctx.lang, 'ext.conflict.will-remove', { v: losers.join(', ') }));
  if (winner !== null && !inStore.includes(winner)) {
    pushInfoLine(right, ctx, t(ctx.lang, 'ext.conflict.will-install', { v: winner }));
  }
}

// Вкладка «Расширения»: суб-экран «Разрешить конфликт источников» (выбор победителя).
// Варианты — уникальные источники группы из снимка окружений: окружения, объявившие один
// источник, получают его все, поэтому строка на объявление была бы обманкой.
function extResolveView(ext: ExtState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const bold = (s: string): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const conf = packageConflicts(ctx.envs).find((c) => c.name === ext.conflictName);
  const sources = conf === undefined ? [] : conflictSources(conf);
  left.push(bold(t(ctx.lang, 'ext.conflict.title', { name: ext.conflictName ?? '' })));
  if (sources.length === 0) left.push(dim(t(ctx.lang, 'empty')));
  // Выбор обрезается только когда колонка уже источника: обрезанное объявление
  // было бы нечем отличить, а различие источников — весь смысл экрана.
  const srcMax = Math.max(PKG_NAME_MAX, ctx.L.leftWidth - 4);
  sources.forEach((s, i) => left.push(listRow(i, ext.cursor, truncateName(s.source, srcMax), ctx.L.leftWidth, ctx.useColor)));
  if (conf !== undefined) pushInfoLine(right, ctx, '⚠ ' + t(ctx.lang, 'ext.store.conflict', { name: conf.name }), bold);
  // Страховка: группа конфликта строится по идентичности пакета (`packageConflicts`),
  // поэтому чужих пакетов в ней быть не должно. Если они появились — экран обязан это
  // сказать: выбор победителя их объявления не объединит.
  if (conf !== undefined) {
    const foreign = foreignSources(conf.name, conf.declarations.map((d) => d.source));
    if (foreign.length > 0) pushInfoLine(right, ctx, '⚠ ' + t(ctx.lang, 'ext.conflict.foreign', { v: foreign.join(', ') }), bold);
  }
  const cur = sources[ext.cursor];
  if (cur !== undefined) {
    pushInfoLine(right, ctx, cur.source);
    pushInfoLine(right, ctx, t(ctx.lang, 'ext.conflict.envs', { v: cur.envs.join(', ') }));
  }
  // Что реально стоит в реестре <store>/settings.json и что из хранилища уедет: ровно те
  // объявления, которые снимает `doResolveConflict` (фильтр по идентичности группы), плюс
  // установка победителя, если его в реестре нет. Без этого разрушительная часть операции
  // оставалась бы невидимой.
  const inStore = ext.conflictName === null
    ? []
    : (ctx.state.storeRegistry ?? []).filter((s) => pkgIdentity(s) === ext.conflictName);
  applyPreview(ctx, right, inStore, cur === undefined ? null : cur.source, true);
  pushInfoLine(right, ctx, t(ctx.lang, 'ext.conflict.apply'), dim);
  // До подтверждения Enter только спрашивает — строка об этом, чтобы одиночный Enter
  // не выглядел как «готово»; после — сам вопрос о применении выбранного.
  if (ext.confirm) {
    pushInfoLine(right, ctx, '⚠ ' + t(ctx.lang, 'ext.conflict.confirm', { v: cur === undefined ? '' : cur.source }), bold);
  } else {
    pushInfoLine(right, ctx, t(ctx.lang, 'ext.conflict.enter'), dim);
  }
  pushInfoLine(right, ctx, t(ctx.lang, 'hint.confirm'), dim);
  pushInfoLine(right, ctx, t(ctx.lang, 'hint.cancel'), dim);
  return { left, right, cursorRow: sources.length === 0 ? -1 : 1 + Math.min(ext.cursor, sources.length - 1) };
}

// Вкладка «Расширения»: состояния установки/обновления/удаления
// Вкладка «Расширения»: суб-экран «Приведение реестра хранилища» — пакет объявлен
// окружениями, но в реестре его нет (или он стоит на проигравшем источнике). Это и точка
// повтора после отмены/провала шага в хранилище: конфликта в снимке уже нет, а операции те же.
function extGapView(ext: ExtState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const bold = (s: string): string => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const gaps = ctx.state.storeGaps ?? [];
  left.push(bold(t(ctx.lang, 'ext.gap.title', { n: gaps.length })));
  if (gaps.length === 0) left.push(dim(t(ctx.lang, 'empty')));
  const srcMax = Math.max(PKG_NAME_MAX, ctx.L.leftWidth - 4);
  gaps.forEach((g, i) => left.push(listRow(i, ext.cursor, truncateName(g.declared, srcMax), ctx.L.leftWidth, ctx.useColor)));
  const g = gaps[ext.cursor];
  if (g !== undefined) {
    pushInfoLine(right, ctx, '⚠ ' + t(ctx.lang, 'ext.store.gap.row'), bold);
    pushInfoLine(right, ctx, t(ctx.lang, 'ext.gap.declared', { v: g.declared }));
    pushInfoLine(right, ctx, g.registered.length === 0
      ? t(ctx.lang, 'ext.gap.absent')
      : t(ctx.lang, 'ext.gap.registered', { v: g.registered.join(', ') }));
    const users = storePackageUsage(ctx.envs, g.declared);
    if (users.length > 0) pushInfoLine(right, ctx, t(ctx.lang, 'ext.gap.envs', { v: users.join(', ') }));
    // Разрыв тоже снимает объявление с общего хранилища (`pi remove` проигравшего).
    applyPreview(ctx, right, g.registered, g.declared, false);
    pushInfoLine(right, ctx, t(ctx.lang, 'ext.gap.apply'), dim);
  }
  if (ext.confirm) {
    pushInfoLine(right, ctx, '⚠ ' + t(ctx.lang, 'ext.conflict.confirm', { v: g === undefined ? '' : g.declared }), bold);
  }
  pushInfoLine(right, ctx, t(ctx.lang, 'hint.confirm'), dim);
  pushInfoLine(right, ctx, t(ctx.lang, 'hint.cancel'), dim);
  return { left, right, cursorRow: gaps.length === 0 ? -1 : 1 + Math.min(ext.cursor, gaps.length - 1) };
}

/**
 * Суб-экран «Общий состав артефактов» (подрез 2b′): предметы общего каталога и то, кто их
 * видит и кто снял. Данные — снимок `AppState.artifactComp` (один на все слои: своё
 * вычисление здесь дало бы второй список, расходящийся со счётчиком строки вкладки).
 * Предметы `agents/` в списке есть (они общие), но без отметки: pi не читает `settings.agents`.
 */
function extArtifactsView(ext: ExtState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const dim = (s: string): string => c(ANSI.dim, ctx.useColor) + s + c(ANSI.reset, ctx.useColor);
  const items = ctx.state.artifactComp;
  left.push(c(ANSI.bold, ctx.useColor) + t(ctx.lang, 'ext.comp.title') + c(ANSI.reset, ctx.useColor));
  if (items.length === 0) left.push(dim(t(ctx.lang, 'empty')));
  items.forEach((it, i) => {
    // Суффикс считается первым: бюджет имени — то, что остаётся от колонки после него
    const usage = '  ' + (it.disabled.length > 0 ? '⚠ ' : '✓ ') + t(ctx.lang, 'ext.comp.row-usage', { n: it.visible.length });
    const dis = it.disabled.length > 0 ? '  ⚠ ' + t(ctx.lang, 'ext.comp.row-disabled', { n: it.disabled.length }) : '';
    const suffix = usage + dis;
    const nameMax = Math.max(8, ctx.L.leftWidth - 2 - visibleWidth(suffix));
    left.push(listRow(i, ext.cursor, truncateName(it.root + '/' + it.item, nameMax) + suffix, ctx.L.leftWidth, ctx.useColor));
  });
  const it = items[ext.cursor];
  if (it !== undefined) {
    // Имя предмета переносится по ширине панели, а не режется: длинное имя теряет хвост,
    // если печатать сырым push (тот же класс, что у pkgInfoLines/mcpInfoLines — follow-up-карточка).
    pushInfoLine(right, ctx, it.root + '/' + it.item, (s) => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
    // Кто видит предмет: тот же предел, что у детализации окружения («+N ещё»).
    right.push(t(ctx.lang, 'ext.comp.visible', { n: it.visible.length }));
    for (const env of it.visible.slice(0, MAX_DETAIL_ITEMS)) pushIndentedLine(right, ctx, env);
    if (it.visible.length > MAX_DETAIL_ITEMS) right.push('  ' + t(ctx.lang, 'detail.more', { n: it.visible.length - MAX_DETAIL_ITEMS }));
    if (it.disabled.length > 0) {
      right.push(t(ctx.lang, 'ext.comp.disabled', { n: it.disabled.length }));
      for (const d of it.disabled.slice(0, MAX_DETAIL_ITEMS)) {
        const via = d.via.map((v) => t(ctx.lang, v === 'glob' ? 'ext.comp.via.glob' : 'ext.comp.via.entry')).join(', ');
        pushIndentedLine(right, ctx, d.env + ': ' + via);
      }
      if (it.disabled.length > MAX_DETAIL_ITEMS) right.push('  ' + t(ctx.lang, 'detail.more', { n: it.disabled.length - MAX_DETAIL_ITEMS }));
    }
    // Object-форма `settings.<root>`: pi мигрирует её сам, состав туда не пишется —
    // окружение в списке жертв глобальной отметки не появится, и это надо сказать.
    // Текст длинный: перенос по ширине панели (сырая печать резала бы хвост объяснения).
    if (it.objectForm.length > 0) {
      pushInfoLine(right, ctx, '⚠ ' + t(ctx.lang, 'ext.comp.object-form', { root: it.root }),
        (s) => c(ANSI.bold, ctx.useColor) + s + c(ANSI.reset, ctx.useColor));
      // Какие именно окружения в object-форме: тот же предел, что у списков выше
      for (const env of it.objectForm.slice(0, MAX_DETAIL_ITEMS)) pushIndentedLine(right, ctx, env);
      if (it.objectForm.length > MAX_DETAIL_ITEMS) right.push('  ' + t(ctx.lang, 'detail.more', { n: it.objectForm.length - MAX_DETAIL_ITEMS }));
    }
    if (!it.manageable) right.push(dim(t(ctx.lang, 'envs.artifacts.agents')));
  }
  // Подсказка Enter — только на управляемом предмете: на `agents/` Enter молчит (состава нет).
  if (it !== undefined && it.manageable) right.push(dim(t(ctx.lang, 'ext.comp.hint.enter')));
  right.push(dim(t(ctx.lang, 'hint.back')));
  return { left, right, cursorRow: items.length === 0 ? -1 : 1 + Math.min(ext.cursor, items.length - 1) };
}

const EXT_BUSY: Record<string, { text: (ext: ExtState, lang: string) => string; bold?: boolean; hints: StrKey[]; extra?: (ext: ExtState, ctx: Ctx) => string[] }> = {
  'installing': { text: (ext, lang) => t(lang, 'busy.installing', { name: ext.installing ?? '' }), hints: ['hint.kill'] },
  'updating': { text: (ext, lang) => ext.updating === null ? t(lang, 'busy.updating') : t(lang, 'busy.updating.named', { name: ext.updating }), hints: ['hint.kill'] },
  'removing': { text: (_ext, lang) => t(lang, 'busy.deleting'), hints: ['hint.kill'] },
  // Приведение хранилища к выбранному источнику: `pi remove` + `pi install` в <store>.
  'resolving': { text: (ext, lang) => t(lang, 'busy.resolving', { name: ext.resolving ?? '' }), hints: ['hint.kill'] },
  // Одна чистка вместо N циклов `X`: подтверждение перечисляет, что уйдёт из реестра,
  // а процесс говорит, на каком объявлении очередь стоит сейчас.
  'confirm-orphans': {
    text: (ext, lang) => t(lang, 'busy.purge-confirm', { n: ext.purge?.length ?? 0 }),
    bold: true,
    hints: ['hint.confirm', 'hint.cancel'],
    extra: (ext, ctx) => {
      const nameMax = Math.max(8, ctx.L.leftWidth - 4);
      return (ext.purge ?? []).map((src) => '  ' + truncateName(nameOfSourceIn(ctx.state.storePackages, src), nameMax));
    },
  },
  'removing-orphans': {
    text: (ext, lang) => t(lang, 'busy.removing-orphans', { name: ext.removing ?? '' }),
    hints: ['hint.kill'],
  },
  // Чистка снимков-сирот: подтверждение перечисляет уходящие копии и их размеры, процесс
  // говорит, какой снимок удаляется сейчас. Без `hint.kill`: удаление — синхронная
  // файловая операция под замком хранилища, а не дочерний процесс (конвенция store-op).
  'confirm-snapshots': {
    text: (ext, lang) => t(lang, 'busy.purge-snapshots-confirm', { n: ext.snapshots?.length ?? 0 }),
    bold: true,
    hints: ['hint.confirm', 'hint.cancel'],
    extra: (ext, ctx) => {
      const nameMax = Math.max(8, ctx.L.leftWidth - 12);
      return (ext.snapshots ?? []).map((s) => '  ' + truncateName(s.name, nameMax) + '  ' + formatSize(s.size, ctx.lang));
    },
  },
  'removing-snapshots': {
    text: (ext, lang) => t(lang, 'busy.removing-snapshots', { name: ext.removing ?? '' }),
    hints: [],
  },
  'confirm-remove': {
    text: (ext, lang) => t(lang, 'busy.delete-ext', { name: ext.removing ?? '' }),
    bold: true,
    hints: ['hint.confirm', 'hint.cancel'],
    extra: (ext, ctx) => {
      // `removing` — источник объявления (имя из package.json не различает объявления)
      const users = storePackageUsage(ctx.envs, ext.removing ?? '');
      if (users.length > 0) return [c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'ext.store.used-by', { v: users.join(', ') }) + c(ANSI.reset, ctx.useColor)];
      return [c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'ext.store.orphan-unused') + c(ANSI.reset, ctx.useColor)];
    },
  },
  // Глобальная отметка состава: подтверждение перечисляет окружения, чьи записи изменятся
  // (запись уходит во все сразу — разрушительный путь по конвенции двухшаговый, как у
  // `resolve`/`gap`), ↑↓ переключает цель вместе со списком жертв.
  'artifact-confirm': {
    text: (ext, lang) => {
      const cp = ext.compose;
      if (cp === null) return t(lang, 'ext.comp.confirm');
      return (cp.on ? t(lang, 'ext.comp.target-on') : t(lang, 'ext.comp.target-off')) + ': ' + cp.root + '/' + cp.item;
    },
    bold: true,
    hints: ['ext.comp.target.hint', 'hint.cancel'],
    extra: (ext, ctx) => {
      const cp = ext.compose;
      if (cp === null) return [];
      const item = findCompItem(ctx.state.artifactComp, cp);
      if (item === undefined) return [];
      const victims = compVictims(item, cp.on);
      const nameMax = Math.max(8, ctx.L.leftWidth - 4);
      // Сырая печать резала бы длинное объяснение object-формы на границе колонки: перенос
      // по видимым клеткам на ширину левой колонки (в одноколоночной — всю внутреннюю).
      const width = ctx.twoCol ? ctx.L.leftWidth : ctx.inner;
      const lines: string[] = [];
      const push = (s: string): void => {
        for (const piece of wrapVisible(s, width)) lines.push(piece);
      };
      push(victims.length === 0
        ? t(ctx.lang, 'ext.comp.no-change')
        : t(ctx.lang, 'ext.comp.will-change', { n: victims.length }));
      for (const env of victims) push('  ' + truncateName(env, nameMax));
      if (item.objectForm.length > 0) {
        push(t(ctx.lang, 'ext.comp.object-form', { root: cp.root }));
        for (const env of item.objectForm) push('  ' + truncateName(env, nameMax));
      }
      return lines;
    },
  },
  // Запись состава — синхронная файловая операция (конвенция store-op): подсказки
  // «прервать» нет, экран не успевает отрисоваться (операция синхронна до первого репока).
  'composing': { text: (_ext, lang) => t(lang, 'busy.composing'), hints: [] },
};

/**
 * Вкладка «Обновление»: версии, способ установки, команды и чейнджлог пропущенных
 * релизов — одна колонка на всю ширину (тексту чейнджлога не делить себя пополам).
 */
export function renderUpdateTab(info: SelfUpdate, ui: UpdateUi, ctx: Ctx): Section {
  const left: string[] = [];
  const commands = updateCommands(info.kind);
  left.push(t(ctx.lang, 'update.title', { installed: info.installed, latest: info.latest }));
  left.push(t(ctx.lang, ('update.kind.' + info.kind) as StrKey));
  left.push(t(ctx.lang, 'update.command-hint'));
  left.push('');
  commands.forEach((cmd, i) =>
    left.push(listRow(UPDATE_ROW_COMMANDS + i, ui.cursor, cmd, ctx.inner, ctx.useColor)));
  left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'update.changelog') + c(ANSI.reset, ctx.useColor));
  if (ui.check === 'loading') {
    left.push(t(ctx.lang, 'update.changelog.loading'));
  } else if (ui.check === 'error') {
    left.push(t(ctx.lang, 'update.changelog.error'));
  } else if (ui.rows.length === 0) {
    left.push(t(ctx.lang, 'update.changelog.empty', { latest: info.latest }));
  } else {
    for (const row of ui.rows) {
      if (row.kind === 'version') {
        left.push(c(ANSI.bold, ctx.useColor) + row.text + c(ANSI.reset, ctx.useColor));
      } else if (row.kind === 'section') {
        left.push(c(ANSI.dim, ctx.useColor) + row.text + c(ANSI.reset, ctx.useColor));
      } else {
        for (const piece of wrapVisible(row.text, ctx.inner - 4)) left.push('  • ' + piece);
      }
    }
  }
  left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'update.checked', { time: formatTs(info.checkedAt) }) + c(ANSI.reset, ctx.useColor));
  left.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'update.hint.keys') + c(ANSI.reset, ctx.useColor));
  // Курсор за нарисованными строками (редьюсер клампит по `updateListLength`, но чейнджлог с
  // перенесёнными предметами длиннее списка, а переходные состояния — короче) — страховка:
  // последняя нарисованная строка.
  return { left, right: [], cursorRow: Math.min(ui.cursor, left.length - 1) };
}

/** Вкладка «Настройки»: корневой каталог и toggle приложения. */
export function renderSettings(state: AppState, ctx: Ctx): Section {
  const left: string[] = [];
  const right: string[] = [];
  const items = [
    t(ctx.lang, 'settings.root', { root: ctx.root }),
    t(ctx.lang, 'settings.color', { m: state.colorToggle ? 'x' : ' ' }),
    t(ctx.lang, 'settings.recheck', { m: state.recheckUpdates ? 'x' : ' ' }),
    t(ctx.lang, 'settings.recheck-mcp', { m: state.recheckMcp ? 'x' : ' ' }),
    t(ctx.lang, 'settings.language', { name: nativeName(state.language) }),
  ];
  items.forEach((item, i) => {
    const text = (i === state.selected ? '> ' : '  ') + item;
    if (i === state.selected) {
      left.push(c(ANSI.inverse, ctx.useColor) + padRight(text, ctx.L.leftWidth) + c(ANSI.reset, ctx.useColor));
    } else {
      left.push(text);
    }
  });
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'settings.hint.space') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'settings.hint.recheck') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'settings.hint.recheck-mcp') + c(ANSI.reset, ctx.useColor));
  right.push(c(ANSI.dim, ctx.useColor) + t(ctx.lang, 'settings.hint.language') + c(ANSI.reset, ctx.useColor));
  // Слияние в одноколоночной раскладке — ДО страховки курсора: за списком она обязана
  // держать последнюю НАРИСОВАННУЮ строку, а после слияния это строка панели (паттерн renderEnvList).
  const r = { left, right, cursorRow: 0 };
  if (!ctx.twoCol) r.left.push(...r.right);
  // Курсор за нарисованными строками (редьюсер клампит по `SETTINGS_COUNT`, но секция обязана
  // держать границу сама) — страховка: последняя нарисованная строка.
  r.cursorRow = Math.min(state.selected, r.left.length - 1);
  return r;
}
