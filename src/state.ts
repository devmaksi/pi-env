import { type EnvSettings } from './create.js';
import type { Catalog, PkgItem, Provider } from './catalog.js';
import { pkgIdentity, type PackageConflict, type RegistryGap } from './environments.js';
import { hotkey } from './keys.js';
import { localeCodes } from './i18n.js';
import { mergeLive } from './mcp.js';
import type { OrphanSnapshot } from './store.js';
import type { ArtifactCompItem } from './composition.js';
import type { StoreRegistryBroken, StoreRegistryCorrupt, StoreRegistryFile } from './store.js';
import type { McpLiveReport, McpServer } from './mcp.js';
import { mcpMachine, freshMcpForm, freshMcpTab, applyMcpLiveMain, onRefreshMcp } from './state-mcp.js';
import { extMachine, freshExt } from './state-ext.js';
import { createReducer } from './state-create.js';
import { freshTrash, applyTrashResult, trashMachine } from './state-trash.js';
import type { TrashState } from './state-trash.js';
import { cloneMachine, applyCloneResult, freshClone } from './state-clone.js';
import type { CloneState } from './state-clone.js';
import { freshCreate, freshEdit } from './state-form.js';
import { applyChangelogResult, applySelfUpdateResult, onRefreshUpdate, tabsOf, updateListLength, updateMachine } from './state-update.js';
import type { UpdateCheck, UpdateUi } from './state-update.js';
import type { ChangelogRow } from './selfupdate.js';
import type { SelfUpdate } from './selfupdate-net.js';
import type { CreateState, ArtifactMarks } from './state-form.js';
import type { ExtState } from './state-ext.js';
import type { McpTab } from './state-mcp.js';

export {
  freshCreate, freshEdit, packageListSources, formRows, modelRows, defaultModelRef, storeSummaryOf, storeEnableIntent,
  ROW_NAME, ROW_MODEL, ROW_MODELS, ROW_STORE, ROW_TOOLS, ROW_PACKAGES, ROW_SKILLS, ROW_PROMPTS, ROW_THEMES,
  ROW_MCP, ROW_ACTION, ROW_DELETE,
  extraRows, rowPrompts, rowThemes, rowMcp, rowAction, rowDelete,
  FORM_ROWS, MAX_NAME, UPDATE_ALL_ROW, INSTALL_ROW,
} from './state-form.js';
export type { CreateView, CreateState, ArtifactMarks } from './state-form.js';
export { mcpFormRows, mcpFormStep, mcpListNames, freshMcpForm, freshMcpTab, MCP_TYPES, MCP_EXPOSURES, MCP_ENUM_ROWS, enumValues, TEXT_ROWS } from './state-mcp.js';
export type { McpFormAdd, McpTabView, McpTab, McpFormStep, McpExposure } from './state-mcp.js';
export { freshExt, conflictSourcesOf, findCompItem } from './state-ext.js';
export { freshTrash, applyTrashResult, trashMachine } from './state-trash.js';
export type { TrashPending, TrashState } from './state-trash.js';
export { freshClone, cloneMachine, applyCloneResult } from './state-clone.js';
export type { CloneState } from './state-clone.js';
export { freshUpdateUi, tabsOf, updateMachine, applySelfUpdateResult, applyChangelogResult, onRefreshUpdate, selectedCommand, updateListLength, UPDATE_ROW_COMMANDS } from './state-update.js';
export type { UpdateCheck, UpdateUi } from './state-update.js';
export type { SelfUpdate } from './selfupdate-net.js';
export type { InstallKind, ChangelogRow } from './selfupdate.js';
export type { ExtView, ExtState, SnapshotItem } from './state-ext.js';
export type { ArtifactCompItem } from './composition.js';
export { compVictims, openComposeTarget } from './composition.js';
export type { PackageConflict, ConflictSource } from './environments.js';

export type Tab = 'envs' | 'extensions' | 'mcp' | 'settings' | 'update' | 'about';
export type Sub = 'create' | 'run' | null;

export type ControlKey =
  | 'up' | 'down' | 'left' | 'right'
  | 'tab' | 'enter' | 'space' | 'esc' | 'ctrlc' | 'backspace';

/** Управление (ControlKey) или любой одиночный печатный символ. */
export type Key = ControlKey | (string & {});

/** Статус проверки расширений на обновления. */
export type PkgCheck = 'idle' | 'checking' | 'done' | 'error';

export interface AppState {
  tab: Tab;
  focus: 'left' | 'right';
  selected: number;
  sub: Sub;
  colorToggle: boolean;
  recheckUpdates: boolean;
  /** Перепроверять живой статус MCP при каждом входе во вкладку «MCP»/в список MCP формы. */
  recheckMcp: boolean;
  /** Язык интерфейса; доступные языки — файлы src/locales/*.json. */
  language: string;
  quit: boolean;
  catalog: Catalog;
  /** Реестр общего хранилища пакетов — список вкладки «Расширения» (форма правки пользуется `catalog`). */
  storePackages: PkgItem[];
  /** Разрыв реестра хранилища: пакет объявлен окружениями, но не установлен в `<store>`. */
  storeGaps: RegistryGap[];
  /**
   * Осиротевшие объявления реестра (`<store>/settings.json` помнит их, а `settings.packages`
   * ни одного агента — нет). Это ОДИН снимок на все слои: им помечены строки списка, считается
   * сводка и строка «Убрать осиротевшие пакеты (N)», и по нему же reducer понимает, есть ли
   * куда вести курсор. Разные списки в этих местах разошлись бы на глазах у пользователя.
   */
  storeOrphans: string[];
  /**
   * Снимки-сироты `<store>`: копии корней, чей `storeAgentKey` не принадлежит ни одному
   * живому агенту (окружения + main + каталожные записи корзины). Это ОДИН снимок на все
   * слои — строка «Убрать снимки-сироты (N)», сводка и Enter берут его же (конвенция
   * осиротевших объявлений: своё вычисление в слое отрисовки дало бы два разных списка
   * и расхождение счётчика строки с пометками). Пересчёт — `readOrphanSnapshots` в `run.ts`.
   */
  orphanSnapshots: OrphanSnapshot[];
  /**
   * Состав общих артефактных корней (подрез 2b′): предметы `<store>/<root>` и то, кто их
   * видит и кто снял. Это ОДИН снимок на все слои (принцип `orphanSnapshots`): им помечена
   * строка «Общий состав артефактов», живёт суб-экран списка и подтверждение глобальной
   * отметки. Пересчёт — `readArtifactComp` в `run.ts` (там же, что у осиротевших).
   */
  artifactComp: ArtifactCompItem[];
  /**
   * Объявления реестра `<store>/settings.json` целиком (строки, а не разобранные пакеты):
   * суб-экраны `resolve`/`gap` показывают по ним, что сейчас стоит в хранилище и что
   * из него уедет. `listRegistryPackages` даёт не то же самое: объявление без файлов
   * пакета в него не входит по `git:`/`path:`-источникам.
   */
  storeRegistry?: string[];
  /**
   * Файл реестра `<store>/settings.json`: `absent` — его нет (вкладка говорит «хранилище не
   * подключено»), `present` — на месте, и пустой список это «реестр пуст», а не «хранилище
   * выключено» (pi оставляет `{"packages": []}` после последнего `pi remove`; битое содержимое
   * тоже остаётся `present` — этот факт несёт `storeRegistryCorrupt`), `broken` —
   * симлинк на отсутствующую цель: хранилище подключено, реестр не читается.
   * Поле обязательное: третьего значения вроде `undefined` у него нет, а молчаливый выбор
   * ветки «не подключено» уже сбивал фикстуры с чужой причиной прохождения.
   */
  storeRegistryFile: StoreRegistryFile;
  /**
   * Подробности, когда `storeRegistryFile === 'broken'`: цель ссылки (или `null`, если на пути
   * реестра каталог) и может ли `pi install` восстановить файл. `null` — деталей нет (состояние
   * не `broken` либо снимок не читался): вкладка тогда выбирает самую осторожную подсказку —
   * ручную починку, а не обещание установки.
   */
  storeRegistryBroken: StoreRegistryBroken | null;
  /**
   * Битое содержимое реестра: `<store>/settings.json` на месте и читается, но не разбирается
   * (`storeRegistryCorruptInfo`) — путь файла и текст сбоя разбора (очищен для кадра).
   * `null` — содержимое разбирается либо снимок не читался. При ненулевом значении вкладка
   * печатает не «реестр пуст», а «реестр не читается» (та же `ext.store.registry-broken`)
   * с путём и причиной: объявлений нет не потому, что реестр пуст, а потому что его не разобрать.
   * Поле обязательное: `null` — честное «факта нет», а не молчаливый выбор ветки «реестр пуст».
   */
  storeRegistryCorrupt: StoreRegistryCorrupt | null;
  /**
   * Есть ли общий пакетный корень `<store>/npm` как каталог. `false` — корень пропал,
   * и «нет файлов» у всех пакетов объясняется одной причиной (вкладка говорит о корне,
   * а не сводкой по пакетам). `undefined` — не проверялось (тестовые фикстуры).
   */
  storeNpmRoot?: boolean;
  create: CreateState | null;
  ext: ExtState | null;
  mcp: McpTab | null;
  /** Проверка живого статуса MCP и её результат (вкладка «MCP», main-агент). */
  mcpCheck: PkgCheck;
  mcpLive: McpLiveReport | null;
  /** Суб-экран «Корзина» на вкладке «Окружения» (null — показан список окружений). */
  trash: TrashState | null;
  /** Обновление самого pi-env: null — свеж или проверка не делалась/отключена. */
  selfUpdate: SelfUpdate | null;
  /** Содержимое вкладки «Обновление» (null — вкладки нет). */
  updateUi: UpdateUi | null;
  selfCheck: UpdateCheck;
  /** Прогресс загрузки каталога pi.dev (страницы); null — не грузится. */
  catalogProgress: { loaded: number; total: number } | null;
  /** Секунды идущего процесса/проверки для индикатора «⏳ N с»; null — индикатора нет. */
  opSeconds: number | null;
  /** Суб-экран «Клонирование окружения» на вкладке «Окружения» (null — суб-экрана нет). */
  clone: CloneState | null;
  pkgCheck: PkgCheck;
  pkgLatest: Record<string, string>;
}

export const TABS: readonly Tab[] = ['envs', 'extensions', 'mcp', 'settings', 'about'];
export const SETTINGS_COUNT = 5;
export const LANGUAGE_ROW = 4; // «Язык» — последняя строка, после переключателей

export function initialState(
  catalog: Catalog = emptyCatalog(), storePackages: PkgItem[] = catalog.packages, storeGaps: RegistryGap[] = [],
  storeRegistry: string[] = [], storeOrphans: string[] = [], storeRegistryFile: StoreRegistryFile = 'absent',
  storeRegistryBroken: StoreRegistryBroken | null = null,
  storeRegistryCorrupt: StoreRegistryCorrupt | null = null,
  orphanSnapshots: OrphanSnapshot[] = [],
  artifactComp: ArtifactCompItem[] = [],
): AppState {
  return {
    tab: 'envs', focus: 'left', selected: 0, sub: null, colorToggle: true, recheckUpdates: false, recheckMcp: false, quit: false, language: 'ru',
    // `absent` — честное значение «по умолчанию»: каталога хранилища, чей реестр не читался, нет
    catalog, storePackages, storeGaps, storeRegistry, storeOrphans, orphanSnapshots, artifactComp, storeRegistryFile, storeRegistryBroken, storeRegistryCorrupt, create: null, ext: null, mcp: null, trash: null, clone: null, catalogProgress: null, opSeconds: null, pkgCheck: 'idle', pkgLatest: {}, mcpCheck: 'idle', mcpLive: null, selfUpdate: null, updateUi: null, selfCheck: 'idle',
  };
}

export function emptyCatalog(): Catalog {
  return { providers: [], tools: [], packages: [], skills: [], mcp: [] };
}

/** Клавиша или сервисное действие (результат создания). */
export type Action =
  | Key
  | { type: 'create-result'; ok: boolean; message: string }
  | { type: 'edit-start'; name: string; path: string; main: boolean; settings: EnvSettings; mcp?: McpServer[];
      store?: boolean; storeRoots?: boolean; storeBroken?: boolean; storeUnreadable?: boolean; enabledModels?: string[]; modelCatalog?: Provider[];
      marks?: ArtifactMarks | null }
  | { type: 'store-result'; ok: boolean; message: string; store: boolean; storeRoots: boolean }
  | { type: 'run-result'; ok: boolean }
  | { type: 'delete-result'; ok: boolean; message: string }
  | { type: 'updates-result'; ok: boolean; latest: Record<string, string>; scope: 'main' | 'create' }
  | { type: 'update-result'; ok: boolean; message: string }
  | { type: 'remove-result'; ok: boolean; message: string }
  | { type: 'install-result'; ok: boolean; message: string; sources?: string[] }
  | { type: 'resolve-result'; ok: boolean; message: string }
  | { type: 'compose-result'; ok: boolean; message: string }
  | { type: 'mcp-result'; ok: boolean; message: string; scope: 'main' | 'create'; list?: McpServer[] }
  | { type: 'mcp-live-result'; ok: boolean; message: string; scope: 'main' | 'create'; report: McpLiveReport | null }
  | { type: 'trash-result'; ok: boolean; message: string }
  | { type: 'clone-start'; name: string; path: string }
  | { type: 'create-open'; fromMain?: boolean }
  | { type: 'clone-result'; ok: boolean; message: string; name?: string }
  | { type: 'self-update-result'; info: SelfUpdate | null }
  | { type: 'changelog-result'; ok: boolean; rows: ChangelogRow[] };

export function listLength(tab: Tab, envCount: number, pkgCount = 0, state?: AppState): number {
  if (tab === 'envs') return envCount + 2; // окружения + «Создать» + «Корзина»
  // пакеты + «Обновить все» + «Установить» + строки чистки: «Убрать осиротевшие пакеты»
  // и «Убрать снимки-сироты» — каждая есть только когда чистить есть что (иначе строка
  // была бы обещанием без работы), поэтому индекс снимков зависит от наличия строки пакетов.
  if (tab === 'extensions') {
    let len = pkgCount + 2;
    if (state !== undefined) {
      if (state.artifactComp.length > 0) len++;
      if (state.storeOrphans.length > 0) len++;
      if (state.orphanSnapshots.length > 0) len++;
    }
    return len;
  }
  // mcp: длина — из того же union-списка, что рисует кадр (`mcpRows`), поэтому снимок обязателен:
  // счёт по `catalog.mcp.length` живые строки вне `mcp.json` не видит (кнопка «Добавить»
  // становилась недостижимой). Отдельного «счёта без снимка» здесь нет намеренно: число на месте
  // `state` больше не принимает компилятор, а без снимка возвращаем 0 — «списка нет» видно сразу,
  // тогда как правдоподобная длина молча ломала бы навигацию.
  if (tab === 'mcp') return state === undefined ? 0 : mcpRows(state);
  if (tab === 'settings') return SETTINGS_COUNT;
  if (tab === 'update') return state === undefined ? 0 : updateListLength(state);
  return 0;
}

/**
 * Шаг PgUp/PgDn — одна «страница» строк списка. Высота кадра слоя состояния не знает
 * (окно списка считает `scrollTop` в `src/render.ts` по курсору), поэтому страница фиксирована —
 * та же идея, что и у стрелок: одна строка.
 */
export const PAGE_SIZE = 10;

/**
 * PgUp/PgDn: курсор списка шагает на страницу с зажимом по границам (не по кругу —
 * переход с конца на начало при шаге страницы дезориентирует; у стрелок круг сохраняется).
 * null — действие не клавиша страницы либо список пуст.
 */
export function pageJump(cursor: number, len: number, action: Action): number | null {
  if (action !== 'pageup' && action !== 'pagedown') return null;
  if (len <= 0) return null;
  return Math.max(0, Math.min(cursor + (action === 'pageup' ? -PAGE_SIZE : PAGE_SIZE), len - 1));
}

/** Пакеты, которые видит текущая вкладка: «Расширения» — реестр хранилища, форма — каталог агента. */
export function packagesOf(state: AppState, tab: Tab): PkgItem[] {
  return tab === 'extensions' ? state.storePackages : state.catalog.packages;
}

/**
 * Строки вкладки «MCP»: union `mcp.json` и живого отчёта (их же рисует `mcpList`, сортировка по
 * имени) плюс кнопка «Добавить». Это единственная длина для курсора вкладки: `catalog.mcp.length`
 * живые строки вне конфига не считает, поэтому ↓ до кнопки не доезжает, Enter по живой строке
 * открывает форму добавления, а `X` берёт имя другого сервера.
 */
export function mcpRows(state: AppState): number {
  return mergeLive(state.catalog.mcp, state.mcpLive).length + 1;
}

/**
 * Курсор — не дальше последней нарисованной строки вкладки «MCP» (живой отчёт её меняет).
 * Кламп законен, только пока активна вкладка «MCP» и открыт её список: `selected` — один на все
 * списки кадра, а живой отчёт приходит фоном (`doMcpCheck` в `run.ts` не ждёт результата), и
 * пользователь успевает уйти TAB'ом. Иначе отчёт сдвигал бы курсор «Окружений» (Enter запустил
 * бы другое окружение) или «Настроек» (Space переключил бы другую опцию). `sub !== null` —
 * страховка: `onTab` сбрасывает `sub`, поэтому пары «вкладка MCP + открытый суб-экран» нет.
 */
function clampMcpSelected(state: AppState): AppState {
  if (state.tab !== 'mcp' || state.sub !== null) return state;
  return { ...state, selected: Math.max(0, Math.min(state.selected, mcpRows(state) - 1)) };
}

function clampSelected(state: AppState, ctx: ReducerCtx): number {
  const len = listLength(state.tab, ctx.envNames.length, packagesOf(state, state.tab).length, state);
  return Math.max(0, Math.min(state.selected, len - 1));
}

/**
 * Контекст reducer: список окружений + записи корзины + вариант раскладки.
 *
 * `envNames` — строки списка окружений в порядке экрана, включая основную запись:
 * `renderEnvList` нумерует строки по `envs` целиком, поэтому это и есть пространство
 * индексов курсора (`listLength`, Enter по «Создать»/«Корзина», курсор на копии).
 * `realNames` — имена обычных окружений (без основной записи): по ним проверяется
 * уникальность имени в форме и при клонировании. Без `realNames` берутся строки целиком.
 */
export interface ReducerCtx {
  envNames: string[];
  realNames?: string[];
  twoColumns: boolean;
  /** Имена записей корзины (`dirName` из `.trash`) — Enter/X в суб-экране корзины. */
  trashNames?: string[];
  /**
   * Конфликты источников пакетов из того же снимка окружений: суб-экран «Разрешить
   * конфликт» выбирает источник, а не имя — без снимка reducer не знает, есть ли конфликт.
   */
  conflicts?: PackageConflict[];
  /**
   * Разрывы реестра хранилища из того же снимка: `S` без конфликта на строке открывает
   * суб-экран приведения хранилища, только если они есть.
   */
  gaps?: RegistryGap[];
}

/** Имена для проверки уникальности: обычное окружение, основная запись вне списка имён. */
export function realNamesOf(ctx: ReducerCtx): string[] {
  return ctx.realNames ?? ctx.envNames;
}

/** View, за которыми стоит дочерний процесс (его и отменяет Esc); файловые view формы — вне списка. */
const PROCESS_VIEWS: Record<'ext' | 'create' | 'mcp', readonly string[]> = {
  ext: ['installing', 'updating', 'removing', 'resolving', 'removing-orphans'],
  create: ['installing', 'updating', 'removing', 'mcp-submitting'],
  mcp: ['submitting', 'removing'],
};

/** Показан ли экран процесса: единственный источник правды для заявки на отмену. */
export function busyProcessView(state: AppState): boolean {
  if (state.ext !== null && PROCESS_VIEWS.ext.includes(state.ext.view)) return true;
  if (state.create !== null && PROCESS_VIEWS.create.includes(state.create.view)) return true;
  if (state.mcp !== null && PROCESS_VIEWS.mcp.includes(state.mcp.view)) return true;
  return false;
}

/**
 * Общий конструктор контекста для run.ts и run-side.ts.
 * `envNames` — строки списка окружений (с основной записью), `realNames` — имена обычных
 * окружений для проверки уникальности; по умолчанию совпадают.
 */
export function makeCtx(
  envNames: string[], twoColumns: boolean, trashNames: string[] = [], realNames: string[] = envNames,
  conflicts: PackageConflict[] = [], gaps: RegistryGap[] = [],
): ReducerCtx {
  return { envNames, realNames, twoColumns, trashNames, conflicts, gaps };
}

/** Действие — результат сервисной команды (не клавиша): явная проверка для createReducer. */
export function isResultAction(action: Action): action is Extract<Action, { type: `${string}-result` }> {
  return typeof action !== 'string' && action.type.endsWith('-result');
}

/** Переход состояния по действию. Чистая функция. Порядок веток 1-в-1 с прежним reducer. */
export function reducer(state: AppState, action: Action, ctx: ReducerCtx): AppState {
  if (action === 'ctrlc') return { ...state, quit: true };
  const applied = applyResults(state, action, ctx);
  if (applied !== null) return applied;
  if (state.sub === 'create' && state.create !== null) {
    const next = createReducer(state.create, action, state.catalog, realNamesOf(ctx), state.language);
    if (next === null) return { ...state, sub: null, create: null };
    return { ...state, create: next };
  }
  if (state.tab === 'extensions' && state.ext !== null) {
    const next = extMachine(state, action, ctx);
    if (next !== null) return next;
  }
  if (state.tab === 'mcp' && state.mcp !== null) {
    const next = mcpMachine(state, action);
    if (next !== null) return next;
  }
  if (state.tab === 'envs' && state.trash !== null) {
    const next = trashMachine(state, action, ctx);
    if (next !== null) return next;
  }
  if (state.tab === 'envs' && state.clone !== null) {
    const next = cloneMachine(state, action, ctx);
    if (next !== null) return next;
  }
  if (state.tab === 'update' && state.updateUi !== null) {
    const next = updateMachine(state, action);
    if (next !== null) return next;
  }
  return reducerMain(state, action, ctx);
}

/** Результаты сервисных действий; null — действие не обработано (продолжаем машинами). */
function applyResults(state: AppState, action: Action, ctx: ReducerCtx): AppState | null {
  if (typeof action !== 'object') return null;
  if (action.type === 'edit-start') {
    if (state.sub !== null || state.tab !== 'envs') return state;
    return {
      ...state,
      sub: 'create',
      create: freshEdit(
        action.name, action.settings, state.catalog, action.mcp ?? [], action.main,
        action.store ?? false, action.storeRoots ?? false, action.storeBroken ?? false,
        action.enabledModels ?? [], action.modelCatalog ?? state.catalog.providers, action.marks ?? null,
        action.storeUnreadable ?? false,
      ),
    };
  }
  if (action.type === 'run-result') return { ...state, sub: null };
  if (action.type === 'updates-result') return applyUpdatesResult(state, action);
  if (action.type === 'mcp-result' && action.scope === 'main') return applyMcpResultMain(state, action);
  // Граница списка сдвигается вместе с живым отчётом: без этого курсор остаётся за последней
  // строкой (кнопкой), когда отчёт стал короче.
  if (action.type === 'mcp-live-result' && action.scope === 'main') return clampMcpSelected(applyMcpLiveMain(state, action));
  if (action.type === 'trash-result') return applyTrashResult(state, action, ctx);
  if (action.type === 'create-open') {
    if (state.sub !== null || state.tab !== 'envs') return state;
    // Созданное «из основного» получает хранилище выключенным: копия каталога main-агента
    // ожидаема, а основная запись остаётся обычной, пока пользователь не включит сам.
    // Пикер «Модели» в создании читает каталог того агента, из которого создаётся окружение.
    return {
      ...state,
      sub: 'create',
      create: freshCreate({ store: action.fromMain !== true, modelCatalog: state.catalog.providers }),
    };
  }
  if (action.type === 'clone-start') {
    if (state.tab !== 'envs' || state.sub !== null || state.trash !== null || state.clone !== null) return state;
    return { ...state, clone: freshClone(action.name, action.path, state.language) };
  }
  if (action.type === 'clone-result') return applyCloneResult(state, action, ctx);
  if (action.type === 'self-update-result') return applySelfUpdateResult(state, action.info);
  if (action.type === 'changelog-result') return applyChangelogResult(state, action.ok, action.rows);
  // scope 'create' — проходит в createReducer
  if (state.sub === null && state.ext !== null) return applyExtResult(state, action, ctx);
  return null;
}

function applyUpdatesResult(
  state: AppState,
  action: { ok: boolean; latest: Record<string, string>; scope: 'main' | 'create' },
): AppState {
  if (action.scope === 'create') {
    if (state.create === null) return state; // форма уже закрыта — результат устарел
    return {
      ...state,
      create: { ...state.create, check: action.ok ? 'done' : 'error', latest: action.ok ? action.latest : state.create.latest },
    };
  }
  return {
    ...state,
    pkgCheck: action.ok ? 'done' : 'error',
    pkgLatest: action.ok ? action.latest : state.pkgLatest,
  };
}

function applyMcpResultMain(
  state: AppState,
  action: { list?: McpServer[] },
): AppState {
  if (state.mcp === null) return state;
  const servers = action.list ?? state.catalog.mcp;
  const next = { ...state, catalog: { ...state.catalog, mcp: servers }, mcp: null };
  return clampMcpSelected(next);
}

function applyExtResult(state: AppState, action: Action, ctx: ReducerCtx): AppState | null {
  if (typeof action !== 'object') return null;
  const extView = state.ext!.view;
  const matches =
    (action.type === 'update-result' && extView === 'updating') ||
    (action.type === 'remove-result' && (extView === 'removing' || extView === 'removing-orphans' || extView === 'removing-snapshots')) ||
    (action.type === 'install-result' && extView === 'installing') ||
    (action.type === 'resolve-result' && extView === 'resolving') ||
    (action.type === 'compose-result' && extView === 'composing');
  return matches ? { ...state, ext: null, selected: clampSelected(state, ctx) } : null;
}

/** Общие клавиши tab-машин и суб-экранов (после делегирований). */
function reducerMain(state: AppState, action: Action, ctx: ReducerCtx): AppState {
  if (action === 'esc') return onEsc(state);
  if (action === 'tab') return onTab(state);
  if (action === 'up' || action === 'down') return onUpDown(state, action === 'up' ? -1 : 1, ctx);
  if (action === 'pageup' || action === 'pagedown') {
    // Суб-экраны со своим курсором (ext/mcp/trash/clone/update) страницу обрабатывают сами;
    // падение сюда при открытом суб-экране сдвинуло бы скрытый курсор списка (`selected`),
    // и он всплыл бы после закрытия экрана (Enter обновил бы другой пакет).
    if (state.ext !== null || state.mcp !== null || state.trash !== null || state.clone !== null) return state;
    return onUpDown(state, action === 'pageup' ? -PAGE_SIZE : PAGE_SIZE, ctx);
  }
  if (action === 'left' || action === 'right') return onLeftRight(state, action === 'left' ? -1 : 1, ctx);
  if (action === 'enter') return onEnter(state, ctx);
  if (action === 'space') return onSpace(state);
  // Буквенные клавиши — через hotkey: регистр не значим, а не-горячими их держат гварды
  // (sub/ext/mcp/trash/clone, вкладка): до полей ввода эти ветки не доходят.
  if (hotkey(action, 'x') && state.sub === null && state.ext === null && state.mcp === null &&
      (state.tab === 'extensions' || state.tab === 'mcp')) return onX(state);
  // `S` — разрешить конфликт источников пакета (только на списке вкладки «Расширения»).
  if (hotkey(action, 's') && state.sub === null && state.ext === null && state.mcp === null &&
      state.tab === 'extensions') return onS(state, ctx);
  if (hotkey(action, 'r')) return state.tab === 'update' ? onRefreshUpdate(state) : onRefreshMcp(state);
  return state;
}

function onEsc(state: AppState): AppState {
  if (state.sub !== null) return { ...state, sub: null };
  return { ...state, quit: true };
}

function onTab(state: AppState): AppState {
  const tabs = tabsOf(state);
  const next = tabs[(tabs.indexOf(state.tab) + 1) % tabs.length];
  return { ...state, tab: next, focus: 'left', selected: 0, sub: null, ext: null, mcp: null, trash: null, clone: null };
}

function onUpDown(state: AppState, delta: number, ctx: ReducerCtx): AppState {
  if (state.sub !== null) return state;
  // `state` обязателен: длина списка «Расширения» зависит от снимка осиротевших, без него
  // курсор не доезжает до строки чистки.
  const len = listLength(state.tab, ctx.envNames.length, packagesOf(state, state.tab).length, state);
  if (len === 0) return state;
  const selected = Math.min(len - 1, Math.max(0, state.selected + delta));
  return { ...state, selected };
}

function onLeftRight(state: AppState, delta: number, ctx: ReducerCtx): AppState {
  if (state.tab === 'settings' && state.sub === null && state.selected === LANGUAGE_ROW) return cycleLanguage(state, delta);
  if (state.tab !== 'envs' || state.sub !== null || !ctx.twoColumns) return state;
  return { ...state, focus: state.focus === 'left' ? 'right' : 'left' };
}

function cycleLanguage(state: AppState, delta: number): AppState {
  const codes = localeCodes();
  if (codes.length === 0) return state;
  const i = codes.indexOf(state.language);
  const next = i === -1
    ? (delta === 1 ? codes[0] : codes[codes.length - 1])
    : codes[(i + delta + codes.length) % codes.length];
  return { ...state, language: next };
}

function onEnter(state: AppState, ctx: ReducerCtx): AppState {
  if (state.sub !== null) return state;
  if (state.tab === 'envs') return enterEnvs(state, ctx.envNames);
  if (state.tab === 'extensions' && state.ext === null) return enterExtensions(state);
  if (state.tab === 'mcp' && state.mcp === null) return enterMcp(state);
  return state;
}

function enterEnvs(state: AppState, envNames: string[]): AppState {
  if (state.selected < envNames.length) return { ...state, sub: 'run' };
  if (state.selected === envNames.length) return { ...state, sub: 'create', create: freshCreate() };
  return { ...state, trash: freshTrash() }; // строка «Корзина (N)»
}

function enterExtensions(state: AppState): AppState {
  const pkgs = packagesOf(state, 'extensions');
  const n = pkgs.length;
  if (state.selected < n) {
    const p = pkgs[state.selected];
    // Каталог пакета не читается (права): ни обновлять, ни переустанавливать нечего — файлы
    // могут быть на месте, а `pi install` прав не чинит; Enter молчит (подсказка кадра
    // говорит о причине вместо несуществующего действия)
    if (p.unreadable === true) return state;
    // Файлов пакета в хранилище нет — «обновлять» нечего: Enter переустанавливает объявление
    // целиком (`pi install <source>`), потому что `pi update` закреплённые версии не трогает.
    if (p.missing === true) return { ...state, ext: freshExt({ view: 'installing', installing: p.source }) };
    // источник, а не имя из package.json: два объявления могут называться одинаково
    return { ...state, ext: freshExt({ view: 'updating', updating: p.source }) };
  }
  if (state.selected === n) return { ...state, ext: freshExt({ view: 'updating', updating: null }) };
  // Строки управления и чистки — под кнопками: строка состава есть, когда в общем каталоге
  // есть предметы (иначе она обещала бы работу без предмета), строки чистки — только когда
  // чистить есть что. Индекс считается от НАЛИЧНЫХ строк. Та же условность у
  // `listLength('extensions')`; Enter по внедиапазонной строке — ничего
  // (старый гвард пустого списка осиротевших: курсор за нарисованными строками).
  const len = n + 2 + (state.artifactComp.length > 0 ? 1 : 0) +
    (state.storeOrphans.length > 0 ? 1 : 0) + (state.orphanSnapshots.length > 0 ? 1 : 0);
  if (state.selected >= len) return state;
  let row = n + 2;
  // Строка «Общий состав артефактов»: суб-экран списка предметов и их видимости.
  if (state.artifactComp.length > 0) {
    if (state.selected === row) {
      return { ...state, ext: freshExt({ view: 'artifacts', cursor: 0 }) };
    }
    row++;
  }
  if (state.storeOrphans.length > 0) {
    // Строка «Убрать осиротевшие пакеты (N)»: список убираемых фиксируется в момент Enter —
    // очередь идёт по нему, а не по снимку, который мог измениться во время чистки.
    if (state.selected === row) {
      return { ...state, ext: freshExt({ view: 'confirm-orphans', purge: [...state.storeOrphans] }) };
    }
    row++;
  }
  // Строка «Убрать снимки-сироты (N)»: список фиксируется тем же принципом — очередь
  // уходит по показанному набору; размеры достроит хук при открытии суб-экрана.
  if (state.selected === row && state.orphanSnapshots.length > 0) {
    return { ...state, ext: freshExt({ view: 'confirm-snapshots', snapshots: state.orphanSnapshots.map((s) => ({ ...s, size: null })) }) };
  }
  return { ...state, ext: freshExt({ view: 'catalog', catalogStatus: 'loading' }) };
}

function enterMcp(state: AppState): AppState {
  // Граница кнопки — из той же длины вкладки, что и курсор (`mcpRows`): иначе живая строка вне
  // `mcp.json` сдвигает её, и Enter по живой строке открывает форму добавления вместо инфо-панели.
  const n = mcpRows(state) - 1;
  if (state.selected < n) return state; // server — selection only (info panel)
  return { ...state, mcp: freshMcpTab({ view: 'add', form: freshMcpForm() }) };
}

function onSpace(state: AppState): AppState {
  if (state.tab !== 'settings' || state.sub !== null) return state;
  if (state.selected === 1) return { ...state, colorToggle: !state.colorToggle };
  if (state.selected === 2) return { ...state, recheckUpdates: !state.recheckUpdates };
  if (state.selected === 3) return { ...state, recheckMcp: !state.recheckMcp };
  return state;
}

/**
 * `S` на вкладке «Расширения»: (а) на строке пакета с конфликтом источников — суб-экран
 * выбора победителя; (б) если конфликта на строке нет, но реестр хранилища отстал от
 * объявлений окружений (`ctx.gaps`) — суб-экран приведения хранилища. Ключ строки —
 * идентичность её источника (`pkgIdentity`), поэтому пакет с другим scope (другой пакет по
 * меркам pi) конфликта не имеет и разрешение на нём не открывается.
 *
 * (б) — это и точка повтора после провала шага в хранилище: объявления уже переписаны,
 * `packageConflicts` пуст, и без этого входа привести реестр к победителю было нечем.
 *
 * Строка «нет файлов» (`PkgItem.missing`) входит в (б) только по СВОЕМУ разрыву и открывает
 * суб-экран на нём: у такого пакета другой строки нет, а разрыв «реестр стоит на другом
 * объявлении той же идентичности» иначе остался бы показан (`ext.store.gaps`), но не снимался
 * бы ничем — `Enter` по строке переустанавливает собственное объявление реестра и разрыв
 * не закрывает.
 */
function onS(state: AppState, ctx: ReducerCtx): AppState {
  const p = packagesOf(state, 'extensions')[state.selected];
  if (p !== undefined) {
    const key = pkgIdentity(p.source);
    if (ctx.conflicts?.some((c) => c.name === key) === true) {
      return { ...state, ext: freshExt({ view: 'resolve', conflictName: key, cursor: 0 }) };
    }
  }
  const gaps = ctx.gaps ?? [];
  if (p !== undefined && p.missing === true) {
    // Свой разрыв (`storeRegistryGaps`): реестр стоит на другом объявлении того же пакета,
    // файлов нет ни у одного из них. Чужие разрывы такой строке подписать нечем.
    const own = gaps.findIndex((g) => g.identity === pkgIdentity(p.source));
    return own < 0 ? state : { ...state, ext: freshExt({ view: 'gap', cursor: own }) };
  }
  if (gaps.length === 0) return state;
  return { ...state, ext: freshExt({ view: 'gap', cursor: 0 }) };
}

function onX(state: AppState): AppState {
  if (state.tab === 'extensions') {
    const pkgs = packagesOf(state, 'extensions');
    const n = pkgs.length;
    if (state.selected < n) {
      // ключ — источник объявления: имя из package.json не различает объявления
      return { ...state, ext: freshExt({ view: 'confirm-remove', removing: pkgs[state.selected].source }) };
    }
  }
  if (state.tab === 'mcp') {
    // Индекс — из того же списка, что нарисован (`mergeLive` в `mcpList`): union конфига и
    // живой проверки отсортирован по имени, поэтому `catalog.mcp[selected]` — это порядок
    // mcp.json и другой индекс, когда живая строка вне конфига встала раньше по имени.
    // Живой сервер вне mcp.json удалять нечего → `confirm-remove` не открывается.
    const entry = mergeLive(state.catalog.mcp, state.mcpLive)[state.selected];
    if (entry !== undefined && entry.config !== null) {
      return { ...state, mcp: freshMcpTab({ view: 'confirm-remove', removing: entry.name }) };
    }
  }
  return state;
}

