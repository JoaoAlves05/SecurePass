# Scenario coverage

Evidence for the scenario matrix in [IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md), as of the
Drive management interface. **"Automated" means Node tests or Chromium scenarios against emulated
transports.** It does not establish real Google authorization, quotas, physical authenticators, real sites,
screen readers or independent protocol review. The Drive write gate stays closed.

## Automated evidence

| Scenario | Evidence |
|---|---|
| SC03 | driveSetup: new profile connects with the vault password and both devices converge; driveVault-browser second profile |
| SC04 | settingsData SC04/05; driveSetup failed installation; driveManagement pacing (5 wrong passwords, 30 s); driveVault-browser wrong password |
| SC06 | googleConnection different-account token rejected; driveSetup resume refuses another account; createRemote refuses a vault already in the account |
| SC07 | googleConnection incomplete discovery; driveTransport bounded discovery; settingsData SC07/30; driveVault-browser offline notice |
| SC09 | driveSetup a second vault needs an explicit choice |
| SC10 | driveSetup connecting a profile that has another vault combines it and keeps a recoverable copy (both passwords) |
| SC12 | driveSetup failed installation leaves the profile as it was; interrupted setup continues |
| SC14 | globalRotation another device adopts with only the new password; driveVault-browser offline device asked for the new password |
| SC15 | contentMerge2 offline edits before a received rotation merge afterwards; globalRotation keeps its own unsent edit |
| SC16 | driveSetup two and three concurrent changes; authorityAdoption fork; authorizationGraph competing heads |
| SC19 | recoveryKit wrong/aliased/transplanted codes; driveSetup kit recovers on a new profile; driveVault-browser wrong code |
| SC22 | threeWayMerge independent edits; contentMerge2 two devices converge |
| SC23 | threeWayMerge three writers converge, keep-both deterministic |
| SC24 | threeWayMerge delete versus edit needs a decision; tombstones stale entry cannot resurrect |
| SC25 | driveSetup device away until its common version was removed still merges with explicit choices (30-day retention in tests, not 90) |
| SC26 | contentMerge2 removed writer cannot add content; driveSetup kit removes lost devices; driveVault-browser device removal keeps its local copy |
| SC27 | authorityAdoption profile without authority needs an independent root; join requires the security-code confirmation |
| SC28 | drivePublication lost create response; driveResumable lost completion response |
| SC30 | contentMerge2 damaged files never hide valid versions; driveReview bad signatures quarantine; remoteRetention removes only exact digests |
| SC32 | drivePublication off-mode; driveResumable switching off between chunks; settingsData SC32 |
| SC33 | googleConnection disconnect suspends the queue; administrationDelivery disable during accepted upload |
| SC34 | threeWayMerge every delivery order; authenticatedMerge duplicate/order independence |
| SC36 | settingsData SC36/37 |
| SC37 | settingsData SC36/37; generator rejects tampering/unsupported formats; recoveryArchive malformed JSON and limits |
| SC38 | settingsData SC38 |
| SC39 | settingsData SC39; checkpoints previews reject destination changes |
| SC41 | settingsData SC41; backupAdvanced force erase |
| SC43 | vault.test compaction keeps heads; driveSetup retention removes only this device's replaced versions |
| SC45 | settingsData SC45; checkpoints keep-alive does not renew; vault.test deadline without alarm |
| SC47 | signedProtocol, authorizationGraph, revisionProtocol2, contentMerge2 removed writer |
| SC48 | settingsData SC48/49 |
| SC49 | settingsData SC48/49; test:settings-browser |
| SC55 | unknownFormat: a vault saved by a newer version is kept byte for byte and reported; tombstones old clients refuse the new kind |
| SC56 | security SC56 and every DRIVE_ route management-only; googleConnection tokens never persisted; driveVault-browser provider holds no secret |
| SC58 | authorizationStore trusted root cannot be replaced; authorityAdoption untrusted roots; security code confirmation |

## Still open

| Scenario | Why |
|---|---|
| SC05 | Tampering is rejected in merge paths, but the join path has no dedicated tampered-vault test. |
| SC08 | Creation is explicit, but the empty-account message has no test. |
| SC11 | No test with two vaults that share one password. |
| SC13 | Explicit version choice is enforced, but several vaults/heads in the catalogue have no dedicated test. |
| SC17 | Not every rotation phase has an injected failure. |
| SC18 | Needs a physical authenticator. |
| SC20 | No test that a new independent vault is only created by choice. |
| SC21 | Procedure is user-facing text; no scenario test. |
| SC29 | Worker restart at every boundary is not exercised. |
| SC31 | Real Google quota, 401/403/404/429 and revocation are not established. |
| SC35 | Limits are tested per module, not as one matrix. |
| SC42 | Remote deletion is not implemented. |
| SC44 | Other password/merge/export/biometric paths remain separate. |
| SC46 | Needs physical authenticators. |
| SC50 | Counters and toggles after restore/clear/import are not asserted individually. |
| SC51 | Needs real screen-reader and keyboard review. |
| SC52 | Clipboard behaviour during lock/wipe is not covered. |
| SC53 | Legacy and v2 coexist only partly. |
| SC54 | A late publish by an old device after migration is not tested. |
| SC57 | Lost Google session, remotely deleted data and full disk are not covered. |

SC01-SC02 and the AF rows (autofill) are unchanged by this work: their evidence stays in
[VALIDATION.md](VALIDATION.md) and they still need physical authenticators, real sites and a screen-reader review.
SD16 is closed by automatic fast-forward updates (see DRIVE_LIFECYCLE.md). SD04, SD07, SD09, SD10, SD17, SD18, SD19, SD20 and SD21 remain open: they are partly covered but their own notes
list unfinished parts (garbage collection of orphans, aggregate export, legacy visibility, dialog overlap).
