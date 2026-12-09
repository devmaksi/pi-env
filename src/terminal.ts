import process from 'node:process';
import type { FramePatch } from './diff.js';

export interface PrevState {
  /**
   * Состояние автомата: 0 — нет, 1 — прочитан ESC, 2 — прочитана CSI `ESC [`.
   * `1` на границе чанка — PENDING: следующий чанк продолжает последовательность из того же
   * состояния, а слой `Term` по таймауту escape-delay (`ESCAPE_TIMEOUT_MS`) разрешает pending
   * как клавишу `esc` (`flushEsc`), если байты не пришли.
   */
  esc: number;
  utf8: number[];
  /** Байты параметров незавершённой CSI-последовательности (`ESC [ …`), переносятся между чанками. */
  csi: number[];
}

export const initialPrev: PrevState = { esc: 0, utf8: [], csi: [] };

export interface KeyParse {
  keys: string[];
  prev: PrevState;
}


/**
 * Параметры CSI-последовательности (`ESC [ <параметры> <финальный байт>`). Байт параметра —
 * 0x20..0x3f (цифры, `;` и префиксы `?` `<` `=` `>`), финальный — 0x40..0x7e. Буфер только
 * для разбора: длиннее лимита он не растёт, а последовательность всё равно дочитывается до
 * финального байта, чтобы мусор не уходил в печатные символы.
 */
const CSI_MAX = 64;

/**
 * `~`-клавиши: первый параметр → имя клавиши. Модификатор (`ESC [ 3 ; 5 ~` — Ctrl+Delete)
 * стоит во втором параметре и здесь отбрасывается: клавиша та же.
 */
const CSI_TILDE: Record<string, string> = {
  '1': 'home', '2': 'insert', '3': 'delete', '4': 'end', '5': 'pageup', '6': 'pagedown', '7': 'home', '8': 'end',
};

/**
 * Клавиши с финальным байтом без параметров. С параметрами (`ESC [ 1 ; 5 C` — Shift+Right,
 * `ESC [ 1 ; 2 H`, `ESC [ 2 J`, `ESC [ K`) это управление курсором терминала, а не клавиша
 * приложения, — действия нет, и байты не должны становиться печатными символами.
 */
const CSI_FINAL: Record<number, string> = {
  0x41: 'up', 0x42: 'down', 0x43: 'right', 0x44: 'left', 0x46: 'end', 0x48: 'home',
};

/**
 * SS3 (`ESC O` + финальный байт): стрелки в application cursor mode и F1..F4. Параметры не
 * копятся, финальный байт один (0x40..0x7e). `A`..`D` — клавиши навигации; прочие финальные
 * (`P`..`S` и т.п.) действия не дают.
 */
const SS3_FINAL: Record<number, string> = {
  0x41: 'up', 0x42: 'down', 0x43: 'right', 0x44: 'left',
};

/** Разобрать накопленные параметры CSI и её финальный байт; `null` — действия нет. */
function csiKey(params: number[], final: number): string | null {
  if (params.length === 0) return CSI_FINAL[final] ?? null;
  if (final !== 0x7e) return null; // '~'-клавиша — единственный параметризованный ключ приложения
  let end = 0;
  while (end < params.length && params[end]! >= 0x30 && params[end]! <= 0x39) end++;
  return CSI_TILDE[String.fromCharCode(...params.slice(0, end))] ?? null;
}

/**
 * Распознаёт клавиши из сырых байтов. Чистая функция: конечный автомат
 * с состоянием esc (0 — нет, 1 — прочитан ESC, 2 — прочитана CSI `ESC [`).
 *
 * Одиночная ESC на границе чанка — PENDING: состояние esc=1 переносится между вызовами, и
 * следующий чанк продолжает последовательность из того же состояния (`ESC` + `[ 3 ~` в двух
 * чтениях stdin — `delete`, а не печатные `[`, `3`, `~`). Прежний разбор отдавал `esc`
 * сразу, поэтому разрезанная пара рассыпалась: автомат сбрасывался в состояние 0, и хвост
 * становился мусором в поле. Если байтов не пришло за escape delay (`ESCAPE_TIMEOUT_MS`),
 * pending разрешается как клавиша `esc` таймером слоя `Term` (`flushEsc`) — сама функция
 * ждать не умеет и таймера не содержит.
 *
 * CSI читается целиком, до финального байта. Раньше после `ESC [` разбирались только
 * стрелки `A`..`D`, а всё остальное распадалось на печатные символы: `Delete` (`ESC [ 3 ~`)
 * вставлял в поле `~`, `Shift+Right` (`ESC [ 1 ; 5 C`) — `;`, `5`, `C`, ответ терминала
 * `ESC [ ? 1 ; 2 c` — `1`, `;`, `2`, `c`. В текстовых полях (имя окружения, имя копии,
 * поиск каталога, форма MCP) появлялся мусор, а отказ валидации на Enter выглядел
 * неправдой. Теперь CSI даёт именованное действие либо ничего — печатным не становится
 * ни один её байт.
 *
 * SS3 (`ESC O` + финальный байт) разбирается так же: стрелки application cursor mode
 * (`A`..`D` → up/down/right/left) и F1..F4 (действия нет). Alt-клавиша шлётся как ESC +
 * символ, поэтому SS3 принимается только когда `ESC`, `O` и один финальный байт идут подряд:
 * `ESC O` без финального байта подряд обрабатывается как прежде (esc, символ съедается
 * правилом ESC+символ), и больше финального байта ничего не съедается.
 */
export function parseKeys(chunk: Buffer, prev: PrevState): KeyParse {
  const keys: string[] = [];
  let esc = prev.esc;
  let utf8 = prev.utf8.slice(); // не мутируем входное состояние
  let csi = prev.csi.slice();
  // индекс вместо `of`: байт, оборвавший CSI, перечитывается заново (см. `i--` ниже)
  for (let i = 0; i < chunk.length; i++) {
    const b = chunk[i]!;
    if (esc === 0) {
      // ESC обрывает незавершённый UTF-8-побег: иначе его лидирующий байт доживёт до
      // следующего чанка и слипнется с первым байтом следующего символа (фантом в поле).
      if (b === 0x1b) { esc = 1; utf8 = []; continue; }
      if (b === 0x03) { keys.push('ctrlc'); continue; }
      if (b === 0x09) { keys.push('tab'); continue; }
      if (b === 0x0d || b === 0x0a) { keys.push('enter'); continue; }
      if (b === 0x20) { keys.push('space'); continue; }
      if (b === 0x7f) { keys.push('backspace'); continue; }
      if (b < 0x20) continue;
      // ponytail: побайтовый UTF-8; битый побег (лишний continuation-байт) просто отбрасывается
      if (b >= 0x80) {
        if (utf8.length === 0 && b < 0xc0) continue;
        utf8.push(b);
        const need = utf8[0] >= 0xf0 ? 4 : utf8[0] >= 0xe0 ? 3 : 2;
        if (utf8.length === need) {
          keys.push(new TextDecoder().decode(new Uint8Array(utf8)));
          utf8 = [];
        }
        continue;
      }
      keys.push(String.fromCharCode(b));
      continue;
    }
    if (esc === 1) {
      if (b === 0x1b) { keys.push('esc'); esc = 0; continue; }
      if (b === 0x5b) { esc = 2; csi = []; continue; }
      // SS3: `ESC O` + финальный байт (0x40..0x7e) подряд. Alt-клавиша шлётся как ESC +
      // символ, поэтому SS3 принимается только когда все три байта подряд (взгляд вперёд по
      // чанку, без pending-состояния): иначе `ESC O` обрабатывается как прежде (esc, 'O'
      // съедается правилом ESC+символ), а следующий байт разбирается в состоянии 0.
      if (b === 0x4f && i + 1 < chunk.length) {
        const next = chunk[i + 1]!;
        if (next >= 0x40 && next <= 0x7e) {
          const key = SS3_FINAL[next] ?? null;
          if (key !== null) keys.push(key);
          esc = 0;
          i++;
          continue;
        }
      }
      keys.push('esc');
      esc = 0;
      continue;
    }
    // esc === 2: CSI. Параметры копятся, финальный байт завершает последовательность.
    if (b === 0x1b) { esc = 1; csi = []; continue; } // новая ESC обрывает оборванную CSI
    if (b >= 0x20 && b <= 0x3f) {
      if (csi.length < CSI_MAX) csi.push(b);
      continue;
    }
    if (b >= 0x40 && b <= 0x7e) {
      const key = csiKey(csi, b);
      if (key !== null) keys.push(key);
      esc = 0;
      csi = [];
      continue;
    }
    // Управляющий байт (кроме ESC), 0x7f или начало UTF-8 внутри CSI — последовательность
    // испорчена: автомат сбрасывается, а сам байт разбирается ЗАНОВО в состоянии 0. Иначе
    // вместе с CSI терялась и клавиша: `ESC [ 3` + Enter не давала `enter`, + Backspace —
    // `backspace`, + UTF-8-лид — символ (прежний разбор их отдавал).
    esc = 0;
    csi = [];
    i--; // тот же байт разбирается заново, уже как обычный ввод (ветка esc === 0)
  }
  // ESC в конце чанка НЕ отдаётся клавишей: esc=1 остаётся pending (см. документацию),
  // следующий чанк продолжает последовательность, а таймер слоя `Term` разрешает pending
  // как `esc` по таймауту escape delay (`flushEsc`).
  return { keys, prev: { esc, utf8, csi } };
}

/**
 * Escape delay: если за pending-ESC не пришло байтов за это время, ESC и была клавишей Esc,
 * а не началом последовательности (как `escape-time` у readline/terminfo, 25–50 мс). Таймер
 * живёт в слое `Term` — чистая `parseKeys` ждать не может.
 */
export const ESCAPE_TIMEOUT_MS = 30;

/**
 * Разрешение pending-ESC по таймауту: клавиша — `esc`, автомат сбрасывается. Вызывается
 * таймером слоя `Term`; если pending-ESC нет (`prev.esc !== 1`) — no-op.
 */
export function flushEsc(prev: PrevState): KeyParse {
  if (prev.esc !== 1) return { keys: [], prev };
  return { keys: ['esc'], prev: { esc: 0, utf8: [], csi: [] } };
}

/**
 * Копирование в буфер терминала (OSC 52): последовательность пишется как есть —
 * поддержкой буфера занимается терминал, приложение ничего не меняет локально.
 */
export function copyToClipboard(text: string, write: (s: string) => void): void {
  write('\x1b]52;c;' + Buffer.from(text, 'utf8').toString('base64') + '\x07');
}

export interface Term {
  start(): void;
  stop(): void;
  width(): number;
  height(): number;
  key(): Promise<string>;
  /** Записать кадр: весь (с очисткой экрана) или только изменённые строки. true — если написали. */
  paint(patch: FramePatch): boolean;
  /** Известно ли, что сейчас на экране: false сразу и после каждого start(). */
  screenKnown(): boolean;
  /** Скопировать текст в буфер терминала (OSC 52). */
  copy(text: string): void;
  onResize(cb: () => void): void;
  noColor: boolean;
}

/** Тонкий слой raw-режима терминала. UI-логики здесь нет. */
export function createTerm(): Term {
  const out = process.stdout;
  const input = process.stdin;
  const noColor = Boolean(process.env.NO_COLOR);
  const queue: string[] = [];
  let waiter: ((k: string) => void) | null = null;
  let prev: PrevState = { esc: 0, utf8: [], csi: [] };
  /** Таймер pending-ESC (escape delay): срабатывает, если за ESC не пришло байтов. */
  let escTimer: NodeJS.Timeout | null = null;
  /** Терминал сейчас в raw/alt-screen: повторный start()/stop() не действуют. */
  let running = false;
  /** Экран неизвестен: сразу и после каждого start() (свежий alt-буфер) — дозапись строк запрещена. */
  let screenUnknown = true;
  const resizes: Array<() => void> = [];

  function emit(): void {
    if (waiter !== null && queue.length > 0) {
      const w = waiter;
      waiter = null;
      w(queue.shift()!);
    }
  }

  function onData(chunk: Buffer): void {
    // Новый чанк разрешает pending-ESC сам (или перевзводит таймер, если ESC снова на
    // границе чанка): старый таймер не должен выдать лишний `esc`.
    if (escTimer !== null) {
      clearTimeout(escTimer);
      escTimer = null;
    }
    const parsed = parseKeys(chunk, prev);
    prev = parsed.prev;
    for (const k of parsed.keys) queue.push(k);
    if (prev.esc === 1) {
      // ESC на границе чанка: ждём продолжение, по таймауту — клавиша `esc`.
      // unref: висящий таймер не держит процесс на выходе.
      escTimer = setTimeout(() => {
        escTimer = null;
        const flushed = flushEsc(prev);
        prev = flushed.prev;
        for (const k of flushed.keys) queue.push(k);
        emit();
      }, ESCAPE_TIMEOUT_MS);
      escTimer.unref();
    }
    emit();
  }

  const onWinch = () => {
    for (const cb of resizes) cb();
  };

  return {
    noColor,
    start() {
      if (running) return;
      running = true;
      screenUnknown = true; // свежий alt-буфер: предыдущего нашего кадра на экране нет
      out.write('\x1b[?1049h\x1b[?25l'); // alternate screen, скрыть курсор
      input.setRawMode(true);
      input.resume();
      input.on('data', onData);
      process.on('SIGWINCH', onWinch);
    },
    stop() {
      if (!running) return;
      running = false;
      // pending-ESC не должен выдать `esc` после разбора терминала
      if (escTimer !== null) {
        clearTimeout(escTimer);
        escTimer = null;
      }
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      out.write('\x1b[?25h\x1b[0m\x1b[?1049l'); // показать курсор, сброс атрибутов, возврат в основной экран
      process.removeListener('SIGWINCH', onWinch);
    },
    width() {
      return out.columns || 80;
    },
    height() {
      return out.rows || 24;
    },
    key() {
      if (queue.length > 0) return Promise.resolve(queue.shift()!);
      return new Promise<string>((res) => { waiter = res; });
    },
    paint(patch) {
      if (!running) return false;
      if (patch.kind === 'rows') {
        if (screenUnknown) return false; // на свежий alt-экран частичные строки писать нельзя
        out.write(patch.rows.map((r) => `\x1b[${r.row};1H${r.text}\x1b[K`).join(''));
        return true;
      }
      out.write('\x1b[2J\x1b[H' + patch.lines.join('\n'));
      screenUnknown = false;
      return true;
    },
    screenKnown() {
      return !screenUnknown;
    },
    onResize(cb) {
      resizes.push(cb);
    },
    copy(text) {
      if (!running) return; // терминалом владеет дочерний pi — копирования не будет
      copyToClipboard(text, (s) => out.write(s));
    },
  };
}
