import { readLocalVaultRecordRaw } from '../utils/storage.js';
import { validateMaster } from '../validation.js';
import { decryptRecord } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { loadSettings } from '../settings.js';

// A live/biometric content session alone is never administrative authority.
export async function authenticateAdministration(passphrase) {
  validateMaster(passphrase);
  const record = await readLocalVaultRecordRaw();
  if (![2, 3].includes(record?.version)) throw new Error('Unlock a supported local vault before administration.');
  if (record.version === 3 && (await loadSettings()).useSync) throw new Error('Pause legacy Chrome Sync before protocol-v2 administration.');
  const active = await session.current(record);
  try {
    const proof = await decryptRecord(record, passphrase); proof.bytes.fill(0);
    const assertCurrent = () => { session.assertGeneration(active.epoch); if (active.deadline <= Date.now()) throw new Error('Vault is locked'); };
    assertCurrent(); return { record, active, assertCurrent };
  } catch (error) { active.bytes.fill(0); throw error; }
}
