import { test } from 'node:test';
import assert from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { artifactComposition, compVictims, openComposeTarget, type ArtifactCompItem } from '../src/composition.js';
import type { Environment } from '../src/environments.js';
import type { ArtifactRoot } from '../src/store.js';

const ROOTS: ArtifactRoot[] = ['extensions', 'skills', 'prompts', 'themes', 'agents'];

/** Песочница: общий каталог с предметами каждого корня. */
function sandbox(dir: string): string {
  const store = join(dir, '.store');
  mkdirSync(join(store, 'extensions'), { recursive: true });
  writeFileSync(join(store, 'extensions', 'alpha.ts'), 'a');
  mkdirSync(join(store, 'extensions', 'beta'), { recursive: true });
  writeFileSync(join(store, 'extensions', 'beta', 'index.ts'), 'b');
  mkdirSync(join(store, 'skills', 'gamma'), { recursive: true });
  writeFileSync(join(store, 'skills', 'gamma', 'SKILL.md'), 'g');
  writeFileSync(join(store, 'skills', 'top.md'), 't');
  mkdirSync(join(store, 'skills', 'nested', 'inner'), { recursive: true });
  writeFileSync(join(store, 'skills', 'nested', 'inner', 'SKILL.md'), 'n');
  mkdirSync(join(store, 'prompts'), { recursive: true });
  writeFileSync(join(store, 'prompts', 'p1.md'), 'p');
  mkdirSync(join(store, 'themes'), { recursive: true });
  writeFileSync(join(store, 'themes', 't1.json'), '{}');
  mkdirSync(join(store, 'agents'), { recursive: true });
  writeFileSync(join(store, 'agents', 'a1.md'), 'agent');
  return store;
}

/** Окружение с заданными связями корней (остальные — `off`) и своим settings.json. */
function linkedEnv(dir: string, name: string, linked: ArtifactRoot[], settings: Record<string, unknown>): Environment {
  const path = join(dir, name);
  mkdirSync(path, { recursive: true });
  for (const r of linked) symlinkSync(join(dir, '.store', r), join(path, r), 'dir');
  writeFileSync(join(path, 'settings.json'), JSON.stringify(settings));
  const rootLinks = Object.fromEntries(ROOTS.map((r) => [r, linked.includes(r) ? 'linked' : 'off'])) as Environment['details']['rootLinks'];
  return {
    name, path,
    details: {
      hasSettings: true, model: null, tools: [], skills: [], packages: [], mcp: [],
      settingsError: null, mcpError: null, mcpSkipped: [], modelsLink: 'off',
      rootLinks, missingPackages: [], artifactConflicts: [], storeDir: null,
    },
  };
}

test('artifactComposition: предметы всех корней, видимость и снятия по окружениям', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picomp-'));
  try {
    const store = sandbox(dir);
    const e0 = linkedEnv(dir, 'e0', ['extensions', 'skills'], { skills: ['-skills/gamma'] });
    const e1 = linkedEnv(dir, 'e1', ['extensions', 'skills'], {});
    const comp = artifactComposition([e0, e1], store);
    // Порядок: корни ARTIFACT_ROOTS, внутри — сортировка artifactItems
    const items = comp.map((c) => `${c.root}:${c.item}`);
    assert.deepEqual(items, [
      'extensions:alpha.ts', 'extensions:beta/index.ts',
      'skills:gamma', 'skills:nested/inner', 'skills:top.md',
      'prompts:p1.md', 'themes:t1.json', 'agents:a1.md',
    ]);
    const gamma = comp.find((c) => c.root === 'skills' && c.item === 'gamma')!;
    // e0 снял скилл `-`-записью, e1 видит; objectForm пуста, предмет управляем
    assert.deepEqual(gamma.visible, ['e1']);
    assert.deepEqual(gamma.disabled, [{ env: 'e0', via: ['entry'] }]);
    assert.deepEqual(gamma.objectForm, []);
    assert.equal(gamma.manageable, true);
    const alpha = comp.find((c) => c.root === 'extensions' && c.item === 'alpha.ts')!;
    assert.deepEqual(alpha.visible, ['e0', 'e1'], 'никто не снимал — видят все связанные');
    assert.deepEqual(alpha.disabled, []);
    // вложенный скилл — предмет так, как его матчит pi
    const inner = comp.find((c) => c.root === 'skills' && c.item === 'nested/inner')!;
    assert.deepEqual(inner.visible, ['e0', 'e1']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('artifactComposition: неразобранная !-запись корня → окружение в opaque (on-жертва)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picomp-'));
  try {
    const store = sandbox(dir);
    // extglob-маску pi-env не разбирает: она могла бы снять ЛЮБОЙ предмет корня, поэтому
    // окружение входит в opaque каждого предмета этого корня и остаётся видимым
    const e0 = linkedEnv(dir, 'e0', ['skills'], { skills: ['!skills/@(ga|mma)'] });
    const e1 = linkedEnv(dir, 'e1', ['skills'], { skills: ['-skills/gamma'] });
    const comp = artifactComposition([e0, e1], store);
    const gamma = comp.find((c) => c.root === 'skills' && c.item === 'gamma')!;
    assert.deepEqual(gamma.visible, ['e0'], 'маска не разбирается — предмет считается видимым');
    assert.deepEqual(gamma.disabled, [{ env: 'e1', via: ['entry'] }]);
    assert.deepEqual(gamma.opaque, ['e0'], 'неразобранная маска — в on-жертвы');
    // opaque — у всех предметов корня: маска могла задевать любой из них
    for (const it of comp.filter((c) => c.root === 'skills')) assert.deepEqual(it.opaque, ['e0']);
    // маска одного корня не касается предметов другого
    const alpha = comp.find((c) => c.root === 'extensions')!;
    assert.deepEqual(alpha.opaque, [], 'маска корня skills не входит в opaque предметов extensions');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('artifactComposition: `+`-запись предмета исключает opaque-окружение из on-жертв (находка 1 ревью c446cdf)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picomp-'));
  try {
    const store = sandbox(dir);
    // e0: extglob-маска + `+`-запись gamma — состояние после on-операции экрана состава
    // (он сам дописывает `+` opaque-окружению) или после отметки формы (compositionOf пишет
    // `+` отмеченному при маске). setItemGlobal при hasPlus записи не меняет — очередь
    // пропускает такое окружение, и обещать его жертвой on значило бы обещать больше записи.
    const e0 = linkedEnv(dir, 'e0', ['skills'], { skills: ['!skills/@(ga|mma)', '+skills/gamma'] });
    const e1 = linkedEnv(dir, 'e1', ['skills'], { skills: ['-skills/gamma'] });
    const comp = artifactComposition([e0, e1], store);
    const gamma = comp.find((c) => c.root === 'skills' && c.item === 'gamma')!;
    assert.deepEqual(gamma.visible, ['e0'], 'маска не разбирается, `+` включает — предмет видим');
    assert.deepEqual(gamma.opaque, [], '`+`-запись предмета: дописывать `+` вслепую нечего — очередь бы пропустила');
    assert.deepEqual(compVictims(gamma, true), ['e1'], 'on-жертвы — только снявший');
    // off-жертва остаётся: очередь дописывает `-` даже при forced-`+` (запись изменится)
    assert.deepEqual(compVictims(gamma, false), ['e0']);
    // Фильтр per-item: та же маска для предмета БЕЗ `+`-записи — жертва (маска могла задевать)
    const top = comp.find((c) => c.root === 'skills' && c.item === 'top.md')!;
    assert.deepEqual(top.opaque, ['e0'], 'для предмета без `+`-записи маска остаётся жертвой');
    assert.deepEqual(compVictims(top, true), ['e0']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('artifactComposition: !glob — механизм снятия `glob` (a4)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picomp-'));
  try {
    const store = sandbox(dir);
    const e0 = linkedEnv(dir, 'e0', ['skills'], { skills: ['!skills/gamma*'] });
    const comp = artifactComposition([e0], store);
    const gamma = comp.find((c) => c.root === 'skills' && c.item === 'gamma')!;
    assert.deepEqual(gamma.visible, []);
    assert.deepEqual(gamma.disabled, [{ env: 'e0', via: ['glob'] }]);
    // top.md маской не задевается
    const top = comp.find((c) => c.root === 'skills' && c.item === 'top.md')!;
    assert.deepEqual(top.visible, ['e0']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('artifactComposition: object-форма — видима, в жертвы не входит (a3)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picomp-'));
  try {
    const store = sandbox(dir);
    // Deprecated skills-объект: pi мигрирует его сам при загрузке и показывает предметы
    const e0 = linkedEnv(dir, 'e0', ['skills'], { skills: { customDirectories: ['/x'] } });
    const comp = artifactComposition([e0], store);
    const gamma = comp.find((c) => c.root === 'skills' && c.item === 'gamma')!;
    assert.deepEqual(gamma.visible, ['e0'], 'object-форма видима (pi мигрирует и показывает)');
    assert.deepEqual(gamma.objectForm, ['e0']);
    assert.deepEqual(gamma.disabled, []);
    // состав туда не пишется: object-форма не жертва ни в одну сторону
    assert.deepEqual(compVictims(gamma, false), []);
    assert.deepEqual(compVictims(gamma, true), []);
    // жертв нет в обе стороны — Enter молчит
    assert.equal(openComposeTarget(gamma), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('artifactComposition: agents/ — виден всем связанным, manageable false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picomp-'));
  try {
    const store = sandbox(dir);
    // pi не читает settings.agents: запись снятия ничего не снимает
    const e0 = linkedEnv(dir, 'e0', ['agents'], { agents: ['-agents/a1.md'] });
    const comp = artifactComposition([e0], store);
    const a1 = comp.find((c) => c.root === 'agents')!;
    assert.deepEqual(a1.visible, ['e0']);
    assert.deepEqual(a1.disabled, []);
    assert.equal(a1.manageable, false, 'agents/ делится каталогом целиком — отметка не открывается');
    assert.equal(openComposeTarget(a1), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('artifactComposition: несвязанный корень не получает состав хранилища', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picomp-'));
  try {
    const store = sandbox(dir);
    // e0: skills НЕ связан (свои файлы), extensions связан
    const e0 = linkedEnv(dir, 'e0', ['extensions'], {});
    const comp = artifactComposition([e0], store);
    const gamma = comp.find((c) => c.root === 'skills' && c.item === 'gamma')!;
    assert.deepEqual(gamma.visible, [], 'корень вне связи — предмет хранилища не виден и не снимается');
    assert.deepEqual(gamma.disabled, []);
    const alpha = comp.find((c) => c.root === 'extensions' && c.item === 'alpha.ts')!;
    assert.deepEqual(alpha.visible, ['e0']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('compVictims: on — снявшие плюс opaque-маски, off — видящие минус object-форма', () => {
  const item: ArtifactCompItem = {
    root: 'skills', item: 'gamma',
    visible: ['e0', 'e1', 'e2'], disabled: [{ env: 'e3', via: ['entry'] }],
    objectForm: ['e1'], opaque: ['e4', 'e3'], manageable: true,
  };
  // on: жертвы — снявшие (e3) и окружения с неразобранной маской (e4; e3 уже в списке — дубля нет):
  // очередь дописывает `+` вслепую и тем, у кого маска могла не задевать предмет — записи меняются у обоих
  assert.deepEqual(compVictims(item, true), ['e3', 'e4'], 'on: жертвы — снявшие + opaque без дублей');
  assert.deepEqual(compVictims(item, false), ['e0', 'e2'], 'off: жертвы — видящие без object-формы');
  // object-форма не жертва ни в одну сторону (очередь её пропускает)
  assert.ok(!compVictims(item, true).includes('e1') && !compVictims(item, false).includes('e1'));
});

test('openComposeTarget: цель — противоположность текущему состоянию', () => {
  const base = {
    root: 'skills' as const, item: 'gamma', manageable: true, objectForm: [] as string[], opaque: [] as string[],
    visible: [] as string[], disabled: [] as Array<{ env: string; via: Array<'glob' | 'entry'> }>,
  };
  // Никто не снимал → цель off (скрыть во всех связанных)
  assert.equal(openComposeTarget({ ...base, visible: ['e0', 'e1'] }), false);
  // Снят хотя бы где-то → цель on (включить во всех)
  assert.equal(openComposeTarget({ ...base, visible: ['e0'], disabled: [{ env: 'e1', via: ['entry'] }] }), true);
});

test('openComposeTarget: нет жертв — null (Enter молчит)', () => {
  const base = {
    root: 'skills' as const, item: 'gamma', manageable: true, objectForm: [] as string[], opaque: [] as string[],
    visible: [] as string[], disabled: [] as Array<{ env: string; via: Array<'glob' | 'entry'> }>,
  };
  // Пустой предмет (нет связанных окружений)
  assert.equal(openComposeTarget({ ...base }), null);
  // Все видящие — в object-форме: off-жертв нет, on-жертв (снявших) тоже нет
  assert.equal(openComposeTarget({ ...base, visible: ['e0'], objectForm: ['e0'] }), null);
});
