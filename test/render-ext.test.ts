import { test } from 'node:test';
import assert from 'node:assert';
import { render, visibleWidth, wrapVisible } from '../src/render.js';
import { freshExt, initialState, type AppState, type ArtifactCompItem } from '../src/state.js';
import { renderExtTab, formatSize } from '../src/sections.js';
import { sectionCtx } from './helpers-ctx.js';
import { type Environment } from '../src/environments.js';
import { type PkgItem } from '../src/catalog.js';
import { type OrphanSnapshot } from '../src/store.js';
import { t } from '../src/i18n.js';
// Симуляция терминала (lastCol/wide) — общий хелпер test/helpers-frame.ts.
import { lastCol, wide } from './helpers-frame.js';

const det = (over: Partial<Environment['details']> = {}): Environment['details'] => ({
  hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [],
  settingsError: null, mcpError: null, mcpSkipped: [],
  modelsLink: 'off', rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: [], artifactConflicts: [], storeDir: null, ...over,
});
const env = (name: string, packages: string[]): Environment => ({
  name, path: '/root/' + name, details: det({ packages, rootLinks: { npm: 'linked', git: 'linked', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' } }),
});
const pkg = (name: string): PkgItem => ({
  source: 'npm:' + name, name, path: '/store/npm/node_modules/' + name,
  version: '1.0.0', description: null, extensions: [], skills: [],
});

const base = { root: '/root', useColor: false, status: null };
const st = { ...initialState(), tab: 'extensions' as const, selected: 0 };

test('вкладка «Расширения»: заголовок хранилища и счётчик «N окр.»', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui']), env('admin', ['npm:pi-zentui']), env('test-ai', [])];
  const state: AppState = { ...st, storePackages: [pkg('pi-zentui')] };
  const s = render({ state, envs, width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.title.store')), s);
  assert.ok(s.includes(t('ru', 'ext.store.usage', { n: 2 })), s);
});

test('вкладка «Расширения»: конфликт источников помечен в списке и в инфо-панели', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6'])];
  const state: AppState = { ...st, storePackages: [pkg('pi-open-tui')] };
  const s = render({ state, envs, width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.conflict', { name: 'npm:pi-open-tui' })), s);
  assert.ok(s.includes('npm:pi-open-tui@0.4.6'), s);
  // Метка в самой строке: без неё два ⚠-состояния неразличимы, а на узком терминале
  // инфо-панель видна не всегда
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.conflict.row')), s);
});

// Имя из package.json всегда со scope — сравнение идёт по источнику объявления, поэтому
// счётчик, конфликт и предупреждение при удалении работают и на scoped-пакетах.
test('вкладка «Расширения»: scoped-пакет считает окружения и конфликт по своему источнику', () => {
  const envs = [env('dev-supo', ['npm:@wangjq4214/pi-open-tui']), env('dev-vtb', ['npm:@wangjq4214/pi-open-tui@0.4.6'])];
  const state: AppState = { ...st, storePackages: [pkg('@wangjq4214/pi-open-tui')] };
  const s = render({ state, envs, width: 110, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.usage', { n: 2 })), s);
  assert.ok(s.includes(t('ru', 'ext.store.conflict', { name: 'npm:@wangjq4214/pi-open-tui' })), s);
});

// То же последнее имя у другого издателя — другой пакет pi (разные node_modules):
// ни общего счётчика, ни конфликта источников.
test('вкладка «Расширения»: scoped- и unscoped-объявление — разные пакеты', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:@wangjq4214/pi-open-tui'])];
  const state: AppState = { ...st, storePackages: [pkg('pi-open-tui')] };
  const s = render({ state, envs, width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.usage', { n: 1 })), s);
  assert.ok(!s.includes(t('ru', 'ext.store.conflict', { name: 'npm:pi-open-tui' })), s);
  assert.ok(!s.includes(t('ru', 'ext.store.conflict', { name: 'pi-open-tui' })), s);
});

// Реестр `<store>/settings.json` мог остаться с `"packages": []` — так pi пишет после
// удаления последнего пакета (`X` по последнему пакету, чистка осиротевших). Это не
// «хранилище не подключено»: подсказка «включите хранилище» отправляет включать уже включённое.
test('пустой реестр при включённом хранилище: «реестр пуст», без подсказки включить', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: true };
  const s = render({ state, envs: [env('test-ai', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.registry-empty')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
});

// Реестр на месте, а общего пакетного корня нет: причина — корень, лечит его `R` на окружении.
test('пустой список без общего пакетного корня: говорит про корень, а не про включение', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: false };
  const s = render({ state, envs: [env('test-ai', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.noroot')), s);
  assert.ok(s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty')), s);
});

// Файл реестра могут удалить вручную (переезд `PI_ENV_STORE`, чистка каталога хранилища),
// а связь окружения останется: форма скажет «общие каталоги», и подсказка «включите
// хранилище» соврёт — при связи `linked` Enter строки «Хранилище» её выключает.
test('файла реестра нет, но корни окружения связаны: «реестр пуст», а не «не подключено»', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'absent', storeNpmRoot: true };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.registry-empty')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
  // тот же снимок без окружений с общими корнями — обычное «включите хранилище»
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const off = render({ state, envs: [own], width: 90, height: 20, ...base });
  assert.ok(off.includes(t('ru', 'ext.store.empty')), off);
  assert.ok(off.includes(t('ru', 'ext.hint.store-off')), off);
  assert.ok(!off.includes(t('ru', 'ext.store.registry-empty')), off);
});

// Порядок веток принципиален: пока хранилище не подключено, «нет общего каталога пакетов» —
// совет жать `R` на окружении, которого для этого корня и нет. Первой должна быть
// подключённость, иначе подсказка отправит чинить то, что никогда не включалось.
test('хранилища нет и общего корня тоже: советует включить, а не чинить корень', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'absent', storeNpmRoot: false };
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const s = render({ state, envs: [own], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot.hint')), s);
});

// Порядок решений: связь с хранилищем есть, а общего пакетного корня нет — причина в корне,
// и лечит её `R` на окружении, даже когда файла реестра тоже нет.
test('связанные корни без общего каталога: говорит про корень, а не про включение', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'absent', storeNpmRoot: false };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.noroot')), s);
  assert.ok(s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty')), s);
});

// Реестр не читается (висячая симлинк-ссылка): «реестр пуст» было бы неправдой — объявлений нет
// потому, что файл не прочесть; «не подключено» — тоже неправда: хранилище на месте.
// Установка обещается только там, где pi действительно пересоздаст файл по ссылке (каталог цели
// на месте — это отдельный факт снимка, а не догадка кадра), и цель ссылки показана рядом.
test('реестр не читается и установка его восстановит: строка, цель ссылки и подсказка установить', () => {
  const target = '/root/.store/real/settings.json';
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target, installRepairs: true, unreadable: false, dangling: false },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.path', { v: target })), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
});

// Каталог цели удалён (переезд `PI_ENV_STORE`): pi install завершается кодом 0 и не пишет ни
// реестра, ни файлов пакета — подсказка «Установить» здесь была бы ложью. Это состояние
// (`dangling`) чинит клавиша `R` на вкладке «Окружения» (storeRegistryDanglingLink →
// repairStoreRegistry), поэтому подсказка ведёт к ней, а не к ручной работе: конвенция проекта —
// подсказка печатается только там, где клавиша что-то делает. Цель ссылки по-прежнему показана.
test('реестр не читается и установка не поможет, зато R: подсказка про R, не про ручную починку', () => {
  const target = '/old/place/settings.json';
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target, installRepairs: false, unreadable: false, dangling: true },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 120, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.path', { v: target })), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint-repair')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
});

// Ссылка на каталог-цель: состояние broken, но `R` его не чинит (storeRegistryDanglingLink —
// false: stat по ссылке проходит, замена каталога файлом уничтожила бы данные), и установка
// не обещается — остаётся ручная починка. Тот же кадр, что у висячей ссылки, минус совет R:
// подсказка обязана различать два состояния, иначе она советовала бы клавишу, которая молчит.
test('ссылка на каталог-цель: R не чинит, подсказка остаётся ручной', () => {
  const target = '/store/linkdir/settings.json';
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target, installRepairs: false, unreadable: false, dangling: false },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 120, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.path', { v: target })), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint-repair')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
});

// Каталог (иная запись-не-файл) на пути `<store>/settings.json`: ни ссылки, ни установки —
// ссылка на чужой путь была бы выдумкой, подсказка остаётся ручной починкой.
test('на пути реестра каталог: «не читается», без пути ссылки и без обещания установки', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target: null, installRepairs: false, unreadable: false, dangling: false },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint-repair')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.path').split('{')[0]), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
});

// Забытое поле деталей не имеет права оборачиваться обещанием установки: без фактов вкладка
// выбирает самую осторожную подсказку.
test('без деталей поломки подсказка осторожная: ручная починка, а не установка', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint-repair')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
});

// Длинная цель ссылки — самый вероятный способ порвать рамку в правой колонке.
test('нечитаемый реестр с длинной целью ссылки: кадр ровно height строк фиксированной ширины', () => {
  const target = '/store/' + 'a-b-c/'.repeat(30) + 'settings.json';
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target, installRepairs: true, unreadable: false, dangling: false },
  };
  for (const lang of ['ru', 'en']) {
    for (const width of [40, 62, 90]) {
      const s = render({ state: { ...state, language: lang }, envs: [env('dev-supo', [])], width, height: 20, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 20, `${lang} w=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `${lang} 1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `${lang} 2-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `${lang} w=${width}: ${JSON.stringify(line)}`);
      }
    }
  }
});

// Порядок при оборванной ссылке: если общего пакетного корня тоже нет, первой звучит строка
// про корень — это единственный автоматический ремонт из TUI (`R` на окружении).
test('оборванная ссылка реестра и нет общего корня: сначала про корень', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: false };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.noroot')), s);
  assert.ok(s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken')), s);
});

// Читемый реестр с пустым `packages` — следствие штатной работы pi (удаление последнего пакета),
// то есть хранилище включали. Поэтому читаемый файл подключает хранилище и без связанного
// окружения, в отличие от нечитаемого (тест ниже): два края одного условия `storeOn`.
test('читаемый пустой реестр без связанного окружения: «реестр пуст», а не «не подключено»', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: true };
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const s = render({ state, envs: [own], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.registry-empty')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
});

// Битое СОДЕРЖИМОЕ реестра (читаемый файл, но неразобранное): «реестр пуст» было бы неправдой —
// объявлений нет не потому, что реестр пуст, а потому что его не разобрать. Строка та же, что
// у нечитаемого реестра; путь — к самому файлу реестра, причина — текст сбоя разбора; подсказка —
// ручная починка: `pi install` битый settings.json не чинит (проверено на pi 1.8.0: код 0,
// «Installed», предупреждение о файле и ноль перезаписей), поэтому «＋ Установить» было бы ложью.
test('битое содержимое реестра: «реестр не читается» с путём и причиной, а не «реестр пуст»', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: true,
    storeRegistryCorrupt: { path: '/root/.store/settings.json', error: 'Unexpected token h' },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 110, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.path', { v: '/root/.store/settings.json' })), s);
  assert.ok(s.includes(t('ru', 'envs.problem.settings', { v: 'Unexpected token h' })), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint-unreadable')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
});

// Длинный путь и длинная причина — самый вероятный способ порвать рамку в правой колонке.
test('битый реестр с длинным путём и причиной: кадр ровно height строк фиксированной ширины', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: true,
    storeRegistryCorrupt: { path: '/store/' + 'a-b-c/'.repeat(30) + 'settings.json', error: 'x'.repeat(300) },
  };
  for (const lang of ['ru', 'en']) {
    for (const width of [40, 62, 90]) {
      const s = render({ state: { ...state, language: lang }, envs: [env('dev-supo', [])], width, height: 20, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 20, `${lang} w=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `${lang} 1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `${lang} 2-клеточный w=${width}: ${JSON.stringify(line)}`);
      }
    }
  }
});

// Порядок при битом содержимом и пропавшем общем пакетном корне: первой звучит строка про корень —
// `R` единственный автоматический ремонт из TUI (тот же порядок, что у broken-ссылки).
test('битый реестр и нет общего корня: сначала про корень', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: false,
    storeRegistryCorrupt: { path: '/root/.store/settings.json', error: 'boom' },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.noroot')), s);
  assert.ok(s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty')), s);
});

// Нечитаемость файла реестра сама по себе хранилище не подключает. Если ни одно окружение не
// связано с общими корнями и общего пакетного корня нет, советовать `R` нельзя: обработчик `R`
// (src/run.ts) требует битой связи либо битого `models.json` и на такой строке не делает ничего,
// а «Хранилище не подключено» при этом не появлялось бы вовсе.
// Пограничный снимок: `broken` + off-связи + нет корня — ответ про включение, а не про ремонт.
test('реестр не читается, а хранилище не включено: «не подключено», а не совет жать R', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: false,
    storeRegistryBroken: { target: '/root/.store/gone/settings.json', installRepairs: false, unreadable: false, dangling: false },
  };
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const s = render({ state, envs: [own], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken')), s);
});

// Читаемый реестр без общего корня и без связей: `R` жать негде (связей нет), поэтому честен
// ответ про включение, а не «нет общего каталога пакетов» с подсказкой про `R`.
test('читаемый реестр, но ни связей, ни общего корня: ответ про включение, не про R', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: false };
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const s = render({ state, envs: [own], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot.hint')), s);
});

// Битая связь — это тоже подключённое хранилище, и `R` на окружении её чинит
// (`repairStoreRootLinks` работает по корням в состоянии `broken`). Без этого признака вкладка
// совала бы «включите хранилище» там, где нужен документированный `R`.
test('связи окружения биты, файла реестра нет и общего корня нет: подсказка про R', () => {
  const broken = { name: 'dev', path: '/root/dev', details: det({ rootLinks: { npm: 'broken', git: 'broken', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' } }) };
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'absent', storeNpmRoot: false };
  const s = render({ state, envs: [broken], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.noroot')), s);
  assert.ok(s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
});

// Второй край того же правила: общий каталог `<store>/npm` сам по себе хранилище не подключает
// (его оставляет уже отключённое хранилище), поэтому при несвязанном окружении ответ всё тот же —
// про включение. Включение формы при нечитаемом реестре отвечает `err.store-registry`, так что
// пользователь получает причину там, а не совет жать `R`.
test('нечитаемый реестр и несвязанное окружение: говорит про включение, а не про корень', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target: '/root/.store/gone/settings.json', installRepairs: false, unreadable: false, dangling: false },
  };
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const s = render({ state, envs: [own], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken')), s);
});

// А когда окружение с общими корнями связано, нечитаемый реестр показывается честно:
// подключённость даёт связь, а не файл.
test('нечитаемый реестр и связанное окружение: строка про реестр, а не про включение', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target: '/root/.store/gone/settings.json', installRepairs: false, unreadable: false, dangling: false },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
});

// Каталог хранилища без прав на чтение (EACCES/EPERM — воспроизведение chmod 000 на <root>/.store):
// каталог существует, его просто не прочесть. Это факт о самом пути, независимый от связи,
// поэтому «не подключено / включите хранилище» скрыло бы настоящую причину, а «нет общего
// каталога» была бы неправдой (корень есть, он недоступен). Снимок — ровно тот, что даёт run()
// при chmod 000: связей нет, и `storeRootExists` тоже false (stat по пути тоже падает).
// Подсказка — про восстановление доступа: «пересоздайте вручную» вело бы к средству не по
// причине (пересоздание без прав чтение не возвращает).
test('реестр не читается из-за прав и окружение не связано: строка про реестр, подсказка про права', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: false,
    storeRegistryBroken: { target: null, installRepairs: false, unreadable: true, dangling: false },
  };
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const s = render({ state, envs: [own], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint-unreadable')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot.hint')), s);
});

// Второй край: и для связанного окружения «нет общего каталога + R» не показывается — `R`
// права не чинит, а каталог существует (просто недоступен).
test('реестр не читается из-за прав и связанное окружение: строка про реестр, подсказка про права', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: false,
    storeRegistryBroken: { target: null, installRepairs: false, unreadable: true, dangling: false },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint-unreadable')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.empty')), s);
});

// Ревью-находка: unreadable с ИЗВЕСТНОЙ целью ссылки (симлинк на нечитаемую запись) — путь цели
// показывается (как у broken-ветки ниже), а подсказка — про восстановление доступа: установка
// по недоступной ссылке ничего не создаст, да и «пересоздайте вручную» права не возвращает.
// installRepairs:true при unreadable:true не обещает установку — нечитаемость проверяется
// раньше и перекрывает обещание.
test('unreadable-реестр с известной целью: путь цели и подсказка про права, без обещания установки', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: false,
    storeRegistryBroken: { target: '/store/sub/settings.json', installRepairs: true, unreadable: true, dangling: false },
  };
  const s = render({ state, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.registry-broken')), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.path', { v: '/store/sub/settings.json' })), s);
  assert.ok(s.includes(t('ru', 'ext.store.registry-broken.hint-unreadable')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-broken.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty.hint')), s);
});

// Подсказка unreadable-ветки на обоих языках и узком кадре: текст длиннее прежней подсказки,
// поэтому правая колонка при ширине 40 режет её — кадр обязан остаться ровно height строк
// фиксированной видимой ширины на обеих моделях клеток.
test('unreadable-подсказка про права: ru и en, узкий кадр держит инвариант рамки', () => {
  const state: AppState = {
    ...st, storePackages: [], storeRegistryFile: 'broken', storeNpmRoot: true,
    storeRegistryBroken: { target: null, installRepairs: false, unreadable: true, dangling: false },
  };
  for (const lang of ['ru', 'en']) {
    const s = render({ state: { ...state, language: lang }, envs: [env('dev-supo', [])], width: 90, height: 20, ...base });
    assert.ok(s.includes(t(lang, 'ext.store.registry-broken.hint-unreadable')), `${lang}`);
    assert.ok(!s.includes(t(lang, 'ext.store.registry-broken.hint')), `${lang}`);
  }
  const narrow = render({ state: { ...state, language: 'ru' }, envs: [env('dev-supo', [])], width: 40, height: 20, ...base });
  const lines = narrow.split('\n');
  assert.equal(lines.length, 20);
  for (const line of lines) {
    assert.equal(lastCol(line, () => 1, 40), 40, JSON.stringify(line));
    assert.equal(lastCol(line, wide, 40), 40, JSON.stringify(line));
    assert.equal(visibleWidth(line) <= 40, true, JSON.stringify(line));
  }
});

// Ни файла реестра, ни окружения с общими корнями — это и есть «хранилище не подключено»,
// прежняя строка и подсказка. Окружение обязано быть со СВОИМИ корнями: связанное окружение —
// уже подключённое хранилище (см. тест выше).
test('реестра хранилища нет вовсе: пустой список с подсказкой включить', () => {
  const own = { name: 'test-ai', path: '/root/test-ai', details: det() };
  const s = render({ state: st, envs: [own], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.empty')), s);
  assert.ok(s.includes(t('ru', 'ext.hint.store-off')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.registry-empty')), s);
});

// Новая строка содержит «＋» (широкий глиф) — граница рамки обязана держаться на обоих
// предположениях о ширине символа.
test('пустой реестр включённого хранилища: кадр ровно height строк фиксированной ширины', () => {
  const state: AppState = { ...st, storePackages: [], storeRegistryFile: 'present', storeNpmRoot: true };
  for (const width of [40, 62, 90]) {
    const s = render({ state, envs: [env('test-ai', [])], width, height: 20, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 20, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('кадр вкладки хранилища: ровно height строк фиксированной ширины', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui']), env('dev-vtb', ['npm:@wangjq4214/pi-open-tui'])];
  const state: AppState = { ...st, storePackages: [pkg('pi-zentui'), pkg('pi-open-tui')] };
  for (const width of [40, 62, 90]) {
    const s = render({ state, envs, width, height: 20, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 20, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('подтверждение удаления из хранилища: список окружений, которые лишатся пакета', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui']), env('admin', ['npm:pi-zentui'])];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-zentui')],
    ext: freshExt({ view: 'confirm-remove', removing: 'npm:pi-zentui' }),
  };
  const s = render({ state, envs, width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.delete-ext', { name: 'npm:pi-zentui' })), s);
  assert.ok(s.includes(t('ru', 'ext.store.used-by', { v: 'admin, dev-supo' })), s);
});

// Пакет остался в реестре хранилища, когда объявления всех окружений удалены
// (окружение в корзине или снята отметка) — вкладка обязана это показать.
test('осиротевший пакет: ⚠ у счётчика «0 окр.», текст и подсказка в инфо-панели', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui'])];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-zentui'), pkg('pi-orphan-ext')],
    storeOrphans: ['npm:pi-orphan-ext'],
    selected: 1,
  };
  const s = render({ state, envs, width: 90, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.usage', { n: 0 })), s);
  assert.ok(s.includes(t('ru', 'ext.store.usage', { n: 1 })), s);
  assert.ok(s.includes(t('ru', 'ext.store.orphan')), s);
  assert.ok(s.includes(t('ru', 'ext.store.hint.remove')), s);
  assert.ok(s.includes(t('ru', 'ext.store.orphans', { n: 1 })), s);
});

test('не осиротевший пакет: обычная подсказка удаления, пометки «0 окр.» нет', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui'])];
  const state: AppState = { ...st, storePackages: [pkg('pi-zentui')] };
  const s = render({ state, envs, width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'hint.delete')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.hint.remove')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.orphan')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.orphans', { n: 1 })), s);
});

test('осиротевшие пакеты: сводка есть и когда выбран пакет, и когда выбрана кнопка', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui'])];
  // 2 — «Обновить все», 3 — «Установить», 4 — строка чистки: сводка обязана оставаться и
  // на кнопке, иначе выбранная строка прятала бы объяснение, зачем она появилась.
  for (const selected of [0, 1, 2, 3, 4]) {
    const state: AppState = {
      ...st,
      storePackages: [pkg('pi-zentui'), pkg('pi-orphan-ext')],
      storeOrphans: ['npm:pi-orphan-ext'],
      selected,
    };
    const s = render({ state, envs, width: 90, height: 20, ...base });
    assert.ok(s.includes(t('ru', 'ext.store.orphans', { n: 1 })), `selected=${selected}`);
  }
});

// Строка пакета с ⚠ остаётся ровно leftWidth: построчный дифф живёт на фиксированной ширине.
test('кадр с осиротевшим пакетом: ровно height строк фиксированной ширины', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui'])];
  const state: AppState = { ...st, storePackages: [pkg('pi-zentui'), pkg('pi-orphan-ext')], selected: 1 };
  for (const width of [40, 62, 90]) {
    const s = render({ state, envs, width, height: 20, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 20, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('подтверждение удаления осиротевшего пакета: не используется, список окружений не врал бы', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui'])];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-orphan-ext')],
    ext: freshExt({ view: 'confirm-remove', removing: 'npm:pi-orphan-ext' }),
  };
  const s = render({ state, envs, width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.delete-ext', { name: 'npm:pi-orphan-ext' })), s);
  assert.ok(s.includes(t('ru', 'ext.store.orphan-unused')), s);
  // «Перестанут использовать: …» при пустом списке окружений было бы пустой строкой-обманкой
  const usedBy = t('ru', 'ext.store.used-by', { v: 'dev-supo' });
  assert.ok(!s.includes(usedBy.slice(0, usedBy.indexOf(':') + 1)), s);
});

// Действие «разрешить конфликт одним действием»: без подсказки в инфо-панели о нём
// нельзя догадаться, а на пакете без конфликта она была бы обманкой.
test('конфликт источников: подсказка «S — выбрать источник-победитель» только у конфликта', () => {
  const conf = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6'])];
  const withConflict = render({
    state: { ...st, storePackages: [pkg('pi-open-tui')] }, envs: conf, width: 90, height: 20, ...base,
  });
  assert.ok(withConflict.includes(t('ru', 'ext.conflict.hint')), withConflict);
  const clean = render({
    state: { ...st, storePackages: [pkg('pi-open-tui')] },
    envs: [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui'])],
    width: 90, height: 20, ...base,
  });
  assert.ok(!clean.includes(t('ru', 'ext.conflict.hint')), clean);
  // пакет другого издателя с тем же последним именем — другой пакет: подсказки нет
  const other = render({
    state: { ...st, storePackages: [pkg('pi-open-tui')] },
    envs: [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:@wangjq4214/pi-open-tui'])],
    width: 90, height: 20, ...base,
  });
  assert.ok(!other.includes(t('ru', 'ext.conflict.hint')), other);
});

// 4 объявления — 2 источника: суб-экран выбирает источник, а не строку на окружение.
test('суб-экран выбора победителя: уникальные источники и окружения в инфо-панели', () => {
  const envs = [
    env('dev-java', ['npm:pi-open-tui']), env('dev-supo', ['npm:pi-open-tui']),
    env('search', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6']),
  ];
  const state: AppState = { ...st, ext: freshExt({ view: 'resolve', conflictName: 'npm:pi-open-tui' }) };
  // ширина 110: список источников длинный, и «Этот источник объявили: …» не должен обрезаться
  const s = render({ state, envs, width: 110, height: 20, ...base });
  // заголовок суб-экрана обрезается шириной колонки — проверяем идентичность в кавычках
  assert.ok(s.includes('«npm:pi-open-tui»'), s);
  // варианта два — уникальных источника, а не четыре объявления: закреплённый в кадре один раз
  assert.equal((s.match(/npm:pi-open-tui@0\.4\.6/g) ?? []).length, 1, s);
  assert.ok(s.includes(t('ru', 'ext.conflict.envs', { v: 'dev-java, dev-supo, search' })), s);
  // окружения другого варианта видны только когда курсор на нём (тест ниже)
  assert.ok(!s.includes(t('ru', 'ext.conflict.envs', { v: 'dev-vtb' })), s);
  assert.ok(s.includes(t('ru', 'ext.conflict.apply')), s);
  assert.ok(s.includes(t('ru', 'hint.confirm')), s);
});

test('суб-экран выбора победителя: курсор переводится по вариантам', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6'])];
  for (const cursor of [0, 1]) {
    const state: AppState = { ...st, ext: freshExt({ view: 'resolve', conflictName: 'npm:pi-open-tui', cursor }) };
    const s = render({ state, envs, width: 90, height: 20, ...base });
    assert.ok(s.includes('> ' + ['npm:pi-open-tui', 'npm:pi-open-tui@0.4.6'][cursor]), `cursor=${cursor}: ${s}`);
  }
});

// Разрушительная часть операции — что уедет из общего хранилища: без этих строк выбор
// победителя выглядел бы безобидным («пакет только переименовывается»).
// Отбор — по идентичности, как в `doResolveConflict`: реестр стоит на проигравшем.
test('суб-экран выбора победителя: источник в реестре, что уйдёт из хранилища и что установится', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6'])];
  const state: AppState = {
    ...st,
    storeRegistry: ['npm:pi-open-tui@0.4.6'],
    ext: freshExt({ view: 'resolve', conflictName: 'npm:pi-open-tui', cursor: 0 }),
  };
  const s = render({ state, envs, width: 110, height: 22, ...base });
  assert.ok(s.includes(t('ru', 'ext.conflict.in-store', { v: 'npm:pi-open-tui@0.4.6' })), s);
  assert.ok(s.includes(t('ru', 'ext.conflict.will-remove', { v: 'npm:pi-open-tui@0.4.6' })), s);
  assert.ok(s.includes(t('ru', 'ext.conflict.will-install', { v: 'npm:pi-open-tui' })), s);
  // До подтверждения строки применения нет, есть подсказка, что Enter спросит
  assert.ok(s.includes(t('ru', 'ext.conflict.enter')), s);
  assert.ok(!s.includes(t('ru', 'ext.conflict.confirm', { v: 'npm:pi-open-tui' })), s);
});

test('суб-экран выбора победителя: подтверждение — после Enter, и называет выбранный источник', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6'])];
  const state: AppState = {
    ...st,
    storeRegistry: ['npm:pi-open-tui@0.4.6'],
    ext: freshExt({ view: 'resolve', conflictName: 'npm:pi-open-tui', cursor: 1, confirm: true }),
  };
  const s = render({ state, envs, width: 110, height: 22, ...base });
  assert.ok(s.includes(t('ru', 'ext.conflict.confirm', { v: 'npm:pi-open-tui@0.4.6' })), s);
  // победитель уже в реестре — снимать нечего, строки об удалении нет
  assert.ok(!s.includes(t('ru', 'ext.conflict.will-remove', { v: 'npm:pi-open-tui@0.4.6' })), s);
});

test('суб-экран выбора победителя: пакета в реестре нет — removal не обещается, установка показана', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6'])];
  const state: AppState = {
    ...st,
    storeRegistry: [],
    ext: freshExt({ view: 'resolve', conflictName: 'npm:pi-open-tui', cursor: 0 }),
  };
  const s = render({ state, envs, width: 110, height: 22, ...base });
  assert.ok(s.includes(t('ru', 'ext.conflict.no-store')), s);
  assert.ok(!s.includes(t('ru', 'ext.conflict.will-remove', { v: '' })), s);
  assert.ok(s.includes(t('ru', 'ext.conflict.will-install', { v: 'npm:pi-open-tui' })), s);
});

// Маркер о разных пакетах — страховка на случай, если группировка конфликта съедет с
// идентичности (`pkgIdentity`) на короткое имя. На корректной группировке его нет.
test('группа конфликта одного пакета не помечена «это разные пакеты»', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6'])];
  const state: AppState = { ...st, ext: freshExt({ view: 'resolve', conflictName: 'npm:pi-open-tui' }) };
  const s = render({ state, envs, width: 110, height: 22, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.conflict', { name: 'npm:pi-open-tui' })), s);
  assert.ok(!s.includes(t('ru', 'ext.conflict.foreign', { v: 'npm:pi-open-tui' })), s);
});

test('экран приведения хранилища: текст операции и подсказка отмены', () => {
  const state: AppState = { ...st, ext: freshExt({ view: 'resolving', conflictName: 'npm:pi-open-tui', resolving: 'npm:pi-open-tui' }) };
  const s = render({ state, envs: [env('dev-supo', ['npm:pi-open-tui'])], width: 90, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.resolving', { name: 'npm:pi-open-tui' })), s);
  assert.ok(s.includes(t('ru', 'hint.kill')), s);
});

test('кадр суб-экрана выбора источника: ровно height строк фиксированной ширины', () => {
  const envs = [
    env('dev-java', ['npm:pi-open-tui']), env('dev-supo', ['npm:pi-open-tui']),
    env('search', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-open-tui@0.4.6']),
  ];
  for (const view of ['resolve', 'resolving'] as const) {
    for (const confirm of [false, true]) {
    for (const width of [40, 62, 90]) {
      const state: AppState = {
        ...st,
        storeRegistry: ['npm:pi-open-tui'],
        ext: freshExt({ view, confirm, conflictName: 'npm:pi-open-tui', resolving: 'npm:pi-open-tui@0.4.6', cursor: 1 }),
      };
      const s = render({ state, envs, width, height: 20, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 20, `${view} confirm=${confirm} width=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный ${view} w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный ${view} w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `ширина ${view} w=${width}: ${JSON.stringify(line)}`);
      }
    }
    }
  }
});

// Разрыв реестра (объявлен окружениями, не установлен в <store>) помечен в списке и
// объяснён в инфо-панели: иначе остаток отменённого шага в хранилище был бы невидим.
test('разрыв реестра: метка в списке, инфо-панель и подсказка S', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui'])];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-open-tui')],
    storeGaps: [{ identity: 'npm:pi-open-tui', declared: 'npm:pi-open-tui', registered: ['npm:pi-open-tui@0.4.6'] }],
  };
  const s = render({ state, envs, width: 110, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.gap.row')), s);
  // Метка в самой строке — своя, не общая с конфликтом источников
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.gap.row.short')), s);
  assert.ok(s.includes(t('ru', 'ext.gap.declared', { v: 'npm:pi-open-tui' })), s);
  assert.ok(s.includes(t('ru', 'ext.gap.registered', { v: 'npm:pi-open-tui@0.4.6' })), s);
  assert.ok(s.includes(t('ru', 'ext.store.hint.gap')), s);
  assert.ok(s.includes(t('ru', 'ext.store.gaps', { n: 1 })), s);
});

// Два разных ⚠ в одном кадре: строка обязана сама говорить, какой экран откроет `S`
// (выбор победителя или приведение реестра) — на узком терминале инфо-панель видна не всегда.
// Ветка «обе метки»: состояния независимы (конфликт считает объявления ВСЕХ окружений,
// разрыв — только связанных с хранилищем), поэтому одна идентичность может попасть в оба
// снимка, и на одной строке печатаются обе метки. Строка с двумя метками длинная (59 клеток)
// и на узкой ширине обрезается — обе метки проверяются в кадре, где строка влезает.
test('кадр: конфликт и «не в хранилище» различимы в строках списка', () => {
  const envs = [
    env('dev-supo', ['npm:pi-conf', 'npm:pi-gap', 'npm:pi-ok', 'npm:pi-both']),
    env('dev-vtb', ['npm:pi-conf@0.4.6', 'npm:pi-both@0.4.6']),
  ];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-conf'), pkg('pi-gap'), pkg('pi-ok'), pkg('pi-both')],
    storeGaps: [
      { identity: 'npm:pi-gap', declared: 'npm:pi-gap', registered: ['npm:pi-gap@0.4.6'] },
      { identity: 'npm:pi-both', declared: 'npm:pi-both', registered: ['npm:pi-both@0.4.6'] },
    ],
    // Курсор на чистой строке: инфо-панель всех строк кадра чистая, негативы строк
    // проверяют левую колонку целиком
    selected: 2,
  };
  const s = render({ state, envs, width: 110, height: 20, ...base });
  const rowWith = (name: string): string => s.split('\n').find((l) => l.includes(name)) ?? '';
  const confRow = rowWith('pi-conf');
  assert.ok(confRow.includes('⚠ ' + t('ru', 'ext.store.conflict.row')), confRow);
  assert.ok(!confRow.includes(t('ru', 'ext.store.gap.row.short')), confRow);
  const gapRow = rowWith('pi-gap');
  assert.ok(gapRow.includes('⚠ ' + t('ru', 'ext.store.gap.row.short')), gapRow);
  assert.ok(!gapRow.includes(t('ru', 'ext.store.conflict.row')), gapRow);
  const okRow = rowWith('pi-ok');
  assert.ok(!okRow.includes('⚠'), okRow);
  // Обе метки на одной строке: pi-both объявлен двумя источниками (конфликт) и есть в
  // снимке разрывов. Широкий кадр: при w=110 (leftWidth 54) вторая метка обрезается,
  // при w=130 (leftWidth 64) строка влезает целиком. Мутация «одна метка с приоритетом»
  // (conflicts ? A : gap ? B) обязана падать на этом блоке — иначе ветка не закреплена.
  const sWide = render({ state, envs, width: 130, height: 20, ...base });
  const bothRow = sWide.split('\n').find((l) => l.includes('pi-both')) ?? '';
  assert.ok(bothRow.includes('⚠ ' + t('ru', 'ext.store.conflict.row')), bothRow);
  assert.ok(bothRow.includes('⚠ ' + t('ru', 'ext.store.gap.row.short')), bothRow);
});

// Строки с метками остаются ровно leftWidth: построчный дифф живёт на фиксированной ширине
// (длинная метка обрезается padRight — инвариант кадра держится).
test('кадр с конфликтом и разрывом: ровно height строк фиксированной ширины', () => {
  const envs = [env('dev-supo', ['npm:pi-conf']), env('dev-vtb', ['npm:pi-conf@0.4.6'])];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-conf'), pkg('pi-gap')],
    storeGaps: [{ identity: 'npm:pi-gap', declared: 'npm:pi-gap', registered: [] }],
  };
  for (const width of [40, 62, 90, 110]) {
    const s = render({ state, envs, width, height: 20, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 20, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('подсказка приведения только при разрыве реестра', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui'])];
  const clean = render({ state: { ...st, storePackages: [pkg('pi-open-tui')] }, envs, width: 110, height: 20, ...base });
  assert.ok(!clean.includes(t('ru', 'ext.store.hint.gap')), clean);
});

test('суб-экран приведения реестра: разрывы, что в реестре и что применится', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui']), env('dev-vtb', ['npm:pi-zentui'])];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-open-tui'), pkg('pi-zentui')],
    ext: freshExt({ view: 'gap', cursor: 0 }),
    storeGaps: [
      { identity: 'npm:pi-open-tui', declared: 'npm:pi-open-tui', registered: ['npm:pi-open-tui@0.4.6'] },
      { identity: 'npm:pi-zentui', declared: 'npm:pi-zentui', registered: [] },
    ],
  };
  const s = render({ state, envs, width: 110, height: 22, ...base });
  assert.ok(s.includes(t('ru', 'ext.gap.title', { n: 2 })), s);
  assert.ok(s.includes(t('ru', 'ext.gap.registered', { v: 'npm:pi-open-tui@0.4.6' })), s);
  assert.ok(s.includes(t('ru', 'ext.gap.envs', { v: 'dev-supo' })), s);
  assert.ok(s.includes(t('ru', 'ext.gap.apply')), s);
  // Приведение реестра тоже снимает объявление с общего хранилища — оно названо
  assert.ok(s.includes(t('ru', 'ext.conflict.will-remove', { v: 'npm:pi-open-tui@0.4.6' })), s);
  const lines = s.split('\n');
  assert.equal(lines.length, 22, s);
  for (const line of lines) {
    assert.equal(lastCol(line, () => 1, 110), 110, JSON.stringify(line));
    assert.equal(lastCol(line, wide, 110), 110, JSON.stringify(line));
    assert.equal(visibleWidth(line) <= 110, true, JSON.stringify(line));
  }
});

// Приведение реестра тоже разрушительно (`pi remove` проигравшего), поэтому и на нём
// подтверждение появляется только по Enter и называет применяемое объявление.
test('суб-экран приведения реестра: подтверждение — после Enter, до него строки применения нет', () => {
  const envs = [env('dev-supo', ['npm:pi-open-tui'])];
  const state: AppState = {
    ...st,
    storeRegistry: ['npm:pi-open-tui@0.4.6'],
    ext: freshExt({ view: 'gap', cursor: 0, confirm: true }),
    storeGaps: [{ identity: 'npm:pi-open-tui', declared: 'npm:pi-open-tui', registered: ['npm:pi-open-tui@0.4.6'] }],
  };
  const s = render({ state, envs, width: 110, height: 22, ...base });
  assert.ok(s.includes(t('ru', 'ext.conflict.confirm', { v: 'npm:pi-open-tui' })), s);
  const plain = { ...state, ext: freshExt({ view: 'gap', cursor: 0 }) };
  const c = render({ state: plain, envs, width: 110, height: 22, ...base });
  assert.ok(!c.includes(t('ru', 'ext.conflict.confirm', { v: 'npm:pi-open-tui' })), c);
  // кадр с подтверждением обязан оставаться ровно height строк фиксированной ширины
  for (const width of [40, 62, 110]) {
    const lines = render({ state, envs, width, height: 22, ...base }).split('\n');
    assert.equal(lines.length, 22, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

// ─── перенос длинных строк инфо-панели вместо усечения ──────────────

// Правая колонка усекает длинную строку по ширине (`padRight` в `render`): подсказка
// `ext.gap.apply` (51 клетка) не влезает в 48 клеток терминала 100 колонок, и строка
// теряет смысл там, где описано разрушительное действие; так же режутся длинные
// git:-источники в «В хранилище сейчас / Уйдёт из хранилища». Строки инфо-панели
// суб-экранов resolve/gap переносятся по ширине колонки (`pushInfoLine`), а не режутся.
const GIT_LONG = 'git:github.com/devmaksi/pi-env-showcase-extensions';
const GIT_REF = GIT_LONG + '@v2.0.0';

// Все куски перенесённой строки видны в правой колонке и ни одна строка не шире её:
// усечение потеряло бы хвост (куски не совпали бы с нарисованными строками).
function assertInfoLinesWrapped(state: AppState, envs: Environment[], width: number, texts: string[]): void {
  const ctx = sectionCtx(state, width, 24, envs);
  const sec = renderExtTab(state.ext, ctx);
  for (const text of texts) {
    for (const piece of wrapVisible(text, ctx.L.rightWidth)) {
      assert.ok(sec.right.includes(piece), `w=${width}: кусок «${piece}» строки «${text}» не найден в правой колонке`);
    }
  }
  assert.ok(
    sec.right.every((l) => visibleWidth(l) <= ctx.L.rightWidth),
    `w=${width}: строка инфо-панели шире правой колонки (${ctx.L.rightWidth})`,
  );
}

test('инфо-панель приведения: длинная подсказка и git-объявление переносятся, а не обрезаются', () => {
  const envs = [env('dev-supo', [GIT_LONG])];
  const state: AppState = {
    ...st,
    ext: freshExt({ view: 'gap', cursor: 0 }),
    storeGaps: [{ identity: GIT_LONG, declared: GIT_LONG, registered: [] }],
  };
  for (const width of [100, 72]) {
    assertInfoLinesWrapped(state, envs, width, [
      t('ru', 'ext.gap.apply'),
      t('ru', 'ext.gap.declared', { v: GIT_LONG }),
      t('ru', 'ext.conflict.will-install', { v: GIT_LONG }),
    ]);
  }
});

test('инфо-панель выбора победителя: длинные источники переносятся, а не обрезаются', () => {
  // Курсор 0 — первый источник по сортировке `conflictSources` (GIT_LONG < GIT_REF):
  // в реестре стоит проигравший GIT_REF, поэтому «уйдёт» и «установится» — оба длинные.
  const envs = [env('dev-supo', [GIT_LONG]), env('dev-vtb', [GIT_REF])];
  const state: AppState = {
    ...st,
    storeRegistry: [GIT_REF],
    ext: freshExt({ view: 'resolve', conflictName: GIT_LONG, cursor: 0 }),
  };
  for (const width of [100, 72]) {
    assertInfoLinesWrapped(state, envs, width, [
      GIT_LONG,
      t('ru', 'ext.conflict.in-store', { v: GIT_REF }),
      t('ru', 'ext.conflict.will-remove', { v: GIT_REF }),
      t('ru', 'ext.conflict.will-install', { v: GIT_LONG }),
    ]);
  }
});

// Перенос не должен ломать кадр: ровно height строк фиксированной видимой ширины,
// и хвост подсказки (последнее слово, целиком на одной строке переноса) виден в кадре —
// усечение резало бы его на середине слова.
test('кадр суб-экранов resolve/gap на ширинах 100 и 72: перенос не ломает рамку', () => {
  const gapEnvs = [env('dev-supo', [GIT_LONG])];
  const gapState: AppState = {
    ...st,
    ext: freshExt({ view: 'gap', cursor: 0 }),
    storeGaps: [{ identity: GIT_LONG, declared: GIT_LONG, registered: [] }],
  };
  const resolveEnvs = [env('dev-supo', [GIT_LONG]), env('dev-vtb', [GIT_REF])];
  const resolveState: AppState = {
    ...st,
    storeRegistry: [GIT_REF],
    ext: freshExt({ view: 'resolve', conflictName: GIT_LONG, cursor: 0 }),
  };
  for (const [state, envs, hintTail] of [
    [gapState, gapEnvs, 'объявленного'],
    [resolveState, resolveEnvs, 'установлено'],
  ] as const) {
    for (const width of [100, 72]) {
      const s = render({ state, envs, width, height: 24, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 24, `w=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
      }
      assert.ok(s.includes(hintTail), `w=${width}: хвост строки «${hintTail}» обрезан`);
    }
  }
});

// Одноколоночная раскладка (ширина < 62): правая колонка не рисуется, renderExtTab
// дописывает строки инфо-панели в левую, где padRight режет их по внутренней ширине кадра.
// Если ветка отдаёт строку как есть (прежний откат при rightWidth <= 0), длинная подсказка
// (ext.gap.apply — 51 клетка) и git-источники теряют хвост: перенос обязан идти по ctx.inner.
// Проверка — по кускам wrapVisible по ctx.inner: под мутацией «как есть» целая строка
// не совпадает ни с одним куском переноса, и хвост теряется.
function assertInfoLinesWrappedNarrow(state: AppState, envs: Environment[], width: number, texts: string[]): void {
  const ctx = sectionCtx(state, width, 24, envs);
  assert.equal(ctx.twoCol, false, `w=${width}: раскладка не одноколоночная`);
  const sec = renderExtTab(state.ext, ctx);
  for (const text of texts) {
    for (const piece of wrapVisible(text, ctx.inner)) {
      assert.ok(sec.left.includes(piece), `w=${width}: кусок «${piece}» строки «${text}» не найден в левой колонке`);
    }
  }
}

test('одноколоночная раскладка: инфо-панель resolve/gap переносится по ctx.inner, а не обрезается', () => {
  const gapEnvs = [env('dev-supo', [GIT_LONG])];
  const gapState: AppState = {
    ...st,
    ext: freshExt({ view: 'gap', cursor: 0 }),
    storeGaps: [{ identity: GIT_LONG, declared: GIT_LONG, registered: [] }],
  };
  const resolveEnvs = [env('dev-supo', [GIT_LONG]), env('dev-vtb', [GIT_REF])];
  const resolveState: AppState = {
    ...st,
    storeRegistry: [GIT_REF],
    ext: freshExt({ view: 'resolve', conflictName: GIT_LONG, cursor: 0 }),
  };
  for (const width of [50, 40]) {
    assertInfoLinesWrappedNarrow(gapState, gapEnvs, width, [
      t('ru', 'ext.gap.apply'),
      t('ru', 'ext.gap.declared', { v: GIT_LONG }),
      t('ru', 'ext.conflict.will-install', { v: GIT_LONG }),
    ]);
    assertInfoLinesWrappedNarrow(resolveState, resolveEnvs, width, [
      GIT_LONG,
      t('ru', 'ext.conflict.in-store', { v: GIT_REF }),
      t('ru', 'ext.conflict.will-remove', { v: GIT_REF }),
      t('ru', 'ext.conflict.will-install', { v: GIT_LONG }),
    ]);
  }
});

// Кадр одноколоночной раскладки: ровно height строк фиксированной видимой ширины, и
// ВСЕ куски перенесённых строк видны в кадре — прежний откат «как есть» резал бы их
// по внутренней ширине (padRight), и хвост подсказки/источника терялся бы.
test('кадр resolve/gap в одноколоночной раскладке: перенос не ломает рамку, куски строк видны', () => {
  const gapEnvs = [env('dev-supo', [GIT_LONG])];
  const gapState: AppState = {
    ...st,
    ext: freshExt({ view: 'gap', cursor: 0 }),
    storeGaps: [{ identity: GIT_LONG, declared: GIT_LONG, registered: [] }],
  };
  const resolveEnvs = [env('dev-supo', [GIT_LONG]), env('dev-vtb', [GIT_REF])];
  const resolveState: AppState = {
    ...st,
    storeRegistry: [GIT_REF],
    ext: freshExt({ view: 'resolve', conflictName: GIT_LONG, cursor: 0 }),
  };
  for (const [state, envs, texts] of [
    [gapState, gapEnvs, [
      t('ru', 'ext.gap.apply'),
      t('ru', 'ext.gap.declared', { v: GIT_LONG }),
      t('ru', 'ext.conflict.will-install', { v: GIT_LONG }),
    ]],
    [resolveState, resolveEnvs, [
      GIT_LONG,
      t('ru', 'ext.conflict.in-store', { v: GIT_REF }),
      t('ru', 'ext.conflict.will-remove', { v: GIT_REF }),
      t('ru', 'ext.conflict.will-install', { v: GIT_LONG }),
    ]],
  ] as const) {
    for (const width of [50, 40]) {
      const inner = width - 2;
      const s = render({ state, envs, width, height: 24, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 24, `w=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
      }
      for (const text of texts) {
        for (const piece of wrapVisible(text, inner)) {
          assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» строки «${text}» не виден в кадре`);
        }
      }
    }
  }
});

// ─── перенос длинных строк инфо-панелей вне resolve/gap ─────────────

// Тот же класс, что и у суб-экранов resolve/gap: `pkgInfoLines`/`mcpInfoLines` печатали
// длинные значения (git:-источник, команда/аргументы сервера) без переноса, и `padRight`
// резал их и в правой колонке (двухколоночная), и в левой (одноколоночная, строки
// инфо-панели дописываются в левую): хвост терялся там, где описано действие.

// Все куски перенесённой строки видны и ни одна строка не шире панели: в двухколоночной
// раскладке — правая колонка, в одноколоночной — левая (перенос идёт по ctx.inner).
function assertInfoPanelWrapped(
  state: AppState,
  envs: Environment[],
  width: number,
  renderTab: (s: AppState, c: ReturnType<typeof sectionCtx>) => { left: string[]; right: string[] },
  texts: string[],
): void {
  const ctx = sectionCtx(state, width, 24, envs);
  const sec = renderTab(state, ctx);
  const width2 = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
  const side = ctx.twoCol ? sec.right : sec.left;
  for (const text of texts) {
    for (const piece of wrapVisible(text, width2)) {
      assert.ok(side.includes(piece), `w=${width}: кусок «${piece}» строки «${text}» не найден на панели`);
    }
  }
  const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
  const list = ctx.twoCol ? sec.right : sec.left;
  assert.ok(
    list.every((l) => visibleWidth(l) <= limit),
    `w=${width}: строка инфо-панели шире ${limit} клеток`,
  );
}

test('вкладка «Расширения»: длинный git-источник пакета переносится, а не обрезается', () => {
  const longSrc = 'git:github.com/devmaksi/pi-env-showcase-extensions-with-a-very-long-name';
  const p: PkgItem = {
    source: longSrc, name: 'showcase-ext',
    path: '/store/git/github.com/devmaksi/pi-env-showcase-extensions-with-a-very-long-name',
    version: null, description: null, extensions: [], skills: [],
  };
  const envsGit = [env('dev-supo', [longSrc])];
  const state: AppState = { ...st, storePackages: [p], selected: 0 };
  const srcLine = t('ru', 'pkg.source', { v: longSrc });
  for (const width of [100, 72, 50, 40]) {
    assertInfoPanelWrapped(state, envsGit, width, (s, c) => renderExtTab(s.ext, c), [srcLine]);
  }
});

test('вкладка «Расширения»: «нет файлов» — длинный источник переносится (обе раскладки)', () => {
  const longSrc = 'git:github.com/devmaksi/pi-env-showcase-extensions-with-a-very-long-name';
  const p: PkgItem = {
    source: longSrc, name: 'showcase-ext',
    path: '/store/git/x', version: null, description: null, extensions: [], skills: [], missing: true,
  };
  const envsGit = [env('dev-supo', [longSrc])];
  const state: AppState = { ...st, storePackages: [p], selected: 0 };
  const srcLine = t('ru', 'pkg.source', { v: longSrc });
  for (const width of [100, 50]) {
    assertInfoPanelWrapped(state, envsGit, width, (s, c) => renderExtTab(s.ext, c), [srcLine]);
  }
});

// Ширина панели кадра: правая колонка в двухколоночной раскладке, внутренняя ширина
// кадра в одноколоночной (та же формула, что у computeLayout/pushInfoLine).
function panelWidth(width: number): number {
  const inner = width - 2;
  return width >= 62 ? inner - Math.floor(inner / 2) - 1 : inner;
}

// Кадр: ровно height строк фиксированной видимой ширины, и ВСЕ куски перенесённых строк
// видны в кадре — под мутацией «без переноса» хвост терялся бы за границей колонки.
test('кадр вкладки «Расширения» с длинным git-источником: куски видны, рамка цела', () => {
  const longSrc = 'git:github.com/devmaksi/pi-env-showcase-extensions-with-a-very-long-name';
  const p: PkgItem = {
    source: longSrc, name: 'showcase-ext',
    path: '/store/git/x', version: null, description: null, extensions: [], skills: [],
  };
  const envsGit = [env('dev-supo', [longSrc])];
  const state: AppState = { ...st, storePackages: [p], selected: 0 };
  const srcLine = t('ru', 'pkg.source', { v: longSrc });
  for (const width of [100, 72, 50, 40]) {
    const s = render({ state, envs: envsGit, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
    for (const piece of wrapVisible(srcLine, panelWidth(width))) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не виден в кадре`);
    }
  }
});

test('вкладка «Расширения»: длинное scoped-имя пакета переносится, а не обрезается', () => {
  // Имя пакета в первой строке pkgInfoLines печаталось сырым push: длинное scoped-имя
  // резалось padRight на границе панели — терялся хвост идентификатора.
  const longName = '@devmaksi/very-long-package-name-for-wrap-check-the-tail';
  const p: PkgItem = {
    source: 'npm:' + longName, name: longName,
    path: '/store/npm/node_modules/' + longName, version: null, description: null, extensions: [], skills: [],
  };
  const envsLong = [env('dev-supo', ['npm:' + longName])];
  const state: AppState = { ...st, storePackages: [p], selected: 0 };
  for (const width of [90, 72, 50, 40]) {
    assertInfoPanelWrapped(state, envsLong, width, (s, c) => renderExtTab(s.ext, c), [longName]);
  }
});

test('кадр вкладки «Расширения» с длинным именем пакета: куски видны, рамка цела', () => {
  const longName = '@devmaksi/very-long-package-name-for-wrap-check-the-tail';
  const p: PkgItem = {
    source: 'npm:' + longName, name: longName,
    path: '/store/npm/node_modules/x', version: null, description: null, extensions: [], skills: [],
  };
  const envsLong = [env('dev-supo', ['npm:' + longName])];
  const state: AppState = { ...st, storePackages: [p], selected: 0 };
  for (const width of [90, 72, 50, 40]) {
    const s = render({ state, envs: envsLong, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    for (const piece of wrapVisible(longName, panelWidth(width))) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не виден в кадре`);
    }
  }
});

// ─── перенос объявлений конфликта/разрыва и путей в инфо-панели extList ───

// Объявления конфликта ('  ' + env + ': ' + source), строки разрыва реестра
// (ext.gap.declared/registered) и пути «нет файлов»/«каталог не читается» печатались
// сырыми: padRight резал длинный git-источник или путь по ширине панели, и терялся
// хвост — само перечисляемое значение. Строка переносится по ширине панели минус
// отступ в два пробела, и каждый кусок получает отступ (висячий отступ).

// Пакет с git-источником: ключ конфликта/разрыва — идентичность (путь без ref).
const gitPkg = (source: string): PkgItem => ({
  source, name: 'pi-env-showcase-extensions', path: 'git/github.com/devmaksi/pi-env-showcase-extensions',
  version: null, description: null, extensions: [], skills: [],
});

// Куски перенесённой строки видны с отступом, и отступленная строка не шире панели.
// Ассерт по ширине — только по отступленным строкам: жирные заголовки и подсказки
// панели вне рамок этой карточки.
function assertIndentedPanelWrapped(state: AppState, envs: Environment[], width: number, texts: string[]): void {
  const ctx = sectionCtx(state, width, 24, envs);
  const sec = renderExtTab(state.ext, ctx);
  const panel = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
  const side = ctx.twoCol ? sec.right : sec.left;
  for (const text of texts) {
    for (const piece of wrapVisible(text, panel - 2)) {
      assert.ok(side.includes('  ' + piece), `w=${width}: кусок «${piece}» строки «${text}» не найден на панели`);
    }
  }
  assert.ok(
    side.filter((l) => l.startsWith('  ')).every((l) => visibleWidth(l) <= panel),
    `w=${width}: отступленная строка шире панели (${panel})`,
  );
}

test('extList: объявления конфликта с длинным git-источником переносятся, а не обрезаются', () => {
  const envs = [env('dev-supo', [GIT_LONG]), env('dev-vtb', [GIT_REF])];
  const state: AppState = { ...st, storePackages: [gitPkg(GIT_LONG)] };
  const texts = ['dev-supo: ' + GIT_LONG, 'dev-vtb: ' + GIT_REF];
  for (const width of [100, 72, 50, 40]) assertIndentedPanelWrapped(state, envs, width, texts);
});

test('extList: строки разрыва реестра с длинным git-источником переносятся, а не обрезаются', () => {
  const envs = [env('dev-supo', [GIT_LONG])];
  const state: AppState = {
    ...st,
    storePackages: [gitPkg(GIT_LONG)],
    storeGaps: [{ identity: GIT_LONG, declared: GIT_LONG, registered: [GIT_REF] }],
  };
  const texts = [
    t('ru', 'ext.gap.declared', { v: GIT_LONG }),
    t('ru', 'ext.gap.registered', { v: GIT_REF }),
  ];
  for (const width of [100, 72, 50, 40]) assertIndentedPanelWrapped(state, envs, width, texts);
});

test('extList: длинный путь «нет файлов» и «каталог не читается» переносятся, а не обрезаются', () => {
  const longPath = 'npm/node_modules/@some-scope/pi-very-long-package-name-for-path-test';
  const basePkg: PkgItem = {
    source: 'npm:' + longPath.slice('npm/node_modules/'.length), name: 'pi-very-long-package-name-for-path-test',
    path: longPath, version: null, description: null, extensions: [], skills: [],
  };
  const envs = [env('dev-supo', [])];
  const cases: Array<[PkgItem, string]> = [
    [{ ...basePkg, missing: true }, t('ru', 'ext.store.nofiles.path', { v: longPath })],
    [{ ...basePkg, unreadable: true }, t('ru', 'ext.store.unreadable.path', { v: longPath })],
  ];
  for (const [p, text] of cases) {
    const state: AppState = { ...st, storePackages: [p] };
    for (const width of [100, 72, 50, 40]) assertIndentedPanelWrapped(state, envs, width, [text]);
  }
});

// Кадр: ровно height строк фиксированной видимой ширины, и ХВОСТ каждой перенесённой
// строки (последний кусок) виден в колонке — под мутацией «сырая печать без переноса»
// хвост терялся бы за границей (padRight). Фикстуры подобраны так, что хвост — длинный
// уникальный фрагмент (≥ 14 клеток): короткий хвост («ons») прошёл бы вакуумно как
// подстрока имени пакета в списке. Хвост проверяется якорем у границы: «│  <хвост>» —
// кусок обязан стоять в начале колонки (строка переноса), а не где-то внутри другой
// строки; граница обязательна и ПОСЛЕ хвоста (пробел доборa или сама граница): хвост
// объявления — префикс хвоста объявления с ref (ref лишь добавляет «@v2» в конец), и
// без границы проверка хвоста совпала бы вакуумно со строкой sibling-переноса.
const GIT_FRAME_SRC = GIT_LONG + '-and-the-final-tail-words-0123456789';
const GIT_FRAME_REF = GIT_FRAME_SRC + '@v2';
const PATH_FRAME = 'npm/node_modules/@some-scope/pi-very-long-package-name-for-path-test-fragment-0123456789';

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('кадр extList: хвосты объявлений конфликта/разрыва и путей видны, рамка цела', () => {
  const confEnvs = [env('dev-supo', [GIT_FRAME_SRC]), env('dev-vtb', [GIT_FRAME_REF])];
  const confState: AppState = { ...st, storePackages: [gitPkg(GIT_FRAME_SRC)] };
  const gapEnvs = [env('dev-supo', [GIT_FRAME_SRC])];
  const gapState: AppState = {
    ...st,
    storePackages: [gitPkg(GIT_FRAME_SRC)],
    storeGaps: [{ identity: GIT_FRAME_SRC, declared: GIT_FRAME_SRC, registered: [GIT_FRAME_REF] }],
  };
  const pathState: AppState = {
    ...st,
    storePackages: [{
      source: 'npm:pi-gone', name: 'pi-gone',
      path: PATH_FRAME, version: null, description: null, extensions: [], skills: [], missing: true,
    }],
  };
  const unreadableState: AppState = {
    ...st,
    storePackages: [{
      source: 'npm:pi-gone', name: 'pi-gone',
      path: PATH_FRAME, version: null, description: null, extensions: [], skills: [], unreadable: true,
    }],
  };
  const cases: Array<[AppState, Environment[], string[]]> = [
    [confState, confEnvs, ['dev-supo: ' + GIT_FRAME_SRC, 'dev-vtb: ' + GIT_FRAME_REF]],
    [gapState, gapEnvs, [t('ru', 'ext.gap.declared', { v: GIT_FRAME_SRC }), t('ru', 'ext.gap.registered', { v: GIT_FRAME_REF })]],
    [pathState, [env('dev-supo', [])], [t('ru', 'ext.store.nofiles.path', { v: PATH_FRAME })]],
    [unreadableState, [env('dev-supo', [])], [t('ru', 'ext.store.unreadable.path', { v: PATH_FRAME })]],
  ];
  for (const [state, envs, texts] of cases) {
    for (const width of [100, 72, 50, 40]) {
      const s = render({ state, envs, width, height: 40, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 40, `w=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
      }
      for (const text of texts) {
        const pieces = wrapVisible(text, panelWidth(width) - 2);
        // фикстура обязана давать перенос: без второго куска проверка хвоста вакуумна
        assert.ok(pieces.length > 1, `w=${width}: строка «${text}» не переносится — фикстура сломана`);
        const tail = pieces[pieces.length - 1]!;
        // якорь у границы с обеих сторон: «│  <хвост>» + пробел добора или граница
        const tailRe = new RegExp('│  ' + escapeRe(tail) + '[ │]');
        assert.ok(tailRe.test(s), `w=${width}: хвост строки «${text}» («${tail}») обрезан`);
      }
    }
  }
});

// ─── объявление реестра без файлов пакета в <store>/npm ──────────────

// Такое объявление переживает сбой `pi install`, ручную чистку дерева и переезд PI_ENV_STORE.
// Без строки вкладки реестр мусореет невидимо: ни ⚠, ни X, ни переустановки.
const nofiles = (source: string, name: string): PkgItem => ({
  source, name, path: '/store/npm/node_modules/' + name,
  version: null, description: null, extensions: [], skills: [], missing: true,
});

test('объявление без файлов: ⚠ и подпись в строке, текст, путь и подсказки в инфо-панели', () => {
  const envs = [env('dev-supo', ['npm:pi-gone'])];
  const state: AppState = { ...st, storePackages: [nofiles('npm:pi-gone', 'pi-gone')] };
  const s = render({ state, envs, width: 120, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.nofiles.row')), s);
  // счётчик окружений остаётся: объявления окружений настоящие, нет только файлов
  assert.ok(s.includes(t('ru', 'ext.store.usage', { n: 1 })), s);
  assert.ok(s.includes(t('ru', 'ext.store.nofiles')), s);
  assert.ok(s.includes('/store/npm/node_modules/pi-gone'), s);
  assert.ok(s.includes(t('ru', 'ext.store.nofiles.hint')), s);
  assert.ok(s.includes(t('ru', 'ext.store.hint.remove')), s);
  assert.ok(s.includes(t('ru', 'ext.store.nofiles.summary', { n: 1 })), s);
});

// Обновлять нечего,latest не сравнить: обычного маркера и обычной подсказки Enter нет.
test('объявление без файлов: маркера обновления и подсказки «обновить пакет» нет', () => {
  const envs = [env('dev-supo', ['npm:pi-gone'])];
  const state: AppState = { ...st, storePackages: [nofiles('npm:pi-gone', 'pi-gone')] };
  const s = render({ state, envs, width: 120, height: 20, ...base });
  assert.ok(!s.includes(t('ru', 'ext.hint.enter')), s);
  assert.ok(!s.includes(t('ru', 'pkg.up-to-date')), s);
});

// У установленного пакета пометки быть не должно — иначе вкладка пугает на пустом месте.
test('установленный пакет: обычной подсказки хватает, пометки «нет файлов» нет', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui'])];
  const state: AppState = { ...st, storePackages: [pkg('pi-zentui')] };
  const s = render({ state, envs, width: 120, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.hint.enter')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.nofiles')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.nofiles.summary', { n: 1 })), s);
});

// Чистить хранилище нужно не только у выбранного пакета: сводка видна и на кнопках.
test('объявления без файлов: сводка есть и на пакете, и на строках кнопок', () => {
  const envs = [env('dev-supo', ['npm:pi-zentui', 'npm:pi-gone'])];
  const state: AppState = { ...st, storePackages: [pkg('pi-zentui'), nofiles('npm:pi-gone', 'pi-gone')] };
  // 0,1 — пакеты; 2 — «Обновить все»; 3 — «Установить»
  for (const selected of [0, 1, 2, 3]) {
    const s = render({ state: { ...state, selected }, envs, width: 90, height: 20, ...base });
    assert.ok(s.includes(t('ru', 'ext.store.nofiles.summary', { n: 1 })), `selected=${selected}`);
  }
});

// Строка с «⚠ нет файлов» обязана оставаться ровно leftWidth: построчный дифф на этом живёт.
test('кадр с объявлением без файлов: ровно height строк фиксированной ширины', () => {
  const envs = [env('dev-supo', ['npm:pi-gone'])];
  const state: AppState = { ...st, storePackages: [nofiles('npm:pi-gone', 'pi-gone'), pkg('pi-zentui')] };
  for (const width of [40, 62, 90]) {
    const s = render({ state, envs, width, height: 20, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 20, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

// Закреплённое объявление (`npm:x@1.2.3`): осиротевший пакет ищется по строке объявления,
// а не по идентичности, иначе подсказка «X — убрать из реестра» появлялась бы только у
// незакреплённых пакетов.
test('осиротевшее закреплённое объявление: пометка, подсказка X и подтверждение', () => {
  const pinned = {
    source: 'npm:pi-orphan@1.2.3', name: 'pi-orphan', path: 'npm/node_modules/pi-orphan',
    version: '1.2.3', description: null, extensions: [], skills: [],
  };
  const envs = [env('dev-supo', ['npm:pi-zentui'])];
  const state: AppState = {
    ...st,
    storePackages: [pkg('pi-zentui'), pinned],
    storeOrphans: ['npm:pi-orphan@1.2.3'],
    selected: 1,
  };
  const s = render({ state, envs, width: 110, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.usage', { n: 0 })), s);
  assert.ok(s.includes(t('ru', 'ext.store.orphan')), s);
  assert.ok(s.includes(t('ru', 'ext.store.hint.remove')), s);
  const conf = render({
    state: { ...state, ext: freshExt({ view: 'confirm-remove', removing: 'npm:pi-orphan@1.2.3' }) },
    envs, width: 110, height: 20, ...base,
  });
  assert.ok(conf.includes(t('ru', 'busy.delete-ext', { name: 'npm:pi-orphan@1.2.3' })), conf);
  assert.ok(conf.includes(t('ru', 'ext.store.orphan-unused')), conf);
});

// Пропавший общий корень объясняет сразу все строки: сводка «N пакетов без файлов»
// прятала бы одну причину за N пометками.
test('общий каталог пакетов отсутствует: одно объяснение вместо сводки по пакетам', () => {
  const envs = [env('dev-supo', ['npm:pi-gone', 'npm:pi-gone2'])];
  const state: AppState = {
    ...st,
    storePackages: [nofiles('npm:pi-gone', 'pi-gone'), nofiles('npm:pi-gone2', 'pi-gone2')],
    storeNpmRoot: false,
  };
  const s = render({ state, envs, width: 110, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.store.noroot')), s);
  assert.ok(s.includes(t('ru', 'ext.store.noroot.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.nofiles.summary', { n: 2 })), s);
  // корень на месте — обычная сводка по пакетам
  const ok = render({ state: { ...state, storeNpmRoot: true }, envs, width: 110, height: 20, ...base });
  assert.ok(ok.includes(t('ru', 'ext.store.nofiles.summary', { n: 2 })), ok);
  assert.ok(!ok.includes(t('ru', 'ext.store.noroot')), ok);
});

// Путь показан относительно хранилища: абсолютный обрезался правой колонкой и не отвечал
// на вопрос «куда класть файлы».
test('объявление без файлов: путь в хранилище читается и на узком кадре', () => {
  const envs = [env('dev-supo', ['npm:pi-gone'])];
  const state: AppState = { ...st, storePackages: [nofiles('npm:pi-gone', 'pi-gone')] };
  for (const width of [90, 110, 120]) {
    const s = render({ state, envs, width, height: 20, ...base });
    assert.ok(s.includes('npm/node_modules/pi-gone'), `width=${width}: ${s}`);
  }
});

// ─── объявление реестра с нечитаемым каталогом пакета (EACCES/EPERM) ──────

// «Нет файлов» было бы неправдой: каталог существует, его просто не прочесть. Строка, текст,
// путь и сводка говорят о правах честно; переустановка не предлагается — Enter на такой
// строке молчит (подсказка объясняет причину вместо несуществующего действия).
const unreadable = (source: string, name: string): PkgItem => ({
  source, name, path: '/store/npm/node_modules/' + name,
  version: null, description: null, extensions: [], skills: [], unreadable: true,
});

test('объявление с нечитаемым каталогом: «каталог не читается» вместо «нет файлов», без переустановки', () => {
  const envs = [env('dev-supo', ['npm:demo'])];
  const state: AppState = { ...st, storePackages: [unreadable('npm:demo', 'demo')] };
  const s = render({ state, envs, width: 120, height: 20, ...base });
  assert.ok(s.includes('⚠ ' + t('ru', 'ext.store.unreadable.row')), s);
  // отсутствие не доказано: пометка и сводка «нет файлов» были бы неправдой
  assert.ok(!s.includes(t('ru', 'ext.store.nofiles.row')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.nofiles.summary', { n: 1 })), s);
  // счётчик окружений остаётся: объявления окружений настоящие, не читается только каталог
  assert.ok(s.includes(t('ru', 'ext.store.usage', { n: 1 })), s);
  assert.ok(s.includes(t('ru', 'ext.store.unreadable')), s);
  // подпись пути — «Каталог», а не «Файлы»: файлы тут как раз на месте, их просто не прочесть
  assert.ok(s.includes(t('ru', 'ext.store.unreadable.path', { v: '/store/npm/node_modules/demo' })), s);
  assert.ok(!s.includes(t('ru', 'ext.store.nofiles.path', { v: '/store/npm/node_modules/demo' })), s);
  // переустановка прав не чинит: ни подсказки Enter-переустановки, ни обещания «обновить пакет»
  assert.ok(!s.includes(t('ru', 'ext.store.nofiles.hint')), s);
  assert.ok(!s.includes(t('ru', 'ext.hint.enter')), s);
  assert.ok(s.includes(t('ru', 'ext.store.unreadable.hint')), s);
  // X (убрать объявление из реестра) работает и здесь: реестр читается, удаление — штатное
  assert.ok(s.includes(t('ru', 'ext.store.hint.remove')), s);
  assert.ok(s.includes(t('ru', 'ext.store.unreadable.summary', { n: 1 })), s);
});

// Строка с «⚠ каталог не читается» обязана оставаться ровно leftWidth: построчный дифф на этом живёт.
test('кадр с нечитаемым каталогом: ровно height строк фиксированной ширины', () => {
  const envs = [env('dev-supo', ['npm:demo'])];
  const state: AppState = { ...st, storePackages: [unreadable('npm:demo', 'demo'), pkg('pi-zentui')] };
  for (const width of [40, 62, 90]) {
    const s = render({ state, envs, width, height: 20, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 20, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

// ─── одна команда «Убрать осиротевшие пакеты (N)» ────────────────────

// Пометка появилась, а чистка осталась ручной: N осиротевших — N циклов `X`. Строка под
// кнопками обязана называть число и показывать, что именно уйдёт из реестра `<store>`.
const purgeEnv = (): Environment[] => [env('dev-supo', ['npm:pi-zentui'])];
const purgeState = (selected: number) => ({
  ...st,
  storePackages: [pkg('pi-zentui'), pkg('pi-orphan-ext'), pkg('pi-lost-ext')],
  storeOrphans: ['npm:pi-orphan-ext', 'npm:pi-lost-ext'],
  selected,
});

test('строка «Убрать осиротевшие пакеты (N)» под кнопками, с числом и курсором на ней', () => {
  const s = render({ state: purgeState(5), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes('> ⚠ ' + t('ru', 'btn.purge-orphans', { n: 2 })), s);
  assert.ok(s.includes(t('ru', 'ext.purge.hint.row')), s);
  // «Обновить все» и «Установить» остались над ней
  assert.ok(s.includes(t('ru', 'btn.update-all')), s);
  assert.ok(s.includes(t('ru', 'btn.install')), s);
});

test('осиротевших нет — строки чистки нет (кнопка без работы была бы обманкой)', () => {
  const s = render({
    state: { ...purgeState(3), storeOrphans: [] }, envs: purgeEnv(), width: 100, height: 20, ...base,
  });
  assert.ok(!s.includes(t('ru', 'btn.purge-orphans', { n: 2 })), s);
  assert.ok(!s.includes(t('ru', 'ext.purge.hint.row')), s);
});

// Разрушительная операция обязана показать жертву: список имён, а не только счётчик.
test('инфо-панель строки чистки: что уйдёт из реестра хранилища', () => {
  const s = render({ state: purgeState(5), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.purge.will-remove', { n: 2 })), s);
  assert.ok(s.includes('pi-orphan-ext'), s);
  assert.ok(s.includes('pi-lost-ext'), s);
});

test('подтверждение чистки: список убираемых и вопрос вместо запуска', () => {
  const state: AppState = {
    ...purgeState(5),
    ext: freshExt({ view: 'confirm-orphans', purge: ['npm:pi-orphan-ext', 'npm:pi-lost-ext'] }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.purge-confirm', { n: 2 })), s);
  assert.ok(s.includes('pi-orphan-ext') && s.includes('pi-lost-ext'), s);
  assert.ok(s.includes(t('ru', 'hint.confirm')), s);
  assert.ok(s.includes(t('ru', 'hint.cancel')), s);
  assert.ok(!s.includes(t('ru', 'busy.removing-orphans', { name: '' })), s);
});

test('процесс чистки: говорит, на каком объявлении очередь стоит, и снимается Esc', () => {
  const state: AppState = {
    ...purgeState(5),
    ext: freshExt({
      view: 'removing-orphans', purge: ['npm:pi-orphan-ext', 'npm:pi-lost-ext'], removing: 'npm:pi-orphan-ext',
    }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.removing-orphans', { name: 'npm:pi-orphan-ext' })), s);
  assert.ok(s.includes(t('ru', 'hint.kill')), s);
});

// Третья кнопка и её суб-экраны не имеют права сломать построчный дифф.
test('кадр со строкой чистки и её суб-экранами: ровно height строк фиксированной ширины', () => {
  const views = [
    null,
    freshExt({ view: 'confirm-orphans', purge: ['npm:pi-orphan-ext', 'npm:pi-lost-ext'] }),
    freshExt({ view: 'removing-orphans', purge: ['npm:pi-orphan-ext', 'npm:pi-lost-ext'], removing: 'npm:pi-lost-ext' }),
  ];
  for (const ext of views) {
    for (const width of [40, 62, 90]) {
      const s = render({ state: { ...purgeState(5), ext }, envs: purgeEnv(), width, height: 20, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 20, `width=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
      }
    }
  }
});

// Подсказка X обязана соответствовать действию: `onX` (src/state.ts) удаляет только строку
// пакета (`selected < pkgs.length`), а на кнопках она обещала поштучное удаление, которого
// нет. Заметнее всего стало после появления третьей кнопки — рядом со «Убрать осиротевшие
// пакеты (N)» подсказка про поштучное `X` сбивала с толку.
test('подсказка X только на строках пакетов: на трёх кнопках её нет', () => {
  const envs = purgeEnv();
  // Индексы кнопок — от длины списка пакетов: жёсткие цифры при изменении `purgeState()`
  // начали бы проверять строки пакетов, и тест потерял бы смысл, не упав.
  const count = purgeState(0).storePackages.length;
  // обычный пакет — обычная подсказка, осиротевшие — «убрать из реестра»
  const pkgRows: Array<[number, string]> = [
    [0, t('ru', 'hint.delete')],
    [1, t('ru', 'ext.store.hint.remove')],
    [2, t('ru', 'ext.store.hint.remove')],
  ];
  for (const [selected, key] of pkgRows) {
    const s = render({ state: purgeState(selected), envs, width: 100, height: 20, ...base });
    assert.ok(s.includes(key), `selected=${selected}`);
  }
  // count — «Обновить все», count+1 — «Установить», count+2 — «Убрать осиротевшие пакеты (2)»
  const buttonEnter: Array<[number, string]> = [
    [count, t('ru', 'pkgs.hint.run')],
    [count + 1, t('ru', 'install.hint.open')],
    [count + 2, t('ru', 'ext.purge.hint.row')],
  ];
  // Разрыв реестра держит подсказку `S` и на кнопках: `onS` при `p === undefined` открывает
  // суб-экран приведения (тест в state-ext.test.ts), и AGENTS.md обещает подсказку там же.
  // Без этой проверки обещание документа нечем удержать: подсказку на кнопке можно было бы
  // убрать, и все тесты остались бы зелёными.
  const storeGaps = [{ identity: 'npm:pi-orphan-ext', declared: 'npm:pi-orphan-ext', registered: [] }];
  for (const [selected, enterKey] of buttonEnter) {
    const s = render({ state: { ...purgeState(selected), storeGaps }, envs, width: 100, height: 20, ...base });
    assert.ok(!s.includes(t('ru', 'hint.delete')), `selected=${selected}: ${s}`);
    assert.ok(!s.includes(t('ru', 'ext.store.hint.remove')), `selected=${selected}`);
    // Enter-подсказка кнопки, сводка осиротевших и подсказка `S` остаются: убран только ложный `X`
    assert.ok(s.includes(enterKey), `selected=${selected}`);
    assert.ok(s.includes(t('ru', 'ext.store.orphans', { n: 2 })), `selected=${selected}`);
    assert.ok(s.includes(t('ru', 'ext.store.hint.gap')), `selected=${selected}`);
  }
});

// `cursorRow` секции — 0-based индекс курсорной строки в `left` (по нему `scrollTop` держит
// курсор в окне). Перед кнопками идут «— пусто —» (пустой реестр) или строка-разделитель
// (непустой), поэтому индекс кнопки нельзя выводить арифметикой из числа пакетов.
function extSection(state: AppState, envs: Environment[], width = 110, height = 24) {
  return renderExtTab(null, sectionCtx(state, width, height, envs));
}
// Курсорная строка помечена «> », но индекс нужен и у строк без курсора — ищем по тексту.
const rowOf = (s: { left: string[] }, label: string): number => s.left.findIndex((l) => l.includes(label));

test('Вкладка «Расширения»: cursorRow — фактический индекс строки курсора в left', () => {
  const envs = purgeEnv();

  // Пустой реестр: заголовок, «Хранилище не подключено», «Обновить все», «Установить» —
  // кнопки стоят на 2 и 3, а арифметика по `pkgs.length` отдавала 1 и 2.
  const empty = extSection({ ...st, selected: 0 }, envs);
  const upd = rowOf(empty, '↑ ' + t('ru', 'btn.update-all'));
  const inst = rowOf(empty, '＋ ' + t('ru', 'btn.install'));
  assert.ok(upd >= 0 && inst >= 0, empty.left.join('\n'));
  assert.equal(upd, 2); assert.equal(inst, 3);
  assert.equal(empty.cursorRow, upd, `пустой реестр, «Обновить все»: expected ${upd}, got ${empty.cursorRow}`);
  assert.equal(extSection({ ...st, selected: 1 }, envs).cursorRow, inst, 'пустой реестр, «Установить»');

  // Строка чистки при пустом реестре — ряд 4 (`n + 4` совпадало случайно: за «— пусто —» кнопок
  // с разделителем две, а не три).
  const emptyPurge = extSection({ ...st, selected: 2, storeOrphans: ['npm:gone'] }, envs);
  const purge = rowOf(emptyPurge, '⚠ ' + t('ru', 'btn.purge-orphans', { n: 1 }));
  assert.ok(purge >= 0, emptyPurge.left.join('\n'));
  assert.equal(purge, 4);
  assert.equal(emptyPurge.cursorRow, purge, 'пустой реестр, строка чистки');

  // Непустой реестр: заголовок, три пакета, разделитель, две кнопки, строка чистки.
  const full = extSection(purgeState(5), envs);
  assert.equal(full.cursorRow, 7);              // n=3: кнопки 5 и 6, чистка 7
  assert.equal(rowOf(full, '⚠ ' + t('ru', 'btn.purge-orphans', { n: 2 })), 7);
  const onPkg = extSection(purgeState(1), envs);
  assert.equal(onPkg.cursorRow, rowOf(onPkg, 'pi-orphan-ext'));

  // Курсор за списком (`selected` больше `listLength`, которую держит редьюсер): страховка —
  // индекс обязан остаться на последней нарисованной строке, а не уйти за кадр.
  for (const sel of [3, 4, 5]) {
    const gone = extSection({ ...purgeState(sel), storeOrphans: [] }, envs);
    assert.ok(gone.cursorRow <= gone.left.length - 1, `selected=${sel}: ${gone.left.join('\n')}`);
  }
  assert.equal(extSection({ ...purgeState(5), storeOrphans: [] }, envs).cursorRow,
    extSection({ ...purgeState(5), storeOrphans: [] }, envs).left.length - 1,
    'курсор за списком — именно последняя нарисованная строка');
});

// ─── «Убрать снимки-сироты (N)» ────────────────────────────────────────────────────

// Копии корней, чей владелец уехавший агент или легаси-голое имя, оседают в `<store>` навсегда:
// строка чистки показывает число и список уходящих копий до подтверждения (та же обязанность,
// что у осиротевших объявлений: разрушительная операция показывает жертву).
const snapState = (selected: number, snaps: OrphanSnapshot[] = [
  { name: 'skills.from-gone-1000', root: 'skills', at: 1000 },
  { name: 'npm.from-vanished-2000', root: 'npm', at: 2000 },
]): AppState => ({
  ...st,
  storePackages: [pkg('pi-zentui')],
  orphanSnapshots: snaps,
  selected,
});

test('строка «Убрать снимки-сироты (N)» под кнопками, с числом и курсором на ней', () => {
  const s = render({ state: snapState(3), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes('> ⚠ ' + t('ru', 'btn.purge-snapshots', { n: 2 })), s);
  assert.ok(s.includes(t('ru', 'ext.purge-snapshots.hint.row')), s);
  assert.ok(s.includes(t('ru', 'ext.store.snapshots', { n: 2 })), s);
});

test('снимков-сирот нет — строки чистки нет (кнопка без работы была бы обманкой)', () => {
  const s = render({ state: snapState(2, []), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(!s.includes(t('ru', 'btn.purge-snapshots', { n: 2 })), s);
  assert.ok(!s.includes(t('ru', 'ext.purge-snapshots.hint.row')), s);
  assert.ok(!s.includes(t('ru', 'ext.store.snapshots', { n: 2 })), s);
});

test('инфо-панель строки чистки снимков: какие копии уйдут из хранилища', () => {
  const s = render({ state: snapState(3), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.purge-snapshots.will-remove', { n: 2 })), s);
  assert.ok(s.includes('skills.from-gone-1000') && s.includes('npm.from-vanished-2000'), s);
});

test('подтверждение чистки снимков: список копий с размерами вместо запуска', () => {
  const state: AppState = {
    ...snapState(3),
    ext: freshExt({
      view: 'confirm-snapshots',
      snapshots: [
        { name: 'skills.from-gone-1000', root: 'skills', at: 1000, size: 5 * 1024 * 1024 },
        { name: 'npm.from-vanished-2000', root: 'npm', at: 2000, size: null },
      ],
    }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.purge-snapshots-confirm', { n: 2 })), s);
  assert.ok(s.includes(formatSize(5 * 1024 * 1024, 'ru')), s);
  assert.ok(s.includes(formatSize(null, 'ru')), s);
  assert.ok(s.includes(t('ru', 'hint.confirm')) && s.includes(t('ru', 'hint.cancel')), s);
  assert.ok(!s.includes(t('ru', 'busy.removing-snapshots', { name: '' })), s);
});

// Удаление снимков — синхронная файловая операция под замком хранилища, а не дочерний процесс:
// «Esc — прервать» здесь было бы обещанием клавиши, которую код не слушает.
test('процесс чистки снимков: говорит, какой снимок удаляется, и БЕЗ подсказки Esc', () => {
  const state: AppState = {
    ...snapState(3),
    ext: freshExt({ view: 'removing-snapshots', snapshots: [{ name: 'skills.from-gone-1000', root: 'skills', at: 1000, size: 7 }], removing: 'skills.from-gone-1000' }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.removing-snapshots', { name: 'skills.from-gone-1000' })), s);
  assert.ok(!s.includes(t('ru', 'hint.kill')), s);
});

test('кадр со строкой чистки снимков и её суб-экранами: ровно height строк фиксированной ширины', () => {
  const views = [
    null,
    freshExt({ view: 'confirm-snapshots', snapshots: [{ name: 'skills.from-gone-1000', root: 'skills', at: 1000, size: 7 }] }),
    freshExt({ view: 'removing-snapshots', snapshots: [{ name: 'skills.from-gone-1000', root: 'skills', at: 1000, size: 7 }], removing: 'skills.from-gone-1000' }),
  ];
  for (const ext of views) {
    for (const width of [40, 62, 90]) {
      const s = render({ state: { ...snapState(3), ext }, envs: purgeEnv(), width, height: 20, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 20, `width=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
      }
    }
  }
});

test('formatSize: единицы по языку кадра, «?» — не читается', () => {
  assert.equal(formatSize(0, 'ru'), '0 Б');
  assert.equal(formatSize(512, 'ru'), '512 Б');
  assert.equal(formatSize(1024, 'ru'), '1.0 КБ');
  assert.equal(formatSize(5 * 1024 * 1024, 'ru'), '5.0 МБ');
  assert.equal(formatSize(1024, 'en'), '1.0 KB');
  assert.equal(formatSize(null, 'ru'), '?');
  assert.equal(formatSize(null, 'en'), '?');
});

test('Вкладка «Расширения»: cursorRow строки снимков-сирот — индекс от НАЛИЧНЫХ строк', () => {
  const envs = purgeEnv();
  // Один пакет: строки left — заголовок 0, пакет 1, разделитель 2, кнопки 3-4, строка
  // снимков 5 (списковый индекс 3: пакетов нет в left поштучно — см. `buttonRows`).
  const only = extSection(snapState(3), envs);
  assert.equal(only.cursorRow, 5, only.left.join('\n'));
  assert.ok(only.left[5].includes(t('ru', 'btn.purge-snapshots', { n: 2 })), only.left.join('\n'));
  // Обе строки чистки: пакет 0, кнопки 1-2, чистка пакетов 3, снимки 4 (списковые индексы);
  // в left строка снимков — 6 (заголовок + разделитель сдвигают на два).
  const both = extSection({ ...snapState(4), storeOrphans: ['npm:pi-orphan-ext'] }, envs);
  assert.equal(both.cursorRow, 6, both.left.join('\n'));
  assert.ok(both.left[6].includes(t('ru', 'btn.purge-snapshots', { n: 2 })), both.left.join('\n'));
  // Инфо-панель и подсказка строки снимков зависят от `snapRow`: при обеих строках чистки
  // снимки стоят на списковом индексе `pkgs.length + 3` (строка осиротевших пакетов сдвигает
  // их на ряд). Без этой привязки мутация «snapRow без сдвига» выживает: cursorRow и левые
  // строки от `snapRow` не зависят, а панель/подсказка — зависят.
  assert.ok(both.right.some((l) => l.includes(t('ru', 'ext.purge-snapshots.will-remove', { n: 2 }))), both.right.join('\n'));
  assert.ok(both.right.some((l) => l.includes(t('ru', 'ext.purge-snapshots.hint.row'))), both.right.join('\n'));
  // Курсор за списком — страховка остаётся на последней нарисованной строке.
  const gone = extSection({ ...snapState(9), orphanSnapshots: [] }, envs);
  assert.ok(gone.cursorRow <= gone.left.length - 1);
});

// ─── Вкладка «Расширения»: пикер каталога с длинным описанием ───────────

// extCatalogView (view 'catalog') использует тот же catalogPickerLines, что и пикер формы
// (тесты в test/render-create.test.ts), но свой путь слияния: при !twoCol renderExtTab
// дописывает right в left. Регрессия переноса/слияния вкладки теряет описание пикера,
// а тесты формы этого не видят — проба ревью (90/50/40, обе раскладки) закреплена здесь.
const CAT_LONG_DESC = 'Пакет добавляет агенту инструменты веб-поиска через self-hosted SearXNG: категории, языки, подсказки и фильтры без внешних трекеров и рекламы, всё живёт на вашем сервере';

const catPkgs = [{ name: 'searxng-pkg', types: ['extension'], downloads: 100, description: CAT_LONG_DESC, author: null }];

const catPickerState = (): AppState => ({
  ...st,
  ext: freshExt({ view: 'catalog', catalogStatus: 'ready', catalog: catPkgs, query: '', cursor: 0 }),
});

test('Вкладка «Расширения»: описание пакета каталога переносится, а не обрезается (обе раскладки)', () => {
  const envs = [env('dev-supo', [])];
  for (const width of [90, 50, 40]) {
    const state = catPickerState();
    const ctx = sectionCtx(state, width, 24, envs);
    const sec = renderExtTab(state.ext, ctx);
    const side = ctx.twoCol ? sec.right : sec.left;
    const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    for (const piece of wrapVisible(CAT_LONG_DESC, limit)) {
      assert.ok(side.includes(piece), `w=${width}: кусок «${piece}» описания не найден на панели`);
    }
    assert.ok(side.every((l) => visibleWidth(l) <= limit), `w=${width}: строка панели шире ${limit} клеток`);
  }
});

// Кадр: все куски перенесённого описания видны в кадре, рамка цела — ровно height строк
// фиксированной видимой ширины (обе модели клеток). Под прежним truncateVisible(desc,
// L.rightWidth - 1) в одноколоночной раскладке описание отсутствовало вовсе.
test('кадр вкладки «Расширения» с пикером каталога: куски описания видны, рамка цела', () => {
  const envs = [env('dev-supo', [])];
  for (const width of [90, 50, 40]) {
    const state = catPickerState();
    const s = render({ state, envs, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    const ctx = sectionCtx(state, width, 24, envs);
    const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    for (const piece of wrapVisible(CAT_LONG_DESC, limit)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не виден в кадре`);
    }
  }
});

// ─── Вкладка «Расширения»: остальные сырые строки пикера каталога ───────────

// Тот же класс, что в тесте формы (test/render-create.test.ts), но свой путь слияния:
// при !twoCol renderExtTab дописывает right в left. Длинное scoped-имя, 4 типа, длинный
// автор и команда «pi install npm:<имя>» перенесённых строк обязаны быть видны на панели
// в обеих раскладках — под сырым right.push хвост отрезала бы граница колонки.
const EXT_LONG_NAME = '@some-very-long-org/some-very-long-package-name';
const EXT_LONG_AUTHOR = 'Константин Разработчик с очень длинным именем и фамилией';
const EXT_LONG_TYPES = ['extension', 'skill', 'prompt', 'theme'];
const extLongPkgs = [{ name: EXT_LONG_NAME, types: EXT_LONG_TYPES, downloads: 123456, description: 'Описание.', author: EXT_LONG_AUTHOR }];

const extLongPickerState = (): AppState => ({
  ...st,
  ext: freshExt({ view: 'catalog', catalogStatus: 'ready', catalog: extLongPkgs, query: '', cursor: 0 }),
});

test('Вкладка «Расширения»: имя, типы, автор и команда установки пикера переносятся, а не обрезаются (обе раскладки)', () => {
  const envs = [env('dev-supo', [])];
  const texts = [
    EXT_LONG_NAME,
    t('ru', 'picker.types', { v: EXT_LONG_TYPES.join(', ') }),
    t('ru', 'picker.author', { v: EXT_LONG_AUTHOR }),
    'pi install npm:' + EXT_LONG_NAME,
  ];
  for (const width of [90, 72, 50, 40]) {
    const state = extLongPickerState();
    const ctx = sectionCtx(state, width, 24, envs);
    const sec = renderExtTab(state.ext, ctx);
    const side = ctx.twoCol ? sec.right : sec.left;
    const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    for (const text of texts) {
      for (const piece of wrapVisible(text, limit)) {
        assert.ok(side.includes(piece), `w=${width}: кусок «${piece}» не найден на панели вкладки`);
      }
    }
    assert.ok(side.every((l) => visibleWidth(l) <= limit), `w=${width}: строка панели шире ${limit} клеток`);
  }
});

// Кадр вкладки с новой фикстурой на всех четырёх ширинах (находка 1 ревью: у вкладки
// кадр-теста новых строк не было вовсе): хвосты команды и автора видны в кадре, рамка
// цела — ровно height строк фиксированной видимой ширины (обе модели клеток).
test('кадр вкладки «Расширения» с длинным scoped-именем: куски команды и автора видны, рамка цела', () => {
  const envs = [env('dev-supo', [])];
  const cmd = 'pi install npm:' + EXT_LONG_NAME;
  const authorLine = t('ru', 'picker.author', { v: EXT_LONG_AUTHOR });
  for (const width of [90, 72, 50, 40]) {
    const state = extLongPickerState();
    const s = render({ state, envs, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
    }
    const ctx = sectionCtx(state, width, 24, envs);
    const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    for (const piece of wrapVisible(cmd, limit)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» команды не виден в кадре`);
    }
    for (const piece of wrapVisible(authorLine, limit)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» автора не виден в кадре`);
    }
  }
});

// ─── «Общий состав артефактов» (подрез 2b′) ────────────────────────────────────

// Предметы общих корней и их видимость: строка вкладки ведёт на суб-экран, а суб-экран
// живёт на снимке `AppState.artifactComp` (принцип осиротевших: один снимок на все слои).
const compItem = (over: Partial<ArtifactCompItem> = {}): ArtifactCompItem => ({
  root: 'skills', item: 'e2e',
  visible: ['dev-supo', 'admin'], disabled: [{ env: 'test-ai', via: ['entry'] }],
  objectForm: [], opaque: [], manageable: true, ...over,
});

const compState = (selected: number, items: ArtifactCompItem[] = [compItem()]): AppState => ({
  ...st,
  storePackages: [pkg('pi-zentui')],
  artifactComp: items,
  selected,
});

test('строка «Общий состав артефактов» под кнопками, с числом предметов и курсором на ней', () => {
  // 1 пакет + «Обновить все» + «Установить» + строка состава: список индекс 3
  const s = render({ state: compState(3), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes('> ✓ ' + t('ru', 'btn.artifact-comp', { n: 1 })), s);
  assert.ok(s.includes(t('ru', 'ext.comp.row.hint')), s);
  // «Обновить все» и «Установить» остались над ней
  assert.ok(s.includes(t('ru', 'btn.update-all')), s);
  assert.ok(s.includes(t('ru', 'btn.install')), s);
});

test('предметов в общем каталоге нет — строки состава нет (кнопка без работы была бы обманкой)', () => {
  const s = render({ state: compState(3, []), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(!s.includes(t('ru', 'btn.artifact-comp')), s);
  assert.ok(!s.includes(t('ru', 'ext.comp.row.hint')), s);
});

test('инфо-панель строки состава: что показывает суб-экран', () => {
  const s = render({ state: compState(3), envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.comp.title')), s);
  // Текст длинный — переносится по ширине панели: проверяется начало
  assert.ok(s.includes('кто их видит и кто'), s);
  assert.ok(s.includes(t('ru', 'ext.comp.items', { n: 1 })), s);
});

test('строка состава стоит ПЕРЕД строками чистки (управление составом — не разрушительная операция)', () => {
  const items = [compItem()];
  const state: AppState = {
    ...compState(4, items),
    storeOrphans: ['npm:pi-orphan-ext'],
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  const compIdx = s.split('\n').findIndex((l) => l.includes(t('ru', 'btn.artifact-comp', { n: 1 })));
  const purgeIdx = s.split('\n').findIndex((l) => l.includes(t('ru', 'btn.purge-orphans', { n: 1 })));
  assert.ok(compIdx >= 0 && purgeIdx >= 0, s);
  assert.ok(compIdx < purgeIdx, 'строка состава выше строки чистки');
});

test('суб-экран состава: предметы с суффиксом видимости и снятий', () => {
  const items = [
    compItem({ item: 'e2e', visible: ['dev-supo', 'admin'], disabled: [{ env: 'test-ai', via: ['entry'] }] }),
    compItem({ root: 'extensions', item: 'alpha.ts', visible: ['dev-supo', 'admin', 'test-ai'], disabled: [] }),
  ];
  const state: AppState = { ...compState(0, items), ext: freshExt({ view: 'artifacts', cursor: 0 }) };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.comp.title')), s);
  // Суффикс: «⚠ N окр.» у предмета со снятием, «✓ N окр.» у видимого всем
  assert.ok(s.includes(t('ru', 'ext.comp.row-usage', { n: 2 })), s);
  assert.ok(s.includes(t('ru', 'ext.comp.row-disabled', { n: 1 })), s);
  assert.ok(s.includes(t('ru', 'ext.comp.row-usage', { n: 3 })), s);
  // Инфо-панель: кто видит, кто снял и чем
  assert.ok(s.includes(t('ru', 'ext.comp.visible', { n: 2 })), s);
  assert.ok(s.includes(t('ru', 'ext.comp.disabled', { n: 1 })), s);
  assert.ok(s.includes('test-ai: ' + t('ru', 'ext.comp.via.entry')), s);
  assert.ok(s.includes(t('ru', 'ext.comp.hint.enter')), s);
});

test('суб-экран состава: механизм снятия glob и object-форма', () => {
  const items = [
    compItem({ item: 'gamma', visible: [], disabled: [{ env: 'dev-supo', via: ['glob'] }], objectForm: ['admin'] }),
  ];
  const state: AppState = { ...compState(0, items), ext: freshExt({ view: 'artifacts', cursor: 0 }) };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes('dev-supo: ' + t('ru', 'ext.comp.via.glob')), s);
  // Текст object-формы длинный — переносится по ширине панели: проверяется начало строки
  assert.ok(s.includes('settings.skills'), s);
  assert.ok(s.includes('admin'), s);
});

test('суб-экран состава: agents/ — без подсказки Enter (состава у pi нет)', () => {
  const items = [compItem({ root: 'agents', item: 'a1.md', visible: ['dev-supo'], disabled: [], manageable: false })];
  const state: AppState = { ...compState(0, items), ext: freshExt({ view: 'artifacts', cursor: 0 }) };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(!s.includes(t('ru', 'ext.comp.hint.enter')), s);
  // Текст про agents/ длинный — переносится: проверяется начало строки
  assert.ok(s.includes('agents/ — общий каталог целиком'), s);
});

test('подтверждение состава: цель, список жертв и подсказки вместо запуска', () => {
  const state: AppState = {
    ...compState(0),
    ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'e2e', on: true } }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.comp.target-on')), s);
  assert.ok(s.includes('skills/e2e'), s);
  // Жертва on — снявший предмет (test-ai)
  assert.ok(s.includes(t('ru', 'ext.comp.will-change', { n: 1 })), s);
  assert.ok(s.includes('test-ai'), s);
  assert.ok(s.includes(t('ru', 'ext.comp.target.hint')), s);
  assert.ok(s.includes(t('ru', 'hint.cancel')), s);
  assert.ok(!s.includes(t('ru', 'hint.kill')), s, 'синхронная операция — «прервать» нечем');
});

test('подтверждение состава: цель off перечисляет видящие (object-форма не жертва)', () => {
  const items = [compItem({ visible: ['dev-supo', 'admin'], disabled: [], objectForm: ['admin'] })];
  const state: AppState = {
    ...compState(0, items),
    ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'e2e', on: false } }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'ext.comp.target-off')), s);
  assert.ok(s.includes(t('ru', 'ext.comp.will-change', { n: 1 })), s);
  // dev-supo — жертва; admin в object-форме перечислен отдельно как не жертва
  const lines = s.split('\n');
  assert.ok(lines.some((l) => l.includes('dev-supo')), s);
  // объяснение object-формы переносится: начало строки видно в кадре
  assert.ok(s.includes('settings.skills'), s);
});

test('подтверждение состава: opaque-окружения в списке жертв (находка 2 ревью f95b2f7)', () => {
  const items = [compItem({ visible: ['dev-supo', 'admin'], disabled: [{ env: 'test-ai', via: ['entry'] }], opaque: ['dev-x'] })];
  const state: AppState = {
    ...compState(0, items),
    ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'e2e', on: true } }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  // Жертвы on — снявший (test-ai) и окружение с неразобранной маской (dev-x): очередь тронет обоих,
  // подтверждение обязано перечислить обоих, а не только снявших
  assert.ok(s.includes(t('ru', 'ext.comp.will-change', { n: 2 })), s);
  assert.ok(s.includes('test-ai'), s);
  assert.ok(s.includes('dev-x'), s);
});

test('суб-экран состава: длинное имя предмета переносится, а не режется (находка 3 ревью f95b2f7)', () => {
  const item = 'deep/'.repeat(8) + 'very-long-skill-name';
  const name = 'skills/' + item;
  const items = [compItem({ item, visible: ['dev-supo'], disabled: [] })];
  const state: AppState = { ...compState(0, items), ext: freshExt({ view: 'artifacts', cursor: 0 }) };
  const envs = purgeEnv();
  for (const width of [90, 72, 50, 40]) {
    const s = render({ state, envs, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}`);
    }
    const ctx = sectionCtx(state, width, 24, envs);
    const limit = ctx.twoCol ? ctx.L.rightWidth : ctx.inner;
    for (const piece of wrapVisible(name, limit)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» имени предмета не виден в кадре`);
    }
  }
});

test('подтверждение состава: заголовок с длинным именем предмета переносится, а не режется (находка 2 ревью c446cdf)', () => {
  // Заголовок подтверждения — первая строка, которую читает пользователь перед
  // разрушительным подтверждением: длинное имя предмета раньше резалось по leftWidth.
  const item = 'deep/'.repeat(8) + 'very-long-skill-name';
  const items = [compItem({ item, visible: ['dev-supo'], disabled: [] })];
  const state: AppState = {
    ...compState(0, items),
    ext: freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item, on: true } }),
  };
  const envs = purgeEnv();
  const title = t('ru', 'ext.comp.target-on') + ': skills/' + item;
  for (const width of [90, 72, 50, 40]) {
    const s = render({ state, envs, width, height: 24, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, 24, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}`);
    }
    const ctx = sectionCtx(state, width, 24, envs);
    const limit = ctx.twoCol ? ctx.L.leftWidth : ctx.inner;
    for (const piece of wrapVisible(title, limit)) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» заголовка не виден в кадре`);
    }
  }
});

test('composing: синхронная запись — без «прервать», без счётчика', () => {
  const state: AppState = {
    ...compState(0),
    ext: freshExt({ view: 'composing', compose: { root: 'skills', item: 'e2e', on: true } }),
  };
  const s = render({ state, envs: purgeEnv(), width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'busy.composing')), s);
  assert.ok(!s.includes(t('ru', 'hint.kill')), s);
});

// Третья кнопка и её суб-экраны не имеют права сломать построчный дифф.
test('кадр со строкой состава и её суб-экранами: ровно height строк фиксированной ширины', () => {
  const items = [compItem(), compItem({ root: 'extensions', item: 'beta/index.ts', visible: [], disabled: [{ env: 'admin', via: ['glob'] }], objectForm: [] })];
  const views = [
    null,
    freshExt({ view: 'artifacts', cursor: 1 }),
    freshExt({ view: 'artifact-confirm', compose: { root: 'skills', item: 'e2e', on: true } }),
    freshExt({ view: 'composing', compose: { root: 'skills', item: 'e2e', on: true } }),
  ];
  for (const ext of views) {
    for (const width of [40, 62, 90]) {
      const s = render({ state: ext === null ? compState(3, items) : { ...compState(3, items), ext }, envs: purgeEnv(), width, height: 20, ...base });
      const lines = s.split('\n');
      assert.equal(lines.length, 20, `width=${width}`);
      for (const line of lines) {
        assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
        assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
      }
    }
  }
});

// cursorRow строки состава: фактический индекс в `left` (заголовок 0, пакет 1, разделитель 2,
// кнопки 3..): арифметика по числу пакетов без заголовка давала бы сдвиг.
test('вкладка «Расширения»: cursorRow строки «Общий состав артефактов»', () => {
  const envs = purgeEnv();
  const sec = renderExtTab(null, sectionCtx(compState(3), 110, 24, envs));
  const comp = rowOf(sec, t('ru', 'btn.artifact-comp', { n: 1 }));
  assert.ok(comp >= 0, sec.left.join('\n'));
  assert.equal(sec.cursorRow, comp, 'курсор на строке состава');
  // Курсор за списком (selected больше listLength): страховка — последняя нарисованная строка
  const beyond = renderExtTab(null, sectionCtx({ ...compState(9), storeOrphans: [] }, 110, 24, envs));
  assert.ok(beyond.cursorRow <= beyond.left.length - 1, beyond.left.join('\n'));
});
