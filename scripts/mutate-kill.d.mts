/**
 * Типы scripts/mutate-kill.mjs для импортирующих из TypeScript (tsconfig.test.json,
 * allowJs выключен): тесты зовут ядро напрямую, а сам модуль проверяется
 * tsconfig.scripts.json (allowJs+checkJs). Комментарии и обоснования — в исходнике.
 */

export type KillFn = (pid: number, signal: string) => void;
export type GroupAliveFn = (pid: number) => boolean;
export type SetTimerFn = (fn: () => void, ms: number) => any;
export type ClearTimerFn = (id: any) => void;
export type NowFn = () => bigint;

export interface KillDeps {
  kill: KillFn;
  groupAlive: GroupAliveFn;
  setTimer: SetTimerFn;
  clearTimer: ClearTimerFn;
  now: NowFn;
}

export interface BuildLike {
  pid?: number;
  // any, а не string: у ChildProcess.kill параметр `number | Signals`, узкое `string`
  // не присваивается (контравариантность); ядро посылает только свои два литерала.
  kill(signal: any): void;
  unref(): void;
}

export const DEFAULT_DEPS: KillDeps;

export function killBuildTree(build: BuildLike, graceMs: number, deps?: KillDeps): void;

export interface ExitHorizonArgs {
  build: BuildLike;
  horizonMs: number;
  reason: string;
  onExpire: (reason: string) => void;
  deps?: KillDeps;
}

export interface ExitHorizon {
  clear(): void;
}

export function createExitHorizon(args: ExitHorizonArgs): ExitHorizon;