# Planaday development handoff

## Active handoff

Updated December 2, 2026 (Pacific time). Prompt 1.3 was independently verified (four corrections) and corrective batch **Prompt 1.3A — Chores functionality repair** is implemented and verified automatically for **5.0.9**. The unified 5.0.9 prerelease follows the signed build, emulator upgrade and Windows checks. Do not begin Prompt 1.4 until the owner authorizes it.

| Field | Value |
| --- | --- |
| Active prompt | Prompt 1.3 independent verification and Prompt 1.3A (Chores). [1.3A record](phases/01.md#prompt-13a-record) · [1.3 verification](phases/01.md#prompt-13-independent-verification) |
| Branch and baseline | `main` tracks `origin/main`. Starting point `24ac6b2` (5.0.8 records). |
| Versions | 5.0.9 candidate (Android version code assigned by the signed CI build). Previous release [5.0.8 (Android 5044)](https://github.com/Iceessence/Planaday/releases/tag/v5.0.8-rc.1). |
| Verification | 486 automated tests in 58 files, client/server type checks, web and server builds passed. [Prompt 1.3A verification](TESTING_AND_VERIFICATION.md#prompt-13a-verification). Signed upgrade with chore fixtures, Windows portable checks and Docker checks are recorded there when complete. |
| Compatibility | No Dexie, SQLite or sync protocol change; new chore fields are optional. Package `com.dayplana.planner`, permanent signer, WebView origin `http://localhost` and Windows origin `http://127.0.0.1:41932` preserved. |
| Release | Unified 5.0.9 prerelease (`v5.0.9-rc.1`) pending verification. No Docker `latest`, no deployment. |
| Owner actions | After release: install 5.0.9 in place on the phone, check Chores (Done on another date, Change due date, History, forms and keyboard), Windows portable update, and the open alarm listening / overnight checks. Authorize Prompt 1.4 separately. |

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
