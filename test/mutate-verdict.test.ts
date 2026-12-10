/**
 * Синтетические тесты чистого ядра вердикта scripts/mutate.mjs — verdictOf
 * (scripts/mutate-verdict.mjs).
 *
 * Why вынесены в модуль и тесты синтетические (по образцу test/mutate-kill.test.ts
 * и memory bc5964ca): ветка сбоя запуска child.on('error') в runCommand практически
 * недостижима фикстурой скрипта-дочернего-процесса — при shell:true несуществующая
 * команда даёт exit 127 от самого sh, NUL-байт spawn отбраковывает синхронно, а
 * реальные триггеры 'error' (EMFILE/ENFILE, отсутствие /bin/sh) фикстурой не
 * строятся (граница закреплена в шапке test/mutate-script.test.ts). Без выноса
 * мутации ветки сбоя запуска («вернуть resolve с code 2», «убрать проверку 127»)
 * интеграционные тесты не убивали бы.
 *
 * Покрываются: матрица убитая/выжившая × --expect fail/pass (включая тест, убитый
 * сигналом); сбой запуска — ВСЕ признаки (ошибка spawn, код 127 «команда не найдена»
 * и код 126 «команда найдена, но не исполняема») в обеих полярностях: вердикт
 * «тесты не запускались», код выхода 2 (гейт не видит успех), строка не утверждает
 * статус мутации («убита»/«выжила» исключены — статус неизвестен);
 * граница эвристики: иные коды (130 и т.п.) признаком сбоя запуска НЕ считаются —
 * их отличить от провала теста нечем, и они обрабатываются как провал теста.
 * Код 126 добавлен наравне с 127 follow-up-карточкой «Расширить вердикт сбоя
 * запуска mutate.mjs на код 126»: прежняя граница закрепляла ПРОТИВОПОЛОЖное
 * (126 = провал теста → при --expect fail «убита» → код 0 — гейт видел бы успех).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdictOf } from '../scripts/mutate-verdict.mjs';

test('verdict: убитая при --expect fail — код 0, «ожидание подтверждено»', () => {
  const v = verdictOf({ code: 1, signal: null }, 'fail');
  assert.equal(v.code, 0);
  assert.match(v.line, /убита/);
  assert.match(v.line, /упал, код 1/);
  assert.match(v.line, /ожидание подтверждено/);
});

test('verdict: выжившая при --expect fail — код 1, «ожидание НЕ подтверждено»', () => {
  const v = verdictOf({ code: 0, signal: null }, 'fail');
  assert.equal(v.code, 1);
  assert.match(v.line, /выжила/);
  assert.match(v.line, /прошёл, код 0/);
  assert.match(v.line, /ожидание НЕ подтверждено/);
});

test('verdict: убитая при --expect pass — код 1 (мутация вредна — ожидание НЕ подтверждено)', () => {
  const v = verdictOf({ code: 1, signal: null }, 'pass');
  assert.equal(v.code, 1);
  assert.match(v.line, /убита/);
  assert.match(v.line, /ожидание НЕ подтверждено/);
});

test('verdict: выжившая при --expect pass — код 0', () => {
  const v = verdictOf({ code: 0, signal: null }, 'pass');
  assert.equal(v.code, 0);
  assert.match(v.line, /выжила/);
  assert.match(v.line, /ожидание подтверждено/);
});

test('verdict: тест убит сигналом — при --expect fail «убита», код 0', () => {
  const v = verdictOf({ code: null, signal: 'SIGKILL' }, 'fail');
  assert.equal(v.code, 0);
  assert.match(v.line, /убита/);
  assert.match(v.line, /убит сигналом SIGKILL/);
});

test('verdict: ошибка spawn — при --expect fail «тесты не запускались», код 2 (не «убита»)', () => {
  const v = verdictOf({ code: null, signal: null, launchError: 'spawn xyz ENOENT' }, 'fail');
  assert.equal(v.code, 2, 'сбой запуска — проблема входа: проверка не состоялась (не 0 — ложный успех гейта, не 1 — «мутация выжила»)');
  assert.match(v.line, /тесты не запускались/);
  assert.match(v.line, /spawn xyz ENOENT/);
  assert.match(v.line, /проверка НЕ подтверждена/);
  assert.doesNotMatch(v.line, /убита|выжила/, 'статус мутации неизвестен — строка не имеет права его утверждать');
});

test('verdict: ошибка spawn при --expect pass — тот же вердикт «тесты не запускались», код 2', () => {
  const v = verdictOf({ code: null, signal: null, launchError: 'spawn xyz ENOENT' }, 'pass');
  assert.equal(v.code, 2);
  assert.match(v.line, /тесты не запускались/);
  assert.match(v.line, /проверка НЕ подтверждена/);
  assert.doesNotMatch(v.line, /убита|выжила/);
});

test('verdict: код 127 — «тесты не запускались» (эвристика: команда не найдена), код 2', () => {
  const v = verdictOf({ code: 127, signal: null }, 'fail');
  assert.equal(v.code, 2, 'сбой запуска при --expect fail НЕ «убита»: прежняя формула code !== 0 давала «убита» и код 0 — ложный успех гейта');
  assert.match(v.line, /тесты не запускались/);
  assert.match(v.line, /вероятно, команда не найдена/, 'эвристика называет вероятной причиной: тест сам мог выйти с 127');
  assert.match(v.line, /проверка НЕ подтверждена/);
  assert.doesNotMatch(v.line, /убита|выжила/);
});

test('verdict: код 127 при --expect pass — тот же вердикт «тесты не запускались», код 2', () => {
  const v = verdictOf({ code: 127, signal: null }, 'pass');
  assert.equal(v.code, 2);
  assert.match(v.line, /тесты не запускались/);
  assert.match(v.line, /проверка НЕ подтверждена/);
});

test('verdict: код 126 — «тесты не запускались» (эвристика: команда найдена, но не исполняема), код 2', () => {
  const v = verdictOf({ code: 126, signal: null }, 'fail');
  assert.equal(v.code, 2, 'сбой запуска при --expect fail НЕ «убита»: прежняя формула code !== 0 давала «убита» и код 0 — ложный успех гейта ( вакуумная проверка непустоты)');
  assert.match(v.line, /тесты не запускались/);
  assert.match(v.line, /вероятно, команда не исполняема/, 'эвристика называет вероятной причиной: тест сам мог выйти с 126');
  assert.match(v.line, /проверка НЕ подтверждена/);
  assert.doesNotMatch(v.line, /убита|выжила/);
});

test('verdict: код 126 при --expect pass — тот же вердикт «тесты не запускались», код 2', () => {
  const v = verdictOf({ code: 126, signal: null }, 'pass');
  assert.equal(v.code, 2);
  assert.match(v.line, /тесты не запускались/);
  assert.match(v.line, /проверка НЕ подтверждена/);
});

test('verdict граница: код 130 — НЕ признак сбоя запуска (эвристика только у 127/126), обработан как провал теста', () => {
  const v = verdictOf({ code: 130, signal: null }, 'fail');
  assert.equal(v.code, 0);
  assert.match(v.line, /убита/);
  assert.match(v.line, /упал, код 130/);
});
