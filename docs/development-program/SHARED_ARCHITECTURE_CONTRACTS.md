# Shared architecture contracts

Prompt 2.4.1A11 (5.1.20) records the contracts that every presentation, entry point and later batch builds on. The
source of truth is [`src/core/registry/sharedContracts.ts`](../../src/core/registry/sharedContracts.ts), a build-time
file the application does not import. [`tests/sharedContracts241A11.test.ts`](../../tests/sharedContracts241A11.test.ts)
checks every statement against the source, so a contract that stops being true fails the suite.

A contract records what exists. Organizations, environments, scoped settings and the four future presentations are
listed as planned, each with the batch that owns it. None of them is described as implemented.

## Scope and identity

| Scope | Status | Enforced by | Completed by |
|---|---|---|---|
| Installation | Implemented | `getOrInitSettings` | — |
| Device | Implemented | `getDevicePrefs`, `saveDevicePrefs` | — |
| Server | Partial | `runSyncCycle` (verified server only) | MF1 |
| Account | Implemented | `canAccessRecord`; Back history cleared on change | — |
| Workspace | Implemented | `canAccessRecord`; Back history cleared on change | — |
| Profile | Implemented | `isRecordVisibleForProfile` | — |
| Family member | Partial | Profile visibility; roles do not restrict actions yet | MF1 |
| Organization | Planned | — | MF1 |
| Environment | Planned | — | MF1 (Sandbox and snapshots: MF3) |
| Module configuration | Partial | Device layout contexts per presentation | MF2 |
| Shared resource | Implemented | `canAccessRecord`, `isRecordReadOnly` | — |

**Inheritance.** A value applies only in the scope that stores it. A broader value is a default that a narrower scope
copies once. It is never a live link, and nothing is written into another scope without an explicit action by the
person.

**Setting scopes.** No setting may declare a workspace or profile scope until MF2 provides scoped storage. 5.1.20
relabels the four Chores defaults as *Whole app on this installation*, because their values are stored in
`settings.modulePrefs` for the whole installation. The mobile bar option that read *Synced Across Devices* now reads
*Included in Backups*: app settings do not sync between devices and reach another device only through Backup &
Restore.

## Canonical identifiers

Each kind of identifier has one registry, and a new kind extends one of them:

- features: `FEATURE_REGISTRY`
- modules: `LAYOUT_MODULES`
- settings: `SETTINGS_REGISTRY`
- actions: `ACTION_REGISTRY`
- widgets: `WIDGET_REGISTRY`
- behavior contracts: `BEHAVIOR_CONTRACTS`
- destinations: `NavView`
- Settings destinations: `CENTER_CATEGORIES`

IDs are unique within each registry.

## Navigation and the module switch

*Settings → Navigation → Use &lt;module&gt;* decides whether a module is offered. A single check,
`destinationAccess` (`src/core/navigationAccess.ts`), gives that answer.

| Entry point | Obeys the switch |
|---|---|
| Sidebar, bottom bar and menu, Game Menu tiles, Computer lists | Yes |
| Command Palette | Yes, through `destinationAccess` (new in 5.1.20). Smart Home stays offered for connection recovery (Phase 01). |
| Global search | Yes: records of turned-off modules are not searched |
| Help Center | Yes: the module is reported Disabled with its setting and does not open |
| Placed actions and shortcuts | Yes: refused with the reason |
| Shell widgets and record links (for example the Computer inspector agenda) | **Pending owner decision**: open the record in its module |
| `#view/<id>` address | **Pending owner decision**: opens any registered destination (NAV-02) |
| In-module links (Receipts → Finance, Connection Manager → AI Assistant) | **Pending owner decision** |
| Automation navigation | **Pending owner decision** |
| Back | **Pending owner decision**: returns to the previous place |

Hiding a destination in a presentation, as Simple does, affects discovery only. A direct address and the palette still
open it.

### Owner decision: AL-004 and NAV-02

AL-004 asks every entry point, deep links included, to recheck the module switch. Prompt 2.2 (NAV-02) specifies that a
`#view/<id>` address opens any registered destination. The interaction audit, the design audit and the pinned visual
references open every module by address. Nine modules are off by default: Household, Health, Finance, Learning, Media,
Travel, People, Home Assets and AI Assistant.

Making addresses obey the switch would replace those nine modules with a refusal in every pinned reference, a material
visual departure that only the owner can approve. 5.1.20 therefore leaves the five pending entry points unchanged. The
options are:

1. Enforce the switch everywhere. The audit fixture then turns those modules on, and the references are re-pinned with
   the owner's approval.
2. Keep NAV-02 and define the switch as discovery only for addresses and links.

## Action safety

| Rule | Enforced by |
|---|---|
| Every placement runs `executeAction`; no presentation calls a module operation directly. | `actions.execution.safe` |
| A turned-off module, a layout preview, a missing connection or a missing owner role refuses the action with a reason. | `actions.execution.safe` |
| An action whose handler is still running is refused until it finishes (new in 5.1.20); a failed run releases it. Today's global handlers return before their work finishes, so this guards asynchronous handlers as they are added. | `actions.execution.singleRun` |
| Confirmation uses the app's own dialog. No native browser dialog is used anywhere (P3-07 and P4-01 guard). | `tests/sharedContracts241A11.test.ts` |
| Record changes go through the repository with history, so Undo restores them. | `tests/behaviorPreservation241A3.test.ts` |

## Interaction contracts

`INTERACTION_CONTRACTS` in `src/core/registry/sharedContracts.ts` lists the interaction rules every module and
presentation follows. Each names the checks that enforce it, and the tests confirm that each check exists. An
unfinished rule names the batch that finishes it.

| Rule | Status | Enforced by | Remaining |
|---|---|---|---|
| Every control has an accessible name; fields and selects have labels | Partial | `control.unlabeled` design rule, `skip.buttonUnnamed` mutant, Kanban label test | Selects and fields named only by their options or placeholder, which the design rule still accepts, such as Kanban’s Add Card form and board picker (2.4.2–2.4.8, accepted at 2.4.9) |
| Tab lists and section switchers say which item is selected | Planned | None yet | No check yet; most button switchers expose no selected state (2.4.2–2.4.8, accepted at 2.4.9) |
| Empty or invalid input creates nothing and says why; failed writes are reported | Partial | `task-save-no-write`, `task-false-success` and `task-write-failure` workflow controls | Some modules leave an empty submission silent (2.4.2–2.4.8) |
| Undo reverses exactly the last change in one step | Implemented | `task-undo-wrong-record` control, scoped Undo and notification tests | — |
| Deleting moves a record to Trash, restorable with its history, per workspace | Implemented | Chore, scoped Undo and workspace Trash tests | — |
| Saves, failures and Undo results are announced in words | Partial | `task-false-success` control, notification tests | Many module saves are not announced yet (2.4.9) |
| Colour and type come from theme tokens; text 4.5:1, boundaries 3:1 | Partial | Design lint ledger, `text.contrast` design rule | Some light-theme tokens fall short (2.4.9, palette changes need the owner's approval) |
| Controls keep a stable stacking order | Implemented | `control.overlap`, `control.obscured` and `layout.offscreen` design rules | — |
| Views respond to their container without clipping or page-wide scrolling | Partial | `text.clipped` and `layout.offscreen` design rules | Most views use one page breakpoint (2.4.9) |
| A failing module recovers in its own stage; navigation stays available | Implemented | Module error isolation and malformed record tests | — |

### Representative negative controls

`NEGATIVE_CONTROLS` names the checks that fail for each of the six representative faults. Each was confirmed in 5.1.20
by introducing the fault and seeing the named check fail.

| Fault | Caught by |
|---|---|
| A registered action is removed | Capability gate comparison (`tests/policyGate241A1.test.ts`) and the `skip.buttonHidden` mutant |
| A save writes nothing or the wrong value | `task-save-no-write` and `task-save-wrong-value` workflow controls, `snooze.notStored` mutant |
| A count is shown under the wrong label | `tests/negativeControls241A11.test.ts` (new in 5.1.20) |
| An action or destination ignores who may use it | `actions.ownerBypass` mutant, `help-grant-after-denial` workflow control |
| A module, action or feature loses its Help entry | `tests/helpCoverage241A10.test.ts` |
| Optional sample data is added without the person choosing it | `tests/negativeControls241A11.test.ts` (new in 5.1.20) |

The live summaries and sample data have no registered feature yet. Their tests join a behavioral contract when the
adoption stage that registers them runs ([feature adoption plan](FEATURE_ADOPTION_PLAN.md)).

## Permissions and AI requests

`src/core/aiClient.ts` is the only file that sends requests to an AI endpoint. Requests that carry a person's text
(`runAiCompletion` and `runAiSuggestion`) pass `decideAiSend` first. The connection test and model discovery follow
its endpoint rule and send no planner data:

- **AI off.** The request is refused and nothing is sent.
- **Endpoint.** Only HTTPS, or HTTP to a local address, is accepted. An address with a user name, password, query or
  fragment is refused.
- **Consent.** Personal text reaches an external (non-local) API only with the Explicit Privacy Opt-In. Turning AI on
  is not consent. Personal text means the planner context the AI Assistant adds and the text pasted into Propose
  Suggestion. A question typed to the assistant goes to the provider the person chose.

In 5.1.20, All-in-One → Automations & AI → **Propose Suggestion** uses this decision. A refused request says why and
that nothing was sent. The connection test sends no personal text and follows the same endpoint rule. The
`ai.send.consent` contract and its mutants verify this with synthetic text and a controlled fetch.

In 5.1.20 only *Enable Optional AI Assistant* copies its value to `aiEnabled`. Before, every AI Assistant setting
change did, so turning on the opt-in where a refusal points turned the All-in-One helpers off.

Recorded for later batches, not changed in 5.1.20:

- The All-in-One switch *Enable Local/BYOK AI Helpers* writes `aiEnabled` only, so it does not turn on the AI
  Assistant.
- Propose Suggestion does not check the AI Assistant module switch.
- Which addresses count as local follows the existing classifier unchanged. Whether to narrow it is an owner
  decision.

## Feature architecture declaration

Every feature that is new or changed since the last capability baseline declares its shared architecture in the
feature registry (`architecture` on its entry). The registry already records identity, destinations, actions,
settings, permissions, synchronization, dependencies, device availability, migration, presentation compatibility,
documentation and verification. The declaration adds the remaining dimensions:

| Dimension | Question it answers |
|---|---|
| `scope` | Which scopes own the data or preferences the feature reads and writes |
| `ownership` | Who owns the resources it creates and who may change, share or delete them |
| `environment` | How production, test and sandbox environments stay separate |
| `inheritance` | How values pass between scopes |
| `importExport` | Import and export of its data, including backups |
| `selectiveSync` | Choosing which of its data syncs, per device or per scope |
| `copyLink` | Copying, cloning and linking its resources |
| `defaultResources` | Default content it creates or offers |
| `recommendation` | Recommendations or suggestions it makes |
| `installation` | Installing optional parts such as packs, templates or models |
| `resourceVersion` | Versions of the resources it uses or creates, and how an update reaches existing copies |
| `comparison` | Comparing resources, versions or layouts |
| `analytics` | Statistics, counts or metrics it reports |
| `snapshotRecovery` | Snapshots, Undo, Trash and recovery after failure |

Each answer is one of three kinds:

- `yes` gives how it works and evidence: a file, or a `file#symbol` that must exist.
- `no` is the explicit not-applicable answer, with a reason.
- `planned` names the owner batch and what is not built.

`npm run features -- check` is fail-closed, as
[`scripts/features/architecture-contract.ts`](../../scripts/features/architecture-contract.ts) implements it. It
refuses a new or changed feature in these cases:

- the feature has no declaration;
- a dimension is missing;
- a `yes` lacks existing evidence;
- a `no` lacks a reason;
- a `planned` answer lacks an owner batch;
- a delivered feature stores data in a scope that is not built;
- a changed feature does not list its dependencies (an empty list says it has none).

Device availability is the registry's `platforms`, which every feature declares.

A feature that has not changed declares its dimensions when it next changes, the same rule the integration review
follows. In 5.1.20, `actions.safeExecution`, `navigation.destinationAccess` and `ai.privacyConsent` declare them. The
suite's negative tests show that each refusal fires.

## Presentations

| Presentation | Status | Owner |
|---|---|---|
| Phone, Simple, Advanced, Game Menu, Computer | Delivered | — |
| Minimalist | Reserved id; no selector can activate it | 2.5.x |
| Custom | Reserved id; no selector can activate it | 2.6.x |
| Menu Pages | Future; no runtime id | MP1–MP3 |
| Zoom Canvas | Future; no runtime id. Reuses the Whiteboard camera, minimap and bookmarks. | ZC1–ZC3 |

A presentation arranges registered modules, actions, settings and widgets. It never re-implements their behavior or
stores its own copy of records. Home, Back, search, Settings, Help and Trash stay reachable, and so do active alarms,
timers and music controls.

## Redesign batches (DOC-004)

`REDESIGN_BATCHES` in `src/core/registry/redesignCoverage.ts` no longer carries release numbers. Versions are
provisional, and the [prompt index](PROMPT_INDEX.md) alone assigns them.
