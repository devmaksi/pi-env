/**
 * Общий состав артефактных корней (подрез 2b′): кто из окружений видит предмет общего
 * каталога и кто его снял записями `-root/имя` или `!glob`. Один снимок на все слои
 * (`AppState.artifactComp`) — тот же принцип, что у осиротевших пакетов (`storeOrphans`):
 * своё вычисление в слое отрисовки дало бы два разных списка, и счётчик строки разошёлся
 * бы с пометками.
 *
 * Границы:
 * - учитываются только окружения, у корня которых связь `linked`: `broken`/`unreadable`/`off`
 *   не получают состав хранилища сейчас (записи у них остаются нетронутыми — их чинит `R`);
 * - object-запись `settings.<root>` — видима (pi мигрирует её сам при загрузке), но состав
 *   туда не пишется: такая среда помечена `objectForm` и в жертвы глобальной отметки не входит;
 * - `agents/` делится каталогом целиком: pi не читает `settings.agents`, поэтому предметы
 *   корня видны всем связанным и `manageable === false` (отметка не открывается).
 */
import { join } from 'node:path';
import type { Environment } from './environments.js';
import { readArtifactLists } from './create.js';
import { artifactItems, entryTargetsItem, globSupported, itemDisabledBy, itemEnabled, parseEntry, type DisableMechanism } from './artifacts.js';
import { ARTIFACT_ROOTS, isComposedRoot, type ArtifactRoot } from './store.js';

/** Предмет общего каталога в снимке состава: видимость и снятия по окружениям. */
export interface ArtifactCompItem {
  root: ArtifactRoot;
  /** Путь предмета так, как его матчит pi (`e2e`, `nested/inner`, `pkg/index.ts`). */
  item: string;
  /** Связанные окружения, которые видят предмет (object-форма включена: pi её мигрирует и показывает). */
  visible: string[];
  /** Окружения, снявшие предмет, и механизм (`-`-запись, `!glob`). */
  disabled: Array<{ env: string; via: DisableMechanism[] }>;
  /** Связанные окружения с object-формой `settings.<root>`: состав туда не пишется. */
  objectForm: string[];
  /**
   * Связанные окружения с неразобранной (`!extglob`) записью в списке корня, для которых
   * вслепую дописанный `+<путь>` реально изменяет записи: маска МОГЛА бы задевать предмет, а
   * pi-env её не разбирает и доказать обратное не может (см. `setItemGlobal`, opaque-ветка).
   * Окружение с `+`-записью этого предмета сюда НЕ входит: `setItemGlobal` при `hasPlus`
   * возвращает записи без изменений, очередь такие окружения пропускает, и обещать его жертвой
   * значило бы обещать больше записи (находка 1 ревью c446cdf). Поэтому поле per-item:
   * маска — признак корня на окружение, `+`-запись — предмета. Object-форма и снятые сюда не
   * попадают (у object-формы записей нет; снявший — в `disabled`).
   */
  opaque: string[];
  /** Управляем ли предмет записями: `agents/` — нет (pi не читает его состав). */
  manageable: boolean;
}

/**
 * Снимок состава: предметы всех артефактных корней общего каталога и их видимость по
 * окружениям. Порядок детерминирован: корни — `ARTIFACT_ROOTS`, предметы — сортировка
 * `artifactItems`, окружения — порядок списка (основная запись — первая).
 */
export function artifactComposition(envs: Environment[], storeDir: string): ArtifactCompItem[] {
  const out: ArtifactCompItem[] = [];
  for (const root of ARTIFACT_ROOTS) {
    const items = artifactItems(join(storeDir, root), root);
    if (items.length === 0) continue;
    const linked = envs.filter((e) => e.details.rootLinks[root] === 'linked');
    const manageable = isComposedRoot(root);
    // Одно чтение settings.json на окружение на корень: по одному чтению на предмет не должно
    // заводить items × envs файловых операций (состав читают на каждое нажатие клавиши).
    // `opaqueMask` — есть ли в списке неразобранная `!`-запись: она могла бы снять ЛЮБОЙ предмет
    // корня, поэтому признак считается на окружение, а не на предмет.
    const lists = manageable
      ? linked.map((e) => {
        const l = readArtifactLists(e.path)[root];
        return {
          name: e.name, path: e.path, ...l,
          opaqueMask: l.entries.some((x) => { const p = parseEntry(x); return p.kind === 'exclude' && !globSupported(p.target); }),
        };
      })
      : [];
    const opaqueEnvs = lists.filter((l) => l.opaqueMask).map((l) => l.name);
    // Opaque-окружение с `+`-записью предмета — НЕ жертва: `setItemGlobal` при `hasPlus`
    // возвращает записи без изменений, очередь (doComposeArtifacts) такие окружения пропускает,
    // и обещать его жертвой значило бы обещать больше, чем запишет очередь (находка 1 ревью
    // c446cdf). Фильтр по полным записям эквивалентен `hasPlus` очереди по `kept`: kept убирает
    // только `-`-записи, `+`-запись до него доходит всегда.
    const opaqueIsVictim = (name: string, item: string): boolean => {
      const l = lists.find((x) => x.name === name);
      return l !== undefined && !l.entries.some((x) => {
        const p = parseEntry(x);
        return p.kind === 'enable' && entryTargetsItem(p, root, item);
      });
    };
    for (const item of items) {
      const visible: string[] = [];
      const disabled: Array<{ env: string; via: DisableMechanism[] }> = [];
      const objectForm: string[] = [];
      if (!manageable) {
        for (const e of linked) visible.push(e.name);
      } else {
        for (const { name, path, form, entries } of lists) {
          if (form === 'object') {
            visible.push(name);
            objectForm.push(name);
            continue;
          }
          if (itemEnabled(entries, root, item, path)) visible.push(name);
          else disabled.push({ env: name, via: itemDisabledBy(entries, root, item, path) });
        }
      }
      out.push({ root, item, visible, disabled, objectForm, opaque: opaqueEnvs.filter((name) => opaqueIsVictim(name, item)), manageable });
    }
  }
  return out;
}

/**
 * Окружения, где глобальная отметка ИЗМЕНИТ записи — точно набор, который тронет очередь
 * `doComposeArtifacts` (подтверждение обязано обещать его, а не его часть).
 * `off`: видящие без object-формы — `-` пишется каждому («видимый» означает «решающего `-`
 * нет», поэтому добавление `-` обязательно изменит записи). `on`: снявшие (снимает `-`,
 * при маске добавляет `+`) плюс `opaque` — окружения, которым `setItemGlobal` дописывает
 * `+<путь>` вслепую и чьи записи реально изменяются (поле снимка уже отфильтровано по
 * `hasPlus`: окружение с `+`-записью предмета очередь пропускает — находка 1 ревью c446cdf).
 * Object-форма в жертвы ни одной стороны не входит: очередь её пропускает, а у object-формы
 * записей нет — ни снять, ни opaque-запись поставить нечего.
 */
export function compVictims(item: ArtifactCompItem, on: boolean): string[] {
  if (!on) return item.visible.filter((env) => !item.objectForm.includes(env));
  const out = item.disabled.map((d) => d.env);
  for (const env of item.opaque) if (!out.includes(env)) out.push(env);
  return out;
}

/**
 * Цель глобальной отметки по умолчанию: противоположность текущему состоянию (никто не
 * снимал предмет — скрыть во всех окружениях; снят где-то — включить во всех). Если у цели
 * по умолчанию нет жертв — `null` (Enter молчит: состояние уже достигнуто в каждом
 * окружении, которое вообще может быть изменено). Фолбэк на противоположную цель не нужен:
 * `null` возникает только при пустом `disabled` и `visible ⊆ objectForm` — тогда on-цель
 * и не выбиралась бы (`disabled` пусто → цель off), а on-жертвы при этом всё равно пусты:
 * opaque-окружение видно и не может быть в object-форме (у object-формы записей нет).
 * `agents/` (`manageable === false`) — тоже `null`: отметки у него нет вовсе, проверка
 * дублирует гвард машины, но делает контракт функции самодостаточным.
 */
export function openComposeTarget(item: ArtifactCompItem): boolean | null {
  if (!item.manageable) return null;
  const def = item.disabled.length === 0 ? false : true;
  return compVictims(item, def).length > 0 ? def : null;
}