/**
 * Синтетические тесты чистого ядра scripts/mutate-kill.mjs (групповой kill дерева
 * сборки + жёсткий горизонт фазы снятя).
 *
 * Why вынесены в модуль и тесты синтетические (по образцу helpers-mutate.ts и
 * memory bc5964ca): ветки недетерминированны для интеграционных тестов mutate.mjs —
 * срабатывание горизонта требует члена группы, пережившего SIGKILL (непрерываемый сон;
 * в POSIX SIGKILL не берёт никого, кроме D-состояния), а эффект build.unref() заметен
 * только при выстрелившем горизонте. В скрипте-дочернем-процессе эти ветки мутациями
 * не убивались («убрать build.unref», «SIGKILL всегда»). Инжект {kill, groupAlive,
 * setTimer, clearTimer, now} делает обе ветки достижимыми без лживых фикстур:
 * часы, таймеры и живость группы — синтетика.
 *
 * Покрываются: SIGTERM группе (отрицательный pid) и опрос живости; эскалация SIGKILL
 * на grace и НЕ раньше (заодно убивает мутацию «потолок по Date.now()»: настенные
 * часы синтетики не двигаются — разность осталась бы меньше grace); мёртвой группе
 * SIGKILL не уходит и опрос снимается; потолок считается ИНЖЕКТИРОВАННЫМ часами;
 * дробный grace не роняет BigInt (Math.trunc — ветка достижима через экспорт модуля,
 * мутация «убрать Math.trunc» убивается этим тестом); откат на прямой kill при
 * недоступном групповом (ESRCH); отсутствие pid — только прямой kill, без опроса;
 * горизонт: выстрел (честная причина + build.unref()) и снятие выходом сборки
 * (clear — выстрела нет, повторный clear после выстрела — no-op).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExitHorizon, killBuildTree } from '../scripts/mutate-kill.mjs';
import type { BuildLike, KillDeps } from '../scripts/mutate-kill.mjs';

interface FakeEnv {
  deps: KillDeps;
  build: BuildLike;
  /** Сигналы, ушедшие через deps.kill (pid отрицательный — группе). */
  sent: Array<{ pid: number; signal: string }>;
  /** Сигналы, ушедшие прямым build.kill (откат при недоступном групповом). */
  buildKills: string[];
  /** Вызовы build.unref(). */
  unrefs: number;
  /** Причины, переданные onExpire горизонта. */
  expired: string[];
  /** Заведенные таймеры (id, callback, ms). */
  timers: Array<{ id: number; fn: () => void; ms: number }>;
  alive: { value: boolean };
  /** Сдвинуть инжектированные часы (нс). */
  advance(ms: number): void;
  /** Вызвать старший таймер, сдвинув часы на его ms (как настоящий таймаут). */
  fire(): void;
  /** Вызвать старший таймер БЕЗ движения часов (постоянные часы). */
  tick(): void;
  /** Прогнать опрос: пока есть таймеры и до `ticks` раз. */
  drivePoll(ticks: number): void;
}

function makeEnv(opts: { pid?: number; groupAlive?: boolean; killThrows?: boolean } = {}): FakeEnv {
  const sent: Array<{ pid: number; signal: string }> = [];
  const buildKills: string[] = [];
  const unrefs: { count: number } = { count: 0 };
  const expired: string[] = [];
  const timers: Array<{ id: number; fn: () => void; ms: number }> = [];
  const alive = { value: opts.groupAlive ?? true };
  let nextId = 1;
  let nowNs = 0n;
  const deps: KillDeps = {
    kill: (pid, signal) => {
      if (opts.killThrows) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      sent.push({ pid, signal });
    },
    groupAlive: () => alive.value,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    now: () => nowNs,
  };
  const build: BuildLike = {
    pid: opts.pid,
    kill: (signal) => {
      buildKills.push(signal);
    },
    unref: () => {
      unrefs.count++;
    },
  };
  const fireOne = (advanceClock: boolean) => {
    const t = timers.shift();
    assert.ok(t, 'таймер не заведён — driving beyond armed state');
    if (advanceClock) nowNs += BigInt(t.ms) * 1_000_000n;
    t.fn();
  };
  return {
    deps,
    build,
    sent,
    buildKills,
    get unrefs() {
      return unrefs.count;
    },
    expired,
    timers,
    alive,
    advance: (ms) => {
      nowNs += BigInt(ms) * 1_000_000n;
    },
    fire: () => fireOne(true),
    tick: () => fireOne(false),
    drivePoll: (ticks) => {
      for (let i = 0; i < ticks && timers.length > 0; i++) fireOne(true);
    },
  };
}

const sigkils = (env: FakeEnv) => env.sent.filter((s) => s.signal === 'SIGKILL').length;

test('killBuildTree: SIGTERM уходит группе (отрицательный pid), опрос живости заведён', () => {
  const env = makeEnv({ pid: 4242 });
  killBuildTree(env.build, 1000, env.deps);
  assert.deepEqual(env.sent, [{ pid: -4242, signal: 'SIGTERM' }]);
  assert.equal(env.timers.length, 1);
  // Шаг опроса закреплён документацией (KILL_POLL_MS = 50 мс в mutate-kill.mjs).
  assert.equal(env.timers[0].ms, 50);
});

test('killBuildTree: SIGKILL группе на grace, но не раньше', () => {
  const env = makeEnv({ pid: 4242 });
  killBuildTree(env.build, 1000, env.deps);
  // 19 тиков = 950 мс — grace ещё не истёк: эскалации нет, опрос продолжается.
  env.drivePoll(19);
  assert.equal(sigkils(env), 0);
  assert.equal(env.timers.length, 1);
  // 20-й тик = 1000 мс — потолок grace: SIGKILL группе, опрос снят.
  env.fire();
  assert.deepEqual(env.sent, [
    { pid: -4242, signal: 'SIGTERM' },
    { pid: -4242, signal: 'SIGKILL' },
  ]);
  assert.equal(env.timers.length, 0);
});

test('killBuildTree: потолок считается инжектированными часами — постоянные часы не эскалируют', () => {
  const env = makeEnv({ pid: 4242 });
  killBuildTree(env.build, 1000, env.deps);
  // Часы синтетики не двигаются: 100 тиков, но разность остаётся нулевой.
  for (let i = 0; i < 100; i++) env.tick();
  assert.equal(sigkils(env), 0);
  assert.equal(env.timers.length, 1);
});

test('killBuildTree: мёртвой группе SIGKILL не уходит, опрос снят', () => {
  const env = makeEnv({ pid: 4242, groupAlive: false });
  killBuildTree(env.build, 1000, env.deps);
  // Первый тик: группы нет — SIGTERM хватило, эскалация не нужна.
  env.fire();
  assert.deepEqual(env.sent, [{ pid: -4242, signal: 'SIGTERM' }]);
  assert.equal(env.timers.length, 0);
  // Опрос не пересоздаётся: «прогнать» дальше нечего (инверсия проверки живости
  // послала бы SIGKILL и оставила бы таймер — обе половины падают здесь).
  env.advance(5000);
  assert.equal(sigkils(env), 0);
});

test('killBuildTree: дробный grace не роняет BigInt (Math.trunc)', () => {
  const env = makeEnv({ pid: 4242 });
  // Без Math.trunc: BigInt(1000.5) — RangeError («not an integer»).
  killBuildTree(env.build, 1000.5, env.deps);
  assert.deepEqual(env.sent, [{ pid: -4242, signal: 'SIGTERM' }]);
  // Округление вниз до 1000: эскалация на отметке 1000 мс, не раньше.
  env.drivePoll(19);
  assert.equal(sigkils(env), 0);
  env.fire();
  assert.equal(sigkils(env), 1);
});

test('killBuildTree: групповой kill недоступен (ESRCH) — откат на прямой kill ребёнка', () => {
  const env = makeEnv({ pid: 4242, killThrows: true });
  killBuildTree(env.build, 1000, env.deps);
  assert.deepEqual(env.buildKills, ['SIGTERM']);
  env.drivePoll(21); // grace истёк на 20-м тике
  assert.deepEqual(env.buildKills, ['SIGTERM', 'SIGKILL']);
  assert.equal(env.timers.length, 0);
});

test('killBuildTree: без pid — только прямой kill ребёнка, без опроса', () => {
  const env = makeEnv({ pid: undefined });
  killBuildTree(env.build, 1000, env.deps);
  assert.deepEqual(env.buildKills, ['SIGTERM']);
  assert.equal(env.timers.length, 0);
});

test('createExitHorizon: выстрел — честная причина и build.unref()', () => {
  const env = makeEnv({});
  const reason = 'после SIGKILL группе выхода сборки не дождались за 2000 мс';
  createExitHorizon({
    build: env.build,
    horizonMs: 3300,
    reason,
    onExpire: (r) => {
      env.expired.push(r);
    },
    deps: env.deps,
  });
  // Дедлайн АБСОЛЮТНЫЙ от старта сборки — pass-through: таймер заведён на horizonMs.
  assert.equal(env.timers.length, 1);
  assert.equal(env.timers[0].ms, 3300);
  env.fire();
  assert.deepEqual(env.expired, [reason]);
  // unref снимает handle живого ребёнка: без него процесс висел бы рядом с ним.
  assert.equal(env.unrefs, 1);
});

test('createExitHorizon: clear() снимает горизонт — выстрела нет', () => {
  const env = makeEnv({});
  // Выход сборки: finish снимает горизонт — выстрел не имеет права состояться.
  const horizon = createExitHorizon({
    build: env.build,
    horizonMs: 3300,
    reason: 'R',
    onExpire: (r) => {
      env.expired.push(r);
    },
    deps: env.deps,
  });
  horizon.clear();
  assert.equal(env.timers.length, 0);
  env.advance(10_000);
  assert.deepEqual(env.expired, []);
  assert.equal(env.unrefs, 0);
});

test('createExitHorizon: clear() после выстрела — no-op', () => {
  const env = makeEnv({});
  const horizon = createExitHorizon({
    build: env.build,
    horizonMs: 3300,
    reason: 'R',
    onExpire: (r) => {
      env.expired.push(r);
    },
    deps: env.deps,
  });
  env.fire();
  assert.equal(env.expired.length, 1);
  // Повторный clear (finish зовётся из обработчиков выхода) не должен падать.
  horizon.clear();
  assert.equal(env.timers.length, 0);
});