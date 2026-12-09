import { frameCtx } from '../src/render.js';
import type { Environment } from '../src/environments.js';
import type { AppState } from '../src/state.js';
import type { Ctx } from '../src/sections.js';

/**
 * Ctx секции для теста.
 *
 * Производные размеры кадра (`inner`, `contentRows`, `twoCol`, `lang`) считает продакшн-функция
 * `frameCtx` — та же, что зовёт `render`. Своя арифметика в тесте запрещена: `width - 2` и
 * `height - 4` здесь ничем не связаны с источником, и при изменении числа служебных строк кадра
 * тесты остались бы зелёными на раскладке, которой больше нет.
 *
 * Язык берётся из `state.language` (в `initialState` — 'ru'), как в кадре, поэтому отдельного
 * параметра `lang` у хелпера нет.
 */
export function sectionCtx(state: AppState, width: number, height: number, envs: Environment[] = []): Ctx {
  return frameCtx({ state, envs, root: '/root', width, height, useColor: false });
}
