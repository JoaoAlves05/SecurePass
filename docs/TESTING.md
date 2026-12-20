# Testing

## Node tests

```sh
npm run check   # syntax, import paths, import cycles, manifest/package version
npm test        # node --test tests/*.test.js
node --test tests/vault.test.js   # a single file
```

Each test calls `installChrome()` from `tests/helpers/chrome.js` before importing modules from `src/`. The helper installs Web Crypto, `fake-indexeddb` and a simulated `chrome.*` API (`storage.local/sync/session`, alarms, runtime). It also provides a monotonic clock and `failWhen(predicate)` for storage fault injection. Call `resetStorage()` in `beforeEach`.

The tests cover crypto round trips and rejection of tampered data, concurrent writes and stale writers, lock revocation, backup/restore and checkpoints, WebAuthn assertion verification, and message authorization per caller context.

## Browser scenarios

Standalone Playwright scripts load the repository as an unpacked extension in headless Chromium.

```sh
npx playwright install chromium
npm run test:browser            # UI, isolation, autofill, clipboard, virtual PRF
npm run test:settings-browser   # settings and data-management flows
npm run test:backup-dialogs-browser
```

`package.json` lists the other `test:*-browser` scenarios. Run only those that cover the area you changed. Screenshots go to the git-ignored `test-results/screenshots/`. Set `UPDATE_SCREENSHOTS=1` to refresh `docs/screenshots/`.

## What the tests don't cover

- Physical authenticators. PRF is tested with Chromium's virtual authenticator.
- Real-site and SSO login flows, screen readers, and OS clipboard behavior after sleep.

## Packaging

`npm run package` (needs Python 3) builds a runtime-only ZIP in `dist/`. Packaging is not a release acceptance step.
