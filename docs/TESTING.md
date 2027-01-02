# Testing

## Node tests

```sh
npm run check   # syntax, import paths, import cycles, manifest/package version
npm test        # node --test tests/*.test.js
node --test tests/vault.test.js   # a single file
```

Each test calls `installChrome()` from `tests/helpers/chrome.js` before importing modules from `src/`. The helper installs Web Crypto, `fake-indexeddb` and a simulated `chrome.*` API (storage areas, alarms, runtime). It also provides a monotonic clock and `failWhen(predicate)` for storage fault injection. Call `resetStorage()` in `beforeEach`.

The tests cover crypto round trips and rejection of tampered data, reading the frozen vaults and backups in `tests/fixtures/compat/`, refusal of other vault formats, concurrent writes and stale writers, lock revocation, backup and import, undoing the last large change, the account history on every path that changes accounts (and its failure cases), WebAuthn assertion verification, message authorization per caller context, the strength estimate, the master password rules and the warning, a slow or failing estimator, and that the strength code cannot log, store or send what it reads.

`.github/workflows/tests.yml` runs the static check and the Node tests on GitHub.

## Browser scenarios

Standalone Playwright scripts load the repository as an unpacked extension in headless Chromium.

```sh
npx playwright install chromium
npm run test:browser            # UI, isolation, autofill, clipboard, virtual PRF
npm run test:settings-browser   # settings and data-management flows
npm run test:history-browser    # History, restoring one account, Clear history
npm run test:backup-dialogs-browser
npm run test:vault-ui-browser   # search, strength meter and master password screens
```

`package.json` lists the other `test:*-browser` scenarios. Run only those that cover the area you changed. Screenshots go to the git-ignored `test-results/screenshots/`. The README images in `docs/screenshots/` are composed by hand from fictional accounts.

The last command also runs `tests/strength-browser.mjs`. It drives the five screens that set a master password with a working, a hung and a broken estimator (using temporary copies of the extension), and checks that a typed marker does not reach storage, consoles, requests or runtime messages.

To change the vendored matcher or word lists, edit `scripts/vendor/build.mjs`, then run `npm ci --ignore-scripts && npm run build` inside `scripts/vendor/` and commit the regenerated `vendor/zxcvbn/`.

## What the tests don't cover

- Physical authenticators. PRF is tested with Chromium's virtual authenticator.
- Real-site and SSO login flows, screen readers, and OS clipboard behavior after sleep.

## Packaging

`npm run package` (needs Python 3) builds a runtime-only ZIP in `dist/`. Packaging is not a release acceptance step.
