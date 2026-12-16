import { decryptPayloadWithKey, protectCheckpoint } from '../vault/crypto.js';
import { readRecoveryRecords, removeStorage } from '../utils/storage.js';
import { loadSettings } from '../settings.js';
import * as session from '../vault/session.js';
import { rewrapDeviceKey2 } from './deviceKeyProtection2.js';

export const enrolledWriter = (writer, devices) => Boolean(writer && devices.some(device => device.id === writer.author && device.publicKey === writer.envelope.publicKey));

// Every retained local copy moves together. One unreadable copy stops the whole
// transition, so a replaced master never strands a checkpoint silently.
export async function reprotectCheckpoints(record, oldBytes, nextRecord, newBytes) {
  const expectedRecoveryRecords = await readRecoveryRecords(); const recoveryRecords = [];
  for (const checkpoint of expectedRecoveryRecords) {
    let payload;
    try {
      if (checkpoint.vaultId !== record.vaultId || checkpoint.keyEpoch !== record.keyEpoch) throw new Error('Different protection.');
      payload = await decryptPayloadWithKey(checkpoint, oldBytes);
    } catch { throw new Error('An older checkpoint needs its previous password or is damaged. Review it in Backups & recovery first. Nothing was changed.'); }
    recoveryRecords.push(await protectCheckpoint(checkpoint, payload.entries, nextRecord, newBytes, payload));
  }
  return { recoveryRecords, expectedRecoveryRecords };
}
export async function rewrapWriter(writer, record, oldBytes, nextRecord, newBytes) {
  const { envelope, privateKey } = await rewrapDeviceKey2(writer.envelope, oldBytes, record, newBytes, nextRecord);
  return { writer: { author: writer.author, envelope }, privateKey };
}
export async function requireProtocol2(record) {
  if (record?.version !== 3) throw new Error('A local vault-v3 is required.');
  if ((await loadSettings()).useSync) throw new Error('Pause legacy Chrome Sync before protocol-v2 administration.');
}
// The committed epoch already invalidates old sessions and biometric wrappers
// after a restart; this is cleanup, so a failure here never undoes the commit.
export async function activateEpoch(record, entries, bytes, generation) {
  await removeStorage('local', ['securepassBiometric', 'securepassTrustedDeviceKey']).catch(() => {});
  await session.activate(record, entries, bytes, generation, { authenticated: true });
}
