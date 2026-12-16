# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

The repository's canonical agent instructions (structure, optional Graphify usage, commands, style, testing, security, commit rules) live in AGENTS.md and are imported here. Follow them; this file only adds what AGENTS.md does not cover.

@AGENTS.md

## Running tests

- All Node tests: `npm test` (runs `node --test tests/*.test.js`).
- One file: `node --test tests/vault.test.js`
- One test by name: `node --test --test-name-pattern="concurrent accepted writes" tests/vault.test.js`
- Node tests call `installChrome()` from `tests/helpers/chrome.js` **before** dynamically importing modules under `src/` (`await import('../src/...')`). That helper installs Web Crypto, `fake-indexeddb`, a simulated `chrome.*` API with in-memory `areas.{local,sync,session}`, a monotonic `Date.now`, and `failWhen(predicate)` for storage fault injection. Use `resetStorage()` in `beforeEach`. Other fixtures: `tests/helpers/{mergeFixture,protocolV2,signedHistory}.js`.
- Browser scenarios are standalone scripts (`tests/*-browser.mjs`, `tests/browser.mjs`), each with its own `npm run test:*` script in `package.json`. They launch headless Chromium with the repo loaded as an unpacked extension. Run only the scenarios that cover the area you changed. Screenshots go to the ignored `test-results/screenshots/`; set `UPDATE_SCREENSHOTS=1` only to refresh `docs/screenshots/`.
- `npm run check` rejects import cycles. When a new module would create one, move the shared piece into a lower-level module (for example, `src/operationQueue.js` exists to break a settings/session cycle).

## Architecture big picture

Read `ARCHITECTURE.md` for the module table and the dated increments. Key points that span several files:

- **Message boundary.** `background/serviceWorker.js` is a thin router: it merges handler maps from `src/messageHandlers/*.js` into one `Map` keyed by `message.type`, after `authorizeMessage()` in `src/security/messages.js` decides the caller's context. Four contexts exist: `management` (only `/popup/popup.html`, including `?manage=1`, has full access), `authentication` (`auth/auth.html`), `selector` (`selector/selector.html`) and `content` (content scripts, gated by origin). Each non-management context has an explicit allowlist set of message types. A new route needs a handler entry **and**, if a non-management context must reach it, an addition to the right allowlist. Content scripts must never be able to list the vault, unlock, mutate generally, or complete biometric ceremonies.
- **Vault core.** `src/cryptoVault.js` is the application service (create/unlock/CRUD/rotate/import). It sits on `src/vault/`: `crypto.js` (versioned envelopes, PBKDF2-wrapped random DEK, AES-GCM with identity/epoch/revision as AAD), `session.js` (DEK and deadline in restricted `storage.session`, generation counter that lock increments first), `queue.js` (serial queue plus a cross-context Web Lock) and `repository.js` (IndexedDB commits that write the record, previous checkpoint and outbox reference in one transaction, with a revision comparison against stale writers). Mutations work on copies and publish cache state only after the transaction completes.
- **Sync layers.** Legacy Chrome Sync (`src/vault/sync.js`, `syncService.js`, `retry.js`) uses immutable chunks and manifests. The newer Google Drive / signed protocol work is in `src/sync/` (signed history, authorization graph, administration v1/v2, key history, recovery kit, Drive transport/runtime) plus merge/review in `src/vault/`. Most of `src/sync/` is internal or prototype code behind gates. The production Drive write gate in `src/sync/driveRuntime.js` is deliberately `false`. Don't enable gates or add public routes for these paths unless explicitly asked.
- **UI contexts.** `popup/popup.js` only bootstraps. Features live in `popup/modules/`, which never import `popup.js`. `popup/state.js` holds shared state. `content/` does field discovery and fill, and never sees the master password or a vault cache. `selector/` is the only web-accessible HTML.

## Project state and docs

- Work on this repo proceeds in blocks. `docs/RETOMA.md` (Portuguese) records the current stopping point and the ordered next steps, and `docs/IMPLEMENTATION_CHECKLIST.md` tracks the overall plan. Check both before starting a new block, and never mark checklist items complete without evidence.
- `docs/VALIDATION.md` is the source of truth for what has actually been verified (test counts, browser runs, open acceptance gaps). Update it when you add evidence.
- `README.md` and several docs are written in Portuguese (pt-PT). Code, identifiers and `ARCHITECTURE.md` are in English. When editing a document, keep its existing language.
