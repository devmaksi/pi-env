/**
 * Симуляция терминального кадра — общий хелпер тестов рендера и проверок замера
 * (`bench/frame-checks.ts` реэкспортит `lastCol` отсюда, по образцу helpers-ctx.ts:
 * логика в одном месте, копии молча не расходятся).
 *
 * Модель клеток 2-клеточного терминала (`wide`) — НЕ список здесь, а `charWidth`
 * из src/render.ts: источник правды широкий символов (`WIDE_CHARS` + таблица East Asian
 * Width в src/width.ts) живёт там же, где резерв под них в кадре. Копия списка расходилась
 * молча: в части копий не было «⏳» (и каждая новая строка в WIDE_CHARS обязана была
 * вкладываться во все копии), — иначе инвариант «правая граница на колонке width» давал
 * ложный зелёный или ложный красный кадр.
 */

import { charWidth } from '../src/render.js';
import { clusterStarts, clusterEndAt } from '../src/width.js';

/** Модель клеток 2-клеточного терминала: источник правды — charWidth/WIDE_CHARS в src/render.ts. */
export const wide: (ch: string) => number = charWidth;

/**
 * Обход строки кадра с учётом ANSI-кодов и CUP (`\x1b[<row>;<col>H` переносит
 * курсор — именно там дорисована граница): перенос строки при col > width,
 * `onChar` получает ГРАФЕМНЫЙ КЛАСТЕР (один глиф терминала: пара суррогатов,
 * последовательность VS16/ZWJ, флаг — одно целое, и его ширина не меряется по
 * блокам UTF-16) и его колонку. Шаг кластеров — `clusterStarts`/`clusterEndAt`
 * из src/width.ts (Intl.Segmenter, UAX#29): ANSI-коды Segmenter не знает, поэтому
 * они пропускаются регуляркой до кластерной логики.
 */
export function walk(line: string, cells: (cluster: string) => number, width: number, onChar: (cluster: string, col: number) => void): void {
  let col = 1;
  let i = 0;
  const starts = clusterStarts(line);
  while (i < line.length) {
    if (line[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*[a-zA-Z]/.exec(line.slice(i));
      if (m) {
        if (m[0].endsWith('H')) col = Number(m[0].slice(2, -1).split(';')[1] ?? 1);
        i += m[0].length;
        continue;
      }
    }
    if (col > width) col = 1; // wrap
    const end = clusterEndAt(starts, line.length, i);
    const cluster = line.slice(i, end);
    onChar(cluster, col);
    col += cells(cluster);
    i = end;
  }
}

/**
 * Колонка ПОСЛЕДНЕЙ занятой клетки строки при данной модели клеток (0 для пустой).
 * Для широкого кластера (символ W/F или эмодзи-последовательность) — его
 * последняя клетка (col + cells - 1), а не начало: инвариант «правая граница на
 * колонке width» обязан ловить и переполнение (широкий символ, стартующий на
 * колонке width, даёт width + 1), и не ронять кадр на штатном резерве (широкий
 * символ на width - 1 занимает до width).
 */
export function lastCol(line: string, cells: (cluster: string) => number, width: number): number {
  let last = 0;
  walk(line, cells, width, (cluster, col) => {
    last = col + cells(cluster) - 1;
  });
  return last;
}

/** Колонки всех box-drawing «│» в потоке строки (с учётом CUP). */
export function borderCols(line: string, cells: (cluster: string) => number, width: number): number[] {
  const cols: number[] = [];
  walk(line, cells, width, (cluster, col) => {
    if (cluster === '│') cols.push(col);
  });
  return cols;
}
