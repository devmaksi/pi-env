test('parseKeys: стрелки', () => {
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x41]), initialPrev).keys, ['up']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x42]), initialPrev).keys, ['down']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x43]), initialPrev).keys, ['right']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x44]), initialPrev).keys, ['left']);
});

test('parseKeys: esc, enter, tab, space, ctrlc', () => {
  // Одиночная ESC на границе чанка — pending: слой `Term` разрешает её как `esc` по
  // таймауту escape delay (`flushEsc`), а следующий чанк продолжает последовательность
  // (карточка «Одиночная ESC на границе чанка»)
  const esc = parseKeys(Buffer.from([0x1b]), initialPrev);
  assert.deepEqual(esc.keys, [], 'одиночная ESC на границе чанка отдана клавишей — следующий чанк мог бы быть её продолжением');
  assert.equal(esc.prev.esc, 1, 'состояние ESC не переносится между вызовами');
  assert.deepEqual(flushEsc(esc.prev).keys, ['esc']);
  assert.deepEqual(parseKeys(Buffer.from([0x0d]), initialPrev).keys, ['enter']);
  assert.deepEqual(parseKeys(Buffer.from([0x0a]), initialPrev).keys, ['enter']);
  assert.deepEqual(parseKeys(Buffer.from([0x09]), initialPrev).keys, ['tab']);
  assert.deepEqual(parseKeys(Buffer.from([0x20]), initialPrev).keys, ['space']);
  assert.deepEqual(parseKeys(Buffer.from([0x03]), initialPrev).keys, ['ctrlc']);
});

test('parseKeys: последовательность разрезана по чанкам', () => {
  const first = parseKeys(Buffer.from([0x1b, 0x5b]), initialPrev);
  assert.deepEqual(first.keys, []);
  const second = parseKeys(Buffer.from([0x41]), first.prev);
  assert.deepEqual(second.keys, ['up']);
});

// Карточка «Одиночная ESC на границе чанка»: одиночная ESC на границе чанка — pending
// (esc=1 переносится между вызовами), следующий чанк продолжает последовательность из того же
// состояния. Прежний разбор отдавал `esc` сразу, поэтому `ESC` + `[ 3 ~` в двух чтениях
// stdin рассыпались: автомат сбрасывался в состояние 0, и `[`, `3`, `~` становились печатными.
test('parseKeys: одиночная ESC на границе чанка — pending, следующий чанк продолжает последовательность', () => {
  const pend = parseKeys(Buffer.from([0x1b]), initialPrev);
  assert.deepEqual(pend.keys, []);
  assert.equal(pend.prev.esc, 1);

  const del = parseKeys(Buffer.from([0x5b, 0x33, 0x7e]), pend.prev);
  assert.deepEqual(del.keys, ['delete'], 'ESC + `[ 3 ~` в двух чтениях — не Delete');
  assert.deepEqual(del.prev, initialPrev);

  const bracket = parseKeys(Buffer.from([0x5b]), pend.prev);
  assert.deepEqual(bracket.keys, []);
  assert.deepEqual(parseKeys(Buffer.from([0x41]), bracket.prev).keys, ['up'], 'разрезанная стрелка — не up');

  const sr = parseKeys(Buffer.from([0x5b, 0x31, 0x3b, 0x35, 0x43]), pend.prev);
  assert.deepEqual(sr.keys, [], 'Shift+Right, разрезанный на ESC, дал мусор');
  assert.deepEqual(sr.prev, initialPrev);
});

test('parseKeys: разрезание на границе ESC эквивалентно разбору целого', () => {
  // Инвариант карточки: разрез чанка не меняет результат разбора
  const cases: Array<[string, number[]]> = [
    ['Delete', [0x1b, 0x5b, 0x33, 0x7e]],
    ['Shift+Right', [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x43]],
    ['CUP', [0x1b, 0x5b, 0x31, 0x3b, 0x32, 0x48]],
    ['ESC ESC', [0x1b, 0x1b]],
    ['ESC + печатный', [0x1b, 0x61]],
    ['Enter после ESC', [0x1b, 0x0d]],
  ];
  for (const [name, bytes] of cases) {
    const whole = parseKeys(Buffer.from(bytes), initialPrev).keys;
    const split = parseKeys(Buffer.from([bytes[0]!]), initialPrev);
    const rest = parseKeys(Buffer.from(bytes.slice(1)), split.prev);
    assert.deepEqual([...split.keys, ...rest.keys], whole, `${name}: разбор по частям отличается от целого`);
  }
});

test('flushEsc: pending-ESC по таймауту — клавиша Esc; нет pending — no-op', () => {
  const pend = parseKeys(Buffer.from([0x1b]), initialPrev);
  const flushed = flushEsc(pend.prev);
  assert.deepEqual(flushed.keys, ['esc']);
  assert.deepEqual(flushed.prev, initialPrev, 'после таймаута автомат сброшен');

  const done = parseKeys(Buffer.from([0x1b, 0x5b, 0x41]), initialPrev);
  assert.deepEqual(flushEsc(done.prev), { keys: [], prev: done.prev }, 'flush после разобранной последовательности отдал esc');

  assert.deepEqual(flushEsc(flushed.prev).keys, [], 'повторный flush отдал esc ещё раз');
});

test('term: приложение работает в alternate screen', () => {
  const realOut = process.stdout;
  const realIn = process.stdin;
  const writes: string[] = [];
  Object.defineProperty(process, 'stdout', {
    value: {
      write: (s: string) => { writes.push(s); return true; },
      columns: 80,
      rows: 24,
      isTTY: true,
    },
    configurable: true,
  });
  Object.defineProperty(process, 'stdin', {
    value: {
      setRawMode: () => {},
      resume: () => {},
      pause: () => {},
      on: () => {},
      removeListener: () => {},
      isTTY: true,
    },
    configurable: true,
  });
  try {
    const term = createTerm();
    term.start();
    const afterStart = writes.join('');
    assert.ok(afterStart.includes('\x1b[?1049h'), 'start() переключает на alternate screen');
    assert.ok(afterStart.includes('\x1b[?25l'), 'start() скрывает курсор');
    term.stop();
    const afterStop = writes.join('');
    assert.ok(afterStop.includes('\x1b[?25h'), 'stop() показывает курсор');
    assert.ok(afterStop.includes('\x1b[?1049l'), 'stop() выходит из alternate screen');
    assert.ok(
      afterStop.indexOf('\x1b[?25h') < afterStop.indexOf('\x1b[?1049l'),
      'курсор показывается до возврата в основной экран',
    );
  } finally {
    Object.defineProperty(process, 'stdout', { value: realOut, configurable: true });
    Object.defineProperty(process, 'stdin', { value: realIn, configurable: true });
  }
});


test('term: повторный stop() не пишет escape-коды повторно', () => {
  withFakeTermStreams((writes, raw) => {
    const term = createTerm();
    term.start();
    term.stop();
    term.stop();
    assert.equal(writes.filter((w) => w.includes('\x1b[?1049l')).length, 1, 'выход из alternate screen один раз');
    assert.equal(writes.filter((w) => w.includes('\x1b[?25h')).length, 1, 'курсор показывается один раз');
    assert.deepEqual(raw, [true, false], 'raw-режим выключается один раз');
  });
});

test('term: повторный start() не включает alternate screen повторно', () => {
  withFakeTermStreams((writes, raw) => {
    const term = createTerm();
    term.start();
    term.start();
    assert.equal(writes.filter((w) => w.includes('\x1b[?1049h')).length, 1, 'alternate screen включается один раз');
    assert.deepEqual(raw, [true], 'raw-режим включается один раз');
  });
});

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

// Карточка «Одиночная ESC на границе чанка»: таймер escape delay живёт в слое `Term` —
// одиночная ESC разрешается как `esc` по таймауту, а чанк-продолжение его отменяет.
test('term: одиночная ESC — клавиша Esc по таймауту escape delay', async () => {
  await withFakeTermStreams(async (_writes, _raw, feed) => {
    const term = createTerm();
    term.start();
    try {
      feed(Buffer.from([0x1b]));
      const key = await Promise.race([term.key(), sleep(500).then(() => 'never')]);
      assert.equal(key, 'esc', 'pending-ESC не разрешён как Esc по таймауту');
    } finally {
      term.stop();
    }
  });
});

test('term: чанк-продолжение отменяет таймер pending-ESC', async () => {
  await withFakeTermStreams(async (_writes, _raw, feed) => {
    const term = createTerm();
    term.start();
    try {
      feed(Buffer.from([0x1b]));
      feed(Buffer.from([0x5b, 0x33, 0x7e])); // `[ 3 ~` — следующее чтение stdin
      assert.equal(await term.key(), 'delete', 'ESC + `[ 3 ~` в двух чтениях — не Delete');
      // Таймер не должен выдать лишний `esc`: pending разрешён чанком
      const stray = await Promise.race([term.key(), sleep(ESCAPE_TIMEOUT_MS * 3).then(() => null)]);
      assert.equal(stray, null, 'после чанка-продолжения выдан лишний esc');
    } finally {
      term.stop();
    }
  });
});

test('term: stop() гасит таймер pending-ESC', async () => {
  await withFakeTermStreams(async (_writes, _raw, feed) => {
    const term = createTerm();
    term.start();
    feed(Buffer.from([0x1b]));
    term.stop();
    const stray = await Promise.race([term.key(), sleep(ESCAPE_TIMEOUT_MS * 3).then(() => null)]);
    assert.equal(stray, null, 'после stop() pending-ESC выдал esc');
  });
});

import { test } from 'node:test';
import assert from 'node:assert';
import { copyToClipboard, createTerm, ESCAPE_TIMEOUT_MS, flushEsc, initialPrev, parseKeys } from '../src/terminal.js';
import { withFakeTermStreams } from './fake-streams.js';
import { JUNK_SEQUENCES, keysOf } from './csi-input.js';

test('parseKeys: печатные ASCII-символы', () => {
  assert.deepEqual(parseKeys(Buffer.from('ab'), initialPrev).keys, ['a', 'b']);
});

test('parseKeys: backspace', () => {
  assert.deepEqual(parseKeys(Buffer.from([0x7f]), initialPrev).keys, ['backspace']);
});

test('parseKeys: кириллица (2 и 3 байта)', () => {
  assert.deepEqual(parseKeys(Buffer.from('яж'), initialPrev).keys, ['я', 'ж']);
});

test('parseKeys: символ UTF-8 разрезан по чанкам', () => {
  const first = parseKeys(Buffer.from([0xd1]), initialPrev);
  assert.deepEqual(first.keys, []);
  const second = parseKeys(Buffer.from([0x8f]), first.prev);
  assert.deepEqual(second.keys, ['я']);
  assert.deepEqual(second.prev.utf8, []);
});

test('parseKeys: смешанная последовательность', () => {
  assert.deepEqual(parseKeys(Buffer.from('a\u044f\x7f\x1b[\x41'), initialPrev).keys, ['a', 'я', 'backspace', 'up']);
});

test('parseKeys: неизвестная CSI-последовательность игнорируется', () => {
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x4f]), initialPrev).keys, []);
});

// Карточка «Unhandled escape sequences inject junk characters into text fields»: после `ESC [`
// разбирались только стрелки `A`..`D`, а остальные байты CSI автомат выбрасывал по одному и
// печатал остальное: `Delete` → `~`, `PageUp` → `~`, `Shift+Right` → `;`, `5`, `C`.
// Теперь CSI дочитывается до финального байта и даёт именованное действие либо ничего.
test('parseKeys: матрица `~`-клавиш — именованное действие', () => {
  const matrix: Array<[string, number[], string[]]> = [
    ['Insert', [0x1b, 0x5b, 0x32, 0x7e], ['insert']],
    ['Delete', [0x1b, 0x5b, 0x33, 0x7e], ['delete']],
    ['Home (ESC [ 1 ~)', [0x1b, 0x5b, 0x31, 0x7e], ['home']],
    ['Home (ESC [ 7 ~)', [0x1b, 0x5b, 0x37, 0x7e], ['home']],
    ['End (ESC [ 8 ~)', [0x1b, 0x5b, 0x38, 0x7e], ['end']],
    ['PageUp', [0x1b, 0x5b, 0x35, 0x7e], ['pageup']],
    ['PageDown', [0x1b, 0x5b, 0x36, 0x7e], ['pagedown']],
    // модификатор — во втором параметре, клавиша та же
    ['Ctrl+Delete (ESC [ 3 ; 5 ~)', [0x1b, 0x5b, 0x33, 0x3b, 0x35, 0x7e], ['delete']],
  ];
  for (const [name, bytes, want] of matrix) {
    assert.deepEqual(parseKeys(Buffer.from(bytes), initialPrev).keys, want, name);
  }
});

test('parseKeys: Home/End без параметров и стрелки с модификатором', () => {
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x48]), initialPrev).keys, ['home']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x46]), initialPrev).keys, ['end']);
  // с параметрами это управление курсором терминала (`ESC [ 1 ; 5 C` — Shift+Right,
  // `ESC [ 1 ; 2 H` — CUP), а не клавиша приложения: действия нет
  for (const bytes of [
    [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x43], // Shift+Right
    [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x44], // Shift+Left
    [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x41], // Shift+Up
    [0x1b, 0x5b, 0x31, 0x3b, 0x35, 0x42], // Shift+Down
    [0x1b, 0x5b, 0x31, 0x3b, 0x32, 0x48], // CUP
  ]) {
    assert.deepEqual(parseKeys(Buffer.from(bytes), initialPrev).keys, [], `0x${bytes.at(-1)!.toString(16)}`);
  }
});

// Последовательности, у которых клавиши приложения нет вовсе: маски ED/EL и CUP,
// ответы терминала на запросы, focus-события, kitty-протокол.
const CSI_SILENT: Array<[string, number[]]> = [
  ['CUP (ESC [ 1 ; 2 H)', [0x1b, 0x5b, 0x31, 0x3b, 0x32, 0x48]],
  ['ED (ESC [ 2 J)', [0x1b, 0x5b, 0x32, 0x4a]],
  ['EL (ESC [ K)', [0x1b, 0x5b, 0x4b]],
  ['Focus in/out (ESC [ I ESC [ O)', [0x1b, 0x5b, 0x49, 0x1b, 0x5b, 0x4f]],
  ['Ответ терминала DA (ESC [ ? 1 ; 2 c)', [0x1b, 0x5b, 0x3f, 0x31, 0x3b, 0x32, 0x63]],
  ['kitty-флаги (ESC [ ? u)', [0x1b, 0x5b, 0x3f, 0x75]],
  ['CSI u (ESC [ 27 ; 5 ; 13 ~)', [0x1b, 0x5b, 0x32, 0x37, 0x3b, 0x35, 0x3b, 0x31, 0x33, 0x7e]],
  ['пустой параметр (ESC [ ~)', [0x1b, 0x5b, 0x7e]],
];

test('parseKeys: маски ED/EL/CUP и ответы терминала не дают ни одного действия', () => {
  for (const [name, bytes] of CSI_SILENT) {
    const got = parseKeys(Buffer.from(bytes), initialPrev);
    assert.deepEqual(got.keys, [], name);
    assert.deepEqual(got.prev, initialPrev, `${name}: автомат завис в CSI`);
  }
});

test('parseKeys: ни один байт CSI не становится печатным символом', () => {
  for (const [name, bytes] of JUNK_SEQUENCES) {
    for (const k of keysOf(bytes)) {
      assert.ok([...k].length > 1, `${name}: «${k}» — печатный символ из байтов escape-последовательности`);
    }
  }
});

test('parseKeys: CSI разрезана по чанкам — параметры переносятся', () => {
  const a = parseKeys(Buffer.from([0x1b, 0x5b, 0x33]), initialPrev);
  assert.deepEqual(a.keys, []);
  assert.equal(a.prev.esc, 2, 'автомат ждёт финальный байт');
  assert.deepEqual(a.prev.csi, [0x33], 'параметр не потерян между чанками');
  assert.deepEqual(parseKeys(Buffer.from([0x7e]), a.prev).keys, ['delete']);
  // `ESC [` и параметры в разных чанках: состояние CSI переносится
  // (одиночная ESC на границе чанка — pending: следующий чанк продолжает последовательность,
  // таймер слоя `Term` разрешает её как `esc` по таймауту)
  let prev = initialPrev;
  const keys: string[] = [];
  for (const part of [[0x1b, 0x5b], [0x31, 0x3b], [0x35, 0x43]]) {
    const r = parseKeys(Buffer.from(part), prev);
    keys.push(...r.keys);
    prev = r.prev;
  }
  assert.deepEqual(keys, [], 'Shift+Right дал мусор');
  assert.deepEqual(prev, initialPrev, 'автомат не завис в CSI');
});

test('parseKeys: оборванная CSI не печатает накопленные параметры', () => {
  // новая ESC обрывает незавершённую последовательность
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x31, 0x3b, 0x1b, 0x5b, 0x41]), initialPrev).keys, ['up']);
  // управляющий байт внутри CSI — последовательность испорчена, автомат сброшен
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x07]), initialPrev).keys, []);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x07]), initialPrev).prev, initialPrev);
});

// Находка 2 ревью 79caad4: прежний разбор (и первая версия правки) вместе с битой CSI терял
// и байт, который её оборвал: Enter, Tab, Backspace и UTF-8-побег после `ESC [ 3` пропадали.
test('parseKeys: байт, оборвавший CSI, разбирается как обычный ввод', () => {
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x0d]), initialPrev).keys, ['enter']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x0a]), initialPrev).keys, ['enter']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x09]), initialPrev).keys, ['tab']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x7f]), initialPrev).keys, ['backspace']);
  // BEL — управляющий, его и быть не должно
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x07]), initialPrev).keys, []);
  // UTF-8-побег после битой CSI живёт через чанки, как и обычный
  const half = parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0xd1]), initialPrev);
  assert.deepEqual(half.keys, []);
  assert.deepEqual(half.prev.utf8, [0xd1], 'UTF-8-лидирующий байт после битой CSI потерян');
  assert.deepEqual(parseKeys(Buffer.from([0x8f]), half.prev).keys, ['я']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0xd1, 0x8f]), initialPrev).keys, ['я']);
  // перечитывание байта не зацикливается и не съедает следующую клавишу
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x5b, 0x33, 0x0d, 0x1b, 0x5b, 0x41]), initialPrev).keys, ['enter', 'up']);
});

test('parseKeys: длинные параметры CSI дочитываются и не печатаются', () => {
  const bytes = [0x1b, 0x5b, ...Array(200).fill(0x30), 0x7e];
  assert.deepEqual(parseKeys(Buffer.from(bytes), initialPrev).keys, []);
});

test('parseKeys: ESC обрывает незавершённый UTF-8-побег (фантомного символа нет)', () => {
  const a = parseKeys(Buffer.from([0xd1, 0x1b, 0x5b, 0x41]), initialPrev);
  assert.deepEqual(a.keys, ['up']);
  assert.deepEqual(a.prev.utf8, [], 'лидирующий байт UTF-8 дожил до следующего чанка');
  assert.deepEqual(parseKeys(Buffer.from([0x8f]), a.prev).keys, [], 'из обрезанного побега вырос символ');
});

// Карточка «SS3 (ESC O …) всё ещё печатает буквы»: после `ESC` разбирались только `[` (CSI),
// поэтому F1 (`ESC O P`) давал `esc` + `P` ('O' съедалось правилом ESC+символ), а стрелки
// application cursor mode — `esc` + `A`: в суб-экране `esc` закрывал его, а буква доходила
// до следующего экрана; там, где суб-экрана нет, — тот же мусор в значении.
// Теперь SS3 съедается: `A`..`D` — навигация, прочие финальные байты (0x40..0x7e) — ничего.
test('parseKeys: SS3 — стрелки application-режима и F1..F4', () => {
  const matrix: Array<[string, number[], string[]]> = [
    ['Up (ESC O A)', [0x1b, 0x4f, 0x41], ['up']],
    ['Down (ESC O B)', [0x1b, 0x4f, 0x42], ['down']],
    ['Right (ESC O C)', [0x1b, 0x4f, 0x43], ['right']],
    ['Left (ESC O D)', [0x1b, 0x4f, 0x44], ['left']],
    ['F1 (ESC O P)', [0x1b, 0x4f, 0x50], []],
    ['F2 (ESC O Q)', [0x1b, 0x4f, 0x51], []],
    ['F3 (ESC O R)', [0x1b, 0x4f, 0x52], []],
    ['F4 (ESC O S)', [0x1b, 0x4f, 0x53], []],
  ];
  for (const [name, bytes, want] of matrix) {
    const got = parseKeys(Buffer.from(bytes), initialPrev);
    assert.deepEqual(got.keys, want, name);
    assert.deepEqual(got.prev, initialPrev, `${name}: автомат завис после SS3`);
  }
});

// Граница Alt: Alt-клавиша шлётся как ESC + символ, поэтому SS3 принимается только когда
// `ESC`, `O` и один финальный байт идут подряд, и больше финального байта ничего не съедается.
test('parseKeys: граница SS3 — Alt-клавиши и байты после финального не затронуты', () => {
  // ESC + символ (Alt): как прежде — esc отдан, символ съедается правилом ESC+символ
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x78]), initialPrev).keys, ['esc']);
  // ESC O без финального байта подряд — не SS3: прежний разбор (esc), pending-состояния нет
  const pend = parseKeys(Buffer.from([0x1b, 0x4f]), initialPrev);
  assert.deepEqual(pend.keys, ['esc']);
  assert.equal(pend.prev.esc, 0, 'после ESC O автомат остался pending — следующая клавиша была бы съедена');
  // байт после `ESC O` без финала разбирается в состоянии 0 (клавиша не теряется)
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x4f, 0x0d]), initialPrev).keys, ['esc', 'enter']);
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x4f, 0x20]), initialPrev).keys, ['esc', 'space']);
  // больше финального байта ничего не съедается: следующий байт — уже состояние 0
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x4f, 0x50, 0x78]), initialPrev).keys, ['x']);
  // после съеденного SS3 автомат чист: следующая последовательность разбирается обычно
  assert.deepEqual(parseKeys(Buffer.from([0x1b, 0x4f, 0x41, 0x1b, 0x5b, 0x41]), initialPrev).keys, ['up', 'up']);
});

test('copyToClipboard: OSC 52 с base64 UTF-8', () => {
  const w: string[] = [];
  copyToClipboard('npm i -g @devmaksi/pi-env@latest', (s) => w.push(s));
  assert.deepEqual(w, ['\x1b]52;c;' + Buffer.from('npm i -g @devmaksi/pi-env@latest', 'utf8').toString('base64') + '\x07']);
});
