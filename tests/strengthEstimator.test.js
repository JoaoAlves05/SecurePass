import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { estimate, ANALYSED_LENGTH } from '../src/strength/estimator.js';

const verdict = value => estimate(value).verdict;
const rates = (value, expected) => assert.equal(verdict(value), expected, value);

test('an empty value has no estimate and no suggestion', () => {
  assert.deepEqual(estimate(''), { guessesLog10: 0, verdict: 'Weak', suggestions: [], truncated: false });
});

test('common, patterned and accent-free Portuguese passwords are Weak', () => {
  for (const value of ['portugalcampeao', 'chocolatequente', 'sportingcampeonato', 'qazwsxedcrfvtgb', 'qwertzuiopasdfg', '1q2w3e4r5t6y7u8i', 'aaabbbcccdddeeefffggghhhiiijjj', '111222333444555666777888999000', 'Xy7!Xy7!Xy7!Xy7!Xy7!', 'TramagalTramagalTramagal', 'B3nf1ca2025']) rates(value, 'Weak');
});

test('predictable word, year and substitution shapes are never above Fair', () => {
  for (const value of ['P@ssw0rd-2026-Lisboa', 'Benfica1904!Benfica', 'B3nfica1904!Benf1ca', 'Sporting#1906#Sporting', 'S3nh@F0rte2026!', 'Girassol_Girassol_Girassol7', 'marmelada#girafa#', 'MariaJoaoSilvaCosta', 'aB3$xY9!qL2', 'kW7!pZ2#mQ9$vbbb', 'SecurePassword2026!!']) assert.ok(['Weak', 'Fair'].includes(verdict(value)), `${value}: ${verdict(value)}`);
});

test('the accepted exceptions keep the level that was shown before integration', () => {
  rates('Marmelada48213#!Girafa', 'Strong');
  rates('w3lc0me-Tramagal-Kx9$qZ', 'Excellent');
  rates('zz-abcd-zz-Kp9!mQ7#vT', 'Excellent');
  rates('MyPassword-is-very-long-2026', 'Excellent');
});

test('a long random password is Excellent and accents do not change the result', () => {
  rates('kW7!pZ2#mQ9$vB4&nH6*jL8?', 'Excellent');
  assert.equal(estimate('campeão verão João').guessesLog10, estimate('campeao verao Joao').guessesLog10);
});

const random = (length, alphabet) => Array.from(webcrypto.getRandomValues(new Uint32Array(length)), v => alphabet[v % alphabet.length]).join('');
const PRINTABLE = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*()-_=+[]{}';

test('random passwords of 16 characters are at least Strong and of 24 Excellent', () => {
  let strong = 0;
  for (let i = 0; i < 200; i++) strong += ['Strong', 'Excellent'].includes(verdict(random(16, PRINTABLE)));
  assert.ok(strong >= 190, `${strong}/200`);
  for (let i = 0; i < 20; i++) assert.equal(verdict(random(24, PRINTABLE)), 'Excellent');
});

test('only the first 32 characters are analysed and the result says so', () => {
  assert.equal(ANALYSED_LENGTH, 32);
  const start = random(32, PRINTABLE);
  assert.equal(estimate(`${start}tail`).guessesLog10, estimate(start).guessesLog10);
  assert.equal(estimate(`${start}tail`).truncated, true);
  assert.equal(estimate(start).truncated, false);
  assert.equal(verdict('a'.repeat(32) + random(40, PRINTABLE)), 'Weak');
});

test('suggestions describe the pattern, never ask for symbols and never quote the password', () => {
  for (const value of ['P@ssw0rd-2026-Lisboa', 'portugalcampeao', 'qazwsxedcrfvtgb', 'Zarolhito2026!']) {
    const { suggestions } = estimate(value);
    assert.ok(suggestions.length, value);
    for (const text of suggestions) {
      assert.doesNotMatch(text, /add (a |an )?(symbol|number|digit|capital|uppercase)/i);
      assert.doesNotMatch(text, /Zarolhito|ssw0rd|portugalcampeao|qazwsx/i);
    }
  }
});
