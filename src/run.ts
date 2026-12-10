import { existsSync, rmSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { withShutdown } from './shutdown.js';
import {
  packageConflicts, pkgIdentity, realEnvNames, storeOrphanNames, storeRegistryGaps, usesPackageStore,
  type Environment, type PackageConflict, type RegistryGap,
} from './environments.js';
import { createScanCache, type ScanCacheDeps } from './env-cache.js';
import { repairModelsLink, repairStoreRegistry, repairStoreRootLinks, rewritePackages, storeModelsFile, storeRegistryBrokenInfo, storeRegistryCorruptInfo, storeRegistryDanglingLink, storeRegistryFileState, storeRegistrySources, storeRegistryUnparsable, storeRegistryUnreadable, storeAgentKey, listOrphanSnapshots, storeRoot, storeRootExists, STORE_ROOTS, ARTIFACT_ROOTS, type ArtifactRoot, type OrphanSnapshot, type StoreRegistryBroken, type StoreRegistryCorrupt, type StoreRegistryFile, type StoreResult } from './store.js';
import { artifactItems, itemEnabled, setItemGlobal } from './artifacts.js';
import { artifactComposition, type ArtifactCompItem } from './composition.js';
import { allRootsLinked, hasBrokenRoot, hasUnreadableRoot } from './environments.js';
import { loadAppSettings, saveAppSettings } from './appsettings.js';
import { listProviders, loadCatalog, listRegistryPackages, fetchPackageCatalog, normalizePkgSource, type CatalogPkg } from './catalog.js';
import { hotkey } from './keys.js';
import { computeLayout } from './layout.js';
import { frameKey, paintFrame, type PrevFrame } from './diff.js';
import { createThrottle, type Throttle, type ThrottleDeps } from './throttle.js';
import { createTicker } from './ticker.js';
import { createStoreLock, targetsStore } from './oplock.js';
import { render } from './render.js';
import { patchSettings, readSettings, settingsListOf, readArtifactLists } from './create.js';
import { parseMcpList, readMcpServers } from './mcp.js';
import { AppState, busyProcessView, initialState, Key, reducer, type Action, type McpFormAdd, makeCtx, type ReducerCtx, type ArtifactMarks } from './state.js';
import { createTerm, Term } from './terminal.js';
import { defaultLang, localeCodes, t } from './i18n.js';
import { piUpdateAll, piUpdateOne, piRemove, piInstall, piMcpAdd, piMcpList, npmOutdated, cmdFailureText } from './pi-actions.js';
import { runCmd, type RunFn } from './cmd.js';
import { runSideEffects, type Loop, type PrevSnap } from './run-side.js';
import { changelogRows, type ChangelogEntry } from './selfupdate.js';
import type { SelfUpdate, VersionRange } from './selfupdate-net.js';
import { dedupedLog, type DebugLogFn } from './debuglog.js';

function defaultAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent');
}

/**
 * Сбой TUI: локализованная строка + stack — в stderr (терминал восстанавливает withShutdown).
 * Запись — через fd 2 синхронно: `process.stderr.write` асинхронен для пайпа, а
 * `withShutdown` выходит сразу, и сообщение об ошибке могло бы потеряться.
 */
export function reportCrash(
  err: unknown,
  lang: string,
  write: (s: string) => void = (s) => { writeSync(2, s); },
): void {
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  try {
    write(t(lang, 'crash.terminal') + '\n' + detail + '\n');
  } catch { /* сток недоступен — терминал уже восстановлен, дальше молча */ }
}

/** Окно схлопывания прогресс-репоков (загрузка каталога pi.dev). */
export const PROGRESS_THROTTLE_MS = 70;

/** Прогресс-репок: `createThrottle` с инжектируемыми часами и таймерами (тестируется без пауз). */
export function makeProgressPainter(
  repaint: () => void,
  ms: number,
  now: () => number,
  setTimer: ThrottleDeps['setTimer'],
): Throttle {
  return createThrottle(repaint, { ms, now, setTimer });
}

/**
 * Цикл приложения: чтение клавиши → reducer → побочные эффекты → отрисовка.
 * Побочные эффекты — в run-side.ts (хуки переходов, submit/delete/run),
 * команды pi/npm — в pi-actions.ts; запуск дочернего pi — в pirun.ts.
 */
export interface RunDeps {
  /** Есть ли более свежая версия pi-env; по умолчанию — не проверять (тесты идут офлайн). */
  selfCheck?: () => Promise<SelfUpdate | null>;
  /** Записи чейнджлога пропущенных релизов; по умолчанию — не загружать. */
  changelog?: (lang: string, secondary: string, range: VersionRange) => Promise<ChangelogEntry[] | null>;
  /**
   * Журнал отладки (`PI_ENV_DEBUG=1` → `<root>/.pi-env.log`); по умолчанию — ничего
   * не пишется, поэтому сквозные тесты `run()` не оставляют файлов.
   */
  debugLog?: DebugLogFn;
  /** Слой запуска внешних процессов; по умолчанию настоящий `runCmd`, тесты подставляют фейк. */
  cmd?: RunFn;
  /** Каталог main-агента; по умолчанию `PI_CODING_AGENT_DIR ?? ~/.pi/agent` — тесты задают явно. */
  agentDir?: string;
  /**
   * Подпись дерева для кэша снимка окружений; по умолчанию настоящая (`scanSignature`).
   * Тесты подставляют константу, чтобы закрепить явный `invalidate()` без опоры на mtime:
   * при постоянной подписи кэш пересканирует только инвалидация (починка ссылок сама
   * меняет подпись, и мутация «убрать invalidate» иначе выживает).
   */
  scanSignature?: ScanCacheDeps['signature'];
}

export async function run(root: string, term: Term = createTerm(), deps: RunDeps = {}): Promise<void> {
  /** Последний записанный на экран кадр (для построчного диффа); null — писать целиком. */
  let prevFrame: PrevFrame | null = null;
  const agentDir = deps.agentDir ?? defaultAgentDir();
  let catalog = loadCatalog(agentDir);
  const app = loadAppSettings(root);
  const lang0 = app.language ?? defaultLang(localeCodes());
  // Хранилище доступно всегда: по умолчанию `<root>/.store`, переезжает настройкой `storeDir`
  // или `PI_ENV_STORE`. Окружение подключается к нему сам — без переключателя «вообще».
  const storeDir = storeRoot(root, app.storeDir, process.env.PI_ENV_STORE);
  const storeFile = storeModelsFile(storeDir);
  // Список вкладки — реестр целиком, а не только разобранные пакеты: объявление без файлов
  // в <store>/npm обязано иметь строку, иначе реестр мусореет невидимо.
  let storePackages = listRegistryPackages(storeDir);
  // `<store>`: пакет объявлен окружениями общего хранилища, но не установлен в нём.
  // Это остаток отменённого или провалившегося шага в хранилище, в том числе после
  // разрешения конфликта: конфликта в снимке уже нет, и вход `S` выбора победителя
  // был бы слепым — поэтому `S` без конфликта на строке открывает приведение реестра.
  let storeGaps: RegistryGap[] = [];
  // Осиротевшие объявления реестра живут в снимке `AppState.storeOrphans` (пересчёт —
  // `readStoreOrphans`): по нему и пометки `⚠` в списке, и сводка, и строка
  // «Убрать осиротевшие пакеты (N)». Своего списка в слое отрисовки нет: два разных
  // списка разошлись бы на экране.
  // Объявления реестра `<store>/settings.json` целиком — по ним суб-экраны `resolve`/`gap`
  // показывают, что сейчас стоит в хранилище и что из него уйдёт (`doResolveConflict`
  // отбирает проигравших тем же фильтром).
  let storeRegistry: string[] = [];
  let state: AppState = {
    ...initialState(catalog, storePackages),
    // «нет файлов» у всех пакетов сразу объясняется отсутствием общего корня — об этом говорит
    // вкладка, поэтому состояние корня читается вместе со списком. Наличие самого файла реестра
    // читается там же: пустой список без него значит «хранилище не подключено», с ним — «реестр пуст»
    storeNpmRoot: storeRootExists(storeDir, 'npm'),
    ...registrySnapshot(),
    colorToggle: app.color, recheckUpdates: app.recheckUpdates, recheckMcp: app.recheckMcp, language: lang0,
  };
  let statusMsg: string | null = null;
  /** Снимок окружений и корзины: перечитывается при смене подписи дерева или после инвалидации. */
  const cache = createScanCache(root, agentDir, { signature: deps.scanSignature }, storeDir);

  /**
   * Активные внешние процессы. `cancelOp` — тот, которому принадлежит busy-экран (его снимает
   * Esc), `inflight` — все процессы цикла (их снимает выход).
   */
  const runCmdFn: RunFn = deps.cmd ?? runCmd;
  const inflight = new Set<AbortController>();
  let cancelOp: AbortController | null = null;
  /** Загрузка каталога pi.dev (не pi-процесс, но тоже снимается при выходе). */
  let catalogFetch: AbortController | null = null;

  /** Время старта последней видимой операции и число операций — для счётчика «⏳ N с». */
  let opStartedAt: number | null = null;
  let opCount = 0;

  function setOpSeconds(sec: number | null): void {
    if (state.opSeconds !== sec) state = { ...state, opSeconds: sec };
  }

  const opTicker = createTicker(() => {
    if (opStartedAt === null) {
      setOpSeconds(null);
      return false;
    }
    const sec = Math.floor((Date.now() - opStartedAt) / 1000);
    if (state.opSeconds !== sec) {
      setOpSeconds(sec);
      repaint();
    }
    return true;
  }, {
    setTimer: (ms, cb) => {
      const h = setTimeout(cb, ms);
      h.unref(); // счётчик не держит процесс
    },
  });

  // Один процесс, пишущий в общее хранилище: его корни — общие для всех окружений, два npm
  // одновременно портят манифест и дерево на весь парк агентов.
  const storeLock = createStoreLock(
    (dir) => targetsStore(dir, storeDir),
    () => { statusMsg = t(state.language, 'status.store-busy'); repaint(); },
  );

  async function startOp<T>(make: (signal: AbortSignal) => Promise<T>, kind: 'busy' | 'bg'): Promise<T> {
    const controller = new AbortController();
    inflight.add(controller);
    opCount++;
    if (kind === 'busy') {
      cancelOp = controller;
      opStartedAt = Date.now();
      setOpSeconds(0);
    }
    opTicker.start();
    try {
      return await make(controller.signal);
    } finally {
      inflight.delete(controller);
      if (kind === 'busy' && cancelOp === controller) cancelOp = null;
      opCount--;
      // Любая внешняя команда (успех, провал, отмена, таймаут) могла тронуть конфиги — снимок невалиден.
      cache.invalidate();
      if (opCount === 0) {
        opStartedAt = null;
        setOpSeconds(null);
      }
    }
  }

  function cancelBusy(): void {
    cancelOp?.abort();
  }

  function cancelAll(): void {
    for (const c of inflight) c.abort();
  }
  /**
   * Журнал отладки: строки о сбоях, которые иначе исчезают в `catch {}`. Дедуп обязателен —
   * `load()` (а значит и `scan()`) вызывается дважды на каждое нажатие клавиши.
   */
  const log: DebugLogFn = dedupedLog(deps.debugLog ?? (() => {}));
  const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
  // Разрывы читаются по снимку и журналу,
  // поэтому после создания кэша и журнала.
  const reg0 = registrySnapshot();
  storeGaps = readStoreGaps(reg0);
  state = { ...state, storeGaps, storeRegistry, storeOrphans: readStoreOrphans(), orphanSnapshots: readOrphanSnapshots(), artifactComp: readArtifactComp(), ...reg0 };

  function load(): { envs: Environment[]; status: string | null } {
    const scanned = cache.get().envs;
    if (scanned === null) {
      log('scan', `корень ${root} не существует или не читается`);
      return { envs: [], status: t(state.language, 'status.not-found', { root }) };
    }
    for (const e of scanned) {
      const d = e.details;
      if (d.settingsError) log('env', `${e.name}: settings.json — ${d.settingsError}`);
      if (d.mcpError) log('env', `${e.name}: mcp.json — ${d.mcpError}`);
      if (d.mcpSkipped.length > 0) log('env', `${e.name}: mcp.json — не разобраны записи: ${d.mcpSkipped.join(', ')}`);
    }
    return { envs: scanned, status: null };
  }

  function twoColumns(): boolean {
    return computeLayout({ width: term.width(), height: term.height() }).twoColumns;
  }

  /**
   * Строки списка окружений в порядке экрана (основная запись включена) — это пространство
   * индексов курсора: `renderEnvList` нумерует по нему и «Создать», и «Корзина».
   */
  function envRows(envs: Environment[] = load().envs): string[] {
    return envs.map((e) => e.name);
  }

  /** Имена обычных окружений (без основной записи) — проверка уникальности имён. */
  function realNames(envs: Environment[] = load().envs): string[] {
    return realEnvNames(envs);
  }

  /** Имена записей корзины (`dirName` из `.trash`). */
  function trashNames(): string[] {
    return cache.get().trash.map((e) => e.dirName);
  }

  /**
   * Контекст reducer: строки списка, корзина и имена для уникальности — по умолчанию свежие.
   * Именованные поля, а не три позиционных `string[]`: переставленные местами список строк и
   * список имён компилируются и воспроизводят ровно этот дефект.
   */
  function rctx(over: {
    rows?: string[]; tnames?: string[]; names?: string[]; conflicts?: PackageConflict[]; gaps?: RegistryGap[];
  } = {}): ReducerCtx {
    return makeCtx(
      over.rows ?? envRows(), twoColumns(), over.tnames ?? trashNames(), over.names ?? realNames(),
      over.conflicts ?? packageConflicts(load().envs), over.gaps ?? storeGaps,
    );
  }

  /**
   * Разрывы реестра (окружения согласны, а в хранилище этого объявления нет).
   * `storeRegistrySources` отдаёт `string[]` (пусто — когда файла нет или в нём нет
   * `packages`): отдельного состояния «реестра нет» здесь нет и ветки `null` быть не должно.
   * Когда же реестр НЕ ЧИТАЕТСЯ (`broken`: висячая ссылка, каталог вместо файла) или его
   * содержимое НЕ РАЗБОРАНО (`corrupt`), пустой список — не «реестр пуст», а «мы не знаем»:
   * разрыв утверждает, что в хранилище объявления нет, чего по неразобранному реестру утверждать
   * нельзя. Вход `S` на таких разрывах обещал бы приведение, а `pi install` в `<store>` по
   * оборванной ссылке пишет только когда каталог цели на месте (проверено на pi 1.7.0: иначе
   * код 0, «Installed» и ноль файлов), а по битому файлу pi вообще выходит кодом 0 с
   * «Installed», ничего не перезаписав (проверено на pi 1.8.0) — то есть операция рапортовала
   * бы «Реестр приведён», оставив тот же битый файл. Поэтому разрывов ноль.
   */
  function readStoreGaps(reg: { storeRegistryFile: StoreRegistryFile; storeRegistryCorrupt: StoreRegistryCorrupt | null }): RegistryGap[] {
    if (reg.storeRegistryFile === 'broken' || reg.storeRegistryCorrupt !== null) {
      storeRegistry = [];
      return [];
    }
    const registry = storeRegistrySources(storeDir);
    storeRegistry = registry;
    return storeRegistryGaps(load().envs, registry);
  }

  /** Осиротевшие объявления реестра по свежему снимку окружений (список уже перечитан). */
  function readStoreOrphans(envs: Environment[] = load().envs): string[] {
    return storeOrphanNames(envs, storePackages.map((p) => p.source));
  }

  /**
   * Состав общих артефактных корней по свежему снимку окружений (подрез 2b′). Один снимок
   * на все слои — принцип осиротевших: своё вычисление в слое отрисовки дало бы второй
   * список, расходящийся со счётчиком строки вкладки и подтверждением глобальной отметки.
   */
  function readArtifactComp(envs: Environment[] = load().envs): ArtifactCompItem[] {
    return artifactComposition(envs, storeDir);
  }

  /**
   * Снимки-сироты по свежему снимку окружений: ключи владельцев считаются от ТЕКУЩИХ путей
   * каталогов (окружения + main-агент), плюс каталожные записи корзины — окружение
   * восстановимо, и его снимок может быть единственной копией предмета, не переехавшего
   * в общий каталог (граница `minAt` в `pruneAgentSnapshots`, ревью `cf066cf`, находка 1).
   * Ключ записи корзины считается от исходного пути, восстановленного из имени — та же
   * конвенция, что у `pruneTrashSnapshots`. Файловые записи корзины снимков не порождают.
   */
  function readOrphanSnapshots(envs: Environment[] = load().envs): OrphanSnapshot[] {
    const keys = new Set<string>();
    for (const e of envs) keys.add(storeAgentKey(e.path));
    keys.add(storeAgentKey(agentDir));
    for (const entry of cache.get().trash) {
      if (entry.kind === 'dir') keys.add(storeAgentKey(join(root, entry.name)));
    }
    return listOrphanSnapshots(storeDir, [...keys]);
  }

  /**
   * Факт о файле реестра одним блоком: состояние и (когда оно `broken`) цель ссылки с ответом,
   * сможет ли установка восстановить файл, (когда оно `present`) битое содержимое — путь и причину.
   * Поля читаются вместе и обязаны приходить в кадр вместе: подсказка «＋ Установить» без второго
   * поля обещала бы то, что pi не делает, а «реестр пуст» без третьего назвало бы неразобранный
   * файл пустым.
   */
  function registrySnapshot(): {
    storeRegistryFile: StoreRegistryFile; storeRegistryBroken: StoreRegistryBroken | null;
    storeRegistryCorrupt: StoreRegistryCorrupt | null;
  } {
    const fileState = storeRegistryFileState(storeDir);
    return {
      storeRegistryFile: fileState,
      storeRegistryBroken: fileState === 'broken' ? storeRegistryBrokenInfo(storeDir) : null,
      storeRegistryCorrupt: fileState === 'present' ? storeRegistryCorruptInfo(storeDir) : null,
    };
  }

  /**
   * Перечитывает каталог main-агента (формы, MCP) и реестр общего хранилища
   * (вкладка «Расширения»); при ошибке соответствующий список остаётся старый.
   */
  function reloadCatalog(): void {
    try {
      catalog = loadCatalog(agentDir);
    } catch (err) {
      log('catalog', `${agentDir}: ${errText(err)}`);
      /* каталог не перечитан — остаётся старый */
    }
    try {
      storePackages = listRegistryPackages(storeDir);
    } catch (err) {
      log('catalog', `${storeDir}: ${errText(err)}`);
    }
    const reg = registrySnapshot();
    storeGaps = readStoreGaps(reg);
    state = {
      ...state, catalog, storePackages, storeGaps, storeRegistry, storeOrphans: readStoreOrphans(),
      orphanSnapshots: readOrphanSnapshots(), artifactComp: readArtifactComp(),
      storeNpmRoot: storeRootExists(storeDir, 'npm'),
      ...reg,
    };
  }

  /** Общий финал pi-команды: результат в reducer, перечитка каталога, отрисовка. */
  function afterPiCommand(r: { ok: boolean }, action: Action, targetDir: string, scope: 'main' | 'create'): void {
    state = reducer(state, action, rctx());
    if (r.ok) {
      reloadCatalog();
      void checkUpdates(targetDir, scope);
    }
    repaint();
  }

  /**
   * npm outdated по npm-каталогу заданной папки агента (main-агент или окружение)
   * → карта имени → latest. Scope: 'main' — верхний уровень (вкладка «Расширения»),
   * 'create' — состояние формы создания. Каталога нет — карта пуста (обновлять нечего).
   */
  async function checkUpdates(targetDir: string, scope: 'main' | 'create'): Promise<void> {
    const npmDir = join(targetDir, 'npm');
    const setChecking = (): void => {
      if (scope === 'create') {
        if (state.create !== null) state = { ...state, create: { ...state.create, check: 'checking' } };
      } else {
        state = { ...state, pkgCheck: 'checking' };
      }
    };
    const finish = (ok: boolean, latest: Record<string, string>): void => {
      state = reducer(state, { type: 'updates-result', ok, latest, scope }, rctx());
      repaint();
    };
    if (!existsSync(npmDir)) {
      finish(true, {});
      return;
    }
    setChecking();
    const r = await startOp((signal) => npmOutdated(npmDir, signal, runCmdFn), 'bg');
    finish(r.ok, r.latest);
  }

  async function doUpdateAll(targetDir: string, scope: 'main' | 'create'): Promise<void> {
    const got = await storeLock.attempt(targetDir, () => startOp((signal) => piUpdateAll(targetDir, signal, runCmdFn), 'busy'));
    if (!got.ran) return;
    const r = got.value;
    if (r.ok) statusMsg = t(state.language, 'status.ext-updated');
    afterPiCommand(r, { type: 'update-result', ok: r.ok, message: r.ok ? t(state.language, 'status.ext-updated') : cmdFailureText(r, state.language, 'status.update-error', null) }, targetDir, scope);
  }

  async function doRemove(dir: string, source: string): Promise<void> {
    const got = await storeLock.attempt(dir, () => startOp((signal) => piRemove(dir, source, signal, runCmdFn), 'busy'));
    if (!got.ran) return;
    const r = got.value;
    if (r.ok) statusMsg = t(state.language, 'status.ext-removed', { name: source });
    afterPiCommand(r, { type: 'remove-result', ok: r.ok, message: r.ok ? source : cmdFailureText(r, state.language, 'status.remove-error', source) }, dir, 'main');
  }

  async function doUpdateOne(dir: string, source: string): Promise<void> {
    const got = await storeLock.attempt(dir, () => startOp((signal) => piUpdateOne(dir, source, signal, runCmdFn), 'busy'));
    if (!got.ran) return;
    const r = got.value;
    if (r.ok) statusMsg = t(state.language, 'status.updated', { name: source });
    afterPiCommand(r, { type: 'update-result', ok: r.ok, message: r.ok ? source : cmdFailureText(r, state.language, 'status.update-error', source) }, dir, 'main');
  }

  /**
   * Доноска реестра хранилища: `pi install` по очереди (параллельные установки спорили бы
   * за `package.json` хранилища). Провал одной — остаток не ставится, в статусе команда.
   */
  async function doStoreInstallSources(sources: string[]): Promise<void> {
    for (const source of sources) {
      const got = await storeLock.attempt(storeDir, () => startOp((signal) => piInstall(storeDir, source, signal, runCmdFn), 'busy'));
      if (!got.ran) return;
      const r = got.value;
      if (!r.ok) {
        statusMsg = t(state.language, 'status.store-partial-install', { name: source });
        break;
      }
    }
    reloadCatalog();
    void checkUpdates(storeDir, 'main');
    repaint();
  }

  /**
   * Чистка осиротевших объявлений реестра одним действием: `pi remove` по очереди (одна
   * команда в общее хранилище — замок `src/oplock.ts`, параллельные спорили бы за манифест).
   * Провал или отмена одного останавливает очередь: остаток остаётся осиротевшим, то есть
   * видимым (`⚠`, строка с новым N), поэтому повтор операции идемпотентен — ровно как у
   * докадки реестра (`doStoreInstallSources`).
   */
  async function doRemoveOrphans(sources: string[]): Promise<void> {
    const lang = state.language;
    // Файл, который pi не разберёт (trailing commas, битый JSON): терпимый парсер видит
    // объявления, а pi считает файл пустым — `pi remove` отвечает «No matching package found»
    // и выходит кодом 1 (честный провал, но в статус очереди попал бы stack из stderr pi).
    // Команды не запускаем, причину говорим: осиротевшие остаются видимыми (`⚠`, строка
    // с новым N), повтор операции идемпотентен после починки файла (тот же класс, что guard
    // докачки нечитаемого реестра).
    if (storeRegistryUnparsable(storeDir)) {
      statusMsg = t(lang, 'status.orphans-partial', { done: 0, n: sources.length }) + ': ' + t(lang, 'err.store-registry-unparsable');
      state = reducer(state, { type: 'remove-result', ok: false, message: statusMsg }, rctx());
      repaint();
      return;
    }
    let done = 0;
    let failed: string | null = null;
    let reason = '';
    for (const source of sources) {
      if (state.ext !== null) state = { ...state, ext: { ...state.ext, removing: source } };
      repaint();
      const got = await storeLock.attempt(storeDir, () => startOp((signal) => piRemove(storeDir, source, signal, runCmdFn), 'busy'));
      if (!got.ran) break; // хранилище занято — в статусе уже «store-busy», очередь не лезет
      const r = got.value;
      if (!r.ok) {
        failed = source;
        reason = cmdFailureText(r, lang, 'status.remove-error', source);
        break;
      }
      done++;
    }
    // Каталог перечитывается всегда: снятые объявления обязаны исчезнуть из списка, даже
    // когда очередь остановилась на середине.
    reloadCatalog();
    if (failed !== null) statusMsg = t(lang, 'status.orphans-partial', { done, n: sources.length }) + ': ' + reason;
    else if (done > 0) statusMsg = t(lang, 'status.orphans-removed', { n: done });
    state = reducer(state, { type: 'remove-result', ok: failed === null, message: statusMsg ?? '' }, rctx());
    void checkUpdates(storeDir, 'main');
    repaint();
  }

  /**
   * Чистка снимков-сирот одним действием: последовательное удаление копий корней под замком
   * хранилища (снимки — копии корней внутри `<store>`, и параллельная запись в хранилище —
   * `pi install`/`update` — сериализуется тем же замком). Провал одного останавливает очередь:
   * остаток остаётся видимым (строка с новым N), поэтому повтор операции идемпотентен — ровно
   * как у чистки осиротевших пакетов (`doRemoveOrphans`). Это НЕ дочерний процесс, а
   * синхронная файловая операция: счётчика «⏳ N с» и подсказки «Esc — прервать» нет
   * (конвенция store-op), `removing-snapshots` в `PROCESS_VIEWS` не входит.
   */
  async function doRemoveSnapshots(names: string[]): Promise<void> {
    const lang = state.language;
    let done = 0;
    let failed: string | null = null;
    let reason = '';
    const got = await storeLock.attempt(storeDir, async () => {
      for (const name of names) {
        if (state.ext !== null) state = { ...state, ext: { ...state.ext, removing: name } };
        repaint();
        try {
          rmSync(join(storeDir, name), { recursive: true, force: true });
          done++;
        } catch (err) {
          failed = name;
          reason = errText(err);
          break;
        }
      }
      return true;
    });
    if (!got.ran) return; // хранилище занято — в статусе уже «store-busy», очередь не лезет
    cache.invalidate();
    // Снимок пересчитывается сразу: строка и сводка не имеют права обещать работу,
    // которой уже нет (следующее нажатие клавиши пересчитывает его и без этого).
    state = { ...state, orphanSnapshots: readOrphanSnapshots() };
    if (failed !== null) statusMsg = t(lang, 'status.snapshots-partial', { done, n: names.length }) + ': ' + reason;
    else if (done > 0) statusMsg = t(lang, 'status.snapshots-removed', { n: done });
    state = reducer(state, { type: 'remove-result', ok: failed === null, message: statusMsg ?? '' }, rctx());
    repaint();
  }

  /**
   * Запись состава общего корня во все связанные окружения разом (глобальная отметка,
   * подрез 2b′): `setItemGlobal` — записи `-`/`+` в `settings.<root>`. Это синхронная
   * файловая операция (не дочерний процесс: подсказки «прервать» нет, `Esc` экран не
   * снимает — конвенция store-op), поэтому экран `composing` не успевает отрисоваться.
   * Окружения в object-форме пропускаются: pi мигрирует её сам при загрузке, перезапись
   * списком потеряла бы миграцию. Провал останавливает очередь: остаток остаётся в старом
   * состоянии (видимым в снимке состава), повтор операции идемпотентен.
   */
  function doComposeArtifacts(root: ArtifactRoot, item: string, on: boolean): void {
    const lang = state.language;
    const targets = load().envs.filter((e) => e.details.rootLinks[root] === 'linked');
    let done = 0;
    let skipped = 0;
    let failed: string | null = null;
    let reason = '';
    for (const e of targets) {
      const lists = readArtifactLists(e.path);
      if (lists[root].form === 'object') { skipped++; continue; }
      const entries = lists[root].entries;
      const next = setItemGlobal(entries, root, item, on);
      // Записи не изменились — окружение уже в целевом состоянии (состав не переписываем).
      if (next.length === entries.length && next.every((v, i) => v === entries[i])) continue;
      try {
        patchSettings(e.path, next.length > 0 ? { [root]: next } : {}, next.length > 0 ? [] : [root]);
        done++;
      } catch (err) {
        failed = e.name;
        reason = errText(err);
        break;
      }
    }
    cache.invalidate();
    // Снимок пересчитывается сразу: строка вкладки и суб-экран не имеют права обещать
    // работу, которой уже нет (следующее нажатие пересчитала бы его и без этого).
    state = { ...state, artifactComp: readArtifactComp() };
    if (failed !== null) {
      statusMsg = t(lang, 'status.comp-partial', { done, v: reason }) + (skipped > 0 ? ' · ' + t(lang, 'status.comp-skipped', { n: skipped }) : '');
    } else {
      statusMsg = t(lang, 'status.comp-applied', { n: done }) + (skipped > 0 ? ' · ' + t(lang, 'status.comp-skipped', { n: skipped }) : '');
    }
    state = reducer(state, { type: 'compose-result', ok: failed === null, message: statusMsg }, rctx());
  }

  async function doInstall(installDir: string, source: string, envName: string | null): Promise<void> {
    const lang = state.language;
    // Установка в хранилище: реестр, который pi не прочтёт (права), не разберёт
    // (содержимое — trailing commas, битый JSON) или по которому pi не запишет (путь
    // повреждён: висячая ссылка в отсутствующий каталог цели, каталог на пути, ссылка на
    // каталог), даёт `pi install` коду 0 «Installed» и файл НЕ перезаписывает (ложный
    // успех, эмпирика pi 1.7.0/1.8.0): объявление не записано в реестр. Команды не
    // запускаем, причину говорим: объявление остаётся видимым (строка «нет файлов»/каталог),
    // повтор операции идемпотентен после починки файла или восстановления доступа
    // (тот же класс, что guard докачки реестра). Граница: `broken` с installRepairs true
    // (родитель цели существует И записываем — запись по ссылке выйдет; 0555-родитель в
    // installRepairs не проходит) проходит, guard не отказывает битым реестром как таковым. Установка в каталог окружения реестр хранилища не
    // трогает — guard не тот.
    if (installDir === storeDir) {
      const pathBroken = storeRegistryFileState(installDir) === 'broken' && !storeRegistryBrokenInfo(installDir).installRepairs;
      const reason = storeRegistryUnreadable(installDir)
        ? t(lang, 'err.store-registry-unreadable')
        : storeRegistryUnparsable(installDir) ? t(lang, 'err.store-registry-unparsable')
        : pathBroken ? t(lang, 'err.store-registry-path-broken')
        : null;
      if (reason !== null) {
        statusMsg = t(lang, 'status.install-refused', { name: source, reason });
        state = reducer(state, { type: 'install-result', ok: false, message: statusMsg }, rctx());
        repaint();
        return;
      }
    }
    const got = await storeLock.attempt(installDir, () => startOp((signal) => piInstall(installDir, source, signal, runCmdFn), 'busy'));
    if (!got.ran) return;
    const r = got.value;
    if (r.ok) statusMsg = t(state.language, 'status.installed', { name: source });
    let sources: string[] | undefined;
    if (r.ok) {
      if (envName !== null) {
        const settings = readSettings(join(root, envName)) ?? {};
        sources = (settings.packages ?? []).map((s) => normalizePkgSource(s, catalog.packages));
      } else {
        reloadCatalog();
        void checkUpdates(storeDir, 'main');
      }
    }
    state = reducer(state, { type: 'install-result', ok: r.ok, message: r.ok ? source : cmdFailureText(r, state.language, 'status.install-error', source), sources }, rctx());
    repaint();
  }

  /**
   * Разрешение конфликта источников пакета (один выбор — «победитель»):
   * (а) `settings.packages` каждого окружения, объявившего это имя (основной агент — тоже,
   *     его каталог лежит вне `<root>`), переписывается точечно; (б) хранилище приводится
   *     к тому же источнику: `pi remove` проигравшего (только если он в реестре) и
   *     `pi install` победителя — последовательно, под замком хранилища.
   *
   * Порядок выбран так, чтобы отмена в хранилище не оставляла невидимого поломанного
   * состояния: объявления уже единые, а реестр на проигравшем — это `missingPackages` у
   * окружений и «осиротевший» пакет на вкладке, то есть видимые ⚠, которые лечатся
   * повторной операцией. Реестр правят сами `pi remove`/`pi install` — своего писателя нет.
   */
  async function doResolveConflict(name: string, winner: string, mode: 'conflict' | 'store' = 'conflict'): Promise<void> {
    const lang = state.language;
    const okText = (envCount: number): string => (mode === 'conflict'
      ? t(lang, 'status.conflict-resolved', { name, winner, envs: envCount })
      : t(lang, 'status.registry-repaired', { name, winner }));
    const failText = (v: string): string => (mode === 'conflict'
      ? t(lang, 'status.conflict-error', { name, v })
      : t(lang, 'status.registry-repair-error', { name, v }));
    const finish = (ok: boolean, message: string): void => {
      statusMsg = message;
      state = reducer(state, { type: 'resolve-result', ok, message }, rctx());
      repaint();
    };
    if (winner === '') {
      finish(false, failText(t(lang, 'err.conflict-no-source')));
      return;
    }
    // Нечитаемый реестр: содержимое неизвестно — `storeRegistrySources` отдаёт [] без признака
    // ошибки, и шаг хранилища слеп (losers не с чем сравнить, needInstall всегда true), а pi
    // на недоступном пути завершается кодом 0 с «Installed» и ничего не пишет: рапорт
    // «конфликт разрешён» был бы ложным, хранилище — неприведённым. Объявления не переписываем:
    // конфликт остаётся видимым (⚠ и вход S на месте), после восстановления доступа операция
    // повторяема — полуперевисанные объявления лишили бы вход S группы и оставили бы
    // невидимый след до починки прав.
    if (storeRegistryUnreadable(storeDir)) {
      finish(false, failText(t(lang, 'err.store-registry-unreadable')));
      return;
    }
    // Файл, который pi не разберёт (trailing commas, битый JSON — терпимый парсер видит
    // объявления, а pi считает файл пустым): `pi install` выходит кодом 0 «Installed» и
    // ничего не пишет (ложный успех, эмпирика pi 1.8.0), `pi remove` — код 1 «No matching
    // package» (честный провал, но в статус попал бы stack из stderr pi). Команды не
    // запускаем, причину говорим. Объявления не переписываем: конфликт остаётся видимым
    // (⚠ и вход S на месте), после починки файла операция повторяема.
    if (storeRegistryUnparsable(storeDir)) {
      finish(false, failText(t(lang, 'err.store-registry-unparsable')));
      return;
    }
    const envs = load().envs;
    const group = envs.filter((e) => e.details.packages.some((s) => pkgIdentity(s) === name));
    try {
      for (const e of group) {
        const next = rewritePackages(e.details.packages, name, winner);
        if (sameSources(next, e.details.packages)) continue;
        patchSettings(e.path, { packages: next });
      }
    } catch (err) {
      log('store', `конфликт «${name}»: settings.json — ${errText(err)}`);
      finish(false, failText(errText(err)));
      return;
    }
    cache.invalidate(); // settings.json окружений группы переписаны

    const registry = storeRegistrySources(storeDir);
    const losers = registry.filter((s) => pkgIdentity(s) === name && s !== winner);
    const needInstall = !registry.includes(winner);
    const got = await storeLock.attempt(storeDir, async (): Promise<string | null> => {
      for (const loser of losers) {
        const r = await startOp((signal) => piRemove(storeDir, loser, signal, runCmdFn), 'busy');
        if (!r.ok) return cmdFailureText(r, lang, 'status.remove-error', loser);
      }
      if (!needInstall) return null;
      const r = await startOp((signal) => piInstall(storeDir, winner, signal, runCmdFn), 'busy');
      return r.ok ? null : cmdFailureText(r, lang, 'status.install-error', winner);
    });
    if (!got.ran) {
      // Замок занят: причину уже сказал `onRefuse` (status.store-busy) — экран закрываем.
      state = reducer(state, { type: 'resolve-result', ok: false, message: '' }, rctx());
      repaint();
      return;
    }
    reloadCatalog();
    void checkUpdates(storeDir, 'main');
    const failed = got.value;
    finish(failed === null, failed === null ? okText(group.length) : failText(failed));
  }

  function sameSources(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((s, i) => s === b[i]);
  }

  function sameSnapshots(a: OrphanSnapshot[], b: OrphanSnapshot[]): boolean {
    return a.length === b.length && a.every((s, i) => s.name === b[i].name && s.at === b[i].at);
  }

  /** Сравнение снимков состава: порядок детерминирован (корни, предметы, окружения). */
  function sameComp(a: ArtifactCompItem[], b: ArtifactCompItem[]): boolean {
    return a.length === b.length && a.every((it, i) => {
      const o = b[i];
      return o !== undefined && it.root === o.root && it.item === o.item
        && sameSources(it.visible, o.visible) && sameSources(it.objectForm, o.objectForm)
        && sameSources(it.opaque, o.opaque)
        && it.manageable === o.manageable && it.disabled.length === o.disabled.length
        && it.disabled.every((d, j) => o.disabled[j] !== undefined && d.env === o.disabled[j].env && sameSources(d.via, o.disabled[j].via));
    });
  }

  /**
   * pi mcp list --json: живой статус серверов каталога dir.
   * Успех — по содержимому stdout: код 1 — норма при неподключённых серверах.
   */
  async function doMcpCheck(dir: string, scope: 'main' | 'create'): Promise<void> {
    const r = await startOp((signal) => piMcpList(dir, signal, runCmdFn), 'bg');
    const report = parseMcpList(r.stdout);
    state = reducer(state, { type: 'mcp-live-result', ok: r.ok, message: r.stderr.trim(), scope, report }, rctx());
    repaint();
  }

  async function doMcpAdd(dir: string, form: McpFormAdd, scope: 'main' | 'create'): Promise<void> {
    const r = await startOp((signal) => piMcpAdd(dir, form, signal, runCmdFn), 'busy');
    const msg = r.ok ? t(state.language, 'status.mcp-added', { name: form.name }) : cmdFailureText(r, state.language, 'status.mcp-add-error', form.name);
    statusMsg = msg;
    state = reducer(state, { type: 'mcp-result', ok: r.ok, message: msg, scope, list: scope === 'create' ? readMcpServers(dir) : undefined }, rctx());
    if (r.ok && scope === 'main') reloadCatalog();
    repaint();
  }

  /** Идентификатор последней загрузки каталога: устаревшая не трогает UI. */
  let catalogLoadId = 0;

  /**
   * Скачивает каталог пакетов pi.dev в открытый пикер (вкладка или форма).
   * Прогресс по страницам — в state.catalogProgress, UI остаётся отзывчивым.
   */
  async function loadPackageCatalog(): Promise<void> {
    const id = ++catalogLoadId;
    // Новая загрузка снимает предыдущую: оборванный пикер не должен докачивать страницы.
    catalogFetch?.abort();
    const fetch1 = new AbortController();
    catalogFetch = fetch1;
    inflight.add(fetch1);
    const paintProgress = makeProgressPainter(repaint, PROGRESS_THROTTLE_MS, () => Date.now(), (ms, cb) => {
      const h = setTimeout(cb, ms);
      h.unref(); // прогресс-таймер не держит процесс
      return () => clearTimeout(h);
    });
    let pkgs: CatalogPkg[] | null;
    try {
      pkgs = await fetchPackageCatalog(undefined, (loaded, total) => {
        if (id !== catalogLoadId) return;
        state = { ...state, catalogProgress: { loaded, total } };
        paintProgress.call();
      }, fetch1.signal);
    } catch (err) {
      if (!fetch1.signal.aborted) log('catalog', `pi.dev/packages: ${errText(err)}`);
      pkgs = null;
    } finally {
      inflight.delete(fetch1);
      if (catalogFetch === fetch1) catalogFetch = null;
    }
    if (id !== catalogLoadId) { paintProgress.cancel(); return; }
    state = { ...state, catalogProgress: null };
    if (state.ext !== null && state.ext.view === 'catalog' && state.ext.catalogStatus === 'loading') {
      state = { ...state, ext: { ...state.ext, catalog: pkgs ?? [], catalogStatus: pkgs === null ? 'error' : 'ready' } };
    } else if (state.create !== null && state.create.view === 'install' && state.create.installStatus === 'loading') {
      state = { ...state, create: { ...state.create, installCatalog: pkgs ?? [], installStatus: pkgs === null ? 'error' : 'ready' } };
    }
    paintProgress.cancel();
    repaint();
  }

  const selfCheckFn = deps.selfCheck ?? (async (): Promise<SelfUpdate | null> => null);
  const changelogFn = deps.changelog ?? (async (): Promise<ChangelogEntry[] | null> => null);
  let selfCheckId = 0;
  let changelogLoadId = 0;

  /** Номер последней доступной версии (один раз на запуск + по R на вкладке «Обновление»). */
  async function runSelfUpdate(): Promise<void> {
    const id = ++selfCheckId;
    let info: SelfUpdate | null;
    try {
      info = await selfCheckFn();
    } catch (err) {
      log('self-update', errText(err));
      info = null;
    }
    if (id !== selfCheckId) return;
    state = reducer(state, { type: 'self-update-result', info }, rctx());
    if (info !== null) statusMsg = t(state.language, 'status.update-available', { latest: info.latest });
    repaint();
    if (info !== null && state.tab === 'update' && state.updateUi !== null) await loadChangelog();
  }

  /** Записи чейнджлога пропущенных релизов для вкладки «Обновление». */
  async function loadChangelog(): Promise<void> {
    const info = state.selfUpdate;
    if (info === null || state.updateUi === null) return;
    const id = ++changelogLoadId;
    state = { ...state, updateUi: { ...state.updateUi, check: 'loading' } };
    repaint();
    const lang = state.language;
    let entries: ChangelogEntry[] | null;
    try {
      entries = await changelogFn(lang, lang === 'ru' ? 'en' : 'ru', { installed: info.installed, latest: info.latest });
    } catch (err) {
      log('changelog', errText(err));
      entries = null;
    }
    if (id !== changelogLoadId) return;
    state = reducer(state, { type: 'changelog-result', ok: entries !== null, rows: changelogRows(entries ?? []) }, rctx());
    if (entries === null) statusMsg = t(state.language, 'status.changelog-error');
    repaint();
  }

  const loop: Loop = {
    root, agentDir, storeDir, term,
    state: () => state,
    setState: (next) => { state = next; },
    catalog: () => catalog,
    status: (msg) => { statusMsg = msg; },
    twoColumns,
    envs: () => load().envs,
    repaint: () => repaint(),
    reloadCatalog: () => reloadCatalog(),
    checkUpdates: (dir, scope) => { void checkUpdates(dir, scope); },
    loadPackageCatalog: () => { void loadPackageCatalog(); },
    doRemove: (dir, source) => { void doRemove(dir, source); },
    doUpdateAll: (dir, scope) => { void doUpdateAll(dir, scope); },
    doUpdateOne: (dir, source) => { void doUpdateOne(dir, source); },
    doInstall: (dir, source, envName) => { void doInstall(dir, source, envName); },
    doResolveConflict: (name, winner, mode) => { void doResolveConflict(name, winner, mode); },
    storeInstallSources: (sources) => { void doStoreInstallSources(sources); },
    doRemoveOrphans: (sources) => { void doRemoveOrphans(sources); },
    doRemoveSnapshots: (names) => { void doRemoveSnapshots(names); },
    doComposeArtifacts: (root, item, on) => { doComposeArtifacts(root, item, on); },
    doMcpAdd: (dir, form, scope) => { void doMcpAdd(dir, form, scope); },
    doMcpCheck: (dir, scope) => { void doMcpCheck(dir, scope); },
    cancelBusy: () => cancelBusy(),
    invalidate: () => cache.invalidate(),
    storeFile: () => storeFile,
    trashNames: () => trashNames(),
    runSelfUpdate: () => { void runSelfUpdate(); },
    loadChangelog: () => { void loadChangelog(); },
  };

  function applyKey(key: Key): { envs: Environment[]; prev: PrevSnap } {
    statusMsg = null;
    const prevColor = state.colorToggle;
    const prevRecheck = state.recheckUpdates;
    const prevRecheckMcp = state.recheckMcp;
    const prevLang = state.language;
    const { envs } = load();
    // Осиротевшие пересчитываются на каждое действие, а не только после pi-команд: окружение
    // могло уехать в корзину или снять отметку пакетов — его пакеты осиротели без внешней
    // команды. Строка чистки, сводка и пометки `⚠` обязаны видеть одно и то же значение.
    const orphans = readStoreOrphans(envs);
    if (!sameSources(state.storeOrphans, orphans)) state = { ...state, storeOrphans: orphans };
    // Снимки-сироты пересчитываются по тому же принципу: ключи владельцев зависят от ТЕКУЩИХ
    // путей, и сноска/перенос каталога вне TUI делает снимок сиротой без внешней команды.
    const snaps = readOrphanSnapshots(envs);
    if (!sameSnapshots(state.orphanSnapshots, snaps)) state = { ...state, orphanSnapshots: snaps };
    // Состав общих корней пересчитывается по тому же принципу: предметы общего каталога и
    // записи окружений могут измениться вне TUI (правка settings.json руками, перенос
    // предмета). Строка вкладки, суб-экран и подтверждение обязаны видеть одно и то же.
    const comp = readArtifactComp(envs);
    if (!sameComp(state.artifactComp, comp)) state = { ...state, artifactComp: comp };
    const rows = envRows(envs);
    const names = realNames(envs);
    const tnames = trashNames();
    const prev: PrevSnap = { cancelRequested: false, view: state.create?.view ?? null, ext: state.ext, mcp: state.mcp, tab: state.tab, mcpCheck: state.mcpCheck, createMcpCheck: state.create?.mcpCheck ?? 'idle', selfCheck: state.selfCheck };
    const row = envs[state.selected];
    if (hotkey(key, 'c') && state.tab === 'envs' && state.sub === null && state.trash === null && state.clone === null && row !== undefined) {
      // `C` на основной строке — форма создания из основного: дерево агентского каталога
      // (sessions/, install/releases, tmp/) не копируется.
      state = row.main === true
        ? reducer(state, { type: 'create-open', fromMain: true }, rctx({ rows, tnames, names }))
        : reducer(state, { type: 'clone-start', name: row.name, path: row.path }, rctx({ rows, tnames, names }));
    } else if (hotkey(key, 'e') && state.tab === 'envs' && state.sub === null && state.trash === null && state.clone === null && row !== undefined) {
      const settings = readSettings(row.path) ?? {};
      state = reducer(state, {
        type: 'edit-start', name: row.name, path: row.path, main: row.main === true, settings,
        mcp: readMcpServers(row.path),
        store: row.details.modelsLink === 'linked',
        // Частичная связь (связаны не все корни) — намерение «включить», иначе диалог
        // строки «Хранилище» выключал бы то, что пользователь собирался достроить.
        storeRoots: allRootsLinked(row.details),
        storeBroken: row.details.modelsLink === 'broken' || hasBrokenRoot(row.details),
        // Связь цела, но путь хранилища не читается: строка «Хранилище» не имеет права
        // говорить «свои каталоги» — связь есть, недоступен лишь путь хранилища.
        storeUnreadable: row.details.modelsLink === 'unreadable' || hasUnreadableRoot(row.details),
        // Отметки инструментов и скиллов связанного окружения — состав общего каталога,
        // а не его файлы: предзаполнение берёт общие предметы, не снятые записями `-`.
        marks: artifactMarks(row, storeDir),
        enabledModels: settings.enabledModels ?? [],
        modelCatalog: listProviders(row.path),
      }, rctx({ rows, tnames, names }));
    } else if (hotkey(key, 'r') && state.tab === 'envs' && state.sub === null && state.trash === null && state.clone === null && row !== undefined) {
      // `R` на вкладке окружений — починка битых симлинков общего хранилища (модели и пакеты)
      // и висячей симлинк-ссылки реестра `<store>/settings.json`.
      const file = storeFile;
      const rootsBroken = hasBrokenRoot(row.details);
      const linksBroken = (file !== null && row.details.modelsLink === 'broken') || rootsBroken;
      // Висячая ссылка реестра: цель доказано отсутствует — снимать ссылку нечего беречь.
      // Остальные состояния broken (отказ в доступе, каталог на пути, ссылка на существующую
      // цель) не трогаются: починка там либо невозможна, либо уничтожила бы чужие данные.
      const regDangling = storeRegistryDanglingLink(storeDir);
      if (linksBroken || regDangling) {
        let r: StoreResult = { ok: true };
        if (file !== null && row.details.modelsLink === 'broken') r = repairModelsLink(row.path, file, agentDir, state.language);
        if (r.ok && rootsBroken) r = repairStoreRootLinks(row.path, storeDir, STORE_ROOTS, state.language);
        if (r.ok && regDangling) {
          // Объявления связанных окружений (включая основной агент, если он связан) — те же
          // источники, что `mergeStoreRegistry` берёт при первом включении хранилища:
          // реестр без них сделал бы пакеты связанных окружений «пропавшими».
          const declared = envs.filter((e) => usesPackageStore(e.details)).flatMap((e) => e.details.packages);
          r = repairStoreRegistry(storeDir, declared, state.language);
        }
        cache.invalidate();
        if (!r.ok) {
          statusMsg = r.error;
        } else {
          // Рапортим только то, что действительно починено: «связь восстановлена» при
          // починенном одном реестре было бы неправдой, и наоборот.
          const parts: string[] = [];
          if (linksBroken) parts.push(t(state.language, 'status.store-repaired'));
          if (regDangling) parts.push(t(state.language, 'status.registry-restored'));
          statusMsg = parts.join('; ');
        }
      } else if (row.details.modelsLink === 'unreadable' || hasUnreadableRoot(row.details)) {
        // Связи целы — нечитаем лишь путь хранилища (EACCES/EPERM): чинить нечего, и
        // рапорт «связь восстановлена» был бы ложным успехом. Говорим правду о состоянии.
        statusMsg = t(state.language, 'status.store-unreadable');
      }
    } else {
      state = reducer(state, key, rctx({ rows, tnames, names, conflicts: packageConflicts(envs) }));
    }
    // Заявка на отмену считается после reducer: экран процесса — тот, что стал текущим.
    prev.cancelRequested = key === 'esc' && busyProcessView(state);
    if (state.colorToggle !== prevColor || state.recheckUpdates !== prevRecheck || state.recheckMcp !== prevRecheckMcp || state.language !== prevLang) {
      saveAppSettings(root, { color: state.colorToggle, recheckUpdates: state.recheckUpdates, recheckMcp: state.recheckMcp, storeDir: app.storeDir, language: state.language });
    }
    return { envs, prev };
  }

  /**
   * Отметки состава артефактов для формы окружения: имена общих предметов, которые
   * окружение видит (не сняты записью `-skills/foo`). `undefined` — артефактных корней
   * у окружения нет, форма работает с файлами своих каталогов.
   */
  function artifactMarks(row: Environment, storeDir: string): ArtifactMarks | undefined {
    const file = storeFile;
    if (file === null || storeDir === null) return undefined;
    const settings = readSettings(row.path) ?? {};
    // Не связанный корень — `undefined`, а не пустой список: пустое предзаполнение на
    // сохранении удалило бы свои файлы окружения (freshEdit сам возьмет файловые записи).
    // Списки промптов/тем не разобраны в EnvSettings (ими владеет состав общего каталога),
    // читаем их целиком из файла.
    const listOf = (root: ArtifactRoot): string[] =>
      root === 'extensions' || root === 'skills' ? settings[root] ?? [] : settingsListOf(row.path, root);
    const on = (root: ArtifactRoot) =>
      artifactItems(join(storeDir, root), root).filter((item) => itemEnabled(listOf(root), root, item, row.path));
    const linked = (root: ArtifactRoot) => row.details.rootLinks[root] === 'linked';
    const linkedOf = ARTIFACT_ROOTS.filter(linked);
    if (linkedOf.length === 0) return undefined;
    // Предметы общего корня для пикеров «Инструменты»/«Скиллы»: пикер рисует тот же список,
    // по которому считались отметки (общий предмет вне каталога main-агента должен быть виден).
    const itemsOf = (root: ArtifactRoot): string[] | undefined =>
      linked(root) ? artifactItems(join(storeDir, root), root) : undefined;
    return {
      tools: linked('extensions') ? on('extensions') : undefined,
      skills: linked('skills') ? on('skills') : undefined,
      toolItems: itemsOf('extensions'),
      skillItems: itemsOf('skills'),
      prompts: linked('prompts') ? on('prompts') : [],
      themes: linked('themes') ? on('themes') : [],
      promptItems: linked('prompts') ? artifactItems(join(storeDir, 'prompts'), 'prompts') : [],
      themeItems: linked('themes') ? artifactItems(join(storeDir, 'themes'), 'themes') : [],
      promptsLinked: linked('prompts'),
      themesLinked: linked('themes'),
    };
  }

  function repaint(): void {
    const { envs, status } = load();
    const w = term.width();
    const h = term.height();
    const lines = render({
      state,
      envs,
      root,
      width: w,
      height: h,
      useColor: state.colorToggle && !term.noColor,
      status: statusMsg ?? status,
      trashEntries: cache.get().trash,
    }).split('\n');
    const key = frameKey(w, h, computeLayout({ width: w, height: h }).twoColumns);
    // Экран неизвестен (первый кадр, resize, возврат из дочернего pi) → prevFrame не используется.
    prevFrame = paintFrame(term.screenKnown() ? prevFrame : null, lines, key, term);
  }

  await withShutdown(
    {
      stop: () => term.stop(),
      report: (err) => reportCrash(err, state.language),
      exit: (code) => process.exit(code),
      on: (event, handler) => process.on(event, handler),
      off: (event, handler) => process.off(event, handler),
    },
    async () => {
      term.onResize(repaint);
      term.start();
      repaint();
      void runSelfUpdate();
      for (;;) {
        const key = await term.key();
        const { envs, prev } = applyKey(key as Key);
        await runSideEffects(loop, envs, prev);
        if (state.quit) { cancelAll(); break; }
        repaint();
      }
    },
  );
}
