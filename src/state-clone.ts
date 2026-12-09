import { validateName } from './create.js';
import { t } from './i18n.js';
import { isPrintable } from './state-mcp.js';
import { MAX_NAME } from './state-form.js';
import { backspaceBefore, caretNext, caretPrev, charCount, deleteAfter } from './text.js';
import { realNamesOf } from './state.js';
import type { AppState, Action, ReducerCtx } from './state.js';

/**
 * Суб-экран «Клонирование окружения» на вкладке «Окружения»: поле имени копии
 * и источник. `pending` — Enter нажат и копирование ждёт исполнения в эффект-слое
 * (`run-side.ts`), который снимает его результатом `clone-result`.
 */
export interface CloneState {
  /** Имя окружения-источника. */
  srcName: string;
  /** Путь источника: окружение может лежать вне `<root>` (основной агент). */
  srcPath: string;
  /** Имя копии; редактируется печатными клавишами, как строка «Имя» формы. */
  name: string;
  caret: number;
  pending: boolean;
  error: string | null;
}

export function freshClone(srcName: string, srcPath: string, lang: string): CloneState {
  const name = t(lang, 'clone.name-default', { name: srcName }).slice(0, MAX_NAME);
  return { srcName, srcPath, name, caret: name.length, pending: false, error: null };
}

/**
 * Машина суб-экрана клонирования (вызывается, когда tab === 'envs' && clone !== null).
 * null не возвращает ни для какой клавиши: непроцессированные клавиши не должны
 * уходить в общую машину (иначе Esc вышел бы из приложения, а TAB — на другую вкладку).
 */
export function cloneMachine(state: AppState, action: Action, ctx: ReducerCtx): AppState | null {
  const cl = state.clone!;
  if (action === 'esc') return { ...state, clone: null };
  if (action === 'tab' || action === 'ctrlc') return state; // суб-экран не меняет вкладку; Ctrl+C — на уровне reducer
  if (cl.pending) return state; // копирование уже исполняется эффектом
  // ←/→ и Backspace идут по кодовым точкам: эмодзи — два кодовых блока, шаг или
  // удаление на один блок резало бы пару суррогатов (src/text.ts).
  if (action === 'left') return { ...state, clone: { ...cl, caret: caretPrev(cl.name, cl.caret) } };
  if (action === 'right') return { ...state, clone: { ...cl, caret: caretNext(cl.name, cl.caret) } };
  if (action === 'home') return { ...state, clone: { ...cl, caret: 0 } };
  if (action === 'end') return { ...state, clone: { ...cl, caret: cl.name.length } };
  if (action === 'backspace') {
    const cut = backspaceBefore(cl.name, cl.caret);
    if (cut.text === cl.name) return state;
    return { ...state, clone: { ...cl, name: cut.text, caret: cut.caret, error: null } };
  }
  if (action === 'delete') {
    const cut = deleteAfter(cl.name, cl.caret);
    if (cut.text === cl.name) return state;
    return { ...state, clone: { ...cl, name: cut.text, caret: cut.caret, error: null } };
  }
  if (action === 'enter') {
    const err = validateName(cl.name, realNamesOf(ctx), state.language);
    return err !== null
      ? { ...state, clone: { ...cl, error: err } }
      : { ...state, clone: { ...cl, pending: true, error: null } };
  }
  if (isPrintable(action)) {
    // лимит имени не должен сбрасывать клавишу молча (тот же симптом, что и
    // выбранный ASCII-фильтр): причина говорит та же строка, что и остальные отказы
    if (charCount(cl.name) >= MAX_NAME) {
      return { ...state, clone: { ...cl, error: t(state.language, 'err.name-too-long', { max: MAX_NAME }) } };
    }
    const name = cl.name.slice(0, cl.caret) + action + cl.name.slice(cl.caret);
    return { ...state, clone: { ...cl, name, caret: cl.caret + action.length, error: null } };
  }
  // ↑/↓/Space/Tab/Esc в суб-экране ничего не делают; буквы (в том числе `x`, `c`, `e`, `r`)
  // уже забрал печатный путь выше: в этом суб-экране они символы имени копии, не горячие клавиши.
  return state;
}

/**
 * Результат копирования: успех — суб-экран закрыт, курсор на копии (иначе в границах
 * списка); ошибка — суб-экран остаётся открытым с текстом, имя можно поправить.
 */
export function applyCloneResult(
  state: AppState,
  action: { ok: boolean; message: string; name?: string },
  ctx: ReducerCtx,
): AppState {
  if (state.clone === null) return state;
  if (!action.ok) return { ...state, clone: { ...state.clone, pending: false, error: action.message } };
  // Индекс копии — по строкам списка целиком (`envNames`), как их нумерует экран. Ищем с конца:
  // синтетическая основная запись стоит первой и может совпадать по имени с обычным окружением.
  const at = action.name === undefined ? -1 : ctx.envNames.lastIndexOf(action.name);
  const selected = at >= 0 ? at : Math.max(0, Math.min(state.selected, ctx.envNames.length - 1));
  return { ...state, clone: null, selected };
}
