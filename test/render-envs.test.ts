import { test } from 'node:test';
import assert from 'node:assert';
import { render, frameCtx, visibleWidth, wrapVisible } from '../src/render.js';
import { computeLayout } from '../src/layout.js';
import { initialState, freshClone, freshTrash } from '../src/state.js';
import { type Environment } from '../src/environments.js';
import { type TrashEntry } from '../src/trash.js';
import { renderEnvList, renderCloneTab, renderTrashTab } from '../src/sections.js';
import { sectionCtx } from './helpers-ctx.js';
import { t } from '../src/i18n.js';
// Симуляция терминала из test/helpers-frame.ts: где на кадре стоит последний символ
// и все box-drawing «│», с учётом CUP (\x1b[<row>;<col>H).
import { lastCol, borderCols, wide } from './helpers-frame.js';

const details = (over: Partial<Environment['details']> = {}): Environment['details'] => ({
  hasSettings: true,
  model: null,
  tools: [],
  skills: [],
  packages: [],
  mcp: [],
  settingsError: null,
  mcpError: null,
  mcpSkipped: [],
  modelsLink: 'off' as const,
  rootLinks: { npm: 'off' as const, git: 'off' as const, extensions: 'off' as const, skills: 'off' as const, prompts: 'off' as const, themes: 'off' as const, agents: 'off' as const },
  missingPackages: [] as string[],
  artifactConflicts: [] as string[],
  storeDir: null as string | null,
  ...over,
});

const plain: Environment = { name: 'plain', path: '/root/plain', details: details() };
const brokenSettings: Environment = { name: 'broken', path: '/root/broken', details: details({ settingsError: 'битый JSON' }) };
const brokenMcp: Environment = { name: 'mcpbad', path: '/root/mcpbad', details: details({ mcpError: 'не парсится', mcpSkipped: ['beta'] }) };
const unreadableStore: Environment = {
  name: 'noperm', path: '/root/noperm',
  details: details({ modelsLink: 'unreadable', rootLinks: { npm: 'unreadable', git: 'unreadable', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' } }),
};

const base = { root: '/root', useColor: false, status: null };
const st = { ...initialState(), tab: 'envs' as const, selected: 0 };

test('битый settings.json — ⚠ у имени в списке и текст проблемы в инфо-панели', () => {
  const s = render({ state: st, envs: [brokenSettings], width: 80, height: 16, ...base });
  assert.ok(s.includes('broken ⚠'), s);
  assert.ok(s.includes('settings.json ⚠'), s);
  assert.ok(s.includes(t('ru', 'envs.problem.settings', { v: 'битый JSON' })), s);
});

test('битый mcp.json и битая запись — ⚠ и обе строки проблемы', () => {
  const s = render({ state: st, envs: [brokenMcp], width: 80, height: 16, ...base });
  assert.ok(s.includes('mcpbad ⚠'), s);
  assert.ok(s.includes(t('ru', 'envs.problem.mcp', { v: 'не парсится' })), s);
  assert.ok(s.includes(t('ru', 'envs.problem.mcp-skipped', { v: 'beta' })), s);
});

// Связь цела, но хранилище не читается: это проблема окружения (⚠ и строки в инфо-панели),
// но НЕ «связь оборвана» — она послала бы пользователя к `R`, который права не чинит.
test('связь цела, хранилище не читается — ⚠ и строки unreadable, а не «связь оборвана»', () => {
  const s = render({ state: st, envs: [unreadableStore], width: 120, height: 16, ...base });
  assert.ok(s.includes('noperm ⚠'), s);
  assert.ok(s.includes(t('ru', 'envs.problem.store-unreadable', { v: 'npm, git' })), s);
  assert.ok(s.includes(t('ru', 'envs.problem.models-unreadable')), s);
  assert.ok(!s.includes(t('ru', 'envs.problem.store', { v: 'npm, git' })), s);
  assert.ok(!s.includes(t('ru', 'envs.problem.models')), s);
});

test('окружение без проблем — ни маркера, ни строк проблемы', () => {
  const s = render({ state: st, envs: [plain], width: 80, height: 16, ...base });
  assert.ok(s.includes('settings.json ✓'), s);
  assert.equal(s.includes('⚠'), false, s);
});

test('маркер не переносит список: ⚠ только у проблемного окружения', () => {
  const s = render({ state: st, envs: [brokenSettings, plain], width: 80, height: 16, ...base });
  const rows = s.split('\n').filter((l) => l.includes('plain'));
  assert.ok(rows.every((l) => !l.includes('plain ⚠')), JSON.stringify(rows));
});

test('кадр с ⚠: ровно height строк и не шире width (1- и 2-клеточный терминал)', () => {
  for (const width of [40, 62, 80]) {
    const height = 16;
    const s = render({ state: st, envs: [brokenSettings, brokenMcp], width, height, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, height, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `видимая ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('кадр с ⚠: средняя граница на колонке leftWidth+2 на обеих моделях терминала', () => {
  for (const width of [62, 80]) {
    const L = computeLayout({ width, height: 20 });
    const mid = L.leftWidth + 2;
    const s = render({ state: st, envs: [brokenSettings], width, height: 20, ...base });
    const lines = s.split('\n');
    const contentRows = frameCtx({ state: st, envs: [brokenSettings], root: '/root', width, height: 20, useColor: false }).contentRows;
    for (let i = 2; i < 2 + contentRows; i++) {
      assert.equal(borderCols(lines[i], () => 1, width)[1], mid, `1-клеточный w=${width} r=${i}: ${JSON.stringify(lines[i])}`);
      assert.equal(borderCols(lines[i], wide, width)[1], mid, `2-клеточный w=${width} r=${i}: ${JSON.stringify(lines[i])}`);
    }
  }
});


const linkedEnv: Environment = { name: 'shared', path: '/root/shared', details: details({ modelsLink: 'linked' }) };
const brokenLink: Environment = { name: 'cut', path: '/root/cut', details: details({ modelsLink: 'broken' }) };

test('окружение из хранилища — строка о каталоге моделей и без маркера ⚠', () => {
  const s = render({ state: st, envs: [linkedEnv], width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'envs.models', { v: t('ru', 'envs.models-store') })), s);
  assert.ok(!s.includes('shared ⚠'), s);
});

test('связь с хранилищем потеряна — ⚠ у имени и текст проблемы', () => {
  const s = render({ state: st, envs: [brokenLink], width: 100, height: 20, ...base });
  assert.ok(s.includes('cut ⚠'), s);
  assert.ok(s.includes(t('ru', 'envs.problem.models')), s);
  assert.ok(!s.includes(t('ru', 'envs.models', { v: t('ru', 'envs.models-store') })), s);
});

test('свои каталоги моделей не показываются отдельной строкой', () => {
  const s = render({ state: st, envs: [plain], width: 100, height: 20, ...base });
  assert.ok(!s.includes(t('ru', 'envs.models', { v: t('ru', 'envs.models-store') })), s);
});
const brokenPackages: Environment = {
  name: 'nopkgs',
  path: '/root/nopkgs',
  details: details({ rootLinks: { npm: 'broken', git: 'off', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' } }),
};
const missingPackageEnv: Environment = {
  name: 'stale',
  path: '/root/stale',
  details: details({ rootLinks: { npm: 'linked', git: 'linked', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: ['pi-zentui'] }),
};

test('битая связь пакетного корня — ⚠ у имени и текст проблемы', () => {
  const s = render({ state: st, envs: [brokenPackages], width: 100, height: 20, ...base });
  assert.ok(s.includes('nopkgs ⚠'), s);
  assert.ok(s.includes(t('ru', 'envs.problem.store', { v: 'npm' })), s);
});

test('пакета нет в реестре хранилища — ⚠ и список имён', () => {
  const s = render({ state: st, envs: [missingPackageEnv], width: 100, height: 20, ...base });
  assert.ok(s.includes('stale ⚠'), s);
  assert.ok(s.includes(t('ru', 'envs.problem.missing', { v: 'pi-zentui' })), s);
});

test('инфо-панель окружения: подсказка «C — создать копию»', () => {
  const s = render({ state: st, envs: [plain], width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'envs.hint.clone')), s);
});

const mainOutside: Environment = { name: 'agent', path: '/elsewhere/agent', main: true, details: details({ model: 'p/m' }) };
const mainInside: Environment = { name: 'dev', path: '/root/dev', main: true, details: details() };

test('основная запись вне корня — в списке ярлык, а не имя каталога', () => {
  const s = render({ state: st, envs: [mainOutside, plain], width: 80, height: 16, ...base });
  assert.ok(s.includes(t('ru', 'envs.main')), s);
  assert.equal(s.includes(' agent'), false, s); // имя каталога в списке не показывается
});

test('основная запись внутри корня — своё имя и пометка «основной»', () => {
  const s = render({ state: st, envs: [mainInside], width: 80, height: 16, ...base });
  assert.ok(s.includes(`dev · ${t('ru', 'envs.row-main')}`), s);
});

test('инфо-панель основной записи — строка о том, что это основной агент', () => {
  const s = render({ state: st, envs: [mainOutside], width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'envs.main-note')), s);
  assert.ok(s.includes('/elsewhere/agent'), s);
});

test('кадр с основной записью: ровно height строк и не шире width (1- и 2-клеточный терминал)', () => {
  for (const width of [40, 62, 80]) {
    const height = 16;
    const s = render({ state: { ...st, selected: 0 }, envs: [mainOutside, mainInside], width, height, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, height, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `видимая ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('кадр с основной записью: средняя граница на колонке leftWidth+2 на обеих моделях терминала', () => {
  for (const width of [62, 80]) {
    const L = computeLayout({ width, height: 20 });
    const mid = L.leftWidth + 2;
    const s = render({ state: { ...st, selected: 0 }, envs: [mainOutside], width, height: 20, ...base });
    const lines = s.split('\n');
    const contentRows = frameCtx({ state: { ...st, selected: 0 }, envs: [mainOutside], root: '/root', width, height: 20, useColor: false }).contentRows;
    for (let i = 2; i < 2 + contentRows; i++) {
      assert.equal(borderCols(lines[i], () => 1, width)[1], mid, `1-клеточный w=${width} r=${i}: ${JSON.stringify(lines[i])}`);
      assert.equal(borderCols(lines[i], wide, width)[1], mid, `2-клеточный w=${width} r=${i}: ${JSON.stringify(lines[i])}`);
    }
  }
});

const linkedRoots: Environment = {
  name: 'sharedpkgs',
  path: '/root/sharedpkgs',
  details: details({ rootLinks: { npm: 'linked', git: 'linked', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, modelsLink: 'linked' }),
};

test('инфо-панель: каталог пакетов из хранилища', () => {
  const s = render({ state: st, envs: [linkedRoots], width: 100, height: 20, ...base });
  assert.ok(s.includes(t('ru', 'envs.pkgs', { v: t('ru', 'envs.pkgs-store') })), s);
});

test('инфо-панель: свои пакетные корни строки не показывают', () => {
  const s = render({ state: st, envs: [plain], width: 100, height: 20, ...base });
  assert.equal(s.includes(t('ru', 'envs.pkgs', { v: t('ru', 'envs.pkgs-store') })), false, s);
});

// ─── Подсказка конфликта артефактов (карточка b96e85d3, follow-up b975de9f) ───
// Строка «артефакты не переехали» перечисляет только имена: без подсказки пользователь не
// знает, где копия и что снимает метку (`R` чинит только связи). Вкладка «Окружения» в
// одноколоночной раскладке инфо-панель не рисует (закреплено PTY-фазой narrow), поэтому
// видимость подсказки проверяется в двухколоночной раскладке, а одноколоночная — на уровне
// секции (перенос по ctx.inner) и инвариантом кадра на обеих раскладках.

const conflictEnv: Environment = {
  name: 'conflict', path: '/root/conflict',
  details: details({
    artifactConflicts: ['skills/e2e'],
    storeDir: '/root/.store',
    rootLinks: { npm: 'off', git: 'off', extensions: 'off', skills: 'linked', prompts: 'off', themes: 'off', agents: 'off' },
  }),
};

function hintPieces(width: number, height: number, lang = 'ru'): string[] {
  const hint = t(lang, 'envs.problem.artifact.hint', { v: '/root/.store' });
  return wrapVisible(hint, computeLayout({ width, height }).rightWidth);
}

test('конфликт артефактов — подсказка видна: где копия и что снимает метку (ru)', () => {
  const s = render({ state: st, envs: [conflictEnv], width: 100, height: 24, ...base });
  assert.ok(s.includes('conflict ⚠'), s);
  assert.ok(s.includes(t('ru', 'envs.problem.artifact', { v: 'skills/e2e' })), s);
  const pieces = hintPieces(100, 24);
  assert.ok(pieces.length > 1, 'подсказка длиннее колонки — обязана переноситься');
  for (const piece of pieces) assert.ok(s.includes(piece), `кусок «${piece}» не найден в кадре`);
});

test('конфликт артефактов — подсказка на английском (en)', () => {
  const s = render({ state: { ...st, language: 'en' }, envs: [conflictEnv], width: 100, height: 24, ...base });
  const hint = t('en', 'envs.problem.artifact.hint', { v: '/root/.store' });
  for (const piece of wrapVisible(hint, computeLayout({ width: 100, height: 24 }).rightWidth)) {
    assert.ok(s.includes(piece), `кусок «${piece}» не найден в кадре`);
  }
});

test('одноколоночная раскладка: подсказка секции переносится по ctx.inner и сливается в левую колонку', () => {
  const ctx = sectionCtx(st, 50, 24, [conflictEnv]);
  assert.equal(ctx.twoCol, false, 'w=50 — раскладка не одноколоночная');
  const sec = renderEnvList([conflictEnv], st, ctx, 0);
  const hint = t('ru', 'envs.problem.artifact.hint', { v: '/root/.store' });
  const pieces = wrapVisible(hint, ctx.inner);
  assert.ok(pieces.length > 1, 'подсказка длиннее внутренней ширины — обязана переноситься');
  // Слияние: все строки правой колонки после слияния живут в левой.
  assert.ok(sec.right.length > 0, 'в фикстуре есть инфо-панель — правая колонка непуста до слияния');
  for (const line of sec.right) {
    assert.ok(sec.left.includes(line), `строка правой колонки «${line}» не перенесена в левую`);
  }
  for (const piece of pieces) {
    assert.ok(sec.left.includes(piece), `кусок «${piece}» не найден в левой колонке секции`);
  }
});

// Карточка «Инфо-панель вкладки «Окружения» в одноколоночной раскладке»: без слияния
// вся инфо-панель проблем была невидима в узком терминале — кадр обязан её показывать.
test('одноколоночный кадр (40/50): подсказка конфликта видна в кадре, инварианты держатся', () => {
  const hint = t('ru', 'envs.problem.artifact.hint', { v: '/root/.store' });
  for (const width of [40, 50]) {
    const height = 30;
    const s = render({ state: st, envs: [conflictEnv], width, height, ...base });
    const pieces = wrapVisible(hint, width - 2);
    assert.ok(pieces.length > 1, `w=${width}: подсказка длиннее внутренней ширины`);
    for (const piece of pieces) {
      assert.ok(s.includes(piece), `w=${width}: кусок «${piece}» не найден в кадре`);
    }
    const lines = s.split('\n');
    assert.equal(lines.length, height, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `видимая ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

test('конфликта нет — подсказки нет', () => {
  const s = render({ state: st, envs: [plain], width: 100, height: 24, ...base });
  for (const piece of hintPieces(100, 24)) {
    assert.equal(s.includes(piece), false, `кусок «${piece}» не должен появляться без конфликта`);
  }
});

test('кадр с конфликтом артефактов: ровно height строк и не шире width (40/62/80, обе раскладки)', () => {
  for (const width of [40, 62, 80]) {
    const height = 16;
    const s = render({ state: st, envs: [conflictEnv], width, height, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, height, `width=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `видимая ширина w=${width}: ${JSON.stringify(line)}`);
    }
  }
});

// ─── Перенос строк проблем вместо усечения (карточка fa7f6fc2, follow-up b96e85d3) ───
// Строки envProblems печатались сырым right.push: padRight резал их по ширине колонки,
// и длинный текст ошибки JSON.parse (сниппет содержимого), списки mcpSkipped и
// missingPackages теряли хвост. Тот же класс, что закрыт для ext/mcp/create: перенос
// через pushInfoLine по ширине панели (двухколоночная — правая колонка, одноколоночная —
// ctx.inner с слиянием в левую).

// Реалистичный текст ошибки: V8 включает сниппет содержимого — легко > 40 клеток.
// Хвост «КОНЕЦСНИППЕТА» — одиночное слово, видимое только при верном переносе.
const LONG_PARSE_ERR = 'Expected property name or \'}\' in JSON at position 42 (line 1 column 43) ' + '"packages": ["npm:pi-zentui", "npm:pi-env-showcase-extensions"]' + 'x'.repeat(60) + ' КОНЕЦСНИППЕТА';
const longErrEnv: Environment = { name: 'longerr', path: '/root/longerr', details: details({ settingsError: LONG_PARSE_ERR }) };
const longMissingEnv: Environment = {
  name: 'stalelong', path: '/root/stalelong',
  details: details({ rootLinks: { npm: 'linked', git: 'linked', extensions: 'off', skills: 'off', prompts: 'off', themes: 'off', agents: 'off' }, missingPackages: ['pi-zentui', 'pi-env-showcase-extensions', 'pi-obsidian-vault', 'pi-paseo-plugin', 'pi-demo-pack'] }),
};
const longSkippedEnv: Environment = {
  name: 'skipmany', path: '/root/skipmany',
  details: details({ mcpError: 'не парсится', mcpSkipped: ['alpha-server', 'beta-server', 'gamma-server', 'delta-server', 'epsilon-server'] }),
};

// Двухколоночная раскладка: все куски перенесённой строки видны в правой колонке,
// ни одна строка не шире её (усечение потеряло бы хвост — куски не совпали бы).
function assertProblemsWrapped(width: number, envs: Environment[], texts: string[]): void {
  const ctx = sectionCtx(st, width, 24, envs);
  assert.equal(ctx.twoCol, true, `w=${width}: раскладка не двухколоночная`);
  const sec = renderEnvList(envs, st, ctx, 0);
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

// Одноколоночная раскладка: перенос идёт по ctx.inner, строки сливаются в левую колонку.
function assertProblemsWrappedNarrow(width: number, envs: Environment[], texts: string[]): void {
  const ctx = sectionCtx(st, width, 24, envs);
  assert.equal(ctx.twoCol, false, `w=${width}: раскладка не одноколоночная`);
  const sec = renderEnvList(envs, st, ctx, 0);
  for (const text of texts) {
    for (const piece of wrapVisible(text, ctx.inner)) {
      assert.ok(sec.left.includes(piece), `w=${width}: кусок «${piece}» строки «${text}» не найден в левой колонке`);
    }
  }
}

test('длинная ошибка settings.json переносится в инфо-панели, а не обрезается (90/72)', () => {
  const text = t('ru', 'envs.problem.settings', { v: LONG_PARSE_ERR });
  for (const width of [90, 72]) assertProblemsWrapped(width, [longErrEnv], [text]);
});

test('длинный список missingPackages и mcpSkipped переносится (90/72)', () => {
  const missing = t('ru', 'envs.problem.missing', { v: longMissingEnv.details.missingPackages.join(', ') });
  const skipped = t('ru', 'envs.problem.mcp-skipped', { v: longSkippedEnv.details.mcpSkipped.join(', ') });
  for (const width of [90, 72]) {
    assertProblemsWrapped(width, [longMissingEnv], [missing]);
    assertProblemsWrapped(width, [longSkippedEnv], [skipped]);
  }
});

test('одноколоночная раскладка: строки проблем переносятся по ctx.inner и сливаются в левую (50/40)', () => {
  const text = t('ru', 'envs.problem.settings', { v: LONG_PARSE_ERR });
  const missing = t('ru', 'envs.problem.missing', { v: longMissingEnv.details.missingPackages.join(', ') });
  for (const width of [50, 40]) {
    assertProblemsWrappedNarrow(width, [longErrEnv], [text]);
    assertProblemsWrappedNarrow(width, [longMissingEnv], [missing]);
  }
});

test('кадр с длинной проблемой: перенос не ломает рамку, хвост виден (90/72/50/40)', () => {
  for (const width of [90, 72, 50, 40]) {
    const height = 30;
    const s = render({ state: st, envs: [longErrEnv], width, height, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, height, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
    assert.ok(s.includes('КОНЕЦСНИППЕТА'), `w=${width}: хвост строки проблемы обрезан`);
  }
});

test('суб-экран «Клонирование»: строки проблемы источника переносятся, а не обрезаются', () => {
  const text = t('ru', 'envs.problem.settings', { v: LONG_PARSE_ERR });
  // Двухколоночная: куски в правой колонке.
  const ctx2 = sectionCtx(st, 90, 24, [longErrEnv]);
  const sec2 = renderCloneTab(freshClone('longerr', '/root/longerr', 'ru'), longErrEnv, ctx2);
  for (const piece of wrapVisible(text, ctx2.L.rightWidth)) {
    assert.ok(sec2.right.includes(piece), `кусок «${piece}» не найден в правой колонке клон-субэкрана`);
  }
  // Одноколоночная: перенос по ctx.inner, слияние в левую.
  const ctx1 = sectionCtx(st, 50, 24, [longErrEnv]);
  const sec1 = renderCloneTab(freshClone('longerr', '/root/longerr', 'ru'), longErrEnv, ctx1);
  for (const piece of wrapVisible(text, ctx1.inner)) {
    assert.ok(sec1.left.includes(piece), `кусок «${piece}» не найден в левой колонке клон-субэкрана`);
  }
});

// ─── Перенос строки envs.path вместо усечения (карточка ef677205, follow-up fa7f6fc2) ───
// Путь печатался сырым right.push в трёх местах (renderEnvList, renderCloneTab,
// renderTrashTab): padRight резал его по ширине колонки, и хвост глубокого каталога
// (PI_ENV_ROOT вне корня) терялся. Тот же класс, что закрыт для строк проблем выше:
// перенос через pushInfoLine по ширине панели.

// Хвост «КОНЕЦПУТИ» — отдельное слово (пробел перед ним, как у КОНЕЦСНИППЕТА): перенос
// не рвёт слово пополам, и оно видно в кадре только при верном переносе.
const LONG_PATH = '/root/' + 'deep-dir/'.repeat(12) + 'x'.repeat(20) + ' КОНЕЦПУТИ';
const longPathEnv: Environment = { name: 'deeppath', path: LONG_PATH, details: details() };

test('длинный путь переносится в инфо-панели вкладки, а не обрезается (90/72)', () => {
  const text = t('ru', 'envs.path', { v: LONG_PATH });
  for (const width of [90, 72]) assertProblemsWrapped(width, [longPathEnv], [text]);
});

test('одноколоночная раскладка: путь переносится по ctx.inner и сливается в левую (50/40)', () => {
  const text = t('ru', 'envs.path', { v: LONG_PATH });
  for (const width of [50, 40]) assertProblemsWrappedNarrow(width, [longPathEnv], [text]);
});

test('кадр с длинным путём: перенос не ломает рамку, хвост виден (90/72/50/40)', () => {
  for (const width of [90, 72, 50, 40]) {
    const height = 30;
    const s = render({ state: st, envs: [longPathEnv], width, height, ...base });
    const lines = s.split('\n');
    assert.equal(lines.length, height, `w=${width}`);
    for (const line of lines) {
      assert.equal(lastCol(line, () => 1, width), width, `1-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(lastCol(line, wide, width), width, `2-клеточный w=${width}: ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line) <= width, true, `ширина w=${width}: ${JSON.stringify(line)}`);
    }
    assert.ok(s.includes('КОНЕЦПУТИ'), `w=${width}: хвост пути обрезан`);
  }
});

test('суб-экран «Клонирование»: путь источника переносится, а не обрезается', () => {
  const text = t('ru', 'envs.path', { v: LONG_PATH });
  // Двухколоночная: куски в правой колонке.
  const ctx2 = sectionCtx(st, 90, 24, [longPathEnv]);
  const sec2 = renderCloneTab(freshClone('deeppath', LONG_PATH, 'ru'), longPathEnv, ctx2);
  for (const piece of wrapVisible(text, ctx2.L.rightWidth)) {
    assert.ok(sec2.right.includes(piece), `кусок «${piece}» не найден в правой колонке клон-субэкрана`);
  }
  // Одноколоночная: перенос по ctx.inner, слияние в левую.
  const ctx1 = sectionCtx(st, 50, 24, [longPathEnv]);
  const sec1 = renderCloneTab(freshClone('deeppath', LONG_PATH, 'ru'), longPathEnv, ctx1);
  for (const piece of wrapVisible(text, ctx1.inner)) {
    assert.ok(sec1.left.includes(piece), `кусок «${piece}» не найден в левой колонке клон-субэкрана`);
  }
});

test('суб-экран «Корзина»: путь записи переносится, а не обрезается', () => {
  const text = t('ru', 'envs.path', { v: LONG_PATH });
  const entry: TrashEntry = { dirName: 'deeppath@1700000000000', name: 'deeppath', ts: 1700000000000, path: LONG_PATH, kind: 'dir' };
  // Двухколоночная: куски в правой колонке, строки не шире её.
  const ctx = sectionCtx(st, 90, 24, [longPathEnv]);
  assert.equal(ctx.twoCol, true);
  const sec = renderTrashTab(freshTrash(), [entry], ctx);
  for (const piece of wrapVisible(text, ctx.L.rightWidth)) {
    assert.ok(sec.right.includes(piece), `кусок «${piece}» не найден в правой колонке корзины`);
  }
  assert.ok(
    sec.right.every((l) => visibleWidth(l) <= ctx.L.rightWidth),
    `строка инфо-панели корзины шире правой колонки (${ctx.L.rightWidth})`,
  );
});
