/**
 * Фейковые stdout/stdin вместо терминала; внутри fn можно вызывать createTerm() без TTY.
 *
 * Третий аргумент `feed` — зарегистрированный start() обработчик stdin: им тесты
 * симулируют чтения терминала (в том числе escape-delay таймер слоя `Term`). fn может
 * возвращать промис: стримы восстанавливаются после его разрешения.
 */
export function withFakeTermStreams<T>(
  fn: (writes: string[], raw: boolean[], feed: (chunk: Buffer) => void) => T | Promise<T>,
): T | Promise<T> {
  const realOut = process.stdout;
  const realIn = process.stdin;
  const writes: string[] = [];
  const raw: boolean[] = [];
  let dataHandler: ((chunk: Buffer) => void) | null = null;
  const feed = (chunk: Buffer): void => {
    if (dataHandler === null) throw new Error('обработчик stdin не зарегистрирован — start() не вызывался');
    dataHandler(chunk);
  };
  Object.defineProperty(process, 'stdout', {
    value: {
      write: (s: string) => { writes.push(s); return true; },
      columns: 80,
      rows: 24,
      isTTY: true,
    },
    configurable: true,
  });
  Object.defineProperty(process, 'stdin', {
    value: {
      setRawMode: (mode: boolean) => { raw.push(mode); },
      resume: () => {},
      pause: () => {},
      on: (ev: string, cb: (chunk: Buffer) => void) => { if (ev === 'data') dataHandler = cb; },
      removeListener: () => {},
      isTTY: true,
    },
    configurable: true,
  });
  const restore = (): void => {
    Object.defineProperty(process, 'stdout', { value: realOut, configurable: true });
    Object.defineProperty(process, 'stdin', { value: realIn, configurable: true });
  };
  let out: T | Promise<T>;
  try {
    out = fn(writes, raw, feed);
  } catch (e) {
    restore();
    throw e;
  }
  if (out instanceof Promise) return out.finally(restore);
  restore();
  return out;
}
