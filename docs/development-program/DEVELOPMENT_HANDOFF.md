# Planaday development handoff

## Active handoff

**Corrective Prompt 1.6.1 — Device credential replacement and backup protection** is implemented, verified on isolated fixtures and published as the unified prerelease [v5.0.13-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.13-rc.1). Prompt 1.7 requires separate owner authorization.

| Field | Value |
| --- | --- |
| Active prompt | Prompt 1.6.1 complete for implementation, verification and publication. `AUDIT-022` is verified fixed on packaged backup and restore fixtures. The additional `AUDIT-019` hardening is verified. `S01.04` stays in progress for 1.12. [Phase record](phases/01.md#prompt-161-device-credential-replacement-and-backup-protection) |
| Branch and source | `main` tracks `origin/main`. The tag and all three application artifacts use `9d6019d784cf9005c8a3fea085b3064f2822ac52`; records follow that commit. |
| Versions | 5.0.13, Android 5063. Previous release [5.0.12, Android 5059](https://github.com/Iceessence/Planaday/releases/tag/v5.0.12-rc.1). |
| Verification | 573 automated tests, 3,425 JVM gain and 73 ledger checks, both typechecks and builds. Android in-place upgrades and genuine system backup and restore passed. Windows passed in-place replacement, missing-vault recovery and packaged restore. Docker release verification passed 645/645. The expanded post-release matrix passed 698/698, and the native follow-up passed. All six public assets passed anonymous download and checksum verification. [Verification record](TESTING_AND_VERIFICATION.md#prompt-161-verification) |
| Compatibility | The Android package, permanent signer, Keystore alias, native storage origins, server ID, epoch and sync protocol carry forward. SQLite adds an authorization metadata table. Current-data server rollback to 5.0.12 keeps replaced sign-ins refused. A pre-replacement database restore needs isolated revocation before clients reconnect. [Recovery procedure](CREDENTIAL_STORAGE.md#rollback-and-server-restore-restrictions) |
| Release | [v5.0.13-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.13-rc.1) includes Android 5063, Windows portable and metadata. Docker `ghcr.io/iceessence/planaday@sha256:582b35930705564750cb18009e7f0a0d03887a93b072fb87f9db617fddbca22d` (`:5.0.13`, `:sha-9d6019d`). Both 5.0.12 and 5.0.13 are in `PREVIOUS_IMAGES`. Registry `latest` retained its existing digest. Production rollout remains with the owner. |
| Owner actions | Update Dockge, Windows and Android in that order. Check Storage diagnostics and use **Replace sign-in** over HTTPS on each affected device. Revoke unused authorizations and retire any outdated relay access at its provider. Check the live relay and physical devices. Prompt 1.7 awaits separate authorization. |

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
