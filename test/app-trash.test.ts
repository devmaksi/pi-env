import { test } from 'node:test';
import assert from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeAgentKey, storeRootSnapshotName, type StoreRoot } from '../src/store.js';
import { run } from '../src/run.js';
import { ROW_DELETE } from '../src/state.js';
import { listTrash } from '../src/trash.js';
import type { Term } from '../src/terminal.js';

const dirs: string[] = [];
function tmpRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'e0'));
  writeFileSync(join(dir, 'e0', 'settings.json'), JSON.stringify({ defaultModel: 'm' }));
  return dir;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/**
 * Реальный цикл `run()` на фейковом терминале: удаление → `.trash` → суб-экран корзины →
 * восстановить → удалить совсем. `.trash` в списке окружений не появляется.
 */
async function drive(root: string, keys: string[]): Promise<void> {
  const agent = mkdtempSync(join(tmpdir(), 'pienv-agent-'));
  dirs.push(agent);
  const savedAgent = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agent;
  let next = 0;
  const term: Term = {
    noColor: true,
    start() {},
    stop() {},
    width: () => 80,
    height: () => 24,
    key: async () => keys[next++] ?? 'ctrlc',
    onResize() {},
    paint: () => true,
    screenKnown: () => true,
    copy() {},
  };
  try {
    await run(root, term);
  } finally {
    if (savedAgent === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = savedAgent;
  }
}

/**
 * ↓ на окружение (первой строкой списка стоит основной агент) → E → вниз до строки «Удалить» (7)
 * → Enter (вопрос) → Enter (в корзину).
 */
const KEYS_DELETE = ['down', 'e', ...Array(ROW_DELETE).fill('down'), 'enter', 'enter'];

test('app: удаление окружения переносит его в .trash, «Корзина (1)» без самой корзины в списке', async () => {
  const root = tmpRoot();
  await drive(root, [...KEYS_DELETE, 'ctrlc']);
  assert.equal(existsSync(join(root, 'e0')), false);
  assert.equal(listTrash(root).length, 1);
});

// Находка 2 ревью `a1425a5` (вторая половина): пунинг снимков общего хранилища привязан к
// включению, а удалённое навсегда окружение больше не включается — его `<корень>.from-…`
// остались бы в хранилище навеки. Пока окружение в корзине, снимки нужны (восстановление
// возвращает и хронику конфликта), поэтому чистка — только на «удалить совсем».
test('app: окончательное удаление окружения убирает его снимки из хранилища, чужие — нет', async () => {
  const root = tmpRoot();
  const store = join(root, '.store');
  const key = storeAgentKey(join(root, 'e0'));            // ключ каталога, где окружение жило
  const own = (['skills', 'npm'] as StoreRoot[]).map((r) => storeRootSnapshotName(r, key, 1000));
  const foreign = storeRootSnapshotName('skills', storeAgentKey(join(root, 'e1')), 1000);
  for (const snap of [...own, foreign]) mkdirSync(join(store, snap, 'dup'), { recursive: true });

  await drive(root, [...KEYS_DELETE, 'ctrlc']);
  assert.ok(own.every((s) => existsSync(join(store, s))),
    'в корзине хроника цела: восстановление обязано вернуть и `⚠` конфликта');

  // то же имя заняло новое окружение — тот же ключ каталога, снимок свежее метки корзины
  mkdirSync(join(root, 'e0'), { recursive: true });
  const fresh = storeRootSnapshotName('skills', key, Date.now() + 60_000);   // снимок заметно позже метки корзины
  mkdirSync(join(store, fresh), { recursive: true });

  // список: основной, e0 (новое), «Создать», «Корзина» → Enter → X → Enter (совсем)
  await drive(root, ['down', 'down', 'down', 'enter', 'x', 'enter', 'ctrlc']);
  assert.equal(listTrash(root).length, 0, 'запись корзины удалена');
  assert.ok(own.every((s) => !existsSync(join(store, s))), `снимки удалённого окружения убраны: ${readdirSync(store).join(', ')}`);
  assert.ok(existsSync(join(store, foreign)), 'хроника другого окружения цела');
  assert.ok(existsSync(join(store, fresh)), 'снимок окружения, занявшего то же имя позже, цел');
});

// Находка 1 ревью `cf066cf`: у одного имени в корзине бывает несколько записей, и все они носят
// один ключ каталога. Без нижней границы сегмента «удалить совсем» по свежей записи (курсор 0 —
// свежая запись сверху) стиралась хроника окружения, которое ещё лежит в корзине: копия предмета,
// не переехавшего в общий каталог, и `⚠` о ней.
test('app: две записи одного имени — «удалить совсем» по свежей не трогает хронику старой', async () => {
  const root = tmpRoot();
  const store = join(root, '.store');
  const key = storeAgentKey(join(root, 'e0'));
  const older = storeRootSnapshotName('skills', key, 1000);      // поколение A: снимок до первого удаления
  mkdirSync(join(store, older, 'dup'), { recursive: true });
  await drive(root, [...KEYS_DELETE, 'ctrlc']);
  const t1 = listTrash(root)[0]!.ts!;
  assert.ok(existsSync(join(store, older)), 'пока окружение в корзине, его хроника цела');

  // новое окружение на том же пути (тот же ключ): снимок между T1 и T2
  mkdirSync(join(root, 'e0'));
  writeFileSync(join(root, 'e0', 'settings.json'), '{}');
  const newer = storeRootSnapshotName('skills', key, t1 + 5);
  mkdirSync(join(store, newer, 'dup'), { recursive: true });
  await new Promise((r) => setTimeout(r, 20));                   // T2 обязана быть позже снимка B
  await drive(root, [...KEYS_DELETE, 'ctrlc']);
  assert.equal(listTrash(root).length, 2, 'две записи одного имени');

  // список корзины: основной, «Создать», «Корзина» → Enter → X → Enter (совсем) по курсору 0
  await drive(root, ['down', 'down', 'enter', 'x', 'enter', 'ctrlc']);
  assert.equal(listTrash(root).length, 1, 'удалена свежая запись');
  assert.equal(existsSync(join(store, newer)), false, 'хроника удалённого поколения убрана');
  assert.ok(existsSync(join(store, older)), 'хроника поколения в корзине не тронута');

  // восстановление возвращает окружение вместе с копией конфликта
  await drive(root, ['down', 'down', 'enter', 'enter', 'ctrlc']);
  assert.ok(existsSync(join(root, 'e0')), 'поколение A восстановлено');
  assert.ok(existsSync(join(store, older)), 'и его копия цела');
});

// Соседняя запись того же имени без метки времени (её даёт только ручная правка имени в `.trash`):
// возраст её окружения не определить, а угадывать нечем — копия артефакта может быть единственной.
test('app: соседняя запись имени без метки времени отключает чистку снимков', async () => {
  const root = tmpRoot();
  const store = join(root, '.store');
  const own = storeRootSnapshotName('skills', storeAgentKey(join(root, 'e0')), 1000);
  mkdirSync(join(store, own, 'dup'), { recursive: true });
  await drive(root, [...KEYS_DELETE, 'ctrlc']);
  mkdirSync(join(root, '.trash', 'e0'), { recursive: true });     // запись `e0` без @<мс>
  await drive(root, ['down', 'down', 'enter', 'x', 'enter', 'ctrlc']);
  assert.equal(listTrash(root).length, 1, 'датированная запись удалена');
  assert.ok(existsSync(join(store, own)), 'чистки нет: возраст соседней записи неизвестен');
});

test('app: суб-экран корзины — Enter восстанавливает окружение, X + Enter удаляет совсем', async () => {
  const root = tmpRoot();
  // удалить → список (курсор 0) → ↓ на «Создать» → ↓ на «Корзина» → Enter → Enter (восстановить)
  await drive(root, [...KEYS_DELETE, 'down', 'down', 'enter', 'enter', 'ctrlc']);
  assert.equal(existsSync(join(root, 'e0', 'settings.json')), true);
  assert.deepEqual(listTrash(root), []);

  // то же удаление, но в корзине: X → Enter (удалить совсем)
  await drive(root, [...KEYS_DELETE, 'down', 'down', 'enter', 'x', 'enter', 'ctrlc']);
  assert.equal(existsSync(join(root, 'e0')), false);
  assert.deepEqual(listTrash(root), []);
});
