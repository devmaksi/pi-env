import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { uniqueName, type SkillItem, type ToolItem } from './catalog.js';
import { t } from './i18n.js';
import { writeMcpFile, type McpServer } from './mcp.js';
import { artifactItems, compositionOf, coversItem, outsideEntries } from './artifacts.js';
import { ARTIFACT_ROOTS, COMPOSED_ROOTS, enableStoreRoots, linkModels, renameStoreRootSnapshots, STORE_ROOTS, type ArtifactRoot, type StoreRoot } from './store.js';
import { copyRecursive } from './fscopy.js';

export interface CreateRequest {
  name: string;
  defaultProvider?: string;
  defaultModel?: string;
  tools?: ToolItem[];
  skills?: SkillItem[];
  packages?: string[];
  mcp?: McpServer[];
  /** Модели, доступные окружению (`провайдер/модель`); undefined — не трогать настройку. */
  enabledModels?: string[];
  /**
   * Отметки состава артефактов (имена предметов общего корня) — только для связанных
   * корней: имена из пикера формы, которых может не быть в каталоге main-агента.
   */
  artifactMarks?: { extensions: string[]; skills: string[]; prompts: string[]; themes: string[] };
}

export type CreateResult = { ok: true; path: string } | { ok: false; error: string };


export interface EnvSettings {
  defaultProvider?: string;
  /** Модели, доступные окружению (настройка pi `enabledModels`). */
  enabledModels?: string[];
  defaultModel?: string;
  extensions?: string[];
  skills?: string[];
  packages?: string[];
}

/** Читает settings.json окружения. null — файла нет или он бит. */
export function readSettings(envDir: string): EnvSettings | null {
  const p = join(envDir, 'settings.json');
  if (!existsSync(p)) return null;
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
    const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    const arr = (v: unknown): string[] | undefined =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
    const out: EnvSettings = {};
    const dp = str(raw.defaultProvider); if (dp !== undefined) out.defaultProvider = dp;
    const dm = str(raw.defaultModel); if (dm !== undefined) out.defaultModel = dm;
    const ex = arr(raw.extensions); if (ex !== undefined) out.extensions = ex;
    const sk = arr(raw.skills); if (sk !== undefined) out.skills = sk;
    const pk = arr(raw.packages); if (pk !== undefined) out.packages = pk;
    const em = arr(raw.enabledModels); if (em !== undefined) out.enabledModels = em;
    return out;
  } catch {
    return null;
  }
}
/** Проверка имени окружения. Возвращает текст ошибки в языке lang или null. */
export function validateName(name: string, existing: string[], lang: string = 'ru'): string | null {
  if (name.trim() === '') return t(lang, 'err.name-empty');
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) return t(lang, 'err.name-invalid');
  if (existing.includes(name)) return t(lang, 'err.name-exists');
  return null;
}

/**
 * Создаёт окружение <root>/<name>: settings.json + скопированные
 * инструменты (extensions/), скиллы (skills/), список пакетов и
 * каталог моделей (models.json, models-store.json, auth.json) из main-агента.
 */
export function createEnvironment(
  root: string,
  req: CreateRequest,
  agentDir?: string,
  lang: string = 'ru',
  opts: { storeFile?: string | null; storeModels?: boolean; storeDir?: string; storeRoots?: boolean } = {},
): CreateResult {
  const invalid = validateName(req.name, [], lang);
  if (invalid !== null) {
    return { ok: false, error: invalid };
  }
  const envDir = join(root, req.name);
  if (existsSync(envDir)) {
    return { ok: false, error: t(lang, 'err.name-exists') };
  }
  try {
    mkdirSync(envDir, { recursive: true });
  } catch {
    return { ok: false, error: t(lang, 'err.dir-create', { dir: envDir }) };
  }
  if (agentDir !== undefined) copyModelFiles(agentDir, envDir, opts.storeModels !== true);
  if (opts.storeModels === true && opts.storeFile != null) {
    const link = linkModels(envDir, opts.storeFile, agentDir ?? envDir, lang);
    if (!link.ok) return { ok: false, error: link.error };
  }
  // Пакетные корни: у нового окружения своего содержимого нет — только симлинки на хранилище.
  if (opts.storeRoots === true && opts.storeDir !== undefined) {
    const roots = enableStoreRoots(envDir, opts.storeDir, STORE_ROOTS, lang, { move: () => ({ ok: true }), undo: () => {} });
    if (!roots.ok) return { ok: false, error: roots.error };
  }

  const settings: Record<string, unknown> = {};
  if (req.defaultProvider && req.defaultModel) {
    settings.defaultProvider = req.defaultProvider;
    settings.defaultModel = req.defaultModel;
  }

  // Связанные артефактные корни (`extensions/`, `skills/`, …) — общий каталог хранилища:
  // писать в них файлы нельзя (это содержимое всех окружений), поэтому окружение получает
  // только состав: `-`-запись на каждый общий предмет вне выбора и обычную запись на
  // предмет, которого в общем каталоге нет.
  const shared = opts.storeRoots === true && opts.storeDir !== undefined;
  if (shared) {
    const storeDir = opts.storeDir!;
    const marks: Record<'extensions' | 'skills' | 'prompts' | 'themes', Set<string>> = {
      extensions: new Set((req.tools ?? []).map((t) => basename(t.path))),
      skills: new Set((req.skills ?? []).map(envSkillDirName)),
      prompts: new Set(req.artifactMarks?.prompts ?? []),
      themes: new Set(req.artifactMarks?.themes ?? []),
    };
    // Только корни с составом: у `agents/` его нет (pi не читает `settings.agents`).
    for (const root of COMPOSED_ROOTS) {
      const items = artifactItems(join(storeDir, root), root);
      const selected = marks[root as 'extensions' | 'skills' | 'prompts' | 'themes'] ?? new Set<string>();
      const entries = compositionOf(root, items, selected);
      // Предмет выбора, которого в общем каталоге нет, подключается обычной записью по
      // пути main-агента: копировать его в общий корень — значит навязать его всем.
      if (root === 'extensions') {
        for (const t of req.tools ?? []) if (!coversItem(items, basename(t.path))) entries.push(t.path);
      } else if (root === 'skills') {
        for (const s of req.skills ?? []) if (!coversItem(items, envSkillDirName(s))) entries.push(s.path);
      }
      if (entries.length > 0) settings[root] = entries;
    }
  } else {
    const extNames: string[] = [];
    for (const tool of req.tools ?? []) {
      const base = basename(tool.path);
      mkdirSync(join(envDir, 'extensions'), { recursive: true });
      copyFileSync(tool.path, join(envDir, 'extensions', base));
      extNames.push(`extensions/${base}`);
    }
    if (extNames.length > 0) settings.extensions = extNames;

    const usedSkillNames = new Set<string>();
    const skillNames: string[] = [];
    for (const skill of req.skills ?? []) {
      const dirName = uniqueName(envSkillDirName(skill), usedSkillNames);
      usedSkillNames.add(dirName);
      mkdirSync(join(envDir, 'skills'), { recursive: true });
      copyRecursive(skill.path, join(envDir, 'skills', dirName));
      skillNames.push(`skills/${dirName}`);
    }
    if (skillNames.length > 0) settings.skills = skillNames;
  }

  const packages = uniqueStrings(req.packages ?? []);
  if (packages.length > 0) settings.packages = packages;
  if (req.enabledModels !== undefined && req.enabledModels.length > 0) settings.enabledModels = req.enabledModels;

  const mcp = req.mcp ?? [];
  if (mcp.length > 0) writeMcpFile(envDir, mcp);
  writeFileSync(join(envDir, 'settings.json'), JSON.stringify(settings, null, 2) + '\n');
  return { ok: true, path: envDir };
}

/** Контекст обновления: полный каталог main-агента. */
export interface UpdateContext {
  allTools: ToolItem[];
  allSkills: SkillItem[];
  agentDir?: string;
}

/** Что разрешено менять при правке каталога окружения. */
export interface EditOptions {
  /** Переименовывать каталог при смене имени (у основного агента — нет). */
  rename: boolean;
  /** Синхронизировать `extensions/` и `skills/` по каталогу main-агента. */
  syncResources: boolean;
  /** Откуда брать каталог моделей (`models.json`, `models-store.json`, `auth.json`). */
  modelSource?: string;
  /** Общий файл каталога моделей; null — хранилище не используется. */
  storeFile?: string | null;
  /** true — `models.json` окружения должен быть симлинком на хранилище. */
  storeModels?: boolean;
  /** Каталог хранилища (для состава артефактов связанных корней). */
  storeDir?: string;
  /**
   * Корни окружения, которые сейчас симлинки на хранилище. Такой корень — общее
   * содержимое всех окружений: правка окружения НЕ копирует и НЕ удаляет в нём файлы,
   * а меняет только состав записями `settings.json` (`-skills/foo`).
   */
  linkedRoots?: readonly StoreRoot[];
  /**
   * Корни в состоянии `unreadable` (симлинк цел, но путь хранилища не читается —
   * EACCES/EPERM). «Не связан» отсюда НЕ следует: stat сквозь симлинк падает в EACCES,
   * и `existsSync` показал бы «корня нет» — правка стёрла бы записи состава молча.
   * Такой корень правка НЕ трогает вовсе: ни файлов, ни записей `settings.<root>`.
   */
  unreadableRoots?: readonly StoreRoot[];
  /**
   * Корни в состоянии `broken` (ссылка висит или указывает в другое место). Та же граница,
   * что у `unreadable`: «не linked» ≠ «корня нет» — `existsSync` отвечает «нет» (ENOENT),
   * копирование сквозь висячую ссылку падает (ENOENT mkdir), а удаление — стирает чужой
   * каталог, на который ссылка указывает. Правка такой корень НЕ трогает: запись
   * `settings.<root>` остаётся как есть — `R` починит связь, и запись снова будет валидна.
   */
  brokenRoots?: readonly StoreRoot[];
}

/**
 * Точечная правка `settings.json`: меняются только переданные ключи, остальные
 * (в том числе незнакомые приложению — `theme`, `enableSkillCommands`, свои пути
 * `skills`/`extensions`) сохраняются как есть.
 */
export function patchSettings(envDir: string, patch: Record<string, unknown>, unset: string[] = []): void {
  const p = join(envDir, 'settings.json');
  let raw: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
  } catch { /* отсутствует или битый — правка начинает с чистого, не падая */ }
  for (const key of unset) delete raw[key];
  Object.assign(raw, patch);
  writeFileSync(p, JSON.stringify(raw, null, 2) + '\n');
}

/**
 * Обновляет каталог окружения по пути `sourceDir` (вне `<root>` — тоже, например
 * каталог main-агента): переименовывает при `rename`, синхронизирует при
 * `syncResources` extensions/ и skills/ по полному каталогу main-агента (выбранное
 * копируется, невыбранное среди пунктов каталога удаляется, чужие файлы не трогаются),
 * копирует каталог моделей из `modelSource`, точечно правит settings.json.
 */
export function updateEnvironmentAt(
  sourceDir: string,
  req: CreateRequest,
  ctx: UpdateContext,
  opts: EditOptions,
  lang: string = 'ru',
): CreateResult {
  if (opts.rename) {
    const invalid = validateName(req.name, [], lang);
    if (invalid !== null) return { ok: false, error: invalid };
  }
  if (!existsSync(sourceDir)) return { ok: false, error: t(lang, 'err.not-found') };
  let envDir = sourceDir;
  if (opts.rename && req.name !== basename(sourceDir)) {
    const newDir = join(dirname(sourceDir), req.name);
    if (existsSync(newDir)) return { ok: false, error: t(lang, 'err.name-exists') };
    try {
      renameSync(sourceDir, newDir);
    } catch {
      return { ok: false, error: t(lang, 'err.rename', { name: req.name }) };
    }
    // Снимки копий корней живут в хранилище и поименованы окружением: их имена переносятся
    // вместе с каталогом, иначе переименование снимает `⚠` с живого конфликта и делает
    // хронику бесхозной.
    if (opts.storeDir !== undefined) renameStoreRootSnapshots(opts.storeDir, sourceDir, newDir);
    envDir = newDir;
  }
  const linked = opts.storeModels === true && opts.storeFile != null;
  if (opts.modelSource !== undefined && !linked) copyModelFiles(opts.modelSource, envDir);

  const linkedRoots = new Set(opts.linkedRoots ?? []);
  const unreadableRoots = new Set(opts.unreadableRoots ?? []);
  const brokenRoots = new Set(opts.brokenRoots ?? []);
  const sharedExt = linkedRoots.has('extensions');
  const sharedSkills = linkedRoots.has('skills');
  // Корень, который правка трогать не имеет: linked — общие файлы хранилища; unreadable —
  // путь не читается (stat сквозь симлинк падает в EACCES, existsSync ответил бы «нет»);
  // broken — ссылка висит или ведёт в другое место (existsSync — «нет», копирование сквозь
  // висячую ссылку — ENOENT, удаление — стёрло бы чужой каталог). «Не linked» НЕ значит
  // «корня нет»: стёртая запись состава молча открывает окружению все общие артефакты
  // (после починки связи R записи снова были бы нужны).
  const untouchableExt = sharedExt || unreadableRoots.has('extensions') || brokenRoots.has('extensions');
  const untouchableSkills = sharedSkills || unreadableRoots.has('skills') || brokenRoots.has('skills');
  if (opts.syncResources) {
    // Связанный корень — файлы хранилища: их не копируют и не удаляют при «Сохранить».
    const selectedTools = new Set((req.tools ?? []).map((t) => basename(t.path)));
    for (const t of untouchableExt ? [] : ctx.allTools) {
      const file = join(envDir, 'extensions', t.name);
      if (selectedTools.has(t.name) && !existsSync(file)) {
        mkdirSync(join(envDir, 'extensions'), { recursive: true });
        copyFileSync(t.path, file);
      } else if (!selectedTools.has(t.name) && existsSync(file)) {
        unlinkSync(file);
      }
    }

    const selectedSkills = new Set((req.skills ?? []).map(envSkillDirName));
    for (const s of untouchableSkills ? [] : ctx.allSkills) {
      const dirName = envSkillDirName(s);
      const dir = join(envDir, 'skills', dirName);
      if (selectedSkills.has(dirName) && !existsSync(dir)) {
        copyRecursive(s.path, dir);
      } else if (!selectedSkills.has(dirName) && existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  const patch: Record<string, unknown> = {};
  const unset: string[] = [];
  if (req.defaultProvider && req.defaultModel) {
    patch.defaultProvider = req.defaultProvider;
    patch.defaultModel = req.defaultModel;
  } else {
    unset.push('defaultProvider', 'defaultModel');
  }
  const extSel = new Set([
    ...(req.tools ?? []).map((t) => basename(t.path)),
    ...(req.artifactMarks?.extensions ?? []),
  ]);
  const skillsSel = new Set([
    ...(req.skills ?? []).map(envSkillDirName),
    ...(req.artifactMarks?.skills ?? []),
  ]);
  // Свой корень: список файлов каталога связан с ресурс-синхронизацией (он и меняет файлы),
  // поэтому пишется только при syncResources. Основной агент (syncResources:false) свои
  // extensions/ и skills/ не трогает — и его settings.json в этих ключах не трогаем.
  if (opts.syncResources) {
    // Свой корень: список файлов каталога. Unreadable/broken — не трогать: их
    // existsSync(<env>/<root>) ответил бы «нет» и unset стёр бы записи состава молча
    // (копия/удаление сквозь такую ссылку — ENOENT/EACCES или чужой каталог).
    if (!untouchableExt) writeResourceList(envDir, 'extensions', false, opts.storeDir, patch, unset, extSel);
    if (!untouchableSkills) writeResourceList(envDir, 'skills', false, opts.storeDir, patch, unset, skillsSel);
  }
  // Связанный корень: состав — записи pi (`-` на каждый общий предмет вне отметки). Пишется
  // НЕЗависимо от ресурс-синхронизации: у основного агента syncResources:false, но отметки
  // состава всё равно обязаны сохраняться в settings.json (иначе форма их молча теряла).
  if (sharedExt) writeResourceList(envDir, 'extensions', true, opts.storeDir, patch, unset, extSel);
  if (sharedSkills) writeResourceList(envDir, 'skills', true, opts.storeDir, patch, unset, skillsSel);
  // Связанные промпты/темы: состав — записи pi, своё содержимое не трогаем. У несвязанных
  // корней правки нет — их список жиёт в файлах окружения, как у инструментов.
  for (const root of ['prompts', 'themes'] as const) {
    if (linkedRoots.has(root)) writeResourceList(envDir, root, true, opts.storeDir, patch, unset, new Set(req.artifactMarks?.[root] ?? []));
  }
  const packages = uniqueStrings(req.packages ?? []);
  if (packages.length > 0) patch.packages = packages;
  else unset.push('packages');
  // Выбор моделей — только когда его меняли в пикере: pi сам дописывает `enabledModels`,
  // перезапись без изменения стирала бы эти добавки.
  if (req.enabledModels !== undefined) {
    if (req.enabledModels.length > 0) patch.enabledModels = req.enabledModels;
    else unset.push('enabledModels');
  }
  patchSettings(envDir, patch, unset);
  return { ok: true, path: envDir };
}

/**
 * Обновляет окружение `<root>/<oldName>` — обёртка над `updateEnvironmentAt`
 * с прежними разрешениями: переименование, синхронизация ресурсов, модели из main-агента.
 */
export function updateEnvironment(
  root: string,
  oldName: string,
  req: CreateRequest,
  ctx: UpdateContext,
  lang: string = 'ru',
  storeDir?: string,
): CreateResult {
  return updateEnvironmentAt(
    join(root, oldName),
    req,
    ctx,
    { rename: true, syncResources: true, modelSource: ctx.agentDir, storeModels: false, storeDir },
    lang,
  );
}

/**
 * Клонирует каталог окружения `srcPath` (вне `<root>` — тоже) в `<root>/<newName>`: дерево
 * как есть (settings.json, mcp.json, extensions/, skills/, каталог моделей и любые свои
 * файлы), ничего не пересобирая из каталога main-агента. Сбой копирования — неполная
 * копия удаляется, ошибка в тексте.
 */
export function cloneEnvironment(
  root: string,
  srcPath: string,
  newName: string,
  existing: string[],
  lang: string = 'ru',
  copy: (src: string, dest: string) => void = copyRecursive,
): CreateResult {
  const invalid = validateName(newName, existing, lang);
  if (invalid !== null) return { ok: false, error: invalid };
  const src = srcPath;
  if (!existsSync(src)) return { ok: false, error: t(lang, 'err.not-found') };
  const dst = join(root, newName);
  if (existsSync(dst)) return { ok: false, error: t(lang, 'err.name-exists') };
  try {
    mkdirSync(dst);
    copy(src, dst);
  } catch {
    rmSync(dst, { recursive: true, force: true });
    return { ok: false, error: t(lang, 'err.clone', { name: newName }) };
  }
  return { ok: true, path: dst };
}

/**
 * `settings.<root>` после сохранения формы: для связанного корня — `-`-записи на общие
 * предметы вне отметки плюс обычные записи вне общего каталога (свой артефакт сохраняется:
 * снять его можно только удалив запись); для своего корня — прежний список файлов каталога.
 */
function writeResourceList(
  envDir: string, root: 'extensions' | 'skills' | 'prompts' | 'themes', shared: boolean, storeDir: string | undefined,
  patch: Record<string, unknown>, unset: string[], selected: ReadonlySet<string>,
): void {
  // Object-запись `settings.<root>` не перезаписывается составом: pi мигрирует её сам
  // (deprecated skills-объект → settings.skills, см. core/settings-manager.js dist 1.8.0),
  // а перезапись списком потеряла бы миграцию. Граница общая для обеих веток: object-форма
  // возможна и в своём settings.json (unlink каталога при unset стёр бы её молча).
  if (settingsRootForm(envDir, root) === 'object') return;
  if (shared && storeDir !== undefined) {
    const items = artifactItems(join(storeDir, root), root);
    const settings = settingsListOf(envDir, root);
    // третий список — текущие записи: отмеченный предмет, который пользователь снял своим
    // `!glob`, получает `+<путь>` (pi применяет force-include после исключений)
    const entries = [...new Set([
      ...compositionOf(root, items, selected, settings),
      ...outsideEntries(settings, root, storeDir, items),
    ])];
    if (entries.length > 0) patch[root] = entries;
    else unset.push(root);
    return;
  }
  const dir = join(envDir, root);
  if (!existsSync(dir)) {
    unset.push(root);
    return;
  }
  const kind = root === 'skills' ? isDirLike : isFileLike;
  const names = readdirSync(dir)
    .filter((name) => kind(join(dir, name)))
    .sort();
  if (names.length > 0) patch[root] = names.map((n) => `${root}/${n}`);
  else unset.push(root);
}

/** Файл (симлинк на файл тоже) и каталог (симлинк на каталог тоже): pi читает их по `statSync`. */
function isFileLike(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirLike(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Текущий список `settings.<root>` окружения целиком, включая ключи, которые приложение
 * не разбирает (`prompts`, `themes`, `agents`). Пусто — файла нет или ключа нет.
 */
export function settingsListOf(envDir: string, root: string): string[] {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(envDir, 'settings.json'), 'utf8'));
    const list = (raw as Record<string, unknown> | null)?.[root];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Форма записи `settings.<root>`: нет — `absent`, список строк — `array`, объект — `object`. */
export type SettingsRootForm = 'absent' | 'array' | 'object';

/**
 * Форма записи `settings.<root>` одного каталога (правка терпима: битого файла → `absent`).
 * Object-запись pi-env как состав не разбирает (для pi это миграция, см. readArtifactLists),
 * поэтому слой операций различает формы, а не только «есть список или нет».
 */
export function settingsRootForm(envDir: string, root: string): SettingsRootForm {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(envDir, 'settings.json'), 'utf8'));
    const value = (raw as Record<string, unknown> | null)?.[root];
    if (value === undefined || value === null) return 'absent';
    return Array.isArray(value) ? 'array' : 'object';
  } catch {
    return 'absent';
  }
}

/**
 * Формы и записи ВСЕХ артефактных корней одного settings.json одним чтением: состав общего
 * каталога (подрез 2b′) ходит за всеми пятью корнями сразу, и по одному чтению на корень
 * не должно заводить N×5 файловых операций на окружение.
 * Object-запись даёт форму `object` и пустой список записей: pi мигрирует её сам при
 * загрузке (deprecated skills-объект → settings.skills), переписывать состав туда нельзя.
 */
export function readArtifactLists(envDir: string): Record<ArtifactRoot, { form: SettingsRootForm; entries: string[] }> {
  const out = {} as Record<ArtifactRoot, { form: SettingsRootForm; entries: string[] }>;
  let raw: unknown = null;
  try {
    raw = JSON.parse(readFileSync(join(envDir, 'settings.json'), 'utf8'));
  } catch {
    raw = null;
  }
  const settings = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  for (const root of ARTIFACT_ROOTS) {
    const value = settings[root];
    if (value === undefined || value === null) out[root] = { form: 'absent', entries: [] };
    else if (Array.isArray(value)) out[root] = { form: 'array', entries: value.filter((x): x is string => typeof x === 'string') };
    else out[root] = { form: 'object', entries: [] };
  }
  return out;
}

/** Имя каталога скилла в окружении: имя из каталога main-агента, слэш → дефис. */
// ponytail: не инъективно (own-скилл `pkg-x-dup` и пакетный `pkg-x/dup` дают один каталог) —
// кейс редкий; симптом хуже, чем кажется: create сдвигает имена через uniqueName, update маппит
// сыро — снятие одного скилла удаляет каталог с контентом другого отмеченного. Апгрейд:
// uniqueName по всему списку скиллов и в create, и в update.
export function envSkillDirName(skill: SkillItem): string {
  return skill.name.replace(/\//g, '-');
}


function uniqueStrings(list: string[]): string[] {
  return [...new Set(list)];
}


/** Копирует каталог моделей (models.json, models-store.json, auth.json) main-агента в окружение. */
function copyModelFiles(agentDir: string, envDir: string, withCatalog = true): void {
  for (const name of ['models.json', 'models-store.json', 'auth.json']) {
    if (name === 'models.json' && !withCatalog) continue;
    const src = join(agentDir, name);
    if (existsSync(src)) copyFileSync(src, join(envDir, name));
  }
}
