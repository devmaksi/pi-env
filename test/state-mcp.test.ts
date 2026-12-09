import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, reducer, listLength, freshMcpForm, freshMcpTab, enumValues, MCP_TYPES, MCP_EXPOSURES, TEXT_ROWS, type AppState, type ReducerCtx } from '../src/state.js';
import { isPrintable } from '../src/state-mcp.js';
import type { Catalog } from '../src/catalog.js';
import type { McpServer } from '../src/mcp.js';
import { t } from '../src/i18n.js';
import { junkKeys } from './csi-input.js';

/** Контекст reducer: имена окружений + раскладка. */
const rc = (names: string[], two = true): ReducerCtx => ({ envNames: names, twoColumns: two });

const mcpServers: McpServer[] = [
  { name: 'docs', type: 'http', args: [], env: {}, url: 'https://e/mcp', headers: {}, exposure: 'deferred' },
  { name: 'fs', type: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: {}, headers: {} },
];
const catalog: Catalog = { providers: [], tools: [], packages: [], skills: [], mcp: mcpServers };
const envs = (n: number) => Array.from({ length: n }, (_, i) => `env${i}`);

function tabState(over: Partial<AppState> = {}): AppState {
  return { ...initialState(catalog), tab: 'mcp', selected: 0, ...over };
}

test('listLength: mcp — серверы + «Добавить» только по снимку', () => {
  // `mcpCount` из сигнатуры убран: число на месте снимка не принимает компилятор, а без снимка
  // возвращаем 0 («списка нет»), а не правдоподобную длину по `catalog.mcp.length`.
  assert.equal(listLength('mcp', 0, 0, tabState()), 3);
  assert.equal(listLength('mcp', 0), 0);
});

// Живые серверы вне mcp.json (project-override) входят в нарисованный список, поэтому и длина
// списка, и граница кнопки, и курсор берутся из union `mergeLive`, а не из `catalog.mcp.length`.
const liveReport = (name: string) => ({
  servers: name === '' ? [] : [{
    name, scope: 'global', source: '/p/.pi/mcp.json', enabled: true, exposure: 'codemode',
    transport: 'npx', state: 'connected' as const, tools: [],
  }],
  errors: [],
});

test('listLength mcp со снимком — union конфига и живого отчёта + «Добавить»', () => {
  const s = tabState({ mcpCheck: 'done', mcpLive: liveReport('project-only') });
  assert.equal(listLength('mcp', 0, 0, s), 4);   // docs, fs, project-only, кнопка
});

test('↓ доезжает до «＋ Добавить», когда есть живой сервер вне mcp.json', () => {
  let s = tabState({ mcpCheck: 'done', mcpLive: liveReport('project-only') });
  for (let i = 0; i < 3; i++) s = reducer(s, 'down', rc(envs(0)));
  assert.equal(s.selected, 3);
  s = reducer(s, 'enter', rc(envs(0)));
  assert.equal(s.mcp?.view, 'add');
});

test('Enter на живой строке вне конфига — только выбор, форма не открывается', () => {
  const s = reducer(tabState({ mcpCheck: 'done', mcpLive: liveReport('project-only'), selected: 2 }), 'enter', rc(envs(0)));
  assert.equal(s.mcp, null);
});

// `selected` — один на все списки кадра, а живой отчёт приходит фоном: пользователь успевает
// уйти TAB'ом, и кламп чужого списка сдвинул бы курсор «Окружений» или «Настроек».
test('mcp-live-result на «Настройках» и «Окружениях» курсор не двигает', () => {
  const live = { type: 'mcp-live-result' as const, ok: true, message: '', scope: 'main' as const, report: liveReport('') };
  const settings = { ...initialState(catalog), tab: 'settings' as const, selected: 3, mcpCheck: 'checking' as const };
  const s1 = reducer(settings, live, rc(envs(0)));
  assert.equal(s1.mcpCheck, 'done');
  assert.equal(s1.selected, 3);                                   // «Язык» остаётся выбран
  const many = Array.from({ length: 10 }, (_, i) => `e${i}`);
  const envsTab = { ...initialState(catalog), tab: 'envs' as const, selected: 7, mcpCheck: 'checking' as const };
  assert.equal(reducer(envsTab, live, rc(many)).selected, 7);     // e7 остаётся выбран
});

test('mcp-live-result укоротил список — курсор не за последней строкой', () => {
  const at = tabState({ mcpCheck: 'done', mcpLive: liveReport('project-only'), selected: 3 });
  const next = reducer(at, { type: 'mcp-live-result', ok: true, message: '', scope: 'main', report: liveReport('') }, rc(envs(0)));
  assert.equal(next.selected, 2);                                      // docs, fs, кнопка
});

test('mcp-result (main) — курсор остаётся на кнопке при живой строке вне конфига', () => {
  const at = {
    ...tabState({ mcpCheck: 'done', mcpLive: liveReport('project-only'), selected: 3 }),
    mcp: freshMcpTab({ view: 'submitting', form: freshMcpForm(), removing: null }),
  };
  const next = reducer(at, { type: 'mcp-result', ok: true, message: 'ok', scope: 'main' }, rc(envs(0)));
  assert.equal(next.mcp, null);
  assert.equal(next.selected, 3);
});

test('initialState: mcp null', () => {
  assert.equal(initialState().mcp, null);
  assert.equal(initialState(catalog).mcp, null);
});

test('Enter на «Добавить» (selected = n) — форма', () => {
  const s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'add');
  assert.equal(s.mcp?.form?.name, '');
});

test('Enter на сервере — только выбор (mcp остаётся null)', () => {
  const s = reducer(tabState({ selected: 0 }), 'enter', rc(envs(1)));
  assert.equal(s.mcp, null);
});

test('↑↓ в списке — кламп на границах', () => {
  let s = reducer(tabState({ selected: 0 }), 'up', rc(envs(1)));
  assert.equal(s.selected, 0);
  s = reducer(tabState({ selected: 2 }), 'down', rc(envs(1)));
  assert.equal(s.selected, 2);
  s = reducer(tabState({ selected: 0 }), 'down', rc(envs(1)));
  assert.equal(s.selected, 1);
});

test('Форма: ввод имени, caret, backspace', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  s = reducer(s, 'f', rc(envs(1)));
  s = reducer(s, 's', rc(envs(1)));
  assert.equal(s.mcp?.form?.name, 'fs');
  s = reducer(s, 'left', rc(envs(1)));
  assert.equal(s.mcp?.form?.caret, 1);
  s = reducer(s, 'backspace', rc(envs(1)));
  // стирается символ ПЕРЕД кареткой (находка 1 ревью: `slice(0, -1)` стирал последний
  // символ строки, куда бы ни смотрела каретка)
  assert.equal(s.mcp?.form?.name, 's');
  assert.equal(s.mcp?.form?.caret, 0);
});

test('Форма: «Тип» — ←/→ меняют значение со циклом, курсор на строке', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));                       // строка «Тип» (stdio: индекс 1)
  assert.equal(s.mcp?.form?.cursor, 1);
  s = reducer(s, 'right', rc(envs(1)));
  assert.equal(s.mcp?.form?.type, 'http');
  assert.equal(s.mcp?.form?.cursor, 1);                      // курсор не прыгнул
  s = reducer(s, 'right', rc(envs(1)));                      // цикл по концу списка
  assert.equal(s.mcp?.form?.type, 'stdio');
  s = reducer(s, 'left', rc(envs(1)));                       // цикл через начало
  assert.equal(s.mcp?.form?.type, 'http');
});

test('Форма: «Exposure» — 4 значения по ←/→ со циклом в обе стороны', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (let i = 0; i < 7; i++) s = reducer(s, 'down', rc(envs(1)));  // stdio: «Exposure» — индекс 7
  assert.equal(s.mcp?.form?.exposure, 'codemode');
  s = reducer(s, 'left', rc(envs(1)));
  assert.equal(s.mcp?.form?.exposure, 'hidden');
  for (let i = 0; i < 4; i++) s = reducer(s, 'right', rc(envs(1)));
  assert.equal(s.mcp?.form?.exposure, 'hidden');            // цикл: 4 шага → тот же цикл
  assert.equal(s.mcp?.form?.cursor, 7);                     // и курсор по-прежнему на строке
});

test('Форма: ↑/↓ на enum-строке значение не меняют — только переход по строкам', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));                       // «Тип»
  const before = s.mcp!.form!;
  s = reducer(s, 'down', rc(envs(1)));
  assert.equal(s.mcp?.form?.type, before.type);
  assert.equal(s.mcp?.form?.cursor, 2);                      // «Команда»
  s = reducer(s, 'up', rc(envs(1)));
  assert.equal(s.mcp?.form?.cursor, 1);
  assert.equal(s.mcp?.form?.type, before.type);
});

test('Форма: Enter на enum-строке — не список и не submit', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));                       // «Тип»
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'add');                           // submit (submitting) не случился
  assert.equal(s.mcp?.form?.type, 'stdio');
  assert.equal(s.mcp?.form?.cursor, 1);                            // курсор не ушёл в список значений
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc(envs(1)));  // stdio: «Exposure» — индекс 7
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'add');
  assert.equal(s.mcp?.form?.exposure, 'codemode');
  assert.equal(s.mcp?.form?.cursor, 7);                             // и здесь курсор остался на строке
});

test('Форма: смена «Типа» перестраивает набор строк, курсор остаётся на «Тип»', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of ['f', 's']) s = reducer(s, ch, rc(envs(1)));    // имя «fs»
  s = reducer(s, 'down', rc(envs(1)));                       // «Тип» (индекс 1)
  s = reducer(s, 'right', rc(envs(1)));                      // → http: набор строк 6 вместо 9
  assert.equal(s.mcp?.form?.type, 'http');
  assert.equal(s.mcp?.form?.cursor, 1);                      // курсор не сдвинулся перестройкой
  s = reducer(s, 'down', rc(envs(1)));                       // следующая строка http-набора — «URL»
  s = reducer(s, 'u', rc(envs(1)));
  assert.equal(s.mcp?.form?.url, 'u');
  assert.equal(s.mcp?.form?.name, 'fs');
  for (let i = 0; i < 3; i++) s = reducer(s, 'down', rc(envs(1)));
  assert.equal(s.mcp?.form?.cursor, 5);                      // «Добавить» http: кламп, не выход за набор
});

test('Форма: UI-поля `select` больше нет; esc закрывает форму', () => {
  const f = freshMcpForm() as unknown as Record<string, unknown>;
  assert.equal('select' in f, false);
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));
  s = reducer(s, 'right', rc(envs(1)));                       // значение изменено
  s = reducer(s, 'esc', rc(envs(1)));
  assert.equal(s.mcp, null);                                  // Esc — выход из формы, не «назад из списка»
});

test('Форма: валидация на «Добавить» — ошибка пустого имени', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (let i = 0; i < 8; i++) s = reducer(s, 'down', rc(envs(1))); // строка «Добавить»
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'add');
  assert.equal(s.mcp?.form?.error, t('ru', 'err.mcp-name-empty'));
});

test('Форма: submit — view submitting', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of ['f', 's', '2']) s = reducer(s, ch, rc(envs(1))); // имя fs2
  s = reducer(s, 'down', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1))); // строка «Команда»
  for (const ch of ['n', 'p', 'x']) s = reducer(s, ch, rc(envs(1)));
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc(envs(1))); // строка «Добавить»
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'submitting');
  assert.equal(s.mcp?.form?.name, 'fs2');
});

// Карточка «Текстовые поля молча игнорируют не-ASCII ввод»: предикат принимал только
// ASCII 0x21..0x7e, поэтому кириллица в поле исчезала молча (тот же класс дефекта, что
// молчавшая подсказка клавиши): кадр не менялся, ошибки не было.
test('isPrintable: не-ASCII проходит; сервисные действия, управляющие коды и объекты — нет', () => {
  for (const ch of ['a', 'Z', '0', '-', '_', '!', '~', 'х', 'Ж', 'ё', 'é', 'β', '中', '😀', '·', '\u0301']) {
    assert.equal(isPrintable(ch), true, `«${ch}» обязана печататься в поле`);
  }
  for (const a of ['enter', 'esc', 'tab', 'space', 'backspace', 'up', 'down', 'left', 'right', 'ctrlc']) {
    assert.equal(isPrintable(a), false, `«${a}» — действие, а не символ поля`);
  }
  for (const c of ['\u0000', '\u001b', '\u007f', '\u0080', '\u009f', ' ']) {
    assert.equal(isPrintable(c), false, `управляющий код/пробел U+${c.codePointAt(0)!.toString(16)} не печатается`);
  }
  // Находка 4 ревью: разделители и форматные кодпоинты. Раньше стоял числовой
  // диапазон, и они проходили: в необерегаемом поле невидимый символ оставался в
  // значении, а причина не называлась.
  for (const c of ['\u00a0', '\u00ad', '\u200b', '\u200e', '\u2060', '\u2028', '\u2029', '\u3000']) {
    assert.equal(isPrintable(c), false, `невидимый U+${c.codePointAt(0)!.toString(16)} не печатается`);
  }
  assert.equal(isPrintable('ab'), false, 'две клавиши — не один символ');
  assert.equal(isPrintable({ type: 'run-result', ok: true }), false);
});

test('Форма: кириллица в имени видна сразу, «Добавить» объясняет причину', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of 'сервер') s = reducer(s, ch, rc(envs(1)));
  assert.equal(s.mcp?.form?.name, 'сервер', 'поле проглотило не-ASCII');
  assert.equal(s.mcp?.form?.caret, 6);
  s = reducer(s, 'down', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1))); // строка «Команда»
  for (const ch of ['n', 'p', 'x']) s = reducer(s, ch, rc(envs(1)));
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc(envs(1))); // строка «Добавить»
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'add', 'submit с невалидным именем не должен был состояться');
  assert.equal(s.mcp?.form?.error, t('ru', 'err.mcp-name-invalid'));
});

// Находки 1 и 2 ревью 575c74e: имя MCP-сервера — третье поле (после имени копии и имени
// формы), где каретка по кодовым точкам и Backspace по символу не были закреплены тестом.
test('Форма MCP: символ вне BMP — каретка после пары, Backspace стирает его целиком', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  s = reducer(s, '😀', rc(envs(1)));
  assert.equal(s.mcp?.form?.name, '😀');
  assert.equal(s.mcp?.form?.caret, 2, 'каретка шагает на длину символа, а не на 1');
  s = reducer(s, 'y', rc(envs(1)));
  assert.equal(s.mcp?.form?.name, '😀y');
  assert.ok(s.mcp?.form?.name?.isWellFormed(), 'вставка после пары прорезала суррогат');
  s = reducer(s, 'backspace', rc(envs(1)));
  assert.ok(s.mcp?.form?.name?.isWellFormed(), 'Backspace оставил одиночный суррогат');
  assert.equal(s.mcp?.form?.name, '😀');
  s = reducer(s, 'backspace', rc(envs(1)));
  assert.equal(s.mcp?.form?.name, '', 'эмодзи стёрт целиком');
  assert.equal(s.mcp?.form?.caret, 0);
  let l = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  l = reducer(l, '😀', rc(envs(1)));
  l = reducer(l, 'left', rc(envs(1)));
  assert.equal(l.mcp?.form?.caret, 0, '← должно сесть к левому краю пары, а не внутрь неё');
  assert.ok(reducer(l, 'y', rc(envs(1))).mcp?.form?.name?.isWellFormed(), 'вставка после ← прорезала пару');
});

// Находка 4 ревью: невидимые символы не должны попадать ни в одно значение поля.
test('Форма: невидимые и форматирующие символы не попадают в значение', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of ['a', 'b', '\u00a0', '\u00ad', '\u200b', '\u2028', '\u3000']) s = reducer(s, ch, rc(envs(1)));
  assert.equal(s.mcp?.form?.name, 'ab', 'невидимый символ попал в имя сервера');
  assert.equal(s.mcp?.form?.caret, 2);
});

// Backspace стирает символ ПЕРЕД кареткой, а не последний символ строки: каретка
// может стоять в середине значения (URL, аргументы), и раньше стеря уезжала в конец.
test('Форма MCP: Backspace стирает символ перед кареткой', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of 'abc') s = reducer(s, ch, rc(envs(1)));
  s = reducer(s, 'left', rc(envs(1)));
  assert.equal(s.mcp?.form?.caret, 2);
  s = reducer(s, 'backspace', rc(envs(1)));
  assert.equal(s.mcp?.form?.name, 'ac');
  assert.equal(s.mcp?.form?.caret, 1);
});

// Карточка «Привязать delete/home/end/pageup/pagedown в текстовых полях»: поля формы MCP —
// третье поле с кареткой. Мутация «Delete == Backspace» роняет Delete-assert: при каретке 2
// после 'left' Backspace стёр бы 'b' (результат 'ac'), а Delete стирает 'c' (результат 'ab').
test('Форма MCP: Home/End двигают каретку, Delete стирает символ после каретки', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of 'abc') s = reducer(s, ch, rc(envs(1)));
  s = reducer(s, 'left', rc(envs(1))); // каретка 2
  s = reducer(s, 'delete', rc(envs(1)));
  assert.equal(s.mcp?.form?.name, 'ab', 'Delete стёр символ до каретки — это Backspace');
  assert.equal(s.mcp?.form?.caret, 2, 'каретка Delete остаётся на месте');
  s = reducer(s, 'home', rc(envs(1)));
  assert.equal(s.mcp?.form?.caret, 0);
  s = reducer(s, 'end', rc(envs(1)));
  assert.equal(s.mcp?.form?.caret, 2);
  const atEnd = reducer(s, 'delete', rc(envs(1)));
  assert.equal(atEnd.mcp?.form?.name, 'ab', 'Delete в конце строки — ничего');
  assert.equal(atEnd.mcp?.form?.caret, 2);
});

// PgUp/PgDn формы MCP: шаг по строкам с зажимом (stdio-формы 9 строк — страница не помещается,
// граница — конец списка; у стрелок формы круг, у страницы — зажим).
test('Форма MCP: PgUp/PgDn шагают строками с зажимом по границам', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  s = reducer(s, 'pagedown', rc(envs(1)));
  assert.equal(s.mcp?.form?.cursor, 8, 'низ границы — зажим, не круг');
  s = reducer(s, 'pagedown', rc(envs(1)));
  assert.equal(s.mcp?.form?.cursor, 8);
  s = reducer(s, 'pageup', rc(envs(1)));
  assert.equal(s.mcp?.form?.cursor, 0, 'верх границы — зажим');
});

test('mcp-result (main) — закрыть вкладку', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of ['f', 's', '2']) s = reducer(s, ch, rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));
  for (const ch of ['n', 'p', 'x']) s = reducer(s, ch, rc(envs(1)));
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc(envs(1)));
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'submitting');
  s = reducer(s, { type: 'mcp-result', ok: true, message: 'ok', scope: 'main' }, rc(envs(1)));
  assert.equal(s.mcp, null);
});

test('X на сервере — confirm-remove → removing → результат', () => {
  let s = reducer(tabState({ selected: 0 }), 'x', rc(envs(1)));
  assert.equal(s.mcp?.view, 'confirm-remove');
  assert.equal(s.mcp?.removing, 'docs');
  s = reducer(s, 'esc', rc(envs(1)));
  assert.equal(s.mcp, null);
  s = reducer(tabState({ selected: 0 }), 'x', rc(envs(1)));
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'removing');
  s = reducer(s, { type: 'mcp-result', ok: true, message: 'ok', scope: 'main' }, rc(envs(1)));
  assert.equal(s.mcp, null);
});

// Имя удаляемого сервера берётся из нарисованного списка (`mergeLive` сортирует по имени и
// добавляет живые строки вне конфига), а не из порядка mcp.json.
test('X: имя — из сортированного списка, а не из порядка mcp.json', () => {
  const swapped: Catalog = { ...catalog, mcp: [mcpServers[1], mcpServers[0]] };   // [fs, docs]
  const s = reducer({ ...tabState(), catalog: swapped, selected: 0 }, 'x', rc(envs(1)));
  assert.equal(s.mcp?.removing, 'docs');
});

test('X на живой строке вне конфига — confirm-remove не открывается', () => {
  const live = { name: 'project-only', scope: 'global', source: '/p/.pi/mcp.json', enabled: true, exposure: 'codemode', transport: 'npx', state: 'connected' as const, tools: [] };
  const s = reducer(tabState({ mcpCheck: 'done', mcpLive: { servers: [live], errors: [] }, selected: 2 }), 'x', rc(envs(1)));
  assert.equal(s.mcp, null);
});

test('ESC из формы — закрыть вкладку', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  assert.equal(s.mcp?.view, 'add');
  s = reducer(s, 'esc', rc(envs(1)));
  assert.equal(s.mcp, null);
});

test('TAB сбрасывает mcp', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  assert.ok(s.mcp !== null);
  s = reducer(s, 'tab', rc(envs(1)));
  assert.equal(s.tab, 'settings');
  assert.equal(s.mcp, null);
});

test('freshMcpForm: значения по умолчанию', () => {
  const f = freshMcpForm();
  assert.equal(f.name, '');
  assert.equal(f.type, 'stdio');
  assert.equal(f.cursor, 0);
  assert.equal(f.caret, 0);
  assert.equal(f.error, null);
});

test('enumValues: «Тип» и «Exposure» — закрытые списки, текстовые строки и «Добавить» — null', () => {
  assert.deepEqual([...enumValues('type')!], [...MCP_TYPES]);
  assert.deepEqual([...enumValues('exposure')!], [...MCP_EXPOSURES]);
  for (const row of TEXT_ROWS) assert.equal(enumValues(row), null);
  assert.equal(enumValues('action'), null);
  assert.equal(enumValues('нет-такой-строки'), null);
});

// --- живой статус MCP на вкладке ---

test('initialState: mcpCheck idle, mcpLive null', () => {
  assert.equal(initialState(catalog).mcpCheck, 'idle');
  assert.equal(initialState(catalog).mcpLive, null);
});

test('R на вкладке «MCP» (список) — запуск проверки', () => {
  const next = reducer(tabState(), 'R', rc(envs(0)));
  assert.equal(next.mcpCheck, 'checking');
});

test('R во время проверки — состояние не меняется (второй запуск не запускается)', () => {
  const s = tabState({ mcpCheck: 'checking' });
  const next = reducer(s, 'R', rc(envs(0)));
  assert.equal(next.mcpCheck, 'checking');
});

test('R на другой вкладке — игнор', () => {
  const next = reducer({ ...initialState(catalog), tab: 'envs' }, 'R', rc(envs(1)));
  assert.equal(next.mcpCheck, 'idle');
});

test('mcp-live-result (main) — отчёт готов, статус done', () => {
  const report = { servers: [{ name: 'fs', scope: 'global', source: '/a', enabled: true, exposure: 'codemode', transport: 'npx', state: 'connected' as const, tools: ['read'] }], errors: [] };
  const next = reducer(tabState({ mcpCheck: 'checking' }), { type: 'mcp-live-result', ok: true, message: '', scope: 'main', report }, rc(envs(0)));
  assert.equal(next.mcpCheck, 'done');
  assert.deepEqual(next.mcpLive, report);
});

test('mcp-live-result (main) с null — статус error, прежний отчёт остаётся', () => {
  const prev = { servers: [], errors: [] };
  const next = reducer(tabState({ mcpCheck: 'checking', mcpLive: prev }), { type: 'mcp-live-result', ok: false, message: 'boom', scope: 'main', report: null }, rc(envs(0)));
  assert.equal(next.mcpCheck, 'error');
  assert.deepEqual(next.mcpLive, prev);
});

// Карточка «Unhandled escape sequences inject junk characters into text fields»: имя MCP-сервера
// — третье поле, куда байты CSI попадали печатными символами (`Delete` → `~`, `Shift+Right` →
// `;5C`), поэтому «невалидное имя» выглядело как ошибка пользователя.
test('Форма MCP: байты CSI не попадают в значение (цепочка parseKeys → reducer)', () => {
  let s = reducer(tabState({ selected: 2 }), 'enter', rc(envs(1)));
  for (const ch of 'srv') s = reducer(s, ch, rc(envs(1)));
  for (const k of junkKeys()) s = reducer(s, k, rc(envs(1)));
  assert.equal(s.mcp?.form?.name, 'srv', 'в имя сервера попали байты escape-последовательности');
  assert.equal(s.mcp?.form?.caret, 3, 'каретка уехала без клавиши');
  assert.equal(s.mcp?.view, 'add', 'escape-последовательность закрыла форму');
});
