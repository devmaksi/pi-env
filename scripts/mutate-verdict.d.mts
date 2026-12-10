/**
 * Типы scripts/mutate-verdict.mjs для импортирующих из TypeScript (tsconfig.test.json,
 * allowJs выключен): тесты зовут ядро напрямую, а сам модуль проверяется
 * tsconfig.scripts.json (allowJs+checkJs). Комментарии и обоснования — в исходнике.
 */

export interface RunResult {
  code?: number | null;
  signal?: string | null;
  /** Процесс не запустился вовсе (ветка child.on('error') в runCommand). */
  launchError?: string;
}

export interface Verdict {
  /** Строка stdout: вердикт проверки (ожидание подтверждено / НЕ подтверждено / тесты не запускались). */
  line: string;
  /** Код выхода инструмента: 0 подтверждено, 1 НЕ подтверждено, 2 сбой запуска. */
  code: number;
}

export function verdictOf(result: RunResult, expect: 'fail' | 'pass'): Verdict;
