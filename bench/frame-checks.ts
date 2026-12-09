/**
 * Проверки замера кадра — чистые функции. Сам замер (bench/paint-bench.ts) — слой
 * побочных эффектов: фикстуры, счётчик записанного, console.table и код выхода.
 *
 * Функции экспортируются, чтобы test/bench-checks.test.ts юнит-тестил их на БИТЫХ
 * измерениях: гейт, чьи проверки можно молча опустошить, — гейт декоративный
 * (ревью-находка коммита f8ce6f9: текстовая страховка ci.test.ts не ловит
 * «опустошённые assert'ы»). Семантическая страховка — в юнит-тестах, по прецеденту
 * PTY: demo/test_ptycheck.py тестирует проверки на синтетических кадрах без PTY.
 */

import assert from 'node:assert/strict';
import { visibleWidth, charWidth } from '../src/render.js';
// Симуляция терминала (lastCol) — общий хелпер тестов рендера; реэкспортируется,
// чтобы у замера и тестов была ОДНА модель, а не копия, разошедшаяся молча.
import { lastCol } from '../test/helpers-frame.js';

export { lastCol };

/** Счётчик записанного: байты и число репаков. */
export interface Measured { repaints: number; bytes: number }

// Пороги с запасом над текущим замером (числа — в AGENTS.md, «Дифф-отрисовка кадра»):
// гейт обязан ловить деградацию, но не падать на безобидном изменении UI. Мутация порога
// (порог ниже текущего замера) обязана ронять прогон — иначе гейт пуст; связность порогов
// с реальными числами замера держит test/bench-checks.test.ts.
export const CURSOR_SHARE_MAX = 0.5;        // сдвиг курсора: доля байт diff от full (сейчас ~0.3)
export const PROGRESS_PER_REPAINT_MAX = 500; // прогресс каталога: байт/репок (сейчас ~325)

/** Инвариант кадра: ровно `height` строк фиксированной видимой ширины (обе модели клеток). */
export function assertFrameInvariant(lines: string[], width: number, height: number): void {
  assert.equal(lines.length, height, `кадр: ожидалось ${height} строк, получено ${lines.length}`);
  for (const [idx, line] of lines.entries()) {
    assert.equal(lastCol(line, () => 1, width), width, `строка ${idx + 1}: 1-клеточная модель: ${JSON.stringify(line)}`);
    assert.equal(lastCol(line, charWidth, width), width, `строка ${idx + 1}: 2-клеточная модель: ${JSON.stringify(line)}`);
    assert.ok(visibleWidth(line) <= width, `строка ${idx + 1}: шире ${width}: ${JSON.stringify(line)}`);
  }
}

/** Первый кадр всегда полный — и в дифф-режиме тоже: меньше не бывает. */
export function checkFirstFrame(full: Measured, diff: Measured): void {
  assert.equal(diff.bytes, full.bytes, 'первый кадр: diff обязан совпадать с full (один полный кадр)');
}

/** Сдвиг курсора меняет пару строк, полный переписал бы все: diff не хуже X% от full. */
export function checkCursorMove(full: Measured, diff: Measured): void {
  assert.ok(diff.bytes <= full.bytes * CURSOR_SHARE_MAX,
    `сдвиг курсора: diff ${diff.bytes} байт — больше ${Math.round(CURSOR_SHARE_MAX * 100)}% от full ${full.bytes}`);
}

/** Смена вкладок меняет много строк, но не все: diff обязан экономить (иначе он инвалидируется). */
export function checkTabSwitch(full: Measured, diff: Measured): void {
  assert.ok(diff.bytes < full.bytes, 'смена вкладок: diff обязан экономить байты против full');
}

/**
 * Идентичный кадр не пишется вовсе: один полный кадр, остальные — ноль записей.
 * Full-режим за те же кадры платит целиком — экономия здесь максимальная.
 */
export function checkIdentical(full: Measured, diff: Measured): void {
  assert.equal(diff.repaints, 1, 'идентичное состояние: ожидался ровно 1 репок (полный кадр), остальные не пишутся');
  assert.ok(full.bytes > diff.bytes, 'идентичное состояние: full обязан платить за каждый кадр');
}

/** Прогресс каталога: один номер страницы — одна строка, порог с запасом над текущим замером. */
export function checkProgress(full: Measured, diff: Measured): void {
  const perRepaint = diff.bytes / Math.max(diff.repaints, 1);
  assert.ok(perRepaint <= PROGRESS_PER_REPAINT_MAX,
    `прогресс каталога: ${Math.round(perRepaint)} байт/репок — больше порога ${PROGRESS_PER_REPAINT_MAX}`);
  assert.ok(diff.bytes < full.bytes, 'прогресс каталога: diff обязан экономить байты против full');
}
