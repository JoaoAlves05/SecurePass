# SecurePass

A Chrome extension (Manifest V3) that generates passwords, stores credentials in an encrypted local vault and fills them into login forms. It is written in plain JavaScript ES modules, uses the Web Crypto API and needs no build step. The one piece of third-party code it ships is a password strength matcher with its word lists (see [Included third-party code](#included-third-party-code)).

![SecurePass in dark mode: settings navigation and security controls in a management tab](docs/screenshots/settings-management-dark.png)

> **Status:** version 0.5.0, a personal project. It has automated tests but no independent security audit, so don't use it for data you can't lose. See [SECURITY.md](SECURITY.md) for the threat model and limits.

## Features

- **Encrypted local vault.** Create, search, edit and delete credentials. The vault lives in IndexedDB on your device. SecurePass has no server, no account and no sync.
- **Password generator.** Configurable length, character sets and exclusions. Impossible constraints produce an explicit error.
- **Strength check and breach lookup.** A local estimate of how many guesses a password would take, rated Weak, Fair, Strong or Excellent, plus an optional Have I Been Pwned lookup that sends only the first five characters of the SHA-1 hash (k-anonymity).
- **Master password rules.** At least 16 characters, with no required character types. A password found whole in a list of leaked passwords is refused. So is one made only of the name SecurePass, once or repeated, with nothing but digits, spaces and symbols around and inside it, even with "my" or "the" written directly before the name, or with `$` or `5` for s, `3` for e and `@` or `4` for a. A Weak or Fair one gets a warning, and you decide.
- **Assisted autofill.** A key button next to login fields opens an account picker, restricted to the exact origin. Nothing is submitted automatically.
- **Save suggestions.** Detects a submitted login and asks before saving or updating it.
- **History.** Earlier versions of changed and deleted accounts are kept, encrypted, on your device. Restore one account without touching the others, or undo the last import or clear. See [History](#history).
- **Encrypted backups.** Export a password-protected backup, preview an import and see how many accounts it would duplicate.
- **Auto-lock.** On inactivity, on OS lock or when the last browser window closes.
- **Optional WebAuthn/PRF unlock.** Uses a compatible authenticator instead of typing the master password.

## History

Open **Settings → Backups & recovery**. History has two groups:

- **Deleted accounts**, each with a **Restore** button.
- **Changed accounts**. Open one to see its current version and the earlier ones, with what changed and until when each was used. **Use this version** brings one back and leaves the other accounts as they are.

Old passwords and notes stay hidden until you press the show or copy button.

- The previous version is kept whenever an account is edited or deleted: from the popup, when saving from a website, by an import that replaces entries, by **Clear vault entries** and by restoring.
- Up to 5 earlier versions of each account, and 8 MiB in total. When full, old versions of existing accounts are dropped first and the last version of a deleted account goes last.
- History keeps old and deleted passwords until they are dropped. **Remove this account from History** deletes one account's versions; **Clear history** deletes all of it. **Delete local SecurePass data** removes everything.
- It stays on this device. Encrypted backups do not include it.

### Last large change

Before importing a backup that changes something, or before **Clear vault entries**, SecurePass keeps an encrypted copy of the vault. **Undo** brings the vault back to how it was. Accounts you created or changed after the operation are kept in History, and the confirmation says how many.

Only one copy is kept: the next large change replaces it. It lasts 30 days. Ordinary edits do not use it. Undo asks for the master password or biometrics if you last confirmed your identity more than five minutes ago.

## Password strength

The rating follows recommendations of [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html): length and a list of blocked passwords, without composition rules. SecurePass is not certified against that document and does not claim to conform to it.

| Rating | Estimated guesses |
|---|---|
| Weak | below 10^8 |
| Fair | 10^8 to 10^15 |
| Strong | 10^15 to 10^18 |
| Excellent | 10^18 or more |

It is an estimate from a model of common patterns, in English and Portuguese, and not a measurement of cracking time. Only the first 32 characters are analysed. It can overrate passwords that a person made up, so a Strong or Excellent rating is not a guarantee. Randomly generated passwords and several unrelated words chosen at random are safer choices. [SECURITY.md](SECURITY.md) lists the limits.

## Included third-party code

`vendor/zxcvbn/` holds a generated copy of the [zxcvbn-ts](https://github.com/zxcvbn-ts/zxcvbn) matcher and a reduced set of word lists. Estimating guesses needs large lists of leaked passwords, words and names, which are not practical to write or maintain here. The copy is committed, so installing needs no package manager, and `scripts/vendor/build.mjs` regenerates it from pinned versions. The word lists keep the licences of their sources, which differ from this project's: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Local only

The vault leaves your computer only in files you export yourself: encrypted backups. The extension makes one kind of network request, the Have I Been Pwned lookup, and only when you press the button that asks for it.

To move to another computer, export an encrypted backup, copy the file, and import it there. Nothing stays in step afterwards: each installation has its own vault.

## Install

Requires Chrome 122 or later. No build is needed.

1. Clone the repository: `git clone https://github.com/JoaoAlves05/SecurePass.git`
2. Open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`.

## Upgrading from 0.3.0

Export an encrypted backup first. The vault and backup formats are unchanged, and History starts empty.

- Saved versions can no longer be exported, and recovery files exported by 0.3.0 can no longer be imported. To keep what such a file holds, restore it with 0.3.0 and export an encrypted backup before upgrading.
- Going back to 0.3.0 leaves History unused: changes made there are not recorded, and changing the master password there leaves History unreadable until you clear it.

## Upgrading from 0.2.0

Export an encrypted backup first. This version opens vault format 2 only and no longer has Google Drive or Chrome Sync. Other formats are refused and left untouched. Removing the extension from Chrome deletes its vault, so import the backup and check your entries before removing an old installation.

## Recovery

There is no server-side recovery. If you lose the master password (and any configured authenticator), the vault cannot be opened. A backup also needs the password that protects it.

## How it works

- **Encryption.** A random 256-bit data key encrypts the credentials with AES-256-GCM. The master password goes through PBKDF2-SHA-256 (600,000 iterations, random salt) to produce a key that wraps the data key. The master password is never stored.
- **Session.** While unlocked, the data key lives in `chrome.storage.session`, which is restricted to extension contexts and cleared on browser restart.
- **Isolation.** Content scripts never see the master password or the vault. The background worker authorizes every message by caller context and hands a single credential to the original document only after an explicit choice.

[ARCHITECTURE.md](ARCHITECTURE.md) describes the modules and data flows.

## Development

Requires Node.js 18 or later.

```sh
npm ci
npm run check   # syntax, imports, import cycles, version consistency
npm test        # Node tests with fake IndexedDB and a simulated chrome.* API
```

Browser scenarios run in headless Chromium through Playwright (`npx playwright install chromium`, then `npm run test:browser` and friends). See [docs/TESTING.md](docs/TESTING.md).

```text
manifest.json     entry points, permissions
background/       service worker: message router
src/              vault, crypto, generator, validation, storage, message handlers
popup/            popup and management UI
content/          field discovery and autofill on web pages
auth/, selector/  extension-owned unlock/confirm window and account picker
tests/            Node tests and Playwright scenarios
vendor/           generated third-party code and word lists
scripts/          checks, packaging and the vendor generator
```

## License

[MIT](LICENSE) for SecurePass. The files in `vendor/` keep their own terms: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
