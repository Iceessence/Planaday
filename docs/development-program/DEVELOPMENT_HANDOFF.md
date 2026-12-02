# Planaday development handoff

## Active handoff

Updated December 2, 2026 (Pacific time). **Prompt 1.5 — Server data integrity and access hardening** is implemented, verified on disposable fixtures and published as the unified prerelease [v5.0.11-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.11-rc.1). Prompt 1.6 requires separate owner authorization.

| Field | Value |
| --- | --- |
| Active prompt | Prompt 1.5 complete for implementation, fixture verification and publication. Production rollout and live acceptance are with the owner. [Phase record](phases/01.md#prompt-15-server-data-integrity-and-access-hardening) |
| Branch and baseline | `main` tracks `origin/main`. Application release source `7c3fd7c0c0206e71e36629a7b4e30b0fcb8ea697`; records and `PREVIOUS_IMAGES` update follow it. |
| Versions | 5.0.11, Android version code 5054. Previous release [5.0.10 (Android 5051)](https://github.com/Iceessence/Planaday/releases/tag/v5.0.10-rc.1). |
| Verification | 513 automated tests in 60 files (15 new Prompt 1.5 regressions), 3,425 JVM gain and 73 JVM ledger checks, both typechecks and production builds, production CLI smoke check, signed API 36 upgrade from code 5051 to 5054, isolated Windows portable 5.0.10 → 5.0.11 upgrade, 502/502 Docker release checks (including 5.0.10 upgrade/rollback/restore), anonymous GHCR verification, and six anonymous release downloads. [Verification](TESTING_AND_VERIFICATION.md#prompt-15-verification) |
| Compatibility | Additive SQLite tables (`workspaces`, `blob_access`) with deterministic legacy migration, plus optional chore payload fields (`deletedCompletions`, `occurrenceKey`). Existing accounts, sessions, server ID, sync epoch, records, legacy attachments, Dexie 3, sync protocol 2, package `com.dayplana.planner`, permanent signer and both native storage origins carry forward. The 5.0.10 server rollback was verified on its upgraded fixture (rolling back reverts Prompt 1.5 enforcement until upgraded again). |
| Release | [v5.0.11-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.11-rc.1) includes signed Android (5054), Windows portable and metadata. Docker `ghcr.io/iceessence/planaday@sha256:395a9ff2b9483a1a05536986a4eeb8ef0baff4e155f8b0db94c74e7700607864` (`:5.0.11`, `:sha-7c3fd7c`). `5.0.10` and `5.0.11` are in `PREVIOUS_IMAGES`. The production stack and registry `latest` were untouched. |
| Owner actions | Follow the Dockge update and rollback instructions in the release notes (server first), then update Windows and install APK 5054 in place. Verify `/api/health` readiness, preserved `serverId`/`syncEpoch`, and multi-device sync/Chores acceptance on live devices. Earlier physical-phone alarm listening, overnight idle, live ntfy relay, and Chores form checks remain open. Authorize Prompt 1.6 separately. |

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
