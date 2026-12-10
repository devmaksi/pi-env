import { test } from 'node:test';
import assert from 'node:assert';
import {
  initialState, reducer, listLength, makeCtx, realNamesOf, emptyCatalog, freshCreate, freshExt, freshMcpTab, freshClone, busyProcessView,
  SETTINGS_COUNT, LANGUAGE_ROW, MAX_NAME, PAGE_SIZE, pageJump,
  type AppState, type ReducerCtx, type ExtState, type Tab } from '../src/state.js';
import type { Catalog, CatalogPkg } from '../src/catalog.js';
import { t } from '../src/i18n.js';
import { ROW_ACTION, ROW_DELETE } from '../src/state.js';

/** Контекст reducer: имена окружений + раскладка. */
const rc = (names: string[], two = true): ReducerCtx => ({ envNames: names, twoColumns: two });

const envs = (n: number) => Array.from({ length: n }, (_, i) => `env${i}`);

test('initialState', () => {
  assert.deepEqual(initialState(), {
    tab: 'envs', focus: 'left', selected: 0, sub: null, colorToggle: true, recheckUpdates: false, recheckMcp: false, quit: false, language: 'ru',
    catalog: emptyCatalog(), storePackages: [], storeGaps: [], storeRegistry: [], storeOrphans: [], orphanSnapshots: [], artifactComp: [], storeRegistryFile: 'absent', storeRegistryBroken: null, storeRegistryCorrupt: null, create: null, ext: null, mcp: null, trash: null, clone: null, catalogProgress: null, opSeconds: null, pkgCheck: 'idle', pkgLatest: {}, mcpCheck: 'idle', mcpLive: null, selfUpdate: null, updateUi: null, selfCheck: 'idle',
  });
  // У состояния файла реестра нет третьего значения вроде `undefined`: значение по умолчанию —
  // `absent` («реестра нет»), а снимок хранилища задаётся параметром целиком.
  assert.equal(initialState(emptyCatalog(), [], [], [], [], 'present').storeRegistryFile, 'present');
  assert.equal(initialState(emptyCatalog(), [], [], [], [], 'broken').storeRegistryFile, 'broken');
  assert.ok('storeRegistryFile' in initialState(), 'ключ обязан быть в снимке, а не появляться позже');
  // Подробности поломки реестра — вторым обязательным полем: без него подсказка обязана быть
  // самой осторожной, и кадр не имеет права ничего обещать про установку.
  assert.equal(initialState().storeRegistryBroken, null);
  assert.equal(initialState(emptyCatalog(), [], [], [], [], 'broken', { target: '/s/x.json', installRepairs: true, unreadable: false, dangling: false }).storeRegistryBroken
    ?.installRepairs, true);
  // Битое содержимое реестра — третьим обязательным полем: `null` («содержимое разбирается»)
  // без параметра, значение задаётся параметром — иначе фикстура молча выбирала бы ветку
  // «реестр пуст» для неразобранного файла.
  assert.ok('storeRegistryCorrupt' in initialState(), 'ключ обязан быть в снимке, а не появляться позже');
  assert.equal(initialState().storeRegistryCorrupt, null);
  assert.deepEqual(initialState(emptyCatalog(), [], [], [], [], 'present', null, { path: '/s/x.json', error: 'boom' }).storeRegistryCorrupt,
    { path: '/s/x.json', error: 'boom' });
  // Снимки-сироты — четвёртый снимок хранилища в состоянии: значение по умолчанию — пустой
  // список (строка чистки не появляется без работы), задаётся параметром.
  assert.ok('orphanSnapshots' in initialState(), 'ключ обязан быть в снимке, а не появляться позже');
  assert.deepEqual(initialState().orphanSnapshots, []);
  assert.deepEqual(
    initialState(emptyCatalog(), [], [], [], [], 'present', null, null, [{ name: 'skills.from-e0.h123456-1', root: 'skills', at: 1 }]).orphanSnapshots,
    [{ name: 'skills.from-e0.h123456-1', root: 'skills', at: 1 }],
  );
  // Состав общих корней (подрез 2b′) — пятый снимок: строка «Общий состав артефактов»
  // появляется только при непустом списке, поэтому значение по умолчанию — пустой.
  assert.ok('artifactComp' in initialState(), 'ключ обязан быть в снимке, а не появляться позже');
  assert.deepEqual(initialState().artifactComp, []);
});

test('listLength', () => {
  assert.equal(listLength('envs', 3), 5); // окружения + «Создать» + «Корзина»
  assert.equal(listLength('extensions', 0, 3), 5);
  assert.equal(listLength('extensions', 0), 2);
  // Строка «Убрать осиротевшие пакеты» — только когда осиротевшие есть: без неё курсор
  // не доезжает до несуществующей кнопки, с ней — доезжает.
  assert.equal(listLength('extensions', 0, 3, { ...initialState(), storeOrphans: ['npm:x'] }), 6);
  assert.equal(listLength('extensions', 0, 3, { ...initialState(), storeOrphans: [] }), 5);
  // Строка «Убрать снимки-сироты» — та же условность: только когда чистить есть что, и её
  // индекс зависит от наличия строки осиротевших пакетов (обе строки — n+2 и n+3).
  assert.equal(listLength('extensions', 0, 3, { ...initialState(), orphanSnapshots: [{ name: 'x', root: 'skills', at: 1 }] }), 6);
  assert.equal(listLength('extensions', 0, 3, {
    ...initialState(), storeOrphans: ['npm:x'], orphanSnapshots: [{ name: 'y', root: 'skills', at: 1 }],
  }), 7);
  assert.equal(listLength('extensions', 0, 3, { ...initialState(), orphanSnapshots: [] }), 5);
  // Строка «Общий состав артефактов» — та же условность: только когда в общем каталоге есть
  // предметы, и её индекс зависит от того, стоит ли она ПЕРЕД строками чистки.
  const compItem = { root: 'skills' as const, item: 'e2e', visible: ['e0'], disabled: [], objectForm: [], opaque: [], manageable: true };
  assert.equal(listLength('extensions', 0, 3, { ...initialState(), artifactComp: [compItem] }), 6);
  assert.equal(listLength('extensions', 0, 3, {
    ...initialState(), artifactComp: [compItem], storeOrphans: ['npm:x'],
    orphanSnapshots: [{ name: 'y', root: 'skills', at: 1 }],
  }), 8);
  assert.equal(listLength('extensions', 0, 3, { ...initialState(), artifactComp: [] }), 5);
  assert.equal(listLength('settings', 0), SETTINGS_COUNT);
  assert.equal(SETTINGS_COUNT, 5);
  assert.equal(LANGUAGE_ROW, 4);
  assert.equal(listLength('about', 5), 0);
});

test('TAB циклически переключает вкладки и сбрасывает состояние', () => {
  let s: AppState = { ...initialState(), selected: 2, sub: 'create' };
  s = reducer(s, 'tab', rc(envs(3)));
  assert.equal(s.tab, 'extensions');
  assert.equal(s.selected, 0);
  assert.equal(s.sub, null);
  s = reducer(s, 'tab', rc(envs(3)));
  assert.equal(s.tab, 'mcp');
  s = reducer(s, 'tab', rc(envs(3)));
  assert.equal(s.tab, 'settings');
  s = reducer(s, 'tab', rc(envs(3)));
  assert.equal(s.tab, 'about');
  s = reducer(s, 'tab', rc(envs(3)));
  assert.equal(s.tab, 'envs');
});

test('↑↓ клампируются на границах списка (2 окружения + «Создать» + «Корзина»)', () => {
  let s = initialState();
  s = reducer(s, 'up', rc(envs(2)));
  assert.equal(s.selected, 0);
  s = reducer(s, 'down', rc(envs(2)));
  assert.equal(s.selected, 1);
  s = reducer(s, 'down', rc(envs(2)));
  assert.equal(s.selected, 2);
  s = reducer(s, 'down', rc(envs(2)));
  assert.equal(s.selected, 3);
  s = reducer(s, 'down', rc(envs(2)));
  assert.equal(s.selected, 3);
  s = reducer(s, 'up', rc(envs(2)));
  assert.equal(s.selected, 2);
});

test('Enter: окружение → run, последний пункт → create', () => {
  assert.equal(reducer(initialState(), 'enter', rc(envs(2))).sub, 'run');
  const s = reducer({ ...initialState(), selected: 2 }, 'enter', rc(envs(2)));
  assert.equal(s.sub, 'create');
  assert.ok(s.create !== null && s.create.view === 'form');
});

/**
 * Основной агент вне `<root>` — отдельная строка списка, поэтому курсор и Enter живут
 * по строкам экрана: 0 «Основной», 1..N окружения, N+1 «Создать», N+2 «Корзина».
 */
test('envs: список с основной записью — ↓ доезжает до «Корзина», Enter по строкам экрана', () => {
  const rows = ['agent', 'e0', 'e1']; // rc(rows) — строки целиком, как их рендерит экран
  assert.equal(listLength('envs', rows.length), 5);
  let s = initialState();
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc(rows));
  assert.equal(s.selected, 4, 'курсор обязан встать на строку «Корзина»');
  assert.equal(reducer({ ...initialState(), selected: 2 }, 'enter', rc(rows)).sub, 'run');
  assert.equal(reducer({ ...initialState(), selected: 3 }, 'enter', rc(rows)).sub, 'create');
  assert.notEqual(reducer({ ...initialState(), selected: 4 }, 'enter', rc(rows)).trash, null);
});

test('envs: уникальность имени — по realNames, курсор — по строкам списка целиком', () => {
  const ctx = makeCtx(['agent', 'e0', 'e1'], true, [], ['e0', 'e1']);
  assert.deepEqual(realNamesOf(ctx), ['e0', 'e1']);
  assert.equal(listLength('envs', ctx.envNames.length), 5);
});

test('Enter внутри run-суб-экрана игнорируется', () => {
  const s = { ...initialState(), sub: 'run' as const };
  assert.deepEqual(reducer(s, 'enter', rc(envs(2))), s);
});

test('ESC: назад из суб-экрана, выход на верхнем уровне', () => {
  assert.equal(reducer({ ...initialState(), sub: 'run' }, 'esc', rc(envs(2))).sub, null);
  assert.equal(reducer(initialState(), 'esc', rc(envs(2))).quit, true);
});

test('Space: toggle на пунктах 1 и 2 вкладки settings', () => {
  let s: AppState = { ...initialState(), tab: 'settings' as const, selected: 1 };
  s = reducer(s, 'space', rc(envs(0)));
  assert.equal(s.colorToggle, false);
  s = reducer(s, 'space', rc(envs(0)));
  assert.equal(s.colorToggle, true);
  const s2 = { ...initialState(), tab: 'settings' as const, selected: 2 };
  assert.equal(reducer(s2, 'space', rc(envs(0))).recheckUpdates, true);
  const s0 = { ...initialState(), tab: 'settings' as const, selected: 0 };
  assert.deepEqual(reducer(s0, 'space', rc(envs(0))), s0);
});

test('←→: смена фокуса только envs + широкий режим + без суб-экрана', () => {
  let s = reducer(initialState(), 'right', rc(envs(2)));
  assert.equal(s.focus, 'right');
  s = reducer(s, 'left', rc(envs(2)));
  assert.equal(s.focus, 'left');
  assert.deepEqual(reducer(initialState(), 'right', rc(envs(2), false)), initialState());
  const settings = { ...initialState(), tab: 'settings' as const };
  assert.deepEqual(reducer(settings, 'right', rc(envs(2))), settings);
});

test('Ctrl+C — выход', () => {
  assert.equal(reducer(initialState(), 'ctrlc', rc(envs(2))).quit, true);
});

const catalog2 = {
  providers: [{ name: 'cpp', models: [{ id: 'Bonsai-2' }] }],
  tools: [{ name: 'searxng.ts', path: '/a/extensions/searxng.ts' }],
  packages: [{ source: 'npm:pkg-a', name: 'pkg-a', path: '/p/a', version: '1.0.0', description: null, extensions: [], skills: [] }],
  skills: [
    { name: 'own-skill', path: '/s/own-skill' },
    { name: 'zzz', path: '/s/zzz' },
  ],
  mcp: [],
};

test('edit-start: форма предзаполняется из settings', () => {
  const s = { ...initialState(catalog2), selected: 0 };
  const next = reducer(s, {
    type: 'edit-start',
    name: 'dev',
    path: '/root/dev',
    main: false,
    settings: {
      defaultProvider: 'cpp',
      defaultModel: 'Bonsai-2',
      extensions: ['extensions/searxng.ts'],
      packages: ['pkg-a'],
      skills: ['skills/own-skill'],
    },
    mcp: [],
  }, rc(envs(1)));
  assert.equal(next.sub, 'create');
  const c = next.create!;
  assert.equal(c.mode, 'edit');
  assert.equal(c.name, 'dev');
  assert.equal(c.origName, 'dev');
  assert.equal(c.caret, 3);
  assert.equal(c.provider, 'cpp');
  assert.equal(c.model, 'Bonsai-2');
  assert.deepEqual(c.tools, ['searxng.ts']);
  assert.deepEqual(c.packages, ['npm:pkg-a']);
  assert.deepEqual(c.skills, ['own-skill']);
  assert.equal(c.view, 'form');
});

test('edit-start: collision-суффикс скилла не отмечается', () => {
  const s = { ...initialState(catalog2), selected: 0 };
  const next = reducer(s, {
    type: 'edit-start',
    name: 'dev',
    path: '/root/dev',
    main: false,
    settings: { skills: ['skills/own-skill-2'] },
    mcp: [],
  }, rc(envs(1)));
  assert.deepEqual(next.create!.skills, []);
});

test('edit-start: игнорируется при открытом суб-экране', () => {
  const s = { ...initialState(catalog2), sub: 'create' as const, create: freshCreate() };
  const next = reducer(s, { type: 'edit-start', name: 'dev', path: '/root/dev', main: false, settings: {}, mcp: [] }, rc(envs(1)));
  assert.deepEqual(next, s);
});

function editState(name = 'env0', cursor = 5): AppState {
  let s = { ...initialState(catalog2), selected: 0 };
  s = reducer(s, { type: 'edit-start', name, path: '/root/' + name, main: false, settings: {}, mcp: [] }, rc(envs(2)));
  for (let i = 0; i < cursor; i++) s = reducer(s, 'down', rc(envs(2)));
  return s;
}

test('edit: сохранение с неизменённым именем — без коллизии с собой', () => {
  const s = editState('env0', ROW_ACTION);
  const next = reducer(s, 'enter', rc(envs(2)));
  assert.equal(next.create!.view, 'submitting');
});

test('edit: переименование в занятое имя — ошибка', () => {
  const s = editState('env0', 0);
  const b = reducer(s, 'backspace', rc(envs(2))); // env
  const t = reducer(b, '1', rc(envs(2))); // env1
  assert.equal(t.create!.name, 'env1');
  let s2 = t;
  for (let i = 0; i < ROW_ACTION; i++) s2 = reducer(s2, 'down', rc(envs(2)));
  s2 = reducer(s2, 'enter', rc(envs(2)));
  assert.equal(s2.create!.error, 'Окружение с таким именем уже есть');
});

// Карточка «Текстовые поля молча игнорируют не-ASCII ввод»: поле имени формы принимало
// только ASCII 0x21..0x7e, кириллица исчезала из него молча.
test('edit: кириллица в поле имени формы попадает в кадр, а не пропадает', () => {
  let s = editState('env0', 0);
  for (const ch of 'тест') s = reducer(s, ch, rc(envs(2)));
  assert.equal(s.create!.name, 'env0тест', 'поле проглотило не-ASCII');
  assert.equal(s.create!.caret, 8);
  assert.equal(s.create!.error, null, 'ввод не обязан сопровождаться ошибкой: она — на «Сохранить»');
});

// Находка 2 ревью 575c74e: каретка по кодовым точкам была закреплена тестом только
// в суб-экране клонирования, правка в имени формы ничего не проверяла.
test('edit: символ вне BMP в имени формы — каретка после пары, Backspace стирает целиком', () => {
  const base = 'env0'.length;
  let s = editState('env0', 0);
  s = reducer(s, '😀', rc(envs(2)));
  assert.equal(s.create!.name, 'env0😀');
  assert.equal(s.create!.caret, base + 2, 'каретка шагает на длину символа, а не на 1');
  s = reducer(s, 'y', rc(envs(2)));
  assert.equal(s.create!.name, 'env0😀y');
  assert.ok(s.create!.name.isWellFormed(), 'вставка после пары прорезала суррогат');
  s = reducer(s, 'backspace', rc(envs(2)));
  assert.ok(s.create!.name.isWellFormed(), 'Backspace оставил в имени одиночный суррогат');
  assert.equal(s.create!.name, 'env0😀');
  s = reducer(s, 'backspace', rc(envs(2)));
  assert.equal(s.create!.name, 'env0', 'эмодзи стёрт целиком');
  assert.equal(s.create!.caret, base);
  let l = editState('env0', 0);
  l = reducer(l, '😀', rc(envs(2)));
  l = reducer(l, 'left', rc(envs(2)));
  assert.equal(l.create!.caret, base, '← должно сесть к левому краю пары, а не внутрь неё');
  assert.ok(reducer(l, 'y', rc(envs(2))).create!.name.isWellFormed(), 'вставка после ← прорезала пару');
});

// Находка 3 ревью: 41-й символ имени раньше сбрасывался молча. Причина говорит та же
// строка, что и остальные отказы поля.
test('edit: на лимите имени формы поле отвечает err.name-too-long, а не молчит', () => {
  let s = editState('env0', 0);
  for (const ch of 'x'.repeat(MAX_NAME + 5)) s = reducer(s, ch, rc(envs(2)));
  assert.equal(s.create!.name, 'env0' + 'x'.repeat(MAX_NAME - 'env0'.length), 'имя не обязано расти за лимит');
  assert.equal(s.create!.error, t('ru', 'err.name-too-long', { max: MAX_NAME }));
});

test('edit: курсор «Удалить» → confirm-delete, Esc — в форму, Enter → deleting', () => {
  let s = editState('env0', ROW_DELETE);
  s = reducer(s, 'enter', rc(envs(2)));
  assert.equal(s.create!.view, 'confirm-delete');
  s = reducer(s, 'esc', rc(envs(2)));
  assert.equal(s.create!.view, 'form');
  assert.equal(s.create!.cursor, ROW_DELETE);
  s = reducer(s, 'enter', rc(envs(2)));
  assert.equal(s.create!.view, 'confirm-delete');
  s = reducer(s, 'enter', rc(envs(2)));
  assert.equal(s.create!.view, 'deleting');
});

test('delete-result: ok — форма закрывается, ошибка — в форму', () => {
  const s = editState('env0', ROW_DELETE);
  const del = reducer(reducer(s, 'enter', rc(envs(2))), 'enter', rc(envs(2)));
  assert.equal(del.create!.view, 'deleting');
  const ok = reducer(del, { type: 'delete-result', ok: true, message: 'env0' }, rc(envs(2)));
  assert.equal(ok.sub, null);
  assert.equal(ok.create, null);
  const fail = reducer(del, { type: 'delete-result', ok: false, message: 'Не удалось удалить окружение env0' }, rc(envs(2)));
  assert.equal(fail.create!.view, 'form');
  assert.equal(fail.create!.error, 'Не удалось удалить окружение env0');
});

test('run-result: sub сбрасывается в null', () => {
  const s = { ...initialState(), sub: 'run' as const };
  assert.equal(reducer(s, { type: 'run-result', ok: true }, rc(envs(2))).sub, null);
});

test('edit: курсор цикла на 10 строках', () => {
  const s = editState('env0', ROW_DELETE);
  assert.equal(reducer(s, 'down', rc(envs(2))).create!.cursor, 0);
  assert.equal(reducer(s, 'up', rc(envs(2))).create!.cursor, ROW_DELETE - 1);
});

function extCatalog(n: number): Catalog {
  return {
    providers: [],
    tools: [],
    packages: Array.from({ length: n }, (_, i) => ({
      source: `npm:pkg-${i}`,
      name: `pkg-${i}`,
      path: `/p/${i}`,
      version: '1.0.0',
      description: null,
      extensions: [],
      skills: [],
    })),
    skills: [],
    mcp: [],
  };
}

function extTabState(n = 2, over: Partial<AppState> = {}): AppState {
  return { ...initialState(extCatalog(n)), tab: 'extensions' as const, ...over };
}

function extOver(partial: Partial<ExtState>): ExtState {
  return freshExt({ view: 'catalog', ...partial });
}

test('вкладка extensions: ↑↓ по пакетам и двум кнопкам с клампом', () => {
  let s = extTabState(2);
  s = reducer(s, 'down', rc(envs(0)));
  assert.equal(s.selected, 1);
  s = reducer(s, 'down', rc(envs(0)));
  assert.equal(s.selected, 2); // «Обновить все»
  s = reducer(s, 'down', rc(envs(0)));
  assert.equal(s.selected, 3); // «Установить»
  s = reducer(s, 'down', rc(envs(0)));
  assert.equal(s.selected, 3);
  s = reducer(s, 'up', rc(envs(0)));
  assert.equal(s.selected, 2);
});

test('вкладка extensions: Enter — пакет → updating(источник), кнопка → updating(null), каталог', () => {
  let s = extTabState(2);
  s = reducer(s, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'updating');
  assert.equal(s.ext!.updating, 'npm:pkg-0', 'ключ — источник объявления');
  s = reducer({ ...extTabState(2), selected: 2 }, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'updating');
  assert.equal(s.ext!.updating, null);
  s = reducer({ ...extTabState(2), selected: 3 }, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'catalog');
  assert.equal(s.ext!.catalogStatus, 'loading');
});

test('вкладка extensions: X по пакету → confirm-remove, Esc отмена, Enter → removing', () => {
  let s = reducer({ ...extTabState(2), selected: 1 }, 'x', rc(envs(0)));
  assert.equal(s.ext!.view, 'confirm-remove');
  assert.equal(s.ext!.removing, 'npm:pkg-1', 'ключ — источник, имя из package.json не различает объявления');
  s = reducer(s, 'esc', rc(envs(0)));
  assert.equal(s.ext, null);
  s = reducer({ ...extTabState(2), selected: 1 }, 'X', rc(envs(0)));
  s = reducer(s, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'removing');
  assert.equal(s.ext!.removing, 'npm:pkg-1');
});

test('вкладка extensions: X на строках кнопок ничего не делает', () => {
  assert.equal(reducer({ ...extTabState(2), selected: 3 }, 'x', rc(envs(0))).ext, null);
  assert.equal(reducer({ ...extTabState(2), selected: 2 }, 'X', rc(envs(0))).ext, null);
});

test('вкладка extensions: каталог — навигация по кругу, Enter → installing, Esc назад', () => {
  const items: CatalogPkg[] = [
    { name: 'pi-a', types: [], downloads: 0, description: null, author: null },
    { name: 'pi-b', types: [], downloads: 0, description: null, author: null },
  ];
  let s = extTabState(0, { ext: extOver({ view: 'catalog', catalogStatus: 'ready', catalog: items }) });
  s = reducer(s, 'down', rc(envs(0)));
  assert.equal(s.ext!.cursor, 1);
  s = reducer(s, 'down', rc(envs(0)));
  assert.equal(s.ext!.cursor, 0); // зациклен
  s = reducer(s, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'installing');
  assert.equal(s.ext!.installing, 'pi-a');
  s = reducer(s, 'esc', rc(envs(0)));
  assert.equal(s.ext!.view, 'installing'); // Esc процесс не отменяет
});

test('вкладка extensions: Esc из каталога — в список', () => {
  const s = extTabState(2, { ext: extOver({ view: 'catalog', catalogStatus: 'ready' }) });
  assert.equal(reducer(s, 'esc', rc(envs(0))).ext, null);
});

test('вкладка extensions: результаты действий сбрасывают ext', () => {
  let s = extTabState(2, { ext: extOver({ view: 'updating', updating: 'pkg-0' }) });
  s = reducer(s, { type: 'update-result', ok: true, message: 'npm:pkg-0' }, rc(envs(0)));
  assert.equal(s.ext, null);
  s = extTabState(2, { ext: extOver({ view: 'removing', removing: 'pkg-1' }) });
  s = reducer(s, { type: 'remove-result', ok: true, message: 'npm:pkg-1' }, rc(envs(0)));
  assert.equal(s.ext, null);
  s = extTabState(2, { ext: extOver({ view: 'installing', installing: 'pi-a' }) });
  s = reducer(s, { type: 'install-result', ok: true, message: 'npm:pi-a' }, rc(envs(0)));
  assert.equal(s.ext, null);
});

test('вкладка extensions: Esc во время процесса ничего не меняет', () => {
  for (const view of ['updating', 'installing', 'removing'] as const) {
    const s = extTabState(2, { ext: extOver({ view }) });
    assert.deepEqual(reducer(s, 'esc', rc(envs(0))), s);
  }
});

test('вкладка extensions: TAB из подэкрана сбрасывает ext', () => {
  const s = extTabState(2, { ext: extOver({ view: 'catalog', catalogStatus: 'ready' }) });
  const t = reducer(s, 'tab', rc(envs(0)));
  assert.equal(t.ext, null);
  assert.equal(t.tab, 'mcp');
});

test('каталог: ввод фильтрует список, Backspace стирает, курсор кламнится, Enter — отфильтрованное', () => {
  const items: CatalogPkg[] = [
    { name: 'obsidian', types: [], downloads: 0, description: null, author: null },
    { name: 'pi-a', types: [], downloads: 0, description: null, author: null },
    { name: 'pi-b', types: [], downloads: 0, description: null, author: null },
  ];
  let s = extTabState(0, { ext: extOver({ view: 'catalog', catalogStatus: 'ready', catalog: items }) });
  s = reducer(s, 'down', rc(envs(0)));
  s = reducer(s, 'down', rc(envs(0))); // курсор 2 (pi-b)
  s = reducer(s, 'p', rc(envs(0))); // 'p' → [pi-a, pi-b]
  assert.equal(s.ext!.query, 'p');
  assert.equal(s.ext!.cursor, 1); // кламп с 2 до 1
  s = reducer(s, 'backspace', rc(envs(0)));
  assert.equal(s.ext!.query, '');
  assert.equal(s.ext!.cursor, 1); // кламп не двигает курсор вверх
  s = reducer(s, 'backspace', rc(envs(0))); // пустой поиск — ничего не делает
  assert.equal(s.ext!.query, '');
  s = reducer(s, 'o', rc(envs(0))); // 'o' → [obsidian]
  s = reducer(s, 'b', rc(envs(0)));
  s = reducer(s, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'installing');
  assert.equal(s.ext!.installing, 'obsidian');
});

test('каталог: Enter при пустом результате фильтра — ничего не делает', () => {
  const items: CatalogPkg[] = [{ name: 'pi-a', types: [], downloads: 0, description: null, author: null }];
  let s = extTabState(0, { ext: extOver({ view: 'catalog', catalogStatus: 'ready', catalog: items }) });
  s = reducer(s, 'z', rc(envs(0)));
  assert.equal(s.ext!.view, 'catalog');
  s = reducer(s, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'catalog');
  assert.equal(s.ext!.installing, null);
});

test('←/→: на строке «Язык» цикл по языкам с wrap', () => {
  let s: AppState = { ...initialState(), tab: 'settings' as const, selected: LANGUAGE_ROW, language: 'ru' };
  s = reducer(s, 'right', rc(envs(1)));
  assert.equal(s.language, 'en');
  s = reducer(s, 'right', rc(envs(1))); // en → ru (wrap, 2 языка)
  assert.equal(s.language, 'ru');
  s = reducer(s, 'left', rc(envs(1))); // ru → en
  assert.equal(s.language, 'en');
});

test('←/→: не на строке «Язык» — без действия', () => {
  const s = { ...initialState(), tab: 'settings' as const, selected: 1, language: 'ru' };
  assert.deepEqual(reducer(s, 'right', rc(envs(1))), s);
});

test('←/→: язык без файла — right к первому известному', () => {
  const s = { ...initialState(), tab: 'settings' as const, selected: LANGUAGE_ROW, language: 'de' };
  assert.equal(reducer(s, 'right', rc(envs(1))).language, 'en');
});

test('initialState: recheckMcp выкл', () => {
  assert.equal(initialState().recheckMcp, false);
});

test('Space: пункт 3 вкладки settings — «Перепроверять MCP»', () => {
  const s = { ...initialState(), tab: 'settings' as const, selected: 3 };
  const next = reducer(s, 'space', rc(envs(1)));
  assert.equal(next.recheckMcp, true);
  assert.equal(reducer(next, 'space', rc(envs(1))).recheckMcp, false);
});

test('Space на строке «Язык» — recheckMcp не меняется', () => {
  const s = { ...initialState(), tab: 'settings' as const, selected: LANGUAGE_ROW };
  assert.equal(reducer(s, 'space', rc(envs(1))).recheckMcp, false);
});

test('busyProcessView: экран, за которым стоит процесс', () => {
  for (const view of ['installing', 'updating', 'removing'] as const) {
    assert.equal(busyProcessView({ ...initialState(), tab: 'extensions', ext: freshExt({ view }) }), true, `ext ${view}`);
  }
  for (const view of ['installing', 'updating', 'removing', 'mcp-submitting'] as const) {
    assert.equal(busyProcessView({ ...initialState(), sub: 'create', create: { ...freshCreate(), view } }), true, `create ${view}`);
  }
  for (const view of ['submitting', 'removing'] as const) {
    assert.equal(busyProcessView({ ...initialState(), tab: 'mcp', mcp: freshMcpTab({ view }) }), true, `mcp ${view}`);
  }
});

test('busyProcessView: файловые экраны формы и подтверждения — false', () => {
  for (const view of ['submitting', 'deleting', 'confirm-delete', 'confirm-remove', 'mcp-confirm-remove', 'form', 'packages'] as const) {
    assert.equal(busyProcessView({ ...initialState(), sub: 'create', create: { ...freshCreate(), view } }), false, `create ${view}`);
  }
  for (const view of ['catalog', 'confirm-remove'] as const) {
    assert.equal(busyProcessView({ ...initialState(), tab: 'extensions', ext: freshExt({ view }) }), false, `ext ${view}`);
  }
  for (const view of ['add', 'confirm-remove'] as const) {
    assert.equal(busyProcessView({ ...initialState(), tab: 'mcp', mcp: freshMcpTab({ view }) }), false, `mcp ${view}`);
  }
  assert.equal(busyProcessView(initialState()), false);
});

test('busyProcessView: клонирование окружения — не процесс (Esc не снимает процесс)', () => {
  assert.equal(busyProcessView({ ...initialState(), clone: { ...freshClone('one', '/root/one', 'ru'), pending: true } }), false);
});

test('create-open открывает форму создания (C на основной строке — копия из основного)', () => {
  const s = reducer(initialState(), { type: 'create-open' }, makeCtx(['dev'], false));
  assert.equal(s.sub, 'create');
  assert.equal(s.create?.mode, 'create');
  assert.equal(s.create?.origName, null);
});

test('create-open в суб-экране формы не срабатывает', () => {
  const s = reducer({ ...initialState(), sub: 'create', create: freshCreate() }, { type: 'create-open' }, makeCtx([], false));
  assert.equal(s.create?.origName, null);
  assert.equal(s.clone, null);
});

test('вкладка extensions: пустой реестр хранилища — X ничего не удаляет, Enter только по кнопке', () => {
  const empty = extTabState(0);
  assert.equal(reducer(empty, 'x', rc(envs(0))).ext, null);
  const s = reducer({ ...empty, selected: 0 }, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'updating');
  assert.equal(s.ext!.updating, null, 'пустой список — это строка «Обновить все», не пакет');
});

test('extensions: X → confirm-remove → Enter → removing; после remove-result курсор внутри списка', () => {
  const pkgs = [
    { source: 'npm:a', name: 'a', path: '/s/npm/node_modules/a', version: '1', description: null, extensions: [], skills: [] },
    { source: 'npm:b', name: 'b', path: '/s/npm/node_modules/b', version: '1', description: null, extensions: [], skills: [] },
  ];
  let s: AppState = { ...initialState(emptyCatalog(), pkgs), tab: 'extensions', selected: 1 };
  s = reducer(s, 'x', rc(envs(0)));
  assert.equal(s.ext!.view, 'confirm-remove');
  assert.equal(s.ext!.removing, 'npm:b');
  s = reducer(s, 'enter', rc(envs(0)));
  assert.equal(s.ext!.view, 'removing');
  // пакет удалён из реестра — курсор не должен выйти за список
  s = { ...s, storePackages: [pkgs[0]] };
  s = reducer(s, { type: 'remove-result', ok: true, message: 'b' }, rc(envs(0)));
  assert.ok(s.selected < listLength('extensions', 0, 1), `selected=${s.selected}`);
});

// Кадр печатает подсказки заглавными («X — удалить», «R — обновить статус»), а Shift+буква
// приходит из терминала заглавной: обе формы буквы дают ОДИН и тот же переход (src/keys.ts).
test('регистр не значим: X и x на «Расширениях» — одинаковый confirm-remove', () => {
  const low = reducer({ ...extTabState(2), selected: 1 }, 'x', rc(envs(0)));
  const up = reducer({ ...extTabState(2), selected: 1 }, 'X', rc(envs(0)));
  assert.equal(up.ext!.view, 'confirm-remove');
  assert.deepEqual(up, low);
  assert.equal(up.ext!.removing, 'npm:pkg-1');
});

test('регистр не значим: R и r на «MCP» — одинаковая живая проверка', () => {
  const base = { ...initialState(), tab: 'mcp' as const };
  const low = reducer(base, 'r', rc(envs(0)));
  const up = reducer(base, 'R', rc(envs(0)));
  assert.equal(up.mcpCheck, 'checking');
  assert.deepEqual(up, low);
});

test('регистр не значим: R и r на «Окружениях» и «Настройках» — по-прежнему ничего', () => {
  for (const tab of ['envs', 'settings', 'about'] as const) {
    for (const k of ['r', 'R']) {
      const s = { ...initialState(), tab, selected: 0 };
      assert.deepEqual(reducer(s, k, rc(envs(2))), s, `${tab} ${k}`);
    }
  }
});

// Карточка «Привязать delete/home/end/pageup/pagedown в текстовых полях»: шаг страницы —
// чистая pageJump. Высоту кадра слой состояния не знает (окно списка считает `scrollTop`
// в `src/render.ts` по курсору), поэтому страница фиксирована — та же идея, что у стрелок:
// одно нажатие — одна строка, одно нажатие — одна страница.
test('pageJump: шаг страницы с зажимом по границам, не по кругу', () => {
  assert.equal(pageJump(0, 25, 'pagedown'), 10);
  assert.equal(pageJump(24, 25, 'pagedown'), 24, 'низ границы — зажим, а не верх');
  assert.equal(pageJump(12, 25, 'pageup'), 2);
  assert.equal(pageJump(3, 25, 'pageup'), 0, 'верх границы — зажим');
  assert.equal(pageJump(5, 0, 'pagedown'), null, 'пустой список — ничего');
  assert.equal(pageJump(5, 3, 'up'), null, 'не клавиша страницы — ничего');
});

test('PgUp/PgDn на вкладке — список шагает страницей с зажимом по границам', () => {
  // envs: 15 envNames → список 17 строк (окружения + «Создать» + «Корзина»)
  let s: AppState = { ...initialState(emptyCatalog()), selected: 0 };
  s = reducer(s, 'pagedown', rc(envs(15)));
  assert.equal(s.selected, PAGE_SIZE);
  s = reducer(s, 'pagedown', rc(envs(15)));
  assert.equal(s.selected, 16, 'низ границы — зажим, не круг');
  s = reducer(s, 'pageup', rc(envs(15)));
  assert.equal(s.selected, 6);
});

test('PgUp/PgDn на экранах подтверждения — скрытый курсор списка не двигается', () => {
  // extMachine/mcpMachine страницу своего подтверждения не обрабатывают (экран понимает
  // только Enter/Esc) и отдают клавишу в общую машину: без гварда `selected` — курсор
  // списка за экраном — сдвинулся бы и всплыл после закрытия (Enter сработал бы по другой строке).
  let s: AppState = {
    ...initialState(emptyCatalog()), tab: 'extensions' as Tab, selected: 1,
    ext: { ...freshExt({}), view: 'confirm-orphans', purge: ['npm:a'] },
  };
  s = reducer(s, 'pagedown', rc(envs(3)));
  assert.equal(s.selected, 1, 'скрытый курсор сдвинулся на экране подтверждения');
  s = reducer(s, 'pageup', rc(envs(3)));
  assert.equal(s.selected, 1);

  let m: AppState = {
    ...initialState(emptyCatalog()), tab: 'mcp' as Tab, selected: 1,
    mcp: { ...freshMcpTab({}), view: 'confirm-remove', removing: 'docs' },
  };
  m = reducer(m, 'pagedown', rc(envs(3)));
  assert.equal(m.selected, 1, 'скрытый курсор сдвинулся на подтверждении удаления MCP');
});
