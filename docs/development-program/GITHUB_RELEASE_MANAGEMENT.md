# GitHub synchronization and release management

Owner requirements added November 30, 2026. Apply them across the 32 phases, subsequent verification prompts, fixes, and future Planaday updates. The repository is [Iceessence/Planaday](https://github.com/Iceessence/Planaday) and the verified default branch is `main`. Confirm the appropriate development and designated release branches for the active phase.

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

## Phase 01 sub-prompt publishing

Commit and push verified checkpoints to `codex/planaday-prompt-01` and keep [PR #2](https://github.com/Iceessence/Planaday/pull/2) in draft. Do not open a second pull request for the same integration. Publish a prerelease only when required and authorized, with a new version and Android version code. Prompt 1.14 is the integrated acceptance and release gate. Use a neutral description for unreleased hardening work.

## Publishing safeguards

Reviewed December 1, 2026. No workflow was changed.

| Topic | Finding |
| --- | --- |
| Branch pushes | Neither workflow runs on `codex/planaday-prompt-01`. Both run on pushes to `main` and on manual dispatch. |
| Docker on `main` | A push builds and publishes `latest`, the package version tag and `sha-<commit>`. A documentation-only push does the same. |
| Docker on dispatch | The phase branch publishes only with `publish=true`. The current `main` copy publishes on every dispatch until Phase 01 is integrated. |
| Version tag reuse | Integrating with the version still at 5.0.3 would move the existing `5.0.3` tag to a different image. Advance the version first. `sha-<commit>` tags and digests identify exact content. |
| Android | Signing secrets, certificate and minimum version checks gate the signed build. |
| Desktop | Windows packaging has no signing step. |
| Hosting | The documented Dockge stack pins `PLANADAY_IMAGE` and sets `pull_policy: never`, so it does not consume `latest` as documented. The live stack and any image updater on the host were not inspected. Automatic consumption of `latest` is **unknown**. |
| Branch protection | None configured on `main`. |

Recommended separation, pending owner approval. No publishing or deployment policy has changed.

1. **Source synchronization.** Pushes to `main` publish nothing.
2. **Automated verification.** Pushes and pull requests run typecheck, tests and builds only.
3. **Candidate artifacts.** Manual dispatch publishes `sha-<commit>` and `-rc` tags.
4. **Stable promotion.** A separate, manually approved job retags a verified digest as the version and `latest`, and refuses an existing version tag.
5. **Production deployment.** Owner only, pinned by digest, after a verified backup.

## Main branch transition

Integrate Phase 01 only when all of these hold. Record evidence for each.

- [ ] Prompts 1.1–1.14 satisfied, with remaining manual acceptance accepted or listed by the owner.
- [ ] `origin/codex/planaday-prompt-01` contains every commit from local `main`, including `1ade095`, and from `origin/main`.
- [ ] Tests and builds pass on the exact integration commit.
- [ ] The version is advanced and no published tag or release would be overwritten.
- [ ] The owner confirms whether the live host consumes `latest` and approves the publishing behavior.
- [ ] The owner approves integration. Use a history-preserving merge. Never force-push, squash or delete the phase branch.
- [ ] Local `main` is synchronized, the remote commit and Actions runs are verified, and all instructions name `main` as the permanent branch.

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
