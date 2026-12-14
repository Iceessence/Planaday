# Planaday development

This is the shared instruction file for OpenAI Codex, Anthropic Claude Code and Google Antigravity, and for any other AI developer the owner selects. All have the same responsibilities and standards, and any of them may implement any authorized task. Only one works at a time, in the same local checkout and GitHub repository. [CLAUDE.md](CLAUDE.md) imports this file. Codex and Antigravity read it directly. Do not add a competing `GEMINI.md`, `AGENTS.override.md` or rules folder.

Start with the [development handoff](docs/development-program/DEVELOPMENT_HANDOFF.md), [prompt index](docs/development-program/PROMPT_INDEX.md) and [GitHub and release procedure](docs/development-program/GITHUB_RELEASE_MANAGEMENT.md). These records govern the 45 implementation batches (Phase 01 as prompts 1.1–1.14, then 02–32), later verification, bug fixes, and future updates.

## Developer selection

The owner selects the developer for each authorized task. There is no rotation and no fixed model order: no model is assigned particular batches, and no model's work automatically needs review by another named model. Base independent review on actual risk, complexity, open findings and the audits the records already require. Every required audit and security gate stays. Do not switch models, hand a task to another model or start a competing implementation. Do not claim knowledge of the owner's model usage.

## Branch

All developers work directly on `main` in the shared checkout. It is the permanent branch, and pushing to it publishes nothing. `codex/planaday-prompt-01` is kept as history: never delete it, commit to it, or develop there. Do not create agent-specific branches, worktrees or duplicate checkouts. Never force-push or rewrite history. `main` refuses force-pushes and deletion.

## Before every task

1. Confirm the repository, `origin` and active branch. Inspect staged, unstaged and untracked changes, then fetch and compare histories. Confirm no other developer is mid-task. Synchronize without discarding, resetting or overwriting work.
2. Read this file, the handoff, and the complete authorized prompt. Review its requirement records, source and tests.
3. Determine exactly what remains. Verify earlier claims and extend existing code instead of duplicating it.

## Scope

Implement only the batch the owner has provided for execution. Archived prompts are references. Deliver working functionality for every actionable requirement. Record a blocked requirement with its exact reason and remaining acceptance step. Stop at the batch boundary and wait for the next prompt.

### Supported platforms

Android 17 and Windows 11 x64 are the primary native platforms. Use maintained production SDKs and runtimes, supported APIs and hardware capability checks. Remove workarounds for obsolete operating systems once the supported behavior is verified. Raise SDK levels only after verifying builds, in-place updates and the behavior changes that affect Planaday. Evaluate newer operating systems as they become available and keep the minimum at or below the owner's actual OS. Preserve application data migration paths independently of OS support. Follow the [technology inventory and maintenance policy](docs/development-program/TECHNOLOGY_INVENTORY.md) in future prompts.

Preserve existing data, behavior, accounts, sessions, settings, integrations, app identities and signing lineage. Keep Android package `com.dayplana.planner` with increasing version codes, the Android and Windows storage origins, and database migration compatibility. Test migrations on fixtures or copies. Never uninstall the owner's app, erase data, reset a database or replace signing credentials as a shortcut.

Prompts 01–30 use the current authorized hosting and Home Assistant Green. Production deployment, destructive or irreversible production work, and the deferred Prompts 31–32 require separate authorization. Publishing a release does not authorize deployment.

### Design integrity

Follow [design integrity](docs/development-program/DESIGN_INTEGRITY.md) for every interface change. Place a new element from its view's design contract and give its feature a classification and integration review. The design audit and the visual gate must pass. Never replace visual references, loosen tolerances or grow the known discrepancies to pass. A material visual departure needs the owner's approval; self-approval, a passing comparison or silence never counts.

Every feature addition or change follows the [new-feature workflow](docs/development-program/FEATURE_ARCHITECTURE.md#5-new-feature-workflow) and declares its [shared architecture](docs/development-program/SHARED_ARCHITECTURE_CONTRACTS.md). The [enforcement matrix](docs/development-program/ENFORCEMENT_MATRIX.md) records the gates that enforce them.

Follow [functional quality and workflow acceptance](docs/development-program/FUNCTIONAL_QUALITY.md) for feature delivery. Keep outcome checks, error recovery and persistence evidence tied to the candidate and actual presentation. The workflow quality job, controlled faults and separate acceptance record are release requirements. Keep independent engineering review separate from ordinary automatic promotion and owner acceptance.

## Public repository

The GitHub repository is public. Detailed review findings, unresolved vulnerability descriptions, affected locations and security-sensitive prompts stay in `docs/development-program/private/`, which is ignored by Git and readable by all three developers on the owner's computer. Read its README before any Phase 01 batch.

- Open ignored files by path, because searches and listings can skip them. If your tool blocks ignored files, ask the owner to enable access. Do not weaken the ignore rules.
- Never commit, force-add or quote that material, or `prompt-import/`. Keep public records to requirement IDs, neutral titles, statuses and non-sensitive verification.
- Never commit credentials, signing keys, personal data, local databases, environment files or new private addresses and paths.
- Review every staged diff, commit message, pull request, release note and workflow log for disclosure.
- Never run `git clean -x` or `git clean -X`. Never delete the owner's archives in `prompt-import/`.

## Publishing every application change

### Permanent program versioning

Stay on `5.0.x` until Phase 01 is complete. Prompt 1.13 uses the next unused `5.0.x` patch when it changes the application. Completing Prompt 1.14 and Consolidated Prompt 01 requires `5.1.0`. Completed Consolidated Prompts 02–31 release as `5.<prompt>.0`, ending at `5.31.0`. Prompt 32 completes the original program as `6.0.0`.

Sub-prompt releases and corrective updates take the next unused patch of the most recently completed milestone. For example, after `5.1.0`, use `5.1.1`, `5.1.2` and subsequent patches until Prompt 02 is complete. Advance `versioning.completedConsolidatedPrompt` in [release configuration](release/release-config.json) with the completion release. Audit-only and documentation-only work does not bump the version. Never reuse an occupied version. Keep all historical Docker baselines. Android build codes and signed update-channel sequences advance independently of the application version. Every developer follows the [release procedure](docs/development-program/GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure).

After every verified implementation batch, bug fix or update that changes the application, publish Android, Windows and the Docker server together as a public GitHub prerelease, following [the release procedure](docs/development-program/GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure). Do this even when the change mainly affects one platform. Use a new version and a higher Android version code, keep the permanent signing certificate, and build all three from one commit. Documentation-only changes need no release. If an artifact cannot be published safely, report the exact blocker. Never skip one silently.

Never move a published version tag, overwrite a release or its files, publish Docker `latest`, or deploy to the owner's server. The owner updates the server from the published instructions.

Apps and Dockge find updates through the signed **verified** channel, the only update channel; apps show it as **AI Verified**. Owner policy from Prompt 1.12 (December 4, 2026), amended by owner amendment GOV-2026-12-07 (December 7, 2026), which replaced the mandatory independent approval that Prompt 2.4.1A1 had added: promote every release to it automatically as part of the release once it is **AI Verified**, meaning all mandatory engineering gates pass (automated tests, security checks, the signed packaged Android and Windows builds, applicable integration checks, the fail-closed Docker gate and the release policy gate) and the AI Verified gate accepts the engineering acceptance record, the evidence-based verification report and the known limitations ([release governance](docs/development-program/RELEASE_GOVERNANCE.md)). Use `npm run release:promote`, which runs the AI Verified gate, then the workflow as a dry run, then the real run; the workflow runs the gate again itself. Do not ask the owner to approve ordinary releases. Never publish or promote a release that fails a mandatory automated gate, and never treat the removed approval as permission to change any other verification requirement: weakening a required check, a protected path or an AI Verified requirement needs an owner amendment that names it ([release governance §4](docs/development-program/RELEASE_GOVERNANCE.md#4-policy-monotonicity)). Feature retirement, destructive work, identity and key changes keep their own approvals. Independent approval stays available as an optional configuration ([repository protection](docs/development-program/REPOSITORY_PROTECTION.md)); when `release/policy/governance.json` requires it, stop before promotion and report the owner actions. **Personally Verified** is the owner's optional in-app record of their own testing: never create, imply or fabricate it, and never put it in a release or the repository. Record the capability baseline of each promoted release ([capability baselines](docs/development-program/CAPABILITY_BASELINES.md)). The owner's physical-device testing follows publication: state it as pending in the release notes and in the channel input (`physicalDeviceTesting`), and never claim it passed. If a release proves defective, revert the defect and publish a higher, corrective version. Keep every earlier release available for recovery. Only the Promote Verified Update Channel workflow advances the channel (`ghcr.io/iceessence/planaday:verified` and the `update-channel` branch). Never edit `update-channel` or move `:verified` by hand. Advancing `:verified` never deploys: the owner updates the server. The update-signing key lives only in its Actions secret and the root key only offline with the owner. Never put either in the repository, an app, an image or a log. See [the update system](docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md).

## Release engineering and CI

Owner policy from Prompt 1.10G, for every later prompt.

- Use the release commands by default (`npm run release:status`, `release:preflight`, `release:start`, `release:wait`, `release:accept`, `release:assemble`, `release:publish`, `release:verify`, `release:promote`, `release:checkpoint`), as [the release procedure](docs/development-program/GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure) describes. Push engineering acceptance of the exact candidates before `release:start -- --publish-image`. After an interruption, run `release:status` and continue from the action it names.
- Never weaken verification to gain speed. Do not drop scenarios, assertions or historical images, loosen timeouts to hide regressions, or retry until something passes. Parallelize independent work and reuse only immutable artifacts whose identity is checked (commit, image ID, archive checksum, verifier policy, workflow file).
- Keep every historical upgrade path. Add each newly published image to `release/docker-baselines.json`. Change an assertion only together with `release/verification/docker-assertions.json`, and justify any consolidation in the phase record.
- Keep Android, Windows and server settings in `release/release-config.json`, not as literals in workflows. Pin every action to a full commit SHA and update majors in reviewed batches.
- Cache only deterministic build inputs. Never place credentials, signing material or user data in caches, artifacts or image layers.
- Wait on runs with one blocking `release:wait` or `gh run watch`, not repeated polling. Record real timings with `npm run ci:timings` and keep the [performance record](docs/development-program/PERFORMANCE_BASELINE.md) current when CI changes.
- Keep the Android 17 and Windows 11 x64 priorities, the package identity, the signing lineage and all user data protections above every speed goal.

## After every task

Run applicable [verification](docs/development-program/TESTING_AND_VERIFICATION.md). Review the full diff, stage only intended files, commit with the prompt number, push to the active branch, and verify the remote commit and its Actions results. Update the phase record, [progress ledger](docs/development-program/IMPLEMENTATION_PROGRESS.md), [handoff](docs/development-program/DEVELOPMENT_HANDOFF.md) and affected registers. Report tests, limits and unverified behavior truthfully. Repository records must let another developer continue without this conversation.
