# Recovery kit activation controller

Encrypted recovery candidates and v2 delivery exist, but no controller currently
requires an owner-bound temporary recovery test and save acknowledgement before
activation. Add a volatile two-minute draft bound to the management document,
vault revision, verified head, session generation/deadline and account binding.
Limit drafts; clear them on lock, cancel, expiry and worker loss; reject late
crypto results. Never persist the printed code, master or plaintext private keys.

Prepare a signed candidate without mutating storage. Test its code by opening
the actual protected root/private key pairs and validating the candidate record.
Activation requires that successful test plus explicit save acknowledgement,
then commits authority/material/content/cache/outbox atomically. Stable operation
IDs handle uncertain replies. Preserve newer delivery receipts during a draft.
Clearing a kit requires fresh master proof and keeps prior encrypted history.

This is an internal controller block. Public UI/routes, actual global recovery/
rotation, independent review and production activation remain separate work.
