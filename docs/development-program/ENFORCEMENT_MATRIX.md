# Enforcement matrix (Checkpoints L, Z, AB and AC)

Prompt 2.4.1A11 (5.1.20). This record maps each part of four original checkpoints to the check, report or policy that
delivers it, and states what is not yet complete. Most protections were built in 2.4.1A1–2.4.1A10. This batch connects
them, adds the missing demonstrations and records the gaps. Requirement statuses are in the
[requirements matrix](REQUIREMENTS_MATRIX.md).

No CI configuration can prevent every deliberate administrator bypass. These checks make ordinary bypasses fail,
visible and auditable. They do not claim perfect defect prevention.

## Checkpoint L — Mandatory release enforcement

### Mandatory gates

Every gate below runs on each push to `main` and blocks the release. `release/policy/required-checks.json` names the
jobs. The AI Verified gate reads their results for the exact release commit from GitHub before publication and
promotion. The gate reads that list from the last Verified release, not from the candidate.

| # | Gate | Enforced by |
|---|---|---|
| 1 | Feature registry integrity | `npm run features -- check` in `linux-tests`; `tests/featureArchitecture241A2.test.ts` |
| 2 | Historical capability preservation | `capability-gate` job (policy gate against every recorded baseline); `release:publish` and `release:promote` |
| 3 | Presentation integration | Feature plans for every presentation (`features check`); `interaction-audit` job |
| 4 | Settings coverage | Settings reference and binding checks (`features check`); capability gate |
| 5 | Action and widget coverage | Handler and placement checks and the adoption ratchet (`features check`); `interaction-audit` job |
| 6 | Behavioral regression protection | Behavioral contracts and `npm run features -- mutate` in `linux-tests`; behavior gate in the capability manifest |
| 7 | Feature reachability | `interaction-audit` job; behavior gate reachability comparison |
| 8 | Permission preservation | Capability gate (Android permissions); behavior gate (owner-only actions and other action safeguards) |
| 9 | Layout migration compatibility | Layout preservation and reconciliation contracts and their mutants |
| 10 | Documentation completeness | `tests/helpCoverage241A10.test.ts`; generated documents checked current by `features check` |
| 11 | Documentation link integrity | `tests/helpCenter241A9.test.tsx` (dangling and stale references) |
| 12 | Layout Explorer accuracy | `tests/layoutExplorer24.test.ts`, `tests/layoutComparisonLedger24.test.ts` |
| 13 | Authorized removal compliance | Capability gate retirements; behavior gate reduction records |
| 14 | Historical verification protection | Behavior gate test protection (skipped, focused, weakened or removed tests) |
| 15 | Functional implementation quality | `workflow-quality` job and its fault controls |
| 16 | UI design-contract compliance | `design-audit` job, design lint and the redesign gate |
| 17 | Visual regression review | `design-audit` visual gate against pinned references ([Design integrity §4.6](DESIGN_INTEGRITY.md#46-updating-references-the-only-way)) |
| 18 | Workflow usability acceptance | `workflow-quality` job; the quality acceptance record for each release |
| 19 | Existing customization preservation | Layout reconciliation contracts; capability gate |

Release preflight refuses a workflow that no longer runs the features check, the controlled mutants or the complete
test suite.

### Exact candidate identity

`release:accept` binds engineering acceptance to the exact source commit, the native and Docker runs and the artifact
digests. It refuses a run that failed, came from another commit or lacks a checksummed artifact. The AI Verified gate
refuses CI evidence for another commit, evidence older than the limit and evidence the candidate supplied itself.

### GitHub enforcement

Read with read-only queries on December 14, 2026, unchanged from [Repository protection](REPOSITORY_PROTECTION.md):

| Protection | State |
|---|---|
| Ruleset "Protect main": no deletion, no force-push | Active |
| Required status checks, reviews and branch protection on `main` | Not configured |
| Tag protection | Not configured |
| Promotion environment | Not configured (optional since GOV-2026-12-07) |
| Secret scanning, push protection and Dependabot | Disabled |

The release controller and the AI Verified gate check the required jobs themselves. GitHub does not block a direct push.
The owner actions that would add GitHub-side protection are in [Repository protection §3](REPOSITORY_PROTECTION.md#3-owner-actions).
They are owner-only settings, and this record does not claim them.

### Gate integrity

| Attempt | What stops it |
|---|---|
| Delete or disable a gate | Preflight checks the jobs and steps; the gate reads required jobs from the last Verified release |
| Turn a failure into a warning | Required jobs must succeed; the policy gate compares the policy with the last Verified release |
| Exclude affected features | The capability manifest lists every feature, action, setting and widget; the adoption baseline only shrinks |
| Rewrite historical baselines | Baselines are append-only and hash-bound |
| Remove behavioral requirements | The behavior gate refuses dropped contracts, categories, mutants and tests |
| Add unjustified exceptions | Unwaivable categories cannot be excepted; an exception needs every field and a real approval |
| Mark future functionality complete | The registry refuses `implemented_verified` without evidence and reserved presentations as delivered |
| Approve its own material design change | A material feature change needs the owner's review (`features check`); a material visual change needs the owner's approval in a GitHub comment, which the policy gate verifies |

`release/policy/protected-paths.json` lists the paths whose changes the gate reports for review.

### Actionable failure reports

Failures name what failed and where:

- `features check` names the feature, contract and problem;
- the design audit names the view, configuration and rule;
- the capability gate names the removed capability and the baseline;
- the workflow quality job names the scenario and the fault.

No single report gives all ten fields the checkpoint lists, such as previous behavior and a suggested correction.
This remains open. The proposed owner is the 2.4.9 acceptance batch, subject to the owner's decision.

## Checkpoint Z — Feature quality and coverage reports

Each report is generated from the authoritative registries or written from recorded evidence.

| Report | Where |
|---|---|
| Inventoried modules, views, actions, settings and widgets | [Registry inventory](REGISTRY_INVENTORY.md) |
| Registered features and sub-capabilities | [Feature registry](FEATURE_REGISTRY.md) (generated) |
| Registered settings | [Settings reference](SETTINGS_REFERENCE.md) (generated) |
| Presentation integration | [Presentation coverage ledger](PRESENTATION_COVERAGE_LEDGER.md) |
| Historical preservation | [Capability baselines](CAPABILITY_BASELINES.md) and the capability gate report |
| Missing capabilities and unregistered IDs | [Feature adoption plan](FEATURE_ADOPTION_PLAN.md) (generated) and the [requirements matrix](REQUIREMENTS_MATRIX.md) |
| Broken references | `features check` and the Help reference checks (fail the build) |
| Documentation coverage and review status | [Offline Help](OFFLINE_HELP.md) |
| Test coverage | [Behavioral contracts](BEHAVIOR_CONTRACTS.md) (generated) and [Interaction coverage](INTERACTION_COVERAGE.md) |
| Migration status | [Database migrations](DATABASE_MIGRATIONS.md) and [Layout migration protection](LAYOUT_MIGRATION_PROTECTION.md) |
| Design contract coverage and UI quality findings | [Design integrity](DESIGN_INTEGRITY.md), [UI redesign ledger](UI_REDESIGN_LEDGER.md) and [Functional quality](FUNCTIONAL_QUALITY.md) |
| Outstanding exceptions and known limitations | [Known issues](KNOWN_ISSUES.md) and the known discrepancies of the visual gate |

The measurements stay separate:

| Measurement | Where |
|---|---|
| Functional preservation | Capability baselines |
| Presentation feature integration | Presentation coverage ledger |
| Visual redesign completion | UI redesign ledger and [Redesign acceptance](REDESIGN_ACCEPTANCE.md) |
| Design integrity | Design audit and visual gate |
| Automated verification | [Testing and verification](TESTING_AND_VERIFICATION.md) |
| Packaged acceptance | `release/acceptance/` and `release/quality/acceptance/` |
| Documentation coverage | Offline Help |
| Physical-device acceptance | Pending in every release's channel input until the owner records it |
| Owner acceptance | The owner's own record; never created by a developer |

Preserved legacy functionality is not counted as visual redesign.

The app shows no Diagnostics summary of these reports. The feature registry is build-time only so that start-up never
loads it. A read-only summary belongs to the server-owner Control Center, which is assigned to a later milestone.

## Checkpoint AB — Prove feature preservation and enforcement

`tests/enforcementMatrix241A11.test.ts` names the test that demonstrates each case. It fails if a named test
disappears or is no longer declared with `it` or `it.each` (a direct `it.skip`, `it.todo` or `it.only` is refused). It
does not see a test commented out or skipped through its enclosing block; the behavior gate's test inventory records
skipped suites. All cases use synthetic fixtures; no invalid candidate is published.

| # | Case | Demonstrated by |
|---|---|---|
| 1 | A new feature with complete integration passes | Integration review: a complete review is accepted |
| 2 | A feature missing a required presentation fails | Feature registry: a feature without a plan for a presentation |
| 3 | Removing a historical feature fails | Capability gate: features compared once a baseline has them |
| 4 | Removing a required action fails | Capability gate: a removed capability |
| 5 | Keeping a feature ID while breaking its behavior fails | Behavior gate: a lost sub-capability with the same ID; every controlled mutant |
| 6 | Making a feature inaccessible fails reachability | Behavior gate: a feature unreachable in a presentation |
| 7 | Removing a setting fails | Enforcement matrix test (new in 5.1.20) |
| 8 | Removing a widget fails | Enforcement matrix test (new in 5.1.20) |
| 9 | Renaming with a valid migration passes | Layout preservation: a stored layout under a renamed ID |
| 10 | A behavior-preserving replacement passes | Behavior gate: an authorized equivalent replacement |
| 11 | Unauthorized removal fails | Capability gate: removal without a retirement |
| 12 | An authorized synthetic retirement is handled correctly | Behavior gate: an authorized feature retirement |
| 13 | Rewriting a historical baseline is detected | Capability gate: an edited baseline manifest |
| 14 | Removing required behavioral verification is detected | Behavior gate: a removed tagged test |
| 15 | Replacing tests with equivalent verification is supported | Behavior gate: a recorded replacement by a running tagged test |
| 16 | Skipping required verification fails | Behavior gate: skipped, todo, conditional or focused tests |
| 17 | A changed candidate cannot reuse invalid acceptance evidence | Policy gate: stale evidence from another commit |
| 18 | Native verification cannot be silently omitted | Policy gate: a required job missing or failed |
| 19 | New features are discoverable by older custom layouts | Layout reconciliation: discovery by default |
| 20 | Existing layout positions stay unchanged | Layout reconciliation: saving a customized screen |
| 21 | Renamed component references migrate | Layout reconciliation: renames keep the node and its place |
| 22 | Removed components are handled safely | Layout reconciliation: fallbacks for retired and unknown parts |
| 23 | Malformed layouts recover | Layout preservation: quarantine at the first change |
| 24 | Independent layouts stay independent | Layout preservation: one override keeps other people's layouts |
| 25 | Future presentation references do not corrupt preferences | Layout preferences: a planned or unknown mode is skipped and kept stored |
| 26 | An undocumented new feature fails | Help coverage: every delivered feature linked |
| 27 | Missing module documentation fails | Help coverage: every module has an overview |
| 28 | Broken documentation references fail | Help Center: dangling and stale references |
| 29 | Incorrect presentation availability metadata fails | Feature registry: unavailable needs a justification |
| 30 | Incomplete documentation placeholders fail | Feature registry: scaffold text refused once delivered |
| 31 | Offline documentation search works | Help Center: resolves without a network |
| 32 | Valid documentation links work | Help documentation: live locations for every view and category |
| 33 | Current presentation instructions resolve | Help Center: a Simple module override stays reachable |
| 34 | Unauthorized navigation stays blocked | Help Center: a hidden Simple route cannot be bypassed |
| 35 | A mandatory failure prevents candidate acceptance | Enforcement matrix test (new in 5.1.20): acceptance refuses failed CI |
| 36 | A mandatory failure prevents release preflight | Release preflight: a Linux job without the features check |
| 37 | A mandatory failure prevents Verified promotion | AI Verified gate: failed or missing CI evidence |

The six representative faults of the 2.4.1A11 assignment are in
[Shared architecture contracts](SHARED_ARCHITECTURE_CONTRACTS.md#representative-negative-controls).

## Checkpoint AC — Permanent development policy

[AGENTS.md](../../AGENTS.md) makes the feature workflow mandatory for every developer. The 22 obligations are in
[Feature architecture §5](FEATURE_ARCHITECTURE.md#5-new-feature-workflow). Each is enforced by a check where one exists:

| Obligation | Where |
|---|---|
| Update the feature definition; identify modules and presentations | Steps 1–3; `features check` |
| Review the module design contracts | Step 8; integration review refuses a review without its view's contract |
| Preserve existing functionality and historical coverage | Step 7; capability and behavior gates |
| Choose integration locations | Step 5; integration review |
| Implement working functionality; register actions, settings, controls and widgets | Steps 4 and 6; handler and adoption checks |
| Verify permissions | Step 5; capability gate (Android permissions) and behavior gate (owner-only actions) |
| Preserve layout preferences and apply migrations | Step 7; layout and database migration contracts |
| Update Layout Explorer, Help and release notes | Steps 9–10; Help coverage tests |
| Add behavioral tests; verify reachability | Step 7; behavior gate and interaction audit |
| Visual design review and workflow usability review | Step 8; design audit and workflow quality job |
| Pass mandatory gates; record limitations | Step 11; AI Verified gate (verification report and known limitations) |

Every change also states its scope, impact, baseline, risk, tests, design plan, documentation, data, security and
compatibility impact, performance and recovery in its phase record.
