# Behavior Preservation

Prompt 2.4.1A3 (Checkpoints H to K, 5.1.11). This record explains how Planaday keeps what a feature *does*, not just its ID. It also explains how a change that removes or weakens something gets classified and authorized, and what the checks cannot see.

Related records:

- [Behavioral contracts](BEHAVIOR_CONTRACTS.md): generated, one section per contract.
- [Feature adoption plan](FEATURE_ADOPTION_PLAN.md): generated.
- [Feature architecture](FEATURE_ARCHITECTURE.md).
- [Capability baselines](CAPABILITY_BASELINES.md).
- [ADR-030](ARCHITECTURE_DECISIONS.md).

## Preservation in 5.1.13

Prompt 2.4.1A5 carried forward 25 features, 31 behavioral contracts, 203 tagged tests and 73 controlled mutants. The exact candidate killed all 73 mutants and the cumulative comparison found zero removals. The new [design integrity checks](DESIGN_INTEGRITY.md) protect how screens are composed, named and reached. Behavioral contracts and their independent expectations still establish the result of an action. [Verification](TESTING_AND_VERIFICATION.md#prompt-241a5-verification)

## Why IDs are not enough

The 5.1.10 gate failed a release that removed a module, setting, action, widget, surface or feature ID. A feature could still lose its behavior while keeping its ID. For example, snoozing a chore could move the wrong date, or a monthly chore could become every 30 days. Neither change would have failed the gate.

5.1.11 adds three layers:

1. **Behavioral contracts** state what a feature must keep doing and name the tests that show it.
2. **Controlled mutations** prove that those tests notice when the behavior is broken.
3. **Reduction rules** in the trusted capability gate compare availability, safeguards and the tests themselves with the last Verified release.

## 1. Behavioral contracts

Contracts live in `src/core/registry/behaviorContracts.ts`. The file is build-time only: the application does not import it, and `npm run verify:bundle` finds none of it in the bundle.

Each contract states:

- the feature and the keyed capabilities it covers;
- its purpose and preconditions;
- the actions a person takes and the expected results;
- what is persisted, its integrity, side effects and failure behavior;
- undo, restart, offline and sync behavior;
- platforms, presentations, permissions and dependencies;
- the test categories it must keep;
- an **oracle**: where the expected values come from.

The oracle must not be the implementation. The check refuses an oracle text that names a subject file.

Each contract also keeps a history and names its subject files, its test files and its controlled mutants.

**Keyed statements.** Each capability and accessibility statement of a feature has a stable key, for example `chores.snooze#individualInterval`. A statement is either covered by a contract or marks itself `unverified` with the stage that will verify it, never both. Ten statements are unverified in 5.1.11. The [feature registry](FEATURE_REGISTRY.md) lists them.

**Tags.** A test joins a contract by a tag in its `describe` or `it` title:

- `[contract:<id>]` adds the test to the contract;
- `[contract:<id>:sync,offline]` also names the categories the test verifies.

A `describe` tag applies to every test inside it. The scanner (`scanTestSource` in `scripts/policy/capability-manifest.ts`) reads test files with the TypeScript parser, not by running them. A test inside a loop counts once.

**The 21 contracts** cover every delivered registered feature. The [generated record](BEHAVIOR_CONTRACTS.md) lists them with their tagged tests, assertions and mutants. Examples from the assignment:

| Behavior | Contract | Oracle |
| --- | --- | --- |
| Snoozing a chore moves the correct due date | `chores.snooze.dueDate` | 1,500 seeded cases against a calendar walk written in the test |
| Month-based recurrence uses calendar arithmetic | `chores.recurrence.calendarArithmetic` | 4,000 seeded cases against a month-length table and leap-year rule |
| Skipping an alarm keeps the rest of the series | `alarms.skip.preservesSeries` | A seeded series compared before and after a skip, plus a merge of an older and a newer restore |
| Offline music plays | `music.offline.plays` | The downloaded file is the source, with no network |
| A setting changes its feature | `chores.snooze.defaultSetting` | Writing the setting through the Settings path changes the default interval, and a 2-day default migrates |
| Module layout overrides stay independent | `layouts.override.independent` | One module's override leaves the others and the app layout unchanged |
| A custom layout keeps its placements | `layouts.profiles.placements` | Restart, export and import round trips compared field by field |

## 2. Controlled mutations

Each contract names at least one mutant: an exact edit to a subject file that removes the behavior. The kinds are:

- removed branch;
- changed calculation units;
- skipped persistence write;
- bypassed authorization;
- swallowed failure;
- duplicated side effect;
- hidden control;
- placeholder control;
- removed accessible name;
- boundary;
- skipped sync write.

`npm run features -- mutate` (CI: `linux-tests`) works in three steps:

1. **Clean run.** It first runs every tagged test file without mutations. Every tagged test must pass.
2. **One run per mutant.** For each mutant, `PLANADAY_MUTANT` names a spec file. A Vitest-only transform in `vite.config.ts` applies the edit and writes a marker. The transform runs `enforce: 'pre'` and only under Vitest. A build with the variable set stops with an error.
3. **Judging.** A mutant counts as killed only when a test tagged for its contract fails. The run reports a problem in any of these cases:
   - a mutant survives;
   - the marker is missing;
   - the file was never loaded;
   - the find text no longer occurs exactly once.

In 5.1.11, all 43 mutants were killed against a passing clean run. Mutants are never shipped: the transform cannot run in a build, and the spec files live in `node_modules/.cache/planaday-mutants`.

**What the mutants found while 5.1.11 was being built:**

- `actions.offlineRuns` survived because no registered action needs a connection. A fixture action that does now covers it.
- `outbox.createNotQueued` survived because a later update queued the record anyway. The test now checks that the creation itself is queued.
- `autoInstall.cancelNotFinal`, which removed `autoInstallCancelled = true`, was **equivalent**: another flag already stops a second decision, so no test could fail. It was replaced by a mutant that re-opens the decision. Its contract history records this.

**Seeded randomized tests.** The tests for calendar arithmetic, snooze and alarm series use a fixed mulberry32 seed. The seed and the case count are part of each test, so a failure reproduces exactly.

## 3. Reduction rules

The capability manifest (`scripts/policy/capability-manifest.ts`) emits six new categories when the source has `behaviorContracts.ts`. They are:

| Category | What it records |
| --- | --- |
| `featureCapabilities`, `featureAccessibility` | Each keyed statement, with its feature and the contracts that cover it. |
| `featureDetail` | Per feature: status, platforms, presentations, offline and sync level, permissions, dependencies, records and fields, and the views, actions, settings, widgets, surfaces and preferences it claims. |
| `contracts` | Per contract: categories, covers, subjects, mutants, history, and its tagged tests with their status, assertions, literal-only assertions and hashed literal expectations. |
| `testProtection` | The test configuration (include, exclude, retry, timeouts, setup files, the `test` script, any `vitest.config` or `vitest.workspace`). Per test file: tests, assertions, literal-only assertions, skipped, focused, todo and conditional titles, and mocked modules. |
| `safeguards` | Per action, setting and widget: the confirmation, safety, permission, requirements, placements, presentations, control limits, hosts and sizes. Also the file types each picker accepts and the actions each Android notification offers. |

Earlier baselines regenerate byte for byte because these categories appear only when the contracts file exists (`npm run policy:baselines -- verify --regenerate`).

`compareBehavior` in `scripts/policy/capability-gate.mjs` fails any of the following unless an authorized retirement names it.

**Features:**

- a platform, presentation, offline or sync level lowered;
- a status that is no longer delivered;
- a stored record or field lost;
- a view lost;
- an action, setting or widget that no feature claims any more (moving one to another feature is allowed);
- a dependency on a feature that is not registered;
- a statement that loses its contract.

**Contracts:**

- a category or covered capability removed;
- a mutant removed;
- a category with no running test;
- fewer tagged tests or assertions;
- a removed literal expectation;
- newly conditional, literal-only or non-running tagged tests.

**Test suite:**

- an include pattern removed or an exclude added;
- retries, or a raised timeout;
- a changed `test` script, or a new config or workspace file;
- `passWithNoTests`;
- newly skipped, todo or conditional tests;
- focused tests (`.only`);
- more literal-only assertions.

Fewer tests or assertions in a file, and new mocks, are listed as changes for review.

**Safeguards:**

- a confirmation dropped;
- a lower safety class;
- a permission, requirement or offline ability lost;
- fewer placements or presentations;
- an action that now only opens its view;
- a narrower number range, fewer choices or shorter text;
- fewer platforms, or lost exposure in the module;
- a widget with fewer hosts, no offline use, no resizing or a smaller maximum size;
- a file type no longer accepted (widening to `image/*` counts as kept);
- fewer Android notification actions or a lost label.

**Expected changes that are not regressions.** Contract history entries for the candidate's release cover two cases:

- **A replaced test.** Name the tests in `replaced` and their successors in `by`. Every successor must exist and carry the contract's tag.
- **A corrected expectation.** Give `before`, `after` and `evidence` for the changed expected value.

Without such a record the reduction fails.

**When the rules take effect.** The policy gate loads the gate code, generator and policy files from the last Verified release, not from the candidate. These rules therefore protect candidates from **5.1.12** on, once 5.1.11 is Verified. For 5.1.11 itself, two things stand in:

- `tests/behaviorGate241A3.test.ts` builds the manifest of this tree and shows, by fixture candidates, that every rule fails its reduction;
- the 5.1.10 gate still protects every ID.

## 4. Authorized removal, degradation and replacement (Checkpoint I)

A redesign is not authorization to remove anything. Classify every change. `npm run features -- classify [--base <tag>]` lists additions, expansions, relocations, degradations and removals against a baseline. It lists other changed definitions for review, where the phase record classifies them as one of:

- a bug fix;
- a performance improvement;
- a visual redesign;
- a rename;
- a behavior-preserving replacement.

A reduction passes only with a retirement record in `release/baselines/retirements.json` approved by an owner review on the protected `verified-promotion` GitHub environment. `verifyRemovalRecord` requires these fields:

- `classification`: removal, degradation, deprecation or replacement;
- `features`;
- `reason`;
- `modules`, the affected modules and layouts;
- `consequences` for people and their data;
- `alternatives`;
- `migration`;
- `compatibility`;
- `documentation`;
- `verification`;
- `authorization`, the owner's reference;
- `implementedBy`.

A replacement also names `replacedBy`. The reviewer cannot be an implementer, so a developer cannot authorize their own removal.

A **replacement** must keep everything the retired feature had:

- every capability and accessibility key;
- platform, presentation, offline and sync availability;
- every record, view, action, setting and widget;
- every contract, moved to the new feature.

A less capable replacement fails even when it is approved: it is a degradation and must be recorded as one.

**Emergency security restrictions** follow the incident and release policies. The record says the restriction is temporary and gives its restoration plan. An emergency record cannot retire unrelated functionality.

No retirement exists. The tests use fixture approvals only.

## 5. The coverage gate (Checkpoint J)

`npm run features -- check` runs in CI (`linux-tests`, a required job), and the release preflight refuses a workflow whose `linux-tests` job no longer runs it or the mutations. In addition to the 5.1.10 checks, it fails when:

- a delivered feature has no contract;
- a keyed capability is neither covered nor marked unverified, or is both;
- a contract's tagged test is skipped, focused, asserts nothing or only literals, sits in an unlisted file, or mocks a subject;
- a declared category has no running test, or a test claims an undeclared one;
- a tag names an unknown contract or category;
- a mutant's text no longer occurs exactly once;
- a delivered source shows placeholder text such as "Coming soon";
- a feature's module is unknown to Layout Explorer, or a feature stores records without a migration;
- an ID names two different things across registries;
- a built-in layout profile, or the Computer or Game Menu defaults, references a mode, module, preset, view, action or widget that does not exist;
- a module with unregistered IDs has no adoption stage.

The 310 inventoried redesign combinations stay with their stages (`LEGACY-310`). A redesign gap never authorizes removing working functionality. Minimalist and Custom stay reserved. When a mode becomes generally available, its integration obligations become mandatory in its feature plans.

## Limitations

These are known and accepted. They are why the gate is combined with contracts, negative tests and review.

- **Mutation testing** shows that the tests catch the specific faults listed, not every possible fault. A mutant can be equivalent, as one was in 5.1.11, and survive without any test weakness. Mutants run in Vitest's jsdom environment, so native Android and Windows behavior is exercised through the bridges and fakes the tests use, not on devices.
- **Reachability** is declared, not discovered. A feature's views, placements and presentations come from the registries and its plan. The interaction audit checks that the views open and their controls work in all 26 configurations. Nothing proves that every capability can be reached by every path a person might take.
- **Test weakening.** The scanner counts assertions and recognizes literal-only ones, but it cannot judge whether a remaining assertion is meaningful. A test rewritten to check something weaker with the same number of assertions is caught only when its literal expectations changed, its contract's mutants survive, or review notices. Expected values computed at run time are not hashed.
- **Coverage.** Only delivered features in the registry have contracts: 20 features in 5.1.11. The 163 unregistered actions, settings and widgets are protected by ID only until their stage adopts them. The adoption plan states when.
- **Sources scanned by pattern.** File pickers whose accepted types are computed, and notification actions built outside `addAction(` calls, are not recorded.
- **Trust timing.** The new reduction rules protect candidates from 5.1.12 on (see section 3).
