import { test } from 'node:test';
import assert from 'node:assert';
import { initialState, reducer, makeCtx, freshClone, applyCloneResult, MAX_NAME, type AppState } from '../src/state.js';
import { t } from '../src/i18n.js';
import { junkKeys } from './csi-input.js';

const ctx = makeCtx(['one', 'two'], true);

/** Состояние с открытым суб-экраном клонирования окружения «one». */
const open = (over: Partial<NonNullable<AppState['clone']>> = {}): AppState => ({
  ...initialState(),
  clone: { ...freshClone('one', '/root/one', 'ru'), ...over },
});

test('clone-start открывает суб-экран с именем по умолчанию', () => {
  const s = reducer(initialState(), { type: 'clone-start', name: 'one', path: '/root/one' }, ctx);
  assert.ok(s.clone !== null);
  assert.equal(s.clone!.srcName, 'one');
  assert.equal(s.clone!.srcPath, '/root/one');
  assert.equal(s.clone!.name, 'one-copy');
  assert.equal(s.clone!.caret, 'one-copy'.length);
  assert.equal(s.sub, null); // не форма создания
});

test('clone-start на другой вкладке или в другом суб-экране не открывает клонирование', () => {
  assert.equal(reducer({ ...initialState(), tab: 'mcp' }, { type: 'clone-start', name: 'one', path: '/root/one' }, ctx).clone, null);
  assert.equal(reducer({ ...initialState(), trash: { cursor: 0, confirm: null, pending: null } }, { type: 'clone-start', name: 'one', path: '/root/one' }, ctx).clone, null);
  assert.equal(reducer({ ...initialState(), sub: 'create' }, { type: 'clone-start', name: 'one', path: '/root/one' }, ctx).clone, null);
});

test('ввод имени, Backspace и каретка ←/→', () => {
  let s = open({ name: 'ab', caret: 2 });
  s = reducer(s, 'x', ctx);
  assert.equal(s.clone!.name, 'abx');
  assert.equal(s.clone!.caret, 3);
  s = reducer(s, 'backspace', ctx);
  assert.equal(s.clone!.name, 'ab');
  assert.equal(s.clone!.caret, 2);
  s = reducer(s, 'left', ctx);
  assert.equal(s.clone!.caret, 1);
  s = reducer(s, 'left', ctx);
  assert.equal(s.clone!.caret, 0);
  s = reducer(s, 'left', ctx);
  assert.equal(s.clone!.caret, 0);
  s = reducer(s, 'right', ctx);
  assert.equal(s.clone!.caret, 1);
  s = reducer(s, 'z', ctx);
  assert.equal(s.clone!.name, 'azb');
});

test('ошибка имени снимается при вводе, на лимите имени поле отвечает причиной', () => {
  let s = open({ name: 'пло хое', caret: 7, error: 'Имя: только латинские буквы, цифры, «_» и «-»' });
  s = reducer(s, 'x', ctx);
  assert.equal(s.clone!.error, null);
  // Находка 3 ревью: за MAX_NAME клавиша раньше сбрасывалась молча — кадр не менялся,
  // и пользователь не понимал, почему имя не растёт.
  const long = 'a'.repeat(MAX_NAME);
  let full = open({ name: long, caret: MAX_NAME });
  full = reducer(full, 'b', ctx);
  assert.equal(full.clone!.name, long, 'имя не обязано расти за лимит');
  assert.equal(full.clone!.caret, MAX_NAME);
  assert.equal(full.clone!.error, t('ru', 'err.name-too-long', { max: MAX_NAME }));
});

// Лимит объявлен в символах, поэтому считается по кодовым точкам: `length` считает
// кодовые блоки UTF-16, и эмодзи стоил бы два символа лимита.
test('лимит имени считается по кодовым точкам, а не по блокам UTF-16', () => {
  const name = 'a'.repeat(MAX_NAME - 1);
  let s = open({ name, caret: name.length });
  s = reducer(s, '😀', ctx);
  assert.equal(s.clone!.name, name + '😀', 'символ вне BMP — один символ лимита');
  assert.equal(s.clone!.error, null);
  s = reducer(s, 'b', ctx);
  assert.equal(s.clone!.name, name + '😀');
  assert.equal(s.clone!.error, t('ru', 'err.name-too-long', { max: MAX_NAME }));
});

test('Enter с невалидным именем — ошибка в поле, суб-экран открыт, pending не выставлен', () => {
  const s = reducer(open({ name: 'пло хое', caret: 7 }), 'enter', ctx);
  assert.ok(s.clone !== null);
  assert.ok(s.clone!.error !== null);
  assert.equal(s.clone!.pending, false);
});

test('Enter с занятым именем — та же ошибка (ctx.envNames)', () => {
  const s = reducer(open({ name: 'two', caret: 3 }), 'enter', ctx);
  assert.ok(s.clone!.error !== null);
  assert.equal(s.clone!.pending, false);
});

test('Enter с пустым именем — ошибка, pending не выставлен', () => {
  const s = reducer(open({ name: '', caret: 0 }), 'enter', ctx);
  assert.ok(s.clone!.error !== null);
  assert.equal(s.clone!.pending, false);
});

test('Enter с допустимым именем — pending: true; повторный Enter игнорируется', () => {
  let s = reducer(open({ name: 'three', caret: 5 }), 'enter', ctx);
  assert.equal(s.clone!.pending, true);
  s = reducer(s, 'enter', ctx);
  assert.equal(s.clone!.pending, true);
  s = reducer(s, 'x', ctx);
  assert.equal(s.clone!.name, 'three'); // поля уже не редактируются
});

test('Esc закрывает суб-экран и не выходит из приложения', () => {
  const s = reducer(open(), 'esc', ctx);
  assert.equal(s.clone, null);
  assert.equal(s.quit, false);
});

test('TAB в суб-экране не переключает вкладку', () => {
  const s = reducer(open(), 'tab', ctx);
  assert.equal(s.tab, 'envs');
  assert.ok(s.clone !== null);
});

test('↑/↓ в суб-экране не двигают список окружений', () => {
  const s = reducer({ ...open(), selected: 1 }, 'down', ctx);
  assert.equal(s.selected, 1);
});

test('clone-result (успех) закрывает суб-экран и ставит курсор на копию', () => {
  const s = applyCloneResult(
    { ...open({ pending: true }), selected: 0 },
    { type: 'clone-result', ok: true, message: '/root/two-copy', name: 'two-copy' },
    makeCtx(['one', 'two', 'two-copy'], true),
  );
  assert.equal(s.clone, null);
  assert.equal(s.selected, 2);
});

test('clone-result: курсор на копии — индекс по строкам экрана (основная запись — строка списка)', () => {
  const s = applyCloneResult(
    { ...open({ pending: true }), selected: 0 },
    { type: 'clone-result', ok: true, message: '/root/two-copy', name: 'two-copy' },
    makeCtx(['agent', 'one', 'two', 'two-copy'], true, [], ['one', 'two', 'two-copy']),
  );
  assert.equal(s.selected, 3);
});

test('clone-result: имя копии совпало с именем основной строки — курсор на копии, а не на основном', () => {
  // Основная запись вне `<root>` называется «agent»; копия получила то же имя — строки совпадают.
  const s = applyCloneResult(
    { ...open({ pending: true }), selected: 0 },
    { type: 'clone-result', ok: true, message: '/root/agent', name: 'agent' },
    makeCtx(['agent', 'agent', 'two'], true, [], ['agent', 'two']),
  );
  assert.equal(s.selected, 1);
});

test('клон: имя копии проверяется по realNames, а не по строкам списка', () => {
  // основная запись вне `<root>` — её имя не занято, имя обычного окружения — занято
  const c = makeCtx(['agent', 'one'], true, [], ['one']);
  const free = reducer({ ...open({ name: 'agent', caret: 5 }) }, 'enter', c);
  assert.equal(free.clone!.error, null);
  assert.equal(free.clone!.pending, true);
  const taken = reducer({ ...open({ name: 'one', caret: 3 }) }, 'enter', c);
  assert.ok(taken.clone!.error !== null);
  assert.equal(taken.clone!.pending, false);
});

test('clone-result (ошибка) оставляет суб-экран с текстом ошибки', () => {
  const err = 'Окружение с таким именем уже есть';
  const s = applyCloneResult(
    { ...open({ pending: true }), selected: 0 },
    { type: 'clone-result', ok: false, message: err, name: 'two' },
    makeCtx(['one', 'two'], true),
  );
  assert.ok(s.clone !== null);
  assert.equal(s.clone!.error, err);
  assert.equal(s.clone!.pending, false);
  assert.equal(s.selected, 0);
});

test('clone-result (успех) без копии в снимке — курсор в границах списка', () => {
  const s = applyCloneResult(
    { ...open({ pending: true }), selected: 0 },
    { type: 'clone-result', ok: true, message: '/root/gone', name: 'gone' },
    makeCtx([], true),
  );
  assert.equal(s.clone, null);
  assert.equal(s.selected, 0);
});

test('freshClone несёт путь источника — эффект-слой копирует по пути, а не по имени', () => {
  const cl = freshClone('agent', '/elsewhere/agent', 'ru');
  assert.equal(cl.srcName, 'agent');
  assert.equal(cl.srcPath, '/elsewhere/agent');
  assert.equal(cl.name, 'agent-copy');
});

// Гвард не ослаблен: в суб-экране «Клонирование» буквы — печатный символ имени,
// а не горячая клавиша (ни в одном регистре).
test('суб-экран клонирования: E/e/C/X/S/R — печатный символ имени, суб-экран открыт', () => {
  let s = open({ name: '', caret: 0 });
  for (const ch of ['E', 'e', 'C', 'X', 'S', 'R']) s = reducer(s, ch, ctx);
  assert.equal(s.clone!.name, 'EeCXSR');
  assert.equal(s.clone!.caret, 6);
  assert.notEqual(s.clone, null);
  assert.equal(s.trash, null); // «X» не пролезла в чужие ветки
  // печатный путь `isPrintable` НЕ ограничен ASCII: кириллица — символ имени, а не потерянная клавиша
  const cyr = reducer(s, 'х', ctx);
  assert.equal(cyr.clone!.name, 'EeCXSRх');
  assert.equal(cyr.clone!.caret, 7);
});

// Карточка «Текстовые поля молча игнорируют не-ASCII ввод»: раньше «х» исчезала молча —
// кадр не менялся, ошибки не было. Теперь символ виден, а причину отказа говорит Enter.
test('кириллица в имени копии: символ попадает в поле, Enter объясняет причину', () => {
  let s = open({ name: '', caret: 0 });
  for (const ch of 'копия') s = reducer(s, ch, ctx);
  assert.equal(s.clone!.name, 'копия', 'поле проглотило не-ASCII');
  assert.equal(s.clone!.caret, 5);
  s = reducer(s, 'enter', ctx);
  assert.equal(s.clone!.pending, false, 'имя с кириллицей не должно копироваться');
  assert.equal(s.clone!.error, t('ru', 'err.name-invalid'));
  assert.ok(s.clone !== null, 'суб-экран обязан остаться открытым');
});

// Каретка шагает на длину символа: с `+1` эмодзи (2 кодовых блока) разрезался бы пополам.
test('символ вне BMP: пара суррогатов целая, каретка после неё', () => {
  const s = reducer(open({ name: '', caret: 0 }), '😀', ctx);
  assert.equal(s.clone!.name, '😀');
  assert.equal(s.clone!.caret, 2);
  assert.equal(s.clone!.name.isWellFormed(), true, 'суррогатная пара разрезана');
  const next = reducer(s, 'y', ctx);
  assert.equal(next.clone!.name, '😀y');
  assert.equal(next.clone!.name.isWellFormed(), true);
});

// Находка 1 ревью 575c74e: каретка и Backspace обязаны идти по кодовым точкам.
// Со старым `caret - 1` / `slice(0, caret - 1)` после эмодзи в имени оставался
// одиночный старший суррогат (`isWellFormed() === false`), а ← заводило каретку
// внутрь пары, и следующая вставка резала символ пополам.
test('символ вне BMP: ← и Backspace не режут пару суррогатов', () => {
  const s = reducer(open({ name: '', caret: 0 }), '😀', ctx);

  const left = reducer(s, 'left', ctx);
  assert.equal(left.clone!.caret, 0, '← должно сесть к левому краю пары, а не внутрь неё');
  assert.ok(reducer(left, 'y', ctx).clone!.name.isWellFormed(), 'вставка после ← прорезала пару');
  assert.equal(reducer(s, 'right', ctx).clone!.caret, 2, '→ на конце строки ни шага');

  const bs = reducer(s, 'backspace', ctx);
  assert.equal(bs.clone!.name, '', 'Backspace оставил в имени одиночный суррогат');
  assert.equal(bs.clone!.caret, 0);
  assert.ok(bs.clone!.name.isWellFormed());

  // эмодзи не перед кареткой: стирается соседний символ, пара остаётся целой
  let m = reducer(open({ name: '', caret: 0 }), '😀', ctx);
  m = reducer(m, 'a', ctx);
  assert.equal(m.clone!.caret, 3);
  m = reducer(m, 'backspace', ctx);
  assert.equal(m.clone!.name, '😀');
  assert.equal(m.clone!.caret, 2);
  assert.ok(m.clone!.name.isWellFormed());
});

test('суб-экран клонирования: ↑↓ и Tab не создают копию, Enter по имени — pending', () => {
  const s = open();
  assert.equal(reducer(s, 'up', ctx).clone!.pending, false);
  assert.equal(reducer(s, 'down', ctx).clone!.pending, false);
  assert.equal(reducer(s, 'tab', ctx).clone!.pending, false);
  assert.equal(reducer(s, 'enter', ctx).clone!.pending, true);
});

// Карточка «Unhandled escape sequences inject junk characters into text fields»: после `ESC [`
// разбирались только стрелки, поэтому Delete вставлял в имя `~`, Shift+Right — `;`, `5`, `C`,
// а отказ `validateName` на Enter выглядел неправдой (откуда мусор — непонятно).
// Карточка «Привязать delete/home/end/pageup/pagedown в текстовых полях»: из именованных
// действий Home/End теперь двигают каретку, Delete стирает символ после неё — значение поля
// от них не меняется, и это свойство тест ниже закрепляет (значение, а не каретка).
test('имя копии: байты CSI не попадают в значение (цепочка parseKeys → reducer)', () => {
  let s = open({ name: 'prod', caret: 4 });
  const keys = junkKeys();
  assert.ok(keys.length > 0, 'цепочка обязана давать действия, иначе тест пуст');
  for (const k of keys) s = reducer(s, k, ctx);
  assert.equal(s.clone!.name, 'prod', 'в имя копии попали байты escape-последовательности');
  assert.equal(s.clone!.caret, 4, 'каретка уехала без клавиши');
});

// Привязка клавиш той же карточки: Home/End — каретка к краю значения, Delete — стереть
// кодовую точку после каретки. Мутация «Delete == Backspace» роняет тест: при каретке 0
// Backspace не стирает ничего, и имя осталось бы 'abc'.
test('имя копии: Home/End двигают каретку, Delete стирает символ после каретки', () => {
  let s = open({ name: 'abc', caret: 1 });
  s = reducer(s, 'home', ctx);
  assert.equal(s.clone!.caret, 0);
  s = reducer(s, 'end', ctx);
  assert.equal(s.clone!.caret, 3);
  s = reducer(s, 'home', ctx);
  s = reducer(s, 'delete', ctx);
  assert.equal(s.clone!.name, 'bc', 'Delete стёр символ до каретки — это Backspace');
  assert.equal(s.clone!.caret, 0, 'каретка Delete остаётся на месте');
});

test('имя копии: Delete в конце строки и на пустом значении — ничего', () => {
  const atEnd = reducer(open({ name: 'abc', caret: 3 }), 'delete', ctx);
  assert.equal(atEnd.clone!.name, 'abc');
  const empty = reducer(open({ name: '', caret: 0 }), 'delete', ctx);
  assert.equal(empty.clone!.name, '');
  assert.equal(empty.clone!.caret, 0);
});

test('имя копии: Delete стирает эмодзи после каретки целиком, пара целая', () => {
  let s = reducer(open({ name: '', caret: 0 }), '😀', ctx); // '😀', каретка 2
  s = reducer(s, 'a', ctx); // '😀a', каретка 3
  s = reducer(s, 'home', ctx);
  s = reducer(s, 'delete', ctx);
  assert.equal(s.clone!.name, 'a', 'пара суррогатов стёрта не целиком');
  assert.equal(s.clone!.caret, 0);
  assert.ok(s.clone!.name.isWellFormed());
});
