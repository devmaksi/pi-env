import { test } from 'node:test';
import assert from 'node:assert';
import { isEastAsianWide, isEastAsianWideChar, EAW_WIDE_RANGES, graphemes, clusterStarts, clusterEndAt, isZeroWidthCp, isEmojiSequenceMarker } from '../src/width.js';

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

// Категории ниже сняты ОДНОРАЗОВЫМ прогоном `unicodedata.category` (Unicode 15.0) —
// по образцу SAMPLE выше: рантайм-зависимостей нет.
test('isZeroWidthCp: комбинированные (Mn/Me) и форматы (Cf) — нулевая ширина продвижения', () => {
  assert.equal(isZeroWidthCp(0x0301), true);  // combining acute: Mn
  assert.equal(isZeroWidthCp(0x20e3), true);  // enclosing keycap: Me
  assert.equal(isZeroWidthCp(0x200d), true);  // ZWJ: Cf
  assert.equal(isZeroWidthCp(0xfe0f), true);  // VS16: Mn
  assert.equal(isZeroWidthCp(0xfe0e), true);  // VS15: Mn
  assert.equal(isZeroWidthCp(0xe0067), true); // тег 'g': Cf
  assert.equal(isZeroWidthCp(0x0041), false); // A
  assert.equal(isZeroWidthCp(0x0430), false); // а
  assert.equal(isZeroWidthCp(0x1f600), false); // 😀
  assert.equal(isZeroWidthCp(0x10000), false); // Linear B: Lo
  assert.equal(isZeroWidthCp(0xd800), false);  // одиночный суррогат: Cs — не нулевой
});

test('isEmojiSequenceMarker: ZWJ/VS16/RI/тона/keycap/теги — маркер; VS15 — нет', () => {
  assert.equal(isEmojiSequenceMarker(0x200d), true);   // ZWJ (семьи)
  assert.equal(isEmojiSequenceMarker(0xfe0f), true);   // VS16 (эмодзи-подача)
  assert.equal(isEmojiSequenceMarker(0x20e3), true);   // keycap
  assert.equal(isEmojiSequenceMarker(0x1f1e6), true);  // первый региональный индикатор
  assert.equal(isEmojiSequenceMarker(0x1f1ff), true);  // последний
  assert.equal(isEmojiSequenceMarker(0x1f3fb), true);  // первый тон кожи
  assert.equal(isEmojiSequenceMarker(0x1f3ff), true);  // последний
  assert.equal(isEmojiSequenceMarker(0xe0000), true);  // тег языка
  assert.equal(isEmojiSequenceMarker(0xe007f), true);  // cancel tag
  assert.equal(isEmojiSequenceMarker(0xfe0e), false);  // VS15: ТЕКСТовая подача — базовый символ держит свою ширину
  assert.equal(isEmojiSequenceMarker(0x1f600), false); // база эмодзи не маркер (сама широкая)
  assert.equal(isEmojiSequenceMarker(0x0041), false);
  assert.equal(isEmojiSequenceMarker(0x10000), false); // Linear B
});

test('graphemes: кластеры UAX#29 — последовательности одним глифом', () => {
  assert.deepEqual(graphemes('👨‍👩‍👧'), ['👨‍👩‍👧']);       // семья: ZWJ-последовательность
  assert.deepEqual(graphemes('🇷🇺'), ['🇷🇺']);               // флаг: пара региональных индикаторов
  assert.deepEqual(graphemes('\u26bd\uFE0F'), ['\u26bd\uFE0F']);     // VS16: один глиф
  assert.deepEqual(graphemes('👍🏽'), ['👍🏽']);           // тон кожи
  assert.deepEqual(graphemes('#\uFE0F\u20E3'), ['#\uFE0F\u20E3']);       // keycap
  assert.deepEqual(graphemes('e\u0301'), ['e\u0301']);               // комбинированный знак на базе
  assert.deepEqual(graphemes('🏴󠁧󠁢󠁥󠁮󠁧󠁿'), ['🏴󠁧󠁢󠁥󠁮󠁧󠁿']);   // флаг Англии: RI + теги
  assert.deepEqual(graphemes('abc'), ['a', 'b', 'c']);
  assert.deepEqual(graphemes('\u{10000}\u{10100}'), ['\u{10000}', '\u{10100}']); // узкие вне BMP — раздельно
  assert.deepEqual(graphemes(''), []);
  // одиночный суррогат сегментацию не ломает (Segmenter его терпим)
  assert.deepEqual(graphemes('\ud800'), ['\ud800']);
  assert.deepEqual(graphemes('\udc00'), ['\udc00']);
  // ANSI-код Segmenter не знает: каждый кодовый блок — отдельный кластер
  // (обход кадра пропускает такие коды регуляркой до кластерной логики)
  assert.deepEqual(graphemes('\x1b[7m'), ['\x1b', '[', '7', 'm']);
});

test('clusterStarts/clusterEndAt: начала и концы кластеров согласованы с graphemes', () => {
  const samples = ['👨‍👩‍👧аб🇷🇺', 'e\u0301x', '🏴󠁧󠁢󠁥󠁮󠁧󠁿abc', '\u{10000}\u{10100}', ''];
  for (const s of samples) {
    const starts = clusterStarts(s);
    const gs = graphemes(s);
    assert.equal(starts.length, gs.length, JSON.stringify(s));
    if (s.length > 0) assert.equal(starts[0], 0);
    let acc = 0;
    for (let i = 0; i < starts.length; i++) {
      assert.equal(starts[i], acc, `начало ${i}: ${JSON.stringify(s)}`);
      const end = clusterEndAt(starts, s.length, starts[i]!);
      assert.equal(s.slice(starts[i], end), gs[i], `конец ${i}`);
      acc = end;
    }
    assert.equal(acc, s.length);
  }
  // позиция НЕ на начале кластера (например, после ANSI-кода) — один кодовый блок
  assert.equal(clusterEndAt([0, 4], 5, 2), 3);
  // последний кластер — до конца строки
  assert.equal(clusterEndAt([0], 5, 0), 5);
});