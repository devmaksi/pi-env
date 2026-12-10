import { test } from 'node:test';
import assert from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addEntry, artifactFilePath, artifactItems, artifactRel, compositionOf, coversItem, disableEntry,
  globSupported, globToRegExp, itemDisabled, itemDisabledBy, itemEnabled, itemTopLevel, matchesExact, matchesGlob, matchesGlobItem,
  outsideEntries, parseEntry, setItemGlobal, setItemMark,
} from '../src/artifacts.js';
import { EXTGLOB, GOLDEN } from './glob-golden.js';

const dirs: string[] = [];
function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'piart-'));
  dirs.push(dir);
  return dir;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function file(path: string, body = '{}'): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body);
}

// --- Разбор записей и их префиксы ---

test('parseEntry: префиксы pi и обычные записи', () => {
  assert.deepEqual(parseEntry('-skills/foo'), { raw: '-skills/foo', kind: 'disable', target: 'skills/foo' });
  assert.deepEqual(parseEntry('+skills/foo'), { raw: '+skills/foo', kind: 'enable', target: 'skills/foo' });
  assert.deepEqual(parseEntry('!*.json'), { raw: '!*.json', kind: 'exclude', target: '*.json' });
  assert.deepEqual(parseEntry('/store/skills/x'), { raw: '/store/skills/x', kind: 'include', target: '/store/skills/x' });
});

test('disableEntry/addEntry: снятие — путь относительно каталога агента, взятие — обычная запись', () => {
  assert.equal(disableEntry('skills', 'e2e'), '-skills/e2e');
  assert.equal(disableEntry('themes', 'dark.json'), '-themes/dark.json');
  assert.equal(artifactRel('extensions', 'flowly.ts'), 'extensions/flowly.ts');
  assert.equal(addEntry('/home/u/.store/skills/shared'), '/home/u/.store/skills/shared');
});

// --- Семантика: правила pi (`isEnabledByOverrides` + `matchesAnyExactPattern`) ---

const AGENT = '/home/u/envs/dev';

test('itemEnabled: `-skills/foo` снимает скилл (pi матчит его каталог, а не SKILL.md)', () => {
  assert.equal(itemEnabled(['-skills/foo'], 'skills', 'foo', AGENT), false);
  assert.equal(itemEnabled([], 'skills', 'foo', AGENT), true);
  assert.equal(itemDisabled(['-skills/foo'], 'skills', 'foo', AGENT), true);
  assert.equal(itemEnabled(['-skills/foo'], 'skills', 'bar', AGENT), true, 'другой скилл не затронут');
});

test('itemEnabled: путь хранилища в `-`-записи НЕ работает — проверка правила pi', () => {
  // `matchesAnyExactPattern` сравнивает относительный путь от каталога агента и абсолютный
  // путь файла окружения; путь `<store>/skills/foo` не матчится ни с тем, ни с другим.
  const storePath = '/home/u/envs/.store/skills/foo';
  assert.equal(itemEnabled([`-${storePath}`], 'skills', 'foo', AGENT), true, 'иначе снятие выглядело бы работающим');
  assert.equal(matchesExact(storePath, join(AGENT, 'skills', 'foo', 'SKILL.md'), AGENT), false);
  assert.equal(matchesExact('skills/foo', join(AGENT, 'skills', 'foo', 'SKILL.md'), AGENT), true);
  assert.equal(matchesExact('themes/dark.json', join(AGENT, 'themes', 'dark.json'), AGENT), true);
});

test('itemEnabled: `-` перебивает `+`, расширение снимается файлом, тема — файлом', () => {
  assert.equal(itemEnabled(['+skills/foo', '-skills/foo'], 'skills', 'foo', AGENT), false);
  assert.equal(itemEnabled(['-extensions/flowly.ts'], 'extensions', 'flowly.ts', AGENT), false);
  assert.equal(itemEnabled(['-themes/dark.json'], 'themes', 'dark.json', AGENT), false);
  assert.equal(itemEnabled(['-agents/reviewer.md'], 'agents', 'reviewer.md', AGENT), false);
  assert.equal(itemEnabled(['-prompts/deploy.md'], 'prompts', 'deploy.md', AGENT), false);
});

test('itemEnabled: скилл формой `.md` верхнего уровня снимается своей записью', () => {
  assert.equal(itemEnabled(['-skills/ponytail.md'], 'skills', 'ponytail.md', AGENT), false);
  assert.equal(itemEnabled(['-skills/ponytail'], 'skills', 'ponytail.md', AGENT), true);
});

test('setItemMark: отметка снимает `-`-запись, снятие отметки ставит её (обычные записи не плодятся)', () => {
  const off = setItemMark(['-skills/foo'], 'skills', 'foo', false);
  assert.deepEqual(off, ['-skills/foo']);
  assert.deepEqual(setItemMark(off, 'skills', 'foo', true), []);
  assert.deepEqual(setItemMark(['skills/bar'], 'skills', 'foo', false), ['skills/bar', '-skills/foo']);
});

// --- Глобальная отметка состава (подрез 2b′: суб-экран «Общий состав артефактов») ---

test('setItemGlobal: off ставит `-`, on снимает `-`; повтор идемпотентен', () => {
  const off = setItemGlobal(['skills/bar'], 'skills', 'foo', false);
  assert.deepEqual(off, ['skills/bar', '-skills/foo']);
  // Повторный off не дублирует запись, on снимает её и не плодит `+` (маски нет — `+` не нужен)
  assert.deepEqual(setItemGlobal(off, 'skills', 'foo', false), off);
  const on = setItemGlobal(off, 'skills', 'foo', true);
  assert.deepEqual(on, ['skills/bar']);
  assert.deepEqual(setItemGlobal(on, 'skills', 'foo', true), ['skills/bar']);
});

test('setItemGlobal: off ставит `-`, даже когда предмет возвращает `+` (− перебивает + в порядке pi)', () => {
  // Маска снимает предмет, но `+` его возвращает: цель off — снят ВСЕМ, поэтому `-` пишется
  // (он в порядке pi последний и перебивает force-include).
  const out = setItemGlobal(['!skills/foo*', '+skills/foo'], 'skills', 'foo', false);
  assert.deepEqual(out, ['!skills/foo*', '+skills/foo', '-skills/foo']);
});

test('setItemGlobal: on снимает `-`-записи ЛЮБОЙ формы, не только дословно свою', () => {
  // `-skills/foo/SKILL.md` снимает тот же предмет (спецслучай SKILL.md у pi): «включить всем»
  // обязано убрать и его, иначе отметка молча не действовала бы.
  const out = setItemGlobal(['-skills/foo/SKILL.md', 'skills/bar'], 'skills', 'foo', true);
  assert.deepEqual(out, ['skills/bar']);
});

test('setItemGlobal: off не дублирует `!glob`, который уже снимает предмет', () => {
  // Та же граница, что у compositionOf: дублировать снятие нечем. Соседние записи сохраняются.
  const entries = ['!skills/foo*', 'skills/bar'];
  assert.deepEqual(setItemGlobal(entries, 'skills', 'foo', false), entries);
});

test('setItemGlobal: on включает предмет, снятый `!glob`, записью `+` (force-include pi)', () => {
  // Маска пользователя НЕ выбрасывается (pi-env не имеет права её снять): `+` перебивает
  // исключение в порядке pi (`!` → `+` → `-`), предмет виден.
  const entries = ['!skills/foo*'];
  assert.deepEqual(setItemGlobal(entries, 'skills', 'foo', true), ['!skills/foo*', '+skills/foo']);
  // Повторный on не дублирует `+`
  assert.deepEqual(setItemGlobal(['!skills/foo*', '+skills/foo'], 'skills', 'foo', true), ['!skills/foo*', '+skills/foo']);
  // `-`-запись предмета убирается в любой форме, маска остаётся
  const both = setItemGlobal(['!skills/foo*', '-skills/foo'], 'skills', 'foo', true);
  assert.deepEqual(both, ['!skills/foo*', '+skills/foo']);
});

test('setItemGlobal: on при `-` и маске, которая НЕ задевает предмет, `+` не добавляет', () => {
  // `!themes/dark.json` не задевает `light.json`: предмет и так видим после снятия `-`,
  // force-include был бы лишней записью.
  const out = setItemGlobal(['!themes/dark.json', '-themes/light.json'], 'themes', 'light.json', true);
  assert.deepEqual(out, ['!themes/dark.json']);
});

test('setItemGlobal: неразобранная extglob-маска не считается снятием (off пишет `-`, on — `+`)', () => {
  // `globSupported` отбраковывает extglob: полагаться на её снятие нельзя — тот же принцип,
  // что у compositionOf (`opaque`). pi (minimatch) такую маску РАЗБИРАЕТ: off guaranteeрует
  // снятие `-`-записью, on — force-include `+`.
  const off = setItemGlobal(['!skills/?(f)oo'], 'skills', 'foo', false);
  assert.deepEqual(off, ['!skills/?(f)oo', '-skills/foo']);
  const on = setItemGlobal(['!skills/?(f)oo'], 'skills', 'foo', true);
  assert.deepEqual(on, ['!skills/?(f)oo', '+skills/foo']);
});

test('itemDisabledBy: механизм снятия — `-`-запись, `!glob` или оба', () => {
  assert.deepEqual(itemDisabledBy([], 'skills', 'foo', '/agent'), []);
  assert.deepEqual(itemDisabledBy(['-skills/foo'], 'skills', 'foo', '/agent'), ['entry']);
  assert.deepEqual(itemDisabledBy(['!skills/foo*'], 'skills', 'foo', '/agent'), ['glob']);
  assert.deepEqual(itemDisabledBy(['!skills/foo*', '-skills/foo'], 'skills', 'foo', '/agent'), ['glob', 'entry']);
  // `+` гасит маску: снятие тогда только от `-`-записи
  assert.deepEqual(itemDisabledBy(['!skills/foo*', '+skills/foo', '-skills/foo'], 'skills', 'foo', '/agent'), ['entry']);
  // Неразобранная extglob-маска снятия не утверждает: предмет виден (маску pi-env не читает)
  assert.deepEqual(itemDisabledBy(['!skills/?(f)oo'], 'skills', 'foo', '/agent'), []);
});

test('compositionOf: `-` только на общие предметы вне выбора', () => {
  assert.deepEqual(compositionOf('skills', ['a', 'b', 'c'], new Set(['b'])), ['-skills/a', '-skills/c']);
  assert.deepEqual(compositionOf('themes', ['x.json'], new Set(['x.json'])), []);
});

test('outsideEntries: записи вне общего корня сохраняются, записи общего корня уходят', () => {
  const store = '/home/u/envs/.store';
  const kept = outsideEntries(
    ['skills/mine', 'skills/theirs', `${store}/skills/extra`, '/home/u/own/skill'],
    'skills', store, ['mine', 'theirs'],
  );
  // Записи общего корня (относительные и абсолютные) убираются: их заменяет автообход
  // связанного каталога, а запись вне хранилища остаётся — снять её можно только удалив.
  assert.deepEqual(kept, ['/home/u/own/skill']);
});

// --- Что pi считает предметом корня ---

test('artifactItems: предметы каждого корня по правилам коллекторов pi', () => {
  const dir = tmpDir();
  file(join(dir, 'extensions', 'one.ts'));
  file(join(dir, 'extensions', 'two.js'));
  file(join(dir, 'extensions', 'notes.md'));
  file(join(dir, 'extensions', 'pkg', 'index.ts'));
  file(join(dir, 'extensions', 'plain', 'thing.ts'));    // каталог без index/манифеста — не предмет
  file(join(dir, 'extensions', 'declared', 'package.json'), JSON.stringify({ name: 'declared', pi: { extensions: ['lib/main.js'] } }));
  file(join(dir, 'extensions', 'declared', 'lib', 'main.js'));
  file(join(dir, 'skills', 'skill-a', 'SKILL.md'));
  file(join(dir, 'skills', 'deep', 'inner', 'SKILL.md'));
  file(join(dir, 'skills', 'loose.md'));
  file(join(dir, 'skills', 'not-a-skill', 'readme.md'));
  file(join(dir, 'prompts', 'deploy.md'));
  file(join(dir, 'themes', 'dark.json'));
  file(join(dir, 'themes', 'notes.md'));
  file(join(dir, 'agents', 'reviewer.md'));
  file(join(dir, '.hidden', 'SKILL.md'));
  // Пути — те, что матчит pi: файл каталога-расширения, каталог скилла прямо там, где `SKILL.md`
  assert.deepEqual(artifactItems(join(dir, 'extensions'), 'extensions'),
    ['declared/lib/main.js', 'one.ts', 'pkg/index.ts', 'two.js']);
  assert.deepEqual(artifactItems(join(dir, 'skills'), 'skills'), ['deep/inner', 'loose.md', 'skill-a']);
  assert.deepEqual(artifactItems(join(dir, 'prompts'), 'prompts'), ['deploy.md']);
  assert.deepEqual(artifactItems(join(dir, 'themes'), 'themes'), ['dark.json']);
  assert.deepEqual(artifactItems(join(dir, 'agents'), 'agents'), ['reviewer.md']);
  assert.deepEqual(artifactItems(join(dir, 'нет-такого-каталога'), 'skills'), []);
});

test('artifactItems: вложенный каталог скилла — предмет глубже верхнего уровня, `SKILL.md` внутри', () => {
  const dir = tmpDir();
  file(join(dir, 'skills', 'nested', 'inner', 'SKILL.md'));      // pi: skills/nested/inner/SKILL.md
  file(join(dir, 'skills', 'nested', 'readme.md'));             // сам по себе предмет не создаёт
  file(join(dir, 'skills', 'top', 'SKILL.md'));
  assert.deepEqual(artifactItems(join(dir, 'skills'), 'skills'), ['nested/inner', 'top']);
  // снятие обязано смотреть на каталог, где лежит `SKILL.md`: правило `-…/SKILL.md` → parent
  assert.equal(disableEntry('skills', 'nested/inner'), '-skills/nested/inner');
  assert.equal(artifactFilePath(dir, 'skills', 'nested/inner'), join(dir, 'skills', 'nested', 'inner', 'SKILL.md'));
});

test('состав: отметка верхнего уровня покрывает вложенные предметы корня', () => {
  assert.deepEqual(compositionOf('skills', ['nested/inner', 'top'], new Set(['nested'])), ['-skills/top'],
    'отметка `nested` покрывает `nested/inner`, остальные предметы сняты');
  assert.deepEqual(compositionOf('extensions', ['one.ts', 'pkg/index.ts'], new Set(['pkg'])), ['-extensions/one.ts']);
  assert.equal(itemTopLevel('nested/inner'), 'nested');
  const storeItems = ['pkg/index.ts', 'nested/inner', 'one.ts'];
  assert.equal(coversItem(storeItems, 'pkg'), true);
  assert.equal(coversItem(storeItems, 'nested'), true);
  assert.equal(coversItem(storeItems, 'other'), false);
});

// --- Находка 4: пользовательские `!` и `+` ---

test('outsideEntries: записи `!` и `+` пользователя переживают включение и сохранение формы', () => {
  const kept = outsideEntries(
    ['!skills/private/**', '+skills/private/extra.md', '-skills/elsewhere/x.md', 'skills/own-a', 'skills/dup'],
    'skills', '/store', ['dup', 'own-a'],
  );
  assert.deepEqual(kept, ['!skills/private/**', '+skills/private/extra.md', '-skills/elsewhere/x.md'],
    'состав пересчитывает только свои `-`-записи, `!` и `+` остаются как есть');
});

test('itemEnabled: `!pattern` снимает предмет по glob, как `matchesAnyPattern` у pi', () => {
  assert.equal(itemEnabled(['!skills/private/**'], 'skills', 'private/inner', '/agent'), false);
  assert.equal(itemEnabled(['!skills/private/**'], 'skills', 'private/deep/x/SKILL.md', '/agent'), false);
  assert.equal(itemEnabled(['!skills/private/**'], 'skills', 'own-a', '/agent'), true);
  assert.equal(itemEnabled(['!*.md'], 'prompts', 'deploy.md', '/agent'), false, 'совпадение и по имени файла');
  assert.equal(itemEnabled(['!skills/hidden'], 'skills', 'hidden', '/agent'), false, 'кандидат — родительский каталог SKILL.md');
  assert.equal(itemEnabled(['!skills/*/inner'], 'skills', 'nested/inner', '/agent'), false);
  // порядок применения pi: `!` → `+` → `-`, порядок записей в списке не важен
  assert.equal(itemEnabled(['!skills/**', '+skills/own-a'], 'skills', 'own-a', '/agent'), true);
  assert.equal(itemEnabled(['+skills/own-a', '-skills/own-a'], 'skills', 'own-a', '/agent'), false);
});

test('glob → регулярка: `**`, `*`, `?`, `{a,b}`, `[ab]` — как у minimatch', () => {
  const m = (p: string, s: string) => globToRegExp(p).test(s);
  assert.ok(m('skills/private/**', 'skills/private/extra.md'));
  assert.ok(m('skills/private/**', 'skills/private/x/y.md'));
  assert.ok(!m('skills/private/**', 'skills/private'));
  assert.ok(m('a/**/x.md', 'a/x.md'));
  assert.ok(m('a/**/x.md', 'a/b/x.md'));
  assert.ok(m('**/secret*', 'a/b/secret.txt'));
  assert.ok(m('**/secret*', 'secret.txt'));
  assert.ok(m('skills/{a,b}/*', 'skills/a/x.md'));
  assert.ok(!m('skills/{a,b}/*', 'skills/c/x.md'));
  assert.ok(m('skills/?.md', 'skills/a.md'));
  assert.ok(!m('skills/?.md', 'skills/ab.md'));
  assert.ok(m('skills/[ab].md', 'skills/a.md'));
  assert.ok(!m('skills/[ab].md', 'skills/c.md'));
  assert.ok(m('skills/*', 'skills/a'));
  assert.ok(!m('skills/*', 'skills/a/b'));
  assert.ok(!m('skills/*', 'skills/.hidden'), 'маска не попадает по hidden-сегмент (dot: false)');
  assert.ok(!m('skills/**', 'skills/a/.hidden'));
  assert.ok(m('skills/.private/**', 'skills/.private/x.md'), 'явная точка в шаблоне работает');
  assert.ok(m('skills/{a*,b}/*', 'skills/a/x.md'), 'маска внутри {a,b}');
  assert.ok(m('skills/**/SKILL.md', 'skills/a/b/SKILL.md'));
  assert.ok(m('**/*.md', 'a/b/c.md'));
});

test('compositionOf: отмеченный предмет, снятый пользовательским `!glob`, получает `+`', () => {
  const entries = compositionOf('skills', ['own-a', 'private/inner'], new Set(['own-a', 'private']), ['!skills/private/**']);
  assert.deepEqual(entries, ['+skills/private/inner'], 'force-include перебивает glob (порядок pi)');
});

test('golden-таблица: наше подмножество совпадает с `minimatch` pi 1.7.0 по всем строкам', () => {
  assert.ok(GOLDEN.length > 40, 'таблица обязана быть содержательной');
  assert.ok(GOLDEN.some((c) => !c.expected), 'в таблице обязаны быть и отрицательные строки');
  for (const c of GOLDEN) {
    assert.ok(globSupported(c.pattern), `классификация маски ${c.pattern}`);
    assert.equal(globToRegExp(c.pattern).test(c.path), c.expected, `${c.pattern} vs ${c.path}`);
  }
});

test('экранирование `\\*`: маска ищет литерал, а не wildcard', () => {
  assert.equal(globToRegExp('skills/\\*').test('skills/*'), true, 'файл по имени `*`');
  assert.equal(globToRegExp('skills/\\*').test('skills/alpha'), false, 'звёздочка не wildcard');
  assert.equal(globToRegExp('skills/a\\*b').test('skills/a*b'), true);
  assert.equal(globToRegExp('skills/a\\*b').test('skills/ab'), false);
});

test('globSupported: extglob (`?(`, `*(`, `+(`, `@(`, `!(`) нашим подмножеством не читается', () => {
  for (const p of ['skills/@(alpha|beta)', 'skills/!(beta)', 'skills/?(alpha)', 'skills/+(alpha)', 'skills/*(alpha)']) {
    assert.equal(globSupported(p), false, p);
  }
  for (const c of EXTGLOB) {
    assert.equal(globSupported(c.pattern), false, c.pattern);
    // совпадения по неразобранной маске pi-env не утверждает: иначе он писал бы, что предмет
    // снят пользователем, хотя маски его не прочитал
    assert.equal(matchesGlobItem(c.pattern, 'skills', c.path.replace(/^skills\//, '')), false, `${c.pattern} vs ${c.path}`);
  }
  // группа не обязана совпадать с предметом, чьё имя буквально похоже на группу: pi по маске
  // `@(alpha|beta)` снимает `alpha` и `beta`, а не файл с именем `@(alpha|beta)`
  assert.equal(matchesGlobItem('skills/@(alpha|beta)', 'skills', '@(alpha|beta)'), false);
  const dir = tmpDir();
  const file = join(dir, 'skills', '@(alpha|beta)', 'SKILL.md');
  mkdirSync(join(dir, 'skills', '@(alpha|beta)'), { recursive: true });
  writeFileSync(file, 'x');
  assert.equal(matchesGlob('skills/@(alpha|beta)', file, dir), false, 'маска-группа не матчит литерал-группу');
});

test('неразборчивый `!glob`: предмет не считается снятым, но `-` и `+` пишутся без доверки к маске', () => {
  // предмет остаётся «включённым» по нашему разбору: pi может скрывать его своей маской,
  // и молча полагаться на неё pi-env не вправе
  assert.equal(itemEnabled(['!skills/!(beta)'], 'skills', 'alpha', tmpDir()), true);
  // неотмеченный предмет получает `-` (если маска его не задевает, без записи он стал бы общим)
  assert.deepEqual(compositionOf('skills', ['alpha', 'own-a'], new Set(['alpha']), ['!skills/!(beta)']),
    ['+skills/alpha', '-skills/own-a'], 'отмеченный — `+`, неотмеченный — `-`');
  // отмеченный получает `+`: pi применяет force-include после исключений, а для незадетого
  // предмета запись пуста
  assert.deepEqual(compositionOf('skills', ['alpha', 'own-a'], new Set(['alpha', 'own-a']), ['!skills/!(beta)']),
    ['+skills/alpha', '+skills/own-a'], 'каждому отмеченному — `+`: на снятие неразобранной маски полагаться нельзя');
});
