import test from 'node:test';
import assert from 'node:assert/strict';
import { crackTime } from '../src/strength/crackTime.js';

test('guesses become a time at one million guesses per second', () => {
  assert.equal(crackTime(0), 'less than a second');
  assert.equal(crackTime(8), 'minutes');
  assert.equal(crackTime(15), 'years');
  assert.equal(crackTime(60), 'over 1,000 years');
});

// The limits of Fair, Strong and Excellent in estimator.js.
test('the time does not contradict the rating', () => {
  assert.equal(crackTime(14.99), 'years');
  assert.equal(crackTime(15), 'years');
  assert.equal(crackTime(18), 'over 1,000 years');
});

test('each range ends where the next one starts', () => {
  const at = seconds => crackTime(6 + Math.log10(seconds));
  const DAY = 86400; const YEAR = 365 * DAY;
  for (const [limit, before, after] of [[1, 'less than a second', 'seconds'], [60, 'seconds', 'minutes'], [3600, 'minutes', 'hours'], [DAY, 'hours', 'days'], [30 * DAY, 'days', 'months'], [YEAR, 'months', 'years'], [100 * YEAR, 'years', 'centuries'], [1000 * YEAR, 'centuries', 'over 1,000 years']]) {
    assert.equal(at(limit * 0.99), before);
    assert.equal(at(limit * 1.01), after);
  }
});
