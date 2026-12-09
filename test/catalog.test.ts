import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listProviders, listCustomTools, listPackages, listRegistryPackages, listSkills, parseOutdated, interpretOutdated, parsePackageCatalog, normalizePkgSource, filterPackages, type PkgItem } from '../src/catalog.js';
import { loadCatalog } from '../src/catalog.js';

function makeAgentDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pi-env-test-'));
  return dir;
}

test('listProviders: объединяет models.json и models-store.json', () => {
  const dir = makeAgentDir();
  try {
    writeFileSync(
      join(dir, 'models.json'),
      JSON.stringify({
        providers: {
          cpp: { models: [{ id: 'Qwen3.8-27B' }, { id: 'Zed-1' }] },
          local: { models: [{ id: 'Qwen3.6-35B-A3B-FP8' }] },
        },
      }),
    );
    writeFileSync(
      join(dir, 'models-store.json'),
      JSON.stringify({
        llama: { models: [{ id: 'Kwaipilot_KAT-Coder-V2.5', name: 'Kwaipilot' }] },
        // дублирующийся провайдер — модель добавляется один раз
        cpp: { models: [{ id: 'Qwen3.8-27B' }, { id: 'Bonsai-2' }] },
      }),
    );
    const providers = listProviders(dir);
    assert.deepEqual(
      providers.map((p) => p.name),
      ['cpp', 'llama', 'local'],
    );
    const cpp = providers.find((p) => p.name === 'cpp')!;
    assert.deepEqual(
      cpp.models.map((m) => m.id),
      ['Bonsai-2', 'Qwen3.8-27B', 'Zed-1'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('listProviders: отсутствующие файлы — пустой список', () => {
  const dir = makeAgentDir();
  try {
    assert.deepEqual(listProviders(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('listProviders: битый JSON пропускается, читаемый остаётся', () => {
  const dir = makeAgentDir();
  try {
    writeFileSync(join(dir, 'models.json'), '{не json');
    writeFileSync(
      join(dir, 'models-store.json'),
      JSON.stringify({ openai: { models: [{ id: 'gpt-4o' }] } }),
    );
    const providers = listProviders(dir);
    assert.deepEqual(providers.map((p) => p.name), ['openai']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

// Терпимость — политика читателя pi-env, а не свойство файлов пи: сам pi строг
// (эмпирически pi 1.8.0: Warning и файл считается пустым).
test('listProviders: trailing commas в каталоге допустимы', () => {
  const dir = makeAgentDir();
  try {
    writeFileSync(
      join(dir, 'models.json'),
      '{"providers": {"cpp": {"models": [{"id": "Bonsai-2"},],},},}',
    );
    const providers = listProviders(dir);
    assert.deepEqual(providers.map((p) => p.name), ['cpp']);
    assert.deepEqual(providers[0].models.map((m) => m.id), ['Bonsai-2']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
});

test('listCustomTools: файлы из extensions/ (директории пропускаются)', () => {
  const dir = makeAgentDir();
  try {
    mkdirSync(join(dir, 'extensions', 'subdir'), { recursive: true });
    writeFileSync(join(dir, 'extensions', 'searxng-search.ts'), '');
    writeFileSync(join(dir, 'extensions', 'notes.txt'), '');
    const tools = listCustomTools(dir);
    assert.deepEqual(
      tools.map((t) => t.name),
      ['notes.txt', 'searxng-search.ts'],
    );
    assert.ok(tools.every((t) => t.path.startsWith(dir)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makePkg(base: string, pkgDir: string, pkg: object): string {
  const path = join(base, pkgDir);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'package.json'), JSON.stringify(pkg));
  return path;
}

test('listPackages: npm- и локальные источники, поле pi', () => {
  const dir = makeAgentDir();
  try {
    makePkg(join(dir, 'npm', 'node_modules'), 'pkg-a', {
      name: 'pkg-a',
      version: '1.2.3',
      description: 'Тестовый пакет',
      pi: { extensions: ['./index.ts'], skills: ['./skills'] },
    });
    const localPath = makePkg(dir, 'local-pkg', { name: 'local-pkg', pi: { extensions: ['./exts'] } });
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ packages: ['npm:pkg-a', localPath, 'npm:missing-pkg'] }),
    );
    const pkgs = listPackages(dir);
    assert.deepEqual(
      pkgs.map((p) => p.name),
      ['local-pkg', 'pkg-a'],
    );
    const a = pkgs.find((p) => p.name === 'pkg-a')!;
    assert.equal(a.source, 'npm:pkg-a');
    assert.deepEqual(a.extensions, ['./index.ts']);
    assert.deepEqual(a.skills, ['./skills']);
    assert.equal(a.version, '1.2.3');
    assert.equal(a.description, 'Тестовый пакет');
    const l = pkgs.find((p) => p.name === 'local-pkg')!;
    assert.equal(l.version, null);
    assert.equal(l.description, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// pi кладёт пакет в npm/node_modules/<имя без версии>, и имя со scope — часть имени:
// npm:pkg-a@1.2.3 ищет node_modules/pkg-a@1.2.3 — пакет с закреплённой версией
// исчезал бы из вкладки «Расширения» (и из её счётчиков).
test('listPackages: объявление npm с версией и scoped-имя находят тот же node_modules', () => {
  const dir = makeAgentDir();
  try {
    makePkg(join(dir, 'npm', 'node_modules'), 'pkg-a', { name: 'pkg-a', version: '1.0.0' });
    makePkg(join(dir, 'npm', 'node_modules', '@sfroment'), 'pkg-b', { name: '@sfroment/pkg-b', version: '2.0.0' });
    writeFileSync(join(dir, 'settings.json'),
      JSON.stringify({ packages: ['npm:pkg-a@1.0.0', 'npm:@sfroment/pkg-b@^2.0'] }));
    const pkgs = listPackages(dir);
    assert.equal(pkgs.length, 2);
    const a = pkgs.find((p) => p.name === 'pkg-a')!;
    assert.equal(a.source, 'npm:pkg-a@1.0.0');
    assert.equal(a.path, join(dir, 'npm', 'node_modules', 'pkg-a'));
    const b = pkgs.find((p) => p.name === '@sfroment/pkg-b')!;
    assert.equal(b.path, join(dir, 'npm', 'node_modules', '@sfroment', 'pkg-b'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Реестр хранилища обязан показываться ЦЕЛИКОМ: объявление, пережившее удаление файлов
// (сбой `pi install`, ручная чистка дерева, переезд `PI_ENV_STORE`), лежало в settings.json
// без строки вкладки — ни `X`, ни `⚠`, ни счётчика.
test('listRegistryPackages: объявление без файлов получает строку с missing', () => {
  const dir = makeAgentDir();
  try {
    makePkg(join(dir, 'npm', 'node_modules'), 'pkg-a', { name: 'pkg-a', version: '1.0.0' });
    // каталог есть, манифеста нет (оборванный `pi install`) — пакет тоже неразбираем
    mkdirSync(join(dir, 'npm', 'node_modules', 'pkg-nomanifest'), { recursive: true });
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({
      packages: ['npm:pkg-a', 'npm:pkg-gone', 'npm:@scope/pkg-gone@1.2.3', 'npm:pkg-nomanifest'],
    }));
    const rows = listRegistryPackages(dir);
    assert.deepEqual(rows.map((r) => r.name),
      ['@scope/pkg-gone', 'pkg-a', 'pkg-gone', 'pkg-nomanifest']);
    const gone = rows.find((r) => r.name === 'pkg-gone')!;
    assert.equal(gone.missing, true);
    assert.equal(gone.source, 'npm:pkg-gone');
    // путь показывается в инфо-панели: там pi кладёт файлы пакета
    // путь относительный: абсолют не влезает в правую колонку, а адрес хранилища один
    assert.equal(gone.path, join('npm', 'node_modules', 'pkg-gone'));
    assert.equal(gone.version, null);
    // scope — часть имени пакета (pi считает так же), версия объявления — не часть имени
    assert.equal(rows.find((r) => r.source === 'npm:@scope/pkg-gone@1.2.3')!.name, '@scope/pkg-gone');
    assert.equal(rows.find((r) => r.name === 'pkg-a')!.missing, undefined);
    assert.equal(rows.find((r) => r.name === 'pkg-nomanifest')!.missing, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Терпимый разбор распространяется не только на источники, но и на список: `packageSourcesOf`
// читает тот же settings.json тем же терпимым читателем, поэтому trailing comma не уронит
// объявление из вкладки. Без кейса здесь утверждение «два слоя парсят одинаково» имело бы
// тест только на стороне источников (`store.test.ts`), а мутация «packageSourcesOf строгим»
// выжила бы (проверено: до правки один catalog.test.ts проходил бы с этой мутацией).
test('listRegistryPackages: trailing commas — список читает реестр тем же терпимым разбором', () => {
  const dir = makeAgentDir();
  try {
    writeFileSync(join(dir, 'settings.json'), '{"packages": ["npm:pkg-a",]}');
    const rows = listRegistryPackages(dir);
    assert.deepEqual(rows.map((r) => r.name), ['pkg-a'], 'запятая в конце — объявление перечислено');
    assert.equal(rows[0].missing, true, 'каталога пакета нет — строка честно говорит «нет файлов»');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Сравнение — по идентичности пакета, как у pi (`npm:pkg-a` и `npm:pkg-a@1.0.0` — один пакет),
// поэтому два пропавших объявления одного пакета не плодят две строки «нет файлов».
test('listRegistryPackages: два объявления одного пакета без файлов — одна строка', () => {
  const dir = makeAgentDir();
  try {
    writeFileSync(join(dir, 'settings.json'),
      JSON.stringify({ packages: ['npm:pkg-gone', 'npm:pkg-gone@1.0.0'] }));
    const rows = listRegistryPackages(dir);
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.equal(rows[0]!.missing, true);
    assert.equal(rows[0]!.source, 'npm:pkg-gone');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Файлы на месте у одного из двух объявлений одного пакета — это конфликт источников
// (`S` выбирает победителя), а не «нет файлов»: пометки ни у одной строки нет.
test('listRegistryPackages: конфликт объявлений с файлами — пометки «нет файлов» нет', () => {
  const dir = makeAgentDir();
  try {
    makePkg(join(dir, 'npm', 'node_modules'), 'pkg-a', { name: 'pkg-a', version: '1.0.0' });
    writeFileSync(join(dir, 'settings.json'),
      JSON.stringify({ packages: ['npm:pkg-a', 'npm:pkg-a@1.0.0'] }));
    const rows = listRegistryPackages(dir);
    assert.equal(rows.length, 2, JSON.stringify(rows));
    assert.ok(rows.every((r) => r.missing === undefined), JSON.stringify(rows));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// git-путь pi кладёт в `<agent>/git/<host>/<путь>`, и pi-env его не разрешает: пометка
// «нет файлов» для установленного git-пакета была бы неправдой. Локальный путь переустановить
// нечем. Поэтому такие объявления остаются как были — без строк и без пометок.
test('listRegistryPackages: git- и локальные объявления строк не получают', () => {
  const dir = makeAgentDir();
  try {
    mkdirSync(join(dir, 'git', 'github.com', 'x', 'pi-git-ext'), { recursive: true });
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({
      packages: ['git:github.com/x/pi-git-ext@v1', join(dir, 'gone-local'), 'npm:pkg-gone'],
    }));
    const rows = listRegistryPackages(dir);
    assert.deepEqual(rows.map((r) => r.source), ['npm:pkg-gone']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Частичные права: stat на ПОСЛЕДНЕМ компоненте не требует прав на цель, поэтому chmod 000 на
// каталог пакета, на `node_modules` или на корень `npm/` — не «нет файлов»: файлы могут быть на
// месте, просто нечитаемы, а подсказка переустановки (`pi install`) прав не чинит. Отсутствие
// (`missing`) обязано быть доказано (ENOENT), иначе строка врёт о причине и предложила бы
// бессильное средство. Под root права не работают — такой прогон там не выполняется.
test('listRegistryPackages: нечитаемый каталог — unreadable, а не missing (корень, node_modules, каталог пакета, манифест)', {
  skip: process.getuid?.() === 0 ? 'chmod 000 под root не работает' : false,
}, () => {
  const dir = makeAgentDir();
  const nm = join(dir, 'npm', 'node_modules');
  try {
    makePkg(nm, 'pkg-a', { name: 'pkg-a', version: '1.0.0' });
    makePkg(nm, 'pkg-b', { name: 'pkg-b', version: '1.0.0' });
    makePkg(nm, 'pkg-c', { name: 'pkg-c', version: '1.0.0' });
    mkdirSync(join(nm, 'pkg-gone'), { recursive: true }); // каталог без манифеста — отсутствие
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({
      packages: ['npm:pkg-a', 'npm:pkg-b', 'npm:pkg-c', 'npm:pkg-gone', 'npm:pkg-gone2'],
    }));
    const marks = (): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const r of listRegistryPackages(dir)) out[r.name] = r.unreadable === true ? 'unreadable' : r.missing === true ? 'missing' : 'ok';
      return out;
    };
    // контроль до поломки: установленный пакет без пометок, «пропавший» — missing
    assert.deepEqual(marks(), {
      'pkg-a': 'ok', 'pkg-b': 'ok', 'pkg-c': 'ok', 'pkg-gone': 'missing', 'pkg-gone2': 'missing',
    });
    // каталог пакета без прав: файлы могут быть на месте
    chmodSync(join(nm, 'pkg-b'), 0o000);
    // манифест без прав при читаемом каталоге — та же нечитаемость, а не отсутствие
    chmodSync(join(nm, 'pkg-c', 'package.json'), 0o000);
    assert.deepEqual(marks(), {
      'pkg-a': 'ok', 'pkg-b': 'unreadable', 'pkg-c': 'unreadable', 'pkg-gone': 'missing', 'pkg-gone2': 'missing',
    });
    chmodSync(join(nm, 'pkg-b'), 0o755);
    chmodSync(join(nm, 'pkg-c', 'package.json'), 0o644);
    // node_modules без прав: обход дерева закрыт — нечитаемы ВСЕ объявления
    chmodSync(nm, 0o000);
    assert.deepEqual(marks(), {
      'pkg-a': 'unreadable', 'pkg-b': 'unreadable', 'pkg-c': 'unreadable', 'pkg-gone': 'unreadable', 'pkg-gone2': 'unreadable',
    });
    chmodSync(nm, 0o755);
    // корень npm без прав: та же нечитаемость всего дерева
    chmodSync(join(dir, 'npm'), 0o000);
    assert.deepEqual(marks(), {
      'pkg-a': 'unreadable', 'pkg-b': 'unreadable', 'pkg-c': 'unreadable', 'pkg-gone': 'unreadable', 'pkg-gone2': 'unreadable',
    });
    chmodSync(join(dir, 'npm'), 0o755);
    // права восстановлены — прежняя картина
    assert.deepEqual(marks(), {
      'pkg-a': 'ok', 'pkg-b': 'ok', 'pkg-c': 'ok', 'pkg-gone': 'missing', 'pkg-gone2': 'missing',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('listSkills: свои + пакетные, имя = каталог скилла', () => {
  const dir = makeAgentDir();
  try {
    mkdirSync(join(dir, 'skills', 'own-skill'), { recursive: true });
    makePkg(join(dir, 'npm', 'node_modules'), 'pkg-a', {
      name: 'pkg-a',
      pi: { skills: ['./skills'] },
    });
    mkdirSync(join(dir, 'npm', 'node_modules', 'pkg-a', 'skills', 'foo-skill'), { recursive: true });
    mkdirSync(join(dir, 'npm', 'node_modules', 'pkg-a', 'skills', 'bar-skill'), { recursive: true });
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ packages: ['npm:pkg-a'] }),
    );
    const skills = listSkills(dir);
    assert.deepEqual(
      skills.map((s) => s.name).sort(),
      ['bar-skill', 'foo-skill', 'own-skill'],
    );
    const foo = skills.find((s) => s.name === 'foo-skill')!;
    assert.ok(foo.path.endsWith('pkg-a/skills/foo-skill'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('listSkills: коллизия имён — добавляется префикс пакета', () => {
  const dir = makeAgentDir();
  try {
    mkdirSync(join(dir, 'skills', 'dup'), { recursive: true });
    makePkg(join(dir, 'npm', 'node_modules'), '@scope/pkg-a', {
      name: '@scope/pkg-a',
      pi: { skills: ['./skills'] },
    });
    mkdirSync(join(dir, 'npm', 'node_modules', '@scope', 'pkg-a', 'skills', 'dup'), { recursive: true });
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ packages: ['npm:@scope/pkg-a'] }),
    );
    const names = listSkills(dir).map((s) => s.name).sort();
    assert.deepEqual(names, ['dup', 'pkg-a/dup']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('listSkills: коллизия коротких имён пакетов — дублей имён нет', () => {
  const dir = makeAgentDir();
  try {
    for (const scope of ['a', 'b', 'c']) {
      makePkg(join(dir, 'npm', 'node_modules'), `@${scope}/pkg-x`, {
        name: `@${scope}/pkg-x`,
        pi: { skills: ['./skills'] },
      });
      mkdirSync(join(dir, 'npm', 'node_modules', `@${scope}/pkg-x`, 'skills', 'dup'), { recursive: true });
    }
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ packages: ['npm:@a/pkg-x', 'npm:@b/pkg-x', 'npm:@c/pkg-x'] }),
    );
    const names = listSkills(dir).map((s) => s.name);
    assert.deepEqual(names.sort(), ['dup', 'pkg-x/dup', 'pkg-x/dup-2']);
    assert.equal(new Set(names).size, names.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseOutdated: валидный JSON → имя → latest', () => {
  assert.deepEqual(
    parseOutdated('{"pkg-a":{"current":"1.0.0","latest":"2.0.0"},"pkg-b":{"latest":"1.1.0"}}'),
    { 'pkg-a': '2.0.0', 'pkg-b': '1.1.0' },
  );
});

test('parseOutdated: {}, мусорный JSON, массив, числовой latest, null → {}', () => {
  assert.deepEqual(parseOutdated('{}'), {});
  assert.deepEqual(parseOutdated('не json'), {});
  assert.deepEqual(parseOutdated('[1,2]'), {});
  assert.deepEqual(parseOutdated('{"a":{"latest":5}}'), {});
  assert.deepEqual(parseOutdated('null'), {});
});

test('interpretOutdated: карта устаревших (npm выходит с кодом 1) → успех', () => {
  assert.deepEqual(
    interpretOutdated('{"pkg-a":{"current":"1.0.0","latest":"2.0.0"},"pkg-b":{"latest":"1.1.0"}}'),
    { ok: true, latest: { 'pkg-a': '2.0.0', 'pkg-b': '1.1.0' } },
  );
});

test('interpretOutdated: {} — всё актуально → успех без обновлений', () => {
  assert.deepEqual(interpretOutdated('{}'), { ok: true, latest: {} });
});

test('interpretOutdated: ошибка npm в stdout, мусор, пусто → сбой', () => {
  assert.deepEqual(interpretOutdated('{"error":{"code":"ECONNREFUSED","summary":"..."}}'), { ok: false, latest: {} });
  assert.deepEqual(interpretOutdated('не json'), { ok: false, latest: {} });
  assert.deepEqual(interpretOutdated(''), { ok: false, latest: {} });
});

const CATALOG_HTML = [
  '<html><body>',
  '<article class="surface-panel content-card" data-package-card="true" data-package-name="pi-mcp-adapter" data-package-types="extension" data-package-downloads="1287931" data-package-date="1790791514874" data-package-sort-name="pi-mcp-adapter"><div class="packages-card-body"><h3 class="packages-name"><a href="/packages/pi-mcp-adapter">pi-mcp-adapter</a></h3><p class="packages-desc">MCP (Model Context Protocol) adapter extension for Pi coding agent</p><div class="packages-meta"><span>nicobailon</span><span>1.3M/mo</span><span>1d ago</span></div></div></article>',
  '<article class="surface-panel content-card" data-package-card="true" data-package-name="@scope/skill-pkg" data-package-types="skill" data-package-downloads="42" data-package-date="1790791514874" data-package-sort-name="skill-pkg"><div class="packages-card-body"><h3 class="packages-name"><a href="/packages/@scope/skill-pkg">@scope/skill-pkg</a></h3><p class="packages-desc">A skill &amp; templates package</p><div class="packages-meta"><span>someone</span><span>42/mo</span><span>2d ago</span></div></div></article>',
  '<article class="surface-panel content-card" data-package-card="true" data-package-name="no-meta-pkg" data-package-types="" data-package-downloads="0" data-package-date="1790791514874" data-package-sort-name="no-meta-pkg"><div class="packages-card-body"><h3 class="packages-name"><a href="/packages/no-meta-pkg">no-meta-pkg</a></h3></div></article>',
  '</body></html>',
].join('');

test('parsePackageCatalog: карточки распадаются на имя/типы/загрузки/описание/автор', () => {
  const pkgs = parsePackageCatalog(CATALOG_HTML);
  assert.deepEqual(
    pkgs.map((p) => p.name),
    ['pi-mcp-adapter', '@scope/skill-pkg', 'no-meta-pkg'],
  );
  const a = pkgs.find((p) => p.name === 'pi-mcp-adapter')!;
  assert.deepEqual(a.types, ['extension']);
  assert.equal(a.downloads, 1_287_931);
  assert.equal(a.description, 'MCP (Model Context Protocol) adapter extension for Pi coding agent');
  assert.equal(a.author, 'nicobailon');
  const b = pkgs.find((p) => p.name === '@scope/skill-pkg')!;
  assert.deepEqual(b.types, ['skill']);
  assert.equal(b.description, 'A skill & templates package');
  assert.equal(b.author, 'someone');
});

test('parsePackageCatalog: сортировка по загрузкам (по убыванию)', () => {
  const pkgs = parsePackageCatalog(CATALOG_HTML);
  assert.ok(pkgs[0].downloads >= pkgs[1].downloads);
  assert.ok(pkgs[1].downloads >= pkgs[2].downloads);
});

test('parsePackageCatalog: отсутствующие описание/автор — null, загрузки — 0', () => {
  const pkgs = parsePackageCatalog(CATALOG_HTML);
  const c = pkgs.find((p) => p.name === 'no-meta-pkg')!;
  assert.equal(c.description, null);
  assert.equal(c.author, null);
  assert.equal(c.downloads, 0);
  assert.deepEqual(c.types, []);
});

test('parsePackageCatalog: мусорный/пустой HTML — пустой список', () => {
  assert.deepEqual(parsePackageCatalog(''), []);
  assert.deepEqual(parsePackageCatalog('<html><body>нет карточек</body></html>'), []);
  assert.deepEqual(parsePackageCatalog('<article data-package-card="true"></article>'), []);
});

const cardHtml = (
  name: string,
  desc: string | null = null,
  author: string | null = null,
  types = 'extension',
): string =>
  [
    `<article data-package-name="${name}" data-package-types="${types}" data-package-downloads="5">`,
    desc !== null ? `<p class="packages-desc">${desc}</p>` : '',
    author !== null ? `<div class="packages-meta"><span>${author}</span></div>` : '',
    '</article>',
  ].join('');

test('parsePackageCatalog: управляющие символы из имени пакета вырезаны', () => {
  const pkgs = parsePackageCatalog(cardHtml('evil\u0007pkg\u0000'));
  assert.deepEqual(pkgs.map((p) => p.name), ['evilpkg']);
});

test('parsePackageCatalog: ESC из описания не доходит до кадра', () => {
  const [pkg] = parsePackageCatalog(cardHtml('pkg', 'a\u001b[2Jb'));
  assert.ok(pkg.description !== null, 'описание разобрано и не пустое');
  assert.ok(!pkg.description.includes('\u001b'));
  assert.ok(!/[\u0000-\u001f\u007f]/.test(pkg.description));
});

test('parsePackageCatalog: переносы и табы в описании схлопываются в один пробел', () => {
  const [pkg] = parsePackageCatalog(cardHtml('pkg', 'первая\n   вторая\tтретья '));
  assert.equal(pkg.description, 'первая вторая третья');
});

test('parsePackageCatalog: управляющие символы и переносы из автора вырезаны', () => {
  const [pkg] = parsePackageCatalog(cardHtml('pkg', null, 'ник\u0007\n\tиванов '));
  assert.equal(pkg.author, 'ник иванов');
});

test('parsePackageCatalog: типы разделены любым пробельным символом', () => {
  const [pkg] = parsePackageCatalog(cardHtml('pkg', null, null, 'extension\n\tskill'));
  assert.deepEqual(pkg.types, ['extension', 'skill']);
});

test('parsePackageCatalog: имя только из управляющих символов — карточка пропущена', () => {
  const pkgs = parsePackageCatalog(cardHtml('\u0007\u0000', 'плохая') + cardHtml('good', 'хорошая'));
  assert.deepEqual(
    pkgs.map((p) => p.name),
    ['good'],
  );
});

test('parsePackageCatalog: пустые после санитизации описание и автор — null', () => {
  const [pkg] = parsePackageCatalog(cardHtml('pkg', '\u0007\u0000 ', '\t '));
  assert.equal(pkg.description, null);
  assert.equal(pkg.author, null);
});

test('normalizePkgSource: по источнику, по legacy-имени, чужой — как есть', () => {
  const pkgs: PkgItem[] = [
    { source: 'npm:pkg-a', name: 'pkg-a', path: '/p/a', version: '1.0.0', description: null, extensions: [], skills: [] },
  ];
  assert.equal(normalizePkgSource('npm:pkg-a', pkgs), 'npm:pkg-a');
  assert.equal(normalizePkgSource('pkg-a', pkgs), 'npm:pkg-a');
  assert.equal(normalizePkgSource('npm:other', pkgs), 'npm:other');
  assert.equal(normalizePkgSource('other', pkgs), 'other');
});

test('filterPackages: подстрока без учёта регистра; пустой/пробельный — весь список', () => {
  const pkgs = [
    { name: 'obsidian', types: [], downloads: 3, description: null, author: null },
    { name: 'pi-a', types: [], downloads: 2, description: null, author: null },
    { name: 'Zebra', types: [], downloads: 1, description: null, author: null },
  ];
  assert.deepEqual(filterPackages(pkgs, '').map((p) => p.name), ['obsidian', 'pi-a', 'Zebra']);
  assert.deepEqual(filterPackages(pkgs, '  ').map((p) => p.name), ['obsidian', 'pi-a', 'Zebra']);
  assert.deepEqual(filterPackages(pkgs, 'obs').map((p) => p.name), ['obsidian']);
  assert.deepEqual(filterPackages(pkgs, 'ZEB').map((p) => p.name), ['Zebra']);
  assert.deepEqual(filterPackages(pkgs, 'zzz'), []);
  assert.deepEqual(filterPackages(pkgs, 'пакет'), []); // кириллица — пусто, без исключений
});

import { lastCatalogPage, fetchPackageCatalog } from '../src/catalog.js';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

test('lastCatalogPage: максимум ?page= в пагинации', () => {
  const html = '<a href="/packages?page=2">2</a><a href="/packages?page=3">3</a><a href="/packages?page=108">108</a>';
  assert.equal(lastCatalogPage(html), 108);
});

test('lastCatalogPage: без пагинации или только page=1 — null', () => {
  assert.equal(lastCatalogPage(''), null);
  assert.equal(lastCatalogPage('<html><body>карточки без пагинации</body></html>'), null);
  assert.equal(lastCatalogPage('<a href="/packages?page=1">1</a>'), null);
});

function card(name: string, downloads: number): string {
  return (
    '<article data-package-name="' + name + '" data-package-types="extension" data-package-downloads="' +
    downloads + '"><p class="packages-desc">d</p><div class="packages-meta"><span>a</span></div></article>'
  );
}

async function startCatalogServer(pages: string[]): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://localhost');
    const n = Number(u.searchParams.get('page') ?? '1');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(pages[n - 1] ?? '');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/packages`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

test('fetchPackageCatalog: собирает все страницы пагинации, прогресс, глобальная сортировка', async () => {
  const pages = [
    '<html><a href="/packages?page=2"></a><a href="/packages?page=3"></a>' +
      card('p1-a', 900) + card('p1-b', 800) + card('p1-c', 700) + '</html>',
    '<html>' + card('p2-a', 600) + card('p2-b', 500) + card('p2-c', 400) + '</html>',
    '<html>' + card('p3-a', 300) + card('p3-b', 200) + card('p3-c', 100) + '</html>',
  ];
  const srv = await startCatalogServer(pages);
  try {
    const progress: Array<[number, number]> = [];
    const pkgs = await fetchPackageCatalog(srv.url, (loaded, total) => progress.push([loaded, total]));
    assert.equal(pkgs.length, 9);
    assert.deepEqual(pkgs.map((p) => p.downloads), [900, 800, 700, 600, 500, 400, 300, 200, 100]);
    assert.deepEqual(progress[progress.length - 1], [3, 3]);
  } finally {
    await srv.close();
  }
});

test('fetchPackageCatalog: дубликат имени на разных страницах — один пакет', async () => {
  const pages = [
    '<html><a href="/packages?page=2"></a>' + card('dup', 900) + card('p1-b', 800) + '</html>',
    '<html>' + card('dup', 50) + card('p2-b', 400) + '</html>',
  ];
  const srv = await startCatalogServer(pages);
  try {
    const pkgs = await fetchPackageCatalog(srv.url);
    assert.deepEqual(pkgs.map((p) => p.name), ['dup', 'p1-b', 'p2-b']);
    assert.equal(pkgs.find((p) => p.name === 'dup')!.downloads, 900);
  } finally {
    await srv.close();
  }
});

test('fetchPackageCatalog: снятый сигнал обрывает докачку страниц', async () => {
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://localhost');
    const n = Number(u.searchParams.get('page') ?? '1');
    if (n === 1) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><a href="/packages?page=2"></a><a href="/packages?page=3"></a>' + card('p1', 1) + '</html>');
      return;
    }
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(card('late' + n, 1));
    }, 5_000);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  const c = new AbortController();
  try {
    const p = fetchPackageCatalog(`http://127.0.0.1:${port}/packages`, () => c.abort(), c.signal);
    await assert.rejects(p);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('fetchPackageCatalog: без пагинации — только одна страница (старое поведение)', async () => {
  const pages = ['<html>' + card('solo', 10) + card('solo2', 5) + '</html>'];
  const srv = await startCatalogServer(pages);
  try {
    const progress: Array<[number, number]> = [];
    const pkgs = await fetchPackageCatalog(srv.url, (loaded, total) => progress.push([loaded, total]));
    assert.deepEqual(pkgs.map((p) => p.name), ['solo', 'solo2']);
    assert.deepEqual(progress, []);
  } finally {
    await srv.close();
  }
});

test('loadCatalog: mcp.json main-агента попадает в catalog.mcp', () => {
  const dir = makeAgentDir();
  try {
    writeFileSync(
      join(dir, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          bb: { command: 'cmd2' },
          aa: { command: 'cmd1' },
        },
      }),
    );
    const catalog = loadCatalog(dir);
    assert.deepEqual(catalog.mcp.map((s) => s.name), ['aa', 'bb']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadCatalog: нет mcp.json — catalog.mcp пуст', () => {
  const dir = makeAgentDir();
  try {
    assert.deepEqual(loadCatalog(dir).mcp, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// «npm:» без имени — не пакет: `resolvePkgPath` его не разрешает, а строка с пустым именем
// ещё и предлагала бы `pi install npm:`.
test('listRegistryPackages: вырожденное объявление «npm:» строки не даёт', () => {
  const dir = makeAgentDir();
  try {
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ packages: ['npm:', 'npm:x'] }));
    const rows = listRegistryPackages(dir);
    assert.deepEqual(rows.map((r) => r.source), ['npm:x']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
