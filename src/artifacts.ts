/**
 * Состав артефактов общего каталога: что pi считает предметом корня (`skills/e2e`,
 * `themes/dark.json`) и как записи `settings.json` делают предмет видимым или снятым.
 *
 * Семантика записей — порт правил pi (`isEnabledByOverrides`, `matchesAnyExactPattern`,
 * коллекторы `collect*Entries` из `core/package-manager.js`), а не выдумка приложения:
 * путь предмета pi считает ОТНОСИТЕЛЬНО КАТАЛОГА АГЕНТА, поэтому при связанном корне
 * снимает предмет запись `-skills/foo`, а путь хранилища (`-<store>/skills/foo`) не
 * матчится и молча не снимает ничего. Артефакт вне каталога агента, наоборот, добавляется
 * ОБЫЧНОЙ записью (без `+`/`-`/`!`): такие записи pi разрешает от каталога агента и
 * грузит файлы откуда угодно.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { ArtifactRoot } from './store.js';

/** Запись списка `settings.<root>`: обычная (добавляет) или override (меняет видимость). */
export type EntryKind = 'include' | 'exclude' | 'enable' | 'disable';

export interface ArtifactEntry {
  raw: string;
  kind: EntryKind;
  /** Цель записи без префикса. */
  target: string;
}

const PREFIX: Record<string, EntryKind> = { '!': 'exclude', '+': 'enable', '-': 'disable' };

/** Разбор одной записи списка (`-skills/foo` → disable, `/store/skills/x` → include). */
export function parseEntry(raw: string): ArtifactEntry {
  const kind = PREFIX[raw[0] ?? ''];
  return kind === undefined ? { raw, kind: 'include', target: raw } : { raw, kind, target: raw.slice(1) };
}

/** Записи override (`!`, `+`, `-`) — они и управляют видимостью автоматически найденных файлов. */
export function overrideEntries(entries: readonly string[]): ArtifactEntry[] {
  return entries.map(parseEntry).filter((e) => e.kind !== 'include');
}

/**
 * Верхний уровень предмета (`nested/inner` → `nested`): переезд в хранилище и конфликты
 * имён считаются по верхнему уровню каталога, а предмет и его `-`-запись — по пути pi.
 */
export function itemTopLevel(item: string): string {
  return item.split('/')[0] ?? item;
}

/** Список покрывает предмет целиком или его верхний уровень (имена пикера — верхний уровень). */
export function coversItem(items: readonly string[], name: string): boolean {
  return items.some((item) => item === name || itemTopLevel(item) === name);
}

/** Путь предмета корня относительно каталога агента (`skills` + `e2e` → `skills/e2e`). */
export function artifactRel(root: ArtifactRoot, item: string): string {
  return `${root}/${item}`;
}

/** Запись, снимающая предмет у окружения (`-skills/e2e`): путь относительно каталога агента. */
export function disableEntry(root: ArtifactRoot, item: string): string {
  return `-${artifactRel(root, item)}`;
}

/** Запись, добавляющая артефакт вне каталога агента: обычная, без префикса. */
export function addEntry(path: string): string {
  return path;
}

/** Обычная posix-форма пути (pi сравнивает записи в posix). */
function toPosix(path: string): string {
  return path.replace(/\\/g, '/');
}

/**
 * Совпадает ли цель записи с файлом предмета — порт `matchesAnyExactPattern`:
 * сравнение с относительным путём от каталога агента и с абсолютным путём файла,
 * плюс спецслучай скилла (файл `SKILL.md` представляется своим каталогом).
 */
export function matchesExact(target: string, filePath: string, baseDir: string): boolean {
  const normalized = toPosix(target.replace(/^\.\/?/, ''));
  const rel = toPosix(relative(baseDir, filePath));
  const abs = toPosix(filePath);
  if (normalized === rel || normalized === abs) return true;
  if (basename(filePath) !== 'SKILL.md') return false;
  const parent = dirname(filePath);
  return normalized === toPosix(relative(baseDir, parent)) || normalized === toPosix(parent);
}

/**
 * Файл, который pi найдёт при автообходе предмета (тот же путь, что и в песочнице
 * проверки правил): у скилла это `SKILL.md` внутри каталога, у корневого `.md`-скилла
 * и у прочих предметов — сам файл.
 */
export function artifactFilePath(agentDir: string, root: ArtifactRoot, item: string): string {
  const path = join(agentDir, root, item);
  if (root === 'skills' && !item.endsWith('.md')) return join(path, 'SKILL.md');
  return path;
}

/**
 * Подмножество `minimatch`, которым pi сравнивает `!pattern`: `**` (набор сегментов),
 * `*` и `?` (внутри сегмента), `[abc]`/`[!abc]`, `{a,b}` и `\`-экранирование литерала.
 * Остальные символы — литералы. Как у minimatch, маска не попадает по сегменту,
 * начинающемуся с `.` (hidden-файлы).
 * Совпадение с `minimatch` pi 1.7.0 зафиксировано golden-таблицей `test/glob-golden.ts`
 * (значения получены одноразово из `minimatch` этого релиза, рантайм-зависимости нет).
 * Синтаксис, которого подмножество НЕ разбирает (extglob-группы `?(`, `*(`, `+(`, `@(`, `!(`),
 * распознаётся `globSupported` и не трактуется как совпадение: pi-env не имеет права
 * утверждать видимость по маске, которую не умеет читать.
 */

/** Синтаксис glob'а, который наше подмножество не разбирает (extglob умеет только minimatch). */
export function globSupported(pattern: string): boolean {
  return !/[?*+@!]\(/.test(pattern);
}
const HSEG = '(?!\\.)[^/]+';   // сегмент, который маска обязана уважать: без ведущей точки (dot:false)

export function globToRegExp(pattern: string): RegExp {
  const segs = pattern.split('/').map(segmentToRegExp);
  let out = '^';
  let star = false;
  for (const seg of segs) {
    if (seg === '**') { star = true; continue; }
    if (out === '^') out += star ? `(?:${HSEG}/)*` : '';
    else out += star ? `(?:/${HSEG})*/` : '/';
    out += seg;
    star = false;
  }
  if (star) out += out === '^' ? `${HSEG}(?:/${HSEG})*` : `/${HSEG}(?:/${HSEG})*`;
  return new RegExp(`${out}$`);
}

/** Один сегмент glob'а в регулярку (`*` → `[^/]*`, `?` → `[^/]`, `{a,b}` → `(?:a|b)`). */
function segmentToRegExp(seg: string): string {
  if (seg === '**') return '**';
  // маска не попадает по сегменту с ведущей точкой — как `dot: false` у minimatch
  const guard = /^[*?[{]/.test(seg) ? '(?!\\.)' : '';
  return guard + segmentBodyToRegExp(seg);
}

/** Сегмент без правила скрытых сегментов (именно так разбираются альтернативы `{a,b}`). */
function segmentBodyToRegExp(seg: string): string {
  let out = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i]!;
    if (c === '\\') {
      // `\x` — литерал `x` (как у minimatch): `skills/\*` ищет файл с настоящей звёздочкой
      const next = seg[i + 1];
      if (next !== undefined) { out += next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); i++; }
      else out += '\\\\';
      continue;
    }
    if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (c === '{') {
      const end = seg.indexOf('}', i);
      if (end === -1) { out += '\\{'; continue; }
      const alts = seg.slice(i + 1, end).split(',').map((a) => segmentBodyToRegExp(a));
      out += `(?:${alts.join('|')})`;
      i = end;
    } else if (c === '[') {
      const end = seg.indexOf(']', i + 1);
      if (end === -1) { out += '\\['; continue; }
      let cls = seg.slice(i + 1, end);
      if (cls.startsWith('!')) cls = `^${cls.slice(1)}`;
      out += `[${cls.replace(/\\(?!)/g, '\\\\')}]`;
      i = end;
    } else out += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

/**
 * Совпадает ли цель `!`-записи с файлом предмета — порт `matchesAnyPattern`: glob
 * применяется к относительному пути от каталога агента, к имени файла и к абсолютному
 * пути; для `SKILL.md` ещё к родительскому каталогу (той же тройкой).
 */
export function matchesGlob(target: string, filePath: string, baseDir: string): boolean {
  const normalized = toPosix(target.replace(/^\.\/?/, ''));
  // Неразобранную маску считаем НЕСОВПАВШЕЙ: pi-env тогда дописывает `-` и `+` по обычным
  // правилам, то есть не полагается на снятие, которого не понимает.
  if (!globSupported(normalized)) return false;
  const re = globToRegExp(normalized);
  const rel = toPosix(relative(baseDir, filePath));
  const name = basename(filePath);
  const abs = toPosix(filePath);
  if (re.test(rel) || re.test(name) || re.test(abs)) return true;
  if (name !== 'SKILL.md') return false;
  const parent = dirname(filePath);
  return re.test(toPosix(relative(baseDir, parent))) || re.test(basename(parent)) || re.test(toPosix(parent));
}

/**
 * Видим ли предмет записями `settings.<root>` — порт `isEnabledByOverrides`: по умолчанию
 * включён, затем `!glob` снимает, затем `+путь` включает, затем `-путь` снимает — порядок
 * фиксирован и не зависит от порядка записей в списке (то есть `-` перебивает `+`).
 * `!` — glob (minimatch), `+`/`-` — точное совпадение пути.
 */
export function itemEnabled(entries: readonly string[], root: ArtifactRoot, item: string, agentDir: string): boolean {
  const filePath = artifactFilePath(agentDir, root, item);
  const overrides = overrideEntries(entries);
  let enabled = true;
  if (overrides.some((e) => e.kind === 'exclude' && matchesGlob(e.target, filePath, agentDir))) enabled = false;
  if (overrides.some((e) => e.kind === 'enable' && matchesExact(e.target, filePath, agentDir))) enabled = true;
  if (overrides.some((e) => e.kind === 'disable' && matchesExact(e.target, filePath, agentDir))) enabled = false;
  return enabled;
}

/** Снят ли предмет у окружения (обратная сторона `itemEnabled`). */
export function itemDisabled(entries: readonly string[], root: ArtifactRoot, item: string, agentDir: string): boolean {
  return !itemEnabled(entries, root, item, agentDir);
}

/** Механизм, которым окружение сняло предмет: `!glob`-маска или `-`-запись. */
export type DisableMechanism = 'glob' | 'entry';

/**
 * Чем предмет снят у окружения (пусто — виден). Механизмы не взаимоисключены: `-`-запись
 * и `!glob` могут сосуществовать, но `-` решающий — порядок pi фиксирован (`!` → `+` → `-`).
 * `+`-запись, гасящая маску, не даёт `glob` в ответ: снятие тогда только от `-`-записи.
 */
export function itemDisabledBy(entries: readonly string[], root: ArtifactRoot, item: string, agentDir: string): DisableMechanism[] {
  if (itemEnabled(entries, root, item, agentDir)) return [];
  const filePath = artifactFilePath(agentDir, root, item);
  const overrides = overrideEntries(entries);
  const via: DisableMechanism[] = [];
  const forced = overrides.some((e) => e.kind === 'enable' && matchesExact(e.target, filePath, agentDir));
  if (!forced && overrides.some((e) => e.kind === 'exclude' && matchesGlob(e.target, filePath, agentDir))) via.push('glob');
  if (overrides.some((e) => e.kind === 'disable' && matchesExact(e.target, filePath, agentDir))) via.push('entry');
  return via;
}

/**
 * Список записей после отметки предмета: `on` — снять `-`-запись (общий предмет и так
 * включён автообходом); `off` — поставить `-<root>/<имя>`. Обычные записи не добавляются:
 * они не ограничивают автообход, а добавляют файлы вне каталога агента.
 */
export function setItemMark(entries: readonly string[], root: ArtifactRoot, item: string, on: boolean): string[] {
  const off = disableEntry(root, item);
  const kept = entries.filter((e) => e !== off);
  if (on) return kept;
  return kept.includes(off) ? kept.slice() : [...kept, off];
}

/**
 * Направлена ли запись override на предмет (точное совпадение с путями предмета — порт
 * `matchesAnyExactPattern`: для скилла запись может указывать и на каталог скилла, и на
 * его `SKILL.md`). Глобальная отметка обязана снимать ЛЮБОЮ `-`-запись предмета, а не
 * только дословно свою: иначе «включить всем» молча оставляло бы чужую форму снятия.
 */
/**
 * Матчит ли override-запись предмет: для скилла — каталог или его `SKILL.md` (обе формы
 * сравнивает pi), для остальных корней — точный путь. Экспортируется: снимок состава
 * (`composition.ts`) фильтрует по ней opaque-окружения, чтобы обещать ТОЧНО набор записи
 * очереди (находка 1 ревью c446cdf — предикат один, два слоя не расходятся).
 */
export function entryTargetsItem(e: ArtifactEntry, root: ArtifactRoot, item: string): boolean {
  const normalized = toPosix(e.target.replace(/^\.\/?/, ''));
  if (root === 'skills' && !item.endsWith('.md')) {
    return normalized === `${root}/${item}/SKILL.md` || normalized === `${root}/${item}`;
  }
  return normalized === `${root}/${item}`;
}

/**
 * Список записей после ГЛОБАЛЬНОЙ отметки предмета (суб-экран «Общий состав», подрез 2b′):
 * `off` — гарантирует `-<root>/<имя>`; `on` — снимает `-` и, если предмет снят пользовательским
 * `!glob` (или маской, которую pi-env не разбирает), добавляет `+<путь>`: pi применяет
 * force-include после исключений, иначе отметка молча не действовала бы.
 * Отличие от `setItemMark` (отметка формы): глобальная отметка обязана включать предмет даже
 * тогда, когда его сняла маска самого пользователя — цель операции показать его всем.
 * Граница «не дублировать»: предмет, уже снятый читаемой `!glob` БЕЗ перекрывающего `+`, `-`
 * не получает (как `compositionOf` — дублировать нечем), но неразобранную extglob-маску она
 * НЕ гасит: полагаться на её снятие нельзя, `-` пишется. `+`, перекрывающий маску, снятие
 * НЕ гасит: предмет виден, и off обязан поставить `-` (он в порядке pi перебивает `+`).
 */
export function setItemGlobal(entries: readonly string[], root: ArtifactRoot, item: string, on: boolean): string[] {
  const off = disableEntry(root, item);
  const overrides = entries.map(parseEntry).filter((e) => e.kind !== 'include');
  if (!on) {
    // Уже снят читаемой маской без перекрывающего `+` или существующей `-`-записью предмета:
    // цель достигнута, запись не дублируется.
    const globbed = overrides.some((e) => e.kind === 'exclude' && matchesGlobItem(e.target, root, item));
    const forced = overrides.some((e) => e.kind === 'enable' && entryTargetsItem(e, root, item));
    const disabledEntry = overrides.some((e) => e.kind === 'disable' && entryTargetsItem(e, root, item));
    if (globbed && !forced) return entries.slice();
    if (disabledEntry) return entries.slice();
    return entries.includes(off) ? entries.slice() : [...entries, off];
  }
  // on: снимаются ВСЕ `-`-записи предмета (любой формы), затем `+` при снятии маской.
  const kept = entries.filter((e) => { const p = parseEntry(e); return !(p.kind === 'disable' && entryTargetsItem(p, root, item)); });
  const hasPlus = kept.some((e) => { const p = parseEntry(e); return p.kind === 'enable' && entryTargetsItem(p, root, item); });
  if (hasPlus) return kept;
  const opaque = overrides.some((e) => e.kind === 'exclude' && !globSupported(e.target));
  const globbed = overrides.some((e) => e.kind === 'exclude' && matchesGlobItem(e.target, root, item));
  // Неразобранная extglob-маска: pi (minimatch) её РАЗБИРАЕТ и может снимать предмет, а
  // pi-env — нет, поэтому `+` пишется вслепую (force-include безвреден, если маска не задевает).
  const onPath = `+${artifactRel(root, item)}`;
  return (opaque || globbed) ? [...kept, onPath] : kept;
}

/**
 * Предметы, которые надо снять, чтобы окружение видело только `selected` (прочие — общие).
 * Отметка пикера может быть верхнеуровневой (`pkg` покрывает `pkg/index.ts`,
 * `nested` покрывает `nested/inner`), поэтому совпадение ищется по пути и по верхнему уровню.
 * Отмеченный предмет, который пользователь снял своим `!glob`, получает запись `+<путь>`:
 * pi применяет force-include после исключений, иначе отметка молча не действовала бы.
 */
export function compositionOf(
  root: ArtifactRoot, items: readonly string[], selected: ReadonlySet<string>, entries: readonly string[] = [],
): string[] {
  const hidden = (item: string): boolean =>
    entries.some((e) => { const p = parseEntry(e); return p.kind === 'exclude' && matchesGlobItem(p.target, root, item); });
  // Маска, которую pi-env не читает (extglob): полагаться на её снятие нельзя. Неотмеченный
  // предмет получает `-` (иначе видимым станет тот, которого маска НЕ задевает),
  // отмеченный получает `+` (pi применяет force-include после исключений, и для незадетого
  // предмета эта запись пуста).
  const opaque = entries.some((e) => { const p = parseEntry(e); return p.kind === 'exclude' && !globSupported(p.target); });
  const out: string[] = [];
  for (const item of items) {
    const off = disableEntry(root, item);
    if (selected.has(item) || selected.has(itemTopLevel(item))) {
      if (hidden(item) || opaque) out.push(`+${artifactRel(root, item)}`);
      continue;
    }
    if (!hidden(item)) out.push(off);   // `!glob` пользователя его уже снимает, дублировать нечем
  }
  return out;
}

/** Пути предмета, с которыми pi сравнивает записи корня (`matchesAnyPattern`:
 * относительный путь найденного файла, его имя, а для `SKILL.md` ещё родительский каталог).
 */
export function entryCandidates(root: ArtifactRoot, item: string): string[] {
  const relFile = root === 'skills' && !item.endsWith('.md') ? `${root}/${item}/SKILL.md` : `${root}/${item}`;
  const out = [relFile, basename(relFile)];
  if (basename(relFile) === 'SKILL.md') {
    const parent = dirname(relFile);
    out.push(parent, basename(parent));
  }
  return out;
}

/** Совпадение `!pattern` с предметом по относительным путям (тот же набор, что у pi). */
export function matchesGlobItem(target: string, root: ArtifactRoot, item: string): boolean {
  const normalized = toPosix(target.replace(/^\.\/?/, ''));
  if (!globSupported(normalized)) return false;   // неразборчивую маску не считаем совпадением
  const re = globToRegExp(normalized);
  return entryCandidates(root, item).some((c) => re.test(c));
}

/**
 * Записи списка, которые переживают перечитывание состава: обычные указатели вне общего
 * корня и ВСЕ пользовательские override-записи (`!glob`, `+путь`, `-путь`) — pi-env их не
 * создаёт и не имеет права выбрасывать. Убираются только те из них, чью цель составляет
 * сам pi-env: указатель на предмет общего каталога (автообход связанного корня заменяет
 * его) и снятие предмета общего каталога (его пересчитывает `compositionOf`, иначе снятая
 * отметка не снималась бы). Записи `+` сохраняются как есть: это намерение пользователя,
 * а не строка состава.
 */
export function outsideEntries(
  entries: readonly string[], root: ArtifactRoot, storeDir: string, storeItems: readonly string[] = [],
): string[] {
  const shared = toPosix(join(storeDir, root));
  const ofSharedRoot = (target: string): boolean => {
    const t = toPosix(target.replace(/^\.\/?/, ''));
    return t.startsWith(`${shared}/`)
      // предмет общего каталога и по его верхнему уровню (`skills/nested` при предмете
      // `nested/inner`): иначе запись молча включает предмет поверх `-`-снятия
      || storeItems.some((item) => t === artifactRel(root, item) || t === artifactRel(root, itemTopLevel(item)));
  };
  return entries
    .map(parseEntry)
    .filter((e) => e.kind === 'exclude' || e.kind === 'enable' || !ofSharedRoot(e.target))
    .map((e) => e.raw);
}

/** Каталог ли это (симлинк разворачивается — общий корень и есть симлинк). */
function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Манифест `package.json` в форме pi (`pkg.pi.extensions` — список путей), см. `readPiManifest`
 * в `core/pi-manifest.js`: строковые элементы массива `pi.extensions`.
 */
function manifestExtensions(pkgPath: string): string[] {
  try {
    const pkg: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'));
    const pi = (pkg as { pi?: unknown } | null)?.pi;
    const list = (pi as { extensions?: unknown } | null)?.extensions;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Файлы, которые pi возьмёт из каталога-расширения — порт `resolveExtensionEntries`
 * (`core/package-manager.js:396-422`): манифест `pi.extensions`, иначе `index.ts`,
 * иначе `index.js`, иначе каталог предметом не является. Пути — относительно корня,
 * как их матчит `matchesAnyExactPattern` (`-extensions/pkg/index.ts`).
 */
function extensionEntryFiles(dir: string): string[] {
  const declared = manifestExtensions(join(dir, 'package.json'))
    .map((entry) => ({ abs: resolve(dir, entry), rel: relative(dir, resolve(dir, entry)) }))
    .filter(({ abs, rel }) => !rel.startsWith('..') && existsSync(abs))
    .map(({ rel }) => rel);
  if (declared.length > 0) return declared.sort((a, b) => a.localeCompare(b));
  for (const name of ['index.ts', 'index.js']) {
    if (existsSync(join(dir, name))) return [name];
  }
  return [];
}

/**
 * Скиллы внутри одного каталога — порт `collectSkillEntries` (`package-manager.js:222-288`):
 * каталог с `SKILL.md` — предмет (рекурсия вглубь останавливается), иначе вложенные
 * каталоги; `.md` файлы предмет только на верхнем уровне корня (`mode === "pi"`).
 */
function collectSkillItems(dir: string, rel: string, out: string[], depth: number): void {
  if (depth > 8) return;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  if (names.includes('SKILL.md') && isFile(join(dir, 'SKILL.md'))) {
    if (rel !== '') out.push(rel);
    return;
  }
  for (const name of names.filter((n) => !n.startsWith('.') && n !== 'node_modules').sort((a, b) => a.localeCompare(b))) {
    const child = join(dir, name);
    if (isDir(child)) collectSkillItems(child, rel === '' ? name : `${rel}/${name}`, out, depth + 1);
  }
}

/**
 * Предметы артефактного корня — Пути, которые матчит pi, а не имена верхнего уровня:
 * расширения — `.ts`/`.js` файлы и файлы каталога-расширения (`pkg/index.ts`);
 * скиллы — каталоги, где прямо лежит `SKILL.md` (вложенность включается: `a/b`), плюс
 * `.md` файлы верхнего уровня; промпты и агенты — `.md` верхнего уровня; темы — `.json`.
 * Запись снятия обязана совпасть с путём найденного pi файла
 * (`matchesAnyExactPattern`, `package-manager.js:542-559`): `-extensions/pkg` к
 * `extensions/pkg/index.ts` не относится и молча ничего не снимает.
 */
export function artifactItems(dir: string, root: ArtifactRoot): string[] {
  if (!isDir(dir)) return [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));
  const out: string[] = [];
  for (const name of names) {
    const path = join(dir, name);
    const file = isFile(path);
    switch (root) {
      case 'extensions':
        if (file && (name.endsWith('.ts') || name.endsWith('.js'))) out.push(name);
        else if (!file) out.push(...extensionEntryFiles(path).map((f) => `${name}/${f}`));
        break;
      case 'skills':
        if (file && name.endsWith('.md')) out.push(name);
        else if (!file) collectSkillItems(path, name, out, 0);
        break;
      case 'prompts':
      case 'agents':
        if (file && name.endsWith('.md')) out.push(name);
        break;
      case 'themes':
        if (file && name.endsWith('.json')) out.push(name);
        break;
    }
  }
  return out;
}
