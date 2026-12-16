# Repository Guidelines

## Project Structure & Module Organization
SecurePass is a Manifest V3 Chrome extension using plain JavaScript ES modules. `manifest.json` defines entry points, permissions, and accessible resources.

- `src/`: shared cryptography, password generation, validation, settings, and storage utilities; `src/messageHandlers/` contains background request handlers.
- `background/serviceWorker.js`: message routing and background orchestration.
- `popup/`: popup HTML, CSS, bootstrap code, and feature modules.
- `content/`: page injection bootstrap and modules for inline UI, autofill, and biometrics.
- `auth/`: extension-owned autofill/save confirmation and authentication context.
- `tests/`: Node regression tests, Chrome/IndexedDB helpers, and disposable Playwright browser scenarios.
- `scripts/`: syntax/import checks and runtime ZIP packaging.
- `docs/`: historical reviews, current findings, validation evidence, and proposed remediation.
- `offscreen.html` and `offscreen.js`: offscreen clipboard support.
- `icons/`: extension image assets.

Consult `ARCHITECTURE.md` for current module boundaries. Read `docs/REVIEW_SETTINGS_SYNC_DATA.md` for open settings/Sync/data-management findings and `docs/SYNC_DATA_PLAN.md` for proposals awaiting discussion. Historical reviews and implementation checkboxes are not evidence that the current release is accepted.

## Graphify knowledge graph

`graphify-out/` is a local, git-ignored navigation aid. The installed Graphify git hooks (`post-commit`, `post-checkout`, `post-merge`, `post-rewrite`) rebuild it after each commit, so no manual maintenance is needed during normal work.

- Use it only when it saves reading: architectural questions, cross-module investigations, unfamiliar code paths, or planning a significant change. For known files or a specific symbol, go straight to `rg` and the source.
- Query narrowly with actual symbol or file names, for example `graphify query "withVaultOperation" --budget 1500`; use `explain`, `path` or `affected` when supported. Broad queries return truncated, doc-heavy neighbourhoods.
- The graph is a hint, not evidence. Code and tests are authoritative; it does not reflect uncommitted edits, `INFERRED`/`AMBIGUOUS` edges and edges extracted from docs may be wrong, and missing edges do not prove independence. Validate callers and message routes with `rg`.
- If the graph is missing or plainly stale for the area you are working on, run `graphify update .` (code only). Do not run a full or semantic rebuild unless asked.

## Build, Test, and Development Commands
The extension runs unpacked without a build step or runtime dependencies. Development checks use Node 18+ and development-only dependencies (`npm ci`). No development server is configured.

- `npm run check`: JavaScript syntax, import paths, cycles, and manifest/package version consistency.
- `npm test`: Node test runner with `fake-indexeddb` and simulated Chrome APIs.
- `npx playwright install chromium`: install the browser for Playwright checks.
- `npm run test:browser`: disposable Chromium UI/security/virtual PRF scenario.
- `npm run test:settings-browser`: guided local settings/data journeys.
- `npm run test:sync-browser`: two disposable Chromium profiles with emulated Sync transport.
- Browser scenarios save screenshots to the git-ignored `test-results/screenshots/`. Run with `UPDATE_SCREENSHOTS=1` (for example `UPDATE_SCREENSHOTS=1 npm run test:browser`) only when you intend to refresh the documented captures in `docs/screenshots/`.
- `npm run package`: create the runtime-only ZIP; requires Python 3. Packaging is not release acceptance.

1. Open `chrome://extensions` in Chrome, enable **Developer mode**, and choose **Load unpacked** with this repository directory.
2. After changes, click **Reload** on the extension and refresh affected web pages.
3. Inspect the popup and background service worker through Chrome DevTools to diagnose errors.

Run `git diff --check` before submitting to catch whitespace errors.

## Coding Style & Naming Conventions
Follow surrounding code: two-space JavaScript indentation, single-quoted strings, semicolons, and explicit `.js` extensions in module imports. Use `camelCase` for functions, variables, and descriptive module filenames; use `UPPER_SNAKE_CASE` for constants. Keep shared logic in `src/` and UI behavior in the relevant feature module. Register new background handlers in the service worker router. No formatter or linter is configured.

## Testing Guidelines
Automated regressions live in `tests/` and use the Node test runner and Playwright; no coverage threshold is configured. Add meaningful regressions for integrity, concurrency, recovery, and security changes. Document reproducible manual checks for changed behavior. Exercise generator constraints, vault create/unlock/lock, credential editing, and autofill as relevant. For cryptographic changes, include round-trip, rejection, and failure-path regressions as applicable. Check biometric paths on supported hardware and use disposable credentials.

## Commit & Pull Request Guidelines
History mixes descriptive messages with prefixes such as `fix:` and `refactor:`; use a concise, action-oriented subject. Open an issue before significant changes and use a branch such as `feature/my-feature`. Keep PRs focused, explain what changed and why, link related issues, and include verification steps. Add screenshots for visible UI changes.

## Security & Configuration
Never commit credentials, master passwords, or real vault exports. Preserve Web Crypto usage and review changes to permissions, message validation, storage, and accessible resources carefully.

Current test evidence and remaining acceptance are recorded in `docs/VALIDATION.md`. Virtual PRF and emulated Sync do not establish physical authenticator or Google-authenticated transport compatibility. Keep implemented behavior, reproduced defects, and proposed behavior distinct in documentation.
