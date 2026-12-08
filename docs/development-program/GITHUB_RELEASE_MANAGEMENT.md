# GitHub synchronization and release management

Owner requirements added November 30, 2026, and the [unified release procedure](#unified-release-procedure) added December 1, 2026. Apply them across the 32 phases, subsequent verification prompts, fixes, and future Planaday updates. The repository is [Iceessence/Planaday](https://github.com/Iceessence/Planaday) and the verified default branch is `main`. Confirm the appropriate development and designated release branches for the active phase.

At initialization, GitHub `main` pointed to `0345fd29a6dc9ec5b25ce4deff0ed1f50fad9dd2`. The annotated `v5.0.0` tag resolved to earlier commit `d11d18be5231ff95e40d30110825bf8b6de4d9ff`. GitHub listed the historical [planner release](https://github.com/Iceessence/Planaday/releases/tag/planner), whose tag pointed to `ed15cadf89818fcde5d8d29dab30c7af531219e9`. For future release provenance, check both the tag and the artifact's workflow source commit.

## Before work

1. Verify the GitHub repository and fetch from its correct `origin`.
2. Review the current branch and upstream, application version, commit history, and staged, unstaged, and untracked files. Compare local and remote commits.
3. Synchronize with the appropriate branch while preserving existing local and remote changes. Resolve conflicts with the affected functionality and verification in view.

An OAuth credential that can push source may still require the `workflow` scope to push modified files in `.github/workflows/`. If GitHub explicitly rejects a workflow-changing push, the repository owner can approve `gh auth refresh --hostname github.com --scopes workflow`. Confirm the scope in `gh auth status` and rerun the normal branch push. [GitHub OAuth scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) · [GitHub CLI refresh](https://cli.github.com/manual/gh_auth_refresh)

## During work

- Commit meaningful, functional increments with clear messages that reference the active phase. Include relevant migrations, tests, documentation, and implementation records.
- Keep passwords, API keys, signing keys, credentials, and sensitive user data out of commits, build evidence, and artifacts.
- Preserve existing GitHub Actions workflows and improve them where the active work requires it. Force-pushes, branch deletion, and history overwrites require explicit authorization.

## Verify and publish after a phase

1. Run all applicable automated tests and regression checks. Record exact commands, tested commits, results, and platform or environment limitations.
2. Update the application version under the existing release convention, the changelog, the release notes, and the permanent progress record. Reconcile `package.json`, `package-lock.json`, `desktop/package.json`, [release identity](../../src/core/releaseInfo.ts), the [app changelog](../../src/data/changelog.ts), and the [repository changelog](../../CHANGELOG.md). Record any schema or protocol changes separately. Keep Android's installed package and signing lineage compatible and ensure the generated version code advances relative to the distributed build.
3. Commit verified changes and push to the appropriate GitHub branch. Merge into the designated release branch when permitted and when required checks pass. Verify the remote commit and the resulting release commit directly against GitHub.
4. Run and monitor the applicable [native packaging workflow](../../.github/workflows/build-apps.yml) and [Docker publishing workflow](../../.github/workflows/docker-publish.yml). Verify the run's `headSha` and conclusion, and retain the URLs. Current workflows run on pushes to `main` and support manual dispatch. Verify candidate Docker images with the manual `publish=false` setting so testing leaves current registry tags alone. The native workflow builds a signed Android APK when its signing secrets and expected certificate are configured, with a separate debug test artifact. Use an upgrade-compatible signed APK for update distribution and record signing or other build blockers.
5. Build the applicable Android APK, desktop package, server component or image, and other phase artifacts through the existing pipelines. Record filenames, hashes or image digests, and version and revision identifiers. Verify in-place compatibility for the applicable upgrade paths.
6. Publish an updated GitHub Release for each successfully verified development phase, with release notes and applicable installation files. Use prerelease status when appropriate. Verify the release tag targets the verified source commit and that the linked assets are accessible and match the artifacts built from that commit.
7. Update permanent development records with the release, checks and asset URLs. Record any remaining authentication, permission, signing, or external dependency blocker. A required failed workflow, broken build, or unverified applicable release gate keeps the phase incomplete. Publishing a GitHub Release does not grant production deployment or migration authorization.

## Unified release procedure

Owner policy from December 1, 2026. It applies to Codex, Claude Code and Antigravity, to the remaining Phase 01 sub-prompts, Prompts 02–32, bug fixes and later updates. The owner then updates the Android phone, the Windows computer and the Dockge server together.

**When.** After every verified implementation batch or fix that changes the application, publish all three platforms. Audit-only and documentation-only changes do not require a release. If an artifact cannot be published safely, record the exact blocker in the phase record and the report.

**Versions.** Phase 01 uses the next unused `5.0.x` patch until Prompt 1.14 completes Consolidated Prompt 01 at `5.1.0`. Completed Consolidated Prompts 02–31 release as `5.<prompt>.0`. Prompt 32 completes the program at `6.0.0`. Intermediate sub-prompts and fixes increment the patch of the last completed milestone. For example, the sequence `5.1.9` → `5.1.10` stays in the Prompt 01 series until Prompt 02 completes at `5.2.0`. Set `versioning.completedConsolidatedPrompt` in [release configuration](../../release/release-config.json) in the milestone release commit. Preflight checks the configured series, milestone order, occupied tags, and historical Docker baselines. Reconcile `package.json`, both lockfiles, `desktop/package.json`, [release identity](../../src/core/releaseInfo.ts), and both changelogs. The Android version code comes from the workflow run number and the channel sequence comes from the last signed manifest. Both increase independently of the application version. Use prerelease tags `vX.Y.Z-rc.N`.

The [release controller](../../scripts/release/release.mjs) checks GitHub's real state. After an interruption, run `npm run release:status` and follow the next action. The controller reads the Verified document at the current channel commit, so branch URL caching cannot suggest repeating a completed promotion. An occupied milestone must finish from its original accepted candidate. If that candidate cannot be recovered, record the conflict for the owner before choosing a replacement version.

| Step | Action and check |
| --- | --- |
| 1. Verify | Run typecheck, the complete suite, the build and the batch's own platform checks. Restore the benchmark evidence file. Run `npm run release:preflight`: it checks version agreement across all files, the Android and Windows settings in [release-config.json](../../release/release-config.json), workflow literals and action pins, the Docker labels and base pins, the [baseline manifest](../../release/docker-baselines.json), the [assertion inventory](../../release/verification/docker-assertions.json) and the channel inputs. `-- --release` adds the online checks (tag and image version unused, every published image in the manifest, signer variable, secret names). |
| 2. Commit | Commit the version change with the code. Push and confirm the remote commit. This commit is the release source for all three platforms. |
| 3. Prepare candidates | `npm run release:start` obtains successful Android, Windows and Docker candidate runs for one commit. It dispatches missing workflows with `require_signed_apk=true` for native and `publish=false` for Docker. `-- --dry-run` previews dispatches. `npm run release:wait -- --run <id>` waits for each run. Docker keeps the checksummed candidate archive and the passing fail-closed summary for publication. |
| 4. Accept and publish the server image | Test the signed APK and packaged Windows executable. Run applicable integration acceptance. Write an evidence JSON object whose `android`, `windows` and `integrations` keys each hold a `status` and a concise, public-safe `evidence` string. Use `passed` for successful checks and `not-applicable` only for integrations outside the change's scope, with the reason. Run `npm run release:accept -- --native-run <id> --docker-run <id> --prompt <n> --checks <file>` and push the generated record. `npm run release:start -- --publish-image` dispatches Docker publication. The workflow requires the acceptance record, both successful runs for the same commit, and matching attempt numbers and artifact IDs and hashes. It also independently checks the workflow, verification policy, image ID and archive hash before it publishes. It reuses the exact verified candidate and pulls the result back anonymously. During recovery, it skips any existing matching tag and refuses tags naming a different image. |
| 5. Check artifacts | `npm run release:assemble -- --native-run <id> --docker-run <publish run id> --prompt <n> --out <dir>` downloads the accepted native artifacts, verifies their source, signer and available checksums, and checks the Docker publication facts and verified image identity. It writes the assets with `SHA256SUMS.txt`. Since Prompt 2.4.1A1 they include `capability-manifest.json`, the capability manifest of the exact source commit, described with its SHA-256 in `provenance.json` ([capability baselines](CAPABILITY_BASELINES.md)). |
| 6. Release | `npm run release:publish -- --dir <dir> --notes-file <md>` first runs the trusted policy gate (`scripts/policy/policy-gate.mjs --mode release`: capabilities against the Verified and cumulative baselines, the append-only baseline index, and CI evidence read from GitHub for the exact source commit). It then creates `vX.Y.Z-rc.N` with `--target <release commit> --prerelease` and refuses an existing tag (`-- --dry-run` first). Assets: `Planaday-X.Y.Z-Android-<code>.apk`, `Planaday-X.Y.Z-Windows-x64-Portable.exe`, `android-build-info.txt`, `docker-image.txt`, `capability-manifest.json` (from 5.1.8), `provenance.json` and `SHA256SUMS.txt`. |
| 7. Release notes | Changes, downloads, image digest, certificate, update order, Dockge steps with the digest, Windows steps, Android steps, compatibility and rollback, verification by level, the owner's physical-device testing status (pending until the owner has tested; `release:publish` refuses notes that do not state it), known limits. Use [v5.0.23-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.23-rc.1) as the template (it also separates the six standard assets from the updater metadata). Keep unresolved review detail out. |
| 8. Verify publication | `npm run release:verify -- --tag vX.Y.Z-rc.N` downloads every asset without signing in, checks `SHA256SUMS.txt`, the tag commit and the registry digest and labels. |
| 9. Channel input | Commit `release/channel/inputs/X.Y.Z.json` with the reviewed summary, compatibility, tested upgrade paths, migration, backup, limitations and `physicalDeviceTesting` (`{"status": "pending", "notes": [...]}` until the owner has tested on devices) ([format](../../release/channel/README.md)). List only upgrade paths that were actually tested. A pending status becomes the first limitation in the signed manifest, so the app shows it. Since GOV-2026-12-07 the input also carries `releaseNotes` (added, improved, fixed, known issues) and the AI Verified `verification` report, written only from recorded evidence, with the level of each section (automated, CI, simulated, emulator, packaged; the owner's physical-device section stays pending) ([release governance §3](RELEASE_GOVERNANCE.md#3-ai-verified-requirements)). |
| 10. Promote | Part of every release, automatically, under the owner policy of Prompt 1.12 as amended by GOV-2026-12-07 ([release governance](RELEASE_GOVERNANCE.md)): no human approval. `npm run release:promote -- --tag vX.Y.Z-rc.N` verifies the published files anonymously, requires the channel input on GitHub `main` with its `physicalDeviceTesting` status, then runs the policy gate in `promote` mode against the records on `origin/main` (the AI Verified gate: CI evidence, capabilities, policy monotonicity, acceptance record, verification report, limitations). Only if that passes does it dispatch **Promote Verified Update Channel** with `dry_run=true`, watch it once, then dispatch `dry_run=false` and watch that. The workflow's own `ai-verified` job runs the same gate before its `promote` job. (History: from Prompt 2.4.1A1 until the amendment, the real run waited for an independent approval on the `verified-promotion` environment. That is now optional and applies only when the governance record requires it; [repository protection](REPOSITORY_PROTECTION.md).) The workflow re-checks the release, signs the manifest with the release key, advances `ghcr.io/iceessence/planaday:verified` to the release digest, publishes `channels/verified.json` on the `update-channel` branch, verifies both anonymously and attaches the signed document to the release. A promotion never builds, never moves a version tag or `latest` and never deploys. If the dry run stops, nothing was published: fix the cause in a new commit and run `release:promote` again. `-- --dry-run-only` stops after the dry run. |
| 11. Records | Record the capability baseline of the promoted release: `node scripts/policy/baseline.mjs record --tag vX.Y.Z-rc.N` (append-only; never for an unpublished version). Add the new image to [release/docker-baselines.json](../../release/docker-baselines.json) (version, digest, classification, `setupCodeRequired`, scenarios) so the next release tests the upgrade from it; preflight refuses a published image missing from the manifest. Confirm an installed app of the previous verified release offers the new one in Settings → Software Updates. `npm run release:checkpoint` writes `release/checkpoints/X.Y.Z.json`. Update the phase record, progress ledger, handoff, prompt index and [release checkpoints](RELEASE_CHECKPOINTS.md). |

**Step 11 records commits (corrected in Prompt 2.4.1A2, 5.1.10).** A records commit that keeps the Verified release's version may record that release's own baseline, but only when the entry's tag, source commit and SHA-256 match the manifest the policy gate regenerates from the Verified tag ([D-A2-002](DEFECT_INVENTORY.md#d-a2-002-the-push-ci-of-every-records-commit-after-a-promotion-failed-its-capability-gate)). The gate runs its trusted code from the Verified tag, so the correction applies from the records commit of 5.1.10 onward. Before that:

**Known gap in step 11 (5.1.8 and 5.1.9).** The push CI of a records commit made after a promotion fails its `capability-gate` job; every other job passes. The policy gate's report mode judges a commit by its package version, which is still the promoted version. If the commit records that version's baseline, the gate refuses it ("a release never records its own baseline"); if not, it refuses it with "No recorded baseline for the Verified release". This happened at `c7b8c8c` (5.1.8, run 47965043551) and at `dd2bf9d` (5.1.9, run 48006546244, where an unrelated audit timing collision also failed two interaction-audit shards; see [known issues](KNOWN_ISSUES.md)). The next version's source commit clears it, because a candidate may record baselines of earlier versions. The rule is correct for release candidates. Recognizing post-promotion records commits changes the trusted policy gate (`scripts/policy/**`, a protected path), so it is left for a reviewed follow-up ([known issues](KNOWN_ISSUES.md)). Do not hide the failure by skipping step 11.

Never move a published version tag, delete or replace release files, or publish Docker `latest`. A release never deploys anything. The owner updates the server.

### Physical-device testing and defective releases

Owner policy from Prompt 1.12 (December 4, 2026), for every later release during the current development phase:

- A release is available in the app once every mandatory engineering gate has passed: automated tests, security checks, signed and packaged Android and Windows builds, applicable integration checks and the fail-closed Docker gate. The owner's physical-device acceptance is not a precondition.
- Since GOV-2026-12-07 the owner can record their own testing of a release in the app as **Personally Verified** (from 5.1.9). It is optional, never blocks anything, and only the owner's own action in the app creates it; AI developers never create or claim it ([release governance §1](RELEASE_GOVERNANCE.md#1-two-verification-levels)).
- The owner tests on physical devices after publication. Until then, the release notes and the channel input say that physical-device testing is pending, with what remains to test. Never describe untested behavior as passed.
- If the owner (or anyone) finds a defect, revert or fix the defective code and publish a higher, corrective version through the same procedure. Never move or replace a published tag, release, asset or image. Every earlier release stays available for recovery, and the verified channel never moves backward: a corrective release is always a newer version.
- Signature verification, checksums, provenance, anti-rollback floors and the permanent Android signer are never relaxed. Promotion never deploys the server; the owner presses Update in Dockge.

### First release using the optimized pipeline

Prompt 1.11 used the controller to publish [5.0.31](https://github.com/Iceessence/Planaday/releases/tag/v5.0.31-rc.1) from one source commit. Release preflight caught version mismatches during preparation and rejected a historical baseline without a positive scheduling weight. The kept 5.0.30 Docker image was added to the historical matrix before publishing its replacement. The 5.0.31 publication run reused the passing workflow's image archive and assertion inventory, checked the signed native run for that source, and published the tested image. The controller assembled and anonymously re-downloaded the standard assets. Elapsed time from the corrected source CI start to public prerelease was 1,043 seconds, including local packaged and production acceptance. [Checkpoint](RELEASE_CHECKPOINTS.md#prompt-111--5031) · [CI timings](PERFORMANCE_BASELINE.md#5031-ci-and-docker-publication)

The release-records CI exposed a planning test whose fixture version was fixed at 5.0.30. The fixture now uses a version above the latest baseline while retaining the older-candidate, missing-result, and identity-mismatch checks. The production verifier and assertion inventory were retained.

### Release assets and updater metadata

Every release carries the **six standard assets**: the signed Android APK, the Windows x64 portable executable, `android-build-info.txt`, `docker-image.txt`, `provenance.json` and `SHA256SUMS.txt`. `SHA256SUMS.txt` lists the other five.

A promoted release also carries **updater metadata**, added by the promotion workflow and never by hand: `planaday-verified-channel-<sequence, 8 digits>.json`. It is the signed channel document that promoted the release, with the release-key signature over the manifest and the root-key signature over the key set (DSSE, Ed25519). It is not listed in `SHA256SUMS.txt` because it is signed, and the promotion check ignores it. Apps read the live copy from `https://raw.githubusercontent.com/Iceessence/Planaday/update-channel/channels/verified.json`; earlier documents stay in `channels/history/` on that branch. The public key set is committed at `release/update-keys/`. Private keys are never published. Recovery from an interrupted promotion: [update system](UPDATE_SYSTEM_ARCHITECTURE.md#9-promotion-workflow-and-recovery).

### Release separation

| Stage | How |
| --- | --- |
| Source synchronization | Pushes to the active branch. No publishing. |
| Automated verification | Pushes to `main` run tests, builds and the isolated image test. Pushes that change only Markdown or `docs/` skip both workflows. Changes under `release/` always run both, and changes under `docs/deployment/` always run the image test, because the Compose file is part of it. A newer push to `main` cancels the superseded run. Nothing is published. |
| Verified prerelease | Manual workflow runs for one commit, then a GitHub prerelease. Authorized by the owner for every verified application change. |
| Verified channel | After a prerelease passes every engineering gate, `npm run release:promote` runs **Promote Verified Update Channel** (dry run, then the real run). Owner policy from Prompt 1.12, amended by GOV-2026-12-07: automatic once the release is AI Verified; no human approval unless the [governance record](RELEASE_GOVERNANCE.md) requires it (it required one from Prompt 2.4.1A1 until the amendment). It advances `:verified` and the signed `channels/verified.json`. Apps offer that release in Settings → Software Updates, and Dockge's Update button pulls `:verified` when the owner presses it. Weekly, the same workflow re-signs the current channel so it does not expire. |
| Stable promotion | Not automatic. Marking a release stable or moving Docker `latest` needs the owner's explicit instruction. |
| Production deployment | Owner only. The documented Dockge stack uses `ghcr.io/iceessence/planaday:verified` without a pull policy, so the owner's Update button applies the verified release. Releases and promotions never deploy. |

## Publishing safeguards

Updated December 1, 2026.

| Topic | State |
| --- | --- |
| Version tag reuse | Publication refuses an existing version or commit tag that names a different image. If a push was interrupted, it can complete using the same accepted image and leaves matching tags alone. |
| Tested equals published | The image is built once from `git archive` of the release commit and saved as a checksummed archive. Every verification shard loads that archive and checks its image ID; publication pushes the same image and compares the anonymous pull with the tested image ID. Evidence reuse requires the same commit, image ID, archive checksum, verifier policy and workflow file. |
| `latest` | Never published by the workflow. Verified on the first push to `main`. |
| Releases | GitHub refuses a second release for an existing tag. Agents never edit or delete published release assets. |
| Android | Signing secrets, certificate, minimum version and debuggable checks gate the signed build. |
| Desktop | Windows packaging has no code-signing step. |
| Hosting | The documented Dockge stack pins the image and does not consume `latest`. The owner's live stack was not inspected. The 5.0.3 notes describe a literal `image:` line, so the release notes cover both forms. |
| Branch protection | `main` refuses deletion and force-pushes. Pull requests are not required. |

## Main branch transition

**Status: completed December 1, 2026 with the owner's approval of the changes below.** See the [transition record](#transition-record). Local `main` (`1ade095`) and `origin/main` (`0345fd2`) are ancestors of the phase branch, so the integration is a fast-forward that keeps every commit. Nothing is uncommitted. Private material is untracked.

The original gate required Prompts 1.1–1.14 first. An earlier transition needs these changes, which need the owner's approval:

1. **Gate.** `main` may carry unfinished Phase 01 work. Each sub-prompt is published as a prerelease, so `main` is the working branch, not a stable release. Open requirements stay in the [phase record](phases/01.md) and the private register.
2. **Pushes to `main` publish nothing.** The Docker workflow on this branch already does this. It takes effect on `main` with the fast-forward, because GitHub runs the workflow file from the pushed commit. The first push then runs tests and the isolated image test only. The native workflow builds artifacts but publishes nothing.
3. **Protect `main`** against force-pushes and deletion with a repository ruleset. Pull requests are not required.
4. **After the transition** `codex/planaday-prompt-01` and PR #2 are kept, not deleted. PR #2 then shows as merged. All instructions name `main` as the permanent branch.

Checks completed for the transition: commits preserved (ancestry verified); tests and builds passing at `5896a33`; private material excluded; version tags guarded; documentation-only pushes do not publish; publishing never deploys; prerelease and stable separated above. Remaining items are listed in the [phase record](phases/01.md#phase-01-tracking-register).

### Transition record

| Check | Result |
| --- | --- |
| Approval | Owner approved the proposal on December 1, 2026 |
| Before | Local `main` `1ade095`, GitHub `main` `0345fd2`, both ancestors of the phase branch. Worktree clean. |
| Tests | Both TypeScript projects, 358 tests in 47 files and the web build passed at the integration commit |
| Integration | Fast-forward of local and GitHub `main` from `0345fd2` to `8318d11`. No merge commit or rewritten history. `1ade095` and `0345fd2` are ancestors of `main`. |
| Workflows | First push to `main`: [native packaging](https://github.com/Iceessence/Planaday/actions/runs/46779089639) and [Docker verification](https://github.com/Iceessence/Planaday/actions/runs/46779089664) passed. The image test reported 169 of 169, including upgrade from 5.0.4. Nothing was published: `latest` and `5.0.4` kept their digests and no commit tag was created. |
| Kept | `codex/planaday-prompt-01` at `8318d11`, and PR #2, which GitHub marked merged |
| Protection | Ruleset "Protect main" (`28527799`) refuses deletion and non-fast-forward pushes. Confirmed through the branch rules API, not by a test force-push. |

## Disclosure review

Before each push or publication, check the staged file list and diff, commit messages, pull request text, release notes and workflow output for unresolved review detail, credentials, private addresses, paths and personal data. Confirm `git ls-files docs/development-program/private prompt-import` prints nothing.

## Completion report

Fill in every applicable field in the phase record, progress ledger, and owner-facing report.

| Field | Evidence to record |
| --- | --- |
| Phase | Number and title |
| Versions | Previous and updated application versions |
| GitHub | Repository, development branch, and designated release branch |
| Commits | Final local and remote hashes, including the released source hash if different |
| Push | Remote branch verified and push result |
| Pull request and merge | PR URL, required checks, and merge status or applicability |
| GitHub Actions | Run URLs, source hashes, and conclusions |
| Tests | Applicable commands, results, regression scope, and gaps |
| Builds | APK, desktop, server, and other applicable artifacts and provenance |
| GitHub Release | Release URL, tag, release status, and source commit |
| Android | APK download URL and upgrade/signing verification when applicable |
| Desktop | Installation download URL and package verification when applicable |
| Known issues and blockers | Open issues, deferred dependencies, and exact reasons |
| Data and settings compatibility | Observed preservation across applicable upgrade and restore paths, including test limits |

Mark a development phase fully complete after applicable implementation, verification, synchronization, build, and release steps are satisfied. Record which requirements apply and the reasoning for any excluded verification or artifact.
