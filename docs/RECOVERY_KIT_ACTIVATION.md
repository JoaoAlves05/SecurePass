# Recovery kit activation controller

Implemented 2026-11-09 for an explicitly enrolled local vault-v3. This is an
internal background controller; no public management route or UI invokes it yet.
[Issue](issues/RECOVERY_KIT_ACTIVATION.md).

## Candidate, test and activation

`sync/recoveryActivation.js` requires fresh master proof to prepare a candidate.
It creates an independent recovery kit and signed administrative successor with
an authenticated content anchor/descendant, but performs no durable mutation.
The caller receives the printable code once. The draft map retains encrypted
material and public capabilities, never the code, master, plaintext private keys
or content root. The controller performs no clipboard/file/network operation.

At most eight volatile drafts exist, one per management-document owner. The
trusted router must derive that owner from the authenticated extension sender;
it must not accept a page-supplied identity. Drafts expire after two minutes,
reject clock rollback and bind the original vault revision, verified head/root,
session generation/deadline, account binding, writer and protected material.
Cancel/document close, lock and worker loss discard them. Late cryptographic
results cannot recreate a cancelled draft or mark it tested.

The caller must submit the actual saved code for a temporary recovery test. That
test opens the protected private key pairs/root, validates the candidate record
and compares the recovered root to the current authenticated root. Wrong code
does not mark the draft tested. Activation separately requires explicit save
acknowledgement and the successful test of that exact draft.

Activation rechecks the live source and atomically commits authority, protected
material, signed intent, content/checkpoint, original signed cache and enabled
outbox. It preserves delivery receipts advanced since preparation instead of
overwriting the journal. Transaction abort retains the tested candidate for an
exact retry while its context remains valid. Stable operation IDs report an
already committed result after an uncertain reply/restart without regenerating
the kit or returning its code. Local activation still reports pending publication;
it does not promise that other devices have received the change.

## Clearing and lock cleanup

Fresh master proof and a reviewed head are required to clear the current kit.
The signed administrative transition removes its current authority/material,
with the same transactional content/history/outbox guarantees. Historical
encrypted operation snapshots remain preserved. Someone holding an old kit and
old encrypted material can still open those old copies; clearing is not secure
erasure or a substitute for compromise-driven epoch/authority rotation.

`vault/session.js` adds independent lock subscribers while preserving the existing
observer API. All callbacks run synchronously even when one fails, and durable
session revocation completes before propagating an observer error. The activation
controller subscribes to immediate draft cleanup. The shared independent-master
proof now lives in `administrationContext.js`; biometric/content access alone
does not issue a kit activation capability.

## Evidence and remaining product work

Ten Node regressions cover actual-code/save gates, owner/source/account binding,
ordinary-edit preservation, expiry/rollback/cancel/worker loss, late RSA results,
lock during proof, atomic abort/exact retry, receipt preservation, master clearing,
bounded drafts and cleanup despite an observer failure. Chromium exercises the
controller in the actual extension worker using a static fixture imported only
by a disposable copy. It verifies candidate isolation, proof/save gates, actual
browser/worker restart and idempotent replay, opening the persisted kit, lock
cancellation and master-authenticated clearing. The fixture is excluded from
the runtime ZIP and never added to the production worker.

Public routes/UI, downloadable/printable presentation and document-close wiring
remain unimplemented. The UI must clear its displayed code on lock/cancel and
must distinguish an unactivated replacement from the currently active kit.
Global master rotation/recovery, incoming discovery/adoption, rebase, retention,
migration, Google/hardware and independent review remain open. Production Drive
writes remain blocked.
