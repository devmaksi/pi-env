/**
 * Каретка текстового поля.
 *
 * Каретка живёт в индексах UTF-16 (так же, как `slice` в `src/state-*.ts`), но
 * символ — кодовая точка: символ вне BMP (эмодзи, часть CJK) занимает два кодовых
 * блока. Поэтому шаг и удаление считают по кодовым точкам, а каретка обязана
 * стоять на границе пары:
 *
 * - Backspace на `caret - 1` оставляет в строке одиночный старший суррогат —
 *   `isWellFormed() === false`, кадр рисует две крокозябры, а имя в поиске каталога
 *   перестаёт совпадать без всякой подсказки;
 * - ←/→ по одному кодовому блоку заводят каретку внутрь пары, и следующая вставка
 *   режет символ пополам.
 *
 * Функции чистые: строка и каретка внутри, никаких побочных эффектов.
 */

/**
 * Число символов в строке — кодовых точек, а не кодовых блоков UTF-16: `length`
 * считает блоки, поэтому объявленный в символах лимит имени на нём неточен
 * (эмодзи — два блока).
 */
export function charCount(s: string): number {
  return [...s].length;
}

/** Старший суррогат: первый кодовый блок пары. */
function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** Младший суррогат: второй кодовый блок пары. */
function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Каретка стоит внутри суррогатной пары (между её блоками)? */
function splitsPair(s: string, caret: number): boolean {
  return caret > 0 && caret < s.length && isHigh(s.charCodeAt(caret - 1)) && isLow(s.charCodeAt(caret));
}

/** Каретка в пределах строки и на границе кодовой точки. */
export function clampCaret(s: string, caret: number): number {
  const c = Math.max(0, Math.min(s.length, caret));
  return splitsPair(s, c) ? c - 1 : c;
}

/** Каретка на одну кодовую точку левее (пара суррогатов — одна точка). */
export function caretPrev(s: string, caret: number): number {
  if (splitsPair(s, caret)) return caret - 1; // уже внутри пары — один шаг к её левому краю
  const c = Math.max(0, Math.min(s.length, caret));
  if (c === 0) return 0;
  // перед кареткой младший блок пары → шаг назад обязан захватить и старший
  return isLow(s.charCodeAt(c - 1)) ? Math.max(0, c - 2) : c - 1;
}

/** Каретка на одну кодовую точку правее (пара суррогатов — одна точка). */
export function caretNext(s: string, caret: number): number {
  if (splitsPair(s, caret)) return caret + 1; // уже внутри пары — один шаг к её правому краю
  const c = Math.max(0, Math.min(s.length, caret));
  if (c >= s.length) return s.length;
  return isHigh(s.charCodeAt(c)) ? Math.min(s.length, c + 2) : c + 1;
}

/**
 * Backspace: стереть кодовую точку перед кареткой.
 * Возвращает и новую каретку — строка и каретка всегда остаются целыми по символам.
 */
export function backspaceBefore(s: string, caret: number): { text: string; caret: number } {
  const c = clampCaret(s, caret);
  if (c === 0) return { text: s, caret: 0 };
  const from = isLow(s.charCodeAt(c - 1)) ? Math.max(0, c - 2) : c - 1;
  return { text: s.slice(0, from) + s.slice(c), caret: from };
}

/**
 * Delete: стереть кодовую точку ПОСЛЕ каретки — симметрия `backspaceBefore`.
 * Каретка остаётся на месте (содержимое справа сдвигается влево); в конце строки
 * и на пустом значении — ничего (`text === s`, вызывающий код сравнивает и не
 * перерисовывает кадр). Пара суррогатов стирается целиком: граница удаления —
 * `caretNext`, а не `caret + 1`. Каретка возвращается на границу кодовой точки
 * (`clampCaret` садит её из середины пары к её левому краю).
 */
export function deleteAfter(s: string, caret: number): { text: string; caret: number } {
  const c = clampCaret(s, caret);
  if (c >= s.length) return { text: s, caret: c };
  const to = caretNext(s, c); // to > c: одиночная кодовая точка или пара справа от каретки
  return { text: s.slice(0, c) + s.slice(to), caret: c };
}
