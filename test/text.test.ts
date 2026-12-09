import { test } from 'node:test';
import assert from 'node:assert';
import { backspaceBefore, caretNext, caretPrev, charCount, clampCaret, deleteAfter } from '../src/text.js';

// Карточка «Текстовые поля молча игнорируют не-ASCII ввод», находка 1 ревью:
// каретка и удаление обязаны идти по кодовым точкам, иначе Backspace оставляет
// в строке одиночный суррогат, а ←/→ заводят каретку внутрь пары суррогатов.

const EMOJI = '😀'; // U+1F600: два кодовых блока

test('clampCaret: каретка в пределах строки и вне пары суррогатов', () => {
  assert.equal(clampCaret('abc', -3), 0);
  assert.equal(clampCaret('abc', 99), 3);
  assert.equal(clampCaret(EMOJI, 0), 0);
  assert.equal(clampCaret(EMOJI, 1), 0, 'каретка между блоками пары — садимся перед парой');
  assert.equal(clampCaret(EMOJI, 2), 2);
  assert.equal(clampCaret('a' + EMOJI + 'b', 2), 1, 'между блоками пары в середине строки');
});

test('caretPrev / caretNext: шаг по кодовым точкам', () => {
  const s = 'a' + EMOJI + 'b'; // индексы: a=0, 😀=1..2, b=3
  assert.equal(caretNext(s, 0), 1, 'шаг с ' + 0 + ' на старший блок пары');
  assert.equal(caretNext(s, 1), 3, 'из середины пары — сразу за пару');
  assert.equal(caretNext(s, 3), 4);
  assert.equal(caretNext(s, 4), 4, 'на конце строки каретка не уходит');
  assert.equal(caretPrev(s, 4), 3);
  assert.equal(caretPrev(s, 3), 1, 'шаг назад захватывает пару целиком');
  assert.equal(caretPrev(s, 1), 0);
  assert.equal(caretPrev(s, 0), 0, 'на начале строки каретка не уходит');
  // каретка из середины пары (только защитно: state не должен в неё попадать)
  // выходит одним шагом, а не перескакивает соседний символ
  assert.equal(caretNext(s, 2), 3);
  assert.equal(caretPrev(s, 2), 1);
});

test('каретка всегда остаётся на границе кодовой точки (нет одиночных суррогатов)', () => {
  const s = EMOJI + 'x' + EMOJI;
  for (let c = 0; c <= s.length; c++) {
    for (const next of [caretPrev(s, c), caretNext(s, c), clampCaret(s, c)]) {
      const left = s.slice(0, next);
      const right = s.slice(next);
      assert.ok(left.isWellFormed() && right.isWellFormed(), `каретка ${c} → ${next} режет пару`);
    }
  }
});

test('backspaceBefore: стирает символ перед кареткой целиком', () => {
  assert.deepEqual(backspaceBefore('', 0), { text: '', caret: 0 });
  assert.deepEqual(backspaceBefore('abc', 0), { text: 'abc', caret: 0 });
  assert.deepEqual(backspaceBefore('abc', 3), { text: 'ab', caret: 2 });
  assert.deepEqual(backspaceBefore('abc', 2), { text: 'ac', caret: 1 }, 'стирается символ перед кареткой, а не конец строки');
  assert.deepEqual(backspaceBefore(EMOJI, EMOJI.length), { text: '', caret: 0 }, 'эмодзи стирается целиком');
  assert.deepEqual(backspaceBefore('a' + EMOJI, 3), { text: 'a', caret: 1 });
  assert.deepEqual(backspaceBefore(EMOJI + 'a', 3), { text: EMOJI, caret: 2 });
  assert.deepEqual(backspaceBefore(EMOJI + 'a', 1), { text: EMOJI + 'a', caret: 0 },
    'каретка внутри пары: выход к её левому краю, удалять нечего, строка целая');
});

test('charCount: считает кодовые точки, а не кодовые блоки UTF-16', () => {
  assert.equal(charCount(''), 0);
  assert.equal(charCount('копия'), 5);
  assert.equal(charCount(EMOJI), 1, 'эмодзи — один символ, хотя `length` даёт 2');
  assert.equal(charCount(EMOJI + 'x' + EMOJI), 3);
});

test('backspaceBefore: после удаления строка и остаток корректны по суррогатам', () => {
  const s = 'a' + EMOJI + 'b' + EMOJI;
  for (let c = 0; c <= s.length; c++) {
    const cut = backspaceBefore(s, c);
    assert.ok(cut.text.isWellFormed(), `каретка ${c}: в остатке одиночный суррогат`);
    assert.ok(cut.caret >= 0 && cut.caret <= cut.text.length, `каретка ${c} → ${cut.caret} вне строки`);
    assert.ok(clampCaret(cut.text, cut.caret) === cut.caret, `каретка ${cut.caret} внутри пары`);
  }
});

// Карточка «Привязать delete/home/end/pageup/pagedown в текстовых полях»: Delete — симметрия
// Backspace, но стирает кодовую точку ПОСЛЕ каретки. Мутация «Delete == Backspace» обязана
// ронять этот тест: `bc` и `ac` при разных каретках — разные результаты.
test('deleteAfter: стирает кодовую точку после каретки целиком', () => {
  assert.deepEqual(deleteAfter('', 0), { text: '', caret: 0 });
  assert.deepEqual(deleteAfter('abc', 3), { text: 'abc', caret: 3 }, 'конец строки — стирать нечего');
  assert.deepEqual(deleteAfter('abc', 0), { text: 'bc', caret: 0 });
  assert.deepEqual(deleteAfter('abc', 1), { text: 'ac', caret: 1 },
    'стирается символ ПОСЛЕ каретки (Backspace стёр бы до неё)');
  assert.deepEqual(deleteAfter(EMOJI, 0), { text: '', caret: 0 }, 'эмодзи стирается целиком');
  assert.deepEqual(deleteAfter('a' + EMOJI + 'b', 1), { text: 'ab', caret: 1 }, 'пара справа от каретки — целиком');
  assert.deepEqual(deleteAfter(EMOJI + 'a', 0), { text: 'a', caret: 0 });
  // каретка внутри пары: clampCaret садит её к левому краю, дальше стирается пара
  assert.deepEqual(deleteAfter(EMOJI + 'x', 1), { text: 'x', caret: 0 });
});

test('deleteAfter: после удаления строка и каретка корректны по суррогатам', () => {
  const s = 'a' + EMOJI + 'b' + EMOJI;
  for (let c = 0; c <= s.length; c++) {
    const cut = deleteAfter(s, c);
    assert.ok(cut.text.isWellFormed(), `каретка ${c}: в остатке одиночный суррогат`);
    assert.ok(cut.caret >= 0 && cut.caret <= cut.text.length, `каретка ${c} → ${cut.caret} вне строки`);
    assert.ok(clampCaret(cut.text, cut.caret) === cut.caret, `каретка ${cut.caret} внутри пары`);
  }
});
