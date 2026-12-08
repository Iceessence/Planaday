# Master requirements checklist

The [source coverage CSV](sources/00_Source_Coverage.csv) is the preserved traceability index. The [roadmap](DEVELOPMENT_ROADMAP.md) links the authoritative text supplied with this program and the implementation record for each phase. The [deduplication log](sources/00_Deduplication_Log.txt) identifies where exact repeats were retained.

## Source coverage reconciliation

| Original material | Unique IDs | Tracking |
| --- | ---: | --- |
| Retained content | 674 | Phase records |
| Retained content with exact repeats merged | 24 | Phase records and deduplication log |
| Title and preamble context | 66 | Phase records marked Context |
| Shared development contract | 8 | Checklist below and each phase's contract review |
| **Total across 66 original files** | **772** | **0 numbered requirements verified during initialization** |

Twelve preamble rows map to multiple phases and appear in each mapped record. The deduplication field sums to 66 removed exact blocks or bullets. The 698 retained content sections are source references and can contain multiple independent requirements or acceptance cases. Some tests and gates are written directly in the numbered prompts.

## Phase 01 additions

The expanded Phase 01 adds 5 owner-reported issues and 39 independent review entries to its 10 formal requirements, 54 entries in total. These are separate from the 772 archived source IDs. Status lives in the [Phase 01 tracking register](phases/01.md#phase-01-tracking-register), and deferred review entries name their later phase there. Batches are listed in the [prompt index](PROMPT_INDEX.md).

The [Prompt 1.2 corrective audit](phases/01.md#prompt-12-corrective-audit) records automated and emulator verification for `ALARM-TIMING-001` and `S01.12`, including the `ALARM-CANCEL-001` regression gate. The unified [5.0.6 prerelease](https://github.com/Iceessence/Planaday/releases/tag/v5.0.6-rc.1) is published. Physical-device acceptance stays open until the owner checks the signed APK.

The owner confirmed full-screen delivery and controls on 5.0.6 and reported excessive gain. The [5.0.7 audio correction](phases/01.md#prompt-12-alarm-audio-correction) records the resulting follow-up. Overall `ALARM-TIMING-001` physical acceptance remains open.

[Prompt 1.4](phases/01.md#prompt-14-server-reliability) tracks first-owner authorization (`AUDIT-001`), browser origins (`AUDIT-002`), packaged version reporting (`AUDIT-006`), and background notifications (`AUDIT-032`). The 5.0.10 verification record separates fixture evidence from owner rollout and live relay checks.

[Prompt 1.5](phases/01.md#prompt-15-server-data-integrity-and-access-hardening) verifies fixes for `AUDIT-004`, `AUDIT-009`, `AUDIT-010`, and `AUDIT-036`, completes the Prompt 1.5 prerequisites of `AUDIT-014` and `AUDIT-035` (preserving their full scope for Phase 10), hardens server transactions and canonical sync validation, and addresses offline Chores completion-delete resurrection and duplicate recurring-occurrence completion in 5.0.11. Live rollout and cross-device owner acceptance remain separate from fixture verification.

[Prompt 1.6](phases/01.md#prompt-16-safe-restore-and-credential-protection) verifies `AUDIT-019` (safe, previewed restore by category) on fixtures. It implements `AUDIT-022` (protected credentials and Android backup rules), verified on fixtures, a packaged emulator and an emulator system backup and restore, with one follow-up open. It advances `S01.04` without closing it, because portable outbox, native state and combined server restore belong to Prompt 1.12. The 54 tracked entries are unchanged. Released in 5.0.12.

[Corrective Prompt 1.6.1](phases/01.md#prompt-161-device-credential-replacement-and-backup-protection) verifies `AUDIT-022` with a vault-first write path, protected Android storage, actual system backup and restore, and server rejection of an older credential after replacement. Additional `AUDIT-019` restore hardening passed fixture and packaged Windows checks. `S01.04` stays in progress for the full portable outbox, native state and combined server restore. The 54 tracked entries are unchanged.

[Prompt 1.7](phases/01.md#prompt-17-offline-artwork-and-synchronized-manual-cover-management) implements and fixture/packaged-verifies `MUSIC-ARTWORK-001` in 5.0.15: durable content-addressed offline artwork, non-destructive backfill/repair and read-only embedded audio cover extraction, validated and EXIF-stripped album/track manual cover overrides synced across devices via immutable SHA-256 blobs, unified UI/Media3/MediaSession artwork resolution, and granular `music_artwork` backup/restore support (excluding regenerable provider caches). `S01.04` remains in progress for Prompts 1.8 and 1.12; the 54 tracked Phase 01 entries are unchanged. Physical-phone, live Navidrome, and Bluetooth/car head-unit acceptance remain open with the owner.

[Prompt 1.8](phases/01.md#prompt-18-cross-device-music-ratings-history-and-device-statistics) implements and fixture/packaged-verifies `MUSIC-SYNC-001` in 5.0.16: shared and optional per-device exact ratings with history and newest-change conflict handling, immutable device-attributed listening events, stable installation identity, a synchronized library registry, persisted device filters across statistics, Wrapped and rating history, a non-destructive migration and backfill with per-device counts, music backup and restore, and older-server compatibility. All ten 31A acceptance tests have automated or packaged coverage except physical Bluetooth, lock-screen and car playback (E4) and the owner's live multi-device run. Device renaming keeps history and stable attribution. The independent Prompt 1.7 review corrections shipped in the same release.

[Prompt 1.9](phases/01.md#prompt-19-collaboration-artist-statistics-and-native-media-preservation) implements `MUSIC-ARTIST-001` using the existing `MUSIC-SYNC-001` events, library identities and rating scopes, plus the existing `MUSIC-ARTWORK-001` media storage. The 54-entry register is unchanged. `S01.04` stays open for Prompt 1.12, and `S08.09` and `S24.08` retain their remaining acceptance work.

[Prompt 1.10A](phases/01.md#prompt-110a-music-playback-and-queue) advances native and web playback, queue recovery, mini-player layout and notification routing. Its playback and data-preservation verification is tracked independently of physical accessories and live-library acceptance. It is published in [v5.0.20-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.20-rc.1).

[Prompt 1.10B](phases/01.md#prompt-110b-high-fidelity-audio-and-role-weighted-credit) implements and fixture/packaged-verifies original-quality streaming and per-route quality selection, Pure Audio and Custom Audio in-place switching, the ten-band equalizer with preamp, built-in and custom presets, automatic clipping protection, single-stage ReplayGain or LUFS loudness normalization, optional compressor and limiter, browser/Windows preloaded transitions and crossfade (with once-counted overlap), six-layer quality information, advanced audio diagnostics, Role-Weighted Credit (2:1) with backward-compatible wire encoding across sync, backup restore and undo, and the 1.10A mobile mini-player keyboard carry-over. Android crossfade is classified as not supported in 1.10B and carried to Phase 04/15 to preserve single-ExoPlayer session/focus/journal authority. Published in [v5.0.22-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.22-rc.1) (unpublished `5.0.21` candidate superseded prior to release). The 54-entry Phase 01 register is unchanged, `S01.04` remains open for Prompt 1.12, and physical hardware, output-device and owner-library acceptance remain external.

[Prompt 1.10C](phases/01.md#prompt-110c-software-updates-and-the-verified-release-channel) adds owner-requested software updates in 5.0.23 without closing any archived source ID: authenticated release metadata (offline root key, release key, expiry, replay and rollback protection), Settings → Software Updates, the Android and Windows updaters, the `:verified` Docker tag with one-click Dockge Update, the promotion workflow with dry runs, weekly re-signing and partial-promotion recovery, and the owner-selected developer policy in `AGENTS.md`. Verified on automated, emulator, packaged-runtime, isolated Dockge and live-channel levels ([verification](TESTING_AND_VERIFICATION.md#prompt-110c-verification)); physical devices and the production Dockge change remain owner acceptance. Phase 30 release and Phase 29 administration requirements stay open and extend this channel.

[Prompt 1.10](phases/01.md#prompt-110-unified-connection-manager-secure-endpoint-management-and-automatic-failover) implements and fixture/packaged-verifies `S01.05`, `S01.06`, and Navidrome failover acceptance in 5.0.18: a centralized **Unified Connection Manager** across Planaday Sync, Backup/Storage, Navidrome, Home Assistant, Ollama/AI, GPU OCR, Image Processing, Notifications/ntfy Relay, Metadata, and custom services; isolated multi-endpoint CRUD without cross-overwrite; bounded timeouts, exponential backoff, active-route caching, safe auto-failback without flapping, live SSE/WebSocket/stream failover without duplicating listens or interrupting offline playback, server/service identity verification with mismatch quarantine and zero-credential-leak protection, dedicated `planaday-connection-diagnostics` IndexedDB storage, restore-safe connection isolation, and route-aware status indicators. The 54-entry register is unchanged. `S01.04` remains open for Prompt 1.12; genuine physical off-LAN cellular/Tailscale failover and live integration acceptance remain external. The independent review corrected Planaday identity verification, re-verification after network changes, single-attempt third-party writes, failback timing and diagnostics in [v5.0.19-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.19-rc.1) ([record](phases/01.md#prompt-110-independent-review-and-5019-corrections)). `S01.05` and `S01.06` stay fixture-verified pending that owner acceptance.

## Phase 02 protection additions

The protection assignments `2.4.1A1`–`2.4.1A11` (inserted December 7, 2026 as `5.1.8`–`5.1.18`; from `2.4.1A2` one patch later since GOV-2026-12-07) and maintenance assignment `2.4.1A1-M1` (`5.1.9`) add requirements without replacing any of the 772 archived source IDs or the Phase 02 supplemental groups. Their IDs, statuses and evidence are kept in [`release/policy/requirements.json`](../../release/policy/requirements.json) and rendered as the [requirements matrix](REQUIREMENTS_MATRIX.md), which the release policy gate checks. A requirement there is never closed by documentation alone.

## Tracking work against the prompt

- Use the authorized numbered prompt as the implementation scope. Walk every workstream and its completion gate alongside the phase record's source IDs. Create subentries for independently verifiable requirements or acceptance cases under the same ID. Track prompt-only criteria by their exact heading or numbered item.
- Begin actionable rows at **Pending**. Use **In progress**, **Implemented**, **Verified**, **Blocked**, or **Deferred** as evidence changes. Record an exact blocker, deferred phase, or approved scope decision with its evidence. **Context** rows remain traceable reference material.
- Before marking a row verified, record the exact behavior completed, source files and commits, test method and outcome, and any unverified platform or edge case. A passing general suite provides baseline evidence. A verified row requires evidence for its applicable acceptance criteria.
- Where requirements overlap, reuse the implementation and retain each applicable regression check. Apply the [GitHub release procedure](GITHUB_RELEASE_MANAGEMENT.md) before marking a phase complete.

## Shared contract for every phase

| Source ID | Original section |
| --- | --- |
| S01.01 | Development instructions |
| S02.01 | Development continuity |
| S03.01 | Development continuity |
| S04.01 | Development continuity |
| S05.01 | Development continuity |
| S06.01 | Development continuity |
| S07.01 | Development continuity |
| S08.01 | Development continuity and final objective |

Confirm these checks in the active phase record.

- [ ] Start from the synchronized existing code and inspect the current product, tests, and phase records.
- [ ] Preserve app and storage identities, data, accounts, sessions, settings, integrations, stored credentials, customizations, and earlier work.
- [ ] Reuse common systems and implement functional behavior for applicable Android and desktop environments.
- [ ] Verify migrations on safe copies with backups and a rollback procedure where applicable.
- [ ] Record actual verification, measurements, remaining work and limitations. Keep private data and credentials out of commits and evidence.
- [ ] Complete the applicable version, changelog, GitHub synchronization, build, release, and artifact checks.
- [ ] Obtain explicit authorization before destructive or irreversible production changes and wait for the owner's next prompt.
