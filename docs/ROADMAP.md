# Roadmap

Where the Drive sync protocol stands and what remains before it can be enabled.

## Current state

- Implemented and tested in emulation: global key rotation and recovery, protocol v2 convergence, migration, vault creation and joining, recovery kits, forks, retention and the management UI. See [DRIVE_LIFECYCLE.md](DRIVE_LIFECYCLE.md), [GLOBAL_ROTATION.md](GLOBAL_ROTATION.md), [VALIDATION.md](VALIDATION.md) and [SCENARIO_COVERAGE.md](SCENARIO_COVERAGE.md).
- `reviewedForProduction` in `src/sync/driveRuntime.js` is `false`, so none of this is reachable by users.

## Before enabling

1. Real Google authorization and tests with disposable accounts (quotas, 401/403/429).
2. Independent protocol review. Only then open the write path.
3. Hardware authenticators (PRF), real sites and SSO, screen reader and keyboard testing.
4. The scenario rows still open in `SCENARIO_COVERAGE.md` (SC05, 08, 11, 13, 17, 18, 20, 21, 29, 31, 35, 42, 44, 46, 50 to 54, 57 and all AF rows).
