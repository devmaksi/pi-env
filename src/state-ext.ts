import { filterPackages, type CatalogPkg } from './catalog.js';
import { conflictSources, type ConflictSource, type PackageConflict } from './environments.js';
import { clampToLen } from './state-form.js';
import { isPrintable } from './state-mcp.js';
import { backspaceBefore } from './text.js';
import { pageJump, type AppState, type Action, type ReducerCtx } from './state.js';
import type { OrphanSnapshot, ArtifactRoot } from './store.js';
import { compVictims, openComposeTarget, type ArtifactCompItem } from './composition.js';

/** Предмет списка чистки снимков-сирот (`ExtState.snapshots`). */
export interface SnapshotItem extends OrphanSnapshot {
  /**
   * Размер в байтах; `null` — ещё не вычислен (редьюсер фиксирует список на Enter,
   * хук достраивает размеры при открытии суб-экрана) либо не читается.
   */
  size: number | null;
}

/** Подэкраны вкладки «Расширения». */
export type ExtView =
  | 'catalog' | 'installing' | 'updating' | 'confirm-remove' | 'removing'
  | 'confirm-orphans' | 'removing-orphans'
  | 'confirm-snapshots' | 'removing-snapshots'
  | 'resolve' | 'resolving' | 'gap'
  | 'artifacts' | 'artifact-confirm' | 'composing';

export interface ExtState {
  view: ExtView;
  /** Курсор текущего списка: пикер каталога — по пакетам, `resolve` — по источникам. */
  cursor: number;
  /**
   * Шаг подтверждения на суб-экранах `resolve` и `gap`: первый Enter спрашивает,
   * второй запускает процесс. Операция снимает пакет с общего `<store>` и переписывает
   * `settings.json` всех окружений группы, поэтому без подтверждения остаётся единственный
   * разрушительный путь в фиче (`X` — просто удаление пакета — спрашивает).
   */
  confirm: boolean;
  updating: string | null;
  installing: string | null;
  removing: string | null;
  /** Идентичность пакета (`pkgIdentity`), которое разрешает суб-экран: конфликт или разрыв реестра. */
  conflictName: string | null;
  /** Источник, к которому приводится хранилище (view `resolving`). */
  resolving: string | null;
  /**
   * Осиротевшие объявления, которые убираются (view `confirm-orphans` → `removing-orphans`).
   * Список фиксируется на Enter: очередь обязана уйти по тому же набору, который показан
   * на подтверждении, а не по снимку, который пересчитывается после каждого `pi remove`.
   */
  purge: string[] | null;
  /**
   * Снимки-сироты, которые удаляются (view `confirm-snapshots` → `removing-snapshots`).
   * Список фиксируется на Enter из снимка `AppState.orphanSnapshots` — та же причина, что
   * у `purge`: очередь обязана уйти по показанному набору. Размеры достраивает хук при
   * открытии суб-экрана (обход дерева снимков дорог, на каждое нажатие клавиши запрещён).
   */
  snapshots: SnapshotItem[] | null;
  /**
   * Предмет, которым оперирует глобальная отметка (view `artifact-confirm` → `composing`):
   * корень, путь предмета и целевое состояние. Фиксируется на Enter из снимка
   * `AppState.artifactComp` — тот же принцип, что у `purge`: операция обязана уйти по тому,
   * что показано на подтверждении. `composing` — синхронная файловая операция (записи
   * `settings.json`), результат приходит `compose-result` и закрывает экран.
   */
  compose: { root: ArtifactRoot; item: string; on: boolean } | null;
  catalog: CatalogPkg[];
  catalogStatus: 'loading' | 'ready' | 'error';
  query: string;
}

/** Пустое состояние вкладки «Расширения» с переопределением полей. */
export function freshExt(partial: Partial<ExtState>): ExtState {
  return {
    view: 'catalog', cursor: 0, confirm: false, updating: null, installing: null, removing: null,
    conflictName: null, resolving: null, purge: null, snapshots: null, compose: null, catalog: [], catalogStatus: 'loading', query: '',
    ...partial,
  };
}

/**
 * Машина вкладки «Расширения» (вызывается, когда tab === 'extensions' && ext !== null).
 * null — непроцессированные клавиши (такие как tab) падают в общую машину.
 */
export function extMachine(state: AppState, action: Action, ctx: ReducerCtx): AppState | null {
  const ext = state.ext!;
  if (ext.view === 'catalog') return extCatalog(state, ext, action);
  if (ext.view === 'resolve') return extResolve(state, ext, action, ctx);
  if (ext.view === 'gap') return extGap(state, ext, action, ctx);
  if (ext.view === 'artifacts') return extArtifacts(state, ext, action);
  if (ext.view === 'artifact-confirm') return extArtifactConfirm(state, ext, action);
  if (ext.view === 'confirm-remove') {
    if (action === 'esc') return { ...state, ext: null };
    if (action === 'enter') return { ...state, ext: { ...ext, view: 'removing' } };
    return null; // в общую машину
  }
  // Подтверждение чистки осиротевших: один Enter спрашивает (экран перечисляет, что уйдёт
  // из реестра), второй запускает очередь `pi remove`. Одиночный Enter был бы однотактовым
  // разрушительным путём, чего правило «снимать объявление с общего хранилища только с
  // подтверждением» не допускает.
  if (ext.view === 'confirm-orphans') {
    if (action === 'esc') return { ...state, ext: null };
    if (action === 'enter') return { ...state, ext: { ...ext, view: 'removing-orphans' } };
    return null;
  }
  // Подтверждение чистки снимков-сирот: один Enter спрашивает (экран перечисляет, какие
  // копии уйдут, и их размеры), второй запускает последовательное удаление под замком
  // хранилища. Одиночный Enter был бы однотактовым разрушительным путём: снимок может
  // быть единственной копией перенесённого предмета.
  if (ext.view === 'confirm-snapshots') {
    if (action === 'esc') return { ...state, ext: null };
    if (action === 'enter') return { ...state, ext: { ...ext, view: 'removing-snapshots' } };
    return null; // в общую машину
  }
  // updating/installing/removing/resolving/removing-orphans/removing-snapshots/composing — клавиши не
  // отменяют: удаление снимков и запись состава — синхронные файловые операции, а не дочерний
  // процесс (конвенция store-op: экран не процессный, подсказка «Esc — прервать» на нём не
  // печатается; `composing` к тому же не успевает отрисоваться — операция синхронна).
  return state;
}

/**
 * Суб-экран «Общий состав артефактов»: ↑↓ по предметам общего каталога (круг),
 * PgUp/PgDn — страница, Enter — цель отметки с подтверждением, Esc — назад на вкладку.
 * Предметы `agents/` в списке есть (они общие), но Enter по ним молчит: pi не читает
 * `settings.agents`, снимать предмет там нечем.
 */
function extArtifacts(state: AppState, ext: ExtState, action: Action): AppState | null {
  const items = state.artifactComp;
  if (action === 'up' || action === 'down') {
    if (items.length === 0) return state;
    const delta = action === 'up' ? -1 : 1;
    return { ...state, ext: { ...ext, cursor: (ext.cursor + delta + items.length) % items.length } };
  }
  if (action === 'pageup' || action === 'pagedown') {
    const jump = pageJump(ext.cursor, items.length, action);
    return jump === null ? state : { ...state, ext: { ...ext, cursor: jump } };
  }
  if (action === 'esc') return { ...state, ext: null };
  if (action === 'enter') {
    const item = items[ext.cursor];
    if (item === undefined || !item.manageable) return state;
    const opened = openComposeTarget(item);
    // Нет жертв в обе стороны — состояние уже достигнуто: экран подтверждения был бы
    // обещанием работы, которой нет.
    if (opened === null) return state;
    return { ...state, ext: { ...ext, view: 'artifact-confirm', compose: { root: item.root, item: item.item, on: opened } } };
  }
  return null;
}

/**
 * Подтверждение глобальной отметки: ↑↓ переключает цель (список жертв меняется вместе с ней —
 * подтверждение относится к конкретной цели), Enter — записать состав во всех связанных
 * окружениях сразу, Esc — назад к списку. Глобальная отметка меняет `settings.json` всех
 * связанных окружений одним нажатием, поэтому она двухшаговая, как `resolve`/`gap`.
 */
function extArtifactConfirm(state: AppState, ext: ExtState, action: Action): AppState | null {
  const compose = ext.compose;
  if (compose === null) return { ...state, ext: null };
  if (action === 'up' || action === 'down') {
    return { ...state, ext: { ...ext, compose: { ...compose, on: !compose.on } } };
  }
  if (action === 'esc') return { ...state, ext: { ...ext, view: 'artifacts' } };
  if (action === 'enter') {
    const item = findCompItem(state.artifactComp, compose);
    // Снимок мог пересчтаться, пока экран открыт: если предмет исчез из него (внешнее удаление
    // из общего каталога) или жертв не осталось, Enter молчит — запись ушла бы вхолостую
    // (мёртвому предмету достались бы `-`-записи во всех связанных), а статус рапортовал бы
    // «записано» без изменения.
    if (item === undefined || compVictims(item, compose.on).length === 0) return state;
    return { ...state, ext: { ...ext, view: 'composing' } };
  }
  return null;
}

/** Предмет снимка по корню и пути (суб-экран подтверждения). */
export function findCompItem(items: ArtifactCompItem[], compose: { root: ArtifactRoot; item: string }): ArtifactCompItem | undefined {
  return items.find((it) => it.root === compose.root && it.item === compose.item);
}

/**
 * Суб-экран «Разрешить конфликт источников»: ↑↓ по уникальным источникам группы,
 * Enter — спросить подтверждение, повторный Enter — применить выбранный (цикл:
 * объявления окружений + хранилище), Esc — закрыть. Варианты берутся из снимка
 * окружений (`ctx.conflicts`), поэтому окружения, объявившие один и тот же источник,
 * не плодят лишних строк. Выбор другого источника снимает подтверждение: оно
 * относится к конкретному источнику, а инфо-панель показывает удаление именно его.
 */
function extResolve(state: AppState, ext: ExtState, action: Action, ctx: ReducerCtx): AppState | null {
  const sources = conflictSourcesOf(ctx, ext.conflictName);
  if (action === 'up' || action === 'down') {
    if (sources.length === 0) return state;
    const delta = action === 'up' ? -1 : 1;
    return { ...state, ext: { ...ext, cursor: (ext.cursor + delta + sources.length) % sources.length, confirm: false } };
  }
  if (action === 'pageup' || action === 'pagedown') {
    const jump = pageJump(ext.cursor, sources.length, action);
    return jump === null ? state : { ...state, ext: { ...ext, cursor: jump, confirm: false } };
  }
  if (action === 'esc') return { ...state, ext: null };
  if (action === 'enter') {
    const chosen = sources[ext.cursor];
    if (chosen === undefined) return state;
    if (!ext.confirm) return { ...state, ext: { ...ext, confirm: true } };
    return { ...state, ext: { ...ext, view: 'resolving', resolving: chosen.source, confirm: false } };
  }
  return null;
}

/**
 * Суб-экран «Привести хранилище к объявлениям окружений» (`view: 'gap'`): ↑↓ по разрывам
 * реестра, Enter — спросить подтверждение, повторный Enter — применить выбранный (тот же
 * цикл, что и у разрешения конфликта: объявления окружений группы + `pi remove`/`pi install`
 * в `<store>`), Esc — закрыть. Подтверждение нужно и здесь: `pi remove` проигравшего
 * снимает объявление с общего хранилища. Повтор идемпотентен: если реестр уже приведён,
 * разрыва в снимке нет и экран не открывается.
 */
function extGap(state: AppState, ext: ExtState, action: Action, ctx: ReducerCtx): AppState | null {
  const gaps = ctx.gaps ?? [];
  if (action === 'up' || action === 'down') {
    if (gaps.length === 0) return state;
    const delta = action === 'up' ? -1 : 1;
    return { ...state, ext: { ...ext, cursor: (ext.cursor + delta + gaps.length) % gaps.length, confirm: false } };
  }
  if (action === 'pageup' || action === 'pagedown') {
    const jump = pageJump(ext.cursor, gaps.length, action);
    return jump === null ? state : { ...state, ext: { ...ext, cursor: jump, confirm: false } };
  }
  if (action === 'esc') return { ...state, ext: null };
  if (action === 'enter') {
    const gap = gaps[ext.cursor];
    if (gap === undefined) return state;
    if (!ext.confirm) return { ...state, ext: { ...ext, confirm: true } };
    return {
      ...state,
      ext: { ...ext, view: 'resolving', conflictName: gap.identity, resolving: gap.declared, confirm: false },
    };
  }
  return state;
}

/** Источники конфликта по имени пакета; конфликта в снимке нет — пустой список. */
export function conflictSourcesOf(ctx: ReducerCtx, name: string | null): ConflictSource[] {
  if (name === null) return [];
  const conf: PackageConflict | undefined = ctx.conflicts?.find((c) => c.name === name);
  return conf === undefined ? [] : conflictSources(conf);
}

function extCatalog(state: AppState, ext: ExtState, action: Action): AppState | null {
  const pkgs = filterPackages(ext.catalog, ext.query);
  const n = pkgs.length;
  if (action === 'up' || action === 'down') {
    if (n === 0) return state;
    const delta = action === 'up' ? -1 : 1;
    return { ...state, ext: { ...ext, cursor: (ext.cursor + delta + n) % n } };
  }
  // PgUp/PgDn — страница по списку пакетов (зажим по границам, не круг: у стрелок круг).
  if (action === 'pageup' || action === 'pagedown') {
    const jump = pageJump(ext.cursor, n, action);
    return jump === null ? state : { ...state, ext: { ...ext, cursor: jump } };
  }
  if (action === 'backspace') {
    // по кодовым точкам: `slice(0, -1)` оставлял в запросе одиночный суррогат
    const query = backspaceBefore(ext.query, ext.query.length).text;
    return { ...state, ext: { ...ext, query, cursor: clampToLen(ext.cursor, filterPackages(ext.catalog, query).length) } };
  }
  if (action === 'esc') return { ...state, ext: null };
  if ((action === 'enter' || action === 'space') && n > 0) {
    return { ...state, ext: { ...ext, view: 'installing', installing: pkgs[ext.cursor].name } };
  }
  if (isPrintable(action)) {
    const query = ext.query + action;
    return { ...state, ext: { ...ext, query, cursor: clampToLen(ext.cursor, filterPackages(ext.catalog, query).length) } };
  }
  return null; // в общую машину
}
