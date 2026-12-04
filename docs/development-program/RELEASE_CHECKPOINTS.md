# Release checkpoints

Durable, public, non-sensitive state for work and releases in progress, so any owner-selected developer can resume after an interruption. Update this file at each gate, not only at the end. Private evidence stays in `docs/development-program/private/`. Never record secrets, private addresses or key material here.

How to resume: read the latest entry, confirm it against `git log origin/main`, `gh run list` and `gh release list`, then continue from **Next step**. If the state on GitHub or GHCR differs from this file, trust what GitHub and GHCR show, reconcile, and record the reconciliation here before continuing.

## Prompt 1.10C — 5.0.23 (in progress)

| Field | State |
| --- | --- |
| Intended version | 5.0.23, prerelease `v5.0.23-rc.1`. 5.0.21 stays a superseded candidate and is never promoted. |
| Baseline | 5.0.22 (`2e3b24a`, Android 5098, image `sha256:a520eab6…`), records `7efe181`. |
| Signing | Offline root key `3ba077728a1859f83faa33ebc80fefde` (held by the owner, outside Git). Release key `e15dc94535de067540b0a934fe52e43f` in the Actions secret `PLANADAY_UPDATE_SIGNING_KEY`. Key set v1 committed at `release/update-keys/keyset-v1.dsse.json`. |
| Completed | Signed metadata verification (`src/core/updateSecurity.ts`), production trust anchors (`src/core/updateTrust.ts`), signing tool (`scripts/release/update-signing.mjs`); update manager and state machine (`src/core/softwareUpdate.ts`, `softwareUpdateManager.ts`, `softwareUpdatePlatforms.ts`); Settings → Software Updates (`SoftwareUpdatesPanel.tsx`, version-pill shortcut, start-up bootstrap); Android updater plugin and receiver (`android-native/PlanadayUpdate*.java`, configure-android distribution flag, CI permission checks). Tests: `updateSecurity110c`, `softwareUpdate110c`, `softwareUpdatesPanel110c`, `androidUpdater110c`. |
| Pending | Windows updater; release promotion workflow and `:verified` Docker channel; Dockge verification; packaged and end-to-end verification (Android Java is compiled only by CI so far); version 5.0.23 and release; channel promotion; records. |
| Source commit | Not yet chosen. |
| Workflow runs | None yet. |
| Published artifacts | None yet. |
| Channel state | `update-channel` branch and `:verified` tag do not exist yet. |
| Blockers | None. |
| Next step | Implement the Windows portable updater (`desktop/updater.cjs`, bundled verifier, preload bridge). |
