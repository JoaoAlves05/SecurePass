import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';

installChrome();
const { validateMaster } = await import('../src/validation.js');
const { masterRefusal } = await import('../src/strength/blocklist.js');
const vault = await import('../src/cryptoVault.js');
beforeEach(() => resetStorage());

const BLOCKED = ['1qaz2wsx3edc4rfv', '123456789987654321', '1QAZ2WSX3EDC4RFV', 'SecurePass2026!!!!', 'S3cur3P@ss-S3cur3P@ss', 'secure-pass-123456789', 'securepasssecurepass', 'MySecurePass123456!'];
const ALLOWED = ['my securepass phrase has many words', 'securepass-lisboa-gato-azul', 'SecurePassword2026!!', 'Fictional master 123!', 'correct horse battery staple', '                ', 'ção '.repeat(16)];

test('a new master password that is a leaked password or a SecurePass derivative is refused with a reason', () => {
  for (const value of BLOCKED) {
    assert.match(masterRefusal(value), /leaked passwords|name SecurePass/, value);
    assert.throws(() => validateMaster(value, true), /leaked passwords|name SecurePass/, value);
    assert.equal(validateMaster(value), value, 'unlocking must never consult the list');
  }
});

test('phrases, spaces, Unicode and long values stay accepted without composition rules', () => {
  for (const value of ALLOWED) {
    assert.equal(masterRefusal(value), null, value);
    assert.equal(validateMaster(value, true), value);
  }
});

test('the refusal is immediate for a long adversarial value', () => {
  const started = performance.now();
  masterRefusal(`${'securepass$5'.repeat(80)}x`);
  masterRefusal('$'.repeat(1024));
  assert.ok(performance.now() - started < 200);
});

test('the vault refuses a blocked password when it is created', async () => {
  assert.throws(() => vault.initializeVault('securepasssecurepass'), /name SecurePass/);
  assert.equal((await vault.vaultStatus()).initialized, false);
});
