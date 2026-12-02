# Planaday development handoff

## Active handoff

Updated December 1, 2026 (Pacific time) after Prompt 1.2 implementation, verification, and the 5.0.5 unified release.

| Field | Value |
| --- | --- |
| Active prompt | None. Prompt 1.2 is implemented, verified automatically and on an API 36 emulator, and released in [v5.0.5-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.5-rc.1). Physical-phone acceptance is pending the owner. |
| Next prompt | **1.3, Windows storage identity and Android upgrade reliability.** The owner authorizes it separately. |
| Source prompt path | `docs/development-program/private/phase-01/Prompt_1.03_*.md` (local only). Prompt 1.2 used `Prompt_1.02_*.md`. |
| Requirement IDs | Implemented in 1.2 (awaiting owner physical-phone acceptance): ALARM-TIMING-001, S01.12. Next: AUDIT-018, S01.02, S01.03, S30.11, S24.08 |
| Branch | `main`, upstream `origin/main`, the permanent branch since December 1, 2026. `codex/planaday-prompt-01` is kept as history. |
| Starting commit | `06e961bb9d03f5e0f40f08b904f887250bbab083` |
| Implementation commit | `0845b5ccca088d92f87df7129ae9bb950f6dc1d9` (v5.0.5 release source for Android, Windows and Docker). |
| Version | 5.0.5, published as [v5.0.5-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.5-rc.1): Android 5033, Windows portable, Docker `sha256:cd7a31db6642050ee017a5fb178aed35a52494ff5b5bf6ba9b093f53068402f9`. Next release 5.0.6. |
| Modified files | See the [Prompt 1.2 record](phases/01.md#prompt-12-record) |
| Completed | `USE_FULL_SCREEN_INTENT` + native `PlanadayAlarmActivity` lock-screen wake/controls, WakeLock handoff protection, ledger v2 (v1 backward-compatible) with signed receiver/notification/full-screen/audio timing telemetry & OS `getNextAlarmClock()` evidence, degraded inexact-fallback warnings & permission-change re-arming, offline custom alarm sound caching, monotonic `ELAPSED_REALTIME_WAKEUP` countdown timers + in-session monotonic tracking, DST fall-back overlap deduplication, 1s foreground alarm polling, full S01.12 Android permission diagnostics & Settings shortcuts, honest Windows/web alarm limits |
| Partial | Physical-phone overnight Doze, lock-screen wake, custom-sound, and permission acceptance for ALARM-TIMING-001 and S01.12 remain for the owner's device (and repeat in 1.14). |
| Outstanding | Owner physical-phone acceptance of Prompt 1.2 (v5.0.5 / Android 5033); live two-client 1.1 checks carried to 1.14. |
| Tests | 365 tests in 48 files (including 58 JVM ledger checks). API 36 emulator real-time suite passed across foreground, locked+process-killed full-screen wake, Deep Doze+airplane mode, Battery Saver+custom WAV+15s ramp, restricted full-screen fallback, monotonic timer, suppressed late deleted callback, exact-alarm deny/restore, and real reboot recovery. [Details](TESTING_AND_VERIFICATION.md#prompt-12-verification) |
| Builds | TypeScript client & server, Vite web & server build, local SDK 36 debug APK, hosted signed Android APK 5033, hosted Windows portable 5.0.5, hosted Docker `linux/amd64` 5.0.5 (169/169 isolated checks). |
| Main transition | Completed with owner approval. All work continues on `main`. [Record](GITHUB_RELEASE_MANAGEMENT.md#transition-record) |
| GitHub Actions | Passed at `0845b5ccca088d92f87df7129ae9bb950f6dc1d9`: [native packaging](https://github.com/Iceessence/Planaday/actions/runs/46788221187) (signed Android 5033, Windows portable) and [Docker test & publish](https://github.com/Iceessence/Planaday/actions/runs/46788224832) (169/169 checks, anonymous pull verified). |
| Release | [v5.0.5-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.5-rc.1). All 6 assets verified anonymously against `SHA256SUMS.txt`. |
| Data preservation | No Dexie, SQLite, or sync protocol version change. Ledger format v2 reads 5.0.4 format v1 seamlessly. Permanent Android signer `b380fd46…28c9` and `com.dayplana.planner` preserved. |
| Blockers | None for 1.3. Physical-phone acceptance of 1.2 requires the owner's Android phone. |
| Owner actions | Update Docker, Windows, and Android from [v5.0.5-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.5-rc.1), run the Prompt 1.2 physical-phone timing/full-screen/permission checks, and authorize Prompt 1.3. |

Update this table after every task with the same fields, and record the exact next step. Keep security detail in the private folder.

## Current checkpoint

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
