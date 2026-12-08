# Repository protection

**Introduced:** Prompt 2.4.1A1 (release 5.1.8), owner Section 8 and safeguard 4
**Related:** [Trust boundary](TRUST_BOUNDARY.md) · [Release procedure](GITHUB_RELEASE_MANAGEMENT.md)

> **Amended by owner policy GOV-2026-12-07 (December 7, 2026).** Independent approval is no longer required before Verified promotion: releases are promoted automatically once AI Verified ([release governance](RELEASE_GOVERNANCE.md)). Owner actions 1–3 below are now an **optional advanced configuration**, needed only if the owner sets `independentApproval` to `required` in `release/policy/governance.json`. Actions 4–7 remain recommended. The sections below keep the 5.1.8 findings as they were recorded.

This record lists the repository's actual protection settings, as read from the GitHub API (read-only queries), what is operational, and exactly what the owner must configure. A protection counts as operational only when GitHub enforces it. Documenting or proposing it does not count.

## 1. Actual settings (read 2026-12-07)

| Setting | Actual value | Operational? |
| --- | --- | --- |
| Visibility | Public | — |
| Collaborators | One: the owner's account, role `admin` | — |
| Credential used by the AI developer | The same owner account, with administrator rights | **No separation** |
| Ruleset "Protect main" (ID 28527799) | Active; target `refs/heads/main`; rules: deletion, non-fast-forward; no bypass actors | Yes, for those two rules |
| Pull requests, reviews and required status checks on `main` | None | No |
| Classic branch protection on `main` | None (the API answers "Branch not protected") | No |
| Tag protection (rulesets for `refs/tags/*`) | None | No |
| Environments | None | No |
| CODEOWNERS | Added in 5.1.8 (`.github/CODEOWNERS`); takes effect only with required Code Owner review | No |
| Actions: default workflow token | `read`; workflows cannot approve pull requests | Yes |
| Actions: allowed actions | All. Every workflow pins actions to full commit SHAs (preflight enforces this). The repository setting that requires it (`sha_pinning_required`) is off. | Partly |
| Secrets | Repository-level: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `PLANADAY_UPDATE_SIGNING_KEY` (names only) | Available to every workflow on main |
| Secret scanning and push protection | Disabled | No |
| Dependabot alerts and security updates | Disabled | No |
| Account type | The repository belongs to a personal account (`User`), not an organization. Collaborators of a personal repository have write access; finer roles need an organization. | — |

Read again with read-only queries on December 7, 2026 at 07:21 PST, before the 5.1.8 release: unchanged.

## 2. What 5.1.8 adds, and what it enforces

| Protection | Enforced by | State |
| --- | --- | --- |
| The candidate is judged by the last Verified release's gate, generator and policy | `scripts/policy/policy-gate.mjs` (release controller, CI) | Operational from the release after 5.1.8 is Verified. For 5.1.8 itself it is a **bootstrap**: its own copies, flagged for independent review. |
| No capability removed; baselines append-only and hash-bound | CI job `capability-gate` (every push), `release:publish`, `release:promote` | Operational, with detection at merge time and enforcement at release |
| CI evidence for the exact SHA before publication and promotion | `release:publish`, `release:promote` | Operational |
| Promotion only after an independent approval GitHub records | `promote-verified.yml` jobs `approval-policy` and `independent-approval`; `release:promote` gate | As recorded for 5.1.8: **fails closed.** The environment does not exist and the developer credential is the owner's administrator account. Since GOV-2026-12-07 these jobs run only when the governance record requires approval; the `ai-verified` job and the promote-mode gate replace them. |
| Protected-path changes reviewed | Listed by the gate for the promotion reviewer; CODEOWNERS | Listed; no reviewer until the owner actions are done |

**Conclusion for 5.1.8 (as first recorded; superseded by GOV-2026-12-07, under which 5.1.8 was promoted automatically at sequence 15):** GitHub cannot establish independent enforcement with the current settings. Following the assignment, the release stops before Verified promotion until the owner completes section 3. Publication of the prerelease follows the established release procedure. It does not change what apps install, because apps update only from the Verified channel.

## 3. Owner actions

These are owner-only settings. The AI developer must not make them with the owner's administrator credential, and
must not create a reviewer identity. Since GOV-2026-12-07, actions 1–3 are optional: they matter only if the owner
makes independent approval required again (they were required before any Verified promotion from Prompt 2.4.1A1
until the amendment). Actions 4–7 are strongly recommended. Each action gives the page, the setting, the configuration, why it is needed, plan limits and how it is
verified. Page names are those of GitHub's web interface in December 2026; GitHub may rename them.

### Action 1 — A separate developer identity (optional since GOV-2026-12-07)

1. **Page:** your GitHub account → *Settings* → *Sign out* to create a second account, or *Developer settings* →
   *GitHub Apps* → *New GitHub App*; then the repository → *Settings* → *Collaborators* → *Add people*.
2. **Setting:** a GitHub identity used only by the AI developers.
3. **Configuration:** add that account as a collaborator of `Iceessence/Planaday` (a personal repository gives
   collaborators write access, never administration). Sign the AI tools in with it (`gh auth login` in the
   developer environment) and remove your own credential from that environment. Keep your account for reviews and
   approvals only. For a GitHub App, give it *Contents: read and write*, *Actions: read and write*, *Pull requests:
   read and write* and *Metadata: read*, and nothing that administers the repository.
4. **Why:** today the developer and the approver are the same administrator account, so GitHub cannot tell them
   apart, and an administrator can bypass every rule. Independent approval is impossible until they differ.
5. **Plan limits:** none for a public repository. GitHub's terms allow one free machine account per person; an
   organization would be needed only for finer roles than write.
6. **Verify:** in the developer environment, `gh api repos/Iceessence/Planaday --jq .permissions.admin` prints
   `false`. The promote gate checks this (`credentialIsAdmin`).

### Action 2 — The promotion environment (optional since GOV-2026-12-07)

1. **Page:** repository → *Settings* → *Environments* → *New environment*.
2. **Setting:** environment `verified-promotion` with *Deployment protection rules*.
3. **Configuration:** *Required reviewers*: your account. *Prevent self-review*: on. *Allow administrators to bypass
   configured protection rules*: off. *Deployment branches and tags*: *Selected branches and tags*, `main` only.
4. **Why:** the real promotion job waits in this environment, and GitHub records who approved it. Without it the
   promotion workflow fails closed (`approval-policy` job).
5. **Plan limits:** required reviewers are available for public repositories on every plan.
6. **Verify:** `gh api repos/Iceessence/Planaday/environments/verified-promotion` shows a `required_reviewers` rule
   with `prevent_self_review: true` and `can_admins_bypass: false`. The promote gate and the workflow's
   `approval-policy` job both check it.

### Action 3 — The update-signing key in that environment (optional since GOV-2026-12-07)

1. **Page:** repository → *Settings* → *Environments* → `verified-promotion` → *Environment secrets* → *Add
   environment secret*; and *Settings* → *Secrets and variables* → *Actions* for the repository-level copy.
2. **Setting:** `PLANADAY_UPDATE_SIGNING_KEY` as an environment secret.
3. **Configuration:** paste the same key you hold (do not create a new one; the apps trust its public key). Then
   choose: **(a)** delete the repository-level copy and approve the weekly refresh like a promotion (stronger; needs a
   workflow change so the refresh job uses the environment), or **(b)** keep the repository-level copy for the
   weekly refresh only and enable action 4, so no workflow can be changed to misuse it without your review (weaker).
   See [Trust boundary §4](TRUST_BOUNDARY.md#4-separation-of-duties-current-state).
4. **Why:** an environment secret reaches only jobs you approved. A repository secret reaches every workflow on
   `main`, which the developer can change.
5. **Plan limits:** none for a public repository.
6. **Verify:** `gh api repos/Iceessence/Planaday/environments/verified-promotion/secrets --jq '.secrets[].name'`
   lists the name (values are never shown). For option (a), `gh api repos/Iceessence/Planaday/actions/secrets` no
   longer lists it.

### Action 4 — Merge protection for protected paths (recommended)

1. **Page:** repository → *Settings* → *Rules* → *Rulesets* → `Protect main` → *Edit*.
2. **Setting:** *Require a pull request before merging* and *Require status checks to pass*.
3. **Configuration:** 1 required approval; *Dismiss stale pull request approvals when new commits are pushed*;
   *Require review from Code Owners*. Required checks: `preflight`, `linux-tests`, `capability-gate` and the three
   `interaction-audit` shards. Keep yourself as the only bypass actor, for recovery.
4. **Why:** without it, protected files (workflows, policy, baselines, lockfiles) are detected and listed for the
   promotion reviewer but not prevented at merge time. `.github/CODEOWNERS` names you for those paths; it takes
   effect only with Code Owner review.
5. **Plan limits:** rulesets, required reviews and status checks are available for public repositories on every plan.
   This changes the developers' workflow from direct pushes to pull requests: update AGENTS.md "Branch" when you
   enable it.
6. **Verify:** `gh api repos/Iceessence/Planaday/rules/branches/main --jq '[.[].type]'` includes `pull_request` and
   `required_status_checks`.

### Action 5 — Release tag protection (recommended)

1. **Page:** repository → *Settings* → *Rules* → *Rulesets* → *New ruleset* → *New tag ruleset*.
2. **Setting:** a tag ruleset, enforcement *Active*.
3. **Configuration:** target tags matching `v*`; rules *Restrict updates*, *Restrict deletions* and *Block force
   pushes*; you as the only bypass actor.
4. **Why:** the policy gate trusts the release tag the signed Verified channel names. A movable tag would let that
   trusted revision change.
5. **Plan limits:** none for a public repository.
6. **Verify:** `gh api repos/Iceessence/Planaday/rulesets --jq '.[] | select(.target=="tag")'` lists it.

### Action 6 — Secret scanning and push protection (recommended)

1. **Page:** repository → *Settings* → *Advanced Security* (earlier *Code security and analysis*).
2. **Setting:** *Secret Protection* (secret scanning) and *Push protection*.
3. **Configuration:** enable both.
4. **Why:** a pushed credential is blocked or reported at once. Today nothing would stop one.
5. **Plan limits:** free for public repositories.
6. **Verify:** `gh api repos/Iceessence/Planaday --jq .security_and_analysis` shows `secret_scanning` and
   `secret_scanning_push_protection` as `enabled`.

### Action 7 — Actions pinning and dependency alerts (optional)

1. **Page:** repository → *Settings* → *Actions* → *General*; and *Settings* → *Advanced Security*.
2. **Setting:** *Require actions to be pinned to a full-length commit SHA*; *Dependabot alerts*.
3. **Configuration:** enable both. Every workflow already pins actions to commit SHAs, so nothing breaks.
4. **Why:** the pinning rule then holds even if a workflow change slips past review; alerts report vulnerable
   dependencies.
5. **Plan limits:** none for a public repository.
6. **Verify:** `gh api repos/Iceessence/Planaday/actions/permissions --jq .sha_pinning_required` prints `true`.

### Signing material

The Android keystore secrets stay repository-level, because every native build signs with them. Moving them would
require approving each CI build. Their protection is action 4 (no workflow change without your review) and action 1
(the developer cannot administer secrets). Never create replacement keys: the Android package and the apps' update
trust depend on the existing ones.

After actions 1–3, the next `npm run release:promote` checks the settings again (`policy-gate --mode promote`). If
they hold, the workflow waits for your approval in GitHub. You review the protected changes and the bootstrap of the
gate, and approve. The gate records the approval (reviewer, time, run, commit) in the run log, and
`release:checkpoint` keeps the run ID.

## 4. How to re-check

```powershell
node scripts/policy/policy-gate.mjs --mode promote --candidate <release commit>
```

The command exits 0 when the release is AI Verified and, if the governance record requires independent approval, the settings hold. It exits 1 on any failed check. It exits 2 only while a required approval setting is missing, and then lists the owner actions.
