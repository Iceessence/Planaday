# Planaday development handoff

## Active handoff

Updated December 1, 2026 (Pacific time) after Prompt 1.1 acceptance and the 5.0.4 release.

| Field | Value |
| --- | --- |
| Active prompt | None. Prompt 1.1 is complete and released. |
| Next prompt | **1.2, Exact alarm timing, full-screen delivery and Android permissions.** The owner authorizes it separately. |
| Source prompt path | `docs/development-program/private/phase-01/Prompt_1.02_*.md` (local only). Prompt 1.1 used `Prompt_1.01_*.md`. |
| Requirement IDs | Done here: ALARM-CANCEL-001. Next: ALARM-TIMING-001, S01.12 |
| Branch | `main`, upstream `origin/main`, the permanent branch since December 1, 2026. `codex/planaday-prompt-01` is kept as history. |
| Starting commit | `f92af4c4f2bb11c0b009212ca50c5079edb71524` |
| Implementation commit | `5896a33c65c4905bcd97a1975cfbf2b88d3ee114`. Later commits are documentation. |
| Version | 5.0.4, published as [v5.0.4-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.4-rc.1): Android 5031, Windows, Docker `sha256:fc101d4f45373b4130de8b6d2d5c507ead0637694b16023851d31f41ce7be0bb`. Next release 5.0.5. |
| Modified files | See the [Prompt 1.1 record](phases/01.md#prompt-11-record) |
| Completed | Cancellation authority, durable native list, receiver checks, boot and update recovery, trash, restore, snooze, ringing, backup, sync and server guards, diagnostics, Enable switch repair |
| Partial | Cross-device cancellation with live clients is carried to 1.14. Restricted permission states belong to 1.2. |
| Outstanding | Owner approval of the [main transition](GITHUB_RELEASE_MANAGEMENT.md#main-branch-transition). Live two-client run of tests 9 and 10 in 1.14. |
| Tests | 358 tests in 47 files. Emulator 30/30. [Details](TESTING_AND_VERIFICATION.md#prompt-11-verification) |
| Builds | TypeScript, web and server passed. Debug Android built locally. |
| GitHub Actions | Passed at `5896a33c65c4905bcd97a1975cfbf2b88d3ee114`: [native packaging](https://github.com/Iceessence/Planaday/actions/runs/46766360861) (signed Android 5031, Windows portable) and [Docker build only](https://github.com/Iceessence/Planaday/actions/runs/46766365074) (nothing published). Artifacts expire March 1, 2027. |
| Release | [v5.0.4-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.4-rc.1). From now on every application change is released under the [unified procedure](GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure). |
| Data preservation | No schema version change. In-place emulator update kept the fixture alarms. |
| Blockers | None for 1.2 |
| Owner actions | Update the server, Windows and Android from the release notes when ready. Approve or decline the main transition proposal. Authorize 1.2. |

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
