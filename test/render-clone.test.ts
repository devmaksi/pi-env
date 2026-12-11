import { test } from 'node:test';
import assert from 'node:assert';
import { render, frameCtx, visibleWidth, wrapVisible } from '../src/render.js';
import { computeLayout } from '../src/layout.js';
import { initialState, freshClone, type AppState } from '../src/state.js';
import { type Environment } from '../src/environments.js';
import { t } from '../src/i18n.js';
// Симуляция терминала (lastCol/borderCols/wide) — общий хелпер test/helpers-frame.ts.
import { lastCol, borderCols, wide } from './helpers-frame.js';


const details = (over: Partial<Environment['details']> = {}): Environment['details'] => ({
  hasSettings: true,
  model: 'anthropic → opus',
  tools: ['extensions/a.ts'],
  skills: ['skills/one'],
  packages: ['npm:pi-x'],
  mcp: ['srv'],
  settingsError: null,
  mcpError: null,
  mcpSkipped: [],
  modelsLink: 'off',
  rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' },
  missingPackages: [],
  artifactConflicts: [], storeDir: null,
  ...over,
});

const dev: Environment = { name: 'dev', path: '/root/dev', details: details() };
const test1: Environment = { name: 'test', path: '/root/test', details: details() };
const ENVS = [dev, test1];

/** Суб-экран клонирования окружения «dev». */
const opened = (over: Partial<NonNullable<AppState['clone']>> = {}): AppState => ({
  ...initialState(),
  clone: { ...freshClone('dev', '/root/dev', 'ru'), ...over },
});

const base = { root: '/root', status: null };
const frame = (state: AppState, envs: Environment[], width: number, height: number, useColor = false): string[] =>
  render({ state, envs, width, height, useColor, ...base }).split('\n');

test('суб-экран клонирования: заголовок, источник и поле имени с кареткой', () => {
  const f = frame(opened({ name: 'dev-copy', caret: 3 }), ENVS, 80, 16);
  assert.ok(f.some((l) => l.includes(t('ru', 'clone.title'))), f.join('\n'));
  assert.ok(f.some((l) => l.includes(t('ru', 'clone.from', { name: 'dev' }))), f.join('\n'));
  assert.ok(f.some((l) => l.includes('dev▌-copy')), f.join('\n'));
  // это суб-экран, а не список окружений: строк списка нет
  assert.ok(!f.some((l) => l.includes(t('ru', 'form.create'))), f.join('\n'));
});

test('суб-экран клонирования: инфо-панель источника (путь, settings, модель, списки)', () => {
  const s = frame(opened(), ENVS, 100, 20).join('\n');
  assert.ok(s.includes('/root/dev'), s);
  assert.ok(s.includes('settings.json ✓'), s);
  assert.ok(s.includes('anthropic → opus'), s);
  assert.ok(s.includes('skills/one'), s);
  assert.ok(s.includes('pi-x'), s); // как в детализации окружения: префикс npm| в списке снят
  assert.ok(s.includes('srv'), s);
});

test('суб-экран клонирования: подсказки Enter/Esc и проблема конфига источника', () => {
  const s = frame(opened(), ENVS, 100, 20).join('\n');
  assert.ok(s.includes(t('ru', 'clone.hint.enter')), s);
  assert.ok(s.includes(t('ru', 'hint.cancel')), s);
  assert.ok(s.includes(t('ru', 'clone.info')), s);
  const bad = frame(opened(), [{ ...dev, details: details({ settingsError: 'битый JSON' }) }], 100, 20).join('\n');
  assert.ok(bad.includes(t('ru', 'envs.problem.settings', { v: 'битый JSON' })), bad);
});

// Клон-субэкран: подсказка конфликта артефактов (sections.ts renderCloneTab). Хелпер общий
// с детализацией вкладок, но сам вызов обязан быть закреплён: без этого теста мутация
// «убрать вызов в renderCloneTab» не ловится ничего (находка 2 ревью коммита 6ba8578).
test('суб-экран клонирования: подсказка конфликта артефактов видна (источник с конфликтом)', () => {
  const src: Environment = {
    name: 'conflict', path: '/root/conflict',
    details: details({
      artifactConflicts: ['skills/e2e'],
      storeDir: '/root/.store',
      rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'linked', prompts: 'off', themes: 'off', agents: 'off' },
    }),
  };
  const st = opened({ srcName: 'conflict', srcPath: '/root/conflict', name: 'conflict-copy', caret: 9 });
  const s = frame(st, [src, dev], 100, 20).join('\n');
  assert.ok(s.includes(t('ru', 'envs.problem.artifact', { v: 'skills/e2e' })), s);
  const hint = t('ru', 'envs.problem.artifact.hint', { v: '/root/.store' });
  const pieces = wrapVisible(hint, computeLayout({ width: 100, height: 20 }).rightWidth);
  assert.ok(pieces.length > 1, 'подсказка длиннее колонки — обязана переноситься');
  for (const piece of pieces) assert.ok(s.includes(piece), `кусок «${piece}» не найден в кадре`);
});

// Карточка «Инфо-панель вкладки «Окружения» в одноколоночной раскладке»: клон-субэкран
// сливает правую колонку в левую, поэтому подсказка конфликта видна и в узком кадре.
test('суб-экран клонирования в узкой раскладке (40): подсказка конфликта видна в кадре', () => {
  const src: Environment = {
    name: 'conflict', path: '/root/conflict',
    details: details({
      artifactConflicts: ['skills/e2e'],
      storeDir: '/root/.store',
      rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'linked', prompts: 'off', themes: 'off', agents: 'off' },
    }),
  };
  const st = opened({ srcName: 'conflict', srcPath: '/root/conflict', name: 'conflict-copy', caret: 9 });
  const width = 40;
  const height = 30;
  const lines = frame(st, [src, dev], width, height);
  const s = lines.join('\n');
  const hint = t('ru', 'envs.problem.artifact.hint', { v: '/root/.store' });
  const pieces = wrapVisible(hint, width - 2);
  assert.ok(pieces.length > 1, 'подсказка длиннее внутренней ширины — обязана переноситься');
  for (const piece of pieces) assert.ok(s.includes(piece), `кусок «${piece}» не найден в кадре`);
  assert.equal(lines.length, height);
  for (const line of lines) {
    assert.equal(lastCol(line, () => 1, width), width, `1-клеточный: ${JSON.stringify(line)}`);
    assert.equal(lastCol(line, wide, width), width, `2-клеточный: ${JSON.stringify(line)}`);
    assert.equal(visibleWidth(line) <= width, true, `видимая ширина: ${JSON.stringify(line)}`);
  }
});

test('суб-экран клонирования в момент копирования: подсказка Enter заменена на «Копирование…»', () => {
  const s = frame(opened({ pending: true }), ENVS, 100, 20).join('\n');
  assert.ok(s.includes(t('ru', 'clone.copying')), s);
  assert.ok(!s.includes(t('ru', 'clone.hint.enter')), s);
});

test('суб-экран клонирования: ошибка имени попадает в кадр', () => {
  const s = frame(opened({ error: 'Окружение с таким именем уже есть' }), ENVS, 100, 16).join('\n');
  assert.ok(s.includes('⚠'), s);
  assert.ok(s.includes('Окружение с таким именем уже есть'), s);
});

// Ошибка печаталась сырой (left.push(dim('⚠ ' + cl.error))): padRight резал её по ширине
// левой колонки, и хвост длинной ошибки (текст сбоя может нести stderr) терялся. Перенос —
// по ширине левой колонки (в одноколоночной раскладке leftWidth равен внутренней ширине кадра).
test('суб-экран клонирования: длинная ошибка переносится по ширине левой колонки, а не обрезается', () => {
  const tail = 'финальное-слооо';
  const long = 'Окружение с таким именем уже есть: ' + 'детали '.repeat(14) + tail;
  for (const width of [100, 72, 50, 40]) {
    const lines = frame(opened({ error: long }), ENVS, width, 24);
    const s = lines.join('\n');
    assert.ok(s.includes(tail), `w=${width}: хвост длинной ошибки обрезан`);
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('суб-экран клонирования: источник исчез из снимка — кадр всё равно полный', () => {
  const lines = frame(opened(), [], 80, 16);
  assert.equal(lines.length, 16);
  for (const line of lines) {
    assert.equal(lastCol(line, wide, 80), 80, JSON.stringify(line));
    assert.equal(visibleWidth(line) <= 80, true, JSON.stringify(line));
  }
});

test('кадр суб-экрана: ровно height строк, последний символ на колонке width (1- и 2-клеточный терминал)', () => {
  // имя с не-ASCII: поле принимает кириллицу, CJK, символы вне BMP и эмодзи-
  // последовательности (карточки «Текстовые поля молча игнорируют не-ASCII ввод», «Кадр не
  // знает ширину пользовательских символов» и «Граница кадра: узкие символы вне BMP и
  // сложные эмодзи-последовательности»), поэтому рамка обязана держаться и на таком содержимом
  for (const name of ['dev-copy', 'копия-х', 'копия-😀', 'копия-环', '环😀copy', 'копия-\u{10000}', 'копия-👍🏽', 'копия-\u26bd\uFE0F']) {
    // 40 — узкая раскладка (одноколоночная): инвариант рамки для имён с CJK. Уточнение:
    // резерв EAW этот тест не пинит — глиф каретки ▌ (WIDE_CHARS) всегда даёт CUP на
    // строке имени, и рамка держится здесь даже без EAW-ветки wideCount (мутация
    // «убрать EAW-ветку» на этом тесте выживает); сам резерв закреплён кадрами поиска
    // и args в render.test.ts — в тех строках глифов приложения нет, и без резерва
    // CUP не сработает и граница уедет
    for (const width of [40, 62, 80, 100]) {
      for (const useColor of [false, true]) {
        const lines = frame(opened({ name, caret: name.length, error: 'Имя: только латинские буквы, цифры, «_» и «-»' }), ENVS, width, 16, useColor);
        assert.equal(lines.length, 16, `name=${name} width=${width} color=${useColor}`);
        for (const line of lines) {
          assert.equal(lastCol(line, () => 1, width), width, `1-клеточный name=${name} w=${width}: ${JSON.stringify(line)}`);
          assert.equal(lastCol(line, wide, width), width, `2-клеточный name=${name} w=${width}: ${JSON.stringify(line)}`);
          assert.equal(visibleWidth(line) <= width, true, `видимая ширина name=${name} w=${width}: ${JSON.stringify(line)}`);
        }
      }
    }
  }
});

test('кадр суб-экрана: средняя граница на колонке leftWidth+2 на обеих моделях терминала', () => {
  for (const width of [62, 80]) {
    const L = computeLayout({ width, height: 20 });
    const mid = L.leftWidth + 2;
    const lines = frame(opened(), ENVS, width, 20);
    const contentRows = frameCtx({ state: opened(), envs: ENVS, root: '/root', width, height: 20, useColor: false }).contentRows;
    for (let i = 2; i < 2 + contentRows; i++) {
      assert.equal(borderCols(lines[i], () => 1, width)[1], mid, `1-клеточный w=${width} r=${i}: ${JSON.stringify(lines[i])}`);
      assert.equal(borderCols(lines[i], wide, width)[1], mid, `2-клеточный w=${width} r=${i}: ${JSON.stringify(lines[i])}`);
    }
  }
});
