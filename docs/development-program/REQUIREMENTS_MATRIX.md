# Requirements matrix

<!-- Generated from release/policy/requirements.json by scripts/policy/requirements-report.mjs. Edit the JSON, then run the script. -->

Prompt 2.4.1A1 (safeguard 2). Every requirement of the expanded Prompt 2.4.1A program, with an immutable ID, its source, the stage that owns it, its acceptance, the evidence in this repository and its disposition. A developer claim is never evidence: each evidence entry is a file (test, tool or record) that exists, and `tests/requirementsMatrix241A1.test.ts` fails when one is missing. Titles are neutral; the private assignments hold the full text.

Statuses: **requested** (not yet done), **implemented** (in the source, not yet fully verified), **verified** (verified by the named tests and records), **owner-accepted** (the owner approved it; needs a recorded approval), **deferred-to-authorized-stage** (owned by a later, separately authorized stage) and **blocked** (needs an owner action, named in the notes).

| Status | Requirements |
| --- | --- |
| requested | 3 |
| implemented | 17 |
| verified | 25 |
| owner-accepted | 1 |
| deferred-to-authorized-stage | 43 |
| blocked | 0 |
| Total | 89 |

| ID | Requirement | Stage | Status | Evidence | Notes |
| --- | --- | --- | --- | --- | --- |
| CP-A | Checkpoint A — Complete existing architecture and feature audit | 2.4.1A1 | verified | `scripts/policy/capability-manifest.ts`<br>`release/baselines/manifests/5.1.7.json`<br>`docs/development-program/CAPABILITY_BASELINES.md`<br>`docs/development-program/INTERACTION_COVERAGE.md`<br>`docs/development-program/presentation-inventory.json`<br>`docs/development-program/REGISTRY_INVENTORY.md` | Historical reconciliation before 5.1.7 relies on release records and existing tests; releases before 5.1.7 have no capability manifest, so their exact inventories are unknown (CAPABILITY_BASELINES.md §5). |
| CP-B | Checkpoint B — Universal feature registry | 2.4.1A2 | deferred-to-authorized-stage | — | — |
| CP-C | Checkpoint C — Universal presentation integration contract | 2.4.1A2 | deferred-to-authorized-stage | — | — |
| CP-D | Checkpoint D — Automatic centralized settings integration | 2.4.1A2 | deferred-to-authorized-stage | — | — |
| CP-E | Checkpoint E — Universal actions, widgets, controls and components | 2.4.1A2 | deferred-to-authorized-stage | — | — |
| CP-F | Checkpoint F — Feature dependency graph and impact analysis | 2.4.1A2 | deferred-to-authorized-stage | — | — |
| CP-G | Checkpoint G — Historical feature baselines | 2.4.1A1 | verified | `release/baselines/index.json`<br>`release/baselines/retirements.json`<br>`scripts/policy/baseline.mjs`<br>`scripts/policy/capability-gate.mjs`<br>`scripts/policy/policy-gate.mjs`<br>`tests/policyGate241A1.test.ts`<br>`docs/development-program/CAPABILITY_BASELINES.md` | — |
| CP-H | Checkpoint H — Permanent feature preservation engine | 2.4.1A3 | deferred-to-authorized-stage | — | — |
| CP-I | Checkpoint I — Authorized feature removal and deprecation policy | 2.4.1A3 | deferred-to-authorized-stage | — | — |
| CP-J | Checkpoint J — Feature–presentation coverage gate | 2.4.1A3 | deferred-to-authorized-stage | — | — |
| CP-K | Checkpoint K — Historical regression test protection | 2.4.1A3 | deferred-to-authorized-stage | — | — |
| CP-L | Checkpoint L — Mandatory release enforcement | 2.4.1A11 | deferred-to-authorized-stage | — | — |
| CP-M | Checkpoint M — Developer feature scaffolding | 2.4.1A2 | deferred-to-authorized-stage | — | — |
| CP-N | Checkpoint N — Layout migration and stable identities | 2.4.1A4 | deferred-to-authorized-stage | — | — |
| CP-O | Checkpoint O — Future Custom layout reconciliation | 2.4.1A4 | deferred-to-authorized-stage | — | — |
| CP-P | Checkpoint P — Layout Explorer synchronization | 2.4.1A4 | deferred-to-authorized-stage | — | — |
| CP-Q | Checkpoint Q — Complete in-app Help and documentation center | 2.4.1A9 / 2.4.1A10 | deferred-to-authorized-stage | — | — |
| CP-R | Checkpoint R — Complete feature-level documentation | 2.4.1A10 | deferred-to-authorized-stage | — | — |
| CP-S | Checkpoint S — Presentation-specific documentation | 2.4.1A9 | deferred-to-authorized-stage | — | — |
| CP-T | Checkpoint T — Searchable Feature Explorer | 2.4.1A9 | deferred-to-authorized-stage | — | — |
| CP-U | Checkpoint U — Contextual help and guided discovery | 2.4.1A10 | deferred-to-authorized-stage | — | — |
| CP-V | Checkpoint V — Versioned release notes and new feature discovery | 2.4.1A10 | deferred-to-authorized-stage | — | — |
| CP-W | Checkpoint W — Documentation architecture, versioning and offline support | 2.4.1A9 | deferred-to-authorized-stage | — | — |
| CP-X | Checkpoint X — Documentation completeness and accuracy gate | 2.4.1A10 | deferred-to-authorized-stage | — | — |
| CP-Y | Checkpoint Y — Documentation center presentations | 2.4.1A9 | deferred-to-authorized-stage | — | — |
| CP-Z | Checkpoint Z — Feature quality and coverage reports | 2.4.1A11 | deferred-to-authorized-stage | — | — |
| CP-AA | Checkpoint AA — Visual and workflow regression system | 2.4.1A6 | deferred-to-authorized-stage | — | — |
| CP-AB | Checkpoint AB — Prove feature preservation and enforcement | 2.4.1A11 | deferred-to-authorized-stage | — | — |
| CP-AC | Checkpoint AC — Permanent development policy | 2.4.1A11 | deferred-to-authorized-stage | — | — |
| CP-AD | Checkpoint AD — Module-specific UI/UX design contracts | 2.4.1A5 | deferred-to-authorized-stage | — | — |
| CP-AE | Checkpoint AE — Mandatory feature integration design review | 2.4.1A5 | deferred-to-authorized-stage | — | — |
| CP-AF | Checkpoint AF — Permanent UI design-system enforcement | 2.4.1A5 | deferred-to-authorized-stage | — | — |
| CP-AG | Checkpoint AG — Functional implementation integrity and no-placeholder gate | 2.4.1A6 | deferred-to-authorized-stage | — | — |
| CP-AH | Checkpoint AH — Permanent visual design baselines and regression review | 2.4.1A5 | deferred-to-authorized-stage | — | — |
| CP-AI | Checkpoint AI — Workflow usability and feature placement quality | 2.4.1A6 | deferred-to-authorized-stage | — | — |
| CP-AJ | Checkpoint AJ — Customization-safe UI integration and responsive placement | 2.4.1A4 | deferred-to-authorized-stage | — | — |
| CP-AK | Checkpoint AK — Independent design and implementation acceptance | 2.4.1A6 | deferred-to-authorized-stage | — | — |
| CP-AL | Checkpoint AL — Prove design and functional quality enforcement | 2.4.1A6 | deferred-to-authorized-stage | — | — |
| CP-AM | Checkpoint AM — Data safety and migration verification | 2.4.1A7 | deferred-to-authorized-stage | — | — |
| CP-AN | Checkpoint AN — Sync, concurrency and data invariants | 2.4.1A7 | deferred-to-authorized-stage | — | — |
| CP-AO | Checkpoint AO — Security, privacy and supply chain | 2.4.1A7 | deferred-to-authorized-stage | — | — |
| CP-AP | Checkpoint AP — Runtime reliability and native lifecycle | 2.4.1A8 | deferred-to-authorized-stage | — | — |
| CP-AQ | Checkpoint AQ — Performance and resource regression prevention | 2.4.1A8 | deferred-to-authorized-stage | — | — |
| CP-AR | Checkpoint AR — Failure containment and recovery | 2.4.1A8 | deferred-to-authorized-stage | — | — |
| A1-S1 | Trusted baseline identities recorded before changes | 2.4.1A1 | verified | `release/baselines/index.json`<br>`docs/development-program/CAPABILITY_BASELINES.md`<br>`docs/development-program/REPOSITORY_PROTECTION.md` | 5.1.7 tag, commit, asset SHA-256, channel sequence and settings recorded; no private keys copied. |
| A1-S2 | Requirements-to-evidence matrix | 2.4.1A1 | implemented | `release/policy/requirements.json`<br>`docs/development-program/REQUIREMENTS_MATRIX.md`<br>`scripts/policy/requirements-report.mjs` | This matrix; statuses are updated by each stage. |
| A1-S3 | Minimum enforceable policy judged by the trusted revision | 2.4.1A1 | implemented | `scripts/policy/policy-gate.mjs`<br>`scripts/policy/capability-gate.mjs`<br>`release/policy/protected-paths.json`<br>`release/policy/required-checks.json`<br>`.github/workflows/build-apps.yml`<br>`scripts/release/release.mjs`<br>`tests/policyGate241A1.test.ts` | Enforced at publication and promotion by the release controller and CI. Merge-time enforcement needs the owner settings in REPOSITORY_PROTECTION.md; until then protected changes are detected and listed, not prevented. |
| A1-S4 | Separate development, independent review and promotion authority | 2.4.1A1 | owner-accepted | `release/policy/governance.json`<br>`docs/development-program/RELEASE_GOVERNANCE.md`<br>`docs/development-program/REPOSITORY_PROTECTION.md`<br>`.github/workflows/promote-verified.yml` | Amended by the owner (GOV-2026-12-07): mandatory independent approval before Verified promotion was replaced by automatic AI Verified promotion. Separation of duties is not established and is not claimed (RELEASE_GOVERNANCE.md section 6). Independent approval remains an optional configuration; retirements still need a recorded approval. |
| A1-S5 | Tamper-evident approvals and exceptions | 2.4.1A1 | implemented | `scripts/policy/capability-gate.mjs`<br>`release/baselines/retirements.json`<br>`tests/policyGate241A1.test.ts` | Only GitHub-recorded environment reviews count; no approval exists yet. |
| A1-S6 | Safe concurrent development | 2.4.1A1 | implemented | `docs/development-program/TRUST_BOUNDARY.md`<br>`AGENTS.md` | One developer at a time on main, as AGENTS.md requires. |
| A1-S7 | Protected critical-workflow inventory and initial fail-closed tests | 2.4.1A1 | verified | `release/policy/critical-workflows.json`<br>`tests/policyGate241A1.test.ts` | Negative controls: tampered baseline, missing gate, stale evidence, forged approval, unauthorized policy change. |
| A1-S8 | Architecture change control and incident procedure | 2.4.1A1 | implemented | `docs/development-program/TRUST_BOUNDARY.md` | Core invariants and evidence locations listed; later stages extend them. |
| OWNER-FIX-01 | Phone Today pinned header and scrolled-content bleed | 2.4.1A1 | verified | `tests/overlayPolicy241A1.test.ts`<br>`docs/development-program/OVERLAY_POLICY.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-02 | Keyboard-aware suggestion lists replace native datalists | 2.4.1A1 | verified | `tests/keyboardSelectors241A1.test.tsx`<br>`tests/keyboardReveal241A1.test.ts`<br>`docs/development-program/INPUT_CONTROLS.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-03 | One notification manager with exact batch undo | 2.4.1A1 | verified | `tests/toastManager241A1.test.ts`<br>`tests/scopedUndo241A1.test.ts`<br>`tests/toastIntegration241A1.test.tsx`<br>`docs/development-program/IN_APP_NOTIFICATIONS.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-04 | Independent alarm pins | 2.4.1A1 | verified | `tests/alarmPins241A1.test.tsx`<br>`docs/development-program/ALARM_PINS_AND_TIME_BAR.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-05 | Native pinned alarm notifications | 2.4.1A1 | verified | `tests/alarmPins241A1.test.tsx`<br>`docs/development-program/ALARM_PINS_AND_TIME_BAR.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-06 | Conditional Time Suite bar | 2.4.1A1 | verified | `tests/alarmPins241A1.test.tsx`<br>`docs/development-program/ALARM_PINS_AND_TIME_BAR.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-07 | Time Suite bar settings and overflow | 2.4.1A1 | verified | `tests/alarmPins241A1.test.tsx`<br>`docs/development-program/ALARM_PINS_AND_TIME_BAR.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-08 | Application-wide interaction audit | 2.4.1A1 | verified | `scripts/interaction-audit.mjs`<br>`scripts/lib/workflowProbe.mjs`<br>`tests/interactionAuditMatrix241A1.test.ts`<br>`docs/development-program/INTERACTION_COVERAGE.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-09 | Defect inventory and correction of audit findings | 2.4.1A1 | verified | `docs/development-program/DEFECT_INVENTORY.md`<br>`tests/choreRoomUndo241A1.test.tsx`<br>`tests/keyboardReveal241A1.test.ts`<br>`tests/learningCardMessage241A1.test.tsx` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-10 | Shared overlay and sticky policy | 2.4.1A1 | verified | `src/styles/layers.css`<br>`src/core/shellInsets.ts`<br>`docs/development-program/OVERLAY_POLICY.md` | Automated and emulated verification; owner physical-device testing pending. |
| OWNER-FIX-11 | Interaction audit gate in CI | 2.4.1A1 | verified | `.github/workflows/build-apps.yml`<br>`scripts/interaction-audit.mjs` | Automated and emulated verification; owner physical-device testing pending. |
| COMMON-01 | Repository and development program | Every stage | implemented | `docs/development-program/DEVELOPMENT_HANDOFF.md` | — |
| COMMON-02 | Primary owner requirements | Every stage | implemented | `docs/development-program/DEFECT_INVENTORY.md` | — |
| COMMON-42 | Performance requirements | Every stage | implemented | `docs/development-program/PERFORMANCE_BASELINE.md`<br>`scripts/bench-a1.ts` | 5.1.7 and 5.1.8 measured on the same data: start-up about 4 ms slower on Phone and 7 ms on Computer (not significant); typing, scrolling, Settings and memory unchanged; no budget exceeded. Batch Undo about 2x faster than step by step. Measured in headless Chrome and Node, not on the owner's devices, which stay pending. |
| COMMON-43 | Accessibility requirements | Every stage | implemented | `tests/accessibilityNotifications23.test.tsx` | — |
| COMMON-44 | Preserve all existing functionality | Every stage | verified | `release/baselines/manifests/5.1.7.json`<br>`scripts/policy/policy-gate.mjs` | — |
| COMMON-45 | Data, security and privacy requirements | Every stage | implemented | `tests/credentialProtection.test.ts`<br>`docs/development-program/CREDENTIAL_STORAGE.md` | — |
| COMMON-46 | Complete local verification | Every stage | verified | `docs/development-program/TESTING_AND_VERIFICATION.md`<br>`docs/development-program/INTERACTION_COVERAGE.md` | On the release source 47213b6: both typechecks, Vitest 150 files with 1,494 passed and 6 opt-in skipped, the interaction audit with 0 findings. |
| COMMON-47 | Packaged Android 17 acceptance | Every stage | verified | `release/acceptance/5.1.8.json`<br>`docs/development-program/TESTING_AND_VERIFICATION.md` | Packaged build 5255 on two disposable Android 17 (API 37) emulators, including a direct in-place upgrade from published 5.1.7 with a remembered sign-in, a downloaded track and a stored attachment. Physical-device testing is pending. |
| COMMON-48 | Packaged Windows 11 acceptance | Every stage | verified | `release/acceptance/5.1.8.json`<br>`docs/development-program/TESTING_AND_VERIFICATION.md` | Packaged portable on an isolated Windows 11 x64 profile created by published 5.1.7, after the upgrade and a cold restart. The owner's profile was not used. Physical-device testing is pending. |
| COMMON-49 | Release Planaday 5.1.8 | Every stage | verified | `release/checkpoints/5.1.8.json`<br>`release/channel/inputs/5.1.8.json`<br>`release/baselines/index.json`<br>`docs/development-program/phases/02.md`<br>`docs/development-program/RELEASE_CHECKPOINTS.md` | Published as the v5.1.8-rc.1 prerelease from 47213b6 and verified without signing in. Promoted automatically as AI Verified under GOV-2026-12-07 (run 47962440958, sequence 15) with no human approval; the capability baseline is recorded. Owner physical-device testing is pending. |
| COMMON-50 | Live in-app upgrade verification | Every stage | verified | `docs/development-program/TESTING_AND_VERIFICATION.md`<br>`docs/development-program/RELEASE_CHECKPOINTS.md`<br>`release/checkpoints/5.1.8.json` | Published 5.1.7 on a disposable Android 17 emulator and on an isolated Windows 11 profile found 5.1.8 on the Verified channel (sequence 15) through Settings > Software Updates, verified the download, installed it and recorded "Verified after restart: running 5.1.8". The update on the owner's own devices is part of the pending physical-device testing. |
| COMMON-51 | Final records and post-release CI | Every stage | implemented | `docs/development-program/phases/02.md`<br>`docs/development-program/IMPLEMENTATION_PROGRESS.md`<br>`docs/development-program/DEVELOPMENT_HANDOFF.md` | Phase record, verification, progress, prompt index, handoff, known issues and performance records updated for 5.1.8; post-push CI on the records commit is recorded in the next handoff. |
| COMMON-52 | Required durable documentation | Every stage | implemented | `docs/development-program/DEVELOPMENT_HANDOFF.md` | — |
| COMMON-53 | Final comprehensive report | Every stage | implemented | `docs/development-program/phases/02.md` | The final report was given to the owner; its durable content is in the phase record, the verification record and the handoff. |
| COMMON-54 | Usage limit and handoff policy | Every stage | implemented | `docs/development-program/DEVELOPMENT_HANDOFF.md` | — |
| COMMON-55 | Future prompt boundaries | Every stage | implemented | `docs/development-program/PROMPT_INDEX.md` | — |
| COMMON-56 | Non-negotiable requirements | Every stage | implemented | `AGENTS.md` | — |
| LEGACY-310 | 310 legacy redesign combinations | 2.4.2–2.4.9 | deferred-to-authorized-stage | `src/core/registry/redesignCoverage.ts`<br>`docs/development-program/UI_REDESIGN_LEDGER.md` | — |
| GOV-01 | AI Verified promotion without mandatory human approval | GOV-2026-12-07 | verified | `release/policy/governance.json`<br>`scripts/policy/ai-verified.mjs`<br>`scripts/policy/policy-gate.mjs`<br>`.github/workflows/promote-verified.yml`<br>`tests/aiVerifiedGovernance.test.ts`<br>`docs/development-program/RELEASE_CHECKPOINTS.md` | The promote-mode gate and the workflow job ai-verified decide promotion; approval jobs run only when the governance record requires them. Exercised on 5.1.8: dry run 47962199147 and real run 47962440958 ran ai-verified and promote, with both approval jobs skipped. |
| GOV-02 | Every automated safeguard retained; no silent policy weakening | GOV-2026-12-07 | verified | `scripts/policy/ai-verified.mjs`<br>`tests/aiVerifiedGovernance.test.ts`<br>`tests/policyGate241A1.test.ts`<br>`docs/development-program/RELEASE_GOVERNANCE.md` | Negative controls: failed CI, missing CI, wrong acceptance source, wrong runs or Docker counts, unamended weakening, overstated report and altered signature all fail. |
| GOV-03 | Evidence-based verification report and grouped notes in the signed manifest, compatible with older clients | GOV-2026-12-07 | verified | `scripts/release/verified-channel.mjs`<br>`release/channel/inputs/5.1.8.json`<br>`tests/aiVerifiedGovernance.test.ts`<br>`docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md` | Older clients verify the same signature and read the same release fields; the weekly refresh keeps the extension. |
| GOV-04 | Promote the existing 5.1.8 release under the amendment | GOV-2026-12-07 | verified | `release/channel/inputs/5.1.8.json`<br>`release/checkpoints/5.1.8.json`<br>`release/baselines/index.json`<br>`docs/development-program/RELEASE_CHECKPOINTS.md`<br>`docs/development-program/TESTING_AND_VERIFICATION.md` | Promoted at sequence 15 (run 47962440958) without approval and without rebuilding: release:verify checked the 6 original files before and after, and the channel document was added as a new asset. Published 5.1.7 on Android and Windows discovered and installed it. |
| GOV-05 | Personally Verified records: optional, never fabricated, per device, platform and artifact, revocable, private | 2.4.1A1-M1 | requested | — | Maintenance assignment 2.4.1A1-M1 (5.1.9). |
| GOV-06 | Software Updates page with AI Verified and Personally Verified status, history and update preferences in every layout | 2.4.1A1-M1 | requested | — | Maintenance assignment 2.4.1A1-M1 (5.1.9). |
| GOV-07 | In-app verification report that distinguishes automated, simulated, emulator, packaged and physical testing | 2.4.1A1-M1 | requested | — | Maintenance assignment 2.4.1A1-M1 (5.1.9). |
| GOV-08 | Reconcile the version schedule for the maintenance assignment | GOV-2026-12-07 | implemented | `docs/development-program/PROMPT_INDEX.md`<br>`docs/development-program/phases/02.md`<br>`docs/development-program/DEVELOPMENT_HANDOFF.md` | 2.4.1A1-M1 takes 5.1.9; 2.4.1A2 to 2.7.2 move one patch later (5.1.10 to 5.1.39); 2.8 stays at 5.2.0. Closed when 5.1.9 is published. |
