import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  initialState, reducer, freshCreate, freshEdit, mcpListNames,
  ROW_MCP, ROW_ACTION, ROW_DELETE, formRows,
  type AppState, type ReducerCtx, type CreateState,
} from '../src/state.js';
import type { Catalog } from '../src/catalog.js';
import type { McpServer } from '../src/mcp.js';

/** Контекст reducer: имена окружений + раскладка. */
const rc = (names: string[], two = true): ReducerCtx => ({ envNames: names, twoColumns: two });

const mcpServers: McpServer[] = [
  { name: 'docs', type: 'http', args: [], env: {}, url: 'https://e/mcp', headers: {}, exposure: 'deferred' },
  { name: 'fs', type: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: {}, headers: {} },
];
const envMcp: McpServer[] = [
  { name: 'fs', type: 'stdio', command: 'npx', args: ['-y', 'other'], env: {}, headers: {} }, // есть и в main, и в окружении
];
const catalog: Catalog = { providers: [], tools: [], packages: [], skills: [], mcp: mcpServers };
const envs = (n: number) => Array.from({ length: n }, (_, i) => `env${i}`);

function createState(over: Partial<CreateState> = {}): AppState {
  return { ...initialState(catalog), sub: 'create', create: { ...freshCreate(), ...over } };
}
function editState(over: Partial<CreateState> = {}): AppState {
  return { ...initialState(catalog), sub: 'create', create: { ...freshEdit('dev', {}, catalog, envMcp), view: 'mcp', ...over } };
}

test('freshCreate/freshEdit: mcp-поля', () => {
  const c = freshCreate();
  assert.deepEqual(c.mcp, []);
  assert.deepEqual(c.envMcp, []);
  assert.equal(c.mcpAdd, null);
  assert.equal(c.mcpOp, null);
  assert.equal(c.removingMcp, null);
  const e = freshEdit('dev', {}, catalog, envMcp);
  assert.deepEqual(e.envMcp, envMcp);
  assert.deepEqual(e.mcp, []);
  assert.equal(e.mcpAdd, null);
});

test('FORM_ROWS: create 9, edit 10; константы строк', () => {
  assert.equal(formRows('create'), 9);
  assert.equal(formRows('edit'), 10);
  assert.equal(ROW_MCP, 7);
  assert.equal(ROW_ACTION, 8);
  assert.equal(ROW_DELETE, 9);
});

test('Форма: Enter на ROW_MCP — список «mcp»', () => {
  const s = reducer(createState({ cursor: ROW_MCP }), 'enter', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp');
  assert.equal(s.create?.cursor, 0);
});

test('mcpListNames: объединение env + main-only', () => {
  assert.deepEqual(mcpListNames(envMcp, mcpServers), ['fs', 'docs']);
  assert.deepEqual(mcpListNames([], mcpServers), ['docs', 'fs']);
  assert.deepEqual(mcpListNames([], []), []);
});

test('Список edit: Space на main-only (docs) — copy', () => {
  const s = reducer(editState({ cursor: 1 }), 'space', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp-op');
  assert.deepEqual(s.create?.mcpOp, { name: 'docs', kind: 'copy' });
});

test('mcp-result (create) — envMcp обновлён, назад в «mcp»', () => {
  const docs: McpServer = { ...mcpServers[0] };
  let s = reducer(editState({ cursor: 1 }), 'space', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp-op');
  s = reducer(s, { type: 'mcp-result', ok: true, message: '', scope: 'create', list: [...envMcp, docs] }, rc(envs(1)));
  assert.equal(s.create?.view, 'mcp');
  assert.deepEqual(s.create?.envMcp, [...envMcp, docs]);
  assert.equal(s.create?.mcpOp, null);
  assert.equal(s.create?.cursor, 0);
  assert.equal(s.create?.error, null);
});

test('Список edit: Space на запись с обоих (fs) — remove', () => {
  const s = reducer(editState({ cursor: 0 }), 'space', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp-op');
  assert.deepEqual(s.create?.mcpOp, { name: 'fs', kind: 'remove' });
});

test('Список edit: Space на «＋ Добавить» — форма', () => {
  const s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1)));
  assert.notEqual(s.create?.mcpAdd, null);
  assert.equal(s.create?.view, 'mcp');
});

test('Список edit: X на запись окружения — confirm-remove', () => {
  let s = reducer(editState({ cursor: 0 }), 'x', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp-confirm-remove');
  assert.equal(s.create?.removingMcp, 'fs');
  s = reducer(s, 'esc', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp');
  assert.equal(s.create?.removingMcp, null);
  s = reducer(editState({ cursor: 0 }), 'x', rc(envs(1)));
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp-op');
  assert.deepEqual(s.create?.mcpOp, { name: 'fs', kind: 'remove' });
});

test('Список edit: X на main-only — бездействие', () => {
  const s0 = editState({ cursor: 1 });
  const s = reducer(s0, 'x', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp');
  assert.equal(s.create?.removingMcp, null);
});

test('Список edit: клавиши в mcp-op игнорируются', () => {
  const s0 = editState({ cursor: 1 });
  const s1 = reducer(s0, 'space', rc(envs(1)));
  assert.equal(s1.create?.view, 'mcp-op');
  assert.deepEqual(reducer(s1, 'up', rc(envs(1))), s1);
  assert.deepEqual(reducer(s1, 'esc', rc(envs(1))), s1);
});

test('mcpAdd: ввод, submit, результат', () => {
  let s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1)));
  assert.notEqual(s.create?.mcpAdd, null);
  for (const ch of ['d', 'o', 'c', 's', '2']) s = reducer(s, ch, rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1))); // «Команда»
  for (const ch of ['n', 'p', 'x']) s = reducer(s, ch, rc(envs(1)));
  for (let i = 0; i < 6; i++) s = reducer(s, 'down', rc(envs(1))); // «Добавить»
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp-submitting');
  assert.equal(s.create?.mcpAdd?.name, 'docs2');
  const docs2: McpServer = { name: 'docs2', type: 'stdio', command: 'npx', args: [], env: {}, headers: {} };
  s = reducer(s, { type: 'mcp-result', ok: true, message: '', scope: 'create', list: [...envMcp, docs2] }, rc(envs(1)));
  assert.equal(s.create?.view, 'mcp');
  assert.equal(s.create?.mcpAdd, null);
  assert.deepEqual(s.create?.envMcp, [...envMcp, docs2]);
});

test('mcpAdd: esc — закрыть форму, назад в список', () => {
  let s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1)));
  s = reducer(s, 'esc', rc(envs(1)));
  assert.equal(s.create?.mcpAdd, null);
  assert.equal(s.create?.view, 'mcp');
});

test('mcpAdd формы окружения: ←/→ на «Типе» меняют значение, курсор на строке', () => {
  let s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1)));   // «＋ Добавить»
  s = reducer(s, 'down', rc(envs(1)));
  assert.equal(s.create?.mcpAdd?.cursor, 1);
  s = reducer(s, 'left', rc(envs(1)));
  assert.equal(s.create?.mcpAdd?.type, 'http');
  assert.equal(s.create?.mcpAdd?.cursor, 1);
  s = reducer(s, 'left', rc(envs(1)));
  assert.equal(s.create?.mcpAdd?.type, 'stdio');
});

test('mcpAdd формы окружения: ←/→ на «Exposure» меняют значение со циклом', () => {
  let s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1)));
  for (let i = 0; i < 7; i++) s = reducer(s, 'down', rc(envs(1)));   // stdio: «Exposure»
  assert.equal(s.create?.mcpAdd?.exposure, 'codemode');
  s = reducer(s, 'left', rc(envs(1)));
  assert.equal(s.create?.mcpAdd?.exposure, 'hidden');
});

test('mcpAdd формы окружения: Enter на enum-строке — не submit', () => {
  let s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1)));
  s = reducer(s, 'down', rc(envs(1)));
  s = reducer(s, 'enter', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp');                                 // view формы не меняется (state-create.ts:196)
  assert.notEqual(s.create?.mcpAdd, null);                             // форма открыта, submit не случился
  assert.equal(s.create?.mcpAdd?.type, 'stdio');
});

test('Список create: Space — toggle в c.mcp', () => {
  let s = createState({ view: 'mcp', cursor: 0 });
  s = reducer(s, 'space', rc(envs(1)));
  assert.deepEqual(s.create?.mcp, ['docs']);
  s = reducer(s, 'space', rc(envs(1)));
  assert.deepEqual(s.create?.mcp, []);
});

test('Список create: X — бездействие', () => {
  const s0 = createState({ view: 'mcp', cursor: 0 });
  const s = reducer(s0, 'x', rc(envs(1)));
  assert.equal(s.create?.view, 'mcp');
  assert.equal(s.create?.removingMcp, null);
});

test('edit-start: envMcp из action', () => {
  const s = reducer(initialState(catalog), { type: 'edit-start', name: 'dev', path: '/root/dev', main: false, settings: {}, mcp: envMcp }, rc(envs(1)));
  assert.deepEqual(s.create?.envMcp, envMcp);
});

// --- живой статус MCP в форме окружения ---

const liveReport = { servers: [{ name: 'fs', scope: 'global', source: '/a', enabled: true, exposure: 'codemode', transport: 'npx', state: 'connected' as const, tools: ['read', 'write'] }], errors: [] };

test('freshCreate/freshEdit: mcpCheck idle, mcpLive null', () => {
  assert.equal(freshCreate().mcpCheck, 'idle');
  assert.equal(freshCreate().mcpLive, null);
  assert.equal(freshEdit('dev', {}, catalog, envMcp).mcpCheck, 'idle');
});

test('R в списке MCP формы (edit) — запуск проверки', () => {
  const s = reducer(editState(), 'R', rc(envs(1)));
  assert.equal(s.create?.mcpCheck, 'checking');
});

test('R в списке MCP формы (create) — запуск проверки', () => {
  const s = reducer(createState({ view: 'mcp' }), 'R', rc(envs(1)));
  assert.equal(s.create?.mcpCheck, 'checking');
});

test('R во время проверки — состояние не меняется', () => {
  const s = reducer(editState({ mcpCheck: 'checking' }), 'R', rc(envs(1)));
  assert.equal(s.create?.mcpCheck, 'checking');
});

test('R в форме добавления MCP — игнор (проверку не перезапускает)', () => {
  let s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1))); // открыли форму добавления
  const before = s.create?.mcpCheck;
  s = reducer(s, 'R', rc(envs(1)));
  assert.equal(s.create?.mcpCheck, before);
});

test('mcp-live-result (create) — отчёт и статус done', () => {
  const s = reducer(editState({ mcpCheck: 'checking' }), { type: 'mcp-live-result', ok: true, message: '', scope: 'create', report: liveReport }, rc(envs(1)));
  assert.equal(s.create?.mcpCheck, 'done');
  assert.deepEqual(s.create?.mcpLive, liveReport);
});

test('mcp-live-result (create) с null — статус error, прежний отчёт остаётся', () => {
  const s = reducer(editState({ mcpCheck: 'checking', mcpLive: liveReport }), { type: 'mcp-live-result', ok: false, message: 'boom', scope: 'create', report: null }, rc(envs(1)));
  assert.equal(s.create?.mcpCheck, 'error');
  assert.deepEqual(s.create?.mcpLive, liveReport);
});

// Подсказки формы — «X — удалить» и «R — обновить статус»: Shift+буква приходит заглавной,
// строчная обязана давать тот же переход (src/keys.ts), а гварды формы не меняются.
test('регистр не значим: X и x в списке MCP формы (edit) — один переход', () => {
  const low = reducer(editState({ cursor: 0 }), 'x', rc(envs(1)));
  const up = reducer(editState({ cursor: 0 }), 'X', rc(envs(1)));
  assert.equal(up.create?.view, 'mcp-confirm-remove');
  assert.equal(up.create?.removingMcp, 'fs');
  assert.deepEqual(up, low);
});

test('регистр не значим: R и r в списке MCP формы — одинаковая живая проверка', () => {
  const low = reducer(editState(), 'r', rc(envs(1)));
  const up = reducer(editState(), 'R', rc(envs(1)));
  assert.equal(up.create?.mcpCheck, 'checking');
  assert.deepEqual(up, low);
});

test('форма добавления MCP: E/C/X/S/R — символы поля «Имя», проверку не запускает', () => {
  let s = reducer(editState({ cursor: 2 }), 'space', rc(envs(1))); // открыли форму добавления
  const before = s.create?.mcpCheck;
  for (const ch of ['E', 'C', 'X', 'S', 'R']) s = reducer(s, ch, rc(envs(1)));
  assert.equal(s.create?.mcpCheck, before, 'буква не должна запускать проверку MCP');
  assert.equal(s.create?.mcpAdd?.name, 'ECXSR');
  assert.equal(s.create?.view, 'mcp');
});
