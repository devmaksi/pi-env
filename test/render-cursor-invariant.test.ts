import { test } from 'node:test';
import assert from 'node:assert';
import { render } from '../src/render.js';
import { WIDE_MIN } from '../src/layout.js';
import {
  renderCloneTab, renderCreate, renderExtTab, renderEnvList, renderMcpForm, renderMcpTab, renderSettings, renderTrashTab, renderUpdateTab,
  type Section,
} from '../src/sections.js';
import { sectionCtx } from './helpers-ctx.js';
import {
  filterPackages,
  type Catalog, type CatalogPkg, type PkgItem, type Provider, type SkillItem, type ToolItem,
} from '../src/catalog.js';
import {
  initialState, emptyCatalog, freshCreate, freshEdit, freshExt, freshTrash, freshClone, freshMcpForm,
  formRows, extraRows, packageListSources, mcpListNames, modelRows, mcpRows, updateListLength, UPDATE_ROW_COMMANDS,
  listLength, mcpFormRows,
  type AppState, type CreateState, type CreateView, type ExtView, type ArtifactCompItem,
} from '../src/state.js';
import { packageConflicts, conflictSources, pkgIdentity, type Environment } from '../src/environments.js';
import { type McpServer, type McpLiveStatus } from '../src/mcp.js';
import { updateCommands, type ChangelogRow, type InstallKind } from '../src/selfupdate.js';
import { type SelfUpdate } from '../src/selfupdate-net.js';
import { type TrashEntry } from '../src/trash.js';

/**
 * Сквозной инвариант `cursorRow` (карточка-продолжение a5203c16 и 847d811):
 * строка, помечанная «> », стоит РОВНО на индексе, который секция отдаёт в `cursorRow`,
 * и `cursorRow` нигде не выходит за нарисованные строки.
 *
 * Класс дефекта закрывался вручную по одной вкладке (mcpList в 847d811, extList в a5203c16):
 * проверка по нарисованному столбцу жила только в двух кадр-тестах, а остальных секций касалось
 * же правило — индекс берут из `left` (`left.length - 1`), а не из арифметики по числу
 * элементов. Этот прогон перебирает все экраны со списком (вкладки, суб-экраны, форму, корзину,
 * обновление, клонирование, настройки) и одно утверждение применяет везде: «> »-строка на `cursorRow`.
 *
 * Проверка непустоты (мутации, которые обязан уронить прогон):
 *  - вернуть арифметику по числу элементов в mcpList/extList/createPackages/createMcp —
 *    курсор на кнопке пустого списка (перед ней «— пусто —», а не разделитель) даёт
 *    индекс на один меньше фактического → падает равенство;
 *  - сдвинуть индекс кнопки ±1 — курсор на кнопке маркирует одну строку, `cursorRow` смотрит
 *    на другую → падает равенство;
 *  - обнулить фолбэк (`?? left.length - 1` → `?? 0`) — курсор за нарисованным списком обязан
 *    остаться на последней нарисованной строке (страховка секций) → падает insurance-проверка;
 *  - убрать фолбэк `Math.min(..., left.length - 1)` у секций с чистой арифметикой (форма,
 *    пикеры, каталог pi.dev, модельный список, MCP-форма, вкладки envs/settings/update) —
 *    курсор за списком выводит `cursorRow` за кадр → падает страховка-проверка.
 *
 * Границы кадра: `useColor: false` (маркер — префикс «> » без ANSI), размеры — сетка
 * {40, 61, 62, 100, 140} × {8, 14, 24}: 40/61 — одноколоночный режим (WIDE_MIN=62; диспетчеры
 * renderCreate/renderExtTab/renderMcpTab сливают правую колонку в `left`), 62+ — две колонки.
 * Секция списка от размеров не зависит (окном управляет `scrollTop` в `render`), сетка —
 * про robustность раскладки, а не про сам инвариант.
 *
 * Осознанно вне перебора:
 *  - курсор ЗА нарисованным списком перебирается у ВСЕХ секций-списков: у кнопочных и
 *    клампнутых (корзина, resolve, gap) страховка держит последнюю строку списка, у секций
 *    с чистой арифметикой (форма, пикеры, каталог, модельный список, MCP-форма, вкладки
 *    envs/settings/update) фолбэк `Math.min(..., left.length - 1)` держит последнюю
 *    НАРИСОВАННУЮ строку. Позиции за списком недостижимы клавишами (listViewReducer,
 *    formReducer, mcpFormStep, updateMachine клампят) — перебор доказывает структурность
 *    страховки, а не сценарий.
 *  - `check: 'loading'|'error'` с устаревшими строками чейнджлога на вкладке «Обновление»:
 *    `updateListLength` считает строки, а `left` в это время показывает одну строку загрузки —
 *    переходное состояние; страховка секции держит `cursorRow` в нарисованных строках, окно
 *    `scrollTop` клампится длиной `left`.
 */

const MARKER = '> ';

const dump = (sec: Section): string => sec.left.map((l, i) => `${i}: ${l}`).join('\n');

const markedRows = (sec: Section): number[] => {
  const out: number[] = [];
  sec.left.forEach((line, i) => { if (line.startsWith(MARKER)) out.push(i); });
  return out;
};

/**
 * Инвариант: не более одной «> »-строки; если она есть — ровно на `cursorRow`;
 * `cursorRow` либо -1 (списка нет), либо внутри нарисованных строк (иначе `scrollTop`
 * опустит окно ниже курсора или уведёт его за верх).
 */
function checkCursor(label: string, sec: Section, expectMarker: boolean): void {
  const marked = markedRows(sec);
  assert.ok(marked.length <= 1, `${label}: «> »-строк больше одной: ${marked.join(', ')}\n${dump(sec)}`);
  if (expectMarker) {
    assert.equal(marked.length, 1, `${label}: курсорная строка не нарисована (cursorRow=${sec.cursorRow}, строк=${sec.left.length})\n${dump(sec)}`);
  }
  if (marked.length === 1) {
    assert.equal(sec.cursorRow, marked[0],
      `${label}: cursorRow=${sec.cursorRow}, а «> »-строка на индексе ${marked[0]}\n${dump(sec)}`);
  }
  assert.ok(sec.cursorRow === -1 || (sec.cursorRow >= 0 && sec.cursorRow < sec.left.length),
    `${label}: cursorRow=${sec.cursorRow} вне нарисованных строк (${sec.left.length})\n${dump(sec)}`);
}

/** Экран без списка (busy/подтверждение/пустой resolve-gap): курсора нет вовсе. */
function checkNoCursor(label: string, sec: Section): void {
  assert.equal(markedRows(sec).length, 0, `${label}: «> »-строка есть, а курсора быть не должно\n${dump(sec)}`);
  assert.equal(sec.cursorRow, -1, `${label}: cursorRow=${sec.cursorRow}, ожидался -1\n${dump(sec)}`);
}

/**
 * Курсор за нарисованным списком (редьюсер туда не ходит — клавиши клампят): страховка секции
 * обязана держать `cursorRow` в нарисованных строках, а курсор за ВСЕМИ строками — на последней.
 * Равенство с `left.length - 1` проверяется только в широком режиме: в узком диспетчер сливает
 * правую колонку в `left`, и последний индекс `left` уже не строка списка (сама страховка от
 * размеров не зависит). Переданный `cursor` уточняет равенство: если сам курсор ещё внутри
 * нарисованных строк (у вкладок с хромовыми строками за списком есть строки-«хвосты»),
 * страховка обязана хотя бы не вывести `cursorRow` за кадр — равенство последней строке
 * осмысленно только для курсора за всеми нарисованными строками.
 */
function checkBeyondLastRow(label: string, sec: Section, twoCol: boolean, cursor?: number): void {
  assert.equal(markedRows(sec).length, 0, `${label}: за списком «> »-строка не маркуется\n${dump(sec)}`);
  const beyondAll = cursor === undefined || cursor >= sec.left.length;
  if (twoCol && beyondAll) {
    assert.equal(sec.cursorRow, sec.left.length - 1,
      `${label}: cursorRow=${sec.cursorRow}, страховка обязана держать последнюю строку (${sec.left.length - 1})\n${dump(sec)}`);
  }
  assert.ok(sec.cursorRow >= -1 && sec.cursorRow < sec.left.length,
    `${label}: cursorRow=${sec.cursorRow} вне нарисованных строк (${sec.left.length})\n${dump(sec)}`);
}

/** Курсор за списком у секций с клампом до последней записи (корзина, resolve, gap). */
function checkClampedRow(label: string, sec: Section, lastItemRow: number): void {
  assert.equal(markedRows(sec).length, 0, `${label}: за списком «> »-строка не маркуется\n${dump(sec)}`);
  assert.equal(sec.cursorRow, lastItemRow,
    `${label}: cursorRow=${sec.cursorRow}, кламп обязан держать последнюю строку списка (${lastItemRow})\n${dump(sec)}`);
  assert.ok(sec.cursorRow >= -1 && sec.cursorRow < sec.left.length,
    `${label}: cursorRow=${sec.cursorRow} вне нарисованных строк (${sec.left.length})\n${dump(sec)}`);
}

// ─── Фикстуры ───

const det = (over: Partial<Environment['details']> = {}): Environment['details'] => ({
  hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [],
  settingsError: null, mcpError: null, mcpSkipped: [],
  modelsLink: 'off',
  rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' },
  missingPackages: [], artifactConflicts: [], storeDir: null,
  ...over,
});
const env = (name: string, over: { main?: boolean; path?: string; details?: Partial<Environment['details']> } = {}): Environment => ({
  name, path: over.path ?? '/root/' + name, main: over.main, details: det(over.details),
});
const mainEnv = (warn = false): Environment =>
  env('agent-main', { path: '/home/u/.pi/agent', main: true, details: warn ? { settingsError: 'Unexpected token }' } : {} });

/** Список окружений: основная запись первой + `count - 1` обычных; `warn` — одна с битым settings.json. */
const envList = (count: number, warn: boolean): Environment[] => {
  const list: Environment[] = [mainEnv(warn && count === 1)];
  for (let i = 1; i < count; i++) list.push(env(`e${String(i).padStart(2, '0')}`, warn && i === 1 ? { details: { settingsError: 'Unexpected token }' } } : {}));
  return list;
};

const pad = (i: number): string => String(i).padStart(2, '0');
const storePkg = (i: number): PkgItem => ({
  source: `npm:store-pkg-${pad(i)}`, name: `store-pkg-${pad(i)}`, path: `npm/node_modules/store-pkg-${pad(i)}`,
  version: '1.0.0', description: null, extensions: [], skills: [],
});
const storePkgs = (n: number): PkgItem[] => Array.from({ length: n }, (_, i) => storePkg(i));

const srv = (name: string): McpServer => ({ name, type: 'stdio', command: 'npx', args: [], env: {}, headers: {} });
const servers = (n: number): McpServer[] => Array.from({ length: n }, (_, i) => srv(`srv-${pad(i)}`));
const liveStatus = (name: string): McpLiveStatus => ({
  name, scope: 'project', source: '.pi/mcp.json', enabled: true, exposure: '', transport: 'stdio', state: 'connected', tools: ['tool-a'],
});
const liveReport = (names: string[]): { servers: McpLiveStatus[]; errors: string[] } => ({ servers: names.map(liveStatus), errors: [] });

const catalogPkg = (i: number): CatalogPkg => ({
  name: `pi-cat-${pad(i)}`, types: ['extension'], downloads: 1000 - i, description: null, author: 'dev',
});
const catalogPkgs = (n: number): CatalogPkg[] => Array.from({ length: n }, (_, i) => catalogPkg(i));
const toolsOf = (n: number): ToolItem[] => Array.from({ length: n }, (_, i) => ({ name: `tool-${pad(i)}`, path: `extensions/tool-${pad(i)}/index.ts` }));
const skillsOf = (n: number): SkillItem[] => Array.from({ length: n }, (_, i) => ({ name: `skill-${pad(i)}`, path: `skills/skill-${pad(i)}` }));
const provider = (name: string, modelCount: number): Provider => ({
  name, models: Array.from({ length: modelCount }, (_, i) => ({ id: `${name}-model-${i}` })),
});
const promptItems = (n: number): string[] => Array.from({ length: n }, (_, i) => `prompt-${pad(i)}`);
const themeItems = (n: number): string[] => Array.from({ length: n }, (_, i) => `theme-${pad(i)}`);

const catalogEmpty = emptyCatalog();
const catalogNormal: Catalog = {
  providers: [provider('prov-a', 2), provider('prov-b', 1)],
  tools: toolsOf(3), skills: skillsOf(2), packages: storePkgs(2), mcp: servers(2),
};
const catalogBig: Catalog = {
  providers: [provider('prov-a', 10), provider('prov-b', 10)],
  tools: toolsOf(20), skills: skillsOf(20), packages: storePkgs(20), mcp: servers(20),
};

const extEnvs = [env('dev-x')];

// Предметы общего каталога (строка «Общий состав артефактов» и её суб-экраны):
// один предмет со снятием и один видимый всем — разные ветки суффикса строки.
const compItem = (over: Partial<ArtifactCompItem> = {}): ArtifactCompItem => ({
  root: 'skills', item: 'e2e',
  visible: ['dev-x'], disabled: [{ env: 'dev-y', via: ['entry'] }],
  objectForm: [], opaque: [], manageable: true, ...over,
});
const compItems = (): ArtifactCompItem[] => [
  compItem(),
  compItem({ root: 'extensions', item: 'alpha.ts', visible: ['dev-x', 'dev-y'], disabled: [] }),
];
const conflictEnvs = [env('env-a', { details: { packages: ['npm:conf-pkg'] } }), env('env-b', { details: { packages: ['npm:conf-pkg@2.0.0'] } })];
const CONFLICT_ID = pkgIdentity('npm:conf-pkg');

// ─── Прогон ───

test('инвариант cursorRow: «> »-строка стоит ровно на cursorRow во всех секциях-списках', () => {
  const SIZES: Array<[number, number]> = [];
  for (const w of [40, 61, 62, 100, 140]) for (const h of [8, 14, 24]) SIZES.push([w, h]);
  const wide = (w: number): boolean => w >= WIDE_MIN;
  const size = (w: number, h: number): string => `${w}x${h}`;

  // ── 1. Вкладка «Окружения»: окружения + «Создать» + «Корзина», разделитель после списка ──
  for (const count of [1, 5, 30]) for (const warn of [false, true]) for (const trashCount of [0, 3]) {
    const envs = envList(count, warn);
    const legal = listLength('envs', count); // envs.length + 2
    for (let selected = 0; selected < legal; selected++) {
      const state: AppState = { ...initialState(), tab: 'envs', selected };
      const label = `envs(${count}${warn ? ',⚠' : ''},trash=${trashCount}) sel=${selected}`;
      for (const [w, h] of SIZES) {
        checkCursor(`${label} ${size(w, h)}`, renderEnvList(envs, state, sectionCtx(state, w, h, envs), trashCount), true);
      }
    }
    // За списком (редьюсер клампит, но страховка обязана держать последнюю строку;
    // в одноколоночной раскладке страховка считает от НАЛИЧНЫХ строк — после слияния
    // правой колонки в левую это последняя строка панели, не списка).
    for (let selected = legal; selected < legal + 3; selected++) {
      const state: AppState = { ...initialState(), tab: 'envs', selected };
      for (const [w, h] of SIZES) {
        checkBeyondLastRow(`envs(${count}${warn ? ',⚠' : ''},trash=${trashCount}) sel=${selected} (за списком) ${size(w, h)}`, renderEnvList(envs, state, sectionCtx(state, w, h, envs), trashCount), true, selected);
      }
    }
  }

  // ── 2. Вкладка «Расширения»: список пакетов хранилища + кнопки (+ состав артефактов, чистки) ──
  for (const n of [0, 1, 3, 12]) for (const orph of [0, 1]) for (const comp of [0, 1]) {
    const base: AppState = {
      ...initialState(), tab: 'extensions', storePackages: storePkgs(n),
      storeOrphans: orph === 1 ? ['npm:gone-ext'] : [],
      artifactComp: comp === 1 ? compItems() : [],
    };
    const legal = listLength('extensions', 0, n, base);
    const label = `ext-list(n=${n},orph=${orph},comp=${comp})`;
    for (let selected = 0; selected < legal; selected++) {
      const state = { ...base, selected };
      for (const [w, h] of SIZES) {
        checkCursor(`${label} sel=${selected} ${size(w, h)}`, renderExtTab(null, sectionCtx(state, w, h, extEnvs)), true);
      }
    }
    // За списком (редьюсер клампит, но страховка обязана держать последнюю строку).
    for (let selected = legal; selected < legal + 3; selected++) {
      const state = { ...base, selected };
      for (const [w, h] of SIZES) {
        checkBeyondLastRow(`${label} sel=${selected} (за списком) ${size(w, h)}`, renderExtTab(null, sectionCtx(state, w, h, extEnvs)), wide(w));
      }
    }
  }
  // Конфликт источников: «⚠» у строки и панель справа не сдвигают левую колонку.
  {
    const base: AppState = { ...initialState(), tab: 'extensions', storePackages: [{ ...storePkg(0), source: CONFLICT_ID, name: 'conf-pkg' }] };
    for (let selected = 0; selected < listLength('extensions', 0, 1, base); selected++) {
      const state = { ...base, selected };
      for (const [w, h] of SIZES) {
        checkCursor(`ext-conflict sel=${selected} ${size(w, h)}`, renderExtTab(null, sectionCtx(state, w, h, conflictEnvs)), true);
      }
    }
  }

  // ── 3. Вкладка «Расширения»: суб-экраны ──
  // Busy/подтверждение: списка нет, курсора нет.
  const extBusy: Array<[ExtView, Parameters<typeof freshExt>[0]]> = [
    ['confirm-remove', { removing: 'npm:store-pkg-00' }],
    ['installing', { installing: 'npm:pi-x' }],
    ['updating', { updating: 'npm:store-pkg-00' }],
    ['removing', { removing: 'npm:store-pkg-00' }],
    ['resolving', { resolving: 'npm:conf-pkg' }],
    ['confirm-orphans', { purge: ['npm:gone-ext'] }],
    ['removing-orphans', { removing: 'npm:gone-ext' }],
    // Состав артефактов: подтверждение и синхронная запись — списков нет, курсора нет.
    ['artifact-confirm', { compose: { root: 'skills', item: 'e2e', on: true } }],
    ['composing', { compose: { root: 'skills', item: 'e2e', on: true } }],
  ];
  for (const [view, over] of extBusy) {
    const state: AppState = { ...initialState(), tab: 'extensions', ext: freshExt({ view, ...over }) };
    for (const [w, h] of SIZES) {
      checkNoCursor(`ext-busy(${view}) ${size(w, h)}`, renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs)));
    }
  }
  // Состав артефактов: список предметов (курсор по предметам, кламп внутри секции).
  {
    const items = compItems();
    for (let cursor = 0; cursor <= items.length + 2; cursor++) {
      const state: AppState = { ...initialState(), tab: 'extensions', artifactComp: items, ext: freshExt({ view: 'artifacts', cursor }) };
      for (const [w, h] of SIZES) {
        const sec = renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs));
        const label = `ext-artifacts(cur=${cursor}) ${size(w, h)}`;
        if (cursor < items.length) checkCursor(label, sec, true);
        else checkClampedRow(label, sec, items.length); // 1 + (len - 1) — последняя строка списка
      }
    }
    // Пустой состав: строка «— пусто —», курсора нет (редьюсер туда не заходит).
    const emptyState: AppState = { ...initialState(), tab: 'extensions', artifactComp: [], ext: freshExt({ view: 'artifacts', cursor: 0 }) };
    for (const [w, h] of SIZES) {
      checkNoCursor(`ext-artifacts(empty) ${size(w, h)}`, renderExtTab(emptyState.ext, sectionCtx(emptyState, w, h, extEnvs)));
    }
    // Подтверждение состава: жертвы перечислены, но списка-с курсором нет — cursorRow -1.
    for (const on of [true, false]) {
      const state: AppState = { ...initialState(), tab: 'extensions', artifactComp: items, ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'e2e', on } }) };
      for (const [w, h] of SIZES) {
        checkNoCursor(`ext-artifact-confirm(on=${on}) ${size(w, h)}`, renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs)));
      }
    }
  }
  // Пикер каталога pi.dev: курсор по пакетам каталога (строка 2 + i).
  for (const n of [0, 3]) for (const status of ['ready', 'loading', 'error'] as const) {
    const legal = status === 'ready' ? Math.max(n, 1) : 1;
    for (let cursor = 0; cursor < legal; cursor++) {
      const state: AppState = {
        ...initialState(), tab: 'extensions',
        ext: freshExt({ view: 'catalog', catalogStatus: status, catalog: catalogPkgs(n), query: '', cursor }),
      };
      for (const [w, h] of SIZES) {
        // loading/error: список не нарисован, cursorRow = -1; ready с пустым каталогом: cursorRow
        // стоит на «— пусто —» (курсор легален, маркера нет); ready с пакетами: маркер на 2+cursor.
        const expect = status === 'ready' && n > 0;
        const sec = renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs));
        if (status === 'ready') checkCursor(`ext-catalog(n=${n}) cur=${cursor} ${size(w, h)}`, sec, expect);
        else checkNoCursor(`ext-catalog(${status}) ${size(w, h)}`, sec);
      }
    }
    // За списком каталога (только ready: у loading/error списка нет, cursorRow = -1).
    if (status === 'ready') {
      for (let cursor = legal; cursor < legal + 3; cursor++) {
        const state: AppState = {
          ...initialState(), tab: 'extensions',
          ext: freshExt({ view: 'catalog', catalogStatus: status, catalog: catalogPkgs(n), query: '', cursor }),
        };
        for (const [w, h] of SIZES) {
          checkBeyondLastRow(`ext-catalog(n=${n}) cur=${cursor} (за списком) ${size(w, h)}`, renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs)), wide(w), cursor);
        }
      }
    }
  }
  // Resolve: выбор источника-победителя (курсор по уникальным источникам, кламп внутри секции).
  {
    const sources = conflictSources(packageConflicts(conflictEnvs).find((c) => c.name === CONFLICT_ID)!);
    assert.equal(sources.length, 2, 'фикстура конфликта обязана давать два источника');
    for (const confirm of [false, true]) for (let cursor = 0; cursor <= sources.length + 2; cursor++) {
      const state: AppState = {
        ...initialState(), tab: 'extensions',
        ext: freshExt({ view: 'resolve', conflictName: CONFLICT_ID, cursor, confirm }),
      };
      for (const [w, h] of SIZES) {
        const sec = renderExtTab(state.ext, sectionCtx(state, w, h, conflictEnvs));
        const label = `ext-resolve(cur=${cursor},confirm=${confirm}) ${size(w, h)}`;
        if (cursor < sources.length) checkCursor(label, sec, true);
        else checkClampedRow(label, sec, sources.length); // 1 + (len - 1) — последняя строка списка
      }
    }
    // Пустой resolve (конфликт не найден): курсора нет — артефакт «cursorRow=-1», не промах.
    const state: AppState = { ...initialState(), tab: 'extensions', ext: freshExt({ view: 'resolve', conflictName: 'npm:no-such', cursor: 3 }) };
    for (const [w, h] of SIZES) checkNoCursor(`ext-resolve(empty) ${size(w, h)}`, renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs)));
  }
  // Gap: приведение реестра (тот же кламп).
  {
    const gaps = [
      { identity: 'npm:gap-a', declared: 'npm:gap-a', registered: [] },
      { identity: 'npm:gap-b', declared: 'npm:gap-b@1.0.0', registered: ['npm:gap-b'] },
    ];
    for (const confirm of [false, true]) for (let cursor = 0; cursor <= gaps.length + 2; cursor++) {
      const state: AppState = { ...initialState(), tab: 'extensions', storeGaps: gaps, ext: freshExt({ view: 'gap', cursor, confirm }) };
      for (const [w, h] of SIZES) {
        const sec = renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs));
        const label = `ext-gap(cur=${cursor},confirm=${confirm}) ${size(w, h)}`;
        if (cursor < gaps.length) checkCursor(label, sec, true);
        else checkClampedRow(label, sec, gaps.length);
      }
    }
    const state: AppState = { ...initialState(), tab: 'extensions', storeGaps: [], ext: freshExt({ view: 'gap', cursor: 2 }) };
    for (const [w, h] of SIZES) checkNoCursor(`ext-gap(empty) ${size(w, h)}`, renderExtTab(state.ext, sectionCtx(state, w, h, extEnvs)));
  }

  // ── 4. Вкладка «MCP»: список (union конфига и живого отчёта) + кнопка «＋ Добавить» ──
  for (const n of [0, 1, 4]) for (const live of [null, liveReport(['aaa']), liveReport(['zzz', 'mmm'])]) {
    const base: AppState = { ...initialState(), tab: 'mcp', catalog: { ...catalogEmpty, mcp: servers(n) }, mcpLive: live };
    const legal = mcpRows(base); // union + кнопка
    const label = `mcp-list(n=${n},live=${live === null ? 'нет' : live.servers.length})`;
    for (let selected = 0; selected < legal; selected++) {
      const state = { ...base, selected };
      for (const [w, h] of SIZES) {
        checkCursor(`${label} sel=${selected} ${size(w, h)}`, renderMcpTab(null, sectionCtx(state, w, h, extEnvs)), true);
      }
    }
    for (let selected = legal; selected < legal + 3; selected++) {
      const state = { ...base, selected };
      for (const [w, h] of SIZES) {
        checkBeyondLastRow(`${label} sel=${selected} (за списком) ${size(w, h)}`, renderMcpTab(null, sectionCtx(state, w, h, extEnvs)), wide(w));
      }
    }
  }
  // Busy вкладки «MCP».
  for (const view of ['submitting', 'confirm-remove', 'removing'] as const) {
    const state: AppState = { ...initialState(), tab: 'mcp', mcp: { view, form: view === 'submitting' ? freshMcpForm() : null, removing: view === 'confirm-remove' ? 'srv-00' : null } };
    for (const [w, h] of SIZES) {
      checkNoCursor(`mcp-busy(${view}) ${size(w, h)}`, renderMcpTab(state.mcp, sectionCtx(state, w, h, extEnvs)));
    }
  }

  // ── 5. Форма добавления MCP (вкладка и форма окружения): строки по типу ──
  for (const type of ['stdio', 'http'] as const) {
    const rows = mcpFormRows(type).length;
    for (let cursor = 0; cursor < rows; cursor++) {
      const form = { ...freshMcpForm(), type, cursor };
      const state: AppState = { ...initialState(), tab: 'mcp', mcp: { view: 'add', form, removing: null } };
      const cr: CreateState = { ...freshEdit('dev', {}, catalogEmpty), view: 'mcp', mcpAdd: form };
      const stateForm: AppState = { ...initialState(), sub: 'create', create: cr, catalog: catalogEmpty };
      for (const [w, h] of SIZES) {
        const label = `mcp-form(${type}) cur=${cursor} ${size(w, h)}`;
        checkCursor(label, renderMcpTab(state.mcp, sectionCtx(state, w, h, extEnvs)), true);
        checkCursor(`${label} (через форму)`, renderCreate(cr, sectionCtx(stateForm, w, h, extEnvs)), true);
        checkCursor(`${label} (напрямую)`, renderMcpForm(form, sectionCtx(stateForm, w, h, extEnvs), 'заголовок'), true);
      }
    }
    // За строками формы: страховка держит последнюю нарисованную строку (три пути рендера —
    // через вкладку, через форму окружения и напрямую; напрямую `left` не сливается).
    for (let cursor = rows; cursor < rows + 3; cursor++) {
      const form = { ...freshMcpForm(), type, cursor };
      const state: AppState = { ...initialState(), tab: 'mcp', mcp: { view: 'add', form, removing: null } };
      const cr: CreateState = { ...freshEdit('dev', {}, catalogEmpty), view: 'mcp', mcpAdd: form };
      const stateForm: AppState = { ...initialState(), sub: 'create', create: cr, catalog: catalogEmpty };
      for (const [w, h] of SIZES) {
        const label = `mcp-form(${type}) cur=${cursor} (за списком) ${size(w, h)}`;
        checkBeyondLastRow(label, renderMcpTab(state.mcp, sectionCtx(state, w, h, extEnvs)), wide(w), cursor);
        checkBeyondLastRow(`${label} (через форму)`, renderCreate(cr, sectionCtx(stateForm, w, h, extEnvs)), wide(w), cursor);
        checkBeyondLastRow(`${label} (напрямую)`, renderMcpForm(form, sectionCtx(stateForm, w, h, extEnvs), 'заголовок'), true, cursor);
      }
    }
  }

  // ── 6. Форма создания/редактирования: все view ──
  const formFixtures: Array<{ name: string; catalog: Catalog; base: CreateState }> = [
    { name: 'empty', catalog: catalogEmpty, base: freshCreate() },
    { name: 'empty-edit', catalog: catalogEmpty, base: freshEdit('dev', {}, catalogEmpty) },
    { name: 'normal', catalog: catalogNormal, base: freshCreate() },
    { name: 'normal-edit', catalog: catalogNormal, base: freshEdit('dev', {}, catalogNormal) },
    { name: 'big', catalog: catalogBig, base: freshCreate() },
    { name: 'big-edit', catalog: catalogBig, base: { ...freshEdit('dev', {}, catalogBig, servers(3)), packages: ['npm:env-only-pkg'] } },
  ];
  // Длина списка view и expectation маркера на легальном курсоре.
  const viewLen = (cr: CreateState, catalog: Catalog): number => {
    switch (cr.view) {
      case 'form': return formRows(cr.mode, cr.main, extraRows(cr));
      case 'providers': return catalog.providers.length;
      case 'models': return catalog.providers.find((p) => p.name === cr.provider)?.models.length ?? 0;
      case 'tools': return (cr.toolItems ?? catalog.tools.map((t) => t.name)).length;
      case 'skills': return (cr.skillItems ?? catalog.skills.map((s) => s.name)).length;
      case 'prompts': return cr.promptItems.length;
      case 'themes': return cr.themeItems.length;
      case 'packages': return packageListSources(cr, catalog).length + 1 + (cr.mode === 'edit' ? 1 : 0);
      case 'mcp': return (cr.mode === 'edit' ? mcpListNames(cr.envMcp, catalog.mcp) : catalog.mcp.map((s) => s.name)).length + (cr.mode === 'edit' ? 1 : 0);
      case 'model-list': return modelRows(cr).length;
      case 'install': return cr.installStatus === 'ready' ? filterPackages(cr.installCatalog, cr.query).length : 0;
      default: return -1; // busy — вне списка view
    }
  };
  const listViews: CreateView[] = ['form', 'providers', 'models', 'tools', 'skills', 'prompts', 'themes', 'packages', 'mcp', 'model-list', 'install'];
  for (const { name, catalog, base } of formFixtures) {
    const installPkgs = catalogBig === catalog ? catalogPkgs(20) : catalog === catalogNormal ? catalogPkgs(3) : [];
    const prItems = catalogBig === catalog ? promptItems(20) : catalog === catalogNormal ? promptItems(2) : [];
    const thItems = catalogBig === catalog ? themeItems(20) : catalog === catalogNormal ? themeItems(2) : [];
    for (const view of listViews) {
      const cr: CreateState = {
        ...base, view,
        provider: view === 'models' ? catalog.providers[0]?.name ?? null : base.provider,
        installCatalog: installPkgs, installStatus: 'ready', query: '',
        promptItems: prItems, themeItems: thItems,
      };
      const len = viewLen(cr, catalog);
      const legal = Math.max(len, 1); // пустой список: курсор 0 легален (редьюсер его не двигает)
      const label = `form(${name},${view})`;
      for (let cursor = 0; cursor < legal; cursor++) {
        // Маркер ждём, когда у курсора есть что рисовать: предмет списка или кнопка.
        const expect = view === 'form' ? true : len > 0;
        const at: CreateState = { ...cr, cursor };
        const state: AppState = { ...initialState(), sub: 'create', create: at, catalog };
        for (const [w, h] of SIZES) {
          checkCursor(`${label} cur=${cursor} ${size(w, h)}`, renderCreate(at, sectionCtx(state, w, h, extEnvs)), expect);
        }
      }
      // Курсор за нарисованным списком — у всех списочных view: страховка секций держит
      // cursorRow в нарисованных строках. Пустой список: курсор 0 легален (редьюсер его не
      // двигает) — за список идёт курсор ≥ 1; у непустого — курсор ≥ len.
      for (let cursor = Math.max(len, 1); cursor < Math.max(len, 1) + 3; cursor++) {
        const at: CreateState = { ...cr, cursor };
        const state: AppState = { ...initialState(), sub: 'create', create: at, catalog };
        for (const [w, h] of SIZES) {
          checkBeyondLastRow(`${label} cur=${cursor} (за списком) ${size(w, h)}`, renderCreate(at, sectionCtx(state, w, h, extEnvs)), wide(w), cursor);
        }
      }
    }
    // Строка «form» с связанными корнями: строки «Промпты»/«Темы» + отметки состава.
    {
      const linked: CreateState = { ...base, view: 'form', promptsLinked: true, themesLinked: true, promptItems: prItems, themeItems: thItems };
      const rows = formRows(linked.mode, linked.main, extraRows(linked));
      for (let cursor = 0; cursor < rows; cursor++) {
        const at: CreateState = { ...linked, cursor };
        const state: AppState = { ...initialState(), sub: 'create', create: at, catalog };
        for (const [w, h] of SIZES) {
          checkCursor(`form(${name},linked) cur=${cursor} ${size(w, h)}`, renderCreate(at, sectionCtx(state, w, h, extEnvs)), true);
        }
      }
    }
    // Busy- view формы: списка нет, курсора нет.
    const busyViews: CreateView[] = ['store-confirm', 'store-op', 'confirm-delete', 'deleting', 'submitting', 'confirm-remove', 'removing', 'updating', 'installing', 'mcp-op', 'mcp-submitting', 'mcp-confirm-remove'];
    for (const view of busyViews) {
      const cr: CreateState = { ...base, view };
      const state: AppState = { ...initialState(), sub: 'create', create: cr, catalog };
      for (const [w, h] of SIZES) {
        checkNoCursor(`form(${name},${view}) ${size(w, h)}`, renderCreate(cr, sectionCtx(state, w, h, extEnvs)));
      }
    }
    // Пикер установки с пустым фильтром и статусами загрузки: маркера нет (списка нет).
    {
      const cr: CreateState = { ...base, view: 'install', installCatalog: installPkgs, installStatus: 'ready', query: 'zzz-нет-такого' };
      const state: AppState = { ...initialState(), sub: 'create', create: cr, catalog };
      for (const [w, h] of SIZES) {
        checkCursor(`form(${name},install,пустой-фильтр) ${size(w, h)}`, renderCreate(cr, sectionCtx(state, w, h, extEnvs)), false);
      }
      for (const status of ['loading', 'error'] as const) {
        const cr2: CreateState = { ...cr, installStatus: status };
        for (const [w, h] of SIZES) {
          checkNoCursor(`form(${name},install,${status}) ${size(w, h)}`, renderCreate(cr2, sectionCtx({ ...state, create: cr2 }, w, h, extEnvs)));
        }
      }
    }
  }

  // ── 7. Суб-экран «Корзина»: записи (каталог и файл) + подтверждение удаления ──
  for (let n = 0; n <= 5; n++) {
    const entries: TrashEntry[] = Array.from({ length: n }, (_, i) => i % 2 === 1
      ? { dirName: `e${pad(i)}@${1700000000000 + i}`, name: `old-env-${pad(i)}`, ts: 1700000000000 + i, path: `/root/.trash/e${pad(i)}@${1700000000000 + i}`, kind: 'file', fileName: 'models.json' }
      : { dirName: `e${pad(i)}@${1700000000000 + i}`, name: `old-env-${pad(i)}`, ts: 1700000000000 + i, path: `/root/.trash/e${pad(i)}@${1700000000000 + i}`, kind: 'dir' });
    for (let cursor = 0; cursor <= n + 2; cursor++) {
      for (const confirm of [null, ...(n > 0 ? [entries[n - 1].dirName] : [])]) {
        const tr = freshTrash({ cursor, confirm });
        const state: AppState = { ...initialState(), tab: 'envs', trash: tr };
        const label = `trash(n=${n},cur=${cursor},confirm=${confirm !== null})`;
        for (const [w, h] of SIZES) {
          const sec = renderTrashTab(tr, entries, sectionCtx(state, w, h, extEnvs));
          if (n === 0) checkNoCursor(`${label} ${size(w, h)}`, sec);
          else if (cursor < n) checkCursor(`${label} ${size(w, h)}`, sec, true);
          else checkClampedRow(`${label} ${size(w, h)}`, sec, n); // 1 + (n - 1) — последняя запись
        }
      }
    }
  }

  // ── 8. Вкладка «Обновление»: маркер только на строках команд ──
  for (const kind of ['npm-global', 'pi-package', 'source'] satisfies InstallKind[]) {
    const cmds = updateCommands(kind).length;
    const info: SelfUpdate = { latest: '0.4.0', installed: '0.3.0', kind, checkedAt: 1700000000000 };
    const rowsFixtures: Array<{ name: string; check: 'ready' | 'loading' | 'error'; rows: ChangelogRow[] }> = [
      { name: 'ready-empty', check: 'ready', rows: [] },
      {
        name: 'ready-rows', check: 'ready',
        rows: [
          { kind: 'version', text: 'v0.4.0' },
          { kind: 'section', text: 'Исправления' },
          { kind: 'item', text: 'длинная строка чейнджлога, которая на узкой ширине кадра обязана перенестись на несколько строк списка' },
          { kind: 'item', text: 'ещё один предмет чейнджлога' },
          { kind: 'item', text: 'третий предмет — список короче кадра и длиннее него по мере надобности' },
        ],
      },
      { name: 'loading', check: 'loading', rows: [] },
      { name: 'error', check: 'error', rows: [] },
    ];
    for (const rf of rowsFixtures) {
      const state: AppState = { ...initialState(), tab: 'update', selfUpdate: info, updateUi: { cursor: 0, check: rf.check, rows: rf.rows, copyRequest: null } };
      const len = updateListLength(state);
      const label = `update(${kind},${rf.name})`;
      for (let cursor = 0; cursor < len; cursor++) {
        const st = { ...state, updateUi: { ...state.updateUi!, cursor } };
        // Маркер рисуется только у командных строк (4..4+cmds); чейнджлог курсором не маркируется.
        const expect = cursor >= UPDATE_ROW_COMMANDS && cursor < UPDATE_ROW_COMMANDS + cmds;
        for (const [w, h] of SIZES) {
          checkCursor(`${label} cur=${cursor} ${size(w, h)}`, renderUpdateTab(info, st.updateUi!, sectionCtx(st, w, h, extEnvs)), expect);
        }
      }
      // За списком: маркера нет (командные строки заканчиваются раньше len), cursorRow обязан
      // оставаться в нарисованных строках. Далеко за всеми строками страховка держит последнюю
      // нарисованную строку; близкий курсор может прийтись на хромовые строки вкладки
      // («Проверено»/«Клавиши») — равенство последней строке для него не осмысленно.
      for (const cursor of [len, len + 1, len + 2, 500]) {
        const st = { ...state, updateUi: { ...state.updateUi!, cursor } };
        for (const [w, h] of SIZES) {
          checkBeyondLastRow(`${label} cur=${cursor} (за списком) ${size(w, h)}`, renderUpdateTab(info, st.updateUi!, sectionCtx(st, w, h, extEnvs)), true, cursor);
        }
      }
    }
  }

  // ── 9. Вкладка «Настройки»: пять строк, курсор — state.selected ──
  {
    const legal = listLength('settings', 0); // SETTINGS_COUNT
    for (let selected = 0; selected < legal; selected++) {
      const state: AppState = { ...initialState(), tab: 'settings', selected };
      for (const [w, h] of SIZES) {
        checkCursor(`settings sel=${selected} ${size(w, h)}`, renderSettings(state, sectionCtx(state, w, h, extEnvs)), true);
      }
    }
    // За списком: страховка держит последнюю нарисованную строку (renderSettings вызывается
    // напрямую — правая колонка в `left` не сливается на любой ширине).
    for (let selected = legal; selected < legal + 3; selected++) {
      const state: AppState = { ...initialState(), tab: 'settings', selected };
      for (const [w, h] of SIZES) {
        checkBeyondLastRow(`settings sel=${selected} (за списком) ${size(w, h)}`, renderSettings(state, sectionCtx(state, w, h, extEnvs)), true, selected);
      }
    }
  }

  // ── 10. Суб-экран «Клонирование»: имя копии — единственная строка списка ──
  for (const v of [
    { name: 'normal', cl: freshClone('dev', '/root/dev', 'ru'), source: env('dev') },
    { name: 'pending', cl: { ...freshClone('dev', '/root/dev', 'ru'), pending: true }, source: env('dev') },
    { name: 'error', cl: { ...freshClone('dev', '/root/dev', 'ru'), error: 'имя занято' }, source: env('dev') },
    { name: 'no-source', cl: freshClone('dev', '/root/dev', 'ru'), source: undefined },
  ]) {
    const state: AppState = { ...initialState(), tab: 'envs', clone: v.cl };
    for (const [w, h] of SIZES) {
      checkCursor(`clone(${v.name}) ${size(w, h)}`, renderCloneTab(v.cl, v.source, sectionCtx(state, w, h, extEnvs)), true);
    }
  }

  // ── 11. Кадр целиком: курсорная строка обязана быть ВИДИМА в окне (h=8 → 4 строки контента) ──
  // Секционный инвариант + `scrollTop` = маркер в кадре. Перебираются списки длиннее окна,
  // курсор — на границах и на кнопках: если `cursorRow` уходит ниже фактического индекса,
  // окно опускается и «> »-строка из кадра исчезает (ровно этот промах чинили в 847d811/a5203c16).
  const frameCase = (label: string, state: AppState, envs: Environment[], w: number, trashEntries: TrashEntry[] = []): void => {
    const frame = render({ state, envs, root: '/root', width: w, height: 8, useColor: false, status: null, trashEntries });
    const marked = frame.split('\n').filter((l) => l.startsWith('│' + MARKER));
    assert.equal(marked.length, 1, `${label}: «> »-строка не видна в кадре ${w}x8\n${frame}`);
  };
  {
    const envs = envList(30, false);
    for (const selected of [0, 15, 30, 31]) for (const w of [40, 100]) {
      frameCase(`frame(envs,sel=${selected})`, { ...initialState(), tab: 'envs', selected }, envs, w);
    }
    const base: AppState = { ...initialState(), tab: 'extensions', storePackages: storePkgs(12), storeOrphans: ['npm:gone-ext'] };
    for (const selected of [0, 6, 13, 14]) for (const w of [40, 100]) {
      frameCase(`frame(ext,sel=${selected})`, { ...base, selected }, extEnvs, w);
    }
    // Строка состава в кадре h=8: 3 пакета + кнопки; курсор на строке состава (индекс 5)
    // и на строке чистки (6) — окно обязана оставить обе в видимых строках.
    const compBase: AppState = { ...initialState(), tab: 'extensions', storePackages: storePkgs(3), storeOrphans: ['npm:gone-ext'], artifactComp: compItems() };
    for (const selected of [0, 5, 6]) for (const w of [40, 100]) {
      frameCase(`frame(ext-comp,sel=${selected})`, { ...compBase, selected }, extEnvs, w);
    }
    const mcpBase: AppState = { ...initialState(), tab: 'mcp', catalog: { ...catalogEmpty, mcp: servers(4) }, mcpLive: liveReport(['aaa', 'zzz']) };
    for (const selected of [0, 5, 6]) for (const w of [40, 100]) {
      frameCase(`frame(mcp,sel=${selected})`, { ...mcpBase, selected }, extEnvs, w);
    }
    const cr: CreateState = { ...freshEdit('dev', {}, catalogBig), view: 'packages', cursor: 0 };
    for (const cursor of [0, 10, 20, 21]) for (const w of [40, 100]) {
      frameCase(`frame(form-packages,cur=${cursor})`, { ...initialState(), sub: 'create', create: { ...cr, cursor }, catalog: catalogBig }, extEnvs, w);
    }
    const entries: TrashEntry[] = Array.from({ length: 5 }, (_, i) => ({ dirName: `e${pad(i)}@${1700000000000 + i}`, name: `old-env-${pad(i)}`, ts: 1700000000000 + i, path: `/root/.trash/e${pad(i)}`, kind: 'dir' }));
    for (const cursor of [0, 4]) for (const w of [40, 100]) {
      frameCase(`frame(trash,cur=${cursor})`, { ...initialState(), tab: 'envs', trash: freshTrash({ cursor }) }, extEnvs, w, entries);
    }
    const info: SelfUpdate = { latest: '0.4.0', installed: '0.3.0', kind: 'npm-global', checkedAt: 1700000000000 };
    const rows: ChangelogRow[] = [{ kind: 'version', text: 'v0.4.0' }, { kind: 'section', text: 'Исправления' }, { kind: 'item', text: 'предмет чейнджлога' }];
    // Только командная строка: чейнджлог курсором не маркируется, и «> »-строки в кадре нет.
    for (const w of [40, 100]) {
      frameCase(`frame(update,cur=4)`, { ...initialState(), tab: 'update', selfUpdate: info, updateUi: { cursor: 4, check: 'ready', rows, copyRequest: null } }, extEnvs, w);
    }
  }
});