import { test } from 'node:test';
import assert from 'node:assert';
import { isEastAsianWide, isEastAsianWideChar, EAW_WIDE_RANGES } from '../src/width.js';

// Значения выборки сняты ОДНОРАЗОВЫМ прогоном `unicodedata.east_asian_width`
// (Unicode 15.0) и зафиксированы как данные — по образцу test/glob-golden.ts:
// таблица src/width.ts сгенерирована из того же источника, и рантайм-зависимостей нет.
const SAMPLE: Array<[number, string, boolean]> = [
  [0x0041, 'A', false],        // латынь
  [0x0430, 'а', false],        // кириллица: EAW A (Ambiguous), не W/F
  [0x2191, '↑', false],        // стрелка: A — глифы приложения живёт в WIDE_CHARS
  [0x00A9, '©', false],        // N
  [0x2500, '─', false],        // box-drawing: A
  [0x010FF, 'ჿ', false],       // граница: на единицу ниже первой широкой позиции
  [0x01100, 'ᄀ', true],        // первая позиция таблицы (Hangul Jamo init.)
  [0x0115F, 'ᅟ', true],        // конец первого диапазона
  [0x01160, 'ᅠ', false],       // сразу за первым диапазоном
  [0x04E2D, '中', true],       // CJK
  [0x03042, 'あ', true],       // хирагана
  [0x0AC00, '가', true],       // hangul
  [0x0FF21, 'Ａ', true],       // fullwidth-латынь (F)
  [0x0FF0B, '＋', true],       // fullwidth-плюс (F)
  [0x1F600, '😀', true],       // эмодзи (пара суррогатов)
  [0x2329, '〈', true],         // angle bracket: W
  [0x10000, '𐀀', false],      // Linear B: N (пара суррогатов, но узкая)
  [0x20000, '𠀀', true],       // CJK extension B: не-BMP W
  [0x2FFFD, '\u{2FFFD}', true],// конец диапазона CJK extension B
  [0x30000, '𰀀', true],       // CJK extension G
  [0x10FFFF, '\u{10FFFF}', false], // последняя кодовая точка Unicode — вне таблицы
];

test('isEastAsianWide: выборка W/F против данных Unicode 15.0', () => {
  for (const [cp, ch, expected] of SAMPLE) {
    assert.equal(isEastAsianWide(cp), expected, `U+${cp.toString(16).toUpperCase().padStart(4, '0')} ${ch}`);
    assert.equal(isEastAsianWideChar(ch), expected, `isEastAsianWideChar U+${cp.toString(16).toUpperCase()}`);
  }
});

test('isEastAsianWide: суррогаты никогда не широкие (D800..DFFF)', () => {
  // пара суррогатов — не символ: лидирующий и хвостовой блоки в таблицу не попадают,
  // иначе обход кадра по кодовым блокам считал бы пару за два широких символа
  assert.equal(isEastAsianWide(0xD800), false);
  assert.equal(isEastAsianWide(0xDBFF), false);
  assert.equal(isEastAsianWide(0xDFFF), false);
  assert.equal(isEastAsianWideChar('\u{1F600}'[0]), false); // старший блок пары 😀
  assert.equal(isEastAsianWideChar('\u{1F600}'[1]), false); // хвостовой блок
  // но символ ЦЕЛИКОМ (обе блоки) — широкий
  assert.equal(isEastAsianWideChar('\u{1F600}'), true);
});

test('таблица диапазонов: отсортирована, не пересекается, не задевает суррогаты', () => {
  let prevEnd = -1;
  for (const [start, end] of EAW_WIDE_RANGES) {
    assert.ok(start <= end, `пустой диапазон ${start}..${end}`);
    assert.ok(start > prevEnd, `диапазон ${start}..${end} не отсортирован или пересекает ${prevEnd}`);
    assert.ok(start >= 0 && end <= 0x10FFFF, `диапазон ${start}..${end} вне кодового пространства`);
    assert.ok(!(start <= 0xDFFF && 0xD800 <= end), `диапазон ${start}..${end} пересекает суррогатов`);
    prevEnd = end;
  }
});