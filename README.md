# SecurePass

A Chrome extension (Manifest V3) that generates passwords, stores credentials in an encrypted local vault and fills them into login forms. It is written in plain JavaScript ES modules, uses the Web Crypto API and has no runtime dependencies or build step.

![SecurePass in dark mode: settings navigation and security controls in a management tab](docs/screenshots/settings-management-dark.png)

> **Status:** version 0.2.0, a personal project. It has automated tests but no independent security audit, so don't use it for data you can't lose. See [SECURITY.md](SECURITY.md) for the threat model and limits.

## Features

- **Encrypted local vault.** Create, search, edit and delete credentials. The vault lives in IndexedDB on your device. SecurePass has no server and no account of its own. Syncing is optional and off by default (see below).
- **Password generator.** Configurable length, character sets and exclusions. Impossible constraints produce an explicit error.
- **Strength check and breach lookup.** A local heuristic, plus an optional Have I Been Pwned lookup that sends only the first five characters of the SHA-1 hash (k-anonymity).
- **Assisted autofill.** A key button next to login fields opens an account picker, restricted to the exact origin. Nothing is submitted automatically.
- **Save suggestions.** Detects a submitted login and asks before saving or updating it.
- **Encrypted backups and checkpoints.** Export a password-protected backup, preview an import and resolve duplicates. The last three local states are kept as checkpoints that you can restore.
- **Auto-lock.** On inactivity, on OS lock or when the last browser window closes.
- **Optional WebAuthn/PRF unlock.** Uses a compatible authenticator instead of typing the master password.
- **Optional Chrome Sync (off by default).** If you turn it on, SecurePass stores encrypted copies of the vault in Chrome's extension sync storage, so Chrome carries them to your other signed-in browsers. The copies are encrypted before they leave the extension, and Chrome Sync has small quotas, so it suits modest vaults.
- **Google Drive sync protocol (disabled).** Implemented and tested against emulated transports, but the production write path is switched off until an independent protocol review. No vault data is written to Google Drive, and the shipped manifest has no Google sign-in. See [docs/protocol/](docs/protocol/README.md).

## Install

Requires Chrome 122 or later. No build is needed.

1. Clone the repository: `git clone https://github.com/JoaoAlves05/SecurePass.git`
2. Open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`.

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
src/              vault, crypto, generator, validation, storage, message handlers, Chrome Sync (optional) and Drive protocol (disabled)
popup/            popup and management UI
content/          field discovery and autofill on web pages
auth/, selector/  extension-owned unlock/confirm window and account picker
tests/            Node tests and Playwright scenarios
scripts/          checks and packaging
```

## License

[MIT](LICENSE)
