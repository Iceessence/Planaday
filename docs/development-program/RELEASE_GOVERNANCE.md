# Release governance

**Introduced:** owner policy amendment GOV-2026-12-07 (December 7, 2026), after Prompt 2.4.1A1 (release 5.1.8)
**Record:** [`release/policy/governance.json`](../../release/policy/governance.json), checked by [`scripts/policy/ai-verified.mjs`](../../scripts/policy/ai-verified.mjs)
**Related:** [Release procedure](GITHUB_RELEASE_MANAGEMENT.md) · [Trust boundary](TRUST_BOUNDARY.md) · [Repository protection](REPOSITORY_PROTECTION.md) · [Capability baselines](CAPABILITY_BASELINES.md) · [Update system](UPDATE_SYSTEM_ARCHITECTURE.md)

This record defines how a release reaches the apps, what verification means at each level, and which changes still need the owner. It replaces no test and no automated gate. It records one change: the mandatory human approval before Verified promotion is gone.

## 1. Two verification levels

| Level | Who | What it means | Blocks anything? |
| --- | --- | --- | --- |
| **AI Verified** | The AI developer and the automated gates | Every mandatory automated engineering gate passed for the exact release commit (section 3). The release is published, promoted to the Verified channel and offered by the in-app updater automatically. | Yes. A release that fails any gate is never published or promoted. |
| **Personally Verified** | The owner, in the app | The owner marked this exact version, platform and artifact as personally verified on a device, with optional notes. It means the owner was satisfied with what they tried. It does not mean every feature was tested. | Never. It is optional and never blocks publication, promotion, installs or development. |

The update channel keeps its internal name `verified` (`channels/verified.json`, `ghcr.io/iceessence/planaday:verified`). Apps show it as **AI Verified**. Older apps keep working because nothing in the channel was renamed.

**Personally Verified is never fabricated.** Only a direct action by the user in the app's Software Updates page creates or revokes a record. AI developers never create, import, seed or synchronize one on the owner's behalf, never put one in a release, manifest, repository or test fixture that reaches a real profile, and never describe a release as personally verified. Personal records and their notes stay on the device where they were made. They never appear in GitHub, release notes, backups, diagnostics or the public channel.

**In the app (5.1.9, maintenance assignment 2.4.1A1-M1).** Settings → Software Updates and its Release History offer **Mark as Personally Verified** and **Revoke Personally Verified** ([user guide](../deployment/SOFTWARE_UPDATES.md#personally-verified)).

- **A person's action only:** the confirmation accepts only a browser-trusted event from a real input device (`isTrustedUserAction` in `src/core/personalVerification.ts`). A scripted `click()`, a synthetic event or an imitation object is refused. Nothing in a manifest, sync or restore creates a record. Input injected below the page, such as operating-system or accessibility automation or the DevTools `Input` domain, reaches the browser as a person's input, so this check cannot stop it. AI developers never drive the Personally Verified controls that way.
- **Bound to what ran:** a record names the version, build, platform and device that ran it, and the installed file's SHA-256 where the updater knows it. Versions that never ran on the device cannot be marked, and a record on one platform never counts for another.
- **Stored and kept:** records stay in the device-local `planaday-software-updates` database (version 2, table `personal`). They work offline, survive app updates and clearing the update history, and are revocable with the revoked record kept.
- **Not synchronized:** a new synced record type would reach 5.1.8 and older clients, whose restore and search do not know it, so cross-device sync is deferred to a release that can version it safely.
- **Never blocking:** nothing checks for a record before checking, downloading, installing, publishing or promoting.

AI developers verify the refusal of scripted actions in packaged builds and the positive path in automated tests only. They never create a record in a packaged app, because that would be a fabricated Personally Verified record.

## 2. What the amendment changed, and why

| | Before (Prompt 1.12, amended by Prompt 2.4.1A1) | Since GOV-2026-12-07 |
| --- | --- | --- |
| Promotion trigger | All engineering gates passed **and** a trusted approver other than the implementing developer approved the run in the `verified-promotion` GitHub environment | All engineering gates passed and the AI Verified gate passed. No human step. |
| Repository prerequisites | A separate developer identity, the protected environment, the signing key as an environment secret (owner actions 1–3) | None. They remain available as an optional advanced configuration (section 7). |
| Failed or missing evidence | Stops publication and promotion | Unchanged: stops publication and promotion |
| Owner's physical-device testing | Follows publication; stated as pending | Unchanged, and the owner can now record it in the app as Personally Verified |

**History.** Prompt 1.12 (December 4, 2026) made promotion part of every release once all engineering gates passed. Prompt 2.4.1A1 safeguard 4 and the AGENTS.md amendment of December 7, 2026 added the mandatory independent approval. The repository could not provide one: the AI developer works with the owner's only, administrator, account and no environment existed. So the 5.1.8 promotion stopped with three owner-only blockers (TESTING_AND_VERIFICATION.md, Prompt 2.4.1A1 verification). Later on December 7 the owner replaced mandatory human approval with the two levels above. The decision is recorded as amendment `GOV-2026-12-07` in the governance record, together with the exact policy key it changed (`independent-approval:required`).

**How to read this change.** Removing the human approval does not permit changing any other verification requirement. Required CI workflows and jobs, the evidence age limit, protected paths, the AI Verified requirements and the amendment history can only become weaker through a new owner amendment that names the exact change. The policy gate fails every mode otherwise (section 4).

## 3. AI Verified requirements

`release/policy/governance.json` lists them under `aiVerified.requires`. A later record may add requirements. Dropping one fails the gate unless an owner amendment names it.

| Requirement | Checked by | Fails when |
| --- | --- | --- |
| `ci-evidence` | Policy gate (`release` and `promote`), `verifyEvidence` | A required workflow or job is missing, failed, stale, for another commit, older than 14 days, from an untrusted workflow path, or not read from GitHub by the gate |
| `capability-preservation` | `compareCapabilities` against the Verified release and the cumulative inventory | A capability, permission, presentation, storage origin or identity is lost without a retirement that GitHub recorded an approval for |
| `baseline-integrity` | `verifyBaselineIndex`, release preflight (`release/docker-baselines.json`) | A recorded baseline changed, was removed or was recorded by its own release; a published image is missing from the Docker matrix |
| `policy-not-weakened` | `verifyPolicyNotWeakened` (every gate mode) | Section 4 |
| `engineering-acceptance` | `verifyAcceptanceRecord` | `release/acceptance/<version>.json` accepts another commit, Android or Windows packaged acceptance did not pass, or an accepted run is not a successful run the gate read for the candidate |
| `verification-report` | `verifyVerificationReport`; cross-checked by `verified-channel.mjs build` | A required section is missing or not passed, a section claims physical-device testing, the report records the owner's device result, tests failed, the interaction audit has findings, a capability was removed, not every Docker assertion or CI job passed, or the runs and Docker counts differ from the release files |
| `known-limitations` | `verifyKnownLimitations` | No limitations are stated, or the physical-device testing status is missing |
| `release-assets` | `release:verify`, the promotion workflow's `collect` | A file differs from `SHA256SUMS.txt`, provenance, the build info, the APK's own badging and signer, or the anonymously pulled image |
| `signed-manifest` | The promotion workflow | The manifest fails client verification, moves the channel backward, or a download differs from the signed size |

The verification report (`verification` in `release/channel/inputs/<version>.json`) is written from recorded evidence only. Each section names how it was verified: `automated`, `ci`, `simulated`, `emulator`, `packaged` or `physical`. Only the owner performs `physical` testing, so an AI Verified report always shows it as `pending` (or `not-applicable`). The signed manifest carries the report and grouped release notes as an extension that apps from before the amendment ignore.

## 4. Policy monotonicity

`verifyPolicyNotWeakened` compares the candidate's policy files with the trusted revision's (the release the Verified channel names). It reports a weakening as one of these keys:

- `required-checks:<workflow>[:<job>]`, `required-checks:maxEvidenceAgeDays`, `required-checks:removed`;
- `protected-paths:<pattern>`;
- `ai-verified:<requirement>`;
- `independent-approval:required` (making a required approval optional again);
- `amendment-history:<id>` (never allowed, not even by an amendment).

A weakening passes only when an amendment with `authorizedBy: "owner"` lists its key in `changes`. AI developers add an amendment only when the owner has instructed that exact change in their own words, and record the instruction's date. The gate cannot authenticate who wrote the field (section 6).

## 5. Changes that still need the owner

The amendment removed only the routine promotion approval. These remain under their own governance:

- **Feature retirement.** An entry in `release/baselines/retirements.json` with requirement IDs, rationale, scope, expiry, compensating controls and an approval GitHub recorded on the `verified-promotion` environment by a trusted approver who did not implement the change ([capability baselines §5](CAPABILITY_BASELINES.md#5-retirements-and-historical-reconciliation)). Data loss, secret exposure, unsigned releases and unknown regressions can never be retired.
- **Destructive or irreversible work.** Destructive migrations, database resets, production deployment, server changes, the deferred Prompts 31–32 (AGENTS.md "Scope").
- **Stable promotion.** Marking a release stable or publishing Docker `latest`.
- **Identity and keys.** Changing the Android package, its signing certificate, the Windows storage origin, the update root or release keys. No replacement keys are created.
- **Weakening policy.** Any change listed in section 4.

## 6. Limits of autonomous development

There is no independent human oversight of ordinary releases. This record does not claim otherwise.

- The AI developers work with the owner's administrator credential. GitHub cannot distinguish them from the owner, and an administrator can change workflows, settings and secrets or run steps by hand.
- The trusted revision constrains a candidate only until that candidate is itself promoted. A gate or workflow weakened in a way the policy files do not express (for example, a check deleted from `capability-gate.mjs`) is listed as a protected change in the gate report, but no one is required to review it before it becomes trusted.
- `authorizedBy: "owner"` in an amendment is a record, not an authentication.
- `PLANADAY_UPDATE_SIGNING_KEY` is a repository secret, available to any workflow on `main`.

What limits the risk: every automated gate runs on the exact commit with evidence read from GitHub; the gate code and policy come from the last Verified release; policy weakening needs a recorded owner amendment; releases, tags and images are immutable by procedure and the channel is signed and never moves backward; old releases stay available for recovery; and the owner can test any release and record it as Personally Verified, or require independent approval again (section 7).

## 7. Optional independent approval

The owner can make approval mandatory again by setting `"independentApproval": "required"` in the governance record (with an amendment) and completing [repository protection §3](REPOSITORY_PROTECTION.md#3-owner-actions) actions 1–3. Then the promote gate checks the repository settings and blocks (exit 2) until they hold, and the promotion workflow's `approval-policy` and `independent-approval` jobs run again. Returning to optional needs another owner amendment that names `independent-approval:required`.

## 8. Signing safeguards

- The Android package `com.dayplana.planner` and the permanent certificate (`ANDROID_CERT_SHA256`) are checked in the APK's own signer list before anything is signed. Exactly one signer is accepted.
- The update-signing key reaches only the signing step of the promotion workflow, is unset right after signing, and is never written to a file, log, artifact, image or app. The workflow then verifies the signed document with the production verifier built without test trust.
- The weekly refresh (`23 7 * * 1`) re-signs the current manifest automatically, with no approval. It keeps the report and notes and refuses to run when `:verified` and the signed channel disagree.
- The root key stays offline with the owner. No key is created, rotated or replaced by the release tools.
