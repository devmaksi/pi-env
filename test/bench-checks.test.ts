/**
 * Юнит-тесты проверок замера кадра (`bench/frame-checks.ts`) — семантическая страховка
 * гейта: проверки гоняются на БИТЫХ измерениях и битых кадрах. Ревью-находка коммита
 * f8ce6f9: текстовая страховка в ci.test.ts ловит только наличие идентификаторов, и
 * «опустошённые assert'ы» проходили бы оба гейта. Здесь опустошение любой проверки
 * роняет этот файл (мутация «тело проверки → void» обязана валить прогон).
 *
 * Прецедент — PTY-стенд: demo/test_ptycheck.py тестирует проверки на синтетических
 * кадрах без настоящего PTY; здесь то же самое, только измерения синтетические.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFrameInvariant, checkFirstFrame, checkCursorMove, checkTabSwitch,
  checkIdentical, checkProgress, CURSOR_SHARE_MAX, PROGRESS_PER_REPAINT_MAX,
} from '../bench/frame-checks.js';

const W = 100;
const H = 40;
const frameLine = (): string => '│' + ' '.repeat(W - 2) + '│';
const validFrame = (): string[] => Array.from({ length: H }, () => frameLine());

test('инвариант кадра: валидный кадр проходит (1- и 2-клеточная модель, граница через CUP)', () => {
  assert.doesNotThrow(() => assertFrameInvariant(validFrame(), W, H));
  const withCup = validFrame();
  // Настоящий кадр дорисовывает правую границу CUP-кодом на широких символах — строка с CUP обязана проходить.
  withCup[19] = '│' + ' '.repeat(50) + '\x1b[20;100H' + '│';
  assert.doesNotThrow(() => assertFrameInvariant(withCup, W, H));
});

test('инвариант кадра: чужая высота падает', () => {
  assert.throws(() => assertFrameInvariant(validFrame().slice(0, H - 1), W, H), /ожидалось 40 строк/);
  assert.throws(() => assertFrameInvariant([...validFrame(), frameLine()], W, H), /ожидалось 40 строк/);
});

test('инвариант кадра: строка шире колонки падает', () => {
  const bad = validFrame();
  bad[5] = '│' + ' '.repeat(W) + '│'; // 102 видимых символа
  assert.throws(() => assertFrameInvariant(bad, W, H));
});

test('инвариант кадра: короткая строка падает — граница обязана приходить на колонку width', () => {
  const bad = validFrame();
  bad[5] = '│' + ' '.repeat(50); // 52 символа: граница на 52-й колонке
  assert.throws(() => assertFrameInvariant(bad, W, H));
});

test('инвариант кадра: широкий символ без CUP-резерва падает в 2-клеточной модели', () => {
  // 1-клеточная модель строку принимает (ровно 100 символов), 2-клеточная — граница уезжает:
  // именно так ломается резерв WIDE_CHARS в реальном кадре.
  const bad = validFrame();
  bad[5] = '│' + ' '.repeat(97) + '⚠' + '│';
  assert.throws(() => assertFrameInvariant(bad, W, H), /2-клеточная/);
});

test('пороги фиксированы: ослабление — осознанная правка этого теста', () => {
  assert.equal(CURSOR_SHARE_MAX, 0.5);
  assert.equal(PROGRESS_PER_REPAINT_MAX, 500);
});

test('checkFirstFrame: совпадение с full проходит, расхождение в любую сторону падает', () => {
  const full = { repaints: 1, bytes: 4759 };
  assert.doesNotThrow(() => checkFirstFrame(full, { repaints: 1, bytes: 4759 }));
  assert.throws(() => checkFirstFrame(full, { repaints: 1, bytes: 4760 }), /совпадать с full/);
  assert.throws(() => checkFirstFrame(full, { repaints: 1, bytes: 4758 }), /совпадать с full/);
});

test('checkCursorMove: граница 50% проходит, выше — падает', () => {
  const full = { repaints: 4, bytes: 19036 };
  assert.doesNotThrow(() => checkCursorMove(full, { repaints: 4, bytes: 5821 })); // реальные числа замера
  assert.doesNotThrow(() => checkCursorMove(full, { repaints: 4, bytes: 9518 })); // ровно 50% — граница включительно
  assert.throws(() => checkCursorMove(full, { repaints: 4, bytes: 9519 }), /больше 50%/);
});

test('checkTabSwitch: экономия проходит, инвалидация (diff >= full) падает', () => {
  const full = { repaints: 3, bytes: 13098 };
  assert.doesNotThrow(() => checkTabSwitch(full, { repaints: 3, bytes: 9446 })); // реальные числа замера
  assert.throws(() => checkTabSwitch(full, { repaints: 3, bytes: 13098 }), /экономить/);
  assert.throws(() => checkTabSwitch(full, { repaints: 3, bytes: 13099 }), /экономить/);
});

test('checkIdentical: ровно 1 репок проходит, 2 и 3 — падают', () => {
  const full = { repaints: 3, bytes: 14277 };
  assert.doesNotThrow(() => checkIdentical(full, { repaints: 1, bytes: 4759 })); // реальные числа замера
  assert.throws(() => checkIdentical(full, { repaints: 2, bytes: 9518 }), /ровно 1 репок/);
  assert.throws(() => checkIdentical(full, { repaints: 3, bytes: 14277 }), /ровно 1 репок/);
});

test('checkIdentical: full обязан платить за каждый кадр', () => {
  assert.throws(
    () => checkIdentical({ repaints: 3, bytes: 4759 }, { repaints: 1, bytes: 4759 }),
    /платить за каждый кадр/,
  );
});

test('checkProgress: граница 500 байт/репок проходит, выше — падает', () => {
  const full = { repaints: 20, bytes: 83260 };
  assert.doesNotThrow(() => checkProgress(full, { repaints: 20, bytes: 6500 })); // реальные числа: 325 байт/репок
  assert.doesNotThrow(() => checkProgress(full, { repaints: 20, bytes: 10000 })); // ровно 500 — граница включительно
  assert.throws(() => checkProgress(full, { repaints: 20, bytes: 10001 }), /больше порога 500/);
  assert.throws(
    () => checkProgress({ repaints: 20, bytes: 6500 }, { repaints: 20, bytes: 6500 }),
    /экономить/,
  );
});
