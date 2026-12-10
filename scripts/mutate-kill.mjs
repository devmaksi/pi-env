/**
 * Групповой kill дерева сборки и жёсткий горизонт фазы снятя — чистое ядро
 * scripts/mutate.mjs, вынесенное в импортируемый модуль (по образцу src/ticker.ts
 * и src/throttle.ts: часы, таймеры, сигналы и проверка живости инжектятся).
 *
 * Why модуль, а не инлайн в CLI-скрипте: две ветки в mutate.mjs фиксировать нельзя —
 * тесты зовут скрипт только как дочерний процесс. Срабатывание горизонта требует члена
 * группы, пережившего SIGKILL (непрерываемый сон — NFS/FUSE; в POSIX SIGKILL не берёт
 * никого, кроме D-состояния), а эффект build.unref() заметен только при выстрелившем
 * горизонте: мутации «убрать build.unref» и «SIGKILL всегда» не убивались ничего.
 * С инжектом обе ветки покрыты синтетикой (test/mutate-kill.test.ts) — прецедент тот
 * же, что у procStatZombie/fileHasContent в test/helpers-mutate.ts: ветка недетерминирована
 * для интеграционных тестов — объект проверки переезжает в вынесенное ядро.
 *
 * Типы для тестов (tsconfig.test.json, allowJs выключен) — рядом в mutate-kill.d.mts;
 * сам модуль проверяется tsconfig.scripts.json (allowJs+checkJs).
 */

/** Шаг опроса живости группы. Интервал ограничен grace'ом эскалации (см. killBuildTree). */
const KILL_POLL_MS = 50;

/**
 * Зависимости ядра. По умолчанию — настоящие process.kill/hrtime/timers;
 * тесты подставляют синтетику (часы, таймеры, живость группы).
 *
 * @typedef {(pid: number, signal: string) => void} KillFn
 *   Сигнал процессу или группе (отрицательный pid — группе). Бросает, если некому доставить.
 * @typedef {(pid: number) => boolean} GroupAliveFn
 *   Есть ли в группе ещё хоть один член (pgid = pid).
 * @typedef {(fn: () => void, ms: number) => any} SetTimerFn
 * @typedef {(id: any) => void} ClearTimerFn
 * @typedef {() => bigint} NowFn
 *   Монотонные часы в наносекундах (BigInt).
 * @typedef {{ kill: KillFn; groupAlive: GroupAliveFn; setTimer: SetTimerFn; clearTimer: ClearTimerFn; now: NowFn }} KillDeps
 * @typedef {{ pid?: number; kill(signal: any): void; unref(): void }} BuildLike
 *   Ребёнок сборки: pid для группового kill, прямой kill — откат при ESRCH.
 *   Параметр kill — any: у ChildProcess он `number | Signals`, узкое `string` не
 *   присваивается (контравариантность параметров), а ядру важны только свои два литерала.
 */

/** @type {KillDeps} */
export const DEFAULT_DEPS = {
  kill: (pid, signal) => {
    process.kill(pid, signal);
  },
  groupAlive: (pid) => {
    try {
      process.kill(-pid, 0);
      return true;
    } catch (err) {
      // ESRCH — группы нет. Прочие коды (EPERM) читаются как «жива»: лишний SIGKILL
      // безвреден, а пропущенный оставил бы сироту. Каст обязателен: под strict
      // переменная catch — unknown (гейт tsconfig.scripts.json), JSDoc-аннотация на
      // самой catch-переменной TypeScript не принимает (TS1196).
      return /** @type {{ code?: string }} */ (err).code !== 'ESRCH';
    }
  },
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => {
    clearTimeout(id);
  },
  now: () => process.hrtime.bigint(),
};

/**
 * Снять дерево сборки ЦЕЛИКОМ: сигнал ГРУППЕ (при `detached: true` лидер группы — сам
 * npm, pgid = его pid), а не только ему — тот же путь, что у killRunGroup у --run.
 * Порядок: SIGTERM группе, через grace SIGKILL группе (SIGTERM не берёт член с
 * унаследованным SIG_IGN).
 *
 * Опрос группы — цепочка setTimeout через тот же deps.setTimer (единый примитив
 * планирования для инжекта; прежний setInterval потребовал бы второго хендла). Период
 * отличается от интервала на время проверки, а потолок АБСОЛЮТНЫЙ (монотонные часы),
 * поэтому момент эскалации не меняется: SIGKILL уходит на первом тике после grace.
 *
 * Потолок у опроса ЖЁСТКИЙ: тик каждые KILL_POLL_MS, а по истечении grace опрос
 * снимается в любом случае и уходит последняя проверка живости. Потолок принципиален
 * (находка 4 ревью 70529f6): интервальный таймер держит event loop, и член, переживший
 * SIGKILL (непрерываемый сон), держал бы им процесс вечно — ровно то, от чего страховка
 * INTERRUPT_GRACE_MS при --run. Считается потолок по МОНОТОННЫМ часам (deps.now,
 * по умолчанию process.hrtime.bigint() — отсчёт от ЗАГРУЗКИ СИСТЕМЫ, а не от эпохи;
 * основание — у комментария к startedNs): Date.now() — настенные, и откат часов
 * на ≥ grace не давал потолку сработать вовсе, а «потолок не сработал» и «опрос
 * несконечен» — одно состояние (замер: 12103 мс против 1337 мс при часх, идущих
 * медленнее в 20 раз — находка 2 ревью 935b1ce; закреплено тестом с подменой Date.now
 * через NODE_OPTIONS --require, а в ядре — тестом на инжектированных часах: подмена
 * deps.now() настенными часами роняет тест «эскалация на grace»).
 * Опрос при этом не роскошь: SIGTERM часто
 * хватает, и без него эскалационный таймер отсиживал бы весь grace после смерти группы
 * (замер: 1327 мс против 376 мс у опроса при таймауте сборки 300 мс — находка 3 ревью
 * 8e0645d), а зазор переиспользования pgid сужен тем же poll-интервалом.
 *
 * Граница проверки живости — эвристика, а не доказательство владения: groupAlive(pid)
 * отвечает «группа С ЭТИМ pgid существует», а не «она наша» — если наша группа опустела, а
 * pgid успел занять чужой процесс, SIGKILL ушёл бы чужому. Доказательства владения здесь
 * нет (у killRunGroup оно есть: runPending — состояние Node про живого ребёнка), поэтому
 * проверка сужает зазор (тиг каждые KILL_POLL_MS снимает эскалацию в течение poll-интервала
 * после опустения группы, а не через весь grace), но не закрывает его. Инверсия проверки
 * («SIGKILL, если группа мертва») убита тестом дерева и синтетикой ядра: сироты с SIG_IGN
 * остались бы живы.
 *
 * @param {BuildLike} build
 * @param {number} graceMs
 * @param {KillDeps} [deps]
 */
export function killBuildTree(build, graceMs, deps = DEFAULT_DEPS) {
  const pid = build.pid;
  const send = (signal) => {
    if (pid !== undefined) {
      try {
        deps.kill(-pid, signal);
        return;
      } catch {
        // ESRCH — группы уже нет, падаем на прямой kill.
      }
    }
    try {
      build.kill(signal);
    } catch {
      // Ребёнок уже мёртв — сигнал некому доставить.
    }
  };
  send('SIGTERM');
  if (pid === undefined) return;
  // Монотонный источник: process.hrtime.bigint() отсчитывает от ЗАГРУЗКИ СИСТЕМЫ, а не от
  // эпохи, поэтому перевод системных часов его не касается — разность Date.now() при откате
  // часов остаётся меньше grace, и потолок не наступает никогда. Основание (проверено, не
  // принято на веру): `process.hrtime.bigint()` = 40633 с при Date.now() = 1.7e12 мс и
  // /proc/uptime = 40633 с (расхождение 0.0 с — ноль отсчёта общий, уptime-часы), плюс
  // исходник libuv: `uv__hrtime` в src/unix/posix-hrtime.c вызывает
  // `clock_gettime(CLOCK_MONOTONIC)`. Живым шагом часов это не проверено: подмена
  // системных часов требует root, а в общем дереве часы трогать нельзя (находка 1
  // ревью ded1f3b).
  const startedNs = deps.now();
  // BigInt бросает RangeError на нецелом аргументе (не TypeError: `BigInt(1000.5)` даёт
  // «The number 1000.5 cannot be converted to a BigInt because it is not an integer»).
  // Сегодня grace — литерал (единственная точка вызова, REBUILD_KILL_GRACE_MS = 1000), но
  // соседняя ручка таймаута уже читается из окружения
  // (PI_ENV_MUTATE_REBUILD_TIMEOUT_MS через Number, дробное значение проходит), поэтому
  // «сделали grace настраиваемым» не должно давать этот крах. В вынесенном ядре ветка
  // достижима тестом: дробный grace подаётся напрямую (test/mutate-kill.test.ts),
  // и мутация «убрать Math.trunc» убивается им.
  const graceNs = BigInt(Math.trunc(graceMs)) * 1_000_000n;
  const poll = () => {
    if (!deps.groupAlive(pid)) {
      // SIGTERM хватило: эскалация не нужна — не пересоздаём таймер, опрос снят.
      return;
    }
    if (deps.now() - startedNs < graceNs) {
      deps.setTimer(poll, KILL_POLL_MS);
      return;
    }
    // Потолок grace: SIGKILL — только группе, где есть живой.
    send('SIGKILL');
  };
  deps.setTimer(poll, KILL_POLL_MS);
}

/**
 * Жёсткий горизонт фазы снятя: выход сборки ждём не дольше horizonMs (дедлайн
 * АБСОЛЮТНЫЙ от старта сборки — заводится он в области видимости finish у вызывающего,
 * а не из колбэка таймаута: вложенный колбэк не видит finish и при выстреле давал
 * ReferenceError — находка 1 ревью 8e0645d). Выстрел — единственная гарантия, что
 * инструмент выйдет, когда член группы пережил SIGKILL (непрерываемый сон): тихий выход
 * в такой ветке был бы неправдой — dist остаётся от мутированной сборки, поэтому
 * вызывающий передаёт честную причину (reason), а unref снимает handle живого ребёнка:
 * живой ребёнок держит event loop СВОИМ handle'ом (эмпирика: spawn('sleep', ['5']) с уже
 * закрытым обещанием не выходил, пока sleep не вышел сам), и без unref процесс висел бы
 * рядом с ним. Граница тоже эмпирическая: при stdio inherit/ignore (наш случай) unref
 * снимает handle и процесс выходит сразу, а при stdio pipe loop держат ТРУБКИ ребёнка.
 * Горизонт снимается выходом сборки (clear) — иначе каждый прогон с таймаутом отсиживал
 * бы весь горизонт впустую.
 *
 * @param {{ build: BuildLike; horizonMs: number; reason: string; onExpire: (reason: string) => void; deps?: KillDeps }} args
 * @returns {{ clear(): void }}
 */
export function createExitHorizon(args) {
  const { build, horizonMs, reason, onExpire, deps = DEFAULT_DEPS } = args;
  const timer = deps.setTimer(() => {
    onExpire(reason);
    build.unref();
  }, horizonMs);
  return {
    clear() {
      deps.clearTimer(timer);
    },
  };
}