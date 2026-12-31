import { readLocalVaultRecordRaw, writeLocalVaultRecordRaw, recordRevision } from '../utils/storage.js';
import { prepareMutationPublication } from '../sync/mutationPublication.js';
import { publicationStore } from '../sync/publicationStore.js';
import { sameBinding } from '../sync/publicationModel.js';
export async function loadRecord() {
  return await readLocalVaultRecordRaw() || null;
}
export async function commitRecord(record, expected, options = {}) {
  const prepared = options.drivePublication ? null : await prepareMutationPublication(record, expected, options.signedPackets);
  if (options.requireDriveContext) {
    const packet = options.drivePublication || prepared?.packet;
    if (!packet || !sameBinding(packet.binding, options.requireDriveContext.binding) || packet.authorization !== options.requireDriveContext.authorization) throw new Error('Drive merge binding or authorization changed before commit. Review again.');
  }
  await writeLocalVaultRecordRaw(record, expected, {
    ...options,
    ...(prepared ? { drivePublication: prepared.packet, expectedDriveBinding: prepared.binding, validateCommit: () => { options.validateCommit?.(); prepared.assertSession?.(); } } : {})
  });
}
export async function assertCurrent(record) {
  if (recordRevision(await readLocalVaultRecordRaw()) !== recordRevision(record)) throw new Error('The vault changed. Unlock again.');
}
