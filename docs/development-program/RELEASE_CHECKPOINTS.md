# Release checkpoints

Durable, public, non-sensitive state for work and releases in progress, so any owner-selected developer can resume after an interruption. Update this file at each gate, not only at the end. Private evidence stays in `docs/development-program/private/`. Never record secrets, private addresses or key material here.

How to resume: read the latest entry, confirm it against `git log origin/main`, `gh run list` and `gh release list`, then continue from **Next step**. If the state on GitHub or GHCR differs from this file, trust what GitHub and GHCR show, reconcile, and record the reconciliation here before continuing.

## Prompt 1.10C — 5.0.23 (in progress)

| Field | State |
| --- | --- |
| Intended version | 5.0.23, prerelease `v5.0.23-rc.1`. 5.0.21 stays a superseded candidate and is never promoted. |
| Baseline | 5.0.22 (`2e3b24a`, Android 5098, image `sha256:a520eab6…`), records `7efe181`. |
| Signing | Offline root key `3ba077728a1859f83faa33ebc80fefde` (held by the owner, outside Git). Release key `e15dc94535de067540b0a934fe52e43f` in the Actions secret `PLANADAY_UPDATE_SIGNING_KEY`. Key set v1 committed at `release/update-keys/keyset-v1.dsse.json`. |
| Completed | Signed metadata verification (`src/core/updateSecurity.ts`), production trust anchors (`src/core/updateTrust.ts`), signing tool (`scripts/release/update-signing.mjs`); update manager and state machine (`src/core/softwareUpdate.ts`, `softwareUpdateManager.ts`, `softwareUpdatePlatforms.ts`); Settings → Software Updates (`SoftwareUpdatesPanel.tsx`, version-pill shortcut, start-up bootstrap); Android updater plugin and receiver (`android-native/PlanadayUpdate*.java`, configure-android distribution flag, CI permission checks); Windows portable updater (`desktop/updater.cjs` with PowerShell helper, bundled verifier built by `scripts/build-desktop-updater.mjs`, IPC and preload bridge, renderer start-up confirmation, test-trust guards in `verify-production-bundle.mjs` and the Windows CI job, packaged-file check `scripts/verify-desktop-package.mjs`). Tests: `updateSecurity110c`, `softwareUpdate110c`, `softwareUpdatesPanel110c`, `androidUpdater110c`, `desktopUpdater110c` (helper integration passes locally on Windows PowerShell 5.1; runs in Windows CI). Windows 8.3 short-path handling (`19b7868`). Verified-channel tool `scripts/release/verified-channel.mjs` (collect, build, refresh, verify; tested against the real 5.0.22 assets) and serialized promotion workflow `.github/workflows/promote-verified.yml` (`72c3728`, `1759a4e`). Isolated Dockge Update test `scripts/verify-dockge-update.mjs` with workflow `verify-dockge-update.yml` (`1759a4e`). Docs: `docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md`, `docs/deployment/SOFTWARE_UPDATES.md`, `release/channel/README.md`. Full suite 760 passed, 5 opt-in skipped; typecheck clean. |
| Pending | Dockge Update results and the recommended pull policy (then `docs/deployment/dockge.compose.yml`, `dockge.env.example` and the Docker section of `SOFTWARE_UPDATES.md`); packaged and end-to-end verification; version 5.0.23 with `release/channel/inputs/5.0.23.json`; release; promotion dry run, then promotion; records. |
| Source commit | Not yet chosen. |
| Workflow runs | Native and Docker builds run on every push. Runs for `90cefd5`, `25ae7fc`, `72c3728` failed only on Windows 8.3 temp paths (`RUNNER~1`) in `desktopUpdater110c`, fixed by `19b7868`. First Dockge run: 47241802840 (`1759a4e`). |
| Published artifacts | None yet. |
| Channel state | `update-channel` branch and `:verified` tag do not exist yet. |
| Blockers | None. |
| Next step | Read the "Verify Dockge Update (isolated)" result artifact `dockge-update-results`, choose the pull policy it supports, update the Dockge files and docs, and confirm the `19b7868` native and Docker runs pass. |
