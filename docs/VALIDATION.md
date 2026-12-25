# Validation and release checklist

All automated scenarios use fictional data and disposable browser profiles. No real vault, master password or export is required.

Latest continuation: administrative-v2 wire and verified delivery. Latest executed results (2026-11-09): **354 Node tests and 188 checked modules passed; Chromium v1/v2 emulated administrative delivery, local-v2 transactions, protocol-v2/kit and prior signed protocol passed**. General/virtual-PRF and Settings passed at the 343-test increment; checkpoints and backup-lock at the 318-test increment. Packaging passed. Each older result below belongs to its dated increment; it does not mean every browser suite was rerun at the latest baseline. Real Google authorization, physical hardware and independent review remain open.

## Drive vault scenario and WSL2 clock steps — 2026-12-18

`npm run test:drive-vault-browser` fails about once in ten runs on WSL2 with "Recovery draft expired or was cancelled" or a Drive review that never closes. Sampling `Date.now()` for 90 s on the same machine showed 15 backward steps of up to 15.7 s. Recovery drafts and Drive reviews are discarded on purpose when the clock goes backwards, so this is the environment, not a product defect. A rerun passes. Latest evidence: 412 Node tests, 27 browser suites (one rerun for this reason), automatic fast-forward updates (SD16), More options grouping, Chrome Sync hidden for Drive vaults.

## Common-base three-way merge planner — 2026-11-06

`vault/threeWayMerge.js` adds an internal planner over complete already-authenticated snapshots and explicit vault/epoch/base/local/remote references. Independent edits merge; deletion versus unchanged content stays deleted, while deletion versus edit requires an explicit decision. Same-revision different contents are rejected. The planner never chooses credentials by date or combines fields from different versions. Opaque in-memory reviews expose IDs/types/counts, expire after two minutes, reject clock rollback and require a synchronous live context guard. Decisions must cover exactly the reviewed conflicts. Discard or lock during asynchronous preparation prevents returning the result.

Keep-both uses a deterministic SHA-256 copy ID and separate provenance, preserving maximal notes. Reversed sides and replay produce the same result; collisions with existing entries, pending conflicts or other generated copies fail before any commit. The complete result is validated against entry/byte limits. Twelve focused regressions cover these behaviors and six delivery permutations of independent writers sharing the same base. `npm run test:three-way-browser` passed in Chromium, including a Node-computed UTF-8 copy-ID comparison, full-length notes, replay, secret-free preview and discard. Final full run: **227 Node tests passed; 132 JavaScript modules checked; whitespace check passed.** No browser transport or production merge was activated.

This is not authenticated tombstone persistence or complete distributed convergence. The 2026-11-08 continuation below adds internal common-ancestor verification for one authorization/epoch. Production ancestry integration, persistent provenance/tombstones, stale-device rebase and resolution UI remain pending. The existing additive legacy merge is unchanged. [Issue and boundaries](issues/THREE_WAY_MERGE.md).

## Drive integration, resumable uploads and anchored search — 2026-11-06

The user supplied the public OAuth client ID, stored in the Git-ignored local development configuration. The builder generates a stable-ID copy without changing the root manifest. Management-only routes/UI now support explicit Chrome Identity connection, complete read-only appData enumeration and disconnect. Drive `about.get` pins the token's permission ID before bound file access; email is display-only. Disconnect invalidates the durable connection generation and suspends the old outbox. Late OAuth completion cannot reconnect it. Tokens remain in Chrome Identity's cache, never extension storage/messages. Incomplete discovery cannot report an empty folder, and file counts are explicitly not authenticated-vault counts.

Normal create/update/delete/import commits now prepare signed packets automatically for an internally enrolled writer, validating its protected key against pinned authorization. Vault/checkpoint/outbox commit rechecks binding, administrative head and session generation/deadline. Queue failure preserves the previous local revision, history and active session contents. Local recovery atomically disables Drive while retaining old pending work; unauthorized epoch rotation is refused before commit. The worker starts/schedules the Drive coordinator behind a source-level production review predicate that remains false. No public writer enrollment, vault adoption or publication-activation route has been added.

Packets above the multipart bound use resumable upload up to a 16 MiB serialized-packet limit. A trusted outbox saves the validated Google upload URI before media bytes, then restart probes the provider's accepted offset. One-MiB byte chunks support UTF-8 and lost partial/final responses. Invalid progress, hostile upload hosts, failed session persistence, changed binding and off mode prevent further writes/acknowledgement. Success still requires exact read-back and complete re-enumeration. Upload URIs never enter UI/diagnostics.

**215 Node tests passed; 129 JavaScript modules passed the check.** Added regressions cover the above boundaries, token/account mismatch, OAuth cancellation/failure/scope refusal, management-only routes, automatic CRUD signing, signature authorization changes, lock during signing and between asynchronous transaction reads, unsigned-preparation binding races, writer persistence and atomic recovery suspension. Chromium suites passed: general/virtual PRF, settings, two-profile emulated Sync, signed-protocol WebCrypto, real IndexedDB atomic/automatic signed CRUD, configured Google connection UI with an emulated provider, anchored selector and ZIP-extracted anchored flow. These are executed tests, not real Google or physical authenticator acceptance.

The anchored selector now searches and paginates all origin-filtered accounts, two per page. Chromium tests use real pointer clicks on Next/Previous, second-page selection and search/selection of the final one of 27 accounts, plus empty search, unchanged origin/revision/visibility protections and native fallback. The attempted five-row internally scrolling variant painted lower controls without reliably receiving pointer events and was not retained. Its Chromium root cause is unproven; the compact top-navigation variant passed. The native-fallback test waits for authenticated layout completion before calculating its closed-shadow control coordinates.

New Google captures are under `screenshots/google-connection/`; anchored captures were refreshed and unrelated generated fixtures restored. Light/narrow captures were visually inspected. The design detector reported eight inherited popup findings (contrast, small text, padding and existing decoration), with no selector findings. `git diff --check` passed.

Remaining: authorize/inspect using the real Google client in the user's Chrome; independent protocol/nonce/bootstrap review; production encryption/device/admin lifecycle, recovery kit, administrative queue rebase, cloud convergence, migration, cloud deletion/retention and outstanding archive/capacity work. Hardware, real sites/SSO, screen readers/OS, SD/SC/AF reconciliation and release acceptance remain open. OAuth access alone does not enable vault synchronization. [Current checklist](IMPLEMENTATION_CHECKLIST.md), [setup](GOOGLE_CLOUD_SETUP.md), [transport](DRIVE_TRANSPORT.md).

## Usable anchored selector and configuration tooling — 2026-11-05

The field key now opens up to two compact account suggestions anchored to the field in an extension-origin iframe. All remaining accounts are available through the protected native window. Locked requests authenticate in the protected auth window and hand back to the anchored list; a valid session needs no extra authentication after account selection. Native fallback remains available for CSP-blocked embedding and manual creation. The selector's background message policy is limited to metadata/fill/cancel/bounded layout/public presentation settings. Requests bind source origin/tab/document/field and the selector document; another frame cannot claim an already-bound request. Source cancellation cleans pending state without relying on iframe unload.

**186 Node tests and the 120-module check passed**. The dedicated anchored Chromium journey passed origin filtering, no native window on the unlocked normal path, frame-DOM isolation, denied capabilities/second frame, protected password handoff, Escape/reopen, direct fill/no-submit, dark/320px layout and scroll, lock cleanup, CSP fallback, empty/manual creation, stale-review refresh and rejection of a transparent host without filling. A 27-account scenario passed direct selection of the second inline row and selection of the final account through native fallback. The attempted long-list pagination failed pointer delivery in Chromium and was removed; full inline search/pagination remains pending, rather than being accepted by this evidence. Existing account-prompt and general Chromium suites passed using explicit native fallback, including generator/current-password guards, backups and virtual PRF. New screenshots under `screenshots/anchored-selector/` were visually inspected. The design detector reported inherited auth font/palette/glow warnings and no new selector findings.

`test:package-browser` packaged runtime files, extracted the ZIP into a disposable folder, loaded it in Chromium and passed the complete anchored journey. The shared runtime-root list now includes selector HTML/CSS/JS. The Google setup builder passed Node configuration tests and Chromium loading with a fictional client, matching the supplied public key/extension ID and exposing only the appData OAuth scope. No Google authorization or delivery was attempted. The user confirmed Cloud/OAuth has not been configured; [setup instructions](GOOGLE_CLOUD_SETUP.md) and a local public development identity were prepared.

The manifest only adds selector HTML to web-accessible resources; auth and management remain unlisted. The global frame-ancestors policy now allows self/http/https to support that frame. Origin isolation is not a native-browser UI guarantee or a separate per-page Chrome permission boundary. Visual deception/clickjacking review, real sites/SSO, physical PRF, screen readers and OS matrices remain manual acceptance. No new Google permissions were added to the root manifest; only an explicitly generated development copy receives them. Drive production integration, lifecycle/recovery/convergence/migration and independent protocol review remain incomplete, so the complete plan/release is not accepted.

## Signed authorization prototype — 2026-11-05

The internal prototype verifies ECDSA administrative chains against independently supplied roots, rejects known-checkpoint rollback and concurrent overwrites, and signs/verifies strict encrypted-v2 revision wrappers bound to the active writer/vault/epoch/authorization. Administrative keys are master-password protected; writer keys can be content-key protected. Returned private CryptoKeys are nonextractable. Trust enrollment and key lifecycle are internal APIs without message/UI activation.

**180 Node tests passed** and **113 modules passed the check**. Regressions cover forged signatures, tampered ciphertext, unknown cleartext fields, duplicate JSON keys, stale roots/checkpoints, revoked writers, wrong passwords/key roles, excessive KDF cost, immutable verified states and a fixed public verification vector. An integrated test exercises actual signature validation, atomic vault/outbox commit, multipart media extraction, emulated upload/read-back and acknowledgement. It additionally verifies transactional rejection after an administrative change and refusal to send/acknowledge already queued old-authority packets. `npm run test:signed-protocol-browser` passed in real Chromium WebCrypto, including verification of the fixed Node vector and administrative-key protection round-trip.

This is an internal prototype with a [specification and explicit review gates](SIGNED_PROTOCOL.md). No migration or production activation occurred. The full new encryption/nonce policy, administrative UI, enrollment/revocation lifecycle, recovery kit, durable activation/invalidation, conflict resolution, Drive OAuth and real acceptance remain pending. Local checkpoint data does not prove freshness if all local trusted state is replaced or lost. Tests and use of standard primitives are not an independent protocol review or a security certification.

## Atomic Drive outbox commit increment — 2026-11-05

An explicit Drive packet can now be supplied to the vault repository commit API. The storage transaction validates its vault/revision identity and current enabled binding, then commits record, checkpoint and outbox together. Legacy publication and Drive cannot be requested for the same commit. Queue failure, stale binding and wrong packet identity leave the previous vault/history intact. The queue model is a pure module to avoid a storage import cycle.

**166 Node tests and the 104-module check passed**, including four new atomic-commit regressions and the persisted retry-limit regression. `npm run test:drive-commit-browser` passed against real Chromium IndexedDB, checking atomic commit and rollback after a queue-write failure. Packet signature/content verification, automatic preparation in normal mutations, OAuth and worker/UI activation remain pending. This is transactional infrastructure, not an activated Drive feature. No claims of full-plan or release acceptance are made.

## Internal Drive publication increment — 2026-11-05

The internal Drive transport now supports immutable multipart creation, byte-for-byte verification and post-upload enumeration. Retry can discover a revision accepted before a lost response; every duplicate logical revision is checked. A coordinator records uncertain sending before I/O, applies bounded retries and rejects unverified acknowledgement. IndexedDB state binds queued packets and acknowledgements to account/vault/generation; changing binding preserves suspended operations.

The full Node run passed **161 tests**, and the check passed **101 JavaScript modules**. New regressions use fake provider responses and fake IndexedDB; they do not establish real Google compatibility. After that full run, an additional guard was added before acknowledging a reused remote copy; the targeted transport/coordinator/store tests were rerun. No UI changed in this increment, and browser suites were not rerun.

These modules are not connected to OAuth, the normal vault/snapshot transaction, alarms, router or UI. Signed protocol validation remains a required callback without a production implementation. Multipart publication is bounded below 5 MiB; larger packets need resumable upload. The full protocol, device authorization, recovery kit, convergence, migration, anchored selector and external acceptance remain open in [the checklist](IMPLEMENTATION_CHECKLIST.md). Release is not accepted.

## Plan completion increment — 2026-11-04

The working tree now includes compact 360 × 400 fill windows, account-row selection without secondary menus, one initial biometric attempt for configured locked fill requests, password fallback and rejection of late authenticator results. Autofill requires the exact vault revision displayed by the selector. Authentication and account metadata remain in an extension-owned window.

The dedicated account-prompt Chromium suite passed after adapting its login-tool expectations to the new flow; saving from registration tools retains separate confirmation. The fallback test dispatches a button click programmatically while WebAuthn is pending, because the native dialog can own pointer input. This proves the cancellation handler, not physical interaction with an OS dialog. Actual hardware/OS behavior remains unaccepted. Narrow light/dark auth captures were refreshed and representative selector/unlock captures inspected. The design detector reported inherited font/palette/focus-glow warnings.

The settings Chromium and two-profile emulated Sync suites passed. Three biometric-client regressions cover cancellation during start, late assertion and stalled-start completion. Five simulated Drive-reader tests cover pagination, binding changes, response limits and error classification. `npm run check` passed for 96 modules. **147 Node tests passed** in the final full run; the general Chromium suite also passed, including virtual PRF enrollment/unlock/revocation.

Drive reading is currently an isolated module with injected token/binding providers, not a connected product feature. No OAuth, signed protocol, Drive publication, recovery kit or Drive migration is claimed. See [implementation checklist](IMPLEMENTATION_CHECKLIST.md) and [transport limitations](DRIVE_TRANSPORT.md). Release remains unaccepted.

## Contextual on-page key — 2026-10-28

The [implemented interaction and security contract](CONTEXTUAL_KEY.md) gives login fields a direct extension-owned selector, repeated-click refocus and explicit account choice even for one login. Other options delegates generation/copy/save-entered to the original field. The empty selector supports explicit, revision-checked, create-only **Add login**, without filling the website or retaining its draft password in the pending request. Registration/change tools lead with generation and optional bounded length/symbol controls; asynchronous context rechecks protect current-password fields. Automatic save suggestions preserve manually opened tools and pending selections. Fill/cancel feedback now uses a compact, pointer-transparent bottom status region and leaves the website submit target usable. Keyboard shortcuts are deferred; no manifest, host permission or message-capability set changed.

Executed evidence: **138 Node tests passed** in the full run; after the final feedback change, the targeted account-prompt file passed **21 tests**, **93 JavaScript modules checked**, and `npm run test:account-prompts-browser` passed its full expanded scenario. `npm run test:browser` also passed, including successful virtual PRF enrollment/unlock/revocation. The full Node and general-browser runs preceded the final feedback-only refinement. Final logs were checked at `/tmp/securepass-contextual-{full-node,general-browser,browser-review-fix,check-reviewed,node-reviewed}.log`; these are local execution artifacts, not repository evidence files.

New Node regressions cover native-tab reservation before auth load, source/target-bound refocus, consumed one-shot tool delegation while locked, stale/empty/unacknowledged fields, revision/origin/create-only manual save and failed-save draft exclusion. Chromium additionally checks direct opening, explicit single-account choice, empty/manual-add/back, source removal, public tool delegation, generation options/confirmation/current-password preservation, suggestion priority, feedback pointer transparency and clicking the website submit button. All **16** account-prompt captures exist, including new [filled](screenshots/account-prompts/filled-feedback-light.png) and [cancelled](screenshots/account-prompts/cancel-feedback-dark.png) feedback at 320 × 520; the earlier `inline-light/dark` filenames now show registration tools.

Actual toolbar sizing, physical authenticators, real login/SSO sites, operating-system/screen-reader combinations and iframe/website-shadow-root fields remain acceptance limits. No real user login was performed. Settings and Sync suites recorded below are historical and were not rerun for this refinement; virtual PRF does not establish physical hardware compatibility or Google-authenticated Sync delivery.

## Checkpoint card summaries — 2026-10-27

Checkpoint cards now show aggregate counts without website, username or changed-field examples. Account identities and explicit **Different fields** labels remain inside **Review checkpoint**. The full-restore section and current-only rows explain removal of entries added since the checkpoint. **npm run check** passed for 93 JavaScript modules; **npm run test:checkpoints-browser** passed, including summary/detail separation, per-entry and whole-vault recovery, stale comparisons, lock cleanup, search/pagination and light/dark layouts down to 320 × 480. The nine checkpoint-review captures were refreshed and visually inspected. **git diff --check** passed. This copy/layout change does not add evidence of physical-authenticator or actual toolbar compatibility.

## Account suggestions and inline tools — 2026-10-27

[The account-prompt contract](ACCOUNT_PROMPTS.md) explains submission-triggered proposals and the redesigned popup suggestion, closed-shadow key menu and extension-owned confirmation. Proposals remain temporary and never establish login success. Save/update is explicit, same-origin and revision-checked, with notes/identity preserved. Cancellation retains the proposal; dismissal, successful save, expiry and vault lock remove it. Known identical logins are suppressed, including redundant proposals discovered after unlock. Master input and PRF remain outside the visited page. Public presentation settings are available to auth; private management and whole-vault disclosure remain forbidden.

Validation: **133 Node tests passed**, **93 JavaScript modules checked**, and dedicated account-prompt, general browser/virtual-PRF, settings and guided Chrome Sync suites passed. New regressions cover proposal bounds/deduplication/expiry, source document binding, concurrent review/confirmation, exact update targets and notes preservation, stale revisions, transaction rollback/retry, post-commit session failure, one-shot fill, native-close/expiry cleanup, existing-login suppression and public capability boundaries. Concurrent public status/list/Sync reads no longer revoke an in-flight save or block local erasure. Chromium exercises clear-on-submit and real form navigation, live popup updates, new/update/cancel/dismiss, username correction, stale-review recovery, generation from registration/change fields and confirmation synchronization, copy, current-password protection, Escape/outside/scroll/removal, actual virtual PRF enrollment plus cancellation in the dedicated window, fresh-vault setup with separate save, expired requests and already-saved state. Narrow light/dark captures and primary-action contrast checks are retained under `screenshots/account-prompts/`; unrelated generated fixtures are restored. The design detector ran with inherited popup/font/palette/focus-ring warnings; the new auth primary action also has a direct browser contrast regression. Whitespace checks passed.

All scenarios use fictional accounts and local disposable pages. No real login to the reported site was performed. Actual toolbar sizing, physical authenticators, real SSO sites, operating-system/screen-reader matrices and existing iframe/shadow-field limitations remain manual acceptance boundaries.

## Guided Chrome Sync setup and receipt evidence — 2026-10-27

[The implemented setup contract](CHROME_SYNC_SETUP.md) replaces “Legacy automatic publication” with Configure Chrome Sync and Send changes automatically. Browser preparation, read-only copy/capacity inspection and a separate activation confirmation precede publication. Remote restore/combine decrypt to a count comparison, then require a second confirmation with owner/session/source/destination-bound, expiring, single-use review grants. An independently complete selected version can be restored locally alongside an unrelated incomplete generation. Setup/publication refuse versions without conservative two-version capacity; failed initial local transactions leave publication off. Explicit history cleanup is available while sending is off and preserves active/unreferenced copies; old-format copies require exact-content adoption before retirement.

The optional cross-installation test uses expiring random metadata and explicit matching-code confirmation. A receipt can acknowledge the exact encrypted revision and digest present on the receiver. Same-profile, mismatched, expired or incomplete-version confirmations are rejected. Historical receipt wording survives later edits without claiming delivery of the new revision. Diagnostic metadata never authorizes vault access.

Validation: **117 Node tests passed**, **89 JavaScript modules checked**, and the dedicated guided-setup, general browser/virtual-PRF, settings and two-profile emulated Sync suites passed. Regressions cover read-only/cancelled setup, changed remote heads, conservative capacity and vault growth, failed initial local commits, owner/mode/source/destination/session/expiry/replay/clock-rollback checks, valid mixed-generation restore, exact old-format adoption and diagnostic receipt checks. Chromium opens real browser settings, checks explicit activation/cancellation, remote comparison/cancellation, mixed-generation restore, matching-code reception, stale receipt wording, capacity refusal and a 320px dark layout. Three new captures are under `screenshots/sync-setup/`; unrelated generated fixtures were restored. The design detector ran with broader existing popup warnings, which are not evidence of functional defects in the new flow. `git diff --check` passed.

The host clock was observed moving backwards by approximately 13.5 seconds, which correctly triggered recent-authentication/preview rejection in intermediate Node runs. The simulated Chrome helper now derives ordinary test time from a monotonic clock; explicit expiry and rollback tests continue to override `Date.now`. Production authentication timing is unchanged.

The cross-profile transport is deliberately emulated. Google-authenticated delivery, actual toolbar popup sizing and physical authenticators remain manual acceptance checks. A successful storage API call does not prove cloud delivery; an observed diagnostic exchange is time-limited evidence, not device authorization or a guarantee of future delivery. No new extension/account permissions were introduced.

## Recent authentication for checkpoint restore — 2026-10-27

Whole-checkpoint restore now requires password or verified PRF authentication less than five minutes old, independently of inactivity. Backend preview and commit enforce the window; the legacy local-checkpoint endpoint also rejects stale authentication. Activity, edits, imports and recovery preserve the authentication timestamp. Individual recovery retains the active-session confirmation flow. Verification that fails or is cancelled makes no recovery changes; successful verification leads to a fresh comparison and explicit restore confirmation. Submission refreshes its scoped preview and source/destination checks, including after a long-open confirmation. The unlock/identity dialogs retain compact 320px layouts and expose biometrics only when configured. See [the authentication contract and captures](CHECKPOINT_REVIEW.md).

Validation: **106 Node tests passed**, **85 JavaScript modules checked**, and recovery-UI, checkpoint, general browser/virtual-PRF, settings, backup-dialog and two-profile emulated Sync suites passed. Added regressions cover the exact five-minute boundary, missing/invalid timestamps, failed password/PRF authentication, keep-alive/write/recovery preservation, the legacy endpoint, owner/replay protections and authentication expiry at confirmation. A preview requiring verification cannot become authorized after clock rollback. Browser journeys cover password retry/cancel, PRF cancel/success, expired confirmation previews, explicit confirmation after authentication, unchanged contents on cancellation and current biometric setup preservation. Three new identity captures are retained; unrelated generated screenshots were restored. The design detector and whitespace check passed. Physical authenticators, actual toolbar popup sizing and Google-authenticated Sync remain separate manual acceptance checks.

## Authentication method row — 2026-10-27

The vault unlock, scoped unlock dialog and master-password identity form now place an accessible icon-only fingerprint button beside the password field. The field and button share a 40px height and 8px gap; password reveal stays inside the field. Without configured biometrics the password field uses the whole row. Cancel/Unlock or Continue actions remain below. No authentication, authorization or key-handling code changed.

Validation: 85-module check plus general browser, settings and recovery-UI suites passed. Recovery checks verify actual rendered dimensions/alignment and full-width fallback, retain at least 100px for password text at 320px viewport width, exercise virtual-PRF unlock/cancel, and inspect all three authentication surfaces. Captures in `screenshots/recovery-ui/` include the moved modal shortcut and new main-vault/master-identity views. Unrelated generated fixtures were restored. The design detector ran with existing broader popup findings. Earlier Node/security evidence remains historical; physical authenticators and real toolbar sizing remain manual acceptance checks.

## Compact recovery presentation — 2026-10-27

User feedback requested smaller, cleaner extension cards. Unlock now has a single action row with Cancel, Unlock and a labelled fingerprint icon; the same fingerprint symbol appears in the other biometric controls. Pending state preserves the icon. Both unlock and recovery confirmations retain the extension context beneath a consistent dimmed backdrop; the old full-screen gradient is removed for unlock. Full restore confirms the saved-entry total and removal count, without repeating the comparison list or date. Password/biometric preservation and checkpoint/Sync effects remain explicit.

Validation: 85-module check and general browser, checkpoint, backup-dialog and recovery-UI suites passed. The recovery scenario also asserts compact card heights, fingerprint retention while verifying, cancellation, cleared secrets and popup/tab light/dark layouts at 320 × 480 and above. Captures in `screenshots/recovery-ui/` were refreshed; unrelated generated baseline captures were restored. The design detector ran with existing broader popup findings. Backend code is unchanged; the earlier 100-test Node evidence is historical and was not rerun for this presentation-only pass. Hardware authenticator and actual toolbar sizing remain manual acceptance checks.

## Recovery surfaces — 2026-10-26

The unlock form now stays open on authentication errors, clears submitted passwords, prevents duplicate submissions and cancels pending biometric ceremonies on dismissal. Checkpoint comparison uses a compact header, domain/account rows, nonzero summary counts and a lower-priority full restore. Recovery, legacy-checkpoint unlock, history removal and saved-version dialogs share bounded geometry; full restore highlights nonzero removals and keeps its actions outside the scrolling body.

Validation: **100 Node tests passed**, **85 JavaScript modules checked**, and general browser (virtual PRF), checkpoint, settings, backup-dialog and new `npm run test:recovery-ui-browser` suites passed. The new scenario exercises wrong-password retry, cancel, cleared secrets, actual virtual-PRF cancellation/success and light/dark popup/tab layouts, including 320 × 480. Captures are under `screenshots/recovery-ui/`; unrelated generated fixtures were restored. The Impeccable detector ran: broader existing palette/font/contrast findings remain; its dialog-padding finding is checked visually against the padded header/body/footer. No backend cryptography, recovery authorization or Sync transport contract changed. Physical authenticator/toolbar checks and signed-in Sync acceptance remain outstanding as below.

## Checkpoint review interaction — 2026-10-26

The [review refinement](CHECKPOINT_REVIEW.md) gives each local card one Review checkpoint entry point. An inline comparison offers per-entry recovery with short confirmation, search, optional matching entries and pagination. Full restore is a secondary action at the bottom with its own confirmation. Actions acquire fresh scope-specific tokens and compare source/destination identity with the displayed state; stale views require refresh. Lock/close clears the comparison.

Validation: **100 Node tests passed**, **83 JavaScript modules checked**, and the dedicated checkpoint, settings and backup-dialog Chromium suites passed. The checkpoint journey additionally covers per-row confirmation/cancellation, stale state and refresh, search/Escape/back, matching and empty comparisons, 65-entry pagination, untrusted username rendering and lock cleanup. New captures are under `screenshots/checkpoint-review/`; unrelated generated baseline fixtures were restored. The design detector ran with broader pre-existing findings recorded in the review notes. `git diff --check` passed. General autofill/PRF and two-profile Sync suites were not rerun for this interaction-only refinement; previous evidence below remains historical.

## Recovery checkpoints — 2026-10-26

The [checkpoint implementation and evidence](CHECKPOINTS.md) delivers three local content states, individual-entry recovery, reviewed full restore, current-password/biometric preservation, atomic live/history re-encryption on master-password change, explicit migration of older protection and local-history deletion. Cards show sequence/date, entry counts and differences only while unlocked. Archived Sync copies are separately identified and exported by source, even when they share a local revision ID.

Validation: **100 Node tests passed**, **82 JavaScript modules checked**, `npm run test:checkpoints-browser`, `npm run test:settings-browser`, `npm run test:backup-dialogs-browser`, `npm run test:browser` (virtual PRF) and `npm run test:sync-browser` passed. Coverage includes retention/no-op saves, preservation across local/external/remote recovery, PRF-authorized history rotation, transaction abort, legacy-key migration, preview integrity/expiry/owner/concurrency, scoped deletion, privacy on lock and popup/tab light/dark layouts. New captures are under `screenshots/checkpoints/`; unrelated generated baseline fixtures were restored. The design detector ran with existing broader base-popup findings documented in the implementation notes. `git diff --check` passed.

The three-state policy prunes older local history on read/write. Historical remote/archive/exported copies remain outside local re-encryption. Physical PRF, actual toolbar sizing and Google-authenticated transport remain manual acceptance gates; these automated results do not establish release acceptance.

## Inline master-password and management layout — 2026-10-26

The [inline flow and authorization contract](MASTER_PASSWORD_FLOW.md) replace the preliminary unlock plus modal with fresh identity verification, new password/confirmation and an in-place result. Either the current password or a fresh purpose-bound PRF ceremony can authorize rotation. Grants expire after two minutes, are single-use and bound to the client/document, vault revision/key epoch and lock revocation. The UI warns before biometric revocation and offers optional setup again. The management tab now has its own layout stylesheet and bounded form/control proportions.

Validation: **84 Node tests passed**, **78 JavaScript modules checked**, `npm run test:settings-browser` and `npm run test:browser` passed. Settings checks include actual Chromium virtual PRF rotation without the old password, biometric revocation, inline error/cancel/lock cleanup, focus and light/dark popup/tab layouts from 320 to 1600 px. The resize matrix waits for the media-query navigation listener before interacting. New master-password captures and updated relevant settings fixtures are linked from the flow document; unrelated generated fixtures were restored. The Impeccable detector ran, with remaining broader base-popup findings documented there.

Physical PRF authentication and actual toolbar popup sizing remain manual checks; disposable extension pages and virtual authenticators do not establish those results. This increment does not close Sync/Drive or other release gates. No commit or push was requested.

## Current backup dialog refinement — 2026-10-26

The [export/restore UI refinement](BACKUP_DIALOGS_UI.md) improves the extension popup and management dialogs with selected-version metadata, password help and reveal controls, explicit recovery effects, fixed visible actions, pending states and clearer errors. Earlier-version export now includes a version review before downloading. The dedicated `npm run test:backup-dialogs-browser`, existing settings/browser suites and 75-module check passed. New captures live under `screenshots/backup-dialogs/`; unrelated generated baseline screenshots were restored. Backend test evidence and acceptance limits remain those recorded below.

## Current Backups/recovery and Advanced review — 2026-10-26

The [functional review](REVIEW_BACKUP_ADVANCED.md) records reproduced defects and fixes for import identity/deduplication, unchanged imports, remote divergence, local access during remote outages, resumable local recovery, confirmed erasure with an unreadable database, interrupted deletion, selected remote adoption and concurrent retry suppression. Added 18 Node regressions and Chromium journeys for malformed files, failed remote inspection and encrypted reimport without consuming history.

Validation: **75 Node tests passed**, **74 JavaScript modules checked**, `npm run test:settings-browser`, `npm run test:browser` (including virtual PRF) and `npm run test:sync-browser` passed. The two-profile Sync scenario emulates transport. The graph was refreshed after source/document changes; generated baseline screenshots were restored after the runs. `git diff --check` passed.

This does not establish authenticated Google transport, physical PRF hardware, every failure/interleaving or full distributed transition recovery. Legacy capacity deadlock, large aggregate archive migration and the proposed Drive/device protocol remain outside acceptance. See the review's limits and manual steps.

## Previous hierarchical Settings navigation — 2026-10-25

The [hierarchical navigation revision](SETTINGS_NAVIGATION.md) replaces Settings tabs with a popup category list/detail pages and a persistent sidebar in wide management tabs. Existing controls and authentication/data flows are retained. Checks passed: 57 Node tests, 73 checked modules, the expanded settings browser scenario, the general browser/virtual-PRF suite, and the two-profile emulated Sync suite. Navigation regressions cover keyboard activation, back/Escape, browser history, scroll/focus, legacy fragments, reload, tab transfer, responsive modes and light/dark layouts at 320–1200px. The cache status no longer collapses into one character per line. Current screenshots and reproducible manual checks are linked in the revision report. These are executed disposable scenarios; physical authenticator, authenticated transport and protocol acceptance remain separate.

## Previous four-area Settings revision — 2026-10-25

The [four-area revision](SETTINGS_FOUR_AREAS.md) reuses the extension's existing styling, removes the device overview/section combobox and supplies direct General/Security/Backups/Advanced tabs. Validation passed: 57 Node tests, 73 checked modules, the general browser/virtual-PRF suite and expanded settings journeys including light/dark popup/full-tab layouts, real backup/version downloads, local/archive recovery, reset/cache/entry/archive cleanup, master-password rotation and local erasure. These are disposable automated scenarios; underlying protocol and hardware acceptance limits remain.

## Previous Settings frontend refinement — 2026-10-25

The [frontend review and evidence](SETTINGS_FRONTEND_REVIEW.md) records the category-based settings navigation, accessible theme/range controls, save feedback, popup/tab layouts and focus corrections. Validation: 57 Node tests, 73 checked modules, the settings browser journeys and the general browser/virtual-PRF suite passed. Screenshots cover the revised light/dark management page and popup. This frontend increment does not close the underlying transport/protocol acceptance gates.

## Current settings/data increment — 2026-10-25

The [implementation evidence](SETTINGS_UX_IMPLEMENTATION.md) records 57 passing Node tests, 72 checked modules, the new management/backup/recovery browser journeys and the existing browser/virtual-PRF and emulated Sync suites. The [design](SETTINGS_UX_DESIGN.md) maps all 58 scenarios; design coverage is not runtime acceptance. Drive OAuth/protocol, recovery kit, physical hardware and independent review remain gates.

Run `npm run test:settings-browser` for the new flows and screenshots. Existing `test:browser` overwrites phase-1 screenshots; preserve preexisting fixtures when checking a dirty tree.

## Historical review evidence — 2026-10-24, documented 2026-10-25

Baseline: version 0.2.0, commit `e97f4c6558be23e50016a9b473441ce4c431490a`. No production edits were made in the review or the documentation update. [SD01–SD23](REVIEW_SETTINGS_SYNC_DATA.md) are still open. Passing the baseline suite is not acceptance of these findings.

| Check | Recorded result | Boundary |
|---|---|---|
| `npm test` | 38 passed, 0 failed | Node tests with real Web Crypto, simulated Chrome and fake IndexedDB; missing SD regressions remain. |
| `npm run check` | 65 modules passed | Syntax/import/cycle/version checks, not runtime behavior. |
| `npm run test:sync-browser` | Passed | Two Chromium profiles, emulated key transport; no Google authentication. |
| Additional restore UI scenario | Reproduced SD12 | Real Chromium: stored mode off, toggle/status still on after restore. |
| Isolated exploratory scenarios | Reproduced defects | Merge notes, multiple heads, off-mode Retry, preference race, capacity deadlock, archive size, wipe dependency and deadline; see review. |
| `git diff --check` | Passed | Whitespace only. |
| General browser suite / packaging | Not rerun in this review | Earlier results below remain historical. |

Exploratory scripts were executed directly and were not added to the repository. Their repeatable scenario specifications and acceptance requirements are in the current review. Add them as persistent regressions before closing findings. In particular, measured manifest size above 8192 bytes was demonstrated with simulated storage; rejection/recovery by Chrome's actual per-item quota remains to be tested.

## Historical implementation result — version 0.2.0

- `npm test`: 36 passed, 0 failed.
- `npm run check`: 65 JavaScript modules checked; valid syntax/imports, no import cycles, consistent version.
- `npm run test:browser`: passed with Chromium 141 and a virtual PRF authenticator, including origin/document isolation, save suggestions after navigation, clipboard ownership checks and PRF revocation.
- `npm run test:sync-browser`: passed with two isolated Chromium profiles and emulated transport.
- `npm run package`: generated `dist/SecurePass-0.2.0.zip` from runtime files only.
- `git diff --check`: passed.

## Run the existing checks

```sh
npm ci
npm run check
npm test
npx playwright install chromium
npm run test:browser
npm run test:sync-browser
npm run package
git diff --check
```

`npm run package` requires Python 3 only for ZIP creation. It includes an allowlist of extension runtime directories and security/license documentation; it excludes development dependencies, tests, profiles and credentials. The extension itself still runs unpacked without a build or dependency installation. Links from packaged `SECURITY.md` to `docs/` refer to the source checkout; the runtime ZIP excludes those developer documents.

## Automated coverage

- Exact secret/notes round trips, wrong master passwords and explicit initialization.
- Concurrent mutations, operation revocation during encryption, failed IndexedDB access and abort after request success.
- Restricted session restoration after worker-module restart and deadline enforcement independent of alarms.
- Master-key rotation, biometric revocation and legacy-format migration with original encrypted recovery snapshot.
- Backup decryption, wrong passwords, corruption/unsupported formats, KDF cost limits and duplicate import policy.
- Generator selected groups, exclusions, exact length, bounds, unsupported patterns and invalid numeric input.
- Message capabilities, management pages opened in tabs, exact origin matching and unbound documents.
- Verified ECDSA WebAuthn enrollment/authentication with synthetic signed assertions: missing PRF, owner mismatch, invalid challenge, replay, expiry and revocation.
- Immutable Sync publication failures, incomplete generations, offline sibling heads, mode transitions, pending local changes, retry, compaction and preservation of conflicting entries.
- HIBP padded hash-prefix requests, exact password hashing, padding count zero and optional-cache storage failure.

The Chromium scenario exercises startup, popup rendering, origin-bound autofill, no automatic submit, master input isolated from website keyboard listeners, stale-document rejection, trusted save suggestions, repeated offscreen clipboard copying, conditional cleanup, encrypted backup operations and native WebAuthn with a virtual PRF authenticator.

The two-profile Chromium scenario copies immutable Sync keys between separate browser profiles as an emulated transport. It tests first-device download, independent offline writes, explicit conflict blocking, merge, re-download and compaction through the real extension APIs. It does not authenticate to Google's Sync servers.

Screenshots from the fictional browser fixture are in [screenshots](screenshots/). They never reveal a real secret. `npm run test:browser` rewrites the tracked screenshot fixtures; do not overwrite preexisting screenshot work accidentally.

## Missing acceptance for settings, Sync and Data Management

The existing coverage list above describes exercised scenarios, not exhaustive correctness. The current [review](REVIEW_SETTINGS_SYNC_DATA.md) specifies the missing regression for each SD identifier; the [complete plan](SYNC_DATA_PLAN.md) maps all identifiers to work phases and defines SC01–SC58 as required acceptance scenarios. These are specifications, not executed tests. The plan includes wrong/different master passwords, fresh profiles, existing independent vaults, administrative key conflicts, recovery kits and device revocation.

Required additions include boundary merge validation; three-head resolution; off-mode publication denial; exact quotas and history-full recovery; preference/transition races; restart at each persistence boundary; partial/corrupt transport isolation; legacy inventory; complete recovery export/import round trips; import into an empty profile; conflict previews; stable snapshot selection; corrupt-device erasure; preference rollback; immediate deadline updates; and UI refresh/cancellation across contexts.

Use simulated fault injection for deterministic interleavings and real browser checks for quota/UI/service-worker behavior. Authenticate real disposable Google profiles only for the transport acceptance stage. Hardware acceptance remains separate. Do not mark an SD closed solely because `npm test` or the emulated transport suite passes.

## Hardware/platform checks before distribution

These checks cannot be substituted by the virtual authenticator or emulated transport:

1. On each supported OS/authenticator combination: register, cancel, fail user verification, unlock, restart Chrome, rotate the master password, revoke and re-register. Confirm unsupported PRF returns a useful error and stores no fallback secret. Keep disposable credentials and a known master password.
2. On two Google-signed-in Chrome profiles: enable Sync, receive a new vault, disconnect both devices, edit independently, reconnect and explicitly merge. Verify quotas, delayed chunk delivery and remote recovery exports.
3. Copy with 30/60/120-second cleanup and with cleanup disabled. Copy unrelated user text before the timeout and verify it remains. Check sleep/wake and browser shutdown. Cleanup is best effort; do not promise precise timing.
4. Load the ZIP contents as an unpacked release package, close DevTools and verify timeout, worker suspension and browser restart. No unlock state should survive extension reload/browser restart.
5. Use keyboard and a screen reader through dialogs/settings. Check 400px popup layout, light/dark/system theme, zoom, website SPA rerenders, registration and change-password forms. Iframes and website shadow-root fields are not currently supported.
6. Keep an encrypted backup before upgrading an old installation. Verify migration, export/import into a fresh profile, restoring a historical snapshot and explicit local device erasure.

Passing automated checks means the implementation's tested boundaries and regressions work; it does not constitute an independent security certification or physical-device compatibility claim.

## Continuação — ancestral comum autenticado, 08/11/2026

Execução desta sessão: `npm test` **237/237 aprovados**, `npm run check`
**134 módulos aprovados** e `npm run test:three-way-browser` aprovado em Chromium.
Os dez testes novos em `authenticatedMerge.test.js` cobrem ancestral mais próximo,
fast-forward/mesma revisão, eliminação versus edição, história incompleta e heads
ausentes, raízes desconexas, ciclos, equivocações, bases múltiplas, repetição e
ordem de downloads, adulteração/identidade/autoridade/chave inválidas, mudança de
inputs durante verificação, bloqueio, limites UTF-8 e ausência de IDs/datas no
plaintext. O cenário Chromium verifica assinatura → ancestral → decifragem →
preview → decisão explícita, recusa adulteração/história incompleta e invalida o
preview ao bloquear. O cenário existente de cópias UTF-8 continua aprovado.

O adaptador é interno, limitado à mesma autorização e época, sem efeitos de
storage/Drive. O chamador tem de fixar a autorização atual, vínculo e heads na
guarda de contexto. Não fecha SC22–SC25/SC34–SC35 completos, nem valida transporte
Google, tombstones persistidos, UI, lifecycle, rebase ou aceitação de release.

Regressões adicionais repetidas e aprovadas nesta execução:
`test:browser` (incluindo PRF virtual), `test:settings-browser`,
`test:signed-protocol-browser`, `test:drive-commit-browser` e `test:sync-browser`
(dois perfis com transporte emulado). `npm run package` gerou o ZIP runtime.
Os screenshots regenerados foram descartados porque este bloco não altera a UI;
`git diff --check` aprovado. Não houve conta Google ou autenticador físico.


## Continuação — recolha de história Drive, 08/11/2026

Segundo bloco, sobre `7d47420`: `npm test` **244/244 aprovados**, check de
**137 módulos**, `test:three-way-browser` ampliado e `npm run package` aprovados.
Sete regressões em `driveMerge.test.js` cobrem procura recursiva, cópias assinadas
repetidas, ramo local não publicado, antecessores ausentes, metadados falsos,
equivocação, paginação real do leitor com fornecedor emulado, erros 404,
alteração de inventário, ordenação, limites, captura de inputs, sessão e cancelamento.
A suite dirigida foi repetida e aprovada após ampliar as verificações de abort
durante download, bloqueio na reenumeração, metadados inválidos e vínculo errado.
O Chromium executa listagem → três downloads → verificação/ancestral/decifragem →
reenumeração → decisão do merge, com WebCrypto e transporte injetado.

O helper partilhado `tests/helpers/signedHistory.js` fornece apenas cofres/chaves
fictícios para as duas suites. Este bloco não alterou UI nem os fluxos de produção;
as suites gerais repetidas no primeiro bloco mantêm essa evidência. A recolha é
interna e de leitura; não aplica resultados, não estabelece frescura contra
rollback do fornecedor e não fecha lifecycle/tombstones/rebase/release. Critérios
em [AUTHENTICATED_DRIVE_HISTORY.md](issues/AUTHENTICATED_DRIVE_HISTORY.md).


## Persistent encrypted tombstones — 2026-11-08

`npm test`: **251/251 passed**; `npm run check`: **139 modules passed**.
Seven new tombstone regressions cover delete/clear across unlock and later edits,
recreation refusal without record/checkpoint effects, explicit restore provenance,
repeated deletion, live/history rekey, old payload read/write migration, previous
client refusal, schema/collision/UTF-8 limits, stale resurrection against an empty
base, and mutation rollback at the 20,000-item history limit.

Chromium `test:three-way-browser`, `test:drive-commit-browser` and
`test:checkpoints-browser` passed. The Drive commit scenario was extended to
verify/decrypt the signed deletion packet and assert its persistent tombstone;
it is rerun after that assertion. Existing checkpoint UI recovery and rekey remain
functional. All data is disposable. No Google/hardware/release acceptance.
The payload changes neither AES-GCM nor its AAD; nonce budget and distributed
lifecycle remain subject to independent review. [Contract](VAULT_PAYLOAD.md).

Also rerun and passed in this tombstone block: general browser/virtual PRF,
Settings browser, two-profile emulated Sync and runtime packaging. Regenerated
screenshots were discarded because this block has no UI changes.


## Authenticated merge persistence — 2026-11-08

`npm test`: **257/257 passed**; `npm run check`: **142 modules passed**.
Six service regressions cover signed atomic commit with persistent deletion/copy
metadata, selected parents/unselected-branch preservation, unlock round-trip,
replay/forged reviews, missing decisions, stale revision/binding/authorization/lock,
binding and authorization changes during encryption, transaction rollback/retry,
combined history capacity, observed restores, omitted tombstones and copy-ID
collision against an already-deleted identity. Existing tombstone regression now
asserts explicit conflict resolution and persisted restore provenance.

New `npm run test:merge-commit-browser` passed in real Chromium WebCrypto and
IndexedDB: signed history → preview → keep-both → forced atomic abort → retry →
verified signed packet with tombstone/copy provenance, exact notes, selected
parents, checkpoint and replay rejection. Existing `test:three-way-browser` and
`test:drive-commit-browser` passed; packaging passed. No cloud write or public
route is activated. The prior block's general/settings/PRF/Sync/checkpoint UI
results retain their own evidence; this block does not rerun those UI suites.


## Protected Drive review UI and routes — 2026-11-08

`npm test`: **266/266 passed**; `npm run check`: **148 modules passed**.
Eight review-service regressions cover owned metadata-only responses and one-shot
commit, cancellation during I/O, unpublished local heads, cancellation during
encryption checked at commit, quarantine of invalid/cyclic copies, bounded review
count/expiry/clock rollback, lock/account/replacement invalidation and forbidden
content/auth/selector routes. The cancellation regression proves ordinary vault
operations remain responsive while network preparation is pending. One additional
Google regression prevents a cancelled noninteractive token result from starting
late account/file reads.

`test:drive-review-browser` passed actual UI and background routes with an
internally enrolled fixture and emulated provider: cancel during fetch, owner
isolation across documents, required decisions, keyboard Tab, light/dark at
320×560 popup and 1200×900 tab, no horizontal overflow, 18 conflicts with eight
rows/page, search/page choice persistence, explicit matching-unresolved bulk,
signed atomic save, unpublished subsequent local heads and lock privacy. It also
asserts provider GETs only and no persisted OAuth token. Its fixture is statically
imported only into a disposable configured copy; no test hook ships in the ZIP.

`test:settings-browser`, `test:merge-commit-browser` and packaging passed.
Nine new screenshots in `screenshots/drive-review/` cover top/action scroll states
and the many-conflict journey. The Impeccable fresh visual reviewer returned
`ship` with no material fixes for this scoped extension; this is UI evidence,
not independent protocol/security acceptance. Existing unrelated global detector
findings remain unchanged. [Design record](DRIVE_REVIEW_DESIGN.md).

Public device enrollment, first/second-device adoption, administrative lifecycle,
cross-authorization/epoch history/rebase, distributed retention, migration and
production delivery remain open. Real Google, physical PRF and independent
security review still require external evidence. New UI availability does not
create a public way to activate writing.


## Bounded legacy recovery archives — 2026-11-08

`npm test`: **275/275 passed**; `npm run check`: **151 modules passed**.
Eight reader regressions cover stable selection independent of public metadata
ordering, >16-MiB files, 64-KiB inventory windows, UTF-8/BOM/escape boundaries,
changed/unreadable files, malformed JSON versus invalid encrypted envelopes,
exact 256-MiB acceptance and excessive size/count/record/depth rejection, ordinary
backup limits and AbortSignal cancellation. A legacy recovery regression also
rejects malformed optional identity before any recovery marker is persisted and
rejects invalid reprotected checkpoint identity.

`npm run test:recovery-archive-browser` passed actual popup/background routes in
disposable Chromium: a real encrypted archive above 16 MiB, an on-disk file of
exactly 256 MiB, 32 offered versions and explicit selection of the last version.
Instrumentation forbids whole-file reads and asserts inventory slices at most
64 KiB. Malformed trailing JSON, cancellation and a wrong historical password
preserve the destination revision. A successful local restore disables legacy
Sync and keeps the destination master password; the source password cannot
subsequently unlock it. The 256-MiB fixture pads valid encrypted history with JSON
whitespace; it verifies the byte limit and bounded scanning, not maximum content
count or process heap profiling. Node tests independently exercise 100 records.

The Settings suite passed earlier in this increment. The general/autofill/virtual
PRF browser suite and runtime packaging passed after the final recovery changes.
No screenshots/layout changes are introduced by this block. Batch export,
full capacity/retention acceptance, Drive migration, real Google/physical hardware
and independent protocol review remain open. [Reader contract](RECOVERY_ARCHIVES.md).


## Guided recovery export batches — 2026-11-08

`npm test`: **280/280 passed**; `npm run check`: **155 modules passed**.
Five regressions cover source-scoped metadata-only inventories, independent
single-file decryption, same-ID replacement/removal after preview, invalid and
oversized outputs, duplicate IDs/count limits and management-only routes.

`npm run test:recovery-export-browser` passed real Chromium routes and three
actual browser download events. Each saved file was read from the browser's
download path, reimported through the bounded archive reader and independently
decrypted. An archived copy sharing a local logical ID remains separately
exportable. Initial/mid-batch cancellation, digest failure before requesting a
download and a lock while export preparation is pending are covered. The lock
scenario waits for the delayed background callback before asserting no late
download. Invalid-envelope diagnostics use an export-specific accessible list
name. Keyboard, focus return, no horizontal overflow and active Cancel colors
are checked at 320×560 and 1100×850 in light/dark. Five captures are under
`screenshots/recovery-export/`; theme transitions are disabled for stable captures.

The UI deliberately requests a separate download for every confirmed file,
showing the number requested and allowing stop/retry. It cannot attest that the
user kept a file on disk; browser fixture downloads establish the tested path,
not completion for every future request. Only one selected file is returned to
the popup at a time. History remains bounded to 100 entries for a batch; this is
not a heap-profile guarantee for arbitrary corrupt storage. The old aggregate
export handler remains a compatibility surface, separate from the new bounded
per-file UI. Full SD07/SD18/SD19 reconciliation remains open.

`npm run test:settings-browser` and packaging passed. SC40 is recorded complete
within these explicit reader/batch limits. Real Google, physical PRF, independent
security review and the other open SC/AF cases remain unaccepted.


## Cancel delayed backup previews on lock — 2026-11-08

`npm test`: **280/280 passed**; `npm run check`: **156 modules passed**.
`npm run test:backup-lock-browser` first reproduced the bug on the original code:
a real authenticated preview response delivered after lock opened `Confirm import`.

The regression now passes after adding explicit cancel-on-lock to the preview
operation. It holds the actual background callback, waits for the real UI lock
event, and verifies immediate dialog closure, empty password fields, no session
preview and an unchanged destination revision. It unlocks and opens another
backup-password dialog before delivering the old response. That old response must
not open confirmation, clear the new input or disable its action. The new review
and import then succeed with the original destination entries preserved.

Cancellation removes owned form-value references and aria-busy state. The default
handling for a deliberate post-commit mutation lock remains intact; Settings
including master rotation, checkpoints, backup dialogs, recovery UI and guided export passed again. Packaging
passed. The Node total is unchanged because the new persistent regression runs
in actual Chromium. No layout/theme changes or replacement screenshots are part
of this security correction. Full SC44 and release acceptance remain open; this
is evidence for the reproduced preview race only.


## Durable device administration — 2026-11-09

`npm test`: **288/288 passed**; `npm run check`: **160 modules passed**.
Eight new regressions cover root/protected-key persistence without plaintext,
exact operation replay, master proof independently of content sessions, competing
reviewed heads, identity replacement rejection, self/last-device revocation,
outbox retention, runtime content suspension before administrative delivery,
atomic abort/retry and lock during signing. Invalid requests/keys preserve state.

`npm run test:administration-browser` passed actual Chromium WebCrypto/IndexedDB
bootstrap/enrollment, transaction abort/retry, exact signed replay after page
reload, wrong-master isolation, self-revocation and retained content outbox.
Its harness calls internal modules in an extension page; this is not public
management-route or authenticated Google transport acceptance. Packaging passed.

No cipher-format change, public enrollment, administrative remote delivery,
rotation/recovery/rebase or production activation is claimed. This block changes
no visible UI, so previous UI screenshots/suite results retain their dated scope.
[Contract](DEVICE_ADMINISTRATION.md), [checklist](IMPLEMENTATION_CHECKLIST.md).


## Verified administrative delivery — 2026-11-09

`npm test`: **295/295 passed**; `npm run check`: **165 modules passed**.
Six protocol/delivery regressions verify independent-root/checkpoint semantics,
root-only freshness unproven, private-key master proof, canonical JSON/context,
namespace isolation, byte-for-byte read-back, lost-response reuse, self-revocation
with suspended retained content, disable after accepted upload, wrong-account
isolation, explicit master-authenticated generation retry and authority-before-
content ordering with rebase-required diagnosis. One new Google regression blocks
a late account GET after the owner pauses during token acquisition.

`test:administration-delivery-browser` passed real Chromium WebCrypto/IndexedDB
with emulated provider delivery: accepted upload/lost response, reload, exact reuse
without another POST, sequential bootstrap/enrollment/revocation and retained
content while its writer is disabled. `test:administration-browser`,
`test:drive-review-browser` and `test:drive-commit-browser` passed again; packaging
passed. These are internal service/provider fixtures, not real Google acceptance.
Existing screenshot files regenerated by UI verification were restored; no layout
or shipped image changes form part of this block.

Administrative key-envelope public context validation is not a substitute for
master decryption and key-pair proof; the dedicated unlock helper enforces both.
No new management routes, incoming administration application, global rotation,
recovery kit, cross-authority/epoch rebase, retention or migration are claimed.
The independent-review predicate remains false; SC/AF and release remain open.
[Delivery contract](ADMINISTRATIVE_DELIVERY.md).


## Opt-in vault-v3 / protocol-v2 foundations — 2026-11-09

Final `npm test`: **318/318 passed**; `npm run check`: **174 modules passed**.
Twenty-three new tests cover v3 read/write/HKDF domains, exact Unicode, nonce-salt
and AAD tampering, schema/ancestry/base64, checkpoint/merge reprotection, strict
constructor inputs and an independent Node crypto HKDF/GCM reference vector;
writer v2 key protection/backward compatibility and role isolation; graph roots,
checkpoints/forks/joint resolution, master-protection constraints and registered
recovery signer policy; opaque capabilities, valid-writer master-wrapper
substitution and revoked-writer historical substitution under an anchored ID.

`test:protocol-v2-browser` passed native Chromium data/role/signature operations,
protected nonextractable writer keys, parent/master substitution rejection,
concurrent/joint administration, separate recovery signer and Node/Chromium digest
comparison. This harness imports internal modules in a disposable extension page;
it does not migrate a stored vault or establish a public recovery-kit journey.

An initial Settings run, concurrent with the Node suite, timed out awaiting full
checkpoint restoration. No product cause was established. Two subsequent serial
Settings runs passed, including the full restore. The fixture now records bounded
message-type/timing-only failure diagnostics, with no request payloads/passwords;
the wait timeout was not increased. This does not close broad SC51 acceptance.

The final sequential run passed Node, protocol-v2, general/autofill/virtual PRF,
Settings, checkpoint review, backup-lock and administrative-delivery Chromium
suites, syntax/import/version checks and runtime packaging. Generated existing
screenshots were restored. No layout/shipped image change belongs to this block.
Global rotation/recovery transactions, public onboarding, incoming administration,
protocol-v2 application/rebase, retention/migration, real Google/hardware and
independent review remain open; the production predicate stays false.
[Foundation contract](PROTOCOL_V2_FOUNDATIONS.md).


## Recovery-key and historical-root candidates — 2026-11-09

Final `npm test`: **331/331 passed**; `npm run check`: **179 modules passed**.
Thirteen new regressions exercise authenticated recovery opening, separate key
roles/pair proofs, wrong and checksum-valid-wrong codes, material substitution,
fork/clear rejection, malformed decrypted historical keys, input snapshots and
an independent Node HKDF/GCM reference. `test:protocol-v2-browser` additionally
passed native RSA/P-256/secret-envelope opening, public new-root rewrapping with
an unchanged printed code, authenticated historical-root opening and decryption
of the original record. Packaging and whitespace checks passed.

These are internal cryptographic candidates. No activation draft, public route,
restart-safe transaction, global rotation/recovery controller, Google transport,
hardware or independent review is accepted by these tests. Old copies remain
decryptable by parties holding the corresponding old code/material. See
[the material contract](RECOVERY_KEY_MATERIAL.md).


## Local protocol-v2 transactions — 2026-11-09

Final `npm test`: **343/343 passed**; `npm run check`: **184 modules passed**.
Twelve new regressions exercise explicit v3 bootstrap/master proof, exact replay,
original signed-history preservation after a modeled queue acknowledgement,
cross-authority anchors, administrative/ordinary mutation rollback, competing
heads, self-revocation, damaged parents and capacity/substitution refusal.
`test:administration-v2-browser` passed real WebCrypto/IndexedDB bootstrap
abort/retry, original signatures, normal mutations, verified recursive ancestry
across authorities, page reload, exact replay and mutation rollback. Its queue
acknowledgement is a modeled local store event, not provider evidence.

`test:administration-browser`, `test:administration-delivery-browser` (emulated
provider) and `test:protocol-v2-browser` passed. The final sequential validation
also passed the full Node suite, general/virtual-PRF browser, Settings, syntax/
import/version check and packaging; whitespace check passed. Original signed
history is bounded to 128 packets/64 MiB and refuses exhaustion without pruning.
Administrative-v2 wire/delivery, public lifecycle, global rotation/recovery,
rebase, retention/migration and external acceptance remain open. See
[transaction boundaries](PROTOCOL_V2_TRANSACTIONS.md).


## Administrative-v2 wire and verified delivery — 2026-11-09

Final `npm test`: **354/354 passed**; `npm run check`: **188 modules passed**.
Eleven new regressions cover independent root/checkpoint verification, master-
wrapper/schema/canonical rejection, root clearing on failed admin-key proof,
input snapshots, lost-reply reuse, concurrent authority change during accepted
upload, ordered v2 authority/content delivery, reversed storage/DAG ancestry,
joint two-parent resolution, complete kit/history serialization and refusal of
an older prototype journal lacking protected material. A Node SHA-256 reference
confirms protection-digest compatibility.

The final sequential run passed the full Node suite, v2 and v1 administrative-
delivery Chromium suites (emulated provider), local-v2 transaction Chromium,
protocol-v2/kit Chromium, prior signed-protocol Chromium, syntax/import/version
check and packaging. Whitespace check passed. The new browser journey exercises
accepted upload/lost reply, reload/read-back/reuse without another POST, three
ordered administrative states, self-revocation with retained content and actual
master/root/admin-private-key opening from a received packet.

Root-only freshness remains unproven. Earlier prototype rows without material
remain preserved and blocked for explicit migration. Incoming discovery/adoption,
public onboarding, kit activation, global rotation/recovery, rebase, retention/
migration, real Google/hardware and independent review remain open. Production
writes stay blocked. [Wire and limits](ADMINISTRATIVE_V2_DELIVERY.md).


## Internal recovery-kit activation controller — 2026-11-09

Recorded at the end of the block (see [RETOMA.md](RETOMA.md)): `npm test`
**364/364 passed**, `npm run check` 193 modules, recovery-activation Chromium in
the extension worker with a real browser restart, v2 transaction/delivery
Chromium, general/virtual-PRF browser, Settings, packaging and whitespace.
Ten new regressions cover document/source/session-bound drafts, actual-code
temporary proof, explicit save acknowledgement, atomic activation, stable replay
after abort/restart, lock cancellation and master-authenticated clearing.

Re-run on 2026-12-16 before committing: `npm test` 364/364, `npm run check`
194 modules (one new test helper) and `npm run test:recovery-activation-browser`
passed. The other browser suites were not repeated that day.

The printed code is never stored. No public route/UI invokes the controller;
production Drive writes stay blocked and no migration ran. Global rotation/
recovery, public onboarding, Google/hardware acceptance and independent review
remain open. [Activation boundaries](RECOVERY_KIT_ACTIVATION.md).


## Received authority discovery and adoption — 2026-12-16

`npm test` **373/373 passed**; `npm run check` **198 modules passed**. Nine new
regressions cover adoption followed by normal editing, retained queue/history,
forks, received self-revocation, missing/altered/changing remote files, wrong
password, expiry, changed authority, lock rollback/retry, undelivered local state,
independent root requirements and refusal of a validly signed rotation.

`test:authority-adoption-browser` passed with two isolated Chromium profiles,
real WebCrypto/IndexedDB and an emulated provider: adoption, editing, page reload
and a preserved fork. The second profile starts from a copy of the first one's
storage, so this is not new-device onboarding. Administration v1/v2, both
delivery suites, recovery activation, protocol-v2, general/virtual-PRF and
Settings browser suites, plus packaging, also passed. No real Google, hardware or
independent review acceptance. [Contract and limits](AUTHORITY_ADOPTION.md).


## Global rotation and recovery — 2026-12-16

`npm test` **382/382 passed**; `npm run check` **203 modules passed**. Nine new
regressions cover local reprotection and reopening, replay, checkpoints, a second
device with unsent edits, removed devices, review requirements, wrong/weak
passwords, damaged checkpoints, lock rollback, kit recovery/consumption, kit reuse
after rotation and paused edits. The two-profile Chromium scenario also adopts a
real rotation with only the new password. The provider is emulated.
[Contract and limits](GLOBAL_ROTATION.md).


## Drive lifecycle and management interface — 2026-12-16

`npm test` **410/410 passed**; `npm run check` **219 modules passed**. New Node coverage: content merge (7),
setup/join/recovery/forks/retention/leaving an account/crowded queue/long absence (14), controller gate,
ownership and pacing (3), unknown vault format (3) and a route test for every `DRIVE_` message. The Chromium
scenario `test:drive-vault-browser` (two profiles, local emulated Drive, gate opened only in a disposable copy)
covers setup, kit, joining, adoption, merge, offline error, password change, locked recovery, device removal,
pause/resume, leaving for another account, ownership, 320/1200 px light and dark, and a ciphertext-only provider.
Scenario-by-scenario evidence is in [SCENARIO_COVERAGE.md](SCENARIO_COVERAGE.md). Not established: real Google
authorization and quotas, physical authenticators, real sites, screen readers, independent protocol review.
The design detector still reports one 3.9:1 text colour that was not located; contrast of soft text and
placeholders was raised to 4.5:1.


## Real Google connection — 2026-12-17

Reported by the maintainer in a disposable Chrome profile with the Google-configured copy (extension ID
`mhppemdaompjbcooeomnaoailgcpbjjg`, OAuth in Testing, scope `drive.appdata` only): the account authorized after the
"Google hasn't verified this app" notice, the panel showed the connected account, and **Check app folder** returned
"0 app files found ... No vault data was changed or uploaded". Connection and read-only inspection are therefore
established against real Google. Writing, joining, recovery, quotas and revocation are still only emulated.
