import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotkey } from '../src/keys.js';

/**
 * Буквенная горячая клавиша сравнивается без регистра: кадр обещает «E — правка»,
 * а `Shift+E` приходит из терминала как `'E'` (`src/terminal.ts`).
 */
test('hotkey: обе формы буквы — одна клавиша', () => {
  for (const [letter, forms] of Object.entries({ c: ['c', 'C'], e: ['e', 'E'], x: ['x', 'X'], s: ['s', 'S'], r: ['r', 'R'] })) {
    for (const form of forms) assert.equal(hotkey(form, letter), true, `${form} ≠ ${letter}`);
  }
});

test('hotkey: аргумент `letter` в любом регистре (защита от опечатки в месте вызова)', () => {
  assert.equal(hotkey('E', 'E'), true);
  assert.equal(hotkey('e', 'E'), true);
});

test('hotkey: чужая буква — false', () => {
  assert.equal(hotkey('E', 'x'), false);
  assert.equal(hotkey('x', 's'), false);
});

test('hotkey: не-буквенные действия и пустая строка — false', () => {
  for (const a of ['up', 'down', 'left', 'right', 'tab', 'enter', 'space', 'esc', 'ctrlc', 'backspace', '']) {
    assert.equal(hotkey(a, 'e'), false, a);
    assert.equal(hotkey(a, 'x'), false, a);
  }
  assert.equal(hotkey('', ''), false, 'пустой символ — не клавиша');
});

test('hotkey: сервисные действия-объекты — false', () => {
  assert.equal(hotkey({ type: 'clone-start', name: 'a', path: '/a' }, 'e'), false);
  assert.equal(hotkey({ type: 'run-result', ok: true }, 'r'), false);
});

test('hotkey: цифры и знаки — не буквенные клавиши', () => {
  for (const a of ['1', '9', '+', '/', '-', '.', 'ё']) assert.equal(hotkey(a, 'e'), false, a);
});

test('hotkey: кириллица латиницей не считается (похожие буквы не становятся горячими)', () => {
  assert.equal(hotkey('е', 'e'), false, 'кириллическая е');
  assert.equal(hotkey('с', 'c'), false, 'кириллическая с');
  assert.equal(hotkey('х', 'x'), false, 'кириллическая х');
  assert.equal(hotkey('У', 'y'), false, 'кириллическая У');
});

test('hotkey: многосимвольный печатный ввод — не горячая клавиша', () => {
  assert.equal(hotkey('ee', 'e'), false);
  assert.equal(hotkey('e ', 'e'), false);
});
