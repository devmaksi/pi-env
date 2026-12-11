import { test } from 'node:test';
import assert from 'node:assert';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSideEffects, type Loop, type PrevSnap } from '../src/run-side.js';
import {
  initialState, emptyCatalog, freshCreate, freshExt, freshMcpForm, freshMcpTab, freshTrash,
  type AppState, type CreateState,
} from '../src/state.js';
import type { Catalog } from '../src/catalog.js';
import type { Environment } from '../src/environments.js';
import { writeMcpFile, type McpServer } from '../src/mcp.js';
import { t } from '../src/i18n.js';
import { listTrash } from '../src/trash.js';

const PKG_A = { source: 'npm:pkg-a', name: 'pkg-a', path: '/p', version: null, description: null, extensions: [], skills: [] };
const CATALOG: Catalog = { ...emptyCatalog(), packages: [PKG_A] };
const ENV0: Environment = { name: 'e0', path: '/root/e0', details: { hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } };

/** Фиксированный снимок до обработки клавиши. */
const prev = (p: Partial<PrevSnap>): PrevSnap => ({ view: null, ext: null, mcp: null, tab: 'envs', mcpCheck: 'idle', createMcpCheck: 'idle', selfCheck: 'idle', cancelRequested: false, ...p });

function makeLoop(initial: AppState, root = '/root', agentDir = '/agent', envs: Environment[] = [ENV0]) {
  let state = initial;
  const log: string[] = [];
  const loop: Loop = {
    root, agentDir, storeDir: root + '/.store',
    term: {} as Loop['term'],
    state: () => state,
    setState: (n) => { state = n; },
    catalog: () => CATALOG,
    status: (m) => { log.push('status:' + (m ?? 'null')); },
    twoColumns: () => true,
    envs: () => envs,
    repaint: () => { log.push('repaint'); },
    reloadCatalog: () => { log.push('reloadCatalog'); },
    checkUpdates: (d, s) => { log.push(`checkUpdates:${d}:${s}`); },
    loadPackageCatalog: () => { log.push('loadPackageCatalog'); },
    doRemove: (d, src) => { log.push(`doRemove:${d}:${src}`); },
    doUpdateAll: (d, s) => { log.push(`doUpdateAll:${d}:${s}`); },
    doUpdateOne: (d, src) => { log.push(`doUpdateOne:${d}:${src}`); },
    doInstall: (d, src, env) => { log.push(`doInstall:${d}:${src}:${env}`); },
    doResolveConflict: (name, winner, mode) => { log.push(`doResolveConflict:${name}:${winner}${mode ? ':' + mode : ''}`); },
    storeInstallSources: (srcs) => { log.push('storeInstallSources:' + srcs.join(',')); },
    doRemoveOrphans: (srcs) => { log.push('doRemoveOrphans:' + srcs.join(',')); },
    doRemoveSnapshots: (names) => { log.push('doRemoveSnapshots:' + names.join(',')); },
    doComposeArtifacts: (root, item, on) => { log.push(`doComposeArtifacts:${root}:${item}:${on}`); },
    doMcpAdd: (d, f, s) => { log.push(`doMcpAdd:${d}:${f.name}:${s}`); },
    doMcpCheck: (d, s) => { log.push(`doMcpCheck:${d}:${s}`); },
    cancelBusy: () => { log.push('cancelBusy'); },
    trashNames: () => [],
    invalidate: () => { log.push('invalidate'); },
    storeFile: () => null,
    runSelfUpdate: () => { log.push('runSelfUpdate'); },
    loadChangelog: () => { log.push('loadChangelog'); },
  };
  return { loop, log, get state() { return state; } };
}

const cr = (p: Partial<CreateState>): AppState => ({ ...initialState(CATALOG), sub: 'create', create: { ...freshCreate(), ...p } });
const srvDocs: McpServer = { name: 'docs', type: 'stdio', command: 'c', args: [], env: {}, headers: {} };

async function run(initial: AppState, p: Partial<PrevSnap>, root = '/root', agentDir = '/agent', envs: Environment[] = [ENV0]) {
  const h = makeLoop(initial, root, agentDir, envs);
  await runSideEffects(h.loop, envs, prev(p));
  return h;
}

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  tmpDirs.push(dir);
  return dir;
}
const tmpDirs: string[] = [];
test.after(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }); });

test('create: confirm-remove → removing — doRemove по каталогу формы', async () => {
  const h = await run(cr({ view: 'removing', removing: 'pkg-a' }), { view: 'confirm-remove'});
  assert.deepEqual(h.log, ['doRemove:/agent:npm:pkg-a']);
});

test('create (edit): confirm-remove → removing — doRemove по каталогу окружения', async () => {
  const h = await run(cr({ view: 'removing', removing: 'pkg-a', mode: 'edit', origName: 'e1', name: 'e1' }), { view: 'confirm-remove' });
  assert.deepEqual(h.log, ['doRemove:/root/e1:npm:pkg-a']);
});

test('create: packages → updating — doUpdateAll по каталогу окружения', async () => {
  const h = await run(cr({ view: 'updating', name: 'new' }), { view: 'packages'});
  assert.deepEqual(h.log, ['doUpdateAll:/agent:create']);
});

test('create: вход в packages (edit) — проверка обновлений окружения', async () => {
  const h = await run(cr({ view: 'packages', mode: 'edit', origName: 'e0' }), { view: 'form'});
  assert.deepEqual(h.log, ['checkUpdates:/root/e0:create']);
});

test('create: вход в install — загрузка каталога pi.dev', async () => {
  const h = await run(cr({ view: 'install', installStatus: 'loading' }), { view: 'packages'});
  assert.deepEqual(h.log, ['loadPackageCatalog']);
});

test('create: installing — pi install в каталог окружения', async () => {
  const h = await run(cr({ view: 'installing', installing: 'x', name: 'e1' }), { view: 'install'});
  assert.deepEqual(h.log, ['doInstall:/root/e1:npm:x:e1']);
});

test('create: mcp-op copy — MCP main-агента копируется в окружение', async () => {
  const root = tmp(); const agentDir = tmp();
  writeMcpFile(agentDir, [srvDocs]);
  const h = await run(cr({ view: 'mcp-op', name: 'e1', mcpOp: { name: 'docs', kind: 'copy' } }), { view: 'mcp'}, root, agentDir);
  assert.ok(existsSync(join(root, 'e1', 'mcp.json')));
  assert.match(readFileSync(join(root, 'e1', 'mcp.json'), 'utf8'), /docs/);
  assert.deepEqual(h.state.create?.envMcp.map((m) => m.name), ['docs']);
  assert.ok(h.log.includes('repaint'));
});

test('create: mcp-op remove — запись окружения удалена', async () => {
  const root = tmp(); const agentDir = tmp(); const envDir = join(root, 'e1');
  writeMcpFile(agentDir, [srvDocs]); writeMcpFile(envDir, [srvDocs]);
  const h = await run(cr({ view: 'mcp-op', name: 'e1', mode: 'edit', origName: 'e1', mcpOp: { name: 'docs', kind: 'remove' } }), { view: 'mcp'}, root, agentDir);
  assert.deepEqual(h.state.create?.envMcp, []);
  assert.ok(h.log.includes('repaint'));
});

test('create: mcp-submitting — pi mcp add в каталог окружения', async () => {
  const form = { ...freshMcpForm(), name: 'srv' };
  const h = await run(cr({ view: 'mcp-submitting', name: 'e1', mcpAdd: form }), { view: 'mcp'});
  assert.deepEqual(h.log, ['doMcpAdd:/root/e1:srv:create']);
});

// Переход «выбран источник» → операция;PrevExt обязан быть именно экраном выбора,
// иначе операция запускалась бы на каждом репаке экрана процесса.
test('ext: resolve → resolving — конфликт источников уходит в цикл разрешения', async () => {
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'resolving', conflictName: 'pi-open-tui', resolving: 'npm:pi-open-tui' }) },
    { tab: 'extensions', ext: freshExt({ view: 'resolve', conflictName: 'pi-open-tui' }) },
  );
  assert.deepEqual(h.log, ['doResolveConflict:pi-open-tui:npm:pi-open-tui:conflict']);
});

// Разрыв реестра (объявления уже едины, хранилище отстаёт) — тот же цикл, но `mode: 'store'`:
// иначе статус обещал бы «конфликт разрешён», которого в снимке уже нет.
test('ext: gap → resolving — разрыв реестра ведётся в цикл с mode store', async () => {
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'resolving', conflictName: 'npm:pkg-a', resolving: 'npm:pkg-a' }) },
    { tab: 'extensions', ext: freshExt({ view: 'gap', cursor: 0 }) },
  );
  assert.deepEqual(h.log, ['doResolveConflict:npm:pkg-a:npm:pkg-a:store']);
});

test('ext: resolving без экрана выбора до перехода — операция не перезапускается', async () => {
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'resolving', conflictName: 'pi-open-tui', resolving: 'npm:pi-open-tui' }) },
    { tab: 'extensions', ext: freshExt({ view: 'resolving', conflictName: 'pi-open-tui', resolving: 'npm:pi-open-tui' }) },
  );
  assert.deepEqual(h.log, []);
});

test('ext: вход во вкладку (catalog, loading) — загрузка каталога', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'catalog', catalogStatus: 'loading' }) }, { tab: 'envs' });
  assert.deepEqual(h.log, ['loadPackageCatalog']);
});

test('ext: installing — pi install глобально (envName null)', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'installing', installing: 'y' }) }, { tab: 'extensions', ext: freshExt({ view: 'catalog' }) });
  assert.deepEqual(h.log, ['doInstall:/root/.store:npm:y:null']);
});

test('ext: confirm-remove → removing — doRemove в хранилище', async () => {
  // `removing` — источник объявления, а не имя из package.json
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'removing', removing: 'npm:pkg-a' }) }, { tab: 'extensions', ext: freshExt({ view: 'confirm-remove' }) });
  assert.deepEqual(h.log, ['doRemove:/root/.store:npm:pkg-a']);
});

// Одна чистка осиротевших вместо N циклов «X → Enter»: подтверждение даёт ровно одну
// заявку на очередь, а список убираемых — снимок, зафиксированный на подтверждении.
test('ext: confirm-orphans → removing-orphans — одна очередь doRemoveOrphans', async () => {
  const purge = ['npm:pi-orphan-a', 'npm:pi-orphan-b'];
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', storeOrphans: purge,
      ext: freshExt({ view: 'removing-orphans', purge }) },
    { tab: 'extensions', ext: freshExt({ view: 'confirm-orphans', purge }) },
  );
  assert.deepEqual(h.log, ['doRemoveOrphans:npm:pi-orphan-a,npm:pi-orphan-b']);
});

// Условие по предыдущему экрану, а не по одному факту `view`: иначе очередь
// перезапускалась бы на каждом репаке уже идущего процесса.
test('ext: removing-orphans без подтверждения до перехода — очередь не перезапускается', async () => {
  const purge = ['npm:pi-orphan-a'];
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'removing-orphans', purge }) },
    { tab: 'extensions', ext: freshExt({ view: 'removing-orphans', purge }) },
  );
  assert.deepEqual(h.log, []);
});

// Снимки-сироты: тот же принцип — один вход на подтверждение → одна очередь, а не на каждом репаке.
test('ext: confirm-snapshots → removing-snapshots — одна очередь doRemoveSnapshots', async () => {
  const snaps = [
    { name: 'skills.from-gone-1000', root: 'skills' as const, at: 1000, size: 5 },
    { name: 'npm.from-vanished-2000', root: 'npm' as const, at: 2000, size: 7 },
  ];
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'removing-snapshots', snapshots: snaps }) },
    { tab: 'extensions', ext: freshExt({ view: 'confirm-snapshots', snapshots: snaps }) },
  );
  assert.deepEqual(h.log, ['doRemoveSnapshots:skills.from-gone-1000,npm.from-vanished-2000']);
});

test('ext: removing-snapshots без подтверждения до перехода — очередь не перезапускается', async () => {
  const snaps = [{ name: 'skills.from-gone-1000', root: 'skills' as const, at: 1000, size: 5 }];
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'removing-snapshots', snapshots: snaps }) },
    { tab: 'extensions', ext: freshExt({ view: 'removing-snapshots', snapshots: snaps }) },
  );
  assert.deepEqual(h.log, []);
});

// Размеры вычисляются ОДИН раз на открытие суб-экрана (обход дерева дорог): хук достраивает
// их из снимка `AppState.orphanSnapshots`, зафиксированного редьюсером на Enter.
test('ext: confirm-snapshots (открытие) — хук достраивает размеры снимков', async () => {
  const root = tmp();
  const store = join(root, '.store');
  mkdirSync(join(store, 'skills.from-gone-1000', 'nested'), { recursive: true });
  writeFileSync(join(store, 'skills.from-gone-1000', 'a.txt'), '12345');   // 5 байт
  writeFileSync(join(store, 'skills.from-gone-1000', 'nested', 'b.txt'), '67'); // 2 байта
  const snaps = [{ name: 'skills.from-gone-1000', root: 'skills' as const, at: 1000, size: null }];
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'confirm-snapshots', snapshots: snaps }) },
    { tab: 'extensions', ext: null },
    root,
  );
  assert.equal(h.state.ext!.snapshots![0].size, 7, 'размер снимка — сумма файлов дерева');
});

test('ext: updating «Обновить все» — doUpdateAll main', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'updating', updating: null }) }, { tab: 'extensions' });
  assert.deepEqual(h.log, ['doUpdateAll:/root/.store:main']);
});

test('ext: updating пакета — doUpdateOne', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'updating', updating: 'npm:pkg-a' }) }, { tab: 'extensions' });
  assert.deepEqual(h.log, ['doUpdateOne:/root/.store:npm:pkg-a']);
});

test('mcp-вкладка: submitting после add — doMcpAdd main', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'mcp', mcp: freshMcpTab({ view: 'submitting', form: { ...freshMcpForm(), name: 'srv' } }) }, { tab: 'mcp', mcp: freshMcpTab({ view: 'add' }) });
  assert.deepEqual(h.log, ['doMcpAdd:/agent:srv:main']);
});

test('mcp-вкладка: confirm-remove → removing — удаление из mcp.json, перечитка каталога', async () => {
  const agentDir = tmp();
  writeMcpFile(agentDir, [srvDocs]);
  const h = await run({ ...initialState(CATALOG), tab: 'mcp', mcp: freshMcpTab({ view: 'removing', removing: 'docs' }) }, { tab: 'mcp', mcp: freshMcpTab({ view: 'confirm-remove' }) }, '/root', agentDir);
  assert.ok(!existsSync(join(agentDir, 'mcp.json')));
  assert.ok(h.log.includes('reloadCatalog'));
  assert.equal(h.state.mcp, null);
});

// Реестр хранилища меняют не только команды pi-env (pi доустанавливает пакеты при старте
// агента), поэтому при входе на вкладку список перечитывается с диска всегда.
test('вход во вкладку «Расширения» — перечитать список и проверить обновления хранилища', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', pkgCheck: 'idle' }, { tab: 'envs' });
  assert.deepEqual(h.log, ['reloadCatalog', 'checkUpdates:/root/.store:main']);
});

test('recheckUpdates: повторная проверка при pkgCheck done', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', pkgCheck: 'done', recheckUpdates: true }, { tab: 'envs' });
  assert.deepEqual(h.log, ['reloadCatalog', 'checkUpdates:/root/.store:main']);
});

test('pkgCheck done без recheck — список перечитывается, проверки нет', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', pkgCheck: 'done', recheckUpdates: false }, { tab: 'envs' });
  assert.deepEqual(h.log, ['reloadCatalog']);
});

test('вкладка уже «Расширения» — recheck не срабатывает', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'extensions', pkgCheck: 'idle' }, { tab: 'extensions' });
  assert.deepEqual(h.log, []);
});

test('ничего не происходит в покое: списки, submitting/deleting/run вне переходов', async () => {
  const h = await run({ ...initialState(CATALOG), tab: 'envs', sub: 'run', selected: 5 }, { tab: 'settings' });
  assert.deepEqual(h.log, []);
  const h2 = await run(cr({ view: 'form' }), { view: 'form'});
  assert.deepEqual(h2.log, []);
});

// --- живой статус MCP: запуск pi mcp list ---

const mcpTab = (p: Partial<AppState>): AppState => ({ ...initialState(CATALOG), tab: 'mcp', ...p });
const editForm = (p: Partial<CreateState>): AppState => ({
  ...initialState(CATALOG), sub: 'create',
  create: { ...freshCreate(), mode: 'edit', origName: 'e0', name: 'e0', view: 'mcp', ...p },
});

test('вкладка «MCP»: первый вход — проверка по main-агенту', async () => {
  const h = await run(mcpTab({}), { tab: 'envs' });
  assert.deepEqual(h.log, ['doMcpCheck:/agent:main']);
  assert.equal(h.state.mcpCheck, 'checking');
});

test('вкладка «MCP»: повторный вход без recheckMcp — проверки нет', async () => {
  const h = await run(mcpTab({ mcpCheck: 'done' }), { tab: 'envs', mcpCheck: 'done' });
  assert.deepEqual(h.log, []);
});

test('вкладка «MCP»: recheckMcp — проверка при каждом входе', async () => {
  const h = await run(mcpTab({ mcpCheck: 'done', recheckMcp: true }), { tab: 'envs', mcpCheck: 'done' });
  assert.deepEqual(h.log, ['doMcpCheck:/agent:main']);
});

test('вкладка «MCP»: R (mcpCheck idle → checking) — запуск проверки', async () => {
  const h = await run(mcpTab({ mcpCheck: 'checking' }), { tab: 'mcp', mcpCheck: 'idle' });
  assert.deepEqual(h.log, ['doMcpCheck:/agent:main']);
});

test('форма edit: вход в список MCP — проверка по каталогу окружения', async () => {
  const h = await run(editForm({}), { view: 'form' });
  assert.deepEqual(h.log, ['doMcpCheck:/root/e0:create']);
});

test('форма create: вход в список MCP — проверка по main-агенту', async () => {
  const h = await run({ ...initialState(CATALOG), sub: 'create', create: { ...freshCreate(), view: 'mcp' } }, { view: 'form' });
  assert.deepEqual(h.log, ['doMcpCheck:/agent:create']);
});

test('форма: открыта форма добавления MCP — проверки нет', async () => {
  const h = await run(editForm({ mcpAdd: freshMcpForm() }), { view: 'mcp' });
  assert.deepEqual(h.log, []);
});

test('delete: deleting-вид переносит окружение в .trash и ставит статус', async () => {
  const root = tmp();
  mkdirSync(join(root, 'e0'));
  writeFileSync(join(root, 'e0', 'settings.json'), '{}');
  const h = await run(cr({ view: 'deleting', name: 'e0', mode: 'edit', origName: 'e0' }), { view: 'confirm-delete' }, root);
  assert.equal(listTrash(root).length, 1);
  assert.equal(existsSync(join(root, 'e0')), false);
  assert.ok(h.log.some((l) => l.startsWith('status:') && l.includes('корзину')));
});

const tr = (over: Parameters<typeof freshTrash>[0]): AppState =>
  ({ ...initialState(CATALOG), selected: 1, trash: freshTrash(over) });

test('trash: pending restore — каталог вернулся в корень, запись исчезла из .trash, статус восстановлено', async () => {
  const root = tmp();
  mkdirSync(join(root, '.trash', 'e1@1000'), { recursive: true });
  writeFileSync(join(root, '.trash', 'e1@1000', 'settings.json'), '{}');
  const h = await run(tr({ pending: { kind: 'restore', dirName: 'e1@1000' } }), {}, root);
  assert.equal(existsSync(join(root, 'e1', 'settings.json')), true);
  assert.deepEqual(listTrash(root), []);
  assert.ok(h.log.some((l) => l.startsWith('status:') && l.includes('восстановлено')));
  assert.equal(h.state.trash!.pending, null);
});

test('trash: pending delete — запись удалена из .trash безвозвратно, статус «навсегда»', async () => {
  const root = tmp();
  mkdirSync(join(root, '.trash', 'e1@1000'), { recursive: true });
  const h = await run(tr({ pending: { kind: 'delete', dirName: 'e1@1000' } }), {}, root);
  assert.equal(existsSync(join(root, '.trash', 'e1@1000')), false);
  assert.ok(h.log.some((l) => l.startsWith('status:') && l.includes('совсем')));
  assert.equal(h.state.trash!.pending, null);
});

test('trash: pending restore при занятом имени — запись остаётся в .trash, статус — ошибка, pending снят', async () => {
  const root = tmp();
  mkdirSync(join(root, '.trash', 'e1@1000'), { recursive: true });
  mkdirSync(join(root, 'e1'));
  const h = await run(tr({ pending: { kind: 'restore', dirName: 'e1@1000' } }), {}, root);
  assert.equal(existsSync(join(root, '.trash', 'e1@1000')), true);
  assert.equal(listTrash(root).length, 1);
  assert.ok(h.log.some((l) => l.startsWith('status:') && l.includes('занято')));
  assert.equal(h.state.trash!.pending, null);
});

test('trash: без pending — никаких файловых операций и repaint', async () => {
  const root = tmp();
  mkdirSync(join(root, '.trash', 'e1@1000'), { recursive: true });
  const h = await run(tr({}), {}, root);
  assert.deepEqual(h.log, []);
  assert.equal(listTrash(root).length, 1);
});

test('Esc в busy-вью: cancelBusy вызван ровно один раз', async () => {
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'updating' }) },
    { tab: 'extensions', ext: freshExt({ view: 'updating' }), cancelRequested: true },
  );
  assert.equal(h.log.filter((l) => l === 'cancelBusy').length, 1);
});

test('cancelRequested false — cancelBusy не вызван', async () => {
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'updating' }) },
    { tab: 'extensions', ext: freshExt({ view: 'updating' }) },
  );
  assert.equal(h.log.filter((l) => l === 'cancelBusy').length, 0);
});

test('отмена не порождает новых команд', async () => {
  const h = await run(
    { ...initialState(CATALOG), tab: 'extensions', ext: freshExt({ view: 'updating' }) },
    { tab: 'extensions', ext: freshExt({ view: 'updating' }), cancelRequested: true },
  );
  assert.equal(h.log.filter((l) => l.startsWith('doUpdateAll')).length, 0);
  assert.equal(h.log.filter((l) => l === 'cancelBusy').length, 1);
});

// --- Инвалидация кэша снимка окружений (src/env-cache.ts): каждая мутация обязана её позвать ---

test('мутации формы инвалидируют кэш: создание и удаление в корзину', async () => {
  const root = tmp(); const agentDir = tmp();
  const made = await run(cr({ view: 'submitting', name: 'new' }), { view: 'form' }, root, agentDir);
  assert.ok(existsSync(join(root, 'new')));
  assert.ok(made.log.includes('invalidate'), made.log.join(','));

  mkdirSync(join(root, 'e1'));
  const del = await run(cr({ view: 'deleting', mode: 'edit', name: 'e1', origName: 'e1' }), { view: 'form' }, root, agentDir);
  assert.equal(listTrash(root).length, 1);
  assert.ok(del.log.includes('invalidate'), del.log.join(','));
});

test('корзина: restore и «удалить совсем» инвалидируют кэш', async () => {
  const r1 = tmp();
  mkdirSync(join(r1, '.trash', 'e1@1000'), { recursive: true });
  const h1 = await run(tr({ pending: { kind: 'restore', dirName: 'e1@1000' } }), {}, r1);
  assert.ok(h1.log.includes('invalidate'), h1.log.join(','));

  const r2 = tmp();
  mkdirSync(join(r2, '.trash', 'e2@2000'), { recursive: true });
  const h2 = await run(tr({ pending: { kind: 'delete', dirName: 'e2@2000' } }), {}, r2);
  assert.ok(h2.log.includes('invalidate'), h2.log.join(','));
});

test('MCP-операции инвалидируют кэш: copy/remove в форме и удаление на вкладке', async () => {
  const root = tmp(); const agentDir = tmp();
  writeMcpFile(agentDir, [srvDocs]);
  const copy = await run(cr({ view: 'mcp-op', name: 'e1', mcpOp: { name: 'docs', kind: 'copy' } }), { view: 'mcp' }, root, agentDir);
  assert.ok(copy.log.includes('invalidate'), copy.log.join(','));

  const rm = await run(cr({ view: 'mcp-op', name: 'e1', mode: 'edit', origName: 'e1', mcpOp: { name: 'docs', kind: 'remove' } }), { view: 'mcp' }, root, agentDir);
  assert.ok(rm.log.includes('invalidate'), rm.log.join(','));

  const agent2 = tmp();
  writeMcpFile(agent2, [srvDocs]);
  const tab = await run({ ...initialState(CATALOG), tab: 'mcp', mcp: freshMcpTab({ view: 'removing', removing: 'docs' }) }, { tab: 'mcp', mcp: freshMcpTab({ view: 'confirm-remove' }) }, '/root', agent2);
  assert.ok(tab.log.includes('invalidate'), tab.log.join(','));
});

test('без мутаций инвалидация не зовётся', async () => {
  const h = await run(cr({ view: 'form' }), { view: 'form' });
  assert.ok(!h.log.includes('invalidate'));
});

test('клон: pending — копирование каталога, инвалидация кэша и курсор на копии', async () => {
  const root = tmp();
  const src = join(root, 'e0');
  mkdirSync(join(src, 'own'), { recursive: true });
  writeFileSync(join(src, 'settings.json'), '{}');
  writeFileSync(join(src, 'own', 'notes.txt'), 'mine');
  const env = (name: string): Environment => ({ ...ENV0, name, path: join(root, name) });
  // снимок окружений «как после перечитки»: копия появляется после копирования
  const snapshot = (): Environment[] => [env('e0'), ...(existsSync(join(root, 'e0-copy')) ? [env('e0-copy')] : [])];
  const st: AppState = { ...initialState(CATALOG), clone: { srcName: 'e0', srcPath: join(root, 'e0'), name: 'e0-copy', caret: 7, pending: true, error: null } };
  const h = await run(st, {}, root, '/agent', snapshot());
  assert.equal(readFileSync(join(root, 'e0-copy', 'own', 'notes.txt'), 'utf8'), 'mine');
  assert.ok(h.log.includes('invalidate'));
});

test('клон: занятое имя — ошибка в суб-экране и в статусе, копирования нет', async () => {
  const root = tmp();
  mkdirSync(join(root, 'e0'), { recursive: true });
  mkdirSync(join(root, 'e0-copy'), { recursive: true });
  writeFileSync(join(root, 'e0-copy', 'marker.txt'), 'KEEP');
  const env = (name: string): Environment => ({ ...ENV0, name, path: join(root, name) });
  const st: AppState = { ...initialState(CATALOG), clone: { srcName: 'e0', srcPath: join(root, 'e0'), name: 'e0-copy', caret: 7, pending: true, error: null } };
  const h = await run(st, {}, root, '/agent', [env('e0'), env('e0-copy')]);
  assert.ok(h.state.clone !== null);
  assert.equal(h.state.clone!.error, t('ru', 'err.name-exists'));
  assert.ok(h.log.some((l) => l.includes(t('ru', 'err.name-exists'))), h.log.join('|'));
  assert.equal(readFileSync(join(root, 'e0-copy', 'marker.txt'), 'utf8'), 'KEEP');
});

test('клон: курсор после успеха — на копии (снимок перечитан)', async () => {
  const root = tmp();
  mkdirSync(join(root, 'e0'), { recursive: true });
  writeFileSync(join(root, 'e0', 'settings.json'), '{}');
  const env = (name: string): Environment => ({ ...ENV0, name, path: join(root, name) });
  let copied = false;
  const st: AppState = { ...initialState(CATALOG), clone: { srcName: 'e0', srcPath: join(root, 'e0'), name: 'e0-copy', caret: 7, pending: true, error: null } };
  const h = makeLoop(st, root, '/agent', []);
  // снимок пересчитывается после инвалидации: так живёт реальный `Loop.envs()`
  const origInvalidate = h.loop.invalidate;
  h.loop.invalidate = () => { origInvalidate(); copied = existsSync(join(root, 'e0-copy')); };
  (h.loop as unknown as { envs: () => Environment[] }).envs = () =>
    (copied ? [env('e0'), env('e0-copy')] : [env('e0')]);
  await runSideEffects(h.loop, [env('e0')], prev({}));
  assert.equal(h.state.clone, null);
  assert.equal(h.state.selected, 1);
});

test('клон: источник — по пути вне корня (основной агент), копия появляется в корне', async () => {
  const root = tmp();
  const agent = tmp();
  const src = join(agent, 'agent');
  mkdirSync(join(src, 'own'), { recursive: true });
  writeFileSync(join(src, 'settings.json'), '{}');
  writeFileSync(join(src, 'own', 'notes.txt'), 'main agent');
  const env = (name: string, path: string): Environment => ({ ...ENV0, name, path, main: name === 'agent' });
  const st: AppState = {
    ...initialState(CATALOG),
    clone: { srcName: 'agent', srcPath: src, name: 'from-main', caret: 9, pending: true, error: null },
  };
  const h = await run(st, {}, root, agent, [env('agent', src)]);
  assert.equal(readFileSync(join(root, 'from-main', 'own', 'notes.txt'), 'utf8'), 'main agent');
  assert.ok(h.log.includes('invalidate'));
});

// ─── хранилище каталога моделей ───────────────────────────────────────

function storeSetup() {
  const root = tmp();
  const envDir = join(root, 'e0');
  mkdirSync(envDir, { recursive: true });
  const storeDir = join(root, '.store', 'models');
  mkdirSync(storeDir, { recursive: true });
  const storeFile = join(storeDir, 'models.json');
  writeFileSync(storeFile, JSON.stringify({ providers: { shared: { models: {} } } }));
  const env: Environment = {
    name: 'e0', path: envDir,
    details: { hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null },
  };
  return { root, envDir, storeFile, env };
}

function storeLoop(setup: ReturnType<typeof storeSetup>, initial: AppState, agentDir?: string) {
  const h = makeLoop(initial, setup.root, agentDir ?? join(setup.root, 'main-agent'), [setup.env]);
  h.loop.storeFile = () => setup.storeFile;
  return h;
}

// «Хранилище» — один переключатель на оба среза, поэтому тестовая форма держит флаги вместе.
const storeForm = (p: Partial<CreateState>): AppState => {
  const both = p.store === undefined ? {} : { storeRoots: p.store };
  return { ...cr({ view: 'store-op', mode: 'edit', origName: 'e0', ...p, ...both }), language: 'ru' };
};

// У включённого окружения `npm/` — симлинк на хранилище: `pi remove` в каталог окружения
// стёр бы общие файлы, не тронув реестр. Удаление из формы идёт в реестр хранилища.
test('create (edit): удаление пакета из включённого окружения идёт в реестр хранилища', async () => {
  const root = tmp();
  const envDir = join(root, 'e0');
  const storeDir = join(root, '.store');
  mkdirSync(join(storeDir, 'npm', 'node_modules', 'pkg-a'), { recursive: true });
  mkdirSync(envDir, { recursive: true });
  symlinkSync(join(storeDir, 'npm'), join(envDir, 'npm'), 'dir');
  const st: AppState = {
    ...cr({ view: 'removing', mode: 'edit', origName: 'e0', packages: ['npm:pkg-a'], removing: 'pkg-a', store: true, storeRoots: true }),
    language: 'ru',
  };
  const h = makeLoop(st, root, join(root, 'main-agent'), [ENV0]);
  await runSideEffects(h.loop, [ENV0], prev({ view: 'confirm-remove' }));
  assert.deepEqual(h.log, ['doRemove:' + storeDir + ':npm:pkg-a']);
});

test('store: включение — своя копия в корзину файлов, models.json становится симлинком', async () => {
  const setup = storeSetup();
  writeFileSync(join(setup.envDir, 'models.json'), '{"own":true}');
  const h = storeLoop(setup, storeForm({ store: false }));
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.ok(lstatSync(join(setup.envDir, 'models.json')).isSymbolicLink());
  assert.equal(readFileSync(join(setup.envDir, 'models.json'), 'utf8'), readFileSync(setup.storeFile, 'utf8'));
  const entries = listTrash(setup.root);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'file');
  assert.ok(entries[0].dirName.startsWith('e0--models.json@'));
  assert.ok(h.log.includes('invalidate'));
  assert.ok(h.log.some((l) => l === 'status:' + t('ru', 'status.store-enabled')), h.log.join('|'));
  assert.equal(h.state.create!.store, true);
  assert.equal(h.state.create!.view, 'form');
});

test('store: выключение — вместо симлинка обычная копия общего файла', async () => {
  const setup = storeSetup();
  symlinkSync(setup.storeFile, join(setup.envDir, 'models.json'));
  const h = storeLoop(setup, storeForm({ store: true }));
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.ok(!lstatSync(join(setup.envDir, 'models.json')).isSymbolicLink());
  assert.equal(readFileSync(join(setup.envDir, 'models.json'), 'utf8'), readFileSync(setup.storeFile, 'utf8'));
  assert.ok(h.log.some((l) => l === 'status:' + t('ru', 'status.store-disabled')), h.log.join('|'));
  assert.equal(h.state.create!.store, false);
});

// Новое окружение создаёт пустые общие корни заранее, поэтому «первое включение» считается по
// содержимому хранилища, а не по наличию папки: иначе содержимое окружения и main-агента уехало
// бы в снимок, а симлинк смотрел бы в пустой каталог.
test('store: пустые общие корни — всё ещё первое включение, своё содержимое переезжает', async () => {
  const setup = storeSetup();
  const agentDir = join(setup.root, 'main-agent');
  mkdirSync(join(setup.root, '.store', 'npm'), { recursive: true });
  mkdirSync(join(setup.root, '.store', 'git'), { recursive: true });
  mkdirSync(join(setup.envDir, 'npm', 'node_modules', 'pkg-a'), { recursive: true });
  mkdirSync(join(agentDir, 'npm', 'node_modules', 'pkg-a'), { recursive: true });
  writeFileSync(join(agentDir, 'settings.json'), JSON.stringify({ packages: ['npm:pkg-a'] }));
  const h = storeLoop(setup, storeForm({ store: false }), agentDir);
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.ok(lstatSync(join(setup.envDir, 'npm')).isSymbolicLink(), 'окружение на общих корнях');
  assert.ok(lstatSync(join(agentDir, 'npm')).isSymbolicLink(), 'main-агент тоже на общих корнях');
  assert.ok(existsSync(join(setup.root, '.store', 'npm', 'node_modules', 'pkg-a')), 'содержимое main переехало в хранилище');
  // Лишняя копия окружения — снимок (ruling: версии задаёт main), но пустое хранилище больше не
  // «занято»: без правки сюда уезжало содержимое окружения, а main оставался на своей копии.
  assert.deepEqual(readdirSync(join(setup.root, '.store')).filter((n) => n.includes('.from-')).length, 1);
  assert.ok(h.log.some((l) => l === 'status:' + t('ru', 'status.store-enabled')), h.log.join('|'));
});

test('store: каталог main-агента вне root — своя копия в снимок хранилища, не в корзину', async () => {
  const setup = storeSetup();
  const agentDir = mkdtempSync(join(tmpdir(), 'pienv-agent-'));
  tmpDirs.push(agentDir);
  writeFileSync(join(agentDir, 'models.json'), '{"own":true}');
  const h = storeLoop(setup, storeForm({ store: false, main: true }), agentDir);
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.ok(lstatSync(join(agentDir, 'models.json')).isSymbolicLink());
  const snaps = readdirSync(join(setup.root, '.store', 'models')).filter((f) => f.startsWith('models.json.bak-'));
  assert.equal(snaps.length, 1);
  assert.equal(readFileSync(join(setup.root, '.store', 'models', snaps[0]), 'utf8'), '{"own":true}');
  assert.equal(listTrash(setup.root).length, 0);
});

test('store: при создании окружения файловых операций нет — только флаг', async () => {
  const setup = storeSetup();
  const h = storeLoop(setup, { ...cr({ view: 'store-op', store: false, storeRoots: false }), language: 'ru' });
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.equal(h.state.create!.store, true);
  assert.equal(existsSync(join(setup.root, 'e0', 'models.json')), false);
  assert.ok(!h.log.includes('invalidate'));
});

test('store: нет общего файла (хранилище выключено) — ошибка, флаг не меняется', async () => {
  const setup = storeSetup();
  const h = storeLoop(setup, storeForm({ store: false }));
  h.loop.storeFile = () => null;
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.equal(h.state.create!.store, false);
  assert.equal(h.state.create!.view, 'form');
  assert.ok(h.log.some((l) => l === 'status:' + t('ru', 'err.store-no-source')), h.log.join('|'));
});

test('trash: запись файла восстанавливается в окружение и удаляется совсем по kind ветки', async () => {
  const setup = storeSetup();
  const entry = 'e0--models.json@12345';
  const filesDir = join(setup.root, '.trash', 'files');
  mkdirSync(filesDir, { recursive: true });
  writeFileSync(join(filesDir, entry), '{"own":true}');
  // восстановление
  let st = { ...initialState(CATALOG), language: 'ru', trash: freshTrash({ pending: { kind: 'restore', dirName: entry } }) };
  let h = makeLoop(st, setup.root, join(setup.root, 'main-agent'), [setup.env]);
  await runSideEffects(h.loop, [setup.env], prev({ view: null }));
  assert.equal(readFileSync(join(setup.envDir, 'models.json'), 'utf8'), '{"own":true}');
  assert.ok(h.log.some((l) => l.includes('status:')), h.log.join('|'));
  // удалить совсем
  writeFileSync(join(filesDir, entry), '{"own":true}');
  st = { ...initialState(CATALOG), language: 'ru', trash: freshTrash({ pending: { kind: 'delete', dirName: entry } }) };
  h = makeLoop(st, setup.root, join(setup.root, 'main-agent'), [setup.env]);
  await runSideEffects(h.loop, [setup.env], prev({ view: null }));
  assert.equal(existsSync(join(filesDir, entry)), false);
});

test('store: включение для основного агента БЕЗ общего файла — каталог не теряется', async () => {
  // Репро блокера: общего файла ещё нет, источник — models.json самого main-агента.
  const setup = storeSetup();
  rmSync(setup.storeFile); // хранилище ещё не создано
  const agentDir = mkdtempSync(join(tmpdir(), 'pienv-agent-'));
  tmpDirs.push(agentDir);
  writeFileSync(join(agentDir, 'models.json'), '{"agent":true}');
  const h = storeLoop(setup, storeForm({ store: false, main: true }), agentDir);
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.ok(existsSync(setup.storeFile), 'общий файл создан из каталога агента');
  assert.equal(readFileSync(setup.storeFile, 'utf8'), '{"agent":true}');
  assert.ok(lstatSync(join(agentDir, 'models.json')).isSymbolicLink(), 'каталог агента — симлинк на хранилище');
  const snaps = readdirSync(join(setup.root, '.store', 'models')).filter((f) => f.includes('.bak-'));
  assert.equal(snaps.length, 1, JSON.stringify(snaps));
  assert.equal(readFileSync(join(setup.root, '.store', 'models', snaps[0]), 'utf8'), '{"agent":true}');
  assert.ok(h.state.create!.store, 'флаг включён');
  assert.ok(h.log.some((l) => l === 'status:' + t('ru', 'status.store-enabled')), h.log.join('|'));
});

test('store: корзина файлов недоступна — операция прервана, своя копия цела', async () => {
  const setup = storeSetup();
  writeFileSync(join(setup.envDir, 'models.json'), '{"own":true}');
  writeFileSync(join(setup.root, '.trash'), 'not a dir'); // корзину не создать
  const h = storeLoop(setup, storeForm({ store: false }));
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.equal(readFileSync(join(setup.envDir, 'models.json'), 'utf8'), '{"own":true}');
  assert.ok(!lstatSync(join(setup.envDir, 'models.json')).isSymbolicLink());
  assert.equal(h.state.create!.store, false, 'флаг не переключён');
  assert.ok(h.log.some((l) => l.includes('status:')), h.log.join('|'));
});

test('store: сохранение после переключения хранилища не перезаписывает каталог из main-агента', async () => {
  const setup = storeSetup();
  const agentDir = mkdtempSync(join(tmpdir(), 'pienv-agent-'));
  tmpDirs.push(agentDir);
  writeFileSync(join(agentDir, 'models.json'), '{"agent":true}');
  symlinkSync(setup.storeFile, join(setup.envDir, 'models.json'));
  const h = storeLoop(setup, {
    ...cr({ view: 'submitting', mode: 'edit', origName: 'e0', store: false, storeTouched: true }),
    language: 'ru',
  }, agentDir);
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.equal(readFileSync(join(setup.envDir, 'models.json'), 'utf8'), readFileSync(setup.storeFile, 'utf8'));
});

test('trash: статус файловой записи — «окружение · файл», а не сырое имя каталога', async () => {
  const setup = storeSetup();
  const entry = 'e0--models.json@12345';
  const filesDir = join(setup.root, '.trash', 'files');
  mkdirSync(filesDir, { recursive: true });
  writeFileSync(join(filesDir, entry), '{"own":true}');
  const st = { ...initialState(CATALOG), language: 'ru', trash: freshTrash({ pending: { kind: 'delete', dirName: entry } }) };
  const h = makeLoop(st, setup.root, join(setup.root, 'main-agent'), [setup.env]);
  await runSideEffects(h.loop, [setup.env], prev({ view: null }));
  assert.ok(h.log.some((l) => l.includes('e0 · models.json')), h.log.join('|'));
});

test('store: у окружения нет своего models.json — подключение проходит, корзины нет', async () => {
  const setup = storeSetup(); // общего файла нет → источник — models.json main-агента
  rmSync(setup.storeFile);
  const agentDir = mkdtempSync(join(tmpdir(), 'pienv-agent-'));
  tmpDirs.push(agentDir);
  writeFileSync(join(agentDir, 'models.json'), '{"agent":true}');
  const h = storeLoop(setup, storeForm({ store: false }), agentDir);
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.ok(lstatSync(join(setup.envDir, 'models.json')).isSymbolicLink());
  assert.equal(readFileSync(join(setup.envDir, 'models.json'), 'utf8'), '{"agent":true}');
  assert.equal(listTrash(setup.root).length, 0);
  assert.ok(h.state.create!.store);
});

test('store: основной агент без своего models.json — симлинк и осмысленный статус', async () => {
  const setup = storeSetup(); // общий файл есть
  const agentDir = mkdtempSync(join(tmpdir(), 'pienv-agent-'));
  tmpDirs.push(agentDir);
  const h = storeLoop(setup, storeForm({ store: false, main: true }), agentDir);
  await runSideEffects(h.loop, [setup.env], prev({ view: 'form' }));
  assert.ok(lstatSync(join(agentDir, 'models.json')).isSymbolicLink());
  assert.ok(h.log.some((l) => l === 'status:' + t('ru', 'status.store-enabled')), h.log.join('|'));
  assert.ok(!h.log.includes('status:'), 'пустых статусов не бывает');
});


// --- Строка «Хранилище»: пакетные корни включаются вместе с каталогом моделей ---

/** Корень с окружением `e`, у которого свои `npm/` и `git/`; хранилище ещё не создавалось. */
function rootWithOwnRoots(own: Array<'npm' | 'git'> = ['npm', 'git']): { root: string; agent: string; env: string } {
  const root = tmp();
  const agent = tmp();
  const env = join(root, 'e');
  mkdirSync(env, { recursive: true });
  writeFileSync(join(agent, 'models.json'), '{"providers":{}}'); // источник общего каталога моделей
  for (const r of own) {
    if (r === 'npm') mkdirSync(join(env, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
    else mkdirSync(join(env, 'git'), { recursive: true });
  }
  writeFileSync(join(env, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  return { root, agent, env };
}

/** Прогон хранилищного диалога на реальном каталоге: общий файл моделей существует. */
async function storeRun(initial: AppState, root: string, agentDir: string) {
  const h = makeLoop(initial, root, agentDir);
  h.loop.storeFile = () => join(root, '.store', 'models', 'models.json');
  await runSideEffects(h.loop, [ENV0], prev({ view: 'store-confirm' }));
  return h;
}

const storeCr = (over: Partial<CreateState>): AppState =>
  ({ ...initialState(CATALOG), sub: 'create', create: { ...freshCreate(), mode: 'edit', origName: 'e', name: 'e', store: false, storeRoots: false, packages: ['npm:pi-zentui'], ...over } });

test('включение хранилища: свои корни переезжают в хранилище, в окружении — симлинки', async () => {
  const { root, agent, env } = rootWithOwnRoots();
  const h = await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.equal(lstatSync(join(env, 'npm')).isSymbolicLink(), true);
  assert.equal(lstatSync(join(env, 'git')).isSymbolicLink(), true);
  assert.ok(existsSync(join(root, '.store', 'npm', 'node_modules', 'pi-zentui')), 'своё содержимое переехало в хранилище');
  assert.equal(lstatSync(join(env, 'npm')).isSymbolicLink(), true);
  assert.ok(h.log.includes('invalidate'));
});

test('включение хранилища: провал второго корня откатывает первый', async () => {
  const { root, agent, env } = rootWithOwnRoots(['npm']);
  writeFileSync(join(env, 'git'), 'не каталог'); // own.move для `git` обязан провалиться
  const h = await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.equal(lstatSync(join(env, 'npm')).isDirectory(), true, 'npm вернулся как обычный каталог');
  assert.equal(lstatSync(join(env, 'git')).isFile(), true);
  assert.ok(!existsSync(join(root, '.store', 'npm')), 'откат не оставил перенесённого содержимого');
  assert.equal(h.state.create!.storeRoots, false, 'при провале флаг не переключается');
});

// Откат слияния в `rootsOwn`: идентичные occupant'ы возвращаются окружению КОПИЕЙ из общего
// каталога (каталогный экземпляр не забирается — он был там до агента). Провал на prompts
// (файл вместо каталога — паттерн предыдущего теста) при успешном слиянии skills.
// Без копии окружение осталось бы без своего предмета, и повторное включение поставило бы
// ему '-' — видимость пропала бы навсегда; без фильтра из `moved` undo переименовал бы
// идентичный экземпляр ИЗ каталога — единственная копия исчезла бы из каталога.
test('включение хранилища: откат слияния возвращает идентичный предмет копией, каталогный экземпляр цел', async () => {
  const { root, agent, env } = rootWithOwnRoots(['npm']);
  const store = join(root, '.store');
  // занятый общий корень skills с экземпляром, идентичным своему (слияние → identical)
  mkdirSync(join(store, 'skills', 'same'), { recursive: true });
  writeFileSync(join(store, 'skills', 'same', 'SKILL.md'), 'одинаково');
  mkdirSync(join(env, 'skills', 'same'), { recursive: true });
  writeFileSync(join(env, 'skills', 'same', 'SKILL.md'), 'одинаково');
  writeFileSync(join(env, 'prompts'), 'не каталог'); // own.move для `prompts` обязан провалиться (после skills)
  const h = await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.equal(lstatSync(join(env, 'npm')).isDirectory(), true, 'npm вернулся как обычный каталог');
  assert.equal(lstatSync(join(env, 'prompts')).isFile(), true);
  assert.ok(existsSync(join(store, 'skills', 'same', 'SKILL.md')),
    'откат не забрал идентичный экземпляр из общего каталога');
  assert.equal(readFileSync(join(store, 'skills', 'same', 'SKILL.md'), 'utf8'), 'одинаково',
    'каталогный экземпляр не тронут');
  assert.equal(existsSync(join(env, 'skills', 'same', 'SKILL.md')), true,
    'своя копия восстановлена копией из каталога — состояние до включения полное');
  assert.equal(readFileSync(join(env, 'skills', 'same', 'SKILL.md'), 'utf8'), 'одинаково',
    'копия байт-идентична каталогному экземплару');
  assert.equal(lstatSync(join(env, 'skills')).isDirectory(), true, 'каталог окружения восстановлен под симлинк');
  assert.equal(h.state.create!.storeRoots, false, 'при провале флаг не переключается');
});

test('включение хранилища: лишняя своя копия уходит в снимок хранилища', async () => {
  const { root, agent, env } = rootWithOwnRoots();
  const store = join(root, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'other'), { recursive: true });
  await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.equal(lstatSync(join(env, 'npm')).isSymbolicLink(), true);
  const snaps = readdirSync(store).filter((n) => n.startsWith('npm.from-'));
  assert.equal(snaps.length, 1, JSON.stringify(readdirSync(store)));
});

test('хранилище уже включено: повторное нажатие выключает корни без установки пакетов', async () => {
  const { root, agent, env } = rootWithOwnRoots();
  const store = join(root, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  mkdirSync(join(store, 'git'), { recursive: true });
  mkdirSync(join(store, 'models'), { recursive: true });
  writeFileSync(join(store, 'models', 'models.json'), '{"providers":{}}');
  rmSync(join(env, 'npm'), { recursive: true });
  rmSync(join(env, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(env, 'git'), 'dir');
  const h = await storeRun(storeCr({ view: 'store-op', store: true, storeRoots: true }), root, agent);
  assert.equal(lstatSync(join(env, 'npm')).isDirectory(), true, 'вместо симлинка — обычная копия');
  assert.ok(existsSync(join(env, 'npm', 'node_modules', 'pi-zentui')));
  assert.deepEqual(h.log.filter((l) => l.startsWith('storeInstallSources')), []);
});

test('включение хранилища: объявления окружения, которых нет в реестре, доносятся в хранилище', async () => {
  const { root, agent, env } = rootWithOwnRoots();
  const store = join(root, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  writeFileSync(join(env, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui', 'npm:pi-ssh-remote'] }));
  const h = await storeRun(storeCr({ view: 'store-op', packages: ['npm:pi-zentui', 'npm:pi-ssh-remote'] }), root, agent);
  assert.deepEqual(h.log.filter((l) => l.startsWith('storeInstallSources')), ['storeInstallSources:npm:pi-ssh-remote']);
});

test('включение хранилища: всё уже в реестре — доноске нет', async () => {
  const { root, agent } = rootWithOwnRoots();
  const store = join(root, '.store');
  mkdirSync(join(store, 'npm'), { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  const h = await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.deepEqual(h.log.filter((l) => l.startsWith('storeInstallSources')), []);
});

// Файл, который pi не разберёт (trailing commas): терпимый парсер pi-env видит объявления,
// а pi строг — `pi install` вышел бы кодом 0 с «Installed» и НЕ перезаписал файл (эмпирика
// 1.8.0). Доноска обязана отказать и сказать причину: без guard'а включение рапортовало бы
// успех, а объявления окружения остались бы без докачки молча.
test('включение хранилища: реестр, который pi не разберёт — докачка не запускается, причина в статусе', async () => {
  const { root, agent, env } = rootWithOwnRoots();
  const store = join(root, '.store');
  // Общий корень уже наполнен: включение не «первое», реестр сам не дозаполняется —
  // объявление окружения ушло бы в фоновую очередь `pi install`.
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  // Терпимый парсер видит npm:pi-other (и не видит pi-zentui), pi — не разбирает файл вовсе:
  // без guard'а доноска отправила бы pi install для npm:pi-zentui с ложным рапортом.
  writeFileSync(join(store, 'settings.json'), '{\n  "packages": ["npm:pi-other"],\n}\n');
  const h = await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.deepEqual(h.log.filter((l) => l.startsWith('storeInstallSources')), [],
    'докачка в реестр, который pi не разберёт, не запускается: ' + h.log.join('|'));
  assert.ok(h.log.includes('status:' + t('ru', 'status.store-registry-unparsable')), h.log.join('|'));
  assert.equal(lstatSync(join(env, 'npm')).isSymbolicLink(), true, 'включение состоялось');
});

test('включение хранилища: своё содержимое main переезжает раньше содержимого окружения', async () => {
  const { root, agent } = rootWithOwnRoots();
  mkdirSync(join(agent, 'npm', 'node_modules', 'pi-ssh-remote'), { recursive: true });
  mkdirSync(join(agent, 'git'), { recursive: true });
  const h = await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.equal(lstatSync(join(agent, 'npm')).isSymbolicLink(), true, 'main — на общем корне');
  assert.ok(existsSync(join(root, '.store', 'npm', 'node_modules', 'pi-ssh-remote')));
  const snaps = readdirSync(join(root, '.store')).filter((n) => n.startsWith('npm.from-'));
  assert.equal(snaps.length, 1, 'лишняя копия окружения — снимок хранилища');
  assert.ok(h.log.includes('invalidate'));
});

test('включение хранилища: у main своего содержимого нет — симлинки ставятся после окружения', async () => {
  const { root, agent } = rootWithOwnRoots();
  await storeRun(storeCr({ view: 'store-op' }), root, agent);
  assert.equal(lstatSync(join(agent, 'npm')).isSymbolicLink(), true);
  assert.ok(existsSync(join(root, '.store', 'npm', 'node_modules', 'pi-zentui')), 'своё содержимое окружения стало общим');
});

test('выключение хранилища на окружении основной агент не трогает', async () => {
  const { root, agent, env } = rootWithOwnRoots();
  const store = join(root, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  mkdirSync(join(store, 'git'), { recursive: true });
  mkdirSync(join(store, 'models'), { recursive: true });
  writeFileSync(join(store, 'models', 'models.json'), '{"providers":{}}');
  rmSync(join(env, 'npm'), { recursive: true });
  rmSync(join(env, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(env, 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(env, 'git'), 'dir');
  symlinkSync(join(store, 'npm'), join(agent, 'npm'), 'dir');
  const h = await storeRun(storeCr({ view: 'store-op', store: true, storeRoots: true }), root, agent);
  assert.equal(lstatSync(join(env, 'npm')).isDirectory(), true);
  assert.equal(lstatSync(join(agent, 'npm')).isSymbolicLink(), true, 'main остаётся на общем корне');
  assert.deepEqual(h.log.filter((l) => l.startsWith('storeInstallSources')), []);
});
