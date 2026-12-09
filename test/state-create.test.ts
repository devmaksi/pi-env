import { test } from 'node:test';
import { ROW_MODELS, ROW_STORE, ROW_TOOLS, ROW_PACKAGES, ROW_SKILLS, ROW_MCP, ROW_ACTION, ROW_DELETE, FORM_ROWS, modelRows, PAGE_SIZE } from '../src/state.js';
import assert from 'node:assert';
import { emptyCatalog, initialState, reducer, freshCreate, freshEdit, type AppState, type ReducerCtx } from '../src/state.js';
import type { Catalog, CatalogPkg } from '../src/catalog.js';
import { junkKeys } from './csi-input.js';

/** Контекст reducer: имена окружений + раскладка. */
const rc = (names: string[], two = true): ReducerCtx => ({ envNames: names, twoColumns: two });

/** Курсор на строку формы с индексом row (строки ходят по кругу, считаем от текущего). */
function toRow(s: AppState, row: number): AppState {
  for (let guard = 0; s.create !== null && s.create.cursor !== row && guard < 40; guard++) {
    s = reducer(s, 'down', rc([]));
  }
  return s;
}

const catalog: Catalog = {
  providers: [
    { name: 'cpp', models: [{ id: 'Bonsai-2' }, { id: 'Zed-1' }] },
    { name: 'openai', models: [{ id: 'gpt-4o' }] },
  ],
  tools: [{ name: 'searxng-search.ts', path: '/x/searxng-search.ts' }],
  packages: [
    { source: 'npm:pkg-a', name: 'pkg-a', path: '/p/a', version: '1.0.0', description: 'Пакет A', extensions: ['./index.ts'], skills: [] },
    { source: 'npm:pkg-b', name: 'pkg-b', path: '/p/b', version: '2.0.0', description: null, extensions: ['./exts'], skills: [] },
  ],
  skills: [{ name: 'own-skill', path: '/s/own' }],
  mcp: [],
};

function withCreate(): AppState {
  return { ...initialState(catalog), sub: 'create', create: freshCreate() };
}

test('ввод имени: печатные символы, backspace, caret', () => {
  let s = withCreate();
  for (const ch of 'prod') s = reducer(s, ch, rc([]));
  assert.equal(s.create!.name, 'prod');
  assert.equal(s.create!.caret, 4);
  s = reducer(s, 'backspace', rc([]));
  assert.equal(s.create!.name, 'pro');
  s = reducer(s, 'left', rc([]));
  s = reducer(s, 'left', rc([]));
  s = reducer(s, 'X', rc([]));
  assert.equal(s.create!.name, 'pXro');
  assert.equal(s.create!.caret, 2);
});

test('caret не выходит за границы имени', () => {
  let s = withCreate();
  s = reducer(s, 'a', rc([]));
  s = reducer(s, 'left', rc([]));
  s = reducer(s, 'left', rc([]));
  assert.equal(s.create!.caret, 0);
  s = reducer(s, 'right', rc([]));
  s = reducer(s, 'right', rc([]));
  s = reducer(s, 'right', rc([]));
  assert.equal(s.create!.caret, 1);
});

test('длина имени ограничена 40', () => {
  let s = withCreate();
  for (const ch of 'a'.repeat(45)) s = reducer(s, ch, rc([]));
  assert.equal(s.create!.name.length, 40);
});

test('навигация по форме и переход в списки', () => {
  let s = withCreate();
  s = reducer(s, 'down', rc([]));
  assert.equal(s.create!.cursor, 1);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'providers');
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.create!.view, 'form');
  assert.equal(s.create!.cursor, 1);
  s = toRow(s, ROW_TOOLS);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'tools');
  s = reducer(s, 'esc', rc([]));
  s = toRow(s, ROW_PACKAGES);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'packages');
  s = reducer(s, 'esc', rc([]));
  s = toRow(s, ROW_SKILLS);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'skills');
});

test('провайдер → модель в два шага', () => {
  let s = withCreate();
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'enter', rc([])); // providers
  assert.equal(s.create!.view, 'providers');
  s = reducer(s, 'enter', rc([])); // cpp
  assert.equal(s.create!.provider, 'cpp');
  assert.equal(s.create!.view, 'models');
  assert.equal(s.create!.cursor, 0);
  s = reducer(s, 'down', rc([])); // Zed-1
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.model, 'Zed-1');
  assert.equal(s.create!.view, 'form');
  assert.equal(s.create!.cursor, 1);
});

test('повторный выбор провайдера сбрасывает модель', () => {
  let s = withCreate();
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, 'enter', rc([])); // cpp
  s = reducer(s, 'esc', rc([])); // providers
  s = reducer(s, 'esc', rc([])); // form
  s = reducer(s, 'enter', rc([])); // providers again
  s = reducer(s, 'enter', rc([])); // cpp again
  assert.equal(s.create!.provider, null);
  assert.equal(s.create!.model, null);
  assert.equal(s.create!.view, 'form');
});

test('toggle инструментов/пакетов/скиллов по Space и Enter', () => {
  let s = toRow(withCreate(), ROW_TOOLS);
  s = reducer(s, 'enter', rc([])); // tools
  s = reducer(s, 'space', rc([]));
  assert.deepEqual(s.create!.tools, ['searxng-search.ts']);
  s = reducer(s, 'space', rc([]));
  assert.deepEqual(s.create!.tools, []);
  s = reducer(s, 'enter', rc([]));
  assert.deepEqual(s.create!.tools, ['searxng-search.ts']);
  s = reducer(s, 'esc', rc([]));
  s = toRow(s, ROW_PACKAGES);
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, 'down', rc([])); // pkg-b
  s = reducer(s, 'enter', rc([]));
  assert.deepEqual(s.create!.packages, ['npm:pkg-b']);
  s = reducer(s, 'esc', rc([]));
  s = toRow(s, ROW_SKILLS);
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, 'space', rc([]));
  assert.deepEqual(s.create!.skills, ['own-skill']);
});

test('списки пустые — Enter/Space ничего не делают', () => {
  const s = { ...initialState({ ...catalog, tools: [] }), sub: 'create' as const, create: freshCreate() };
  let t = toRow(s, ROW_TOOLS);
  t = reducer(t, 'enter', rc([])); // tools (пусто)
  assert.equal(t.create!.view, 'tools');
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.tools, []);
  t = reducer(t, 'esc', rc([]));
  assert.equal(t.create!.view, 'form');
});

test('списки: курсор зациклен', () => {
  let s = toRow(withCreate(), ROW_PACKAGES);
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, 'up', rc([]));
  assert.equal(s.create!.cursor, 2); // заходит на строку «Обновить все»
  s = reducer(s, 'down', rc([]));
  assert.equal(s.create!.cursor, 0);
});

test('отправка: валидное имя → submitting', () => {
  let s = withCreate();
  for (const ch of 'prod') s = reducer(s, ch, rc([]));
  s = reducer(s, 'up', rc([])); // row 5 (зациклен)
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'submitting');
});

test('отправка: пустое имя → ошибка', () => {
  let s = withCreate();
  s = toRow(s, ROW_ACTION);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'form');
  assert.match(s.create!.error!, /имя/i);
});

test('отправка: имя совпадает с существующим → ошибка', () => {
  let s = withCreate();
  for (const ch of 'env0') s = reducer(s, ch, rc([]));
  s = reducer(s, 'up', rc([])); // row 5
  s = reducer(s, 'enter', rc(['env0']));
  assert.match(s.create!.error!, /уже есть/i);
});

test('create-result: успех → done, ошибка → error', () => {
  let s = withCreate();
  for (const ch of 'prod') s = reducer(s, ch, rc([]));
  s = reducer(s, 'up', rc([])); // row 5
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, { type: 'create-result', ok: false, message: 'Батя' }, rc([]));
  assert.equal(s.create!.view, 'form');
  assert.equal(s.create!.error, 'Батя');
  s = reducer(s, 'enter', rc([])); // ещё раз
  s = reducer(s, { type: 'create-result', ok: true, message: '/root/prod' }, rc([]));
  assert.equal(s.create!.done, '/root/prod');
  assert.equal(s.create!.error, null);
  // «Готово» — Enter закрывает
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.sub, null);
  assert.equal(s.create, null);
});

test('ESC из формы создания закрывает суб-экран', () => {
  const s = withCreate();
  const next = reducer(s, 'esc', rc([]));
  assert.equal(next.sub, null);
  assert.equal(next.create, null);
});

test('ESC из submitting отменяет отправление', () => {
  let s = withCreate();
  for (const ch of 'prod') s = reducer(s, ch, rc([]));
  s = reducer(s, 'up', rc([])); // row 5
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'submitting');
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.create!.view, 'form');
});

test('ввод имени не влияет при курсоре вне строки имени', () => {
  let s = withCreate();
  s = reducer(s, 'down', rc([])); // row 1
  s = reducer(s, 'a', rc([]));
  assert.equal(s.create!.name, '');
});

function openPackages(s: AppState): AppState {
  let t = toRow(s, ROW_PACKAGES);
  t = reducer(t, 'enter', rc([]));
  assert.equal(t.create!.view, 'packages');
  return t;
}

test('packages: кнопка «Обновить все» в конце списка, Enter → updating, Esc назад', () => {
  let s = openPackages(withCreate());
  s = reducer(s, 'down', rc([])); // pkg-b
  s = reducer(s, 'down', rc([])); // кнопка
  assert.equal(s.create!.cursor, 2);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'updating');
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.equal(s.create!.cursor, 0);
});

test('packages: X → confirm-remove → removing; Esc отменяет', () => {
  let s = openPackages(withCreate());
  s = reducer(s, 'x', rc([]));
  assert.equal(s.create!.view, 'confirm-remove');
  assert.equal(s.create!.removing, 'pkg-a');
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.equal(s.create!.removing, null);
  s = reducer(s, 'X', rc([])); // верхний регистр тоже
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'removing');
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.equal(s.create!.removing, 'pkg-a'); // процесс идёт — имя храним до результата
});

test('packages: X на строке кнопки ничего не делает', () => {
  let s = openPackages(withCreate());
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'down', rc([])); // строка кнопки
  s = reducer(s, 'x', rc([]));
  assert.equal(s.create!.view, 'packages');
});

test('remove-result: ошибка → error, успех → пакет снят с отметок', () => {
  let s = openPackages(withCreate());
  s = reducer(s, 'enter', rc([])); // отметить pkg-a
  s = reducer(s, 'x', rc([]));
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, { type: 'remove-result', ok: false, message: 'нет сети' }, rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.equal(s.create!.removing, null);
  assert.deepEqual(s.create!.packages, ['npm:pkg-a']);
  assert.equal(s.create!.error, 'нет сети');
  s = reducer(s, 'x', rc([]));
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, { type: 'remove-result', ok: true, message: 'pkg-a' }, rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.equal(s.create!.cursor, 0);
  assert.equal(s.create!.removing, null);
  assert.deepEqual(s.create!.packages, []);
  assert.equal(s.create!.error, null);
});

test('поздний remove-result после Esc применяется безопасно', () => {
  let s = openPackages(withCreate());
  s = reducer(s, 'enter', rc([])); // pkg-a
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'enter', rc([])); // pkg-b
  s = reducer(s, 'up', rc([]));
  s = reducer(s, 'x', rc([]));
  s = reducer(s, 'enter', rc([]));
  s = reducer(s, 'esc', rc([])); // ушли, процесс ещё идёт
  s = reducer(s, { type: 'remove-result', ok: true, message: 'pkg-a' }, rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.deepEqual(s.create!.packages, ['npm:pkg-b']);
});

test('update-result: успех → к списку, ошибка → error', () => {
  let s = openPackages(withCreate());
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'updating');
  s = reducer(s, { type: 'update-result', ok: false, message: 'нет сети' }, rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.equal(s.create!.error, 'нет сети');
});

test('updates-result scope=main: карта latest и статус проверки', () => {
  let s = withCreate();
  assert.equal(s.pkgCheck, 'idle');
  s = reducer(s, { type: 'updates-result', ok: true, latest: { 'pkg-a': '2.0.0' }, scope: 'main' }, rc([]));
  assert.equal(s.pkgCheck, 'done');
  assert.deepEqual(s.pkgLatest, { 'pkg-a': '2.0.0' });
  s = reducer(s, { type: 'updates-result', ok: false, latest: {}, scope: 'main' }, rc([]));
  assert.equal(s.pkgCheck, 'error');
  assert.deepEqual(s.pkgLatest, { 'pkg-a': '2.0.0' });
});

test('updates-result scope=create: карта latest и статус — в состояние формы', () => {
  let s = withCreate();
  s = reducer(s, { type: 'updates-result', ok: true, latest: { 'env-pkg': '2.0.0' }, scope: 'create' }, rc([]));
  assert.equal(s.create!.check, 'done');
  assert.deepEqual(s.create!.latest, { 'env-pkg': '2.0.0' });
  // верхний уровень не тронут
  assert.equal(s.pkgCheck, 'idle');
  assert.deepEqual(s.pkgLatest, {});
});

test('updates-result scope=create: без открытой формы — результат игнорируется', () => {
  const s = initialState(catalog);
  const next = reducer(s, { type: 'updates-result', ok: true, latest: { 'x': '1' }, scope: 'create' }, rc([]));
  assert.equal(next.create, null);
  assert.equal(next.pkgCheck, 'idle');
  assert.deepEqual(next.pkgLatest, {});
});

test('freshEdit: пакеты — источники, legacy-имя нормализуется, чужой остаётся', () => {
  const c = freshEdit('dev', { packages: ['npm:pkg-a', 'pkg-b', 'npm:env-only'] }, catalog);
  assert.deepEqual(c.packages, ['npm:pkg-a', 'npm:pkg-b', 'npm:env-only']);
  assert.equal(c.mode, 'edit');
  assert.equal(c.origName, 'dev');
});

test('freshEdit: коллизирующий скилл предмечается только по своему каталогу', () => {
  const skills = [{ name: 'dup', path: '/a/skills/dup' }, { name: 'pkg-b/dup', path: '/b/skills/dup' }];
  const both = freshEdit('dev', { skills: ['skills/dup', 'skills/pkg-b-dup'] }, { ...catalog, skills });
  assert.deepEqual(both.skills, ['dup', 'pkg-b/dup']);
  const off = freshEdit('dev', { skills: ['skills/dup'] }, { ...catalog, skills });
  assert.deepEqual(off.skills, ['dup']);
});

test('edit packages: строки env-only и кнопка «Установить» в конце', () => {
  let s: AppState = { ...initialState(catalog), sub: 'create' as const, create: freshEdit('dev', { packages: ['npm:env-only'] }, catalog) };
  s = openPackages(s);
  // строки: pkg-a(0), pkg-b(1), env-only(2), Обновить все(3), Установить(4)
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'down', rc([]));
  s = reducer(s, 'down', rc([]));
  assert.equal(s.create!.cursor, 3);
  s = reducer(s, 'down', rc([]));
  assert.equal(s.create!.cursor, 4);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'install');
  assert.equal(s.create!.installStatus, 'loading');
});

test('create packages: строки «Установить» нет', () => {
  let s = openPackages(withCreate());
  s = reducer(s, 'down', rc([])); // pkg-b
  s = reducer(s, 'down', rc([])); // «Обновить все»
  assert.equal(s.create!.cursor, 2);
  s = reducer(s, 'down', rc([])); // цикл — «Установить» нет
  assert.equal(s.create!.cursor, 0);
});

test('install: навигация, Enter → installing, результат ok → packages с sources', () => {
  const items: CatalogPkg[] = [
    { name: 'pi-a', types: ['extension'], downloads: 5, description: null, author: null },
    { name: 'pi-b', types: ['skill'], downloads: 9, description: null, author: null },
  ];
  let s: AppState = {
    ...initialState(catalog),
    sub: 'create' as const,
    create: { ...freshEdit('dev', {}, catalog), view: 'install' as const, installCatalog: items, installStatus: 'ready' as const },
  };
  s = reducer(s, 'down', rc([]));
  assert.equal(s.create!.cursor, 1);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'installing');
  assert.equal(s.create!.installing, 'pi-b');
  s = reducer(s, { type: 'install-result', ok: true, message: 'npm:pi-b', sources: ['npm:env-only', 'npm:pi-b'] }, rc([]));
  assert.equal(s.create!.view, 'packages');
  assert.deepEqual(s.create!.packages, ['npm:env-only', 'npm:pi-b']);
  assert.equal(s.create!.cursor, 0);
  assert.equal(s.create!.installing, null);
});

test('install-result: ошибка → в install с сообщением', () => {
  const s = {
    ...initialState(catalog),
    sub: 'create' as const,
    create: { ...freshEdit('dev', {}, catalog), view: 'installing' as const, installing: 'pi-a' },
  };
  const t = reducer(s, { type: 'install-result', ok: false, message: 'нет сети' }, rc([]));
  assert.equal(t.create!.view, 'install');
  assert.equal(t.create!.error, 'нет сети');
  assert.equal(t.create!.installing, null);
});

test('install: поиск фильтрует каталог, Backspace стирает, Enter — отфильтрованное', () => {
  const items: CatalogPkg[] = [
    { name: 'pi-a', types: [], downloads: 0, description: null, author: null },
    { name: 'pi-b', types: [], downloads: 0, description: null, author: null },
    { name: 'obsidian', types: [], downloads: 0, description: null, author: null },
  ];
  let s: AppState = {
    ...initialState(catalog),
    sub: 'create',
    create: { ...freshEdit('dev', {}, catalog), view: 'install' as const, installCatalog: items, installStatus: 'ready' as const },
  };
  s = reducer(s, 'o', rc([]));
  assert.equal(s.create!.query, 'o');
  s = reducer(s, 'backspace', rc([]));
  assert.equal(s.create!.query, '');
  s = reducer(s, 'p', rc([])); // 'p' → [pi-a, pi-b]
  s = reducer(s, 'i', rc([]));
  s = reducer(s, 'down', rc([])); // курсор 1
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'installing');
  assert.equal(s.create!.installing, 'pi-b');
});

// Карточка «Текстовые поля молча игнорируют не-ASCII ввод»: поиск каталога пакетов
// в форме окружения принимал только ASCII.
test('install: кириллица в поиске каталога попадает в строку запроса', () => {
  const items: CatalogPkg[] = [{ name: 'пакет-а', types: [], downloads: 0, description: null, author: null }];
  let s: AppState = {
    ...initialState(catalog),
    sub: 'create',
    create: { ...freshEdit('dev', {}, catalog), view: 'install' as const, installCatalog: items, installStatus: 'ready' as const },
  };
  for (const ch of 'пакет') s = reducer(s, ch, rc([]));
  assert.equal(s.create!.query, 'пакет', 'поле поиска проглотило не-ASCII');
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.installing, 'пакет-а');
});

// Находка 1 ревью 575c74e: поиск каталога в форме окружения стирал символ по
// кодовому блоку — после эмодзи в запросе оставался невидимый одиночный суррогат.
test('install: Backspace в поиске стирает символ вне BMP целиком', () => {
  const items: CatalogPkg[] = [{ name: 'пакет-а', types: [], downloads: 0, description: null, author: null }];
  let s: AppState = {
    ...initialState(catalog),
    sub: 'create',
    create: { ...freshEdit('dev', {}, catalog), view: 'install' as const, installCatalog: items, installStatus: 'ready' as const },
  };
  s = reducer(s, '😀', rc([]));
  s = reducer(s, 'x', rc([]));
  assert.equal(s.create!.query, '😀x');
  s = reducer(s, 'backspace', rc([]));
  assert.equal(s.create!.query, '😀');
  assert.ok(s.create!.query.isWellFormed(), 'в запросе остался одиночный суррогат');
  s = reducer(s, 'backspace', rc([]));
  assert.equal(s.create!.query, '', 'эмодзи стёрт целиком');
});

test('форма основного агента: строки формы без «Удалить»', async () => {
  const { formRows, FORM_ROWS } = await import('../src/state.js');
  assert.equal(formRows('edit', true), FORM_ROWS);
  assert.equal(formRows('edit'), FORM_ROWS + 1);
  assert.equal(formRows('create', true), FORM_ROWS);
});

test('форма основного агента: имя не редактируется, каретка ←/→ ходит', () => {
  const c = freshEdit('agent', {}, catalog, [], true);
  assert.equal(c.main, true);
  const st: AppState = { ...initialState(catalog), sub: 'create', create: { ...c, caret: 5 } };
  const typed = reducer(st, 'x', rc([]));
  assert.equal(typed.create!.name, 'agent');
  const back = reducer(typed, 'backspace', rc([]));
  assert.equal(back.create!.name, 'agent');
  const moved = reducer(back, 'left', rc([]));
  assert.equal(moved.create!.caret, 4);
});

test('форма основного агента: Enter на «Сохранить» отправляет исходное имя', () => {
  const c = { ...freshEdit('agent', {}, catalog, [], true), cursor: ROW_ACTION };
  const st: AppState = { ...initialState(catalog), sub: 'create', create: c };
  const next = reducer(st, 'enter', rc(['agent']));
  assert.equal(next.create!.view, 'submitting');
  assert.equal(next.create!.name, 'agent');
  assert.equal(next.create!.error, null);
});

test('строки формы: «Модели» и «Хранилище» идут сразу за «Моделью»', () => {
  assert.equal(ROW_MODELS, 2);
  assert.equal(ROW_STORE, 3);
  assert.equal(ROW_TOOLS, 4);
  assert.equal(ROW_PACKAGES, 5);
  assert.equal(ROW_SKILLS, 6);
  assert.equal(ROW_MCP, 7);
  assert.equal(ROW_ACTION, 8);
  assert.equal(ROW_DELETE, 9);
  assert.equal(FORM_ROWS, 9);
});

const editModels = (): AppState => ({
  ...initialState(catalog), sub: 'create' as const,
  create: freshEdit('e1', { defaultProvider: 'cpp', defaultModel: 'Bonsai-2' }, catalog, [], false, true, true, false, ['cpp/Bonsai-2']),
});

test('пикер моделей: Enter на «Модели» открывает список, Space отмечает ссылку', () => {
  let s = editModels();
  for (let i = 0; i < ROW_MODELS; i++) s = reducer(s, 'down', rc([]));
  assert.equal(s.create!.cursor, ROW_MODELS);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'model-list');
  s = reducer(s, 'down', rc([]));                     // cpp/Zed-1
  s = reducer(s, 'space', rc([]));
  assert.deepEqual(s.create!.modelsSel, ['cpp/Bonsai-2', 'cpp/Zed-1']);
  assert.equal(s.create!.modelsTouched, true);
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.create!.view, 'form');
  assert.equal(s.create!.cursor, ROW_MODELS);
  assert.deepEqual(s.create!.modelsSel, ['cpp/Bonsai-2', 'cpp/Zed-1']);
});


test('пикер моделей: модель по умолчанию не снимается', () => {
  let s = editModels();
  for (let i = 0; i < ROW_MODELS; i++) s = reducer(s, 'down', rc([]));
  s = reducer(s, 'enter', rc([]));                     // курсор на cpp/Bonsai-2 (модель по умолчанию)
  assert.equal(s.create!.view, 'model-list');
  s = reducer(s, 'space', rc([]));
  assert.deepEqual(s.create!.modelsSel, ['cpp/Bonsai-2']);
});

test('пикер моделей: сохранённая ссылка вне каталога помечена и снимается', () => {
  const s0 = {
    ...initialState(catalog), sub: 'create' as const,
    create: freshEdit('e1', { defaultProvider: 'cpp', defaultModel: 'Bonsai-2' }, catalog, [], false, true, true, false, ['cpp/Bonsai-2', 'gone/model-x']),
  };
  const rows = modelRows(s0.create!, catalog.providers);
  assert.deepEqual(rows.map((r) => [r.ref, r.missing]), [
    ['cpp/Bonsai-2', false], ['cpp/Zed-1', false], ['openai/gpt-4o', false], ['gone/model-x', true],
  ]);
  let s = toRow(s0, ROW_MODELS);
  s = reducer(s, 'enter', rc([]));
  for (let i = 0; i < 3; i++) s = reducer(s, 'down', rc([]));   // к ссылке вне каталога
  s = reducer(s, 'space', rc([]));
  assert.deepEqual(s.create!.modelsSel, ['cpp/Bonsai-2']);
});

test('строка «Хранилище»: Enter при выключенном — подтверждение, Enter в подтверждении — операция', () => {
  let s: AppState = { ...initialState(catalog), sub: 'create' as const, create: freshEdit('e1', {}, catalog, [], false, false) };
  for (let i = 0; i < ROW_STORE; i++) s = reducer(s, 'down', rc([]));
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'store-confirm');
  assert.equal(s.create!.store, false);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'store-op');
  s = reducer(s, 'esc', rc([]));                       // процесс не отменяется клавишами формы
  assert.equal(s.create!.view, 'store-op');
});

test('строка «Хранилище»: Enter при включённом — подтверждение выключения, не мгновенная операция', () => {
  let s: AppState = { ...initialState(catalog), sub: 'create' as const, create: freshEdit('e1', {}, catalog, [], false, true) };
  for (let i = 0; i < ROW_STORE; i++) s = reducer(s, 'down', rc([]));
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.create!.view, 'store-confirm');
  s = reducer(s, 'enter', rc([]));                       // подтверждение — и только тогда операция
  assert.equal(s.create!.view, 'store-op');
  assert.equal(s.create!.store, true);
});

test('создание окружения: хранилище включено по умолчанию, выбор моделей пуст', () => {
  const c = freshCreate();
  assert.equal(c.store, true);
  assert.deepEqual(c.modelsSel, []);
  assert.equal(c.modelsTouched, false);
});

test('create-open: обычно хранилище включено, «из основного» — выключено', () => {
  const ctx = rc([]);
  assert.equal(reducer(initialState(), { type: 'create-open' }, ctx).create!.store, true);
  assert.equal(reducer(initialState(), { type: 'create-open', fromMain: true }, ctx).create!.store, false);
});

test('create-open: пикер «Модели» получает каталог, store-result ставит storeTouched', () => {
  const cat = { ...emptyCatalog(), providers: [{ name: 'P', models: [{ id: 'm' }] }] };
  const st = reducer(initialState(cat), { type: 'create-open' }, rc([]));
  assert.deepEqual(st.create!.modelCatalog.map((x) => x.name), ['P']);
  const after = reducer(st, { type: 'store-result', ok: true, message: '', store: false, storeRoots: false }, rc([]));
  assert.equal(after.create!.storeTouched, true);
  assert.equal(after.create!.store, false);
});

// Печатный ввод регистр сохраняет: подсказки кадра обещают заглавные клавиши, но в поле
// имени формы заглавная буква обязана оставаться буквой имени.
test('имя формы: E/C/X/S/R в верхнем регистре — печатный символ, а не горячая клавиша', () => {
  let s = withCreate();
  for (const ch of ['E', 'C', 'X', 'S', 'R', 'e']) s = reducer(s, ch, rc([]));
  assert.equal(s.create!.name, 'ECXSRe');
  assert.equal(s.create!.caret, 6);
  assert.equal(s.create!.view, 'form'); // суб-экран не переключился
  assert.equal(s.sub, 'create');
});

test('окно установки: X/S/R/E в обоих регистрах — символы поиска, пакет не удаляется', () => {
  const items: CatalogPkg[] = [
    { name: 'pi-a', types: [], downloads: 0, description: null, author: null },
    { name: 'pi-b', types: [], downloads: 0, description: null, author: null },
  ];
  let s: AppState = {
    ...initialState(catalog),
    sub: 'create',
    create: { ...freshEdit('dev', {}, catalog), view: 'install' as const, installCatalog: items, installStatus: 'ready' as const },
  };
  for (const ch of ['X', 'x', 'S', 'R', 'E']) s = reducer(s, ch, rc([]));
  assert.equal(s.create!.query, 'XxSRE');
  assert.equal(s.create!.view, 'install');
  assert.equal(s.create!.installing, null, 'буква не должна запускать установку/удаление');
});

// Карточка «Unhandled escape sequences inject junk characters into text fields»: четвёртое и
// пятое поле (имя формы и поиск каталога в форме) страдали от тех же байт CSI: `Delete` → `~`,
// `Shift+Right` → `;`, `5`, `C`. Цепочка проверяется целиком: байты → `parseKeys` → `reducer`.
test('имя формы: байты CSI не попадают в значение (цепочка parseKeys → reducer)', () => {
  let s = withCreate();
  for (const ch of 'prod') s = reducer(s, ch, rc([]));
  for (const k of junkKeys()) s = reducer(s, k, rc([]));
  assert.equal(s.create!.name, 'prod', 'в имя окружения попали байты escape-последовательности');
  assert.equal(s.create!.caret, 4, 'каретка уехала без клавиши');
});

test('install: байты CSI не попадают в поиск каталога (цепочка parseKeys → reducer)', () => {
  const items: CatalogPkg[] = [{ name: 'пакет-а', types: [], downloads: 0, description: null, author: null }];
  let s: AppState = {
    ...initialState(catalog),
    sub: 'create',
    create: { ...freshEdit('dev', {}, catalog), view: 'install' as const, installCatalog: items, installStatus: 'ready' as const },
  };
  for (const ch of 'пакет') s = reducer(s, ch, rc([]));
  for (const k of junkKeys()) s = reducer(s, k, rc([]));
  assert.equal(s.create!.query, 'пакет', 'в поиск попали байты escape-последовательности');
});

// Карточка «Привязать delete/home/end/pageup/pagedown в текстовых полях»: имя формы — второе
// поле с кареткой. Мутация «Delete == Backspace» роняет Delete-assert: при каретке 1 после
// 'left' Backspace стёр бы 'b', а Delete — 'c'.
test('имя формы: Home/End двигают каретку, Delete стирает символ после каретки', () => {
  let s = withCreate();
  for (const ch of 'abc') s = reducer(s, ch, rc([]));
  s = reducer(s, 'left', rc([]));
  s = reducer(s, 'left', rc([]));
  s = reducer(s, 'delete', rc([]));
  assert.equal(s.create!.name, 'ac', 'Delete стёр символ до каретки — это Backspace');
  assert.equal(s.create!.caret, 1, 'каретка Delete остаётся на месте');
  s = reducer(s, 'home', rc([]));
  assert.equal(s.create!.caret, 0);
  s = reducer(s, 'end', rc([]));
  assert.equal(s.create!.caret, 2);
  const atEnd = reducer(s, 'delete', rc([]));
  assert.equal(atEnd.create!.name, 'ac', 'в конце строки Delete — ничего');
});

test('имя основного агента: Home/End каретку двигают, Delete имя не стирает', () => {
  const s0: AppState = {
    ...initialState(catalog), sub: 'create',
    create: freshEdit('agent', {}, catalog, [], true, false, false, false, [], catalog.providers),
  };
  const h = reducer(s0, 'home', rc([]));
  assert.equal(h.create!.caret, 0, 'каретка основного имени ходит, как у ←/→');
  const e = reducer(h, 'end', rc([]));
  assert.equal(e.create!.caret, 'agent'.length);
  const d = reducer(e, 'delete', rc([]));
  assert.equal(d.create!.name, 'agent', 'Delete отредактировал нередактируемое имя основного агента');
});

// Пятое поле — поиск каталога в окне установки: каретки в нём нет (Backspace стирает перед
// «кареткой» — концом строки), поэтому Delete/Home/End значение не меняют.
test('install: Delete/Home/End не меняют запрос каталога (каретки в поле поиска нет)', () => {
  const items: CatalogPkg[] = [{ name: 'пакет-а', types: [], downloads: 0, description: null, author: null }];
  let s: AppState = {
    ...initialState(catalog),
    sub: 'create',
    create: { ...freshEdit('dev', {}, catalog), view: 'install' as const, installCatalog: items, installStatus: 'ready' as const },
  };
  for (const ch of 'пак') s = reducer(s, ch, rc([]));
  for (const k of ['delete', 'home', 'end']) s = reducer(s, k, rc([]));
  assert.equal(s.create!.query, 'пак');
});

test('форма: PgUp/PgDn шагают строками формы (зажим по границам)', () => {
  const n = FORM_ROWS;
  let s = withCreate();
  s = reducer(s, 'pagedown', rc([]));
  assert.equal(s.create!.cursor, Math.min(PAGE_SIZE, n - 1));
  s = reducer(s, 'pageup', rc([]));
  assert.equal(s.create!.cursor, 0);
});

test('пикер инструментов: PgUp/PgDn шагают на PAGE_SIZE, граница — зажим, не круг', () => {
  const many: Catalog = {
    ...catalog,
    tools: Array.from({ length: 12 }, (_, i) => ({ name: `t${i}.ts`, path: `/x/t${i}.ts` })),
  };
  let s: AppState = { ...initialState(many), sub: 'create', create: { ...freshCreate(), view: 'tools', cursor: 0 } };
  s = reducer(s, 'pagedown', rc([]));
  assert.equal(s.create!.cursor, PAGE_SIZE);
  s = reducer(s, 'pagedown', rc([]));
  assert.equal(s.create!.cursor, 11);
  s = reducer(s, 'pageup', rc([]));
  assert.equal(s.create!.cursor, 1);
  s = reducer(s, 'pageup', rc([]));
  assert.equal(s.create!.cursor, 0);
  s = reducer(s, 'pageup', rc([]));
  assert.equal(s.create!.cursor, 0, 'граница удерживается');
});

test('пикер моделей: PgDn зажимает курсор границей списка', () => {
  const rows = modelRows({ ...freshCreate({ modelCatalog: catalog.providers }) });
  assert.ok(rows.length >= 3, 'фикстура обязана давать список, где виден зажим');
  let s: AppState = { ...initialState(catalog), sub: 'create', create: { ...freshCreate({ modelCatalog: catalog.providers }), view: 'model-list', cursor: 0 } };
  s = reducer(s, 'pagedown', rc([]));
  assert.equal(s.create!.cursor, Math.min(PAGE_SIZE, rows.length - 1));
});

test('список MCP формы: PgUp/PgDn шагают серверами на страницу', () => {
  const many: Catalog = {
    ...catalog,
    mcp: Array.from({ length: 12 }, (_, i) => ({ name: `s${i}`, type: 'stdio' as const, command: 'x', args: [], env: {}, headers: {} })),
  };
  let s: AppState = { ...initialState(many), sub: 'create', create: { ...freshCreate(), view: 'mcp', cursor: 0 } };
  s = reducer(s, 'pagedown', rc([]));
  assert.equal(s.create!.cursor, PAGE_SIZE);
  s = reducer(s, 'pageup', rc([]));
  assert.equal(s.create!.cursor, 0);
});

// --- строки промптов и тем: только для связанных корней ---

const linkedMarks = {
  tools: ['searxng-search.ts'],
  skills: ['own-skill'],
  prompts: ['deploy.md'],
  themes: ['dark.json'],
  promptItems: ['deploy.md'],
  themeItems: ['dark.json'],
  promptsLinked: true,
  themesLinked: true,
};

test('freshEdit: отметки промптов и тем приходят из marks, без marks — пустышки', () => {
  const c = freshEdit('dev', {}, catalog, [], false, true, true, false, [], catalog.providers, linkedMarks);
  assert.deepEqual(c.prompts, ['deploy.md']);
  assert.deepEqual(c.themes, ['dark.json']);
  assert.deepEqual(c.promptItems, ['deploy.md']);
  assert.deepEqual(c.themeItems, ['dark.json']);
  assert.equal(c.promptsLinked, true);
  assert.equal(c.themesLinked, true);
  assert.equal(c.artifactsLinked, true);
  const plain = freshEdit('dev', {}, catalog);
  assert.deepEqual(plain.prompts, []);
  assert.deepEqual(plain.promptItems, []);
  assert.deepEqual(plain.themeItems, []);
  assert.equal(plain.promptsLinked, false);
  assert.equal(plain.themesLinked, false);
});

test('formRows с двумя дополнительными строками: промпты, темы, действие, удаление', async () => {
  const { formRows, rowPrompts, rowThemes, rowAction, rowDelete, ROW_PROMPTS, ROW_THEMES, ROW_ACTION, ROW_DELETE } = await import('../src/state.js');
  assert.equal(formRows('edit', false, 0), FORM_ROWS + 1);
  assert.equal(formRows('edit', false, 1), FORM_ROWS + 2);
  assert.equal(formRows('edit', false, 2), FORM_ROWS + 3);
  assert.equal(formRows('create', false, 2), FORM_ROWS + 2);
  const c = freshEdit('dev', {}, catalog, [], false, true, true, false, [], catalog.providers, linkedMarks);
  assert.equal(rowPrompts(c), ROW_PROMPTS);
  assert.equal(rowPrompts(c), 7);
  assert.equal(rowThemes(c), ROW_THEMES);
  assert.equal(rowAction(c), ROW_ACTION + 2);
  assert.equal(rowDelete(c), ROW_DELETE + 2);
});

test('форма связанной: Enter открывает пикеры промптов и тем, Space отмечает, Esc на строку', () => {
  const s: AppState = { ...initialState(catalog), sub: 'create' as const, create: freshEdit('dev', {}, catalog, [], false, true, true, false, [], catalog.providers, linkedMarks) };
  let t: AppState = s;
  for (let i = 0; t.create!.cursor < 7; i++) t = reducer(t, 'down', rc([]));
  assert.equal(t.create!.cursor, 7);
  t = reducer(t, 'enter', rc([]));
  assert.equal(t.create!.view, 'prompts');
  assert.deepEqual(t.create!.prompts, ['deploy.md']);
  t = reducer(t, 'enter', rc([]));                                   // toggle off
  assert.deepEqual(t.create!.prompts, []);
  t = reducer(t, 'esc', rc([]));
  assert.equal(t.create!.view, 'form');
  assert.equal(t.create!.cursor, 7);
  t = reducer(t, 'down', rc([]));                                     // темы
  assert.equal(t.create!.cursor, 8);
  t = reducer(t, 'enter', rc([]));
  assert.equal(t.create!.view, 'themes');
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.themes, []);
  t = reducer(t, 'esc', rc([]));
  assert.equal(t.create!.view, 'form');
  assert.equal(t.create!.cursor, 8);
  // действие — строка 10 (промпты/темы подвинули её с 8 на 10)
  t = toRow(t, 10);
  assert.equal(t.create!.cursor, 10);
});

test('форма без связанных корней: строки промптов и тем не появляются', () => {
  const s: AppState = { ...initialState(catalog), sub: 'create' as const, create: freshEdit('dev', {}, catalog, [], false, false, false, false, [], catalog.providers) };
  let t: AppState = s;
  t = toRow(t, 7);
  assert.equal(t.create!.cursor, 7);                                  // строка MCP — запас 7
  t = reducer(t, 'enter', rc([]));
  assert.equal(t.create!.view, 'mcp');                                // не промпты
});

test('freshEdit: не-связанные extensions/skills — файловое предзаполнение, промпты/темы — отметки', () => {
  // Marks без tools/skills (undefined): корни не связаны — предзаполнение — из каталога и записей.
  // Пустой список здесь означал бы «инструментов нет»: форма сохранила бы ничего и
  // удалила бы файлы окружения — поэтому undefined, а не [].
  const c = freshEdit('dev',
    { extensions: ['extensions/searxng-search.ts'], skills: ['skills/own-skill'] },
    catalog, [], false, true, true, false, [], catalog.providers,
    {
      prompts: ['deploy.md'], themes: ['dark.json'],
      promptItems: ['deploy.md'], themeItems: ['dark.json'],
      promptsLinked: true, themesLinked: true,
    },
  );
  assert.deepEqual(c.tools, ['searxng-search.ts'], 'файловые отметки не молчали');
  assert.deepEqual(c.skills, ['own-skill'], 'файловые скиллы не молчали');
  assert.deepEqual(c.prompts, ['deploy.md'], 'отметки промптов сохранены');
  assert.deepEqual(c.promptItems, ['deploy.md']);
});

// --- пикеры «Инструменты»/«Скиллы»: связанные корни рисуют предметы общего корня ---

const linkedToolMarks = {
  ...linkedMarks,
  toolItems: ['searxng-search.ts', 'pkg/foreign.ts'],
  skillItems: ['own-skill', 'nested/inner'],
};

test('freshEdit: toolItems/skillItems связанных корней приходят из marks, без marks — undefined', () => {
  const c = freshEdit('dev', {}, catalog, [], false, true, true, false, [], catalog.providers, linkedToolMarks);
  assert.deepEqual(c.toolItems, ['searxng-search.ts', 'pkg/foreign.ts']);
  assert.deepEqual(c.skillItems, ['own-skill', 'nested/inner']);
  const plain = freshEdit('dev', {}, catalog);
  assert.equal(plain.toolItems, undefined, 'несвязанный корень — пикер из каталога main-агента');
  assert.equal(plain.skillItems, undefined);
});

test('форма связанной: пикер инструментов рисует предметы общего корня — переключается предмет вне каталога', () => {
  const s = {
    ...initialState(catalog), sub: 'create' as const,
    create: freshEdit('dev', {}, catalog, [], false, true, true, false, [], catalog.providers,
      { ...linkedToolMarks, tools: [], skills: [] }),
  };
  let t = toRow(s, ROW_TOOLS);
  t = reducer(t, 'enter', rc([]));
  assert.equal(t.create!.view, 'tools');
  // Предмет общего корня «pkg/foreign.ts» в каталоге main-агента отсутствует — в пикере он виден.
  t = reducer(t, 'down', rc([]));
  assert.equal(t.create!.cursor, 1);
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.tools, ['pkg/foreign.ts'], 'предмет вне каталога отмечается');
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.tools, [], 'и снимается тем же списком');
  t = reducer(t, 'esc', rc([]));
  assert.equal(t.create!.view, 'form');
  assert.equal(t.create!.cursor, ROW_TOOLS);
});

test('форма связанной: пикер скиллов рисует предметы общего корня (вложенный предмет включается)', () => {
  const s = {
    ...initialState(catalog), sub: 'create' as const,
    create: freshEdit('dev', {}, catalog, [], false, true, true, false, [], catalog.providers,
      { ...linkedToolMarks, tools: [], skills: [] }),
  };
  let t = toRow(s, ROW_SKILLS);
  t = reducer(t, 'enter', rc([]));
  assert.equal(t.create!.view, 'skills');
  t = reducer(t, 'down', rc([]));                                    // «nested/inner»
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.skills, ['nested/inner'], 'путь предмета хранилища — как есть');
});

test('форма без marks: пикеры инструментов/скиллов по-прежнему из каталога main-агента', () => {
  const cat: Catalog = {
    ...catalog,
    tools: [...catalog.tools, { name: 'other.ts', path: '/x/other.ts' }],
    skills: [...catalog.skills, { name: 'second-skill', path: '/s/second' }],
  };
  const s = { ...initialState(cat), sub: 'create' as const, create: freshEdit('dev', {}, cat) };
  let t = toRow(s, ROW_TOOLS);
  t = reducer(t, 'enter', rc([]));
  assert.equal(t.create!.view, 'tools');
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.tools, ['searxng-search.ts']);
  t = reducer(t, 'down', rc([]));
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.tools, ['searxng-search.ts', 'other.ts'], 'список — каталог, а не общий корень');
  t = reducer(t, 'esc', rc([]));
  t = toRow(t, ROW_SKILLS);
  t = reducer(t, 'enter', rc([]));
  t = reducer(t, 'down', rc([]));
  t = reducer(t, 'enter', rc([]));
  assert.deepEqual(t.create!.skills, ['second-skill']);
});
