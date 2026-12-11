import { test } from 'node:test';
import assert from 'node:assert';
import { render } from '../src/render.js';
import { initialState, emptyCatalog, type AppState } from '../src/state.js';
import { visibleWidth } from '../src/render.js';
import { t } from '../src/i18n.js';
import type { Environment } from '../src/environments.js';

const envs: Environment[] = [];

/** Видимая ширина кадра в клетках модели: SGR-коды и CUP — не видимые символы. */
function frameWidth(l: string): number {
  return visibleWidth(l.replace(/\x1b\[\d+;\d+H/g, ''));
}

function frame(state: AppState, width = 80, height = 10): string[] {
  return render({ state, envs, root: '/root', width, height, useColor: false, status: null }).split('\n');
}

test('вкладка настроек в одноколоночной раскладке: подсказки слиты в левую колонку', () => {
  // Узкий кадр (40 < WIDE_MIN 62): подсказки — строки ТОЛЬКО правой колонки,
  // без слияния right→left в renderSettings они в кадре нет вовсе. Высота 14 — чтобы
  // смёрженная панель (9 строк) целиком попадала в окно кадра (contentRows = h - 4).
  const s = frame({ ...initialState(emptyCatalog()), tab: 'settings', selected: 1 }, 40, 14);
  assert.equal(s.length, 14);
  for (const l of s) assert.equal(frameWidth(l), 40, `клеток на строке: ${JSON.stringify(l)}`);
  assert.ok(s.some((l) => l.includes(t('ru', 'settings.hint.space'))), 'подсказка Space видна в узком кадре');
  assert.ok(s.some((l) => l.includes(t('ru', 'settings.hint.language'))), 'подсказка языка видна в узком кадре');
  assert.ok(s.some((l) => l.includes('> Цветной вывод')), 'список настроек виден в узком кадре');
});

test('вкладка настроек в двухколоночной раскладке: подсказки по-прежнему видны', () => {
  const s = frame({ ...initialState(emptyCatalog()), tab: 'settings', selected: 1 }, 80, 10);
  assert.equal(s.length, 10);
  for (const l of s) assert.equal(frameWidth(l), 80, `клеток на строке: ${JSON.stringify(l)}`);
  assert.ok(s.some((l) => l.includes(t('ru', 'settings.hint.space'))));
});

test('кадр вкладки настроек — ровно height строк фиксированной ширины (обе раскладки)', () => {
  for (const selected of [0, 2, 4]) {
    for (const [w, h] of [[40, 8], [40, 14], [62, 10], [80, 12], [100, 16]] as const) {
      const s = frame({ ...initialState(emptyCatalog()), tab: 'settings', selected }, w, h);
      assert.equal(s.length, h, `sel ${selected} @ ${w}x${h}`);
      for (const l of s) assert.equal(frameWidth(l), w, `клеток на строке @ ${w}x${h}: ${JSON.stringify(l)}`);
    }
  }
});