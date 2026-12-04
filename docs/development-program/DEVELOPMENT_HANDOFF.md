# Planaday development handoff

## Active handoff

**Prompt 1.10F** is published as the [5.0.27 prerelease](https://github.com/Iceessence/Planaday/releases/tag/v5.0.27-rc.1) from `97685c7`. Android 17 and Windows 11 x64 are the primary native platforms. The verified channel remains on 5.0.26 while the Android 17 timing regression and outstanding acceptance are resolved. See the [acceptance ledger](PROMPT_1.10F_ACCEPTANCE.md), [technology inventory](TECHNOLOGY_INVENTORY.md) and [release checkpoint](RELEASE_CHECKPOINTS.md#prompt-110f--5027). Prompt 1.11 requires separate owner authorization.

**Prompt 1.10E is complete as the [5.0.26 prerelease](https://github.com/Iceessence/Planaday/releases/tag/v5.0.26-rc.1)** from `1bde748`, which supersedes the unpromoted 5.0.25, and is on the verified channel as sequence 3. The [release checkpoint](RELEASE_CHECKPOINTS.md#prompt-110e-completion--5026) gives the channel state and next step; the [phase record](phases/01.md#prompt-110e-music-performance-and-player-customization), [5.0.26 verification](TESTING_AND_VERIFICATION.md#prompt-110e-completion-verification-5026), [performance baseline](PERFORMANCE_BASELINE.md#prompt-110e-music-playback-latency-5026) and [known issues](KNOWN_ISSUES.md) record the missed Android latency targets and the pending physical-device acceptance. The deployed 5.0.24 server can stay; a server upgrade is optional. Prompt 1.11 and later batches require separate owner authorization. Keep `S01.04` open for Prompt 1.12. The superseded 5.0.21 candidate remains excluded from publication and promotion.

## Prompt 1.10C checkpoint

**Prompt 1.10C** (universal application updater, verified release channels, one-click Dockge updates and secure release management) is published as [v5.0.23-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.23-rc.1) from `e06311ae8b3168e636036855db95fc29c49812fd` and is the first release on the verified channel. [Phase record](phases/01.md#prompt-110c-software-updates-and-the-verified-release-channel) · [Verification](TESTING_AND_VERIFICATION.md#prompt-110c-verification) · [Update system](UPDATE_SYSTEM_ARCHITECTURE.md) · [Owner guide](../deployment/SOFTWARE_UPDATES.md)

| Field | Value |
| --- | --- |
| Version | 5.0.23, signed Android **5113** (single signer `b380fd46…`), Windows x64 portable. Previous release 5.0.22 (Android 5098). |
| Image | `ghcr.io/iceessence/planaday@sha256:a59a5ba6886ca9162a84a6586f3fc3aec3b889c164dcd9044608df7a18f24c79` (`:5.0.23`, `:sha-e06311a`, and now `:verified`). Publish run 47251257785 passed 1,571/1,571 isolated checks across 19 earlier images. `:5.0.19`–`:5.0.22` and `:latest` unchanged. |
| Verified channel | `https://raw.githubusercontent.com/Iceessence/Planaday/update-channel/channels/verified.json`, sequence 1, release key `e15dc94535de067540b0a934fe52e43f`, expires 2027-01-03. Promotion run 47254437410 also attached `planaday-verified-channel-00000001.json` to the release. Weekly re-signing runs from `promote-verified.yml` (Mondays 07:23 UTC). |
| Keys | Offline root key `3ba077728a1859f83faa33ebc80fefde`: the owner holds it outside Git. Release key: only in the Actions secret `PLANADAY_UPDATE_SIGNING_KEY`. Public key set: `release/update-keys/`. Neither private key is in the repository, an app, an image or a log. |
| Verification | 771 tests (84 files): 680 existing plus 91 new. Release commit: 770/770 locally and on Windows CI. Test-trust updates 5.0.23 → 5.0.24 on Windows and Android; published 5.0.22 → signed 5.0.23 on API 36 and an isolated Windows profile, with an armed alarm kept; isolated Dockge 1.5.0 Update; live channel accepted by both apps. |
| How to release next | Follow [the release procedure](GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure): publish the prerelease, add `release/channel/inputs/<version>.json` (only tested statements), run **Promote Verified Update Channel** as a dry run, then for real. Add the new digest to `PREVIOUS_IMAGES`. Installed 5.0.23 apps will then offer the update. |
| Owner actions | Install 5.0.23 once by hand on each device; make the one-time Dockge change (remove `pull_policy: never` from the Planaday service, set `PLANADAY_IMAGE=ghcr.io/iceessence/planaday:verified`) when ready. Optional: protect the `update-channel` branch against force-pushes and deletion. |
| Limits | Android always asks before installing; Windows is not Authenticode-signed and self-replacement needs the portable program in a writable folder; the channel expires 30 days after its last signature if the weekly workflow stops (GitHub disables schedules after 60 inactive days); a 5.0.23 app against an older live server was not separately exercised. [Known issues](KNOWN_ISSUES.md) |
## Prompt 1.10B checkpoint

**Prompt 1.10B** (High-Fidelity Audio, Pure Audio, Advanced Equalizer/DSP, Crossfade, Quality Information, Diagnostics, and Role-Weighted Credit 2:1) is complete and published as [v5.0.22-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.22-rc.1) from `2e3b24a2f6c74a54ac27a7579049e77641cd8d9f`. [Phase record](phases/01.md#prompt-110b-high-fidelity-audio-and-role-weighted-credit) · [Verification](TESTING_AND_VERIFICATION.md#prompt-110b-verification)

| Field | Value |
| --- | --- |
| Version | 5.0.22, signed Android **5098**, Windows x64 portable. Previous published release 5.0.20, Android 5094. Earlier unpublished `5.0.21` candidate (`98abe05`, Android 5097, GHCR `:5.0.21`) was superseded before GitHub publication after final audit caught and fixed replace-mode/undo Role-Weighted Credit wire encoding, live Android audio diagnostics updates, crossfade/ReplayGain formatting, and strict Windows CI exit-code gating. |
| Image | `ghcr.io/iceessence/planaday@sha256:a520eab64c33448582b548578fff9dc0ed8ed9b70ed87de3eb8f431f8ec68dd8`, tagged `:5.0.22` and `:sha-2e3b24a` (`linux/amd64`). Release Docker CI (`47219032046`) passed **1,486/1,486** across 18 prior images including `5.0.19` and `5.0.20`, with anonymous pull verified. `:5.0.19`, `:5.0.20`, `:5.0.21` and `:latest` unchanged. All six GitHub release assets downloaded anonymously (HTTP 200) and matched `SHA256SUMS.txt`. |
| Verification | **680/680** tests across 78 files (including all 17 Prompt 1.10 review regressions, replace-mode/undo restore wire encoding, and 0.5/2/8/24h simulated crossfade endurance), both TypeScript projects, builds and 35-chunk bundle gate passed locally and in ALL THREE CI jobs (`android-apk`, `desktop-windows` with strict `$LASTEXITCODE`, `docker`). Real Chromium `OfflineAudioContext` DSP passed (`maxPureDiff=0`, EQ `6.000/5.000 dB`, `-9 dB` clipping headroom peak `0.9500`, `0.000 dB` quiet makeup cancellation, `9.93 ms/s`). Signed Android `5098` passed direct **5.0.19 (5083) → 5098**, **5.0.20 (5094) → 5098**, and **5097 → 5098** in-place upgrades plus 210s live Media3 playback with Pure↔Custom `DynamicsProcessing` toggle, live `Decoder` format, and screen-off continuity. Isolated Windows passed direct **5.0.19 → 5.0.22** and **5.0.20 → 5.0.22 → rollback → re-upgrade** plus 137s + 60s crossfaded playback with zero exceptions/console errors. |
| Compatibility | Zero Dexie (`dayplana-v2` v30, `planaday-offline-music-meta-v1` v70, `planaday-connection-diagnostics` v10), SQLite or sync protocol schema changes. Direct upgrade from `5.0.19` (skipping `5.0.20`) or from `5.0.20` is verified on Docker, Windows and Android. Five-band EQ mirror preserves rollback edits; Role-Weighted Credit syncs and restores as Equal Split + `role_2_1`. |
| Limits & owner acceptance | Android crossfade is classified as not supported in 1.10B (single ExoPlayer authority; carried to Phase 04/15). Browser/Windows gapless is preloaded (not sample-accurate); no platform claims bit-perfect output; browser/Windows do not report output devices; normalization uses ReplayGain tags. Owner acceptance remains for Dockge deployment (update server first), physical headphones, Bluetooth codecs, external DACs, real battery drain, live Navidrome libraries and optional physical endurance runs. |

## Prompt 1.10A checkpoint

**Prompt 1.10A** is complete and published as [v5.0.20-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.20-rc.1) from `591b2d0fd5f2942702563bf4490a3437be2aec20`. [Phase record](phases/01.md#prompt-110a-music-playback-and-queue) · [Verification](TESTING_AND_VERIFICATION.md#5020-release-gates)

| Field | Value |
| --- | --- |
| Version | 5.0.20, signed Android 5094, Windows x64 portable. Previous publication 5.0.19, Android 5083. |
| Image | `ghcr.io/iceessence/planaday@sha256:3ae5fcd05764d61e61deabd293492cfea17f11fc5c9c7e8776907094acef3560`, tagged `:5.0.20` and `:sha-591b2d0`. Docker CI passed 1,408/1,408 across 17 prior images. `:5.0.19` and `:latest` unchanged. |
| Verification | 648 tests in 76 files, both TypeScript projects, builds and the 35-chunk gate. Signed 5094 on the isolated emulator kept audio bytes, artwork, rating, favorite, pending history and duplicate queue entries, played and paused, and kept the 640 × 320 layout clear. Isolated Windows 5.0.19 → 5.0.20 → 5.0.19 → 5.0.20 kept data with zero exceptions. |
| Owner acceptance | Update Dockge first, then Windows, then Android in place. Physical accessories, audio focus with real calls and navigation, Android Auto, live libraries, mobile and Tailscale transitions, and optional 30-minute, two-hour and eight-hour playback. |

## Prompt 1.10 independent review handoff

**Prompt 1.10 independent review** is complete. Its corrections are released from `f381fb7b93d013efeab77cc4255383dc1c5c612e` on `main` as the unified [5.0.19 prerelease](https://github.com/Iceessence/Planaday/releases/tag/v5.0.19-rc.1). [Review record](phases/01.md#prompt-110-independent-review-and-5019-corrections) · [Verification](TESTING_AND_VERIFICATION.md#prompt-110-independent-review-verification-5019)

| Field | Value |
| --- | --- |
| Version | 5.0.19, signed Android 5083, Windows x64 portable. Previous publication 5.0.18, Android 5079. |
| Image | `ghcr.io/iceessence/planaday@sha256:76e34e06832fc2af3af83d76ff6991f7ea32bf9afbed5d238f85a2a523634736`, tagged `:5.0.19` and `:sha-f381fb7`. Docker CI passed 1,330/1,330 across 16 prior images, with `:5.0.18` and `:latest` unchanged. All six release assets downloaded anonymously and matched `SHA256SUMS.txt`. Post-release `bd7024e` adds the digest to the upgrade matrix; its verify-only Docker run passed 1,408/1,408 across 17 prior images. |
| Verification | 640 tests in 76 files (17 new adversarial regressions), both TypeScript projects, builds and the 35-chunk start-up gate. APK checked locally for package, code, target, debuggable flag and its single permanent signer. Isolated Windows portable `5.0.18` → `5.0.19` → `5.0.18` → `5.0.19` kept data with zero exceptions. No packaged Android install in this review (no emulator on the review computer). |
| What changed | Planaday addresses prove they hold the device sign-in before receiving the token; checks repeat after network changes; state-changing Home Assistant and Navidrome requests go to one address; manual tests never move traffic; short check timeouts for failback; per-account diagnostics with structural redaction. [ADR-026](ARCHITECTURE_DECISIONS.md) |
| Compatibility | No Dexie, SQLite or sync protocol change. New device-only setting `syncEndpointProofServerIds`. Servers before 5.0.19 keep the earlier server ID rule. Rolling a server back after a device saw its proof blocks that server on the device until it is upgraded or re-approved. [Migrations](DATABASE_MIGRATIONS.md#prompt-110-review-compatibility-5019) |
| Owner acceptance | Update Dockge to the 5.0.19 digest first, then Windows, then Android in place. Then run genuine off-LAN cellular/Tailscale failover and the return to home Wi-Fi on the phone and laptop, and confirm live Navidrome, Home Assistant and AI route switching. |
| Next step | Stop. Prompt 1.10A, 1.10B, 1.11 and later batches need separate owner authorization. 1.10A starts from `main` at the records commit after `f381fb7` with 5.0.19 as the published baseline. Keep `S01.04` open for Prompt 1.12. |

## Prompt 1.10 checkpoint

**Prompt 1.10 — Unified Connection Manager, Secure Endpoint Management and Automatic Failover** (`S01.05`, `S01.06`, Navidrome end-to-end acceptance) is implemented at `37fd8eec04892dc61fa7423c50e93a7952ebbb30` on `main`, verified on automated, packaged Android/Windows, and Docker fixtures, and published as the unified [5.0.18 prerelease](https://github.com/Iceessence/Planaday/releases/tag/v5.0.18-rc.1). [Phase record](phases/01.md#prompt-110-unified-connection-manager-secure-endpoint-management-and-automatic-failover) · [Verification](TESTING_AND_VERIFICATION.md#prompt-110-verification)

| Field | Value |
| --- | --- |
| Version | 5.0.18, signed Android 5079, Windows x64 portable. Previous publication 5.0.17, Android 5074. |
| Image | `ghcr.io/iceessence/planaday@sha256:51a1bb777449c4fcfc20d84853862b6ec129c8862a762f5984e36a95130a6795`, tagged `:5.0.18` and `:sha-37fd8ee`. Docker CI passed 1,252/1,252 across 15 prior images (`5.0.2`–`5.0.13`, `5.0.15`–`5.0.17`), with `:5.0.17` and `:latest` unchanged. All six public release assets downloaded anonymously (HTTP 200) and matched `SHA256SUMS.txt`. |
| Verification | 623 automated tests across 75 files, both TypeScript projects, client/server production builds, and `npm run verify:bundle` (35/35 chunks, zero exceptions) passed locally and in CI. Signed Android API 36 `5074` → `5079` upgraded in place preserving `firstInstallTime`, `http://localhost` IndexedDB, and byte-identical offline audio, passed offline cold relaunch with zero crashes, and rendered **Settings → Connections & Failover** cleanly on 320px portrait. Packaged Windows portable `5.0.17` → `5.0.18` → `5.0.17` rollback → `5.0.18` re-upgrade preserved data, DPAPI sync token, and `http://127.0.0.1:41932` origin with zero page/console errors and passed live LAN → Tailscale → LAN failover and rogue-server mismatch verification. |
| Stable identities | Android `com.dayplana.planner` (signer `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`) and `http://localhost`, Windows `http://127.0.0.1:41932`, `dayplana-v2` (Dexie v3), `planaday-offline-music-meta-v1` (Dexie v7), server SQLite schema, and sync protocol 2 are unchanged. Redacted connection diagnostics persist in dedicated local IndexedDB `planaday-connection-diagnostics` (never `window.localStorage` or `db.settings`). |
| Owner acceptance | Run genuine off-LAN cellular/Tailscale failover and return-to-home Wi-Fi failback on the physical Android phone and Windows laptop; confirm live Navidrome, Home Assistant, and AI route switching; deploy Dockge update by updating only `PLANADAY_IMAGE` when ready. |
| Review | Superseded by the independent review above. 5.0.18 trusted the public server ID alone and could repeat commands; use 5.0.19. |

## Prompt 1.9 checkpoint

**Prompt 1.9 — Collaboration Artist Statistics and Native Media Preservation** (`MUSIC-ARTIST-001`) shipped at `7afead872fed07fbc94b6fadd002ee2c029470ee` as [v5.0.17-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.17-rc.1). [Phase record](phases/01.md#prompt-19-collaboration-artist-statistics-and-native-media-preservation) · [Verification](TESTING_AND_VERIFICATION.md#prompt-19-verification)

| Field | Value |
| --- | --- |
| Version | 5.0.17, signed Android 5074, Windows x64 portable. Previous publication 5.0.16, Android 5071. |
| Image | `ghcr.io/iceessence/planaday@sha256:2205f097886218304849ade45ed7168d3b410bbb733a063827de9f980623f4de`, tagged `:5.0.17` and `:sha-7afead8`. Docker CI passed 1,174/1,174 on 14 previous images. All six public release assets downloaded anonymously and matched their local SHA-256 checks. |
| Post-release checks | `1e914be1caa05488b09e491a89c4b943e2f90949` adds the immutable image to the next upgrade matrix. Native CI passed and verify-only Docker CI passed 1,252/1,252 checks with 15 baselines. [Verification](TESTING_AND_VERIFICATION.md#prompt-19-verification) |
| Stable identities | Android `com.dayplana.planner` and `http://localhost`, Windows `http://127.0.0.1:41932`, exact event and installation IDs, logical Navidrome library IDs, Dexie v3/v7, and sync protocol 2. |
| Owner acceptance | Verify the actual library on web, Windows and physical Android. Test offline playback, cover and rating preservation, background/lock-screen/Bluetooth/car controls, scrobble uniqueness and server route failover. |

## Prompt 1.8 checkpoint

**Prompt 1.8 — Cross-Device Music Ratings, History and Device Statistics** (`MUSIC-SYNC-001`), with the independent Prompt 1.7 review corrections, shipped as [v5.0.16-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.16-rc.1).

| Field | Value |
| --- | --- |
| Active prompt | Prompt 1.8 complete for implementation, fixture/packaged verification and publication. `MUSIC-SYNC-001` is verified on fixtures. Physical-phone playback (E4) and the owner's live multi-device acceptance remain open. `S01.04` stays in progress for 1.12. [Phase record](phases/01.md#prompt-18-cross-device-music-ratings-history-and-device-statistics) |
| Branch and source | `main` tracks `origin/main`. Tag `v5.0.16-rc.1` and all three artifacts use `c04c6475f453a59fb099dee45e97dd60f2bca75e`; records follow that commit. Version 5.0.14 was a withdrawn candidate. Never recommend, republish or reuse it. |
| Versions | 5.0.16, Android 5071. Previous prerelease [5.0.15, Android 5067](https://github.com/Iceessence/Planaday/releases/tag/v5.0.15-rc.1). |
| Verification | 606 automated tests (73 files), both typechecks and builds, and the production start-up gate (`npm run verify:bundle`, now in all CI builds). Signed Android 5067 → 5071 in-place upgrade with the v7 music stores, byte-identical offline audio and an offline cold start. Windows portable 5.0.15 → 5.0.16 with labelled legacy listens, an exact rating kept and the Stats sync panel. Docker 1,096/1,096 across 13 earlier images. Anonymous downloads and checksums verified. [Verification record](TESTING_AND_VERIFICATION.md#prompt-18-verification) |
| Compatibility | Package `com.dayplana.planner`, signer `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`, origins `http://localhost` and `http://127.0.0.1:41932`, `dayplana-v2` Dexie v3, server ID, sync epoch and sync protocol v2 are unchanged. `planaday-offline-music-meta-v1` moves additively from v6 to v7. The server adds one index and no configuration. Music sync requires the 5.0.16 server. Older servers return 404 and clients keep data queued. |
| Release | [v5.0.16-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.16-rc.1) includes Android 5071, the Windows portable and metadata. Docker `ghcr.io/iceessence/planaday@sha256:fca1265deee88adc6381beaa4298e230358245d044bd89e11b3bddf44d015051` (`:5.0.16`, `:sha-c04c647`) is appended to `PREVIOUS_IMAGES`. `latest` keeps `sha256:efd94429…`. The owner's live server still runs 5.0.13; rollout is the owner's. |
| Owner actions | Update Dockge by changing only `PLANADAY_IMAGE` to the 5.0.16 digest, then Windows, then Android (in place). On each device press Sync Now in Music > Stats & Wrapped, review **Add to This Account** and **Link Libraries** prompts, and confirm ratings and listens appear on the other devices. Test physical Bluetooth, lock-screen and car playback counting each play once. These were the owner checks for the 5.0.16 checkpoint. |

The post-release bundle-gate correction `f10d50d6` passed Android, Windows and verification-only Docker CI, including 1,174/1,174 Docker checks. [Verification record](TESTING_AND_VERIFICATION.md#prompt-18-verification)

Update this table after every task. Keep detailed audit evidence and security findings in the ignored local directory.

## Historical initialization checkpoint

The owner supplied **Consolidated Prompt 01 of 32** following initialization on November 30, 2026 (Pacific time). The latest Windows portable package, signed Android APK 5030, and versioned Docker image were published as [v5.0.3-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.3-rc.1) from `878ece2167d88e44023d098658664b77d60e1d9a`. The new server stages backups locally, then verifies the copied snapshot on TrueNAS. Owners can also name installations in Authorized Devices. Both features passed through Settings against an isolated 5.0.2 database. The owner's live Docker reports 5.0.2. A verified manual SQLite snapshot exists on TrueNAS, and live acceptance of the new backup button is pending. The earlier Android build 5021 uses a different signer, and the owner declined a personal phone backup. Draft [PR #2](https://github.com/Iceessence/Planaday/pull/2) and the [active phase record](phases/01.md) track the remaining work.

The verified application baseline is Planaday **5.0.0** at commit `0345fd29a6dc9ec5b25ce4deff0ed1f50fad9dd2`. At initialization, a fresh fetch and direct GitHub ref lookup confirmed that local `main`, `origin/main`, and GitHub `main` matched before the documentation commit. Repo and default branch were verified with GitHub CLI. See the [initialization record](IMPLEMENTATION_PROGRESS.md) for the documentation checkpoint and [verification evidence](TESTING_AND_VERIFICATION.md) for the rerun.

## Start or resume a phase

Follow [AGENTS.md](../../AGENTS.md) and find the authorized batch in the [prompt index](PROMPT_INDEX.md).

1. Open the [GitHub and release procedure](GITHUB_RELEASE_MANAGEMENT.md). Verify the repository, fetch, inspect local changes and branch history, and synchronize safely.
2. Read the [roadmap](DEVELOPMENT_ROADMAP.md), [progress ledger](IMPLEMENTATION_PROGRESS.md), [master requirements checklist](MASTER_REQUIREMENTS_CHECKLIST.md), and the active phase record. Compare the owner-provided prompt with the archived copy and document any scope change.
3. Read the [architecture decisions](ARCHITECTURE_DECISIONS.md), [issue register](KNOWN_ISSUES.md), [dependencies](FUTURE_DEPENDENCIES.md), [test record](TESTING_AND_VERIFICATION.md), [performance baseline](PERFORMANCE_BASELINE.md), and [migration register](DATABASE_MIGRATIONS.md). Inspect the actual code and Git history for the affected areas.
4. Complete the authorized work in place, preserving previous behavior, stored data, and upgrades. Extend shared systems and document any dependency on later work. Record remaining limitations and evidence in the phase record as work proceeds.
5. Run applicable verification and complete the GitHub release procedure. Update the phase record, progress ledger, and applicable registers. Stop at the phase boundary and wait for the owner to provide the next prompt.

If a session stops mid-phase, record the exact last verified commit, worktree state, unfinished source IDs, tests, and next action in its phase record and in the progress ledger. Repository files, source, Git history, and linked evidence support recovery without the original chat.

Historical baseline material lives in the [prior product specification](../../PLANADAY_MASTER.md), [earlier roadmap](../../PLANADAY_DEVELOPMENT_ROADMAP.md), [legacy feature matrix](../../PLANADAY_FEATURE_MATRIX.csv), and [audit directory](../audits). Use the present program sequence for new phase tracking. Keep historical issue IDs and evidence intact when reconciling results.
