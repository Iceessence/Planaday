# Testing and verification

## Prompt 1.6.1 verification

December 3, 2026 (Pacific time). Application source `9d6019d784cf9005c8a3fea085b3064f2822ac52` on `main`, version 5.0.13. Another developer implemented the work and was interrupted during packaged verification. This record lists only results that can be traced to that commit. All credentials were synthetic.

| Gate | Result |
| --- | --- |
| Automated | **573 tests in 69 files passed**, both in the interrupted developer's final local run and in the Docker workflow on the exact commit. Prompt 1.6.1 adds `credentialRotationClient` (4 tests) and `credentialRotationServer` (4 tests). It extends `credentialProtection` (15), `safeRestore` (20) and `storageDiagnosticsAndUpgrade` (4), and adjusts existing integration tests for the vault-first write path. An earlier focused run during development had two failures; both pass in the final suite and in CI. |
| Build | Client and server typechecks and the production build passed locally and in CI. |
| JVM | Not rerun. The native alarm sources and their JVM tests are unchanged since 5.0.12 (3,425 gain and 73 ledger checks). |
| Signed Android build | [Native workflow 47004362716](https://github.com/Iceessence/Planaday/actions/runs/47004362716) built and checked `com.dayplana.planner` 5.0.13, version code **5063**, release-signed with the permanent certificate `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`. The workflow gate rejects debuggable builds. Artifact APK SHA-256 `917c7e6da7a618f572f6fdcb878e6cc06e457fb0c170d9f190d9a816b0a5cc4c`. The push run produced code 5062 and is not the candidate. |
| Windows build | The same native run built the Windows portable artifact. |
| Docker | [Push run 47004353273](https://github.com/Iceessence/Planaday/actions/runs/47004353273) passed **645/645** isolated checks: fresh install, restarts after SIGTERM and SIGKILL, upgrade from, rollback to, re-upgrade and restore with all eleven earlier images including 5.0.12. Thirty-seven new checks cover device sign-in replacement. A replacement has no data access before confirmation, and the previous sign-in keeps working until then. A replacement interrupted before it was delivered resumes after a server restart. A lost confirmation can be retried. After confirmation the previous sign-in is refused, and still refused after a restart and after a rollback to 5.0.12 with current data. Records, attachments, server identity and sync epoch were kept throughout. Nothing was published. |
| Packaged Android | **Not run.** Upgrade from 5.0.12 and from releases with plaintext sign-ins, sign-in replacement on the device, an Android system backup and restore, and the check that older backed-up bytes no longer authenticate are outstanding. A disposable API 36 emulator profile and helper scripts were prepared. |
| Packaged Windows | **Incomplete.** An isolated 5.0.12 profile was seeded on `http://127.0.0.1:41932` with DPAPI storage and its settings were kept. The upgrade to 5.0.13, replacement, storage-failure recovery and restart checks were not run. The owner's own profile was not used. |
| Release | **Not published.** No `v5.0.13-rc.1` release and no `5.0.13` or `sha-9d6019d` registry tags exist. Registry `latest` still resolves to `sha256:efd94429b3404cd7e8012d9d84b5995379c9fc3f72ecd1c277b53410b8cba770`, verified anonymously. |
| Not verified | Everything listed above as not run, plus physical-phone, live Dockge rollout, relay provider and live multi-device acceptance (owner). |

## Prompt 1.6 verification

December 2, 2026 (Pacific time). Application source `a2730f560dd387de4625de597647e718215127f8` on `main`. Fixtures ran on Windows (Node 24, JDK 21), a disposable API 36 emulator (`PlanadayR4_API36`), an isolated Windows profile and a disposable local server. Docker ran on GitHub Actions. All credentials were synthetic.

| Gate | Result |
| --- | --- |
| Automated and JVM | **562 tests in 67 files passed**. Prompt 1.6 adds 40 tests in `safeRestore`, `credentialProtection`, `restoreRecoveryUi`, `desktopSecureVault` and `androidBackupRules`. Four credential tests reproduced defects in the first candidate before the fix in `a2730f5`. The alarm cancellation regression now restores with an explicit replace, because the default merge correctly keeps the newer local deletion. JVM: **3,425 gain checks** and **73 ledger checks** passed. |
| Build | Client and server typechecks and the production build passed. The build shows the same five circular chunk notices as before. |
| Signed Android | `Planaday-5.0.12-Android-5059.apk` (SHA-256 `8cf69a99035870e3070f35ccaad75618e5bf9f89ed55515e93be2c073e352a99`) checked with `apksigner` and `aapt2`: `com.dayplana.planner`, 5.0.12, code 5059, target SDK 36, not debuggable, one signer `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`. `allowBackup=true`. The packaged `fullBackupContent` and `dataExtractionRules` exclude the secret preferences file (cloud and transfer) and offline music (cloud). [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/46994268077) |
| Android upgrade with sign-in | Published 5.0.11 (`5054`) was signed in to a disposable server with a synthetic token, which was stored in plaintext in the settings row, then updated in place to `5059`. Results: UID `10152` and first-install time kept; token and push topic moved to the Keystore vault (read-back identical) and absent from the settings table; still signed in; onboarding, title and the note kept. The upgraded app pulled a note pushed by another device during the upgrade. 0 crash lines. |
| Android system backup and restore | `bmgr backupnow` through the emulator's local transport produced a 13.5 MB backup. It held IndexedDB, other preferences and the playback journal, and did not contain the secret preferences file. After uninstall and reinstall with automatic restore: records, settings and onboarding returned; the vault entry was absent; and the app showed "Sign in again to resume sync" instead of resetting. One follow-up is tracked in the local register. |
| Windows portable | Published 5.0.11 → CI `Planaday-5.0.12-Windows-x64-Portable.exe` (SHA-256 `cc61039af8512090318d1058d9a219acf70a459ab866763d28830a69d216d787`) on an isolated `--user-data-dir` profile. 11/11 checks: same origin `http://127.0.0.1:41932`; token and topic moved to the DPAPI vault (291-byte file, no plaintext); still signed in; note kept; authenticated sync pulled a host note after the upgrade and again after a restart. The owner profile fingerprint did not change. |
| Docker | Push runs passed 555/555 isolated checks (fresh install and all ten earlier images, including 5.0.11 upgrade, rollback and restore). [Push run](https://github.com/Iceessence/Planaday/actions/runs/46994269355). The publish run passed 555/555 and published `ghcr.io/iceessence/planaday@sha256:106f163028a939db4a3d76f06bc47526e8458d99ad19d86cd44e69e266bb4e3b` as `:5.0.12` and `:sha-a2730f5`, verified by anonymous pull. `latest` was not changed. [Publish run](https://github.com/Iceessence/Planaday/actions/runs/46996157343) |
| Not verified | Physical phone, live Dockge rollout and live multi-device acceptance (owner). The restore panel on a packaged device (verified in automated tests only). |

## Prompt 1.5 verification

December 2, 2026 (Pacific time). Application source for the 5.0.11 checks is `7c3fd7c0c0206e71e36629a7b4e30b0fcb8ea697` on `main`. Development fixtures ran on Windows (Node 24, JDK 21) and Docker workflows ran on an isolated GitHub Actions Linux host.

Baseline reproduction: all 13 newly added defect cases in `tests/serverDataIntegrityAndAccess.test.ts` and `tests/distributedSyncDedupe.test.ts` failed against unmodified `5.0.10` before any production edits and passed after the Prompt 1.5 implementation.

| Gate | Result |
| --- | --- |
| Automated and JVM | **513 tests in 60 files passed** (15 new Prompt 1.5 regressions across `tests/serverDataIntegrityAndAccess.test.ts` and `tests/distributedSyncDedupe.test.ts`). Standalone JVM checks passed **3,425 audio gain checks** (`AlarmGainTest`) and **73 alarm ledger checks** (`AlarmLedgerTest`). Tracked benchmark evidence restored after run. |
| Server integrity, ACLs & transactions | Verified `AUDIT-004` (64-char SHA-256 writes, server digest check, immutable `.bin`/`.json`, 409 conflict on differing bytes, read-only legacy short-ID preservation, 409 legacy overwrite block, 12-way concurrent upload atomicity, per-user/workspace deduplication isolation), `AUDIT-035` prereq (pre-write `x-workspace-id` check, device narrowing, share revocation of shared-workspace blobs), `AUDIT-009` (read/edit/delete/owner separation blocking `operation: 'delete'`, missing record body, `deletedAt`, tombstone/status tricks, and ownership escalation before writes), `AUDIT-010` (authoritative `workspaces` table, legacy `NULL`-owner migration, device `allowedWorkspaces` narrowing across owned/shared records and creation), `AUDIT-036` (pre-query authorization, uniform 404 anti-enumeration, zero `getAllRecords()` calls, indexed targeted queries, transactional revocation rollback), `AUDIT-014` prereq (principal-derived `deviceId` preventing conflict-detection bypass and attribution spoofing), canonical sync validation with legacy optional-field compatibility, mid-batch SQLite rollback without advancing `seq` or `applied_ops`, out-of-order replay safety, 503 storage-outage protection and recovery, deleted-record attachment preservation/restore, and atomic single-use invitation redemption. |
| Chores offline sync & linked supplies | Verified Problem A (synchronized `deletedCompletions` tombstones prevent deleted-completion resurrection across offline edits and re-anchor schedules symmetrically, while allowing later re-completion with a new entry ID), Problem B (conflicting offline completions of the same recurring occurrence deduplicate to one entry and flag `hasConflict: true` without collapsing legitimate separate occurrences or historical backfills), linked-supply exact single deduction/restoration across retries and date corrections, and two-client live HTTP convergence across restart. |
| Build and production CLI smoke | Client and server TypeScript typechecks (`npm run typecheck`), production web build (`npm run build:client`), and production server build (`npm run build:server`) passed. Built CLI (`node dist-server/index.js`) booted cleanly on a disposable directory reporting `version: "5.0.11"`, `ok: true`, `ready: true`, `authEnabled: true`, `setupRequired: true`, emitted the console setup code, served the built SPA (`200`), and refused anonymous sync (`401`). |
| Signed Android build & API 36 upgrade | CI signed APK (`Planaday-5.0.11-Android-5054.apk`, SHA-256 `07e71d0b8e686871d1e8125d783e628165c6933bc88bb119f6829da97e235126`) verified with `apksigner` and `aapt2`: `com.dayplana.planner`, `5.0.11`, code `5054`, target SDK 36, non-debuggable, single permanent certificate `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`. On headless API 36 emulator (`PlanadayR4_API36`), signed `5.0.10` (`5051`) upgraded in place (`adb install -r`) to `5.0.11` (`5054`) preserving `appId=10152`, launching cleanly (`WARM`, `314 ms`) with `0` crash lines. [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/46980044752) |
| Windows portable runtime | CI-built `Planaday-5.0.11-Windows-x64-Portable.exe` (SHA-256 `06aad11960c0a77ffc7c2f62ecfa140861d8b5617a69423bb76da75187ca242e`) upgraded an isolated `5.0.10` `--user-data-dir` profile cleanly on strict origin `http://127.0.0.1:41932`, preserving the isolated profile sentinel (`from-5.0.10`) while leaving the owner's personal desktop profile untouched. [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/46980044752) |
| Docker release & compatibility | **502 of 502 isolated checks passed** on both push ([46980000435](https://github.com/Iceessence/Planaday/actions/runs/46980000435)) and publish ([46980049023](https://github.com/Iceessence/Planaday/actions/runs/46980049023)) runs across fresh install plus all nine prior published images (including `5.0.10`), covering upgrade, rollback, re-upgrade, cold backup/restore, snapshot restore, `SIGTERM` draining, and `SIGKILL` recovery. Published `ghcr.io/iceessence/planaday@sha256:395a9ff2b9483a1a05536986a4eeb8ef0baff4e155f8b0db94c74e7700607864` (`:5.0.11`, `:sha-7c3fd7c`, `linux/amd64`). Anonymous GHCR verification confirmed `:5.0.11` and `:sha-7c3fd7c` match the digest while `:5.0.10` and `:latest` remained unchanged. |
| Unified release | Prerelease [v5.0.11-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.11-rc.1) targets `7c3fd7c0c0206e71e36629a7b4e30b0fcb8ea697`. All six published assets downloaded anonymously via raw HTTPS release URLs and matched `SHA256SUMS.txt`. |
| Owner acceptance | Live Dockge server update, live LAN/Tailscale multi-device sync and Chores acceptance, live ntfy relay, and earlier physical-phone checks remain with the owner. |

## Prompt 1.4 verification

The 5.0.10 candidate reproduced three baseline failures on disposable storage. The new regression suite checks initial ownership, origin policy, packaged version, storage readiness and recovery, live requests during shutdown, UTF-8 delivery, diagnostics and retry control.

Application source for the 5.0.10 checks is `505ea06fae6c9cc4572087ceca273e71ae811e40`. The development fixtures ran on Windows and the Docker workflows use an isolated GitHub Actions Linux host.

| Gate | Result |
| --- | --- |
| Automated and JVM | 498 tests in 59 files, including 12 new regressions. All 3,425 JVM gain checks and 73 JVM alarm ledger checks passed. |
| Build and configuration | Client and server typechecks, production web and server builds, and both Compose configurations passed. The built CLI served its minified bundle and published its packaged version and sync protocol. |
| Server process and synchronization | An isolated built CLI rejected missing existing storage and an invalid port. After forced termination and restart it kept its identity, epoch, session and written record. Replaying the same sync operation kept its original sequence. The suite exercised offline storage, pending writes during shutdown, reconnecting clients and address verification. |
| Built browser app | A disposable Chrome profile opened the minified bundle from the built server on the same origin. Settings showed separate browser and server versions. The owner form required the local setup code and successfully paired with it. The stored owner session authenticated after reload with the same server ID and epoch. No uncaught runtime exception was observed. |
| Signed Android upgrade | On a disposable API 36 emulator, the signed 5.0.9 APK (code 5048) updated in place to 5.0.10 (5051). The unchanged certificate, package and first-install time were verified. The original note, native alarm registration, ledger format and notification permission survived. [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/46961894366) |
| Windows portable | CI-built 5.0.9 to 5.0.10 with a disposable profile on `http://127.0.0.1:41932`. The minified bundle started without uncaught runtime errors and read the existing IndexedDB fixture after reload. The packaged Morning Dew tone decoded. [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/46961894366) |
| Docker push verification | 449 of 449 checks with eight earlier images. Fresh install, runtime version and OCI metadata, configured service UID, SIGTERM with live sync, restart after SIGKILL, prior-image upgrade and rollback, cold restore and SQLite snapshot restore passed. Fixture accounts, active sessions, IDs, epochs, records and attachment bytes survived. [Docker push workflow](https://github.com/Iceessence/Planaday/actions/runs/46961872245) |
| Docker publication | 449 of 449 checks passed independently on the publishing run. An anonymous pull of the pin, `:5.0.10` and `:sha-505ea06` yielded the tested image and its original OCI revision. Local anonymous registry checks returned the same `linux/amd64` digest and confirmed the existing `latest` digest. [Docker publishing workflow](https://github.com/Iceessence/Planaday/actions/runs/46961893998) |
| Post-release compatibility matrix | The follow-up commit `58dad57e3791d23885230988e23b7478665ea5a7` kept 5.0.9 and added the published 5.0.10 image. Both push workflows passed. The nine-image Docker matrix passed 502 of 502 isolated checks in verification-only mode, including the new baseline's upgrade, rollback and restores. [Docker workflow](https://github.com/Iceessence/Planaday/actions/runs/46964212332) · [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/46964212240) |
| Unified release | Tag matches the application commit. All six assets were downloaded anonymously, checked against their staged hashes, and verified using the downloaded checksum manifest. [Release](https://github.com/Iceessence/Planaday/releases/tag/v5.0.10-rc.1) |
| Owner acceptance | Live ntfy, LAN/Tailscale rollout and the earlier physical-device checks remain with the owner. The relay tests sent Unicode and emoji to a disposable local HTTP service. |

## Prompt 1.3A verification

December 2, 2026 (Pacific time), Planaday `5.0.9` candidate on `main`, Windows, Node `24.17.0`. Covers the Prompt 1.3 independent verification corrections and the Prompt 1.3A Chores repair.

| Check | Result |
| --- | --- |
| Baseline reproduction | `tests/choresBaselineRepro.test.ts` failed on the 5.0.8 code for both owner-reported defects (older completion replaced the anchor; changed due date did not take effect) and passes after the repair. |
| Chore engine | 35 tests in [choreEngine.test.ts](../../tests/choreEngine.test.ts): completion today, past, early, late and overdue; future and duplicate refusal; correction and removal re-anchoring; occurrence vs schedule moves; skip; all seven recurrence modes; after-completion vs fixed (due Dec 1, done Dec 3 → Dec 10 vs Dec 8); freshness and historical replay; Room Health with paused chores; on-time statistics; reminder eligibility; time zones, DST, month end and leap years. |
| Persisted actions | 11 tests in [choreActions.test.ts](../../tests/choreActions.test.ts) against IndexedDB: stored dates and outbox, refusal leaves the record unchanged, viewed future day records today, automations only for today, linked calendar block, supplies deducted once and returned by removal or one-step undo, due date survives closing and reopening the database, skip, Trash and restore. |
| Chores screen | 7 tests in [choresUi.test.tsx](../../tests/choresUi.test.tsx) drive the real view: Done on another date with preview and future refusal; Change due date with an empty-date guard, stale-snooze replacement and remount; skip only after confirmation; History correction and confirmed deletion; labelled create form with plain room field, first due date and a clearable number; 1,000 chores rendered in pages. |
| Reminders | 2 tests in [choreReminders.test.tsx](../../tests/choreReminders.test.tsx): reminders cancelled after completion, date change and pause, unrelated reminders kept, and a reminder left from an earlier session cancelled. |
| Sync merge | 3 new cases in [distributedSyncDedupe.test.ts](../../tests/distributedSyncDedupe.test.ts): schedule follows the newest completion from either device, a corrected completion appears once, an older offline completion does not move the schedule back. |
| Scale | 5 tests in [chorePerformance.test.ts](../../tests/chorePerformance.test.ts): freshness, Room Health and statistics for 100, 1,000 and 10,000 chores (about 1.3 s for 10,000 on this computer), ten years of daily history, and merging two long histories. |
| Prompt 1.3 corrections | [windowsStorageIdentity.test.ts](../../tests/windowsStorageIdentity.test.ts) (profile folder pinned before the single-instance lock, override respected, older profiles detected) and [storageDiagnosticsAndUpgrade.test.tsx](../../tests/storageDiagnosticsAndUpgrade.test.tsx) (copied report omits server addresses, account names and account database names). |
| Complete automated suite | Passed. **486 tests in 58 files.** Client and server type checks, web production build and server build passed. |
| Android API 36 emulator, signed in-place upgrade `5.0.8` (`5044`) → `5.0.9` (`5048`) | Passed, **20 of 20 checks** on an isolated emulator with `adb install -r` and no uninstall, using the CI-signed APKs. Kept all 19 seeded records, including three older-format chores whose stored payloads were unchanged by the upgrade, plus 16 pending outbox operations, custom branding, completed onboarding and notification and camera permissions. On the upgraded app: *Overdue since* and *(snoozed)* labels shown. **Done on another date** for yesterday on an overdue chore saved last done = yesterday and next due = yesterday + 7, with the preview shown first. **Change due date** (this occurrence) on a snoozed chore saved the new date, cleared the stale snooze and recorded the regular date. Real `input tap` events opened the keyboard for the chore name, room and a number field; the room was typed freely, the number was cleared to empty and retyped as 14, and the chore was created from the typed fields. The name field kept 248 of 320 CSS pixels. |
| Windows isolated portable `5.0.8` → `5.0.9` | Passed with the CI-built portable packages on throwaway `--user-data-dir` profiles. 5.0.8 wrote an older-format chore on `http://127.0.0.1:41932`; 5.0.9 served its own bundle on the same origin and kept the chore payload unchanged. The explicit profile override was reported as *command-line override*, not pinned, and an older desktop profile was detected read-only and left in place. With port 41932 held by another listener, 5.0.9 opened no page and created no IndexedDB storage on any other origin. The owner's desktop profile timestamp was unchanged. **Single instance:** the scripted 12-second wait was shorter than the portable launcher's extraction, so it reported a failure; a separate diagnostic run confirmed the second launch on the same profile exits with code 0 after about 26 seconds while the first keeps its `127.0.0.1:41932` page, and no process was left behind. |
| Signed APK | `apksigner` (build-tools 36.0.0): v1 and v2 verified, one signer, certificate `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`. `aapt2`: `com.dayplana.planner`, version `5.0.9`, code `5048`, target SDK 36, not debuggable. |
| Release | See [Release 5.0.9 verification](#release-509-verification). |
| Physical phone | Pending owner: Chores forms and keyboard on the phone, in-place upgrade to 5.0.9, alarm listening and overnight idle. |

## Release 5.0.9 verification

- **Native packaging ([46935486257](https://github.com/Iceessence/Planaday/actions/runs/46935486257), plus push run [46935477805](https://github.com/Iceessence/Planaday/actions/runs/46935477805)):** Passed at `decc65cce6e431b27f7e1b15e5b9039261bcb8b0`. Signed Android APK `5.0.9` (code `5048`, SHA-256 `4e7e91697f52ad4802e6883636fd2ecaeaabcf9d6b2d87ecbfeffc79427d76ff`) verified locally with `apksigner` and `aapt2`. Windows portable `5.0.9` SHA-256 `e94de7adf1a3297df229fcb5f1e4a55fc63dbf9c623d46ad83b7cab08ee6f742`.
- **Docker server image ([46936729647](https://github.com/Iceessence/Planaday/actions/runs/46936729647), plus push run [46935477816](https://github.com/Iceessence/Planaday/actions/runs/46935477816)):** Passed at `decc65cce6e431b27f7e1b15e5b9039261bcb8b0`. **377 of 377 isolated checks** covering fresh install plus upgrade, rollback, cold restore and built-in snapshot restore across the earlier published images. Published `ghcr.io/iceessence/planaday@sha256:91a332f68bf3b3546551378c94722dd2344a052e62ebed90643f58a89fc8523e` (`:5.0.9`, `:sha-decc65c`, `linux/amd64`). Anonymous pull verified in CI; anonymous registry lookup from the development PC returned the same digest. The workflow pushed only `:sha-decc65c` and `:5.0.9`; `:latest` was not modified.
- **Public prerelease ([v5.0.9-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.9-rc.1)):** Tag resolves to `decc65cce6e431b27f7e1b15e5b9039261bcb8b0`. All 6 assets downloaded anonymously via raw HTTPS release URLs and matched `SHA256SUMS.txt`. The registry reports the same digest for `:5.0.9`, `:sha-decc65c` and the digest reference without signing in; `:5.0.8` is unchanged and `:latest` still points to an older image, not this release.

## Prompt 1.3 verification

December 2, 2026 (Pacific time), Planaday `5.0.8` at `e710231d53ad849f24176440907368d80f7f8699`, Windows, Node `24.17.0`, JDK `21.0.9`.

| Check | Result |
| --- | --- |
| Client and server TypeScript, web and server production build | Passed. Built `dist/sw.js` stamped with release build ID (`planaday-5.0.8-*`) and new Storage Diagnostics bundled into the lazy `settings` chunk without new circular-chunk notices. |
| Complete automated suite | Passed. **418 tests in 52 files**, including 10 new Prompt 1.3 tests in [windowsStorageIdentity.test.ts](../../tests/windowsStorageIdentity.test.ts) (strict `127.0.0.1:41932` binding, random-port refusal, Retry/Quit recovery, loopback probe, Windows/POSIX process inspection, packaging/SW invariants) and [storageDiagnosticsAndUpgrade.test.tsx](../../tests/storageDiagnosticsAndUpgrade.test.tsx) (desktop/Android/web Storage Diagnostics, origin-mismatch alert, local path and secret redaction, multi-category upgrade preservation, offline startup, legacy `onboardingCompleted` guard), plus existing JVM native alarm ledger checks and all Prompt 1.1/1.2 alarm/timer/volume regressions. Tracked benchmark evidence restored after run. |
| Android API 36 signed in-place upgrade (`5.0.7` code `5042` → `5.0.8` code `5044`) | Passed on isolated headless API 36 emulator (`adb install -r`, no uninstall). Preserved all 16 seeded records, 16 pending outbox operations, custom planner branding (`Planaday507Keep`), completed onboarding (`ONBOARDING_REAPPEARED=False`), and `POST_NOTIFICATIONS` / `CAMERA` / `SCHEDULE_EXACT_ALARM` permissions. Live **Settings → 3-Mode Sync & Storage → Storage Diagnostics (Read-Only)** rendered `Local Origin Verified ✓`, `http://localhost`, `com.dayplana.planner · v5.0.8 (code 5044, API 36)`, permanent signer SHA-256, `dayplana-v2`, `Dexie v3 (live v3)`, `6.49 MB / 3.48 GB`, 16 records, and 16 outbox ops. |
| Windows isolated portable upgrade & port-conflict protection (`5.0.7` → `5.0.8`) | Passed using real downloaded `Planaday-5.0.7-Windows-x64-Portable.exe` and `Planaday-5.0.8-Windows-x64-Portable.exe` in isolated temp `--user-data-dir` profiles (owner profile verified untouched). `5.0.8` reopened the `5.0.7` profile on `http://127.0.0.1:41932`, responded to `/__planaday_loopback_probe`, preserved the seeded note, custom title, LAN/Tailscale sync URLs, and onboarding state, verified sandboxed `dayplanaDesktop.getStorageIdentity()` IPC (`desktopVersion: "5.0.8"`, `singleInstanceLockHeld: true`), and rendered Storage Diagnostics with loopback-vs-Docker guidance. Second-instance launch on the same `userData` directory exited cleanly (`code=0`) via `lockfile`. Under a live dummy TCP listener on `127.0.0.1:41932`, packaged `5.0.8` remained on the recovery dialog, bound **0** alternate ports, and created **0** alternate-origin IndexedDB directories. |
| Physical phone | Pending owner acceptance on signed `5.0.8` (code `5044`): physical in-place upgrade over existing permanent-signer installation, Storage Diagnostics inspection, and remaining physical-phone alarm listening / overnight Doze checks. Legacy debug build `5021` uses a different signer and requires a separate clean install. |

## Release 5.0.8 verification

- **Native packaging ([46916475692](https://github.com/Iceessence/Planaday/actions/runs/46916475692), plus push run [46916478671](https://github.com/Iceessence/Planaday/actions/runs/46916478671)):** Passed at `e710231d53ad849f24176440907368d80f7f8699`. Signed Android APK `5.0.8` (code `5044`, SHA-256 `e654b72a4a4d9a98a2e32071d6e293296e13a3a01de7f307298fbb55474470ce`) verified locally with `apksigner` and `aapt2` (single permanent signer `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`, non-debuggable, `com.dayplana.planner`). Windows portable `5.0.8` SHA-256 `d811fa203ee70598b75fb95d61dafc649b7a34a5ede01f00e90bc0f4f462ff5e`.
- **Docker server image ([46916482173](https://github.com/Iceessence/Planaday/actions/runs/46916482173), plus push run [46916478548](https://github.com/Iceessence/Planaday/actions/runs/46916478548)):** Passed at `e710231d53ad849f24176440907368d80f7f8699`. **325 of 325 isolated checks** covering fresh install plus upgrade, rollback, cold restore, and built-in snapshot restore across `5.0.2`–`5.0.7`. Published `ghcr.io/iceessence/planaday@sha256:e1935f9f5db809de6181f81f1b13f874aa4d2c4f1244777a474da833d923721c` (`:5.0.8`, `:sha-e710231`, `linux/amd64`); anonymous GHCR pull verified in CI and independently from the development PC; `:5.0.7` and `:latest` verified unchanged.
- **Public prerelease ([v5.0.8-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.8-rc.1)):** Tag resolves to `e710231d53ad849f24176440907368d80f7f8699`. All 6 assets downloaded anonymously via raw HTTPS release URLs and matched `SHA256SUMS.txt`.

## Prompt 1.2 alarm audio correction

The [audio correction record](phases/01.md#prompt-12-alarm-audio-correction) tracks the 5.0.7 scope. The prior owner check passed full-screen presentation and failed alarm volume. Physical listening and overnight idle remain open.

- The focused baseline suite reproduced six failures in gain normalization and legacy stream routing.
- All 408 automated tests passed in 50 files, including blank-to-zero input, custom ramp persistence, cancellation, timers, gain boundaries and sound IDs.
- Standalone Java verification passed 3,425 gain and ramp assertions and 73 existing ledger rules. Client and server typechecks, the production web and server builds, and the Android API 36 test APK build passed.
- The offline manifest contains every [new asset](ALARM_AUDIO_ASSETS.md). FFmpeg decoded all eight and measured peaks between −17.62 and −14.12 dBFS.
- API 36 native playback covered 0%, 1%, 2%, 5%, 10%, 25%, 50% and 100% with ramps on and off. It verified Alarm and Media index combinations, a five-second ramp capped at 1%, missing and corrupt audio fallback, native previews for all eight sounds, preview preemption and a quiet countdown on the Notification stream. The actual applied gain came from calls to the player. Physical loudness requires listening on the phone.
- Other API 36 checks covered silent full-screen wake, independent hardware Alarm adjustment and one-minute Snooze while offline. Native playback decoded cached MP3, WAV and Ogg and delivered a cached WAV after process termination. It suppressed a repeated start without ramp reset and preserved or resumed a local Media3 stream. A 1% alarm delivered after Recents removal in the emulator's forced deep-idle cycle, which was observed in maintenance before delivery.
- The signed direct upgrade from 5.0.6 (5038) to 5.0.7 (5042) kept the install identity, registered alarm, note, notification grant and format 2 ledger. Isolated Windows startup at its normal origin decoded the new audio and retained an IndexedDB fixture across reload. The production web build started and played all eight assets from service-worker cache with the network unavailable.
- An editor preview in the signed APK applied 1% gain on the Alarm stream with Media at zero. Stop released the player. All eight original synthesized ringtones and five import formats (MP3, WAV, Ogg, AAC/M4A and FLAC) also played through native preview. The 5.0.6 Windows portable package seeded an IndexedDB fixture that the 5.0.7 package read back using the same isolated profile and origin.
- The released distributions grew by 783,022 bytes for Android, 742,110 bytes for Windows and 1,508,238 compressed layer bytes for Docker versus 5.0.6. The new MP3 files total 772,584 bytes.
- All six [public release files](https://github.com/Iceessence/Planaday/releases/tag/v5.0.7-rc.1) downloaded anonymously and matched SHA-256. [Native packaging](https://github.com/Iceessence/Planaday/actions/runs/46896083446), [Docker publication](https://github.com/Iceessence/Planaday/actions/runs/46896152103), [native push checks](https://github.com/Iceessence/Planaday/actions/runs/46896066114) and [Docker push checks](https://github.com/Iceessence/Planaday/actions/runs/46896066351) passed from `ed0201b`. The published Docker image passed 273/273 fixture checks covering fresh install, previous images, rollback and restores, and its version and commit tags resolve to the same anonymous-pull digest.
- The post-release matrix includes the immutable 5.0.7 image under `PREVIOUS_IMAGES`. From `7fdeca3`, [native packaging](https://github.com/Iceessence/Planaday/actions/runs/46899759631) passed and the [verify-only Docker workflow](https://github.com/Iceessence/Planaday/actions/runs/46899759600) passed 325/325 with six image baselines.
- Separately configured ntfy pushes use the subscriber's notification settings. The release checks exercised Planaday's local audio and fixture server. Live ntfy acceptance was outside this run.

## Prompt 1.2 corrective audit for 5.0.6

| Gate | Local result |
| --- | --- |
| Automated suite | 379 tests in 49 files passed, including Prompt 1.1 and 1.2 regressions and the timer tests. The tracked benchmark evidence is kept at its baseline. |
| Native ledger | 73 standalone JVM checks passed, including clock-change deduplication, valid late occurrences and ledger compatibility. |
| Builds | Client and server TypeScript checks and production builds passed. Gradle assembled a debug APK with the minified web bundle for API 36 fixture testing. |
| Android acceptance | Targeted API 36 regressions and direct signed upgrades passed. Owner physical-phone acceptance is pending. [Audit and release record](phases/01.md#prompt-12-corrective-audit) |
| Unified artifacts | [Native build](https://github.com/Iceessence/Planaday/actions/runs/46820304381) and [Docker build](https://github.com/Iceessence/Planaday/actions/runs/46820307872) passed from `3c28dabbea6458c2c45fdc753bdba26cd1edb12d`. Windows isolated runtime passed. Docker passed 221/221 checks on fixture storage. All six [release downloads](https://github.com/Iceessence/Planaday/releases/tag/v5.0.6-rc.1) verified anonymously. |
| Post-release baseline | Commit `11b899f` includes the new immutable image in `PREVIOUS_IMAGES`. The [verify-only Docker run](https://github.com/Iceessence/Planaday/actions/runs/46821432078) passed 273/273 checks with five image baselines, and the [native verification build](https://github.com/Iceessence/Planaday/actions/runs/46821431810) passed. |

## Initialization rerun

November 30, 2026 (Pacific time), Planaday `5.0.0` at `0345fd29a6dc9ec5b25ce4deff0ed1f50fad9dd2`, Windows, Node `24.22.3`, Vitest `3.2.7`, Vite `6.4.6`. The existing `node_modules` was used. The shell had Node but no `npm` command on its PATH, so the same installed script executables were invoked through Node.

| Check | Result |
| --- | --- |
| Client and server TypeScript | Passed. `node node_modules/typescript/bin/tsc --noEmit` and `node node_modules/typescript/bin/tsc -p tsconfig.server.json --noEmit`. |
| Repository automated suite | Passed. `node node_modules/vitest/vitest.mjs run --reporter=dot --no-color`. **305 tests in 41 suites**, 10.50 s. Existing React `act()` and PDF.js Node environment warnings appeared. |
| Web and server production build | Passed. `node node_modules/vite/bin/vite.js build` and `node node_modules/typescript/bin/tsc -p tsconfig.server.json`. Vite emitted a large chunk warning, five circular chunk notices, and a mixed import warning. |
| Focused synthetic performance run | Passed. **24 tests in 5 suites** using one worker. See [measurements and command](PERFORMANCE_BASELINE.md). |
| Base Docker Compose syntax | Passed. `docker compose -f docker-compose.yml config --quiet`. |
| Dockge Compose syntax | Passed with `PLANADAY_IMAGE=planaday:initialization-fixture`, `PLANADAY_DB_VOLUME=planaday_init_fixture`, and `PLANADAY_BLOBS_DIR=/tmp/planaday_init_fixture` set only in the command process. The initial run without stack variables required `PLANADAY_IMAGE`. Command `docker compose -f docs/deployment/dockge.compose.yml config --quiet`. |
| Supplied roadmap integrity | Passed archive CRC verification and byte comparison of all 35 entries against both the extracted copies and staged Git blobs. The coverage contained 772 unique IDs across 66 original files, with 698 content sections, 66 preambles and 8 shared contract entries. All 32 phase records matched their source mappings, and the CSV and deduplication log linked 66 exact repeats. |
| Documentation integrity | Passed staged Git whitespace check, verified 288 local documentation links, and confirmed all staged paths were within the program documentation or its two root entry points. |

The scale test writes its result into a tracked historical audit file. The initialization run preserved the new observations in [Performance baseline](PERFORMANCE_BASELINE.md) and restored that historical file. The workspace was clean before the tests.

## Available test and build infrastructure

- [Vite and Vitest configuration](../../vite.config.ts) and [setup](../../tests/setup.ts) use jsdom, fake IndexedDB, and the Temporal polyfill. The [test directory](../../tests) includes unit, DOM, storage/backup, sync, local HTTP/SQLite integration, native bridge mocks, and synthetic scale tests. Existing test filenames with phase numbers predate this program and have their original scope.
- [Audit suites and replay evidence](../audits) include browser, disposable Android emulator, local server, and packaged Windows scenarios. [Music reliability](../audits/planaday-final-music-reliability/README.md) and [ecosystem stabilization](../audits/planaday-ecosystem-stabilization/README.md) document repeatable workflows.
- The existing baseline commit has successful GitHub Actions runs for [Android and Windows packaging](https://github.com/Iceessence/Planaday/actions/runs/46355183959) and [Docker image build and publishing](https://github.com/Iceessence/Planaday/actions/runs/46355183869). Their reported head SHA matches the application baseline. Initialization did not trigger a new run or download/validate their artifacts.
- Initialization included no local native packaging, browser/emulator, physical-device, live-integration, or Docker runtime rerun. It did not exercise production data or installed signing lineage. See [known gaps](KNOWN_ISSUES.md) and [release procedure](GITHUB_RELEASE_MANAGEMENT.md).

## Standard commands and environment

Inspect [package.json](../../package.json) first. Applicable commands are `npm run typecheck`, `npm test`, `npm run build`, `npm run build:client` and `npm run build:server`. Add targeted regression tests for new work. Label unit, integration, browser, emulator, isolated server, packaged Windows, physical Android and live integration evidence separately. A successful build does not prove a requirement works.

Reuse the installed tools on the owner's computer. No installation or permanent environment change is needed. Set these for one command or shell only.

| Tool | Location or value |
| --- | --- |
| Node 24 and npm 11 | Visual Studio bundle, `C:\Program Files\Microsoft Visual Studio\18\Community\MSBuild\Microsoft\VisualStudio\NodeJs`. Prepend to `PATH`. Use `npm.cmd` in PowerShell, or call the installed scripts through `node` in Git Bash. CI uses Node 24. |
| Java | JDK 21 on `PATH`. CI uses Java 21. |
| Android SDK | `C:\Program Files (x86)\Android\android-sdk`, platforms 35 and 36, build-tools 36.0.0, platform-tools. Set `ANDROID_HOME` for the command. No emulator package is in this SDK folder. |
| Git and GitHub CLI | Installed and authenticated through the system credential store |
| Docker | CLI installed. Start Docker Desktop only for an authorized local container test. |
| Electron and Capacitor | Installed by the workflows |

**Benchmark side effect.** `tests/scaleBenchmarks.test.ts` rewrites `docs/audits/planaday-master-repair/evidence/scale-benchmarks.json`. Confirm that file is unmodified before the suite. Afterwards, record useful measurements in the [performance baseline](PERFORMANCE_BASELINE.md), then run `git restore -- docs/audits/planaday-master-repair/evidence/scale-benchmarks.json`. Never commit the rewritten file by accident.

## Universal initialization rerun

December 1, 2026 (Pacific time), Planaday 5.0.3 at `34613412dd91b39c6f6a36f2d22964e8da838fff`, Windows, Node `24.17.0`, Vitest `3.2.7`, existing `node_modules`.

| Check | Result |
| --- | --- |
| Client and server TypeScript | Passed |
| Complete automated suite | Passed. **319 tests in 44 files**, 9.72 s |
| Web and server production build | Passed with the existing circular-chunk, mixed-import and chunk-size notices |
| Prompt archives | Both passed CRC. 35 of 35 consolidated members match the tracked sources. 65 of 65 sub-prompt blocks match their hashes, with every master line covered once. |
| Not run | Emulator, physical device, packaged Windows, container, hosted workflow and live integration checks |

The benchmark evidence file was restored after the run.

## Prompt 1.1 verification

December 1, 2026 (Pacific time), 5.0.4, Windows, Node `24.17.0`, JDK 21.0.9.

| Check | Result |
| --- | --- |
| Client and server TypeScript, web build | Passed |
| Complete automated suite | Passed. **358 tests in 47 files**, 10.36 s |
| Native alarm rules on the JVM | Passed. 45 checks. Skipped automatically where no JDK exists. |
| Local Android debug build | Passed with the installed SDK and build-tools 36.0.0 selected by an init script, in a temporary copy |
| Emulator, API 36 AOSP x86_64, headless, disposable profile | Unfixed build: trashed alarm rang, control rang. Final build: **30/30** checks. Screen lock, process death, reboot, airplane mode, time zone, in-place update. Clock moved with root. |
| Browser | Built web app started, created and trashed an alarm, and showed diagnostics |
| Permanent signer, emulator | Hosted 5031 updated in place over published 5030 and started. No alarms in that run. |
| Physical phone | Owner reported all cases passed on signed 5031. Not observed by the developer. [Result](phases/01.md#owner-acceptance-result) |
| Not run | Packaged Windows alarm run, live server with two clients, restricted permission states, overnight idle |

The emulator system image and tools were left by earlier work in the owner's temporary folder. Nothing was installed. The emulator script is not part of the repository.

## Release 5.0.4 verification

Isolated server image test, [workflow](https://github.com/Iceessence/Planaday/actions/runs/46774212670), ubuntu-latest, Docker Engine on a disposable runner, using the checked-in [Dockge Compose file](../deployment/dockge.compose.yml) and [test script](../../scripts/verify-server-image.mjs). **117 of 117 checks** at `5896a33`: platform, version and revision labels, new install with owner setup, container health check and user 3000, then for 5.0.2 and 5.0.3 each: upgrade, server identity, sync epoch, protocol 2, authentication on, existing session, devices, passphrase sign-in, records, attachment bytes, new write, built-in backup with manifest, rollback, re-upgrade, cold restore and restore from the built-in snapshot. Fixture data only.

Windows portable package from the release, isolated profile on the development PC: started twice, kept a fixture, reported 5.0.4 at the established origin. The owner's profile was untouched.

## Prompt 1.2 verification

December 1, 2026 (Pacific time), 5.0.5 at `0845b5ccca088d92f87df7129ae9bb950f6dc1d9`, Windows, Node `24.17.0`, JDK `21.0.9`.

| Check | Result |
| --- | --- |
| Client and server TypeScript, web and server production build | Passed |
| Complete automated suite | Passed. **365 tests in 48 files**, including 7 new tests in [alarmTimingAndPermissions.test.tsx](../../tests/alarmTimingAndPermissions.test.tsx) and 58 JVM checks in [AlarmLedgerTest.java](../../tests/native/AlarmLedgerTest.java) (format v1→v2 compatibility, signed early/late latency, timing samples, DST gap/overlap, monotonic timer wall-clock immunity & reboot reconstruction) |
| Local Android debug build (SDK 36, Gradle) | Passed in temporary directory; `aapt2` verified `USE_FULL_SCREEN_INTENT`, `SCHEDULE_EXACT_ALARM`, `PlanadayAlarmActivity` (`showWhenLocked`, `turnScreenOn`), and zero forbidden storage/background-location permissions |
| Emulator, API 36 AOSP x86_64, headless, disposable profile | Real-time wall-clock measurements (not clock-faked): Foreground exact (`+2 ms` rx / `+17 ms` notif / `+41 ms` audio / `+44 ms` total); Screen-off + background process killed + full-screen launch (`+180 ms` rx / `+24 ms` notif / `+293 ms` full-screen launch / `+91 ms` audio / `+271 ms` total, `PlanadayAlarmActivity` launched over lock screen and woke display); Deep Doze (`force-idle`) + airplane mode offline (`+2 ms` rx / `+36 ms` audio / `+243 ms` FS / `+38 ms` total); Battery Saver + custom imported WAV + 15s ramp (`+2 ms` rx / `+20 ms` audio / `+22 ms` total, `soundSource=custom`); Restricted `USE_FULL_SCREEN_INTENT` fallback (`+2 ms` rx / `+18 ms` audio, `fullScreenAllowed=false`); Monotonic `ELAPSED_REALTIME_WAKEUP` countdown timer (`+45 ms` rx / `+24 ms` audio, `setExactAndAllowWhileIdle`); Suppressed late callback for deleted alarm (0 audio); Exact-alarm deny (`setAndAllowWhileIdle`) → restore → `SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED` auto-upgrade to `setAlarmClock` (`window=0` in `dumpsys alarm`); Real `adb reboot` recovery (`PlanadayAlarmBootReceiver` re-armed active alarm with `window=0` and kept deleted alarm absent) |
| Physical phone | Pending owner acceptance on signed 5.0.5 (code 5033): overnight Doze/idle, lock-screen full-screen wake, Dismiss/Snooze controls, custom sound, restricted permission states |
| Windows portable live smoke | Built and hash-verified; live launch on port `41932` was skipped while the owner's active Planaday desktop app occupied `41932` |

## Release 5.0.5 verification

- **Native packaging ([46788221187](https://github.com/Iceessence/Planaday/actions/runs/46788221187)):** Passed at `0845b5ccca088d92f87df7129ae9bb950f6dc1d9`. Signed Android APK `5.0.5` (code `5033`, SHA-256 `11e35a6e8752ff4af8db4a97f5f9a45d1c94fbeaf377b0ffa8eb2a50953e14d3`) verified locally with `apksigner` and `aapt2` (single permanent signer `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`, non-debuggable, `USE_FULL_SCREEN_INTENT` & `SCHEDULE_EXACT_ALARM` present). Windows portable `5.0.5` SHA-256 `b3a24045f7c0746f47e19569ef6341555b0ce3c2651d2c2b43c2d40af4fc14ae`.
- **Docker server image ([46788224832](https://github.com/Iceessence/Planaday/actions/runs/46788224832)):** Passed at `0845b5ccca088d92f87df7129ae9bb950f6dc1d9`. **169 of 169 isolated checks** covering new install plus upgrade, rollback, cold restore, and snapshot restore across 5.0.2, 5.0.3, and 5.0.4. Published `ghcr.io/iceessence/planaday@sha256:cd7a31db6642050ee017a5fb178aed35a52494ff5b5bf6ba9b093f53068402f9` (`:5.0.5`, `:sha-0845b5c`); anonymous pull verified in CI and independently from the development PC (`linux/amd64`, `5.0.5`, revision `0845b5c`); `latest` and `5.0.4` unchanged.
- **Public prerelease ([v5.0.5-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.5-rc.1)):** Tag resolves to `0845b5ccca088d92f87df7129ae9bb950f6dc1d9`. All 6 assets downloaded anonymously and matched `SHA256SUMS.txt`.

## Record future evidence

For every applicable verification, record date, commit, command, fixture size and origin, platform/runtime, result, and the artifact or sanitized evidence link. Label unit, integration, browser, emulator, physical-device, hosted build, and live-host checks individually. Record exit codes, exclusions, warnings, failures, recovery and remaining verification. Use fixtures and disposable profiles for destructive cases.

## Prompt 01 local candidate verification

On November 30, 2026 (Pacific time), candidate `979432b1f7ed3bb12f3f5549e9b6a23dcee9bea5` passed both TypeScript projects, the production Vite and server build, and the complete suite with **312 tests in 42 files**. The suite used Node `24.22.3`, Vitest `3.2.7`, and Windows. It included seven [connection and recovery regressions](../../tests/upgradeAndConnectionRecovery.test.ts).

The isolated Android API 36 emulator checks used the actual prior GitHub APKs and separately verified an in-place chain with a disposable signer. Local Gradle debug APK builds, Windows portable packaging, a previous-artifact-to-candidate Windows profile upgrade, and packaged Smart Home navigation were checked. The verified behavior, limits, and artifact checksums are recorded in the [phase evidence](phases/01.md#android-artifact-and-upgrade-evidence). The repository credential lacked the `workflow` scope. The candidate was blocked from hosted workflow verification and release.

The owner later approved the `workflow` scope and permanent sideload signing. Candidate `1c8860767d615501715f70d01fe7828c051df4fd` (5.0.1) passed **315 tests in 42 files**, both TypeScript projects, both hosted Android/Windows packaging runs and the hosted Docker build-only workflow. An ordinary ZIP produced by the exact earlier debug APK restored through the full Android app import UI on a separate emulator. The restored note remained searchable through two signed in-place updates. The hosted Windows 5.0.1 executable reopened an isolated 5.0.0 profile with its note, settings and both addresses intact. See the [follow-up evidence](phases/01.md#owner-confirmed-legacy-package-and-501-follow-up) for checksums and limits.

Candidate `81f6c11e819f463a5354b0aead54617c175d6f0d` (5.0.2) passed **318 tests in 43 files**, TypeScript, Vite and server compilation, hosted Android/Windows packaging, and Docker build and publish. The Chromium test verified device removal and cancellation on an upgraded 5.0.0 SQLite database, then reopened it in the previous server. The API 36 in-place upgrade to hosted Android build 5029 retained the restored note, a running timer, and granted camera and notification permissions. The hosted Windows package passed an isolated launch and write check. Anonymous release asset downloads matched the workflow files. See the [5.0.2 release record](phases/01.md#github-and-release-record-for-502) for exact commits, public downloads, compatibility evidence, and open gates.

Release verification downloaded both installer assets from their public release URLs, recomputed SHA-256 over the files and compared the results with the original verified artifacts and the published checksum manifest. The Git tag resolves to the exact commit used by the packaging workflows. [v5.0.1-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.1-rc.1)
