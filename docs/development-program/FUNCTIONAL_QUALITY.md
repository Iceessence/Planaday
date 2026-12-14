# Functional quality and workflow acceptance

Prompt 2.4.1A6 joins actual workflow outcomes to the feature registry, behavioral contracts and visual protections. The workflow catalog links to existing feature and contract identifiers. It is development-only and describes acceptance evidence without defining app behavior.

## 5.1.20 acceptance

The [separate review](../../release/quality/acceptance/5.1.20.json) binds both archive and package digests and the exact workflow report. The suite covers 26 workflow rows across 11 workflows and detected all 17 fault controls. Five packaged checks fail on 5.1.19 and pass on both exact packages: AI consent, palette filtering, the helper switch, the Kanban names and the mobile bar label. [Outcomes and limits](TESTING_AND_VERIFICATION.md#prompt-241a11-verification)

## 5.1.19 acceptance

The [separate review](../../release/quality/acceptance/5.1.19.json) binds both archive and package digests and the exact workflow report. Help outcome workflows find and open a topic and read the stored application settings identity in the Advanced, Phone, Game Menu and Computer presentations. The suite covers 22 workflow rows across 9 workflows and detected all 15 fault controls. Simple is not yet among the workflow rows. [Outcomes and limits](TESTING_AND_VERIFICATION.md#prompt-241a10-verification)

## 5.1.18 acceptance

The [separate review](../../release/quality/acceptance/5.1.18.json) binds both archive and package digests and the exact workflow report. Help profile discovery and action placement add two workflow configurations, each preserving 290 unrelated records per run. The suite covers 16 workflow configurations and 12 fault controls; no Help-specific fault control was added. [Outcomes and limits](TESTING_AND_VERIFICATION.md#prompt-241a9-verification)

## 5.1.17 acceptance

The [separate review](../../release/quality/acceptance/5.1.17.json) binds both archive and package digests and the exact workflow report. Notes attachment recovery now exercises five presentations and preserves 289 other records per execution. The suite covers 14 workflow configurations and 12 fault controls. [Outcomes and limits](TESTING_AND_VERIFICATION.md#prompt-241a8-f1-verification)

## Required evidence

For an applicable new or materially changed feature, trace the user-facing action to the implementation, data source and independent expected outcomes. Exercise discovery in the assigned presentations, valid and invalid inputs, authorization, persistence and recovery. Check the observable operation and distinguish local/queued state from confirmed remote state. A scope such as presentation, permissions or sync needs a specific applicability decision. New or revised features marked `implemented` or `implemented_verified` need an outcome workflow. The verifier requires that the registered feature own the view, expected action and behavioral contract.

The workflow job boots the production web build in fresh Chromium contexts with deterministic populated data and an unavailable sync backend. Its Tasks journey exercises a real editor, save, exact outbox entry, reload, edit, cancel, completion, Undo and search in all five live presentations. Its Chores journey exercises per-record snooze, preservation of recurrence, Undo, reload and CSV content on Computer. The Settings journey changes an individual module layout and checks the persisted selection, the rendering after reload and the unaffected Chores module. The existing native, interaction, visual, service and contract tests supply their own scoped evidence. The service references in the catalog identify those paths explicitly. Browser evidence of an outbox write establishes a queued local change. Server integration tests establish remote application and authorization separately.

The harness records candidate and run attempt, build and fixture hashes, platform, actual viewport and module and shell modes, renderer, expected and actual outcomes, and elapsed time. It proves the outcomes by reading IndexedDB or capturing the generated CSV bytes. It checks exact record identities across transactions and reload and hashes the other record values before and after the operation. It observes visible and hittable controls and presentation-specific routes. A Phone detail sheet is closed with Back-equivalent Escape before the task list action.

## Placeholder and negative controls

The source check detects newly added direct JSX action handlers with empty bodies or explicit unimplemented throws. The A5 audit still finds enabled controls with missing handlers, unusable placement, hidden essential actions and related visual defects. Outcome checks catch a handler that runs without its intended effect. A deliberate disabled preview with an explained status, a native disclosure, and legitimate loading and empty states remain supported. Static detection is intentionally narrow. Unsupported data bindings, fake statistics, stale labels, misleading integration state and workflows that work only with one fixture require meaningful runtime comparisons and review.

The browser job injects failures on the disposable loopback fixture: no task write, the wrong planned date, an extra unrelated record, failed save with draft recovery, false success on failure, hidden Save, the wrong create route, Undo on a different record, an empty CSV and a layout choice without persistence. A fault must fail at its assigned observation. Tests for the policy gate cover stale evidence, wrong record identities or presentation, changed unrelated data, missing coverage, a negative control failing for the wrong reason, unsupported acceptance, self-review, reduced coverage and changed expected values. The 73 behavioral mutations and 40 visual controls remain separate suites.

## Independent acceptance

Code and evidence review occurs after implementation and is identified with the exact source. The release quality record tracks requirements, implementation, preservation, presentations, design, visual, usability, accessibility, performance, permissions, persistence, sync, documentation, packaged tests and owner acceptance independently. Each dimension names its actual verification level and evidence. The exact native run and attempt, both package hashes, the native archive digests and the workflow report hash bind the record to the candidate. The release gate reads the report from the successful job in the accepted native run and checks every configuration, required outcome and fault reason. Owner acceptance remains pending in automated records. The normal promotion procedure under GOV-2026-12-07 applies.

The last Verified source supplies the quality gate once it exists. The catalog, independent result checks, referenced service tests and browser job join the existing capability and policy protections. Add new browser cases as named modules in `scripts/quality/cases/` and link each case to its catalog entry. A proposed correction that changes protected verification needs separate review, a recorded comparison with the existing guarantee and the appropriate authorization for a reduction. The public record contains no personal data or private reviewer notes.

The browser jobs and static checks supplement actual packaged runs and human design judgment. Visual and workflow results do not establish aesthetic quality, complete accessibility, complete feature adoption or physical-device acceptance.

The post-release capability job at `9141b64` loaded the A6 quality verifier from the published 5.1.14 commit. It found zero cumulative capability removals across eight baselines. Its separate workflow job repeated the seven configurations and ten fault controls. [Post-release verification](https://github.com/Iceessence/Planaday/actions/runs/48685326749)
