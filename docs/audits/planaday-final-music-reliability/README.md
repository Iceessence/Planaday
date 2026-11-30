# Planaday 5.0.0 music reliability candidate

Base revision `b6be23b9aa54551371294452606bf09cdf952fdc`. Verification ran on November 29, 2026 Pacific time in isolated browser profiles, a disposable Android 16 emulator, and local test stores. The source photo and unredacted OCR output stayed out of the repository.

## Issue register and verification matrix

| Area | Implementation and evidence | Remaining qualification |
| --- | --- | --- |
| Music queue | Active and original queue order are stored in 256-track IndexedDB chunks in one transaction. Position-only writes update the cursor. Queue views render up to 50 rows per page. A regression restores a 1,025-track queue at index 624 with fractional position and radio metadata. In mobile Chrome, Shuffle All played all 620 eligible fixture tracks as one queue and restored the selected track at position 511 after reload. | Exercise long background navigation and queue edits during partial native hydration on a real device. |
| Catalog and Shuffle All | Catalog pages and their resume cursor commit together. The index advances by actual page length, detects a repeated page and distinguishes failed requests from the end of the catalog. Shuffle All uses the completed index. A simulated interrupted 575-song scan resumed at offset 250. Four rapid Artist Radio clicks in Chrome produced one fixture recommendation request and started the queue in 252 ms. | Test a very large live Navidrome catalog and account for library edits made during an interrupted scan. |
| Native listening history | Media3 records disjoint intervals and owns native session IDs. SQLite retains a completed event until the app acknowledges durable import. A transaction writes the session, legacy history and per-track totals together. The bridge regression delivered 235 events and retried a failed acknowledgement. Android 16 emulator checks included real audio, seeking, restart recovery, duplicate tracks, scoped reads and acknowledgement, local playback in airplane mode and repeat-one. | An ungraceful process stop can lose audio heard since the last checkpoint, about five seconds under normal playback. Older background records in preferences have no account/server identity and remain outside the new importer. |
| Android media controls | Media3 reports its actual playing state. The emulator verified native seek and resume offsets and Android system play/pause. Favorite and rating commands persist absolute values with the queue item's account, server and track identifiers. Duplicate rating delivery was tested at the IndexedDB boundary. | Verify custom notification actions through System UI and on physical headsets and Bluetooth devices. Favorite retries require a reachable music server. |
| Media transport | Foreground native I/O recovery makes one fresh source attempt at the recorded position. Prior local-server tests still cover streaming and byte ranges. | Live long FLAC streams, authenticated ticket renewal, interrupted network downloads, remote fallback, and renewal while the WebView is unavailable require a connected music server. |
| Music metadata sync | Ratings, history, filters, playlists, annotations, queues, exclusions and discovery data retain their local behavior. | Optional cross-device replication and conflict resolution for these stores remain open. |
| Receipt | The redacted fixture preserves the photographed layout. Actual local OCR found the date and transaction ID but missed the time. The exact layout returns store 0272, transaction 110944, 15:08 on November 28, 31 items, $72.13 subtotal, $0.11 tax and $72.24 total. Chrome desktop and 390-pixel layouts previewed and saved the correct metadata. The review form allows the transaction ID to be corrected. | Reconciliation of two simultaneous imports across devices remains open. |
| Planning performance | Three paired isolated Node/Vitest runs used the same 10,000-record fixture. The year median fell from 391.20 ms to 9.25 ms. The month median fell from 118.26 ms to 10.62 ms. Every run found 278 unique March tasks. The 100,000-track filter, sort and shuffle test and mini-player render-isolation test are in the automated suite. | Longer planner history, large listening reports and live sync responsiveness need a device and data soak. |
| Family and credentials | Two independent Chrome profiles verified a read-only share and revocation. An account switch separated local drafts, attachments and search data. Android moves integration secrets into a Keystore-backed, account-namespaced vault on first access. The emulator verified isolated namespaces and credential deletion. | Qualify upgrade with real saved Android credentials, two accounts on a physical device and pre-existing native downloads. Desktop and browser continue using their account-local vault. |
| Automation, Home Assistant and billing | Existing account, smart-home and commercial code remains in the build. The GitHub Actions workflow verifies the Android bundle signature before making the requested signed artifact available. | Automation recovery, end-to-end sensitive-action authorization, complete Free/Pro enforcement, and live purchase, refund and restoration remain open. The signed Play workflow requires configured secrets and is pending an authorized run. |

## Reproduce the checks

Run `npm run typecheck`, `npm test` and `npm run build` from the repository root. Both TypeScript projects passed, all 305 tests in 41 files passed, and the production client and server compiled. Android `assembleDebug` and `bundleRelease` passed. The Windows portable executable packaged successfully, and the packaged app opened Notes through its desktop bridge in a fresh profile. Dockge Compose syntax passed with fixture values. The local Docker engine was unavailable for an image build. The signed-bundle workflow accepted a disposable test signature and rejected the unsigned local AAB.

```powershell
node docs/audits/verify-music-and-receipt-browser.mjs <playwright-index.mjs> <evidence-folder>
node docs/audits/verify-ecosystem-browser.mjs <playwright-index.mjs> <evidence-folder>
node docs/audits/verify-native-music-emulator.mjs <adb.exe> <emulator-id> <evidence-folder>
```

The Android command uses a disposable emulator with the candidate debug APK installed. It force-stops the app once and temporarily enables airplane mode. Use the saved results to distinguish the Media3 emulator checks from physical-device qualification.

### Evidence

- [Browser workflows](evidence/music-and-receipt-browser-results.json) · [Now Playing at 390 px](evidence/music-now-playing-390.png) · [Queue position 511](evidence/music-queue-511-390.png)
- [Receipt metadata at 390 px](evidence/receipt-metadata-390.png) · [Receipt preview at 1440 px](evidence/receipt-preview-1440.png)
- [Family accounts and mobile planner](evidence/family-and-navigation-browser-results.json) · [Android 16 emulator](evidence/native-music-results.json) · [Paired planning timings](evidence/planning-benchmark-paired.json)
- [Windows packaged application smoke test](evidence/windows-smoke.json)

## Stage or roll back

- **Server** follows the existing Dockge guide. Build the image from the candidate commit, set `PLANADAY_IMAGE` to that local tag or a verified immutable digest, and retain the current `PLANADAY_DB_VOLUME` and `PLANADAY_BLOBS_DIR` values. Back up the database and attachment mount, smoke-test against a copy, and compare `/api/health` before and after deployment. [Deployment guide](../../deployment/README.md) · [Dockge YAML](../../deployment/dockge.compose.yml)
- **Windows** uses the candidate's `dist` in the existing Electron wrapper. Keep the current app and user data until the new portable executable opens the expected workspace and successfully syncs. The locally packaged portable executable is unsigned. [Windows instructions](../../deployment/README.md#4-update-the-windows-desktop-app)
- **Android** updates in place only with the existing package ID and signing identity. Choose a version code higher than the installed one. The emulator APK and unsigned local AAB are verification artifacts. A Play upload requires the authorized upload key and release configuration. [Android instructions](../../deployment/README.md#5-update-the-android-app)
