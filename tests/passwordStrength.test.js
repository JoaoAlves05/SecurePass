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

test('predictable passwords never rate above Fair', () => {
  for (const value of ['P@ssw0rd-2026-Lisboa', 'Benfica1904!Benfica', 'B3nfica1904!Benf1ca', 'Sporting#1906#Sporting',
    'Primavera2025!!', 'S3nh@F0rte2026!', 'Marmelada48213#!Girafa', 'Girassol_Girassol_Girassol7', 'TramagalTramagalTramagal', 'w3lc0me-Tramagal-Kx9$qZ']) {
    assert.ok(['Weak', 'Fair'].includes(evaluatePassword(value).verdict), `${value}: ${evaluatePassword(value).verdict}`);
  }
});

// Each of these has only one predictable trait, so each rule is exercised on its own.
test('substitutions, years, repeated words and word-number-symbol shapes are each recognised', () => {
  for (const value of [
    'xQ7#Tr4m4g4l-9vK!zW2&Tramagal', // repeated word, visible only after undoing substitutions
    'xQ7#Porto-9vK!1987zW2&mB5', // year beside a word
    'Marmelada48213#!Girafa', // words with digits and symbols
    'xQ7#-9vK!zW2&p@ssw0rd-Lm' // substituted common word
  ]) {
    const result = evaluatePassword(value);
    assert.ok(['Weak', 'Fair'].includes(result.verdict), `${value}: ${result.verdict}`);
    assert.ok(result.suggestions.includes('Avoid common words, sequences and repeated patterns.'), value);
  }
});

test('a capped rating that is not common reads as Fair, with a score the badge agrees with', () => {
  const { score, verdict } = evaluatePassword('Marmelada48213#!Girafa');
  assert.equal(verdict, 'Fair');
  assert.ok(score >= 0.45 && score < 0.6, String(score));
});

test('long random passwords stay Excellent, even with a chance year or only lowercase letters', () => {
  for (const value of ['q7$Vn2!kZr9@Lm4#Tx8&Bw3^Hd6*', 'Zk8#qW1987!vR4$mT2&xN7^pL5*', 'vhqzkdmwbpxjtrnfyclgsuea', 'kW7!pZ2#mQ9$vB4&nH6*jL8?', '839201746650298317465029']) {
    assert.equal(evaluatePassword(value).verdict, 'Excellent', value);
  }
});

test('a chance run of three identical characters does not sink a long random password', () => {
  assert.equal(evaluatePassword('q7$Vn2!kZr9@Lm4#Tx8&Bw3^^^Hd6*pJ5').verdict, 'Excellent');
  assert.equal(evaluatePassword('q7$Vn2!kZr9@Lm4#Tx8&Bw3Hd6*pJ!!!!!!').verdict, 'Weak');
  assert.equal(evaluatePassword('kW7!pZ2#mQ9$vbbb').verdict, 'Weak');
});

test('patterns built from short runs of repeated characters stay weak however long', () => {
  for (const value of ['aaabbbcccdddeeefffggghhhiiijjj', '111222333444555666777888999000', 'q7$Vn2!kZr9@Lm4#Tx8&Bw3aaaHd6*!!!!!!']) {
    assert.equal(evaluatePassword(value).verdict, 'Weak', value);
  }
});
