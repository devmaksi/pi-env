import { test } from 'node:test';
import assert from 'node:assert';
import { render } from '../src/render.js';
import { initialState, emptyCatalog, freshTrash, type AppState } from '../src/state.js';
import { formatTs, type TrashEntry } from '../src/trash.js';
import { visibleWidth, wrapVisible } from '../src/render.js';
import { computeLayout } from '../src/layout.js';
import { t } from '../src/i18n.js';
import type { Environment } from '../src/environments.js';

const env = (name: string): Environment =>
  ({ name, path: '/root/' + name, details: { hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } });

const entry = (name: string, ts: number | null): TrashEntry => {
  const dirName = ts === null ? name : `${name}@${ts}`;
  return { kind: 'dir', dirName, name, ts, path: '/root/.trash/' + dirName };
};

const ENVS = [env('dev'), env('test')];
const ENTRIES = [entry('old', 3000), entry('e1', 2000), entry('no-ts', null)];

/** Видимая ширина кадра в клетках модели: SGR-коды и CUP (дорисовка границ колонок) —
 * не видимые символы. visibleWidth клеточная (широкие символы и эмодзи-кластеры —
 * две клетки, узкие вне BMP — одна), поэтому резерв сверх неё не добавляется:
 * число клеток строки кадра == ширине кадра. */
function frameWidth(l: string): number {
  return visibleWidth(l.replace(/\x1b\[\d+;\d+H/g, ''));
}

function frame(state: AppState, envs: Environment[], trashEntries: TrashEntry[], width = 80, height = 12): string[] {
  return render({ state, envs, trashEntries, root: '/root', width, height, useColor: false, status: null }).split('\n');
}

/** Список окружений с суб-экраном корзины, открытым на выбранной строке «Корзина». */
const opened = (over: Parameters<typeof freshTrash>[0] = {}): AppState =>
  ({ ...initialState(emptyCatalog()), selected: ENVS.length + 1, trash: freshTrash(over) });

test('список окружений: «Корзина (2)» после «Создать», курсор «Создать» не сдвинут', () => {
  const s = frame({ ...initialState(emptyCatalog()), selected: ENVS.length }, ENVS, ENTRIES.slice(0, 2));
  assert.ok(s.some((l) => l.includes('Корзина (2)')));
  const rows = s.findIndex((l) => l.includes('> Создать'));
  const trash = s.findIndex((l) => l.includes('Корзина (2)'));
  assert.ok(rows >= 0 && trash > rows, 'строка «Корзина» стоит после «Создать»');
});

test('список окружений: пустой — «Создать» на нуле и «Корзина (0)» без разделителя', () => {
  const s = frame({ ...initialState(emptyCatalog()), selected: 0 }, [], []);
  assert.ok(s[2]!.includes('> Создать'));
  assert.ok(s.some((l) => l.includes('Корзина (0)')));
  assert.ok(s[3]!.includes('Корзина (0)'), 'сразу под «Создать» — «Корзина», без строки-разделителя');
});

test('суб-экран корзины: заголовок + строки записей (<имя> · дата), инфо-панель выбранной', () => {
  const s = frame(opened(), ENVS, ENTRIES);
  assert.ok(s.some((l) => l.includes('Корзина')));
  assert.ok(s.some((l) => l.includes('old') && l.includes(formatTs(3000))));
  assert.ok(s.some((l) => l.includes('no-ts')));
  assert.ok(s.some((l) => l.includes('Путь: /root/.trash/old@3000')));
  assert.ok(s.some((l) => l.includes('Enter — восстановить')));
  assert.ok(s.some((l) => l.includes('X — удалить совсем')));
});

test('суб-экран корзины: пусто — «пусто», cursorRow -1, кадр ровно height строк', () => {
  const s = frame(opened(), ENVS, [], 80, 12);
  assert.ok(s.some((l) => l.includes('пусто')));
  assert.equal(s.length, 12);
  // курсорной инверсии нет: ни одна строка не помечена как курсорная
  assert.ok(!s.some((l) => l.includes('> ')));
});

test('суб-экран корзины: confirm — в инфо-панели «Удалить «old» совсем?» + подсказки подтвердить/отмена', () => {
  const s = frame(opened({ confirm: 'old@3000' }), ENVS, ENTRIES);
  assert.ok(s.some((l) => l.includes('Удалить «old» совсем?')));
  assert.ok(s.some((l) => l.includes('Enter — подтвердить')));
  assert.ok(s.some((l) => l.includes('Esc — отмена')));
  assert.ok(s.some((l) => l.includes('no-ts')), 'список записей слева остаётся видимым');
});

test('суб-экран корзины: список длиннее кадра — курсор удерживается на нижней границе (scrollTop)', () => {
  const many = Array.from({ length: 9 }, (_, i) => entry(`e${i}`, 9000 - i * 100));
  const s = frame(opened({ cursor: 8 }), ENVS, many, 80, 8);
  assert.equal(s.length, 8);
  assert.ok(s[5]!.includes('> e8'), 'курсорная строка — последняя видимая строка контента');
  assert.ok(!s.some((l) => l.includes('e0')), 'самая верхняя запись ушла за верх кадра');
});

test('кадр любого суб-экрана корзины — ровно height строк фиксированной ширины', () => {
  for (const entries of [[], ENTRIES, Array.from({ length: 9 }, (_, i) => entry(`e${i}`, i))]) {
    for (const [w, h] of [[62, 10], [80, 12], [100, 16]] as const) {
      const s = frame(opened(), ENVS, entries, w, h);
      assert.equal(s.length, h, `rows ${entries.length} @ ${w}x${h}`);
      for (const l of s) assert.equal(frameWidth(l), w, `клеток на строке @ ${w}x${h}: ${JSON.stringify(l)}`);
    }
  }
});

test('суб-экран корзины: метка записи — «<имя> · <дата>» (тот же разделитель, что и в модуле корзины)', () => {
  const s = frame(opened(), ENVS, ENTRIES);
  assert.ok(s.some((l) => l.includes('old · ' + formatTs(3000))), JSON.stringify(s[3]));
});

const fileEntry = (envName: string, fileName: string, ts: number, tail = ''): TrashEntry => {
  const dirName = `${envName}--${fileName}@${ts}`;
  return { dirName, name: envName, ts, path: '/root/.trash/files/' + dirName + tail, kind: 'file', fileName };
};

test('корзина файлов: метка «<окружение> · <файл> · <дата>» и строка «Файл:» в инфо-панели', () => {
  // Хвост пути — отдельное слово (пробел перед ним): перенос не рвёт его пополам, и
  // последний кусок не совпадает с таймстемпом «04:00» в том же кадре.
  const entries = [fileEntry('old', 'models.json', 4000, ' КОНЕЦПУТИ'), entry('old', 3000)];
  const s = frame(opened(), ENVS, entries);
  assert.ok(s.some((l) => l.includes('old · models.json · ' + formatTs(4000))), JSON.stringify(s));
  assert.ok(s.some((l) => l.includes('Файл: models.json')), JSON.stringify(s));
  // Путь переносится по ширине панели (карточка ef677205): «Путь:» — своя строка,
  // а сам путь разложен на куски переноса. Префикс-ассерт сам по себе не пинит перенос
  // (сырая обрезанная строка содержит тот же префикс), поэтому проверяются КУСКИ:
  // последний виден в кадре, и ни одна строка не содержит путь целиком.
  const pathText = t('ru', 'envs.path', { v: '/root/.trash/files/old--models.json@4000 КОНЕЦПУТИ' });
  const rightW = computeLayout({ width: 80, height: 12 }).rightWidth;
  assert.ok(s.some((l) => l.includes('Путь:')), JSON.stringify(s));
  const pieces = wrapVisible(pathText, rightW);
  assert.ok(pieces.length > 1, 'путь короче панели — перенос нечем проверить');
  assert.ok(pieces[pieces.length - 1]!.includes('КОНЕЦПУТИ'), 'хвост не в последнем куске — фикстура не та');
  for (const piece of pieces) {
    assert.ok(s.some((l) => l.includes(piece)), `кусок «${piece}» не виден в кадре`);
  }
  assert.ok(!s.some((l) => l.includes(pathText)), 'путь на одной строке — перенос не сработал');
});

test('суб-экран корзины в одноколоночной раскладке: инфо-панель слита в левую колонку', () => {
  // Узкий кадр (40 < WIDE_MIN 62): дата/путь и подсказки — строки ТОЛЬКО правой колонки,
  // без слияния right→left в renderTrashTab они в кадре нет вовсе. Высота 16 — чтобы
  // смёрженная панель (10 строк) целиком попадала в окно кадра (contentRows = h - 4).
  const s = frame(opened(), ENVS, ENTRIES, 40, 16);
  assert.equal(s.length, 16);
  for (const l of s) assert.equal(frameWidth(l), 40, `клеток на строке: ${JSON.stringify(l)}`);
  assert.ok(s.some((l) => l.includes('Путь: /root/.trash/old@3000')), 'путь записи виден в узком кадре');
  assert.ok(s.some((l) => l.includes(formatTs(3000))), 'дата удаления видна в узком кадре');
  assert.ok(s.some((l) => l.includes('Enter — восстановить')));
  assert.ok(s.some((l) => l.includes('X — удалить совсем')));
});

test('суб-экран корзины в одноколоночной раскладке: confirm — панель слита', () => {
  const s = frame(opened({ confirm: 'old@3000' }), ENVS, ENTRIES, 40, 12);
  assert.equal(s.length, 12);
  for (const l of s) assert.equal(frameWidth(l), 40, `клеток на строке: ${JSON.stringify(l)}`);
  assert.ok(s.some((l) => l.includes('Удалить «old» совсем?')));
  assert.ok(s.some((l) => l.includes('Esc — отмена')));
});

test('кадр корзины с файловыми записями — ровно height строк фиксированной ширины', () => {
  const entries = [fileEntry('e1', 'models.json', 5000), entry('old', 3000)];
  for (const [w, h] of [[62, 10], [80, 12], [100, 16]] as const) {
    const s = frame(opened({ cursor: 1 }), ENVS, entries, w, h);
    assert.equal(s.length, h, `@ ${w}x${h}`);
    for (const l of s) assert.equal(frameWidth(l), w, `клеток на строке @ ${w}x${h}: ${JSON.stringify(l)}`);
  }
});
