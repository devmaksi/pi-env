import { test } from 'node:test';
import assert from 'node:assert';
import { render, wrapVisible, visibleWidth } from '../src/render.js';
// Симуляция терминала (lastCol/wide) — общий хелпер test/helpers-frame.ts.
import { lastCol, wide } from './helpers-frame.js';
import { initialState, freshCreate, freshEdit, type AppState, type CreateState } from '../src/state.js';
import type { Catalog } from '../src/catalog.js';
import { renderCreate } from '../src/sections.js';
import { sectionCtx } from './helpers-ctx.js';
import type { Environment } from '../src/environments.js';
import type { McpServer } from '../src/mcp.js';
import { t } from '../src/i18n.js';

const catalog: Catalog = {
  providers: [
    { name: 'cpp', models: [{ id: 'Bonsai-2' }, { id: 'Zed-1' }] },
    { name: 'openai', models: [{ id: 'gpt-4o' }] },
  ],
  tools: [{ name: 'searxng-search.ts', path: '/x/searxng.ts' }],
  packages: [{ source: 'npm:pkg-a', name: 'pkg-a', path: '/p/a', version: '1.2.3', description: 'Тестовый пакет', extensions: ['./index.ts'], skills: [] }],
  skills: [{ name: 'own-skill', path: '/s/own' }],
  mcp: [],
};

const envs: Environment[] = [
  { name: 'dev', path: '/root/dev', details: { hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
];

function createState(over: Partial<AppState['create']> = {}, app: Partial<AppState> = {}): AppState {
  return { ...initialState(catalog), ...app, sub: 'create', create: { ...freshCreate(), ...over } };
}

test('форма создания: все пункты + действие', () => {
  const s = render({ state: createState({ tools: ['searxng-search.ts'], skills: ['own-skill'] }), envs, width: 62, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Имя:'));
  assert.ok(s.includes('Модель:'));
  assert.ok(s.includes('Модели: все из каталога'));
  assert.ok(s.includes(t('ru', 'form.store') + t('ru', 'store.linked')), s);
  assert.ok(s.includes('Свои инструменты: 1'));
  assert.ok(s.includes('Расширения: 0'));
  assert.ok(s.includes('Скиллы: 1'));
  assert.ok(s.includes('Создать'));
});

test('форма: курсор на имени, caret в имени', () => {
  const s = render({ state: createState({ name: 'prod', caret: 2 }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Имя: pr▌od'));
  assert.ok(s.includes('> Имя:'));
});

test('форма: выбранная модель показана провайдер/модель', () => {
  const s = render({ state: createState({ provider: 'cpp', model: 'Bonsai-2' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Модель: cpp/Bonsai-2'));
});

test('форма: ошибка валидации видна', () => {
  const s = render({ state: createState({ error: 'Введите имя окружения' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Введите имя окружения'));
});

test('форма: после создания — Готово и сообщение', () => {
  const s = render({ state: createState({ name: 'prod', done: '/root/prod' }), envs, width: 62, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Готово'));
  assert.ok(s.includes('Создано: /root/prod'));
});

test('список провайдеров: курсор и отметка выбранного', () => {
  const s = render({ state: createState({ view: 'providers', cursor: 0 }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Провайдер'));
  assert.ok(s.includes('>   cpp'));
  assert.ok(s.includes('openai'));
});

test('список моделей: подзаголовок с провайдером', () => {
  const s = render({ state: createState({ provider: 'cpp', view: 'models', cursor: 1, model: 'Zed-1' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Модель (cpp)'));
  assert.ok(s.includes('Zed-1'));
  assert.ok(s.includes('Bonsai-2'));
});

test('список скиллов: отметка выбранного', () => {
  const s = render({ state: createState({ view: 'skills', cursor: 0, skills: ['own-skill'] }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Скиллы'));
  assert.ok(s.includes('✓ own-skill'));
});

test('пустой список — пометка', () => {
  const s = render({ state: { ...initialState({ ...catalog, packages: [] }), sub: 'create', create: { ...freshCreate(), view: 'packages' } }, envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('— пусто —'));
});

test('submitting — пометка процесса', () => {
  const s = render({ state: createState({ view: 'submitting' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Создание…'));
});

test('узкий режим: форма рендерится одной колонкой', () => {
  const s = render({ state: createState({ name: 'prod', caret: 4 }), envs, width: 40, height: 14, root: '/root', useColor: false, status: null });
  const lines = s.split('\n');
  assert.equal(lines.length, 14);
  assert.ok(lines[1].includes('─'));
  assert.ok(!lines[1].includes('┬'));
  assert.ok(s.includes('Имя: prod▌'));
  assert.ok(s.includes('Создать'));
});

function editState(over: Partial<AppState['create']> = {}, app: Partial<AppState> = {}): AppState {
  return { ...initialState(catalog), ...app, sub: 'create', create: { ...freshCreate(), mode: 'edit' as const, origName: 'dev', name: 'dev', ...over } };
}

test('форма edit: 10 строк — Сохранить и Удалить', () => {
  const s = render({ state: editState(), envs, width: 62, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Сохранить'));
  assert.ok(s.includes('Удалить'));
  assert.ok(!s.includes('Создать'));
});

test('форма create: строки Удалить/Сохранить нет', () => {
  const s = render({ state: createState(), envs, width: 62, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(!s.includes('Удалить'));
  assert.ok(!s.includes('Сохранить'));
  assert.ok(s.includes('Создать'));
});

test('confirm-delete: вопрос и подсказки', () => {
  const s = render({ state: editState({ view: 'confirm-delete' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Удалить «dev» в корзину?'));
  assert.ok(s.includes('Enter — подтвердить'));
  assert.ok(s.includes('Esc — отмена'));
});

test('deleting: пометка процесса', () => {
  const s = render({ state: editState({ view: 'deleting' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Удаление…'));
});

test('edit: после сохранения — Обновлено, не Создано', () => {
  const s = render({ state: editState({ done: '/root/dev' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Обновлено: /root/dev'));
  assert.ok(!s.includes('Создано'));
});

test('статус-строка: подсказка E — правка', () => {
  const s = render({ state: initialState(catalog), envs, width: 80, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('E — правка'));
});

test('инфо-панель окружения: подсказка E — редактировать', () => {
  const s = render({ state: initialState(catalog), envs, width: 80, height: 13, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('E — редактировать'));
});

test('суб-экран запуска больше не рендерится', () => {
  const s = render({ state: { ...initialState(catalog), sub: 'run' as const }, envs, width: 80, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(!s.includes('Запуск окружения'));
});

test('список расширений: ↑ latest у устаревшего', () => {
  const s = render({ state: createState({ view: 'packages', check: 'done', latest: { 'pkg-a': '2.0.0' } }), envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('↑ 2.0.0'));
});

test('список расширений: · у актуального, … при проверке, ? при ошибке', () => {
  const done = render({ state: createState({ view: 'packages', check: 'done', latest: {} }), envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(done.includes('·'));
  const checking = render({ state: createState({ view: 'packages', check: 'checking' }), envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(checking.includes('…'));
  const err = render({ state: createState({ view: 'packages', check: 'error' }), envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(err.includes('?'));
});

test('список расширений: строка кнопки, панель справа, легенда X', () => {
  const s = render({ state: createState({ view: 'packages' }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Обновить все'));
  assert.ok(s.includes('Источник: npm:pkg-a'));
  assert.ok(s.includes('Версия: 1.2.3'));
  assert.ok(s.includes('Расширений: 1  Скиллов: 0'));
  assert.ok(s.includes('X — удалить'));
});

test('список расширений: панель — описание, отметка «в окружении», статус обновления', () => {
  const s = render({ state: createState({ view: 'packages', packages: ['npm:pkg-a'], check: 'done', latest: { 'pkg-a': '2.0.0' } }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Тестовый пакет'));
  assert.ok(s.includes('В окружении: ✓'));
  assert.ok(s.includes('установлена 1.2.3'));
});

test('список расширений: курсор на кнопке — описание действия', () => {
  const s = render({ state: createState({ view: 'packages', cursor: 1 }), envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('pi update --extensions'));
});

test('список расширений: pinned и локальные маркеры', () => {
  const catalog2: Catalog = {
    ...catalog,
    packages: [
      { source: 'npm:pkg-a@1.2.3', name: 'pkg-a', path: '/p/a', version: '1.2.3', description: null, extensions: [], skills: [] },
      { source: '/local/p', name: 'local-p', path: '/local/p', version: null, description: null, extensions: [], skills: [] },
    ],
  };
  const s = render({ state: { ...initialState(catalog2), sub: 'create', create: { ...freshCreate(), view: 'packages' } }, envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('закреплено'));
  assert.ok(s.includes('локальный'));
});

// Подсказка X обязана печататься только там, где X удаляет (`viewPackages` требует
// `cursor < sources.length` и пакет, найденный в каталоге).
test('пакеты формы: на кнопке «Обновить все» подсказки X нет', () => {
  const s = render({ state: createState({ view: 'packages', cursor: 1 }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('pi update --extensions'), s);          // курсор на кнопке
  assert.ok(!s.includes(t('ru', 'hint.delete')), s);
  assert.ok(s.includes(t('ru', 'hint.select')), s);            // остальные подсказки на месте
  assert.ok(s.includes(t('ru', 'hint.back')), s);
});

test('пакеты формы (edit): на кнопке «Установить» подсказки X нет', () => {
  const s = render({ state: editState({ view: 'packages', cursor: 2 }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes(t('ru', 'install.title')), s);          // курсор на кнопке «Установить»
  assert.ok(!s.includes(t('ru', 'hint.delete')), s);
});

test('пакеты формы (edit): на env-only строке подсказки X нет', () => {
  const s = render({ state: editState({ view: 'packages', packages: ['npm:env-only'], cursor: 1 }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('> ✓ env-only'), s);                   // курсор на env-only строке
  assert.ok(s.includes(t('ru', 'pkgs.env-only')), s);          // панель env-only, не панель пакета
  assert.ok(!s.includes(t('ru', 'hint.delete')), s);
});

test('пакеты формы: на строке пакета каталога подсказка X есть', () => {
  const s = render({ state: createState({ view: 'packages' }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes(t('ru', 'hint.delete')), s);
});

test('confirm-remove: вопрос и подсказки', () => {
  const s = render({ state: createState({ view: 'confirm-remove', removing: 'pkg-a' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Удалить расширение «pkg-a»?'));
  assert.ok(s.includes('Enter — подтвердить'));
  assert.ok(s.includes('Esc — отмена'));
});

test('removing/updating: пометки процесса', () => {
  const s1 = render({ state: createState({ view: 'removing' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s1.includes('Удаление…'));
  const s2 = render({ state: createState({ view: 'updating' }), envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s2.includes('Обновление…'));
});

test('список расширений: ошибка visible в правой колонке', () => {
  const s = render({ state: createState({ view: 'packages', error: 'нет сети' }), envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('⚠ нет сети'));
});

test('edit packages: env-only строка с меткой и кнопка «Установить»', () => {
  const s = render({ state: editState({ view: 'packages', packages: ['npm:env-only'], cursor: 1 }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('env-only'));
  assert.ok(s.includes('в окружении'));
  assert.ok(s.includes('Обновить все'));
  assert.ok(s.includes('Установить'));
  assert.ok(s.includes('только в этом окружении'));
});

test('env-only пакет: ↑ latest при доступном обновлении', () => {
  const s = render({ state: editState({ view: 'packages', packages: ['npm:env-only'], check: 'done', latest: { 'env-only': '2.0.0' }, cursor: 0 }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('↑ 2.0.0'));
});

test('scoped env-only пакет: ↑ latest по имени с скоупом', () => {
  const s = render({ state: editState({ view: 'packages', packages: ['npm:@scope/env-only'], check: 'done', latest: { '@scope/env-only': '3.1.0' } }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('↑ 3.1.0'));
});

test('пакет каталога: ↑ по карте outdated, даже если версия каталога равна latest', () => {
  // pkg-a в каталоге 1.2.3; карта outdated окружения: pkg-a → 1.2.3 (в окружении старее)
  const s = render({ state: editState({ view: 'packages', packages: ['npm:pkg-a'], check: 'done', latest: { 'pkg-a': '1.2.3' } }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('↑ 1.2.3'));
});

test('create packages: без кнопки «Установить»', () => {
  const s = render({ state: createState({ view: 'packages' }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(!s.includes('Установить'));
});

test('install: список каталога, команда установки, метка процесса', () => {
  const items = [{ name: 'pi-a', types: ['extension'], downloads: 100, description: 'Описание A', author: null }];
  const s = render({ state: editState({ view: 'install', installStatus: 'ready' as const, installCatalog: items }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Установка в окружение'));
  assert.ok(s.includes('pi-a'));
  assert.ok(s.includes('pi install npm:pi-a'));
  const busy = render({ state: editState({ view: 'installing', installing: 'pi-a' }), envs, width: 100, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(busy.includes('Установка: pi-a…'));
});

test('форма на английском', () => {
  const s = render({ state: createState({}, { language: 'en' }), envs, width: 62, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Name:'));
  assert.ok(s.includes('Model:'));
  assert.ok(s.includes('Models: all from the catalog'));
  assert.ok(s.includes(t('en', 'form.store') + t('en', 'store.linked')), s);
  assert.ok(s.includes('Custom tools: 0'));
  assert.ok(s.includes('Create'));
});

test('create: экраны процесса подсказывают «Esc — прервать»', () => {
  for (const view of ['installing', 'updating', 'removing', 'mcp-submitting'] as const) {
    const s = render({ state: editState({ view }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
    assert.ok(s.includes(t('ru', 'hint.kill')), view);
    assert.ok(!s.includes(t('ru', 'hint.back')), view);
  }
});

test('create: файловые submitting/deleting остаются с «Esc — отмена»', () => {
  for (const view of ['submitting', 'deleting'] as const) {
    const s = render({ state: createState({ view }), envs, width: 100, height: 12, root: '/root', useColor: false, status: null });
    assert.ok(s.includes(t('ru', 'hint.cancel')), view);
    assert.ok(!s.includes(t('ru', 'hint.kill')), view);
  }
});

test('пикер моделей: галки, отметка «нет в каталоге» и счёт', () => {
  const s = render({
    state: createState({ view: 'model-list', cursor: 1, provider: 'cpp', model: 'Bonsai-2', modelsSel: ['cpp/Bonsai-2', 'gone/model-x'], modelCatalog: catalog.providers }),
    envs, width: 100, height: 14, root: '/root', useColor: false, status: null,
  });
  assert.ok(s.includes('✓ cpp/Bonsai-2  по умолчанию'), s);
  assert.ok(s.includes('  cpp/Zed-1'), s);
  assert.ok(s.includes('gone/model-x  нет в каталоге'), s);
  assert.ok(s.includes('Отмечено: 2 из 4'), s);
});

test('пикер моделей: пустой выбор — подсказка про все модели каталога', () => {
  const s = render({
    state: createState({ view: 'model-list', modelCatalog: catalog.providers }),
    envs, width: 100, height: 14, root: '/root', useColor: false, status: null,
  });
  assert.ok(s.includes('Ничего не отмечено'), s);
});

test('«Хранилище»: подтверждение подключения и экран операции', () => {
  const ask = render({ state: editState({ view: 'store-confirm' }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(ask.includes(t('ru', 'busy.store-confirm')), ask);
  assert.ok(ask.includes('Enter — подтвердить'), ask);
  const op = render({ state: editState({ view: 'store-op' }), envs, width: 100, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(op.includes(t('ru', 'busy.store-op')), op);
  assert.ok(!op.includes('Esc — прервать'), 'операция синхронна — прерывать нечего, подсказки нет');
});

// ─── cursorRow в списках формы: индекс строки курсора из нарисованного столбца ───

// Список формы отделяет от кнопок строка «— пусто —» (пустой список), поэтому ряд кнопки
// нельзя выводить арифметикой из числа строк списка (`1 + cursor` промахивается на пустом).
const catNoPkgs: Catalog = { ...catalog, packages: [] };
const srv = (name: string): McpServer => ({ name, type: 'stdio', command: 'npx', args: [], env: {}, headers: {}, exposure: 'client' });
const catMcp: Catalog = { ...catalog, mcp: [srv('fs'), srv('docs')] };

function createSection(cr: CreateState, cat: Catalog) {
  const W = 110, H = 24;
  const state: AppState = { ...initialState(cat), sub: 'create', create: cr };
  return renderCreate(cr, sectionCtx(state, W, H, envs));
}
const rowOf = (s: { left: string[] }, label: string): number => s.left.findIndex((l) => l.includes(label));

// Пакеты формы (edit): заголовок, «— пусто —», «Обновить все», «Установить» → кнопки на 2 и 3.
test('Форма: cursorRow на кнопках списка пакетов — индекс из left', () => {
  const upd = t('ru', 'btn.update-all');
  const inst = t('ru', 'btn.install');

  const empty = createSection({ ...freshEdit('dev', {}, catNoPkgs, []), view: 'packages', cursor: 0 }, catNoPkgs);
  assert.equal(rowOf(empty, '↑ ' + upd), 2);
  assert.equal(rowOf(empty, '＋ ' + inst), 3);
  assert.equal(empty.cursorRow, 2, `пустой список, «Обновить все»: got ${empty.cursorRow}`);
  assert.equal(createSection({ ...freshEdit('dev', {}, catNoPkgs, []), view: 'packages', cursor: 1 }, catNoPkgs).cursorRow, 3);

  // Курсор за списком (`selected` больше допустимого): фолбэк — последняя нарисованная строка,
  // а не ряд за ней и не нуль.
  const stale = createSection({ ...freshEdit('dev', {}, catNoPkgs, []), view: 'packages', cursor: 2 }, catNoPkgs);
  assert.equal(stale.cursorRow, stale.left.length - 1, stale.left.join('\n'));

  // create-режим: кнопки «Установить» нет, «Обновить все» — ряд 2
  const created = createSection({ ...freshCreate(), view: 'packages', cursor: 0 }, catNoPkgs);
  assert.equal(rowOf(created, '↑ ' + upd), 2);
  assert.equal(rowOf(created, '＋ ' + inst), -1);
  assert.equal(created.cursorRow, 2);

  // Непустый список: заголовок, пакет, кнопки сразу за ним — rows 1, 2, 3
  const full = createSection({ ...freshEdit('dev', {}, catalog, []), view: 'packages', cursor: 0 }, catalog);
  assert.equal(full.cursorRow, rowOf(full, 'pkg-a'), 'строка пакета');
  for (const [cursor, label] of [[1, '↑ ' + upd], [2, '＋ ' + inst]] as Array<[number, string]>) {
    const sec = createSection({ ...freshEdit('dev', {}, catalog, []), view: 'packages', cursor }, catalog);
    assert.equal(rowOf(sec, label), 1 + cursor, `label ${label}cursor=${cursor}`);
    assert.equal(sec.cursorRow, 1 + cursor, `cursor=${cursor}: got ${sec.cursorRow}`);
  }
});

// MCP формы (edit): заголовок, «— пусто —», «＋ Добавить» → кнопка на ряду 2.
test('Форма: cursorRow на кнопке «Добавить» в списке MCP — индекс из left', () => {
  const add = t('ru', 'mcp.add');
  const empty = createSection({ ...freshEdit('dev', {}, catNoPkgs, []), view: 'mcp', cursor: 0 }, catNoPkgs);
  assert.equal(rowOf(empty, '＋ ' + add), 2);
  assert.equal(empty.cursorRow, 2, `пустой список MCP: got ${empty.cursorRow}`);

  // Непустый: серверы на 1 и 2 (имена сортируются: docs, fs), кнопка на 3
  const full = createSection({ ...freshEdit('dev', {}, catMcp, catMcp.mcp), view: 'mcp', cursor: 0 }, catMcp);
  assert.equal(rowOf(full, 'docs'), 1); assert.equal(rowOf(full, 'fs'), 2);
  assert.equal(full.cursorRow, rowOf(full, 'docs'), 'первый сервер');
  assert.equal(createSection({ ...freshEdit('dev', {}, catMcp, catMcp.mcp), view: 'mcp', cursor: 1 }, catMcp).cursorRow, rowOf(full, 'fs'));
  const onAdd = createSection({ ...freshEdit('dev', {}, catMcp, catMcp.mcp), view: 'mcp', cursor: 2 }, catMcp);
  assert.equal(rowOf(onAdd, '＋ ' + add), 3);
  assert.equal(onAdd.cursorRow, 3);

  // create-режим: кнопки «Добавить» нет и курсорной строки тоже — индекс обязан остаться
  // на последней нарисованной строке (фолбэк), а не уйти за список
  const created = createSection({ ...freshCreate(), view: 'mcp', cursor: 0 }, catNoPkgs);
  assert.equal(rowOf(created, '＋ ' + add), -1, created.left.join('\n'));
  assert.equal(created.cursorRow, created.left.length - 1, created.left.join('\n'));
});

test('форма: строки Промпты/Темы только для связанных корней', () => {
  const linked = { ...freshCreate(), promptsLinked: true, themesLinked: true, prompts: ['deploy.md'], themes: ['dark.json'], promptItems: ['deploy.md'], themeItems: ['dark.json'], rootLinks: undefined, artifactsLinked: true } as CreateState;
  const withPrompts = render({ state: createState({ ...linked, mode: 'edit' as const, origName: 'dev', name: 'dev' }), envs, width: 62, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(withPrompts.includes('Промпты: 1'), withPrompts);
  assert.ok(withPrompts.includes('Темы: 1'), withPrompts);
  const without = render({ state: createState({ promptsLinked: false, themesLinked: false }), envs, width: 62, height: 14, root: '/root', useColor: false, status: null });
  assert.ok(!without.includes('Промпты: '), without);
  assert.ok(!without.includes('Темы: '), without);
});

test('форма: пикер промптов показывает предметы общего корня с отметок', () => {
  const withPrompts = render({ state: createState({ promptsLinked: true, promptItems: ['deploy.md', 'old-deploy.md'], prompts: ['deploy.md'], view: 'prompts', cursor: 0 }), envs, width: 62, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(withPrompts.includes('Промпты'), withPrompts);
  assert.ok(withPrompts.includes('✓ deploy.md'), withPrompts);
  assert.ok(withPrompts.includes('old-deploy.md'), withPrompts);
});

test('форма: пикеры инструментов/скиллов связанного режима рисуют предметы общего корня', () => {
  // Предмет «pkg/foreign.ts» в каталоге main-агента отсутствует — пикер всё равно его рисует.
  const tools = render({ state: createState({ toolItems: ['searxng-search.ts', 'pkg/foreign.ts'], tools: ['pkg/foreign.ts'], view: 'tools', cursor: 1 }), envs, width: 62, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(tools.includes(t('ru', 'sel.tools')), tools);
  assert.ok(tools.includes('✓ pkg/foreign.ts'), tools);
  assert.ok(tools.includes('searxng-search.ts'), tools);
  const skills = render({ state: createState({ skillItems: ['own-skill', 'nested/inner'], skills: ['nested/inner'], view: 'skills', cursor: 1 }), envs, width: 62, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(skills.includes('✓ nested/inner'), skills);
  assert.ok(skills.includes('own-skill'), skills);
});

test('форма: пикер инструментов без связи — каталог main-агента, не общий корень', () => {
  const plain = render({ state: createState({ view: 'tools', cursor: 0 }), envs, width: 62, height: 12, root: '/root', useColor: false, status: null });
  assert.ok(plain.includes('searxng-search.ts'), plain);
  assert.ok(!plain.includes('pkg/foreign.ts'), plain);
});

// ─── длинная ошибка формы переносится, а не обрезается ───────────────

// Тот же класс, что и у pkgInfoLines/mcpInfoLines: cr.error может нести длинный текст
// сбоя команды (stderr), и он печатался без переноса — padRight резал его в обеих
// раскладках, и хвост ошибки терялся.
const LONG_FORM_ERROR = 'Команда «pi install npm:pkg» завершилась с кодом 1: EPACKAGENAMEINVALID — имя пакета не может содержать пробелы и заглавные буквы, переименуйте пакет и повторите попытку';

function assertCreatePanelWrapped(state: AppState, width: number, text: string): void {
  const ctx = sectionCtx(state, width, 24, envs);
  const sec = renderCreate(state.create!, ctx);
  const side = ctx.twoCol ? sec.right : sec.left;
  const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
  for (const piece of wrapVisible(text, limit)) {
    assert.ok(side.includes(piece), `w=${width}: кусок «${piece}» не найден на панели формы`);
  }
  assert.ok(side.every((l) => visibleWidth(l) <= limit), `w=${width}: строка панели формы шире ${limit} клеток`);
}

test('форма создания: длинная ошибка переносится, а не обрезается (обе раскладки)', () => {
  const errLine = '⚠ ' + LONG_FORM_ERROR;
  for (const width of [90, 72, 50, 40]) {
    assertCreatePanelWrapped(createState({ error: LONG_FORM_ERROR }), width, errLine);
  }
});

test('список пакетов формы: длинная ошибка переносится (обе раскладки)', () => {
  const errLine = '⚠ ' + LONG_FORM_ERROR;
  for (const width of [90, 50]) {
    assertCreatePanelWrapped(createState({ view: 'packages', cursor: 0, error: LONG_FORM_ERROR }), width, errLine);
  }
});

// Кадр: ровно height строк фиксированной видимой ширины, и ВСЕ куски перенесённой
// ошибки видны в кадре — под мутацией «без переноса» хвост терялся бы за границей.
test('кадр формы с длинной ошибкой: куски видны, рамка цела', () => {
  const errLine = '⚠ ' + LONG_FORM_ERROR;
  for (const width of [50, 40]) {
    const s = render({ state: createState({ error: LONG_FORM_ERROR }), envs, width, height: 24, root: '/root', useColor: false, status: null });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    for (const piece of wrapVisible(errLine, width - 2)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не виден в кадре`);
    }
  }
});

// ─── длинное описание пакета каталога переносится, а не обрезается ───────

// Тот же класс, что и у pkgInfoLines/mcpInfoLines: catalogPickerLines печатал описание
// как truncateVisible(desc, L.rightWidth - 1), а в одноколоночной раскладке rightWidth = 0,
// и truncateVisible с -1 возвращал пустую строку — описание терялось молча. Фикс — тот же
// helper: pushInfoLines с infoLineWidth(L) (правая колонка либо вся внутренняя ширина кадра).
const LONG_PKG_DESC = 'Пакет добавляет агенту инструменты веб-поиска через self-hosted SearXNG: категории, языки, подсказки и фильтры без внешних трекеров и рекламы, всё живёт на вашем сервере';

const installItems = [{ name: 'searxng-pkg', types: ['extension'], downloads: 100, description: LONG_PKG_DESC, author: null }];

function assertPickerDescWrapped(state: AppState, width: number, desc: string): void {
  const ctx = sectionCtx(state, width, 24, envs);
  const sec = renderCreate(state.create!, ctx);
  const side = ctx.twoCol ? sec.right : sec.left;
  const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
  for (const piece of wrapVisible(desc, limit)) {
    assert.ok(side.includes(piece), `w=${width}: кусок «${piece}» описания не найден на панели`);
  }
  assert.ok(side.every((l) => visibleWidth(l) <= limit), `w=${width}: строка панели шире ${limit} клеток`);
}

test('пикер установки: длинное описание пакета переносится, а не обрезается (обе раскладки)', () => {
  for (const width of [90, 72, 50, 40]) {
    assertPickerDescWrapped(editState({ view: 'install', installStatus: 'ready' as const, installCatalog: installItems }), width, LONG_PKG_DESC);
  }
});

// Кадр: все куски перенесённого описания видны в кадре, рамка цела — под прежним
// truncateVisible(desc, -1) описание в одноколоночной раскладке отсутствовало вовсе.
test('кадр пикера установки с длинным описанием: куски видны, рамка цела', () => {
  for (const width of [50, 40]) {
    const s = render({ state: editState({ view: 'install', installStatus: 'ready' as const, installCatalog: installItems }), envs, width, height: 24, root: '/root', useColor: false, status: null });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    for (const piece of wrapVisible(LONG_PKG_DESC, width - 2)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не виден в кадре`);
    }
  }
});

// ─── остальные сырые строки пикера: имя, типы, автор, команда установки ───

// Тот же класс, что и у описания: bold-имя (длинное scoped), picker.types, picker.author
// и команда «pi install npm:<имя>» печатались сырым right.push и резались padRight на
// границе колонки — терялся хвост, а хвост команды часть синтаксиса, который пользователь
// копирует. Имя длиной 48 переполняет правую колонку (43/34 клетки) и кадр w=40 (38);
// команда с префиксом «pi install npm:» — на всех ширинах; «Типы: …» из четырёх типов —
// правую колонку при w=72 (34 клетки). Строка загрузок не переносится: счётчик,
// ограниченный числом, колонку не переполняет (прецедент pkgInfoLines).
const LONG_SCOPED_NAME = '@some-very-long-org/some-very-long-package-name';
const LONG_AUTHOR = 'Константин Разработчик с очень длинным именем и фамилией';
const LONG_TYPES = ['extension', 'skill', 'prompt', 'theme'];
const longNameItems = [{ name: LONG_SCOPED_NAME, types: LONG_TYPES, downloads: 123456, description: 'Описание.', author: LONG_AUTHOR }];

const longNameState = (): AppState => editState({ view: 'install', installStatus: 'ready' as const, installCatalog: longNameItems });

function assertPickerLinesWrapped(state: AppState, width: number, texts: string[]): void {
  const ctx = sectionCtx(state, width, 24, envs);
  const sec = renderCreate(state.create!, ctx);
  const side = ctx.twoCol ? sec.right : sec.left;
  const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
  for (const text of texts) {
    for (const piece of wrapVisible(text, limit)) {
      assert.ok(side.includes(piece), `w=${width}: кусок «${piece}» не найден на панели`);
    }
  }
  assert.ok(side.every((l) => visibleWidth(l) <= limit), `w=${width}: строка панели шире ${limit} клеток`);
}

test('пикер установки: длинное имя, типы, автор и команда установки переносятся, а не обрезаются (обе раскладки)', () => {
  const texts = [
    LONG_SCOPED_NAME,
    t('ru', 'picker.types', { v: LONG_TYPES.join(', ') }),
    t('ru', 'picker.author', { v: LONG_AUTHOR }),
    'pi install npm:' + LONG_SCOPED_NAME,
  ];
  for (const width of [90, 72, 50, 40]) {
    assertPickerLinesWrapped(longNameState(), width, texts);
  }
});

// Кадр: все куски перенесённой команды установки и длинного автора видны в кадре, рамка
// цела — под сырым right.push хвост команды (часть копируемого синтаксиса) отрезался
// границей колонки. Ширины 90/72/50/40 — обе раскладки (находка 1 ревью: прежний
// кадр-тест покрывал только [50, 40]; лимит переноса в двухколоночной — rightWidth,
// а не width - 2, поэтому куски считаются через sectionCtx, как у панельного теста).
test('кадр пикера установки с длинным scoped-именем: куски команды и автора видны, рамка цела', () => {
  const cmd = 'pi install npm:' + LONG_SCOPED_NAME;
  const authorLine = t('ru', 'picker.author', { v: LONG_AUTHOR });
  for (const width of [90, 72, 50, 40]) {
    const state = longNameState();
    const s = render({ state, envs, width, height: 24, root: '/root', useColor: false, status: null });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    // Лимит переноса — как у панели: правая колонка в двухколоночной, inner в одноколоночной.
    const ctx = sectionCtx(state, width, 24, envs);
    const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    for (const piece of wrapVisible(cmd, limit)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» команды не виден в кадре`);
    }
    for (const piece of wrapVisible(authorLine, limit)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» автора не виден в кадре`);
    }
  }
});
