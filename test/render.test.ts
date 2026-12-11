import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
import { render, frameCtx, scrollTop, catalogPickerLines, visibleWidth, truncateVisible, padRight, wideCount, charWidth, truncateName, center } from '../src/render.js';
import { computeLayout } from '../src/layout.js';
import { initialState, freshExt, freshCreate, freshMcpForm, type AppState } from '../src/state.js';
import type { Catalog } from '../src/catalog.js';
import { Environment } from '../src/environments.js';
import { t } from '../src/i18n.js';
// Симуляция терминала (lastCol/borderCols/wide) — общий хелпер test/helpers-frame.ts.
import { lastCol, borderCols, wide } from './helpers-frame.js';

const envs: Environment[] = [
  { name: 'dev', path: '/root/dev', details: { hasSettings: true, model: 'p1/m1', tools: ['tool1.ts'], skills: ['sk-a'], packages: ['npm:pkg-a'], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
  { name: 'prod', path: '/root/prod', details: { hasSettings: false, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
];

const base = { root: '/root', useColor: false, status: null };

test('слишком малый терминал — предупреждение', () => {
  const s = render({ state: initialState(), envs, width: 20, height: 4, ...base });
  assert.equal(s, 'Терминал слишком мал');
});

// `frameCtx` — то же построение Ctx, что зовёт `render`, поэтому тесты секций (`test/helpers-ctx.ts`)
// не считают размеры кадра своей арифметикой. Здесь величина считается ОТ КАДРА — по его структуре
// (таб-бар и разделитель сверху, две строки футера снизу) — и сверяется с контекстом: если Ctx
// разъедется с раскладкой, разойдётся именно это.
test('frameCtx: contentRows — строки контента между разделителем и футером кадра', () => {
  const MARK = 'Статус-строка';
  for (const [width, height] of [[62, 20], [80, 14], [110, 24]] as const) {
    const state = { ...initialState(), tab: 'extensions' as const };
    const lines = render({ state, envs, width, height, ...base, status: MARK }).split('\n');
    const status = lines.findIndex((l) => l.includes(MARK));
    assert.equal(status, height - 1, `w=${width} h=${height}: статус не в нижней строке кадра`);
    assert.equal(lines.findIndex((l) => l.startsWith('├')), 1, `w=${width} h=${height}: разделитель не под таб-баром`);
    const lastContent = status - 2; // футер — две последние строки кадра
    const ctx = frameCtx({ state, envs, root: '/root', width, height, useColor: false });
    // контент — строки 2..lastContent включительно
    assert.equal(lastContent - 1, ctx.contentRows, `w=${width} h=${height}`);
  }
});

test('широкий режим: рамка, таб-бар, разделитель', () => {
  const s = render({ state: initialState(), envs, width: 62, height: 10, ...base });
  const lines = s.split('\n');
  assert.equal(lines.length, 10);
  for (const line of lines) assert.equal(lastCol(line, () => 1, 62), 62);
  assert.ok(lines[0].includes('Окружения'));
  assert.ok(lines[0].includes('Настройки'));
  assert.ok(lines[0].includes('О программе'));
  assert.ok(lines[1].includes('┬'));
});

test('широкий режим: список, курсор, детализация в инфо-панели', () => {
  const s = render({ state: initialState(), envs, width: 62, height: 16, ...base });
  assert.ok(s.includes('> dev'));
  assert.ok(s.includes('  prod'));
  assert.ok(s.includes('Создать'));
  assert.ok(s.includes('Путь: /root/dev'));
  assert.ok(s.includes('settings.json ✓'));
  assert.ok(s.includes('Модель: p1/m1'));
  assert.ok(s.includes('Инструменты: 1'));
  assert.ok(s.includes('tool1.ts'));
  assert.ok(s.includes('Скиллы: 1'));
  assert.ok(s.includes('sk-a'));
  assert.ok(s.includes('Расширения: 1'));
  assert.ok(s.includes('pkg-a')); // без префикса npm:
  assert.ok(!s.includes('Детализация — этап 2'));
});

test('детализация: длинные списки обрезаются, модель без settings.json — «—»', () => {
  const many: Environment = { name: 'big', path: '/root/big', details: { hasSettings: false, model: null, tools: ['a', 'b', 'c', 'd', 'e', 'f'], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } };
  const s = render({ state: initialState(), envs: [many], width: 62, height: 16, ...base });
  assert.ok(s.includes('Инструменты: 6'));
  assert.ok(s.includes('  a'));
  assert.ok(s.includes('  d'));
  assert.ok(!s.includes('  e'));
  assert.ok(s.includes('+2 ещё'));
  assert.ok(s.includes('Модель: —'));
});

test('узкий режим: нет правого столбца', () => {
  const s = render({ state: initialState(), envs, width: 40, height: 10, ...base });
  const lines = s.split('\n');
  assert.equal(lines.length, 10);
  assert.ok(!lines[1].includes('┬'));
  assert.ok(!s.includes('Путь:'));
  assert.ok(s.includes('> dev'));
});

test('суб-экран запуска больше не рендерится', () => {
  const s = render({ state: { ...initialState(), sub: 'run' }, envs, width: 62, height: 10, ...base });
  assert.ok(!s.includes('Запуск окружения'));
});

test('вкладка настроек: каталог, цвет и перепроверка обновлений', () => {
  const s = render({ state: { ...initialState(), tab: 'settings', selected: 1 }, envs, width: 62, height: 10, ...base });
  assert.ok(s.includes('Корневой каталог: /root'));
  assert.ok(s.includes('Цветной вывод: [x]'));
  assert.ok(s.includes('Перепроверка обновлений: [ ]'));
  assert.ok(!s.includes('Подробные настройки — этап 2'));
});

test('вкладка настроек: перепроверка включена — [x]', () => {
  const s = render({ state: { ...initialState(), tab: 'settings', selected: 2, recheckUpdates: true }, envs, width: 62, height: 10, ...base });
  assert.ok(s.includes('Перепроверка обновлений: [x]'));
});

test('без цвета: активная вкладка помечается [..]', () => {
  const s = render({ state: initialState(), envs, width: 62, height: 10, ...base });
  const tabLine = s.split('\n')[0];
  assert.ok(tabLine.includes('[Окружения]'));
  assert.ok(tabLine.includes('Настройки'));
  assert.ok(!/\x1b\[[0-9;]*m/.test(s)); // цветных кодов нет (CUP для рамки — не цвет)
});

test('без цвета: выбранный пункт настроек помечается >', () => {
  const s = render({ state: { ...initialState(), tab: 'settings', selected: 1 }, envs, width: 62, height: 10, ...base });
  assert.ok(s.includes('> Цветной вывод'));
  assert.ok(!s.includes('> Корневой каталог'));
});

test('выбранный пункт подсвечивается цветом', () => {
  const s = render({ state: initialState(), envs, width: 62, height: 10, root: '/root', useColor: true, status: null });
  assert.ok(s.includes('\x1b[7m'));
});

test('статус-строка показывает ошибку', () => {
  const s = render({ state: initialState(), envs, width: 62, height: 10, root: '/root', useColor: false, status: 'Окружения не найдены в /root' });
  assert.ok(s.includes('Окружения не найдены в /root'));
});

// Каждый \x1b в строке должен начинать полную CSI-последовательность
function assertNoDanglingAnsi(line: string): void {
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '\x1b') {
      i++;
      continue;
    }
    const m = /^\x1b\[[0-9;]*[a-zA-Z]/.exec(line.slice(i));
    assert.ok(m, `обрыв ANSI-последовательности: ${JSON.stringify(line)}`);
    i += m[0].length;
  }
}

test('узкий цветной вывод: ANSI не обрывается, рамка цела', () => {
  const s = render({ state: initialState(), envs, width: 30, height: 8, root: '/root', useColor: true, status: null });
  const lines = s.split('\n');
  assert.equal(lines.length, 8);
  for (const line of lines) {
    assertNoDanglingAnsi(line);
    // правая граница стоит в колонке ширины кадра
    assert.equal(lastCol(line, () => 1, 30), 30);
  }
});

// Позиция символа по видимому индексу (ANSI-последовательности не учитываются)
function visibleIndex(line: string, v: number): number {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*[a-zA-Z]/.exec(line.slice(i));
      if (m) {
        i += m[0].length - 1;
        continue;
      }
    }
    count++;
    if (count === v) return i;
  }
  return -1;
}

test('средняя граница подсвечивается при фокусе правой колонки', () => {
  const L = computeLayout({ width: 80, height: 10 });
  const s = render({ state: { ...initialState(), focus: 'right' }, envs, width: 80, height: 10, root: '/root', useColor: true, status: null });
  const line = s.split('\n').find((l) => l.includes('> dev'));
  assert.ok(line);
  const mid = visibleIndex(line, 2 + L.leftWidth); // видимая позиция средней границы (левая граница + левая колонка)
  assert.equal(line[mid], '│');
  assert.equal(line.slice(mid - 4, mid), '\x1b[1m');
});

test('вкладка «О программе» в широком режиме не делится на две колонки', () => {
  const s = render({ state: { ...initialState(), tab: 'about' }, envs, width: 62, height: 10, ...base });
  const lines = s.split('\n');
  assert.equal(lines.length, 10);
  assert.ok(!lines[1].includes('┬')); // разделитель не делит экран пополам
  const strip = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, '');
  for (let i = 2; i < lines.length - 2; i++) {
    // ровно две границы: средней перегородки нет
    assert.equal(strip(lines[i]).split('│').length - 1, 2);
  }
  // строка не обрезана на половине ширины
  assert.ok(s.includes('CLI для управления окружениями pi'));
});

test('«О программе» показывает версию из package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const s = render({ state: { ...initialState(), tab: 'about' }, envs, width: 62, height: 10, ...base });
  assert.ok(s.includes('pi-env ' + pkg.version));
});

test('«О программе»: ссылка на поддержку автора видна и в узком режиме', () => {
  for (const width of [62, 30]) {
    const s = render({ state: { ...initialState(), tab: 'about' }, envs, width, height: 10, ...base });
    assert.ok(s.includes('https://boosty.to/devmaksi'), `width=${width}`);
  }
});

test('«О программе»: байты центрированной строки about.keys — пин сдвига центрирования на клетки', () => {
  // Центрирование клеточное (visibleWidth = число клеток): ↑↓ по две клетки, строка about.keys
  // занимает 70 клеток, слева floor((78 - 70) / 2) = 4 пробела. Прежняя модель центрировала по
  // единицам UTF-16 (↑↓ по одной) и на 2-клеточном терминале ставила легенду на клетку правее
  // истинного центра; рамку держит CUP-граница (wideCount > 0) в обеих моделях. Байты строки —
  // осознанный пин байтов кадра: сдвиг центрирования виден здесь (находка 1 ревью коммита
  // 07ccd35: bench доказывает числа на репок, а не идентичность — длина строки не меняется,
  // пробел переезает). Семантика ветки обрезки center() пинится юнит-тестом center ниже: на
  // кадре она для текущего контента невидима (padRight режет сам).
  const s = render({ state: { ...initialState(), tab: 'about' }, envs, width: 80, height: 12, ...base });
  const lines = s.split('\n');
  assert.equal(lines[8], '│    ↑↓ перемещение  TAB вкладки  Enter ОК  Space toggle  Esc назад/выход    \x1b[9;80H│');
});

test('«О программе»: обрезанная строка about.keys при узкой ширине — пин байтов обрезанного кадра', () => {
  // На w=40 (inner 38 клеток) about.keys не влезает (70 клеток) — center() обрезает. Пин фиксирует
  // байты кадра обрезанной строки и бюджет обрезки (мутация truncateVisible(s, w - 1) убивается
  // здесь). Мутации внутри center, эквивалентные на кадре, невидимы: padRight сам режет результат
  // до клеток, поэтому slice вместо truncateVisible или удаление ветки для этой строки кадр не
  // меняют — семантика ветки пинится юнит-тестом center ниже (находка 1 ревью fa13469).
  const s = render({ state: { ...initialState(), tab: 'about' }, envs, width: 40, height: 12, ...base });
  const lines = s.split('\n');
  assert.equal(lines[8], '│↑↓ перемещение  TAB вкладки  Enter О\x1b[9;40H│');
});

test('center: ветка обрезки режет по кластерам, а не по кодовым единицам', () => {
  // Ветка пинится здесь, а не на кадре: padRight сам режет результат center до клеток, поэтому
  // мутации внутри center для текущего контента на кадре невидимы (находка 1 ревью fa13469:
  // мутация truncateVisible → slice выживала полный прогон). Расхождение slice и truncateVisible
  // наблюдаемо на парах суррогатов и нулевых знаках.
  // '😀😀': 4 клетки > 3 — ветка берёт первый эмодзи (2 клетки); slice(0, 3) разрезал бы второй
  // пополам (одиночный суррогат), удаление ветки вернуло бы всю строку.
  assert.equal(center('😀😀', 3), '😀');
  // 'e'+три комбинированных знака — один кластер (1 клетка) + 'a' (1) = 2 клетки ≤ 2 — ветка
  // берёт знаки бесплатно; slice(0, 2) резал бы по единицам и терял знаки.
  assert.equal(center('e\u0301\u0301\u0301ab', 2), 'e\u0301\u0301\u0301a');
});

const extCatalog: Catalog = {
  providers: [],
  tools: [],
  skills: [],
  mcp: [],
  packages: [
    { source: 'npm:pkg-a', name: 'pkg-a', path: '/p/a', version: '1.0.0', description: 'Пакет A', extensions: ['./index.ts'], skills: [] },
  ],
};

test('вкладка «Расширения»: список пакетов, кнопки, инфо-панель', () => {
  const s = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const }, envs, width: 100, height: 12, ...base });
  assert.ok(s.includes('[Расширения]'));
  assert.ok(s.includes('pkg-a'));
  assert.ok(s.includes('Обновить все'));
  assert.ok(s.includes('Установить'));
  assert.ok(s.includes('Источник: npm:pkg-a'));
  assert.ok(s.includes('Версия: 1.0.0'));
});

test('вкладка «Расширения»: курсор на «Установить» — подсказка каталога', () => {
  const s = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, selected: 2 }, envs, width: 100, height: 12, ...base });
  assert.ok(s.includes('pi.dev/packages'));
});

test('вкладка «Расширения»: каталог — загрузка, ошибка, список с инфо-панелью', () => {
  const loading = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({}) }, envs, width: 100, height: 12, ...base });
  assert.ok(loading.includes('Загрузка'));
  const err = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ catalogStatus: 'error' }) }, envs, width: 100, height: 12, ...base });
  assert.ok(err.includes('Не удалось загрузить'));
  const items = [{ name: 'pi-a', types: ['extension'], downloads: 100, description: 'Описание A', author: 'author-x' }];
  const ready = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ catalogStatus: 'ready', catalog: items }) }, envs, width: 100, height: 14, ...base });
  assert.ok(ready.includes('Установка расширения'));
  assert.ok(ready.includes('pi-a'));
  assert.ok(ready.includes('Загрузок: 100'));
  assert.ok(ready.includes('Описание A'));
  assert.ok(ready.includes('pi install npm:pi-a'));
});

test('вкладка «Расширения»: пометки процессов и подтверждение удаления', () => {
  const installing = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ view: 'installing', installing: 'pi-a' }) }, envs, width: 100, height: 10, ...base });
  assert.ok(installing.includes('Установка: pi-a…'));
  const upd = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ view: 'updating', updating: 'pkg-a' }) }, envs, width: 100, height: 10, ...base });
  assert.ok(upd.includes('Обновление: pkg-a…'));
  const updAll = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ view: 'updating' }) }, envs, width: 100, height: 10, ...base });
  assert.ok(updAll.includes('Обновление…'));
  const rm = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ view: 'removing' }) }, envs, width: 100, height: 10, ...base });
  assert.ok(rm.includes('Удаление…'));
  // подтверждение оперирует источником объявления — он и показан, и уходит в `pi remove`
  const conf = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ view: 'confirm-remove', removing: 'npm:pkg-a' }) }, envs, width: 100, height: 10, ...base });
  assert.ok(conf.includes('Удалить расширение «npm:pkg-a»?'));
  assert.ok(conf.includes('Enter — подтвердить'));
});

test('вкладка «Расширения»: busy-вью процесса подсказывает «Esc — прервать»', () => {
  for (const view of ['installing', 'updating', 'removing'] as const) {
    const s = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ view }) }, envs, width: 100, height: 10, ...base });
    assert.ok(s.includes(t('ru', 'hint.kill')), view);
    assert.ok(!s.includes(t('ru', 'hint.back')), view);
  }
  const confirm = render({ state: { ...initialState(extCatalog), tab: 'extensions' as const, ext: freshExt({ view: 'confirm-remove', removing: 'npm:pkg-a' }) }, envs, width: 100, height: 10, ...base });
  assert.ok(confirm.includes(t('ru', 'hint.cancel')));
  assert.ok(!confirm.includes(t('ru', 'hint.kill')));
});

test('пустой список окружений: без разделителя, «Создать» на нуле', () => {
  const s = render({ state: initialState(), envs: [], width: 62, height: 10, ...base });
  assert.ok(s.includes('> Создать'));
  assert.ok(s.includes('Выберите окружение'));
  const sepLines = s.split('\n').filter((l) => l.includes('─'));
  assert.equal(sepLines.length, 1); // только разделитель под таб-баром
});

test('узкий режим на вкладке «Расширения»: правый столбец слит, статус в футере', () => {
  const st = { ...initialState(extCatalog), tab: 'extensions' as const };
  // height 14: contentRows 10 — слитая инфо-панель (строки 7+) влезает в кадр
  const s = render({ state: st, envs, width: 40, height: 14, root: '/root', useColor: false, status: 'проверка' });
  assert.ok(!s.split('\n')[1].includes('┬'));
  assert.ok(s.includes('Обновить все'));
  assert.ok(s.includes('Источник:')); // строка инфо-панели, слитая в левый столбец
  assert.ok(s.includes('проверка'));
});

test('форма создания в цвете: ANSI не обрывается', () => {
  const st: AppState = { ...initialState(), sub: 'create', create: freshCreate() };
  const s = render({ state: st, envs, width: 62, height: 10, root: '/root', useColor: true, status: null });
  for (const line of s.split('\n')) assertNoDanglingAnsi(line);
});

test('вкладка «Расширения» без пакетов: пусто и только кнопки', () => {
  const st = { ...initialState(), tab: 'extensions' as const };
  const s = render({ state: st, envs, width: 62, height: 10, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(s.includes('Установить'));
  assert.ok(!s.includes('Источник:'));
});

test('scrollTop: окно стоит, пока курсор в кадре; затем скроллится', () => {
  assert.equal(scrollTop(0, 100, 20), 0);
  assert.equal(scrollTop(19, 100, 20), 0);
  assert.equal(scrollTop(20, 100, 20), 1);
  assert.equal(scrollTop(50, 100, 20), 31);
  assert.equal(scrollTop(99, 100, 20), 80);
  assert.equal(scrollTop(-1, 100, 20), 0);
  assert.equal(scrollTop(5, 15, 20), 0); // список короче окна
});

test('длинный каталог: окно скроллится, курсор виден, верхние строки ушли', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({
    name: 'pkg' + String(i).padStart(2, '0'),
    types: [] as string[],
    downloads: 0,
    description: null,
    author: null,
  }));
  const st = { ...initialState(), tab: 'extensions' as const, ext: freshExt({ catalogStatus: 'ready' as const, catalog: items, cursor: 25 }) };
  const s = render({ state: st, envs, width: 100, height: 12, ...base });
  assert.ok(s.includes('> pkg25'));
  assert.ok(!s.includes('pkg00'));
  assert.ok(!s.includes('pkg17'));
  assert.ok(s.includes('pkg18')); // первая видимая: left = [title, pkg00..], top = 19 → left[19] = pkg18
});

test('каталог: поисковая строка, «Найдено: N», «Ничего не найдено»', () => {
  const items = [
    { name: 'pi-a', types: ['extension'], downloads: 5, description: 'A', author: null },
    { name: 'pi-b', types: [], downloads: 4, description: null, author: null },
  ];
  const st = { ...initialState(), tab: 'extensions' as const, ext: freshExt({ catalogStatus: 'ready' as const, catalog: items, query: 'pi' }) };
  const s = render({ state: st, envs, width: 100, height: 12, ...base });
  assert.ok(s.includes('Поиск: pi▌'));
  assert.ok(s.includes('Найдено: 2'));
  const no = render({ state: { ...initialState(), tab: 'extensions' as const, ext: freshExt({ catalogStatus: 'ready' as const, catalog: items, query: 'zzz' }) }, envs, width: 100, height: 12, ...base });
  assert.ok(no.includes('Ничего не найдено'));
  assert.ok(no.includes('Найдено: 0'));
});

test('каталог с поисковой строкой: окно корректно, курсор на нижней границе, ресайз', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({
    name: 'pkg' + String(i).padStart(2, '0'),
    types: [] as string[],
    downloads: 0,
    description: null,
    author: null,
  }));
  const st = { ...initialState(), tab: 'extensions' as const, ext: freshExt({ catalogStatus: 'ready' as const, catalog: items, cursor: 25 }) };
  const s = render({ state: st, envs, width: 100, height: 12, ...base });
  assert.ok(s.includes('> pkg25'));
  assert.ok(s.includes('pkg18')); // первая видимая: left = [title, поиск, pkg00..], top = 20
  assert.ok(!s.includes('pkg17'));
  assert.ok(!s.includes('pkg00'));
  const tall = render({ state: st, envs, width: 100, height: 40, ...base });
  assert.ok(tall.includes('> pkg25'));
  assert.ok(tall.includes('pkg00')); // высокий кадр — весь список
});

test('пикер каталога: прогресс загрузки — счётчик страниц, без прогресса — без счётчика', () => {
  const L = computeLayout({ width: 80, height: 10 });
  const withProgress = catalogPickerLines([], '', 'loading', 0, L, false, { loaded: 5, total: 108 });
  assert.ok(withProgress.left.some((l) => l.includes('Загрузка каталога… 5/108')));
  const noProgress = catalogPickerLines([], '', 'loading', 0, L, false, null);
  assert.ok(noProgress.left.some((l) => l.includes('Загрузка каталога…') && !l.includes('/')));
});

test('ширина: «неопределённые» символы считает wideCount, box-drawing и «·» — нет', () => {
  assert.equal(wideCount('↑↓←→'), 4);
  assert.equal(wideCount('—…✓⚠▌＋'), 6);
  assert.equal(wideCount('─│├┬┤·'), 0);
  assert.equal(wideCount('pi-env 1.0'), 0);
  assert.equal(wideCount('\x1b[1m↑\x1b[0m'), 1); // ANSI-коды не учитываются
  assert.equal(visibleWidth('↑ a→'), 6); // клетки модели: ↑=2, a=1, →=2 (резерв — за рамкой)
});

test('ширина: EAW W/F и эмодзи-кластеры дают резерв, узкие вне BMP — нет', () => {
  // CJK и fullwidth (BMP): модель считает клетку, терминал рисует две — нужен резерв
  assert.equal(wideCount('环'), 1);
  assert.equal(wideCount('ＡＢ'), 2);
  assert.equal(wideCount('a环↑'), 2); // широкий пользовательский + глиф приложения
  // эмодзи-последовательности (VS16, ZWJ, RI-флаги, тона кожи, keycap, теги) — в терминале
  // один глиф в две клетки: модель считает две, фикция 1-клеточного терминала расходится —
  // резерв + CUP-граница (эмпирика: многие терминалы рисуют VS16-эмодзи в две клетки)
  assert.equal(wideCount('😀'), 1);
  assert.equal(wideCount('\u{20000}'), 1);           // CJK extension B: не-BMP W
  assert.equal(wideCount('👨‍👩‍👧'), 1);     // семья (ZWJ)
  assert.equal(wideCount('🇷🇺'), 1);                 // флаг (пара RI)
  assert.equal(wideCount('\u26bd\uFE0F'), 1);           // VS16
  assert.equal(wideCount('👍🏽'), 1);             // тон кожи
  assert.equal(wideCount('#\uFE0F\u20E3'), 1);           // keycap
  assert.equal(wideCount('🏴󠁧󠁢󠁥󠁮󠁧󠁿'), 1); // флаг Англии (теги)
  // узкие вне BMP (Linear B, исторические письмена): модель даёт одну клетку — ровно
  // что рисует терминал, резерв не нужен, счёт точен (карточка «Граница кадра: узкие
  // символы вне BMP и сложные эмодзи-последовательности»)
  assert.equal(wideCount('\u{10000}'), 0);
  // комбинированные знаки (Mn/Me/Cf) — нулевая ширина, не широкие
  assert.equal(wideCount('e\u0301'), 0);
  assert.equal(wideCount('a\uFE0E'), 0); // VS15: ТЕКСТовая подача
  // EAW A/N — не широкие: кириллица (A), стрелка (A), © (N), box-drawing (A)
  assert.equal(wideCount('аб©─'), 0);
});

test('charWidth: клетка кластера — широкие и эмодзи-последовательности две, комбинированные знаки ноль', () => {
  assert.equal(charWidth('a'), 1);
  assert.equal(charWidth('↑'), 2);   // глиф приложения
  assert.equal(charWidth('环'), 2);  // CJK (BMP)
  assert.equal(charWidth('Ａ'), 2);  // fullwidth
  assert.equal(charWidth('😀'), 2);  // символ целиком (пара)
  // обход кадра зовёт charWidth по ГРАФЕМНЫМ КЛАСТЕРАМ: одиночный суррогат — не
  // широкий символ, сумма двух половин даёт те же две клетки
  assert.equal(charWidth('😀'[0]), 1);
  assert.equal(charWidth('😀'[1]), 1);
  assert.equal(charWidth('а'), 1);   // кириллица (EAW A)
  // узкие вне BMP: одна клетка — ровно что рисует терминал (Linear B, исторические письмена)
  assert.equal(charWidth('\u{10000}'), 1);
  assert.equal(charWidth('\u{10000}'[0]), 1);
  assert.equal(charWidth('\u{10000}'[1]), 1);
  // эмодзи-последовательности (VS16, ZWJ, RI, тон, keycap, теги) — один глиф в две клетки
  assert.equal(charWidth('👨‍👩‍👧'), 2);   // семья (ZWJ)
  assert.equal(charWidth('🇷🇺'), 2);                 // флаг (RI)
  assert.equal(charWidth('\u26bd\uFE0F'), 2);           // VS16
  assert.equal(charWidth('\u2642\uFE0F'), 2);           // VS16 на текстовом символе
  assert.equal(charWidth('#\uFE0F\u20E3'), 2);   // keycap
  assert.equal(charWidth('👍🏽'), 2);             // тон кожи
  assert.equal(charWidth('🏴󠁧󠁢󠁥󠁮󠁧󠁿'), 2);     // флаг Англии (теги)
  // комбинированные знаки (Mn/Me/Cf) — нулевая ширина: знак ложится на базовый символ
  assert.equal(charWidth('e\u0301'), 1);
  assert.equal(charWidth('\u0301'), 0);
  assert.equal(charWidth('a\uFE0E'), 1); // VS15: база держит свою ширину
});

test('padRight: padding по клеткам модели', () => {
  const padded = padRight('↑ a→', 8); // клетки: 2+1+1+2 = 6 → два пробела
  assert.equal(padded, '↑ a→  ');
});

test('truncateVisible: обрезка по видимым клеткам', () => {
  assert.equal(truncateVisible('a↑b', 3), 'a↑'); // ↑ занимает две клетки: 'a↑b' в 3 не влезает
  assert.equal(truncateVisible('abc', 2), 'ab');
  assert.equal(truncateVisible('a', 5), 'a');
  assert.equal(truncateVisible('аб—', 2), 'аб');
});

test('truncateVisible: обрезка не режет кластер — пару суррогатов и последовательность', () => {
  // пара — одно целое: не влезает целиком — обрез берётся до неё, влезает — берётся целиком
  assert.equal(truncateVisible('аб😀вг', 3), 'аб');
  assert.equal(truncateVisible('аб😀вг', 4), 'аб😀');
  assert.equal(truncateVisible('😀вг', 2), '😀');
  // результат любого реза — корректная строка (ни одного одиночного суррогата)
  for (let w = 0; w <= 8; w++) {
    assert.ok(truncateVisible('аб😀вг😀де', w).isWellFormed(), `w=${w}`);
    assert.ok(truncateVisible('a\u{20000}б', w).isWellFormed(), `w=${w}`);
    assert.ok(truncateVisible('👨‍👩‍👧\u{10000}\u26bd\uFE0F', w).isWellFormed(), `w=${w}`);
  }
  // широкий символ (BMP) — две клетки модели: в 2 клетки влезает один
  assert.equal(truncateVisible('环环环', 2), '环');
  // эмодзи-последовательность — один кластер: не влезает целиком — обрез до неё
  assert.equal(truncateVisible('\u26bd\uFE0Fв', 2), '\u26bd\uFE0F');
  assert.equal(truncateVisible('\u26bd\uFE0Fв', 3), '\u26bd\uFE0Fв');
  // узкие вне BMP — по клетке: две влезают в две
  assert.equal(truncateVisible('\u{10000}\u{10100}', 2), '\u{10000}\u{10100}');
  // нулевые знаки не занимают клеток: три знака на одной базе влезает в одну клетку
  assert.equal(truncateVisible('e\u0301\u0301\u0301', 1), 'e\u0301\u0301\u0301');
});

test('truncateName: обрезка по кодтовым точкам — пара суррогатов не режется', () => {
  assert.equal(truncateName('abcdef', 4), 'abc…');
  assert.equal(truncateName('abcdef', 6), 'abcdef');
  // эмодзи — один символ, но два блока UTF-16: старый slice(0, max-1) резал бы пару
  assert.equal(truncateName('😀😀😀', 2), '😀…');
  assert.equal(truncateName('😀😀😀', 3), '😀😀😀'); // ровно лимит — без многоточия
  assert.ok(truncateName('a'.repeat(30) + '😀', 30).isWellFormed());
  assert.equal(truncateName('a'.repeat(30) + '😀', 30), 'a'.repeat(29) + '…');
});

test('рамка: правая граница в колонке width и на 1-клеточном, и на 2-клеточном терминале', () => {
  const st = { ...initialState(extCatalog), tab: 'extensions' as const, selected: 0 };
  for (const width of [62, 80, 120]) {
    const s = render({ state: st, envs, width, height: 16, ...base });
    for (const line of s.split('\n')) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный: ${JSON.stringify(line)}`);
    }
  }
});

test('рамка узкого режима: правая граница в колонке width на обеих моделях', () => {
  const st = { ...initialState(extCatalog), tab: 'extensions' as const };
  for (const width of [40, 50]) {
    const s = render({ state: st, envs, width, height: 10, ...base });
    for (const line of s.split('\n')) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный: ${JSON.stringify(line)}`);
    }
  }
});

test('средняя граница: в колонке leftWidth+2 и на 1-клеточном, и на 2-клеточном терминале', () => {
  const st = { ...initialState(extCatalog), tab: 'extensions' as const, selected: 0 };
  for (const width of [62, 80, 120]) {
    const L = computeLayout({ width, height: 20 });
    const mid = L.leftWidth + 2;
    const s = render({ state: st, envs, width, height: 20, ...base });
    const lines = s.split('\n');
    const contentRows = frameCtx({ state: st, envs, root: '/root', width, height: 20, useColor: false }).contentRows;
    for (let i = 0; i < contentRows; i++) {
      const line = lines[2 + i];
      assert.equal(borderCols(line, () => 1, width)[1], mid, `1-клеточный w=${width} r=${i}: ${JSON.stringify(line)}`);
      assert.equal(borderCols(line, wide, width)[1], mid, `2-клеточный w=${width} r=${i}: ${JSON.stringify(line)}`);
    }
  }
});

// Кадр с широкими символами пользователя (карточки «Кадр не знает ширину пользовательских
// символов» и «Граница кадра: узкие символы вне BMP и сложные эмодзи-последовательности»):
// поле принимает CJK, эмодзи и последовательности (isPrintable), поэтому рамка обязана
// держаться и на таком содержимом — резерв клетки + CUP-граница для последовательностей,
// точный счёт (одна клетка) для узких вне BMP.
test('рамка: CJK, эмодзи-последовательности и узкие вне BMP в поле поиска каталога — обе модели клеток', () => {
  const items = [{ name: 'pi-a', types: ['extension'], downloads: 100, description: 'Описание A', author: 'author-x' }];
  for (const query of ['环', 'поиск-环😀', '环'.repeat(40), '\u{10000}\u{10100}', '👍🏽🇷🇺', '\u26bd\uFE0F\u2642\uFE0F#\uFE0F\u20E3', 'e\u0301\u0301']) {
    // короткий, смешанный, длинный (обрезка колонки), узкий вне BMP, тон+флаг,
    // VS16-последовательности, комбинированные знаки
    for (const width of [40, 62, 100]) {
      const st = { ...initialState(), tab: 'extensions' as const, ext: freshExt({ catalogStatus: 'ready', catalog: items, query }) };
      const lines = render({ state: st, envs, width, height: 14, ...base }).split('\n');
      assert.equal(lines.length, 14, `query=${query.length} w=${width}`);
      for (const line of lines) {
        assert.ok(line.isWellFormed(), `одиночный суррогат в кадре: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный query=${query.slice(0, 6)}… w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный query=${query.slice(0, 6)}… w=${width}: ${JSON.stringify(line)}`);
        assert.ok(visibleWidth(line) <= width, `шире ${width}: ${JSON.stringify(line)}`);
      }
    }
  }
});

test('рамка: CJK и эмодзи-последовательности в поле args формы MCP — обе модели клеток', () => {
  // args — поле без валидации символов (карточка называет его напрямую): курсор на строке args
  for (const args of ['аргс环', 'аргс环😀--flag', '环😀'.repeat(20), '--flag\u{10000}', '👍🏽\u{10000}--x', '\u26bd\uFE0F#\uFE0F\u20E3']) {
    for (const width of [40, 62, 100]) {
      const form = { ...freshMcpForm(), args, cursor: 3, caret: 0 };
      const st = { ...initialState(), tab: 'mcp' as const, mcp: { view: 'add' as const, form, removing: null } };
      const lines = render({ state: st, envs, width, height: 16, ...base }).split('\n');
      assert.equal(lines.length, 16, `args=${args.slice(0, 8)}… w=${width}`);
      for (const line of lines) {
        assert.ok(line.isWellFormed(), `одиночный суррогат в кадре: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный args=${args.slice(0, 6)}… w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный args=${args.slice(0, 6)}… w=${width}: ${JSON.stringify(line)}`);
        assert.ok(visibleWidth(line) <= width, `шире ${width}: ${JSON.stringify(line)}`);
      }
    }
  }
});

// Инвариант кадра: на границе каждой строки SGR-состояние должно быть чистым —
// иначе активный стиль (инверсия курсорной строки) уйдёт в правую колонку
// и в строки ниже (терминал хранит стиль между строками).
function assertBalancedRowEnds(frame: string): void {
  let active: number[] = [];
  for (const line of frame.split('\n')) {
    let i = 0;
    while (i < line.length) {
      if (line[i] !== '\x1b') {
        i++;
        continue;
      }
      const m = /^\x1b\[([0-9;]*)m/.exec(line.slice(i));
      if (!m) {
        i++;
        continue;
      }
      i += m[0].length;
      active = m[1] === '' || m[1] === '0' ? [] : m[1].split(';').map(Number);
    }
    assert.ok(active.length === 0, `строка заканчивается с активным стилем: ${JSON.stringify(line)}`);
  }
}

const extCatalogWide: Catalog = {
  providers: [],
  tools: [],
  skills: [],
  mcp: [],
  packages: [
    { source: 'npm:pkg-a', name: 'pkg-a', path: '/p/a', version: '1.0.0', description: 'Пакет A', extensions: ['./index.ts'], skills: [] },
    { source: 'npm:very-long-package-name-here', name: 'very-long-package-name-here', path: '/p/v', version: '1.0.0', description: null, extensions: [], skills: [] },
  ],
};

test('вкладка «Расширения»: курсорная строка с «двойным» символом — сброс инверсии не срезается', () => {
  const st = { ...initialState(extCatalogWide), tab: 'extensions' as const, selected: 1 };
  const s = render({ state: st, envs, width: 100, height: 12, root: '/root', useColor: true, status: null });
  const line = s.split('\n').find((l) => l.includes('\x1b[7m'));
  assert.ok(line, 'курсорная строка с инверсией');
  const from = line.indexOf('\x1b[7m');
  const to = line.indexOf('\x1b[0m', from);
  assert.ok(to > from, `после инверсии в строке нет сброса: ${JSON.stringify(line)}`);
});

test('цветной кадр: каждая строка заканчивается с чистым SGR-состоянием', () => {
  const wideEnvs: Environment[] = [
    { name: 'dev—prod', path: '/root/d', details: { hasSettings: false, model: null, tools: [], skills: [], packages: [], mcp: [], settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null } },
  ];
  const cases: Array<{ state: AppState; width: number; height: number; envs: Environment[] }> = [
    { state: { ...initialState(extCatalogWide), tab: 'extensions' as const, selected: 1 }, width: 100, height: 12, envs }, // имя с «…»
    { state: { ...initialState(extCatalogWide), tab: 'extensions' as const, selected: 2 }, width: 100, height: 12, envs }, // «↑ Обновить все»
    { state: { ...initialState(extCatalogWide), tab: 'extensions' as const, selected: 3 }, width: 100, height: 12, envs }, // «＋ Установить»
    { state: initialState(extCatalogWide), width: 62, height: 10, envs: wideEnvs }, // Окружения: имя с «—»
  ];
  for (const c of cases) {
    const s = render({ state: c.state, envs: c.envs, root: '/root', useColor: true, status: null, width: c.width, height: c.height });
    assertBalancedRowEnds(s);
  }
});

test('padRight: обрезка не срезает завершающий SGR-код', () => {
  const styled = '\x1b[7m' + '> very-long-package-na…' + ' '.repeat(15) + '\x1b[0m';
  const out = padRight(styled, 25);
  assert.equal(visibleWidth(out), 25);
  assert.ok(out.endsWith('\x1b[0m'), `срезан завершающий сброс: ${JSON.stringify(out)}`);
});

test('вкладка настроек: строка «Язык»', () => {
  const s = render({ state: { ...initialState(), tab: 'settings', selected: 4 }, envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Язык: Русский'));
  assert.ok(s.includes('←→ — язык'));
});

test('рендер на английском', () => {
  const s = render({ state: { ...initialState(), tab: 'settings', selected: 4, language: 'en' }, envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  const lines = s.split('\n');
  assert.ok(lines[0].includes('[Settings]'));
  assert.ok(lines[0].includes('Environments'));
  assert.ok(s.includes('Language: English'));
  assert.ok(s.includes('Root directory: /root'));
  assert.ok(s.includes('←→ — language'));
});

test('вкладка настроек: строка «Перепроверять MCP»', () => {
  const s = render({ state: { ...initialState(), tab: 'settings', selected: 3, recheckMcp: true }, envs, width: 62, height: 10, root: '/root', useColor: false, status: null });
  assert.ok(s.includes('Перепроверять MCP: [x]'), s);
  assert.ok(s.includes('> Перепроверять MCP'), s);
});

const busyInstalling = (opSeconds: number | null) => ({
  ...initialState(extCatalog), tab: 'extensions' as const, opSeconds,
  ext: freshExt({ view: 'installing', installing: 'pi-a' }),
});

test('busy-вью показывает счётчик секунд', () => {
  const s = render({ state: busyInstalling(7), envs, width: 100, height: 10, ...base });
  assert.ok(s.includes('⏳ 7 с'), s);
});

test('opSeconds null — счётчика в кадре нет', () => {
  const s = render({ state: busyInstalling(null), envs, width: 100, height: 10, ...base });
  assert.ok(s.includes('Установка: pi-a…'));
  assert.ok(!s.includes('⏳'), s);
});

test('wideCount: ⏳ считается широким символом', () => {
  assert.equal(wideCount('⏳ 7 с'), 1);
});

test('рамка со счётчиком секунд: граница цела на 1- и 2-клеточном терминале', () => {
  for (const width of [62, 100]) {
    const s = render({ state: busyInstalling(12), envs, width, height: 14, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 14);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный: ${JSON.stringify(line)}`);
    }
  }
});
