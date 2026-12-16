import { withVaultOperation } from '../vault/queue.js';
import { decryptPayloadWithKey } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { validateMaster } from '../validation.js';
import { authenticateAdministration } from './administrationContext.js';
import { authorityAdoption } from './authorityAdoption.js';
import { readContent } from './contentDiscovery.js';
import { readAdministration, commitAdministration } from './administrationStore.js';
import { verifyAdministration2, currentContentReference } from './administration2.js';
import { verifyAdministrationPublication2, unlockAdministrationPublication2 } from './administrationProtocol2.js';
import { verifyAuthorityGraph, authorityState, authorityDigest } from './authorizationGraph.js';
import { unlockAdministrativeKey } from './signingKeyProtection.js';
import { openKeyHistory } from './keyHistory.js';
import { revisionReference } from './revisionProtocol2.js';
import { prepareEpoch, newWriter } from './epochPreparation.js';
import { enrolledWriter, reprotectCheckpoints, rewrapWriter, activateEpoch } from './epochTransition.js';
import { sameBinding } from './publicationModel.js';

const REVIEW_MS = 2 * 60 * 1000;
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A device stays only when no branch removed it: present in both, or added by
// one branch after they separated. A reused identity with another key is dropped.
async function keptDevices(chain, left, right) {
  const nodes = new Map(await Promise.all(chain.map(async node => [await authorityDigest(node.payload), node.payload])));
  const ancestors = hash => { const seen = new Set(); const queue = [hash]; while (queue.length) { const value = queue.pop(); if (seen.has(value)) continue; seen.add(value); queue.push(...nodes.get(value).parents); } return seen; };
  const theirs = ancestors(right.hash); const before = new Set([...ancestors(left.hash)].filter(hash => theirs.has(hash)).flatMap(hash => nodes.get(hash).devices.map(device => device.id)));
  const a = new Map(left.payload.devices.map(device => [device.id, device])); const b = new Map(right.payload.devices.map(device => [device.id, device]));
  return [...new Set([...a.keys(), ...b.keys()])].filter(key => a.has(key) && b.has(key) ? a.get(key).publicKey === b.get(key).publicKey : !before.has(key)).map(key => ({ ...(a.get(key) || b.get(key)) }));
}

// Only the two joined branches enter the new signed state. Any other concurrent branch stays
// untouched at the provider and is joined by the next review.
async function joined(chain, heads) {
  const nodes = new Map(await Promise.all(chain.map(async node => [await authorityDigest(node.payload), node])));
  const keep = new Set(); const queue = [...heads];
  while (queue.length) { const value = queue.pop(); if (keep.has(value)) continue; keep.add(value); queue.push(...nodes.get(value).payload.parents); }
  return chain.filter(node => keep.has([...nodes].find(([, value]) => value === node)[0]));
}

// Resolves two concurrent administrative changes with proof of both passwords.
// No branch wins by date: both stay in the signed graph under a new key.
export function createForkResolution({ adoption = authorityAdoption, now = Date.now } = {}) {
  const reviews = new WeakMap();
  async function review(options) {
    const { found, snapshot, binding, reader } = await adoption.inspectAuthority(options);
    if (found.relation !== 'fork') throw new Error('There is no concurrent device change to resolve.');
    // Several concurrent changes are joined two at a time, in a fixed order, so each step still
    // needs both passwords. The next review picks up whatever is left.
    const others = found.headPackets.filter(value => value.head !== found.localHead).sort((a, b) => a.head < b.head ? -1 : 1);
    if (!found.heads.includes(found.localHead) || !others.length || others.length !== found.heads.length - 1) throw new Error('Some concurrent changes could not be read completely. All of them were preserved. Check again in a moment.');
    const other = [others[0]]; const remaining = others.length - 1;
    const trust = { vaultId: binding.vaultId, rootFingerprint: snapshot.authority.rootFingerprint };
    const verified = await verifyAdministrationPublication2(other[0].body, { vaultId: binding.vaultId, revisionId: other[0].head }, trust);
    const content = await readContent({ reader, binding, graph: verified.graph, signal: options?.signal });
    const token = Object.freeze({ remaining, localHead: found.localHead, remoteHead: other[0].head, keysDiffer: verified.state.payload.adminKey !== authorityState(await verifyAuthorityGraph(snapshot.authority.chain, trust)).payload.adminKey, expiresAt: now() + REVIEW_MS });
    reviews.set(token, { found, snapshot, binding, packet: other[0], trust, content, remaining, expiresAt: token.expiresAt }); return token;
  }
  function resolve(passphrase, newPassphrase, token, { operationId, otherPassphrase }) {
    const held = reviews.get(token); if (!held) throw new Error('Review the concurrent changes again.');
    if (!id(operationId)) throw new Error('A stable operation is required.'); validateMaster(newPassphrase, true);
    return withVaultOperation(async generation => {
      const { record, active, assertCurrent } = await authenticateAdministration(passphrase); const owned = [active.bytes]; let prepared;
      const validateCommit = () => { session.assertGeneration(generation); assertCurrent(); if (now() >= held.expiresAt) throw new Error('This review expired. Review the concurrent changes again.'); };
      try {
        validateCommit(); const previous = await readAdministration(record.vaultId);
        if (!same(previous.authority, held.snapshot.authority) || !sameBinding(previous.publication?.binding, held.binding)) throw new Error('Authority or Drive binding changed. Review again.');
        const state = await verifyAdministration2(previous, record); const { administration } = previous;
        if (administration.envelope?.publicKey !== state.payload.adminKey) throw new Error('Current administrative private key unavailable. Use recovery.');
        let other;
        try { other = await unlockAdministrationPublication2(held.packet.body, { vaultId: record.vaultId, revisionId: held.packet.head }, held.trust, validateMaster(otherPassphrase || passphrase)); }
        catch { throw new Error('The other change uses a different password. Enter the password set on that device. Nothing was changed.'); }
        owned.push(other.bytes); const keys = new Map();
        const add = (keyEpoch, bytes) => {
          const known = keys.get(keyEpoch);
          if (known && known.some((value, index) => value !== bytes[index])) throw new Error('Concurrent changes disagree about an older key. Nothing was changed.');
          if (!known) keys.set(keyEpoch, bytes);
        };
        add(record.keyEpoch, active.bytes); add(other.state.payload.keyEpoch, other.bytes);
        for (const [history, bytes, owner] of [[administration.keyHistory, active.bytes, state], [other.material.keyHistory, other.bytes, other.state]]) {
          if (history) for (const value of await openKeyHistory(history, bytes, owner)) { owned.push(value.bytes); add(value.keyEpoch, value.bytes); }
        }
        const devices = await keptDevices(held.found.chain, state, other.state); const payload = await decryptPayloadWithKey(record, active.bytes); const { reference } = await currentContentReference(record, state);
        const kit = administration.recoveryMaterial; const sharedKit = kit && other.material.recovery?.privateEnvelope.signingKey === kit.privateEnvelope.signingKey;
        prepared = await prepareEpoch({
          kind: 'resolve', newPassphrase, input: { operationId }, payload, references: [reference], keys: [...keys].map(([keyEpoch, bytes]) => ({ keyEpoch, bytes })),
          // The other branch's versions stay verifiable and can be merged afterwards.
          anchors: [reference, ...held.content.history.heads.map(value => revisionReference(held.content.history.verified.get(value)))],
          parents: [{ state, role: 'admin', privateKey: await unlockAdministrativeKey(administration.envelope, passphrase, record) }, { state: other.state, role: 'admin', privateKey: other.privateKey }],
          chain: await joined(held.found.chain, [state.hash, other.state.hash]), rootFingerprint: previous.authority.rootFingerprint, operations: administration.operations, recovery: sharedKit ? { material: kit, state } : null,
          selectWriter: (next, bytes) => enrolledWriter(administration.localWriter, devices) ? rewrapWriter(administration.localWriter, record, active.bytes, next, bytes) : newWriter(crypto.randomUUID(), next, bytes),
          selectDevices: own => [...devices.filter(device => device.id !== own.id), own]
        });
        const epochChange = await reprotectCheckpoints(record, active.bytes, prepared.commit.nextRecord, prepared.bytes);
        await commitAdministration({ record, previous, ...prepared.commit, epochChange, validateCommit });
        reviews.delete(token); await activateEpoch(prepared.commit.nextRecord, prepared.entries, prepared.bytes, generation);
        return { remaining: held.remaining, head: prepared.commit.state.hash, devices: prepared.commit.state.payload.devices.map(device => ({ ...device })), recoveryActive: prepared.commit.state.payload.recovery !== null, reviewContent: held.content.history.heads.length > 0 };
      } finally { owned.forEach(value => value.fill(0)); prepared?.bytes.fill(0); }
    });
  }
  return { review, resolve };
}
export const forkResolution = createForkResolution();
