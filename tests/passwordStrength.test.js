import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePassword } from '../src/passwordStrength.js';

test('an empty password scores zero', () => {
  const result = evaluatePassword('');
  assert.equal(result.score, 0);
  assert.equal(result.entropy, 0);
  assert.equal(result.verdict, 'Weak');
});

test('short passwords stay weak however varied they are', () => {
  const result = evaluatePassword('aB3$xY9!qL2');
  assert.equal(result.verdict, 'Weak');
  assert.ok(result.score <= 0.35);
  assert.ok(result.suggestions.some(tip => tip.startsWith('Use a longer password')));
});

test('common words, sequences and repeats are capped as weak', () => {
  for (const value of ['MyPassword-is-very-long-2026', 'zz-abcd-zz-Kp9!mQ7#vT', 'Xy7!Xy7!Xy7!Xy7!Xy7!']) {
    const result = evaluatePassword(value);
    assert.equal(result.verdict, 'Weak', value);
    assert.ok(result.suggestions.includes('Avoid common words, sequences and repeated patterns.'), value);
  }
});

test('length and variety raise the rating in steps', () => {
  assert.equal(evaluatePassword('kW7!pZ2#mQ9$').verdict, 'Fair');
  assert.equal(evaluatePassword('kW7!pZ2#mQ9$vB4&nH').verdict, 'Strong');
  assert.equal(evaluatePassword('kW7!pZ2#mQ9$vB4&nH6*jL8?').verdict, 'Excellent');
  assert.ok(evaluatePassword('x'.repeat(40)).score <= 0.2);
});

test('every result carries the reuse warning and no invented crack time', () => {
  const result = evaluatePassword('kW7!pZ2#mQ9$vB4&nH6*jL8?');
  assert.match(result.suggestions.at(-1), /unique password for every account/);
  assert.equal(result.crackTime, 'Not estimated for human passwords');
});
