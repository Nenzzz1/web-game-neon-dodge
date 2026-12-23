/**
 * Модульные тесты (Unit tests) для чистых функций Neon Dodger.
 * Запуск: node tests/game.test.js
 *
 * Тестируется игровая логика, вынесенная в чистые функции:
 * - расчёт коллизий
 * - подсчёт очков (сложная формула)
 * - генерация/расчёт уровня
 * - утилиты и крафт баффов
 */

const assert = require('assert');
const path = require('path');

const game = require(path.join(__dirname, '..', 'js', 'game.js'));

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err.message}`);
  }
}

function approxEqual(actual, expected, epsilon = 0.0001) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `Expected ${actual} ≈ ${expected}`);
}

console.log('\nNeon Dodger — unit tests\n');

// 1) clamp
test('clamp: ограничивает значение снизу и сверху', () => {
  assert.strictEqual(game.clamp(5, 0, 10), 5);
  assert.strictEqual(game.clamp(-3, 0, 10), 0);
  assert.strictEqual(game.clamp(99, 0, 10), 10);
});

// 2) formatTime
test('formatTime: форматирует секунды в М:СС', () => {
  assert.strictEqual(game.formatTime(0), '0:00');
  assert.strictEqual(game.formatTime(5), '0:05');
  assert.strictEqual(game.formatTime(65), '1:05');
  assert.strictEqual(game.formatTime(600), '10:00');
});

// 3) circleHit - collision true
test('circleHit: фиксирует пересечение кругов (коллизия)', () => {
  // Два круга перекрываются
  assert.strictEqual(game.circleHit(0, 0, 10, 15, 0, 10), true);
  // Один внутри другого
  assert.strictEqual(game.circleHit(5, 5, 20, 7, 7, 2), true);
});

// 4) circleHit - collision false
test('circleHit: не фиксирует коллизию, когда круги далеко', () => {
  assert.strictEqual(game.circleHit(0, 0, 10, 100, 100, 10), false);
  // Ровно на границе (касание) считается столкновением
  assert.strictEqual(game.circleHit(0, 0, 10, 20, 0, 10), true);
});

// 5) calcLevel
test('calcLevel: уровень растёт каждые 600 очков', () => {
  assert.strictEqual(game.calcLevel(0), 1);
  assert.strictEqual(game.calcLevel(599), 1);
  assert.strictEqual(game.calcLevel(600), 2);
  assert.strictEqual(game.calcLevel(5400), 10);
});

// 6) calcScoreGain - complex formula
test('calcScoreGain: считает очки по формуле (сложность/уровень/комбо/бафф)', () => {
  // Базовый случай: normal, уровень 1, комбо 0, без баффа
  const base = game.calcScoreGain(100, 'normal', 1, 0, false);
  assert.strictEqual(base, 100);

  // Hard даёт множитель 1.25
  const hard = game.calcScoreGain(100, 'hard', 1, 0, false);
  assert.strictEqual(hard, 125);

  // Комбо увеличивает очки (комбо 4 => +20%)
  const combo = game.calcScoreGain(100, 'normal', 1, 4, false);
  assert.strictEqual(combo, 120);

  // Бафф x2 удваивает результат
  const doubled = game.calcScoreGain(100, 'normal', 1, 0, true);
  assert.strictEqual(doubled, 200);

  // Комбинированный случай: hard, уровень 3, комбо 2, x2
  // 100 * 1.25 * (1 + 2*0.08) * (1 + 2*0.05) * 2 = 100 * 1.25 * 1.16 * 1.10 * 2 = 319
  const combined = game.calcScoreGain(100, 'hard', 3, 2, true);
  assert.strictEqual(combined, 319);
});

// 7) canCraftBuff
test('canCraftBuff: проверяет возможность крафта баффа по энергии', () => {
  assert.strictEqual(game.canCraftBuff('shield', 3, {}), true);
  assert.strictEqual(game.canCraftBuff('shield', 2, {}), false);
  assert.strictEqual(game.canCraftBuff('boost', 2, {}), true);
  assert.strictEqual(game.canCraftBuff('double', 4, {}), true);
  assert.strictEqual(game.canCraftBuff('double', 3, {}), false);
  assert.strictEqual(game.canCraftBuff('unknown', 999, {}), false);
});

// 8) BUFF_COST / BUFF_DURATION
test('BUFF_COST и BUFF_DURATION: содержат корректные настройки баффов', () => {
  assert.deepStrictEqual(game.BUFF_COST, { shield: 3, boost: 2, double: 4 });
  assert.strictEqual(game.BUFF_DURATION.shield, 6);
  assert.strictEqual(game.BUFF_DURATION.boost, 5);
  assert.strictEqual(game.BUFF_DURATION.double, 8);
});

// 9) calcScoreGain edge cases
test('calcScoreGain: защищается от отрицательных/неизвестных значений', () => {
  // неизвестная сложность -> множитель 1.0
  const unknownDiff = game.calcScoreGain(100, 'nightmare', 1, 0, false);
  assert.strictEqual(unknownDiff, 100);
  // отрицательный уровень не должен ломать расчёт
  const negLevel = game.calcScoreGain(100, 'normal', -5, 0, false);
  assert.strictEqual(negLevel, 100);
  // комбо ограничивается (больше 10 не даёт бесконечный рост)
  const combo10 = game.calcScoreGain(100, 'normal', 1, 10, false);
  const combo999 = game.calcScoreGain(100, 'normal', 1, 999, false);
  assert.strictEqual(combo10, combo999);
});

console.log(`\nResult: ${passed} passed, ${failed} failed, ${passed + failed} total\n`);
if (failed > 0) process.exit(1);
