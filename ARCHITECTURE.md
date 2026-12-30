# SecurePass architecture

SecurePass is a Manifest V3 Chrome extension written in plain JavaScript ES modules. There is no build step and no runtime dependency: all cryptography uses the browser's Web Crypto API. The vault is stored locally in IndexedDB. Everything else (the popup, the account selector, the autofill button, optional Chrome Sync) is built around keeping the master password and the decrypted vault out of web pages.

This document describes the system as it works now. For the threat model and known limits see [SECURITY.md](SECURITY.md). For test commands see [docs/TESTING.md](docs/TESTING.md). The unfinished Google Drive sync protocol is described in [docs/protocol/](docs/protocol/README.md).

## Execution contexts

Chrome runs the extension in separate contexts. SecurePass gives each one the smallest set of capabilities it needs.

| Context | Files | Role |
|---|---|---|
| Service worker | `background/serviceWorker.js`, `src/` | Owns the vault, the session key, storage and all authorization. |
| Popup and management tab | `popup/popup.html` (the same page also opens as a tab with `?manage=1`) | The only context with full access. Hosts generator, vault, settings, backups and recovery. |
| Authentication window | `auth/auth.html` | Extension-owned window for unlocking, saving and creating logins. Not web accessible. |
| Account selector | `selector/selector.html` | Small extension-origin frame shown next to a login field. The only extension page that web pages may embed. |
| Content script | `content/` | Finds login fields, draws the key button, fills one chosen credential. Never sees the master password or the vault. |
| Offscreen document | `offscreen.html`, `offscreen.js` | Writes to and clears the clipboard. |

`manifest.json` requests `storage`, `alarms`, `idle`, `activeTab`, `offscreen`, `clipboardWrite` and `clipboardRead`, plus host access only to `api.pwnedpasswords.com`. Extension pages run under a strict CSP (`script-src 'self'`, `object-src 'none'`), and the extension is not allowed in incognito windows. The service worker also restricts `storage.local`, `storage.sync` and `storage.session` to trusted extension contexts.

## Message routing

All requests reach the service worker as `chrome.runtime` messages. `background/serviceWorker.js` stays thin: it merges the handler maps in `src/messageHandlers/` (vault, biometric, utility and Drive handlers) into one `Map` keyed by `message.type`. Before dispatching, `authorizeMessage()` in `src/security/messages.js` decides which context sent the message:

- `management`: the exact bundled popup page. Full access.
- `authentication`: `/auth/auth.html`. A fixed allowlist covering unlock, vault status, biometric ceremonies and the auth-request lifecycle.
- `selector`: `/selector/selector.html`. Only selection details, complete, cancel, layout and public settings.
- `content`: anything else that holds a valid extension ID and an allowed `http(s)` origin. Allowlist: public settings, password generation, requesting autofill, proposing, reviewing or dismissing a save suggestion, and asking the worker to copy a password to the clipboard.

A message type outside its context's allowlist is rejected. Adding a route therefore takes a handler entry and, if a non-management context needs it, an explicit allowlist entry. Content scripts cannot unlock the vault, run general mutations or complete biometric ceremonies.

## The vault

### Format and keys

A vault record has a random vault ID, a key epoch, a revision and the revision's parents. Credentials live in one AES-256-GCM ciphertext under a random 256-bit **data key**. The master password is never stored. It goes through PBKDF2-SHA-256 (600,000 iterations, random 128-bit salt) to derive a key that wraps the data key. A fresh 96-bit IV is used for every encryption. Both ciphertexts carry GCM additional authenticated data: the data ciphertext is bound to the vault ID, key epoch, revision and parents (and the format version), and the wrapped key only to the vault ID and key epoch. A ciphertext therefore cannot be moved to another vault or revision unnoticed.

Changing the master password deliberately generates a fresh data key: it creates a new record and re-encrypts the retained checkpoints in the same IndexedDB transaction, instead of only re-wrapping the old key. Older unversioned vaults are read once and migrated to version 2 when unlocked; the original record is kept as a checkpoint. An optional version 3 format derives a per-object data key with HKDF and is used by the Drive protocol work. A vault written by a newer version is never opened or overwritten.

The decrypted payload (`src/vault/payload.js`) holds entries, deletion tombstones and restore provenance, within 3 MiB and 20,000 history items. See [docs/protocol/VAULT_PAYLOAD.md](docs/protocol/VAULT_PAYLOAD.md).

### Session and locking

Unlocking puts the data key, a deadline and the last activity time into `chrome.storage.session`, restricted to trusted contexts. That storage survives service-worker suspension but is cleared when the browser restarts. The vault locks when:

- the auto-lock deadline passes (default 15 minutes, configurable from 1 to 60), via a `vaultAutoLock` alarm;
- the operating system locks (`chrome.idle` reports `locked`);
- the last browser window closes;
- the user locks it.

Locking increments a generation counter first, so any asynchronous work that started earlier fails its `assertGeneration` check instead of using the old session. Five wrong unlock attempts pause further attempts for 30 seconds. The counter lives in session storage and is not reset by locking: it returns to zero after a correct unlock or when the browser restarts.

### Writing safely

Every mutation works on a copy and runs under one exclusive Web Lock (`securepass-vault`, in `src/operationQueue.js`) that also serializes work across extension contexts. The commit in `src/utils/storage.js` runs in a single IndexedDB transaction that writes the new record, the previous record as a checkpoint, and, only when Chrome Sync is on, an outbox marker (revision and vault ID, never plaintext). With Sync off, any stale marker is cleared. It compares the stored revision with the one the caller read, so a stale writer fails instead of overwriting newer data. In-memory state is updated only after the transaction completes.

`src/cryptoVault.js` is the application service on top of this (create, unlock, credential CRUD, rotation, import). `src/vault/` holds crypto, session, repository, checkpoints, backup, recovery and Chrome Sync services.

## Backups, checkpoints and recovery

- **Checkpoints.** IndexedDB keeps the last three previous local states (`CHECKPOINT_LIMIT`). The UI can compare a checkpoint with the live vault, restore one entry, or restore the whole vault. A local restore turns Chrome Sync and Drive publication off, so a restored state is never published automatically, and the replaced state becomes a checkpoint. Checkpoints encrypted with an older key must be migrated with that password or removed before the master password can change.
- **Encrypted backups.** Export produces a file encrypted with a separate backup password (at least 12 characters, PBKDF2 600,000 iterations, AES-GCM). Import is two steps. A preview decrypts the file and plans the merge (new, identical, conflicting entries; policies keep-both, skip or replace) and returns a token bound to the source digest, the destination revision, the session generation and a five-minute expiry. Commit revalidates all of these. A backup can also create a new local vault when none exists.
- **Recovery exports.** Individual saved versions can be exported one per file (16 MiB limit). `src/recoveryArchive.js` reads large legacy aggregate archives up to 256 MiB in bounded windows.
- **Erasure.** Device erasure deletes local data only. A forced erase can remove records that can no longer be decrypted, without granting access to their contents.

## Autofill and saving logins

Filling a credential is a chain of explicit, expiring, origin-bound steps:

1. The content script shows a key button next to a login field. Clicking it asks the service worker for a fill request. The request records the sender's origin, tab and document ID, plus a random per-field target, and expires after two minutes.
2. If the vault is locked, the worker reserves a small `about:blank` window and loads `auth/auth.html`, where the user enters the master password or uses biometrics. The page never sees the master password.
3. The content script itself creates the `selector/selector.html` iframe beside the field (`openSelector` in `content/modules/autofill.js`). When the vault is already unlocked the worker answers the first request with `presentation: selector`; when the user had to authenticate first, the authentication window asks the worker to hand the request off (`handoffSelection`), and the worker tells the original document to open the frame. The worker authorizes and validates everything the frame does: the request must be a selector request for that tab and document, and the caller must be a child frame (`frameId` ≥ 1). The frame lists only entries whose site matches the exact origin, two per page with search, and the user must pick one even when only one matches. Because the frame has the extension's origin, the page can embed it but cannot read its contents. A button in the panel opens a native extension window instead, for pages where embedding does not work.
4. The worker consumes the request, checks that the session has not been revoked and sends that single credential to the original document, which must acknowledge it.
5. The content script checks the pending target and visibility, applies the value with native input and change events, and restores focus. It never submits the form.

Save suggestions work in the other direction. The content script captures a submitted login before the page can clear it and sends it as a candidate that expires after five minutes and lives only in session storage. Saving requires a separate confirmation in the authentication window, an explicit same-origin target and the reviewed vault revision. A suggestion is not proof that the site accepted the login.

## Biometric unlock

Biometrics are optional and need a WebAuthn authenticator that supports the PRF extension. Registration requires the master password. Unlock asks the authenticator for an assertion with user verification required, and the PRF output is run through HKDF-SHA-256 to derive the AES-GCM key that encrypts the data key. The service worker verifies each assertion itself: challenge, origin, signature, and a counter replay check (`src/biometric/webauthn.js`). Ceremonies expire and are consumed once. Changing the master password deletes the local biometric wrapper, so it must be registered again.

## Generator, breach check and clipboard

- `src/passwordGenerator.js` produces passwords from the selected character sets and reports impossible constraints as errors. `src/passwordStrength.js` is a local heuristic.
- `src/hibp.js` checks Have I Been Pwned only when asked. It sends the first five characters of the SHA-1 hash with the `Add-Padding` header, and caches results with a configurable lifetime.
- `src/clipboard/` and the offscreen document perform copy and timed cleanup (default 30 seconds, configurable). Cleanup checks that the clipboard still holds the copied value, so it does not erase unrelated text.

## Chrome Sync (optional, off by default)

Sync is controlled by `useSync` in `src/settings.js`, which defaults to `false` and can change only through an explicit transition, never through ordinary settings saves. When enabled, `src/vault/sync.js` publishes encrypted vault copies as immutable chunks plus a checksummed manifest in `chrome.storage.sync`. IndexedDB stays authoritative. A retry service (`src/vault/retry.js`) resumes pending publication at startup and on alarms with persisted backoff. Setup first checks that Chrome's quotas have room for the current vault and another complete version. Divergent copies from other devices are never merged silently: the user inspects them, then restores a chosen copy or merges it explicitly. See [docs/CHROME_SYNC_SETUP.md](docs/CHROME_SYNC_SETUP.md).

## Google Drive protocol (disabled)

`src/sync/` and parts of `src/vault/` implement a multi-device protocol on Google Drive's per-app data folder: signed administrative history, device enrollment and revocation, recovery kits, key rotation, signed revisions, three-way merge and a review interface. It is covered by tests against emulated transports and is **not reachable by users**:

- the production write gate `reviewedForProduction` in `src/sync/driveRuntime.js` returns `false`;
- the shipped manifest has no `identity` permission or OAuth client. `npm run configure:google` builds a separate development copy that adds them.

| Area | Main modules |
|---|---|
| Transport | `driveTransport.js`, `googleConnection.js`, `publication*.js` |
| Authority and devices | `signedProtocol.js`, `authorizationGraph.js`, `administration*.js`, `authorityAdoption.js` |
| Keys and recovery | `recoveryKit.js`, `keyHistory.js`, `globalRotation.js`, `epochTransition.js` |
| Lifecycle | `vaultMigration.js`, `driveSetup.js`, `forkResolution.js`, `remoteRetention.js` |
| Merge | `src/vault/threeWayMerge.js`, `authenticatedMerge.js`, `mergeService.js`, `driveReview.js` |

The design documents are indexed in [docs/protocol/README.md](docs/protocol/README.md), with [DRIVE_LIFECYCLE.md](docs/DRIVE_LIFECYCLE.md) and [SIGNED_PROTOCOL.md](docs/SIGNED_PROTOCOL.md) as the best starting points. Remaining work is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Settings

`src/settings.js` validates preferences and repairs invalid fields with reported defaults. The popup saves revision-checked patches, so a stale save fails instead of overwriting a newer one. Settings include theme, generator defaults, auto-lock, clipboard timeout and breach-cache lifetime.

## Module map

| Path | Responsibility |
|---|---|
| `background/serviceWorker.js` | Listeners, alarms, lock triggers, message dispatch |
| `src/security/` | Origin policy and per-context allowlists |
| `src/cryptoVault.js` | Vault application service |
| `src/vault/` | Crypto envelopes, session, repository, checkpoints, backup, recovery, Chrome Sync |
| `src/utils/storage.js` | IndexedDB and `chrome.storage` access, transactional commit |
| `src/autofill/` | Fill requests, save candidates, origin and document binding |
| `src/biometric/` | WebAuthn client, assertion verification, PRF key wrapping |
| `src/clipboard/`, `offscreen.js` | Clipboard copy and cleanup |
| `src/messageHandlers/` | Thin adapters from messages to services |
| `src/sync/` | Drive protocol (disabled) |
| `popup/` | `popup.js` only bootstraps; features live in `popup/modules/`, shared state in `popup/state.js` |
| `content/` | Field discovery, key button, filling |
| `auth/`, `selector/` | Authentication window and account selector |
| `tests/` | Node tests, shared helpers and Playwright scenarios |
| `scripts/` | Static checks and runtime ZIP packaging |

## Checks and tests

`npm run check` validates syntax, import paths, import cycles and manifest/package version consistency, so a new module that would create a cycle must move shared code into a lower-level module (that is why `src/operationQueue.js` exists). `npm test` runs the Node tests against fake IndexedDB and a simulated `chrome.*` API with storage fault injection. Playwright scenarios drive real Chromium with the repository loaded as an unpacked extension. [docs/VALIDATION.md](docs/VALIDATION.md) records the current results and what is still unverified.

## Design decisions

- **Separate data key.** The password-derived key only wraps a random data key, so biometric unlock can wrap the same key without storing the password. Changing the master password deliberately generates a new data key and re-encrypts the vault and its checkpoints, instead of only re-wrapping the old key.
- **Explicit origin-bound fill.** Credentials are never pushed to pages automatically. The user chooses one account for the exact origin, and only that credential crosses to the page.
- **Local first.** IndexedDB is the source of truth. Sync and Drive are transports that publish encrypted copies after the local commit.
- **Fail closed.** Unknown formats, tampered data and ambiguous remote history are refused or preserved for review. Nothing is truncated or merged silently.
- **Capabilities over trust.** Each extension context has an allowlist, and the sensitive ones (authentication, selector) run on non-web-accessible or minimal extension pages.
