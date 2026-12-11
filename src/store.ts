/**
 * Хранилище общих ресурсов окружений: путь, состояние каталога моделей окружения,
 * связывание/разрыв симлинка и снимки общего файла. Вся работа с файлами — здесь,
 * слой эффектов (`run-side.ts`) только вызывает и убирает копии в корзину.
 */
import { createHash } from 'node:crypto';
import { accessSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { t } from './i18n.js';
import { copyRecursive } from './fscopy.js';
import { readJsonFileDetailed } from './mcp.js';

/** Каталог хранилища по умолчанию — служебная папка внутри корня окружений. */
export const STORE_DIR = '.store';
/** Каталог общего каталога моделей внутри хранилища. */
export const STORE_MODELS_DIR = 'models';

/**
 * Как окружение получает каталог моделей / общий корень. Файлово различимые состояния.
 * `unreadable`: симлинк цел и указывает на общий путь, но путь хранилища не читается
 * (EACCES/EPERM — нет прав). Связь не оборвана: `R` права не чинит, и пересоздание
 * заведомо верного симлинка было бы рапортом ложного успеха.
 */
export type ModelsLink = 'off' | 'linked' | 'broken' | 'unreadable';

export type StoreResult = { ok: true } | { ok: false; error: string };

/**
 * Корень хранилища: переменная окружения важнее настройки приложения,
 * настройка важнее `<root>/.store`. Относительный путь — относительно корня окружений.
 */
export function storeRoot(root: string, storeSetting: string | null, envOverride: string | null | undefined): string {
  const raw = envOverride ?? storeSetting;
  if (typeof raw === 'string' && raw.trim() !== '') {
    return isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  }
  return join(root, STORE_DIR);
}

/** Общий файл каталога моделей. */
export function storeModelsFile(storeRootDir: string): string {
  return join(storeRootDir, STORE_MODELS_DIR, 'models.json');
}

/** Файл каталога моделей внутри окружения. */
export function envModelsFile(envDir: string): string {
  return join(envDir, 'models.json');
}

/**
 * Общие корни окружения: `npm`/`git` — пакеты, `extensions`/`skills`/`prompts`/`themes`/`agents`
 * — артефакты. Все они окружению достаются симлинком каталога целиком: pi обновляет пакеты
 * только по корням `npm`/`git` и обходит артефактные каталоги через симлинк (проверено на
 * pi 1.6.1 и 1.7.0), поэтому вынести содержимое по-другому нельзя.
 */
export type StoreRoot = 'npm' | 'git' | 'extensions' | 'skills' | 'prompts' | 'themes' | 'agents';

/** Корни, за которые отвечает пакетный менеджер pi (`pi install`/`update`/`remove`). */
export const PACKAGE_ROOTS: readonly StoreRoot[] = ['npm', 'git'];

/**
 * Артефактные корни: их pi не создаёт и не чинит — каталоги хранилища обязана создавать
 * pi-env, а состав внутри общего каталога задают записи `settings.json` (см. `artifacts.ts`).
 */
export type ArtifactRoot = Exclude<StoreRoot, 'npm' | 'git'>;
export const ARTIFACT_ROOTS: readonly ArtifactRoot[] = ['extensions', 'skills', 'prompts', 'themes', 'agents'];

/**
 * Все общие корни — ВЫВОД из двух списков, а не третье перечисление: состав держится в одном
 * месте, и утверждения `AGENTS.md`/`CHANGELOG` («семь корней = `PACKAGE_ROOTS` + `ARTIFACT_ROOTS`»)
 * совпадают с кодом по построению. Находка 1 ревью `46daabe`: после удаления `isPackageRoot`
 * `PACKAGE_ROOTS` не имел ни одного потребителя, а `STORE_ROOTS` жил отдельным литералом из семи
 * значений — новый корень приходилось бы добавлять в два независимых списка.
 */
export const STORE_ROOTS: readonly StoreRoot[] = [...PACKAGE_ROOTS, ...ARTIFACT_ROOTS];

/**
 * Артефактные корни, чей СОСТАВ pi читает записями `settings.<корень>`: `RESOURCE_TYPES` pi
 * 1.6.1 и 1.7.0 — `extensions`, `skills`, `prompts`, `themes` (там же и `getTargetMap`, который
 * на любой другой тип бросает ошибку). `agents/` в этом списке нет: pi каталог `<agent>/agents`
 * не читает и `settings.agents` не применяет, поэтому `agents/` делится каталогом целиком
 * (симлинк, слияние по именам, снимки и `⚠` конфликта — всё как у остальных), а состав
 * записями не обещается: писать `-agents/<предмет>` означало бы рисовать управление, которого нет.
 */
export const COMPOSED_ROOTS: readonly ArtifactRoot[] = ['extensions', 'skills', 'prompts', 'themes'];

/** Корень, чей состав задают записями `settings.<корень>` (у `agents/` состава нет). */
export function isComposedRoot(root: StoreRoot): root is ArtifactRoot {
  return (COMPOSED_ROOTS as readonly StoreRoot[]).includes(root);
}

/** Реестр пакетов хранилища: `settings.json` каталога агента, которым является хранилище. */
export function storeSettingsFile(storeDir: string): string {
  return join(storeDir, 'settings.json');
}

/** Общий корень хранилища (`<store>/npm`, `<store>/skills`, …). */
export function storePackagesRoot(storeDir: string, root: StoreRoot): string {
  return join(storeDir, root);
}

/** Корень внутри окружения: обычный каталог либо симлинк на хранилище. */
export function envRootDir(envDir: string, root: StoreRoot): string {
  return join(envDir, root);
}

/**
 * Есть ли общий корень хранилища как каталог. `false` — корень пропал (чистка,
 * переезд `PI_ENV_STORE`): тогда «нет файлов» у каждого пакета — это одна общая причина,
 * а не N разных поломок.
 */
export function storeRootExists(storeDir: string, root: StoreRoot): boolean {
  try {
    // `statSync` идёт по симлинку: корень мог быть перемещён и связан ссылкой
    return statSync(storePackagesRoot(storeDir, root)).isDirectory();
  } catch {
    return false;
  }
}

/** Состояние связи пакетного корня окружения с хранилищем. */
export function rootLinkState(envDir: string, storeDir: string, root: StoreRoot): ModelsLink {
  return linkStateTo(envRootDir(envDir, root), storePackagesRoot(storeDir, root));
}

/**
 * Агрегат связи окружения с хранилищем: `linked` — все пакетные корни на хранилище,
 * `off` — ни один, `broken` — есть битый, `unreadable` — связи целы, но путь хранилища
 * не читается, `partial` — смесь (обычно после ручных правок на диске; лечится починкой).
 */
export function storeLinkSummary(envDir: string, storeDir: string): 'off' | 'linked' | 'partial' | 'broken' | 'unreadable' {
  const states = STORE_ROOTS.map((root) => rootLinkState(envDir, storeDir, root));
  if (states.some((s) => s === 'broken')) return 'broken';
  if (states.some((s) => s === 'unreadable')) return 'unreadable';
  if (states.every((s) => s === 'linked')) return 'linked';
  if (states.every((s) => s === 'off')) return 'off';
  return 'partial';
}

/** Снимок манифеста пакетного корня хранилища перед разрушительной операцией. */
export function snapshotStoreManifest(storeDir: string, now: number, keep = 5): void {
  const npm = storePackagesRoot(storeDir, 'npm');
  for (const file of ['package.json', 'package-lock.json']) {
    snapshotStoreModels(join(npm, file), now, keep);
  }
}

/**
 * Реестр хранилища (`<store>/settings.json`): добавляет объявления, которых в нём ещё нет.
 * При первом включении реестр собирается из объявлений того окружения и основного агента, чьё
 * содержимое переехало в общие корни, — иначе каждое связанное окружение показывало бы
 * «нет в реестре хранилища» на пакетах, которые в общие корни уже лежат.
 * Другие поля файла сохраняются; нечитаемый реестр не перезаписывается.
 */
export function mergeStoreRegistry(storeDir: string, sources: readonly string[], lang: string): StoreResult {
  const file = storeSettingsFile(storeDir);
  let value: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: t(lang, 'err.store-registry') };
      value = parsed as Record<string, unknown>;
    } catch {
      return { ok: false, error: t(lang, 'err.store-registry') };
    }
  }
  const current = Array.isArray(value.packages) ? value.packages.filter((x): x is string => typeof x === 'string') : [];
  const merged = [...current];
  for (const src of sources) if (!merged.some((x) => pkgIdentity(x) === pkgIdentity(src))) merged.push(src);
  value.packages = merged;
  try {
    mkdirSync(storeDir, { recursive: true });
    writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  } catch {
    return { ok: false, error: t(lang, 'err.store-registry') };
  }
  return { ok: true };
}

/**
 * Имя npm-пакета из объявления (`npm:@scope/name@1.2.3` → `@scope/name`) — так же его
 * разбирает pi (`parseNpmSpec`) и этим именем пакет лежит в `npm/node_modules/<имя>`:
 * scope является частью имени пакета.
 */
export function npmNameOfSource(source: string): string {
  const spec = source.startsWith('npm:') ? source.slice(4) : source;
  const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0);
  return at > 0 ? spec.slice(0, at) : spec;
}

/**
 * Путь git-репозитория из объявления без ref и без `.git` (`git:github.com/a/b@v1` →
 * `github.com/a/b`): pi считает один репозиторий одним пакетом независимо от ref и
 * от протокола (`getPackageIdentity` → `git:${host}/${path}`). Формы с протоколом и
 * scp-подобную разбираем так же; полный парсер pi не копируем.
 */
export function gitPathOfSource(source: string): string {
  const spec = source.startsWith('git:') ? source.slice(4).trim() : source.trim();
  const scp = spec.match(/^git@([^:]+):(.+)$/);
  if (scp !== null) return gitPath(scp[1] ?? '', scp[2] ?? '');
  const proto = spec.match(/^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/]+)\/(.*)$/);
  if (proto !== null) return gitPath(proto[1] ?? '', proto[2] ?? '');
  const slash = spec.indexOf('/');
  if (slash < 0) return stripGitRef(spec);
  return gitPath(spec.slice(0, slash), spec.slice(slash + 1));
}

function gitPath(host: string, path: string): string {
  const h = stripGitRef(host);
  const p = stripGitRef(path).replace(/^\/+/, '').replace(/\.git$/, '');
  return p === '' ? h : `${h}/${p}`;
}

/** ref у git — всё после первого `@` в пути (так же режет `splitRef` в pi). */
function stripGitRef(value: string): string {
  const at = value.indexOf('@');
  return at > 0 ? value.slice(0, at) : value;
}

/**
 * Идентичность пакета — та же, по которой pi различает установленные пакеты
 * (`getPackageIdentity`): `npm:<имя со scope>` (версия отброшена),
 * `git:<host>/<путь>` (ref отброшен), иначе `path:<строка объявления>`.
 * Ими сравниваются объявления `settings.packages`, реестр `<store>/settings.json`
 * и строки вкладки «Расширения».
 *
 * Scope — часть имени: `npm:pi-open-tui` и `npm:@wangjq4214/pi-open-tui` у pi лежат
 * в разных `npm/node_modules/<имя>`, это РАЗНЫЕ пакеты, а не конфликт источников.
 * Относительные локальные пути сравниваются по записи объявления: базу (каталог агента)
 * чистый слой не знает, поэтому разная запись — разные пакеты (консервативно).
 */
export function pkgIdentity(source: string): string {
  const spec = source.trim();
  if (spec.startsWith('npm:')) return `npm:${npmNameOfSource(spec)}`;
  if (spec.startsWith('git:')) return `git:${gitPathOfSource(spec)}`;
  return `path:${spec}`;
}

/**
 * Новый `settings.packages` окружения после разрешения конфликта источников:
 * все объявления с идентичностью `identity` свёрнуты в одно — `winner` (на месте
 * первого из них), прочие объявления сохранены в исходном порядке. Объявления других
 * пакетов (другая идентичность) не меняются никогда — см. `pkgIdentity`.
 */
export function rewritePackages(packages: readonly string[], identity: string, winner: string): string[] {
  const out: string[] = [];
  let placed = false;
  for (const src of packages) {
    if (pkgIdentity(src) !== identity) {
      out.push(src);
      continue;
    }
    if (!placed) {
      out.push(winner);
      placed = true;
    }
  }
  return out;
}

/**
 * Есть ли у общего корневого каталога содержимое. Пустая папка — это ещё НЕ «хранилище занято»:
 * пустые корни создаёт новое окружение (`createEnvironment`), и первое включение должно
 * переносить в них своё содержимое, а не снимать его копией.
 */
export function storeRootHasContent(storeDir: string, root: StoreRoot): boolean {
  const dir = storePackagesRoot(storeDir, root);
  let names: string[];
  try { names = readdirSync(dir); } catch { return false; }
  if (names.length === 0) return false;
  if (root === 'npm') {
    try { return readdirSync(join(dir, 'node_modules')).length > 0; } catch { return false; }
  }
  return true;
}

/**
 * Ключ агента — владельца снимка: `<basename каталога>.h<хеш6 от абсолютного пути>`.
 * Имени окружения для ключа мало. Владелец снимка считался именем (`basename` каталога), и
 * основной агент (`PI_CODING_AGENT_DIR`, по умолчанию `~/.pi/agent` — basename `agent`) делил
 * ключ с любым окружением `<root>/agent`: ревью `0add12a` показало, что переименование такого
 * ОКРУЖЕНИЯ переносит снимки основного агента под ключ окружения, а основной агент теряет `⚠`
 * своего живого конфликта и окно пунинга своей копии.
 * Хеш считается от абсолютного пути каталога, поэтому:
 * - один и тот же каталог даёт один ключ в любой роли (окружение он или основной агент —
   иначе окружение, которое одновременно является основным, не увидело бы свои снимки);
 * - разные каталоги с равными basename (`<root>/a/dev` и `<root>/b/dev`, `~/agent` и
   `<root>/agent`) дают разные ключи, и `⚠` и пунинг не лезут в чужие копии.
 * Ключ НЕ обратим: путь из него не восстанавливается, потому что владельца проверяют
 * вычислением ключа от каталога, а не разбором имени снимка.
 * Снимки старого формата (`<корень>.from-<имя>-<мс>`, их писали сборки этой незакрытой ветки)
 * новым ключам не принадлежат: они остаются в хранилище без владельца — ни `⚠`, ни пунинга.
 * Мигрировать их нельзя: старый ключ неоднозначен (тот же `asb` мог быть свёрнут из `a-b`),
 * поэтому перенос такого имени вернул бы чужие `⚠` и чужой пунинг.
 */
export function storeAgentKey(agentDir: string): string {
  const abs = resolve(agentDir);
  const hash = createHash('sha256').update(abs).digest('hex').slice(0, 6);
  return `${storeEnvPart(basename(abs))}.h${hash}`;
}

/** Имя снимка своей копии корня: `<корень>.from-<ключ агента>-<мс>` внутри хранилища. */
export function storeRootSnapshotName(root: StoreRoot, agentKey: string, now: number): string {
  return `${storeRootSnapshotPrefix(root, agentKey)}${now}`;
}

/** Префикс имени снимка копии корня (только для создания имени: по нему снимки НЕ ищутся). */
export function storeRootSnapshotPrefix(root: StoreRoot, agentKey: string): string {
  return `${root}.from-${storeEnvPart(agentKey)}-`;
}

/** Как часть попадает в односегментное имя снимка: в нём недопустимы `/` и `@`
 * (разделитель корзины), сворачиваются ещё пробелы. Класс символов обязан быть именно `[/@\s]`:
 * в регулярном литерале `[/@\\s]` — это `/`, `@`, обратная косая и буква `s`, из-за чего каждая
 * `s` сворачивалась в `-` и разные имена давали один ключ (`asb` и `a-b`). Ключ владельца снимка
 * должен различать имена окружений, иначе `⚠` и пунинг лезут в чужие копии. */
function storeEnvPart(envName: string): string {
  return envName.replace(/[/@\s]/g, '-');
}

/** Разобранное имя снимка копии корня. */
export interface StoreRootSnapshot {
  root: StoreRoot;
  /** Владелец снимка — ключ агента (ср. `storeAgentKey`), а не имя окружения. */
  agentKey: string;
  /** Метки времени создания. */
  at: number;
}

/**
 * Точный разбор имени снимка: `<корень>.from-<ключ агента>-<мс>`.
 * Снимки НЕ ищутся префиксом `from-<окружение>-`: окружение `dev-copy` начинает снимки
 * `skills.from-dev-copy-…`, и префикс окружения `dev` (`skills.from-dev-`) матчит их тоже
 * — чужой `⚠` и, что хуже, чужие копии удаляются пунингом. Имена окружения разрешены
 * `[A-Za-z0-9_-]`, поэтому время — ПОСЛЕДНЯЯ группа `-<цифры>`: окружение `e1-2` и снимок
 * `skills.from-e1-2-<мс>` разбираются однозначно.
 */
export function parseStoreRootSnapshot(name: string): StoreRootSnapshot | null {
  const m = /^(?<root>\w+)\.from-(?<env>.+)-(?<at>\d+)$/.exec(name);
  const root = m?.groups?.root;
  const env = m?.groups?.env;
  const at = m?.groups?.at;
  if (root === undefined || env === undefined || at === undefined) return null;
  if (!(STORE_ROOTS as readonly string[]).includes(root)) return null;
  return { root: root as StoreRoot, agentKey: env, at: Number(at) };
}

/** Артефактный ли корень (тот, чей состав задают записи `settings.<root>`). */
export function isArtifactRoot(root: StoreRoot): root is ArtifactRoot {
  return (ARTIFACT_ROOTS as readonly StoreRoot[]).includes(root);
}

type Snapshot = StoreRootSnapshot & { name: string };

/** Все снимки копий корней хранилища: ОДИН обход каталога, сортировка по времени (свежий первым). */
function storeSnapshots(storeDir: string): Snapshot[] {
  let names: string[];
  try {
    names = readdirSync(storeDir);
  } catch {
    return [];
  }
  return names
    .map((name) => { const p = parseStoreRootSnapshot(name); return p === null ? null : { ...p, name }; })
    .filter((x): x is Snapshot => x !== null)
    .sort((a, b) => b.at - a.at);
}

/** Снимки одного корня одного агента: ключ владельца обязан совпасть целиком. */
function rootSnapshots(storeDir: string, root: StoreRoot, agentKey: string): Snapshot[] {
  const key = storeEnvPart(agentKey);
  return storeSnapshots(storeDir).filter((s) => s.root === root && s.agentKey === key);
}

/**
 * Переименование окружения переносит его снимки: ключ пересчитывается от старого каталога
 * (`fromDir`) к новому (`toDir`), и `<корень>.from-<старый ключ>-<мс>` получает новый ключ.
 * Без этого хроника конфликта остаётся на диске, а `⚠` исчезает: и отметка, и пунинг ищут
 * снимки по ключу агента, то есть переименование молча превращало копии в бесхозные и снимало
 * метку с живого конфликта. Оба каталога участвуют только как пути (ключ — чистая функция от
 * пути), поэтому вызов возможен уже после `renameSync`.
 * Занятое имя снимка (у нового каталога уже есть снимок тех же мс) — копия остаётся под старым
 * именем: переезд одного агента не имеет права стирать хронику другого.
 */
export function renameStoreRootSnapshots(storeDir: string, fromDir: string, toDir: string): void {
  const from = storeEnvPart(storeAgentKey(fromDir));
  const to = storeAgentKey(toDir);
  if (from === to) return;
  for (const snap of storeSnapshots(storeDir)) {
    if (snap.agentKey !== from) continue;
    const name = storeRootSnapshotName(snap.root, to, snap.at);
    if (name === snap.name) continue;
    try {
      renameSync(join(storeDir, snap.name), join(storeDir, name));
    } catch {
      // копия остаётся под старым именем: хуже метки нет, а ломать чужую хронику нельзя
    }
  }
}

/**
 * Предметы артефактных корней, которые НЕ переехали в хранилище из-за занятия имени
 * (`skills/e2e` уже лежал в общем каталоге): их копия лежит в снимке
 * `<store>/<корень>.from-<окружение>-<мс>`. Список вида `skills/e2e` — источник `⚠`
 * в списке окружений: конфликт не перезаписал чужой файл молча, но о нём надо сказать.
 * Предмет считается конфликтом только пока копия лежит в снимке, имя в общем каталоге по-прежнему
 * занято чужим файлом И копия ОТЛИЧАЕТСЯ от занявшего предмета по содержимому: освободившееся имя
 * (конфликт разрешили) `⚠` не даёт — иначе метка жила бы вечно, потому что снимки остаются;
 * идентичная копия тоже не конфликт — окружение читает из общего каталога ровно свой файл
 * (иначе клоны одного набора артефактов давали бы ложный `⚠` у каждого связанного окружения).
 * `R` чинит ссылки, а не содержимое, поэтому конфликта он не снимает; список дедуплицирован по
 * именам. Снимки берутся точным разбором имени (`agentKey` обязан совпасть целиком), иначе `dev`
 * получил бы `⚠` по снимкам `dev-copy`, а основной агент — по снимкам окружения с тем же
 * basename, что и его каталог.
 */
export function storeRootConflicts(storeDir: string, agentKey: string, liveRoots?: readonly StoreRoot[]): string[] {
  const key = storeEnvPart(agentKey);
  const live = liveRoots === undefined ? null : new Set(liveRoots);
  const out = new Set<string>();
  for (const snap of storeSnapshots(storeDir)) {
    if (!isArtifactRoot(snap.root) || snap.agentKey !== key) continue;
    // Корень больше не связан с хранилищем (`off`): копия в снимке — история прошлой связи,
    // а окружение живёт своими файлами и общего предмета с занятым именем не видит.
    // Без этой границы `⚠` висела бы на окружении, которое хранилище уже выключило.
    if (live !== null && !live.has(snap.root)) continue;
    try {
      for (const item of readdirSync(join(storeDir, snap.name))) {
        const occupant = join(storeDir, snap.root, item);
        if (!existsSync(occupant)) continue;   // имя свободно — копия уже не конфликт
        // Идентичная копия — не конфликт: окружение читает из общего каталога ровно свой файл.
        if (contentsEqual(join(storeDir, snap.name, item), occupant)) continue;
        out.add(`${snap.root}/${item}`);   // одно имя в нескольких снимках — один пункт списка
      }
    } catch {
      /* снимок не читается — предмет не показываем, сам факт переезда виден по снимку */
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

/**
 * Равенство содержимого предмета снимка и занявшего предмета общего каталога (решает, конфликт
 * это или идентичная копия). Сравнение рекурсивное: файл — байт в байт (размер не совпал — сразу
 * не равны), каталог — по именам предметов и рекурсии, симлинк — по цели; несовпадение рода
 * (файл против каталога, симлинк против файла) — не равны. Сбой чтения ЛЮБОГО из СРАВНИВАЕМЫХ
 * предметов не равенство и не тождество: fail-safe, конфликт остаётся помеченным — как и
 * «отсутствие обязано быть доказано», здесь идентичность обязана быть доказана, иначе метка
 * снималась бы вслепую. Граница fail-safe: он про сравнение предметов, а не про снимок целиком —
 * если каталог снимка не читается (chmod 000), внешний catch `storeRootConflicts` предмет не
 * показывает (прежняя политика: факт переезда виден по самому снимку); generic-метка вместо
 * имён предметов была бы неправдой.
 */
function contentsEqual(a: string, b: string): boolean {
  try {
    const sa = lstatSync(a, { throwIfNoEntry: false });
    const sb = lstatSync(b, { throwIfNoEntry: false });
    if (sa === undefined || sb === undefined) return false;
    if (sa.isSymbolicLink() || sb.isSymbolicLink()) {
      return sa.isSymbolicLink() && sb.isSymbolicLink() && readlinkSync(a) === readlinkSync(b);
    }
    if (sa.isDirectory() && sb.isDirectory()) {
      const na = readdirSync(a).sort();
      const nb = readdirSync(b).sort();
      if (na.length !== nb.length || na.some((name, i) => name !== nb[i])) return false;
      return na.every((name) => contentsEqual(join(a, name), join(b, name)));
    }
    if (sa.isFile() && sb.isFile()) {
      if (sa.size !== sb.size) return false;
      return readFileSync(a).equals(readFileSync(b));
    }
    return false;
  } catch {
    return false;
  }
}


/** Сколько снимков конфликта держать для одной пары (корень, окружение) — как у моделей. */
const ROOT_SNAPSHOT_KEEP = 5;

/**
 * Снимки конфликта не должны плодиться бесконечно: каждое включение с занятым именем
 * создаёт новый `<корень>.from-<окр>-<мс>`. Пунинг держит `keep` последних копий ИЕ
 * не трогает ни одну копию ещё НЕ разрешённого конфликта: если под именем в общем каталоге
 * по-прежнему чужой файл, а своей копии больше нет ни в одном более свежем снимке, копия
 * в этом снимке — единственная, и удалить её означало бы молча уничтожить артефакт
 * окружения вместе с `⚠` о нём. Граница роста: на каждое неразрешённое имя остаётся ровно
 * одна (самая свежая) копия, поэтому рост ограничен числом конфликтных имён.
 *
 * Неразрешённое имя — занято ЧУЖИМ содержимым: то же сравнение, что у конфликта в
 * `storeRootConflicts` (имя занято И копия ОТЛИЧАЕТСЯ от занявшего предмета; идентичность
 * обязана быть доказана — сбой сравнения считает предмет отличающимся, fail-safe: снимок
 * остаётся, а не удаляется). Доказанно идентичная копия — разрешённое имя: содержимое живёт
 * в общем каталоге, снимок ничего своего не хранит (иначе клоны одного набора артефактов
 * плодили бы избыточную историю — `⚠` им уже снят). Снимок, целиком состоящий из таких копий,
 * убирается сразу: окно его не держит, и охрана «последней копии» на него не распространяется.
 */
export function pruneRootSnapshots(storeDir: string, root: StoreRoot, agentKey: string, keep = ROOT_SNAPSHOT_KEEP): void {
  const target = storePackagesRoot(storeDir, root);
  const covered = new Set<string>();   // имена, чья копия уже есть в более свежем оставленном снимке
  let window = keep;
  for (const snap of rootSnapshots(storeDir, root, agentKey)) {   // от свежего к старому
    let items: string[];
    try {
      items = readdirSync(join(storeDir, snap.name));
    } catch {
      continue;                        // снимок не читается — удалять нельзя
    }
    const unresolved: string[] = [];
    let allIdentical = items.length > 0;
    for (const item of items) {
      const occupant = join(target, item);
      if (!existsSync(occupant)) { allIdentical = false; continue; }   // свободное имя: копия — единственное место предмета
      if (contentsEqual(join(storeDir, snap.name, item), occupant)) continue;   // идентична — избыточная копия
      unresolved.push(item);
      allIdentical = false;
    }
    if (allIdentical) {
      try {
        rmSync(join(storeDir, snap.name), { recursive: true, force: true });
      } catch { /* снимок остался — не критично */ }
      continue;
    }
    const lastCopy = unresolved.some((item) => !covered.has(item));
    const inWindow = window > 0;
    if (inWindow) window--;
    if (inWindow || lastCopy) {
      for (const item of unresolved) covered.add(item);
      continue;
    }
    try {
      rmSync(join(storeDir, snap.name), { recursive: true, force: true });
    } catch {
      /* снимок остался — не критично */
    }
  }
}

/**
 * Пунинг пакетных снимков `<store>/npm.from-<ключ>-<мс>`, `git.from-…`: туда уезжает своё
 * дерево пакетов, когда общий пакетный корень уже занят другим агентом, и каждое такое
 * включение добавляло копию на сотни мегабайт без границы роста.
 *
 * Охраны «не удалять последнюю копию неразрешённого конфликта», которая нужна артефактам,
 * здесь нет и быть не может: имена верхнего уровня пакетного корня (`node_modules`,
 * служебные файлы) в общем каталоге заняты всегда, поэтому охрана не удалила бы ни одного
 * снимка. Снимок пакетного корня — именно лишняя копия: содержимым `npm/`/`git/` окружение
 * пользуется общим, а «одна версия пакета на все окружения» — решение среза 2a.
 * Граница роста: `keep` самых свежих снимков на пару (корень, агент). Пунинг зовётся ДО
 * переезда очередной копии (иначе пунинг может удалить ровно ту копию, которую обязан вернуть
 * `own.undo`: у старых снимков `at` бывает свежее «сейчас» — отматывание часов, `<store>` из
 * бэкапа или с другой машины), поэтому `reserved` — клетка окна, зарезервированная под копию,
 * которая появится этим включением: при занятом общем корне до переезда оставляют `keep - 1`,
 * иначе после включения пары стало бы `keep + 1`.
 *
 * На артефактный корень функция НЕ распространяется: там копия может быть последней.
 */
export function prunePackageSnapshots(
  storeDir: string, root: StoreRoot, agentKey: string, reserved = 0, keep = ROOT_SNAPSHOT_KEEP,
): void {
  if (isArtifactRoot(root)) return;   // то же разделение корней, что в `storeRootConflicts`
  let left = Math.max(0, keep - reserved);
  for (const snap of rootSnapshots(storeDir, root, agentKey)) {   // от свежего к старому
    if (left > 0) { left--; continue; }
    try {
      rmSync(join(storeDir, snap.name), { recursive: true, force: true });
    } catch {
      /* снимок остался — не критично */
    }
  }
}

/**
 * Хроника снимков агента, который удалён навсегда (запись корзины «удалить совсем»):
 * удаляются снимки ВСЕХ корней этого агента, иначе `<корень>.from-…` копит копии
 * окружений, которых уже нет, и их рост ничем не ограничен (пунинг привязан к включению,
 * а удалённое окружение больше не включается).
 *
 * Границы сегмента `minAt < at <= maxAt` обязательны в обе стороны: ключ снимка вычисляется от
 * ПУТИ каталога, а имя окружения переиспользуется, и у одного имени в корзине бывает несколько
 * записей («повторное удаление одного имени даёт вторую запись»). `maxAt` — метка удаляемой
 * записи: снимки свежее принадлежат агенту, занявшему этот путь позже. `minAt` — метка САМОЙ
 * СВЕЖЕЙ из ОСТАВШИХСЯ запис корзины с тем же именем: её окружение всё ещё лежит в корзине и
 * может быть восстановлено, а снимок в этом сегменте — единственное место, где лежит копия
 * предмета, не переехавшего в общий каталог. Без нижней границы «удалить совсем» по свежей
 * записи стирало бы хронику и `⚠` восстанавливаемого окружения (ревью `cf066cf`, находка 1).
 */
export function pruneAgentSnapshots(storeDir: string, agentKey: string, minAt: number, maxAt: number): void {
  const key = storeEnvPart(agentKey);
  for (const snap of storeSnapshots(storeDir)) {
    if (snap.agentKey !== key || snap.at > maxAt || snap.at <= minAt) continue;
    try {
      rmSync(join(storeDir, snap.name), { recursive: true, force: true });
    } catch {
      /* снимок остался — мусор, а не потеря данных */
    }
  }
}

/** Снимок-сирота: копия корня, чей владелец не найден среди живых агентов. */
export interface OrphanSnapshot {
  name: string;
  root: StoreRoot;
  /** Метка времени создания (из имени снимка). */
  at: number;
}

/**
 * Снимки-сироты `<store>`: копии корней, чей `storeAgentKey` не принадлежит ни одному
 * живому агенту. Два источника сирот:
 * - окружение, каталог которого удалён или перенесён ВНЕ TUI (rm -rf, ручное переименование,
 *   переезд `PI_ENV_ROOT`/`PI_ENV_STORE`): ключ снимка вычисляется от пути каталога, а ключи
 *   живых агентов пересчитываются от ТЕКУЩИХ путей — старый ключ не совпадает ни с чем;
 * - легаси-имена `<корень>.from-<голое имя>-<мс>`: голое имя не принадлежит живому ключу
 *   по определению (живой ключ всегда несёт суффикс `.h<хеш6>`, а имена окружений не
 *   допускают точку), и они не мигрируют сознательно (см. `storeAgentKey`).
 *
 * Каталогные записи корзины — ЖИВЫЕ агенты: окружение восстановимо, и его снимок может
 * быть единственной копией предмета, не переехавшего в общий каталог (граница `minAt`
 * в `pruneAgentSnapshots`, ревью `cf066cf`, находка 1). Ключ считается от исходного пути,
 * восстановленного из имени (`join(root, name)`) — та же конвенция, что у
 * `pruneTrashSnapshots`. Файловые записи корзины снимков не порождают и в списке не участвуют.
 *
 * Сравнение прямое (вхождение в множество): владелец проверяется вычислением ключа от
 * каталога, а не разбором имени снимка — `parseStoreRootSnapshot` даёт ключ КАК ЕСТЬ.
 * Порядок — как у `storeSnapshots`: свежие сверху.
 */
export function listOrphanSnapshots(storeDir: string, liveAgentKeys: readonly string[]): OrphanSnapshot[] {
  const live = new Set(liveAgentKeys);
  return storeSnapshots(storeDir)
    .filter((s) => !live.has(s.agentKey))
    .map(({ name, root, at }) => ({ name, root, at }));
}

/**
 * Размер снимка в байтах (рекурсивно, только файлы). `null` — не читается: суб-экран
 * подтверждения покажет «?» вместо числа. Удаление от размера не зависит — размер
 * показывает жертву, а не решает за операцию; поэтому сбой обхода — «?», а не ошибка.
 */
export function snapshotDirSize(storeDir: string, name: string): number | null {
  let total = 0;
  try {
    const walk = (path: string): void => {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        const p = join(path, entry.name);
        if (entry.isDirectory()) walk(p);
        else {
          try { total += statSync(p).size; } catch { /* нечитаемый файл — не считаем */ }
        }
      }
    };
    walk(join(storeDir, name));
    return total;
  } catch {
    return null;
  }
}

/** Результат слияния своего содержимого артефактного корня с общим каталогом хранилища. */
export interface RootMerge {
  /** Имена предметов, содержимое которых после слияния живёт в общем каталоге: переехавшие
   * (свободное имя) и идентичные занятому (свой экземпляр удалён, каталогный остался). */
  moved: string[];
  conflicts: string[];
  /** Подмножество `moved`: байт-идентичные занятым предметам. Свой экземпляр не переезжал и в
   * снимок не уходил — содержимое уже было общим. Потребителям эти имена «принесённого в
   * каталог» не значат: каталогный экземпляр был там до этого агента (см. `rootsOwn`). */
  identical: string[];
}

/**
 * Переезд своего содержимого артефактного корня в общий каталог по предметам:
 * свободные имена переходят в хранилище и становятся общими, занятые имена НЕ
 * перезаписываются, а уходят в снимок `<store>/<корень>.from-<окружение>-<мс>`.
 * Исключение — байт-идентичный occupant: содержимое уже живёт в общем каталоге, свой
 * экземпляр удаляется, предмет идёт в `moved`/`identical` без снимка и без конфликта.
 * Иначе каждое включение окружения с тем же набором артефактов (клоны одного набора —
 * штатный сценарий `C`) плодило бы избыточную историю: `⚠` идентичной копии скан
 * (`storeRootConflicts`) и так не даёт, а снимок копился бы на каждое включение.
 * Идентичность обязана быть доказана (`contentsEqual`, fail-safe: сбой сравнения —
 * не идентичность, путь снимка). Освободившийся каталог окружения удаляется (он обязан
 * быть пуст — иначе откат).
 */
export function mergeRootContents(
  envDir: string, storeDir: string, root: StoreRoot, agentKey: string, now: number,
): { ok: boolean; error: string; merged: RootMerge } {
  const from = envRootDir(envDir, root);
  const target = storePackagesRoot(storeDir, root);
  const merged: RootMerge = { moved: [], conflicts: [], identical: [] };
  let names: string[];
  try {
    names = readdirSync(from);
  } catch {
    return { ok: false, error: '', merged };
  }
  const snap = join(storeDir, storeRootSnapshotName(root, agentKey, now));
  try {
    mkdirSync(target, { recursive: true });
    for (const item of names) {
      if (existsSync(join(target, item))) {
        // Идентичный occupant: свой экземпляр не переезжает (содержимое уже общее) и не
        // снимается — снимок был бы избыточной историей каждого включения с тем же набором.
        // Каталогный экземпляр не трогается: занятые имена не перезаписываются, и здесь
        // нечего перезаписывать — байты совпадают.
        if (contentsEqual(join(from, item), join(target, item))) {
          merged.moved.push(item);
          merged.identical.push(item);
          rmSync(join(from, item), { recursive: true, force: true });
          continue;
        }
        merged.conflicts.push(item);
        mkdirSync(snap, { recursive: true });
        renameSync(join(from, item), join(snap, item));
        continue;
      }
      merged.moved.push(item);
      renameSync(join(from, item), join(target, item));
    }
    if (merged.conflicts.length === 0) {
      // Каталог окружения пуст: его снимок не нужен, а пустой каталог помешал бы поставить симлинк.
      rmSync(snap, { recursive: true, force: true });
    }
    // Снимков конфликта плодит столько же, сколько включений с занятым именем, поэтому пунинг
    // идёт при ЛЮБОМ слиянии: разрешённая история обязана уходить и без нового конфликта.
    pruneRootSnapshots(storeDir, root, agentKey);
    rmdirSync(from);
  } catch {
    return { ok: false, error: '', merged };
  }
  return { ok: true, error: '', merged };
}

/**
 * Как выглядит файл реестра `<store>/settings.json` на диске. Двух значений тут не хватает:
 * `statSync` идёт по симлинку, поэтому висячая ссылка (перенесли `<store>`, удалили цель)
 * выглядела бы как «файла нет», а это другое дело — хранилище подключено, но реестр
 * не читается. Битый JSON остаётся `present`: это содержимое, а не отсутствие файла —
 * диагностика неразобранного содержимого живёт отдельно (`storeRegistryCorruptInfo`):
 * «реестр пуст» про неразобранное было бы неправдой.
 * Каталог (или любая другая запись-не-файл) на этом пути — тоже `broken`, а не `absent`:
 * «реестра нет» про каталог было бы неправдой так же, как «реестр пуст».
 * Отказ в доступе (EACCES/EPERM на пути хранилища ИЛИ на самом файле реестра) — это тоже не
 * `absent`: запись может существовать и быть просто нечитаемой, и «отсутствует» скрыло бы
 * настоящую причину. `present` означает именно ЧИТАЕМЫЙ файл: `statSync` на последнем
 * компоненте пути не требует прав на запись/чтение цели, поэтому existence-проверка сама по
 * себе читаемость не доказывает (chmod 000 на `<store>/settings.json` — это `broken`, а не
 * `present`: «реестр пуст» про нечитаемый файл было бы неправдой).
 */
export type StoreRegistryFile = 'absent' | 'present' | 'broken';

/** Отказ в доступе к пути (EACCES/EPERM): запись может существовать, но не читается.
 * ENOENT/ENOTDIR — отсутствие записи, это — нечитаемость: различать обязано всё, что
 * превращает сбой stat/lstat в состояние (иначе chmod 000 на хранилище выглядело бы как «нет»).
 * Экспортируется: тем же различием обязано пользоваться всё, что обходит дерево хранилища
 * (`pkgPresence` в `catalog.ts` — «нет файлов» против «каталог не читается»). */
export function isNoAccess(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EACCES' || code === 'EPERM';
}

export function storeRegistryFileState(storeDir: string): StoreRegistryFile {
  const file = storeSettingsFile(storeDir);
  try {
    // не-файл на пути реестра: запись по этому пути не работает, то есть реестр не читается
    if (!statSync(file).isFile()) return 'broken';
    // `present` — файл на месте И читается: stat на последнем компоненте не требует прав на
    // файл, поэтому existence-проверки мало; chmod 000 на самом реестре — это нечитаемость,
    // а не «реестр пуст» (тот же класс, что `pkgPresence` в `catalog.ts`)
    accessSync(file, constants.R_OK);
    return 'present';
  } catch (err) {
    // нет прав на путь хранилища или на сам файл реестра: это нечитаемый реестр, а не отсутствующий
    if (isNoAccess(err)) return 'broken';
    /* цели нет: либо висячая ссылка, либо записи нет вовсе */
  }
  try {
    if (lstatSync(file).isSymbolicLink()) return 'broken';
  } catch {
    /* записи нет вообще */
  }
  return 'absent';
}

/**
 * Подробности поломки реестра для состояния `broken`: куда ведёт ссылка (`null`, если это не
 * ссылка, а каталог или иная запись-не-файл), сможет ли `pi install` восстановить файл и
 * починит ли его клавиша `R` (висячая ссылка — `dangling`).
 *
 * `installRepairs` — не предположение, а проверенное на pi 1.7.0 поведение: по оборванной
 * ссылке pi пишет реестр, только когда каталог цели на месте; если каталога цели нет, он
 * завершается кодом 0 с «Installed» и не создаёт ни реестра, ни файлов пакета (проверено и на
 * отсутствующем каталоге, и на обычном файле на месте каталога цели: код 0, «Installed», ноль файлов).
 * Каталог вместо файла установкой не лечится вовсе. Петля ссылок (ELOOP) — отдельный случай:
 * запись по пути с петлёй невозможна вовсе (writeFileSync через петлю тоже даёт ELOOP), поэтому
 * `installRepairs` false; состояние чинит `R` (`dangling`: у ссылки нет содержимого, снятие
 * ничего не теряет).
 *
 * Показывается первый шаг цепочки ссылок (`readlink`), а существование цели проверяется `stat`
 * со прохождением всей цепочки. `{ throwIfNoEntry: false }` гасит и ENOENT, и ENOTDIR, поэтому
 * «цели нет» бывает и когда путь негде создать: родителя обязательно проверяет `isDirectory`,
 * иначе обещание установки оказалось бы данным там, где запись невозможна. Существование
 * каталога цели — ещё не доказательство ЗАПИСИ в него: каталог в режиме 0555 (r-x, без записи)
 * даёт pi install коду 0 «Installed» и ноль созданных файлов (эмпирика pi 1.7.0), поэтому
 * `installRepairs` требует и `W_OK` на каталог цели — иначе guard `doInstall` пропускал бы
 * такой путь и `status.installed` оставался бы ложным рапортом.
 *
 * `unreadable` — путь хранилища или сам файл реестра не читается (EACCES/EPERM: нет прав на
 * каталог либо на запись), либо реестр — симлинк на нечитаемую запись (файл-цель без прав,
 * путь к цели не проходит): содержимое не доказано пустым, и это факт о самом пути,
 * независимый от связи окружений — вкладка обязана показать его и когда хранилище «не
 * подключено» (иначе «не подключено» и совет включить скрыли бы настоящую причину: каталог
 * есть, его просто не прочесть). Симлинк на недостающую цель и на нечитаемый КАТАЛОГ-цель —
 * не этот случай: реестра как читаемого файла нет, и «нет в реестре» правда. При `unreadable: true`
 * `installRepairs` всегда false: запись по недоступному пути невозможна (traversal закрыт),
 * и обещание установки там было бы неправдой.
 *
 * `dangling` — состояние чинит клавиша `R` на вкладке «Окружения» (`storeRegistryDanglingLink` →
 * `repairStoreRegistry`): висячая ссылка с доказанно отсутствующей целью и петля ссылок (ELOOP —
 * запись по петле невозможна, лечит её только снятие). Это НЕ вывод из двух
 * других полей: broken && !unreadable && target !== null && !installRepairs объединяет висячую
 * ссылку без записываемого родителя (чинится `R`) и ссылку на каталог-цель (не чинится — замена
 * каталога файлом уничтожила бы данные), поэтому подсказка обязана опираться на этот факт,
 * а не на догадку: конвенция проекта — подсказка печатается только там, где клавиша что-то делает.
 */
export type StoreRegistryBroken = { target: string | null; installRepairs: boolean; unreadable: boolean; dangling: boolean };

/** Каталог ли это (любой сбой чтения — «нет»: обещать запись нельзя). */
function isDirectory(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}

/** Существует ли запись по пути (ведь `stat` проходит и цепочки симлинков). */
function entryAt(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** Записываем ли в каталог (accessSync W_OK; любой сбой — «нет»: обещать запись нельзя).
 *  Существование каталога не доказывает запись в него: 0555-каталог цели — для pi install
 *  код 0 «Installed» и ноль файлов (эмпирика pi 1.7.0). Под root W_OK проходит всегда —
 *  chmod-тесты этого состояния скипаются под root. */
function canWriteDir(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function storeRegistryBrokenInfo(storeDir: string): StoreRegistryBroken {
  const file = storeSettingsFile(storeDir);
  let link: string | null = null;
  try {
    if (lstatSync(file).isSymbolicLink()) link = readlinkSync(file);
  } catch (err) {
    // путь хранилища не читается: проверить ссылку и запись нельзя — это нечитаемый каталог
    if (isNoAccess(err)) return { target: null, installRepairs: false, unreadable: true, dangling: false };
    /* записи нет */
  }
  if (link === null) {
    // записи нет вовсе — нет и цели; файл на месте, но не читается (lstat проходит, чтение —
    // нет: stat на последнем компоненте не требует прав на цель) — это нечитаемость пути, тот
    // же класс, что chmod 000 на каталог хранилища: подсказка обязана вести к восстановлению
    // доступа, а не к «цели нет»
    try {
      accessSync(file, constants.R_OK);
      return { target: null, installRepairs: false, unreadable: false, dangling: false };
    } catch (err) {
      if (isNoAccess(err)) return { target: null, installRepairs: false, unreadable: true, dangling: false };
      /* запись пропала между проверками — самая осторожная ветка */
    }
    return { target: null, installRepairs: false, unreadable: false, dangling: false };
  }
  const target = isAbsolute(link) ? link : resolve(dirname(file), link);
  // цель уже есть (в том числе каталог) → запись по пути не выйдет; каталог цели отсутствует →
  // pi молчит и ничего не пишет; обычный файл на месте каталога цели — то же самое (ENOTDIR);
  // каталог цели есть, но не записываем (0555) — pi install тоже выходит 0 и не пишет ничего
  const st = entryAt(target);
  // содержимое реестра не доказано пустым — тот же класс, что нечитаемый обычный файл
  // (ветка link === null): симлинк на нечитаемый ФАЙЛ-цель (chmod 000), либо путь к цели не
  // проходит из-за прав (каталог в середине пути без execute). ENOENT/ENOTDIR — цель действительно
  // отсутствует (висячая ссылка), и «нет в реестре» правда; каталог-цель — путь не файл,
  // реестра как читаемого файла нет, утверждение тоже правда
  let unreadable = false;
  // Петля ссылок (ELOOP) — НЕ отказ в доступе: stat по цепи падает, но это не права. Запись по
  // такому пути тоже невозможна (writeFileSync через петлю даёт ELOOP), поэтому installRepairs
  // не имеет права обещать установку — состояние чинит `R` (`dangling`): у ссылки нет
  // содержимого, снятие ничего не теряет.
  let loop = false;
  if (st === undefined) {
    try {
      statSync(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ELOOP') loop = true;
      else unreadable = isNoAccess(err);
    }
  } else if (st.isFile()) {
    try {
      accessSync(target, constants.R_OK);
    } catch (err) {
      unreadable = isNoAccess(err);
    }
  }
  // Находка перепроверки: при unreadable installRepairs всегда false — запись по недоступному
  // пути невозможна (traversal закрыт: pi install сквозь него не напишет), и обещание установки
  // там было бы неправдой. Запись в сам каталог цели обязательна (canWriteDir): существование
  // каталога записи не доказывает — 0555-родитель цели проходил бы guard и получал обещание
  // установки там, где pi ничего не создаст (эмпирика pi 1.7.0). Петля ссылок (ELOOP) — тот же
  // класс: запись по петле невозможна, installRepairs false
  return { target, installRepairs: st === undefined && !loop && isDirectory(dirname(target)) && canWriteDir(dirname(target)) && !unreadable, unreadable, dangling: storeRegistryDanglingLink(storeDir) };
}

/**
 * Реестр хранилища НЕ ЧИТАЕТСЯ (EACCES/EPERM: нет прав на путь, на сам файл или на цель
 * симлинка): содержимое неизвестно. `storeRegistrySources` в этом состоянии отдаёт `[]` без
 * признака ошибки — пустой список не доказывает «реестр пуст», и операции, доверяющие ему
 * (losers/missing против `<store>`, затем `pi remove`/`pi install`), слепы: pi на недоступном
 * пути завершается кодом 0 с «Installed» и ничего не пишет (проверено на pi 1.7.0), поэтому
 * такая операция рапортовала бы успех, оставив хранилище неприведённым.
 *
 * Перед операциями в хранилище спрашивают этот предикат и при `true` pi-команды не запускают —
 * говорят причину. Граница: `broken` без проблем с правами (висячая ссылка на отсутствующую
 * цель, каталог на пути реестра) — НЕ нечитаемость: там содержимое доказано отсутствующим,
 * и `pi install` способен восстановить реестр штатно (там, где каталог цели на месте).
 */
export function storeRegistryUnreadable(storeDir: string): boolean {
  return storeRegistryFileState(storeDir) === 'broken' && storeRegistryBrokenInfo(storeDir).unreadable;
}

/**
 * Реестр хранилища НЕ РАЗБИРАЕТСЯ PI (в отличие от `storeRegistryUnreadable` — про права,
 * и от `storeRegistryCorruptInfo` — про терпимый парсер самого pi-env): файл на месте и
 * читается (`present`), но строгий `JSON.parse` его не берёт — trailing commas, битый JSON —
 * либо разбор проходит, но результат не объект (примитивы: pi падает с TypeError). Терпимый
 * парсер pi-env (`readJsonFileDetailed`, trailing commas — политика читателя) такой файл
 * РАЗБИРАЕТ, и `storeRegistrySources` отдаёт из него объявления: слои операций слепы к
 * расхождению — пустой (или полный) список не доказывает, что pi запишет реестр.
 * Эмпирика pi 1.8.0: `pi install` на таком settings.json выходит кодом 0 с «Installed», но
 * файл НЕ перезаписан (объявление не записано; в stderr — Warning и stack JSON.parse) — ложный
 * успех; `pi remove`/`pi update` — exit 1 с «No matching package found» (падают честно, но в
 * статус очереди/операции попал бы stack из stderr pi). Поэтому перед pi-командами в хранилище
 * спрашивают этот предикат наряду с `storeRegistryUnreadable`: при `true` команды не запускают —
 * говорят причину (текст — про содержимое файла, а не про доступ): для install это предотвращает
 * ложный успех, для remove/чистки — чистую причину вместо stack'а pi.
 *
 * Границы (тоже эмпирика pi 1.8.0 — сим-прогон на SettingsManager из его dist):
 * - по-настоящему пустой файл — `loadFromStorage` коротко замыкается на `!content` без ошибки
 *   и `save()` пишет, поэтому `false`;
 * - файл из пробелов — ТОТЖЕ класс guard'а: замыкание `!content` только на `''`, пробелы идут
 *   через `JSON.parse` → ошибка → `save()` пропускает запись, поэтому `true`;
 * - BOM перед валидным JSON — pi разбирает `stripBom(content)` и пишет, поэтому `false`;
 * - массив — pi нормализует его в объект и пишет, поэтому `false`;
 * - не `present` (отсутствие, висячая ссылка, каталог, отсутствие прав) — не класс разбора:
 *   отсутствие pi создаёт сам, права покрывает `storeRegistryUnreadable`, а висячая ссылка
 *   или каталог на пути — дела `storeRegistryFileState`/`storeRegistryBrokenInfo`
 *   (восстановление установкой там решает `installRepairs`).
 */
export function storeRegistryUnparsable(storeDir: string): boolean {
  if (storeRegistryFileState(storeDir) !== 'present') return false;
  const file = storeSettingsFile(storeDir);
  let content: string;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    // файл был present (читался секундой ранее), но чтение не удалось: непроведимость разбора
    // не доказана — страхуемся guard'ом (тот же принцип, что у `isNoAccess`: сбой fs ≠ «разбирается»)
    return true;
  }
  // pi'н loadFromStorage: `if (!content) return {}` — короткое замыкание только на по-настоящему
  // пустом файле (ошибки нет, save() пишет); пробельный файл идёт через JSON.parse и падает,
  // save() пропускает запись — пробелы уже класс guard'а (эмпирика pi 1.8.0)
  if (content === '') return false;
  // pi парсит stripBom(content) (dist pi 1.8.0, utils/text.js): BOM перед валидным JSON — не ошибка
  const text = content.startsWith('\uFEFF') ? content.slice(1) : content;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return true; // trailing commas, битый JSON: pi предупреждает и файл не перезаписывает
  }
  // Примитивы (null, число, строка, логическое) — pi падает с TypeError и не пишет;
  // массивы он нормализует в объект — пишет, поэтому не guard.
  return !(typeof value === 'object' && value !== null);
}

/**
 * Реестр — висячая симлинк-ссылка: по пути `<store>/settings.json` стоит ссылка, а её цель
 * доказано отсутствует (ENOENT/ENOTDIR — цели нигде нет). Единственное состояние `broken`
 * реестра, которое чинится автоматически безопасно: у ссылки нет содержимого (цель отсутствует),
 * поэтому снятие ничего не теряет. Остальные состояния `broken` — НЕ этот случай: отказ в
 * доступе (EACCES/EPERM, в том числе симлинк на нечитаемую цель — содержимое не доказано
 * отсутствующим), каталог на пути (замена каталога файлом уничтожила бы данные) и симлинк на
 * существующую цель (реестр читается — чинить нечего).
 */
export function storeRegistryDanglingLink(storeDir: string): boolean {
  const file = storeSettingsFile(storeDir);
  try {
    if (!lstatSync(file).isSymbolicLink()) return false;
  } catch {
    // записи нет вовсе или нет доступа к пути хранилища: доказать нельзя — не трогаем
    return false;
  }
  try {
    statSync(file); // проходит всю цепочку ссылок
    return false; // цель есть: файл, каталог или отказ в доступе — это не висячая ссылка
  } catch (err) {
    return !isNoAccess(err); // ENOENT/ENOTDIR (и ELOOP: петля ссылок лечится только снятием) — цель доказано отсутствует
  }
}

/**
 * Хвост двухузловой петли ссылок на пути `file`: `<каталог>/file` → `b` и `b` → `<каталог>/file`,
 * где `b` — второй симлинк-узел ТОГО ЖЕ каталога. Возвращает путь `b` либо `null`, когда хвоста
 * нет. Гейт (`storeRegistryDanglingLink`) уже пройден: реестр — симлинк, чья цепочка доказано
 * не замыкается (ENOENT/ENOTDIR/ELOOP), поэтому непосредственная цель либо ОТСУТСТВУЕТ (висячая
 * ссылка: lstat бросает → catch → null), либо симлинк (`!isSymbolicLink()` — защитная ветка:
 * обычный файл или каталог по цели прошёл бы `statSync` внутри гейта, и до сюда дело не дошло).
 * Остальные `null`: самоссылка a→a (цель — сам файл, снимать нечего); цель вне каталога
 * реестра (включая подкаталоги — правка не имеет права дотягиваться за пределы каталога
 * реестра) или длинная петля (доказанно узел петли только возврат на сам файл — остальное
 * вне рамок этой правки); что-то не читается (страхуемся: хвост не снимаем).
 * Читается ДО unlink-а самого файла: после него «возврат на файл» уже не докажешь.
 */
function loopTailInDir(file: string): string | null {
  const dir = dirname(file);
  let target: string;
  try {
    target = readlinkSync(file);
  } catch {
    return null;
  }
  const tail = resolve(dir, target);
  if (tail === file || dirname(tail) !== dir) return null;
  try {
    if (!lstatSync(tail).isSymbolicLink()) return null;
    return resolve(dirname(tail), readlinkSync(tail)) === file ? tail : null;
  } catch {
    return null;
  }
}

/**
 * Починка реестра (клавиша `R`): снять висячую ссылку, создать обычный `<store>/settings.json`
 * и донести в него объявления из `sources` через `mergeStoreRegistry` — тот же путь, что при
 * первом включении хранилища. Чинится ТОЛЬКО висячая ссылка (`storeRegistryDanglingLink`);
 * остальное — no-op: файл не тронут и рапорта «восстановлен» нет (права и каталог на пути
 * пересозданием симлинка не чинятся, а симлинк на существующую цель и так работает).
 *
 * Двухузловая петля (a→b→a) снимается ВМЕСТЕ с хвостом: unlink убирает только сам реестр, а
 * `loop-b` остаётся в каталоге хранилища симлинком на уже восстановленный обычный файл —
 * безвредный мусор. Хвост доказуемо узел петли (его цель — сам реестр, `loopTailInDir`),
 * симлинк содержимого не имеет, поэтому снятие ничего не теряет; провал его unlink-а не отменяет
 * починку и не рапортует ошибкой (реестр уже восстановлен). Длинные петли и хвосты вне каталога
 * хранилища — вне этой правки: доказанно узел петли только возврат на сам файл.
 *
 * Снимок перед разрушительной правкой следует конвенции хранилища (как `enableStoreRoots`)
 * и хранит манифест пакета; сама ссылка содержимого не имеет — цель доказано отсутствует
 * (для петли — цепочка доказано не замыкается), а `mergeStoreRegistry` пишет новый файл,
 * так что потерять старое содержимое нечем.
 */
export function repairStoreRegistry(storeDir: string, sources: readonly string[], lang: string, now = Date.now()): StoreResult {
  if (!storeRegistryDanglingLink(storeDir)) return { ok: true };
  snapshotStoreManifest(storeDir, now);
  const file = storeSettingsFile(storeDir);
  // Хвост петли читаем ДО снятия реестра: после unlink-а «возврат на реестр» уже не доказать
  const tail = loopTailInDir(file);
  try {
    unlinkSync(file);
  } catch {
    return { ok: false, error: t(lang, 'err.store-registry-unlink') };
  }
  if (tail !== null) {
    try {
      unlinkSync(tail);
    } catch {
      // Хвост — безвредный мусор (симлинк на восстановленный реестр): провал его снятия
      // починку реестра не отменяет и ошибкой не рапортует
    }
  }
  return mergeStoreRegistry(storeDir, sources, lang);
}

/**
 * Битое СОДЕРЖИМОЕ реестра: `<store>/settings.json` на месте и читается, но не разбирается.
 * Это диагностика содержимого — факт уровня файла (`absent`/`present`/`broken`) остаётся
 * делом `storeRegistryFileState`, битый JSON по-прежнему `present`; по образцу того, как
 * битый `settings.json` окружения — это `settingsError`, а не «файла нет». Возвращает `null`,
 * когда файл разбирается (в том числе с trailing commas — терпимый парсер `readJsonFileDetailed`:
 * иначе файл с запятой был бы «битым» здесь и разобранным в списке `listRegistryPackages`,
 * и два слоя читали бы реестр по-разному) либо когда файл не `present` (отсутствие,
 * висячая ссылка, каталог, отсутствие прав — это дела `broken`/`absent`, не содержимое).
 *
 * `error` — текст сбоя разбора, очищенный для кадра: выжимка `JSON.parse` может содержать
 * содержимое файла (переносы строк, управляющие символы), а кадр обязан оставаться ровно
 * `height` строк фиксированной видимой ширины. `path` — сам файл реестра: подсказку
 * «пересоздайте» без пути было бы некуда применить.
 */
export type StoreRegistryCorrupt = { path: string; error: string };

/** Текст для строки кадра: управляющие символы (включая ESC) и переводы строк → пробел, повторы → один. */
function frameSafeText(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function storeRegistryCorruptInfo(storeDir: string): StoreRegistryCorrupt | null {
  if (storeRegistryFileState(storeDir) !== 'present') return null;
  const file = storeSettingsFile(storeDir);
  const read = readJsonFileDetailed(file);
  return read.error === null ? null : { path: file, error: frameSafeText(read.error) };
}

/**
 * Реестр хранилища: объявления пакетов из `settings.json` каталога хранилища.
 * Разбор — тот же терпимый, что у `readJsonFileDetailed` (trailing commas допускаются —
 * политика терпимости читателя pi-env; сам pi строг, эмпирически pi 1.8.0): список вкладки
 * (`listRegistryPackages`) читает объявления им же, и два слоя обязаны разбирать один
 * и тот же файл одинаково.
 * Пустой список — не «реестр пуст»: сбой чтения (в том числе EACCES) гасится в `[]` без
 * признака ошибки, и битое содержимое — тоже (факт даёт `storeRegistryCorruptInfo`).
 * Слои операций обязаны спрашивать `storeRegistryUnreadable`/`storeRegistryCorruptInfo`
 * прежде, чем доверять этому списку.
 */
export function storeRegistrySources(storeDir: string): string[] {
  const read = readJsonFileDetailed(storeSettingsFile(storeDir));
  const packages = (read.value as { packages?: unknown } | null)?.packages;
  return Array.isArray(packages) ? packages.filter((s): s is string => typeof s === 'string') : [];
}

/** Снимок общего файла: `models.json.bak-<мс>`, рядом с оригиналом. */
export function storeSnapshotName(storeFile: string, now: number): string {
  return `${basename(storeFile)}.bak-${now}`;
}

/** Файл хранилища пригоден: читается как JSON-объект. */
export function storeFileUsable(storeFile: string): boolean {
  try {
    const value: unknown = JSON.parse(readFileSync(storeFile, 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * Состояние каталога моделей окружения: `linked` — симлинк на файл хранилища,
 * `broken` — симлинк в никуда или не в хранилище, `off` — своего файла нет либо
 * это обычный файл (в том числе когда-то заменённый симлинок: отличить нельзя).
 */
export function modelsLinkState(envDir: string, storeFile: string): ModelsLink {
  return linkStateTo(envModelsFile(envDir), storeFile);
}

/**
 * Состояние связи одного пути окружения с общим путём хранилища:
 * `linked` — симлинк ровно на общий путь и цель читается, `broken` — симлинк в никуда
 * (ENOENT/ENOTDIR) или не в хранилище, `unreadable` — симлинк указывает на общий путь,
 * но путь хранилища не читается (EACCES/EPERM): связь цела, хранилище недоступно,
 * `off` — своего файла/каталога нет либо это обычный объект (когда-то заменённый
 * симлинк отличить нельзя).
 *
 * Цель проверяется `statSync` (он проходит всю цепочку симлинков), а не `existsSync`:
 * тот возвращает false при ЛЮБОЙ ошибке, включая EACCES, и chmod 000 на хранилище
 * делал заведомо живую связь 'broken', а ремонт пересоздавал верный симлинк и рапортовал
 * успех (тот же класс, что `isNoAccess` в `storeRegistryFileState`: сбой fs ≠ отсутствие).
 */
function linkStateTo(path: string, target: string): ModelsLink {
  let link;
  try {
    link = lstatSync(path, { throwIfNoEntry: false });
  } catch {
    return 'off';
  }
  if (link === undefined || link === null || !link.isSymbolicLink()) return 'off';
  const dest = readlinkSync(path);
  const abs = isAbsolute(dest) ? resolve(dest) : resolve(dirname(path), dest);
  if (abs !== resolve(target)) return 'broken';
  try {
    statSync(path);
    return 'linked';
  } catch (err) {
    // цели нет (ENOENT/ENOTDIR) — висячая связь; отказ в доступе (EACCES/EPERM) —
    // связь цела, но путь не читается
    return isNoAccess(err) ? 'unreadable' : 'broken';
  }
}
/** Снимок общего файла перед разрушительной операцией; старше `keep` удаляются. */
export function snapshotStoreModels(storeFile: string, now: number, keep = 5): void {
  if (!existsSync(storeFile)) return;
  const dir = dirname(storeFile);
  try {
    copyFileSync(storeFile, join(dir, storeSnapshotName(storeFile, now)));
  } catch {
    return;
  }
  pruneSnapshots(dirname(storeFile), `${basename(storeFile)}.bak-`, keep);
}

/** Удаляет снимки старше `keep` (имена `…bak-<мс>` сортируются по времени). */
function pruneSnapshots(dir: string, prefix: string, keep: number): void {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.startsWith(prefix)).sort();
  } catch {
    return;
  }
  while (names.length > keep) {
    const oldest = names.shift();
    if (oldest === undefined) break;
    try {
      rmSync(join(dir, oldest), { recursive: true, force: true });   // снимок корня — каталог
    } catch {
      /* снимок остался — не критично */
    }
  }
}

/**
 * Общий файл каталога моделей: есть — используется как есть; нет — копируется из
 * каталога main-агента; битый — уходит в снимок и пересоздаётся.
 */
export function ensureStoreModels(storeFile: string, agentDir: string, now: number, lang: string): StoreResult {
  if (existsSync(storeFile) && !storeFileUsable(storeFile)) snapshotStoreModels(storeFile, now);
  if (storeFileUsable(storeFile)) return { ok: true };
  const source = envModelsFile(agentDir);
  if (!existsSync(source)) return { ok: false, error: t(lang, 'err.store-no-source') };
  try {
    mkdirSync(dirname(storeFile), { recursive: true });
    copyFileSync(source, storeFile);
  } catch {
    return { ok: false, error: t(lang, 'err.models-link') };
  }
  return { ok: true };
}

/**
 * Каталог моделей окружения становится симлинком на общий файл. Свой файл окружения
 * здесь только снимается — копию в корзину заранее кладёт слой эффектов.
 */
export function linkModels(envDir: string, storeFile: string, agentDir: string, lang: string, now = Date.now()): StoreResult {
  const ensure = ensureStoreModels(storeFile, agentDir, now, lang);
  if (!ensure.ok) return ensure;
  const link = placeLink(envDir, storeFile);
  return link.ok ? link : { ok: false, error: t(lang, 'err.models-link') };
}

/** Разрыв связи: вместо симлинка — обычная копия общего файла. Свой файл не трогается. */
export function unlinkModels(envDir: string, storeFile: string, lang: string): StoreResult {
  if (!storeFileUsable(storeFile)) return { ok: false, error: t(lang, 'err.store-no-source') };
  const path = envModelsFile(envDir);
  try {
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (st !== undefined && st !== null && !st.isDirectory() && !st.isSymbolicLink()) return { ok: true };
    if (st !== undefined && st !== null) unlinkSync(path);
    copyFileSync(storeFile, path);
  } catch {
    return { ok: false, error: t(lang, 'err.models-link') };
  }
  return { ok: true };
}

/**
 * Своя копия каталога моделей уходит в снимок хранилища — для окружений вне `<root>`
 * (каталог main-агента), где файловая корзина окружений недоступна.
 */
export function archiveEnvModelsIntoStore(envDir: string, storeFile: string, now: number): string | null {
  const src = envModelsFile(envDir);
  try {
    if (!existsSync(src) || lstatSync(src).isSymbolicLink()) return null;
    const snap = join(dirname(storeFile), storeSnapshotName(storeFile, now));
    mkdirSync(dirname(storeFile), { recursive: true });
    copyFileSync(src, snap);
    pruneSnapshots(dirname(storeFile), `${basename(storeFile)}.bak-`, 5);
    unlinkSync(src);
    return snap;
  } catch {
    return null;
  }
}

/** Возврат снятой копии из снимка хранилища (откат неудавшегося включения). */
export function restoreFromStoreSnapshot(snapshotPath: string, envDir: string): void {
  try {
    copyFileSync(snapshotPath, envModelsFile(envDir));
    rmSync(snapshotPath);
  } catch {
    /* копия останется в снимке — хуже, чем потерять её, но операцию это не отменяет */
  }
}

/**
 * Включение хранилища для одного окружения, в безопасном порядке:
 * 1) общий файл создан (иначе источник ещё здесь, и трогать нечего);
 * 2) своя копия убрана в корзину/снимок (провал — операция не начинается);
 * 3) симлинк; провал — своя копия возвращена (`undo`).
 * `own.move` кладёт копию в корзину файлов или в снимок хранилища, `own.undo` её возвращает.
 */
export function enableModelsStorage(
  envDir: string,
  storeFile: string,
  agentDir: string,
  lang: string,
  now: number,
  own: { move: () => StoreResult; undo: () => void },
): StoreResult {
  const ensure = ensureStoreModels(storeFile, agentDir, now, lang);
  if (!ensure.ok) return ensure;
  const moved = own.move();
  if (!moved.ok) return moved;
  const link = placeLink(envDir, storeFile);
  if (!link.ok) own.undo();
  return link;
}

/** Ставит симлинк на уже существующий общий файл. */
function placeLink(envDir: string, storeFile: string): StoreResult {
  const path = envModelsFile(envDir);
  try {
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (st !== undefined && st !== null && !st.isDirectory()) unlinkSync(path);
    mkdirSync(envDir, { recursive: true });
    symlinkSync(storeFile, path);
  } catch {
    return { ok: false, error: '' };
  }
  return { ok: true };
}

/** Починка битой связи: снимает битый симлинк и ставит новый. */
export function repairModelsLink(envDir: string, storeFile: string, agentDir: string, lang: string, now = Date.now()): StoreResult {
  if (modelsLinkState(envDir, storeFile) !== 'broken') return { ok: true };
  try {
    const st = lstatSync(envModelsFile(envDir), { throwIfNoEntry: false });
    if (st !== undefined && st !== null && st.isSymbolicLink()) unlinkSync(envModelsFile(envDir));
  } catch {
    return { ok: false, error: t(lang, 'err.models-link') };
  }
  return linkModels(envDir, storeFile, agentDir, lang, now);
}

/**
 * Ставит симлинк пакетного корня окружения на корень хранилища. Путь окружения обязан
 * быть свободен (или быть симлинком): обычный каталог молча не удаляется (anti-goal
 * «потерять пакеты окружения»).
 */
function placeRootLink(envDir: string, storeDir: string, root: StoreRoot, lang: string): StoreResult {
  const link = envRootDir(envDir, root);
  const target = storePackagesRoot(storeDir, root);
  try {
    const st = lstatSync(link, { throwIfNoEntry: false });
    if (st !== undefined && st !== null) {
      if (!st.isSymbolicLink()) return { ok: false, error: t(lang, 'err.link-root') };
      unlinkSync(link);
    }
    mkdirSync(envDir, { recursive: true });
    symlinkSync(target, link, 'dir');
  } catch {
    return { ok: false, error: t(lang, 'err.link-root') };
  }
  return { ok: true };
}

/**
 * Включение общего хранилища на окружении: для каждого корня в состоянии `off` или
 * `broken` — сначала перенос своего содержимого (`own.move` решает, куда: переезд в
 * хранилище при первом включении или корзина), затем симлинк. Провал откатывает уже
 * сделанные корни через `own.undo`; `linked` и `unreadable` корни не трогается
 * (идемпотентность: у `unreadable` желаемое состояние уже достигнуто — связь цела,
 * нечитаем лишь путь хранилища).
 */
export function enableStoreRoots(
  envDir: string,
  storeDir: string,
  roots: readonly StoreRoot[],
  lang: string,
  own: { move: (root: StoreRoot) => StoreResult; undo: (root: StoreRoot) => void },
): StoreResult {
  const done: StoreRoot[] = [];
  const rollback = (list: StoreRoot[]): void => {
    for (const root of list) {
      try {
        const st = lstatSync(envRootDir(envDir, root), { throwIfNoEntry: false });
        if (st !== undefined && st !== null && st.isSymbolicLink()) unlinkSync(envRootDir(envDir, root));
      } catch {
        /* симлинк остался — own.undo вернёт содержимое, это хуже всего, но не потеря */
      }
      own.undo(root);
    }
  };
  for (const root of roots) {
    const state = rootLinkState(envDir, storeDir, root);
    if (state === 'linked' || state === 'unreadable') continue;
    if (state === 'broken') {
      try {
        unlinkSync(envRootDir(envDir, root));
      } catch {
        rollback(done);
        return { ok: false, error: t(lang, 'err.link-root') };
      }
    }
    const moved = own.move(root);
    if (!moved.ok) {
      rollback(done);
      return moved;
    }
    try {
      mkdirSync(storePackagesRoot(storeDir, root), { recursive: true });
    } catch {
      own.undo(root);
      rollback(done);
      return { ok: false, error: t(lang, 'err.link-root') };
    }
    const link = placeRootLink(envDir, storeDir, root, lang);
    if (!link.ok) {
      own.undo(root);
      rollback(done);
      return link;
    }
    done.push(root);
  }
  return { ok: true };
}

/**
 * Выключение: вместо симлинка — обычная копия содержимого хранилища. Своя копия не трогается.
 * Копирование (сотни МБ) идёт во временный каталог и только потом становится корнем: провал
 * (ENOSPC, права) не оставляет окружение с полу-копией, которая по состоянию неотличима от
 * настоящей. `copy` инжектируется тестами.
 */
export function disableStoreRoots(
  envDir: string,
  storeDir: string,
  roots: readonly StoreRoot[],
  lang: string,
  copy: (src: string, dest: string) => void = copyRecursive,
): StoreResult {
  for (const root of roots) {
    const target = storePackagesRoot(storeDir, root);
    const link = envRootDir(envDir, root);
    const tmp = join(envDir, `.${root}.tmp-${Date.now()}`);
    try {
      const st = lstatSync(link, { throwIfNoEntry: false });
      // Ни симлинка, ни своей копии нет — выключать нечего; обычная копия тоже остаётся как есть.
      if (st === undefined || st === null || !st.isSymbolicLink()) continue;
      if (!existsSync(target)) return { ok: false, error: t(lang, 'err.store-root-missing') };
      try {
        copy(target, tmp);
      } catch {
        // Копия не дошла — окружение остаётся связанным, недобитый временный каталог убирается.
        rmSync(tmp, { recursive: true, force: true });
        return { ok: false, error: t(lang, 'err.store-copy') };
      }
      unlinkSync(link);
      renameSync(tmp, link);
    } catch {
      rmSync(tmp, { recursive: true, force: true });
      return { ok: false, error: t(lang, 'err.link-root') };
    }
  }
  return { ok: true };
}

/**
 * Починка: снимает битые симлинки корней и ставит новые. `linked` не пересоздаются,
 * `unreadable` не трогается: это не битая связь, а нет прав на путь хранилища —
 * пересоздание верного симлинка не чинит права, а рапорт успеха был бы ложью.
 */
export function repairStoreRootLinks(
  envDir: string,
  storeDir: string,
  roots: readonly StoreRoot[],
  lang: string,
): StoreResult {
  for (const root of roots) {
    if (rootLinkState(envDir, storeDir, root) !== 'broken') continue;
    try {
      unlinkSync(envRootDir(envDir, root));
      // Общий корень мог быть удалён (чистка, переезд PI_ENV_STORE): без него «починка» лишь
      // вернула бы битый симлинк, а клавиша рапортовала бы об успехе.
      mkdirSync(storePackagesRoot(storeDir, root), { recursive: true });
    } catch {
      return { ok: false, error: t(lang, 'err.link-root') };
    }
    const link = placeRootLink(envDir, storeDir, root, lang);
    if (!link.ok) return link;
  }
  return { ok: true };
}
