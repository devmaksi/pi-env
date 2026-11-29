import { initialPrev, parseKeys } from '../src/terminal.js';

/**
 * Байты клавиш и ответов терминала, которые рассыпались на печатные символы
 * (карточка «Unhandled escape sequences inject junk characters into text fields»):
 * после `ESC [` разбирались только стрелки `A`..`D`, поэтому `Delete` вставлял в поле `~`,
 * `Shift+Right` — `;`, `5`, `C`, а ответ терминала `ESC [ ?1;2c` — `1`, `;`, `2`, `c`.
 *
 * Список общий для матрицы `test/terminal.test.ts` и для тестов всех пяти полей: поля
 * обязаны не менять значение на действия из этих последовательностей.
 */
export const JUNK_SEQUENCES: Array<[string, number[]]> = [
  ['Delete (ESC [ 3 ~)', [0x1b, 0x5b, 0x33, 0x7e]],
  ['Insert (ESC [ 2 ~)', [0x1b, 0x5b, 0x32, 0x7e]],
  ['PageUp (ESC [ 5 ~)', [0x1b, 0x5b, 0x35, 0x7e]],
  ['PageDown (ESC [ 6 ~)', [0x1b, 0x5b, 0x36, 0x7e]],
  ['Home (ESC [ 7 ~)', [0x1b, 0x5b, 0x37, 0x7e]],
  ['End (ESC [ 8 ~)', [0x1b, 0x5b, 0x38, 0x7e]],
  ['Ctrl+Delete (ESC [ 3 ; 5 ~)', [0x1b, 0x5b, 0x33, 0x3b, 0x35, 0x7e]],
  ['Shift+Right (ESC [ 1 ; 5 C)', [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x43]],
  ['Shift+Left (ESC [ 1 ; 5 D)', [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x44]],
  ['Shift+Up (ESC [ 1 ; 5 A)', [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x41]],
  ['Shift+Down (ESC [ 1 ; 5 B)', [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x42]],
  ['CUP (ESC [ 1 ; 2 H)', [0x1b, 0x5b, 0x31, 0x3b, 0x32, 0x48]],
  ['ED (ESC [ 2 J)', [0x1b, 0x5b, 0x32, 0x4a]],
  ['EL (ESC [ K)', [0x1b, 0x5b, 0x4b]],
  ['Focus in/out (ESC [ I ESC [ O)', [0x1b, 0x5b, 0x49, 0x1b, 0x5b, 0x4f]],
  ['Ответ терминала DA (ESC [ ? 1 ; 2 c)', [0x1b, 0x5b, 0x3f, 0x31, 0x3b, 0x32, 0x63]],
  ['kitty-флаги (ESC [ ? u)', [0x1b, 0x5b, 0x3f, 0x75]],
  ['CSI u (ESC [ 27 ; 5 ; 13 ~)', [0x1b, 0x5b, 0x32, 0x37, 0x3b, 0x35, 0x3b, 0x31, 0x33, 0x7e]],
];

/** Как действие попадает в приложение: байты → `parseKeys` → очередь клавиш цикла. */
export function keysOf(bytes: number[]): string[] {
  return parseKeys(Buffer.from(bytes), initialPrev).keys;
}

/** Все действия от всех перечисленных последовательностей — их обязаны игнорировать поля. */
export function junkKeys(): string[] {
  return JUNK_SEQUENCES.flatMap(([, bytes]) => keysOf(bytes));
}
