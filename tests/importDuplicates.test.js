import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome } from './helpers/chrome.js';
installChrome();
const { planImport } = await import('../src/vault/backupService.js');

const entry = (id, password, extra = {}) => ({ id, site: 'https://bank.example', username: 'ana', password, notes: '', ...extra });
const count = (current, incoming, strategy = 'keep-both') => planImport(current, incoming, strategy).duplicatedPasswords;

test('keep-both counts an account that ends up with two passwords', () => {
  assert.equal(count([entry('a', 'Fictional old 1!')], [entry('a', 'Fictional new 1!')]), 1);
  assert.equal(count([entry('a', 'Fictional old 1!')], [entry('b', 'Fictional new 1!')]), 1);
});

test('differences other than the password are not counted', () => {
  assert.equal(count([entry('a', 'Fictional same 1!')], [entry('a', 'Fictional same 1!', { notes: 'changed' })]), 0);
});

test('a reused ID that belongs to a different account duplicates nothing', () => {
  assert.equal(count([entry('a', 'Fictional old 1!')], [entry('a', 'Fictional new 1!', { username: 'rui' })]), 0);
});

test('accounts are counted once, including variants inside one file', () => {
  assert.equal(count([], [entry('a', 'Fictional one 1!'), entry('b', 'Fictional two 1!'), entry('c', 'Fictional three 1!')]), 1);
});

test('importing the same file again duplicates nothing', () => {
  const first = planImport([entry('a', 'Fictional old 1!')], [entry('a', 'Fictional new 1!')], 'keep-both');
  assert.equal(count(first.entries, [entry('a', 'Fictional new 1!')]), 0);
});

test('keeping or replacing current entries creates no duplicates', () => {
  for (const strategy of ['skip', 'replace']) assert.equal(count([entry('a', 'Fictional old 1!')], [entry('a', 'Fictional new 1!')], strategy), 0, strategy);
});
