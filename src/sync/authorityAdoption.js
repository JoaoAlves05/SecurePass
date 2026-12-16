import { withVaultOperation } from '../vault/queue.js';
import { encryptEntries } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw } from '../utils/storage.js';
import { authenticateAdministration } from './administrationContext.js';
import { readAdministration, commitAdministration } from './administrationStore.js';
import { verifyAdministration2 } from './administration2.js';
import { unlockAdministrationPublication2 } from './administrationProtocol2.js';
import { verifyAuthorityGraph, authorityState, requireAuthorityState } from './authorizationGraph.js';
import { canonicalRecord3, createSignedRevision2, verifySignedRevision2, revisionReference, anchorReferences } from './revisionProtocol2.js';
import { readSignedHistory } from './signedHistoryStore.js';
import { unlockDeviceKey } from './signingKeyProtection.js';
import { sameBinding } from './publicationModel.js';
import { createDriveReader } from './driveTransport.js';
import { getBoundGoogleToken, assertGoogleBinding } from './googleConnection.js';
import { discoverAuthority } from './authorityDiscovery.js';

const REVIEW_MS = 2 * 60 * 1000;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Internal controller; no message route invokes it. Network access happens only
// during review, never under the vault lock.
export function createAuthorityAdoption({ getToken = getBoundGoogleToken, assertAccount = assertGoogleBinding, fetchImpl, now = Date.now } = {}) {
  const reviews = new WeakMap();

  async function review({ signal } = {}) {
    const record = await readLocalVaultRecordRaw();
    if (record?.version !== 3) throw new Error('A local vault-v3 is required for authority adoption.');
    const snapshot = await readAdministration(record.vaultId);
    await verifyAdministration2(snapshot, record);
    const binding = snapshot.publication?.binding;
    if (binding?.vaultId !== record.vaultId) throw new Error('Bind this vault to a Drive account first.');
    const assertCurrent = async () => {
      await assertAccount(binding);
      const live = await readAdministration(record.vaultId);
      if (!sameBinding(live.publication?.binding, binding) || !same(live.authority, snapshot.authority)) throw new Error('Authority or Drive binding changed. Review again.');
    };
    const reader = createDriveReader({ getToken, assertBinding: assertCurrent, fetchImpl });
    const found = await discoverAuthority({
      reader, binding, assertCurrent, signal,
      trust: { vaultId: record.vaultId, rootFingerprint: snapshot.authority.rootFingerprint },
      localChain: snapshot.authority.chain,
      // Receipts belong to one account; another account owes us no history.
      published: snapshot.administration.operations.filter(value => value.phase === 'published' && value.receipt?.binding?.accountId === binding.accountId).map(value => value.head)
    });
    const token = Object.freeze({ relation: found.relation, localHead: found.localHead, remoteHeads: found.remoteHeads, expiresAt: now() + REVIEW_MS });
    reviews.set(token, { found, authority: snapshot.authority, expiresAt: token.expiresAt });
    return token;
  }

  function adopt(passphrase, token) {
    const held = reviews.get(token);
    if (!held) throw new Error('A current authority review is required.');
    const { found } = held;
    if (found.relation === 'fork') throw new Error('Administrative fork found. Both branches were preserved; explicit resolution is required.');
    if (found.relation !== 'remote-ahead') throw new Error('There is no newer received authority to adopt.');
    return withVaultOperation(async () => {
      const { record, active, assertCurrent } = await authenticateAdministration(passphrase);
      const validateCommit = () => { assertCurrent(); if (now() >= held.expiresAt) throw new Error('Authority review expired. Review again.'); };
      try {
        validateCommit();
        const previous = await readAdministration(record.vaultId);
        if (!same(previous.authority, held.authority) || !sameBinding(previous.publication?.binding, found.binding)) throw new Error('Authority or Drive binding changed. Review again.');
        await assertAccount(found.binding);
        const before = await verifyAdministration2(previous, record);
        const trust = { vaultId: record.vaultId, rootFingerprint: previous.authority.rootFingerprint, checkpoint: before.hash };
        const state = authorityState(await verifyAuthorityGraph(found.chain, { ...trust, expectedHead: found.packet.head }));
        const { payload } = requireAuthorityState(state, { live: true });
        if (payload.keyEpoch !== record.keyEpoch || payload.protectionDigest !== before.payload.protectionDigest) throw new Error('Received authority rotated the vault keys. Adopting a rotation is not supported yet; local data was not changed.');
        // Proves the received admin key and root wrapper, not just public signatures.
        const opened = await unlockAdministrationPublication2(found.packet.body, { vaultId: record.vaultId, revisionId: found.packet.head }, trust, passphrase);
        try {
          if (opened.bytes.length !== active.bytes.length || opened.bytes.some((value, index) => value !== active.bytes[index])) throw new Error('Received authority protects a different vault key.');
        } finally { opened.bytes.fill(0); }

        const { keyHistory: _history, recoveryMaterial: _recovery, localWriter, ...kept } = previous.administration;
        const authorized = localWriter && payload.devices.some(device => device.id === localWriter.author && device.publicKey === localWriter.envelope.publicKey);
        const administration = {
          ...kept, envelope: opened.administrativeKey,
          ...(authorized ? { localWriter } : {}),
          ...(opened.material.keyHistory ? { keyHistory: opened.material.keyHistory } : {}),
          ...(opened.material.recovery ? { recoveryMaterial: opened.material.recovery } : {})
        };
        let nextRecord; let signedPacket;
        if (authorized) {
          const history = await readSignedHistory(record.vaultId);
          const stored = history.packets.find(packet => packet.publication.revisionId === record.revision);
          if (stored) {
            // Authenticate the local content under the authority that was live here,
            // then carry it forward as a same-content child under the new one.
            const reference = stored.authorization === before.hash ? undefined : anchorReferences(before).find(value => value.revision === record.revision);
            if (stored.authorization !== before.hash && !reference) throw new Error('Current historical content has no authenticated administrative anchor.');
            const original = await verifySignedRevision2(stored.publication.body, stored.publication, { graph: requireAuthorityState(before, { live: true }).graph, reference });
            if (!same(original.record, canonicalRecord3(record))) throw new Error('Current signed content differs from the local record.');
            const privateKey = await unlockDeviceKey(localWriter.envelope, active.bytes, record);
            nextRecord = await encryptEntries(record, active.entries, active.bytes);
            const body = await createSignedRevision2(nextRecord, { author: localWriter.author, privateKey, state, parents: [revisionReference(original)] });
            signedPacket = { authorization: state.hash, publication: { vaultId: record.vaultId, revisionId: nextRecord.revision, body } };
          } else if (previous.publication.enabled) throw new Error('Current signed content is unavailable. Preserve the branch and review rebase.');
        }
        await commitAdministration({
          record, previous, state, nextRecord, signedPacket, administration, validateCommit,
          authority: { ...previous.authority, head: state.hash, chain: found.chain }
        });
        reviews.delete(token);
        if (nextRecord) await session.activate(nextRecord, active.entries, active.bytes, active.epoch);
        return { head: state.hash, previousHead: before.hash, devices: payload.devices.map(device => ({ ...device })), writerAuthorized: Boolean(authorized), contentRevision: (nextRecord || record).revision };
      } finally { active.bytes.fill(0); }
    });
  }
  return { review, adopt };
}
