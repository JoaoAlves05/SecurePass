// Statically imported only by the disposable browser-test worker copy. This
// file/global is never included in the runtime package or production worker.
import * as vault from '../../src/cryptoVault.js';
import * as crypt from '../../src/vault/crypto.js';
import * as session from '../../src/vault/session.js';
import * as storage from '../../src/utils/storage.js';
import * as admin from '../../src/sync/administration.js';
import { publicationStore } from '../../src/sync/publicationStore.js';
import { readAdministration } from '../../src/sync/administrationStore.js';
import { createRecoveryActivationService } from '../../src/sync/recoveryActivation.js';
import { loadAuthorization } from '../../src/sync/authorizationStore.js';
import { openRecoveryKit } from '../../src/sync/recoveryKit.js';

globalThis.securepassRecoveryActivationFixture = { vault, crypt, session, storage, admin, publicationStore, readAdministration, createRecoveryActivationService, loadAuthorization, openRecoveryKit };
