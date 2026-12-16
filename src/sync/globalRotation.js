import { withVaultOperation } from '../vault/queue.js';
import { decryptRecord, decryptPayloadWithKey } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw } from '../utils/storage.js';
import { validateMaster } from '../validation.js';
import { authenticateAdministration } from './administrationContext.js';
import { readAdministration, commitAdministration } from './administrationStore.js';
import { verifyAdministration2, currentContentReference } from './administration2.js';
import { unlockAdministrativeKey } from './signingKeyProtection.js';
import { openKeyHistory } from './keyHistory.js';
import { openRecoveryKit } from './recoveryKit.js';
import { prepareEpoch, newWriter } from './epochPreparation.js';
import { enrolledWriter, reprotectCheckpoints, rewrapWriter, requireProtocol2, activateEpoch } from './epochTransition.js';
import { authorityAdoption } from './authorityAdoption.js';

const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function request(value) {
  if (!id(value?.operationId) || !hash(value.expectedHead) || value.deviceId !== undefined && !id(value.deviceId)) throw new Error('A stable operation and reviewed administrative head are required.');
  return { operationId: value.operationId, expectedHead: value.expectedHead, retainDevices: value.retainDevices !== false, ...(value.deviceId ? { deviceId: value.deviceId } : {}) };
}
const summary = (state, operation, record, replayed = false) => ({ head: state.hash, operationId: operation.id, operationHead: operation.head, phase: operation.phase, keyEpoch: record.keyEpoch, recoveryActive: state.payload.recovery !== null, devices: state.payload.devices.map(device => ({ ...device })), replayed });

async function prepare(kind, { newPassphrase, input, record, bytes, previous, state, signer }) {
  const owned = []; // Every temporary root is cleared on all paths.
  let prepared;
  try {
    const payload = await decryptPayloadWithKey(record, bytes);
    const { reference } = await currentContentReference(record, state);
    const older = previous.administration.keyHistory ? await openKeyHistory(previous.administration.keyHistory, bytes, state) : [];
    owned.push(...older.map(value => value.bytes));
    prepared = await prepareEpoch({
      kind, newPassphrase, input, payload, references: [reference], keys: [...older, { keyEpoch: record.keyEpoch, bytes }],
      parents: [{ state, role: kind === 'recover' ? 'recovery' : 'admin', privateKey: signer }],
      chain: previous.authority.chain, rootFingerprint: previous.authority.rootFingerprint, operations: previous.administration.operations,
      // A used kit is consumed. An unused one keeps its printed code.
      recovery: kind === 'rotate' && previous.administration.recoveryMaterial ? { material: previous.administration.recoveryMaterial, state } : null,
      selectWriter(next, nextBytes) {
        const local = previous.administration.localWriter;
        if (enrolledWriter(local, state.payload.devices)) return rewrapWriter(local, record, bytes, next, nextBytes);
        const deviceId = input.deviceId || crypto.randomUUID();
        if (state.payload.devices.some(device => device.id === deviceId)) throw new Error('Device identity already exists. Do not replace its key implicitly.');
        return newWriter(deviceId, next, nextBytes);
      },
      selectDevices: own => input.retainDevices ? [...state.payload.devices.filter(device => device.id !== own.id), own] : [own]
    });
    prepared.commit.epochChange = await reprotectCheckpoints(record, bytes, prepared.commit.nextRecord, prepared.bytes);
    return prepared;
  } catch (error) { prepared?.bytes.fill(0); throw error;
  } finally { owned.forEach(value => value.fill(0)); }
}

// Internal service. A vault linked to Drive needs a complete current review:
// rotating blindly would create an administrative fork.
export function createGlobalRotation({ adoption = authorityAdoption } = {}) {
  async function replayed(record, previous, kind, input, passphrase) {
    const found = previous.administration?.operations.find(value => value.id === input.operationId);
    if (!found) return null;
    if (found.kind !== kind || JSON.stringify(found.request) !== JSON.stringify(input)) throw new Error('Administrative operation ID was reused with different inputs.');
    // After the commit only the new password is valid. Prove it before replying.
    const opened = await decryptRecord(record, passphrase); opened.bytes.fill(0);
    return summary(await verifyAdministration2(previous, record), found, record, true);
  }
  async function execute(kind, values, newPassphrase, authenticate) {
    const input = request(values); validateMaster(newPassphrase, true);
    const options = { review: values.review, acknowledgeUnreviewed: values.acknowledgeUnreviewed === true };
    return withVaultOperation(async generation => {
      const record = await readLocalVaultRecordRaw(); await requireProtocol2(record);
      const previous = await readAdministration(record.vaultId);
      const repeated = await replayed(record, previous, kind, input, newPassphrase); if (repeated) return repeated;
      const state = await verifyAdministration2(previous, record);
      if (state.hash !== input.expectedHead) throw new Error('Administrative head changed. Review again.');
      const linked = previous.publication?.binding?.vaultId === record.vaultId && (previous.publication.administrationEnabled ?? previous.publication.enabled);
      const assertReview = linked ? await adoption.requireReview(options.review, previous, options) : () => {};
      const proof = await authenticate(record, previous, state);
      let prepared;
      try {
        const validateCommit = () => { session.assertGeneration(generation); proof.assertCurrent?.(); assertReview(); };
        prepared = await prepare(kind, { newPassphrase, input, record, bytes: proof.bytes, previous, state, signer: proof.privateKey });
        await commitAdministration({ record, previous, ...prepared.commit, validateCommit });
        await activateEpoch(prepared.commit.nextRecord, prepared.entries, prepared.bytes, generation);
        return summary(prepared.commit.state, prepared.operation, prepared.commit.nextRecord);
      } finally { proof.bytes.fill(0); prepared?.bytes.fill(0); }
    });
  }
  return {
    rotate(passphrase, newPassphrase, values) {
      return execute('rotate', values, newPassphrase, async (record, previous, state) => {
        const { active, assertCurrent } = await authenticateAdministration(passphrase);
        try {
          if (previous.administration.envelope?.publicKey !== state.payload.adminKey) throw new Error('Current administrative private key unavailable. Use recovery.');
          return { bytes: active.bytes, assertCurrent, privateKey: await unlockAdministrativeKey(previous.administration.envelope, passphrase, record) };
        } catch (error) { active.bytes.fill(0); throw error; }
      });
    },
    // Works while locked: the printed code replaces the forgotten password.
    recover(code, newPassphrase, values) {
      return execute('recover', values, newPassphrase, async (record, previous, state) => {
        if (!previous.administration.recoveryMaterial) throw new Error('This vault has no active recovery kit.');
        return openRecoveryKit(code, previous.administration.recoveryMaterial, record, state);
      });
    }
  };
}
export const globalRotation = createGlobalRotation();
