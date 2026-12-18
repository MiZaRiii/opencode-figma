import test from 'node:test';
import assert from 'node:assert/strict';

import {
  advanceDisplay,
  displayMode,
  upcomingReset,
  formatCountdown,
} from '../src/view-state.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------------------
// advanceDisplay
// ---------------------------------------------------------------------------

for (const [name, half, expected] of [
  ['клавиатура', undefined, ['5h', 'week', 'both', '5h']],
  ['верхняя половина', '5h', ['5h', 'week', 'both', '5h']],
  ['нижняя половина', 'week', ['week', '5h', 'both', 'week']],
]) {
  test(`advanceDisplay: ${name}`, () => {
    let cycle;
    for (const mode of expected) {
      cycle = advanceDisplay(cycle, half);
      assert.equal(cycle?.mode ?? 'both', mode);
    }
  });
}

test('advanceDisplay: пока цикл не завершён, он продолжает идти от первой выбранной дуги', () => {
  const start = advanceDisplay(undefined, 'week');
  const second = advanceDisplay(start, '5h');
  assert.deepEqual(second, { first: 'week', mode: '5h' });
  assert.equal(advanceDisplay(second, '5h'), undefined);
});

// ---------------------------------------------------------------------------
// displayMode
// ---------------------------------------------------------------------------

test('displayMode: закреплённый режим важнее наведения', () => {
  assert.equal(displayMode('5h', 'week'), '5h');
  assert.equal(displayMode('week', '5h'), 'week');
  assert.equal(displayMode('5h', null), '5h');
  assert.equal(displayMode('week', undefined), 'week');
});

test('displayMode: при pinned = both используется hovered', () => {
  assert.equal(displayMode('both', '5h'), '5h');
  assert.equal(displayMode('both', 'week'), 'week');
});

test('displayMode: при pinned = both и пустом hovered отдаёт both', () => {
  assert.equal(displayMode('both', null), 'both');
  assert.equal(displayMode('both', undefined), 'both');
});

// ---------------------------------------------------------------------------
// upcomingReset
// ---------------------------------------------------------------------------

const at = (now, offset, percent = 50) => ({ percent, resetAt: now + offset });

test('upcomingReset: нет данных — null', () => {
  const now = 1_700_000_000_000;
  assert.equal(upcomingReset({ '5h': null, week: null }, 'both', now), null);
  assert.equal(upcomingReset({ '5h': null, week: null }, '5h', now), null);
});

test('upcomingReset: both берёт ближайший строго будущий', () => {
  const now = 1_700_000_000_000;
  const limits = { '5h': at(now, 2 * HOUR), week: at(now, HOUR) };
  assert.equal(upcomingReset(limits, 'both', now), now + HOUR);

  // порядок окон не важен
  const swapped = { '5h': at(now, HOUR), week: at(now, 2 * HOUR) };
  assert.equal(upcomingReset(swapped, 'both', now), now + HOUR);
});

test('upcomingReset: both игнорирует прошедшее и равное now', () => {
  const now = 1_700_000_000_000;
  const limits = { '5h': at(now, -HOUR), week: at(now, 3 * HOUR) };
  assert.equal(upcomingReset(limits, 'both', now), now + 3 * HOUR);

  const equalNow = { '5h': at(now, 0), week: at(now, 3 * HOUR) };
  assert.equal(upcomingReset(equalNow, 'both', now), now + 3 * HOUR);
});

test('upcomingReset: both со всеми прошедшими/равными — null', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    upcomingReset({ '5h': at(now, -MIN), week: at(now, 0) }, 'both', now),
    null,
  );
});

test('upcomingReset: строго будущий на 1 мс возвращается', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    upcomingReset({ '5h': at(now, 1), week: null }, 'both', now),
    now + 1,
  );
});

test('upcomingReset: режим 5h возвращает только своё будущее окно', () => {
  const now = 1_700_000_000_000;
  const limits = { '5h': at(now, HOUR), week: at(now, 2 * HOUR) };
  assert.equal(upcomingReset(limits, '5h', now), now + HOUR);

  const past = { '5h': at(now, -HOUR), week: at(now, 2 * HOUR) };
  assert.equal(upcomingReset(past, '5h', now), null);
});

test('upcomingReset: режим week возвращает только своё будущее окно', () => {
  const now = 1_700_000_000_000;
  const limits = { '5h': at(now, HOUR), week: at(now, 2 * HOUR) };
  assert.equal(upcomingReset(limits, 'week', now), now + 2 * HOUR);

  const past = { '5h': at(now, HOUR), week: at(now, -HOUR) };
  assert.equal(upcomingReset(past, 'week', now), null);
});

test('upcomingReset: окно null для выбранного режима — null', () => {
  const now = 1_700_000_000_000;
  const limits = { '5h': at(now, HOUR), week: at(now, 2 * HOUR) };
  assert.equal(upcomingReset({ '5h': null, week: limits.week }, '5h', now), null);
  assert.equal(upcomingReset({ '5h': limits['5h'], week: null }, 'week', now), null);
});

test('upcomingReset: реальный нулевой остаток с будущим сбросом возвращается', () => {
  const now = 1_700_000_000_000;
  const limits = { '5h': at(now, HOUR, 0), week: at(now, 2 * HOUR, 0) };
  assert.equal(upcomingReset(limits, '5h', now), now + HOUR);
  assert.equal(upcomingReset(limits, 'both', now), now + HOUR);
});

// ---------------------------------------------------------------------------
// formatCountdown
// ---------------------------------------------------------------------------

test('formatCountdown: null — пустая строка', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCountdown(null, now), '');
});

test('formatCountdown: прошедший и равный now — пустая строка', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCountdown(now, now), '');
  assert.equal(formatCountdown(now - 1, now), '');
  assert.equal(formatCountdown(now - HOUR, now), '');
});

test('formatCountdown: нулевой реальный остаток (равные времена) — пустая строка', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCountdown(now, now), '');
});

test('formatCountdown: минуты округляются вверх', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCountdown(now + 1, now), '1м');
  assert.equal(formatCountdown(now + 30_000, now), '1м');
  assert.equal(formatCountdown(now + MIN, now), '1м');
  assert.equal(formatCountdown(now + MIN + 1, now), '2м');
  assert.equal(formatCountdown(now + 61_000, now), '2м');
});

test('formatCountdown: менее часа — только минуты', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCountdown(now + 59 * MIN, now), '59м');
  assert.equal(formatCountdown(now + 45 * MIN, now), '45м');
});

test('formatCountdown: часы и минуты', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCountdown(now + HOUR + 23 * MIN, now), '1ч 23м');
  assert.equal(formatCountdown(now + 2 * HOUR, now), '2ч 0м');
});

test('formatCountdown: дни и часы', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCountdown(now + 2 * DAY + 12 * HOUR, now), '2д 12ч');
  assert.equal(formatCountdown(now + 3 * DAY + 5 * HOUR, now), '3д 5ч');
});
