import { test } from 'node:test';
import assert from 'node:assert';
import {
  initialState, reducer, freshExt, busyProcessView, makeCtx,
  type AppState, type PackageConflict, type ReducerCtx, type ArtifactCompItem,
} from '../src/state.js';
import type { PkgItem } from '../src/catalog.js';
import { conflictSourcesOf } from '../src/state-ext.js';
import { type RegistryGap } from '../src/environments.js';
import type { OrphanSnapshot } from '../src/store.js';
import { junkKeys } from './csi-input.js';

/**
 * Вкладка «Расширения» как реестр хранилища: группа конфликта ищется по идентичности пакета
 * как у pi (`npm:pi-open-tui` и `npm:pi-open-tui@0.4.6` — один пакет, а `npm:@wangjq4214/pi-open-tui` —
 * уже другой), поэтому суб-экран открывается по объявлению из реестра хранилища.
 */
const pkg = (name: string): PkgItem => ({
  source: 'npm:' + name, name, path: '/store/npm/node_modules/' + name,
  version: '1.0.0', description: null, extensions: [], skills: [],
});

const conflict: PackageConflict = {
  name: 'npm:pi-open-tui',
  declarations: [
    { env: 'dev-java', source: 'npm:pi-open-tui' },
    { env: 'dev-supo', source: 'npm:pi-open-tui' },
    { env: 'search', source: 'npm:pi-open-tui' },
    { env: 'dev-vtb', source: 'npm:pi-open-tui@0.4.6' },
  ],
};

const tab = (): AppState => ({ ...initialState(undefined, [pkg('pi-open-tui')]), tab: 'extensions' });

const rc = (conflicts: PackageConflict[] = [conflict], gaps: RegistryGap[] = []): ReducerCtx =>
  makeCtx(['main', 'dev-java', 'dev-supo', 'dev-vtb'], true, [], ['dev-java', 'dev-supo', 'dev-vtb'], conflicts, gaps);

test('S на пакете с конфликтом — суб-экран выбора источника', () => {
  const s = reducer(tab(), 'S', rc());
  assert.equal(s.ext!.view, 'resolve');
  assert.equal(s.ext!.conflictName, 'npm:pi-open-tui');
  assert.equal(s.ext!.cursor, 0);
});

// Объявление реестра с версией — та же идентичность: суб-экран обязан открыться и на нём.
test('S на объявлении с версией — тот же конфликт открывается', () => {
  const at = { ...initialState(undefined, [{ ...pkg('pi-open-tui'), source: 'npm:pi-open-tui@0.4.6' }]), tab: 'extensions' as const };
  const s = reducer(at, 'S', rc());
  assert.equal(s.ext!.view, 'resolve');
  assert.equal(s.ext!.conflictName, 'npm:pi-open-tui');
});

// Пакет другого издателя — не группа конфликта одного имени (см. environments.test.ts),
// поэтому `S` не имеет права открывать разрешение и переписывать его объявления.
test('S на пакете другого издателя (группы конфликта нет) — ничего', () => {
  const state = { ...initialState(undefined, [pkg('@wangjq4214/pi-open-tui')]), tab: 'extensions' as const };
  const s = reducer(state, 'S', rc([]));
  assert.equal(s.ext, null);
});

test('S на пакете без конфликта — ничего', () => {
  const s = reducer(tab(), 'S', rc([]));
  assert.equal(s.ext, null);
});

test('S на строке «Обновить все» и «Установить» — ничего', () => {
  for (const selected of [1, 2]) {
    const s = reducer({ ...tab(), selected }, 'S', rc());
    assert.equal(s.ext, null, `selected=${selected}`);
  }
});

test('S на другой вкладке — ничего', () => {
  const s = reducer({ ...tab(), tab: 'mcp' as const }, 'S', rc());
  assert.equal(s.ext, null);
  assert.equal(s.tab, 'mcp');
});

// Вариантов — уникальные источники, а не объявления: ↑↓ не должна ходить по дублям.
test('суб-экран: ↑↓ ходят по уникальным источникам и циклуют', () => {
  let s = reducer(tab(), 'S', rc());
  assert.equal(conflictSourcesOf(rc(), s.ext!.conflictName).length, 2);
  s = reducer(s, 'down', rc());
  assert.equal(s.ext!.cursor, 1);
  s = reducer(s, 'down', rc());
  assert.equal(s.ext!.cursor, 0);
  s = reducer(s, 'up', rc());
  assert.equal(s.ext!.cursor, 1);
});

// Операция снимает пакет с общего `<store>` и переписывает `settings.json` всех окружений
// группы, поэтому Enter не имеет права запускать её сразу (удаление пакета `X` спрашивает).
const openResolve = (): AppState => {
  const open = reducer(tab(), 'S', rc());
  return { ...open, ext: { ...open.ext!, cursor: 1 } };
};

test('суб-экран: первый Enter — только подтверждение, процесс не начат', () => {
  const s = reducer(openResolve(), 'enter', rc());
  assert.equal(s.ext!.view, 'resolve');
  assert.equal(s.ext!.confirm, true);
  assert.equal(s.ext!.resolving, null);
});

test('суб-экран: Enter дважды — resolving с выбранным источником', () => {
  let s = reducer(openResolve(), 'enter', rc());
  s = reducer(s, 'enter', rc());
  assert.equal(s.ext!.view, 'resolving');
  assert.equal(s.ext!.resolving, 'npm:pi-open-tui@0.4.6');
  assert.equal(s.ext!.confirm, false);
});

test('суб-экран: ↑↓ после подтверждения снимают подтверждение (выбор другой)', () => {
  let s = reducer(openResolve(), 'enter', rc());
  s = reducer(s, 'down', rc());
  assert.equal(s.ext!.confirm, false);
  assert.equal(s.ext!.view, 'resolve');
  assert.equal(s.ext!.resolving, null);
});

test('суб-экран: Esc на подтверждении — закрыть, а не применить', () => {
  const s = reducer(reducer(openResolve(), 'enter', rc()), 'esc', rc());
  assert.equal(s.ext, null);
});

test('суб-экран: Esc до выбора — закрытие (экрана процесса это не касается)', () => {
  const open = reducer(tab(), 'S', rc());
  assert.equal(reducer(open, 'esc', rc()).ext, null);
});

test('суб-экран: Enter без конфликта в снимке — экран не уходит в resolving', () => {
  const open = reducer(tab(), 'S', rc());
  const s = reducer(open, 'enter', rc([]));
  assert.equal(s.ext!.view, 'resolve');
});

test('resolving снимается только результатом: Esc не закрывает экран процесса', () => {
  const open = reducer(tab(), 'S', rc());
  const busy = reducer({ ...open, ext: { ...open.ext!, view: 'resolving', resolving: 'npm:pi-open-tui' } }, 'esc', rc());
  assert.equal(busy.ext!.view, 'resolving');
  const done = reducer(busy, { type: 'resolve-result', ok: true, message: 'ok' }, rc());
  assert.equal(done.ext, null);
});

test('resolve-result с другим экраном не закрывает чужой суб-экран', () => {
  const state = { ...tab(), ext: freshExt({ view: 'confirm-remove', removing: 'pi-open-tui' }) };
  const s = reducer(state, { type: 'resolve-result', ok: true, message: 'ok' }, rc());
  assert.equal(s.ext!.view, 'confirm-remove');
});

test('busyProcessView: resolving — процесс (Esc и «⏳ N с» работают), resolve — нет', () => {
  assert.equal(busyProcessView({ ...tab(), ext: freshExt({ view: 'resolving', resolving: 'npm:x' }) }), true);
  assert.equal(busyProcessView({ ...tab(), ext: freshExt({ view: 'resolve', conflictName: 'x' }) }), false);
});

test('conflictSourcesOf: конфликта в снимке нет — пустой список вариантов', () => {
  assert.deepEqual(conflictSourcesOf(rc(), 'npm:pi-open-tui'), [
    { source: 'npm:pi-open-tui', envs: ['dev-java', 'dev-supo', 'search'] },
    { source: 'npm:pi-open-tui@0.4.6', envs: ['dev-vtb'] },
  ]);
  assert.deepEqual(conflictSourcesOf(rc(), 'npm:pi-zentui'), []);
  assert.deepEqual(conflictSourcesOf(rc(), 'pi-open-tui'), []);
  assert.deepEqual(conflictSourcesOf(rc(), null), []);
});


// ─── разрыв реестра хранилища: точка повтора после провала/отмены шага в <store> ───
// Разрешение конфликта сначала переписывает объявления, поэтому конфликта в снимке больше
// нет, а реестр может остаться на проигравшем источнике. Без этого входа привести хранилище
// к победителю было бы нечем — действие `S` должно пережить исчезновение конфликта.
const gaps: RegistryGap[] = [
  { identity: 'npm:pi-open-tui', declared: 'npm:pi-open-tui', registered: ['npm:pi-open-tui@0.4.6'] },
  { identity: 'npm:pi-zentui', declared: 'npm:pi-zentui', registered: [] },
];

test('S без конфликта на строке, но с разрывом реестра — суб-экран приведения', () => {
  const s = reducer(tab(), 'S', rc([], gaps));
  assert.equal(s.ext!.view, 'gap');
  assert.equal(s.ext!.cursor, 0);
});

test('S без конфликта и без разрыва реестра — ничего', () => {
  assert.equal(reducer(tab(), 'S', rc([], [])).ext, null);
});

// Подсказка `ext.store.hint.gap` печатается и на кнопках вкладки: приведение реестра не
// привязано к строке пакета (это точка повтора после упавшего шага в `<store>`), поэтому
// `S` на кнопке обязан открывать тот же суб-экран. Тест держит поведение, иначе правка
// подсказок «починила» бы `S` обратно в «игнор на кнопках» и подсказка стала бы обманкой.
// Индексы кнопок берутся от длины списка пакетов (`count` — «Обновить все», count+1 —
// «Установить»): жёсткие цифры при втором пакете в `tab()` стали бы строками пакетов, и тест
// проверял бы не кнопку, не падая при этом.
test('S на строке кнопки с разрывом реестра — суб-экран приведения', () => {
  const base = tab();
  const count = base.storePackages.length;
  for (const selected of [count, count + 1]) {
    const s = reducer({ ...base, selected }, 'S', rc([], gaps));
    assert.equal(s.ext!.view, 'gap', `selected=${selected}`);
    assert.equal(s.ext!.cursor, 0, `selected=${selected}`);
  }
  // разрывов нет — ни суб-экрана, ни подсказки на кнопке
  assert.equal(reducer({ ...base, selected: count }, 'S', rc([], [])).ext, null);
});

test('суб-экран приведения: ↑↓ по разрывам, Enter — цикл операций, Esc — закрыть', () => {
  let s = reducer(tab(), 'S', rc([], gaps));
  s = reducer(s, 'down', rc([], gaps));
  assert.equal(s.ext!.cursor, 1);
  s = reducer(s, 'up', rc([], gaps));
  assert.equal(s.ext!.cursor, 0);
  // Первый Enter — подтверждение (операция снимает объявление с общего хранилища), второй — цикл
  s = reducer(s, 'enter', rc([], gaps));
  assert.equal(s.ext!.view, 'gap');
  assert.equal(s.ext!.confirm, true);
  s = reducer(s, 'enter', rc([], gaps));
  assert.equal(s.ext!.view, 'resolving');
  assert.equal(s.ext!.conflictName, 'npm:pi-open-tui');
  assert.equal(s.ext!.resolving, 'npm:pi-open-tui');
  let c = reducer(tab(), 'S', rc([], gaps));
  c = reducer(c, 'esc', rc([], gaps));
  assert.equal(c.ext, null);
});

test('суб-экран приведения пуст (разрывы исчезли) — ↑↓/Enter ничего не делают', () => {
  let s = reducer(tab(), 'S', rc([], gaps));
  s = { ...s, ext: { ...s.ext!, cursor: 0 } };
  const ctx = rc([], []);
  assert.deepEqual(reducer(s, 'down', ctx), s);
  assert.deepEqual(reducer(s, 'enter', ctx), s);
});

// Экран выбора разрыва — не процесс: Esc на нём закрывает экран, а не снимает pi-команду.
test('экран приведения — не процесс; процесс — только resolving', () => {
  assert.equal(busyProcessView({ ...tab(), ext: freshExt({ view: 'gap', cursor: 0 }) }), false);
  assert.equal(busyProcessView({ ...tab(), ext: freshExt({ view: 'resolving', resolving: 'npm:pi-open-tui' }) }), true);
});

// ─── объявление реестра без файлов пакета в <store>/npm ──────────────

// Обновлять нечего: файлов нет. Enter переустанавливает объявление целиком (закреплённая
// версия сохраняется), X убирает его из реестра — оба действия штатными командами pi в <store>.
const nofiles = (source: string, name: string): PkgItem => ({
  source, name, path: '/store/npm/node_modules/' + name,
  version: null, description: null, extensions: [], skills: [], missing: true,
});

const tabNoFiles = (): AppState =>
  ({ ...initialState(undefined, [nofiles('npm:pi-gone@1.2.3', 'pi-gone')]), tab: 'extensions' });

test('Enter по строке без файлов — переустановка объявления, а не обновление', () => {
  const s = reducer(tabNoFiles(), 'enter', rc([], []));
  assert.equal(s.ext!.view, 'installing');
  // источник — строка реестра целиком: `pi update` закреплённые версии не трогает
  assert.equal(s.ext!.installing, 'npm:pi-gone@1.2.3');
});

test('переустановка снимается результатом; X ведёт к подтверждению удаления из реестра', () => {
  let s = reducer(tabNoFiles(), 'enter', rc([], []));
  s = reducer(s, { type: 'install-result', ok: true, message: 'npm:pi-gone@1.2.3' }, rc([], []));
  assert.equal(s.ext, null);
  s = reducer(tabNoFiles(), 'x', rc([], []));
  assert.equal(s.ext!.view, 'confirm-remove');
  assert.equal(s.ext!.removing, 'npm:pi-gone@1.2.3');
});

// ─── объявление реестра с нечитаемым каталогом пакета (EACCES/EPERM) ──────

// Ни обновлять, ни переустанавливать: файлы могут быть на месте, а `pi install` прав не чинит.
// Enter молчит; X (убрать объявление из реестра) работает — реестр читается.
const unreadableRow = (source: string, name: string): PkgItem => ({
  source, name, path: '/store/npm/node_modules/' + name,
  version: null, description: null, extensions: [], skills: [], unreadable: true,
});

const tabUnreadable = (): AppState =>
  ({ ...initialState(undefined, [unreadableRow('npm:demo', 'demo')]), tab: 'extensions' });

test('Enter по строке «каталог не читается» — молчит: переустановка прав не чинит', () => {
  const s = reducer(tabUnreadable(), 'enter', rc([], []));
  assert.equal(s.ext, null, 'Enter не открыл ни переустановку, ни обновление');
});

test('X по строке «каталог не читается» — подтверждение удаления из реестра', () => {
  const s = reducer(tabUnreadable(), 'x', rc([], []));
  assert.equal(s.ext!.view, 'confirm-remove');
  assert.equal(s.ext!.removing, 'npm:demo');
});

test('экран переустановки — процесс: Esc снимает команду, «⏳ N с» показывается', () => {
  assert.equal(busyProcessView({
    ...tabNoFiles(), ext: freshExt({ view: 'installing', installing: 'npm:pi-gone@1.2.3' }),
  }), true);
});

// Обычный пакет: Enter остаётся обновлением — переустановка только для строк без файлов.
test('установленный пакет: Enter по-прежнему обновляет', () => {
  const s = reducer(tab(), 'enter', rc());
  assert.equal(s.ext!.view, 'updating');
  assert.equal(s.ext!.updating, 'npm:pi-open-tui');
});

// Случай 1: у строки «нет файлов» ЕСТЬ свой разрыв — реестр стоит на другом объявлении той
// же идентичности (`npm:pi-gone@1.2.3` против объявления окружений `npm:pi-gone`), файлов нет
// ни у одного. Это единственный вход: `Enter` по строке переустанавливает объявление реестра,
// а разрыв остаётся. Курсор — на своём разрыве, а не на первом попавшемся.
test('S на строке без файлов — своё приведение реестра, курсор на своём разрыве', () => {
  const gaps: RegistryGap[] = [
    { identity: 'npm:pi-other', declared: 'npm:pi-other', registered: [] },
    { identity: 'npm:pi-gone', declared: 'npm:pi-gone', registered: ['npm:pi-gone@1.2.3'] },
  ];
  let s = reducer(tabNoFiles(), 'S', rc([], gaps));
  assert.equal(s.ext!.view, 'gap');
  assert.equal(s.ext!.cursor, 1, 'курсор на разрыве своей идентичности');
  // Enter по своему разрыву приводит реестр к объявлению окружений, а не к закреплённой строке
  // (сначала подтверждение, затем операция)
  s = reducer(reducer(s, 'enter', rc([], gaps)), 'enter', rc([], gaps));
  assert.equal(s.ext!.view, 'resolving');
  assert.equal(s.ext!.conflictName, 'npm:pi-gone');
  assert.equal(s.ext!.resolving, 'npm:pi-gone');
});

// Случай 2: своего разрыва у строки нет — `S` ничего не открывает: подписать чужие разрывы
// такой строке нечем, а до своих есть вход с обычной строки пакета.
test('S на строке без файлов без своего разрыва — суб-экрана нет', () => {
  const gaps: RegistryGap[] = [
    { identity: 'npm:pi-open-tui', declared: 'npm:pi-open-tui', registered: [] },
  ];
  assert.equal(reducer(tabNoFiles(), 'S', rc([], gaps)).ext, null);
  assert.equal(reducer(tabNoFiles(), 'S', rc([], [])).ext, null);
});

// Имя из package.json не различает объявлений, поэтому суб-экран обязан нести источник:
// иначе «X» ищет первую строку с таким именем и снимает чужое объявление.
test('Enter и X несут источник объявления, а не имя пакета', () => {
  const installed: PkgItem = {
    source: '/store/local/pi-dup', name: 'pi-dup', path: '/store/local/pi-dup',
    version: '1.0.0', description: null, extensions: [], skills: [],
  };
  const state = { ...initialState(undefined, [installed, nofiles('npm:pi-dup', 'pi-dup')]), tab: 'extensions' as const, selected: 1 };
  assert.equal(reducer(state, 'x', rc([], [])).ext!.removing, 'npm:pi-dup');
  const upd = { ...state, selected: 0, ext: null };
  assert.equal(reducer(upd, 'enter', rc([], [])).ext!.updating, '/store/local/pi-dup');
});

// Кадр обещает «S — привести реестр к объявлениям»: Shift+S приходит заглавной,
// но и строчная обязана давать тот же переход (src/keys.ts).
test('регистр не значим: S и s открывают один и тот же суб-экран', () => {
  const up = reducer(tab(), 'S', rc());
  const low = reducer(tab(), 's', rc());
  assert.equal(up.ext!.view, 'resolve');
  assert.deepEqual(low, up);
  assert.equal(low.ext!.conflictName, 'npm:pi-open-tui');
});

test('регистр не значим: S и s в приведении разрыва реестра (gap) — один переход', () => {
  const gaps: RegistryGap[] = [{ identity: 'npm:pi-open-tui', declared: 'npm:pi-open-tui', registered: [] }];
  const up = reducer(tab(), 'S', rc([], gaps));
  const low = reducer(tab(), 's', rc([], gaps));
  assert.equal(up.ext!.view, 'gap');
  assert.deepEqual(low, up);
});

// Окно каталога: буквы поля поиска не становятся горячими клавишами ни в одном регистре.
test('каталог: X/S/R/E в обоих регистрах — символы поиска, удаление не запускается', () => {
  // строки вкладки: [пакет, «Обновить все», «Установить»] → Enter по последней открывает каталог
  let s = reducer({ ...tab(), selected: 2 }, 'enter', rc());
  s = { ...s, ext: { ...s.ext!, catalogStatus: 'ready', catalog: [{ name: 'pi-a', types: [], downloads: 0, description: null, author: null }] } };
  for (const ch of ['X', 'x', 'S', 'R', 'E']) s = reducer(s, ch, rc());
  assert.equal(s.ext!.view, 'catalog');
  assert.equal(s.ext!.query, 'XxSRE');
  assert.equal(s.ext!.removing, null);
  assert.equal(s.ext!.installing, null);
});

// Карточка «Текстовые поля молча игнорируют не-ASCII ввод»: строка поиска каталога
// принимала только ASCII, поэтому кириллический запрос не менял ни строку, ни список.
test('каталог: кириллица попадает в строку поиска и стирается Backspace', () => {
  let s = reducer({ ...tab(), selected: 2 }, 'enter', rc());
  s = { ...s, ext: { ...s.ext!, catalogStatus: 'ready', catalog: [{ name: 'пакет', types: [], downloads: 0, description: null, author: null }] } };
  for (const ch of 'пак') s = reducer(s, ch, rc());
  assert.equal(s.ext!.query, 'пак', 'поле поиска проглотило не-ASCII');
  s = reducer(s, 'backspace', rc());
  assert.equal(s.ext!.query, 'па');
});

// Находка 1 ревью 575c74e: `query.slice(0, -1)` после эмодзи оставлял в запросе
// одиночный суррогат: список пуст, невидимый остаток, причина не названа.
test('каталог: Backspace стирает символ вне BMP из поиска целиком', () => {
  let s = reducer({ ...tab(), selected: 2 }, 'enter', rc());
  s = { ...s, ext: { ...s.ext!, catalogStatus: 'ready', catalog: [{ name: 'пакет', types: [], downloads: 0, description: null, author: null }] } };
  s = reducer(s, '😀', rc());
  s = reducer(s, 'x', rc());
  assert.equal(s.ext!.query, '😀x');
  s = reducer(s, 'backspace', rc());
  assert.equal(s.ext!.query, '😀');
  assert.ok(s.ext!.query.isWellFormed(), 'в запросе остался одиночный суррогат');
  s = reducer(s, 'backspace', rc());
  assert.equal(s.ext!.query, '', 'эмодзи стёрт целиком');
});

// Находка 4 ревью: поиск каталога ничего не проверяет, поэтому невидимый символ
// (NBSP, мягкий дефис, zero-width space) пустел список без всякой причины.
test('каталог: невидимые и форматирующие символы не попадают в строку поиска', () => {
  let s = reducer({ ...tab(), selected: 2 }, 'enter', rc());
  s = { ...s, ext: { ...s.ext!, catalogStatus: 'ready', catalog: [{ name: 'pi', types: [], downloads: 0, description: null, author: null }] } };
  for (const ch of ['p', 'i', '\u00a0', '\u00ad', '\u200b', '\u2028', '\u3000']) s = reducer(s, ch, rc());
  assert.equal(s.ext!.query, 'pi', 'невидимый символ попал в запрос: список пустеет молча');
  s = reducer(s, 'enter', rc());
  assert.equal(s.ext!.installing, 'pi', 'невидимый хвост мешал совпадению');
});

// ─── одна команда «Убрать осиротевшие пакеты (N)» ────────────────────

// Снимок `storeOrphans` — единственное место, откуда вкладка знает про осиротевших: по нему
// и пометки `⚠`, и длина списка (строка чистки), и Enter по этой строке.
const orphansTab = (orphans: string[] = ['npm:pi-orphan-ext']): AppState => ({
  ...initialState(undefined, [pkg('pi-zentui'), pkg('pi-orphan-ext')], [], [], orphans),
  tab: 'extensions',
});

test('строка чистки: ↓ доезжает до неё (длина списка учитывает осиротевших)', () => {
  let s = orphansTab();
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc([]));
  assert.equal(s.selected, 4, `selected=${s.selected}`); // пакеты 0-1, «Обновить все» 2, «Установить» 3, чистка 4
});

test('строки чистки нет без осиротевших: ↓ упирается в «Установить», Enter — каталог', () => {
  let s = orphansTab([]);
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc([]));
  assert.equal(s.selected, 3, `selected=${s.selected}`);
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.ext!.view, 'catalog');
});

// Разрушительная операция: одиночный Enter не имеет права снимать объявления с `<store>`.
test('чистка осиротевших: первый Enter — подтверждение со списком убираемых', () => {
  const s = reducer({ ...orphansTab(), selected: 4 }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'confirm-orphans');
  assert.deepEqual(s.ext!.purge, ['npm:pi-orphan-ext']);
});

test('чистка осиротевших: Enter дважды — процесс; Esc его не закрывает, результат — закрывает', () => {
  let s = reducer({ ...orphansTab(), selected: 4 }, 'enter', rc([]));
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.ext!.view, 'removing-orphans');
  assert.equal(busyProcessView(s), true, 'Esc обязан снимать процесс чистки');
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.ext!.view, 'removing-orphans');
  s = reducer(s, { type: 'remove-result', ok: true, message: '' }, rc([]));
  assert.equal(s.ext, null);
});

test('чистка осиротевших: Esc до процесса — экран закрыт, процесса нет', () => {
  const s = reducer(reducer({ ...orphansTab(), selected: 4 }, 'enter', rc([])), 'esc', rc([]));
  assert.equal(s.ext, null);
});

// Снимок мог измениться, пока открыт экран подтверждения: очередь обязана уйти по тому
// набору, который показан пользователю, а не по свежему пересчёту.
test('чистка осиротевших: Enter фиксирует список, а Enter по пустому осиротевших — ничего', () => {
  let s = reducer({ ...orphansTab(), selected: 4 }, 'enter', rc([]));
  const purge = s.ext!.purge;
  s = { ...s, storeOrphans: [] };
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.ext!.view, 'removing-orphans');
  assert.deepEqual(s.ext!.purge, purge);
  // курсор остался на строке чистки, а осиротевших уже нет — Enter не запускает пустую очередь
  const empty = reducer({ ...orphansTab([]), selected: 4 }, 'enter', rc([]));
  assert.equal(empty.ext, null);
});

// Снимок-сироты: та же условность, что у осиротевших объявлений — строка есть только когда
// чистить есть что, её индекс зависит от наличия строки выше, Enter фиксирует список.
const snap = (name: string, at: number): OrphanSnapshot => ({ name, root: 'skills', at });
const snapshotsTab = (snaps: OrphanSnapshot[] = [snap('skills.from-gone-1000', 1000)], orphans: string[] = []): AppState => ({
  ...initialState(undefined, [pkg('pi-zentui')], [], [], orphans, 'absent', null, null, snaps),
  tab: 'extensions',
});

test('строка снимков-сирот: ↓ доезжает до неё; без сирот строки нет', () => {
  let s = snapshotsTab();
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc([]));
  // пакет 0, «Обновить все» 1, «Установить» 2, снимки 3 (осиротевших нет — строка не сдвигает)
  assert.equal(s.selected, 3, `selected=${s.selected}`);
  let e = snapshotsTab([], []);
  for (let i = 0; i < 6; i++) e = reducer(e, 'down', rc([]));
  assert.equal(e.selected, 2, 'без сирот ↓ упирается в «Установить»');
  e = reducer(e, 'enter', rc([]));
  assert.equal(e.ext!.view, 'catalog');
});

test('строки чистки обе: индекс снимков зависит от строки осиротевших пакетов', () => {
  let s = snapshotsTab([snap('skills.from-gone-1000', 1000)], ['npm:pi-orphan-ext']);
  // пакет 0, «Обновить все» 1, «Установить» 2, чистка пакетов 3, снимки 4 — строка выше
  // сдвигает строку снимков на ряд (без осиротевших она была бы на 3)
  for (let i = 0; i < 7; i++) s = reducer(s, 'down', rc([]));
  assert.equal(s.selected, 4, `selected=${s.selected}`);
});

test('чистка снимков: первый Enter — подтверждение со списком (размеры ещё не вычислены)', () => {
  const s = reducer({ ...snapshotsTab(), selected: 3 }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'confirm-snapshots');
  assert.deepEqual(s.ext!.snapshots, [{ ...snap('skills.from-gone-1000', 1000), size: null }]);
});

test('чистка снимков: Enter фиксирует список, даже если снимок пересчитался', () => {
  let s = reducer({ ...snapshotsTab(), selected: 3 }, 'enter', rc([]));
  const fixed = s.ext!.snapshots;
  s = { ...s, orphanSnapshots: [] };
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.ext!.view, 'removing-snapshots');
  assert.deepEqual(s.ext!.snapshots, fixed);
});

test('чистка снимков: Esc до процесса — экран закрыт', () => {
  const s = reducer(reducer({ ...snapshotsTab(), selected: 3 }, 'enter', rc([])), 'esc', rc([]));
  assert.equal(s.ext, null);
});

// Обе строки чистки: Enter по строке снимков обязан открыть ЕЁ подтверждение, а не чистку
// пакетов и не каталог. Сдвиг строки (`row++` в enterExtensions) держит именно этот переход:
// без него selected=4 не совпадает ни с одной строкой чистки и Enter уходил в каталог.
test('чистка снимков при обеих строках: Enter по строке снимков открывает её подтверждение', () => {
  const s = reducer({ ...snapshotsTab([snap('skills.from-gone-1000', 1000)], ['npm:pi-orphan-ext']), selected: 4 }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'confirm-snapshots');
  assert.deepEqual(s.ext!.snapshots, [{ ...snap('skills.from-gone-1000', 1000), size: null }]);
});

test('чистка снимков: removing-snapshots — не процесс: Esc его не закрывает, результат — закрывает', () => {
  let s = reducer({ ...snapshotsTab(), selected: 3 }, 'enter', rc([]));
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.ext!.view, 'removing-snapshots');
  assert.equal(busyProcessView(s), false, 'удаление — синхронная файловая операция, не дочерний процесс');
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.ext!.view, 'removing-snapshots', 'Esc не закрывает экран удаления');
  s = reducer(s, { type: 'remove-result', ok: true, message: '' }, rc([]));
  assert.equal(s.ext, null);
});

// Карточка «Unhandled escape sequences inject junk characters into text fields»: строка поиска
// каталога принимала всё, что отдавал терминал, поэтому Delete и Shift+Arrow дописывали в запрос
// `~`, `;`, `5`, `C` и список пустел без объяснения.
test('каталог: байты CSI не попадают в строку поиска (цепочка parseKeys → reducer)', () => {
  let s = reducer({ ...tab(), selected: 2 }, 'enter', rc());
  s = { ...s, ext: { ...s.ext!, catalogStatus: 'ready', catalog: [{ name: 'пакет', types: [], downloads: 0, description: null, author: null }] } };
  for (const ch of 'пак') s = reducer(s, ch, rc());
  for (const k of junkKeys()) s = reducer(s, k, rc());
  assert.equal(s.ext!.query, 'пак', 'в запрос поиска попали байты escape-последовательности');
});

// Карточка «Привязать delete/home/end/pageup/pagedown в текстовых полях»: поиск — поле БЕЗ
// каретки: Backspace стирает «перед кареткой» = конец строки, поэтому Delete/Home/End запрос
// не меняют (граница закреплена; пятое поле карточки).
test('каталог: Delete/Home/End не меняют запрос (в поле поиска нет каретки)', () => {
  let s = reducer({ ...tab(), selected: 2 }, 'enter', rc());
  s = { ...s, ext: { ...s.ext!, catalogStatus: 'ready', catalog: [{ name: 'пакет', types: [], downloads: 0, description: null, author: null }] } };
  for (const ch of 'пак') s = reducer(s, ch, rc());
  for (const k of ['delete', 'home', 'end']) s = reducer(s, k, rc());
  assert.equal(s.ext!.query, 'пак');
});

// PgUp/PgDn пикера каталога: страница по пакетам (PAGE_SIZE), зажим по границам, не круг
// (у стрелок пикера круг — у страницы зажим, как у списков вкладок).
test('пикер каталога: PgUp/PgDn шагают пакетами страницей с зажимом', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ name: `p${i}`, types: [], downloads: 0, description: null, author: null }));
  let s = reducer({ ...tab(), selected: 2 }, 'enter', rc());
  s = { ...s, ext: { ...s.ext!, catalogStatus: 'ready', catalog: items } };
  s = reducer(s, 'pagedown', rc());
  assert.equal(s.ext!.cursor, 10, 'шаг — PAGE_SIZE строк');
  s = reducer(s, 'pagedown', rc());
  assert.equal(s.ext!.cursor, 11, 'низ границы — зажим, не круг');
  s = reducer(s, 'pageup', rc());
  assert.equal(s.ext!.cursor, 1, 'верх от 11 — зажим, не 0');
});

// PgUp/PgDn суб-экрана выбора источника: курсор шагает по уникальным источникам группы
// (фикстура: 4 объявления — 2 варианта), подтверждение снимается — оно относится к выбору.
test('суб-экран resolve: PgUp/PgDn ходят по источникам и снимают подтверждение', () => {
  let s = openResolve(); // курсор 1 из 2 источников
  s = reducer(s, 'enter', rc());
  assert.equal(s.ext!.confirm, true, 'первый Enter — подтверждение');
  s = reducer(s, 'pageup', rc());
  assert.equal(s.ext!.cursor, 0, 'верх границы — зажим, не круг');
  assert.equal(s.ext!.confirm, false, 'подтверждение снято выбором другого источника');
  s = reducer(s, 'pagedown', rc());
  assert.equal(s.ext!.cursor, 1);
});

// --- Суб-экран «Общий состав артефактов» (подрез 2b′) ---

const compItem = (over: Partial<ArtifactCompItem> = {}): ArtifactCompItem => ({
  root: 'skills', item: 'gamma',
  visible: ['dev-java'], disabled: [{ env: 'dev-supo', via: ['entry'] }],
  objectForm: [], opaque: [], manageable: true, ...over,
});

const compTab = (items: ArtifactCompItem[]): AppState => ({
  ...initialState(undefined, [pkg('pi-open-tui')], [], [], [], 'absent', null, null, [], items),
  tab: 'extensions',
});

test('Enter по строке «Общий состав артефактов» — суб-экран списка предметов', () => {
  // Строка стоит после пакетов и кнопок: 1 пакет + «Обновить все» + «Установить» = индекс 3
  const s = reducer({ ...compTab([compItem()]), selected: 3 }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'artifacts');
  assert.equal(s.ext!.cursor, 0);
});

test('Enter по строке состава, когда предметов нет, — строки нет вовсе', () => {
  // Без предметов индекс 3 — это «Убрать осиротевшие пакеты» (если они есть) или ничего:
  // курсор за нарисованными строками не открывает чужой суб-экран.
  const s = reducer({ ...compTab([]), selected: 3 }, 'enter', rc([]));
  assert.equal(s.ext, null);
});

test('суб-экран состава: ↑↓ ходят по предметам и циклуют, PgUp/PgDn — страница', () => {
  const items = [compItem({ item: 'a' }), compItem({ item: 'b' }), compItem({ item: 'c' })];
  let s: AppState = { ...compTab(items), ext: freshExt({ view: 'artifacts', cursor: 0 }) };
  s = reducer(s, 'down', rc([]));
  assert.equal(s.ext!.cursor, 1);
  s = reducer(s, 'up', rc([]));
  s = reducer(s, 'up', rc([]));
  assert.equal(s.ext!.cursor, 2, 'верх — круг в конец');
  s = reducer(s, 'down', rc([]));
  assert.equal(s.ext!.cursor, 0, 'низ — круг в начало');
  s = reducer(s, 'pagedown', rc([]));
  assert.equal(s.ext!.cursor, 2, 'список короче страницы — зажим конца, не круг');
  // длинный список: страница шагает на PAGE_SIZE
  const many = Array.from({ length: 25 }, (_, i) => compItem({ item: 'i' + i }));
  let m: AppState = { ...compTab(many), ext: freshExt({ view: 'artifacts', cursor: 0 }) };
  m = reducer(m, 'pagedown', rc([]));
  assert.equal(m.ext!.cursor, 10, 'шаг — PAGE_SIZE строк');
  m = reducer(m, 'pageup', rc([]));
  assert.equal(m.ext!.cursor, 0, 'верх границы — зажим');
});

test('суб-экран состава: Esc — назад на вкладку', () => {
  const s = reducer({ ...compTab([compItem()]), ext: freshExt({ view: 'artifacts', cursor: 0 }) }, 'esc', rc([]));
  assert.equal(s.ext, null);
});

test('суб-экран состава: Enter по предмету — подтверждение с целью-противоположностью', () => {
  // Предмет снят где-то → цель on (включить во всех)
  let s = reducer({ ...compTab([compItem()]), ext: freshExt({ view: 'artifacts', cursor: 0 }) }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'artifact-confirm');
  assert.deepEqual(s.ext!.compose, { root: 'skills', item: 'gamma', on: true });
  // Никто не снимал → цель off (скрыть во всех)
  const visibleOnly = compItem({ visible: ['dev-java', 'dev-supo'], disabled: [] });
  s = reducer({ ...compTab([visibleOnly]), ext: freshExt({ view: 'artifacts', cursor: 0 }) }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'artifact-confirm');
  assert.equal(s.ext!.compose!.on, false);
});

test('суб-экран состава: Enter по agents/ и по предмету без жертв — молчит', () => {
  // agents/: pi не читает settings.agents — снимать предмет там нечем
  const agents = compItem({ root: 'agents', item: 'a1.md', visible: ['dev-java'], disabled: [], manageable: false });
  let s = reducer({ ...compTab([agents]), ext: freshExt({ view: 'artifacts', cursor: 0 }) }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'artifacts', 'Enter по agents/ не открывает подтверждение');
  // Нет жертв в обе стороны (все видящие — object-форма): экран был бы обещанием без работы
  const objForm = compItem({ visible: ['dev-java'], disabled: [], objectForm: ['dev-java'] });
  s = reducer({ ...compTab([objForm]), ext: freshExt({ view: 'artifacts', cursor: 0 }) }, 'enter', rc([]));
  assert.equal(s.ext!.view, 'artifacts');
});

test('подтверждение состава: ↑↓ переключает цель, Esc — назад к списку', () => {
  let s: AppState = { ...compTab([compItem()]), ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'gamma', on: true } }) };
  s = reducer(s, 'down', rc([]));
  assert.equal(s.ext!.compose!.on, false, '↓ переключает цель — список жертв меняется вместе с ней');
  s = reducer(s, 'up', rc([]));
  assert.equal(s.ext!.compose!.on, true);
  s = reducer(s, 'esc', rc([]));
  assert.equal(s.ext!.view, 'artifacts', 'Esc — назад к списку, а не закрыть суб-экран');
});

test('подтверждение состава: Enter — composing; предмет без жертв в свежем снимке — Enter молчит', () => {
  let s: AppState = { ...compTab([compItem()]), ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'gamma', on: true } }) };
  s = reducer(s, 'enter', rc([]));
  assert.equal(s.ext!.view, 'composing');
  // Снимок мог пересчтаться: жертва (dev-supo) больше не снимает — запись ушла бы вхолостую
  const noVictims = compItem({ visible: ['dev-java', 'dev-supo'], disabled: [] });
  let m: AppState = { ...compTab([noVictims]), ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'gamma', on: true } }) };
  m = reducer(m, 'enter', rc([]));
  assert.equal(m.ext!.view, 'artifact-confirm', 'Enter по предмету без жертв молчит');
});

test('подтверждение состава: предмет исчез из снимка — Enter молчит', () => {
  // Снимок мог пересчтаться, пока экран открыт: предмет удалён из общего каталога (внешне),
  // а compose на него всё ещё указывает. Enter, прошедший по мёртвому предмету, запустил бы
  // очередь, которая пишет `-`-записи несуществующего предмета во все связанные окружения,
  // и статус рапортовал бы «состав записан» без изменения (находка 1 ревью f95b2f7).
  const s: AppState = { ...compTab([compItem({ item: 'other' })]), ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'gamma', on: true } }) };
  assert.equal(reducer(s, 'enter', rc([])).ext!.view, 'artifact-confirm', 'предмета нет в снимке — Enter молчит');
  // пустой снимок — то же правило
  const e: AppState = { ...compTab([]), ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'gamma', on: true } }) };
  assert.equal(reducer(e, 'enter', rc([])).ext!.view, 'artifact-confirm');
});

test('подтверждение состава: opaque-окружения входят в on-жертвы', () => {
  // Снявших нет, но окружение с неразобранной `!`-записью корня получает `+<путь>` вслепую —
  // его запись изменяется, и подтверждение обязано считать его жертвой (находка 2 ревью f95b2f7).
  // Цель on достижима ↑↓ на экране подтверждения (по умолчанию — off, когда `disabled` пусто).
  const it = compItem({ visible: ['dev-java'], disabled: [], opaque: ['dev-x'] });
  const s: AppState = { ...compTab([it]), ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'gamma', on: true } }) };
  assert.equal(reducer(s, 'enter', rc([])).ext!.view, 'composing', 'очередь тронет opaque-окружение — Enter не молчит');
});

test('composing — не процесс (синхронная файловая операция), compose-result закрывает экран', () => {
  assert.equal(busyProcessView({ ...compTab([compItem()]), ext: freshExt({ view: 'composing', compose: { root: 'skills', item: 'gamma', on: true } }) }), false);
  let s: AppState = { ...compTab([compItem()]), ext: freshExt({ view: 'composing', compose: { root: 'skills', item: 'gamma', on: true } }) };
  s = reducer(s, { type: 'compose-result', ok: true, message: 'ok' }, rc([]));
  assert.equal(s.ext, null, 'результат закрывает экран процесса');
  // чужой экран результата не закрывает
  let m: AppState = { ...compTab([compItem()]), ext: freshExt({ view: 'artifacts', cursor: 0 }) };
  m = reducer(m, { type: 'compose-result', ok: true, message: 'ok' }, rc([]));
  assert.equal(m.ext!.view, 'artifacts');
});
