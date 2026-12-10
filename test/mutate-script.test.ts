/**
 * Юнит-тесты scripts/mutate.mjs: ветки, которые раньше проверялись только ручными прогонами.
 * Скрипт запускается как дочерний процесс (process.execPath + абсолютный путь), фикстура —
 * временный файл в tmpdir, --run — короткие команды вида `node -e "process.exit(1)"`.
 * Покрываются: ошибки аргументов (выход 2, файл не тронут), восстановление из копии байт
 * в байт после успешного и упавшего --run, вердикт-код выхода (0 — ожидание подтверждено,
 * 1 — НЕ подтверждено; обе полярности --expect), --expect pass, однократность
 * замены и неинтерпретация `$` в --new, пересборка dist после восстановления (dist был —
 * `npm run build` вызван; dist не было и --run его не создавал — ноль вызовов npm; dist
 * появился во время --run — пересборка состоялась; провал сборки — предупреждение
 * в stderr, вердикт-код не подменяется; таймаут пересборки — предупреждение называет
 * таймаут, прогон не ждёт зависшую сборку; absence npm на PATH — предупреждение с ошибкой
 * запуска (ENOENT), не «код null»); stdio пересборки зависит от пригодности собственного
 * stdout (мёртвый терминал сборке не нужен, dist нужен): при живом stdout сборка
 * наследует его (вывод сборки виден в stdout mutate — убивает мутацию «всегда ignore»),
 * при мёртвом (pipe без читателя, EPIPE) идёт со stdio: ignore и не падает на записи
 * в неписбемый fd (убивает мутацию «зонда нет/всегда inherit» — сборка с наследованием
 * вышла бы кодом 1 и оставила dist мутированным); дерево сборки при таймауте снято ПО ГРУППЕ (лидер и внук
 * с SIG_IGN на SIGTERM мёртвы — прямой kill и SIGTERM группе их не берут), сборка, снятая
 * сигналом, говорит «сигнал SIGKILL», сигналы SIGHUP/SIGINT/SIGTERM во время долгого --run
 * (код 130, restore в handler'е, ребёнок снят; без exec — снимается ГРУППА: внук не
 * переживает сигнал), отложенный выход (при существующем dist пересборка происходит ДО
 * выхода — процесс доходит до finally), сигнал ВО ВРЕМЯ пересборки (процесс дожидается
 * сборки и не уходит через INTERRUPT_GRACE_MS посреди неё: dist полный, неправды про
 * --run нет) и --run, игнорирующий SIGTERM (через
 * INTERRUPT_GRACE_MS дерево снимается SIGKILL'ом, процесс не висит),
 * фаза снятя (горизонт REBUILD_EXIT_GRACE_MS снимается выходом сборки: замер времени
 * выхода; сам горизонт достижим только при члене, пережившем SIGKILL группы, — фикстурой
 * не строится, поэтому проверяется обратная половина: что горизонт не держит процесс;
 * исполнима ли сама ветка горизонта — проверяется синтетикой вынесенного ядра
 * scripts/mutate-kill.mjs (test/mutate-kill.test.ts: выстрел = честная причина +
 * build.unref(); в самом скрипте выстрел достижим только при члене группы,
 * пережившем SIGKILL, — фикстурой не строится),
 * и ошибка запуска — заведомо несуществующая команда и скрипт без флага +x:
 * вердикт «тесты не запускались», код 2.
 * Ядра хелперов procStatZombie/fileHasContent (разбор /proc-строки, непустота pid-файла) вынесены
 * в helpers-mutate.ts и покрыты прямыми юнит-тестами синтетическими данными: их ветки
 * недетерминированны для интеграционных тестов (зомби пожинает init в среде с systemd,
 * окно пустого pid-файла — гонка), и мутации «зомби считается живым» и «fileHasContent
 * всегда true» на инлайн-коде выживали.
 *
 * Одновременная правка файла во время --run (общее дерево): restore() сверяет хеш файла
 * с хешем записанной мутации — при расхождении файл НЕ перезаписывается, предупреждение
 * с путём копии уходит в stderr, копия остаётся на диске; покрыт обычный путь (подставная
 * сессия правит файл в --run), сигнальный путь (правда не «восстановлен») и удаление файла
 * (доказать, что файл наш, нельзя — вслепую не восстанавливаем).
 *
 * Дифф копии и файла в ветке конфликта (карточка «при конфликте восстановления показывать
 * дифф»): printConflictDiff печатает git diff --no-index (копия → файл) сразу за
 * предупреждением, с обрезкой по строкам (DIFF_MAX_LINES = 40) и символам строки
 * (DIFF_MAX_LINE_CHARS = 200) — без сравнения содержимого «чьей правка свежее и как
 * объединить» не решается. Покрыто: дифф в stderr после предупреждения (направление `-`
 * — оригинал, `+` — правка), обрезка по строкам (маркер + полная команда) и по символам
 * строки (хвост заменён «…»), а файл, удалённый во время прогона, диффа не получает —
 * диффовать не с чем. Мутации «дифф не печатается» и «без обрезки» роняют свои тесты. Контроль обратного
 * направления (хеш совпал — восстановление прежнее) держат все существующие тесты
 * «восстановлен байт в байт»: мутация «всегда конфликт» роняет их, мутация «без проверки»
 * — новые.
 *
 * Граница ветки child.on('error') в runCommand: при shell:true она практически недостижима на POSIX —
 * несуществующая команда даёт exit 127 от самого shell (проверено экспериментом), а NUL-байт
 * в команде spawn отбраковывает синхронно (ERR_INVALID_ARG_VALUE), даже до события 'error'.
 * Реальные триггеры 'error' — исчерпание fd (EMFILE/ENFILE) или отсутствие /bin/sh.
 * Тест «ошибки запуска» потому проверяет достижимый сценарий — код 127 через shell; сама
 * ветка spawn-ошибки покрыта синтетикой вынесенного ядра verdictOf
 * (test/mutate-verdict.test.ts, по образцу mutate-kill.mjs).
 *
 * Код выхода — вердикт (карточка «Код выхода mutate.mjs не зависит от --expect», follow-up
 * eb8c0631): 0 — ожидание подтверждено, 1 — НЕ подтверждено (2 — ошибка скрипта, 130 —
 * сигнал — без изменений). Прежний проброс кода --run при --expect fail давал выжившей
 * мутации код 0, и гейт по коду выхода принимал её за успех (ловушка встречена в ревью
 * eb8c0631). Матрицу вердикт-кода держат тесты основного пути: убитая/выжившая × fail/pass.
 * Сбой запуска --run — отдельный вердикт «тесты не запускались» и код 2 (карточка
 * «mutate.mjs: сбой запуска --run считается «убита» (код 127)» и follow-up
 * «Расширить вердикт сбоя запуска mutate.mjs на код 126»): коды 126/127 от shell
 * (команда не найдена / найдена, но не исполняема — эвристика, граница — в шапке
 * scripts/mutate-verdict.mjs) и ошибка spawn — НЕ «убита» при --expect fail:
 * гейт по коду выхода не имеет права видеть успех, хотя тесты не запускались вовсе. Пины вердикт-строки: «упал, код N» /
 * «прошёл, код 0» / «убит сигналом X» — находки 2–3 ревью 182033c.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileHasContent, procStatZombie } from './helpers-mutate.js';

const scriptPath = fileURLToPath(new URL('../scripts/mutate.mjs', import.meta.url));

interface MutateResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runMutate(
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): MutateResult {
  const r = spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    cwd: opts.cwd,
    env: opts.env,
    timeout: opts.timeoutMs,
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** Фикстура: временный каталог с файлом, `OLD` встречается в нём ровно один раз. */
function fixture(t: { after: (fn: () => void) => void }): { dir: string; file: string; original: string } {
  const dir = mkdtempSync(join(tmpdir(), 'pi-env-mutate-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'fixture.txt');
  const original = 'line one\nconst X = 1;\nline three\n';
  writeFileSync(file, original, 'utf8');
  return { dir, file, original };
}

const read = (file: string): string => readFileSync(file, 'utf8');

/** Опрос предиката до таймаута: сигнал и смерть ребёнка асинхронны, точной точки нет. */
async function waitFor(pred: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waitFor: таймаут — ${what}`);
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
  // kill(pid, 0) успешен и для unreaped зомби: когда mutate умер, а новый родитель
  // (PID 1) не пожинает, ребёнок висит зомби навсегда, и тест считал бы его живым,
  // хотя сигнал свою работу сделал. На Linux состояние проверяется напрямую — разбор
  // строки и сравнение с 'Z' живут в helpers-mutate.ts (procStatZombie): ветка
  // недетерминированна (настоящего зомби без init-реaping не создать), поэтому её
  // ядро закреплено юнит-тестом синтетическими данными там же; где /proc нет,
  // полагаемся на пожинание init'а (systemd пожинает).
  try {
    return !procStatZombie(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return true; // нет /proc или процесс успел сменить pid — считаем живым, опрос повторится
  }
}

// --- Ветки ошибок аргументов: выход 2, файл не тронут -----------------------------------

test('mutate: --old не найден — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', 'NO SUCH BLOCK', '--new', 'y', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /найден 0 раз/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --old найден дважды — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  writeFileSync(fx.file, 'a\nconst X = 1;\nb\nconst X = 1;\n', 'utf8');
  const r = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'y', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /найден 2 раз/);
  assert.match(read(fx.file), /const X = 1;\nb\nconst X = 1;/); // обе копии на месте
});

test('mutate: пустой --old — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', '', '--new', 'y', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--old не может быть пустым/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: невалидный --expect — выход 2, файл не тронут', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'y', '--run', 'true', '--expect', 'maybe']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--expect должен быть fail или pass/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: недостающий аргумент и дубль аргумента — выход 2', (t) => {
  const fx = fixture(t);
  const noRun = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'y']);
  assert.equal(noRun.code, 2);
  assert.match(noRun.stderr, /использование:/);
  const dangling = runMutate(['--file', fx.file, '--old']);
  assert.equal(dangling.code, 2);
  assert.match(dangling.stderr, /ожидался аргумент --old/);
  const dup = runMutate(['--file', fx.file, '--file', fx.file, '--old', 'const X = 1;', '--new', 'y', '--run', 'true']);
  assert.equal(dup.code, 2);
  assert.match(dup.stderr, /дублирующийся аргумент --file/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: нечитаемый файл — выход 2', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', join(fx.dir, 'no-such-file.txt'), '--old', 'a', '--new', 'b', '--run', 'true']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /не читается файл/);
});

// --- Основной путь: замена, --run, восстановление байт в байт ----------------------------

test('mutate: --run упал (ожидание fail) — «убита», «ожидание подтверждено», вердикт-код 0, файл восстановлен байт в байт', (t) => {
  const fx = fixture(t);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `${process.execPath} -e "process.exit(1)"`,
  ]);
  assert.equal(r.code, 0, 'вердикт: убитая мутация при --expect fail — успех гейта, код 0 (код теста 1 остался в строке вердикта)');
  assert.match(r.stdout, /мутация применена/);
  assert.match(r.stdout, /убита/);
  assert.match(r.stdout, /упал, код 1/, 'вердикт-строка сохраняет код теста — «код теста не потерян» (пин находки 2 ревью 182033c)');
  assert.match(r.stdout, /ожидание подтверждено/);
  assert.match(r.stdout, /восстановлен из копии/);
  assert.equal(read(fx.file), fx.original); // байт в байт
});

test('mutate: --run прошёл, но ожидание fail — «выжила», «ожидание НЕ подтверждено», вердикт-код 1, файл восстановлен', (t) => {
  const fx = fixture(t);
  const r = runMutate(['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true']);
  assert.equal(r.code, 1, 'вердикт: ожидание НЕ подтверждено — выжившая мутация при --expect fail обязана давать ненулевой код: гейт по коду выхода не имеет права принимать её за успех (прежний проброс давал 0 — ловушка ревью eb8c0631)');
  assert.match(r.stdout, /выжила/);
  assert.match(r.stdout, /ожидание НЕ подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --expect pass — безвредная мутация, «ожидание подтверждено», код 0, файл восстановлен', (t) => {
  const fx = fixture(t);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', 'true', '--expect', 'pass',
  ]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /выжила/);
  assert.match(r.stdout, /прошёл, код 0/, 'вердикт-строка прошедшего --run — пин находки 2 ревью 182033c');
  assert.match(r.stdout, /ожидание подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --expect pass, но --run упал — «ожидание НЕ подтверждено», вердикт-код 1', (t) => {
  const fx = fixture(t);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `${process.execPath} -e "process.exit(3)"`, '--expect', 'pass',
  ]);
  assert.equal(r.code, 1, 'вердикт: ожидание НЕ подтверждено → 1 (код теста 3 — в строке вердикта; не 2 — это не ошибка скрипта)');
  assert.match(r.stdout, /убита/);
  assert.match(r.stdout, /ожидание НЕ подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --run убит сигналом — вердикт-строка «убит сигналом SIGKILL» (ветка достижима), вердикт-код 0', (t) => {
  const fx = fixture(t);
  // kill -9 $$ убивает саму shell (прямого потомка spawn с shell:true): событие 'exit'
  // получает (null, 'SIGKILL') — это сигнальная ветка вердикт-строки. Это НЕ обработчик
  // прерывания mutate: он срабатывает на сигнал процессу MUTATE, и в том случае вердикт-
  // строка не печатается вовсе (interrupted !== null). До перестановки тернарника
  // (находка 3 ревью 182033c) ветка была недостижима: killed=true (code null ≠ 0),
  // и строка печатала «упал, код null».
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', 'kill -9 $$',
  ]);
  assert.equal(r.code, 0, 'вердикт: --run, убитый сигналом, — «убита» (code null ≠ 0) → --expect fail подтверждено → 0');
  assert.match(r.stdout, /убита/);
  assert.match(r.stdout, /убит сигналом SIGKILL/, 'строка называет сигнал, которым убит тест');
  assert.doesNotMatch(r.stdout, /код null/, 'негатив: сигнал более не печатается как «код null»');
  assert.match(r.stdout, /ожидание подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

// --- Одновременная правка файла во время --run: хеш-сверка перед восстановлением ----------
// Дерево pi-env общее для параллельных сессий: прогон по одному файлу не имеет права молча
// затирать чужую правку этого же файла, сделанную за время --run (восстановилась бы копия
// на момент старта — вживую наблюдалось во время ревью 70529f6). restore() сверяет хеш
// файла на диске с хешем того, что записала мутация: при расхождении файл не перезаписывается,
// предупреждение с путём копии — в stderr, копия не удаляется. Код выхода — вердикт
// (из результата --run); конфликт его не меняет.

/** Путь копии из предупреждения restore (каталог случайный — из stderr он только знаю). */
function backupPathFrom(stderr: string): string {
  const m = stderr.match(/копия оригинала сохранена: (\S+)/);
  assert.ok(m, `в предупреждении нет пути копии: ${stderr}`);
  return m[1];
}

test('mutate: одновременная правка файла во время --run — файл не перезаписан, предупреждение с путём копии, чужая правка выжила', (t) => {
  const fx = fixture(t);
  const external = 'внешняя правка параллельной сессии';
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    // Подставная сессия: пишет в тот же файл во время прогона (--run завершается ДО восстановления).
    '--run', `${process.execPath} -e "require('fs').writeFileSync('${fx.file}', '${external}')"`,
  ]);
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено; конфликт вердикт не меняет');
  assert.match(r.stdout, /выжила/, 'вердикт мутации не потерян');
  assert.match(r.stderr, /не совпадает с записанной мутацией/);
  const backup = backupPathFrom(r.stderr);
  t.after(() => rmSync(backup, { force: true }));
  assert.ok(existsSync(backup), 'копия сохранена на диске — человек разберётся вручную');
  assert.equal(read(fx.file), external, 'чужая правка выжила: молчаливой перезаписи не было');
  assert.doesNotMatch(r.stdout, /восстановлен из копии/, 'восстановления не было — неправды в логе нет');
});

test('mutate: файл удалён во время --run — вслепую не восстановлен, копия сохранена', (t) => {
  const fx = fixture(t);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `rm -f '${fx.file}'`,
  ]);
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stderr, /не совпадает с записанной мутацией/);
  assert.doesNotMatch(r.stderr, /diff --git/, 'файл удалён — диффовать не с чем, предупреждение уже сказало про удаление');
  assert.equal(existsSync(fx.file), false, 'удалённый файл не пересоздан: удаление тоже не наше решение');
  const backup = backupPathFrom(r.stderr);
  t.after(() => rmSync(backup, { force: true }));
  assert.ok(existsSync(backup));
  assert.doesNotMatch(r.stdout, /восстановлен из копии/);
});

test('mutate: сигнал во время --run при одновременной правке — неправды про восстановление нет, чужая правка выжила, код 130', async (t) => {
  // Сигнальный handler вызывает тот же restore(): при расхождении хешей он не имеет
  // права утверждать «файл восстановлен из копии».
  const fx = fixture(t);
  const child: ChildProcess = spawn(
    process.execPath,
    [
      scriptPath,
      '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
      '--run', `exec ${process.execPath} -e "setTimeout(() => {}, 5000)"`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', (d) => { stdout += d; });
  child.stderr!.on('data', (d) => { stderr += d; });
  const exited = new Promise<{ code: number | null }>((res) => {
    child.on('exit', (code) => res({ code }));
  });
  await waitFor(() => stdout.includes('мутация применена'), 5000, 'mutate запустил --run');
  // Подставная сессия правит тот же файл во время прогона — до сигнала.
  const external = 'внешняя правка во время прогона';
  writeFileSync(fx.file, external, 'utf8');
  child.kill('SIGTERM');
  const { code } = await exited;
  assert.equal(code, 130, 'сигнал важнее кода теста');
  assert.match(stderr, /получен SIGTERM/);
  assert.match(stderr, /не совпадает с записанной мутацией/);
  assert.match(stderr, /файл не восстановлен/);
  assert.doesNotMatch(stderr, /файл восстановлен из копии/, 'handler не утверждает восстановление');
  assert.doesNotMatch(stdout, /восстановлен из копии/, 'finally не логирует восстановление');
  assert.equal(read(fx.file), external, 'чужая правка выжила и на сигнальном пути');
  const backup = backupPathFrom(stderr);
  t.after(() => rmSync(backup, { force: true }));
  assert.ok(existsSync(backup), 'копия сохранена на диске');
});

// --- Дифф копии и файла в ветке конфликта: путь от «конфликт» до решения — одна команда -----

test('mutate: одновременная правка — дифф копии и файла в stderr после предупреждения', (t) => {
  const fx = fixture(t);
  const external = 'внешняя правка параллельной сессии';
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `${process.execPath} -e "require('fs').writeFileSync('${fx.file}', '${external}')"`,
  ]);
  assert.equal(r.code, 1, 'вердикт (ожидание fail НЕ подтверждено: --run прошёл) — конфликт его не меняет');
  const warn = r.stderr.indexOf('не совпадает с записанной мутацией');
  assert.ok(warn !== -1, 'предупреждение на месте');
  const plus = r.stderr.indexOf(`+${external}`);
  assert.ok(plus > warn, 'дифф печатается ПОСЛЕ предупреждения: + строка — одновременная правка');
  assert.match(r.stderr, /-const X = 1;/, 'направление копия → файл: оригинал виден как - строка');
  assert.match(r.stderr, /diff --git/, 'заголовок git-диффа виден');
  const backup = backupPathFrom(r.stderr);
  t.after(() => rmSync(backup, { force: true }));
});

test('mutate: дифф обрезан — потолок строк (маркер и полная команда) и потолок символов строки', (t) => {
  const fx = fixture(t);
  // 61 строка изменений + заголовки git > потолок 40 строк; первая строка — 300 символов >
  // потолков 200. Константы закреплены литералами: DIFF_MAX_LINES/DIFF_MAX_LINE_CHARS.
  const longLine = 'Д'.repeat(300);
  const manyLines = `${longLine}\n${Array.from({ length: 60 }, (_, i) => `строка-${String(i + 1).padStart(2, '0')}`).join('\n')}\n`;
  // Многострочное содержимое через отдельный скрипт-писатель: встраивать его в строку
  // --run (shell) нельзя — кавычки и переводы строк ломали бы команду.
  const writer = join(fx.dir, 'write.js');
  writeFileSync(writer, `require('fs').writeFileSync(${JSON.stringify(fx.file)}, ${JSON.stringify(manyLines)})`, 'utf8');
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `${process.execPath} ${writer}`,
  ]);
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stderr, /не совпадает с записанной мутацией/);
  // Потолок строк: маркер обрезки с полным диффом; строка за окном 40 не показана.
  assert.match(r.stderr, /дифф обрезан: показаны первые 40 из \d+ строк — полный: git diff --no-index/);
  assert.doesNotMatch(r.stderr, /строка-50/, 'строка за потолком 40 не попала в вывод');
  // Потолок символов строки: 200 символов + «…» (первый символ строки диффа — «+», поэтому
  // после него ровно 199 «Д»); 201-й символ не доживает до вывода.
  assert.ok(r.stderr.includes(`+${'Д'.repeat(199)}…`), 'длинная строка обрезана на 200 символах с маркером «…»');
  assert.doesNotMatch(r.stderr, new RegExp(`Д{201}`), 'полная длина строки в вывод не попала');
  const backup = backupPathFrom(r.stderr);
  t.after(() => rmSync(backup, { force: true }));
});

test('mutate: git недоступен — честное сообщение с командой ручного сравнения, конфликт не изменился', (t) => {
  const fx = fixture(t);
  const external = 'внешняя правка без git';
  // Пустой PATH: spawnSync('git') получает ENOENT (error), а не код — фолбэк-ветка.
  // Сам mutate и --run живут на абсолютных путях (process.execPath, /bin/sh для shell),
  // поэтому пустой PATH ломает ТОЛЬКО поиск git.
  const r = runMutate(
    [
      '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
      '--run', `${process.execPath} -e "require('fs').writeFileSync('${fx.file}', '${external}')"`,
    ],
    { env: { ...process.env, PATH: '/nonexistent-dir' } },
  );
  assert.equal(r.code, 1, 'вердикт (ожидание fail НЕ подтверждено: --run прошёл) — конфликт и фолбэк его не меняют');
  assert.match(r.stderr, /не совпадает с записанной мутацией/, 'предупреждение на месте');
  assert.match(r.stderr, /дифф получить не удалось — сравните вручную: git diff --no-index/, 'честная причина и команда ручного сравнения');
  assert.doesNotMatch(r.stderr, /diff --git/, 'диффа нет — git не запускался');
  assert.equal(read(fx.file), external, 'чужая правка выжила и на фолбэке');
  const backup = backupPathFrom(r.stderr);
  t.after(() => rmSync(backup, { force: true }));
});

// --- Сигнал во время долгого --run: restore вне finally, код 130, ребёнок снят ----------

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  test(`mutate: ${signal} во время долгого --run — код 130, файл восстановлен байт в байт, ребёнок снят`, async (t) => {
    const fx = fixture(t);
    const pidFile = join(fx.dir, 'run.pid');
    // --run сам пишет свой pid и живёт 5 с: по pid-файлу видно, что ребёнок запущен,
    // и по смерти pid — что handler снял именно его, а не только mutate.
    // `exec` делает прямым ребёнком сам процесс под измерением: dash не подменяет
    // процесс для одиночной команды, и без `exec` pid-файл записал бы внука — форму
    // внука закрепляет следующий тест (там работает group-kill).
    const child: ChildProcess = spawn(
      process.execPath,
      [
        scriptPath,
        '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
        '--run',
        `exec ${process.execPath} -e "require('fs').writeFileSync('${pidFile}', String(process.pid)); setTimeout(() => {}, 5000)"`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      if (existsSync(pidFile)) rmSync(pidFile, { force: true });
    });

    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (d) => { stdout += d; });
    child.stderr!.on('data', (d) => { stderr += d; });

    const exited = new Promise<{ code: number | null }>((res) => {
      child.on('exit', (code) => res({ code }));
    });

    // Ждём, пока mutate дойдёт до запуска команды (его лог + непустой pid-файл ребёнка).
    await waitFor(
      () => stdout.includes('мутация применена') && fileHasContent(pidFile),
      5000,
      'mutate запустил --run',
    );
    const runPid = Number(readFileSync(pidFile, 'utf8'));
    assert.ok(Number.isInteger(runPid) && runPid > 0, `pid-файл содержит не pid: ${readFileSync(pidFile, 'utf8')}`);

    const t0 = Date.now();
    child.kill(signal);
    const { code } = await exited;
    const elapsed = Date.now() - t0;

    assert.equal(code, 130, `ожидался код 130 от сигнального handler'а`);
    assert.ok(elapsed < 4000, `выход затянулся на ${elapsed} мс — handler не снял процесс сразу`);
    assert.match(stderr, new RegExp(`получен ${signal}`));
    assert.match(stderr, /файл восстановлен из копии/);
    assert.equal(read(fx.file), fx.original); // restore вне finally: процесс ушёл через process.exit
    await waitFor(() => !pidAlive(runPid), 3000, `ребёнок --run (pid ${runPid}) снят сигналом`);
  });
}

// --- Сигнал во время долгого --run БЕЗ exec: снимается группа, внук не переживает --------

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  test(`mutate: ${signal} во время долгого --run без exec — handler убивает ГРУППУ: внук не переживает`, async (t) => {
    const fx = fixture(t);
    const pidFile = join(fx.dir, 'grandchild.pid');
    // БЕЗ `exec`: sh порождает node Внуком — та же форма, что у реального
    // `npm test -- test/x.test.ts` (npm → node). Внук пишет свой pid и живёт 5 с;
    // pid-файл принадлежит внуку, а не прямому ребёнку (sh). Прежний child.kill(signal)
    // снимал только sh — внук переживал сигнал и работал до конца; на префиксе этот
    // тест падает на последнем waitFor (внук жив). С group-kill (detached + kill(-pid))
    // сигнал достаёт всех членов группы sh.
    const child: ChildProcess = spawn(
      process.execPath,
      [
        scriptPath,
        '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
        '--run',
        `${process.execPath} -e "require('fs').writeFileSync('${pidFile}', String(process.pid)); setTimeout(() => {}, 5000)"`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      if (existsSync(pidFile)) rmSync(pidFile, { force: true });
    });

    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (d) => { stdout += d; });
    child.stderr!.on('data', (d) => { stderr += d; });

    const exited = new Promise<{ code: number | null }>((res) => {
      child.on('exit', (code) => res({ code }));
    });

    await waitFor(
      () => stdout.includes('мутация применена') && fileHasContent(pidFile),
      5000,
      'mutate запустил --run и внук записал pid',
    );
    const grandchildPid = Number(readFileSync(pidFile, 'utf8'));
    assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0, `pid-файл содержит не pid: ${readFileSync(pidFile, 'utf8')}`);
    assert.notEqual(grandchildPid, child.pid, 'внук — не сам процесс mutate');

    const t0 = Date.now();
    child.kill(signal);
    const { code } = await exited;
    const elapsed = Date.now() - t0;

    assert.equal(code, 130, `ожидался код 130 от сигнального handler'а`);
    assert.ok(elapsed < 4000, `выход затянулся на ${elapsed} мс — handler не снял группу сразу`);
    assert.match(stderr, new RegExp(`получен ${signal}`));
    assert.match(stderr, /файл восстановлен из копии/);
    assert.equal(read(fx.file), fx.original);
    await waitFor(() => !pidAlive(grandchildPid), 3000, `внук --run (pid ${grandchildPid}) снят сигналом по группе`);
  });
}

// --- Ошибка запуска --run: достижимая ветка при shell:true ------------------------------

test('mutate: --run — несуществующая команда: код 127 через shell — «тесты не запускались», вердикт-код 2, файл восстановлен', (t) => {
  const fx = fixture(t);
  // shell:true исполняет команду через /bin/sh, поэтому несуществующая команда — это не
  // событие 'error' spawn'а (практически недостижимо на POSIX — см. шапку файла),
  // а exit 127 от самого shell.
  // Сбой запуска НЕ «убита» мутация: прежняя формула `killed = code !== 0` считала 127
  // провалом теста — при --expect fail мутация получала «убита», инструмент выходил с 0,
  // и гейт по коду выхода видел успех, хотя тесты не запускались вовсе (карточка
  // «mutate.mjs: сбой запуска --run считается «убита» (код 127)»). Ветка spawn-ошибки
  // (child.on('error')) покрыта синтетикой вынесенного ядра verdictOf
  // (test/mutate-verdict.test.ts) — фикстурой она не достижима.
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', 'definitely-missing-command-xyz-918273',
  ]);
  assert.equal(r.code, 2, 'вердикт: сбой запуска — проверка не состоялась → 2 (не 0 — ложный успех гейта, не 1 — «мутация выжила»)');
  assert.match(r.stdout, /тесты не запускались/);
  assert.match(r.stdout, /проверка НЕ подтверждена/);
  assert.doesNotMatch(r.stdout, /убита|выжила/, 'статус мутации неизвестен — вердикт-строка его не утверждает');
  assert.match(r.stdout, /восстановлен из копии/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --run — скрипт без флага +x: код 126 через shell — «тесты не запускались», вердикт-код 2, файл восстановлен', (t) => {
  const fx = fixture(t);
  // POSIX: команда найдена, но не может быть исполнена (нет флага +x) — sh выходит с 126
  // (даже под root: у файла нет НИ ОДНОГО бита исполнения, exec(2) даёт EACCES).
  // Тот же класс сбоя запуска, что и 127 (follow-up-карточка «Расширить вердикт сбоя
  // запуска mutate.mjs на код 126»): при --expect fail прежняя формула `killed = code !== 0`
  // считала 126 провалом теста — «убита» → код 0 — гейт по коду выхода видел успех
  // вакуумно, хотя тесты не запускались вовсе.
  const script = join(fx.dir, 'noexec.sh');
  writeFileSync(script, '#!/bin/sh\necho hi\n', 'utf8');
  chmodSync(script, 0o644);
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
    '--run', `"${script}"`,
  ]);
  assert.equal(r.code, 2, 'вердикт: сбой запуска — проверка не состоялась → 2 (не 0 — ложный успех гейта, не 1 — «мутация выжила»)');
  assert.match(r.stdout, /тесты не запускались/);
  assert.match(r.stdout, /вероятно, команда не исполняема/);
  assert.match(r.stdout, /проверка НЕ подтверждена/);
  assert.doesNotMatch(r.stdout, /убита|выжила/, 'статус мутации неизвестен — вердикт-строка его не утверждает');
  assert.match(r.stdout, /восстановлен из копии/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: замена ровно один раз, $ в --new не интерпретируется', (t) => {
  const fx = fixture(t);
  // --run печатает файл: видно, что замена aplicada и `$&` остался литералом
  // (строчная замена паттерном подставила бы сюда найденный текст `const X = 1;`).
  const r = runMutate([
    '--file', fx.file, '--old', 'const X = 1;', '--new', '$&Y',
    '--run', `cat "${fx.file}"`, '--expect', 'pass',
  ]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /\$&Y/); // литерал, не подстановка
  assert.doesNotMatch(r.stdout, /const X = 1;/); // оригинал в файле заменён
  assert.equal(read(fx.file), fx.original);
});

// --- Пересборка dist после восстановления: dist существует/нет/сборка падает -------------
// Фикстура — мини-проект: package.json со скриптом build, файл мутации в src/ и подставной
// `npm` на PATH (пишет вызовы в лог; на `run build` кладёт маркер «clean» — симуляция
// пересборки из восстановленного src). Временный каталог фикстуры не содержит package.json
// репозитория выше по дереву, поэтому findProjectRoot находит именно его.

function projectFixture(
  t: { after: (fn: () => void) => void },
  opts: {
    withDist: boolean;
    buildExit?: number;
    npmSleepMs?: number;
    /** Тело ветки `npm run build` подставного npm — форма дерева сборки под тест. */
    buildScript?: string;
  },
): { dir: string; file: string; original: string; logFile: string; distMarker: string; env: NodeJS.ProcessEnv } {
  const dir = mkdtempSync(join(tmpdir(), 'pi-env-mutate-proj-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src'), { recursive: true });
  const file = join(dir, 'src', 'x.ts');
  const original = 'const X = 1;\n';
  writeFileSync(file, original, 'utf8');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'p', scripts: { build: 'true' } }), 'utf8');
  if (opts.withDist) mkdirSync(join(dir, 'dist'), { recursive: true });
  const binDir = join(dir, 'bin');
  mkdirSync(binDir, { recursive: true });
  const logFile = join(dir, 'npm.log');
  const distMarker = join(dir, 'dist', 'marker');
  const buildExit = opts.buildExit ?? 0;
  writeFileSync(
    // Подставной npm — node-скрипт (shebang = process.execPath): kill по таймауту достаётся
    // прямому ребёнку (mutate запускает npm напрямую), а node-скрипт SIGTERM снимает сразу —
    // ветка таймаута тестируется честно. Зависающий вариант потомков не имеет — после kill
    // по таймауту не остаётся сирот, держащих stdio-трубки теста (висящая запись — spawnSync ждёт EOF).
    join(binDir, 'npm'),
    `#!${process.execPath}\n` +
      `const fs = require('fs');\n` +
      `fs.appendFileSync(${JSON.stringify(logFile)}, process.argv.slice(2).join(' ') + '\\n');\n` +
      (opts.buildScript !== undefined
        ? `if (process.argv[2] === 'run' && process.argv[3] === 'build') {\n  ${opts.buildScript}\n}\n`
        : opts.npmSleepMs !== undefined
          ? // Зависающий вариант: таймер держит event loop, process.exit НЕ вызываем —
            // иначе node вышел бы сразу, и таймаут было бы нечего ловить.
            `if (process.argv[2] === 'run' && process.argv[3] === 'build') {\n  setTimeout(() => {}, ${opts.npmSleepMs});\n}\n`
          : `if (process.argv[2] === 'run' && process.argv[3] === 'build') {\n  fs.mkdirSync(${JSON.stringify(join(dir, 'dist'))}, { recursive: true });\n  fs.writeFileSync(${JSON.stringify(distMarker)}, 'clean\\n');\n}\nprocess.exit(${buildExit});\n`),
    { mode: 0o755 },
  );
  const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` } as NodeJS.ProcessEnv;
  return { dir, file, original, logFile, distMarker, env };
}

test('mutate: dist существовал — после восстановления вызван npm run build (маркер «clean» на диске)', (t) => {
  const fx = projectFixture(t, { withDist: true });
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: fx.env },
  );
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stdout, /пересборка dist/);
  assert.match(r.stdout, /восстановлен из копии/);
  assert.ok(existsSync(fx.logFile), 'npm вызывался');
  assert.equal(read(fx.logFile).trim(), 'run build', 'ровно один вызов — пересборка');
  assert.equal(read(fx.distMarker), 'clean\n', 'пересборка состоялась после восстановления');
  assert.equal(read(fx.file), fx.original);
});

test('mutate: dist не существовал — ни одного вызова npm (пересборка не нужна)', (t) => {
  const fx = projectFixture(t, { withDist: false });
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: fx.env },
  );
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.doesNotMatch(r.stdout, /пересборка dist/);
  assert.ok(!existsSync(fx.logFile), 'npm не вызывался: dist не было до мутации');
  assert.equal(read(fx.file), fx.original);
});

test('mutate: dist появился во время --run (чистое дерево) — пересборка состоялась', (t) => {
  const fx = projectFixture(t, { withDist: false });
  // --run сам создаёт dist (имитация `npm run build` мутационного прогона на чистом дереве):
  // на момент восстановления dist уже существует из МУТИРОВАННОГО src — пересборка обязательна.
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'mkdir -p dist'],
    { cwd: fx.dir, env: fx.env },
  );
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stdout, /пересборка dist/);
  assert.equal(read(fx.logFile).trim(), 'run build', 'пересборка вызвана, несмотря на отсутствие dist до прогона');
  assert.equal(read(fx.distMarker), 'clean\n');
  assert.equal(read(fx.file), fx.original);
});

test('mutate: таймаут пересборки — предупреждение называет таймаут, прогон не ждёт зависшую сборку', (t) => {
  const fx = projectFixture(t, { withDist: true, npmSleepMs: 5000 });
  const env = { ...fx.env, PI_ENV_MUTATE_REBUILD_TIMEOUT_MS: '300' };
  const t0 = Date.now();
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env },
  );
  const elapsed = Date.now() - t0;
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено; таймаут пересборки его не подменяет');
  assert.match(r.stderr, /ВНИМАНИЕ: пересборка dist не удалась/);
  assert.match(r.stderr, /превышен таймаут 300 мс/);
  assert.ok(elapsed < 4000, `прогон дождался бы зависшую сборку (${elapsed} мс) — таймаут не сработал`);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: таймаут пересборки — SIGTERM хватило: опрос снимает эскалацию, а не отсиживает grace', (t) => {
  // Фикстура молчит про SIGTERM (дефолтная реакция node — выход), поэтому SIGTERM группе
  // хватает и SIGKILL не нужен. Опрос живости снимает эскалацию в течение KILL_POLL_MS
  // после смерти группы, и процесс выходит сразу. Без опроса (одноразовая проверка на самом
  // grace) тот же прогон висел все 1000 мс эскалационного таймера после того, как сборка
  // давно вышла: замер до правки 1327 мс против 377 мс у опроса (находка 3 ревью 8e0645d).
  // Порог 900 мс стоит между замером (~400 мс) и grace (1000 мс): и регрессия видна, и
  // загрузка машины не валит тест.
  const fx = projectFixture(t, { withDist: true, npmSleepMs: 5000 });
  const started = Date.now();
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: { ...fx.env, PI_ENV_MUTATE_REBUILD_TIMEOUT_MS: '300' }, timeoutMs: 12000 },
  );
  const elapsed = Date.now() - started;
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stderr, /превышен таймаут 300 мс/);
  assert.ok(
    elapsed < 900,
    `прогон отсидел grace эскалации (${elapsed} мс при grace 1000 мс) — SIGTERM хватило, опрос обязан был снять эскалацию`,
  );
  assert.equal(read(fx.file), fx.original);
});

test('mutate: таймаут пересборки — SIGTERM получил свой шанс: эскалация не раньше grace', (t) => {
  // Оборотная сторона потолка опроса: grace — не только «когда опрос снимается», но и
  // МИНИМАЛЬНЫЙ шанс SIGTERM сработать. Сборка фикстуры реагирует на SIGTERM отложенно
  // (300 мс) и успевает выйти сама; мутация «эскалация на первом тике» (`if (Date.now() -
  // startedAt < graceMs) return;` → `if (false) return;`) посылает SIGKILL через KILL_POLL_MS
  // и роняет именно этот тест: маркера реакции нет.
  const marker = join('bin', 'graceful');
  const fx = projectFixture(t, {
    withDist: true,
    buildScript:
      `process.on('SIGTERM', () => {\n` +
      `  setTimeout(() => {\n` +
      `    fs.writeFileSync(require('path').join(__dirname, 'graceful'), 'graceful\\n');\n` +
      `    process.exit(0);\n` +
      `  }, 300);\n` +
      `});\n` +
      `setTimeout(() => {}, 12000);\n`,
  });
  const started = Date.now();
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: { ...fx.env, PI_ENV_MUTATE_REBUILD_TIMEOUT_MS: '300' }, timeoutMs: 12000 },
  );
  const elapsed = Date.now() - started;
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stderr, /превышен таймаут 300 мс/);
  assert.ok(existsSync(join(fx.dir, marker)), 'SIGTERM не дожил до реакции сборки — эскалация пришла раньше grace');
  assert.ok(elapsed < 3000, `прогон ждал сборку дольше её реакции (${elapsed} мс) — 12-секундная фикстура не снята`);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: таймаут пересборки — дерево сборки снято по ГРУППЕ: внук с SIG_IGN на SIGTERM мёртв, а не сирота', async (t) => {
  // Форма дерева — как у настоящей сборки: npm (лидер группы, detached) и свой потомок.
  // ОБа несут SIG_IGN на SIGTERM (игнор наследуется через exec): SIGTERM группе не берёт
  // никого, прямой kill — только лидера. Снимает дерево лишь SIGKILL ГРУППЕ, поэтому
  // мутации «прямой kill вместо kill(-pid)» и «убрать эскалацию SIGKILL» падает именно он.
  // Пиды пишутся рядом со скриптом подставного npm (`__dirname` — его каталог).
  // Живёт 12 с — ДЛИННЕ окна waitFor (3 с): иначе сирота, пережившая kill, умирает сама
  // и проверка «внук мёртв» выполняется без группового kill вовсе (первая версия фикстуры
  // с 4 с именно так роняла обе мутации в «выжила»).
  const pidFile = 'require("path").join(__dirname, "build.pid")';
  const fx = projectFixture(t, {
    withDist: true,
    buildScript:
      `process.on('SIGTERM', () => {});\n` +
      `const g = require('child_process').spawn(process.execPath,` +
      ` ['-e', "process.on('SIGTERM',()=>{});setTimeout(()=>{},12000)"]);\n` +
      `fs.writeFileSync(${pidFile}, process.pid + '\\n' + g.pid + '\\n');\n` +
      `setTimeout(() => {}, 12000);\n`,
  });
  const env = { ...fx.env, PI_ENV_MUTATE_REBUILD_TIMEOUT_MS: '300' };
  // Горизонт теста: без эскалации SIGKILL mutate держит висящую сборку вечно, и прогон
  // не должен висеть вместе с ней — spawnSync сам снимает процесс и тест падает по коду.
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env, timeoutMs: 12000 },
  );
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено (null был бы — прогон висел: эскалация SIGKILL не сработала)');
  assert.match(r.stderr, /превышен таймаут 300 мс/);
  const written = read(join(fx.dir, 'bin', 'build.pid'));
  const [leaderPid, grandPid] = written.trim().split('\n').map(Number);
  assert.ok(Number.isInteger(leaderPid) && leaderPid > 0, `pid-файл лидера: ${written}`);
  assert.ok(Number.isInteger(grandPid) && grandPid > 0, `pid-файла внука нет: ${written}`);
  await waitFor(() => !pidAlive(leaderPid), 3000, `лидер сборки (pid ${leaderPid}) снят`);
  await waitFor(() => !pidAlive(grandPid), 3000, `внук сборки (pid ${grandPid}) снят по группе, а не пережил сиротой`);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: таймаут пересборки — лидер ушёл от SIGTERM, а член группы его игнорирует: живость проверяется по ГРУППЕ, эскалация не раньше grace', async (t) => {
  // Смешанный случай, который фикстура «дерево сборки» НЕ покрывает: там SIG_IGN на SIGTERM
  // стоит у ЛИДЕРА, поэтому проверка живости «только по pid лидера» ведёт себя там как
  // групповая (лидер жив → эскалация → SIGKILL группе → оба мертвы), и мутация
  // `process.kill(-pid, 0)` → `process.kill(pid, 0)` в groupAlive ВЫЖИВАЛА (ревью 935b1ce,
  // находка 1: 36/36 зелёных при живом сироте). Здесь наоборот: ЛИДЕР уходит от SIGTERM
  // (дефолтный обработчик), а ЧЛЕН группы его игнорирует — «лидер мёртв» и «группа жива»
  // расходятся, и без ГРУППОВОЙ проверки инструмент выпускает сироту, дописывающую dist уже
  // после его выхода. Член живёт 9 с — дольше окна waitFor (3 с): иначе «мёртв» выполнялось
  // бы собственной смертью фикстуры, а не kill'ом.
  const pidFile = 'require("path").join(__dirname, "build.pid")';
  const fx = projectFixture(t, {
    withDist: true,
    buildScript:
      `const g = require('child_process').spawn(process.execPath,` +
      ` ['-e', "process.on('SIGTERM',()=>{});setTimeout(()=>{},9000)"]);\n` +
      `fs.writeFileSync(${pidFile}, process.pid + '\\n' + g.pid + '\\n');\n` +
      `setTimeout(() => {}, 9000);\n`,
  });
  const started = Date.now();
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: { ...fx.env, PI_ENV_MUTATE_REBUILD_TIMEOUT_MS: '300' }, timeoutMs: 12000 },
  );
  const elapsed = Date.now() - started;
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено (null был бы — прогон висел: эскалация SIGKILL не сработала)');
  assert.match(r.stderr, /превышен таймаут 300 мс/);
  const written = read(join(fx.dir, 'bin', 'build.pid'));
  const [leaderPid, memberPid] = written.trim().split('\n').map(Number);
  assert.ok(Number.isInteger(leaderPid) && leaderPid > 0, `pid-файл лидера: ${written}`);
  assert.ok(Number.isInteger(memberPid) && memberPid > 0, `pid-файла члена группы нет: ${written}`);
  await waitFor(() => !pidAlive(leaderPid), 3000, `лидер сборки (pid ${leaderPid}) ушёл от SIGTERM`);
  await waitFor(
    () => !pidAlive(memberPid),
    3000,
    `член ГРУППЫ (pid ${memberPid}) снят SIGKILL по группе — живость проверяется по группе, а не по pid лидера`,
  );
  // «Эскалация не раньше grace» — нижней границей, а не замером сверху: раньше grace она
  // прийти не МОЖЕТ (опрос снимается по истечении grace), а инструмент не выйдет, пока опрос
  // не снят — интервальный хендл держит event loop (эмпирика: мутация «потолка нет вовсе»
  // держала процесс 12 с). Поэтому минимум прогона = таймаут (300) + grace (1000) + запуск
  // --run и пересборки; под нагрузкой прогон только МЕДЛЕННЕЕ, так что нижняя граница не
  // гонится за флуктуациями, а мутация «эскалация на первом тике» (~0.4 с) падает здесь.
  assert.ok(
    elapsed >= 1200,
    `инструмент вышел через ${elapsed} мс: эскалация не дождалась grace (таймаут 300 + grace 1000)`,
  );
  assert.equal(read(fx.file), fx.original);
});

test('mutate: таймаут пересборки — потолок grace по МОНОТОННЫМ часам: откат системных часов не делает опрос несконечным', (t) => {
  // Потолок опроса снимает эскалацию по истечении grace, и «потолок не сработал» = «опрос
  // несконечен»: интервальный хендл держит event loop, поэтому инструмент висит вместе с
  // фикстурой. Считалось это на Date.now() — НАСТЕННЫХ часах: откат системных часов на
  // ≥ grace держал разность меньше grace вечно. Замер находки: 12103 мс против 1337 мс.
  // Честный откат часов фикстурой не строится (нужен root/libfaketime), поэтому часы
  // подменены через NODE_OPTIONS --require: Date.now() идёт в 20 раз медленнее настоящих —
  // за окно опроса (1 с) настенные часы отстают на 50 мс, и потолок на них не наступает.
  // Фикстура: лидер игнорирует SIGTERM и живёт 6 с — без эскалации инструмент висит именно
  // столько (порог 4000 мс: правильный путь ~1.35 с, мутация «вернуть Date.now()» ~6 с).
  // Связь чисел ОБЯЗАТЕЛЬНА, а не случайна: жизнь фикстуры (6000) обязана быть БОЛЬШЕ
  // порога (4000), потому что мутация даёт ~6000 ровно потому, что инструмент не может
  // выйти раньше смерти фикстуры. Сократят фикстуру (скажем, до 3000 «ускорить набор») —
  // мутация уйдёт под границу и прогон позеленеет. Верхняя граница правильного пути
  // (~1.35 с = таймаут 300 + grace 1000 + запуск) держит порог снизу; зазор до 6000 —
  // страховка от медленного раннера (находка 2 ревью ded1f3b).
  const fx = projectFixture(t, {
    withDist: true,
    buildScript: `process.on('SIGTERM', () => {});\nsetTimeout(() => {}, 6000);\n`,
  });
  const clockHook = join(fx.dir, 'slow-clock.cjs');
  writeFileSync(
    clockHook,
    'const real = Date.now.bind(Date);\n' +
      'const t0 = real();\n' +
      'Date.now = () => t0 + Math.floor((real() - t0) / 20);\n',
    'utf8',
  );
  const started = Date.now();
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    {
      cwd: fx.dir,
      env: {
        ...fx.env,
        PI_ENV_MUTATE_REBUILD_TIMEOUT_MS: '300',
        NODE_OPTIONS: `--require ${clockHook}`,
      },
      timeoutMs: 12000,
    },
  );
  const elapsed = Date.now() - started;
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено (null был бы — прогон висел)');
  // Граница времени — ПЕРВОЙ после кода: при настенных часах в потолке падает она (прогон
  // висит до смерти фикстуры), а сообщение называет причину; строки про причину уже сами
  // по себе вторичны (при не наступившем потолке их печатает горизонт).
  assert.ok(
    elapsed < 4000,
    `инструмент вышел через ${elapsed} мс: потолок grace не наступил — настенные часы (откат) сделали опрос несконечным`,
  );
  assert.match(r.stderr, /превышен таймаут 300 мс/, 'причина честная: потолок наступил, а не горизонт');
  assert.doesNotMatch(r.stderr, /не дождались/, 'горизонт не догонял: опрос снят по grace');
  assert.equal(read(fx.file), fx.original);
});

test('mutate: фаза снятя закрыта — инструмент выходит с выходом сборки, а не отсиживает горизонт впустую', async (t) => {
  // Жёсткий горизонт заводится с АБСОЛЮТНЫМ дедлайном от старта сборки (таймаут + grace
  // эскалации + горизонт) и обязан сниматься выходом сборки: иначе КАЖДЫЙ прогон с таймаутом
  // висел бы ещё REBUILD_EXIT_GRACE_MS (2 с) после того, как сборка давно вышла. Счётчик
  // времени — единственный наблюдаемый признак: сам непрерываемый сон (член, переживший
  // SIGKILL) фикстурой не построить, поэтому проверяется обратная половина — что горизонт не
  // держит процесс, когда держать его не за чем. Раскладка: таймаут 300 мс + grace 1000 мс
  // = SIGKILL на ~1.3 с, выход сразу после; горизонт сработал бы на 3.3 с. Замер: 1.34 с
  // при снятом горизонте против 3.33 с у мутации «не снимать горизонт выходом сборки»
  // (порог 2500 мс), а мутация «инверсия проверки живости» падает на сообщении — причина
  // про горизонт там, где должен быть таймаут.
  const fx = projectFixture(t, {
    withDist: true,
    buildScript: `process.on('SIGTERM', () => {});\nsetTimeout(() => {}, 12000);\n`,
  });
  const started = Date.now();
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: { ...fx.env, PI_ENV_MUTATE_REBUILD_TIMEOUT_MS: '300' }, timeoutMs: 12000 },
  );
  const elapsed = Date.now() - started;
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено (null был бы — прогон висел)');
  assert.match(r.stderr, /превышен таймаут 300 мс/, 'причина честная: таймаут, а не «горизонт»');
  assert.doesNotMatch(r.stderr, /не дождались/, 'сборка вышла — горизонт её не догнал');
  assert.ok(
    elapsed < 2500,
    `инструмент вышел через ${elapsed} мс: горизонт снят выходом сборки, а не отсижен впустую`,
  );
  assert.equal(read(fx.file), fx.original);
});

test('mutate: сигнал во время долгого --run при существующем dist — код 130 и пересборка ДО выхода', async (t) => {
  // Сигнальный handler больше не process.exit'ит сам: он снимает группу --run и отпускает
  // процесс только после пересборки в finally — иначе сиротская сборка дописала бы dist
  // уже после выхода инструмента. Маркер «clean» доказывает, что пересборка состоялась на
  // сигнальном пути; строка finally («<файл> восстановлен из копии», в stdout и с путём)
  // — что процесс дошёл до finally, а не вышел из handler'а.
  const fx = projectFixture(t, { withDist: true });
  const child: ChildProcess = spawn(
    process.execPath,
    [
      scriptPath,
      '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
      '--run',
      `exec ${process.execPath} -e "setTimeout(() => {}, 5000)"`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], cwd: fx.dir, env: fx.env },
  );
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', (d) => { stdout += d; });
  child.stderr!.on('data', (d) => { stderr += d; });
  const exited = new Promise<{ code: number | null }>((res) => {
    child.on('exit', (code) => res({ code }));
  });
  await waitFor(() => stdout.includes('мутация применена'), 5000, 'mutate запустил --run');
  const t0 = Date.now();
  child.kill('SIGTERM');
  const { code } = await exited;
  const elapsed = Date.now() - t0;
  assert.equal(code, 130, 'сигнал важнее кода теста');
  assert.ok(elapsed < 8000, `выход затянулся на ${elapsed} мс — ожидание пересборки не ограничено`);
  assert.match(stderr, /получен SIGTERM/);
  assert.match(stdout, /x\.ts восстановлен из копии/, `процесс дошёл до finally, а не вышел из handler'а`);
  assert.equal(read(fx.distMarker), 'clean\n', 'пересборка состоялась до выхода');
  assert.equal(read(fx.file), fx.original);
});

test('mutate: --run игнорирует SIGTERM — процесс уходит кодом 130 через INTERRUPT_GRACE_MS, а не висит', async (t) => {
  // Страховка отложенного выхода: handler не process.exit'ит сам, поэтому --run, который
  // не снят SIGTERM'ом, не имеет права держать процесс вечно — дерево снимается SIGKILL'ом.
  const fx = fixture(t);
  const pidFile = join(fx.dir, 'stubborn.pid');
  const child: ChildProcess = spawn(
    process.execPath,
    [
      scriptPath,
      '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
      '--run',
      // Живёт 8 с: сирота, пережившая групповой SIGKILL страховки, не успевает дожить
      // до конца окна waitFor — иначе мутация «SIGTERM вместо SIGKILL» выжила бы.
      `exec ${process.execPath} -e "process.on('SIGTERM',()=>{});require('fs').writeFileSync('${pidFile}',String(process.pid));setTimeout(()=>{},8000)"`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', (d) => { stdout += d; });
  child.stderr!.on('data', (d) => { stderr += d; });
  const exited = new Promise<{ code: number | null }>((res) => {
    child.on('exit', (code) => res({ code }));
  });
  await waitFor(() => stdout.includes('мутация применена') && fileHasContent(pidFile), 5000, 'mutate запустил --run');
  const runPid = Number(readFileSync(pidFile, 'utf8'));
  const t0 = Date.now();
  child.kill('SIGTERM');
  // Без страховки процесс не вышел бы вовсе — race с жёстким горизонтом вместо висения.
  const hung = new Promise<{ code: null }>((res) => setTimeout(() => res({ code: null }), 7000));
  const { code } = await Promise.race([exited, hung]);
  const elapsed = Date.now() - t0;
  assert.equal(code, 130, `процесс не вышел после SIGTERM --run (код ${code}) — страховка от зависшего Ctrl+C не сработала`);
  assert.ok(elapsed < 6000, `выход затянулся на ${elapsed} мс`);
  assert.match(stderr, /дерево снято SIGKILL/);
  await waitFor(() => !pidAlive(runPid), 3000, `--run (pid ${runPid}) снят SIGKILL'ом, а не оставлен сиротой`);
});

test('mutate: сигнал ВО ВРЕМЯ пересборки — процесс дождался сборки, а не вышел через INTERRUPT_GRACE_MS посреди неё', async (t) => {
  // Окно находки 1 ревью 70529f6: страховка forceExit заводилась ЛЮБЫМ первым сигналом,
  // а finally снимает таймер ДО `await rebuildDist()` — сигнал, пришедший в фазе сборки,
  // заводил таймер, который гасить было некому, и через INTERRUPT_GRACE_MS процесс уходил
  // посреди сборки: сирота дописывала dist после выхода, предупреждения не было (process.exit
  // его пропускает), а сообщение про --run было неправдой — --run завершился за доли секунды.
  // Сборка фикстуры пишет dist по частям: первая половина сразу, вторая через 3 с — ДОЛЖЕ
  // INTERRUPT_GRACE_MS, поэтому прежний код успевал уйти до второй половины.
  const fx = projectFixture(t, {
    withDist: true,
    buildScript:
      `fs.writeFileSync('dist/step1', 'part1\\n');\n` +
      `setTimeout(() => { fs.writeFileSync('dist/step2', 'part2\\n'); }, 3000);\n`,
  });
  const child: ChildProcess = spawn(
    process.execPath,
    [
      scriptPath,
      '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;',
      '--run', 'true',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], cwd: fx.dir, env: fx.env },
  );
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', (d) => { stdout += d; });
  child.stderr!.on('data', (d) => { stderr += d; });
  const exited = new Promise<{ code: number | null }>((res) => {
    child.on('exit', (code) => res({ code }));
  });
  await waitFor(() => stdout.includes('пересборка dist'), 5000, 'mutate начал пересборку');
  const t0 = Date.now();
  child.kill('SIGTERM');
  const { code } = await exited;
  const elapsed = Date.now() - t0;
  assert.equal(code, 130, 'сигнал важнее кода теста');
  assert.match(
    stdout,
    /x\.ts восстановлен из копии/,
    'процесс дождался пересборки (дошёл до finally), а не вышел из таймера страховки',
  );
  assert.equal(
    read(join(fx.dir, 'dist', 'step2')),
    'part2\n',
    'сборка дописала dist ДО выхода инструмента — сироты после выхода нет',
  );
  assert.doesNotMatch(
    stderr,
    /не снят SIGTERM'ом/,
    'страховка не должна заводиться: --run завершился до сигнала, и сообщение было бы неправдой',
  );
  assert.ok(elapsed < 8000, `ожидание сборки затянулось на ${elapsed} мс — таймаут пересборки не ограничивает его`);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: сборка убита сигналом — причина «сигнал SIGKILL», а не «код null»', (t) => {
  const fx = projectFixture(t, { withDist: true, buildScript: `process.kill(process.pid, 'SIGKILL');` });
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: fx.env },
  );
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено; пересборка его не подменяет');
  assert.match(r.stderr, /сигнал SIGKILL/);
  assert.doesNotMatch(r.stderr, /код null/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: npm отсутствует на PATH — предупреждение называет код, а не «код null»', (t) => {
  const fx = projectFixture(t, { withDist: true });
  const emptyBin = join(fx.dir, 'empty-bin');
  mkdirSync(emptyBin, { recursive: true });
  // PATH без npm: rebuild запускает npm напрямую (без shell:true), поэтому spawnSync
  // возвращает r.error (ENOENT), а не код 127 от shell; предупреждение обязано назвать
  // ошибку запуска; «код null» не остаётся ни одной ветке.
  const env = { ...process.env, PATH: emptyBin } as NodeJS.ProcessEnv;
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'exit 0'],
    { cwd: fx.dir, env },
  );
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stderr, /ВНИМАНИЕ: пересборка dist не удалась/);
  assert.match(r.stderr, /ENOENT/);
  assert.doesNotMatch(r.stderr, /код null/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: провал пересборки — предупреждение в stderr, вердикт-код не подменён пересборкой', (t) => {
  const fx = projectFixture(t, { withDist: true, buildExit: 1 });
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'false'],
    { cwd: fx.dir, env: fx.env },
  );
  assert.equal(r.code, 0, 'вердикт: --run упал при ожидании fail → подтверждено → 0; пересборка вердикт не подменяет');
  assert.match(r.stderr, /ВНИМАНИЕ: пересборка dist не удалась/);
  assert.match(r.stdout, /ожидание подтверждено/);
  assert.equal(read(fx.file), fx.original);
});

// --- Пригодность собственного stdout для пересборки: живой — наследование, мёртвый — ignore
test('mutate: живой stdout — пересборка наследует stdio: вывод сборки виден в stdout mutate', (t) => {
  // Мутация «зонд всегда true» (stdio: ignore навсегда) съела бы вывод сборки —
  // маркер бы исчез: этот тест её убивает.
  const fx = projectFixture(t, {
    withDist: true,
    buildScript: `process.stdout.write('BUILD_STDIO_MARK\\n');\n`,
  });
  const r = runMutate(
    ['--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { cwd: fx.dir, env: fx.env },
  );
  assert.equal(r.code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено');
  assert.match(r.stdout, /BUILD_STDIO_MARK/, 'сборка наследует stdout mutate — её вывод виден');
  assert.doesNotMatch(r.stderr, /пересборка dist не удалась/);
  assert.equal(read(fx.file), fx.original);
});

test('mutate: мёртвый stdout — пересборка идёт со stdio ignore: сборка не падает на записи в неписбемый fd', async (t) => {
  // Мёртвый терминал (закрытие PTY — EIO; здесь — pipe без читателя, EPIPE) сборке не
  // нужен, dist нужен: зонд `stdoutUnwritable` видит fd непригодным, сборка идёт со
  // stdio: ignore. Мутация «зонда нет/всегда inherit» дала бы обратное: сборка, пишущая
  // в мёртвый fd, вышла бы кодом 1 (эмпирика: EPIPE без обработчика роняет процесс),
  // dist остался бы от мутированной сборки, а в stderr было бы предупреждение.
  const fx = projectFixture(t, {
    withDist: true,
    // Сборка МНОГО пишет в stdout (как настоящий npm/tsc): с наследованием первая же
    // запись упала бы в мёртвый pipe.
    buildScript: `for (let i = 0; i < 2000; i++) process.stdout.write('x'.repeat(100) + '\\n');\n`,
  });
  const child: ChildProcess = spawn(
    process.execPath,
    [scriptPath, '--file', fx.file, '--old', 'const X = 1;', '--new', 'const X = 2;', '--run', 'true'],
    { stdio: ['ignore', 'pipe', 'pipe'], cwd: fx.dir, env: fx.env },
  );
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  // Читатель закрыт немедленно (до загрузки node ребёнком): записи mutate в stdout
  // дают EPIPE — пустой обработчик потока его проглатывает, процесс жив до пересборки.
  child.stdout!.on('error', () => {});
  child.stdout!.destroy();
  let stderr = '';
  child.stderr!.on('data', (d) => { stderr += d; });
  const { code } = await new Promise<{ code: number | null }>((res) => {
    child.on('exit', (c) => res({ code: c }));
  });
  assert.equal(code, 1, 'вердикт: --run прошёл при ожидании fail → НЕ подтверждено → 1; пересборка с ignore не падает на мёртвом fd');
  assert.doesNotMatch(stderr, /пересборка dist не удалась/);
  assert.equal(read(fx.file), fx.original);
});

// --- Ядра хелперов: прямой юнит-тест синтетическими данными -------------------------------
// Ветки «зомби» и «пустой pid-файл» детерминированно из интеграционных тестов выше
// недостижимы: зомби в среде с systemd пожинает init, а окно «pid-файл создан, но ещё
// пуст» — гонка. Мутации «зомби считается живым» (сравнение 'Z' → 'X') и «fileHasContent
// всегда true» на инлайн-коде выживали; ядра в helpers-mutate.ts закреплены здесь.

test('helpers-mutate: procStatZombie — состояние после ЗАКРЫВАЮЩЕЙ скобки, comm со скобками и пробелами', () => {
  // формат «pid (comm) state ...»: comm может содержать пробелы и скобки.
  assert.equal(procStatZombie('1234 (bash) Z 1 1234 0 -1 -1 0 0 0 0'), true); // зомби
  assert.equal(procStatZombie('4242 (node (worker)) Z 1'), true); // закрывающая скобка внутри comm
  assert.equal(procStatZombie('999 (my long proc name) S 1'), false);
  for (const state of ['R', 'S', 'D', 'I', 'T']) {
    assert.equal(procStatZombie(`7 (proc name) ${state} 1 7 0 -1`), false, `состояние ${state} — не зомби`);
  }
});

test('helpers-mutate: fileHasContent — пустой файл false, содержимое true, отсутствие false', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-env-helpers-mutate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const empty = join(dir, 'empty.pid');
  writeFileSync(empty, '', 'utf8');
  assert.equal(fileHasContent(empty), false); // создан, но ещё не записан — опрос не готов
  const full = join(dir, 'run.pid');
  writeFileSync(full, '4242', 'utf8');
  assert.equal(fileHasContent(full), true);
  assert.equal(fileHasContent(join(dir, 'no-such.pid')), false);
});