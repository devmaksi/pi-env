import { validateName, envSkillDirName, type EnvSettings } from './create.js';
import { t } from './i18n.js';
import { normalizePkgSource, type Catalog, type CatalogPkg, type Provider } from './catalog.js';
import { isPrintable, type McpFormAdd } from './state-mcp.js';
import { backspaceBefore, caretNext, caretPrev, charCount, deleteAfter } from './text.js';
import type { McpLiveReport, McpServer } from './mcp.js';
import { pageJump, type Action, type PkgCheck } from './state.js';

export type CreateView = 'form' | 'providers' | 'models' | 'model-list' | 'store-confirm' | 'store-op' | 'tools' | 'packages' | 'skills' | 'prompts' | 'themes' | 'submitting' | 'updating' | 'confirm-delete' | 'deleting' | 'confirm-remove' | 'removing' | 'install' | 'installing' | 'mcp' | 'mcp-op' | 'mcp-submitting' | 'mcp-confirm-remove';

/**
 * Отметки состава связанных артефактных корней: предметы общего каталога, которые
 * окружение видит. `toolItems`/`skillItems`/`promptItems`/`themeItems` — источники
 * пикеров «Инструменты»/«Скиллы»/«Промпты»/«Темы»;
 * `promptsLinked`/`themesLinked` — есть ли у этих корней связь (строки показываются только так).
 */
export interface ArtifactMarks {
  /**
   * Предметы общего каталога extensions — только для связанного корня. `undefined` — корень
   * не связан: предзаполнение инструментов — из файлов окружения (файловая семантика).
   */
  tools?: string[];
  /** Предметы общего каталога skills — только для связанного корня (`undefined` — файловая семантика). */
  skills?: string[];
  /**
   * Предметы общего корня extensions — источник пикера «Инструменты» (только для связанного
   * корня). `undefined` — корень не связан: пикер строится из каталога main-агента.
   */
  toolItems?: string[];
  /** Предметы общего корня skills — источник пикера «Скиллы» (`undefined` — корень не связан). */
  skillItems?: string[];
  /** Предметы общего каталога промптов (корень связан — непустой массив предметов). */
  prompts: string[];
  /** Предметы общего каталога тем (корень связан — непустой массив предметов). */
  themes: string[];
  /** Предметы общего корня — источник пикера «Промпты». */
  promptItems: string[];
  /** Предметы общего корня — источник пикера «Темы». */
  themeItems: string[];
  promptsLinked: boolean;
  themesLinked: boolean;
}

/** Строка-кнопка в конце списка расширений. */
export const UPDATE_ALL_ROW = 'Обновить все'; // внутренний ID, не отображается — подпись через i18n

/** Кнопка «Установить» в конце списка пакетов. */
export const INSTALL_ROW = 'Установить'; // внутренний ID, не отображается — подпись через i18n

export interface CreateState {
  name: string;
  caret: number;
  cursor: number;
  provider: string | null;
  model: string | null;
  tools: string[];
  packages: string[];
  skills: string[];
  view: CreateView;
  error: string | null;
  done: string | null;
  mode: 'create' | 'edit';
  origName: string | null;
  /** Форма основного агента: имя не редактируется, «Удалить» нет, ресурсы не синхронизируются. */
  main: boolean;
  installCatalog: CatalogPkg[];
  installStatus: 'idle' | 'loading' | 'ready' | 'error';
  query: string;
  installing: string | null;
  removing: string | null;
  check: PkgCheck;
  latest: Record<string, string>;
  mcpAdd: McpFormAdd | null;
  envMcp: McpServer[];
  /** Имена MCP, отмеченные для окружения в режиме создания. */
  mcp: string[];
  /** Ссылки `провайдер/модель`, доступные окружению ([] — все модели каталога). */
  modelsSel: string[];
  /** Каталог моделей правленного окружения: источник пикера. */
  modelCatalog: Provider[];
  /** Пользователь менял пикер — только тогда пишется `enabledModels`. */
  modelsTouched: boolean;
  /** Каталог моделей окружения лежит в хранилище (models.json — симлинк). */
  store: boolean;
  /** Флаг пакетного хранилища (`npm`/`git`): включается вместе с `store`, одним диалогом. */
  storeRoots: boolean;
  /** true — артефактные корни окружения связаны: отметки меняют состав общего каталога. */
  artifactsLinked: boolean;
  /** Строки «Промпты»/«Темы» показываются только при связанном корне. */
  promptsLinked: boolean;
  themesLinked: boolean;
  /** Отметки предметов общего каталога: снятие — запись `-prompts/<имя>`. */
  prompts: string[];
  themes: string[];
  /** Предметы общего корня — источник пикера «Промпты»/«Темы». */
  promptItems: string[];
  themeItems: string[];
  /**
   * Предметы общего корня — источники пикеров «Инструменты»/«Скиллы».
   * `undefined` — корень не связан: список из каталога main-агента (файловая семантика).
   */
  toolItems?: string[];
  skillItems?: string[];
  /** Хотя бы одна связь хранилища оборвана — лечится `R` на окружении. */
  storeBroken: boolean;
  /**
   * Связь цела, но путь хранилища не читается (EACCES/EPERM): `R` это не чинит,
   * и строка «Хранилище» не имеет права говорить «свои каталоги».
   */
  storeUnreadable: boolean;
  /** Хранилище в этой сессии формы переключали — каталог моделей при сохранении не перезаписываем. */
  storeTouched: boolean;
  mcpOp: { name: string; kind: 'copy' | 'remove' } | null;
  removingMcp: string | null;
  /** Проверка живого статуса MCP в списке формы и её результат. */
  mcpCheck: PkgCheck;
  mcpLive: McpLiveReport | null;
}

/** Индексы строк формы. */
export const ROW_NAME = 0;
export const ROW_MODEL = 1;
export const ROW_MODELS = 2;
export const ROW_STORE = 3;
export const ROW_TOOLS = 4;
export const ROW_PACKAGES = 5;
export const ROW_SKILLS = 6;
export const ROW_PROMPTS = 7;
export const ROW_THEMES = 8;
export const ROW_MCP = 7;
export const ROW_ACTION = 8;
export const ROW_DELETE = 9;

export const FORM_ROWS = 9; // имя, модель, модели, хранилище, инструменты, расширения, скиллы, MCP, действие

/** Число строк формы: в edit-режиме добавляется «Удалить», у основного агента — нет. */
export function formRows(mode: 'create' | 'edit', main = false, linked = 0): number {
  return FORM_ROWS + linked + (mode === 'edit' && !main ? 1 : 0);
}

/** Дополнительные строки («Промпты»/«Темы»), которые форма показывает: только связанные корни. */
export function extraRows(c: Pick<CreateState, 'promptsLinked' | 'themesLinked'>): number {
  return (c.promptsLinked ? 1 : 0) + (c.themesLinked ? 1 : 0);
}

/** Сдвиг строк после «Скиллы»: «Промпты»/«Темы» появляются между ними и строкой MCP. */
export function rowPrompts(c: Pick<CreateState, 'promptsLinked'>): number | null {
  return c.promptsLinked ? ROW_PROMPTS : null;
}
export function rowThemes(c: Pick<CreateState, 'promptsLinked' | 'themesLinked'>): number | null {
  if (!c.themesLinked) return null;
  return c.promptsLinked ? ROW_THEMES : ROW_PROMPTS;
}
export function rowMcp(c: Pick<CreateState, 'promptsLinked' | 'themesLinked'>): number {
  return ROW_MCP + extraRows(c);
}
export function rowAction(c: Pick<CreateState, 'promptsLinked' | 'themesLinked'>): number {
  return ROW_ACTION + extraRows(c);
}
export function rowDelete(c: Pick<CreateState, 'promptsLinked' | 'themesLinked'>): number {
  return ROW_DELETE + extraRows(c);
}
export const MAX_NAME = 40;

export function freshCreate(over: Partial<CreateState> = {}): CreateState {
  return {
    name: '', caret: 0, cursor: 0, provider: null, model: null,
    mode: 'create', origName: null, main: false,
    tools: [], packages: [], skills: [], view: 'form', error: null, done: null,
    modelsSel: [], modelCatalog: [], modelsTouched: false, store: true, storeRoots: true, storeBroken: false, storeUnreadable: false, storeTouched: false,
    artifactsLinked: false,
    promptsLinked: false, themesLinked: false,
    prompts: [], themes: [], promptItems: [], themeItems: [],
    removing: null, installCatalog: [], installStatus: 'idle', installing: null, query: '',
    check: 'idle', latest: {},
    mcpAdd: null, envMcp: [], mcp: [], mcpOp: null, removingMcp: null, mcpCheck: 'idle', mcpLive: null,
    ...over,
  };
}

/** Агрегат связи окружения с общим хранилищем для строки формы. */
export function storeSummaryOf(cr: Pick<CreateState, 'store' | 'storeRoots' | 'storeBroken' | 'storeUnreadable'>): 'off' | 'linked' | 'partial' | 'broken' | 'unreadable' {
  if (cr.storeBroken) return 'broken';
  // Связь цела, но хранилище не читается: «свои каталоги» было бы неправдой —
  // связь есть, недоступен лишь путь хранилища.
  if (cr.storeUnreadable) return 'unreadable';
  if (cr.store && cr.storeRoots) return 'linked';
  if (!cr.store && !cr.storeRoots) return 'off';
  return 'partial';
}

/**
 * Намерение по агрегату связи: `off`/`partial`/`broken` — включение (спец: «включить все» доводит
 * до конца все `off` и чинит все `broken`, уже `linked` не трогается), выключение — только из
 * `linked`. Иначе повторный Enter после частичного сбоя рвал бы рабочую связь моделей.
 * `unreadable` до этой функции не доходит: диалог хранилища (`storeOperation`) на нём
 * останавливается — ни включение, ни выключение на нечитаемом пути не выполняются.
 */
export function storeEnableIntent(summary: 'off' | 'linked' | 'partial' | 'broken'): boolean {
  return summary !== 'linked';
}

/** Чистая форма редактирования: предзаполнение из settings окружения. */
export function freshEdit(
  name: string,
  settings: EnvSettings,
  catalog: Catalog,
  envMcp: McpServer[] = [],
  main = false,
  store = false,
  storeRoots = false,
  storeBroken = false,
  enabledModels: string[] = [],
  modelCatalog: Provider[] = catalog.providers,
  /**
   * Отметки состава связанных артефактных корней (имена общих предметов, которые
   * окружение видит). Если заданы — `Инструменты`/`Скиллы`/`Промпты`/`Темы` показывают
   * состав общего каталога, а не файлы окружения, и сохранение меняет только записи `-<root>/<имя>`.
   */
  marks?: ArtifactMarks | null,
  storeUnreadable = false,
): CreateState {
  const ext = settings.extensions ?? [];
  const sk = settings.skills ?? [];
  return {
    mode: 'edit',
    origName: name,
    main,
    name,
    caret: name.length,
    cursor: 0,
    provider: settings.defaultProvider ?? null,
    model: settings.defaultModel ?? null,
    tools: marks?.tools !== undefined ? [...marks.tools] : catalog.tools.filter((t) => ext.includes(`extensions/${t.name}`)).map((t) => t.name),
    packages: (settings.packages ?? []).map((s) => normalizePkgSource(s, catalog.packages)),
    skills: marks?.skills !== undefined ? [...marks.skills] : catalog.skills.filter((s) => sk.includes(`skills/${envSkillDirName(s)}`)).map((s) => s.name),
    view: 'form',
    error: null,
    done: null,
    modelsSel: [...enabledModels], modelCatalog, modelsTouched: false, store, storeRoots, storeBroken, storeUnreadable, storeTouched: false,
    artifactsLinked: marks != null,
    promptsLinked: marks?.promptsLinked ?? false,
    themesLinked: marks?.themesLinked ?? false,
    prompts: marks ? [...marks.prompts] : [],
    themes: marks ? [...marks.themes] : [],
    promptItems: marks ? [...marks.promptItems] : [],
    themeItems: marks ? [...marks.themeItems] : [],
    toolItems: marks?.toolItems !== undefined ? [...marks.toolItems] : undefined,
    skillItems: marks?.skillItems !== undefined ? [...marks.skillItems] : undefined,
    removing: null, installCatalog: [], installStatus: 'idle', installing: null, query: '',
    check: 'idle', latest: {},
    mcpAdd: null, envMcp, mcp: [], mcpOp: null, removingMcp: null, mcpCheck: 'idle', mcpLive: null,
  };
}

/** Кламп курсора к длине списка: пусто — 0. Двигает курсор только вниз. */
export function clampToLen(cursor: number, len: number): number {
  return len === 0 ? 0 : Math.min(cursor, len - 1);
}

/** Строки пакета в форме: каталог main-агента + только-в-окружении. */
export function packageListSources(c: CreateState, catalog: Catalog): string[] {
  const sources = catalog.packages.map((p) => p.source);
  for (const s of c.packages) if (!sources.includes(s)) sources.push(s);
  return sources;
}

/** Строки пикера моделей: ссылки каталога + сохранённые ссылки, которых в каталоге нет. */
export function modelRows(c: CreateState, providers: Provider[] = c.modelCatalog): Array<{ ref: string; missing: boolean }> {
  const rows: Array<{ ref: string; missing: boolean }> = [];
  for (const p of providers) for (const m of p.models) rows.push({ ref: `${p.name}/${m.id}`, missing: false });
  for (const ref of c.modelsSel) if (!rows.some((r) => r.ref === ref)) rows.push({ ref, missing: true });
  return rows;
}

/** Ссылка модели по умолчанию в форме (или null — модель не выбрана). */
export function defaultModelRef(c: CreateState): string | null {
  if (c.model === null) return null;
  return c.provider !== null ? `${c.provider}/${c.model}` : c.model;
}

export function formReducer(c: CreateState, action: Action, envNames: string[], language: string): CreateState | null {
  if (action === 'esc') return null;
  if (action === 'up' || action === 'down') {
    const delta = action === 'up' ? -1 : 1;
    const n = formRows(c.mode, c.main, extraRows(c));
    return { ...c, cursor: (c.cursor + delta + n) % n };
  }
  if (action === 'pageup' || action === 'pagedown') {
    const jump = pageJump(c.cursor, formRows(c.mode, c.main, extraRows(c)), action);
    return jump === null ? c : { ...c, cursor: jump };
  }
  if (c.cursor === ROW_NAME) {
    // ←/→ и Backspace — по кодовым точкам (src/text.ts): символ вне BMP занимает два
    // кодовых блока, и шаг/удаление на один блок резали бы пару суррогатов.
    if (action === 'left') return { ...c, caret: caretPrev(c.name, c.caret) };
    if (action === 'right') return { ...c, caret: caretNext(c.name, c.caret) };
    if (action === 'home') return { ...c, caret: 0 };
    if (action === 'end') return { ...c, caret: c.name.length };
    // Имя основного агента — имя его каталога: оно не редактируется (каретка ходит).
    if (c.main) return c;
    if (action === 'backspace') {
      const cut = backspaceBefore(c.name, c.caret);
      if (cut.text === c.name) return c;
      return { ...c, name: cut.text, caret: cut.caret, error: null };
    }
    if (action === 'delete') {
      const cut = deleteAfter(c.name, c.caret);
      if (cut.text === c.name) return c;
      return { ...c, name: cut.text, caret: cut.caret, error: null };
    }
    if (isPrintable(action)) {
      // лимит имени отвечает причиной, а не молчаливым сбросом клавиши
      if (charCount(c.name) >= MAX_NAME) return { ...c, error: t(language, 'err.name-too-long', { max: MAX_NAME }) };
      return {
        ...c,
        name: c.name.slice(0, c.caret) + action + c.name.slice(c.caret),
        caret: c.caret + action.length,
        error: null,
      };
    }
    return c;
  }
  if (action === 'enter') {
    if (c.done !== null) return null; // «Готово»
    if (c.cursor === ROW_MODEL) return { ...c, view: 'providers', cursor: ROW_NAME };
    if (c.cursor === ROW_MODELS) return { ...c, view: 'model-list', cursor: 0 };
    // Хранилище: включение — разрушительная операция (копия уходит в корзину), нужно
    // подтверждение; выключение — обычная, делаем сразу.
    // Подтверждение в обе стороны: выключение копирует из хранилища сотни МБ, это не «мгновенный» переключатель.
    if (c.cursor === ROW_STORE) return { ...c, view: 'store-confirm' };
    if (c.cursor === ROW_TOOLS) return { ...c, view: 'tools', cursor: ROW_NAME };
    if (c.cursor === ROW_PACKAGES) return { ...c, view: 'packages', cursor: ROW_NAME };
    if (c.cursor === rowMcp(c)) return { ...c, view: 'mcp', cursor: 0 };
    if (c.cursor === ROW_SKILLS) return { ...c, view: 'skills', cursor: ROW_NAME };
    if (rowPrompts(c) !== null && c.cursor === rowPrompts(c)) return { ...c, view: 'prompts', cursor: ROW_NAME };
    if (rowThemes(c) !== null && c.cursor === rowThemes(c)) return { ...c, view: 'themes', cursor: ROW_NAME };
    if (c.cursor === rowAction(c)) {
      const others = c.mode === 'edit' ? envNames.filter((n) => n !== c.origName) : envNames;
      const err = validateName(c.name, others, language);
      if (err !== null) return { ...c, error: err };
      return { ...c, view: 'submitting' };
    }
    if (c.cursor === rowDelete(c) && c.mode === 'edit') return { ...c, view: 'confirm-delete' };
  }
  return c;
}

/**
 * Общий обработчик спискового представления: ↑↓ по кругу, ESC — назад,
 * Enter/Space — onPick(item).
 */
export function listViewReducer(
  c: CreateState,
  action: Action,
  items: string[],
  backView: CreateView,
  backCursor: number,
  onPick: (item: string) => CreateState,
): CreateState {
  if (action === 'up' || action === 'down') {
    if (items.length === 0) return c;
    const delta = action === 'up' ? -1 : 1;
    return { ...c, cursor: (c.cursor + delta + items.length) % items.length };
  }
  if (action === 'pageup' || action === 'pagedown') {
    const jump = pageJump(c.cursor, items.length, action);
    return jump === null ? c : { ...c, cursor: jump };
  }
  if (action === 'esc') return { ...c, view: backView, cursor: backCursor };
  if ((action === 'enter' || action === 'space') && items.length > 0) {
    return onPick(items[c.cursor]);
  }
  return c;
}
