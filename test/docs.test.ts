import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const pathOf = (rel: string): string => fileURLToPath(new URL(`../${rel}`, import.meta.url));

// git спрашивается у самого репозитория (cwd — корень), а не у текста файлов: код выхода
// 0 у `check-ignore` означает, что путь правда игнорируется, 1 — что нет, 128 — что git
// не смог (нет репозитория), и это тоже падение теста, а не зелёный пропуск.
const git = (args: string[]): { status: number; stdout: string } => {
  const res = spawnSync('git', args, { cwd: pathOf(''), encoding: 'utf8' });
  assert.ok(res.status !== null, `git ${args.join(' ')} не завершился: ${res.error?.message ?? ''}`);
  return { status: res.status, stdout: res.stdout ?? '' };
};

const repo = (rel: string): string => {
  const path = pathOf(rel);
  assert.ok(existsSync(path), `нет файла ${rel}`);
  return readFileSync(path, 'utf8');
};

import { parseChangelog } from '../src/selfupdate.js';
const DOCS = ['README.md', 'README.ru.md', 'docs/installation.md', 'docs/installation.ru.md',
  'docs/development.md', 'docs/development.ru.md'];

// Рабочие файлы сессий агента в каталоге проекта: Paseo/Flowly (`.paseo/`, `.flowly/`, `paseo.json`),
// Claude Code (`.claude/`), скиллы агентов (`.agents/`). Перечень общий для проверок
// ниже — и строка в `.gitignore`, и опрос git берут из одного массива.
const SESSION_ARTIFACTS = ['.paseo/', '.flowly/', '.agents/', '.claude/', 'paseo.json'];

test('витрина: README.md — английский, русский текст — в README.ru.md', () => {
  const switchLine = '[English](README.md) | [Русский](README.ru.md)';
  assert.ok(repo('README.md').includes(switchLine), 'README.md: нет строки переключения языка');
  assert.ok(repo('README.ru.md').includes(switchLine), 'README.ru.md: нет строки переключения языка');
  assert.match(repo('README.md'), /^# pi-env$/m);
  assert.match(repo('README.md'), /\*\*Requirements:\*\*/);
  assert.match(repo('README.ru.md'), /\*\*Требования:\*\*/);
  assert.doesNotMatch(repo('README.md'), /Требования:/);
  assert.doesNotMatch(repo('README.ru.md'), /\*\*Requirements:\*\*/);
});

test('доки: суффикс .ru только у русских документов', () => {
  assert.match(repo('docs/installation.md'), /^# Installation$/m);
  assert.match(repo('docs/development.md'), /^# Development$/m);
  assert.match(repo('docs/installation.ru.md'), /^# Установка$/m);
  assert.match(repo('docs/development.ru.md'), /^# Разработка$/m);
});

test('демо-GIF: английский в README.md, русский в README.ru.md', () => {
  const main = repo('README.md');
  assert.ok(main.includes('](docs/demo.gif)'), 'README.md: нет английского демо-GIF');
  assert.ok(!main.includes('docs/screenshot.png'), 'README.md: витрина — демо-GIF, без скриншота');
  assert.ok(!repo('README.ru.md').includes('docs/screenshot.png'),
    'README.ru.md: витрина — демо-GIF, без скриншота');
  assert.ok(!main.includes('docs/demo.ru.gif'), 'README.md: не должен показывать русский демо-GIF');
  assert.ok(repo('README.ru.md').includes('](docs/demo.ru.gif)'),
    'README.ru.md: нет русского демо-GIF');
  assert.ok(existsSync(pathOf('docs/demo.gif')), 'нет docs/demo.gif');
  assert.ok(existsSync(pathOf('docs/demo.ru.gif')), 'нет docs/demo.ru.gif');
});

test('относительные ссылки README попадают в npm-тарбол (files)', () => {
  // Реестры (pi.dev, npm) переписывают относительные пути README в
  // cdn.jsdelivr.net/npm/<pkg>@<ver>/<path>, то есть читают тарбол, а не репозиторий:
  // файл, не попавший в `files`, даёт 404 на странице пакета при живом файле в репозитории.
  const pkg = JSON.parse(repo('package.json')) as { files?: string[] };
  const files = (pkg.files ?? []).map((entry) => entry.replace(/^\.\//, '').replace(/\/+$/, ''));
  // npm кладёт эти файлы в тарбол всегда, независимо от `files`
  const always = ['package.json', 'LICENSE', 'README.md', 'README.ru.md'];
  const shipped = (rel: string): boolean =>
    always.includes(rel) || files.some((entry) => rel === entry || rel.startsWith(`${entry}/`));

  for (const file of ['README.md', 'README.ru.md', ...DOCS]) {
    const text = repo(file);
    let i = 0;
    while ((i = text.indexOf('](', i)) >= 0) {
      const end = text.indexOf(')', i + 2);
      const target = text.slice(i + 2, end);
      i = end;
      if (!target || target.startsWith('#') || target.startsWith('mailto:') ||
          target.indexOf('://') > 0) continue;
      const target2 = target.startsWith('./') ? target.slice(2) : target;
      // относительная ссылка внутри docs/ живёт относительно каталога docs/
      const dir = file.indexOf('/') > 0 ? file.slice(0, file.lastIndexOf('/') + 1) : '';
      assert.ok(shipped(dir + target2),
        `${file}: ${target} не попадает в npm-тарбол — добавьте каталог в "files" package.json`);
    }
  }
});

test('ссылки README и docs ведут в существующие файлы', () => {
  for (const file of DOCS) {
    const text = repo(file);
    let i = 0;
    while ((i = text.indexOf('](', i)) >= 0) {
      const end = text.indexOf(')', i + 2);
      const target = text.slice(i + 2, end);
      i = end;
      if (!target || target.startsWith('#') || target.startsWith('mailto:') ||
          target.indexOf('://') > 0) continue;
      const dir = file.indexOf('/') > 0 ? file.slice(0, file.lastIndexOf('/') + 1) : '';
      const target2 = target.startsWith('./') ? target.slice(2) : target;
      assert.ok(existsSync(pathOf(dir + target2)), `${file}: битая ссылка ${target}`);
    }
  }
});

test('доки: корзина окружений — новые модули в перечне и спецификация названа, а не соссылана', () => {
  // `docs/superpowers/` — в `.gitignore` (рабочие артефакты разработки): их нет ни в
  // репозитории, ни в CI. Поэтому доки называют спецификацию текстом, а тест следит, чтобы в
  // доках не появилась ссылка в gitignored-каталог (для читателя репозитория она был бы битой).
  for (const file of ['docs/development.md', 'docs/development.ru.md']) {
    const text = repo(file);
    assert.ok(text.includes('src/trash.ts'), `${file}: нет src/trash.ts в перечне файлов`);
    assert.ok(text.includes('src/state-trash.ts'), `${file}: нет src/state-trash.ts в перечне файлов`);
    assert.ok(text.includes('docs/superpowers/specs/2026-10-24-env-trash-design.md'),
      `${file}: нет упоминания спецификации «Корзина окружений»`);
    assert.ok(!text.includes('](superpowers/'), `${file}: ссылка в gitignored-каталог docs/superpowers/`);
  }
  assert.ok(repo('.gitignore').includes('docs/superpowers/'),
    '`.gitignore` больше не исключает docs/superpowers/ — текст документа про это разошёлся с фактом');
});

test('доки: клонирование окружения — новый модуль в перечне файлов', () => {
  for (const file of ['docs/development.md', 'docs/development.ru.md']) {
    const text = repo(file);
    assert.ok(text.includes('src/state-clone.ts'), `${file}: нет src/state-clone.ts в перечне файлов`);
    assert.ok(text.includes('docs/superpowers/specs/2026-11-19-env-clone-design.md'),
      `${file}: нет упоминания спецификации «Клонирование окружения»`);
    assert.ok(!text.includes('](superpowers/'), `${file}: ссылка в gitignored-каталог docs/superpowers/`);
  }
});

test('спеки и план-доки карточек не версионируются: AGENTS.md ↔ .gitignore ↔ git', () => {
  // Правило из AGENTS.md («Конвенции») держится на двух ничем не связанных фактах: текст
  // буллета и строка в `.gitignore`. Пока тест их не связывает, снятое игнорирование или
  // переезд спек в версионируемый каталог всплывают не здесь, а в очередной карточке
  // «свести документацию к коду». Проверяются оба факта и фактическое поведение git.
  // буллет AGENTS.md намеренно ищется целиком: текст перенесён на несколько строк
  const rule = repo('AGENTS.md').split('\n- ')
    .find((bullet) => bullet.includes('docs/superpowers/') && bullet.includes('.gitignore'));
  assert.ok(rule, 'AGENTS.md: нет буллета, где `docs/superpowers/` и `.gitignore` упомянуты вместе');

  const ignored = repo('.gitignore').split('\n').map((line) => line.trim());
  assert.ok(ignored.includes('docs/superpowers/'),
    '`.gitignore` больше не исключает docs/superpowers/ — правило AGENTS.md разошлось с фактом');

  const probe = 'docs/superpowers/specs/2099-01-01-ignore-guard.md';
  assert.equal(git(['check-ignore', probe]).status, 0,
    `git check-ignore ${probe}: каталог спек перестал игнорироваться`);
  // Контроль, что git спрашивается правильно: версионируемый документ игнорируемым не
  // считается. Без него проверка выше проходит впустую и когда git не в репозитории,
  // и когда игнорируется всё подряд.
  assert.equal(git(['check-ignore', 'docs/development.md']).status, 1,
    'git check-ignore docs/development.md: контроль не сработал, проверка спек ничего не доказывает');
  // Спека, добавленная в индекс (`git add -f`), игнорируемой уже не выглядит и уезжает
  // в коммит — индекс проверяется напрямую.
  assert.equal(git(['ls-files', '--', 'docs/superpowers']).stdout.trim(), '',
    'в индексе есть файлы из docs/superpowers/ — они не должны версионироваться');
});

test('артефакты сессий агента не версионируются: .gitignore ↔ git', () => {
  // В рабочем каталоге проекта живут файлы сессий агента, и в `git status` они выглядят
  // как обычные untracked: снятая строка `.gitignore` не даёт ни одного падения, пока
  // кто-нибудь не сделает `git add -A` (или не закоммитит по списку файлов редактора) —
  // и артефакт сессии уезжает в коммит пакета молча. Поэтому проверяется и строка, и
  // фактическое поведение git.
  const ignored = repo('.gitignore').split('\n').map((line) => line.trim());
  for (const artifact of SESSION_ARTIFACTS) {
    assert.ok(ignored.includes(artifact),
      `'.gitignore' больше не исключает ${artifact} — git add -A утащит артефакт сессии в коммит`);
    assert.equal(git(['check-ignore', artifact]).status, 0,
      `git check-ignore ${artifact}: артефакт сессии перестал игнорироваться`);
  }
  // Правило каталога обязано закрывать и содержимое: важен не только сам каталог.
  // Для .flowly/ это не роскошь: состояние карточек (project.json, ~1.8 МБ) держится в
  // подкаталоге, а его собственный .flowly/.gitignore со «*» может не появиться.
  assert.equal(git(['check-ignore', '.paseo/sessions/2099-01-01-agent.json']).status, 0,
    'git check-ignore .paseo/…: содержимое каталога артефактов перестало игнорироваться');
  assert.equal(git(['check-ignore', '.flowly/project.json']).status, 0,
    'git check-ignore .flowly/…: содержимое каталога Flowly перестало игнорироваться');
  // Контроль, что git спрашивается правильно: версионируемый файл игнорируемым не
  // считается. Без него проверка выше проходит впустую и когда git не в репозитории,
  // и когда игнорируется всё подряд.
  assert.equal(git(['check-ignore', 'package.json']).status, 1,
    'git check-ignore package.json: контроль не сработал, проверка артефактов ничего не доказывает');
  // `git add -f` делает путь отслеживаемым, и правило игнорирования его больше не
  // спасает — индекс проверяется напрямую (как у спек в тесте выше).
  for (const artifact of SESSION_ARTIFACTS) {
    assert.equal(git(['ls-files', '--', artifact]).stdout.trim(), '',
      `в индексе есть ${artifact} — артефакты сессий агента не должны версионироваться`);
  }
});

test('доки: число проверок PTY-регрессии не зашито текстом — счётчик печатает сам прогон', () => {
  // Число растёт с каждым новым хуком `demo/ptycheck.py`, а сверять его в доке нечем:
  // расхождение читается как потерянные проверки (было «52 проверки» при фактических 83,
  // потом «87» в AGENTS.md против «86» в доках разработки). Поэтому счётчик живёт только
  // в выводе прогона («проверок N, падений M»), а доки перечисляют набор проверок.
  // Проверяются обе постановки числа: «87 проверок» и «проверок: 83».
  // Границы слова (`\b`) здесь не годятся: `\w` в JS — ASCII, поэтому после кириллицы
  // границы нет, и формы «проверок/проверки» ловятся только префиксом. Флаг `u` нужен
  // для `\p{L}` во второй постановке.
  const countsCheck = (text: string): string[] =>
    [/\d+\s+(?:провер|check)/gu, /(?:провер|check)\p{L}*\s*:\s*\d+/giu]
      .flatMap((re) => text.match(re) ?? []);

  // Контроль, что предикат не пустой: без него проверка ниже проходила бы впустую на любом тексте.
  for (const sample of ['87 проверок: alt-screen', 'The 86 checks cover', 'проверок: 83, падений: 0']) {
    assert.ok(countsCheck(sample).length > 0, `контроль: «${sample}» не распознано как зашитое число`);
  }
  // Формат вывода прогона, названный в доке, под запрет не попадает: там `N`, а не число.
  assert.deepEqual(countsCheck('итог «проверок N, падений M»'), []);

  for (const file of ['AGENTS.md', ...DOCS]) {
    const hits = countsCheck(repo(file));
    assert.deepEqual(hits, [],
      `${file}: зашито число проверок PTY-регрессии (${hits.join(', ')}) — счётчик печатает сам прогон`);
  }
});

test('чейнджлог: en и ru описывают один набор версий', () => {
  const en = parseChangelog(repo('CHANGELOG.md'));
  const ru = parseChangelog(repo('CHANGELOG.ru.md'));
  assert.ok(en.length > 0, 'CHANGELOG.md не разбирается парсером чейнджлога');
  assert.deepEqual(en.map((e) => e.version), ru.map((e) => e.version));
});

test('README: ru-читатель ведёт на CHANGELOG.ru.md, en — на CHANGELOG.md', () => {
  assert.match(repo('README.ru.md'), /blob\/master\/CHANGELOG\.ru\.md\)/);
  assert.match(repo('README.md'), /blob\/master\/CHANGELOG\.md\)/);
  assert.doesNotMatch(repo('README.md'), /CHANGELOG\.ru\.md/);
});
