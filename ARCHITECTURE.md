# Architecture

SecurePass uses native ES modules with no build step and no runtime dependencies. `background/serviceWorker.js` is a thin router. It registers listeners, authorizes each message and dispatches to handlers in `src/messageHandlers/`. It implements no encryption or UI.

## Modules

| Module | Responsibility |
|---|---|
| `src/security/` | Exact-origin policy and per-context capability checks |
| `src/cryptoVault.js` | Application service: create/unlock, copy-on-write CRUD, master-password rotation, import |
| `src/vault/crypto.js` | Versioned envelopes, PBKDF2-wrapped random data key, AES-GCM with identity/epoch/revision as AAD |
| `src/vault/session.js` | Data key and deadline in restricted `storage.session`; generation counter that lock increments first |
| `src/vault/queue.js` | Serial operation queue plus a cross-context Web Lock |
| `src/vault/repository.js` | IndexedDB commits: record and previous checkpoint in one transaction, with revision comparison against stale writers |
| `src/vault/checkpoints.js` | Last three local states; authenticated, single-use restore previews |
| `src/vault/backupService.js`, `src/backupCrypto.js` | Encrypted export and preview-bound import |
| `src/biometric/` | WebAuthn client, assertion verification, PRF key wrapping |
| `src/autofill/` | Origin- and document-bound fill requests; expiring save-candidate store |
| `src/clipboard/`, `offscreen.js` | Single clipboard owner with conditional cleanup |
| `src/passwordGenerator.js`, `passwordStrength.js`, `hibp.js` | Generator, heuristic strength, k-anonymity breach lookup |
| `popup/` | `popup.js` only bootstraps; features are in `popup/modules/`, shared state in `popup/state.js` |
| `content/` | Field discovery and fill. It never sees the master password or the vault |
| `auth/` | Extension-owned unlock and confirmation window (not web accessible) |
| `selector/` | Account picker frame embedded next to the field. It is the only web-accessible HTML |

`npm run check` rejects import cycles. When a new module would create one, move the shared piece into a lower-level module (for example `src/operationQueue.js`).

## Message authorization

`authorizeMessage()` in `src/security/messages.js` classifies the caller into one of four contexts:

- `management`: only the bundled `popup/popup.html` (including `?manage=1`) has full access.
- `authentication`: `auth/auth.html`.
- `selector`: `selector/selector.html`.
- `content`: content scripts, gated by origin.

Each non-management context has an explicit allowlist of message types. A new route needs a handler entry and, if a non-management context must reach it, an allowlist entry.

## Vault lifetime

1. Unlock derives the wrapping key from the master password and unwraps the data key. The key and deadline go to `storage.session`. The password is not retained.
2. Mutations work on copies, serialize through the queue and Web Lock, and publish cache state only after the IndexedDB transaction completes. A revision comparison rejects stale writers.
3. Lock increments the session generation before any asynchronous cleanup, so in-flight operations fail their generation check.
4. Unversioned legacy vaults are migrated to version 2 on a successful unlock. The original encrypted record is kept as a recovery snapshot.

## Autofill flow

1. A key button in a login field requests a fill, supplying its origin, document and a random field target.
2. If the vault is locked, the background opens the protected auth window. If it is unlocked, it creates the selector frame.
3. The user unlocks (password or PRF) and explicitly picks an account filtered by exact origin. Metadata goes only to the selector frame, never to the content script.
4. The background consumes the request and sends that one credential to the original document. The content script checks the pending target, applies native input events and never submits the form.

## Biometric model

Registration requires the master password. A create ceremony is followed by a real assertion that must return PRF output. The background verifies signature, challenge, credential ID, origin, RP ID hash, UP/UV flags and counter. Ceremonies expire, are bound to the exact extension page and are consumed once. The PRF output wraps the data key, and master rotation invalidates the wrapper.
