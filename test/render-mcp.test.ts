import { test } from 'node:test';
import assert from 'node:assert';
import { render, wrapVisible, visibleWidth } from '../src/render.js';
import { initialState, freshMcpForm, freshCreate, freshEdit, type AppState } from '../src/state.js';
import type { Catalog } from '../src/catalog.js';
import { Environment } from '../src/environments.js';
import type { McpServer } from '../src/mcp.js';
import { t } from '../src/i18n.js';
import { renderMcpTab } from '../src/sections.js';
import { sectionCtx } from './helpers-ctx.js';
// Симуляция терминала (lastCol) — общий хелпер test/helpers-frame.ts.
import { lastCol } from './helpers-frame.js';

// Инвариант кадра: в конце каждой строки SGR-состояние чистое.
function assertBalancedRowEnds(frame: string): void {
  for (const line of frame.split('\n')) {
    let active: number[] = [];
    let i = 0;
    while (i < line.length) {
      if (line[i] !== '\x1b') {
        i++;
        continue;
      }
      const m = /^\x1b\[([0-9;]*)m/.exec(line.slice(i));
      if (!m) {
        i++;
        continue;
      }
      i += m[0].length;
      active = m[1] === '' || m[1] === '0' ? [] : m[1].split(';').map(Number);
    }
    assert.ok(active.length === 0, `строка заканчивается с активным стилем: ${JSON.stringify(line)}`);
  }
}

const mcpServers: McpServer[] = [
  { name: 'docs', type: 'http', args: [], env: {}, url: 'https://e/mcp', headers: {}, exposure: 'deferred' },
  { name: 'fs', type: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: {}, headers: {} },
];
const envMcp: McpServer[] = [{ name: 'fs', type: 'stdio', command: 'npx', args: ['-y', 'other'], env: {}, headers: {} }];
const catalog: Catalog = { providers: [], tools: [], packages: [], skills: [], mcp: mcpServers };
const base = { root: '/root', useColor: false, status: null };
const envs: Environment[] = [];

function mcpState(over: Partial<AppState> = {}): AppState {
  return { ...initialState(catalog), tab: 'mcp', selected: 0, ...over };
}

test('Вкладка: список, кнопка, инфо-панель', () => {
  const s = render({ state: mcpState(), envs, width: 100, height: 14, ...base });
  const lines = s.split('\n');
  assert.equal(lines.length, 14);
  for (const line of lines) assert.equal(lastCol(line, () => 1, 100), 100);
  assert.ok(s.includes('MCP (основной агент)'));
  assert.ok(s.includes('> docs'));
  assert.ok(s.includes('Добавить'));
  assert.ok(s.includes('Тип: http'));
  assert.ok(s.includes('URL: https://e/mcp'));
});

test('Вкладка: пусто — пометка и кнопка', () => {
  const state = mcpState();
  state.catalog = { ...catalog, mcp: [] };
  const s = render({ state, envs, width: 100, height: 14, ...base });
  assert.ok(s.includes('— пусто —'));
  assert.ok(s.includes('Добавить'));
});

test('Вкладка: busy — submitting и confirm-remove', () => {
  const submitting = mcpState({ mcp: { view: 'submitting', form: freshMcpForm(), removing: null } });
  assert.ok(render({ state: submitting, envs, width: 100, height: 14, ...base }).includes('Добавление:'));
  const confirm = mcpState({ mcp: { view: 'confirm-remove', form: null, removing: 'docs' } });
  assert.ok(render({ state: confirm, envs, width: 100, height: 14, ...base }).includes('Удалить MCP «docs»?'));
});

test('Вкладка MCP: экраны процесса подсказывают «Esc — прервать»', () => {
  for (const view of ['submitting', 'removing'] as const) {
    const s = render({ state: mcpState({ mcp: { view, form: freshMcpForm(), removing: null } }), envs, width: 100, height: 14, ...base });
    assert.ok(s.includes(t('ru', 'hint.kill')), view);
    assert.ok(!s.includes(t('ru', 'hint.back')), view);
  }
  const confirm = render({ state: mcpState({ mcp: { view: 'confirm-remove', form: null, removing: 'docs' } }), envs, width: 100, height: 14, ...base });
  assert.ok(confirm.includes(t('ru', 'hint.cancel')));
  assert.ok(!confirm.includes(t('ru', 'hint.kill')));
});

// Подсказка X — только там, где X удаляет запись mcp.json (`onX` берёт имя из нарисованного
// списка `mergeLive` и требует, чтобы у строки был конфиг).
test('Вкладка MCP: на кнопке «＋ Добавить» подсказки X нет', () => {
  const s = render({ state: mcpState({ selected: 2 }), envs, width: 100, height: 14, ...base });
  assert.ok(s.includes(t('ru', 'mcp.hint.add')), s);           // курсор на кнопке
  assert.ok(!s.includes(t('ru', 'hint.delete')), s);
  assert.ok(s.includes(t('ru', 'mcp.hint.refresh')), s);       // остальные подсказки на месте
});

test('Вкладка MCP: на живой строке вне конфига подсказки X нет', () => {
  const extra = { ...fsLive, name: 'project-only' };
  const s = render({ state: mcpState({ mcpCheck: 'done', mcpLive: { servers: [extra], errors: [] }, selected: 2 }), envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('project-only'), s);                    // строка списка, не кнопка
  assert.ok(!s.includes(t('ru', 'mcp.hint.add')), s);
  assert.ok(!s.includes(t('ru', 'hint.delete')), s);
});

test('Вкладка MCP: на строке сервера из mcp.json подсказка X есть', () => {
  const s = render({ state: mcpState({ selected: 0 }), envs, width: 100, height: 14, ...base });
  assert.ok(s.includes(t('ru', 'hint.delete')), s);
});

test('Форма окружения: подсказка X — только на записи окружения', () => {
  // names из `mcpListNames(envMcp, mainMcp)` = ['fs' (в окружении), 'docs' (только main), кнопка]
  const row = (cursor: number) => render({
    state: { ...initialState(catalog), sub: 'create' as const, create: { ...freshEdit('dev', {}, catalog, envMcp), view: 'mcp' as const, cursor } },
    envs, width: 100, height: 16, ...base,
  });
  assert.ok(row(0).includes(t('ru', 'hint.delete')), row(0));
  assert.ok(!row(1).includes(t('ru', 'hint.delete')), row(1));  // сервер из main, не записи окружения
  assert.ok(row(1).includes(t('ru', 'mcp.in-main')), row(1));
  assert.ok(!row(2).includes(t('ru', 'hint.delete')), row(2));  // «＋ Добавить»
  assert.ok(row(2).includes(t('ru', 'mcp.hint.add')), row(2));
});

// `cursorRow` секции — 0-based индекс курсорной строки в `left` (по нему `scrollTop` держит
// курсор в окне). Строка между списком и кнопкой — разделитель, при пустом списке — «— пусто —»,
// поэтому индекс кнопки нельзя выводить арифметикой из числа серверов.
function mcpSection(state: AppState, width = 100, height = 24) {
  return renderMcpTab(null, sectionCtx(state, width, height, envs));
}

test('Вкладка MCP: cursorRow — фактический индекс строки курсора в left', () => {
  const withRows = mcpSection(mcpState({ selected: 2 }));                 // docs, fs, «Добавить»
  const btn = withRows.left.findIndex((l) => l.includes('> ' + '＋ ' + t('ru', 'mcp.add')));
  assert.ok(btn >= 0, withRows.left.join('\n'));
  assert.equal(withRows.cursorRow, btn, `кнопка: expected ${btn}, got ${withRows.cursorRow}`);
  assert.equal(withRows.cursorRow, 4);          // заголовок, docs, fs, разделитель, кнопка

  const empty = mcpSection({ ...mcpState(), catalog: { ...catalog, mcp: [] } });
  const btnEmpty = empty.left.findIndex((l) => l.includes('> ' + '＋ ' + t('ru', 'mcp.add')));
  assert.ok(btnEmpty >= 0, empty.left.join('\n'));
  assert.equal(empty.cursorRow, btnEmpty, `пустой список: expected ${btnEmpty}, got ${empty.cursorRow}`);
  assert.equal(empty.cursorRow, 2);             // заголовок, «— пусто —», кнопка

  const onServer = mcpSection(mcpState({ selected: 1 }));                 // fs — строка списка
  assert.equal(onServer.cursorRow, onServer.left.findIndex((l) => l.includes('> fs')));
});

test('Форма stdio: строки, caret', () => {
  const form = { ...freshMcpForm(), name: 'fs', caret: 2 };
  const s = render({ state: mcpState({ mcp: { view: 'add', form, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('Добавление в основной агент'));
  assert.ok(s.includes('Имя: fs▌'));
  assert.ok(s.includes('Команда: '));
  assert.ok(s.includes('Аргументы: '));
  assert.ok(s.includes('Добавить'));
  const http = { ...freshMcpForm(), type: 'http' as const };
  const s2 = render({ state: mcpState({ mcp: { view: 'add', form: http, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(s2.includes('URL: '));
  assert.ok(!s2.includes('Аргументы: '));
});

test('Форма: enum-строки показывают текущее значение вместе с меткой', () => {
  const stdio = { ...freshMcpForm(), cursor: 1 };
  const s = render({ state: mcpState({ mcp: { view: 'add', form: stdio, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('Тип: stdio (команда)'));
  const http = { ...freshMcpForm(), type: 'http' as const, cursor: 1 };
  const s2 = render({ state: mcpState({ mcp: { view: 'add', form: http, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(s2.includes('Тип: http (url)'));
  const exp = { ...freshMcpForm(), exposure: 'hidden' as const, cursor: 7 };
  const s3 = render({ state: mcpState({ mcp: { view: 'add', form: exp, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(s3.includes('Exposure: hidden (скрыт)'));
  assertBalancedRowEnds(s);
  assertBalancedRowEnds(s2);
  assertBalancedRowEnds(s3);
});

test('Форма MCP: подсказка «←/→ — значение» только когда курсор на enum-строке', () => {
  const onEnum = { ...freshMcpForm(), cursor: 1 };                      // «Тип»
  const sEnum = render({ state: mcpState({ mcp: { view: 'add', form: onEnum, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(sEnum.includes('←/→ — значение'));
  const onText = { ...freshMcpForm(), cursor: 0 };                      // «Имя»
  const sText = render({ state: mcpState({ mcp: { view: 'add', form: onText, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(!sText.includes('←/→ — значение'));
  const onAction = { ...freshMcpForm(), cursor: 8 };                    // «Добавить»
  const sAction = render({ state: mcpState({ mcp: { view: 'add', form: onAction, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(!sAction.includes('←/→ — значение'));
});

test('Форма MCP: Enter-подсказка — «Enter — добавить», подсказки про список значений нет', () => {
  const form = { ...freshMcpForm(), cursor: 1 };
  const s = render({ state: mcpState({ mcp: { view: 'add', form, removing: null } }), envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('Enter — добавить'));
  assert.ok(!s.includes('открыть список'));
  const lines = s.split('\n');
  assert.equal(lines.length, 16);                            // кадр той же высоты
  for (const line of lines) assert.equal(lastCol(line, () => 1, 100), 100);   // правая граница на месте
});

test('Список edit в форме: union, маркеры, кнопка', () => {
  const create = { ...freshEdit('dev', {}, catalog, envMcp), view: 'mcp' as const, cursor: 0 };
  const state = { ...initialState(catalog), sub: 'create' as const, create };
  const s = render({ state, envs, width: 100, height: 14, ...base });
  assert.ok(s.includes('✓ fs'));
  assert.ok(s.includes('main'));
  assert.ok(s.includes('＋ Добавить'));
  const createMode = { ...freshCreate(), view: 'mcp' as const, cursor: 0 };
  const state2 = { ...initialState(catalog), sub: 'create' as const, create: createMode };
  const s2 = render({ state: state2, envs, width: 100, height: 14, ...base });
  assert.ok(!s2.includes('＋ Добавить'));
});

test('Список edit в форме: инфо-панель и «В окружении»', () => {
  const create = { ...freshEdit('dev', {}, catalog, envMcp), view: 'mcp' as const, cursor: 0 };
  const state = { ...initialState(catalog), sub: 'create' as const, create };
  const s = render({ state, envs, width: 100, height: 14, ...base });
  assert.ok(s.includes('Тип: stdio'));
  assert.ok(s.includes('В окружении: ✓'));
});

test('Детализация окружения: MCP', () => {
  const envsMcp: Environment[] = [
    { name: 'dev', path: '/root/dev', details: { hasSettings: false, model: null, tools: [], skills: [], packages: [], mcp: ['browsermcp'], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
  ];
  const s = render({ state: initialState(catalog), envs: envsMcp, width: 62, height: 16, ...base });
  assert.ok(s.includes('MCP: 1'));
  assert.ok(s.includes('browsermcp'));
});

test('ANSI не обрывается (useColor) — вкладка и форма', () => {
  const tab = render({ state: mcpState(), envs, width: 100, height: 14, ...base, useColor: true });
  assertBalancedRowEnds(tab);
  const form = mcpState({ mcp: { view: 'add', form: { ...freshMcpForm(), name: 'fs', caret: 2 }, removing: null } });
  assertBalancedRowEnds(render({ state: form, envs, width: 100, height: 16, ...base, useColor: true }));
});

// --- живой статус MCP (pi mcp list) ---

const fsLive = { name: 'fs', scope: 'global', source: '/a/mcp.json', enabled: true, exposure: 'codemode', transport: 'npx -y pkg', state: 'connected' as const, tools: ['read', 'write'] };
const docsLive = { name: 'docs', scope: 'global', source: '/a/mcp.json', enabled: true, exposure: 'deferred', transport: 'https://e/mcp', state: 'failed' as const, tools: [], error: 'fetch failed' };

test('Вкладка: маркеры живого статуса в списке', () => {
  const state = mcpState({ mcpCheck: 'done', mcpLive: { servers: [fsLive, docsLive], errors: [] } });
  const s = render({ state, envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('fs ✓ 2'), s);
  assert.ok(s.includes('docs ✗ ошибка'), s);
});

test('Вкладка: инфо-панель — состояние, число инструментов, ошибка', () => {
  const state = mcpState({ mcpCheck: 'done', mcpLive: { servers: [fsLive, docsLive], errors: [] }, selected: 0 });
  const s = render({ state, envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('Состояние: ошибка'), s);
  assert.ok(s.includes('Ошибка: fetch failed'), s);
  const s0 = render({ state: mcpState({ mcpCheck: 'done', mcpLive: { servers: [fsLive, docsLive], errors: [] }, selected: 1 }), envs, width: 100, height: 16, ...base });
  assert.ok(s0.includes('Состояние: подключён (2)'), s0);
});

test('Вкладка: живой сервер вне конфига — отдельная строка списка', () => {
  const extra = { ...fsLive, name: 'project-only' };
  const state = mcpState({ mcpCheck: 'done', mcpLive: { servers: [extra], errors: [] } });
  const s = render({ state, envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('project-only'), s);
});

test('Вкладка: ошибка конфигурации из pi mcp list', () => {
  const state = mcpState({ mcpCheck: 'done', mcpLive: { servers: [], errors: ['bad entry: x'] } });
  const s = render({ state, envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('bad entry: x'), s);
});

test('Вкладка: проверка идёт — индикатор и подсказка R', () => {
  const checking = render({ state: mcpState({ mcpCheck: 'checking' }), envs, width: 100, height: 16, ...base });
  assert.ok(checking.includes('Проверка MCP'), checking);
  const idle = render({ state: mcpState(), envs, width: 100, height: 16, ...base });
  assert.ok(idle.includes('R — обновить статус'), idle);
});

test('Форма окружения: маркеры живого статуса в списке MCP', () => {
  const create = { ...freshEdit('dev', {}, catalog, envMcp), view: 'mcp' as const, cursor: 0, mcpCheck: 'done' as const, mcpLive: { servers: [fsLive], errors: [] } };
  const state = { ...initialState(catalog), sub: 'create' as const, create };
  const s = render({ state, envs, width: 100, height: 16, ...base });
  assert.ok(s.includes('fs ✓ 2'), s);
});

test('Форма окружения: подсказка R и индикатор проверки', () => {
  const done = { ...initialState(catalog), sub: 'create' as const, create: { ...freshEdit('dev', {}, catalog, envMcp), view: 'mcp' as const, cursor: 0, mcpCheck: 'done' as const } };
  assert.ok(render({ state: done, envs, width: 100, height: 16, ...base }).includes('R — обновить статус'));
  const checking = { ...initialState(catalog), sub: 'create' as const, create: { ...freshEdit('dev', {}, catalog, envMcp), view: 'mcp' as const, cursor: 0, mcpCheck: 'checking' as const } };
  assert.ok(render({ state: checking, envs, width: 100, height: 16, ...base }).includes('Проверка MCP'));
});

// ─── перенос длинных строк инфо-панели MCP ───────────────────────────

// Тот же класс, что и у pkgInfoLines: команда/аргументы сервера и текст ошибки конфигурации
// печатались без переноса, и padRight резал их в обеих раскладках — хвост терялся.

// Ширина панели кадра: правая колонка в двухколоночной раскладке, внутренняя ширина
// кадра в одноколоночной.
function panelWidth(width: number): number {
  const inner = width - 2;
  return width >= 62 ? inner - Math.floor(inner / 2) - 1 : inner;
}

const LONG_CMD = 'npx --yes @some-org/very-long-mcp-server-package-name --config /some/very/long/path/to/a/config/file.json';
const LONG_SERVER: McpServer = {
  name: 'docs', type: 'stdio', command: 'npx',
  args: ['--yes', '@some-org/very-long-mcp-server-package-name', '--config', '/some/very/long/path/to/a/config/file.json'],
  env: {}, headers: {},
};
const LONG_CAT: Catalog = { providers: [], tools: [], packages: [], skills: [], mcp: [LONG_SERVER] };

function mcpPanelState(over: Partial<AppState> = {}): AppState {
  return { ...initialState(LONG_CAT), tab: 'mcp', selected: 0, ...over };
}

// Все куски перенесённой строки видны на панели и строки не шире её.
function assertMcpPanelWrapped(state: AppState, width: number, texts: string[]): void {
  const ctx = sectionCtx(state, width, 24, envs);
  const sec = renderMcpTab(state.mcp, ctx);
  const side = ctx.twoCol ? sec.right : sec.left;
  const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
  for (const text of texts) {
    for (const piece of wrapVisible(text, limit)) {
      assert.ok(side.includes(piece), `w=${width}: кусок «${piece}» строки «${text}» не найден на панели`);
    }
  }
  assert.ok(side.every((l) => visibleWidth(l) <= limit), `w=${width}: строка инфо-панели шире ${limit} клеток`);
}

test('вкладка «MCP»: длинная команда сервера переносится, а не обрезается', () => {
  const cmdLine = t('ru', 'mcp.info.command', { v: LONG_CMD });
  for (const width of [100, 72, 50, 40]) {
    assertMcpPanelWrapped(mcpPanelState(), width, [cmdLine]);
  }
});

test('вкладка «MCP»: длинная ошибка конфигурации переносится, а не обрезается', () => {
  const longErr = 'bad entry: сервер «docs» описан некорректно — отсутствует обязательное поле command в записи конфигурации mcp.json';
  const errLine = t('ru', 'mcp.config.error', { v: longErr });
  for (const width of [100, 50]) {
    assertMcpPanelWrapped(mcpPanelState({ mcpLive: { servers: [], errors: [longErr] } }), width, [errLine]);
  }
});

test('вкладка «MCP»: длинное имя сервера переносится, а не обрезается', () => {
  // Имя сервера в первой строке mcpInfoLines печаталось сырым push: длинное имя резалось
  // padRight на границе панели — терялся хвост идентификатора.
  const longName = 'docs-mcp-server-with-a-very-long-name-for-wrap-check-the-tail';
  const server: McpServer = { name: longName, type: 'stdio', command: 'npx', args: [], env: {}, headers: {} };
  const cat: Catalog = { providers: [], tools: [], packages: [], skills: [], mcp: [server] };
  const state = { ...initialState(cat), tab: 'mcp' as const, selected: 0 };
  for (const width of [90, 72, 50, 40]) {
    assertMcpPanelWrapped(state, width, [longName]);
  }
});

// Кадр: ровно height строк фиксированной видимой ширины, и ВСЕ куски перенесённых строк
// видны в кадре — под мутацией «без переноса» хвост терялся бы за границей колонки.
test('кадр вкладки «MCP» с длинным именем сервера: куски видны, рамка цела', () => {
  const longName = 'docs-mcp-server-with-a-very-long-name-for-wrap-check-the-tail';
  const server: McpServer = { name: longName, type: 'stdio', command: 'npx', args: [], env: {}, headers: {} };
  const cat: Catalog = { providers: [], tools: [], packages: [], skills: [], mcp: [server] };
  const state = { ...initialState(cat), tab: 'mcp' as const, selected: 0 };
  for (const width of [90, 72, 50, 40]) {
    const s = render({ state, envs, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    for (const piece of wrapVisible(longName, panelWidth(width))) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не виден в кадре`);
    }
  }
});

// Кадр: ровно height строк фиксированной видимой ширины, и ВСЕ куски перенесённых строк
// видны в кадре — под мутацией «без переноса» хвост терялся бы за границей колонки.
test('кадр вкладки «MCP» с длинной командой: куски видны, рамка цела', () => {
  const cmdLine = t('ru', 'mcp.info.command', { v: LONG_CMD });
  for (const width of [100, 72, 50, 40]) {
    const s = render({ state: mcpPanelState(), envs, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    for (const piece of wrapVisible(cmdLine, panelWidth(width))) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не виден в кадре`);
    }
  }
});
