# Planaday development handoff

## Active handoff

Updated December 2, 2026 (Pacific time). **Prompt 1.6 — Safe restore, protected credentials and migration diagnostics** (with the independent Prompt 1.5 review) is implemented, verified and published as the unified prerelease [v5.0.12-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.12-rc.1). Prompt 1.7 requires separate owner authorization.

| Field | Value |
| --- | --- |
| Active prompt | Prompt 1.6 is complete for implementation, verification and publication. `AUDIT-019` is verified fixed on fixtures. `AUDIT-022` is implemented and verified, with one follow-up open in the local register. `S01.04` stays in progress for 1.12. [Phase record](phases/01.md#prompt-16-safe-restore-and-credential-protection) |
| Branch and baseline | `main` tracks `origin/main`. Application release source `a2730f560dd387de4625de597647e718215127f8`. The records and `PREVIOUS_IMAGES` updates follow it. |
| Versions | 5.0.12, Android version code 5059. Previous release [5.0.11 (Android 5054)](https://github.com/Iceessence/Planaday/releases/tag/v5.0.11-rc.1). |
| Verification | All of the following passed. [Verification](TESTING_AND_VERIFICATION.md#prompt-16-verification)<br>• 562 automated tests in 67 files, plus 3,425 JVM gain and 73 JVM ledger checks.<br>• Both typechecks and the production build.<br>• Signed API 36 in-place upgrade 5054 → 5059: the sign-in migrated and sync was still authenticated.<br>• An emulator Android system backup and restore, which asked for sign-in again without a reset.<br>• Isolated Windows 5.0.11 → 5.0.12 (11/11 checks).<br>• Docker 555/555 isolated checks and an anonymous pull. |
| Compatibility | No Dexie, SQLite schema-version or sync protocol change. The additive server tables `blob_record_refs` and `server_migrations` come from the 1.5 review. All of these carry forward: accounts, server ID, sync epoch, package `com.dayplana.planner`, the permanent signer, both storage origins and the native vault alias. Rolling a client back to 5.0.11 asks for sign-in again, and the data is kept. |
| Release | [v5.0.12-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.12-rc.1): signed Android (5059), Windows portable and metadata. Docker `ghcr.io/iceessence/planaday@sha256:106f163028a939db4a3d76f06bc47526e8458d99ad19d86cd44e69e266bb4e3b` (`:5.0.12`, `:sha-a2730f5`). `5.0.12` is added to `PREVIOUS_IMAGES`. The production stack and registry `latest` were untouched. |
| Owner actions | 1. Follow the Dockge update and rollback steps in the release notes (server first).<br>2. Update Windows and install APK 5059 in place.<br>3. Check that each device stays signed in, and look at Settings → Storage diagnostics, where "Credential storage" should read protected.<br>4. Optional: try Backup & Export → "Choose backup to preview" with a recent backup.<br>5. Decide on the local `AUDIT-022` follow-up.<br>6. Authorize Prompt 1.7 separately.<br><br>Earlier physical-phone, live relay and Chores acceptance checks remain open. |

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
