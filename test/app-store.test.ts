import { test } from 'node:test';
import assert from 'node:assert';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeAgentKey, storeRootSnapshotName } from '../src/store.js';
import { run, type RunDeps } from '../src/run.js';
import type { CmdResult, RunFn } from '../src/cmd.js';
import type { Term } from '../src/terminal.js';
import { saveAppSettings, DEFAULT_APP_SETTINGS } from '../src/appsettings.js';
import { t } from '../src/i18n.js';

const dirs: string[] = [];
function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pienv-'));
  dirs.push(dir);
  return dir;
}

/** Корень с закреплённым языком (урок CI 0.2.4/0.2.6) и одним окружением. */
function root(): string {
  const dir = tmpDir();
  mkdirSync(join(dir, 'e0'));
  saveAppSettings(dir, { ...DEFAULT_APP_SETTINGS, language: 'ru' });
  return dir;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); } );

interface Launch { cmd: string; args: string[]; agentDir: string }

/** Процесс, который сразу «успешно» завершается; вызовы записываются в лог. */
function okCmd(log: Launch[]): RunFn {
  return (cmd, args, timeoutMs, opts = {}) => {
    log.push({ cmd, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
}

/**
 * Реальный цикл `run()` на фейковом терминале. `agent` — каталог main-агента,
 * в котором лежат пакеты (он же источник каталога формы).
 */
async function drive(keys: string[], agent: string, deps: RunDeps = {}): Promise<{ painted: string[]; launches: Launch[]; rt: string }> {
  const rt = root();
  const saved = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agent;
  const launches: Launch[] = [];
  const painted: string[] = [];
  let cursor = 0;
  const term: Term = {
    noColor: true,
    start() {},
    stop() {},
    width: () => 100,
    height: () => 24,
    key: async () => keys[(cursor = cursor + 1) - 1] ?? 'ctrlc',
    onResize() {},
    paint(patch) {
      if (patch.kind === 'full') painted.push(patch.lines.join('\n'));
      else painted.push(patch.rows.map((r) => r.text).join('\n'));
      return true;
    },
    screenKnown: () => true,
    copy() {},
  };
  try {
    await run(rt, term, { cmd: okCmd(launches), agentDir: agent, ...deps });
  } finally {
    if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = saved;
  }
  return { painted, launches, rt };
}

/** Тот же цикл `run()`, но корень создаётся заранее (нужно для «включить, потом сломать»). */
async function driveAt(rt: string, keys: string[], agent: string, runFn?: RunFn, deps?: RunDeps): Promise<{ painted: string[]; launches: Launch[]; rt: string }> {
  const launches: Launch[] = [];
  const painted: string[] = [];
  let cursor = 0;
  const term: Term = {
    noColor: true, start() {}, stop() {}, width: () => 100, height: () => 24,
    key: async () => keys[(cursor = cursor + 1) - 1] ?? 'ctrlc',
    onResize() {},
    paint(patch) { if (patch.kind === 'full') painted.push(patch.lines.join('\n')); else painted.push(patch.rows.map((r) => r.text).join('\n')); return true; },
    screenKnown: () => true, copy() {},
  };
  const saved = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agent;
  try { await run(rt, term, { cmd: runFn ?? okCmd(launches), agentDir: agent, ...deps }); }
  finally { if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = saved; }
  return { painted, launches, rt };
}

function driveWithRoot(rt: string, keys: string[], agent: string): Promise<{ painted: string[]; launches: Launch[]; rt: string }> {
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  mkdirSync(join(rt, 'e0', 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  // «установлен» без package.json — pi-env не разобрал бы пакет и считал бы его без файлов
  writeFileSync(join(rt, 'e0', 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  return driveAt(rt, keys, agent);
}

/** main-агент с пакетом в настройках — список вкладки «Расширения» непустой. */
function agentWithPackage(): string {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  mkdirSync(join(agent, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(agent, 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  writeFileSync(join(agent, 'npm', 'package.json'), JSON.stringify({ dependencies: { 'pi-zentui': '1.0.0' } }));
  return agent;
}

const piLaunch = (l: Launch): boolean => l.cmd === 'pi';

// Требуемые планом e2e пакетного среза: включение из UI, починка по `R`, выключение.
test('сквозной: включение хранилища в форме — корни окружения становятся симлинками на хранилище', async () => {
  const agent = agentWithPackage();
  const rt0 = tmpDir();
  const { rt, painted } = await driveWithRoot(rt0, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const env = join(rt, 'e0');
  assert.ok(lstatSync(join(env, 'npm')).isSymbolicLink(), painted.join('\n').slice(-1200));
  assert.ok(lstatSync(join(env, 'git')).isSymbolicLink());
  assert.equal(readlinkSync(join(env, 'npm')), join(rt, '.store', 'npm'));
  assert.ok(existsSync(join(rt, '.store', 'npm', 'node_modules', 'pi-zentui')), 'своё содержимое переехало в хранилище');
});

test('сквозной: «R» чинит битый симлинк пакетного корня и снимает ⚠ в списке', async () => {
  const agent = agentWithPackage();
  const rt0 = tmpDir();
  // включаем хранилище, затем ломаем симлинк вручную (pi-env видит «broken»)
  const { rt } = await driveWithRoot(rt0, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const env = join(rt, 'e0');
  unlinkSync(join(env, 'npm'));
  symlinkSync(join(rt, '.store', 'gone'), join(env, 'npm'), 'dir');
  const { painted } = await driveAt(rt, ['down', 'r', 'ctrlc'], agent);
  assert.equal(lstatSync(join(env, 'npm')).isSymbolicLink(), true, painted.join('\n').slice(-1200));
  assert.equal(readlinkSync(join(env, 'npm')), join(rt, '.store', 'npm'));
  assert.ok(painted.some((f) => f.includes(t('ru', 'status.store-repaired'))), painted.join('\n').slice(-1200));
});

// Висячая ссылка реестра (<store>/settings.json → отсутствующая цель): починки из TUI нет —
// pi install переписывает реестр только когда каталог цели на месте (иначе выходит 0 и не
// пишет ничего). `R` обязан снять ссылку, создать обычный файл и донести в него объявления
// связанных окружений — тот же mergeStoreRegistry, что при первом включении.
test('сквозной: «R» чинит висячую ссылку реестра — обычный файл + объявления связанных окружений', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:e2e-reg-pkg'] }));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'e2e-reg-pkg'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'e2e-reg-pkg', 'package.json'),
    JSON.stringify({ name: 'e2e-reg-pkg', version: '1.0.0' }));
  writeFileSync(join(store, 'npm', 'package.json'), JSON.stringify({ dependencies: { 'e2e-reg-pkg': '1.0.0' } }));
  mkdirSync(join(store, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(rt, 'e0', 'git'), 'dir');
  symlinkSync(join(store, 'gone', 'settings.json'), join(store, 'settings.json'));
  const { painted } = await driveAt(rt, ['down', 'r', 'ctrlc'], agent);
  const reg = join(store, 'settings.json');
  const frames = painted.join('\n');
  assert.equal(lstatSync(reg).isSymbolicLink(), false, frames.slice(-1500));
  const value = JSON.parse(readFileSync(reg, 'utf8')) as { packages?: string[] };
  // объявление связанного e0; основной агент не связан — его объявление не донесено
  assert.deepEqual(value.packages, ['npm:e2e-reg-pkg'], frames.slice(-1500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'status.registry-restored'))), frames.slice(-2500));
  // после починки вкладка «Расширения» показывает реестр, а не «не читается»
  const { painted: painted2 } = await driveAt(rt, ['tab', 'ctrlc'], agent);
  const frames2 = painted2.join('\n');
  assert.ok(frames2.includes('e2e-reg-pkg'), frames2.slice(-2500));
  assert.ok(!frames2.includes(t('ru', 'ext.store.registry-broken')), frames2.slice(-2500));
  // объявление связанного окружения попало в реестр — сводка разрывов не появляется
  assert.ok(!frames2.includes(t('ru', 'ext.store.gaps', { n: 1 })), frames2.slice(-2500));
});

// Петля ссылок реестра (ELOOP: settings.json -> loop-b -> settings.json) — тот же класс
// dangling, что и висячая ссылка на отсутствующую цель: запись по петле невозможна, но у
// ссылки нет содержимого, поэтому `R` снимает петлю и создаёт обычный файл — рапорт
// «восстановлен» здесь правда.
test('сквозной: «R» чинит петлю ссылок реестра — файл восстановлен и status.registry-restored', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:e2e-loop-pkg'] }));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'e2e-loop-pkg'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'e2e-loop-pkg', 'package.json'),
    JSON.stringify({ name: 'e2e-loop-pkg', version: '1.0.0' }));
  writeFileSync(join(store, 'npm', 'package.json'), JSON.stringify({ dependencies: { 'e2e-loop-pkg': '1.0.0' } }));
  mkdirSync(join(store, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(rt, 'e0', 'git'), 'dir');
  // петля: settings.json -> loop-b -> settings.json
  symlinkSync('loop-b', join(store, 'settings.json'), 'file');
  symlinkSync('settings.json', join(store, 'loop-b'), 'file');
  const { painted } = await driveAt(rt, ['down', 'r', 'ctrlc'], agent);
  const reg = join(store, 'settings.json');
  const frames = painted.join('\n');
  assert.equal(lstatSync(reg).isSymbolicLink(), false, frames.slice(-1500));
  const value = JSON.parse(readFileSync(reg, 'utf8')) as { packages?: string[] };
  // объявление связанного e0 донесено в восстановленный реестр
  assert.deepEqual(value.packages, ['npm:e2e-loop-pkg'], frames.slice(-1500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'status.registry-restored'))), frames.slice(-2500));
  // хвост двухузловой петли снят вместе с реестром: без этого loop-b висел бы
  // симлинком на восстановленный обычный файл
  assert.equal(existsSync(join(store, 'loop-b')), false, 'хвост петли не остаётся в хранилище');
});

// `R` на здоровом реестре молчит: файл не тронут и рапорта «восстановлен» нет —
// repairStoreRegistry no-op для всего, кроме висячей ссылки.
test('сквозной: «R» на здоровом реестре файл не трогает и молчит', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:e2e-reg-pkg'] }));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm'), { recursive: true });
  mkdirSync(join(store, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(rt, 'e0', 'git'), 'dir');
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:e2e-reg-pkg'] }));
  const before = readFileSync(join(store, 'settings.json'), 'utf8');
  const { painted } = await driveAt(rt, ['down', 'r', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.equal(readFileSync(join(store, 'settings.json'), 'utf8'), before);
  assert.ok(!frames.includes(t('ru', 'status.registry-restored')), frames.slice(-2500));
  assert.ok(!frames.includes(t('ru', 'status.store-repaired')), frames.slice(-2500));
});

// Путь хранилища не читается (chmod 000 на <root>/.store): связь окружения не оборвана —
// она цела, но нечитаем (`existsSync` гасил EACCES как «нет», и связь выглядела битой).
// `R` не имеет права рапортовать восстановление (он пересоздал бы заведомо верный
// симлинк): он сообщает, что хранилище не читается. Под root права не работают —
// такой прогон там не выполняется.
test('сквозной: «R» на нечитаемом хранилище не рапортует восстановление', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm'), { recursive: true });
  mkdirSync(join(store, 'git'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  symlinkSync(join(store, 'git'), join(rt, 'e0', 'git'), 'dir');
  try {
    chmodSync(store, 0o000);
    const { painted } = await driveAt(rt, ['down', 'r', 'ctrlc'], agent);
    const frames = painted.join('\n');
    assert.ok(painted.some((f) => f.includes(t('ru', 'status.store-unreadable'))), frames.slice(-2500));
    assert.ok(!painted.some((f) => f.includes(t('ru', 'status.store-repaired'))), frames.slice(-2500));
    // связь не «восстановлена», а осталась целой: симлинки на месте
    assert.equal(readlinkSync(join(rt, 'e0', 'npm')), join(store, 'npm'));
  } finally {
    chmodSync(store, 0o755);
  }
});

test('сквозной: выключение хранилища возвращает окружению обычные копии корней', async () => {
  const agent = agentWithPackage();
  const rt0 = tmpDir();
  await driveWithRoot(rt0, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const { rt } = await driveAt(rt0, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const env = join(rt, 'e0');
  assert.equal(lstatSync(join(env, 'npm')).isSymbolicLink(), false);
  assert.ok(existsSync(join(env, 'npm')), 'копия содержимого на месте');
});

// Пакет удалён из хранилища, а объявление окружения осталось: окружение обязано быть помечено,
// а не тихо потерять расширения.
test('сквозной: объявленного в хранилище пакета нет — окружение помечено ⚠', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:pkg-gone'] }));
  mkdirSync(join(rt, '.store', 'npm'), { recursive: true });
  symlinkSync(join(rt, '.store', 'npm'), join(rt, 'e0', 'npm'), 'dir');
  writeFileSync(join(rt, '.store', 'settings.json'), JSON.stringify({ packages: [] }));
  const { painted } = await driveAt(rt, ['down', 'ctrlc'], agent);
  assert.ok(painted.some((f) => f.includes(t('ru', 'envs.problem.missing', { v: 'npm:pkg-gone' }))), painted.join('\n').slice(-2500));
});

// Живой прогон: после чистки последнего пакета pi оставил `{"packages": []}`, и вкладка
// заявила «хранилище не подключено» с подсказкой «включите хранилище» — пользователь шёл
// включать уже включённое. То же состояние даёт `X` по последнему пакету.
test('сквозной: пустой реестр включённого хранилища — «реестр пуст», не «не подключено»', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm'), { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
  const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty'))), frames.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty.hint'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.empty'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.hint.store-off'))), frames.slice(-2500));
});

// Тот же пустой реестр, но общего пакетного корня нет: причина — корень, и лечит её `R`
// на окружении, а не форма включения хранилища. Окружение обязано быть СВЯЗАНО с корнем
// (ссылка висит, каталога хранилища нет → состояние `broken`): иначе `R` на таком окружении
// ничего не чинит, и подсказка про `R` была бы ложью (ср. тест «читаемый реестр, но ни связей,
// ни общего корня»).
test('сквозной: пустой реестр без общего корня — вкладка говорит про корень', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes('⚠ ' + t('ru', 'ext.store.noroot'))), frames.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.noroot.hint'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.hint.store-off'))), frames.slice(-2500));
});

// Включение хранилища в том же прогоне: `<store>/npm` появляется уже после старта цикла,
// и вкладка обязана видеть свежий факт, а не снимок запуска, иначе сразу после «включил»
// она говорит «не подключено» / «нет общего корня».
test('сквозной: включил хранилище — вкладка не зовёт включать уже включённое', async () => {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({}));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  const rt0 = tmpDir();
  writeFileSync(join(rt0, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt0, 'e0'), { recursive: true });
  writeFileSync(join(rt0, 'e0', 'settings.json'), JSON.stringify({}));
  // ↓ — e0, e — правка, ↓×3 — строка «Хранилище», Enter+Enter — включить, Esc — из формы, TAB — «Расширения»
  const { painted, rt } = await driveAt(rt0, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'esc', 'tab', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(lstatSync(join(rt, 'e0', 'npm')).isSymbolicLink(), `хранилище должно включиться: ${frames.slice(-2500)}`);
  // Включение пишет реестр хранилища даже без объявленных пакетов — поэтому сразу после
  // «включил» вкладка говорит «реестр пуст», а не «хранилище не подключено»
  assert.ok(existsSync(join(rt, '.store', 'settings.json')), `реестра хранилища нет: ${frames.slice(-2500)}`);
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.empty'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.hint.store-off'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.noroot'))), frames.slice(-2500));
});

// Ручная правка каталога хранилища: файл реестра удалён, а связь окружения живая
// (`e0/npm → <store>/npm`, форма говорит «общие каталоги»). Подсказка «включите хранилище»
// здесь лжёт: при связи `linked` Enter строки «Хранилище» связь выключает.
test('сквозной: реестр удалён вручную при живой связи — вкладка не зовёт включать', async () => {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({}));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  const rt0 = tmpDir();
  writeFileSync(join(rt0, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt0, 'e0'), { recursive: true });
  writeFileSync(join(rt0, 'e0', 'settings.json'), JSON.stringify({}));
  const { rt } = await driveAt(rt0, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  assert.ok(lstatSync(join(rt, 'e0', 'npm')).isSymbolicLink(), 'хранилище включено');
  unlinkSync(join(rt, '.store', 'settings.json'));
  const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty'))), frames.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty.hint'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.hint.store-off'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.empty'))), frames.slice(-2500));
});

// Ручная порча хранилища: `<store>/settings.json` — симлинк на удалённую цель. По `statSync`
// такого файла «нет», и без отдельного состояния вкладка звала бы включить хранилище, которое
// включено (общий каталог пакетов на месте).
test('сквозной: реестр хранилища — висячая ссылка: вкладка говорит про ссылку, а не про выключение', async () => {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({}));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  mkdirSync(join(rt, '.store', 'npm'), { recursive: true });
  // окружение связано с общими корнями: хранилище включено, и именно это отличает
  // нечитаемый реестр от «хранилища не подключено»
  symlinkSync(join(rt, '.store', 'npm'), join(rt, 'e0', 'npm'), 'dir');
  symlinkSync(join(rt, '.store', 'gone.json'), join(rt, '.store', 'settings.json'));
  const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken'))), frames.slice(-2500));
  // каталог цели (`<store>`) на месте → pi install действительно пересоздаст реестр по ссылке,
  // поэтому подсказка установки здесь честна, и цель ссылки показана
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty.hint'))), frames.slice(-2500));
  // путь правая колонка обрезает по своей ширине, поэтому проверяются метка и характерный кусок цели
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken.path', { v: '' })) && f.includes('/.store/gone.json')), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.hint.store-off'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.empty'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty'))), frames.slice(-2500));
});

// Тот же оборванный реестр, но каталога цели нет: проверено на настоящем pi 1.7.0 — `pi install`
// завершается кодом 0 с «Installed» и не создаёт ни реестра, ни файлов пакета. Значит подсказка
// «＋ Установить» здесь была бы ложью. Это состояние (`dangling`) чинит `R` на вкладке
// «Окружения» (storeRegistryDanglingLink → repairStoreRegistry), поэтому вкладка советует R,
// а не ручную работу, и показывает цель.
test('сквозной: реестр — ссылка в отсутствующий каталог: подсказка про R, а не про ручную починку', async () => {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({}));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  mkdirSync(join(rt, '.store', 'npm'), { recursive: true });
  symlinkSync(join(rt, '.store', 'npm'), join(rt, 'e0', 'npm'), 'dir');
  symlinkSync(join(rt, '.store', 'gone', 'settings.json'), join(rt, '.store', 'settings.json'));
  const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken'))), frames.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken.hint-repair'))), frames.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken.path', { v: '' })) && f.includes('/.store/gone/settings')), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken.hint'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty.hint'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.empty'))), frames.slice(-2500));
});

// Нечитаемый реестр — это НЕ пустой реестр. Разрыв реестра утверждает «окружения согласны, а в
// хранилище этого объявления нет», чего по оборванной ссылке не знать нельзя. До правки кадр
// ставил «Пакетов вне хранилища: N» рядом с «Реестр хранилища не читается», а `S` открывал
// приведение и запускал `pi install` в `<store>` — по проверенному на pi 1.7.0 поведению при
// отсутствующем каталоге цели он выходит 0 и не пишет ничего, то есть рапорт «Реестр хранилища
// приведён» был бы ложью. Поэтому при `broken` разрывов не публикуется и вход `S` закрыт.
test('сквозной: нечитаемый реестр — разрывы не публикуются, приводить нечем', async () => {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({}));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  // файлы пакета в хранилище есть, объявление у окружения тоже — то есть без правки на
  // нечитаемом реестре получился бы ровно один разрыв
  const pkg = join(store, 'npm', 'node_modules', 'probe-ext');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'probe-ext', version: '1.0.0' }));
  const dir = join(rt, 'e0');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ packages: ['npm:probe-ext'] }));
  symlinkSync(join(store, 'npm'), join(dir, 'npm'), 'dir');
  // реестр — висячая ссылка в отсутствующий каталог: установка в `<store>` ничего не напишет
  symlinkSync(join(store, 'gone', 'settings.json'), join(store, 'settings.json'), 'file');

  const launches: Launch[] = [];
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  // TAB — вкладка, S — попытка открыть приведение, два Enter — подтверждение, ↓×2 — финал команды
  const { painted } = await driveAt(rt, ['tab', 'S', 'enter', 'enter', 'down', 'down', 'ctrlc'], agent, cmd);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.gaps', { n: 1 }))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.gap.title', { n: 1 }))), 'вход S не открывается: ' + frames.slice(-2500));
  assert.equal(launches.filter((l) => piLaunch(l) && l.args[0] === 'install').length, 0,
    'в хранилище не запускается установка, которую нечем довести: ' + JSON.stringify(launches));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'status.registry-repaired', { winner: 'npm:probe-ext', name: 'npm:probe-ext' }))), frames.slice(-2500));
});

// Битое СОДЕРЖИМОЕ реестра (читаемый файл, но неразобранное) — не «реестр пуст» и не повод
// для разрывов: absence объявлений недоказуема, а `pi install` в `<store>` по битому файлу
// выходит кодом 0 с «Installed» и ничего не перезаписывает (проверено на pi 1.8.0). Вкладка
// говорит «не читается» с путём и причиной, разрывы не публикуются, приведение не запускается.
test('сквозной: битый реестр — вкладка говорит «не читается» с причиной, разрывы не публикуются', async () => {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({}));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  // файлы пакета в хранилище есть, объявление у окружения тоже — то есть при разобранном
  // реестре получился бы ровно один разрыв
  const pkg = join(store, 'npm', 'node_modules', 'probe-ext');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'probe-ext', version: '1.0.0' }));
  const dir = join(rt, 'e0');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ packages: ['npm:probe-ext'] }));
  symlinkSync(join(store, 'npm'), join(dir, 'npm'), 'dir');
  // реестр читается как файл, но не разбирается
  writeFileSync(join(store, 'settings.json'), '{ не json');

  const launches: Launch[] = [];
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  // ↓ — выбрать e0 (инфо-панель окружения: ложный «пропавший» пакет был бы виден здесь),
  // TAB — вкладка, S — попытка открыть приведение, два Enter — подтверждение
  const { painted } = await driveAt(rt, ['down', 'tab', 'S', 'enter', 'enter', 'down', 'down', 'ctrlc'], agent, cmd);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes('⚠ ' + t('ru', 'ext.store.registry-broken'))), frames.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken.path', { v: join(store, 'settings.json') }))), frames.slice(-2500));
  // причина — текст сбоя разбора под существующей подписью (словарная строка целиком с {v}
  // в кадре не встречается: подстановка делает t())
  assert.ok(painted.some((f) => f.includes(t('ru', 'envs.problem.settings').split('{')[0].trim())), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty'))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.gaps', { n: 1 }))), frames.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.gap.title', { n: 1 }))), 'вход S не открывается: ' + frames.slice(-2500));
  assert.equal(launches.filter((l) => piLaunch(l) && l.args[0] === 'install').length, 0,
    'в хранилище не запускается установка, которую нечем довести: ' + JSON.stringify(launches));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'status.registry-repaired', { winner: 'npm:probe-ext', name: 'npm:probe-ext' }))), frames.slice(-2500));
  // битый реестр не доказывает, что пакет «не в хранилище»: ложного ⚠ у окружения нет
  assert.ok(!painted.slice(0, 2).some((f) => f.includes(t('ru', 'envs.problem.missing', { v: 'npm:probe-ext' }))),
    'ложный «пропавший пакет»: ' + painted.slice(0, 2).join('\n').slice(-2500));
});

// Факт о файле реестра обязан перечитываться вместе с каталогом, а не только на старте: иначе
// после операции, которая убирает <store>/settings.json, вкладка продолжала бы говорить
// «реестр пуст» про несуществующий реестр. Фейковый `cmd` убирает файл следом за `pi remove` —
// так же выглядит ручная чистка каталога хранилища или переезд PI_ENV_STORE между командами.
test('сквозной: файл реестра исчез во время работы — вкладка переходит на «не подключено»', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  const regFile = join(store, 'settings.json');
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-gone-ext'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'pi-gone-ext', 'package.json'),
    JSON.stringify({ name: 'pi-gone-ext', version: '1.0.0' }));
  writeFileSync(regFile, JSON.stringify({ packages: ['npm:pi-gone-ext'] }));
  const launches: Launch[] = [];
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    if (args[0] === 'remove') unlinkSync(regFile);
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  // TAB — вкладка, X по строке пакета, Enter — подтверждение, ↓×2 — время финалу команды
  const { painted } = await driveAt(rt, ['tab', 'x', 'enter', 'down', 'down', 'ctrlc'], agent, cmd);
  const frames = painted.join('\n');
  assert.equal(launches.filter((l) => piLaunch(l) && l.args[0] === 'remove').length, 1, frames.slice(-2500));
  assert.ok(!existsSync(regFile), 'реестр обязан исчезнуть в ходе прогона');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.empty'))), frames.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.hint.store-off'))), frames.slice(-2500));
  // и никакой ветки «реестр пуст»: файла реестра больше нет
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.registry-empty'))), frames.slice(-2500));
});

// Каталог хранилища без прав на чтение (chmod 000 на <root>/.store): путь не читается, но
// каталог существует. Вкладка обязана сказать, что реестр не читается, — «Хранилище не
// подключено / включите хранилище» отправило бы пользователя включать уже включённое и скрыло
// бы настоящую причину. Снимок — тот, что run() считает при chmod 000: связей нет (e0 со своими
// корнями), `storeRootExists` false (stat по пути тоже падает). Под root права не работают
// (root их игнорирует) — такой прогон там не выполняется.
test('сквозной: каталог хранилища без прав — вкладка говорит «реестр не читается», а не «не подключено»', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm'), { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
  try {
    chmodSync(store, 0o000);
    const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agent);
    const frames = painted.join('\n');
    assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.registry-broken'))), frames.slice(-2500));
    assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.empty'))), frames.slice(-2500));
    assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.hint.store-off'))), frames.slice(-2500));
    assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.noroot'))), frames.slice(-2500));
  } finally {
    // без восстановления прав очистка tmpDir (rmSync) не смогла бы войти в каталог
    chmodSync(store, 0o755);
  }
});

// Частичные права: `<store>/npm` не читается (chmod 000), реестр читается. Связь цела
// (stat на последнем компоненте не требует прав на цель), а обход дерева падает в EACCES:
// «нет файлов» было бы неправдой — файлы могут быть на месте, просто нечитаемы, а
// переустановка прав не чинит. Строка говорит «каталог не читается», Enter молчит.
// Под root права не работают — такой прогон там не выполняется.
test('сквозной: нечитаемый каталог пакета — «каталог не читается» вместо «нет файлов», Enter не переустанавливает', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  writeFileSync(join(store, 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  const storeNpm = join(store, 'npm');
  try {
    chmodSync(storeNpm, 0o000);
    // tab → вкладка «Расширения» (строка 0 — пакет), Enter по ней — не должен запустить
    // ни `pi install`, ни `pi update`: переустановка прав не чинит
    const { painted, launches } = await driveAt(rt, ['tab', 'enter', 'ctrlc'], agent);
    const frames = painted.join('\n');
    assert.ok(frames.includes(t('ru', 'ext.store.unreadable.row')), frames.slice(-2500));
    assert.ok(!frames.includes(t('ru', 'ext.store.nofiles.row')), frames.slice(-2500));
    const storeCmds = launches.filter((l) => piLaunch(l) && (l.args[0] === 'install' || l.args[0] === 'update'));
    assert.deepEqual(storeCmds, [], painted.join('\n').slice(-2000));
  } finally {
    // без восстановления прав очистка tmpDir (rmSync) не смогла бы войти в каталог
    chmodSync(storeNpm, 0o755);
  }
});

test('сквозной прогон: обновление пакета с вкладки идёт в каталог хранилища', async () => {
  const agent = agentWithPackage();
  // TAB — вкладка «Расширения», Enter по первой строке пакета → `pi update <source>`
  const { launches, painted, rt } = await drive(['tab', 'enter', 'ctrlc'], agent);
  const upd = launches.filter((l) => piLaunch(l) && l.args[0] === 'update');
  assert.ok(upd.length >= 1, painted.join('\n'));
  assert.ok(upd.every((l) => l.agentDir === join(rt, '.store')), JSON.stringify(upd));
});

// Реестр хранилища помнит пакет, а объявлений не осталось ни у кого (окружение уехало
// в корзину / снята отметка) — вкладка помечает его и предлагает убрать из реестра.
test('сквозной: осиротевший пакет помечен, X убирает его из реестра хранилища', async () => {
  const agent = agentWithPackage(); // main объявляет pi-zentui — осиротевший пакет не его
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-orphan-ext'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'pi-orphan-ext', 'package.json'),
    JSON.stringify({ name: 'pi-orphan-ext', version: '1.0.0' }));
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-orphan-ext'] }));
  const { painted, launches } = await driveAt(rt, ['tab', 'x', 'enter', 'ctrlc'], agent);
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.orphan'))), painted.join('\n').slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.orphans', { n: 1 }))), painted.join('\n').slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.orphan-unused'))), painted.join('\n').slice(-2500));
  const rem = launches.filter((l) => piLaunch(l) && l.args[0] === 'remove');
  assert.equal(rem.length, 1, JSON.stringify(launches));
  assert.deepEqual(rem[0].args, ['remove', 'npm:pi-orphan-ext']);
  assert.equal(rem[0].agentDir, store, 'pi remove идёт в каталог хранилища, не в окружение');
});

// Пометка появилась, а чистка осталась ручной: N осиротевших — N циклов «X → Enter» и N
// процессов pi. Одна строка под кнопками убирает всех очередью `pi remove` в каталог
// хранилища, с одним подтверждением и списком убираемого.
test('сквозной: строка «Убрать осиротевшие пакеты» убирает всех очередью pi remove', async () => {
  const agent = agentWithPackage(); // main объявляет pi-zentui — он осиротевшим не считается
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  for (const name of ['pi-orphan-a', 'pi-orphan-b']) {
    const dir = join(store, 'npm', 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    // «установлен» без package.json — список вкладки не разобрал бы пакет
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  }
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-orphan-a', 'npm:pi-orphan-b'] }));
  // TAB — «Расширения»; ↓×4 — строка чистки (пакеты 0-1, «Обновить все» 2, «Установить» 3);
  // Enter — подтверждение, Enter — очередь.
  const { painted, launches } = await driveAt(rt, ['tab', 'down', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'btn.purge-orphans', { n: 2 }))), frames.slice(-3000));
  assert.ok(painted.some((f) => f.includes(t('ru', 'busy.purge-confirm', { n: 2 }))), frames.slice(-3000));
  // очередь — фоновая: выход `run()` её не ждёт, даём ей дойти до конца
  await new Promise((r) => setTimeout(r, 20));
  const rem = launches.filter((l) => piLaunch(l) && l.args[0] === 'remove');
  assert.deepEqual(rem.map((l) => l.args), [['remove', 'npm:pi-orphan-a'], ['remove', 'npm:pi-orphan-b']], JSON.stringify(launches));
  assert.ok(rem.every((l) => l.agentDir === store), 'pi remove идёт в каталог хранилища');
  assert.ok(painted.some((f) => f.includes(t('ru', 'status.orphans-removed', { n: 2 }))), frames.slice(-3000));
});

// Провал одного `pi remove` обязан остановить очередь: остаток остаётся осиротевшим,
// то есть видимым и доступным для повтора (та же идемпотентность, что и у докадки реестра).
test('сквозной: провал pi remove останавливает чистку осиротевших', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  const names = ['pi-orphan-a', 'pi-orphan-b', 'pi-orphan-c'];
  for (const name of names) {
    const dir = join(store, 'npm', 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  }
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: names.map((n) => 'npm:' + n) }));
  let removes = 0;
  const runFn: RunFn = (cmd, args, timeoutMs, opts = {}) => {
    const launch: Launch = { cmd, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' };
    launches.push(launch);
    if (args[0] === 'remove') {
      removes++;
      if (removes === 2) {
        return Promise.resolve({ ok: false, stdout: '', stderr: 'boom', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
      }
    }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  const launches: Launch[] = [];
  // ↓×5 — строка чистки: пакеты 0-2, «Обновить все» 3, «Установить» 4, чистка 5
  const { painted } = await driveAt(rt, ['tab', 'down', 'down', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent, runFn);
  await new Promise((r) => setTimeout(r, 20));
  const rem = launches.filter((l) => piLaunch(l) && l.args[0] === 'remove');
  assert.equal(rem.length, 2, 'третий пакет после провала второго убирать нельзя: ' + JSON.stringify(rem));
  assert.ok(painted.join('\n').includes(t('ru', 'status.orphans-partial', { done: 1, n: 3 })), painted.join('\n').slice(-3000));
});

// Файл, который pi не разберёт (trailing commas): терпимый парсер видит объявления (осиротевшие
// видны, строка чистки существует), а pi считает файл пустым — `pi remove` отвечает
// «No matching package found» и выходит кодом 1 (честный провал, но в статус очереди попал бы
// stack из stderr pi; тот же класс, что guard нечитаемого реестра). Команды не запускаются,
// причина звучит: осиротевшие остаются видимыми, повтор операции идемпотентен после починки файла.
test('сквозной: чистка осиротевших при реестре, который pi не разберёт — ноль pi remove, причина в статусе', async () => {
  const agent = agentWithPackage(); // main объявляет pi-zentui — он осиротевшим не считается
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  for (const name of ['pi-orphan-a', 'pi-orphan-b']) {
    const dir = join(store, 'npm', 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  }
  // Терпимый парсер видит оба объявления (осиротевшие видны, строка чистки есть), pi — не разбирает файл вовсе.
  const raw = '{\n  "packages": ["npm:pi-orphan-a", "npm:pi-orphan-b"],\n}\n';
  writeFileSync(join(store, 'settings.json'), raw);
  // ↓×4 — строка чистки (пакеты 0-1, «Обновить все» 2, «Установить» 3).
  const { painted, launches } = await driveAt(rt, ['tab', 'down', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  await new Promise((r) => setTimeout(r, 20));
  const frames = painted.join('\n');
  const rem = launches.filter((l) => piLaunch(l) && l.args[0] === 'remove');
  assert.deepEqual(rem, [], 'чистка при реестре, который pi не разберёт, pi remove не запускает: ' + JSON.stringify(launches));
  assert.ok(frames.includes(t('ru', 'status.orphans-partial', { done: 0, n: 2 })), frames.slice(-3000));
  // Кадр режет статус-строку по ширине, а полный текст с причиной длиннее (~99 символов
  // против видимых ~96): проверяется видимое начало — утверждение причины (до «—»).
  const reasonHead = t('ru', 'err.store-registry-unparsable').split(' — ')[0];
  assert.ok(frames.includes(reasonHead), 'причина отказа видна: ' + frames.slice(-3000));
  assert.ok(!frames.includes(t('ru', 'status.orphans-removed', { n: 2 })), 'ложный рапорт чистки: ' + frames.slice(-3000));
  assert.equal(readFileSync(join(store, 'settings.json'), 'utf8'), raw, 'файл реестра не тронут');
});

// ─── чистка снимков-сирот ────────────────────────────────────────────────

// Копии корней, чей владелец уехавший агент (rm -rf, переименование вне TUI) либо легаси-голое
// имя, оседают в `<store>` навсегда: строка чистки показывает их одним действием, а снимок
// записи корзины НЕ сирота — восстановление обязано вернуть и `⚠` конфликта.
test('сквозной: строка «Убрать снимки-сироты» удаляет копии с диска, снимок корзины цел', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
  // Запись корзины «gone»: её ключ (от ИСХОДНОГО пути) обязан защитить снимок.
  mkdirSync(join(rt, '.trash', 'gone@500'), { recursive: true });
  const protectedSnap = storeRootSnapshotName('skills', storeAgentKey(join(rt, 'gone')), 600);
  mkdirSync(join(store, protectedSnap), { recursive: true });
  writeFileSync(join(store, protectedSnap, 'SKILL.md'), '# gone');
  // Легаси-голое имя: владельца нет по определению — сирота.
  mkdirSync(join(store, 'skills.from-gone-700'), { recursive: true });
  writeFileSync(join(store, 'skills.from-gone-700', 'SKILL.md'), '# gone');
  // Ключ уехавшего агента (каталога никогда не существовало) — сирота.
  const vanishedSnap = storeRootSnapshotName('npm', storeAgentKey(join(rt, 'moved-away')), 800);
  mkdirSync(join(store, vanishedSnap), { recursive: true });
  // Реестр пуст: строки — «Обновить все» 0, «Установить» 1, снимки 2.
  const { painted, launches } = await driveAt(rt, ['tab', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'btn.purge-snapshots', { n: 2 }))), frames.slice(-3000));
  assert.ok(painted.some((f) => f.includes(t('ru', 'busy.purge-snapshots-confirm', { n: 2 }))), frames.slice(-3000));
  // Суб-экран показывает жертву: имена уходящих копий и их размеры.
  assert.ok(frames.includes('skills.from-gone-700'), frames.slice(-3000));
  assert.ok(!frames.includes(protectedSnap), 'снимок корзины не показан как жертва: ' + frames.slice(-3000));
  // Удаление — синхронная файловая операция: pi-команд нет вовсе.
  assert.deepEqual(launches.filter(piLaunch), [], JSON.stringify(launches));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!existsSync(join(store, 'skills.from-gone-700')), 'легаси-снимок удалён с диска');
  assert.ok(!existsSync(join(store, vanishedSnap)), 'снимок уехавшего агента удалён с диска');
  assert.ok(existsSync(join(store, protectedSnap)), 'снимок записи корзины цел: восстановление вернёт `⚠`');
  assert.ok(frames.includes(t('ru', 'status.snapshots-removed', { n: 2 })), frames.slice(-3000));
});

// Провал удаления останавливает очередь: остаток остаётся сиротой (видимой строкой с новым N),
// повтор идемпотентен — та же условность, что у чистки осиротевших пакетов.
// Провальный снимок стоит в СЕРЕДИНЕ очереди: удаляемый снимок ПОСЛЕ него обязан остаться
// нетронутым — иначе мутация «убрать break» выжила бы (провал в конце ничего не меняет).
test('сквозной: провал удаления снимка останавливает очередь, остаток виден', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const store = join(rt, '.store');
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
  // Порядок очереди — по метке времени убыв.: 3000 (npm-c), 2000 (skills-a), 1000 (npm-b).
  // npm-c удаляется первым; skills-a содержит каталог без прав — unlink внутри даст EACCES
  // и очередь остановится; npm-b (удаляемый, но ПОСЛЕ провала) обязан остаться нетронутым.
  mkdirSync(join(store, 'npm.from-c-3000'), { recursive: true });
  mkdirSync(join(store, 'skills.from-a-2000', 'locked'), { recursive: true });
  writeFileSync(join(store, 'skills.from-a-2000', 'locked', 'f.txt'), 'x');
  chmodSync(join(store, 'skills.from-a-2000', 'locked'), 0o000);
  mkdirSync(join(store, 'npm.from-b-1000'), { recursive: true });
  try {
    const { painted } = await driveAt(rt, ['tab', 'down', 'down', 'enter', 'enter', 'down', 'ctrlc'], agent);
    await new Promise((r) => setTimeout(r, 20));
    const frames = painted.join('\n');
    assert.ok(!existsSync(join(store, 'npm.from-c-3000')), 'первый снимок очереди удалён');
    assert.ok(existsSync(join(store, 'skills.from-a-2000')), 'провальный снимок цел: остаток видим');
    assert.ok(existsSync(join(store, 'npm.from-b-1000')), 'снимок ПОСЛЕ провала не тронут: очередь остановлена');
    assert.ok(frames.includes(t('ru', 'status.snapshots-partial', { done: 1, n: 3 })), frames.slice(-3000));
    assert.ok(!frames.includes(t('ru', 'status.snapshots-removed', { n: 3 })), 'ложный рапорт полного удаления');
    // После частичной чистки строка остаётся — с новым N (провальный + нетронутый: повтор идемпотентен).
    assert.ok(painted.some((f) => f.includes(t('ru', 'btn.purge-snapshots', { n: 2 }))), frames.slice(-3000));
  } finally {
    chmodSync(join(store, 'skills.from-a-2000', 'locked'), 0o755);
  }
});

// ─── разрешение конфликта источников пакета одним действием ──────────

interface ResolveFixture { rt: string; store: string; agent: string }

/**
 * Корень с включёнными пакетными корнями и конфликтом источников одного пакета:
 * `npm:pi-open-tui` (dev-supo и основной агент) против `npm:pi-open-tui@0.4.6` (dev-vtb).
 * Реестр хранилища стоит на проигравшем источнике — ровно тот случай, когда
 * «просто переписать объявления» оставило бы пакет неустановленным.
 */
function conflictRoot(): ResolveFixture {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ packages: ['npm:pi-open-tui'] }));
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  const pkgDir = join(store, 'npm', 'node_modules', 'pi-open-tui');
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'pi-open-tui', version: '0.4.6' }));
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-open-tui@0.4.6'] }));
  for (const [name, source] of [['dev-supo', 'npm:pi-open-tui'], ['dev-vtb', 'npm:pi-open-tui@0.4.6']]) {
    const dir = join(rt, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'settings.json'),
      JSON.stringify({ theme: 'dark', defaultProvider: 'p', defaultModel: 'm', packages: [source, 'npm:pi-zentui'] }));
    symlinkSync(join(store, 'npm'), join(dir, 'npm'), 'dir');
  }
  return { rt, store, agent };
}

const settingsOf = (dir: string): { theme?: string; packages?: string[] } =>
  JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { theme?: string; packages?: string[] };

// ↑ по вариантам — уникальные источники, отсортированные по строке объявления:
// курсор 0 — актуальный `npm:pi-open-tui`, курсор 1 — закреплённый `npm:pi-open-tui@0.4.6`.
// `S` → Enter — только подтверждение, второй Enter — сама операция (шаг подтверждения обязателен:
// снимаются объявления с общего `<store>` и перезаписываются `settings.json` группы).
const KEYS_RESOLVE = ['tab', 'S', 'enter', 'enter', 'ctrlc'];

test('сквозной: S разрешает конфликт — объявления всех окружений группы и основной агент', async () => {
  const fx = conflictRoot();
  const { painted } = await driveAt(fx.rt, KEYS_RESOLVE, fx.agent);
  const all = painted.join('\n');
  assert.ok(all.includes(t('ru', 'ext.store.conflict', { name: 'npm:pi-open-tui' })), all.slice(0, 1200));
  assert.ok(all.includes(t('ru', 'ext.conflict.hint')), all.slice(0, 1200));
  assert.deepEqual(settingsOf(join(fx.rt, 'dev-vtb')).packages, ['npm:pi-open-tui', 'npm:pi-zentui']);
  assert.deepEqual(settingsOf(join(fx.rt, 'dev-supo')).packages, ['npm:pi-open-tui', 'npm:pi-zentui']);
  assert.deepEqual(settingsOf(fx.agent).packages, ['npm:pi-open-tui'], 'основной агент — тоже в группе');
  assert.equal(settingsOf(join(fx.rt, 'dev-supo')).theme, 'dark', 'прочие поля settings.json сохранены');
});

// Единственный разрушительный путь фичи обязан спрашивать: `X` (просто удаление пакета)
// подтверждение имеет, а `S` снимал пакет с общего `<store>` и переписывал `settings.json`
// всех окружений группы по одному Enter. Одиночный Enter — только подтверждение.
test('сквозной: одиночный Enter — подтверждение без операций и без правок объявлений', async () => {
  const fx = conflictRoot();
  const { painted, launches } = await driveAt(fx.rt, ['tab', 'S', 'enter', 'ctrlc'], fx.agent);
  const all = painted.join('\n');
  assert.ok(all.includes(t('ru', 'ext.conflict.confirm', { v: 'npm:pi-open-tui' })), all.slice(-1500));
  // Что именно уедет из хранилища — видно до применения
  assert.ok(all.includes(t('ru', 'ext.conflict.in-store', { v: 'npm:pi-open-tui@0.4.6' })), all.slice(0, 1500));
  assert.ok(all.includes(t('ru', 'ext.conflict.will-remove', { v: 'npm:pi-open-tui@0.4.6' })), all.slice(0, 1500));
  assert.equal(
    launches.filter((l) => l.cmd === 'pi' && (l.args[0] === 'remove' || l.args[0] === 'install')).length,
    0, JSON.stringify(launches.map((l) => l.args)),
  );
  assert.deepEqual(settingsOf(join(fx.rt, 'dev-vtb')).packages, ['npm:pi-open-tui@0.4.6', 'npm:pi-zentui'],
    'объявления группы не переписаны');
  assert.deepEqual(settingsOf(fx.agent).packages, ['npm:pi-open-tui'], 'основной агент не тронут');
});

test('сквозной: хранилище приводится к победителю — pi remove и pi install в каталог хранилища', async () => {
  const fx = conflictRoot();
  const { launches, painted } = await driveAt(fx.rt, KEYS_RESOLVE, fx.agent);
  const ops = launches.filter((l) => l.cmd === 'pi' && (l.args[0] === 'remove' || l.args[0] === 'install'));
  assert.deepEqual(ops.map((l) => l.args), [
    ['remove', 'npm:pi-open-tui@0.4.6'],
    ['install', 'npm:pi-open-tui'],
  ], JSON.stringify(launches));
  assert.ok(ops.every((l) => l.agentDir === fx.store), JSON.stringify(ops));
  assert.ok(painted.join('\n').includes(t('ru', 'busy.resolving', { name: 'npm:pi-open-tui' })));
});

test('сквозной: после разрешения конфликт исчезает из перечитанного снимка, статус называет победителя', async () => {
  const fx = conflictRoot();
  // Строка пакета: счётчик «N окр.» + ` ⚠ <метка>` — метка различает состояние:
  // конфликт источников — «конфликт источников», разрыв реестра — «не в хранилище»
  // (осиротевший пакет даёт `⚠` перед счётчиком, окружение — в другом месте кадра).
  const usage = t('ru', 'ext.store.usage', { n: 3 });
  const conflictRow = usage + ' ⚠ ' + t('ru', 'ext.store.conflict.row');
  const gapRow = usage + ' ⚠ ' + t('ru', 'ext.store.gap.row.short');
  const before = await driveAt(fx.rt, ['tab', 'ctrlc'], fx.agent);
  assert.ok(before.painted.join('\n').includes(conflictRow), before.painted.join('\n').slice(0, 1500));

  const { painted } = await driveAt(fx.rt, KEYS_RESOLVE, fx.agent);
  assert.ok(painted.join('\n').includes(t('ru', 'status.conflict-resolved', { name: 'npm:pi-open-tui', winner: 'npm:pi-open-tui', envs: 3 })), painted.join('\n').slice(-1200));

  const after = await driveAt(fx.rt, ['tab', 'ctrlc'], fx.agent);
  const frames = after.painted.join('\n');
  assert.ok(!frames.includes(t('ru', 'ext.store.conflict', { name: 'npm:pi-open-tui' })), frames.slice(0, 1500));
  // Маркер на строке меняется вместе с состоянием: победитель не установлен в
  // хранилище (разрыв реестра) — строка говорит «не в хранилище», а не
  // «конфликт источников», и вкладка предлагает привести реестр к объявлениям.
  assert.ok(frames.includes(gapRow), 'разрыв реестра помечен своей меткой');
  assert.ok(!frames.includes(conflictRow), 'метка конфликта не осталась');
  assert.ok(frames.includes(t('ru', 'ext.store.gaps', { n: 2 })), frames.slice(0, 1500));
  assert.ok(!frames.includes(t('ru', 'ext.conflict.hint')), 'подсказки выбора победителя больше нет');
});

// Отмена: процесс в хранилище снимается Esc, и статус честно говорит, что хранилище
// к победителю не приведено (объявления уже переписаны — иначе UI врал бы).
test('сквозной: Esc на экране разрешения снимает pi remove, «⏳ N с» показан', async () => {
  const fx = conflictRoot();
  const launched: Array<{ cmd: string; args: string[]; agentDir: string; signal: AbortSignal }> = [];
  const hang: RunFn = (cmd, args, timeoutMs, opts = {}) => {
    const signal = opts.signal ?? new AbortController().signal;
    launched.push({ cmd, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '', signal });
    return new Promise((resolve) => signal.addEventListener('abort', () => {
      resolve({ ok: false, stdout: '', stderr: '', cancelled: true, timedOut: false, timeoutMs });
    }, { once: true }));
  };
  const { painted } = await driveAt(fx.rt, ['tab', 'S', 'enter', 'enter', 'esc', 'ctrlc'], fx.agent, hang);
  const rem = launched.filter((l) => l.cmd === 'pi' && l.args[0] === 'remove');
  assert.equal(rem.length, 1, JSON.stringify(launched.map((l) => l.args)));
  assert.equal(rem[0].agentDir, fx.store);
  assert.equal(rem[0].signal.aborted, true);
  assert.equal(launched.filter((l) => l.args[0] === 'install').length, 0, 'отменённая операция не ставит победителя');
  const all = painted.join('\n');
  assert.ok(all.includes(t('ru', 'busy.elapsed', { sec: 0 })), all.slice(-1500));
  const cancelled = t('ru', 'status.cancelled', { name: 'npm:pi-open-tui@0.4.6' });
  assert.ok(all.includes(t('ru', 'status.conflict-error', { name: 'npm:pi-open-tui', v: cancelled })), all.slice(-1500));
});

// Победитель уже стоит в реестре хранилища — операций в хранилище не должно быть ни одной
// (иначе «повтор идемпотентен» означало бы переустановку того же пакета).
test('сквозной: победитель уже в реестре хранилища — разрешению не нужны операции в хранилище', async () => {
  const fx = conflictRoot();
  const { painted, launches } = await driveAt(fx.rt, ['tab', 'S', 'down', 'enter', 'enter', 'ctrlc'], fx.agent);
  const ops = launches.filter((l) => l.cmd === 'pi' && (l.args[0] === 'remove' || l.args[0] === 'install'));
  assert.deepEqual(ops.map((l) => l.args), [], JSON.stringify(launches));
  assert.deepEqual(settingsOf(join(fx.rt, 'dev-supo')).packages, ['npm:pi-open-tui@0.4.6', 'npm:pi-zentui']);
  assert.ok(painted.join('\n').includes(t('ru', 'status.conflict-resolved', { name: 'npm:pi-open-tui', winner: 'npm:pi-open-tui@0.4.6', envs: 3 })), painted.join('\n').slice(-1200));
});

// Пакеты разных издателей — не конфликт: действие обязано молчать, иначе `S` переписал бы
// окружению объявления пакета, который оно никогда не просило.
test('сквозной: scoped- и unscoped-объявление одного имени — S ничего не делает', async () => {
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ packages: [] }));
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-open-tui'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'pi-open-tui', 'package.json'),
    JSON.stringify({ name: 'pi-open-tui', version: '1.0.0' }));
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-open-tui'] }));
  const dir = join(rt, 'dev-vtb');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ packages: ['npm:@wangjq4214/pi-open-tui'] }));
  symlinkSync(join(store, 'npm'), join(dir, 'npm'), 'dir');

  const { painted, launches } = await driveAt(rt, ['tab', 'S', 'ctrlc'], agent);
  const all = painted.join('\n');
  assert.ok(all.includes(t('ru', 'ext.title.store')), 'вкладка хранилища открыта, пакет в списке');
  assert.ok(!all.includes(t('ru', 'ext.conflict.title')), 'суб-экран выбора победителя не открыт');
  assert.equal(launches.filter((l) => l.cmd === 'pi').length, 0, JSON.stringify(launches));
  assert.deepEqual(settingsOf(dir).packages, ['npm:@wangjq4214/pi-open-tui'], 'объявление другого пакета не тронуто');
});

// Нечитаемый реестр — не «пустой реестр»: `storeRegistrySources` отдаёт [] без признака ошибки,
// и шаг хранилища `doResolveConflict` слеп (losers не с чем сравнить, needInstall всегда true),
// а pi на недоступном пути завершается кодом 0 с «Installed» и ничего не пишет (pi 1.7.0):
// status.conflict-resolved стал бы ложным рапортом, хранилище — неприведённым, а объявления
// группы переписаны вполсилы. Операция обязана отказать и сказать причину. Строка вкладки
// берётся из снимка: реестр становится нечитаемым ПОСЛЕ загрузки списка ('tab' → reloadCatalog)
// и до нажатия S — тот же внешний chmod между нажатиями.
// Под root права не работают — такой прогон там не выполняется.
test('сквозной: S на конфликте при нечитаемом реестре — операций в хранилище нет, причина в статусе', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const fx = conflictRoot();
  const regFile = join(fx.store, 'settings.json');
  const launches: Launch[] = [];
  let chmodDone = false;
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    // Внешний chmod в окне между загрузкой списка и нажатием S: первый вызов — `npm outdated`
    // нажатия 'tab' (список уже перечитан, реестр ещё читается).
    if (!chmodDone) { chmodDone = true; chmodSync(regFile, 0o000); }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  try {
    const { painted } = await driveAt(fx.rt, KEYS_RESOLVE, fx.agent, cmd);
    assert.ok(chmodDone, 'внешний chmod обязан состояться в ходе прогона');
    const ops = launches.filter((l) => l.cmd === 'pi' && (l.args[0] === 'remove' || l.args[0] === 'install'));
    assert.deepEqual(ops.map((l) => l.args), [], 'pi-команды в нечитаемое хранилище не запускаются: ' + JSON.stringify(launches));
    // Объявления не переписаны: конфликт остаётся видимым, после восстановления доступа операция повторяема
    assert.deepEqual(settingsOf(join(fx.rt, 'dev-vtb')).packages, ['npm:pi-open-tui@0.4.6', 'npm:pi-zentui']);
    assert.deepEqual(settingsOf(join(fx.rt, 'dev-supo')).packages, ['npm:pi-open-tui', 'npm:pi-zentui']);
    assert.deepEqual(settingsOf(fx.agent).packages, ['npm:pi-open-tui'], 'основной агент не тронут');
    const all = painted.join('\n');
    // Кадр режет статус-строку по ширине (100 колонок), а полный текст с причиной длиннее:
    // проверяется видимое начало — шаблон отказа + утверждение причины (до «восстановите доступ»).
    const reasonHead = t('ru', 'err.store-registry-unreadable').split(' — ')[0];
    assert.ok(all.includes(t('ru', 'status.conflict-error', { name: 'npm:pi-open-tui', v: reasonHead })), all.slice(-1500));
    assert.ok(!all.includes(t('ru', 'status.conflict-resolved', { name: 'npm:pi-open-tui', winner: 'npm:pi-open-tui', envs: 3 })), 'ложный рапорт разрешения');
  } finally {
    chmodSync(regFile, 0o644);
  }
});

// Файл, который pi не разберёт (trailing commas): терпимый парсер видит объявления реестра,
// вход S доступен, а `pi install` выходит кодом 0 «Installed» и ничего не пишет (ложный успех,
// эмпирика pi 1.8.0), `pi remove` — код 1 «No matching package» (честный провал, но в статус
// попал бы stack из stderr pi) — рапорт разрешения оставил бы хранилище неприведённым.
// Команды не запускаются, объявления не переписываются: конфликт остаётся видимым
// (⚠ и вход S на месте), повтор операции идемпотентен после починки файла.
test('сквозной: S на конфликте при реестре, который pi не разберёт — операций в хранилище нет, причина в статусе', async () => {
  const fx = conflictRoot();
  writeFileSync(join(fx.store, 'settings.json'), '{\n  "packages": ["npm:pi-open-tui@0.4.6"],\n}\n');
  const { painted, launches } = await driveAt(fx.rt, KEYS_RESOLVE, fx.agent);
  const ops = launches.filter((l) => piLaunch(l) && (l.args[0] === 'remove' || l.args[0] === 'install'));
  assert.deepEqual(ops, [], 'pi-команды в хранилище, которое pi не разберёт, не запускаются: ' + JSON.stringify(launches));
  // Объявления не переписаны: конфликт остаётся видимым, после починки файла операция повторяема
  assert.deepEqual(settingsOf(join(fx.rt, 'dev-vtb')).packages, ['npm:pi-open-tui@0.4.6', 'npm:pi-zentui']);
  assert.deepEqual(settingsOf(join(fx.rt, 'dev-supo')).packages, ['npm:pi-open-tui', 'npm:pi-zentui']);
  assert.deepEqual(settingsOf(fx.agent).packages, ['npm:pi-open-tui'], 'основной агент не тронут');
  const all = painted.join('\n');
  // Кадр режет статус-строку по ширине, а полный текст с причиной длиннее: проверяется видимое
  // начало — шаблон отказа + утверждение причины (до «исправьте файл реестра вручную»).
  const reasonHead = t('ru', 'err.store-registry-unparsable').split(' — ')[0];
  assert.ok(all.includes(t('ru', 'status.conflict-error', { name: 'npm:pi-open-tui', v: reasonHead })), all.slice(-1500));
  assert.ok(!all.includes(t('ru', 'status.conflict-resolved', { name: 'npm:pi-open-tui', winner: 'npm:pi-open-tui', envs: 3 })), 'ложный рапорт разрешения');
});

// Доноска реестра после включения хранилища: нечитаемый `<store>/settings.json` — не «пустой
// реестр», и все объявления формы ушли бы в фоновую очередь `pi install`, который туда не
// запишет (код 0 и «Installed» — ложный успех). Команды не запускаются, причина звучит в статусе.
// Включение при этом состоялось: связь на месте. Под root права не работают — прогон там не выполняется.
test('сквозной: включение хранилища при нечитаемом реестре — докачка объявлений не запускается, причина в статусе', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  const store = join(rt, '.store');
  // Общий корень уже наполнен: включение не «первое», реестр сам не дозаполняется —
  // объявление окружения ушло бы в фоновую очередь `pi install`.
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
  chmodSync(join(store, 'settings.json'), 0o000);
  try {
    const { painted, launches } = await driveAt(rt, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
    const frames = painted.join('\n');
    assert.equal(launches.filter((l) => piLaunch(l) && l.args[0] === 'install').length, 0,
      'докачка не должна запускать pi install в нечитаемый реестр: ' + JSON.stringify(launches));
    assert.ok(frames.includes(t('ru', 'status.store-registry-unreadable')), frames.slice(-2500));
    assert.ok(!frames.includes(t('ru', 'status.store-enabled')), 'общий факт включения неважнее причины: ' + frames.slice(-2500));
    // включение состоялось: связь окружения с общим корнем на месте
    assert.equal(readlinkSync(join(rt, 'e0', 'npm')), join(store, 'npm'));
  } finally {
    chmodSync(join(store, 'settings.json'), 0o644);
  }
});

// Файл, который pi не разберёт (trailing commas): терпимый парсер видит реестр (объявления
// видны), объявление окружения ушло бы в фоновую очередь `pi install`, а pi на таком файле
// выходит кодом 0 с «Installed» и НЕ перезаписывает его (эмпирика pi 1.8.0) — ложный успех
// докачки. Команды не запускаются, причина звучит в статусе; включение при этом состоялось.
test('сквозной: включение хранилища при реестре, который pi не разберёт — докачка объявлений не запускается, причина в статусе', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  const store = join(rt, '.store');
  // Общий корень уже наполнен: включение не «первое», реестр сам не дозаполняется —
  // объявление окружения ушло бы в фоновую очередь `pi install`.
  mkdirSync(join(store, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(store, 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  // Терпимый парсер видит только pi-other (не pi-zentui) — без guard'а докачка отправила бы
  // pi install для pi-zentui с ложным рапортом.
  writeFileSync(join(store, 'settings.json'), '{\n  "packages": ["npm:pi-other"],\n}\n');
  const { painted, launches } = await driveAt(rt, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const frames = painted.join('\n');
  assert.equal(launches.filter((l) => piLaunch(l) && l.args[0] === 'install').length, 0,
    'докачка не должна запускать pi install в реестр, который pi не разберёт: ' + JSON.stringify(launches));
  // Кадр режет статус-строку по ширине, а полный текст длиннее: проверяется видимое
  // начало — утверждение причины (до «—»). Общий текст не включён: он не влезает в кадр.
  const reasonHead = t('ru', 'status.store-registry-unparsable').split(' — ')[0];
  assert.ok(frames.includes(reasonHead), frames.slice(-2500));
  assert.ok(!frames.includes(t('ru', 'status.store-enabled')), 'общий факт включения неважнее причины: ' + frames.slice(-2500));
  // включение состоялось: связь окружения с общим корнем на месте
  assert.equal(readlinkSync(join(rt, 'e0', 'npm')), join(store, 'npm'));
});

// Победитель не доехал до реестра (шаг в хранилище отменён или упал): конфликта в снимке
// больше нет — и без входа «привести реестр» повторить операцию было бы нечем.
test('сквозной: недоведённый шаг в хранилище — S повторяет приведение и доводит реестр', async () => {
  const fx = conflictRoot();
  const regOf = (): string[] => (JSON.parse(readFileSync(join(fx.store, 'settings.json'), 'utf8')).packages ?? []) as string[];

  // Первый заход: объявления переписаны, а шаг в хранилище не выполнен (реестр не меняется).
  const first = await driveAt(fx.rt, KEYS_RESOLVE, fx.agent);
  const ff = first.painted.join('\n');
  assert.ok(ff.includes(t('ru', 'status.conflict-resolved', { name: 'npm:pi-open-tui', winner: 'npm:pi-open-tui', envs: 3 })), ff.slice(-1200));
  const gap = await driveAt(fx.rt, ['tab', 'ctrlc'], fx.agent);
  const gf = gap.painted.join('\n');
  // Два разрыва: победитель конфликта и пакет окружений, которого в реестре нет вовсе.
  assert.ok(gf.includes(t('ru', 'ext.store.gaps', { n: 2 })), gf.slice(0, 1500));
  assert.ok(gf.includes(t('ru', 'ext.store.hint.gap')), gf.slice(0, 1500));
  assert.deepEqual(regOf(), ['npm:pi-open-tui@0.4.6'], 'реестр всё ещё на проигравшем источнике');

  const log2: Launch[] = [];
  const log3: Launch[] = [];
  // Фейковый pi пишет реестр хранилища, как настоящий: remove убирает объявление, install добавляет.
  const writing = (log: Launch[]): RunFn => (cmd, args, timeoutMs, opts = {}) => {
    log.push({ cmd, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    if (cmd === 'pi' && (args[0] === 'remove' || args[0] === 'install')) {
      const file = join(opts.env?.PI_CODING_AGENT_DIR ?? '', 'settings.json');
      const cur = JSON.parse(readFileSync(file, 'utf8')) as { packages?: string[] };
      const set = new Set(cur.packages ?? []);
      if (args[0] === 'remove') set.delete(args[1]); else set.add(args[1]);
      writeFileSync(file, JSON.stringify({ ...cur, packages: [...set] }));
    }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  const opsOf = (log: Launch[]): string[][] =>
    log.filter((l) => l.cmd === 'pi' && (l.args[0] === 'remove' || l.args[0] === 'install')).map((l) => l.args);

  // Один заход = одно разрыв: процесс прошлого захода должен закончиться до следующего `S`
  // (на экране процесса клавиши не обрабатываются), поэтому каждый заход — отдельный прогон.
  const second = await driveAt(fx.rt, ['tab', 'S', 'enter', 'enter', 'ctrlc'], fx.agent, writing(log2));
  const sf = second.painted.join('\n');
  assert.ok(sf.includes(t('ru', 'ext.gap.title', { n: 2 })), 'S открыл суб-экран приведения, а не выбор победителя');
  assert.ok(sf.includes(t('ru', 'status.registry-repaired', { name: 'npm:pi-open-tui', winner: 'npm:pi-open-tui' })), sf.slice(-1500));
  assert.deepEqual(opsOf(log2), [['remove', 'npm:pi-open-tui@0.4.6'], ['install', 'npm:pi-open-tui']], JSON.stringify(log2));
  assert.ok(log2.filter((l) => l.cmd === 'pi').every((l) => l.agentDir === fx.store), 'операции идут в каталог хранилища');

  // Второй разрыв — пакет окружений, которого в реестре не было вовсе: только install.
  const third = await driveAt(fx.rt, ['tab', 'S', 'enter', 'enter', 'ctrlc'], fx.agent, writing(log3));
  assert.ok(third.painted.join('\n').includes(t('ru', 'ext.gap.title', { n: 1 })), third.painted.join('\n').slice(0, 1500));
  assert.deepEqual(opsOf(log3), [['install', 'npm:pi-zentui']], JSON.stringify(log3));
  assert.deepEqual(regOf(), ['npm:pi-open-tui', 'npm:pi-zentui']);
  // Приведение реестра не трогает объявления окружений: они уже едины.
  assert.deepEqual(settingsOf(join(fx.rt, 'dev-supo')).packages, ['npm:pi-open-tui', 'npm:pi-zentui']);

  // Повтор идемпотентен: разрыва нет — экран приведения не открывается, операций ноль.
  const log4: Launch[] = [];
  const fourth = await driveAt(fx.rt, ['tab', 'S', 'ctrlc'], fx.agent, okCmd(log4));
  const tf = fourth.painted.join('\n');
  assert.ok(!tf.includes(t('ru', 'ext.gap.title')), tf.slice(0, 1500));
  assert.ok(!tf.includes(t('ru', 'ext.store.gaps')), tf.slice(0, 1500));
  assert.deepEqual(opsOf(log4), [], JSON.stringify(log4));
});

// Замок хранилища: пока в `<store>` идёт пакетная команда, вторая не получает право писать —
// иначе два npm-процесса разойдутся на общем `package.json`. Отказ обязан закрыть экран
// приведения и объяснить причину, а не сделать вид, что реестр приведён.
test('сквозной: замок хранилища занят — приведение реестра отклонено, причина в статусе', async () => {
  // Общий корень уже наполнен: включение не «первое», реестр сам не дозаполняется, и
  // объявление окружения уходит в фоновую очередь `pi install` — она и держит замок.
  const agent = tmpDir();
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ packages: [] }));
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { p: { models: { m: {} } } } }));
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  const storePkg = join(store, 'npm', 'node_modules', 'pi-open-tui');
  mkdirSync(storePkg, { recursive: true });
  writeFileSync(join(storePkg, 'package.json'), JSON.stringify({ name: 'pi-open-tui', version: '0.4.6' }));
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-open-tui'] }));
  const dir = join(rt, 'e0');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  mkdirSync(join(dir, 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(dir, 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));

  const installs: Array<{ args: string[]; agentDir: string; signal: AbortSignal }> = [];
  const hangInstall: RunFn = (cmd, args, timeoutMs, opts = {}) => {
    const signal = opts.signal ?? new AbortController().signal;
    if (cmd === 'pi' && args[0] === 'install') {
      installs.push({ args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '', signal });
      return new Promise((resolve) => signal.addEventListener('abort', () => {
        resolve({ ok: false, stdout: '', stderr: '', cancelled: true, timedOut: false, timeoutMs });
      }, { once: true }));
    }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };

  // down/e — форма e0; три down — строка «Хранилище»; enter+enter — включить; esc — из формы;
  // tab/S/enter — приведение реестра, пока очередь установки ещё не закончилась.
  const { painted } = await driveAt(
    rt, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'esc', 'tab', 'S', 'enter', 'enter', 'ctrlc'], agent, hangInstall,
  );
  const all = painted.join('\n');
  assert.ok(all.includes(t('ru', 'ext.gap.title', { n: 1 })), all.slice(0, 2000));
  assert.ok(all.includes(t('ru', 'status.store-busy')), all.slice(-2000));
  assert.ok(!all.includes(t('ru', 'status.registry-repaired')), 'отказ не выдаётся за успех');
  assert.equal(installs.length, 1, 'вторая пакетная команда в хранилище не запустилась: ' + JSON.stringify(installs.map((i) => i.args)));
  assert.deepEqual(installs[0]!.args, ['install', 'npm:pi-zentui'], 'замок держит очередь доноса реестра');
  assert.equal(installs[0]!.agentDir, store);
  assert.deepEqual(settingsOf(dir).packages, ['npm:pi-zentui'], 'отказ не трогает объявления окружения');
  assert.deepEqual((JSON.parse(readFileSync(join(store, 'settings.json'), 'utf8')).packages ?? []) as string[], ['npm:pi-open-tui']);
});

// ─── объявление реестра без файлов пакета в <store>/npm ──────────────

/**
 * Реестр хранилища помнит пакет, файлов которого в `<store>/npm` нет: сбой `pi install`,
 * ручная чистка дерева, переезд корня. Раньше строки для него не было вовсе — реестр мусорел
 * невидимо.
 */
function noFilesRoot(): { rt: string; store: string } {
  const rt = tmpDir();
  const store = join(rt, '.store');
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:pi-gone'] }));
  mkdirSync(join(store, 'npm'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-gone'] }));
  return { rt, store };
}

test('сквозной: объявление реестра без файлов видно во вкладке с пометкой и подсказками', async () => {
  const { rt } = noFilesRoot();
  const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agentWithPackage());
  const frame = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.nofiles.row'))), frame.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.nofiles'))), frame.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.nofiles.summary', { n: 1 }))), frame.slice(-2500));
  // путь к ожидаемому каталогу обрезается шириной правой колонки — проверяем саму строку
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.nofiles.path').split('{v}')[0]!)), frame.slice(-2500));
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.nofiles.hint'))), frame.slice(-2500));
});

test('сквозной: Enter по строке без файлов переустанавливает объявление в каталог хранилища', async () => {
  const { store } = noFilesRoot();
  const agent = agentWithPackage();
  const { launches, painted } = await driveAt(join(store, '..'), ['tab', 'enter', 'ctrlc'], agent);
  const inst = launches.filter((l) => piLaunch(l) && l.args[0] === 'install');
  assert.deepEqual(inst.map((l) => l.args), [['install', 'npm:pi-gone']], JSON.stringify(launches));
  assert.equal(inst[0]!.agentDir, store, 'pi install идёт в каталог хранилища');
  assert.ok(painted.some((f) => f.includes(t('ru', 'busy.installing', { name: 'npm:pi-gone' }))), painted.join('\n').slice(-2500));
});

// Установка в хранилище (переустановка «нет файлов», установка из каталога) на реестре,
// который pi не разберёт (trailing commas): `pi install` выходит кодом 0 «Installed» и файл
// НЕ перезаписывает (ложный успех, эмпирика pi 1.8.0) — объявление не записано в реестр.
// Guard отказывает до pi-команд, причина — в статусе; повтор идемпотентен после починки файла.
test('сквозной: переустановка строки без файлов при реестре, который pi не разберёт — ноль pi install, причина в статусе', async () => {
  const { rt, store } = noFilesRoot();
  // Терпимый парсер видит объявление (строка «нет файлов» есть), pi файл не разбирает вовсе.
  const raw = '{\n  "packages": ["npm:pi-gone"],\n}\n';
  writeFileSync(join(store, 'settings.json'), raw);
  const { launches, painted } = await driveAt(rt, ['tab', 'enter', 'ctrlc'], agentWithPackage());
  const inst = launches.filter((l) => piLaunch(l) && l.args[0] === 'install');
  assert.deepEqual(inst, [], 'pi install в хранилище, которое pi не разберёт, не запускается: ' + JSON.stringify(launches));
  const frames = painted.join('\n');
  // Кадр режет статус-строку по ширине: проверяется шаблон отказа с видимым началом причины
  // (до «—»), как у guard'а разрешения конфликта.
  const reasonHead = t('ru', 'err.store-registry-unparsable').split(' — ')[0];
  assert.ok(frames.includes(t('ru', 'status.install-refused', { name: 'npm:pi-gone', reason: reasonHead })), frames.slice(-3000));
  assert.ok(!frames.includes(t('ru', 'status.installed', { name: 'npm:pi-gone' })), 'ложный рапорт установки: ' + frames.slice(-3000));
  assert.equal(readFileSync(join(store, 'settings.json'), 'utf8'), raw, 'файл реестра не тронут');
});

// Тот же guard на нечитаемом реестре (права): pi на недоступном пути завершается кодом 0
// с «Installed» и ничего не пишет — ложный рапорт был бы тем же классом. Строка вкладки
// берётся из снимка: реестр становится нечитаемым ПОСЛЕ загрузки списка ('tab' → reloadCatalog)
// и до нажатия Enter — тот же внешний chmod между нажатиями, что у guard'а конфликта.
// Под root права не работают — такой прогон там не выполняется.
test('сквозной: переустановка строки без файлов при нечитаемом реестре — ноль pi install, причина в статусе', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const { rt, store } = noFilesRoot();
  const regFile = join(store, 'settings.json');
  const launches: Launch[] = [];
  let chmodDone = false;
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    // Внешний chmod в окне между загрузкой списка и нажатием Enter: первый вызов —
    // `npm outdated` нажатия 'tab' (список уже перечитан, реестр ещё читается).
    if (!chmodDone) { chmodDone = true; chmodSync(regFile, 0o000); }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  try {
    const { painted } = await driveAt(rt, ['tab', 'enter', 'ctrlc'], agentWithPackage(), cmd);
    assert.ok(chmodDone, 'внешний chmod обязан состояться в ходе прогона');
    const inst = launches.filter((l) => piLaunch(l) && l.args[0] === 'install');
    assert.deepEqual(inst, [], 'pi install в нечитаемое хранилище не запускается: ' + JSON.stringify(launches));
    const frames = painted.join('\n');
    const reasonHead = t('ru', 'err.store-registry-unreadable').split(' — ')[0];
    assert.ok(frames.includes(t('ru', 'status.install-refused', { name: 'npm:pi-gone', reason: reasonHead })), frames.slice(-3000));
    assert.ok(!frames.includes(t('ru', 'status.installed', { name: 'npm:pi-gone' })), 'ложный рапорт установки: ' + frames.slice(-3000));
  } finally {
    chmodSync(regFile, 0o644);
  }
});

// Реестр — висячая ссылка в ОТСУТСТВУЮЩИЙ каталог цели: `broken` с installRepairs === false —
// `pi install` выходит кодом 0 «Installed» и ничего не пишет (эмпирика pi 1.7.0: запись по
// ссылке выходит только когда каталог цели на месте), status.installed был бы ложным рапортом
// того же класса. Строка берётся из снимка: ссылка становится висячей ПОСЛЕ загрузки списка
// ('tab' → reloadCatalog) и до нажатия Enter — та же внешняя подмена между нажатиями, что у
// chmod-окна guard'а конфликта.
test('сквозной: переустановка строки без файлов при висячей ссылке реестра в отсутствующий каталог — ноль pi install, причина в статусе', async () => {
  const { rt, store } = noFilesRoot();
  const regFile = join(store, 'settings.json');
  const launches: Launch[] = [];
  let swapDone = false;
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    // Внешняя подмена в окне между загрузкой списка и нажатием Enter: первый вызов —
    // `npm outdated` нажатия 'tab' (список уже перечитан, реестр ещё цел).
    if (!swapDone) {
      swapDone = true;
      unlinkSync(regFile);
      symlinkSync(join(store, 'gone-dir', 'settings.json'), regFile);
    }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  const { painted } = await driveAt(rt, ['tab', 'enter', 'ctrlc'], agentWithPackage(), cmd);
  assert.ok(swapDone, 'внешняя подмена ссылки обязан состояться в ходе прогона');
  const inst = launches.filter((l) => piLaunch(l) && l.args[0] === 'install');
  assert.deepEqual(inst, [], 'pi install в хранилище с висячей ссылкой не запускается: ' + JSON.stringify(launches));
  const frames = painted.join('\n');
  const reasonHead = t('ru', 'err.store-registry-path-broken').split(' — ')[0];
  assert.ok(frames.includes(t('ru', 'status.install-refused', { name: 'npm:pi-gone', reason: reasonHead })), frames.slice(-3000));
  assert.ok(!frames.includes(t('ru', 'status.installed', { name: 'npm:pi-gone' })), 'ложный рапорт установки: ' + frames.slice(-3000));
});

// Контроль к предыдущему тесту: `broken` с installRepairs === true (ссылка в существующий
// каталог цели — запись по ссылке выйдет) guard НЕ отказывает: установка запускается штатно.
// Иначе мутация «broken всегда отказ» (отказ битым реестром как таковым) проходила бы зелёной.
test('сквозной: переустановка при ссылке реестра в существующий каталог — установка запускается (guard не отказывает зря)', async () => {
  const { rt, store } = noFilesRoot();
  const regFile = join(store, 'settings.json');
  mkdirSync(join(store, 'real'), { recursive: true });
  const launches: Launch[] = [];
  let swapDone = false;
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    if (!swapDone) {
      swapDone = true;
      unlinkSync(regFile);
      symlinkSync(join(store, 'real', 'settings.json'), regFile);
    }
    if (args[0] === 'install') {
      // Фейковый pi пишет по ссылке: файл-цель появляется — реестр снова цел.
      writeFileSync(join(store, 'real', 'settings.json'), JSON.stringify({ packages: ['npm:pi-gone'] }));
    }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  const { painted } = await driveAt(rt, ['tab', 'enter', 'ctrlc'], agentWithPackage(), cmd);
  assert.ok(swapDone, 'внешняя подмена ссылки обязан состояться в ходе прогона');
  const inst = launches.filter((l) => piLaunch(l) && l.args[0] === 'install');
  assert.deepEqual(inst.map((l) => l.args), [['install', 'npm:pi-gone']], JSON.stringify(launches));
  assert.equal(inst[0]!.agentDir, store, 'pi install идёт в каталог хранилища');
  const frames = painted.join('\n');
  assert.ok(frames.includes(t('ru', 'status.installed', { name: 'npm:pi-gone' })), frames.slice(-3000));
});

// Реестр — симлинк в СУЩЕСТВУЮЩИЙ, но не записываемый каталог цели (0555): installRepairs
// теперь требует и W_OK на каталог цели, поэтому guard отказывает как broken && !installRepairs.
// До правки 0555-родитель проходил guard (каталог «на месте»), а pi install на таком пути
// выходит кодом 0 «Installed» и не пишет ничего (эмпирика pi 1.7.0) — status.installed был бы
// ложным рапортом того же класса. Подмена — в окне между загрузкой списка и Enter (строка
// берётся из снимка целого реестра), как у chmod-окна guard'а нечитаемого реестра.
// Под root права не работают — такой прогон там не выполняется.
test('сквозной: переустановка при ссылке реестра в не записываемый каталог цели — ноль pi install, причина в статусе', {
  skip: process.getuid?.() === 0 ? 'chmod под root не работает' : false,
}, async () => {
  const { rt, store } = noFilesRoot();
  const regFile = join(store, 'settings.json');
  const ro = join(store, 'ro');
  mkdirSync(ro, { recursive: true });
  const launches: Launch[] = [];
  let swapDone = false;
  const cmd: RunFn = (c, args, timeoutMs, opts = {}) => {
    launches.push({ cmd: c, args, agentDir: opts.env?.PI_CODING_AGENT_DIR ?? '' });
    void opts.signal;
    // Внешняя подмена в окне между загрузкой списка и нажатием Enter: первый вызов —
    // `npm outdated` нажатия 'tab' (список уже перечитан, реестр ещё цел и записываем).
    if (!swapDone) {
      swapDone = true;
      chmodSync(ro, 0o555);
      unlinkSync(regFile);
      symlinkSync(join(ro, 'settings.json'), regFile);
    }
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  try {
    const { painted } = await driveAt(rt, ['tab', 'enter', 'ctrlc'], agentWithPackage(), cmd);
    assert.ok(swapDone, 'внешняя подмена ссылки и режима обязана состояться в ходе прогона');
    const inst = launches.filter((l) => piLaunch(l) && l.args[0] === 'install');
    assert.deepEqual(inst, [], 'pi install в хранилище, куда pi не запишет, не запускается: ' + JSON.stringify(launches));
    const frames = painted.join('\n');
    const reasonHead = t('ru', 'err.store-registry-path-broken').split(' — ')[0];
    assert.ok(frames.includes(t('ru', 'status.install-refused', { name: 'npm:pi-gone', reason: reasonHead })), frames.slice(-3000));
    assert.ok(!frames.includes(t('ru', 'status.installed', { name: 'npm:pi-gone' })), 'ложный рапорт установки: ' + frames.slice(-3000));
  } finally {
    // без восстановления прав очистка tmpDir (rmSync) не смогла бы удалить каталог
    chmodSync(ro, 0o755);
    unlinkSync(regFile);
  }
});

test('сквозной: X по строке без файлов убирает объявление из реестра хранилища', async () => {
  const { rt, store } = noFilesRoot();
  const { launches, painted } = await driveAt(rt, ['tab', 'x', 'enter', 'ctrlc'], agentWithPackage());
  const rem = launches.filter((l) => piLaunch(l) && l.args[0] === 'remove');
  assert.deepEqual(rem.map((l) => l.args), [['remove', 'npm:pi-gone']], JSON.stringify(launches));
  assert.equal(rem[0]!.agentDir, store, 'pi remove идёт в каталог хранилища');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.hint.remove'))), painted.join('\n').slice(-2500));
});

// Переустановка чинит строку: файлы появились — и вкладка перестаёт врать про «нет файлов»
// (список перечитывается после pi-команды, а не берётся снимком запуска).
test('сквозной: после переустановки строка становится обычной', async () => {
  const { rt, store } = noFilesRoot();
  const agent = agentWithPackage();
  const runFn: RunFn = (_cmd, args, timeoutMs, opts = {}) => {
    if (args[0] === 'install') {
      const dir = join(store, 'npm', 'node_modules', 'pi-gone');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pi-gone', version: '1.2.3' }));
    }
    void opts.signal;
    return Promise.resolve({ ok: true, stdout: '', stderr: '', cancelled: false, timedOut: false, timeoutMs } satisfies CmdResult);
  };
  const { painted } = await driveAt(rt, ['tab', 'enter', 'ctrlc'], agent, runFn);
  const last = painted[painted.length - 1] ?? '';
  // строка пакета в последнем репаке есть, а пометки «нет файлов» на ней больше нет
  assert.ok(last.includes('pi-gone') && last.includes(t('ru', 'ext.store.usage', { n: 1 })), last);
  assert.ok(!last.includes(t('ru', 'ext.store.nofiles.row')), last);
  assert.ok(!last.includes(t('ru', 'ext.store.nofiles.summary', { n: 1 })), last);
});

// Два объявления одного имени: локальный путь с манифестом `name: pi-dup` и `npm:pi-dup`
// без файлов. Ключом суб-экрана было имя из package.json — и `X` по строке «нет файлов»
// снимал чужое объявление (локальное). Теперь ключ — источник объявления.
function collisionRoot(): { rt: string; store: string } {
  const rt = tmpDir();
  const store = join(rt, '.store');
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const local = join(store, 'local', 'pi-dup');
  mkdirSync(local, { recursive: true });
  writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'pi-dup', version: '1.0.0' }));
  mkdirSync(join(store, 'npm'), { recursive: true });
  symlinkSync(join(store, 'npm'), join(rt, 'e0', 'npm'), 'dir');
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [local, 'npm:pi-dup'] }));
  return { rt, store };
}

test('сквозной: X по строке без файлов снимает именно её объявление при коллизии имён', async () => {
  const { rt, store } = collisionRoot();
  // строки отсортированы по имени (оно одинаковое): 0 — локальное, 1 — «нет файлов»
  const { launches, painted } = await driveAt(rt, ['tab', 'down', 'x', 'enter', 'ctrlc'], agentWithPackage());
  const rem = launches.filter((l) => piLaunch(l) && l.args[0] === 'remove');
  assert.deepEqual(rem.map((l) => l.args), [['remove', 'npm:pi-dup']], JSON.stringify(launches));
  assert.equal(rem[0]!.agentDir, store);
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.nofiles.row'))), painted.join('\n').slice(-2500));
});

// Пропал общий корень — «нет файлов» у всех пакетов по одной причине, и вкладка говорит
// про причину, а не про N отдельных поломок.
test('сквозной: общий каталог пакетов отсутствует — вкладка объясняет корень', async () => {
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  mkdirSync(join(rt, 'e0'), { recursive: true });
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ packages: ['npm:pi-gone'] }));
  const store = join(rt, '.store');
  mkdirSync(store, { recursive: true }); // `<store>/npm` отсутствует намеренно
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: ['npm:pi-gone'] }));
  const { painted } = await driveAt(rt, ['tab', 'ctrlc'], agentWithPackage());
  const frame = painted.join('\n');
  assert.ok(painted.some((f) => f.includes(t('ru', 'ext.store.noroot'))), frame.slice(-2500));
  assert.ok(!painted.some((f) => f.includes(t('ru', 'ext.store.nofiles.summary', { n: 1 }))), frame.slice(-2500));
});

// --- Подрез 2b: общие артефактные корни и сохранение видимости ---

function file(path: string, body = 'x'): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body);
}

/** main-агент со своими артефактами + окружение e0 со своими скиллами. */
function rootWithArtifacts(): { rt: string; agent: string } {
  const agent = agentWithPackage();
  file(join(agent, 'skills', 'main-a', 'SKILL.md'), 'a');
  file(join(agent, 'skills', 'main-b', 'SKILL.md'), 'b');
  file(join(agent, 'prompts', 'deploy.md'), 'd');
  file(join(agent, 'themes', 'dark.json'), '{}');
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  file(join(rt, 'e0', 'skills', 'own-a', 'SKILL.md'), 'own');
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  return { rt, agent };
}

const ENABLE = ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'];
const ALL_ROOTS = ['npm', 'git', 'extensions', 'skills', 'prompts', 'themes', 'agents'];

test('сквозной: включение хранилища связывает все семь корней и переносит артефакты в хранилище', async () => {
  const { rt, agent } = rootWithArtifacts();
  const { painted } = await driveAt(rt, ENABLE, agent);
  const env = join(rt, 'e0');
  const store = join(rt, '.store');
  for (const root of ALL_ROOTS) {
    assert.equal(readlinkSync(join(env, root)), join(store, root), `e0/${root} — симлинк: ${painted.join('\n').slice(-600)}`);
    assert.equal(readlinkSync(join(agent, root)), join(store, root), `main/${root} — симлинк`);
  }
  assert.deepEqual(readdirSync(join(store, 'skills')).sort(), ['main-a', 'main-b', 'own-a'], 'артефакты обоих агентов стали общими');
  assert.ok(existsSync(join(store, 'prompts', 'deploy.md')));
  assert.ok(existsSync(join(store, 'themes', 'dark.json')));
  assert.ok(painted.some((f) => f.includes(t('ru', 'status.store-enabled'))));
});

test('сквозной: включение сохраняет видимость — общее имя без отметки не грузится, своё остаётся', async () => {
  const { rt, agent } = rootWithArtifacts();
  await driveAt(rt, ENABLE, agent);
  const envSettings = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  assert.deepEqual(envSettings.skills, ['-skills/main-a', '-skills/main-b'], 'скилл main-агента снят, своего предмета достаточно');
  assert.deepEqual(envSettings.prompts, ['-prompts/deploy.md']);
  assert.deepEqual(envSettings.themes, ['-themes/dark.json']);
  // main-агент не получает чужой предмет молча: он тоже помечен снятием
  const mainSettings = JSON.parse(readFileSync(join(agent, 'settings.json'), 'utf8'));
  assert.deepEqual(mainSettings.skills, ['-skills/own-a']);
});

test('сквозной: занятое имя артефакта не перезаписывается — копия в снимке, окружение помечено ⚠', async () => {
  const { rt, agent } = rootWithArtifacts();
  // второе окружение с тем же именем скилла и другим содержимым
  file(join(rt, 'e1', 'skills', 'own-a', 'SKILL.md'), 'другое содержимое');
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  // включаем e0, затем e1 (строки списка: основной, e0, e1)
  await driveAt(rt, ENABLE, agent);
  const { painted } = await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const store = join(rt, '.store');
  assert.equal(readFileSync(join(store, 'skills', 'own-a', 'SKILL.md'), 'utf8'), 'own', 'содержимое хранилища не перезаписано');
  const snapshots = readdirSync(store).filter((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e1'))}-`));
  assert.equal(snapshots.length, 1, 'копия конфликта осталась в снимке хранилища');
  assert.equal(readFileSync(join(store, snapshots[0]!, 'own-a', 'SKILL.md'), 'utf8'), 'другое содержимое');
  assert.ok(painted.some((f) => f.includes(t('ru', 'status.store-artifacts', { v: 'skills/own-a' }))), painted.join('\n').slice(-900));
  // и⚠ в списке окружений: конфликт виден и после перезапуска цикла
  const { painted: again } = await driveAt(rt, ['down', 'down', 'ctrlc'], agent);
  assert.ok(again.some((f) => f.includes(t('ru', 'envs.problem.artifact', { v: 'skills/own-a' }))), again.join('\n').slice(-900));
});

// Та же семантика идентичных копий, что у скана (карточка b975de9f), но на пути ВКЛЮЧЕНИЯ:
// клон с тем же набором артефактов не должен плодить избыточную историю — байт-идентичный
// occupant не даёт ни снимка, ни сообщения о конфликтах, ни снятий для других агентов.
test('сквозной: включение с байт-идентичными артефактами — без снимка, без сообщения и без снятий другим', async () => {
  const { rt, agent } = rootWithArtifacts();
  file(join(rt, 'e1', 'skills', 'own-a', 'SKILL.md'), 'own');   // тот же контент, что у e0 — клон
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  await driveAt(rt, ENABLE, agent);                                                          // включаем e0 (и main)
  const { painted } = await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent); // и e1
  const store = join(rt, '.store');
  assert.equal(readlinkSync(join(rt, 'e1', 'skills')), join(store, 'skills'), 'e1 связан');
  assert.equal(readFileSync(join(store, 'skills', 'own-a', 'SKILL.md'), 'utf8'), 'own', 'общее содержимое целое');
  assert.deepEqual(readdirSync(store).filter((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e1'))}-`)), [],
    'идентичная копия не породила снимок: избыточной истории нет');
  const prefix = t('ru', 'status.store-artifacts').split('{v}')[0].trimEnd();
  assert.ok(!painted.some((f) => f.includes(prefix)), `сообщения о конфликтах артефактов нет: ${painted.join('\n').slice(-900)}`);
  // снятие для других агентов не срабатывает: видимость от этого включения не менялась
  const e0s = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  assert.ok(!(e0s.skills ?? []).includes('-skills/own-a'), 'own-a не снят у e0');
  const e1s = JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8'));
  assert.ok(!(e1s.skills ?? []).includes('-skills/own-a'), 'свой предмет не снят у владельца');
  // и после перезапуска цикла `⚠` не появляется (скан идентичные копии фильтрует — инвариант)
  const { painted: again } = await driveAt(rt, ['down', 'down', 'ctrlc'], agent);
  assert.ok(!again.some((f) => f.includes(t('ru', 'envs.problem.artifact', { v: 'skills/own-a' }))),
    `⚠ не должен появляться: ${again.join('\n').slice(-900)}`);
});

// Откат включения (follow-up a3b94f78): байт-идентичный предмет возвращается окружению КОПИЕЙ
// из общего каталога — каталогный экземпляр не забирается (он был там до агента и нужен
// связанным). Без копии окружение осталось бы без своего предмета, и повторное включение
// поставило бы ему '-' — видимость пропала бы навсегда. Принудительный откат: `prompts` файл
// вместо каталога (own.move падает после успешного слияния skills).
test('сквозной: откат включения возвращает идентичный предмет окружению копией', async () => {
  const { rt, agent } = rootWithArtifacts();
  await driveAt(rt, ENABLE, agent);                                                       // включаем e0 (и main) — в каталоге own-a
  // e1: тот же скилл (идентичен каталожному) + prompts файл — own.move падает после слияния
  file(join(rt, 'e1', 'skills', 'own-a', 'SKILL.md'), 'own');
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  writeFileSync(join(rt, 'e1', 'prompts'), 'не каталог');
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent); // включаем e1 → откат
  const store = join(rt, '.store');
  const env = join(rt, 'e1');
  assert.equal(lstatSync(join(env, 'skills')).isDirectory(), true, 'каталог окружения восстановлен под симлинк');
  assert.equal(readFileSync(join(env, 'skills', 'own-a', 'SKILL.md'), 'utf8'), 'own',
    'своя копия восстановлена копией из каталога — состояние до включения полное');
  assert.equal(readFileSync(join(store, 'skills', 'own-a', 'SKILL.md'), 'utf8'), 'own',
    'каталогный экземпляр цел: откат его не забрал');
  assert.equal(lstatSync(join(env, 'prompts')).isFile(), true, 'упавший корень остался файлом');
});

// Половина находки 9 ревью `a1425a5`: `⚠` относится к связи корня с хранилищем, а не к самому
// снимку. Выключенное хранилище вернуло окружению его собственные копии — занятые имена общего
// каталога его больше не касаются, и метка осталась бы висеть на окружении, которое общего
// каталога не видит. Снимок при этом НЕ удаляется: это история прошлой связи, и повторное
// включение конфликта не теряет.
test('сквозной: выключение хранилища снимает `⚠` конфликта, снимок остаётся в хранилище', async () => {
  const { rt, agent } = rootWithArtifacts();
  file(join(rt, 'e1', 'skills', 'own-a', 'SKILL.md'), 'другое содержимое');
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  await driveAt(rt, ENABLE, agent);                                                       // включили e0
  const on = ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'];     // и e1 (конфликт имени)
  await driveAt(rt, on, agent);
  const store = join(rt, '.store');
  const snap = readdirSync(store).filter((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e1'))}-`));
  assert.equal(snap.length, 1, 'копия конфликта лежит в снимке');
  const { painted: linked } = await driveAt(rt, ['down', 'down', 'ctrlc'], agent);
  assert.ok(linked.some((f) => f.includes(t('ru', 'envs.problem.artifact', { v: 'skills/own-a' }))),
    linked.join('\n').slice(-900));

  await driveAt(rt, on, agent);                          // тот же вход «Хранилище» — выключение
  assert.equal(lstatSync(join(rt, 'e1', 'skills')).isSymbolicLink(), false, 'корень снова своя копия');
  const { painted: off } = await driveAt(rt, ['down', 'down', 'ctrlc'], agent);
  assert.ok(!off.some((f) => f.includes(t('ru', 'envs.problem.artifact', { v: '' }).replace(/:\s*$/, ''))),
    `хранилище выключено, а метка осталась: ${off.join('\n').slice(-900)}`);
  assert.ok(existsSync(join(store, snap[0]!)), 'снимок цел: повторное включение вернёт тот же конфликт');
});

// Находка 2 ревью `a1425a5` (первая половина): `<store>/npm.from-…` — лишняя копия дерева
// пакетов, и раньше она копировалась без границы роста. Проверка на вызове пунинга именно при
// включении: без него старых снимков осталось бы семь плюс свежий.
test('сквозной: включение при занятом общем корне пакетов чистит старые снимки npm.from-*', async () => {
  const agent = agentWithPackage();
  const rt0 = tmpDir();
  await driveWithRoot(rt0, ENABLE, agent);                 // e0 занял общий `npm`
  const rt = rt0;
  const key = storeAgentKey(join(rt, 'e1'));
  // второе окружение со своим деревом пакетов и семь старых снимков этой пары (корень, агент)
  mkdirSync(join(rt, 'e1', 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(rt, 'e1', 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  const store = join(rt, '.store');
  for (const at of [1, 2, 3, 4, 5, 6, 7]) mkdirSync(join(store, storeRootSnapshotName('npm', key, at)), { recursive: true });
  mkdirSync(join(store, storeRootSnapshotName('npm', storeAgentKey(join(rt, 'e0')), 1)), { recursive: true });

  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);

  const seeded = [1, 2, 3, 4, 5, 6, 7].map((at) => storeRootSnapshotName('npm', key, at));
  const left = readdirSync(store).filter((n) => n.startsWith(`npm.from-${key}-`));
  assert.equal(left.length, 5, `пять свежих снимков на пару (корень, агент): ${left.join(', ')}`);
  assert.equal(left.includes(seeded[0]!), false, 'самый старый убран');
  assert.equal(left.filter((n) => !seeded.includes(n)).length, 1, 'свежий снимок этого включения на месте');
  assert.ok(existsSync(join(store, storeRootSnapshotName('npm', storeAgentKey(join(rt, 'e0')), 1))),
    'снимки другого агента чистка не трогает');
});

// Находка 2 ревью `cf066cf`: пунинг обязан идти ДО переезда копии. Иначе, если у старых снимков
// `at` свежее «сейчас» (отматывание часов, `<store>` из бэкапа или с другой машины), пунинг
// удаляет ровно ту копию, которую обязан вернуть `own.undo` при откате включения.
test('сквозной: свежий пакетный снимок выживает, когда у старых копий at свежее текущего момента', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  const key = storeAgentKey(join(rt, 'e1'));
  const store = join(rt, '.store');
  const future = Date.now() + 60_000;                       // «будущие» метки старых копий
  for (let i = 1; i <= 5; i++) {
    mkdirSync(join(store, storeRootSnapshotName('npm', key, future + i * 1000)), { recursive: true });
  }
  mkdirSync(join(rt, 'e1', 'npm', 'node_modules', 'pi-zentui'), { recursive: true });
  writeFileSync(join(rt, 'e1', 'npm', 'node_modules', 'pi-zentui', 'package.json'),
    JSON.stringify({ name: 'pi-zentui', version: '1.0.0' }));
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ packages: ['npm:pi-zentui'] }));
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));

  await driveAt(rt, ['down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);  // включаем e1

  const pre = `npm.from-${key}-`;
  const ats = readdirSync(store).filter((n) => n.startsWith(pre))
    .map((n) => Number(n.slice(pre.length)));
  assert.equal(ats.length, 5, `пять снимков на пару (корень, агент): ${ats.join(', ')}`);
  assert.equal(ats.filter((at) => at < future).length, 1,
    'копия этого включения на месте — её не съел пунинг со «старыми» метками');
  assert.equal(lstatSync(join(rt, 'e1', 'npm')).isSymbolicLink(), true, 'корень связан');
});

// Та же находка, вторая половина: при свободном общем корне нового снимка не появляется, но
// хроника пары обязана сокращаться — иначе накопленные раньше копии не убираются никогда.
test('сквозной: включение со свободным общим корнем тоже чистит старые снимки пары npm.from-*', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  const store = join(rt, '.store');
  // При первом включении своим содержимым первым переезжает основной агент: у него общий корень
  // пуст, нового снимка не появляется — и именно поэтому пунинг нужен не только занятым.
  const key = storeAgentKey(agent);
  for (const at of [1, 2, 3, 4, 5, 6, 7]) {
    mkdirSync(join(store, storeRootSnapshotName('npm', key, at)), { recursive: true });
  }
  await driveWithRoot(rt, ENABLE, agent);
  const left = readdirSync(store).filter((n) => n.startsWith(`npm.from-${key}-`)).sort();
  assert.deepEqual(left, [3, 4, 5, 6, 7].map((at) => storeRootSnapshotName('npm', key, at)),
    'до починки пунинг при свободном корне не вызывался вовсе — осталось бы семь копий');
});

test('сквозной: `⚠` конфликта не переезжает на окружение с именем-префиксом (`e0` и `e0-copy`)', async () => {
  const { rt, agent } = rootWithArtifacts();
  // клон штатным `C` даёт имя `<имя>-copy`: снимок `skills.from-e0-copy-…` не обязан «звучать» у e0
  file(join(rt, 'e0-copy', 'skills', 'own-a', 'SKILL.md'), 'копия');
  writeFileSync(join(rt, 'e0-copy', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  await driveAt(rt, ENABLE, agent);                                                  // включаем e0
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent); // и e0-copy
  const store = join(rt, '.store');
  assert.ok(readdirSync(store).some((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e0-copy'))}-`)), 'снимок конфликта — у e0-copy');
  // e0: конфликта нет → `⚠` в инфо-панели нет
  const { painted: e0 } = await driveAt(rt, ['down', 'ctrlc'], agent);
  assert.ok(!e0.some((f) => f.includes(t('ru', 'envs.problem.artifact', { v: 'skills/own-a' }))),
    `e0 не обязан видеть чужой снимок: ${e0.join('\n').slice(-600)}`);
  // e0-copy: он и есть владелец конфликта
  const { painted: copy } = await driveAt(rt, ['down', 'down', 'ctrlc'], agent);
  assert.ok(copy.some((f) => f.includes(t('ru', 'envs.problem.artifact', { v: 'skills/own-a' }))),
    copy.join('\n').slice(-600));
});

test('сквозной: сохранение формы связанного окружения оставляет файлы хранилища целыми', async () => {
  const { rt, agent } = rootWithArtifacts();
  await driveAt(rt, ENABLE, agent);
  const store = join(rt, '.store');
  // Правка: пикер «Скиллы» показывает общие предметы (отметка = состав), включаем main-a и сохраняем.
  const keys = ['down', 'e', 'down', 'down', 'down', 'down', 'down', 'down', 'enter', 'enter', 'esc', 'down', 'down', 'down', 'down', 'enter', 'ctrlc'];
  const { painted } = await driveAt(rt, keys, agent);
  assert.ok(painted.some((f) => f.includes(t('ru', 'form.hint.marks').slice(0, 12))), 'форма говорит, что отметки — это состав общего каталога');
  assert.ok(painted.some((f) => f.includes(t('ru', 'form.updated', { v: join(rt, 'e0') }))), painted.join('\n').slice(-900));
  assert.ok(existsSync(join(store, 'skills', 'main-a', 'SKILL.md')), 'файл общего каталога не удалён при «Сохранить»');
  assert.ok(existsSync(join(store, 'skills', 'main-b', 'SKILL.md')));
  assert.ok(existsSync(join(store, 'skills', 'own-a', 'SKILL.md')));
  const settings = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  // Включённый общий предмет перестает быть снят, остальные снятия сохранены; файлов никто не трогал.
  assert.deepEqual(settings.skills, ['-skills/main-b'], 'состав — записи pi, а не файлы окружения');
});

test('сквозной: достройка частичной связи не стирает отметки уже связанных корней', async () => {
  const { rt, agent } = rootWithArtifacts();
  file(join(rt, 'e1', 'skills', 'own-b', 'SKILL.md'), 'b');
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-b'] }));
  await driveAt(rt, ENABLE, agent);                                       // первое включение: e0 + основной агент
  const e1 = join(rt, 'e1');
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const marks = JSON.parse(readFileSync(join(e1, 'settings.json'), 'utf8')).skills as string[];
  assert.deepEqual(marks, ['-skills/main-a', '-skills/main-b', '-skills/own-a'], 'видимость e1 сохранена');
  assert.equal(readlinkSync(join(e1, 'themes')), join(rt, '.store', 'themes'));
  // Ломаем один корень (связь частичная) и включаем снова: отметки связанных корней не перезаписываются.
  unlinkSync(join(e1, 'themes'));
  mkdirSync(join(e1, 'themes'), { recursive: true });
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  assert.deepEqual(JSON.parse(readFileSync(join(e1, 'settings.json'), 'utf8')).skills, marks, 'повтор не открыл e1 всё общее');
  assert.equal(readlinkSync(join(e1, 'themes')), join(rt, '.store', 'themes'), 'bitый корень достроен');
});

test('сквозной: второе окружение с тем же именем артефакта не снимает предмет его владельцу', async () => {
  const { rt, agent } = rootWithArtifacts();                     // e0 владеет skills/own-a
  file(join(rt, 'e1', 'skills', 'own-a', 'SKILL.md'), 'другой текст');
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  await driveAt(rt, ENABLE, agent);
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const e0 = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  const e1 = JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8'));
  // Владелец остаётся со своим предметом: снятие — только у тех, кто его не приносил.
  assert.deepEqual(e0.skills, ['-skills/main-a', '-skills/main-b'], 'e0 видит свой own-a');
  assert.ok((e1.skills as string[]).includes('-skills/main-a') && (e1.skills as string[]).includes('-skills/main-b'));
});

test('сквозной: конфликт имени не подменяет артефакт — свой предмет окружению снят', async () => {
  const { rt, agent } = rootWithArtifacts();
  file(join(rt, 'e1', 'skills', 'own-a', 'SKILL.md'), 'другой текст');
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  await driveAt(rt, ENABLE, agent);
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const store = join(rt, '.store');
  const e1 = JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8'));
  // Под именем own-a в общем каталоге лежит чужой файл (копия e1 ушла в снимок): e1 обязан его не видеть.
  assert.ok((e1.skills as string[]).includes('-skills/own-a'), 'чужой предмет под своим именем не показывается');
  assert.ok(existsSync(join(store, 'skills', 'own-a')));
  assert.ok(readdirSync(store).some((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e1'))}-`)), 'своя копия — в снимке хранилища');
});

test('сквозной: снятие общих артефактов пишется путями, которые матчит pi', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  file(join(agent, 'extensions', 'pkg', 'index.ts'), 'i');         // расширение-каталог
  file(join(agent, 'skills', 'nested', 'inner', 'SKILL.md'), 'n'); // скилл глубже верхнего уровня
  file(join(agent, 'skills', 'top', 'SKILL.md'), 't');
  file(join(rt, 'e0', 'extensions', 'own-ext.ts'), '// e');
  file(join(rt, 'e0', 'skills', 'own-a', 'SKILL.md'), 'a');
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ extensions: ['extensions/own-ext.ts'] }));
  await driveAt(rt, ENABLE, agent);
  const e0 = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  // `-skills/nested` и `-extensions/pkg` pi не матчит: снятие — по каталогу со SKILL.md и по файлу расширения.
  assert.deepEqual(e0.skills, ['-skills/nested/inner', '-skills/top'], 'скилл снят по каталогу SKILL.md');
  assert.deepEqual(e0.extensions, ['-extensions/pkg/index.ts'], 'расширение снято по его входному файлу');
  assert.ok(existsSync(join(store, 'skills', 'nested', 'inner', 'SKILL.md')));
});

test('сквозной: сохранение формы связанного окружения сохраняет отметку вложенного скилла', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  file(join(agent, 'skills', 'main-a', 'SKILL.md'), 'm');
  file(join(rt, 'e0', 'skills', 'nested', 'inner', 'SKILL.md'), 'n');   // свой скилл глубже верхнего уровня
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ skills: ['skills/nested/inner'] }));
  await driveAt(rt, ENABLE, agent);
  assert.deepEqual(JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8')).skills,
    ['-skills/main-a'], 'общий скилл снят, свой вложенный — нет');
  // Правка без смены отметок («Сохранить» — строка 8): имя предмета не сворачивается в `nested-inner`.
  const { painted } = await driveAt(rt, ['down', 'e', ...Array(10).fill('down'), 'enter', 'ctrlc'], agent);
  assert.ok(painted.some((f) => f.includes(t('ru', 'form.updated', { v: join(rt, 'e0') }))), painted.join('\n').slice(-700));
  const after = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8')).skills as string[];
  assert.ok(!after.includes('-skills/nested-inner'), `имя предмета не испорчено: ${JSON.stringify(after)}`);
  assert.ok(!after.includes('-skills/nested/inner'), `свой вложенный скилл остался виден: ${JSON.stringify(after)}`);
});

test('сквозной: пользовательские ! и + в settings.<корень> переживают включение и правку формы', async () => {
  const { rt, agent } = rootWithArtifacts();
  const env = join(rt, 'e0');
  writeFileSync(join(env, 'settings.json'), JSON.stringify({
    skills: ['skills/own-a', '!skills/private/**', '+skills/own-a', '-prompts/deploy.md'],
  }));
  await driveAt(rt, ENABLE, agent);
  const after = JSON.parse(readFileSync(join(env, 'settings.json'), 'utf8'));
  const skills = after.skills as string[];
  assert.ok(skills.includes('!skills/private/**'), `glob пользователя сохранён: ${JSON.stringify(skills)}`);
  assert.ok(skills.includes('+skills/own-a'), 'force-included своего предмета хватает');
  assert.ok(!skills.includes('-skills/own-a'), 'свой предмет не снят');
  assert.deepEqual(skills.filter((s) => s.startsWith('-skills/')), ['-skills/main-a', '-skills/main-b']);
  assert.deepEqual(after.prompts, ['-prompts/deploy.md'], 'запись `-` чужого корня не потеряна');
  // Правка с сохранением: чужие override-записи не выбрасываются и не дублируются.
  await driveAt(rt, ['down', 'e', ...Array(10).fill('down'), 'enter', 'ctrlc'], agent);
  const saved = JSON.parse(readFileSync(join(env, 'settings.json'), 'utf8')).skills as string[];
  assert.equal(saved.filter((s) => s === '!skills/private/**').length, 1, `без дублей: ${JSON.stringify(saved)}`);
  assert.equal(saved.filter((s) => s === '+skills/own-a').length, 1);
});

test('сквозной: предмет, снятый пользовательским !glob, остаётся снятым после включения', async () => {
  const { rt, agent } = rootWithArtifacts();
  // у e0 есть свой скилл, который он сам снял глобом: включение не обязано его открывать
  file(join(rt, 'e0', 'skills', 'private', 'inner', 'SKILL.md'), 'p');
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ skills: ['!skills/private/**'] }));
  await driveAt(rt, ENABLE, agent);
  const skills = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8')).skills as string[];
  assert.ok(skills.includes('!skills/private/**'), 'glob цел');
  assert.ok(!skills.includes('+skills/private/inner'), 'включение не открыло снятое глобом');
  assert.ok(skills.includes('-skills/main-a') && skills.includes('-skills/main-b'), 'чужое снято');
});

test('сквозной: переименование окружения сохраняет метку конфликта и переносит снимки', async () => {
  const { rt, agent } = rootWithArtifacts();
  file(join(rt, 'e1', 'skills', 'own-a', 'SKILL.md'), 'другой текст');
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['skills/own-a'] }));
  await driveAt(rt, ENABLE, agent);                       // e0 уезжает в хранилище: имя own-a занято
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const store = join(rt, '.store');
  assert.ok(readdirSync(store).some((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e1'))}-`)), 'снимок конфликта e1 создан');

  // E на e1, дописать символ в имени, «Сохранить» (строка 8)
  const saved = await driveAt(rt, ['down', 'down', 'e', 'z', ...Array(10).fill('down'), 'enter', 'ctrlc'], agent);
  assert.ok(saved.painted.some((f) => f.includes(t('ru', 'form.updated', { v: join(rt, 'e1z') }))),
    saved.painted.join('\n').slice(-500));
  const snaps = readdirSync(store).filter((n) => n.startsWith('skills.from-'));
  assert.ok(snaps.some((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e1z'))}-`)), `снимки переехали: ${JSON.stringify(snaps)}`);
  assert.ok(!snaps.some((n) => n.startsWith(`skills.from-${storeAgentKey(join(rt, 'e1'))}-`)), `старых ключей не осталось: ${JSON.stringify(snaps)}`);

  const { painted } = await driveAt(rt, ['down', 'down', 'ctrlc'], agent);   // строка e1z → инфо-панель
  const head = t('ru', 'envs.problem.artifact', { v: '' }).replace(/:\s*$/, '');
  assert.ok(painted.some((f) => f.includes(head) && f.includes('skills/own-a')),
    `⚠ конфликта обязан остаться после переименования: ${painted.join('\n').slice(-500)}`);
});

test('сквозной: agents/ делится каталогом целиком, записей состава pi-env не пишет', async () => {
  const { rt, agent } = rootWithArtifacts();
  file(join(rt, 'e0', 'agents', 'sub.md'), 'e0');
  file(join(rt, 'e1', 'agents', 'sub.md'), 'e1');          // то же имя предмета → конфликт
  await driveAt(rt, ENABLE, agent);
  await driveAt(rt, ['down', 'down', 'e', 'down', 'down', 'down', 'enter', 'enter', 'ctrlc'], agent);
  const store = join(rt, '.store');
  assert.equal(readlinkSync(join(rt, 'e1', 'agents')), join(store, 'agents'), 'agents/ — симлинк хранилища');
  assert.ok(existsSync(join(store, 'agents', 'sub.md')), 'файл общий');
  assert.ok(readdirSync(store).some((n) => n.startsWith(`agents.from-${storeAgentKey(join(rt, 'e1'))}-`)), 'проигравшая копия — в снимке');
  // pi 1.6.1/1.7.0 не читает <agent>/agents и settings.agents: писать состав — рисовать управление,
  // которого нет, поэтому записей корня у окружения и основного агента быть не должно
  assert.equal(JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8')).agents, undefined);
  assert.equal(JSON.parse(readFileSync(join(agent, 'settings.json'), 'utf8')).agents, undefined);
});

test('сквозной: строки Промпты/Темы в форме связанного окружения — пикер, отметка, сохранение', async () => {
  const { rt, agent } = rootWithArtifacts();
  await driveAt(rt, ENABLE, agent);                       // e0 + main связаны, `prompts/deploy.md` и `themes/dark.json` в хранилище

  // Открываем форму e0 (строки списка: основной, e0), видим оба списка пустыми
  const { painted: form } = await driveAt(rt, ['down', 'e', 'ctrlc'], agent);
  assert.ok(paintedHas(form, 'Промпты: 0'), form.join('\n').slice(-700));
  assert.ok(paintedHas(form, 'Темы: 0'), form.join('\n').slice(-700));

  // 7 ↓ → «Промпты» (строка 7), Enter — пикер, Enter — отметить deploy.md, Esc — назад
  const { painted } = await driveAt(rt, ['down', 'e', ...Array(7).fill('down'), 'enter', 'enter', 'esc', 'ctrlc'], agent);
  const marks = painted.filter((f) => f.includes('deploy.md'));
  assert.ok(marks.some((f) => f.includes('✓ deploy.md')), marks.join('\n').slice(-300));

  // Сохраняем и проверяем запись `settings.json`: отметка снята — `-`-записи темы/промпта не остаётся
  const saved = await driveAt(rt, ['down', 'e', ...Array(7).fill('down'), 'enter', 'enter', 'esc', ...Array(3).fill('down'), 'enter', 'ctrlc'], agent);
  assert.ok(saved.painted.some((f) => f.includes(t('ru', 'form.updated', { v: join(rt, 'e0') }))), saved.painted.join('\n').slice(-700));
  const env = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  // deploy.md отмечен → его снятия нет в записи
  assert.ok(!env.prompts?.includes('-prompts/deploy.md'), `отмеченный промпт не снимается: ${JSON.stringify(env.prompts)}`);
  // тема не отмечена (не пела трепака в теме) — её снятие остаётся
  assert.ok((env.themes ?? []).includes('-themes/dark.json'), `dark.json снят как и до сохранения: ${JSON.stringify(env.themes)}`);
});

test('сквозной: пикер инструментов связанного окружения рисует предмет общего корня, которого в каталоге main-агента нет', async () => {
  const { rt, agent } = rootWithArtifacts();
  await driveAt(rt, ENABLE, agent);                       // все семь корней e0 и main связаны
  // Расширение-каталог, принесённый в общий каталог другим окружением: каталог main-агента
  // перечисляет только файлы верхнего уровня extensions/, поэтому этот предмет ему не виден.
  file(join(rt, '.store', 'extensions', 'pkg', 'index.ts'), 'f');

  // E на e0 (строка 1 списка), 4 ↓ → «Свои инструменты», Enter — пикер: предмет общего корня виден.
  const { painted } = await driveAt(rt, ['down', 'e', ...Array(4).fill('down'), 'enter', 'ctrlc'], agent);
  assert.ok(paintedHas(painted, '✓ pkg/index.ts'), painted.join('\n').slice(-700));

  // Снять отметку (Enter), Esc, 6 ↓ → «Сохранить» (строка 10), Enter: запись `-extensions/pkg/index.ts`.
  await driveAt(rt, ['down', 'e', ...Array(4).fill('down'), 'enter', 'enter', 'esc', ...Array(6).fill('down'), 'enter', 'ctrlc'], agent);
  const env = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  assert.deepEqual(env.extensions, ['-extensions/pkg/index.ts'], `снятый предмет общего корня записан: ${JSON.stringify(env)}`);
});

test('сквозной: пикер скиллов связанного окружения рисует вложенный предмет общего корня', async () => {
  const { rt, agent } = rootWithArtifacts();
  await driveAt(rt, ENABLE, agent);
  // Вложенный скилл: каталог main-агента видит только верхний уровень (`nested`),
  // а предметы общего корня — каталоги, где прямо лежит SKILL.md (`nested/inner`).
  file(join(rt, '.store', 'skills', 'nested', 'inner', 'SKILL.md'), 'n');

  const { painted } = await driveAt(rt, ['down', 'e', ...Array(6).fill('down'), 'enter', 'ctrlc'], agent);
  assert.ok(paintedHas(painted, 'nested/inner'), painted.join('\n').slice(-700));
});

function paintedHas(painted: string[], needle: string): boolean {
  return painted.some((f) => f.includes(needle));
}

// Путь хранилища не читается (chmod 000 на <root>/.store): корни окружения в состоянии
// `unreadable` — связь цела, но stat сквозь симлинк падает в EACCES. «Не linked» отсюда НЕ
// значит «корня нет»: до этой правки doSubmit передавал в updateEnvironmentAt только linked-корни,
// и «Сохранить» стирало записи состава settings.extensions/skills молча (existsSync гасил
// EACCES как «нет»). doSubmit обязан передавать unreadableRoots из снимка rootLinks.
// Под root права не работают — такой прогон там не выполняется.
test('сквозной: сохранение формы при нечитаемом хранилище не стирает записи состава settings.<root>', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  const env = join(rt, 'e0');
  mkdirSync(env, { recursive: true });
  for (const r of ['extensions', 'skills', 'prompts', 'themes']) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  file(join(store, 'extensions', 'pkg', 'index.ts'), 'p');
  file(join(store, 'skills', 'a', 'SKILL.md'), 'a');
  const composition = {
    extensions: ['-extensions/pkg/index.ts'],
    skills: ['-skills/a'],
    prompts: ['-prompts/x.md'],
    themes: ['-themes/y.json'],
  };
  writeFileSync(join(env, 'settings.json'), JSON.stringify(composition));
  try {
    chmodSync(store, 0o000);
    // down → e0 (строка 0 — основной агент), e — правка; linked-корней нет, marks undefined,
    // поэтому строк «Промпты»/«Темы» нет: «Сохранить» — строка 8. enter — submit.
    const { painted } = await driveAt(rt, ['down', 'e', ...Array(8).fill('down'), 'enter', 'ctrlc'], agent);
    const after = JSON.parse(readFileSync(join(env, 'settings.json'), 'utf8'));
    for (const r of ['extensions', 'skills', 'prompts', 'themes'] as const)
      assert.deepEqual(after[r], composition[r], `состав ${r} не стёрт: ${JSON.stringify(after)}`);
    assert.ok(paintedHas(painted, t('ru', 'form.updated', { v: env })), painted.join('\n').slice(-700));
  } finally {
    chmodSync(store, 0o755);
  }
});

// Broken-корень — тот же класс, что unreadable: висячая симлинк-ссылка (цель удалена —
// хранилище переехало или удалено) отвечает «нет» на existsSync, и «Сохранить» стирало
// записи состава settings.<root> молча (после починки связи R записи снова были бы нужны).
// doSubmit передаёт brokenRoots из снимка rootLinks. chmod не нужен — прогон работает и под root.
test('сквозной: сохранение формы при broken-корне не стирает записи состава settings.<root>', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  const env = join(rt, 'e0');
  mkdirSync(env, { recursive: true });
  for (const r of ['extensions', 'skills']) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  file(join(store, 'extensions', 'pkg', 'index.ts'), 'p');
  file(join(store, 'skills', 'a', 'SKILL.md'), 'a');
  const composition = { extensions: ['-extensions/pkg/index.ts'], skills: ['-skills/a'] };
  writeFileSync(join(env, 'settings.json'), JSON.stringify(composition));
  // цели удалены — ссылки висят ('broken')
  rmSync(join(store, 'extensions'), { recursive: true, force: true });
  rmSync(join(store, 'skills'), { recursive: true, force: true });
  // down → e0 (строка 0 — основной агент), e — правка; linked-корней нет, marks undefined,
  // поэтому строк «Промпты»/«Темы» нет: «Сохранить» — строка 8. enter — submit.
  const { painted } = await driveAt(rt, ['down', 'e', ...Array(8).fill('down'), 'enter', 'ctrlc'], agent);
  const after = JSON.parse(readFileSync(join(env, 'settings.json'), 'utf8'));
  for (const r of ['extensions', 'skills'] as const)
    assert.deepEqual(after[r], composition[r], `состав ${r} не стёрт: ${JSON.stringify(after)}`);
  assert.ok(paintedHas(painted, t('ru', 'form.updated', { v: env })), painted.join('\n').slice(-700));
});

// Обещание фикса 0664e19: «запись settings.<root> остаётся как есть — R починит связь,
// и запись снова будет валидна». Ноги покрыты по отдельности (тесты repair на починку
// связи, тесты linked-сохранения на состав), однако склейка «broken → сохранение формы
// (запись цела) → R → сохранение формы (состав пишется из marks)» могла расходиться:
// сохранение после R обязано переписать сохранённые -записи актуальным составом общего
// каталога, а не оставить старые записи из устаревшего снимка rootLinks (без
// cache.invalidate() после R edit-start и doSubmit взяли бы снимок до починки — корни
// остались бы «broken», marks не предзаполнились бы, а сохранение прошло бы по
// файловой семантике с brokenRoots и оставило '-skills/a').
test('сквозной: путь broken → сохранение формы (запись цела) → R → сохранение формы (состав из marks)', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  const env = join(rt, 'e0');
  mkdirSync(env, { recursive: true });
  for (const r of ['extensions', 'skills']) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  file(join(store, 'extensions', 'pkg', 'index.ts'), 'p');
  file(join(store, 'skills', 'a', 'SKILL.md'), 'a');
  const composition = { extensions: ['-extensions/pkg/index.ts'], skills: ['-skills/a'] };
  writeFileSync(join(env, 'settings.json'), JSON.stringify(composition));
  // Каталог хранилища ЖИВ (R чинит на существующие цели), а ссылки висят на
  // отсутствующих целях: rootLinkState отвечает 'broken' (stat цели — ENOENT).
  unlinkSync(join(env, 'extensions'));
  unlinkSync(join(env, 'skills'));
  symlinkSync(join(rt, '.store', 'gone-extensions'), join(env, 'extensions'), 'dir');
  symlinkSync(join(rt, '.store', 'gone-skills'), join(env, 'skills'), 'dir');

  // Нога 1: сохранение при broken-корне — записи состава целы (фикс 0664e19).
  // down → e0 (строка 0 — основной агент), e — правка; linked-корней нет, marks
  // undefined, поэтому строк «Промпты»/«Темы» нет: «Сохранить» — строка 8.
  await driveAt(rt, ['down', 'e', ...Array(8).fill('down'), 'enter', 'ctrlc'], agent);
  const afterBroken = JSON.parse(readFileSync(join(env, 'settings.json'), 'utf8'));
  assert.deepEqual(afterBroken.extensions, composition.extensions,
    `broken-сохранение: запись extensions цела: ${JSON.stringify(afterBroken)}`);
  assert.deepEqual(afterBroken.skills, composition.skills,
    `broken-сохранение: запись skills цела: ${JSON.stringify(afterBroken)}`);

  // Ноги 2+3 в ОДНОМ прогоне — склейка: R чинит связь (снимок инвалидируется),
  // а следующее «e» в том же run() уже видит linked-корни и предзаполняет marks.
  // down → e0, r — починка; e — правка (marks из записей: «Скиллы» — строка 6),
  // down×6 → «Скиллы», enter — пикер, space — отметка скилла 'a' (видимый),
  // esc — назад в форму (курсор на строке), down×2 → «Сохранить» (строка 8:
  // «Промпты»/«Темы» не связаны), enter — submit.
  const { painted } = await driveAt(rt, ['down', 'r', 'e', ...Array(6).fill('down'), 'enter', 'space', 'esc', ...Array(2).fill('down'), 'enter', 'ctrlc'], agent);
  assert.equal(readlinkSync(join(env, 'extensions')), join(store, 'extensions'),
    `R починил extensions: ${painted.join('\n').slice(-700)}`);
  assert.equal(readlinkSync(join(env, 'skills')), join(store, 'skills'), 'R починил skills');
  assert.ok(paintedHas(painted, t('ru', 'status.store-repaired')), painted.join('\n').slice(-700));
  // Состав записан ЗАНОВО из marks: отмеченный скилл 'a' теряет '-skills/a',
  // неотмеченный pkg его '-extensions/pkg/index.ts' сохраняет.
  const afterLinked = JSON.parse(readFileSync(join(env, 'settings.json'), 'utf8'));
  assert.ok(!(afterLinked.skills ?? []).includes('-skills/a'),
    `сохранение после R переписало состав из marks: ${JSON.stringify(afterLinked)}`);
  assert.deepEqual(afterLinked.extensions, composition.extensions,
    `неотмеченный pkg сохранил запись: ${JSON.stringify(afterLinked)}`);
  assert.ok(paintedHas(painted, t('ru', 'form.updated', { v: env })), painted.join('\n').slice(-700));
});

// Контракт cache.invalidate() после R (находка мутационной проверки карточки 32c815d4):
// единственная причина пересканировать кэш вне invalidate — подпись дерева, а починка
// ссылок меняет её сама (mtime каталога окружения, stat целей), поэтому тест «broken → R →
// сохранение» выжил мутацию «убрать cache.invalidate()»: cache.get() пересканировал сам.
// Явный invalidate — контракт для быстрого ввода (две операции в пределах одного мс mtime).
// Здесь подпись заморожена константой (deps.scanSignature): кэш обязан пересканировать
// ТОЛЬКО по invalidate. Без него «e» берёт устаревший снимок (корни broken, marks
// undefined), сохранение идёт по файловой семантике с brokenRoots — '-skills/a' остаётся,
// и ассерт состава падает (сам readlink и статус проходят и под мутацией: ремонт на диске
// выполняется, различие именно в снимке, который видит следующая клавиша).
// У инжектированной подписи счётчик вызовов: ассерт sigCalls > 0 закрепляет и сам seam
// run.ts (прокидывание deps.scanSignature в createScanCache) — без него инжектированная
// функция не вызывается ни разу, и мутация «убрать seam» не выживает (находка ревью e5949f7).
test('сквозной: R инвалидирует кэш — при замороженной подписи снимок после починки свежий', async () => {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  const env = join(rt, 'e0');
  mkdirSync(env, { recursive: true });
  for (const r of ['extensions', 'skills']) {
    mkdirSync(join(store, r), { recursive: true });
    symlinkSync(join(store, r), join(env, r), 'dir');
  }
  file(join(store, 'extensions', 'pkg', 'index.ts'), 'p');
  file(join(store, 'skills', 'a', 'SKILL.md'), 'a');
  const composition = { extensions: ['-extensions/pkg/index.ts'], skills: ['-skills/a'] };
  writeFileSync(join(env, 'settings.json'), JSON.stringify(composition));
  // Цели ссылок удалены — связь 'broken'; каталог хранилища жив, R чинит на существующие цели.
  unlinkSync(join(env, 'extensions'));
  unlinkSync(join(env, 'skills'));
  symlinkSync(join(rt, '.store', 'gone-extensions'), join(env, 'extensions'), 'dir');
  symlinkSync(join(rt, '.store', 'gone-skills'), join(env, 'skills'), 'dir');

  // Клавиши — нога 2 теста «broken → R → сохранение»: down → e0, r — починка;
  // e — правка (marks из записей: «Скиллы» — строка 6), down×6 → «Скиллы», enter — пикер,
  // space — отметка скилла 'a', esc — назад в форму, down×2 → «Сохранить» (строка 8), enter.
  let sigCalls = 0;
  const { painted } = await driveAt(rt,
    ['down', 'r', 'e', ...Array(6).fill('down'), 'enter', 'space', 'esc', ...Array(2).fill('down'), 'enter', 'ctrlc'],
    agent, undefined, { scanSignature: () => { sigCalls++; return 'frozen'; } });
  assert.ok(sigCalls > 0,
    `deps.scanSignature не дошла до кэша — seam в run.ts не прокидывается (${sigCalls} вызовов)`);
  assert.equal(readlinkSync(join(env, 'extensions')), join(store, 'extensions'), 'R починил extensions');
  assert.equal(readlinkSync(join(env, 'skills')), join(store, 'skills'), 'R починил skills');
  assert.ok(paintedHas(painted, t('ru', 'status.store-repaired')), painted.join('\n').slice(-700));
  // Состав записан ЗАНОВО из marks: без свежего снимка roots остались бы broken в
  // doSubmit, и '-skills/a' сохранилась бы как есть.
  const afterLinked = JSON.parse(readFileSync(join(env, 'settings.json'), 'utf8'));
  assert.ok(!(afterLinked.skills ?? []).includes('-skills/a'),
    `сохранение после R переписало состав из marks: ${JSON.stringify(afterLinked)}`);
  assert.deepEqual(afterLinked.extensions, composition.extensions,
    `неотмеченный pkg сохранил запись: ${JSON.stringify(afterLinked)}`);
  assert.ok(paintedHas(painted, t('ru', 'form.updated', { v: env })), painted.join('\n').slice(-700));
});

// --- Подрез 2b′: общий состав артефактов ---

/**
 * Корень с включённым хранилищем: e0 и e1 связаны с <store> по `skills`, в общем каталоге
 * предмет `e2e`; e0 снял его `-`-записью, e1 видит. Реестр пакетов пуст (включение хранилища
 * пишет `<store>/settings.json` даже без объявленных пакетов) — строка состава стоит на
 * месте строки пакетов пустого списка.
 */
function rootWithLinkedSkills(): { rt: string; agent: string } {
  const agent = agentWithPackage();
  const rt = tmpDir();
  writeFileSync(join(rt, '.pi-env.json'), JSON.stringify({ ...DEFAULT_APP_SETTINGS, language: 'ru' }));
  const store = join(rt, '.store');
  file(join(store, 'skills', 'e2e', 'SKILL.md'), 'e2e');
  writeFileSync(join(store, 'settings.json'), JSON.stringify({ packages: [] }));
  for (const name of ['e0', 'e1']) {
    mkdirSync(join(rt, name), { recursive: true });
    symlinkSync(join(store, 'skills'), join(rt, name, 'skills'), 'dir');
  }
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ skills: ['-skills/e2e'] }));
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({}));
  return { rt, agent };
}

test('сквозной: общий состав артефактов — суб-экран, подтверждение жертв и запись состава', async () => {
  const { rt, agent } = rootWithLinkedSkills();
  // Вкладка «Расширения» (TAB, selected=0): пакетов нет — «Обновить все» (0), «Установить» (1),
  // строка состава (2). Enter — суб-экран списка; Enter по предмету — подтверждение (цель
  // «включить»: e0 снял предмет, жертва одна); Enter — запись состава во все связанные.
  const { painted, launches } = await driveAt(rt, ['tab', 'down', 'down', 'enter', 'enter', 'enter', 'ctrlc'], agent);
  const all = painted.join('\n');
  // Строка вкладки: предмет в общем каталоге есть — строка обещает работу
  assert.ok(paintedHas(painted, t('ru', 'btn.artifact-comp', { n: 1 })), all.slice(-1400));
  // Суб-экран: предмет, кто видит, кто снял и чем
  assert.ok(paintedHas(painted, 'skills/e2e'), all.slice(-1400));
  assert.ok(paintedHas(painted, 'e0: ' + t('ru', 'ext.comp.via.entry')), all.slice(-1400));
  // Подтверждение: цель и список жертв до применения
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.target-on')), all.slice(-1400));
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.will-change', { n: 1 })), all.slice(-1400));
  // Итог: запись состоялась, состав записан в одном окружении (e1 уже был в целевом состоянии)
  assert.ok(paintedHas(painted, t('ru', 'status.comp-applied', { n: 1 })), all.slice(-700));
  // Диск: `-`-запись e0 снята (список пуст — ключ снят), e1 не тронут
  const e0 = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  assert.ok(!(e0.skills ?? []).includes('-skills/e2e'), JSON.stringify(e0));
  const e1 = JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8'));
  assert.deepEqual(e1, {}, JSON.stringify(e1));
  // Состав — синхронная файловая операция: дочерних процессов нет
  assert.deepEqual(launches, [], 'состав не запускает pi-команды');
});

test('сквозной: предмет, который никто не снимал — цель «скрыть», жертвы — видящие', async () => {
  const { rt, agent } = rootWithLinkedSkills();
  // e0 убираем из фикстуры снятия: предмет видят оба связанных — цель по умолчанию «скрыть»
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({}));
  const { painted } = await driveAt(rt, ['tab', 'down', 'down', 'enter', 'enter', 'enter', 'ctrlc'], agent);
  const all = painted.join('\n');
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.target-off')), all.slice(-1400));
  // Жертвы off — видящие (e0 и e1); object-формы нет — обе в списке
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.will-change', { n: 2 })), all.slice(-1400));
  assert.ok(paintedHas(painted, t('ru', 'status.comp-applied', { n: 2 })), all.slice(-700));
  // Диск: у обоих окружений предмет снят `-`-записью
  for (const name of ['e0', 'e1']) {
    const s = JSON.parse(readFileSync(join(rt, name, 'settings.json'), 'utf8'));
    assert.deepEqual(s.skills, ['-skills/e2e'], `${name}: ${JSON.stringify(s)}`);
  }
});

test('сквозной: объект-форма settings.skills — предмет виден, но в жертвы не входит', async () => {
  const { rt, agent } = rootWithLinkedSkills();
  // e0 в object-форме (deprecated-запись pi мигрирует сам): виден, но состав туда не пишется.
  // e1 ничего не снял — предмет видят оба; цель по умолчанию «скрыть», жертва только e1:
  // e0 в object-форме — НЕ жертва (запись туда была бы стёрта молча).
  writeFileSync(join(rt, 'e0', 'settings.json'),
    JSON.stringify({ skills: { enableSkillCommands: true, customDirectories: [] } }));
  const { painted } = await driveAt(rt, ['tab', 'down', 'down', 'enter', 'enter', 'enter', 'ctrlc'], agent);
  const all = painted.join('\n');
  // Суб-экран: object-форма помечена (текст длинный — переносится по ширине панели,
  // проверяются куски первой строки переноса) и перечислены окружения в этой форме
  assert.ok(paintedHas(painted, 'settings.skills'), all.slice(-1400));
  assert.ok(paintedHas(painted, 'объектной форме'), all.slice(-1400));
  assert.ok(paintedHas(painted, 'e0'), all.slice(-1400));
  // Цель «скрыть», жертва одна (e1): object-форма e0 в список жертв не попала
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.target-off')), all.slice(-1400));
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.will-change', { n: 1 })), all.slice(-1400));
  assert.ok(paintedHas(painted, t('ru', 'status.comp-applied', { n: 1 })), all.slice(-700));
  // Диск: object-форма e0 НЕ перезаписана, e1 получил снятие предмета
  const e0 = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  assert.deepEqual(e0.skills, { enableSkillCommands: true, customDirectories: [] }, JSON.stringify(e0));
  const e1 = JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8'));
  assert.deepEqual(e1.skills, ['-skills/e2e'], JSON.stringify(e1));
});

test('сквозной: extglob-маска — подтверждение обещает ровно тех, кого тронет очередь (находка 2 ревью f95b2f7)', async () => {
  const { rt, agent } = rootWithLinkedSkills();
  // e0 — неразобранная pi-env extglob-маска `!skills/@(e2e|x)`: pi (minimatch) её РАЗБИРАЕТ
  // и могла бы снять предмет, pi-env — нет, поэтому `+` пишется вслепую. e1 снял предмет
  // `-`-записью (в фикстуре rootWithLinkedSkills снимал e0 — здесь меняем ролями).
  // Снимок: visible=[e0], disabled=[e1], opaque=[e0] — цель on, жертвы двое.
  // Прежняя панель обещала ОДНУ жертву (снявшую), а очередь трогала обоих: e0 получал `+`
  // вне списка — подтверждение должно перечислять ровно набор записи очереди.
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ skills: ['!skills/@(e2e|x)'] }));
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['-skills/e2e'] }));
  const { painted, launches } = await driveAt(rt, ['tab', 'down', 'down', 'enter', 'enter', 'enter', 'ctrlc'], agent);
  const all = painted.join('\n');
  // Суб-экран: e0 видит предмет (маску pi-env не разбирает — предмет считается видимым)
  assert.ok(paintedHas(painted, 'skills/e2e'), all.slice(-1400));
  // Подтверждение: жертвы ДВОЕ — e1 (снявший) и e0 (opaque-маска)
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.target-on')), all.slice(-1400));
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.will-change', { n: 2 })), all.slice(-1400));
  // Итог: записано ровно в двух — обещание совпало с результатом
  assert.ok(paintedHas(painted, t('ru', 'status.comp-applied', { n: 2 })), all.slice(-700));
  // Диск: e0 — маска сохранена, `+` дописан вслепую; e1 — `-`-запись снята (список пуст — ключ снят)
  const e0 = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  assert.deepEqual(e0.skills, ['!skills/@(e2e|x)', '+skills/e2e'], JSON.stringify(e0));
  const e1 = JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8'));
  assert.deepEqual(e1, {}, JSON.stringify(e1));
  assert.deepEqual(launches, [], 'состав не запускает pi-команды');
});

test('сквозной: opaque с `+`-записью предмета — подтверждение обещает одного, очередь пишет одного (находка 1 ревью c446cdf)', async () => {
  const { rt, agent } = rootWithLinkedSkills();
  // e0: extglob-маска + `+`-запись e2e — состояние после on-операции экрана состава (он сам
  // дописывает `+` opaque-окружению) или после отметки формы (compositionOf пишет `+`
  // отмеченному при маске). setItemGlobal при hasPlus записи не меняет — очередь пропускает
  // такое окружение; прежний снимок обещал обоих (e0 в opaque): n=2 при записи n=1.
  writeFileSync(join(rt, 'e0', 'settings.json'), JSON.stringify({ skills: ['!skills/@(e2e|x)', '+skills/e2e'] }));
  writeFileSync(join(rt, 'e1', 'settings.json'), JSON.stringify({ skills: ['-skills/e2e'] }));
  const { painted, launches } = await driveAt(rt, ['tab', 'down', 'down', 'enter', 'enter', 'enter', 'ctrlc'], agent);
  const all = painted.join('\n');
  // Цель on (снятый e1 есть); жертва ОДНА — e0 отфильтрован (hasPlus), n=2 исключено
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.target-on')), all.slice(-1400));
  assert.ok(paintedHas(painted, t('ru', 'ext.comp.will-change', { n: 1 })), all.slice(-1400));
  assert.ok(!paintedHas(painted, t('ru', 'ext.comp.will-change', { n: 2 })), all.slice(-1400));
  assert.ok(paintedHas(painted, t('ru', 'status.comp-applied', { n: 1 })), all.slice(-700));
  // Диск: e0 НЕ тронут (маска и `+` на месте, второй `+` не дописан), e1 — `-`-запись снята
  const e0 = JSON.parse(readFileSync(join(rt, 'e0', 'settings.json'), 'utf8'));
  assert.deepEqual(e0.skills, ['!skills/@(e2e|x)', '+skills/e2e'], JSON.stringify(e0));
  const e1 = JSON.parse(readFileSync(join(rt, 'e1', 'settings.json'), 'utf8'));
  assert.deepEqual(e1, {}, JSON.stringify(e1));
  assert.deepEqual(launches, [], 'состав не запускает pi-команды');
});
