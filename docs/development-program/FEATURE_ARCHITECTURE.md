# Feature Architecture

Prompt 2.4.1A2 (5.1.10). This record describes the universal feature registry, the presentation integration contract,
the dependency graph and impact analysis, and the workflow every new feature follows. The decision is
[ADR-029](ARCHITECTURE_DECISIONS.md). The generated [feature registry](FEATURE_REGISTRY.md) and
[settings reference](SETTINGS_REFERENCE.md) list the current entries.

## 1. What a feature is

A feature is something a person can do or rely on, with a stable, permanent, namespaced ID such as
`alarms.skipOccurrence` or `chores.recurrence.calendarUnits`. An ID is never reused or renamed. A retired feature keeps
its ID with the status `removed`.

The registry ([featureRegistry.ts](../../src/core/registry/featureRegistry.ts)) holds what only a person can state:

- purpose and capabilities, each a keyed statement (`{ key, text }`, permanent like the ID; see below);
- owner module and affected modules;
- parent feature and dependencies;
- the release that introduced it, the last release that changed it, and its revision;
- status;
- platforms, permissions and context;
- offline and sync behavior, and default visibility;
- accessibility guarantees, also keyed;
- the plan for each presentation;
- verification evidence, documents and source files.

It does not copy anything another registry holds. Actions, settings, widgets and module surfaces are referenced by ID:

| What a feature references | The registry that owns it | Derived from that registry, never copied |
| --- | --- | --- |
| Actions | [actionRegistry.ts](../../src/core/registry/actionRegistry.ts) | Handler, placements, modes, confirmation, safety, permission |
| Settings | [settingsRegistry.ts](../../src/core/registry/settingsRegistry.ts) | Binding, validation, scope, placements, search terms, dependencies |
| Widgets | [widgetRegistry.ts](../../src/core/registry/widgetRegistry.ts) | Hosts, size |
| Module surfaces | [moduleSurfaces.ts](../../src/core/registry/moduleSurfaces.ts) | Section, statistic or action of a module screen |
| Availability per mode | [presentationRegistry.ts](../../src/core/registry/presentationRegistry.ts) | Delivered, frame, hidden in Simple, planned |

Since Prompt 2.4.1A3 (5.1.11), each capability and accessibility statement has a key, such as
`chores.snooze#individualInterval`. The capability manifest lists every key, so the gate fails a release that loses one
even when the feature stays. A statement is covered by a behavioral contract or states `unverified` with the stage that
will verify it, never both. Contracts live in
[behaviorContracts.ts](../../src/core/registry/behaviorContracts.ts); see [Behavior preservation](BEHAVIOR_PRESERVATION.md).

A registered identity does not establish functional completion. The status says what is true, and the evidence says
how it was shown. Physical-device acceptance stays `pending` until the owner has tested it. A developer never sets it.

### Statuses

| Status | Meaning | Needs a note |
| --- | --- | --- |
| `implemented` | Works; automated evidence may be partial. | No |
| `implemented_verified` | Works, with automated evidence for every live presentation (a test, or the interaction audit reaching it). | No |
| `partial` | Some of what it promises works. | Yes: what does not |
| `platform_specific` | Works on some platforms only. | Yes |
| `permission_restricted` | Needs a permission or role the person may not have. | Yes |
| `temporarily_unavailable` | Switched off or broken for a stated reason. | Yes: why and until when |
| `planned` | Not built; the ID is reserved. | No |
| `deprecated`, `replaced`, `removed` | Retirement, only with the owner's authorization recorded in `deprecation.authorization`. | Yes |
| `regression_under_investigation` | A historical regression is open. | Yes: the defect |

## 2. Presentation integration contract

Every feature has a plan for all seven presentations. Simple, Advanced, Phone, Game Menu and Computer are live.
Minimalist and Custom are reserved: their plans must be `future_dependency` and name the batch they wait for
(Prompts 2.5 and 2.6). The validator refuses a plan that would activate a reserved mode.

Each plan has a disposition, says in plain words where a person finds the feature, and lists the evidence that a person
reaches it there:

- `primary_action`, `secondary_action`, `contextual_action`;
- `nested_destination`, `dropdown_item`, `record_control`;
- `optional_widget`, `optional_panel`;
- `central_setting`, `user_configurable`;
- `layout_editor_component`;
- `platform_specific`, `unavailable`, `future_dependency`.

The last three need a justification. Where the presentation registry says a module is hidden in Simple unless switched
on, the plan must say so (`condition`) or mark the feature unavailable. When a plan offers actions, it names their
placement, and the validator checks it against the action's allowed placements and modes.

**Actual runtime access.** Evidence is a test file, or `audit:<view>` and `audit:@<stage>` for the interaction audit,
which drives the built application in headless Chrome. The following command reads an audit report and says, for each
feature and live mode, whether the audit reached it there:

```
npm run features -- access --audit <report.json>
```

Its possible results:

- reached;
- missing, when the audit ran it with a finding or did not reach it, which fails the command;
- not run in that report.

This is browser evidence, not device evidence.

## 3. Actions, widgets, controls and settings

One business operation exists once, in its owning module. Every placement calls `executeAction(id, context, payload)`
([actionRegistry.ts](../../src/core/registry/actionRegistry.ts)), which takes no placement input. A header button,
a floating button, a Game Menu tile and a Computer toolbar therefore run the same checks and deliver the same request.
`tests/featureArchitecture241A2.test.ts` checks this for every action of a registered feature.

A setting has one definition and one stored field. The Settings Center and a module's settings page use the same
definition, and no stored field is bound by two settings. The [settings reference](SETTINGS_REFERENCE.md) lists every
setting with:

- identity, owner and category;
- description, control and validation (valid values and units);
- default, read through the setting's own reader;
- scope, which also says which devices it affects, and binding;
- permission, placements and default visibility;
- dependencies and search terms.

A feature's stored preferences must be consistent. Each one is either bound by a registered setting that the feature
lists, or recorded in [settingsCoverage.ts](../../src/core/registry/settingsCoverage.ts) as something other than a
setting. The validator refuses anything else as an inconsistent state binding.

**Settings preservation.** How each kind of change to an existing setting is detected at 5.1.10:

| Change | How it is detected |
| --- | --- |
| Removed | The capability gate refuses a setting that disappears without an authorized retirement. Settings are in the capability manifest. |
| Loses its binding | `tests/settingsCoverage241.test.ts` requires every stored field to be bound or recorded. A changed binding changes the setting's revision, which the gate reports for review. |
| Loses search discoverability | Search terms are part of the revision. The Settings Center search tests cover the registry. |
| Becomes available to unauthorized users | `permission` is part of the revision. The server checks the role regardless. |
| Becomes inaccessible | Partly: the interaction audit opens the Settings pages in four configurations, and a module that hides a setting keeps it in the Settings Center. |
| Stops affecting its behavior | Only where a module's own tests check the effect. There is no universal behavioral check. |
| Incorrectly reset during migration | The database migration tests on fixtures, for the stores they cover. |

Universal behavioral and migration checks for every setting belong to Prompt 2.4.1A3 (feature preservation). Per-setting
user documentation (effects on records, limits) and direct links from Settings to it belong to 2.4.1A9 and 2.4.1A10.

Every action that its module performs (`handled: true`) must have a handler in the source:

- `useActionHandler`;
- a `data-action` control;
- a module that takes the request by ID;
- or a global handler.

The validator refuses a missing handler for any action, registered as a feature or not.

## 4. Dependency graph and impact analysis

Dependencies are explicit:

- `requires`: does not work without it;
- `data`: reads its records;
- `enhances`: works without it, better with it.

Parent links also count. The validator refuses cycles through `parent`, `requires` and `data`, and orphans: unknown
parents, dependencies, owners, views and IDs.

```
npm run features -- impact [--base <ref>] [--files a,b] [--json]
```

This lists the features a change affects and why:

- **Directly:** a declared source file, a file that uses one of the feature's registered IDs, the defining registry,
  or a changed registry entry.
- **Transitively:** features that require it, read its records or are part of it.

For each affected feature, it lists what to check:

- modules and views;
- live presentations;
- actions, settings and widgets;
- records and fields, permissions and sync;
- migration notes and design contracts;
- tests, audits and documents.

It also lists changed files that no feature is linked to. For example, a change to `src/core/recurrence.ts` reaches
the chores recurrence and snooze features. That impact includes the modules that read due dates: Today, Calendar, the
period planner, Home, Quick Glance and Custom Tabs.

Impact analysis finds what it can see. It does not claim complete automatic detection. Behavior that reaches a feature
some other way needs the file declared in the feature's `sources`.

## 5. New-feature workflow

The following command prints a `planned` registry entry with `SCAFFOLD` placeholders:

```
npm run features -- new --id <area.name> --owner <module> --title "<title>" [--write]
```

With `--write`, it also writes a checklist under `docs/development-program/features/` and a test file of `it.todo`
entries. It never overwrites. The validator refuses `SCAFFOLD` text in any status other than `planned`, so a generated
placeholder stays visibly incomplete and can never be verified automatically.

The generated checklist also has sections for:

- a design integration plan for each presentation;
- migration requirements;
- user documentation;
- registration templates for an action, a setting and a widget.

Every developer follows the same permanent workflow whenever they add or modify a feature:

1. **Update its authoritative definition:** the entry in `featureRegistry.ts`. Keep the status `planned` until the
   feature works, and make it honest after that.
2. **Identify affected modules:** `owner` and `affects`. Declare in `sources` the files that analysis cannot find.
3. **Identify applicable presentations:** write a plan for all seven. Minimalist and Custom stay `future_dependency`.
4. **Register associated actions, settings, controls and widgets** in their own registries before rendering them.
5. **Select appropriate integration locations** for each presentation. Do not force identical controls on every mode.
   A contextual menu in Simple, a focused sheet in Phone and a master and detail pane in Computer can all be right.
   Since 5.1.13 (Checkpoint AE), give the feature its `classification` and, while it is new or changed, an
   `integrationReview`: what you inspected, the alternatives, a plan for each live presentation and, for a material
   change, the owner's review. `npm run features -- check` refuses a placement without one
   ([Design integrity §2](DESIGN_INTEGRITY.md#2-placing-a-new-element-checkpoint-ae)).
   Since 5.1.20 (Prompt 2.4.1A11), a new or changed feature also declares its shared `architecture`. That covers its
   scopes, ownership, environment, inheritance, import and export, selective sync, copying and linking, default
   resources, recommendations, installation, resource versions, comparison, analytics and recovery, and it lists its
   dependencies. Each answer is `yes` with evidence, `no` with a reason, or `planned` with its owner batch. The check refuses a missing or unsupported declaration
   ([Shared architecture contracts](SHARED_ARCHITECTURE_CONTRACTS.md#feature-architecture-declaration)).
   Reach a destination only through the shared resolvers recorded there, never through a check of your own.
   **Verify permissions:** the owner role, workspace access, module switches and device permissions the feature needs,
   and that it refuses with a reason when one is missing.
6. **Implement actual functionality** once, in the owning module. Every placement calls `executeAction` or the
   setting's writer.
7. **Preserve existing features:** run `npm run features -- impact`, the affected tests and the policy gate. Give a
   delivered feature a behavioral contract with tagged tests (`[contract:<id>:<categories>]`) and at least one
   controlled mutant, and run `npm run features -- mutate --contract <id>`. Before a release, run
   `npm run features -- preserve` and `npm run features -- classify` against the last baseline, and classify every
   change in the phase record. A removal or degradation needs an authorized retirement record
   ([Behavior preservation §4](BEHAVIOR_PRESERVATION.md#4-authorized-removal-degradation-and-replacement-checkpoint-i)).
   Keep every existing layout preference and apply the migrations the change needs, tested on fixtures
   ([Layout migration protection](LAYOUT_MIGRATION_PROTECTION.md), [Database migrations](DATABASE_MIGRATIONS.md)).
   Verify that the feature is reachable in every presentation its plan names.
8. **Verify design integrity:** check the view's design contract (`moduleDesignContracts.ts`) and accessibility, and
   run the interaction audit and the design audit (`npm run audit:design`) for new or changed views. A changed screen
   needs new visual references and a change record ([Design integrity §4.6](DESIGN_INTEGRITY.md#46-updating-references-the-only-way)).
   Review the workflow too: the workflow quality job and its fault controls
   ([Functional quality](FUNCTIONAL_QUALITY.md)).
9. **Update Layout Explorer:** change the presentation registry's comparison entries when the module's availability
   changes.
10. **Update user-facing documentation and the release notes** (`src/data/changelog.ts` and `CHANGELOG.md`), then run
    `npm run features -- doc --write`. Since 5.1.19 (Prompt 2.4.1A10)
    this includes the public Help Center in `src/help/`. Link every delivered feature from an authored article, name
    each new action label in its module overview (`src/help/modules.ts`), give each new setting its default, range and
    effect, and keep any capability that has not shipped in a sentence that says it is planned. Verify the steps in the
    running app; a label that exists is not proof that the instruction works.
    `tests/helpCoverage241A10.test.ts` refuses most omissions. See [Offline Help](OFFLINE_HELP.md#maintenance).
11. **Pass mandatory release gates and record actual limitations.** Set `implemented_verified` only with tests and
    runtime access in each live presentation. Physical-device acceptance stays pending until the owner records it.

The phase record of every change states its scope, impact, baseline, risk, tests, design plan, documentation, data,
security and compatibility impact, performance and recovery. These obligations apply to every later prompt and to
development after 6.0.0. The [enforcement matrix](ENFORCEMENT_MATRIX.md#checkpoint-ac--permanent-development-policy)
shows which check enforces each one.

## 6. Safeguards

- **One registry.** The feature registry is the single authoritative store for feature facts. It references other
  registries and does not duplicate them.
- **Adoption ratchet.** The registry started with the features this assignment names.
  [unregistered-baseline.json](../../scripts/features/unregistered-baseline.json) lists every older action, setting and
  widget not yet claimed by a feature: 46, 105 and 17 at 5.1.10, and 45, 103 and 15 at 5.1.11. The
  [adoption plan](FEATURE_ADOPTION_PLAN.md) assigns every module with remaining IDs to one stage from 2.4.2 to 2.4.8,
  with completion criteria; `check` fails a module without a stage. `check` refuses a new one that is not in the baseline
  and that no feature claims, because that is new work without an integration plan. Registering an old one shrinks the
  baseline (`npm run features -- adoption --write`), and the command refuses to grow it.
- **Deterministic generation.** `FEATURE_REGISTRY.md`, `SETTINGS_REFERENCE.md`, `BEHAVIOR_CONTRACTS.md` and
  `FEATURE_ADOPTION_PLAN.md` are generated, sorted and free of
  timestamps. CI runs `npm run features -- check` on Linux, which fails when they are stale. The test suite checks the
  same on both platforms.
- **Build-time only.** The application never imports the feature registry, and a test checks that no source file does.
  The tools in [feature-tools.ts](../../scripts/features/feature-tools.ts) run under `tsx` and are kept out of the
  bundle and start-up. The capability manifest lists the features by ID, owner, status and revision, so the capability
  gate can see a feature disappear.
- **Honest status.** `implemented_verified` needs evidence in every live presentation. Two features registered at
  first as verified (`alarms.skipOccurrence`, `alarms.pins`) were lowered to `implemented`. The validator showed that
  nothing automated opens them inside Game Menu or Computer, although the audit reaches the Alarms screen there.

## 7. Limits

- At 5.1.10, the registry held 14 features; at 5.1.11 it holds 20, with 21 behavioral contracts. Most of the
  application is not registered yet (section 6). The adoption plan assigns the rest to stages 2.4.2 to 2.4.8.
- The presentation evidence for most features is the shared screen plus the audit reaching that view. A per-mode click
  path into every nested control is not automated.
- Handler detection is a source scan, line by line. It finds the recognized patterns, not every possible way to take a
  request.

## 8. Commands added in 5.1.11

| Command | What it does |
| --- | --- |
| `npm run features -- contracts` | Lists every contract with its tagged tests, assertions, mutants and categories. |
| `npm run features -- mutate [--contract <id>] [--mutant <id>] [--jobs <n>] [--json <file>]` | Runs the clean baseline, then every controlled mutant; fails on a surviving or unapplied mutant. CI runs it. |
| `npm run features -- preserve [--base <tag>]` | Compares this tree with a recorded baseline using the gate's rules and lists every failure. |
| `npm run features -- classify [--base <tag>]` | Lists additions, expansions, relocations, degradations and removals against a baseline, and other changes for review. |
| `npm run features -- plan [--write]` | Prints or writes the [feature adoption plan](FEATURE_ADOPTION_PLAN.md). |

`preserve` and `classify` use the candidate's own copy of the gate. The policy gate always uses the trusted copy from the
last Verified release.
