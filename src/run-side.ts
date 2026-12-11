import { existsSync, lstatSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { cloneEnvironment, createEnvironment, patchSettings, readSettings, settingsListOf, updateEnvironmentAt } from './create.js';
import { copyMcpEntry, removeMcpEntry, readMcpServers } from './mcp.js';
import {
  deleteTrashFileForever, deleteTrashForever, moveFileToTrash, moveToTrash,
  restoreTrash, restoreTrashFile, trashEntryDisplayName, trashEntryParts, trashFileName, trashFilesRoot,
  listTrash,
} from './trash.js';
import {
  archiveEnvModelsIntoStore, enableModelsStorage, restoreFromStoreSnapshot, unlinkModels,
  disableStoreRoots, enableStoreRoots, envRootDir, snapshotStoreManifest, STORE_ROOTS,
  ARTIFACT_ROOTS, COMPOSED_ROOTS, isArtifactRoot, isComposedRoot, mergeStoreRegistry, mergeRootContents, rootLinkState,
  pruneAgentSnapshots, prunePackageSnapshots, snapshotDirSize, storeAgentKey, storePackagesRoot,
  storeRegistrySources, storeRegistryUnparsable, storeRegistryUnreadable, storeRootHasContent, storeRootSnapshotName, type ArtifactRoot, type StoreResult, type StoreRoot,
} from './store.js';
import { artifactItems, compositionOf, disableEntry, itemEnabled, itemTopLevel, outsideEntries } from './artifacts.js';
import { copyRecursive } from './fscopy.js';
import { t } from './i18n.js';
import { reducer, makeCtx, storeEnableIntent, storeSummaryOf } from './state.js';
import { buildCreateRequest } from './pi-actions.js';
import { launchPi } from './pirun.js';
import type { Catalog } from './catalog.js';
import { packageConflicts, realEnvNames, type Environment } from './environments.js';
import type { AppState, CreateView, ExtState, McpFormAdd, McpTab, PkgCheck, Tab, UpdateCheck, ReducerCtx } from './state.js';
import type { Term } from './terminal.js';

/** Снимок суб-экранов и вкладки до обработки клавиши. */
export interface PrevSnap {
  /** Esc на экране процесса: процесс надо снять (заявку считает `run.ts` по `busyProcessView`). */
  cancelRequested: boolean;
  view: CreateView | null;
  ext: ExtState | null;
  mcp: McpTab | null;
  tab: Tab;
  mcpCheck: PkgCheck;
  createMcpCheck: PkgCheck;
  selfCheck: UpdateCheck;
}

/** Окно в состояние цикла запуска для обработчиков побочных эффектов. */
export interface Loop {
  root: string;
  agentDir: string;
  term: Term;
  state(): AppState;
  setState(next: AppState): void;
  catalog(): Catalog;
  /** Каталог общего хранилища: сюда идут `pi install/update/remove` вкладки «Расширения». */
  storeDir: string;
  status(msg: string | null): void;
  twoColumns(): boolean;
  envs(): Environment[];
  repaint(): void;
  reloadCatalog(): void;
  checkUpdates(targetDir: string, scope: 'main' | 'create'): void;
  loadPackageCatalog(): void;
  doRemove(dir: string, source: string): void;
  doUpdateAll(targetDir: string, scope: 'main' | 'create'): void;
  doUpdateOne(dir: string, source: string): void;
  doInstall(installDir: string, source: string, envName: string | null): void;
  /**
   * Привести окружения группы и хранилище к одному источнику: объявления группы
   * переписываются, хранилище переустанавливается в `<store>` (`pi remove` проигравшего,
   * `pi install` победителя).
   *
   * `mode` выбирает набор сообщений статуса: `'conflict'` — выбор победителя из
   * источников (объявления группы различаются), `'store'` — разрыв реестра, где
   * объявления уже едины и нужно только довести хранилище. Цикл операций тот же.
   */
  doResolveConflict(name: string, winner: string, mode?: 'conflict' | 'store'): void;
  doMcpAdd(dir: string, form: McpFormAdd, scope: 'main' | 'create'): void;
  doMcpCheck(dir: string, scope: 'main' | 'create'): void;
  /** Снять процесс, которому принадлежит текущий busy-экран (Esc). */
  cancelBusy(): void;
  /** Имена записей корзины из кэша снимка (без повторного обхода диска). */
  trashNames(): string[];
  /** Сбросить кэш снимка окружений (после любой мутации конфигов). */
  invalidate(): void;
  /** Общий файл каталога моделей; null — хранилище выключено. */
  storeFile(): string | null;
  /** `pi install` в хранилище по очереди (доноска реестра при включении хранилища). */
  storeInstallSources(sources: string[]): void;
  /**
   * Убрать осиротевшие объявления реестра одним действием: `pi remove` в `<store>` по очереди
   * (та же сериализация, что и у докадки реестра). Список — снимок, зафиксированный на
   * подтверждении, а не свежий пересчёт: очередь обязана убрать ровно то, что показано.
   */
  doRemoveOrphans(sources: string[]): void;
  /**
   * Удалить снимки-сироты `<store>` одним действием: последовательное удаление копий корней
   * под замком хранилища. Список — снимок, зафиксированный на подтверждении.
   */
  doRemoveSnapshots(names: string[]): void;
  /**
   * Записать состав общего корня во все связанные окружения разом (глобальная отметка):
   * `-`/`+`-записи в `settings.<root>`. Окружения в object-форме пропускаются (pi мигрирует
   * их сам). Синхронная файловая операция — не дочерний процесс.
   */
  doComposeArtifacts(root: ArtifactRoot, item: string, on: boolean): void;
  runSelfUpdate(): void;
  loadChangelog(): void;
}

/**
 * Контекст reducer для side-effect-хуков.
 * `envNames` — список окружений целиком (с основной записью): именно так строки нумерует
 * `renderEnvList`, и по ним живут курсор, «Создать» и «Корзина». `realNames` — имена обычных
 * окружений (`names`), по ним проверяется уникальность имени.
 */
function rctx(loop: Loop, names: string[]): ReducerCtx {
  const envs = loop.envs();
  return makeCtx(envs.map((e) => e.name), loop.twoColumns(), loop.trashNames(), names, packageConflicts(envs));
}

/** Имена обычных окружений (без основной записи) из снимка — для проверки уникальности имён. */
function realNames(loop: Loop): string[] {
  return realEnvNames(loop.envs());
}

/** Хуки переходов после reducer — 1-в-1 с телом прежнего dispatch. */
export async function runSideEffects(loop: Loop, envs: Environment[], prev: PrevSnap): Promise<void> {
  if (prev.cancelRequested) loop.cancelBusy();
  const names = realEnvNames(envs);
  hooksCreate(loop, prev.view, names);
  hooksExt(loop, prev.ext);
  hooksMcp(loop, prev.mcp, names);
  hooksMcpCheck(loop, prev);
  hooksUpdate(loop, prev);
  hooksTrash(loop);
  hooksClone(loop);
  hooksCopy(loop);
  if (prev.tab !== 'extensions' && loop.state().tab === 'extensions' && loop.state().ext === null) {
    // Список вкладки — реестр хранилища, а его меняет не только pi-env: pi доустанавливает
    // отсутствующие объявления при старте любого окружённого агента. Поэтому при входе список
    // перечитывается с диска, а не берётся из снимка запуска.
    loop.reloadCatalog();
    if (loop.state().pkgCheck === 'idle' || loop.state().recheckUpdates) {
      loop.checkUpdates(loop.storeDir, 'main');
    }
  }
  doSubmit(loop, names);
  doDelete(loop, names);
  await doRun(loop, envs);
}

/**
 * Действия суб-экрана «Корзина»: восстановление записи и «удалить совсем».
 * Синхронные файловые операции (как mcpOpSync): результат — в reducer и статус-строку.
 */
function hooksTrash(loop: Loop): void {
  const pending = loop.state().trash?.pending ?? null;
  if (pending === null) return;
  const lang = loop.state().language;
  // Запись корзины — каталог окружения или одиночный файл (ветка `.trash/files`).
  const isFile = existsSync(join(trashFilesRoot(loop.root), pending.dirName));
  const name = trashEntryDisplayName(pending.dirName);
  const r = pending.kind === 'restore'
    ? (isFile ? restoreTrashFile(loop.root, pending.dirName, lang) : restoreTrash(loop.root, pending.dirName, lang))
    : (isFile ? deleteTrashFileForever(loop.root, pending.dirName, lang) : deleteTrashForever(loop.root, pending.dirName, lang));
  if (r.ok && pending.kind === 'delete' && !isFile) pruneTrashSnapshots(loop, pending.dirName);
  loop.invalidate(); // корзина меняет и окружения, и список записей
  const message = r.ok
    ? t(lang, pending.kind === 'restore' ? 'status.trash-restored' : 'status.trash-deleted', { name })
    : r.error;
  loop.status(message);
  // Снимок свежий (после инвалидации): reducer по строкам `ctx.envNames` держит курсор на «Корзина»,
  // а `realNames` нужны ему только на проверку имён.
  loop.setState(reducer(loop.state(), { type: 'trash-result', ok: r.ok, message }, rctx(loop, realNames(loop))));
  loop.repaint();
}

/**
 * Окружение удалено из корзины навсегда: его хроника конфликта (`<корень>.from-<ключ агента>-<мс>`)
 * больше никому не нужна, а пунинг привязан к включению, которого у удалённого окружения больше
 * не будет — без чистки снимки копировались бы бесконечно. Владелец снимка — ключ КАТАЛОГА, в
 * котором окружение жило (`<root>/<имя>`; в корзине оно лежит по другому пути — `<root>/.trash/
 * <имя>@<мс>`), поэтому ключ считается от исходного пути.
 *
 * Границы сегмента обязательны в обе стороны: имя окружения переиспользуется, а новый агент на
 * том же пути получает тот же ключ. Снимок свежее метки удалёемой записи принадлежит уже ему;
 * снимок младее метки самой свежей ИЗ ОСТАВШИХСЯ записей с тем же именем принадлежит окружению,
 * которое всё ещё лежит в корзине (ревью `cf066cf`, находка 1: без нижней границы «удалить
 * совсем» по свежей записи стиралась хроника восстанавливаемого окружения). Соседняя запись без
 * метки времени (её даёт только ручная правка имени в `.trash`) блокирует чистку целиком:
 * возраст её окружения не определить, а угадывать здесь нечем — копия артефакта может быть одной.
 */
function pruneTrashSnapshots(loop: Loop, dirName: string): void {
  const entry = trashEntryParts(dirName);
  if (entry.ts === null || entry.name === '') return;
  const siblings = listTrash(loop.root).filter((e) => e.kind === 'dir' && e.name === entry.name);
  if (siblings.some((e) => e.ts === null)) return;
  const minAt = siblings.reduce((max, e) => Math.max(max, e.ts ?? 0), 0);
  pruneAgentSnapshots(loop.storeDir, storeAgentKey(join(loop.root, entry.name)), minAt, entry.ts);
}

/**
 * Клонирование окружения: суб-экран ждёт Enter (`clone.pending`) — копирование каталога
 * выполняется синхронно (как операции корзины) и снимается результатом `clone-result`.
 */
function hooksClone(loop: Loop): void {
  const cl = loop.state().clone;
  if (cl === null || !cl.pending) return;
  // Копирование каталога блокирует цикл (своя файловая операция, не дочерний процесс),
  // а окружение может весить сотни мегабайт: кадр с «Копирование…» показываем до него.
  loop.repaint();
  const lang = loop.state().language;
  const res = cloneEnvironment(loop.root, cl.srcPath, cl.name, realNames(loop), lang);
  loop.invalidate(); // в списке окружений появился клон
  const message = res.ok ? t(lang, 'status.env-cloned', { name: cl.name }) : res.error;
  loop.status(message);
  // Снимок свежий (после инвалидации): reducer по строкам `ctx.envNames` ставит курсор на копию.
  loop.setState(reducer(loop.state(), { type: 'clone-result', ok: res.ok, message, name: cl.name }, rctx(loop, realNames(loop))));
  loop.repaint();
}

/** Каталог, чьи обновления показывает форма: при создании — main-агент (окружение ещё
 * не создано), при правке обычного окружения — каталог окружения, при правке основного —
 * каталог main-агента. */
function formTargetDir(loop: Loop): string {
  const cr = loop.state().create!;
  if (cr.mode !== 'edit' || cr.main) return loop.agentDir;
  return join(loop.root, cr.origName ?? cr.name);
}

/**
 * Каталог удаления пакета из формы. У включённого окружения `npm/` — симлинк на хранилище,
 * поэтому `pi remove <окружение>` стёр бы общие файлы у всех, оставив реестр и объявления
 * других окружений нетронутыми (никто не получил бы и `⚠`). Такое удаление — вкладочное:
 * оно идёт в реестр хранилища, где его видно всем.
 */
function formRemoveDir(loop: Loop): string {
  const dir = formTargetDir(loop);
  if (cr_is_create_form_main(loop)) return loop.agentDir;
  try {
    if (rootLinkState(dir, loop.storeDir, 'npm') === 'linked') return loop.storeDir;
  } catch { /* каталога нет — решение по прежнему пути */ }
  return dir;
}

function cr_is_create_form_main(loop: Loop): boolean {
  const cr = loop.state().create!;
  return cr.mode !== 'edit' || cr.main;
}

/** Каталог, в который форма устанавливает пакеты и добавляет MCP: при создании это уже
 *  созданный каталог нового окружения, при правке основного — каталог main-агента. */
function formInstallDir(loop: Loop): string {
  const cr = loop.state().create!;
  return cr.mode === 'edit' && cr.main ? loop.agentDir : join(loop.root, cr.origName ?? cr.name);
}

function hooksCreate(loop: Loop, prevView: CreateView | null, names: string[]): void {
  const cr = loop.state().create;
  if (cr === null) return;
  const v = cr.view;
  if (v === 'store-op' && prevView !== 'store-op') {
    storeOperation(loop, names);
  } else if (v === 'removing' && prevView === 'confirm-remove') {
    const pkg = cr.removing !== null ? loop.catalog().packages.find((p) => p.name === cr.removing) : undefined;
    if (pkg) loop.doRemove(formRemoveDir(loop), pkg.source);
  } else if (v === 'updating' && prevView === 'packages') {
    loop.doUpdateAll(formTargetDir(loop), 'create');
  } else if (v === 'packages' && prevView === 'form' && cr.check !== 'checking') {
    loop.checkUpdates(formTargetDir(loop), 'create');
  } else if (v === 'install' && prevView === 'packages' && cr.installStatus === 'loading') {
    loop.loadPackageCatalog();
  } else if (v === 'installing' && prevView === 'install') {
    const envName = cr.origName ?? cr.name;
    loop.doInstall(formInstallDir(loop), 'npm:' + (cr.installing ?? ''), envName);
  } else if (v === 'mcp-op' && cr.mcpOp !== null) {
    mcpOpSync(loop, cr.mcpOp, names);
  } else if (v === 'mcp-submitting' && prevView === 'mcp' && cr.mcpAdd !== null) {
    loop.doMcpAdd(formInstallDir(loop), cr.mcpAdd, 'create');
  }
}

function mcpOpSync(loop: Loop, op: { name: string; kind: 'copy' | 'remove' }, names: string[]): void {
  const envDir = formInstallDir(loop);
  const r = op.kind === 'copy' ? copyMcpEntry(loop.agentDir, envDir, op.name) : removeMcpEntry(envDir, op.name);
  loop.invalidate(); // mcp.json окружения — часть снимка
  const list = readMcpServers(envDir);
  const okMsg = op.kind === 'copy'
    ? t(loop.state().language, 'status.mcp-copied', { name: op.name })
    : t(loop.state().language, 'status.mcp-removed', { name: op.name });
  const errMsg = op.kind === 'copy' ? t(loop.state().language, 'status.mcp-copy-error') : t(loop.state().language, 'status.mcp-remove-error');
  const message = r.ok ? okMsg : (r.error !== undefined ? errMsg + ': ' + r.error : errMsg);
  loop.status(message);
  loop.setState(reducer(loop.state(), { type: 'mcp-result', ok: r.ok, message, scope: 'create', list }, rctx(loop, names)));
  loop.repaint();
}

function hooksExt(loop: Loop, prevExt: ExtState | null): void {
  const e = loop.state().ext;
  if (e === null) return;
  if (e.view === 'catalog' && prevExt === null && e.catalogStatus === 'loading') {
    loop.loadPackageCatalog();
  } else if (e.view === 'installing' && prevExt !== null && prevExt.view === 'catalog') {
    loop.doInstall(loop.storeDir, 'npm:' + (e.installing ?? ''), null);
  } else if (e.view === 'installing' && prevExt === null) {
    // Enter по строке «нет файлов»: переустановка объявления штатным `pi install <source>`
    // в каталог хранилища. Источник — целиком из реестра, чтобы закреплённая версия не уехала.
    const source = e.installing ?? '';
    if (source !== '') loop.doInstall(loop.storeDir, source, null);
  } else if (e.view === 'removing' && prevExt !== null && prevExt.view === 'confirm-remove') {
    // `removing` — сам источник объявления: поиск по имени из package.json снимал чужое
    // объявление, когда два объявления называются одинаково
    if (e.removing !== null) loop.doRemove(loop.storeDir, e.removing);
  } else if (e.view === 'removing-orphans' && prevExt !== null && prevExt.view === 'confirm-orphans') {
    // Один вход на подтверждение → одна очередь. Условие по `prevExt`, а не по одному факту
    // `view`: иначе чистка перезапускалась бы на каждом репаке идущего процесса.
    loop.doRemoveOrphans(e.purge ?? []);
  } else if (e.view === 'removing-snapshots' && prevExt !== null && prevExt.view === 'confirm-snapshots') {
    // Тот же принцип: один вход на подтверждение → одна очередь удаления снимков.
    loop.doRemoveSnapshots((e.snapshots ?? []).map((s) => s.name));
  } else if (e.view === 'composing' && prevExt !== null && prevExt.view === 'artifact-confirm' && e.compose !== null) {
    // Один вход на подтверждение → одна запись состава. Условие по `prevExt`, а не по одному
    // факту `view`: иначе запись перезапускалась бы на каждом репаке экрана.
    loop.doComposeArtifacts(e.compose.root, e.compose.item, e.compose.on);
  } else if (e.view === 'confirm-snapshots' && prevExt === null) {
    // Размеры снимков вычисляются ОДИН раз на открытие: обход дерева снимков дорог
    // (пакетное дерево — сотни МБ), и на каждое нажатие клавиши запрещён. Список уже
    // зафиксирован редьюсером из снимка `AppState.orphanSnapshots` — хук лишь достраивает
    // размеры для кадра подтверждения.
    const list = (e.snapshots ?? []).map((s) => ({ ...s, size: snapshotDirSize(loop.storeDir, s.name) }));
    loop.setState({ ...loop.state(), ext: { ...e, snapshots: list } });
  } else if (e.view === 'resolving' && prevExt !== null && (prevExt.view === 'resolve' || prevExt.view === 'gap')) {
    loop.doResolveConflict(e.conflictName ?? '', e.resolving ?? '', prevExt.view === 'gap' ? 'store' : 'conflict');
  } else if (e.view === 'updating' && prevExt === null) {
    if (e.updating === null) {
      loop.doUpdateAll(loop.storeDir, 'main');
      return;
    }
    loop.doUpdateOne(loop.storeDir, e.updating);
  }
}

function hooksMcp(loop: Loop, prevMcp: McpTab | null, names: string[]): void {
  const m = loop.state().mcp;
  if (m === null) return;
  if (m.view === 'submitting' && prevMcp !== null && prevMcp.view === 'add' && m.form !== null) {
    loop.doMcpAdd(loop.agentDir, m.form, 'main');
  } else if (m.view === 'removing' && prevMcp !== null && prevMcp.view === 'confirm-remove' && m.removing !== null) {
    const r = removeMcpEntry(loop.agentDir, m.removing);
    const msg = r.ok ? t(loop.state().language, 'status.mcp-removed', { name: m.removing }) : t(loop.state().language, 'status.mcp-remove-error');
    loop.status(msg);
    if (r.ok) loop.reloadCatalog();
    loop.invalidate();
    loop.setState(reducer(loop.state(), { type: 'mcp-result', ok: r.ok, message: msg, scope: 'main' }, rctx(loop, names)));
    loop.repaint();
  }
}

/**
 * Живой статус MCP: запуск `pi mcp list` — по R (переход mcpCheck → checking)
 * и при входе в список: первый вход (idle) или каждый, если включена
 * настройка «Перепроверять MCP».
 */
function hooksMcpCheck(loop: Loop, prev: PrevSnap): void {
  const st = loop.state();
  if (st.tab === 'mcp' && st.mcp === null) {
    if (st.mcpCheck === 'checking' && prev.mcpCheck !== 'checking') {
      loop.doMcpCheck(loop.agentDir, 'main');
      return;
    }
    if (prev.tab !== 'mcp' && (st.mcpCheck === 'idle' || st.recheckMcp)) startMcpCheck(loop, loop.agentDir, 'main');
    return;
  }
  const cr = st.create;
  if (st.sub !== 'create' || cr === null || cr.view !== 'mcp' || cr.mcpAdd !== null) return;
  if (cr.mcpCheck === 'checking' && prev.createMcpCheck !== 'checking') {
    loop.doMcpCheck(formTargetDir(loop), 'create');
    return;
  }
  if (prev.view !== 'mcp' && (cr.mcpCheck === 'idle' || st.recheckMcp)) startMcpCheck(loop, formTargetDir(loop), 'create');
}

/** Отметка «проверка идёт» (нужна для индикатора) и запуск команды. */
function startMcpCheck(loop: Loop, dir: string, scope: 'main' | 'create'): void {
  const st = loop.state();
  loop.setState(scope === 'main'
    ? { ...st, mcpCheck: 'checking' }
    : { ...st, create: { ...st.create!, mcpCheck: 'checking' } });
  loop.doMcpCheck(dir, scope);
}

/**
 * Переключение хранилища каталога моделей: включение — своя копия уходит в корзину
 * файлов (или в снимок хранилища для каталога main-агента) и ставится симлинк;
 * выключение — вместо симлинка обычная копия общего файла.
 */
/**
 * Строка «Хранилище»: один диалог включает и выключает оба среза — каталог моделей
 * (`models.json`) и пакетные корни (`npm`, `git`). Отдельных переключателей на корень нет:
 * частичная связь только показывается (`store.partial`), а лечится этим же диалогом или `R`.
 */
function storeOperation(loop: Loop, names: string[]): void {
  const cr = loop.state().create!;
  const lang = loop.state().language;
  const summary = storeSummaryOf(cr);
  // Нечитаемое хранилище: включение невозможно (fs-операции на пути упадут), выключение
  // тоже (взять содержимое неоткуда), а связь цела — сообщаем факт, операцию не запускаем.
  // Экран `store-op` возвращается к форме тем же `store-result`: файлы не менялись,
  // флаги остаются как есть.
  if (summary === 'unreadable') {
    const message = t(lang, 'status.store-unreadable');
    loop.status(message);
    loop.setState(reducer(loop.state(), { type: 'store-result', ok: false, message, store: cr.store, storeRoots: cr.storeRoots }, rctx(loop, names)));
    return;
  }
  const wanted = storeEnableIntent(summary);
  // При создании окружения файловых операций нет: каталога ещё нет, флаги уйдут в createEnvironment.
  if (cr.mode !== 'edit') {
    loop.setState(reducer(loop.state(), { type: 'store-result', ok: true, message: '', store: wanted, storeRoots: wanted }, rctx(loop, names)));
    return;
  }
  const storeFile = loop.storeFile();
  if (storeFile === null) {
    // Общий файл — якорь хранилища: без него не включается ни один срез.
    const message = t(lang, 'err.store-no-source');
    loop.status(message);
    loop.setState(reducer(loop.state(), { type: 'store-result', ok: false, message, store: cr.store, storeRoots: cr.storeRoots }, rctx(loop, names)));
    return;
  }
  const dir = formInstallDir(loop);
  const envName = cr.origName ?? cr.name;
  const store = loop.storeDir;
  const now = Date.now();
  let res: StoreResult = { ok: true };
  let mainNote: string | null = null;
  // Занятые имена артефактов: чужой предмет в общем каталоге не перезаписывается, копия
  // уезжает в снимок, а окружение получает об этом сообщение (и `⚠` в списке).
  const conflicts: string[] = [];
  const notes: string[] = [];
  // Первое включение: общий корень ещё не занят содержимым. Основной агент подключается тем же
  // диалогом — иначе он молча останется на своей копии и версии пакеты разойдутся снова.
  const fresh = !STORE_ROOTS.some((r) => storeRootHasContent(store, r));
  const agent = loop.agentDir;
  // Остальные агенты, уже смотрящие в хранилище: их видимость надо беречь и при чужом включении.
  const otherAgents = (): string[] => [agent, ...loop.envs().map((e) => e.path)];
  const linkMain = (): StoreResult => enableAgentRoots(agent, store, lang, now, conflicts, notes, otherAgents());
  const mainHasOwn = STORE_ROOTS.some((r) => {
    try { return lstatSync(envRootDir(agent, r), { throwIfNoEntry: false })?.isDirectory() === true; } catch { return false; }
  });
  if (wanted) {
    // Порядок: сначала общий файл моделей, потом свои пакетные корни (переезд в хранилище
    // при первом включении, иначе снимок `<корень>.from-<окружение>-<мс>`), и лишь затем симлинки.
    // Если у основного агента есть своё содержимое, оно переезжает раньше содержимого окружения.
    if (fresh && mainHasOwn) {
      const m = linkMain();
      // Провал заметен пользователю: иначе окружение включилось бы на пустое хранилище,
      // а основной агент остался бы на своей копии версий.
      if (!m.ok) mainNote = t(lang, 'status.store-main-partial', { v: m.error });
    }
    res = enableModelsStorage(dir, storeFile, loop.agentDir, lang, now,
        relative(loop.root, dir).startsWith('..')
          ? snapshotOwn(dir, storeFile, now, lang)
          : fileTrashOwn(loop.root, envName, now, lang));
    if (res.ok) {
      snapshotStoreManifest(store, now);
      res = enableAgentRoots(dir, store, lang, now, conflicts, notes, otherAgents());
    }
    if (res.ok && fresh && mainNote === null) {
      // Реестр хранилища заполняется объявлениями тех, чьё содержимое только что переехало:
      // pi читает `settings.packages` своего каталога, и без реестра каждый пакет выглядел бы
      // «отсутствующим в хранилище».
      const declared = [...cr.packages, ...(readSettings(agent)?.packages ?? [])];
      const reg = mergeStoreRegistry(store, declared, lang);
      if (!reg.ok) mainNote = reg.error;
    }
  } else {
    res = disableStoreRoots(dir, store, STORE_ROOTS, lang);
    if (res.ok) res = unlinkModels(dir, storeFile, lang);
  }
  if (wanted && res.ok && fresh && !mainHasOwn) {
    const main = linkMain();
    if (!main.ok) mainNote = t(lang, 'status.store-main-partial', { v: main.error });
  }
  // Успех — главное сообщение операции, к нему добавки про артефакты: их видно и в списке (`⚠`),
  // но причина должна звучать сразу, а не прятаться в инфо-панели.
  const parts: string[] = [];
  if (conflicts.length > 0) parts.push(t(lang, 'status.store-artifacts', { v: conflicts.join(', ') }));
  parts.push(...notes);
  // Статусная строка одна и короткая: если есть что сказать про артефакты, важнее это, а не
  // общий факт включения (он виден по строке «Хранилище: общие каталоги» и по связям).
  const message = res.ok
    ? (mainNote ?? (parts.length > 0 ? parts.join('; ') : t(lang, wanted ? 'status.store-enabled' : 'status.store-disabled')))
    : res.error;
  loop.status(message);
  loop.invalidate(); // менялись models.json и общие корни окружения (или их не стало)
  // Провал — флаги остаются прежними: файловое состояние не изменилось, врать про него нельзя.
  loop.setState(reducer(loop.state(), {
    type: 'store-result', ok: res.ok, message,
    store: res.ok ? wanted : cr.store,
    storeRoots: res.ok ? wanted : cr.storeRoots,
  }, rctx(loop, names)));
  if (res.ok && wanted) {
    // Доноска: объявления окружения, которых нет в реестре хранилища, ставятся в хранилище.
    // Нечитаемый реестр — не «пустой реестр»: `storeRegistrySources` отдаёт [] без признака
    // ошибки, и все объявления ушли бы в pi install, который на недоступный путь не запишет
    // (код 0 и «Installed» — ложный успех). Файл, который pi не разберёт (trailing commas,
    // битый JSON — терпимый парсер pi-env его видит, а pi строг), — тот же класс: pi install
    // выходит кодом 0 и файл НЕ перезаписывает (эмпирика pi 1.8.0). Команды не запускаем в
    // обоих случаях, причину говорим: без неё включение рапортовало бы успех, а пакеты
    // окружения остались бы без докачки молча. Тексты разные: нечитаемость — про доступ,
    // неразборчивость — про содержимое файла (`storeRegistryUnparsable`).
    if (cr.packages.length > 0 && storeRegistryUnreadable(store)) {
      loop.status(t(lang, 'status.store-registry-unreadable'));
    } else if (cr.packages.length > 0 && storeRegistryUnparsable(store)) {
      loop.status(t(lang, 'status.store-registry-unparsable'));
    } else {
      const registry = new Set(storeRegistrySources(store));
      const missing = cr.packages.filter((src) => !registry.has(src));
      if (missing.length > 0) loop.storeInstallSources(missing);
    }
  }
  loop.repaint();
}

/**
 * Куда деть своё содержимое корня при включении. Пакетные корни (`npm`, `git`): при первом
 * включении содержимое переезжает в хранилище целиком и становится общим, иначе это лишняя
 * копия — снимок внутри хранилища (в файловую корзину каталог класть нельзя, там он не виден).
 * Артефактные корни: содержимое сливается по предметам — свободные имена переезжают в общий
 * каталог, занятые имена НЕ перезаписываются, а уходят в снимок и попадают в `conflicts`
 * (имена вида `skills/foo`) для сообщения и `⚠` в списке окружений. Байт-идентичный occupant —
 * исключение: свой экземпляр удаляется, предмет идёт в `moved` (поле `identical` слияния), но
 * из `moved` фильтруется (в каталог ничего нового не принесено, и снятие по идентичной копии
 * другим агентам не значало бы ничего). В откате идентичные предметы ВОЗВРАЩАЮТСЯ окружению
 * копией из каталога (каталогный экземпляр остаётся на месте): иначе повторное включение
 * ставило бы предмету '-' и скрывало его навсегда (см. `rootsOwn`).
 */
interface RootMover {
  move: (root: StoreRoot) => StoreResult;
  undo: (root: StoreRoot) => void;
  /** Что реально уехало в общий каталог: `'whole'` — каталог целиком, иначе имена верхнего уровня. */
  moved: Map<StoreRoot, string[] | 'whole'>;
  /** Имена верхнего уровня, которые НЕ переехали: в хранилище под ними чужой файл, своё — в снимке. */
  conflicted: Map<StoreRoot, string[]>;
}

function rootsOwn(
  envDir: string, agentKey: string, storeDir: string, now: number, lang: string, conflicts: string[],
): RootMover {
  const snapshots = new Map<StoreRoot, string>();
  const merged = new Map<StoreRoot, string[]>();
  const identical = new Map<StoreRoot, string[]>();
  const moved = new Map<StoreRoot, string[] | 'whole'>();
  const conflicted = new Map<StoreRoot, string[]>();
  return {
    move: (root) => {
      const from = envRootDir(envDir, root);
      let st: ReturnType<typeof lstatSync> | undefined;
      try {
        st = lstatSync(from, { throwIfNoEntry: false });
      } catch {
        return { ok: false, error: t(lang, 'err.link-root') };
      }
      if (st === undefined || st === null) return { ok: true }; // своего содержимого нет — нечего переносить
      if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, error: t(lang, 'err.link-root') };
      const target = storePackagesRoot(storeDir, root);
      const busy = storeRootHasContent(storeDir, root);
      if (isArtifactRoot(root) && busy) {
        const r = mergeRootContents(envDir, storeDir, root, agentKey, now);
        if (!r.ok) return { ok: false, error: t(lang, 'err.link-root') };
        // Идентичные occupant'ы — не «принесённое в хранилище»: каталогный экземпляр был там
        // до этого агента. В пометки другим (`moved` → `movedItems`) их не берём — снятие
        // предмета по идентичной копии изменило бы их видимость без причины. В откат они
        // возвращаются отдельным списком `identical`: undo копирует их обратно в каталог
        // окружения, каталогный экземпляр НЕ забирает (он был там до агента и нужен
        // связанным агентам).
        const idSet = new Set(r.merged.identical);
        const real = r.merged.moved.filter((item) => !idSet.has(item));
        merged.set(root, real);
        identical.set(root, r.merged.identical);
        moved.set(root, real);
        if (r.merged.conflicts.length > 0) conflicted.set(root, r.merged.conflicts);
        for (const item of r.merged.conflicts) conflicts.push(`${root}/${item}`);
        return { ok: true };
      }
      const dest = busy ? join(storeDir, storeRootSnapshotName(root, agentKey, now)) : target;
      try {
        mkdirSync(storeDir, { recursive: true });
        // Пунинг лишней копии дерева пакетов (`npm.from-…`, `git.from-…`) — ДО переезда и при
        // ЛЮБОМ состоянии общего корня. Порядок принципиален: пока свежая копия ещё не в
        // хранилище, пунинг не может удалить то, что обязан вернуть `own.undo` при откате
        // включения (у старых снимков `at` бывает свежее «сейчас»: отматывание часов, `<store>`
        // из бэкапа или с другой машины). Вызов и при свободном корне: иначе хроника пары
        // (корень, агент), накопленная раньше, не сокращается никогда. Под занятом корне
        // зарезервирована клетка окна под копию, которая сейчас появится. Артефактные корни
        // функция пропускает: их пунинг внутри `mergeRootContents`, там копия может быть последней.
        prunePackageSnapshots(storeDir, root, agentKey, busy ? 1 : 0);
        if (!busy) rmSync(target, { recursive: true, force: true }); // пустая папка освобождает место под переезд
        renameSync(from, dest);
        snapshots.set(root, dest);
        if (!busy) moved.set(root, 'whole');            // переехало всё своё — конфликта нет
        else moved.set(root, []);                       // лишняя копия уехала в снимок, общего не тронули
      } catch {
        return { ok: false, error: t(lang, 'err.link-root') };
      }
      return { ok: true };
    },
    undo: (root) => {
      const snap = snapshots.get(root);
      if (snap !== undefined) {
        try {
          renameSync(snap, envRootDir(envDir, root));
          snapshots.delete(root);
        } catch {
          /* содержимое осталось в хранилище — симлинк снят, потеря невозможна */
        }
        return;
      }
      const movedNames = merged.get(root);
      if (movedNames === undefined) return;
      // Откат слияния: переехавшие предметы возвращаются в каталог окружения,
      // занявшие имя копии остаются в снимке хранилища: отличающиеся видны как `⚠`,
      // доказанно идентичные убраны пунингом сразу (содержимое живёт в общем каталоге).
      // Идентичные occupant'ы в список переехавших не входят (`merged` — отфильтрован):
      // их свой экземпляр удалён слиянием, а каталогный остался на месте. Возвращаются
      // они КОПИЕЙ из каталога (каталогный экземпляр не забираем — он был там до агента):
      // без копии окружение осталось бы без своего предмета, и повторное включение
      // поставило бы ему '-' — видимость пропала бы навсегда.
      try {
        mkdirSync(envRootDir(envDir, root), { recursive: true });
        for (const item of movedNames) {
          const into = join(storePackagesRoot(storeDir, root), item);
          if (existsSync(into)) renameSync(into, join(envRootDir(envDir, root), item));
        }
        for (const item of identical.get(root) ?? []) {
          const into = join(storePackagesRoot(storeDir, root), item);
          if (existsSync(into)) copyRecursive(into, join(envRootDir(envDir, root), item));
        }
        merged.delete(root);
        identical.delete(root);
      } catch {
        /* предмет остался в хранилище — симлинк снят, потеря невозможна */
      }
    },
    moved,
    conflicted,
  };
}

/**
 * Включение общих корней одного агента: переезд/слияние своего содержимого, симлинки и
 * сохранение видимости артефактов. Порядок важен: имена артефактов снимаются ДО переезда,
 * иначе после симлинка «свои» имена станут общим содержимым хранилища.
 */
function enableAgentRoots(
  dir: string, store: string, lang: string, now: number, conflicts: string[], notes: string[],
  others: readonly string[] = [],
): StoreResult {
  // До включения снимаем, какие артефактные корни ещё НЕ связаны, и их собственные предметы:
  // у уже связанного корня «свои» предметы — это содержимое хранилища (симлинк), и повторное
  // включение (достройка после сбоя) стёрло бы отметки и открыло окружению всё общее.
  const targets = ARTIFACT_ROOTS.filter((root) => rootLinkState(dir, store, root) !== 'linked');
  const own = ownArtifactItems(dir, targets);
  // Снимки принадлежат агенту, а не имени: ключ считается от каталога, поэтому основной агент
  // (`~/.pi/agent`) и окружение `<root>/agent` не делят ни `⚠`, ни пунинг.
  const mover = rootsOwn(dir, storeAgentKey(dir), store, now, lang, conflicts);
  const res = enableStoreRoots(dir, store, STORE_ROOTS, lang, mover);
  if (res.ok) {
    // Отметки ставятся по реальным переездам этого агента: предмет, который не переехал
    // (имя занято чужим), в общем каталоге не его, и снимать его у других (то есть у владельца)
    // нельзя.
    applyArtifactMarks(dir, store, own, targets, mover.conflicted, lang, notes);
    markAddedForOthers(store, movedItems(own, mover), others.filter((other) => other !== dir), lang, notes);
  }
  return res;
}

/**
 * Предметы, которые этот агент действительно принёс в общий каталог: при переезде каталога
 * целиком — все его предметы, при слиянии — только переехавшие поимённо. Занятое имя
 * (`mover.conflicted`) сюда не входит: оно осталось в снимке, а в хранилище под ним чужой файл.
 * Идентичные occupant'ы тоже не входят (`rootsOwn` фильтрует их из `moved`): содержимое было
 * в каталоге до этого агента, и снятие предмета у других связанных агентов изменило бы их
 * видимость без причины.
 */
function movedItems(
  own: Partial<Record<ArtifactRoot, string[]>>, mover: RootMover,
): Partial<Record<ArtifactRoot, string[]>> {
  const out: Partial<Record<ArtifactRoot, string[]>> = {};
  for (const root of ARTIFACT_ROOTS) {
    const ownList = own[root] ?? [];
    const moved = mover.moved.get(root);
    if (moved === 'whole') out[root] = ownList;
    else if (Array.isArray(moved)) {
      const tops = new Set(moved);
      out[root] = ownList.filter((item) => tops.has(itemTopLevel(item)));
    } else out[root] = [];
  }
  return out;
}

/** Предметы артефактных корней окружения (его собственные файлы, до переезда). */
function ownArtifactItems(dir: string, roots: readonly ArtifactRoot[]): Partial<Record<ArtifactRoot, string[]>> {
  const out: Partial<Record<ArtifactRoot, string[]>> = {};
  for (const root of roots) out[root] = artifactItems(join(dir, root), root);
  return out;
}

/**
 * Включение сохраняет видимость: общий каталог обходится целиком, поэтому каждый предмет,
 * которого у окружения раньше не было, получает `-<root>/<имя>`. Иначе окружение молча
 * получило бы все артефакты остальных агентов (у main-агента это десятки скиллов).
 * Обычные записи вне общего каталога (свой артефакт по пути) сохраняются.
 */
function applyArtifactMarks(
  dir: string, store: string, own: Partial<Record<ArtifactRoot, string[]>>, targets: readonly ArtifactRoot[],
  conflicted: Map<StoreRoot, string[]>, lang: string, notes: string[],
): void {
  const patch: Record<string, unknown> = {};
  const unset: string[] = [];
  for (const root of targets) {
    // У `agents/` состава нет: pi 1.6.1/1.7.0 не читает `<agent>/agents` и `settings.agents`
    // (RESOURCE_TYPES = extensions, skills, prompts, themes), поэтому писать ему `-`-записи —
    // рисовать управление, которого нет. Каталог делится целиком, конфликт имени виден через `⚠`.
    if (!isComposedRoot(root)) continue;
    if (rootLinkState(dir, store, root) !== 'linked') continue;
    const items = artifactItems(join(store, root), root);
    const settings = settingsListOf(dir, root);
    // «Своим» считается то, что окружение и правда видело: предмет, снятый пользовательским
    // `!glob`, остаётся снятым и после включения (иначе включение молча его открыло бы).
    const had = new Set((own[root] ?? []).filter((item) => itemEnabled(settings, root, item, dir)));
    // Занятое имя: свой предмет уехал в снимок, а в общем каталоге под этим именем лежит чужой
    // файл. Оставить его видимым означало бы молча подменить артефакт окружения.
    const taken = new Set(conflicted.get(root) ?? []);
    const selected = new Set(items.filter((item) => had.has(item) && !taken.has(itemTopLevel(item))));
    // дедуп: пользовательская `+`-запись может совпасть с той, что добавляет состав
    const entries = [...new Set([
      ...compositionOf(root, items, selected, settings),
      ...outsideEntries(settings, root, store, items),
    ])];
    if (entries.length > 0) patch[root] = entries;
    else unset.push(root);
  }
  if (Object.keys(patch).length === 0 && unset.length === 0) return;
  try {
    patchSettings(dir, patch, unset);
  } catch {
    // Корни уже связаны, а отметки не записаны: окружение увидело бы все общие артефакты.
    // Операцию это не отменяет (связь настоящая), но молчать нельзя.
    notes.push(t(lang, 'status.store-marks-failed'));
  }
}

/**
 * Предмет, который окружение принесло в общий каталог, не должен молча появиться у других
 * связанных агентов: каждому из них он тоже ставится в `-`-запись (то же правило
 * «включение сохраняет видимость»). Существующие записи другого агента сохраняются как есть —
 * к ним только дописываются недостающие снятия.
 */
function markAddedForOthers(
  store: string, added: Partial<Record<ArtifactRoot, string[]>>, others: readonly string[], lang: string, notes: string[],
): void {
  for (const other of others) {
    const patch: Record<string, unknown> = {};
    for (const root of COMPOSED_ROOTS) {
      if (rootLinkState(other, store, root) !== 'linked') continue;
      if ((added[root] ?? []).length === 0) continue;
      const entries = settingsListOf(other, root);
      for (const item of added[root] ?? []) {
        const off = disableEntry(root, item);
        if (!entries.includes(off)) entries.push(off);
      }
      patch[root] = entries;
    }
    if (Object.keys(patch).length === 0) continue;
    try {
      patchSettings(other, patch);
    } catch {
      notes.push(t(lang, 'status.store-marks-failed'));
    }
  }
}

/** Своя копия `models.json` окружения внутрь `<root>` — в корзину файлов, с откатом. */
function fileTrashOwn(root: string, envName: string, now: number, lang: string): { move: () => StoreResult; undo: () => void } {
  let entryName: string | null = null;
  return {
    move: () => {
      if (!ownRegularFile(join(root, envName))) return { ok: true }; // переносить нечего
      const r = moveFileToTrash(root, envName, 'models.json', now, lang);
      if (r.ok) entryName = trashFileName(envName, 'models.json', now);
      return r;
    },
    undo: () => { if (entryName !== null) restoreTrashFile(root, entryName, lang); },
  };
}

/** Своя копия каталога вне `<root>` (каталог main-агента) — в снимок хранилища, с откатом. */
function snapshotOwn(envDir: string, storeFile: string, now: number, lang: string): { move: () => StoreResult; undo: () => void } {
  let snapshot: string | null = null;
  return {
    move: () => {
      if (!ownRegularFile(envDir)) return { ok: true }; // архивировать нечего
      snapshot = archiveEnvModelsIntoStore(envDir, storeFile, now);
      return snapshot === null ? { ok: false, error: t(lang, 'err.models-link') } : { ok: true };
    },
    undo: () => { if (snapshot !== null) restoreFromStoreSnapshot(snapshot, envDir); },
  };
}

/** В окружении есть свой обычный `models.json` (не симлинк) — есть что убирать в корзину/снимок. */
function ownRegularFile(envDir: string): boolean {
  const st = lstatSync(join(envDir, 'models.json'), { throwIfNoEntry: false });
  return st !== undefined && st !== null && !st.isSymbolicLink();
}

function doSubmit(loop: Loop, names: string[]): void {
  const cr = loop.state().create;
  if (cr === null || cr.view !== 'submitting') return;
  const cat = loop.catalog();
  const req = buildCreateRequest(cat, cr);
  if (cr.modelsTouched) req.enabledModels = cr.modelsSel;
  const lang = loop.state().language;
  const store = { storeFile: loop.storeFile(), storeModels: cr.store, storeDir: loop.storeDir, storeRoots: cr.storeRoots };
  // Связанные корни берутся из снимка окружений, а не из флагов формы: флаги меняются
  // переключателем хранилища в этой же форме, а файлы уже переехали.
  const row = cr.mode === 'edit' ? loop.envs().find((e) => e.name === (cr.origName ?? cr.name)) : undefined;
  const rootLinks = row?.details.rootLinks;
  const linkedRoots = STORE_ROOTS.filter((r) => rootLinks?.[r] === 'linked');
  // unreadable/broken передаются отдельно: «не linked» ≠ «нет» — stat сквозь симлинк на
  // нечитаемый путь падает в EACCES, висячая ссылка отвечает «нет» на existsSync, и правка
  // стёрла бы записи состава settings.<root> (а копирование сквозь ссылку — упало).
  const unreadableRoots = STORE_ROOTS.filter((r) => rootLinks?.[r] === 'unreadable');
  const brokenRoots = STORE_ROOTS.filter((r) => rootLinks?.[r] === 'broken');
  const res = cr.mode === 'edit'
    // Основное окружение: имя каталога и ресурсы (extensions/, skills/) не трогаются,
    // settings.json правится точечно.
    ? updateEnvironmentAt(formInstallDir(loop), req, { allTools: cat.tools, allSkills: cat.skills },
      {
        rename: !cr.main, syncResources: !cr.main, ...store, linkedRoots, unreadableRoots, brokenRoots,
        // После переключения хранилища каталог моделей уже разобран (симлинк или своя копия) —
        // copying из main-агента молча перезаписал бы результат.
        modelSource: cr.main || cr.storeTouched ? undefined : loop.agentDir,
      }, lang)
    : createEnvironment(loop.root, req, loop.agentDir, lang, store);
  const message = res.ok ? res.path : res.error;
  loop.invalidate(); // создано/переименовано/обновлено окружение
  loop.setState(reducer(loop.state(), { type: 'create-result', ok: res.ok, message }, rctx(loop, names)));
}

function doDelete(loop: Loop, names: string[]): void {
  const cr = loop.state().create;
  if (cr === null || cr.view !== 'deleting') return;
  const name = cr.name;
  // Защита основного агента: строки «Удалить» в его форме нет, этот путь — оборона.
  if (cr.main) {
    loop.setState(reducer(loop.state(), { type: 'delete-result', ok: false, message: t(loop.state().language, 'err.main-no-action') }, rctx(loop, names)));
    return;
  }
  const res = moveToTrash(loop.root, name, Date.now(), loop.state().language);
  loop.invalidate(); // окружение переехало в корзину
  if (res.ok) loop.status(t(loop.state().language, 'status.env-trashed', { name }));
  loop.setState(reducer(loop.state(), { type: 'delete-result', ok: res.ok, message: res.ok ? name : res.error }, rctx(loop, names)));
  if (res.ok) {
    const n = loop.envs().length;
    const st = loop.state();
    loop.setState({ ...st, selected: Math.max(0, Math.min(st.selected, n - 1)) });
  }
}

async function doRun(loop: Loop, envs: Environment[]): Promise<void> {
  const st = loop.state();
  if (!(st.sub === 'run' && st.tab === 'envs' && st.selected < envs.length)) return;
  const res = await launchPi(loop.term, envs[st.selected]);
  loop.invalidate(); // дочерний `pi` мог поменять конфиг окружения
  loop.setState(reducer(loop.state(), { type: 'run-result', ok: res.ok }, rctx(loop, realNames(loop))));
  if (!res.ok) loop.status(t(loop.state().language, 'status.pi-launch', { err: res.message }));
}

/**
 * Вкладка «Обновление»: R перечитывает реестр (reducer уже перевёл selfCheck в
 * loading), первый вход на вкладку грузит чейнджлог пропущенных релизов.
 */
function hooksUpdate(loop: Loop, prev: PrevSnap): void {
  const st = loop.state();
  if (st.selfUpdate === null || st.updateUi === null) return;
  if (st.selfCheck === 'loading' && prev.selfCheck !== 'loading') {
    loop.runSelfUpdate();
    return;
  }
  if (prev.tab !== 'update' && st.tab === 'update' && st.updateUi.rows.length === 0) loop.loadChangelog();
}

/** Enter на строке команды: копирование через OSC 52 и снятие запроса. */
function hooksCopy(loop: Loop): void {
  const ui = loop.state().updateUi;
  if (ui === null || ui.copyRequest === null) return;
  const text = ui.copyRequest;
  loop.term.copy(text);
  loop.status(t(loop.state().language, 'status.copied'));
  loop.setState({ ...loop.state(), updateUi: { ...ui, copyRequest: null } });
}
