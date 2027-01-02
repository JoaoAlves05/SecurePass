# SecurePass architecture

SecurePass is a Manifest V3 Chrome extension written in plain JavaScript ES modules. There is no build step, and all cryptography uses the browser's Web Crypto API. The only third-party code at runtime is the password strength matcher and word lists in `vendor/zxcvbn/`, committed as generated files. The vault is stored locally in IndexedDB. There is no server and no synchronization: the vault leaves the device only in files the user exports. Everything else (the popup, the account selector, the autofill button) is built around keeping the master password and the decrypted vault out of web pages.

This document describes the system as it works now. For the threat model and known limits see [SECURITY.md](SECURITY.md). For test commands see [docs/TESTING.md](docs/TESTING.md).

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

All requests reach the service worker as `chrome.runtime` messages. `background/serviceWorker.js` stays thin: it merges the handler maps in `src/messageHandlers/` (vault, biometric and utility handlers) into one `Map` keyed by `message.type`. Before dispatching, `authorizeMessage()` in `src/security/messages.js` decides which context sent the message:

- `management`: the exact bundled popup page. Full access.
- `authentication`: `/auth/auth.html`. A fixed allowlist covering unlock, vault status, biometric ceremonies and the auth-request lifecycle.
- `selector`: `/selector/selector.html`. Only selection details, complete, cancel, layout and public settings.
- `content`: anything else that holds a valid extension ID and an allowed `http(s)` origin. Allowlist: public settings, password generation, requesting autofill, proposing, reviewing or dismissing a save suggestion, and asking the worker to copy a password to the clipboard.

A message type outside its context's allowlist is rejected. Adding a route therefore takes a handler entry and, if a non-management context needs it, an explicit allowlist entry. Content scripts cannot unlock the vault, run general mutations or complete biometric ceremonies.

## The vault

### Format and keys

A vault record (format 2, the only one opened or written, see `src/vault/format.js`) has a random vault ID, a key epoch, a revision and the revision's parents. Credentials live in one AES-256-GCM ciphertext under a random 256-bit **data key**. The master password is never stored. It goes through PBKDF2-SHA-256 (600,000 iterations, random 128-bit salt) to derive a key that wraps the data key. A fresh 96-bit IV is used for every encryption. Both ciphertexts carry GCM additional authenticated data: the data ciphertext is bound to the format version, vault ID, key epoch, revision and parents, and the wrapped key to the vault ID and key epoch. A ciphertext therefore cannot be moved to another vault or revision unnoticed.

Changing the master password deliberately generates a fresh data key: it creates a new record and re-encrypts the account history and the point of the last large change in the same IndexedDB transaction, instead of only re-wrapping the old key. A record in any other format, older or newer, is refused with a message and left as stored; the write transaction itself will not replace it.

The decrypted payload (`src/vault/payload.js`) holds entries, deletion tombstones and restore provenance. See [docs/VAULT_PAYLOAD.md](docs/VAULT_PAYLOAD.md).

### Session and locking

Unlocking puts the data key, a deadline and the last activity time into `chrome.storage.session`, restricted to trusted contexts. That storage survives service-worker suspension but is cleared when the browser restarts. The vault locks when:

- the auto-lock deadline passes (default 15 minutes, configurable from 1 to 60), via a `vaultAutoLock` alarm;
- the operating system locks (`chrome.idle` reports `locked`);
- the last browser window closes;
- the user locks it.

Locking increments a generation counter first, so any asynchronous work that started earlier fails its `assertGeneration` check instead of using the old session. Five wrong unlock attempts pause further attempts for 30 seconds. The counter lives in session storage and is not reset by locking: it returns to zero after a correct unlock or when the browser restarts.

### Writing safely

Every mutation works on a copy and runs under one exclusive Web Lock (`securepass-vault`, in `src/operationQueue.js`) that also serializes work across extension contexts. The commit in `src/utils/storage.js` runs in a single IndexedDB transaction that writes the new record together with the account history and, for a large change, the point that undoes it. It compares the stored revision with the one the caller read, so a stale writer fails instead of overwriting newer data. Every change to accounts goes through `commitVault()` in `src/vault/repository.js`, which adds the previous versions to the account history in that transaction. In-memory state is updated only after the transaction completes.

`src/cryptoVault.js` is the application service on top of this (create, unlock, credential CRUD, rotation, import). `src/vault/` holds crypto, session, repository, account history, last large change, backup and recovery services.

## Account history

The account history keeps the earlier versions of changed and deleted accounts. It is a second record in the same IndexedDB store (`accountHistory`), outside the vault and backup formats, so neither changes.

- **Contents.** An ordered list of `{ id, at, entry }`, encrypted as one AES-256-GCM block with the data key, with the vault ID and key epoch as authenticated data (`src/vault/historyRecord.js`).
- **Limits** (`src/vault/accountHistory.js`). 5 versions per account and 8 MiB in total. Over the size limit, older versions leave first and the last version of a deleted account leaves last.
- **Writing.** `commitVault()` compares the accounts before and after a change. If the record cannot be opened, the change is saved and the history is left alone. If storage is full, an ordinary change gives up the new versions first and then the point of the last large change, a large change gives up its new point first, and both delete everything kept only when the vault cannot be saved otherwise. Each case returns a `historyWarning` that the interface shows until dismissed.
- **Reading and restoring.** `HISTORY_LIST` and `HISTORY_VERSIONS` answer with names, dates and changed field names only. `HISTORY_RESTORE` takes the reviewed vault revision, changes or brings back one account, and refuses to make a second account with the same website and username unless confirmed. These routes are in no allowlist, so only the management context reaches them.
- **Clearing.** "Clear history" deletes the record and the point of the last large change without opening either; one account can also be removed from the record. Erasing local data deletes the database.

## Last large change, backups and recovery

- **Last large change** (`src/vault/lastChange.js`). Before an import that changes something, or a clear of a vault with entries, the previous vault record is stored, encrypted with the same data key, under its own key in the IndexedDB store (`lastLargeChange`), in the same transaction as the change. Its metadata, sealed with it, lists the accounts before and a digest of each account after, so that undoing keeps in the account history only what was created or changed later. An undo that cannot keep those is refused and changes nothing. It requires a master password or biometric check from the last five minutes. The point is replaced by the next large change and expires after 30 days; an expired one is deleted the next time the vault is opened.
- **Old checkpoints.** Versions before 0.5.0 kept the last three vault states. They are deleted, without being copied anywhere, the first time the current vault opens, and the popup says so once (`src/vault/housekeeping.js`).
- **Encrypted backups.** Export produces a file encrypted with a separate backup password (at least 12 characters, PBKDF2 600,000 iterations, AES-GCM). Import is two steps. A preview decrypts the file and plans the merge (new, identical and conflicting entries, and accounts that keep-both would list with two passwords; policies keep-both, skip or replace) and returns a token bound to the source digest, the destination revision, the session generation and a five-minute expiry. Commit revalidates all of these. A backup can also create a new local vault when none exists.
- **Files.** The encrypted backup is the only file SecurePass exports or imports. A recovery file from an earlier version is recognised by name and refused without changing anything.
- **Interrupted operations.** Creating a vault from a backup leaves a marker and is finished when the service worker next starts. An interrupted erasure is not resumed: the popup asks the user to repeat it.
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

- `src/passwordGenerator.js` produces passwords from the selected character sets and reports impossible constraints as errors.
- `src/hibp.js` checks Have I Been Pwned only when asked. It sends the first five characters of the SHA-1 hash with the `Add-Padding` header, and caches results with a configurable lifetime.
- `src/clipboard/` and the offscreen document perform copy and timed cleanup (default 30 seconds, configurable). Cleanup checks that the clipboard still holds the copied value, so it does not erase unrelated text.

## Password strength and master password rules

`src/strength/estimator.js` estimates the number of guesses a password needs with the zxcvbn-ts matcher and word lists from `vendor/zxcvbn/`, plus a few Portuguese terms (`src/strength/terms.js`). It folds accents, analyses the first 32 characters, and also scores a copy with runs of repeated characters collapsed. The rating comes from the base-10 logarithm of the guesses: Weak below 8, Fair below 15, Strong below 18, Excellent from there on. This is a model, and it can overrate passwords a person made up.

- The estimator runs in a module Web Worker (`src/strength/worker.js`), started on first use. `src/strength/client.js` gives up after 3 seconds, drops a hung or broken worker and reports no estimate. While typing, it waits for a pause and shows only the newest answer. The answer holds a number, a rating and fixed messages, never part of the password.
- `src/strength/crackTime.js` turns the number of guesses into one time range for the tester, assuming one million guesses per second.
- `src/strength/blocklist.js` is a small module that the vault uses through `validateMaster(value, true)`, so creating a vault, changing the master password and creating a vault from a backup refuse the same values in the service worker. Unlocking and backup passwords do not pass through it, and the service worker never loads the large lists.
- `src/strength/gate.js` makes each of the five screens that set a master password warn once about a Weak or Fair one. It records that it warned, not the password.
- `scripts/vendor/build.mjs` regenerates `vendor/zxcvbn/` from exact package versions, and `SHA256SUMS` records the result. Sources and licences are in `THIRD_PARTY_NOTICES.md`.

The master password is not normalized before PBKDF2. NIST SP 800-63B-4 recommends NFC; applying it now could stop an existing vault from opening.

## Network

The only request in the extension's code is the breach lookup in `src/hibp.js`. The manifest asks for host access to `api.pwnedpasswords.com` alone, and the extension pages' CSP limits `connect-src` to the extension itself and that host. Content scripts run on `http` and `https` pages to offer autofill and do not send requests of their own.

## Settings

`src/settings.js` validates preferences and repairs invalid fields with reported defaults. The popup saves revision-checked patches, so a stale save fails instead of overwriting a newer one. Settings include theme, generator defaults, auto-lock, clipboard timeout and breach-cache lifetime.

## Module map

| Path | Responsibility |
|---|---|
| `background/serviceWorker.js` | Listeners, alarms, lock triggers, message dispatch |
| `src/security/` | Origin policy and per-context allowlists |
| `src/strength/` | Strength estimate, its worker, and the master password rules |
| `vendor/zxcvbn/` | Generated third-party matcher and word lists |
| `src/cryptoVault.js` | Vault application service |
| `src/vault/` | Crypto envelopes, format check, session, repository, account history, last large change, backup, recovery |
| `src/historyWarnings.js` | Texts for a change saved without its previous version |
| `src/utils/storage.js` | IndexedDB and `chrome.storage` access, transactional commit |
| `src/autofill/` | Fill requests, save candidates, origin and document binding |
| `src/biometric/` | WebAuthn client, assertion verification, PRF key wrapping |
| `src/clipboard/`, `offscreen.js` | Clipboard copy and cleanup |
| `src/messageHandlers/` | Thin adapters from messages to services |
| `popup/` | `popup.js` only bootstraps; features live in `popup/modules/`, shared state in `popup/state.js` |
| `content/` | Field discovery, key button, filling |
| `auth/`, `selector/` | Authentication window and account selector |
| `tests/` | Node tests, shared helpers and Playwright scenarios |
| `scripts/` | Static checks, runtime ZIP packaging and the vendor generator |

## Checks and tests

`npm run check` validates syntax, import paths, import cycles and manifest/package version consistency, so a new module that would create a cycle must move shared code into a lower-level module (that is why `src/operationQueue.js` exists). `npm test` runs the Node tests against fake IndexedDB and a simulated `chrome.*` API with storage fault injection. Playwright scenarios drive real Chromium with the repository loaded as an unpacked extension. [docs/VALIDATION.md](docs/VALIDATION.md) records the current results and what is still unverified.

## Design decisions

- **Separate data key.** The password-derived key only wraps a random data key, so biometric unlock can wrap the same key without storing the password. Changing the master password deliberately generates a new data key and re-encrypts the vault, the history and the point of the last large change, instead of only re-wrapping the old key.
- **Explicit origin-bound fill.** Credentials are never pushed to pages automatically. The user chooses one account for the exact origin, and only that credential crosses to the page.
- **Local only.** IndexedDB holds the single source of truth. Moving data between computers is an explicit export and import.
- **Two kinds of history.** The account history keeps versions per account, so a deletion is not lost after later changes to other accounts. The last large change is one whole earlier state, for the two operations that touch many accounts at once.
- **Fail closed.** Unknown formats and tampered data are refused. Nothing is truncated or merged silently.
- **Capabilities over trust.** Each extension context has an allowlist, and the sensitive ones (authentication, selector) run on non-web-accessible or minimal extension pages.
