import { test } from 'node:test';
import assert from 'node:assert';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STORE_DIR, storeRoot, storeModelsFile, modelsLinkState, ensureStoreModels,
  snapshotStoreModels, linkModels, unlinkModels, archiveEnvModelsIntoStore, envModelsFile, storeSnapshotName,
  enableModelsStorage, restoreFromStoreSnapshot,
  STORE_ROOTS, storeSettingsFile, storePackagesRoot, envRootDir, rootLinkState, storeRootExists,
  storeLinkSummary, snapshotStoreManifest, storeRegistrySources, storeRegistryFileState,
  storeRegistryBrokenInfo, storeRegistryUnparsable, storeRegistryUnreadable, storeRegistryCorruptInfo,
  storeRegistryDanglingLink, repairStoreRegistry,
  PACKAGE_ROOTS, COMPOSED_ROOTS, isArtifactRoot, isComposedRoot,
  enableStoreRoots, disableStoreRoots, repairStoreRootLinks, mergeStoreRegistry, rewritePackages,
  ARTIFACT_ROOTS, mergeRootContents, parseStoreRootSnapshot, pruneAgentSnapshots, prunePackageSnapshots,
  pruneRootSnapshots, renameStoreRootSnapshots, listOrphanSnapshots, snapshotDirSize,
  storeRootConflicts, storeRootSnapshotName, storeAgentKey,
  type StoreRoot,
} from '../src/store.js';
import { t } from '../src/i18n.js';

const dirs: string[] = [];
/** Ключ агента-владельца снимка: как его считает хранилище — от каталога агента.
 * Тесты называют окружение по имени, поэтому фикстура даёт имени свой каталог.
 */
const K = (name: string, dir = `/agents/${name}`) => storeAgentKey(dir);

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pistore-'));
  dirs.push(dir);
  return dir;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
}

test('storeRoot: приоритет переменной среды, настройки приложения, затем <root>/.store', () => {
  assert.equal(storeRoot('/r', null, '/tmp/env-store'), '/tmp/env-store');
  assert.equal(storeRoot('/r', '/tmp/setting-store', null), '/tmp/setting-store');
  assert.equal(storeRoot('/r', null, undefined), join('/r', STORE_DIR));
  // относительный путь настройки — относительно корня окружений
  assert.equal(storeRoot('/r', 'shared', undefined), join('/r', 'shared'));
});

test('storeModelsFile: <store>/models/models.json', () => {
  assert.equal(storeModelsFile('/s'), join('/s', 'models', 'models.json'));
});

test('modelsLinkState: off / linked / broken', () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const storeFile = join(root, '.store', 'models', 'models.json');
  writeJson(env + '/models.json', { providers: { a: {} } });
  writeJson(storeFile, { providers: { b: {} } });
  assert.equal(modelsLinkState(env, storeFile), 'off', 'обычный файл окружения');

  unlinkSync(join(env, 'models.json'));
  assert.equal(modelsLinkState(env, storeFile), 'off', 'нет файла — тоже off');

  symlinkSync(storeFile, join(env, 'models.json'));
  assert.equal(modelsLinkState(env, storeFile), 'linked');

  rmSync(storeFile);
  assert.equal(modelsLinkState(env, storeFile), 'broken', 'симлинк в никуда');

  writeJson(storeFile, { providers: { b: {} } });
  unlinkSync(join(env, 'models.json'));
  symlinkSync(join(root, 'other.json'), join(env, 'models.json'));
  assert.equal(modelsLinkState(env, storeFile), 'broken', 'симлинк не в хранилище');
});

test('ensureStoreModels: берёт каталог из main-агента; без источника — ошибка', () => {
  const root = tmpDir();
  const agent = join(root, 'agent');
  writeJson(join(agent, 'models.json'), { providers: { main: {} } });
  const storeFile = join(root, '.store', 'models', 'models.json');

  assert.deepEqual(ensureStoreModels(storeFile, agent, 1_700_000_000_000, 'ru'), { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(storeFile, 'utf8')), { providers: { main: {} } });

  const empty = join(root, 'agent-empty');
  mkdirSync(empty, { recursive: true });
  const res = ensureStoreModels(join(root, '.store2', 'models', 'models.json'), empty, 1_700_000_000_000, 'ru');
  assert.equal(res.ok, false);
  assert.equal(res.ok ? null : res.error, t('ru', 'err.store-no-source'));
});

test('ensureStoreModels: битый файл хранилища уходит в снимок и пересоздаётся', () => {
  const root = tmpDir();
  const agent = join(root, 'agent');
  writeJson(join(agent, 'models.json'), { providers: { main: {} } });
  const storeFile = join(root, '.store', 'models', 'models.json');
  writeJson(storeFile, 'не объект');

  assert.deepEqual(ensureStoreModels(storeFile, agent, 1_700_000_001_000, 'ru'), { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(storeFile, 'utf8')), { providers: { main: {} } });
  const baks = readdirSync(join(storeFile, '..')).filter((n) => n.startsWith('models.json.bak-'));
  assert.deepEqual(baks, ['models.json.bak-1700000001000']);
});

test('snapshotStoreModels: снимок рядом, старше keep удаляются', () => {
  const root = tmpDir();
  const storeFile = join(root, '.store', 'models', 'models.json');
  writeJson(storeFile, { providers: { a: {} } });
  for (let i = 0; i < 6; i++) {
    writeJson(storeFile, { providers: { [`v${i}`]: {} } });
    snapshotStoreModels(storeFile, 1_700_000_000_000 + i, 5);
  }
  const baks = readdirSync(join(storeFile, '..'))
    .filter((n) => n.startsWith('models.json.bak-'))
    .sort();
  assert.deepEqual(baks, [
    'models.json.bak-1700000000001', 'models.json.bak-1700000000002',
    'models.json.bak-1700000000003', 'models.json.bak-1700000000004',
    'models.json.bak-1700000000005',
  ]);
});

test('linkModels создаёт хранилище и симлинк; unlinkModels возвращает обычный файл', () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const agent = join(root, 'agent');
  writeJson(join(agent, 'models.json'), { providers: { main: {} } });
  writeJson(join(env, 'settings.json'), {});
  const storeFile = join(root, '.store', 'models', 'models.json');

  assert.deepEqual(linkModels(env, storeFile, agent, 'ru'), { ok: true });
  assert.equal(modelsLinkState(env, storeFile), 'linked');
  assert.deepEqual(JSON.parse(readFileSync(storeFile, 'utf8')), { providers: { main: {} } });

  assert.deepEqual(unlinkModels(env, storeFile, 'ru'), { ok: true });
  assert.equal(modelsLinkState(env, storeFile), 'off');
  assert.deepEqual(JSON.parse(readFileSync(join(env, 'models.json'), 'utf8')), { providers: { main: {} } });
});

test('linkModels не трогает models-store.json и auth.json окружения', () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const agent = join(root, 'agent');
  writeJson(join(agent, 'models.json'), { providers: { main: {} } });
  writeJson(join(env, 'models-store.json'), { personal: true });
  writeJson(join(env, 'auth.json'), { token: 'x' });
  const storeFile = join(root, '.store', 'models', 'models.json');

  linkModels(env, storeFile, agent, 'ru');
  assert.equal(existsSync(join(env, 'models-store.json')), true);
  assert.deepEqual(JSON.parse(readFileSync(join(env, 'models-store.json'), 'utf8')), { personal: true });
  assert.deepEqual(JSON.parse(readFileSync(join(env, 'auth.json'), 'utf8')), { token: 'x' });
  assert.equal(existsSync(join(root, '.store', 'models', 'models-store.json')), false);
});

test('снимок из своей копии вне root: старых снимков не больше пяти', () => {
  const root = tmpDir();
  const storeFile = storeModelsFile(root);
  const envDir = tmpDir();
  for (let i = 0; i < 7; i++) {
    writeFileSync(envModelsFile(envDir), JSON.stringify({ v: i }));
    assert.ok(archiveEnvModelsIntoStore(envDir, storeFile, 1000 + i) !== null);
  }
  const snaps = readdirSync(join(root, 'models')).filter((n) => n.includes('.bak-'));
  assert.equal(snaps.length, 5, JSON.stringify(snaps));
  assert.deepEqual(snaps.sort(), ['models.json.bak-1002', 'models.json.bak-1003', 'models.json.bak-1004', 'models.json.bak-1005', 'models.json.bak-1006']);
  assert.equal(storeSnapshotName(storeFile, 1006), 'models.json.bak-1006');
});

// ─── безопасный порядок включения хранилища ───────────────────────────

test('enableModelsStorage: общий файл создаётся ДО перемещения своей копии', () => {
  const root = tmpDir();
  const storeFile = storeModelsFile(root);
  const agent = tmpDir();
  writeJson(envModelsFile(agent), { providers: { a: { models: { m: {} } } } });
  const envDir = tmpDir();
  writeJson(envModelsFile(envDir), { own: true });
  const seen: boolean[] = [];
  const res = enableModelsStorage(envDir, storeFile, agent, 'ru', 7, {
    move: () => { seen.push(existsSync(storeFile)); return { ok: true }; },
    undo: () => {},
  });
  assert.deepEqual(seen, [true], 'к моменту перемещения общий файл уже создан');
  assert.ok(res.ok);
  assert.equal(readFileSync(envModelsFile(envDir), 'utf8'), readFileSync(storeFile, 'utf8'));
});

test('enableModelsStorage: нет общего файла и нет источника — своя копия не тронута', () => {
  const root = tmpDir();
  const storeFile = storeModelsFile(root);
  const envDir = tmpDir();
  writeJson(envModelsFile(envDir), { own: true });
  const ownBytes = readFileSync(envModelsFile(envDir), 'utf8');
  let moved = false;
  const res = enableModelsStorage(envDir, storeFile, tmpDir(), 'ru', 8, {
    move: () => { moved = true; return { ok: true }; },
    undo: () => {},
  });
  assert.equal(res.ok, false);
  assert.match((res as { error: string }).error, new RegExp(t('ru', 'err.store-no-source').slice(0, 12)));
  assert.equal(moved, false, 'перемещение не начиналось');
  assert.equal(readFileSync(envModelsFile(envDir), 'utf8'), ownBytes);
});

test('enableModelsStorage: провал перемещения — симлинка нет, копия на месте', () => {
  const root = tmpDir();
  const storeFile = storeModelsFile(root);
  writeJson(storeFile, { shared: true });
  const envDir = tmpDir();
  writeJson(envModelsFile(envDir), { own: true });
  const ownBytes = readFileSync(envModelsFile(envDir), 'utf8');
  const res = enableModelsStorage(envDir, storeFile, tmpDir(), 'ru', 9, {
    move: () => ({ ok: false, error: 'корзина недоступна' }),
    undo: () => { throw new Error('undo не вызывается при провале перемещения'); },
  });
  assert.equal(res.ok, false);
  assert.equal(lstatSync(envModelsFile(envDir)).isSymbolicLink(), false);
  assert.equal(readFileSync(envModelsFile(envDir), 'utf8'), ownBytes);
});

test('enableModelsStorage: провал симлинка — копия возвращена (undo)', () => {
  const root = tmpDir();
  const storeFile = storeModelsFile(root);
  writeJson(storeFile, { shared: true });
  const envDir = tmpDir();
  // каталог на месте models.json: симлинк поставить нельзя (каталоги linkModels не снимает)
  mkdirSync(envModelsFile(envDir), { recursive: true });
  let undone = 0;
  const res = enableModelsStorage(envDir, storeFile, tmpDir(), 'ru', 10, {
    move: () => { undone = -1; return { ok: true }; },
    undo: () => { undone += 1; },
  });
  assert.equal(res.ok, false);
  assert.equal(undone, 0, 'undo вызван ровно один раз');
});

test('restoreFromStoreSnapshot: откат возвращает файл и убирает снимок', () => {
  const root = tmpDir();
  const storeFile = storeModelsFile(root);
  const envDir = tmpDir();
  writeJson(envModelsFile(envDir), { own: true });
  const snap = archiveEnvModelsIntoStore(envDir, storeFile, 11);
  assert.ok(snap !== null);
  assert.equal(existsSync(envModelsFile(envDir)), false);
  const ownBytes = '{\n  "own": true\n}';
  restoreFromStoreSnapshot(snap!, envDir);
  assert.equal(readFileSync(envModelsFile(envDir), 'utf8'), ownBytes);
  assert.equal(existsSync(snap!), false);
});

// --- Подрез 2a: пакетные корни хранилища (npm/git) ---

test('rootLinkState: off / linked / broken для каталога', () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const store = join(root, STORE_DIR);
  mkdirSync(env);
  assert.equal(rootLinkState(env, store, 'npm'), 'off');          // папки нет
  mkdirSync(join(env, 'npm'));
  assert.equal(rootLinkState(env, store, 'npm'), 'off');          // обычный каталог — не связь
  rmSync(join(env, 'npm'), { recursive: true });
  mkdirSync(join(store, 'npm'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  assert.equal(rootLinkState(env, store, 'npm'), 'linked');
  rmSync(join(store, 'npm'), { recursive: true });
  assert.equal(rootLinkState(env, store, 'npm'), 'broken');       // симлинк в никуда
});

test('rootLinkState: симлинк не в хранилище — broken', () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const store = join(root, STORE_DIR);
  const elsewhere = join(root, 'other', 'npm');
  mkdirSync(env);
  mkdirSync(elsewhere, { recursive: true });
  symlinkSync(elsewhere, join(env, 'npm'), 'dir');
  assert.equal(rootLinkState(env, store, 'npm'), 'broken');
});

// chmod 000 на путь хранилища: симлинк цел и указывает на общий путь, но путь не читается
// (EACCES). `existsSync` возвращает false при ЛЮБОЙ ошибке — за счёт этого заведомо живая
// связь выглядела 'broken', а ремонт пересоздавал верный симлинк и рапортовал ложный успех
// (тот же класс, что `isNoAccess` в `storeRegistryFileState`: сбой fs ≠ отсутствие).
// Под root права не работают (root их игнорирует) — такой прогон там не выполняется.
test('rootLinkState/modelsLinkState: нет прав на путь хранилища — unreadable, а не broken', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const store = join(root, STORE_DIR);
  mkdirSync(env);
  mkdirSync(join(store, 'npm'), { recursive: true });
  mkdirSync(join(store, 'models'), { recursive: true });
  writeFileSync(storeModelsFile(store), '{}');
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  symlinkSync(storeModelsFile(store), join(env, 'models.json'));
  try {
    chmodSync(store, 0o000);
    assert.equal(rootLinkState(env, store, 'npm'), 'unreadable', 'связь цела — нечитаем лишь путь хранилища');
    assert.equal(modelsLinkState(env, storeModelsFile(store)), 'unreadable');
  } finally {
    // без восстановления прав очистка tmpDir (rmSync) не смогла бы войти в каталог
    chmodSync(store, 0o755);
  }
});

// Граница противоположная: ENOTDIR (родитель цели — файл) — это отсутствие, а не отказ
// в доступе: «unreadable» здесь было бы неправдой, и `R` не починил бы такой путь.
test('rootLinkState: родитель цели — файл (ENOTDIR) — broken, а не unreadable', () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const store = join(root, STORE_DIR);
  mkdirSync(env);
  writeFileSync(store, 'не каталог');
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  assert.equal(rootLinkState(env, store, 'npm'), 'broken');
});

test('storeLinkSummary: off / linked / partial / broken', () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const store = join(root, STORE_DIR);
  mkdirSync(env);
  assert.equal(storeLinkSummary(env, store), 'off');
  for (const r of STORE_ROOTS) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  assert.equal(storeLinkSummary(env, store), 'linked', 'linked — когда связаны ВСЕ корни');
  rmSync(join(env, 'git'));
  mkdirSync(join(env, 'git'));                       // git снова своя копия
  assert.equal(storeLinkSummary(env, store), 'partial');
  rmSync(join(store, 'npm'), { recursive: true });                    // симлинк npm в никуда
  assert.equal(storeLinkSummary(env, store), 'broken');
});

test('storeLinkSummary: нечитаемый путь хранилища — unreadable; broken перевешивает', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const root = tmpDir();
  const env = join(root, 'e1');
  const store = join(root, STORE_DIR);
  mkdirSync(env);
  for (const r of STORE_ROOTS) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  try {
    chmodSync(store, 0o000);
    // «partial» было бы неправдой (части связи нет — связь цела), «broken» — послало бы к `R`,
    // который права не чинит: агрегат говорит правду о состоянии.
    assert.equal(storeLinkSummary(env, store), 'unreadable');
  } finally {
    chmodSync(store, 0o755);
  }
  rmSync(join(store, 'npm'), { recursive: true, force: true });
  assert.equal(storeLinkSummary(env, store), 'broken', 'битая связь перевешивает: её чинит R');
});

// Один источник перечисления общих корней (находка 1 ревью `46daabe`): `PACKAGE_ROOTS` обязан
// быть потребителем `STORE_ROOTS`, иначе документы («семь корней = PACKAGE_ROOTS + ARTIFACT_ROOTS»)
// расходятся с кодом, а новый корень правится в двух независимых списках.
test('STORE_ROOTS выведен из PACKAGE_ROOTS + ARTIFACT_ROOTS: корней ровно семь, дублей нет', () => {
  assert.deepEqual([...STORE_ROOTS], [...PACKAGE_ROOTS, ...ARTIFACT_ROOTS],
    'состав корней — вывод из двух списков, а не третье перечисление');
  assert.equal(new Set(STORE_ROOTS).size, 7, 'семь корней без дублей');
  assert.deepEqual(ARTIFACT_ROOTS.filter((r) => (PACKAGE_ROOTS as readonly string[]).includes(r)), [],
    'пакетные и артефактные корни не пересекаются');
  for (const r of COMPOSED_ROOTS) {
    assert.ok(isComposedRoot(r) && isArtifactRoot(r) && (STORE_ROOTS as readonly string[]).includes(r),
      `состав записями пишут только артефактные корни, входящие в STORE_ROOTS: ${r}`);
  }
  assert.equal(COMPOSED_ROOTS.length, 4, 'состав есть у четырёх корней, `agents/` — без состава');
});

test('snapshotStoreManifest: package.json и package-lock.json уходят в .bak-<мс>', () => {
  const store = tmpDir();
  writeJson(join(store, 'npm', 'package.json'), { dependencies: {} });
  writeJson(join(store, 'npm', 'package-lock.json'), { lockfileVersion: 3 });
  snapshotStoreManifest(store, 123);
  assert.ok(existsSync(join(store, 'npm', 'package.json.bak-123')));
  assert.ok(existsSync(join(store, 'npm', 'package-lock.json.bak-123')));
});

test('storeRegistrySources: packages из реестра, [] если файла или поля нет', () => {
  const store = tmpDir();
  assert.deepEqual(storeRegistrySources(store), []);
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: ['npm:pi-zentui', 5, 'git:github.com/obra/superpowers'] }));
  assert.deepEqual(storeRegistrySources(store), ['npm:pi-zentui', 'git:github.com/obra/superpowers']);
});

// Trailing commas допускаются — политика терпимости читателя pi-env (сам pi строг: Warning
// и файл считается пустым, эмпирически pi 1.8.0): список вкладки (`listRegistryPackages`)
// и источники обязаны разбирать один и тот же файл одинаково, иначе слои gaps/missing
// считали бы список, отличный от нарисованного.
test('storeRegistrySources: trailing commas — тот же терпимый парсер, что у списка', () => {
  const store = tmpDir();
  writeFileSync(storeSettingsFile(store), '{"packages": ["npm:pi-zentui",]}');
  assert.deepEqual(storeRegistrySources(store), ['npm:pi-zentui'], 'запятая в конце — не битый реестр');
});

// Диагностика битого содержимого: файл на месте и читается, но не разбирается. Факт уровня
// файла (`present`) остаётся делом `storeRegistryFileState`; эта функция отдаёт путь к самому
// файлу реестра и текст сбоя разбора, очищенный для кадра: выжимка `JSON.parse` содержит
// содержимое файла (переносы строк), а кадр обязан оставаться ровно `height` строк
// фиксированной видимой ширины.
test('storeRegistryCorruptInfo: битое содержимое — {path, error}, разборчивое — null', () => {
  const store = tmpDir();
  assert.equal(storeRegistryCorruptInfo(store), null, 'файла нет — не битое содержимое');
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: [] }));
  assert.equal(storeRegistryCorruptInfo(store), null, 'разбирается — не битое');
  writeFileSync(storeSettingsFile(store), '{"packages": ["npm:pi-zentui",]}');
  assert.equal(storeRegistryCorruptInfo(store), null, 'trailing comma — терпимый парсер, не битое содержимое');
  // выжимка ошибки содержит переносы строк из содержимого файла — в кадр они идти не должны
  writeFileSync(storeSettingsFile(store), '{\n  "packages": tru\n}');
  const info = storeRegistryCorruptInfo(store);
  assert.ok(info !== null, 'неразобранное содержимое диагностируется');
  assert.equal(info!.path, storeSettingsFile(store), 'путь — к файлу реестра');
  assert.ok(info!.error.length > 0, 'причина непустая');
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(info!.error), 'в причине нет управляющих символов: ' + JSON.stringify(info!.error));
});

// Границы: диагностика битого содержимого — дело ЧИТАЕМОГО файла. Висячая ссылка и файл без
// прав — факты уровня файла (`broken`), у кадра для них свои ветки и свои подсказки.
test('storeRegistryCorruptInfo: не present — null (висячая ссылка, файл без прав)', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const store = tmpDir();
  const settings = storeSettingsFile(store);
  // висячая ссылка: реестра как читаемого файла нет, «нет в реестре» правда
  symlinkSync(join(store, 'gone.json'), settings, 'file');
  assert.equal(storeRegistryCorruptInfo(store), null, 'висячая ссылка — broken, а не содержимое');
  // ссылка на битую цель: файл читается сквозь ссылку — диагностика содержимого работает,
  // путь остаётся путём реестра (чинить пользователь должен его, а не таргет)
  unlinkSync(settings);
  writeFileSync(join(store, 'real.json'), '{ не json');
  symlinkSync(join(store, 'real.json'), settings, 'file');
  const info = storeRegistryCorruptInfo(store);
  assert.ok(info !== null, 'битая цель, читаемая сквозь ссылку, — всё ещё битое содержимое');
  assert.equal(info!.path, settings, 'путь — к файлу реестра, а не к цели ссылки');
  // файл без прав на чтение: это нечитаемость (broken+unreadable), а не битое содержимое
  unlinkSync(settings);
  writeFileSync(settings, '{ не json');
  chmodSync(settings, 0o000);
  try {
    assert.equal(storeRegistryFileState(store), 'broken', 'контроль: файл есть, но не читается');
    assert.equal(storeRegistryCorruptInfo(store), null, 'нечитаемый — не битое содержимое');
  } finally {
    chmodSync(settings, 0o644);
  }
});

// Пустой список вкладки обязан отличать «реестра нет» от «реестр пуст», а оборванную ссылку —
// от обоих: `storeRegistrySources` даёт `[]` во всех этих случаях, а pi оставляет
// `{"packages": []}` после удаления последнего пакета.
test('storeRegistryFileState: absent / present / broken (висячая ссылка и ссылка на каталог)', () => {
  const store = tmpDir();
  assert.equal(storeRegistryFileState(join(store, 'nostore')), 'absent', 'каталога хранилища нет');
  assert.equal(storeRegistryFileState(store), 'absent', 'каталог есть, файла реестра нет');
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: [] }));
  assert.equal(storeRegistryFileState(store), 'present', 'реестр есть, просто пустой');
  writeFileSync(storeSettingsFile(store), '{ не json');
  assert.equal(storeRegistryFileState(store), 'present', 'битое содержимое — не отсутствие файла');
  // рабочая ссылка: хранилище перенесли, файл читается — это `present`, а не поломка
  unlinkSync(storeSettingsFile(store));
  writeFileSync(join(store, 'real.json'), JSON.stringify({ packages: [] }));
  symlinkSync(join(store, 'real.json'), storeSettingsFile(store), 'file');
  assert.equal(storeRegistryFileState(store), 'present', 'симлинк на существующий файл читается');
  // висячая ссылка: `statSync` не видит цель, `lstatSync` видит ссылку → не `absent`
  unlinkSync(storeSettingsFile(store));
  symlinkSync(join(store, 'gone.json'), storeSettingsFile(store), 'file');
  assert.equal(storeRegistryFileState(store), 'broken', 'симлинк на отсутствующую цель');
  unlinkSync(storeSettingsFile(store));
  mkdirSync(join(store, 'dir'), { recursive: true });
  symlinkSync(join(store, 'dir'), storeSettingsFile(store), 'dir');
  assert.equal(storeRegistryFileState(store), 'broken', 'симлинк на каталог вместо файла');
  // каталог на пути реестра — это не «реестра нет»: запись по такому пути не работает, то есть
  // реестр не читается (вкладка не имеет права говорить «реестр пуст»)
  unlinkSync(storeSettingsFile(store));
  rmSync(join(store, 'dir'), { recursive: true, force: true });
  mkdirSync(storeSettingsFile(store), { recursive: true });
  assert.equal(storeRegistryFileState(store), 'broken', 'каталог вместо файла — нечитаемый реестр');
  rmSync(storeSettingsFile(store), { recursive: true, force: true });
});

// stat на ПОСЛЕДНЕМ компоненте пути не требует прав на цель: chmod 000 на самом файле реестра —
// нечитаемость (`broken` + `unreadable`), а не `present` («реестр пуст» про нечитаемый файл
// было бы неправдой). Под root права не работают — такой прогон там не выполняется.
test('storeRegistryFileState/storeRegistryBrokenInfo: файл реестра без прав на чтение — broken и unreadable', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const store = tmpDir();
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: ['npm:demo'] }));
  assert.equal(storeRegistryFileState(store), 'present', 'читаемый реестр — контроль до поломки');
  chmodSync(storeSettingsFile(store), 0o000);
  try {
    assert.equal(storeRegistryFileState(store), 'broken', 'файл есть, но не читается');
    assert.deepEqual(storeRegistryBrokenInfo(store), { target: null, installRepairs: false, unreadable: true, dangling: false });
  } finally {
    chmodSync(storeSettingsFile(store), 0o644);
  }
  // права восстановлены — прежняя картина (иначе тест не отличает поломку от постоянной величины)
  assert.equal(storeRegistryFileState(store), 'present');
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: null, installRepairs: false, unreadable: false, dangling: false });
});

// Предикат, который слой операций спрашивает ПЕРЕД pi-командами в хранилище: нечитаемый реестр —
// не «пустой реестр» (`storeRegistrySources` отдаёт [] без признака ошибки, и доверяющая ему
// операция слеп: pi на недоступном пути выходит 0 с «Installed» и ничего не пишет). Граница:
// `broken` без проблем с правами (висячая ссылка, каталог на пути) — НЕ нечитаемость: там
// отсутствие содержимого доказано, и `pi install` способен восстановить реестр штатно.
// Под root права не работают — такой прогон там не выполняется.
test('storeRegistryUnreadable: true только при нечитаемости (права), false при absent/present/висячей ссылке/каталоге', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const store = tmpDir();
  assert.equal(storeRegistryUnreadable(join(store, 'nostore')), false, 'каталога хранилища нет — absent');
  assert.equal(storeRegistryUnreadable(store), false, 'файла реестра нет — absent');
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: ['npm:demo'] }));
  assert.equal(storeRegistryUnreadable(store), false, 'читаемый реестр — present');
  // нечитаемый сам файл: содержимое неизвестно, операции в хранилище слепы
  chmodSync(storeSettingsFile(store), 0o000);
  try {
    assert.equal(storeRegistryUnreadable(store), true, 'файл есть, но не читается');
  } finally {
    chmodSync(storeSettingsFile(store), 0o644);
  }
  assert.equal(storeRegistryUnreadable(store), false, 'права восстановлены — предикат не постоянная величина');
  // висячая ссылка: содержимое доказано отсутствующим, установка может восстановить реестр
  unlinkSync(storeSettingsFile(store));
  symlinkSync(join(store, 'gone.json'), storeSettingsFile(store), 'file');
  assert.equal(storeRegistryUnreadable(store), false, 'висячая ссылка — не нечитаемость');
  // каталог на пути реестра: broken, но не нечитаемость (та же граница, что у fileState)
  unlinkSync(storeSettingsFile(store));
  mkdirSync(join(store, 'dir'), { recursive: true });
  symlinkSync(join(store, 'dir'), storeSettingsFile(store), 'dir');
  assert.equal(storeRegistryUnreadable(store), false, 'ссылка на каталог — не нечитаемость');
  unlinkSync(storeSettingsFile(store));
  rmSync(join(store, 'dir'), { recursive: true, force: true });
  mkdirSync(storeSettingsFile(store), { recursive: true });
  assert.equal(storeRegistryUnreadable(store), false, 'каталог вместо файла — не нечитаемость');
  rmSync(storeSettingsFile(store), { recursive: true, force: true });
  // каталог хранилища без прав: обход дерева закрыт — путь не читается
  const store2 = tmpDir();
  writeFileSync(storeSettingsFile(store2), JSON.stringify({ packages: [] }));
  chmodSync(store2, 0o000);
  try {
    assert.equal(storeRegistryUnreadable(store2), true, 'каталог хранилища не читается — реестр не читается');
  } finally {
    chmodSync(store2, 0o755);
  }
});

// Класс «файл, который pi не разберёт»: файл на месте и читается (`present`), но строгий
// JSON.parse его не берёт (trailing commas, битый JSON) либо результат — примитив. Терпимый
// парсер pi-env такой файл РАЗБИРАЕТ, и `storeRegistrySources` отдаёт объявления: операции,
// доверяющие списку, слепы к расхождению. Эмпирика pi 1.8.0: pi install на таком файле выходит
// кодом 0 с «Installed» и НЕ перезаписывает его (ложный успех), pi remove/update — exit 1
// «No matching package found» (падают честно, но guard даёт чистую причину вместо stack'а pi).
// Границы (тоже эмпирика pi 1.8.0): по-настоящему пустой файл (короткое замыкание `!content`)
// и массив pi ПИШЕТ штатно — не guard; файл из пробелов — ТОТЖЕ класс (JSON.parse падает,
// save() пропускает запись); BOM перед валидным JSON pi снимает (stripBom) и пишет — не guard;
// не `present` (absent/broken) — не класс разбора (права покрывает storeRegistryUnreadable).
test('storeRegistryUnparsable: true для trailing commas и битого JSON — pi файл не перезаписывает', () => {
  const store = tmpDir();
  writeFileSync(storeSettingsFile(store), '{\n  "packages": ["npm:pi-zentui"],\n}\n');
  assert.equal(storeRegistryUnparsable(store), true, 'trailing comma: pi-env разбирает терпимо, pi строг');
  writeFileSync(storeSettingsFile(store), '{oops');
  assert.equal(storeRegistryUnparsable(store), true, 'битый JSON — не разбирается вовсе');
  writeFileSync(storeSettingsFile(store), '{\n  "packages": tru\n}');
  assert.equal(storeRegistryUnparsable(store), true, 'оборванное значение — строгий разбор падает');
  // контроль расхождения слоёв: тот же файл терпимый парсер разбирает — объявления видны
  writeFileSync(storeSettingsFile(store), '{\n  "packages": ["npm:pi-zentui"],\n}\n');
  assert.deepEqual(storeRegistrySources(store), ['npm:pi-zentui'], 'терпимый парсер видит объявления — guard обязателен');
});

test('storeRegistryUnparsable: примитивы (null, число, строка, логическое) — pi падает с TypeError и не пишет', () => {
  const store = tmpDir();
  for (const content of ['null', '42', '"hello"', 'true']) {
    writeFileSync(storeSettingsFile(store), content);
    assert.equal(storeRegistryUnparsable(store), true, `содержимое ${content}: pi не запишет реестр`);
  }
});

test('storeRegistryUnparsable: разборчивое и записываемое pi — false (объект, массив, пустой, BOM+объект)', () => {
  const store = tmpDir();
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  assert.equal(storeRegistryUnparsable(store), false, 'читаемый объект — guard не нужен');
  writeFileSync(storeSettingsFile(store), '[]');
  assert.equal(storeRegistryUnparsable(store), false, 'массив: pi нормализует в объект и пишет (эмпирика 1.8.0)');
  writeFileSync(storeSettingsFile(store), '');
  assert.equal(storeRegistryUnparsable(store), false, 'пустой файл: короткое замыкание !content, pi пишет');
  writeFileSync(storeSettingsFile(store), '\uFEFF' + JSON.stringify({ packages: ['npm:pi-zentui'] }));
  assert.equal(storeRegistryUnparsable(store), false, 'BOM перед валидным JSON: pi разбирает stripBom(content) и пишет');
});

test('storeRegistryUnparsable: пробельный файл — true (pi не пишет: JSON.parse падает, save() skip)', () => {
  const store = tmpDir();
  for (const content of ['   \n', '\n', '\t ']) {
    writeFileSync(storeSettingsFile(store), content);
    assert.equal(storeRegistryUnparsable(store), true, `содержимое ${JSON.stringify(content)}: pi не перезапишет (эмпирика 1.8.0)`);
  }
  writeFileSync(storeSettingsFile(store), '\uFEFF');
  assert.equal(storeRegistryUnparsable(store), true, 'один BOM: pi парсит пустую строку после stripBom и падает');
});

test('storeRegistryUnparsable: не present — false (не класс разбора; права — дело storeRegistryUnreadable)', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const store = tmpDir();
  assert.equal(storeRegistryUnparsable(join(store, 'nostore')), false, 'каталога хранилища нет — absent');
  assert.equal(storeRegistryUnparsable(store), false, 'файла реестра нет — pi создаст его сам');
  // висячая ссылка: содержимое не разбиралось вовсе; восстановление установкой решает installRepairs
  symlinkSync(join(store, 'gone.json'), storeSettingsFile(store), 'file');
  assert.equal(storeRegistryUnparsable(store), false, 'висячая ссылка — broken, а не класс разбора');
  unlinkSync(storeSettingsFile(store));
  // каталог на пути реестра: тот же broken, не разбор
  mkdirSync(join(store, 'dir'), { recursive: true });
  symlinkSync(join(store, 'dir'), storeSettingsFile(store), 'dir');
  assert.equal(storeRegistryUnparsable(store), false, 'ссылка на каталог — не класс разбора');
  unlinkSync(storeSettingsFile(store));
  rmSync(join(store, 'dir'), { recursive: true, force: true });
  // файл без прав: нечитаемость (права) — другой класс, его покрывает storeRegistryUnreadable
  writeFileSync(storeSettingsFile(store), '{oops');
  chmodSync(storeSettingsFile(store), 0o000);
  try {
    assert.equal(storeRegistryUnparsable(store), false, 'нечитаемый файл — не present, guard разбора не при чём');
    assert.equal(storeRegistryUnreadable(store), true, 'контроль: этот случай покрывает unreadable');
  } finally {
    chmodSync(storeSettingsFile(store), 0o644);
  }
});

// Ревью-находка: реестр — симлинк на НЕЧИТАЕМУЮ запись. Содержимое не доказано пустым — тот же
// класс, что нечитаемый обычный файл: `unreadable: true` (guard missingPackages его глушит).
// Границы: недостающая цель (висячая ссылка) и нечитаемый КАТАЛОГ-цель — не этот случай: реестра
// как читаемого файла нет, и «нет в реестре» там правда. Под root права не работают — прогон там не выполняется.
test('storeRegistryBrokenInfo: симлинк на нечитаемую запись — unreadable; на недостающую цель или каталог — нет', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const store = tmpDir();
  const file = storeSettingsFile(store);
  mkdirSync(join(store, 'sub'), { recursive: true });
  const target = join(store, 'sub', 'settings.json');
  writeFileSync(target, JSON.stringify({ packages: ['npm:demo'] }));
  symlinkSync(target, file, 'file');
  try {
    // контроль: читаемая цель — никакой нечитаемости
    assert.equal(storeRegistryBrokenInfo(store).unreadable, false);
    // нечитаемый файл-цель: содержимое реестра не прочесть — отсутствие не доказано
    chmodSync(target, 0o000);
    const info = storeRegistryBrokenInfo(store);
    assert.equal(info.unreadable, true, 'символьная ссылка на нечитаемый файл-таргет — содержимое не доказано пустым');
    assert.equal(info.installRepairs, false, 'цель на месте — установка не при чём');
    assert.equal(storeRegistryFileState(store), 'broken', 'fileState видит файл сквозь ссылку');
    // путь к цели закрыт правами (каталог в середине пути без execute): тот же класс
    chmodSync(join(store, 'sub'), 0o000);
    const trav = storeRegistryBrokenInfo(store);
    assert.equal(trav.unreadable, true, 'цель недоступна из-за прав — отсутствие не доказано');
    // Находка перепроверки: pi install сквозь закрытый traversal не напишет — обещать установку
    // нельзя, installRepairs всегда false при unreadable
    assert.equal(trav.installRepairs, false, 'запись по недоступному пути невозможна');
    chmodSync(join(store, 'sub'), 0o755);
    // права восстановлены — прежняя картина
    chmodSync(target, 0o644);
    assert.equal(storeRegistryBrokenInfo(store).unreadable, false);
  } finally {
    chmodSync(join(store, 'sub'), 0o755);
    chmodSync(target, 0o644);
  }
  // каталог-цель (и нечитаемый): путь — не файл, реестра как читаемого файла нет — «нет в реестре» правда
  unlinkSync(file);
  symlinkSync(join(store, 'sub'), file, 'dir');
  chmodSync(join(store, 'sub'), 0o000);
  try {
    const info = storeRegistryBrokenInfo(store);
    assert.equal(info.unreadable, false, 'каталог-цель — реестра как файла нет, утверждение правдиво');
    assert.equal(storeRegistryFileState(store), 'broken');
  } finally {
    chmodSync(join(store, 'sub'), 0o755);
  }
  // висячая ссылка (цели нет вовсе): «нет в реестре» — правда
  unlinkSync(file);
  symlinkSync(join(store, 'sub', 'gone.json'), file, 'file');
  assert.equal(storeRegistryBrokenInfo(store).unreadable, false);
});

// Подсказка вкладки обязана обещать только то, что pi делает. Проверено на настоящем pi 1.7.0:
// по оборванной ссылке он пересоздаёт реестр, только когда каталог цели на месте; если каталога
// цели нет — код выхода 0, «Installed» и ноль созданных файлов.
test('storeRegistryBrokenInfo: цель ссылки и можно ли восстановить реестр установкой', () => {
  const store = tmpDir();
  // ссылка на отсутствующий файл в существующем каталоге → установка восстановит реестр
  mkdirSync(join(store, 'real'), { recursive: true });
  symlinkSync(join(store, 'real', 'settings.json'), storeSettingsFile(store), 'file');
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: join(store, 'real', 'settings.json'), installRepairs: true, unreadable: false, dangling: true });
  // относительная ссылка разворачивается от каталога хранилища
  unlinkSync(storeSettingsFile(store));
  symlinkSync('../outside/settings.json', storeSettingsFile(store), 'file');
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: join(store, '..', 'outside', 'settings.json'), installRepairs: false, unreadable: false, dangling: true });
  // каталога цели нет → pi не пишет ничего, обещать установку нельзя
  unlinkSync(storeSettingsFile(store));
  symlinkSync(join(store, 'gone', 'settings.json'), storeSettingsFile(store), 'file');
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: join(store, 'gone', 'settings.json'), installRepairs: false, unreadable: false, dangling: true });
  // на месте каталога цели — обычный файл: запись по такому пути невозможна (ENOTDIR), и
  // настоящий pi 1.7.0 в этой форме тоже выходит 0 с «Installed» и не создаёт ничего.
  // `statSync(target, { throwIfNoEntry: false })` гасит и ENOENT, и ENOTDIR, поэтому один он
  // неотличил бы «цели нет» от «цели негде создаться»: родителя проверяет isDirectory
  unlinkSync(storeSettingsFile(store));
  writeFileSync(join(store, 'foo'), 'x');
  symlinkSync(join(store, 'foo', 'settings.json'), storeSettingsFile(store), 'file');
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: join(store, 'foo', 'settings.json'), installRepairs: false, unreadable: false, dangling: true });
  unlinkSync(storeSettingsFile(store));
  rmSync(join(store, 'foo'), { force: true });
  // каталог цели — сам симлинк на существующий каталог: `stat` проходит цепочку, запись выйдет
  mkdirSync(join(store, 'real2'), { recursive: true });
  symlinkSync(join(store, 'real2'), join(store, 'linkdir'), 'dir');
  symlinkSync(join(store, 'linkdir', 'settings.json'), storeSettingsFile(store), 'file');
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: join(store, 'linkdir', 'settings.json'), installRepairs: true, unreadable: false, dangling: true });
  unlinkSync(storeSettingsFile(store));
  // ссылка на каталог: цель существует, и запись по такому пути не выйдет
  unlinkSync(join(store, 'linkdir'));
  mkdirSync(join(store, 'adir'), { recursive: true });
  symlinkSync(join(store, 'adir'), storeSettingsFile(store), 'dir');
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: join(store, 'adir'), installRepairs: false, unreadable: false, dangling: false });
  unlinkSync(storeSettingsFile(store));
  // каталог вместо файла — это не ссылка: цели нет, и установка не лечит
  mkdirSync(storeSettingsFile(store), { recursive: true });
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: null, installRepairs: false, unreadable: false, dangling: false });
  rmSync(storeSettingsFile(store), { recursive: true, force: true });
  // обычного файла нет вовсе — вопросов к деталям нет
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: null, installRepairs: false, unreadable: false, dangling: false });
  // рабочий файл — тоже без деталей
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: [] }));
  assert.deepEqual(storeRegistryBrokenInfo(store), { target: null, installRepairs: false, unreadable: false, dangling: false });
});

// Подсказка вкладки обязана вести к работающему средству: `R` на вкладке «Окружения» чинит
// ИМЕННО висячую ссылку (`storeRegistryDanglingLink` → `repairStoreRegistry`). Поле `dangling`
// различает два состояния broken, одинаково выглядящих в снимке (цель ненулевая,
// installRepairs/unreadable false): висячую ссылку (R чинит) и ссылку на каталог-цель (R — no-op:
// stat по ссылке проходит, замена каталога файлом уничтожила бы данные). Мутации «dangling
// всегда false» и «dangling всегда true» обязаны ронять этот тест и deepEqual-сверки выше.
test('storeRegistryBrokenInfo.dangling: R чинит только висячую ссылку', () => {
  const store = tmpDir();
  // висячая ссылка (цель доказано отсутствует) — R чинит
  symlinkSync(join(store, 'gone', 'settings.json'), storeSettingsFile(store), 'file');
  assert.equal(storeRegistryBrokenInfo(store).dangling, true);
  // ссылка на каталог-цель: stat по ссылке проходит — это не висячая ссылка, R её не трогает
  unlinkSync(storeSettingsFile(store));
  mkdirSync(join(store, 'adir'), { recursive: true });
  symlinkSync(join(store, 'adir'), storeSettingsFile(store), 'dir');
  assert.equal(storeRegistryBrokenInfo(store).dangling, false);
  // каталог вместо файла: lstat — не ссылка, R её не трогает
  unlinkSync(storeSettingsFile(store));
  mkdirSync(storeSettingsFile(store), { recursive: true });
  assert.equal(storeRegistryBrokenInfo(store).dangling, false);
  rmSync(storeSettingsFile(store), { recursive: true, force: true });
});

// Существование каталога цели — не доказательство ЗАПИСИ в него: pi 1.7.0 на симлинк реестра
// в 0555-каталог выходит кодом 0 «Installed» и не создаёт ни реестра, ни дерева пакета
// (эмпирика, память c307b1af). Без W_OK-проверки installRepairs был бы true — guard doInstall
// пропускал бы такой путь (status.installed — ложный рапорт), а вкладка обещала бы установку
// там, где она ничего не создаст. Под root права не работают — прогон там не выполняется.
test('storeRegistryBrokenInfo: каталог цели без прав на запись — installRepairs false', {
  skip: process.getuid?.() === 0 ? 'chmod под root не работает' : false,
}, () => {
  const store = tmpDir();
  const ro = join(store, 'ro');
  mkdirSync(ro, { recursive: true });
  symlinkSync(join(ro, 'settings.json'), storeSettingsFile(store), 'file');
  try {
    chmodSync(ro, 0o555);
    const info = storeRegistryBrokenInfo(store);
    assert.equal(info.installRepairs, false, 'pi не пишет в не записываемый каталог — обещание установки было бы неправдой');
    assert.equal(info.unreadable, false, 'цель отсутствует (ENOENT), а не недоступна из-за прав');
    assert.equal(storeRegistryFileState(store), 'broken');
    // контроль: тот же каталог с записью — установка восстановит реестр
    chmodSync(ro, 0o755);
    assert.equal(storeRegistryBrokenInfo(store).installRepairs, true, 'записываемый каталог цели — установка выйдет');
  } finally {
    // без восстановления прав очистка tmpDir (rmSync) не смогла бы удалить каталог
    chmodSync(ro, 0o755);
  }
});

// Каталог хранилища без прав на чтение (chmod 000): путь не читается, но каталог существует —
// «absent» было бы неправдой, и вкладка отправила бы пользователя включать уже включённое
// хранилище, скрыв настоящую причину. Под root права не работают (root их игнорирует) — такой
// прогон там не выполняется (в наборе провалы, зависящие от прав, так и обходят: см. инжекцию
// копии в test/create.test.ts).
test('storeRegistryFileState/storeRegistryBrokenInfo: каталог без прав — broken/unreadable, а не absent', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const root = tmpDir();
  const store = join(root, '.store');
  mkdirSync(join(store, 'npm'), { recursive: true });
  writeFileSync(storeSettingsFile(store), JSON.stringify({ packages: [] }));
  try {
    chmodSync(store, 0o000);
    assert.equal(storeRegistryFileState(store), 'broken', 'путь не читается — это не «отсутствует»');
    assert.deepEqual(storeRegistryBrokenInfo(store), { target: null, installRepairs: false, unreadable: true, dangling: false });
  } finally {
    // без восстановления прав очистка tmpDir (rmSync) не смогла бы войти в каталог
    chmodSync(store, 0o755);
  }
});

// --- Подрез 2a: включение/выключение пакетных корней ---

function mkStoreEnv(roots: StoreRoot[] = [...STORE_ROOTS]): { root: string; store: string; env: string } {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e1');
  mkdirSync(env);
  for (const r of roots) {
    mkdirSync(join(env, r, 'node_modules'), { recursive: true });
    writeFileSync(join(env, r, 'package.json'), '{}');
  }
  return { root, store, env };
}

test('enableStoreRoots: первый переезжает, второй получает симлинк поверх move', () => {
  const { root, store, env: e1 } = mkStoreEnv();
  const moved: StoreRoot[] = [];
  const r1 = enableStoreRoots(e1, store, STORE_ROOTS, 'ru', {
    move: (r) => { moved.push(r); mkdirSync(store, { recursive: true }); renameSync(envRootDir(e1, r), storePackagesRoot(store, r)); return { ok: true }; },
    undo: () => {},
  });
  assert.equal(r1.ok, true);
  assert.equal(lstatSync(join(e1, 'npm')).isSymbolicLink(), true);
  assert.equal(rootLinkState(e1, store, 'npm'), 'linked');
  assert.ok(existsSync(join(store, 'npm', 'package.json')));   // переехал, не скопирован
  assert.deepEqual(moved, [...STORE_ROOTS], 'переезжают все семь корней, не только npm/git');

  const e2 = join(root, 'e2');
  for (const r of STORE_ROOTS) mkdirSync(join(e2, r), { recursive: true });
  const r2 = enableStoreRoots(e2, store, STORE_ROOTS, 'ru', {
    move: (r) => { moved.push(r); rmSync(envRootDir(e2, r), { recursive: true, force: true }); return { ok: true }; },
    undo: () => {},
  });
  assert.equal(r2.ok, true);
  assert.deepEqual(moved, [...STORE_ROOTS, ...STORE_ROOTS]);
  assert.equal(rootLinkState(e2, store, 'npm'), 'linked');
  for (const r of ARTIFACT_ROOTS) assert.equal(rootLinkState(e2, store, r), 'linked', `связан корень ${r}`);
});

test('enableStoreRoots: уже linked — no-op без move', () => {
  const { store, env } = mkStoreEnv();
  for (const r of STORE_ROOTS) {
    mkdirSync(join(store, r), { recursive: true });
    rmSync(join(env, r), { recursive: true, force: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  let calls = 0;
  const r = enableStoreRoots(env, store, STORE_ROOTS, 'ru', {
    move: () => { calls++; return { ok: true }; }, undo: () => { calls++; },
  });
  assert.equal(r.ok, true);
  assert.equal(calls, 0);
});

test('enableStoreRoots: нечитаемая связь цела — корень не трогается', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e1');
  mkdirSync(env);
  const moved: StoreRoot[] = [];
  for (const r of STORE_ROOTS) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  try {
    chmodSync(store, 0o000);
    const res = enableStoreRoots(env, store, STORE_ROOTS, 'ru', {
      move: (r) => { moved.push(r); return { ok: true }; },
      undo: () => {},
    });
    // Если включение приняло unreadable за «нужно пересоздать», оно позвало move и упало бы
    // на mkdir внутри нечитаемого пути: этот assert его и ловит.
    assert.equal(res.ok, true, res.ok ? '' : res.error);
    assert.deepEqual(moved, [], 'unreadable корень — целая связь: перенос и перезапуск симлинка не нужны');
  } finally {
    chmodSync(store, 0o755);
  }
  assert.ok(lstatSync(join(env, 'npm')).isSymbolicLink(), 'симлинк цел');
});

test('enableStoreRoots: путь окружения остался занят — ошибка и undo, симлинков нет', () => {
  const { store, env } = mkStoreEnv(['git']);
  const undone: StoreRoot[] = [];
  const r = enableStoreRoots(env, store, ['git'], 'ru', {
    move: () => ({ ok: true }),                       // move ничего не освободил
    undo: (root) => { undone.push(root); },
  });
  assert.equal(r.ok, false);
  assert.deepEqual(undone, ['git']);
  assert.equal(lstatSync(join(env, 'git')).isSymbolicLink(), false);
  assert.ok(existsSync(join(env, 'git', 'package.json')));  // своё содержимое на месте
});

test('семь корней: включение ставит семь симлинков, R чинит themes, выключение возвращает копии', () => {
  const { store, env } = mkStoreEnv();
  const r = enableStoreRoots(env, store, STORE_ROOTS, 'ru', {
    move: (root) => { mkdirSync(store, { recursive: true }); renameSync(envRootDir(env, root), storePackagesRoot(store, root)); return { ok: true }; },
    undo: () => {},
  });
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  for (const root of STORE_ROOTS) {
    assert.equal(rootLinkState(env, store, root), 'linked', `корень ${root} связан`);
  }
  // `R` по битому корню артефактов (symлинк в никуда) — корень починен.
  unlinkSync(join(env, 'themes'));
  symlinkSync(join(store, 'themes-missing'), join(env, 'themes'), 'dir');
  assert.equal(rootLinkState(env, store, 'themes'), 'broken');
  assert.equal(repairStoreRootLinks(env, store, ['themes'], 'ru').ok, true);
  assert.equal(rootLinkState(env, store, 'themes'), 'linked');
  // Выключение — обычная копия общего содержимого вместо симлинка.
  assert.equal(disableStoreRoots(env, store, STORE_ROOTS, 'ru').ok, true);
  for (const root of STORE_ROOTS) {
    assert.equal(lstatSync(join(env, root)).isSymbolicLink(), false, `корень ${root} снова каталог`);
    assert.ok(existsSync(join(env, root, 'package.json')), `содержимое ${root} вернулось`);
  }
});

test('mergeRootContents: свободные имена переезжают, занятое имя не перезаписывается, а уходит в снимок', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e1');
  mkdirSync(join(env, 'skills', 'mine'), { recursive: true });
  writeFileSync(join(env, 'skills', 'mine', 'SKILL.md'), 'own');
  mkdirSync(join(env, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(env, 'skills', 'dup', 'SKILL.md'), 'копия окружения');
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'копия хранилища');
  const r = mergeRootContents(env, store, 'skills', K('e1'), 1000);
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.deepEqual(r.merged.moved, ['mine']);
  assert.deepEqual(r.merged.conflicts, ['dup']);
  assert.deepEqual(r.merged.identical, [], 'отличающийся occupant — не идентичная копия');
  assert.ok(existsSync(join(store, 'skills', 'mine', 'SKILL.md')), 'свободное имя переехало в хранилище');
  assert.equal(readFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'utf8'), 'копия хранилища', 'занятое имя не перезаписано');
  assert.ok(existsSync(join(store, storeRootSnapshotName('skills', K('e1'), 1000), 'dup', 'SKILL.md')), 'копия конфликта осталась в снимке');
  assert.equal(existsSync(join(env, 'skills')), false, 'каталог окружения освобождён под симлинк');
  assert.deepEqual(storeRootConflicts(store, K('e1')), ['skills/dup']);
});

// Та же семантика идентичных копий, что у скана `storeRootConflicts` (карточка b975de9f), но на
// пути СОЗДАНИЯ снимков: клон с тем же набором артефактов при каждом включении плодил бы
// избыточную историю — `⚠` идентичной копии скан и так не даёт, а снимок копился бы.
test('mergeRootContents: байт-идентичный occupant — без снимка и без конфликта, каталогный экземпляр цел', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e1');
  // идентичный предмет-каталог с вложенностью (сравнение рекурсивное)
  mkdirSync(join(env, 'skills', 'same', 'inner'), { recursive: true });
  writeFileSync(join(env, 'skills', 'same', 'SKILL.md'), 'одинаково');
  writeFileSync(join(env, 'skills', 'same', 'inner', 'extra.md'), 'x');
  mkdirSync(join(store, 'skills', 'same', 'inner'), { recursive: true });
  writeFileSync(join(store, 'skills', 'same', 'SKILL.md'), 'одинаково');
  writeFileSync(join(store, 'skills', 'same', 'inner', 'extra.md'), 'x');
  // свободное имя — переезжает как обычно
  mkdirSync(join(env, 'skills', 'mine'), { recursive: true });
  writeFileSync(join(env, 'skills', 'mine', 'SKILL.md'), 'own');
  const r = mergeRootContents(env, store, 'skills', K('e1'), 1000);
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.deepEqual([...r.merged.moved].sort(), ['mine', 'same'], 'идентичный предмет в moved — как обычный');
  assert.deepEqual([...r.merged.identical].sort(), ['same']);
  assert.deepEqual(r.merged.conflicts, [], 'идентичная копия — не конфликт');
  assert.deepEqual(readdirSync(store).filter((n) => n.includes('from-')), [], 'снимок не создан: избыточной истории нет');
  assert.equal(readFileSync(join(store, 'skills', 'same', 'SKILL.md'), 'utf8'), 'одинаково', 'каталогный экземпляр не тронут');
  assert.ok(existsSync(join(store, 'skills', 'same', 'inner', 'extra.md')), 'вложенность цела');
  assert.ok(existsSync(join(store, 'skills', 'mine', 'SKILL.md')), 'свободное имя переехало');
  assert.equal(existsSync(join(env, 'skills')), false, 'каталог окружения освобождён под симлинк');
  assert.deepEqual(storeRootConflicts(store, K('e1')), []);
});

test('mergeRootContents: occupant не читается — идентичность не доказана, копия уходит в снимок (fail-safe)', (t2) => {
  if (process.geteuid && process.geteuid() === 0) { t2.skip('root не слушает права'); return; }
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e1');
  mkdirSync(join(env, 'skills', 'same'), { recursive: true });
  writeFileSync(join(env, 'skills', 'same', 'SKILL.md'), 'одинаково');
  mkdirSync(join(store, 'skills', 'same'), { recursive: true });
  writeFileSync(join(store, 'skills', 'same', 'SKILL.md'), 'одинаково');
  chmodSync(join(store, 'skills', 'same', 'SKILL.md'), 0o000);
  try {
    const r = mergeRootContents(env, store, 'skills', K('e1'), 1000);
    assert.equal(r.ok, true, r.ok ? '' : r.error);
    assert.deepEqual(r.merged.conflicts, ['same'], 'сбой сравнения — не идентичность: прежний путь снимка');
    assert.deepEqual(r.merged.identical, []);
    assert.ok(existsSync(join(store, storeRootSnapshotName('skills', K('e1'), 1000), 'same', 'SKILL.md')),
      'своя копия сохранена в снимке');
  } finally {
    chmodSync(join(store, 'skills', 'same', 'SKILL.md'), 0o644);
  }
});

test('mergeRootContents: без конфликтов снимок не плодится, чужие окружения не затронуты', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e2');
  mkdirSync(join(env, 'themes'), { recursive: true });
  writeFileSync(join(env, 'themes', 'mine.json'), '{}');
  mkdirSync(join(store, 'themes'), { recursive: true });
  writeFileSync(join(store, 'themes', 'theirs.json'), '{}');
  const r = mergeRootContents(env, store, 'themes', K('e2'), 2000);
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.deepEqual(r.merged.conflicts, []);
  assert.ok(existsSync(join(store, 'themes', 'mine.json')));
  assert.ok(existsSync(join(store, 'themes', 'theirs.json')));
  assert.deepEqual(readdirSync(store).filter((n) => n.includes('from-')), [], 'пустой снимок не создаётся');
  assert.deepEqual(storeRootConflicts(store, K('e2')), []);
});

test('storeRootConflicts: снимок другого окружения ему не приписывается', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'общий');
  mkdirSync(join(store, storeRootSnapshotName('skills', K('e1'), 1000), 'dup'), { recursive: true });
  writeFileSync(join(store, storeRootSnapshotName('skills', K('e1'), 1000), 'dup', 'SKILL.md'), 'своя копия');
  assert.deepEqual(storeRootConflicts(store, K('e1')), ['skills/dup']);
  assert.deepEqual(storeRootConflicts(store, K('e2')), []);
  assert.deepEqual(storeRootConflicts(join(store, 'нет-такого-каталога'), K('e1')), []);
});

test('storeRootConflicts: освободившееся имя больше не конфликт, `⚠` не живёт вечно', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'общий');
  mkdirSync(join(store, storeRootSnapshotName('skills', K('e1'), 1000), 'dup'), { recursive: true });
  writeFileSync(join(store, storeRootSnapshotName('skills', K('e1'), 1000), 'dup', 'SKILL.md'), 'своя копия');
  assert.deepEqual(storeRootConflicts(store, K('e1')), ['skills/dup']);
  rmSync(join(store, 'skills', 'dup'), { recursive: true, force: true });   // конфликт разрешили руками
  assert.deepEqual(storeRootConflicts(store, K('e1')), [], 'снимок остался, а сигнала нет: имя свободно');
});

// Идея карточки b975de9f: клонированные окружения несут одинаковые наборы артефактов, и при
// включении хранилища ВСЕ имена заняты идентичными копиями — сравнение имён давало ложный `⚠`
// у каждого связанного окружения. Идентичная копия не конфликт: окружение читает из общего
// каталога ровно свой файл.
test('storeRootConflicts: идентичная копия в снимке не конфликт — файл и каталог рекурсивно', () => {
  const store = tmpDir();
  const key = K('e1');
  // предмет-файл: идентичное содержимое
  mkdirSync(join(store, 'themes'), { recursive: true });
  writeFileSync(join(store, 'themes', 'dup.json'), '{"name":"x"}');
  // предмет-каталог (скилл) с вложенностью: идентичное содержимое
  mkdirSync(join(store, 'skills', 'dup', 'inner'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'общий');
  writeFileSync(join(store, 'skills', 'dup', 'inner', 'extra.md'), 'x');
  const themesSnap = join(store, storeRootSnapshotName('themes', key, 1000));
  const skillsSnap = join(store, storeRootSnapshotName('skills', key, 1000));
  mkdirSync(themesSnap, { recursive: true });
  writeFileSync(join(themesSnap, 'dup.json'), '{"name":"x"}');
  mkdirSync(join(skillsSnap, 'dup', 'inner'), { recursive: true });
  writeFileSync(join(skillsSnap, 'dup', 'SKILL.md'), 'общий');
  writeFileSync(join(skillsSnap, 'dup', 'inner', 'extra.md'), 'x');
  assert.deepEqual(storeRootConflicts(store, key), [], 'оба предмета идентичны занявшим — конфликтов нет');

  // один байт вложенного файла отличается — конфликт есть (сравнение рекурсивное)
  writeFileSync(join(skillsSnap, 'dup', 'inner', 'extra.md'), 'y');
  assert.deepEqual(storeRootConflicts(store, key), ['skills/dup'], 'отличие во вложенности найдено');

  // предмет-каталог занятым файлом того же имени (и наоборот) — не идентичны
  rmSync(join(store, 'skills', 'dup'), { recursive: true, force: true });
  writeFileSync(join(store, 'skills', 'dup'), 'файл вместо каталога');
  assert.deepEqual(storeRootConflicts(store, key), ['skills/dup'], 'род предмета не совпал — конфликт');
});

// Граница рекурсии: два ПУСТЫХ каталога — тоже идентичны (ревью b975de9f, находка 2: кейс
// проверялся вручную, но тестом не был закреплён; заявление AGENTS.md опиралось на него).
test('storeRootConflicts: два пустых каталога — идентичны, конфликта нет', () => {
  const store = tmpDir();
  const key = K('e1');
  mkdirSync(join(store, 'skills', 'empty'), { recursive: true });
  const snap = join(store, storeRootSnapshotName('skills', key, 1000));
  mkdirSync(join(snap, 'empty'), { recursive: true });
  assert.deepEqual(storeRootConflicts(store, key), [], 'оба каталога пустые — идентичны');
});

test('storeRootConflicts: сбой чтения occupant не снимает метку (идентичность обязана быть доказана)', (t2) => {
  if (process.geteuid && process.geteuid() === 0) { t2.skip('root не слушает права'); return; }
  const store = tmpDir();
  const key = K('e1');
  mkdirSync(join(store, 'themes'), { recursive: true });
  writeFileSync(join(store, 'themes', 'dup.json'), '{"name":"x"}');
  const snap = join(store, storeRootSnapshotName('themes', key, 1000));
  mkdirSync(snap, { recursive: true });
  writeFileSync(join(snap, 'dup.json'), '{"name":"x"}');   // копия идентична, но occupant не читается
  assert.deepEqual(storeRootConflicts(store, key), [], 'до chmod: идентичная копия — не конфликт');
  chmodSync(join(store, 'themes', 'dup.json'), 0o000);
  try {
    assert.deepEqual(storeRootConflicts(store, key), ['themes/dup.json'],
      'occupant не читается: сравнение не удалось — метка остаётся (fail-safe)');
  } finally {
    chmodSync(join(store, 'themes', 'dup.json'), 0o644);
  }
});

test('pruneRootSnapshots: снимков конфликта одной пары не больше пяти', () => {
  const store = tmpDir();
  for (const at of [1, 2, 3, 4, 5, 6, 7]) {
    mkdirSync(join(store, storeRootSnapshotName('skills', K('e1'), at), 'dup'), { recursive: true });
  }
  pruneRootSnapshots(store, 'skills', K('e1'));
  const left = readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e1')}-`)).sort();
  assert.deepEqual(left, [3, 4, 5, 6, 7].map((n) => storeRootSnapshotName('skills', K('e1'), n)), 'старые копии убраны');
});

test('parseStoreRootSnapshot: окружение с дефисом и время в суффиксе', () => {
  assert.deepEqual(parseStoreRootSnapshot('skills.from-dev-copy-1700'), { root: 'skills', agentKey: 'dev-copy', at: 1700 });
  assert.deepEqual(parseStoreRootSnapshot('skills.from-e1-2-1700'), { root: 'skills', agentKey: 'e1-2', at: 1700 },
    'время — последняя группа `-<цифры>`, окружение `e1-2` читается целиком');
  assert.equal(parseStoreRootSnapshot('skills.from-e1'), null, 'без метки времени это не снимок');
  assert.equal(parseStoreRootSnapshot('skills.from-e1-x'), null);
  assert.equal(parseStoreRootSnapshot('secrets.from-e1-1700'), null, 'не корень хранилища');
});

test('storeRootConflicts: снимок `dev-copy` не приписывается окружению `dev`', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'общий');
  mkdirSync(join(store, storeRootSnapshotName('skills', K('dev-copy'), 1000), 'dup'), { recursive: true });
  assert.deepEqual(storeRootConflicts(store, K('dev')), [], 'у dev своих снимков нет — `⚠` быть не должно');
  assert.deepEqual(storeRootConflicts(store, K('dev-copy')), ['skills/dup']);
});

test('pruneRootSnapshots: окружение `dev` не удаляет снимки `dev-copy`', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  for (const at of [1000, 2000, 3000, 4000, 5000, 6000]) {
    mkdirSync(join(store, storeRootSnapshotName('skills', K('dev-copy'), at), 'dup'), { recursive: true });
  }
  pruneRootSnapshots(store, 'skills', K('dev'));   // у dev нет ни одного снимка
  const left = readdirSync(store).filter((n) => n.startsWith('skills.from-')).sort();
  assert.equal(left.length, 6, `чужие копии целы: ${JSON.stringify(left)}`);
});

test('pruneRootSnapshots: копия неразрешённого конфликта старше окна остаётся', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e9');
  mkdirSync(join(store, 'skills', 'dup-a'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup-a', 'SKILL.md'), 'общий A');
  const merge = (name: string, at: number) => {
    mkdirSync(join(env, 'skills', name), { recursive: true });
    writeFileSync(join(env, 'skills', name, 'SKILL.md'), `своя ${name} ${at}`);
    const r = mergeRootContents(env, store, 'skills', K('e9'), at);
    rmSync(join(env, 'skills'), { recursive: true, force: true });
    return r.merged.conflicts;
  };
  assert.deepEqual(merge('dup-a', 1), ['dup-a']);
  mkdirSync(join(store, 'skills', 'dup-b'), { recursive: true });
  for (const at of [2, 3, 4, 5, 6]) assert.deepEqual(merge('dup-b', at), ['dup-b']);
  const left = readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e9')}-`)).sort();
  assert.deepEqual(left, [1, 2, 3, 4, 5, 6].map((at) => storeRootSnapshotName('skills', K('e9'), at)),
    'копия dup-a — единственная: пунинг её не трогает, хотя она старше окна');
  assert.deepEqual(storeRootConflicts(store, K('e9')), ['skills/dup-a', 'skills/dup-b']);
  rmSync(join(store, 'skills', 'dup-a'), { recursive: true, force: true });   // конфликт разрешили
  pruneRootSnapshots(store, 'skills', K('e9'));
  const after = readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e9')}-`)).sort();
  assert.deepEqual(after, [2, 3, 4, 5, 6].map((at) => storeRootSnapshotName('skills', K('e9'), at)),
    'разрешённую копию за окном уборка забирает');
});

// Вторая половина семантики идентичных копий (follow-up b975de9f): `⚠` идентичной копии снят,
// содержимое живёт в общем каталоге — снимок ничего своего не хранит. Пунинг не должен охранять
// такую копию как «последнюю неразрешённую» и держать избыточную историю в окне.
test('pruneRootSnapshots: идентичные снимки пунятся — окно избыточную копию не держит', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'skills', 'dup', 'inner'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'общий');
  writeFileSync(join(store, 'skills', 'dup', 'inner', 'x.md'), 'x');
  for (const at of [1, 2, 3, 4, 5, 6, 7]) {
    const snap = join(store, storeRootSnapshotName('skills', K('e1'), at));
    mkdirSync(join(snap, 'dup', 'inner'), { recursive: true });
    writeFileSync(join(snap, 'dup', 'SKILL.md'), 'общий');
    writeFileSync(join(snap, 'dup', 'inner', 'x.md'), 'x');
  }
  pruneRootSnapshots(store, 'skills', K('e1'));
  const left = readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e1')}-`));
  assert.deepEqual(left, [],
    'копии идентичны занявшим предметам (сравнение рекурсивное): содержимое в общем каталоге, снимки избыточны');
});

test('pruneRootSnapshots: идентичная копия не охраняет «последнюю копию» старого снимка', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'skills', 'dup-a'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup-a', 'SKILL.md'), 'общий A');
  mkdirSync(join(store, 'skills', 'dup-b'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup-b', 'SKILL.md'), 'общий B');
  const mk = (at: number, a: string | null, b: string | null) => {
    const snap = join(store, storeRootSnapshotName('skills', K('e1'), at));
    if (a !== null) { mkdirSync(join(snap, 'dup-a'), { recursive: true }); writeFileSync(join(snap, 'dup-a', 'SKILL.md'), a); }
    if (b !== null) { mkdirSync(join(snap, 'dup-b'), { recursive: true }); writeFileSync(join(snap, 'dup-b', 'SKILL.md'), b); }
  };
  mk(3, null, 'копия B');           // свежий: отличающийся dup-b — единственная копия, охраняется
  mk(2, 'общий A', 'копия B 2');    // старый: идентичный dup-a + отличающийся dup-b (покрыт свежим)
  mk(1, 'общий A', null);           // самый старый: целиком идентичный
  pruneRootSnapshots(store, 'skills', K('e1'), 0);
  const left = readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e1')}-`)).sort();
  assert.deepEqual(left, [storeRootSnapshotName('skills', K('e1'), 3)],
    'dup-a в общем каталоге, dup-b — в свежем снимке: охрана на идентичную копию не распространяется');
});

test('pruneRootSnapshots: идентичность не доказана (occupant не читается) — снимок охраняется', (t2) => {
  if (process.geteuid && process.geteuid() === 0) { t2.skip('root не слушает права'); return; }
  const store = tmpDir();
  mkdirSync(join(store, 'themes'), { recursive: true });
  writeFileSync(join(store, 'themes', 'dup.json'), '{"name":"x"}');
  const snap = join(store, storeRootSnapshotName('themes', K('e1'), 1000));
  mkdirSync(snap, { recursive: true });
  writeFileSync(join(snap, 'dup.json'), '{"name":"x"}');   // копия идентична, но occupant не читается
  chmodSync(join(store, 'themes', 'dup.json'), 0o000);
  try {
    pruneRootSnapshots(store, 'themes', K('e1'));
    assert.ok(existsSync(snap),
      'идентичность обязана быть доказана: сбой сравнения — fail-safe, снимок остаётся');
  } finally {
    chmodSync(join(store, 'themes', 'dup.json'), 0o644);
  }
});

// Находка 2 ревью `a1425a5`: `<store>/npm.from-…` и `git.from-…` копировались без границы
// роста — каждое включение при занятом общем корне уносит туда всё своё дерево пакетов
// (сотни мегабайт). Охраны «последней копии» тут нет намеренно: имена пакетного корня
// (`node_modules`, манифесты) в общем каталоге заняты всегда, поэтому охрана не удалила бы ничего.
test('prunePackageSnapshots: пакетных снимков одной пары не больше пяти', () => {
  const store = tmpDir();
  for (const at of [1, 2, 3, 4, 5, 6, 7]) {
    mkdirSync(join(store, storeRootSnapshotName('npm', K('e1'), at), 'node_modules'), { recursive: true });
  }
  mkdirSync(join(store, storeRootSnapshotName('git', K('e1'), 8)), { recursive: true });
  mkdirSync(join(store, storeRootSnapshotName('npm', K('e2'), 9)), { recursive: true });
  mkdirSync(join(store, storeRootSnapshotName('skills', K('e1'), 10)), { recursive: true });
  prunePackageSnapshots(store, 'npm', K('e1'));
  const npmLeft = readdirSync(store).filter((n) => n.startsWith(`npm.from-${K('e1')}-`)).sort();
  assert.deepEqual(npmLeft, [3, 4, 5, 6, 7].map((at) => storeRootSnapshotName('npm', K('e1'), at)),
    'убраны самые старые, пять свежих остались');
  assert.ok(existsSync(join(store, storeRootSnapshotName('git', K('e1'), 8))), 'другой корень того же агента цел');
  assert.ok(existsSync(join(store, storeRootSnapshotName('npm', K('e2'), 9))), 'снимки другого агента цел');
  assert.ok(existsSync(join(store, storeRootSnapshotName('skills', K('e1'), 10))), 'артефактный снимок цел');
});

test('prunePackageSnapshots: на артефактный корень функция не распространяется', () => {
  const store = tmpDir();
  for (const at of [1, 2, 3, 4, 5, 6, 7]) {
    mkdirSync(join(store, storeRootSnapshotName('skills', K('e1'), at), 'dup'), { recursive: true });
  }
  prunePackageSnapshots(store, 'skills', K('e1'));
  const left = readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e1')}-`));
  assert.equal(left.length, 7, 'копия артефакта может быть последней: её убирает только pruneRootSnapshots');
});

// Вторая часть находки 2: пунинг привязан к включению, а удалённое навсегда окружение больше
// не включается — его снимки остались бы в хранилище навеки.
test('pruneAgentSnapshots: окончательное удаление окружения убирает его снимки всех корней', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const key = K('e1', join(root, 'e1'));         // ключ каталога, в котором окружение жило
  for (const [root_, at] of [['npm', 1000], ['git', 2000], ['skills', 3000]] as const) {
    mkdirSync(join(store, storeRootSnapshotName(root_, key, at)), { recursive: true });
  }
  const other = K('e2', join(root, 'e2'));
  mkdirSync(join(store, storeRootSnapshotName('skills', other, 1500)), { recursive: true });
  // То же имя заняло новое окружение (ключ считается от пути): его снимки старше удалять нельзя.
  const fresh = storeRootSnapshotName('skills', key, 5000);
  mkdirSync(join(store, fresh, 'dup'), { recursive: true });
  pruneAgentSnapshots(store, key, 0, 4000);       // метка записи корзины, соседей в корзине нет
  const left = readdirSync(store).filter((n) => n.includes('from-')).sort();
  assert.deepEqual(left, [storeRootSnapshotName('skills', other, 1500), fresh].sort(),
    'своя хроника удалена, чужая и более свежая — нет');
});

test('pruneAgentSnapshots: снимок новее maxAt не удаляется', () => {
  const store = tmpDir();
  mkdirSync(join(store, storeRootSnapshotName('skills', K('e1', '/x/e1'), 1000)), { recursive: true });
  pruneAgentSnapshots(store, K('e1', '/x/e1'), 0, 999);
  assert.ok(existsSync(join(store, storeRootSnapshotName('skills', K('e1', '/x/e1'), 1000))));
});

// Находка 1 ревью `cf066cf`: у одного имени в корзине бывает несколько записей, и все они носят
// один ключ каталога. Верхней границы мало: «удалить совсем» по свежей записи стирал снимки
// окружения, которое всё ещё лежит в корзине (копию артефакта и `⚠` о ней).
test('pruneAgentSnapshots: нижняя граница — хроника предыдущего поколения того же имени остаётся', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const key = K('e0', join(root, 'e0'));
  const older = storeRootSnapshotName('skills', key, 1000);      // поколение A, всё ещё в корзине
  const newer = storeRootSnapshotName('npm', key, 6000);         // поколение B, его удаляют совсем
  mkdirSync(join(store, older, 'dup'), { recursive: true });
  mkdirSync(join(store, newer, 'dup'), { recursive: true });
  pruneAgentSnapshots(store, key, 5000, 7000);                   // сегмент записи B
  assert.equal(existsSync(join(store, newer)), false, 'своя хроника убрана');
  assert.ok(existsSync(join(store, older)), 'хроника поколения A в корзине не тронута');
  pruneAgentSnapshots(store, key, 0, 4000);                      // дальше удаляют запись A
  assert.equal(existsSync(join(store, older)), false, 'с последней записью имени уходит и её хроника');
});

test('prunePackageSnapshots: окно считает копию, которая появится этим включением (reserved = 1)', () => {
  const store = tmpDir();
  for (const at of [1, 2, 3, 4, 5, 6, 7]) {
    mkdirSync(join(store, storeRootSnapshotName('npm', K('e1'), at)), { recursive: true });
  }
  prunePackageSnapshots(store, 'npm', K('e1'), 1);   // до переезда свежей копии
  const left = readdirSync(store).filter((n) => n.startsWith(`npm.from-${K('e1')}-`)).sort();
  assert.deepEqual(left, [4, 5, 6, 7].map((at) => storeRootSnapshotName('npm', K('e1'), at)),
    'после переезда копии пары остаётся ровно пять снимков');
});

// Снимки-сироты: копия корня, чей storeAgentKey не принадлежит ни одному живому агенту.
// Два источника: каталог агента удалён/перенесён вне TUI (ключ от старого пути не совпадает)
// и легаси-голые имена (владельца нет по определению — живые ключи всегда несут `.h<хеш6>`).
test('listOrphanSnapshots: легаси-голые имена и ключи уехавших агентов — сироты; живой ключ — нет', () => {
  const store = tmpDir();
  const live = K('e1', '/agents/e1');
  mkdirSync(join(store, storeRootSnapshotName('skills', live, 1000)), { recursive: true });   // живой владелец
  mkdirSync(join(store, 'skills.from-gone-2000'), { recursive: true });                        // легаси-голое имя
  mkdirSync(join(store, 'npm.from-vanished.habcdef-3000'), { recursive: true });                // ключ без владельца
  mkdirSync(join(store, 'npm'), { recursive: true });                                          // не снимок
  writeFileSync(join(store, 'settings.json'), '{}');
  const orphans = listOrphanSnapshots(store, [live]);
  assert.deepEqual(orphans.map((o) => o.name).sort(),
    ['npm.from-vanished.habcdef-3000', 'skills.from-gone-2000'].sort());
  // Порядок — как у storeSnapshots: свежие сверху (метка времени из имени).
  assert.deepEqual(listOrphanSnapshots(store, []).map((o) => o.at), [3000, 2000, 1000]);
  // Нечитаемый хранилище каталог — пустой список, а не падение.
  assert.deepEqual(listOrphanSnapshots(join(store, 'no-such'), [live]), []);
});

test('listOrphanSnapshots: равные basename разных каталогов — разные владельцы', () => {
  const store = tmpDir();
  const keyA = K('dev', '/agents/a/dev');
  const keyB = K('dev', '/agents/b/dev');
  assert.notEqual(keyA, keyB, 'предусловие: хеш пути различает каталоги');
  mkdirSync(join(store, storeRootSnapshotName('skills', keyA, 1000)), { recursive: true });
  // Живой владелец — B: снимок A сирота, и наоборот (ключ от пути, а не от basename).
  assert.deepEqual(listOrphanSnapshots(store, [keyB]).map((o) => o.name), [storeRootSnapshotName('skills', keyA, 1000)]);
  assert.deepEqual(listOrphanSnapshots(store, [keyA]), []);
});

// Защита записи корзины: readOrphanSnapshots (run.ts) добавляет в живые ключи каталожные
// записи корзины по исходному пути join(root, name) — окружение восстановимо, и его снимок
// может быть единственной копией. Здесь тот же контракт на уровне фильтра: ключ, который
// дал бы снимок записи корзины, защищает снимок, пока он в множестве живых.
test('listOrphanSnapshots: снимок записи корзины защищён её ключом от исходного пути', () => {
  const store = tmpDir();
  const root = '/root';
  // Запись корзины «gone@500»: ключ считается от ИСХОДНОГО пути <root>/gone (не от пути в корзине).
  const trashKey = storeAgentKey(join(root, 'gone'));
  const snap = storeRootSnapshotName('skills', trashKey, 600);
  mkdirSync(join(store, snap), { recursive: true });
  // Ключ записи корзины в живых — снимок не сирота (восстановление вернёт `⚠`).
  assert.deepEqual(listOrphanSnapshots(store, [trashKey]), []);
  // Контроль: без этого ключа тот же снимок — сирота (иначе проверка вакантна).
  assert.deepEqual(listOrphanSnapshots(store, []).map((o) => o.name), [snap]);
});

test('snapshotDirSize: сумма файлов дерева; null — снимок не читается', () => {
  const store = tmpDir();
  const snap = join(store, 'skills.from-x-1');
  mkdirSync(join(snap, 'nested'), { recursive: true });
  writeFileSync(join(snap, 'a.txt'), '12345');         // 5 байт
  writeFileSync(join(snap, 'nested', 'b.txt'), '67'); // 2 байта
  assert.equal(snapshotDirSize(store, 'skills.from-x-1'), 7);
  mkdirSync(join(store, 'skills.from-empty-2'), { recursive: true });
  assert.equal(snapshotDirSize(store, 'skills.from-empty-2'), 0, 'пустой снимок — ноль, а не «?»');
  assert.equal(snapshotDirSize(store, 'skills.from-missing-3'), null);
});

test('repairStoreRootLinks: чинит только broken, linked не трогает', () => {
  const { store, env } = mkStoreEnv();
  rmSync(join(env, 'npm'), { recursive: true });
  rmSync(join(env, 'git'), { recursive: true });
  mkdirSync(join(store, 'npm'), { recursive: true });
  mkdirSync(join(store, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  symlinkSync('/nonexistent-path', join(env, 'git'), 'dir');
  assert.equal(rootLinkState(env, store, 'git'), 'broken');
  const r = repairStoreRootLinks(env, store, STORE_ROOTS, 'ru');
  assert.equal(r.ok, true);
  assert.equal(rootLinkState(env, store, 'npm'), 'linked');
  assert.equal(rootLinkState(env, store, 'git'), 'linked');
});

test('repairStoreRootLinks: нечитаемый путь — связь не трогается (ложного успеха нет)', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const env = join(root, 'e1');
  mkdirSync(env);
  for (const r of STORE_ROOTS) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  try {
    chmodSync(store, 0o000);
    // Связь цела — чинить нечего. Если ремонт принял бы unreadable за broken, он снял симлинк
    // и упал бы на mkdir внутри нечитаемого пути: ok:false — этот тест его и ловит.
    const res = repairStoreRootLinks(env, store, STORE_ROOTS, 'ru');
    assert.equal(res.ok, true, res.ok ? '' : res.error);
    assert.equal(readlinkSync(join(env, 'npm')), join(store, 'npm'), 'симлинк остался прежним');
  } finally {
    chmodSync(store, 0o755);
  }
});

test('repairStoreRootLinks: удалённый общий корень создаётся, а не остаётся битым симлинком', () => {
  const { store, env } = mkStoreEnv();
  rmSync(join(env, 'npm'), { recursive: true });
  rmSync(join(env, 'git'), { recursive: true });
  rmSync(join(store, 'npm'), { recursive: true, force: true });  // чистка или переезд PI_ENV_STORE
  rmSync(join(store, 'git'), { recursive: true, force: true });
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(env, 'git'), 'dir');
  assert.equal(rootLinkState(env, store, 'npm'), 'broken');
  const r = repairStoreRootLinks(env, store, STORE_ROOTS, 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(rootLinkState(env, store, 'npm'), 'linked');
  assert.equal(rootLinkState(env, store, 'git'), 'linked');
});

test('disableStoreRoots: провал копирования оставляет окружение связанным, без полу-копии', () => {
  const { store, env } = mkStoreEnv();
  rmSync(join(env, 'npm'), { recursive: true });
  rmSync(join(env, 'git'), { recursive: true });
  mkdirSync(join(store, 'npm', 'node_modules'), { recursive: true });
  mkdirSync(join(store, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(env, 'git'), 'dir');
  const r = disableStoreRoots(env, store, STORE_ROOTS, 'ru', () => { throw new Error('ENOSPC'); });
  assert.equal(r.ok, false);
  if (!r.ok) assert.notEqual(r.error, t('ru', 'err.link-root'), 'ошибка копирования отличается от ошибки связывания');
  assert.equal(rootLinkState(env, store, 'npm'), 'linked', 'окружение остаётся связанным');
  assert.deepEqual(readdirSync(env).filter((n) => n.includes('tmp')), []);
});

test('disableStoreRoots: вместо симлинка — обычная копия содержимого хранилища', () => {
  const { store, env } = mkStoreEnv();
  rmSync(join(env, 'npm'), { recursive: true });
  rmSync(join(env, 'git'), { recursive: true });
  mkdirSync(join(store, 'npm', 'node_modules'), { recursive: true });
  writeFileSync(join(store, 'npm', 'package.json'), '{}');
  mkdirSync(join(store, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(env, 'git'), 'dir');
  const r = disableStoreRoots(env, store, STORE_ROOTS, 'ru');
  assert.equal(r.ok, true);
  assert.equal(lstatSync(join(env, 'npm')).isSymbolicLink(), false);
  assert.ok(existsSync(join(env, 'npm', 'package.json')));
  assert.ok(existsSync(join(env, 'npm', 'node_modules')));
});

test('enableStoreRoots: общего корня нет — он создаётся, симлинк не битый', () => {
  const { store, env } = mkStoreEnv([]);
  const r = enableStoreRoots(env, store, ['npm'], 'ru', { move: () => ({ ok: true }), undo: () => {} });
  assert.equal(r.ok, true);
  assert.equal(rootLinkState(env, store, 'npm'), 'linked');
  assert.ok(existsSync(storePackagesRoot(store, 'npm')));
});

test('disableStoreRoots: у окружения нет симлинка — no-op без ошибки', () => {
  const { env } = mkStoreEnv();
  const r = disableStoreRoots(env, join(env, '..', '.store'), STORE_ROOTS, 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
});

test('disableStoreRoots: симлинк в несуществующий общий корень — ошибка, а не тихая потеря', () => {
  const { store, env } = mkStoreEnv([]);
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  const r = disableStoreRoots(env, store, ['npm'], 'ru');
  assert.equal(r.ok, false);
});

test('mergeStoreRegistry: первый реестр собирается из объявлений подключённых каталогов', () => {
  const store = tmpDir();
  const r = mergeStoreRegistry(store, ['npm:pi-zentui', 'npm:@sfroment/pi-obsidian'], 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.deepEqual(storeRegistrySources(store), ['npm:pi-zentui', 'npm:@sfroment/pi-obsidian']);
});

test('mergeStoreRegistry: другие поля реестра сохраняются, дубликаты не плодятся', () => {
  const store = tmpDir();
  writeJson(storeSettingsFile(store), { theme: 'dark', packages: ['npm:pi-zentui'] });
  mergeStoreRegistry(store, ['npm:pi-zentui', 'npm:pi-ssh-remote'], 'ru');
  const value = JSON.parse(readFileSync(storeSettingsFile(store), 'utf8')) as { theme?: string; packages?: string[] };
  assert.equal(value.theme, 'dark');
  assert.deepEqual(value.packages, ['npm:pi-zentui', 'npm:pi-ssh-remote']);
});

test('mergeStoreRegistry: нечитаемый реестр — ошибка, файл не тронут', () => {
  const store = tmpDir();
  writeFileSync(storeSettingsFile(store), '{битый');
  const before = readFileSync(storeSettingsFile(store), 'utf8');
  const r = mergeStoreRegistry(store, ['npm:x'], 'ru');
  assert.equal(r.ok, false);
  assert.equal(readFileSync(storeSettingsFile(store), 'utf8'), before);
});

// Висячая ссылка реестра — единственное состояние `broken`, которое чинится автоматически
// безопасно: цель доказано отсутствует (ENOENT/ENOTDIR), у ссылки нет содержимого. Остальные
// состояния `broken` — не этот класс: отказ в доступе (содержимое не доказано отсутствующим),
// каталог на пути (замена файлом уничтожила бы данные) и симлинк на существующую цель
// (реестр читается — чинить нечего).
test('storeRegistryDanglingLink: true только для симлинка на отсутствующую цель', () => {
  const store = tmpDir();
  assert.equal(storeRegistryDanglingLink(store), false, 'записи о реестре нет вовсе — не висячая');
  writeJson(storeSettingsFile(store), { packages: [] });
  assert.equal(storeRegistryDanglingLink(store), false, 'обычный файл');
  // симлинк на существующий файл: реестр читается (состояние `present`) — чинить нечего
  unlinkSync(storeSettingsFile(store));
  writeJson(join(store, 'real.json'), { packages: [] });
  symlinkSync(join(store, 'real.json'), storeSettingsFile(store), 'file');
  assert.equal(storeRegistryDanglingLink(store), false, 'симлинк на существующий файл');
  // симлинк на каталог: цель есть — ссылка не висячая
  unlinkSync(storeSettingsFile(store));
  mkdirSync(join(store, 'dir'), { recursive: true });
  symlinkSync(join(store, 'dir'), storeSettingsFile(store), 'dir');
  assert.equal(storeRegistryDanglingLink(store), false, 'симлинк на каталог');
  // каталог на пути реестра: замена файлом уничтожила бы данные — автопочинка не грозит
  unlinkSync(storeSettingsFile(store));
  rmSync(join(store, 'dir'), { recursive: true, force: true });
  mkdirSync(storeSettingsFile(store), { recursive: true });
  assert.equal(storeRegistryDanglingLink(store), false, 'каталог на пути');
  rmSync(storeSettingsFile(store), { recursive: true, force: true });
  // висячая ссылка: цель доказано отсутствует — чинится
  symlinkSync(join(store, 'gone.json'), storeSettingsFile(store), 'file');
  assert.equal(storeRegistryDanglingLink(store), true, 'симлинк на отсутствующую цель');
});

// Петля ссылок (ELOOP) — тот же класс dangling, что и висячая ссылка на отсутствующую цель:
// stat по цепи падает, но это НЕ отказ в доступе и НЕ «цели нет» в ENOENT-смысле. Запись по
// петле невозможна (writeFileSync через петлю тоже даёт ELOOP — эмпирика), поэтому установка
// ничего не создаст (installRepairs false), а чинит состояние только R: у ссылки нет
// содержимого, снятие петли ничего не теряет.
test('storeRegistryDanglingLink/storeRegistryBrokenInfo: петля ссылок — dangling, installRepairs false', () => {
  const store = tmpDir();
  // a -> a (самоссылка)
  symlinkSync('settings.json', storeSettingsFile(store), 'file');
  assert.equal(storeRegistryFileState(store), 'broken', 'петля: stat падает, lstat видит ссылку — не absent и не present');
  assert.equal(storeRegistryDanglingLink(store), true, 'петля лечится снятием');
  let info = storeRegistryBrokenInfo(store);
  assert.equal(info.dangling, true, 'R чинит петлю');
  assert.equal(info.unreadable, false, 'ELOOP — не отказ в доступе');
  assert.equal(info.installRepairs, false, 'запись по петле невозможна — установка ничего не создаст');
  // a -> b -> a (двухузловая петля): цепочка не замыкается на самом файле
  unlinkSync(storeSettingsFile(store));
  symlinkSync('loop-b', storeSettingsFile(store), 'file');
  symlinkSync('settings.json', join(store, 'loop-b'), 'file');
  assert.equal(storeRegistryFileState(store), 'broken');
  assert.equal(storeRegistryDanglingLink(store), true);
  info = storeRegistryBrokenInfo(store);
  assert.equal(info.dangling, true);
  assert.equal(info.unreadable, false);
  assert.equal(info.installRepairs, false);
});

test('repairStoreRegistry: петля ссылок — ссылка снята вместе с хвостом, обычный файл с объявлениями из sources', () => {
  const store = tmpDir();
  symlinkSync('loop-b', storeSettingsFile(store), 'file');
  symlinkSync('settings.json', join(store, 'loop-b'), 'file');
  const r = repairStoreRegistry(store, ['npm:pi-zentui', 'npm:pi-zentui@2.0.0'], 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(lstatSync(storeSettingsFile(store)).isSymbolicLink(), false, 'петля снята');
  const value = JSON.parse(readFileSync(storeSettingsFile(store), 'utf8')) as { packages?: string[] };
  assert.deepEqual(value.packages, ['npm:pi-zentui']);
  // хвост двухузловой петли не остаётся в каталоге хранилища: без снятия хвоста loop-b
  // висел бы симлинком на уже восстановленный обычный файл (безвредный мусор)
  assert.equal(existsSync(join(store, 'loop-b')), false, 'хвост петли снят вместе с реестром');
});

test('repairStoreRegistry: самоссылка a→a — файл восстановлен, лишний раз ничего не снято', () => {
  const store = tmpDir();
  writeFileSync(join(store, 'keep.json'), JSON.stringify({ packages: [] }));
  symlinkSync('settings.json', storeSettingsFile(store), 'file');
  const r = repairStoreRegistry(store, ['npm:pi-zentui'], 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(lstatSync(storeSettingsFile(store)).isSymbolicLink(), false, 'петля снята');
  const value = JSON.parse(readFileSync(storeSettingsFile(store), 'utf8')) as { packages?: string[] };
  assert.deepEqual(value.packages, ['npm:pi-zentui']);
  // у a→a хвоста нет: цель петли — сам реестр, снимать нечего
  assert.ok(existsSync(join(store, 'keep.json')), 'чужие файлы каталога хранилища не тронуты');
});

test('repairStoreRegistry: длинная петля a→b→c→a — хвост не снимается (граница: возврат только на сам реестр)', () => {
  const store = tmpDir();
  symlinkSync('loop-b', storeSettingsFile(store), 'file');
  symlinkSync('loop-c', join(store, 'loop-b'), 'file');
  symlinkSync('settings.json', join(store, 'loop-c'), 'file');
  const r = repairStoreRegistry(store, ['npm:pi-zentui'], 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(lstatSync(storeSettingsFile(store)).isSymbolicLink(), false, 'петля снята');
  const value = JSON.parse(readFileSync(storeSettingsFile(store), 'utf8')) as { packages?: string[] };
  assert.deepEqual(value.packages, ['npm:pi-zentui']);
  // граница C2: хвост снимается, только когда его цель указывает ПРЯМО на реестр.
  // У длинной петли хвост (loop-b) указывает на промежуточный узел (loop-c) — возврат
  // на реестр не доказан, не снимаем (мутация «снять любую симлинк-цель» умирает здесь)
  assert.ok(lstatSync(join(store, 'loop-b')).isSymbolicLink(), 'хвост длинной петли не снят');
  assert.ok(lstatSync(join(store, 'loop-c')).isSymbolicLink(), 'цепочка длинной петли не тронута');
});

test('repairStoreRegistry: цель петли в подкаталоге — хвост не снимается (граница: только тот же каталог)', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'sub'), { recursive: true });
  symlinkSync('sub/loop-b', storeSettingsFile(store), 'file');
  symlinkSync('../settings.json', join(store, 'sub', 'loop-b'), 'file');
  const r = repairStoreRegistry(store, ['npm:pi-zentui'], 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(lstatSync(storeSettingsFile(store)).isSymbolicLink(), false, 'петля снята');
  const value = JSON.parse(readFileSync(storeSettingsFile(store), 'utf8')) as { packages?: string[] };
  assert.deepEqual(value.packages, ['npm:pi-zentui']);
  // граница C2: хвост снимается, только когда это симлинк-узел ТОГО ЖЕ каталога, что реестр.
  // Цель в подкаталоге — вне правки: repairStoreRegistry не имеет права дотягиваться
  // до путей за пределами каталога реестра (мутация «убрать dirname-страж» умирает здесь)
  assert.ok(lstatSync(join(store, 'sub', 'loop-b')).isSymbolicLink(), 'хвост в подкаталоге не снят');
});

// Отказ в доступе — не доказательство отсутствия: файл без прав, симлинк на нечитаемую цель
// и недоступный путь хранилища автопочинке не подлежат. Под root права не работают —
// такой прогон там не выполняется.
test('storeRegistryDanglingLink: отказ в доступе — false (доказать нельзя)', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const store = tmpDir();
  // файл без права чтения
  writeJson(storeSettingsFile(store), { packages: [] });
  chmodSync(storeSettingsFile(store), 0o000);
  try {
    assert.equal(storeRegistryDanglingLink(store), false, 'нечитаемый файл');
  } finally {
    chmodSync(storeSettingsFile(store), 0o644);
  }
  // симлинк на нечитаемую цель: stat проходит по ссылке, но содержимое цели не доказано пустым
  unlinkSync(storeSettingsFile(store));
  writeJson(join(store, 'secret.json'), { packages: [] });
  chmodSync(join(store, 'secret.json'), 0o000);
  try {
    symlinkSync(join(store, 'secret.json'), storeSettingsFile(store), 'file');
    assert.equal(storeRegistryDanglingLink(store), false, 'симлинк на нечитаемую цель');
  } finally {
    chmodSync(join(store, 'secret.json'), 0o644);
    unlinkSync(storeSettingsFile(store));
  }
  // нет доступа к пути хранилища: lstat не проходит даже
  symlinkSync(join(store, 'gone.json'), storeSettingsFile(store), 'file');
  chmodSync(store, 0o000);
  try {
    assert.equal(storeRegistryDanglingLink(store), false, 'путь хранилища без доступа');
  } finally {
    chmodSync(store, 0o755);
    unlinkSync(storeSettingsFile(store));
  }
});

test('repairStoreRegistry: висячая ссылка → обычный файл с объявлениями из sources', () => {
  const store = tmpDir();
  symlinkSync(join(store, 'gone', 'settings.json'), storeSettingsFile(store));
  const r = repairStoreRegistry(store, ['npm:pi-zentui', 'npm:pi-zentui@2.0.0', 'git:github.com/a/b'], 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.equal(lstatSync(storeSettingsFile(store)).isSymbolicLink(), false, 'ссылка снята');
  const value = JSON.parse(readFileSync(storeSettingsFile(store), 'utf8')) as { packages?: string[] };
  // дубликаты по идентичности (pkgIdentity) сливаются в один — тот же mergeStoreRegistry, что при первом включении
  assert.deepEqual(value.packages, ['npm:pi-zentui', 'git:github.com/a/b']);
});

test('repairStoreRegistry: перед починкой — снимок манифеста (конвенция хранилища)', () => {
  const store = tmpDir();
  mkdirSync(join(store, 'npm'), { recursive: true });
  writeJson(join(store, 'npm', 'package.json'), { dependencies: {} });
  symlinkSync(join(store, 'gone.json'), storeSettingsFile(store));
  const r = repairStoreRegistry(store, [], 'ru');
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  assert.ok(readdirSync(join(store, 'npm')).some((n) => n.startsWith('package.json.bak-')), 'снимок манифеста на месте');
});

test('repairStoreRegistry: остальные состояния — no-op, файл не тронут', () => {
  const store = tmpDir();
  // обычный файл: содержимое сохраняется как есть (перезапись стёрла бы реестр)
  writeJson(storeSettingsFile(store), { packages: ['npm:old'] });
  const before = readFileSync(storeSettingsFile(store), 'utf8');
  const r1 = repairStoreRegistry(store, ['npm:new'], 'ru');
  assert.equal(r1.ok, true);
  assert.equal(readFileSync(storeSettingsFile(store), 'utf8'), before);
  // симлинк на существующий файл: ссылка и цель целы
  unlinkSync(storeSettingsFile(store));
  writeJson(join(store, 'real.json'), { packages: ['npm:real'] });
  symlinkSync(join(store, 'real.json'), storeSettingsFile(store), 'file');
  const r2 = repairStoreRegistry(store, ['npm:new'], 'ru');
  assert.equal(r2.ok, true);
  assert.equal(lstatSync(storeSettingsFile(store)).isSymbolicLink(), true, 'ссылка цела');
  assert.deepEqual(storeRegistrySources(store), ['npm:real'], 'цель не тронута');
  // каталог на пути: не удалён (rmSync уничтожил бы данные)
  unlinkSync(storeSettingsFile(store));
  mkdirSync(storeSettingsFile(store), { recursive: true });
  const r3 = repairStoreRegistry(store, ['npm:new'], 'ru');
  assert.equal(r3.ok, true);
  assert.ok(existsSync(storeSettingsFile(store)), 'каталог на месте');
});

// Провал снятия ссылки (нет права на запись пути хранилища): ссылка на месте, починка не
// выполнена, ошибка называет причину. Под root права не работают — такой прогон там не
// выполняется.
test('repairStoreRegistry: снять ссылку не удалось — ошибка, ничего не сделано', {
  skip: process.getuid?.() === 0 ? 'chmod под root не работает' : false,
}, () => {
  const store = tmpDir();
  symlinkSync(join(store, 'gone.json'), storeSettingsFile(store));
  chmodSync(store, 0o555);
  try {
    const r = repairStoreRegistry(store, ['npm:x'], 'ru');
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.error, t('ru', 'err.store-registry-unlink'));
    assert.ok(lstatSync(storeSettingsFile(store)).isSymbolicLink(), 'ссылка на месте');
  } finally {
    chmodSync(store, 0o755);
  }
});

// ─── разрешение конфликта источников пакета одним действием ──────────

test('rewritePackages: все объявления идентичности свёрнуты в победителя, прочие — в порядке', () => {
  const got = rewritePackages(
    ['npm:pi-zentui', 'npm:pi-open-tui', 'npm:pi-open-tui@0.4.6', 'npm:@sfroment/pi-obsidian'],
    'npm:pi-open-tui', 'npm:pi-open-tui@0.4.6',
  );
  assert.deepEqual(got, ['npm:pi-zentui', 'npm:pi-open-tui@0.4.6', 'npm:@sfroment/pi-obsidian']);
});

// Пакет другого издателя — другая идентичность pi. Разрешение конфликта одного имени не
// имеет права трогать его объявление: иначе `S` ставит окружениям чужой пакет.
test('rewritePackages: объявление другого пакета (другой scope) не трогается', () => {
  assert.deepEqual(
    rewritePackages(['npm:@wangjq4214/pi-open-tui', 'npm:pi-open-tui'], 'npm:pi-open-tui', 'npm:pi-open-tui@0.4.6'),
    ['npm:@wangjq4214/pi-open-tui', 'npm:pi-open-tui@0.4.6'],
  );
  assert.deepEqual(
    rewritePackages(['npm:pi-open-tui', 'npm:@wangjq4214/pi-open-tui'], 'npm:@wangjq4214/pi-open-tui', 'npm:@wangjq4214/pi-open-tui@0.4.6'),
    ['npm:pi-open-tui', 'npm:@wangjq4214/pi-open-tui@0.4.6'],
  );
});

test('rewritePackages: объявленной идентичности нет — массив не меняется', () => {
  assert.deepEqual(rewritePackages(['npm:pi-zentui'], 'npm:pi-open-tui', 'npm:pi-open-tui'), ['npm:pi-zentui']);
});

// npm и git с одним последним сегментом имени — разные пакеты pi; сворачиваются только
// дубликаты одной идентичности (pin против актуальной версии, ref против HEAD).
test('rewritePackages: дубликаты одной идентичности сворачиваются, git-объявление — нет', () => {
  assert.deepEqual(
    rewritePackages(['git:github.com/x/pi-open-tui@v1', 'npm:pi-open-tui@1.2.3', 'npm:pi-open-tui'],
      'npm:pi-open-tui', 'npm:pi-open-tui'),
    ['git:github.com/x/pi-open-tui@v1', 'npm:pi-open-tui'],
  );
  assert.deepEqual(
    rewritePackages(['git:github.com/x/pi-open-tui@v1', 'git:github.com/x/pi-open-tui'],
      'git:github.com/x/pi-open-tui', 'git:github.com/x/pi-open-tui@v1'),
    ['git:github.com/x/pi-open-tui@v1'],
  );
});

// «нет файлов» у каждого пакета — это одна общая причина, когда пропал сам корень:
// вкладка обязана уметь её различить.
test('storeRootExists: каталог есть, отсутствует и симлинк на каталог', () => {
  const store = mkdtempSync(join(tmpdir(), 'pienv-store-'));
  try {
    assert.equal(storeRootExists(store, 'npm'), false, 'каталога нет');
    mkdirSync(join(store, 'npm'), { recursive: true });
    assert.equal(storeRootExists(store, 'npm'), true);
    const moved = join(store, 'npm-real');
    renameSync(join(store, 'npm'), moved);
    symlinkSync(moved, join(store, 'npm'), 'dir');
    assert.equal(storeRootExists(store, 'npm'), true, 'корень может быть симлинком');
    unlinkSync(join(store, 'npm'));
    assert.equal(storeRootExists(store, 'npm'), false, 'битый симлинк — корня нет');
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
});

test('mergeRootContents: повторные конфликты одной пары не плодят снимки бесконечно', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
  for (const at of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const env = join(root, 'e9');                       // каждое включение приносит каталог заново
    mkdirSync(join(env, 'skills', 'dup'), { recursive: true });
    writeFileSync(join(env, 'skills', 'dup', 'SKILL.md'), `копия ${at}`);
    const r = mergeRootContents(env, store, 'skills', K('e9'), at);
    assert.equal(r.ok, true, r.ok ? '' : r.error);
    assert.deepEqual(r.merged.conflicts, ['dup']);
  }
  const left = readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e9')}-`)).sort((a, b) => a.localeCompare(b));
  assert.deepEqual(left, [4, 5, 6, 7, 8].map((n) => storeRootSnapshotName('skills', K('e9'), n)),
    'хроника конфликта ограничена пятью копиями');
  assert.deepEqual(storeRootConflicts(store, K('e9')), ['skills/dup'], 'живой конфликт по-прежнему виден');
});

// Класс символов в имени снимка — часть идентичности владельца: регулярный литерал `[/@\\s]`
// сворачивал ещё букву `s`, и каталоги `…/asb` с `…/a-b` получали один ключ.
test('storeAgentKey: из basename каталога сворачиваются только `/`, `@` и пробелы', () => {
  assert.match(storeAgentKey('/root/test-env'), /^test-env\.h[0-9a-f]{6}$/, 'буква `s` обязана оставаться');
  assert.equal(storeAgentKey('/root/asb').split('.h')[0], 'asb');
  assert.equal(storeAgentKey('/root/a-b').split('.h')[0], 'a-b');
  assert.equal(storeAgentKey('/root/a b').split('.h')[0], 'a-b', 'пробел ломает один уровень пути');
  assert.equal(storeAgentKey('/root/a@b').split('.h')[0], 'a-b', '`@` — разделитель корзины');
  assert.notEqual(storeAgentKey('/root/asb'), storeAgentKey('/root/a-b'), 'basename разные — ключи разные');
});

test('storeAgentKey: ключ берётся от каталога агента, а не от его имени', () => {
  assert.equal(storeAgentKey('/root/e0'), storeAgentKey('/root/.store/../e0'), 'путь нормализуется');
  assert.match(storeAgentKey('/root/e0'), /^e0\.h[0-9a-f]{6}$/, 'basename + короткий хеш, одним сегментом');
  assert.notEqual(storeAgentKey('/home/u/.pi/agent'), storeAgentKey('/root/agent'),
    'основной агент и окружение с равным basename — разные владельцы');
  assert.notEqual(storeAgentKey('/root/a/dev'), storeAgentKey('/root/b/dev'), 'та же пара внутри корня окружений');
});

test('storeRootConflicts: `asb` и `a-b` — разные владельцы снимков, пунинг одного не трогает другого', () => {
  const store = mkdtempSync(join(tmpdir(), 'pienv-conf-'));
  try {
    mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
    writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
    const snap = join(store, storeRootSnapshotName('skills', K('asb'), 1000), 'dup');
    mkdirSync(snap, { recursive: true });
    writeFileSync(join(snap, 'SKILL.md'), 'копия asb');

    assert.deepEqual(storeRootConflicts(store, K('a-b')), [], 'снимок `asb` не принадлежит `a-b`');
    assert.deepEqual(storeRootConflicts(store, K('asb')), ['skills/dup']);

    pruneRootSnapshots(store, 'skills', K('a-b'), 0);
    assert.ok(existsSync(join(store, storeRootSnapshotName('skills', K('asb'), 1000))),
      'пунинг чужого окружения обязан оставлять копию');
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
});

// Пакетные корни тоже уходят в снимок (`npm.from-…` в run-side), но конфликта артефакта
// у них нет: без охраны такой снимок дал бы `⚠` с бессмысленным `npm/node_modules`.
test('storeRootConflicts: пакетный снимок `npm.from-…` конфликта артефакта не даёт', () => {
  const store = mkdtempSync(join(tmpdir(), 'pienv-conf-'));
  try {
    mkdirSync(join(store, 'npm', 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(store, 'npm', 'node_modules', 'pkg', 'index.js'), 'хранилище');
    const snap = join(store, storeRootSnapshotName('npm', K('e0'), 1000), 'node_modules');
    mkdirSync(snap, { recursive: true });
    writeFileSync(join(snap, 'keep'), '');

    assert.deepEqual(storeRootConflicts(store, K('e0')), []);
    pruneRootSnapshots(store, 'skills', K('e0'), 0);
    assert.ok(existsSync(join(store, storeRootSnapshotName('npm', K('e0'), 1000))),
      'пунинг артефактного корня не трогает пакетный снимок');
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
});

// Пунинг обязан идти при любом слиянии: разрешённая история не имеет права ждать следующего
// конфликта.
test('mergeRootContents: разрешённые снимки уходят и при чистом включении', () => {
  const root = tmpDir();
  const store = join(root, STORE_DIR);
  const snaps = () => readdirSync(store).filter((n) => n.startsWith(`skills.from-${K('e9')}-`))
    .sort((a, b) => a.localeCompare(b));
  for (const name of ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7']) {
    mkdirSync(join(store, 'skills', name), { recursive: true });
    writeFileSync(join(store, 'skills', name, 'SKILL.md'), 'хранилище');
  }
  let at = 0;
  for (const name of ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7']) {
    at += 1;
    const env = join(root, 'e9');
    mkdirSync(join(env, 'skills', name), { recursive: true });
    writeFileSync(join(env, 'skills', name, 'SKILL.md'), `копия ${name}`);
    const r = mergeRootContents(env, store, 'skills', K('e9'), at);
    assert.equal(r.ok, true, r.ok ? '' : r.error);
    assert.deepEqual(r.merged.conflicts, [name]);
  }
  assert.equal(snaps().length, 7, 'копия каждого неразрешённого имени остаётся сверх окна');

  rmSync(join(store, 'skills', 'k1'), { recursive: true, force: true });   // конфликт разрешили руками
  rmSync(join(store, 'skills', 'k2'), { recursive: true, force: true });
  const env = join(root, 'e9');
  mkdirSync(join(env, 'skills', 'free'), { recursive: true });
  writeFileSync(join(env, 'skills', 'free', 'SKILL.md'), 'свободное имя');
  const clean = mergeRootContents(env, store, 'skills', K('e9'), 100);
  assert.equal(clean.ok, true, clean.error);
  assert.deepEqual(clean.merged.conflicts, [], 'слияние без конфликта');

  assert.deepEqual(snaps(), [3, 4, 5, 6, 7].map((n) => storeRootSnapshotName('skills', K('e9'), n)),
    'разрешённые копии за окном убраны без нового конфликта');
  assert.deepEqual(storeRootConflicts(store, K('e9')), ['skills/k3', 'skills/k4', 'skills/k5', 'skills/k6', 'skills/k7']);
});

test('renameStoreRootSnapshots: переименование переносит снимки окружения и только их', () => {
  const store = tmpDir();
  const root = tmpDir();
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
  const snap = (name: string, r: 'skills' | 'npm', at: number) => {
    const dir = join(store, storeRootSnapshotName(r, storeAgentKey(join(root, name)), at), 'dup');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `${name}@${at}`);
  };
  snap('e1', 'skills', 1000); snap('e1', 'npm', 2000); snap('e1-2', 'skills', 3000); snap('e10', 'skills', 4000);
  renameStoreRootSnapshots(store, join(root, 'e1'), join(root, 'prod'));
  const left = readdirSync(store).filter((n) => n.includes('.from-')).sort();
  assert.deepEqual(left, [
    storeRootSnapshotName('npm', storeAgentKey(join(root, 'prod')), 2000),
    storeRootSnapshotName('skills', storeAgentKey(join(root, 'e1-2')), 3000),
    storeRootSnapshotName('skills', storeAgentKey(join(root, 'e10')), 4000),
    storeRootSnapshotName('skills', storeAgentKey(join(root, 'prod')), 1000),
  ].sort(), 'снимки e1 переехали, снимки e1-2 и e10 целы: ' + JSON.stringify(left));
  assert.deepEqual(storeRootConflicts(store, storeAgentKey(join(root, 'prod'))), ['skills/dup'], 'конфликт остался под новым ключом');
  assert.deepEqual(storeRootConflicts(store, storeAgentKey(join(root, 'e1'))), []);
});

test('renameStoreRootSnapshots: занятое имя снимка не стирает хронику другого окружения', () => {
  const store = tmpDir();
  const root = tmpDir();
  const e1 = join(root, 'e1'); const e2 = join(root, 'e2');
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  const mk = (dir: string, text: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'SKILL.md'), text); };
  mk(join(store, storeRootSnapshotName('skills', storeAgentKey(e1), 1000), 'dup'), 'копия e1');
  mk(join(store, storeRootSnapshotName('skills', storeAgentKey(e2), 1000), 'dup'), 'копия e2');
  renameStoreRootSnapshots(store, e1, e2);   // переезд на ключ, где снимок тех же мс занят
  assert.equal(readFileSync(join(store, storeRootSnapshotName('skills', storeAgentKey(e2), 1000), 'dup', 'SKILL.md'), 'utf8'),
    'копия e2', 'хроника e2 не перезаписана');
  assert.ok(existsSync(join(store, storeRootSnapshotName('skills', storeAgentKey(e1), 1000))), 'копия e1 остаётся под старым ключом');
  assert.deepEqual(storeRootConflicts(store, storeAgentKey(e2)), ['skills/dup']);
});

// Ключ владельца — каталог агента, а не basename: основной агент (`PI_CODING_AGENT_DIR`, по
// умолчанию `~/.pi/agent`) и окружение `<root>/agent` имеют равные basename, и имя-ключ делил
// их хронику (ревью `0add12a`: переименование окружения уносило снимки основного агента).
test('storeRootConflicts: основной агент и окружение с равным basename не делят снимки', () => {
  const store = tmpDir();
  const main = '/home/u/.pi/agent'; const env = '/root/agent';
  assert.notEqual(storeAgentKey(main), storeAgentKey(env), 'basename равны — ключи разные');
  mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
  writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
  const snap = join(store, storeRootSnapshotName('skills', storeAgentKey(main), 1000), 'dup');
  mkdirSync(snap, { recursive: true });
  writeFileSync(join(snap, 'SKILL.md'), 'копия основного агента');

  assert.deepEqual(storeRootConflicts(store, storeAgentKey(main)), ['skills/dup'], 'конфликт принадлежит основному агенту');
  assert.deepEqual(storeRootConflicts(store, storeAgentKey(env)), [], 'окружение с тем же basename чужую копию не видит');

  pruneRootSnapshots(store, 'skills', storeAgentKey(env), 0);
  assert.ok(existsSync(snap), 'пунинг чужого агента не трогает его единственную копию');
  renameStoreRootSnapshots(store, env, '/root/agent2');
  assert.ok(existsSync(snap), 'переименование окружения не переносит хронику основного агента');
  assert.deepEqual(storeRootConflicts(store, storeAgentKey(main)), ['skills/dup'], 'и `⚠` основного агента остаётся');
});
