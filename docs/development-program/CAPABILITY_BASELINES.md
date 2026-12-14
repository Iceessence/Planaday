# Capability baselines

**Introduced:** Prompt 2.4.1A1 (release 5.1.8), Checkpoints A and G
**Tools:** [`scripts/policy/capability-manifest.ts`](../../scripts/policy/capability-manifest.ts) · [`scripts/policy/baseline.mjs`](../../scripts/policy/baseline.mjs) · [`scripts/policy/capability-gate.mjs`](../../scripts/policy/capability-gate.mjs) · [`scripts/policy/policy-gate.mjs`](../../scripts/policy/policy-gate.mjs)
**Records:** [`release/baselines/index.json`](../../release/baselines/index.json) · [`release/baselines/manifests/`](../../release/baselines/manifests/) · [`release/baselines/retirements.json`](../../release/baselines/retirements.json)
**Guards:** [`tests/policyGate241A1.test.ts`](../../tests/policyGate241A1.test.ts) · CI job `capability-gate` in [`build-apps.yml`](../../.github/workflows/build-apps.yml)
**Related:** [Trust boundary](TRUST_BOUNDARY.md) · [Repository protection](REPOSITORY_PROTECTION.md) · [Requirements matrix](REQUIREMENTS_MATRIX.md) · [Registry inventory](REGISTRY_INVENTORY.md) · [Interaction coverage](INTERACTION_COVERAGE.md)

A release must not lose a capability that an earlier verified release had, unless the removal is an authorized retirement. A candidate must also never be able to rewrite the record it is compared with. This record describes how both rules are enforced.

## 1. The capability manifest

`npx tsx scripts/policy/capability-manifest.ts [--root <dir>] [--commit <sha>] [--tag <tag>] [--out <file>]` imports the application's own registries and writes one deterministic JSON document. The output is sorted and has no timestamps. Generating it again from the same source gives the same bytes.

| Section | Source | What an entry is |
| --- | --- | --- |
| `release` | `package.json`, arguments | Version, tag and source commit |
| `platforms` | `release/release-config.json`, `scripts/configure-android.mjs` | Android application ID, SDK levels, declared and forbidden permissions; Windows architecture and storage origin; server image and sync protocol |
| `presentations` | `presentationMode.ts` | Each presentation mode and whether it is delivered |
| `modules` | `layoutModules.ts` plus the registries below | Each module with its views and its sub-capabilities: actions, settings, widgets, surfaces and nested workflows |
| `views` | `phoneModeMatrix.ts` | Each routed view and its Phone presentation |
| `actions`, `settings`, `widgets`, `surfaces` | The action, settings, widget and module-surface registries | One entry per stable ID, with its owning module |
| `features` (from 5.1.10) | `featureRegistry.ts` ([feature architecture](FEATURE_ARCHITECTURE.md)) | One entry per feature ID with its owner, status and a revision hash. The generator emits the key only when the source has the registry, so the 5.1.7–5.1.9 baselines still regenerate byte for byte with the 5.1.10 generator (`baseline.mjs verify --regenerate`, December 8, 2026). Once a baseline has features, a candidate must have them too: a candidate without the registry fails, and a removed feature needs an authorized retirement |
| `featureCapabilities`, `featureAccessibility`, `featureDetail`, `contracts`, `testProtection`, `safeguards` (from 5.1.11) | `featureRegistry.ts`, `behaviorContracts.ts`, the tests, `vite.config.ts`, `package.json`, the action, settings and widget registries, file pickers and Android notifications ([behavior preservation](BEHAVIOR_PRESERVATION.md#3-reduction-rules)) | Keyed sub-capabilities and accessibility guarantees; each feature's availability, records, views and claims; each contract's tagged tests, assertions, expectations and mutants; the test configuration and each test file's statuses; the safeguards and limits of every action, setting and widget, accepted file types and notification actions. Emitted only when the source has `behaviorContracts.ts`, so 5.1.7–5.1.10 regenerate byte for byte with the 5.1.11 generator |
| `settingsCenterCategories`, `settingsContainers` | Settings Center registries | Categories and placement containers |
| `nested` | `scripts/lib/nestedInventory.mjs` | Every dialog, sheet, confirmation, form, tab and registered action inside each view |
| `recordTypes` | `src/core/types.ts` | Every stored record type |
| `databaseVersions` | `src/core/db.ts` | Every schema version (migrations are never removed) |
| `criticalWorkflows` | [`release/policy/critical-workflows.json`](../../release/policy/critical-workflows.json) | The protected critical workflows and their tests |
| `tests`, `workflows` | `tests/`, `.github/workflows/` | Each test file and CI workflow with its SHA-256 |
| `documentation` | `docs/` (the private folder excluded) | Each document |
| `retirements` | `release/baselines/retirements.json` | Authorized retirements in force |

Every registry entry carries a `revision`: the first 16 hex digits of the SHA-256 of its canonical definition. A comparison can then tell a removed capability (a failure) from a changed one (listed for review).

Counts for the 5.1.7 baseline: 7 presentations, 59 modules, 62 views, 55 actions, 124 settings, 19 widgets, 44 surfaces, 23 Settings Center categories, 10 containers, 441 nested pieces, 100 record types, 3 database versions, 16 Android permissions, 136 test files and 4 workflows. The 5.1.8 source adds the action `time.pinnedAlarms`, the setting `time_suite.bar`, the four nested `time.pinnedAlarms` actions and the A1 tests, and removes nothing.

The registries contain, for example, Music as separate capabilities (play and pause, next, previous, search, shuffle, the audio settings, the Now Playing widget and 28 nested Music workflows), not as one feature. Capabilities that no registry names yet, such as artist shuffle, album shuffle, ratings and offline downloads, are tracked by their tests through the `media-playback` critical workflow. Stage A2's feature registry will give each of them its own ID.

## 2. Recorded baselines

`node scripts/policy/baseline.mjs record --tag vX.Y.Z-rc.N` records a published release:

1. It refuses a version that already has a baseline.
2. It downloads the release's `SHA256SUMS.txt` without signing in. A release that is not published gets no baseline.
3. It extracts the tag's exact source with `git archive` (no line-ending conversion) into a temporary folder. It uses neither a worktree nor a second checkout.
4. It generates the manifest there and stores it under `release/baselines/manifests/<version>.json`.
5. It appends an index entry binding the manifest to:
   - the tag and source commit;
   - the manifest's SHA-256;
   - the SHA-256 of the published `SHA256SUMS.txt` and every asset digest it lists;
   - the SHA-256 of the generator used.

`.gitattributes` keeps these files byte-exact on every platform.

`node scripts/policy/baseline.mjs verify [--regenerate]` checks:

- every recorded hash;
- that each tag still points to its recorded commit;
- that each published `SHA256SUMS.txt` is unchanged;
- with `--regenerate`, that the manifest is reproduced byte for byte from the tag. A changed generator is reported as "not comparable", never as a pass.

The CI job `capability-gate` runs `verify` on every push.

### The 5.1.7 baseline (initial, recorded 2026-12-07)

| Field | Value |
| --- | --- |
| Tag | `v5.1.7-rc.1` |
| Source commit | `3b1353c51513deed86168100913abe6017a2a6b5` |
| Manifest SHA-256 | `b2945d493645beec782033477caf22a5e75a385d97298395bd203fc4c0cd2ba3` |
| Published `SHA256SUMS.txt` SHA-256 | `e011d6454b74ad3e1624e8eefdc29ee6ee065c9f4eaa896b30fbee7d0676278f` |
| Android APK (version code 5242) | `adb5ec99bca3e8504fd0b9781f520bcf4c28255dcab1b9f954ae5cc4ead96f95` |
| Windows portable | `d4c57278d02d43f9114940d43c42c5a8780868ec8f26506bfcef3a400587a858` |
| Verified channel | 5.1.7, sequence 13 |
| Regeneration | Reproduced byte for byte from the tag (`baseline.mjs verify --regenerate`) |

### The 5.1.8 baseline (recorded 2026-12-07, after AI Verified promotion)

| Field | Value |
| --- | --- |
| Tag | `v5.1.8-rc.1` |
| Source commit | `47213b6d29ae8e17d6f637a473ba98d6bbaf837a` |
| Manifest SHA-256 | `e8c571b3c2b40197c16276a1ea785e70a509c5a0f638e8f9e7c03d62459b1fc3`, equal to the release's `capability-manifest.json` |
| Published `SHA256SUMS.txt` SHA-256 | `321ea9423ae998a2a5fad257af3c3796b1b0b4f00d813d8ed258741755bd4826` |
| Android APK (version code 5255) | `ae64e3bf4b3ebc5681ddc02ff0dd6984f00e159938b77ab026a6d6ddaaaf7166` |
| Windows portable | `0f19374544101d01d23e6ce365384c6a466cefdc8494987ffab8900d617b3718` |
| Verified channel | 5.1.8, sequence 15 (AI Verified, GOV-2026-12-07) |
| Counts | 7 presentations, 59 modules, 62 views, 56 actions, 125 settings, 19 widgets, 44 surfaces, 23 Settings Center categories, 10 containers, 445 nested pieces, 100 record types, 3 database versions, 12 critical workflows, 150 test files, 4 workflows. Against 5.1.7: nothing removed. |
| Regeneration | Reproduced byte for byte from the tag (`baseline.mjs verify --regenerate`) |

### The 5.1.9 baseline (recorded 2026-12-07, after AI Verified promotion)

| Field | Value |
| --- | --- |
| Tag | `v5.1.9-rc.1` (maintenance assignment 2.4.1A1-M1) |
| Source commit | `7f4f2cf22b9b17ca7ac0bbe86d55579d40f20fc6` |
| Manifest SHA-256 | `4f947a04e0a39ce4c2900264dbbf3d5f5232e76261d44fab025df64478ff3697`, equal to the release's `capability-manifest.json` |
| Published `SHA256SUMS.txt` SHA-256 | `5e07f3c976d778e2774e2148fa5394145d81386be50295db43ee55b898cfb86e` |
| Android APK (version code 5261) | `56c7ee383b59c24bda38378df8ab003504026bfc0a2e5a7bcb56bcfa24d4a928` |
| Windows portable | `0ece0141e1f38762f57feaef8ff6de0ba025839f7e9bc809db2f30c49d7690d9` |
| Verified channel | 5.1.9, sequence 16 (AI Verified, GOV-2026-12-07) |
| Counts | 7 presentations, 59 modules, 62 views, 56 actions, 125 settings, 19 widgets, 44 surfaces, 23 Settings Center categories, 10 containers, 445 nested pieces, 100 record types, 3 database versions, 12 critical workflows, 152 test files, 4 workflows, 149 documents. Against 5.1.8 the capability gate reported 0 removed, 3 changed and 2 added. |
| Regeneration | Reproduced byte for byte from the tag (`baseline.mjs verify --regenerate`, together with 5.1.7 and 5.1.8) |

### The 5.1.10 baseline (recorded 2026-12-08, after AI Verified promotion)

| Field | Value |
| --- | --- |
| Tag | `v5.1.10-rc.1` (Prompt 2.4.1A2) |
| Source commit | `dddaec9110c4e26378bea726230f30753d9d5caf` |
| Manifest SHA-256 | `53bbef4b325370d8b706079ee36aa37cb0a644752facf68e31f599e5337bd98d`, equal to the release's `capability-manifest.json` |
| Published `SHA256SUMS.txt` SHA-256 | `8a2761724cd6383dfa2e984e442076aed8de0df4fb5a50804767a29ec08d0d81` |
| Android APK (version code 5265) | `bfae78b13dd15fa96c37e8be3b88c3b0b40eb0b87a44061ea74fe7d25bada601` |
| Windows portable | `1278525416bbc117cb36e9e3afce5710152027c444fdf3cf9b5f3cefbbe7af10` |
| Verified channel | 5.1.10, sequence 17 (AI Verified, GOV-2026-12-07) |
| Counts | 7 presentations, 59 modules, 62 views, 56 actions, 125 settings, 19 widgets, 44 surfaces, **14 features** (the first baseline with them), 23 Settings Center categories, 10 containers, 445 nested pieces, 100 record types, 3 database versions, 12 critical workflows, 156 test files, 4 workflows, 152 documents. Against 5.1.9 the capability gate reported 0 removed, 4 changed and 4 added. |
| Regeneration | Reproduced byte for byte from the tag (`baseline.mjs verify --regenerate`, together with 5.1.7, 5.1.8 and 5.1.9) |
| Records commit | The first one the corrected rule judges ([D-A2-002](DEFECT_INVENTORY.md#d-a2-002-the-push-ci-of-every-records-commit-after-a-promotion-failed-its-capability-gate)); see the exception in section 3 |

### The 5.1.11 baseline (recorded 2026-12-08, after AI Verified promotion)

| Field | Value |
| --- | --- |
| Tag | `v5.1.11-rc.1` (Prompt 2.4.1A3) |
| Source commit | `aa61b6a079643611ff0dd63885e849c731589a04` |
| Manifest SHA-256 | `4c8672c359a1ba879269e2891d001be2e194e87cfbf5221a73d66190c7f40081`, equal to the release's `capability-manifest.json` |
| Published `SHA256SUMS.txt` SHA-256 | `cd1582ed2e6dbfae15719c8341b4318a5615dd291f42aaaa8d81c0c28296217d` |
| Android APK (version code 5270) | `19ef939203c8058f1a66f45e122cb963211b09e1d0a94240aded4d1f8ab765c2` |
| Windows portable | `ff103b9f89c69998855477327f3a9ab8aa1c873e36f10a842c102dd138027692` |
| Verified channel | 5.1.11, sequence 18 (AI Verified, GOV-2026-12-07) |
| Counts | 7 presentations, 59 modules, 62 views, 56 actions, 125 settings, 19 widgets, 44 surfaces, **20 features** with 69 keyed sub-capabilities, 20 accessibility statements and 20 detail entries, **21 contracts**, test protection and 5 safeguard groups (the first baseline with behavioral categories), 23 Settings Center categories, 10 containers, 445 nested pieces, 100 record types, 3 database versions, 12 critical workflows, 162 test files, 4 workflows, 155 documents. Against 5.1.10 the capability gate reported 0 removed, 31 changed and 12 added. |
| Regeneration | Reproduced byte for byte from the tag (`baseline.mjs verify --regenerate`, together with 5.1.7, 5.1.8, 5.1.9 and 5.1.10) |
| Records commit | The first one judged by the trusted 5.1.11 code, which has the behavioral reduction rules ([behavior preservation](BEHAVIOR_PRESERVATION.md#3-reduction-rules)) |

### The 5.1.12 baseline (recorded 2026-12-09, after AI Verified promotion)

| Field | Value |
| --- | --- |
| Tag | `v5.1.12-rc.1` (Prompt 2.4.1A4) |
| Source commit | `cdb2cc9bdbd4fa896761624274355856b383be01` |
| Manifest SHA-256 | `fd34a32eb57b1ac16cc3d90231f486f01741e0ca6bf88fabbae2947c20ec0643`, equal to the release's `capability-manifest.json` |
| Published `SHA256SUMS.txt` SHA-256 | `02aa04d02e57b47c087446aadc19341430583af47f741f93bcfc6e111aebe9b4` |
| Android APK (version code 5276) | `4c5f0e26285bd6da28b8bd548510f74e0301b56955681a54755576ac2dc21024` |
| Windows portable | `05078049fbee7820e7c7c61a58cf63779ce520c3c952bb26357b007f38d2af0c` |
| Verified channel | 5.1.12, sequence 19 (AI Verified, GOV-2026-12-07) |
| Counts | 7 presentations, 59 modules, 62 views, 56 actions, 125 settings, 19 widgets, 44 surfaces, **25 features** with 110 keyed sub-capabilities, 25 accessibility statements and 25 detail entries, **31 contracts**, test protection and 5 safeguard groups, 24 Settings Center categories, 10 containers, 446 nested pieces, 100 record types, 3 database versions, 12 critical workflows, 169 test files, 4 workflows, 156 documents. Against 5.1.11 the capability gate reported 0 removed, 9 changed and 70 added. |
| Regeneration | Reproduced byte for byte from the tag (`baseline.mjs verify --regenerate`, together with 5.1.7 to 5.1.11) |
| Records commit | Judged by the trusted 5.1.12 code |

### The 5.1.13 baseline (recorded 2026-12-10, after AI Verified promotion)

[v5.1.13-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.1.13-rc.1) binds the published [capability manifest](../../release/baselines/manifests/5.1.13.json) to source `bb95c77125fe8c84e678ef4abb50d07bfb142766` and SHA-256 `08419f7d4c92d4965415ac5c06490afd9a117621b2a946a6caadb0a4102edc75`. `baseline.mjs verify --regenerate` reproduced all seven manifests, 5.1.7 through 5.1.13, byte for byte from their tags.

This is the first trusted baseline with 62 module design contracts and their versioned history digests, 26 design-rule IDs and enforcement levels, and the protected visual policy, reference index and discrepancy ledger. It carries forward 25 features, 31 behavioral contracts, 203 tagged tests and 73 controlled mutants. Later candidates are compared using the gate from the AI Verified release. The [post-release job](https://github.com/Iceessence/Planaday/actions/runs/48626612163/job/149439152372) used that gate and found zero visual problems or cumulative removals. See [design integrity](DESIGN_INTEGRITY.md) and the [release checkpoint](RELEASE_CHECKPOINTS.md#prompt-241a5--5113).

### The 5.1.15 baseline (recorded 2026-12-11, after AI Verified promotion)

[v5.1.15-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.1.15-rc.1) binds the ninth [capability manifest](../../release/baselines/manifests/5.1.15.json) to `700d267f435302a254a542d9ed262df6d4e1295e` and SHA-256 `0dea2f9eedbe5be40bc764d8eab95e1502f95d35ca227551c279a1beed89b022`. `baseline.mjs verify --regenerate` reproduced all nine manifests from their tags. The 5.1.15 trusted source carries the required integrity job, verifier and test coverage into subsequent candidates, alongside the capability, behavior, design, layout and functional protections. [Integrity policy](DATA_INTEGRITY.md#trust-boundaries-and-evidence) · [Release checkpoint](RELEASE_CHECKPOINTS.md#prompt-241a7--5115)

### The 5.1.16 baseline (recorded December 11, 2026, after AI Verified promotion)

The tenth [capability manifest](../../release/baselines/manifests/5.1.16.json) binds `v5.1.16-rc.1` to `dc3eeced9e85f8dc95ffab635774e54fd0b24094` and SHA-256 `0fd254247eb8f6073012771d3c134bc3885070f7d14bf627c7b3037c37f43303`. All ten manifests regenerated byte for byte from their tags. Post-release CI trusted the 5.1.16 source and found zero cumulative removals across all ten manifests. The release adds protected runtime and ringing evidence alongside the earlier gates. [Baseline check](https://github.com/Iceessence/Planaday/actions/runs/48935138944) · [Runtime procedure](RUNTIME_RELIABILITY.md) · [Release checkpoint](RELEASE_CHECKPOINTS.md#prompt-241a8--5116)

### The 5.1.17 baseline (December 12, 2026)

The eleventh [manifest](../../release/baselines/manifests/5.1.17.json) matches the released asset, SHA-256 `20ebd15fea63383f23591c092940c4f65627a669812e5e03878a6561a0cb8326`. The trusted comparison against 5.1.16 reported no removals. Preserve attachment recovery and its negative controls.

### The 5.1.18 baseline (December 13, 2026)

The twelfth [manifest](../../release/baselines/manifests/5.1.18.json) matches the released asset, SHA-256 `7426154f16d5fcafad9e2e05cea1b8de51b5406b7f0ad58b7f50202e7a1f59af`. The trusted comparison against 5.1.17 reported no removals. Preserve the Guide, changelog and Layout Explorer alongside the internal Help library.

### The 5.1.20 baseline (December 14, 2026)

The fourteenth [manifest](../../release/baselines/manifests/5.1.20.json) matches the released asset, SHA-256 `1be48cf76e34b8108c922ded918cf77fd722be787abe0ed3e762650034adf30f`. The trusted comparison against 5.1.19 reported no removals. Preserve the AI consent rule for every request that carries personal text, including Propose Suggestion; the Command Palette's module-switch filtering; the All-in-One helper switch's independence from other AI Assistant settings; the Kanban card selector names; and the shared architecture declarations.

### The 5.1.19 baseline (December 14, 2026)

The thirteenth [manifest](../../release/baselines/manifests/5.1.19.json) matches the released asset, SHA-256 `0248feb9806539e08542f956f0b4e28caef068b79c3d0a2106afcc64e09d1f6c`. The trusted comparison against 5.1.18 reported no removals. Preserve the Help Center entry in Guide & Help, the verified offline Help edition, the Guide, changelog and Layout Explorer.

## 3. Integrity: a candidate cannot redefine its own baseline

- **Append-only, judged by the trusted copy.** The policy gate reads `index.json` from the last Verified release's tag and from the candidate. Every trusted entry must be present and byte-identical in the candidate. A candidate may add entries only for versions before its own, so a release never records its own baseline. **One exception (from 5.1.10, D-A2-002):** the records commit of the Verified release may add that release's own entry, and only when the candidate keeps that version and the entry names its tag, its source commit and the SHA-256 of the manifest the gate regenerates from the Verified tag itself. Anything else is refused as before; there is no records-only path that skips a check. Every manifest must match its hash and name its own release.
- **Bound to immutable release evidence.** Each entry carries the published checksums and asset digests of its release, and the source commit of its tag. A moved tag or a replaced release file is reported by `verify`.
- **Trusted code.** The comparison rules (`capability-gate.mjs`), the generator and the policy files are loaded from the Verified release, not from the candidate ([trust boundary](TRUST_BOUNDARY.md)).
- **Release-associated copy.** From 5.1.8 on, `npm run release:assemble` adds the candidate's own manifest to the release as `capability-manifest.json`. It is listed in `SHA256SUMS.txt` and described (with its SHA-256) in `provenance.json`. `release:verify` checks it against the tag commit. No new signing key was introduced. The signed Verified channel already binds the release's checksums.

## 4. Comparisons

The gate compares every candidate with:

1. **The Verified release's baseline.** The release the signed channel names; 5.1.12 today.
2. **The cumulative inventory.** The union of every recorded baseline, so a capability lost in any earlier release still fails.
3. **The original requirements.** These are the [requirements matrix](REQUIREMENTS_MATRIX.md), checked by `tests/requirementsMatrix241A1.test.ts`.

The following fail unless a retirement covers them:

- a removed ID, in any category;
- a delivered presentation that is no longer delivered;
- a removed Android permission;
- a removed database version;
- a removed test file or workflow.

These always fail:

- a changed Android application ID;
- a changed Windows storage origin;
- a changed server image.

From 5.1.11 the trusted gate also fails reductions in the behavioral categories, even when every ID remains:
availability, claims, safeguards, limits, accepted file types, notification actions, contract tests and expectations, and
the test configuration ([behavior preservation](BEHAVIOR_PRESERVATION.md#3-reduction-rules)). The policy gate runs the
gate code of the Verified release, so these rules judge candidates from 5.1.12 on. Only categories both manifests have
are compared; the cumulative inventory keeps every ID category, including the keyed statements and contract IDs.

Nested pieces whose key comes from their position in a file (`MusicView-confirm-1`) are compared as counts per file and kind. Adding a dialog earlier in a file renumbers the later ones without failing, while losing one fails.

Changed definitions, new permissions and additions are listed for review and do not fail.

## 5. Retirements and historical reconciliation

A capability is retired by an entry in `retirements.json`. Each entry needs:

- the requirement IDs it concerns;
- a rationale;
- a scope;
- an expiry;
- compensating controls;
- an approval that GitHub recorded on the `verified-promotion` environment, by a trusted approver who did not implement the change.

From 5.1.11 an entry is also a classified change record (Checkpoint I): `classification` (removal, degradation,
deprecation or replacement), `features`, `reason`, `modules`, `consequences`, `alternatives`, `migration`,
`compatibility`, `documentation`, `verification`, `authorization` and `implementedBy`, plus `replacedBy` for a
replacement, which must be at least as capable as what it replaces
([behavior preservation §4](BEHAVIOR_PRESERVATION.md#4-authorized-removal-degradation-and-replacement-checkpoint-i)).

The checks are in `verifyException` in `capability-gate.mjs`. Data loss, secret exposure, unsigned releases and unknown regressions can never be retired or waived. Entries are never edited or removed, and the gate fails when one disappears. There are no retirements.

Historical status before 5.1.7 is reconciled from release records and tests, not from manifests:

- **Confirmed by tests and records:** every capability with a passing guard in the full suite and in the 5.1.7 checkpoint (`release/checkpoints/5.1.7.json`). Every one of the 136 test files of 5.1.7 is still present in 5.1.8.
- **Confirmed preserved from 5.1.7 to 5.1.8:** every ID in the 5.1.7 manifest (comparison above: 0 removed).
- **Unknown:** the exact inventory of releases before 5.1.7, which had no manifest. Their behavior is known only through the tests that existed then and still pass. This gap is recorded, not treated as success.
- **Potentially lost or partial:** none found by the A1 audits. The interaction audit's defects are listed in the [defect inventory](DEFECT_INVENTORY.md).

## 6. Recording the next baseline

After a release is published, verified and promoted:

1. Run `node scripts/policy/baseline.mjs record --tag v<version>-rc.<n>`.
2. Commit the new manifest and index entry with the release records.

The next candidate is then compared with it. Never record a baseline for an unpublished version, and never edit an existing entry.
