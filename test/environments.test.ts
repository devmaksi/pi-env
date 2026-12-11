import { test } from 'node:test';
import assert from 'node:assert';
import { existsSync, mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  allRootsLinked, conflictSources, foreignSources, hasBrokenRoot, hasUnreadableRoot, linkedArtifactRoots, scan, withMain,
  realEnvNames, packageConflicts, pkgIdentity, storeOrphanNames, storePackageUsage, storeRegistryGaps, type Environment,
} from '../src/environments.js';
import { renameStoreRootSnapshots, rewritePackages, storeAgentKey, storeLinkSummary, storeRootSnapshotName } from '../src/store.js';
import { patchSettings } from '../src/create.js';
import { chmodSync, symlinkSync, unlinkSync } from 'node:fs';

test('scan: отсутствующий корень → null', () => {
  assert.equal(scan('/nonexistent/pi-env-path'), null);
});

test('scan: пустой корень → []', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    assert.deepEqual(scan(dir), []);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: только каталоги, сортировка, пустая детализация', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, 'b'));
    mkdirSync(join(dir, 'a'));
    mkdirSync(join(dir, 'a', 'skills'));
    mkdirSync(join(dir, 'a', 'extensions'));
    writeFileSync(join(dir, 'a', 'settings.json'), '{}');
    writeFileSync(join(dir, 'file.txt'), 'x');
    assert.deepEqual(scan(dir), [
      { name: 'a', path: join(dir, 'a'), details: { hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
      { name: 'b', path: join(dir, 'b'), details: { hasSettings: false, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: детализация — модель, инструменты, скиллы, пакеты', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, 'dev', 'skills', 'sk-a'), { recursive: true });
    mkdirSync(join(dir, 'dev', 'skills', 'sk-b'), { recursive: true });
    mkdirSync(join(dir, 'dev', 'extensions'), { recursive: true });
    writeFileSync(join(dir, 'dev', 'extensions', 'tool1.ts'), 'x');
    writeFileSync(join(dir, 'dev', 'settings.json'),
      JSON.stringify({ defaultProvider: 'p1', defaultModel: 'm1', packages: ['npm:pkg-a'] }));
    assert.deepEqual(scan(dir), [
      {
        name: 'dev',
        path: join(dir, 'dev'),
        details: { hasSettings: true, model: 'p1/m1', tools: ['tool1.ts'], skills: ['sk-a', 'sk-b'], packages: ['npm:pkg-a'], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null },
      },
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: битый settings.json — hasSettings true, прочее пусто, settingsError с текстом', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, 'dev'));
    writeFileSync(join(dir, 'dev', 'settings.json'), '{битый json');
    const [env] = scan(dir)!;
    assert.equal(env.details.hasSettings, true);
    assert.equal(env.details.model, null);
    assert.deepEqual(env.details.packages, []);
    assert.ok(typeof env.details.settingsError === 'string' && env.details.settingsError !== '');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: mcp.json окружения — имена в details.mcp', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, 'dev'));
    writeFileSync(join(dir, 'dev', 'mcp.json'),
      JSON.stringify({ mcpServers: { browsermcp: { command: 'npx' } } }));
    assert.deepEqual(scan(dir), [
      { name: 'dev', path: join(dir, 'dev'), details: { hasSettings: false, model: null, tools: [], skills: [], packages: [], mcp: ['browsermcp'], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: битый mcp.json — mcpError с текстом, список пуст', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, 'dev'));
    writeFileSync(join(dir, 'dev', 'mcp.json'), '{не json');
    const [env] = scan(dir)!;
    assert.deepEqual(env.details.mcp, []);
    assert.deepEqual(env.details.mcpSkipped, []);
    assert.ok(typeof env.details.mcpError === 'string' && env.details.mcpError !== '');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: битая запись mcp.json — имя в mcpSkipped, остальные читаются', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, 'dev'));
    writeFileSync(join(dir, 'dev', 'mcp.json'),
      JSON.stringify({ mcpServers: { browsermcp: { command: 'npx' }, broken: 'строка' } }));
    const [env] = scan(dir)!;
    assert.deepEqual(env.details.mcp, ['browsermcp']);
    assert.deepEqual(env.details.mcpSkipped, ['broken']);
    assert.equal(env.details.mcpError, null);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: .trash не показывается как окружение', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, '.trash', 'e1@1000'), { recursive: true });
    assert.deepEqual(scan(dir), []);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('scan: каталоги с точкой в начале пропускаются, обычные — нет', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    mkdirSync(join(dir, '.hidden'));
    writeFileSync(join(dir, '.pi-env.json'), '{}');
    mkdirSync(join(dir, 'ok'));
    assert.deepEqual(scan(dir)!.map((e) => e.name), ['ok']);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

const dirs: string[] = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'pienv-'));
  dirs.push(d);
  return d;
}

/** Корень с одним окружением-каталогом `<root>/<name>`. */
function tmpFixtureWithEnv(name: string): string {
  const d = tmpDir();
  mkdirSync(join(d, name));
  return d;
}

/** Отдельный каталог main-агента с settings.json. */
function tmpAgentDir(settings: unknown): string {
  const d = tmpDir();
  writeFileSync(join(d, 'settings.json'), JSON.stringify(settings));
  return d;
}

test('withMain: агентский каталог внутри корня — пометка на существующей строке', () => {
  const root = tmpFixtureWithEnv('dev');
  const out = withMain(scan(root)!, join(root, 'dev'));
  assert.deepEqual(out.map((e) => [e.name, e.main === true]), [['dev', true]]);
});

test('withMain: каталог вне корня — первой строкой, name = basename, main: true', () => {
  const root = tmpFixtureWithEnv('dev');
  const agent = tmpAgentDir({ defaultProvider: 'p', defaultModel: 'm' });
  const out = withMain(scan(root)!, agent);
  assert.deepEqual(out.map((e) => e.name), [basename(agent), 'dev']);
  assert.equal(out[0].main, true);
  assert.equal(out[0].details.model, 'p/m');
});

test('withMain: битый settings.json агентского каталога → settingsError в деталях', () => {
  const root = tmpFixtureWithEnv('dev');
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), '{ битый');
  const out = withMain(scan(root)!, agent);
  assert.equal(out[0].main, true);
  assert.notEqual(out[0].details.settingsError, null);
});

test('withMain: несуществующий агентский каталог → запись есть, details пустые', () => {
  const root = tmpFixtureWithEnv('dev');
  const out = withMain(scan(root)!, join(tmpDir(), 'gone'));
  assert.equal(out.length, 2);
  assert.equal(out[0].main, true);
  assert.equal(out[0].details.hasSettings, false);
  assert.deepEqual(out[0].details.tools, []);
});

test('scan: у обычных окружений main не проставлен', () => {
  assert.equal(scan(tmpFixtureWithEnv('dev'))![0].main, undefined);
});

test('realEnvNames: основная запись исключена', () => {
  const root = tmpFixtureWithEnv('dev');
  assert.deepEqual(realEnvNames(withMain(scan(root)!, join(root, 'dev'))), []);
});

test("scan с каталогом хранилища: linked / broken / off", () => {
  const root = tmpFixtureWithEnv('dev');
  const storeDir = join(root, '.store');
  const storeFile = join(storeDir, 'models', 'models.json');
  mkdirSync(join(storeFile, '..'), { recursive: true });
  writeFileSync(storeFile, '{"providers":{}}');
  symlinkSync(storeFile, join(root, 'dev', 'models.json'));
  assert.equal(scan(root, storeDir)![0].details.modelsLink, 'linked');
  rmSync(storeFile);
  assert.equal(scan(root, storeDir)![0].details.modelsLink, 'broken');
  assert.equal(scan(root)![0].details.modelsLink, 'off', 'без хранилища — своего файла достаточно');
});

test("withMain: основная запись получает modelsLink из файла хранилища", () => {
  const root = tmpFixtureWithEnv('dev');
  const storeDir = join(root, '.store');
  const storeFile = join(storeDir, 'models', 'models.json');
  mkdirSync(join(storeFile, '..'), { recursive: true });
  writeFileSync(storeFile, '{"providers":{}}');
  const agent = join(tmpDir(), 'agent');   // вне <root> — синтетическая запись
  mkdirSync(agent, { recursive: true });
  symlinkSync(storeFile, join(agent, 'models.json'));
  const out = withMain(scan(root)!, agent, storeDir);
  assert.equal(out[0].main, true);
  assert.equal(out[0].details.modelsLink, 'linked');
});

// --- Подрез 2a: связь пакетных корней, конфликты источников, отсутствующие пакеты ---

// Идентичность повторяет pi (getPackageIdentity): scope — часть имени, версия и ref
// отброшены. Иначе pi-env видел бы один пакет там, где у pi два разных пакета.
test('pkgIdentity: идентичность пакета как у pi', () => {
  assert.equal(pkgIdentity('npm:pi-open-tui'), 'npm:pi-open-tui');
  assert.equal(pkgIdentity('npm:@wangjq4214/pi-open-tui'), 'npm:@wangjq4214/pi-open-tui');
  assert.equal(pkgIdentity('npm:@sfroment/pi-obsidian@1.2.3'), 'npm:@sfroment/pi-obsidian');
  assert.equal(pkgIdentity('npm:pi-zentui@^2.0'), 'npm:pi-zentui');
  assert.equal(pkgIdentity('git:github.com/obra/superpowers'), 'git:github.com/obra/superpowers');
  assert.equal(pkgIdentity('git:github.com/obra/superpowers@v1'), 'git:github.com/obra/superpowers');
  assert.equal(pkgIdentity('git:https://github.com/obra/superpowers.git'), 'git:github.com/obra/superpowers');
  assert.equal(pkgIdentity('git:ssh://git@github.com/obra/superpowers'), 'git:github.com/obra/superpowers');
  assert.equal(pkgIdentity('git:git@github.com:obra/superpowers.git'), 'git:github.com/obra/superpowers');
  assert.equal(pkgIdentity('./tools/pi-local'), 'path:./tools/pi-local');
  assert.notEqual(pkgIdentity('git:github.com/a/pi-x'), pkgIdentity('git:gitlab.com/a/pi-x'));
});

test('storePackageUsage: запись реестра без версии и объявление с версией — один пакет', () => {
  const root = mkEnvRoot([['dev-supo', ['npm:@sfroment/pi-obsidian@1.2.3']]]);
  try {
    assert.deepEqual(storePackageUsage(scan(root)!, 'npm:@sfroment/pi-obsidian'), ['dev-supo']);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('packageConflicts: один пакет (идентичность pi) — разные объявления видны', () => {
  const root = mkEnvRoot([
    ['dev-supo', ['npm:pi-open-tui']],
    ['dev-vtb', ['npm:pi-open-tui@0.4.6']],
    ['search', ['npm:pi-open-tui']],
  ]);
  try {
    assert.deepEqual(packageConflicts(scan(root)!), [{
      name: 'npm:pi-open-tui',
      declarations: [
        { env: 'dev-supo', source: 'npm:pi-open-tui' },
        { env: 'dev-vtb', source: 'npm:pi-open-tui@0.4.6' },
        { env: 'search', source: 'npm:pi-open-tui' },
      ],
    }]);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// Пакеты разных издателей у pi лежат в разных npm/node_modules (<имя> и @scope/<имя>):
// это два установленных пакета, а не конфликт источников одного имени.
test('packageConflicts: scoped- и unscoped-объявление одного имени — разные пакеты', () => {
  const root = mkEnvRoot([
    ['dev-supo', ['npm:pi-open-tui']],
    ['dev-vtb', ['npm:@wangjq4214/pi-open-tui']],
    ['dev-java', ['npm:pi-open-tui']],
  ]);
  try {
    assert.deepEqual(packageConflicts(scan(root)!), []);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// Настоящий конфликт одного пакета: pin против актуальной версии, ref против HEAD.
// Репозиторий на другом хосте — другой пакет pi (другой каталог в git/).
test('packageConflicts: pin-версия и ref того же пакета — конфликт, другой хост — нет', () => {
  const root = mkEnvRoot([
    ['dev-supo', ['npm:pi-zentui']],
    ['admin', ['npm:pi-zentui@2.0.3']],
    ['a', ['git:github.com/obra/superpowers']],
    ['b', ['git:github.com/obra/superpowers@v1']],
    ['c', ['git:gitlab.com/obra/superpowers']],
  ]);
  try {
    assert.deepEqual(packageConflicts(scan(root)!).map((c) => c.name),
      ['git:github.com/obra/superpowers', 'npm:pi-zentui']);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// Маркер «это разные пакеты»: группа конфликта склеивается строго по идентичности pi,
// поэтому на реальных данных чужих объявлений в ней нет (иначе `S` удалял бы из `<store>`
// пакет другого издателя).
test('foreignSources: группировка по идентичности не пускает в группу чужие пакеты', () => {
  assert.deepEqual(foreignSources('npm:pi-open-tui', ['npm:pi-open-tui', 'npm:pi-open-tui@0.4.6']), []);
  assert.deepEqual(foreignSources('git:github.com/obra/superpowers',
    ['git:github.com/obra/superpowers', 'git:github.com/obra/superpowers@v1']), []);
  // короткое имя общее, пакет — другой: именно этот случай обязан быть помечен
  assert.deepEqual(foreignSources('npm:pi-open-tui', ['npm:pi-open-tui', 'npm:@wangjq4214/pi-open-tui']),
    ['npm:@wangjq4214/pi-open-tui']);
  assert.deepEqual(foreignSources('npm:pi-open-tui', ['git:github.com/x/pi-open-tui']),
    ['git:github.com/x/pi-open-tui']);
});

test('packageConflicts: группа конфликта не содержит чужих пакетов (foreignSources пуст)', () => {
  const root = mkEnvRoot([
    ['dev-supo', ['npm:pi-open-tui']],
    ['dev-vtb', ['npm:pi-open-tui@0.4.6']],
    ['other', ['npm:@wangjq4214/pi-open-tui']],
  ]);
  try {
    const conflicts = packageConflicts(scan(root)!);
    assert.equal(conflicts.length, 1);
    assert.deepEqual(foreignSources(conflicts[0]!.name, conflicts[0]!.declarations.map((d) => d.source)), []);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('packageConflicts: одинаковые объявления одного имени — конфликта нет', () => {
  const root = mkEnvRoot([['a', ['npm:pi-zentui']], ['b', ['npm:pi-zentui']]]);
  try {
    assert.deepEqual(packageConflicts(scan(root)!), []);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('scan: rootLinks по всем семи корням и missingPackages против реестра', () => {
  const root = mkEnvRoot([['dev', ['npm:pi-zentui', 'npm:absent-pkg']]]);
  try {
    const store = join(root, '.store');
    mkdirSync(join(store, 'npm'), { recursive: true });
    mkdirSync(join(store, 'themes'), { recursive: true });
    writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
    symlinkSync(join(store, 'npm'), join(root, 'dev', 'npm'), 'dir');
    symlinkSync(join(store, 'themes'), join(root, 'dev', 'themes'), 'dir');   // корень артефактов
    const env = scan(root, store)!.find((e) => e.name === 'dev')!;
    assert.deepEqual(env.details.rootLinks, {
      npm: 'linked', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'linked', agents: 'off',
    });
    assert.deepEqual(linkedArtifactRoots(env.details), ['themes']);
    // частичная связь (линкуется не всё) — НЕ «связано»: иначе диалог «Хранилища» её выключал бы
    assert.equal(allRootsLinked(env.details), false);
    for (const r of ['git', 'extensions', 'skills', 'prompts', 'agents'] as const) {
      mkdirSync(join(store, r), { recursive: true });
      symlinkSync(join(store, r), join(root, 'dev', r), 'dir');
    }
    assert.equal(allRootsLinked(scan(root, store)!.find((e) => e.name === 'dev')!.details), true);
    assert.equal(hasBrokenRoot(env.details), false);
    assert.deepEqual(env.details.missingPackages, ['npm:absent-pkg']);
    // без хранилища — rootLinks все off и missingPackages пустые
    const plain = scan(root)!.find((e) => e.name === 'dev')!;
    assert.deepEqual(plain.details.rootLinks, {
      npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off',
    });
    assert.deepEqual(plain.details.missingPackages, []);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// «Нет в реестре» доказывается только читаемым реестром: файл существует, но не читается
// (EACCES/EPERM) — список объявлений пуст не потому, что реестра нет, а потому, что его не
// прочесть, и каждый пакет окружения выглядел бы пропавшим (⚠) ложно. Под root права не
// работают — такой прогон там не выполняется.
test('scan: нечитаемый реестр не объявляет пакеты окружения пропавшими', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const root = mkEnvRoot([['dev', ['npm:pi-zentui']]]);
  try {
    const store = join(root, '.store');
    mkdirSync(join(store, 'npm'), { recursive: true });
    writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
    symlinkSync(join(store, 'npm'), join(root, 'dev', 'npm'), 'dir');
    const settings = join(store, 'settings.json');
    chmodSync(settings, 0o000);
    try {
      const env = scan(root, store)!.find((e) => e.name === 'dev')!;
      assert.deepEqual(env.details.missingPackages, [], 'unreadable-реестр не доказывает отсутствие');
    } finally {
      chmodSync(settings, 0o644);
    }
    // читаемый пустой реестр — утверждение работает как прежде: это настоящий разрыв, его лечит `S`
    assert.deepEqual(scan(root, store)!.find((e) => e.name === 'dev')!.details.missingPackages, ['npm:pi-zentui']);
    // Ревью-находка: реестр — симлинк на нечитаемый файл-цель. Содержимое не доказано пустым:
    // таргет объявляет ДРУГОЙ пакет — читаемый реестр дал бы настоящий разрыв, нечитаемый не должен
    unlinkSync(settings);
    mkdirSync(join(store, 'sub'), { recursive: true });
    const target = join(store, 'sub', 'settings.json');
    writeFileSync(target, JSON.stringify({ packages: ['npm:other'] }));
    symlinkSync(target, settings, 'file');
    try {
      chmodSync(target, 0o000);
      assert.deepEqual(scan(root, store)!.find((e) => e.name === 'dev')!.details.missingPackages, [],
        'ссылка на нечитаемый таргет не доказывает отсутствие');
    } finally {
      chmodSync(target, 0o644);
    }
    // контроль фикстуры: читаемый таргет с другим пакетом — разрыв настоящий
    assert.deepEqual(scan(root, store)!.find((e) => e.name === 'dev')!.details.missingPackages, ['npm:pi-zentui']);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// Битое содержимое реестра тоже не доказывает отсутствие: разбор не состоялся — пустой
// список объявлений не потому, что в реестре их нет, а потому что реестр не разобрать, и
// пакеты окружения выглядели бы пропавшими (⚠) ложно. Терпимый парсер (trailing commas —
// политика терпимости читателя pi-env; сам pi строг, эмпирически pi 1.8.0) «битым» такой
// файл не считает: два слоя читают реестр одинаково.
test('scan: битый реестр не объявляет пакеты окружения пропавшими', () => {
  const root = mkEnvRoot([['dev', ['npm:pi-zentui']]]);
  try {
    const store = join(root, '.store');
    mkdirSync(join(store, 'npm'), { recursive: true });
    const settings = join(store, 'settings.json');
    symlinkSync(join(store, 'npm'), join(root, 'dev', 'npm'), 'dir');
    writeFileSync(settings, '{ не json');
    const env = scan(root, store)!.find((e) => e.name === 'dev')!;
    assert.deepEqual(env.details.missingPackages, [], 'битый реестр не доказывает отсутствие');
    // trailing commas — терпимый парсер: ни ложных «пропавших», ни «битого» файла
    writeFileSync(settings, '{"packages": ["npm:pi-zentui",]}');
    assert.deepEqual(scan(root, store)!.find((e) => e.name === 'dev')!.details.missingPackages, []);
    // контроль фикстуры: читаемый реестр с другим пакетом — пропуск настоящий
    writeFileSync(settings, JSON.stringify({ packages: ['npm:other'] }));
    assert.deepEqual(scan(root, store)!.find((e) => e.name === 'dev')!.details.missingPackages, ['npm:pi-zentui']);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// Связь цела, но путь хранилища не читается (chmod 000): снимок обязан различать это и
// «связь оборвана» — от этого зависит, пошлёт ли UI пользователя к `R` (права он не чинит).
// Под root права не работают — такой прогон там не выполняется.
test('hasUnreadableRoot: связь цела, путь хранилища не читается', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const root = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    const store = join(root, '.store');
    mkdirSync(join(root, 'dev'), { recursive: true });
    writeFileSync(join(root, 'dev', 'settings.json'), JSON.stringify({}));
    for (const r of ['npm', 'git'] as const) {
      mkdirSync(join(store, r), { recursive: true });
      symlinkSync(join(store, r), join(root, 'dev', r), 'dir');
    }
    const linked = scan(root, store)!.find((e) => e.name === 'dev')!;
    assert.equal(hasUnreadableRoot(linked.details), false);
    assert.equal(hasBrokenRoot(linked.details), false);
    chmodSync(store, 0o000);
    const unreadable = scan(root, store)!.find((e) => e.name === 'dev')!;
    assert.equal(unreadable.details.rootLinks.npm, 'unreadable');
    assert.equal(hasUnreadableRoot(unreadable.details), true);
    assert.equal(hasBrokenRoot(unreadable.details), false, 'связь не оборвана — R тут не при чём');
  } finally {
    try { chmodSync(join(root, '.store'), 0o755); } catch { /* уже нет прав — чистка не обязательна */ }
    rmSync(root, { recursive: true, force: true });
  }
});

function mkEnvRoot(pkgs: Array<[string, string[]]>): string {
  const root = mkdtempSync(join(tmpdir(), 'pienv-'));
  for (const [name, sources] of pkgs) {
    mkdirSync(join(root, name), { recursive: true });
    writeFileSync(join(root, name, 'settings.json'), JSON.stringify({ packages: sources }));
  }
  return root;
}

test('storePackageUsage: имена окружений, объявивших пакет по имени node_modules', () => {
  const root = mkEnvRoot([
    ['dev-supo', ['npm:pi-zentui', 'npm:@sfroment/pi-obsidian']],
    ['admin', ['npm:pi-zentui@2.0.3']],
    ['test-ai', []],
  ]);
  try {
    assert.deepEqual(storePackageUsage(scan(root)!, 'npm:pi-zentui'), ['admin', 'dev-supo']);
    assert.deepEqual(storePackageUsage(scan(root)!, 'npm:pi-ssh-remote'), []);
    assert.deepEqual(storePackageUsage(scan(root)!, 'npm:@sfroment/pi-obsidian'), ['dev-supo']);
    // то же последнее имя у другого издателя — другой пакет, счётчик его считать не должен
    assert.deepEqual(storePackageUsage(scan(root)!, 'npm:pi-obsidian'), []);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// Осиротевший пакет: реестр хранилища его помнит, а объявлений не осталось ни у кого
// (окружение уехало в корзину или с него сняли отметку) — его надо убрать из реестра.
test('storeOrphanNames: имена реестра без объявлений во всех окружениях', () => {
  const root = mkEnvRoot([['dev-supo', ['npm:pi-zentui']], ['test-ai', []]]);
  try {
    const envs = scan(root)!;
    assert.deepEqual(
      storeOrphanNames(envs, ['npm:pi-zentui', 'npm:pi-ssh-remote', 'npm:pi-old-ext']),
      ['npm:pi-old-ext', 'npm:pi-ssh-remote'],
    );
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('storeOrphanNames: запись реестра с версией — не сирота при объявлении с версией', () => {
  const root = mkEnvRoot([['dev-supo', ['npm:@sfroment/pi-obsidian@1.2.3']]]);
  try {
    assert.deepEqual(storeOrphanNames(scan(root)!, ['npm:@sfroment/pi-obsidian', 'npm:@sfroment/pi-gone']), ['npm:@sfroment/pi-gone']);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('storeOrphanNames: основной агент тоже пользователь пакета', () => {
  const root = mkEnvRoot([['test-ai', []]]);
  const agent = mkdtempSync(join(tmpdir(), 'pienv-agent-'));
  try {
    mkdirSync(join(agent, 'x'), { recursive: true });
    writeFileSync(join(agent, 'x', 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
    const envs = withMain(scan(root)!, join(agent, 'x'));
    assert.deepEqual(storeOrphanNames(envs, ['npm:pi-zentui', 'npm:pi-ssh-remote']), ['npm:pi-ssh-remote']);
  } finally {
    rmSync(root, { recursive: true });
    rmSync(agent, { recursive: true });
  }
});

// Суб-экран выбора победителя показывает уникальные источники: 4 объявления — 2 варианта,
// иначе окружения с одним источником плодили бы одинаковые строки.
test('conflictSources: объявления группы сжаты до уникальных источников с окружениями', () => {
  const root = mkEnvRoot([
    ['dev-java', ['npm:pi-open-tui']],
    ['dev-supo', ['npm:pi-open-tui']],
    ['search', ['npm:pi-open-tui']],
    ['dev-vtb', ['npm:pi-open-tui@0.4.6']],
  ]);
  try {
    const [conf] = packageConflicts(scan(root)!);
    assert.deepEqual(conflictSources(conf), [
      { source: 'npm:pi-open-tui', envs: ['dev-java', 'dev-supo', 'search'] },
      { source: 'npm:pi-open-tui@0.4.6', envs: ['dev-vtb'] },
    ]);
  } finally {
    rmSync(root, { recursive: true });
  }
});

// Критерий «после разрешения packageConflicts пуст»: правка объявлений и перечитка снимка.
test('разрешение конфликта: переписка объявлений убирает конфликт из перечитанного снимка', () => {
  const root = mkEnvRoot([
    ['dev-java', ['npm:pi-open-tui', 'npm:pi-zentui']],
    ['dev-vtb', ['npm:pi-open-tui@0.4.6', 'npm:@wangjq4214/pi-open-tui']],
  ]);
  try {
    assert.equal(packageConflicts(scan(root)!).length, 1);
    const winner = 'npm:pi-open-tui';
    for (const e of scan(root)!) patchSettings(e.path, { packages: rewritePackages(e.details.packages, 'npm:pi-open-tui', winner) });
    const after = scan(root)!;
    assert.deepEqual(packageConflicts(after), []);
    assert.deepEqual(after.find((e) => e.name === 'dev-java')!.details.packages, ['npm:pi-open-tui', 'npm:pi-zentui']);
    // пакет другого издателя к группе не относится и остаётся как был
    assert.deepEqual(after.find((e) => e.name === 'dev-vtb')!.details.packages, ['npm:pi-open-tui', 'npm:@wangjq4214/pi-open-tui']);
  } finally {
    rmSync(root, { recursive: true });
  }
});


// ─── разрыв реестра хранилища: пакет объявлен окружениями, но не установлен в <store> ───

const detG = (over: Partial<Environment['details']> = {}): Environment['details'] => ({
  hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [],
  settingsError: null, mcpError: null, mcpSkipped: [],
  modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null, ...over,
});
// Пакетные корни окружения смотрят в хранилище — его объявления обязан содержать реестр.
const shared = (name: string, packages: string[]): Environment =>
  ({ name, path: '/root/' + name, details: detG({ packages, rootLinks: { npm: 'linked', git: 'linked', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' } }) });
// Свои npm/git: в общий реестр такой пакет не просится.
const own = (name: string, packages: string[]): Environment =>
  ({ name, path: '/root/' + name, details: detG({ packages }) });

test('storeRegistryGaps: реестр стоит на другом источнике — разрыв с обоими объявлениями', () => {
  const envs = [shared('dev-supo', ['npm:pi-open-tui']), shared('dev-vtb', ['npm:pi-open-tui'])];
  assert.deepEqual(storeRegistryGaps(envs, ['npm:pi-open-tui@0.4.6']), [
    { identity: 'npm:pi-open-tui', declared: 'npm:pi-open-tui', registered: ['npm:pi-open-tui@0.4.6'] },
  ]);
});

test('storeRegistryGaps: объявление совпало с реестром — разрыва нет', () => {
  assert.deepEqual(storeRegistryGaps([shared('dev-supo', ['npm:pi-zentui'])], ['npm:pi-zentui']), []);
});

test('storeRegistryGaps: пакета нет в реестре вовсе — registered пусто', () => {
  assert.deepEqual(storeRegistryGaps([shared('e0', ['npm:pi-new'])], ['npm:pi-other']), [
    { identity: 'npm:pi-new', declared: 'npm:pi-new', registered: [] },
  ]);
});

// Разные объявления одного пакета — это конфликт: его лечит выбор победителя человеком,
// а не автоматический выбор одного из них экраном приведения.
test('storeRegistryGaps: разные объявления одного пакета — не разрыв (это конфликт)', () => {
  const envs = [shared('a', ['npm:pi-open-tui']), shared('b', ['npm:pi-open-tui@0.4.6'])];
  assert.deepEqual(storeRegistryGaps(envs, ['npm:pi-open-tui@0.4.6']), []);
});

test('storeRegistryGaps: окружение вне хранилища не даёт разрыва', () => {
  assert.deepEqual(storeRegistryGaps([own('e0', ['npm:pi-own'])], ['npm:pi-store-pkg']), []);
});

// Scope — часть идентичности пакета (как у pi): реестр с `npm:pi-open-tui` не покрывает
// `npm:@wangjq4214/pi-open-tui`, поэтому разрыв считается по пакету, а не по короткому имени.
test('storeRegistryGaps: scoped- и unscoped-объявление — разные пакеты', () => {
  assert.deepEqual(storeRegistryGaps([shared('a', ['npm:@wangjq4214/pi-open-tui'])], ['npm:pi-open-tui']), [
    { identity: 'npm:@wangjq4214/pi-open-tui', declared: 'npm:@wangjq4214/pi-open-tui', registered: [] },
  ]);
});

test('scan: конфликт артефакта помечен, пока имя занято; разрешённый конфликт ⚠ не даёт', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    const store = join(dir, '.store');
    const env = join(dir, 'e1');
    mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
    writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
    mkdirSync(join(store, storeRootSnapshotName('skills', storeAgentKey(env), 1000), 'dup'), { recursive: true });
    mkdirSync(env, { recursive: true });
    symlinkSync(join(store, 'skills'), join(env, 'skills'));
    const of = () => scan(dir, store)?.find((e) => e.name === 'e1')?.details.artifactConflicts;
    assert.deepEqual(of(), ['skills/dup'], 'копия в снимке, имя занято чужим файлом');
    rmSync(join(store, 'skills', 'dup'), { recursive: true, force: true });   // конфликт разрешили
    assert.deepEqual(of(), [], 'снимок остался, но метки нет: имя свободно');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Подсказка конфликта артефактов показывает путь хранилища (где снимок с копией): его нет
// в кадре иначе, как из details — скан обязан донести свой storeDir до детализации.
test('scan: details.storeDir — каталог хранилища, null когда хранилище не передано', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    const store = join(dir, '.store');
    mkdirSync(join(dir, 'e1'), { recursive: true });
    mkdirSync(store, { recursive: true });
    assert.equal(scan(dir)?.find((e) => e.name === 'e1')?.details.storeDir, null);
    assert.equal(scan(dir, store)?.find((e) => e.name === 'e1')?.details.storeDir, store);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Равный basename каталога: основной агент (`PI_CODING_AGENT_DIR`, по умолчанию `~/.pi/agent`)
// и окружение `<root>/agent`. Пока владельцем снимка было имя, они делили и `⚠`, и пунинг.
test('scan: основной агент и окружение с равным basename имеют разные снимки и разные ⚠', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    const store = join(dir, '.store');
    const agentDir = join(dir, 'home/.pi/agent');            // basename «agent»
    const env = join(dir, 'agent');                          // то же basename
    mkdirSync(agentDir, { recursive: true });
    // Оба агента СВЯЗАНЫ с хранилищем: `⚠` конфликта показывается только пока корень связан
    // (нахождение корня своей копией — это `off`, там метки нет, и это отдельный тест).
    symlinkSync(join(store, 'skills'), join(agentDir, 'skills'));
    mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
    writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
    const snap = join(store, storeRootSnapshotName('skills', storeAgentKey(agentDir), 1000), 'dup');
    mkdirSync(snap, { recursive: true });
    writeFileSync(join(snap, 'SKILL.md'), 'копия основного агента');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'settings.json'), '{}');
    symlinkSync(join(store, 'skills'), join(env, 'skills'));

    const mark = (who: 'main' | 'agent') => (withMain(scan(dir, store) ?? [], agentDir, store)
      .find((e) => (e.main ? 'main' : e.name) === who))?.details.artifactConflicts ?? [];
    assert.deepEqual(mark('main'), ['skills/dup'], 'метка у владельца копии');
    assert.deepEqual(mark('agent'), [], 'окружение с равным basename чужой снимок не видит');

    renameStoreRootSnapshots(store, env, join(dir, 'agent2'));   // переименовали ОКРУЖЕНИЕ
    assert.ok(existsSync(snap), 'хроника основного агента не уехала под ключ окружения');
    assert.deepEqual(mark('main'), ['skills/dup'], 'и `⚠` основного агента осталась');
    assert.deepEqual(mark('agent'), [], 'переименование окружения чужих меток не плодит');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Находка 9 ревью `a1425a5`: метка конфликта привязана к состоянию связи корня. Снимок
// остаётся на диске (это история прошлой связи, а не потеря), но пока окружение живёт своими
// `skills/`, занятый имена общего каталога его не касаются — `⚠` и строки проблемы нет.
test('scan: `⚠` конфликта нет при выключенном хранилище и появляется при связке корня', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    const store = join(dir, '.store');
    const env = join(dir, 'e1');
    mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
    writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
    mkdirSync(join(store, storeRootSnapshotName('skills', storeAgentKey(env), 1000), 'dup'), { recursive: true });
    mkdirSync(env);
    writeFileSync(join(env, 'settings.json'), '{}');
    mkdirSync(join(env, 'skills'));                       // своя копия: корень в состоянии `off`

    const details = () => scan(dir, store)!.find((e) => e.name === 'e1')!.details;
    assert.equal(details().rootLinks.skills, 'off');
    assert.deepEqual(details().artifactConflicts, [], 'хранилище выключено — метки нет');

    rmSync(join(env, 'skills'), { recursive: true, force: true });
    symlinkSync(join(store, 'skills'), join(env, 'skills'));
    assert.equal(details().rootLinks.skills, 'linked');
    assert.deepEqual(details().artifactConflicts, ['skills/dup'], 'тот же снимок, корень связан — метка есть');

    unlinkSync(join(env, 'skills'));
    symlinkSync(join(dir, 'gone-skills'), join(env, 'skills'));   // оборванный симлинк: связь есть, но битая
    assert.equal(details().rootLinks.skills, 'broken');
    assert.deepEqual(details().artifactConflicts, ['skills/dup'], 'битую связь чинит `R`, а не выключение: метка остаётся');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Смешанное частичное состояние связи (один корень связан, другой живёт своей копией) — ровно то,
// что даёт `storeLinkSummary` со значением `partial` (он же его и закрепляет, находка 3 ревью
// `46daabe`: комментарий обещал `partial`, а агрегат в тесте не проверялся). Фикстура обязана быть
// смешанной НАСТОЯЩЕВРЕМЕННО:
// прошлая версия теста под этим именем крутила один-единственный корень `themes`, поэтому фильтр
// `storeRootConflicts` по живым корням здесь не проверялся бы вовсе (находка 3 ревью `7d2dadc`).
test('scan: `⚠` не зависит от других корней: выключенные `themes` не гасят метку связанного `skills`', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    const store = join(dir, '.store');
    const env = join(dir, 'e1');
    const key = storeAgentKey(env);
    // общий каталог: в обоих корнях занято имя `dup`, своё окружение ни одно имя не довезло —
    // значит и снимок конфликта есть по КАЖДОМУ корню
    mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
    writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
    mkdirSync(join(store, 'themes'), { recursive: true });
    writeFileSync(join(store, 'themes', 'dup.json'), '{}');
    mkdirSync(join(store, storeRootSnapshotName('skills', key, 1000), 'dup'), { recursive: true });
    const themesSnap = join(store, storeRootSnapshotName('themes', key, 1000));
    mkdirSync(themesSnap, { recursive: true });
    writeFileSync(join(themesSnap, 'dup.json'), '{"name":"свой"}');   // содержимое ОТЛИЧАЕТСЯ: идентичная копия конфликтом не считается
    mkdirSync(env);
    writeFileSync(join(env, 'settings.json'), '{}');
    symlinkSync(join(store, 'skills'), join(env, 'skills'));   // связан
    mkdirSync(join(env, 'themes'));                             // выключен: своя копия

    const details = () => scan(dir, store)!.find((e) => e.name === 'e1')!.details;
    assert.equal(details().rootLinks.skills, 'linked');
    assert.equal(details().rootLinks.themes, 'off');
    // Агрегат — то, что читает строка «Хранилище» формы; именно на нём ломается фильтр по живым
    // корням, поэтому состояние связи закреплено в тесте, а не только в комментарии.
    assert.equal(storeLinkSummary(env, store), 'partial', 'смешанная связь: skills связан, themes — своя копия');
    assert.deepEqual(details().artifactConflicts, ['skills/dup'],
      'снимок `themes` на диске, но корень выключен: метка только по связанному корню');

    // включение `themes` добавляет ЕГО метку — фильтр работает по корням, а не «одна метка на окружение»
    rmSync(join(env, 'themes'), { recursive: true, force: true });
    symlinkSync(join(store, 'themes'), join(env, 'themes'));
    assert.deepEqual(details().artifactConflicts, ['skills/dup', 'themes/dup.json']);
    assert.equal(storeLinkSummary(env, store), 'partial', 'пакетные корни всё ещё свои — связь частичная');

    // и обратный ход: выключение `skills` гасит его метку, оставляя метку `themes`
    unlinkSync(join(env, 'skills'));
    mkdirSync(join(env, 'skills'));
    assert.equal(details().rootLinks.skills, 'off');
    assert.deepEqual(details().artifactConflicts, ['themes/dup.json'],
      'связанный корень с конфликтом — один, и он теперь `themes`');
    assert.equal(storeLinkSummary(env, store), 'partial', 'смешанная связь и в обратную сторону');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scan: после переименования снимков `⚠` конфликта остаётся на окружении', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  try {
    const store = join(dir, '.store');
    mkdirSync(join(store, 'skills', 'dup'), { recursive: true });
    writeFileSync(join(store, 'skills', 'dup', 'SKILL.md'), 'хранилище');
    const env = join(dir, 'e1');
    mkdirSync(join(store, storeRootSnapshotName('skills', storeAgentKey(env), 1000), 'dup'), { recursive: true });
    mkdirSync(env);
    writeFileSync(join(dir, 'e1', 'settings.json'), '{}');
    symlinkSync(join(store, 'skills'), join(dir, 'e1', 'skills'));
    renameStoreRootSnapshots(store, env, join(dir, 'e1-renamed'));
    renameSync(env, join(dir, 'e1-renamed'));
    const e = (scan(dir, store) ?? []).find((x) => x.name === 'e1-renamed');
    assert.ok(e, 'окружение видно под новым именем');
    assert.deepEqual(e.details.artifactConflicts, ['skills/dup'], 'метка конфликта не теряется при переименовании');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
