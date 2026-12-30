# Roadmap

Where the Drive sync protocol stands and what remains before it can be enabled.

## Current state

- Implemented and tested in emulation: global key rotation and recovery, protocol v2 convergence, migration, vault creation and joining, recovery kits, forks, retention and the management UI. See [DRIVE_LIFECYCLE.md](DRIVE_LIFECYCLE.md), [GLOBAL_ROTATION.md](GLOBAL_ROTATION.md) and [VALIDATION.md](VALIDATION.md). Protocol details are in [protocol/](protocol/README.md).
- `reviewedForProduction` in `src/sync/driveRuntime.js` is `false`, so none of this is reachable by users.

## Before enabling

1. Real Google authorization and tests with disposable accounts (quotas, 401/403/429).
2. Independent protocol review. Only then open the write path.
3. Hardware authenticators (PRF), real sites and SSO, screen reader and keyboard testing.
4. Test scenarios that are still missing, listed in [VALIDATION.md](VALIDATION.md#what-is-not-validated-yet): a tampered vault on the join path, a failure injected into every rotation phase, a worker restart at every boundary, real Google quotas and error codes, all limits exercised together, interrupted migration with a late publish from an old device, and a lost Google session or full disk.
