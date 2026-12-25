import { getDB, recordRevision, CHECKPOINT_LIMIT } from '../utils/storage.js';
import { DB_STORE_NAME, VAULT_KEY } from '../constants.js';
import { PUBLICATION_STATE_KEY, preparePublication, enqueuePublication } from './publicationModel.js';
import { signedHistoryKey, appendSignedHistory } from './signedHistoryModel.js';
import { requireAuthorityState } from './authorizationGraph.js';

// First complete copy of a received vault in this profile. Everything that makes
// it usable and linked is committed together, or the profile stays as it was.
export async function installReceivedVault({ expectedLocal, expectedRecovery, recoveryRecords, state, record, authority, administration, binding, writer, packets, signedPacket, validateCommit }) {
  const verified = requireAuthorityState(state, { live: true });
  if (verified.hash !== authority.head || [verified.payload, binding, signedPacket.publication].some(value => value.vaultId !== record.vaultId) || verified.payload.keyEpoch !== record.keyEpoch || signedPacket.authorization !== authority.head || signedPacket.publication.revisionId !== record.revision || recoveryRecords.some(value => value.keyEpoch !== record.keyEpoch)) throw new Error('Received vault context mismatch.');
  if (!verified.payload.devices.some(device => device.id === writer.author && device.publicKey === writer.envelope.publicKey)) throw new Error('This device is not enrolled in the received authority.');
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readwrite'); const store = tx.objectStore(DB_STORE_NAME); let failure;
    const live = store.get(VAULT_KEY); const recovery = store.get('recovery'); const known = store.get(`driveAuthorization:${record.vaultId}`); const history = store.get(signedHistoryKey(record.vaultId)); const publication = store.get(PUBLICATION_STATE_KEY);
    publication.onsuccess = () => {
      try {
        validateCommit();
        if (recordRevision(live.result) !== recordRevision(expectedLocal) || JSON.stringify(recovery.result || []) !== JSON.stringify(expectedRecovery)) throw new Error('This device\'s vault changed. Review the connection again.');
        if (known.result || history.result?.packets.length) throw new Error('This device already has authority for that vault. Use it instead of connecting again.');
        const previous = publication.result || { operations: [] };
        const next = { ...previous, enabled: true, administrationEnabled: true, binding: { accountId: binding.accountId, vaultId: binding.vaultId, generation: binding.generation }, writer };
        enqueuePublication(next, preparePublication(next.binding, signedPacket.publication, signedPacket.authorization));
        store.put(record, VAULT_KEY); store.put(recoveryRecords.slice(0, CHECKPOINT_LIMIT), 'recovery'); store.delete('syncOutbox');
        store.put(authority, `driveAuthorization:${record.vaultId}`); store.put(administration, `driveAdministration:${record.vaultId}`);
        store.put([...packets, signedPacket].reduce((value, packet) => appendSignedHistory(value, packet), undefined), signedHistoryKey(record.vaultId));
        store.put(next, PUBLICATION_STATE_KEY);
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = tx.onabort = () => { db.close(); reject(failure || tx.error || new Error('The received vault was not saved.')); };
  });
}

// Leaves a linked vault: a new, unlinked vault with the same logins replaces it, and the
// old one stays only as a recoverable copy. Authority and queue of the old vault go away
// together with it, or nothing changes.
export async function installDetachedVault({ expectedLocal, expectedRecovery, recoveryRecords, record, validateCommit }) {
  const old = expectedLocal.vaultId; const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readwrite'); const store = tx.objectStore(DB_STORE_NAME); let failure;
    const live = store.get(VAULT_KEY); const recovery = store.get('recovery');
    recovery.onsuccess = () => {
      try {
        validateCommit();
        if (recordRevision(live.result) !== recordRevision(expectedLocal) || JSON.stringify(recovery.result || []) !== JSON.stringify(expectedRecovery)) throw new Error('This device\'s vault changed. Try again.');
        store.put(record, VAULT_KEY); store.put(recoveryRecords.slice(0, CHECKPOINT_LIMIT), 'recovery'); store.delete('syncOutbox');
        for (const key of [`driveAuthorization:${old}`, `driveAdministration:${old}`, signedHistoryKey(old), PUBLICATION_STATE_KEY]) store.delete(key);
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = tx.onabort = () => { db.close(); reject(failure || tx.error || new Error('The vault was not detached.')); };
  });
}
