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
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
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
 * Видим ли предмет записями `settings.<root>` — порт `isEnabledByOverrides`:
 * по умолчанию включён, `!glob` снимает, `+путь` включает, `-путь` снимает (снимает
 * позднее, то есть перебивает `+`). Глоб `!` pi считает по `minimatch`; приложение
 * таких записей не пишет, поэтому здесь он сравнивается как точная цель.
 */
export function itemEnabled(entries: readonly string[], root: ArtifactRoot, item: string, agentDir: string): boolean {
  const filePath = artifactFilePath(agentDir, root, item);
  let enabled = true;
  for (const e of overrideEntries(entries)) {
    if (!matchesExact(e.target, filePath, agentDir)) continue;
    if (e.kind === 'exclude' || e.kind === 'disable') enabled = false;
    else enabled = true;
  }
  return enabled;
}

/** Снят ли предмет у окружения (обратная сторона `itemEnabled`). */
export function itemDisabled(entries: readonly string[], root: ArtifactRoot, item: string, agentDir: string): boolean {
  return !itemEnabled(entries, root, item, agentDir);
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

/** Предметы, которые надо снять, чтобы окружение видело только `selected` (прочие — общие). */
export function compositionOf(
  root: ArtifactRoot, items: readonly string[], selected: ReadonlySet<string>,
): string[] {
  return items.filter((item) => !selected.has(item)).map((item) => disableEntry(root, item));
}

/**
 * Обычные записи списка, которые НЕ указывают на содержимое общего корня: свои артефакты
 * вне хранилища. Они переживают перевод состава в `-`-форму (снять их можно только
 * удалив запись). Запись вида `skills/foo`, где `foo` — предмет общего каталога, наоборот,
 * убирается: её заменяет автообход связанного корня.
 */
export function outsideEntries(
  entries: readonly string[], root: ArtifactRoot, storeDir: string, storeItems: readonly string[] = [],
): string[] {
  const shared = toPosix(join(storeDir, root));
  return entries
    .map(parseEntry)
    .filter((e) => e.kind === 'include'
      && !toPosix(e.target).startsWith(`${shared}/`)
      && !storeItems.some((item) => toPosix(e.target) === artifactRel(root, item)))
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

/** Каталог-расширение по правилам pi: `package.json` с `pi.extensions` либо `index.ts`/`index.js`. */
function isExtensionDir(dir: string): boolean {
  if (existsSync(join(dir, 'package.json'))) return true;
  return existsSync(join(dir, 'index.ts')) || existsSync(join(dir, 'index.js'));
}

/** Есть ли у каталога скилл-файл в себе или глубже (pi ищет `SKILL.md` рекурсией). */
function hasSkillFile(dir: string, depth = 0): boolean {
  if (depth > 4) return false;
  if (existsSync(join(dir, 'SKILL.md'))) return true;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  for (const name of names) {
    if (name.startsWith('.') || name === 'node_modules') continue;
    const child = join(dir, name);
    if (isDir(child) && hasSkillFile(child, depth + 1)) return true;
  }
  return false;
}

/**
 * Предметы артефактного корня — верхний уровень каталога, как их находит автообход pi:
 * расширения — `.ts`/`.js` и каталоги с манифестом или `index.*`; скиллы — каталоги со
 * `SKILL.md` и `.md` файлы верхнего уровня; промпты и агенты — `.md`; темы — `.json`.
 * Вложенные деревья скиллов остаются одним предметом верхнего уровня (так их видит список;
 * снять вложенный файл можно записью относительно самого файла).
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
    const dirHere = isDir(path);
    switch (root) {
      case 'extensions':
        if ((file && (name.endsWith('.ts') || name.endsWith('.js'))) || (dirHere && isExtensionDir(path))) out.push(name);
        break;
      case 'skills':
        if ((dirHere && hasSkillFile(path)) || (file && name.endsWith('.md'))) out.push(name);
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
