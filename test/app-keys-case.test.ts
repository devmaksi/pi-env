import { test } from 'node:test';
import assert from 'node:assert';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/run.js';
import type { Term } from '../src/terminal.js';
import type { FramePatch } from '../src/diff.js';
import { DEFAULT_APP_SETTINGS, saveAppSettings } from '../src/appsettings.js';
import { t } from '../src/i18n.js';
import { MAX_NAME } from '../src/state.js';

/**
 * Регистр буквенных горячих клавиш на реальном цикле `run()`.
 *
 * Подсказки кадра печатают заглавные («E — правка», «C — копия», «X — удалить», «R — починить»),
 * а `Shift+буква` приходит из терминала заглавной (`src/terminal.ts` отдаёт печатный символ как
 * есть). Значит `E` и `e` обязаны давать один и тот же переход — а в полях ввода любая буква
 * остаётся печатным символом (гварды `sub`/`trash`/`clone`/вкладка не менялись).
 */

const dirs: string[] = [];

/** Корень с закреплённым русским языком: на CI `LANG=C.UTF-8` кадры были бы по-английски. */
function tmpRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-keys-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'e0'));
  writeFileSync(join(dir, 'e0', 'settings.json'), JSON.stringify({ defaultModel: 'm' }));
  saveAppSettings(dir, { ...DEFAULT_APP_SETTINGS, language: 'ru' });
  return dir;
}

/** Общий каталог моделей + битый симлинк `models.json` у e0 (мишень для «R»). */
function brokenStoreLink(root: string): string {
  const dir = join(root, '.store', 'models');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'models.json');
  writeFileSync(file, JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  symlinkSync(join(root, 'нет-такого'), join(root, 'e0', 'models.json'));
  return file;
}

/**
 * Реальный цикл `run()`: список окружений = [Основной, e0, Создать, Корзина].
 * Возвращает кадры перед каждой клавишей; дочерний `pi` недоступен (PATH урезан),
 * поэтому случайно сорванный Enter падает сразу, а не перехватывает терминал.
 */
async function drive(root: string, keys: string[], width = 90): Promise<string[][]> {
  const agent = mkdtempSync(join(tmpdir(), 'pienv-keys-agent-'));
  dirs.push(agent);
  const savedAgent = process.env.PI_CODING_AGENT_DIR;
  const savedPath = process.env.PATH;
  let next = 0;
  let running = false;
  let screenKnown = true;
  let screen: string[] = [];
  const shots: string[][] = [];
  const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
  const term: Term = {
    noColor: true,
    start() { running = true; screenKnown = true; },
    stop() { running = false; },
    width: () => width,
    height: () => 32,
    key: async () => {
      shots.push(screen.map(strip));
      return keys[next++] ?? 'ctrlc';
    },
    onResize() {},
    paint(patch: FramePatch) {
      if (!running) return false;
      if (patch.kind === 'rows') {
        if (!screenKnown) return false;
        for (const r of patch.rows) screen[r.row - 1] = r.text;
      } else {
        screen = patch.lines.slice();
        screenKnown = true;
      }
      return true;
    },
    screenKnown: () => screenKnown,
    copy() {},
  };
  process.env.PI_CODING_AGENT_DIR = agent;
  process.env.PATH = '/usr/bin:/bin';
  try {
    await run(root, term);
  } finally {
    if (savedAgent === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = savedAgent;
    process.env.PATH = savedPath;
  }
  return shots;
}

const names = (root: string): string[] => readdirSync(root).filter((n) => !n.startsWith('.')).sort();
const all = (shots: string[][]): string => shots.flat().join('\n');
const last = (shots: string[][]): string[] => shots[shots.length - 1];

test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// --- Горячие клавиши: обе формы буквы дают один переход -------------------------------

for (const key of ['e', 'E']) {
  test(`сквозной: «${key}» открывает форму правки подсвеченного e0`, async () => {
    const root = tmpRoot();
    const shots = await drive(root, ['down', key, 'ctrlc']); // ↓ — с основной строки на e0
    assert.ok(all(shots).includes(t('ru', 'form.hint.space')), 'форма правки не открылась');
    const nameRow = t('ru', 'form.name');
    assert.ok(last(shots).some((l) => l.includes(`${nameRow}e0▌`)),
      `в форме не e0:\n${last(shots).slice(0, 12).join('\n')}`);
  });
}

for (const key of ['c', 'C']) {
  test(`сквозной: «${key}» открывает суб-экран клонирования`, async () => {
    const root = tmpRoot();
    const shots = await drive(root, ['down', key, 'ctrlc']);
    assert.ok(all(shots).includes(t('ru', 'clone.title')), all(shots).slice(-1200));
    assert.deepEqual(names(root), ['e0'], 'суб-экран сам ничего не копирует');
  });
}

for (const key of ['r', 'R']) {
  test(`сквозной: «${key}» чинит битую связь с хранилищем`, async () => {
    const root = tmpRoot();
    const file = brokenStoreLink(root);
    const shots = await drive(root, ['down', key, 'ctrlc']);
    const link = join(root, 'e0', 'models.json');
    assert.ok(lstatSync(link).isSymbolicLink(), 'связь не восстановлена симлинком');
    assert.equal(readlinkSync(link), file);
    assert.ok(all(shots).includes(t('ru', 'status.store-repaired')), all(shots).slice(-1500));
  });
}

// --- Печатный ввод: буква в поле остаётся символом имени -------------------------------

test('сквозной: в поле имени клона E/X/C вставляются как напечатаны', async () => {
  const root = tmpRoot();
  const erase = Array<string>(7).fill('backspace'); // дефолтное имя «e0-copy»
  const shots = await drive(root, ['down', 'C', ...erase, 'E', 'X', 'C', 'enter', 'ctrlc']);
  assert.deepEqual(names(root), ['EXC', 'e0']);
  assert.ok(all(shots).includes(t('ru', 'status.env-cloned', { name: 'EXC' })), all(shots).slice(-1200));
});

test('сквозной: в поле имени формы E/X/C — символы имени, правка не перезапускается', async () => {
  const root = tmpRoot();
  const shots = await drive(root, ['down', 'E', 'X', 'C', 'ctrlc']);
  const nameRow = t('ru', 'form.name');
  assert.ok(last(shots).some((l) => l.includes(`${nameRow}e0XC▌`)),
    `имя не изменилось:\n${last(shots).slice(0, 12).join('\n')}`);
  assert.deepEqual(names(root), ['e0'], 'буквы не должны были создать или удалить окружение');
});

// --- Не-ASCII: поле показывает напечатанное, а причину отказа говорит Enter ------------

// Карточка «Текстовые поля молча игнорируют не-ASCII ввод»: раньше `isPrintable`
// (ASCII 0x21..0x7e) молча выбрасывал кириллическую клавишу — кадр не менялся, и
// пользователь думал, что клавиатура не работает.
test('сквозной: кириллица в поле имени клона видна в кадре, Enter объясняет причину', async () => {
  const root = tmpRoot();
  const erase = Array<string>(7).fill('backspace'); // дефолтное имя «e0-copy»
  // кадр 100: текст ошибки в левой колонке не должен обрезаться
  const shots = await drive(root, ['down', 'C', ...erase, 'к', 'о', 'п', 'и', 'я', 'enter', 'ctrlc'], 100);
  const f = all(shots);
  const nameRow = t('ru', 'form.name');
  assert.ok(f.includes(`${nameRow}копия▌`), `в кадре нет напечатанного имени:\n${last(shots).slice(0, 12).join('\n')}`);
  assert.ok(f.includes(t('ru', 'err.name-invalid')),
    `Enter не объяснил отказ:\n${last(shots).slice(0, 12).join('\n')}`);
  assert.deepEqual(names(root), ['e0'], 'копирования с невалидным именем быть не должно');
});

test('сквозной: кириллица в поле имени новой формы видна в кадре', async () => {
  const root = tmpRoot();
  // 0 Основной, 1 e0, 2 «Создать» → Enter открывает форму (курсор на «Имя»)
  const shots = await drive(root, ['down', 'down', 'enter', ...'тест', 'ctrlc']);
  const nameRow = t('ru', 'form.name');
  assert.ok(all(shots).includes(`${nameRow}тест▌`),
    `поле имени не показало напечатанное:\n${last(shots).slice(0, 12).join('\n')}`);
  assert.deepEqual(names(root), ['e0'], 'ничего не должно быть создано');
});

// Находка 3 ревью: 41-й символ имени раньше сбрасывался молча — ни изменения кадра,
// ни причины. Теперь на лимите в кадре та же строка, что и у остальных отказов поля.
test('сквозной: на лимите имени в кадре err.name-too-long, копирование не начинается', async () => {
  const root = tmpRoot();
  const erase = Array<string>(7).fill('backspace'); // дефолтное имя «e0-copy»
  const typed = Array<string>(MAX_NAME + 3).fill('a');
  const shots = await drive(root, ['down', 'C', ...erase, ...typed, 'ctrlc'], 100);
  const f = all(shots);
  assert.ok(f.includes(t('ru', 'err.name-too-long', { max: MAX_NAME })),
    `в кадре нет причины отказа:\n${last(shots).slice(0, 12).join('\n')}`);
  assert.ok(!f.includes('a'.repeat(MAX_NAME + 1)), 'имя не должно расти за лимит');
  assert.ok(f.includes('a'.repeat(MAX_NAME)), 'набранное имя обязано быть видно в кадре');
  assert.deepEqual(names(root), ['e0'], 'копирование с полным именем запускать нельзя');
});

// --- Гварды: заглавная не горячая там, где открыт суб-экран или другая вкладка ---------

test('сквозной: в суб-экране «Корзина» E/C/R ничего не открывают и не чинят', async () => {
  const root = tmpRoot();
  const file = brokenStoreLink(root);
  // 0 Основной, 1 e0, 2 «Создать», 3 «Корзина» → Enter открывает суб-экран
  const shots = await drive(root, ['down', 'down', 'down', 'enter', 'E', 'C', 'R', 'ctrlc']);
  const f = all(shots);
  assert.ok(f.includes(t('ru', 'envs.trash', { n: 0 })), 'суб-экран корзины не открылся');
  assert.ok(!f.includes(t('ru', 'form.hint.space')), 'E в корзине открыл форму');
  assert.ok(!f.includes(t('ru', 'clone.title')), 'C в корзине открыл клонирование');
  assert.ok(!f.includes(t('ru', 'status.store-repaired')), 'R в корзине починил хранилище');
  assert.equal(readlinkSync(join(root, 'e0', 'models.json')), join(root, 'нет-такого'),
    'битый симлинк обязан остаться: починки не было');
  assert.equal(existsSync(file), true);
});

test('сквозной: на вкладке «Расширения» E/C не открывают правку и клон', async () => {
  const root = tmpRoot();
  const shots = await drive(root, ['tab', 'E', 'C', 'ctrlc']);
  const f = all(shots);
  assert.ok(!f.includes(t('ru', 'form.hint.space')), 'E на другой вкладке открыл форму');
  assert.ok(!f.includes(t('ru', 'clone.title')), 'C на другой вкладке открыл клонирование');
  assert.deepEqual(names(root), ['e0']);
});

test('сквозной: курсор на «Создать» — C и E не клонируют и не правят', async () => {
  const root = tmpRoot();
  const shots = await drive(root, ['down', 'down', 'C', 'E', 'ctrlc']);
  assert.deepEqual(names(root), ['e0']);
  assert.ok(!all(shots).includes(t('ru', 'clone.title')), 'клон открылся по строке «Создать»');
});
