# SecurePass

A local-first password manager for Chrome. It keeps your credentials in an encrypted vault on your own computer and fills them into login forms, with no account, no server and no sync.

Built as a Manifest V3 extension in plain JavaScript, with the browser's Web Crypto API.

[![Tests](https://github.com/JoaoAlves05/SecurePass/actions/workflows/tests.yml/badge.svg)](https://github.com/JoaoAlves05/SecurePass/actions/workflows/tests.yml)

![A login page with the SecurePass account picker open below the password field](docs/screenshots/autofill.webp)

![The generator, vault, password tester and History screens, in light and dark themes](docs/screenshots/screens.webp)

The accounts and sites in these images are made up.

> **Status:** version 0.5.1, a personal project. It has automated tests but no independent security audit, so don't use it for passwords you can't afford to lose or expose. [SECURITY.md](SECURITY.md) states what it protects and where it stops.

## Features

- **Encrypted vault.** AES-256-GCM, unlocked with a master password or, optionally, a WebAuthn authenticator that supports PRF.
- **Autofill you control.** You pick the account, only for the exact origin of the page. Nothing is filled or submitted on its own.
- **Save suggestions.** Offers to save or update a login after you submit it, and always asks first.
- **Password generator and tester.** The tester rates a password, estimates how long it would take to crack, and can check it against Have I Been Pwned without sending the password.
- **History.** Restore an account you deleted, go back to an earlier password, or undo the last import.
- **Encrypted backups.** Protected by their own password, with a preview before anything is imported.
- **Auto-lock.** After inactivity, when the computer locks or when the last browser window closes.

[docs/USAGE.md](docs/USAGE.md) explains each one in detail.

## Install

Requires Chrome 122 or later. There is nothing to build.

1. Download the ZIP from the [latest release](https://github.com/JoaoAlves05/SecurePass/releases/latest) and extract it to a folder you will keep, or run `git clone https://github.com/JoaoAlves05/SecurePass.git`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`.

Removing the extension deletes its vault, so export a backup first. If you are updating, see [Updating](docs/USAGE.md#updating).

## How it protects your data

- **Two keys.** A random 256-bit key encrypts the vault. The master password goes through PBKDF2-SHA-256 (600,000 iterations) to produce a second key that wraps the first. The master password is never stored.
- **Web pages are not trusted.** The code that runs inside websites never sees the vault or the master password. The background worker checks who sent each message and hands over one credential, only after you choose it.
- **One network request.** The breach lookup sends the first five characters of a SHA-1 hash, and only when you press the button. Nothing else leaves the computer except the backups you export.
- **Fail closed.** Tampered data and unknown formats are refused and left untouched.

[ARCHITECTURE.md](ARCHITECTURE.md) describes the design, and [SECURITY.md](SECURITY.md) the threat model and known limits.

## Design decisions

- **Local only.** An earlier version could sync through Google Drive and Chrome Sync. I removed both, because every copy of the vault is another place to attack and another way for two versions to conflict. The cost is that moving to another computer takes an export and an import.
- **The account list is an extension page.** The list that opens beside a login field runs in a frame that belongs to the extension, so the website cannot read which accounts you have.
- **No character rules for the master password.** It needs at least 16 characters and is checked against known bad choices. Forcing symbols and digits tends to produce predictable passwords.
- **History holds accounts, not whole vaults.** Restoring one account leaves the others as they are, which full snapshots could not do.

## Development

Requires Node.js 18 or later.

```sh
npm ci
npm run check   # syntax, imports, import cycles, version consistency
npm test        # Node tests with a simulated chrome.* API
```

Browser scenarios run the real extension in Chromium through Playwright. See [docs/TESTING.md](docs/TESTING.md).

| Folder | Contents |
|---|---|
| `background/` | Service worker: message routing and lock triggers |
| `src/` | Vault, cryptography, autofill, generator, strength estimate |
| `popup/` | Popup and management page |
| `content/` | Login field detection and filling on web pages |
| `auth/`, `selector/` | Unlock and confirmation window, account picker |
| `tests/` | Node tests and browser scenarios |
| `vendor/` | Password strength matcher and word lists |

What is left to do is in [docs/ROADMAP.md](docs/ROADMAP.md).

## License

[MIT](LICENSE). The files in `vendor/` keep their own terms: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
