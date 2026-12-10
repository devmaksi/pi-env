/**
 * East Asian Width: символы, которые терминал рисует в ДВЕ клетки (категории W и F
 * из Unicode EastAsianWidth.txt). Таблица сгенерирована ОДНОРАЗОВЫМ прогоном по
 * `unicodedata.east_asian_width` (Unicode 15.0) и зафиксирована как данные —
 * рантайм-зависимостей нет, по образцу test/glob-golden.ts.
 *
 * Границы решения:
 * - «A» (Ambiguous) НЕ считается широкой: западный терминал рисует такой символ
 *   в одну клетку, а «неопределённые» глифы самого приложения (↑ — … ✓ ⚠ ▌ ＋ ⏳)
 *   живут в WIDE_CHARS (src/render.ts) со своим резервом клетки и CUP-границей;
 * - суррогатная пара — не символ: диапазоны прерываются на D800..DFFF.
 */

/** Непрерывные диапазоны кодовых точек категории W или F (отсортированы, не пересекаются).
 * Экспортируется для integrity-теста (test/width.test.ts): сортировка, непересечение
 * и граница с суррогатами — опечатка в шестнадцатеричном литерале иначе жила бы молча. */
export const EAW_WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115F],
  [0x231A, 0x231B],
  [0x2329, 0x232A],
  [0x23E9, 0x23EC],
  [0x23F0, 0x23F0],
  [0x23F3, 0x23F3],
  [0x25FD, 0x25FE],
  [0x2614, 0x2615],
  [0x2648, 0x2653],
  [0x267F, 0x267F],
  [0x2693, 0x2693],
  [0x26A1, 0x26A1],
  [0x26AA, 0x26AB],
  [0x26BD, 0x26BE],
  [0x26C4, 0x26C5],
  [0x26CE, 0x26CE],
  [0x26D4, 0x26D4],
  [0x26EA, 0x26EA],
  [0x26F2, 0x26F3],
  [0x26F5, 0x26F5],
  [0x26FA, 0x26FA],
  [0x26FD, 0x26FD],
  [0x2705, 0x2705],
  [0x270A, 0x270B],
  [0x2728, 0x2728],
  [0x274C, 0x274C],
  [0x274E, 0x274E],
  [0x2753, 0x2755],
  [0x2757, 0x2757],
  [0x2795, 0x2797],
  [0x27B0, 0x27B0],
  [0x27BF, 0x27BF],
  [0x2B1B, 0x2B1C],
  [0x2B50, 0x2B50],
  [0x2B55, 0x2B55],
  [0x2E80, 0x2E99],
  [0x2E9B, 0x2EF3],
  [0x2F00, 0x2FD5],
  [0x2FF0, 0x2FFB],
  [0x3000, 0x303E],
  [0x3041, 0x3096],
  [0x3099, 0x30FF],
  [0x3105, 0x312F],
  [0x3131, 0x318E],
  [0x3190, 0x31E3],
  [0x31F0, 0x321E],
  [0x3220, 0x3247],
  [0x3250, 0x4DBF],
  [0x4E00, 0xA48C],
  [0xA490, 0xA4C6],
  [0xA960, 0xA97C],
  [0xAC00, 0xD7A3],
  [0xF900, 0xFAFF],
  [0xFE10, 0xFE19],
  [0xFE30, 0xFE52],
  [0xFE54, 0xFE66],
  [0xFE68, 0xFE6B],
  [0xFF01, 0xFF60],
  [0xFFE0, 0xFFE6],
  [0x16FE0, 0x16FE4],
  [0x16FF0, 0x16FF1],
  [0x17000, 0x187F7],
  [0x18800, 0x18CD5],
  [0x18D00, 0x18D08],
  [0x1AFF0, 0x1AFF3],
  [0x1AFF5, 0x1AFFB],
  [0x1AFFD, 0x1AFFE],
  [0x1B000, 0x1B122],
  [0x1B132, 0x1B132],
  [0x1B150, 0x1B152],
  [0x1B155, 0x1B155],
  [0x1B164, 0x1B167],
  [0x1B170, 0x1B2FB],
  [0x1F004, 0x1F004],
  [0x1F0CF, 0x1F0CF],
  [0x1F18E, 0x1F18E],
  [0x1F191, 0x1F19A],
  [0x1F200, 0x1F202],
  [0x1F210, 0x1F23B],
  [0x1F240, 0x1F248],
  [0x1F250, 0x1F251],
  [0x1F260, 0x1F265],
  [0x1F300, 0x1F320],
  [0x1F32D, 0x1F335],
  [0x1F337, 0x1F37C],
  [0x1F37E, 0x1F393],
  [0x1F3A0, 0x1F3CA],
  [0x1F3CF, 0x1F3D3],
  [0x1F3E0, 0x1F3F0],
  [0x1F3F4, 0x1F3F4],
  [0x1F3F8, 0x1F43E],
  [0x1F440, 0x1F440],
  [0x1F442, 0x1F4FC],
  [0x1F4FF, 0x1F53D],
  [0x1F54B, 0x1F54E],
  [0x1F550, 0x1F567],
  [0x1F57A, 0x1F57A],
  [0x1F595, 0x1F596],
  [0x1F5A4, 0x1F5A4],
  [0x1F5FB, 0x1F64F],
  [0x1F680, 0x1F6C5],
  [0x1F6CC, 0x1F6CC],
  [0x1F6D0, 0x1F6D2],
  [0x1F6D5, 0x1F6D7],
  [0x1F6DC, 0x1F6DF],
  [0x1F6EB, 0x1F6EC],
  [0x1F6F4, 0x1F6FC],
  [0x1F7E0, 0x1F7EB],
  [0x1F7F0, 0x1F7F0],
  [0x1F90C, 0x1F93A],
  [0x1F93C, 0x1F945],
  [0x1F947, 0x1F9FF],
  [0x1FA70, 0x1FA7C],
  [0x1FA80, 0x1FA88],
  [0x1FA90, 0x1FABD],
  [0x1FABF, 0x1FAC5],
  [0x1FACE, 0x1FADB],
  [0x1FAE0, 0x1FAE8],
  [0x1FAF0, 0x1FAF8],
  [0x20000, 0x2FFFD],
  [0x30000, 0x3FFFD],
];

/** Кодовая точка — широкий символ (терминал рисует её в две клетки)? */
export function isEastAsianWide(cp: number): boolean {
  // до первой широкой позиции таблицы (0x1100) и суррогаты никогда не W/F — быстрый выход
  if (cp < 0x1100 || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
  let lo = 0;
  let hi = EAW_WIDE_RANGES.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end] = EAW_WIDE_RANGES[mid];
    if (cp < start) hi = mid - 1;
    else if (cp > end) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Символ (одна кодовая точка строки) — широкий? Для суррогатной пары достаточно
 * лидирующего блока: хвостовые суррогаты (D800..DFFF) в таблице никогда нет. */
export function isEastAsianWideChar(ch: string): boolean {
  return isEastAsianWide(ch.codePointAt(0) as number);
}

/**
 * Сегментация на графемные кластеры (UAX#29): `Intl.Segmenter` встроен в Node
 * (проект требует ≥ 22.19) — рантайм-зависимостей нет, по образцу таблицы выше.
 *
 * Терминал шейпит глиф ПО графемному кластеру, поэтому модель кадра считает
 * клетками кластеры, а не кодовые точки и не блоки UTF-16: последовательности
 * VS16/ZWJ (семьи), флаги (пары региональных индикаторов), тона кожи и keycap —
 * в терминале ОДИН глиф (эмпирика: многие терминалы рисуют VS16-эмодзи в две
 * клетки; фиксировать поведение можно было только эмпирикой — категории и EAW
 * сверены одноразовым прогоном `unicodedata`, кластеризация — прогоном Node).
 * Узкий символ вне BMP (Linear B, исторические письмена — EAW N) при этом
 * честно получает ОДНУ клетку: прежняя модель считала два блока UTF-16 за две
 * клетки, и рамка сдвигалась на клетку.
 */
const SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Графемные кластеры строки (каждый — один глиф терминала). */
export function graphemes(s: string): string[] {
  const out: string[] = [];
  for (const seg of SEGMENTER.segment(s)) out.push(seg.segment);
  return out;
}

/** Отсортированные индексы начал графемных кластеров строки (0 для непустой)
 * — для рукописного обхода кадра, где ANSI-коды чередуются с кластерами. */
export function clusterStarts(s: string): number[] {
  const out: number[] = [];
  for (const seg of SEGMENTER.segment(s)) out.push(seg.index);
  return out;
}

/** Конец кластера на позиции i (исключающий): начало следующего кластера или
 * конец строки. Если i — не начало кластера (позиция внутри кластера, например
 * после ANSI-кода, который Segmenter не знает), — один кодовый блок. */
export function clusterEndAt(starts: number[], sLength: number, i: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = starts[mid]!;
    if (v < i) lo = mid + 1;
    else if (v > i) hi = mid - 1;
    else {
      const next = starts[mid + 1];
      return next !== undefined ? next : sLength;
    }
  }
  return i + 1;
}

/** Кодовая точка с нулевой шириной продвижения в терминале: комбинированные знаки
 * (Mn), обрамляющие знаки (Me) и форматы (Cf — ZWJ, bidi-управляющие, теги
 * языка). Эмпирика: wcwidth даёт им 0, терминал рисует знак ПОЛОЖЕНИЕМ на
 * базовом символе (или скрывает): 'e'+U+0301 — одна клетка, не две.
 * VS15/VS16 (variation-селекторы) — Mn, но VS16 в кластере-последовательности
 * перебивается маркером эмодзи (isEmojiSequenceMarker) раньше. */
const ZERO_WIDTH_RE = /[\p{Mn}\p{Me}\p{Cf}]/u;
export function isZeroWidthCp(cp: number): boolean {
  return ZERO_WIDTH_RE.test(String.fromCodePoint(cp));
}

/** Маркер эмодзи-последовательности: терминал рисует ВЕСЬ кластер одним
 * глифом в две клетки. ZWJ (U+200D — семьи и профессиональные последовательности;
 * в поля не печатается — Cf, но правило держит модель честной), VS16 (U+FE0F —
 * эмодзи-подача: '⚽️', '♂️', '#️⃣'), тона кожи (U+1F3FB..U+1F3FF), региональные
 * индикаторы (U+1F1E6..U+1F1FF — флаги; одиночный RI — консервативно две клетки:
 * недоценка сдвинула бы рамку, переоценка оставит зазор), keycap (U+20E3)
 * и теги языка (U+E0000..U+E007F — флаги дивизионов, например Англии).
 * VS15 (U+FE0E) НЕ маркер: он выбирает ТЕКСТовую подачу, базовый символ
 * держит свою ширину ('a'+VS15 — одна клетка). */
export function isEmojiSequenceMarker(cp: number): boolean {
  return cp === 0x200d || cp === 0xfe0f || cp === 0x20e3
    || (cp >= 0x1f1e6 && cp <= 0x1f1ff)   // региональные индикаторы (флаги)
    || (cp >= 0x1f3fb && cp <= 0x1f3ff)   // модификаторы тона кожи
    || (cp >= 0xe0000 && cp <= 0xe007f);  // теги языка
}
