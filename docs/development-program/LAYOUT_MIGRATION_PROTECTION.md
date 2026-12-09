# Layout migration and customization protection

Prompt 2.4.1A4 (release 5.1.12). Requirements CP-N, CP-O, CP-P and CP-AJ in [the requirements register](../../release/policy/requirements.json). Features `layouts.migrationProtection`, `layouts.newComponentPolicy`, `layouts.responsivePlacement` and `layouts.featureFinder` in the [feature registry](FEATURE_REGISTRY.md), each with behavioral contracts and controlled mutants ([behavior contracts](BEHAVIOR_CONTRACTS.md)).

A person's layouts belong to them. An update may add, rename, replace, migrate or (with authorization) remove parts, but it never silently resets or corrupts a layout, and nothing a version cannot read is thrown away.

## What is stored

| Data | Where | Synced |
| --- | --- | --- |
| Layout state per context (application layout, module overrides, customizations, workspaces, the new-part policy) | `DeviceLocalPrefs.layout` | No (device) |
| Saved layout profiles | `AppSettings.layoutProfiles` | Yes |
| Copies of the layout from before each change | settings row `layout-history` | No (device) |

## Reading and writing (Checkpoint N, expanded safeguards)

- **Reading never writes.** The normalizers in `src/core/layout/layoutPrefs.ts` read what this version understands and never fail start-up. Start-up never rewrites stored layouts.
- **Writing merges.** `src/core/layout/layoutDocument.ts` applies a change as a three-way merge of the stored document, the state the change was planned from and the planned state. Only what the person changed is written. Fields, placements, modules and list entries this version cannot read stay exactly as stored, in place. Until 5.1.11 the normalized copy was written back, which dropped them.
- **Every write is verified** before it is committed. The chosen state must read back exactly and every other context must read as before; otherwise nothing is written and the person is told why.
- **Quarantine.** A value this version could not read that a change replaces is first copied, with its path, time and reason, to the document's bounded quarantine (20 entries; values over 16 KB are recorded by path, since the history copy holds them). A malformed stored document is quarantined at the first change, never discarded. When unreadable values cannot be kept beside a change (a list already at its limit), the stored context is quarantined whole and the chosen state written.
- **Formats.** Format 1 is 5.1.5–5.1.11. Format 2 (5.1.12) adds optional metadata only: `compat`, `migrations`, `quarantine`, a new-part policy per context and, per customization, the `known` list of parts it has seen. Migration from 1 to 2 runs at the first layout change, is recorded, is idempotent, and is refused if it would change any choice. `compat: 1` lets 5.1.5–5.1.11 keep reading and changing a format 2 document with their own writes.
- **No blind downgrade.** A document of a newer format whose `compat` is above this version's format is shown with the fallback reading and never saved (read-only, with the reason). Profile entries follow the same rule through their own `version` and `compat`.
- **Profiles.** Entries this version cannot read (malformed, duplicate, beyond the limit, a newer shape) are kept in place; a changed profile keeps its unknown fields; only what the person deleted is removed; a profile another device removed stays removed unless it was changed here.

## History and recovery (§17.1)

`src/core/layout/layoutHistory.ts` stores a copy of the layout (and, for profile changes, the profiles) in the same IndexedDB transaction as every change, so an interrupted change writes neither. The history is bounded (12 copies, 1 MB, workspace copies at most every 30 minutes, no duplicates). **Settings → Look, layouts & modules → Layout history & recovery** lists the copies, restores one after confirmation (adding back only profiles that no longer exist), keeps the restore itself undoable, lists what this version cannot read, what was quarantined and the migrations, and downloads the layout data.

## Imports (untrusted)

`src/core/layout/layoutTransfer.ts` reads a layout profile file within bounds (512 KB, depth 16, 50 000 nodes, 4 000-character strings). It drops privilege, cross-workspace, prototype and executable fields and lists them, keeps fields this version does not use, gives the profile a new ID, and refuses oversized, too deep, too wide or newer incompatible files with a reason.

## Stable IDs

`src/core/layout/stableIds.ts` holds alias (rename) and retirement tables. Stored layouts follow rename chains (at most 8, never a cycle); a retired part resolves to its stated fallback. A current ID can never be shadowed by an alias. The tables are empty in 5.1.12; the first rename or retirement adds entries with its owner authorization.

## New parts (Checkpoint O)

A screen nobody customized follows Planaday's design. On a customized screen, a part added by an update follows the person's policy (Settings → Look, layouts & modules → Module layouts & customization):

| Policy | New part |
| --- | --- |
| Put new parts in the menu (default) | In the screen's menu, or listed in Layout settings when it has no menu place. Never in a primary place. |
| Let me add new parts myself | Hidden, listed as new. |
| Keep new parts hidden | Hidden, without a notice. |
| Place new parts where Planaday recommends | In its designed place only if the preset shows it and the container has room; otherwise as in the default. |

Every part of 5.1.12 is in a frozen baseline, so no existing part counts as new for customizations saved before 5.1.12. Later parts declare `since`. Saving a customized screen records the outcomes and the parts it has seen, so the screen never changes afterwards. Essential parts always show.

`src/core/layout/customLayoutReconciliation.ts` is the shared reconciliation foundation the Custom Layout Editor (Prompt 2.6) will use. Renamed components keep their place; retired, unknown and unauthorized components render a fallback that is never saved; configuration migrates only when its version rose and the migration succeeds, otherwise it is kept and explained; mandatory controls are always rendered without changing the saved layout; recommended placement happens only with the person's permission and when it fits, with a summary and the previous layout for undo; reconciliation is idempotent; untrusted custom layouts are validated.

## Placement contracts (Checkpoint AJ)

`src/core/layout/placementContracts.ts` gives every action, widget and screen part a contract: the container kinds it fits, orientation, minimum size and fallback (menu, sheet, secondary page or discovery). Placement is judged by the container's measured width, not the window's, and text at 150% and 200% widens what a part needs. A part that does not fit falls back with a reason, never to a generic substitute. The module frame in the Computer presentation measures itself (`MODULE_PANEL_MIN_FRAME_WIDTH`, 840 px) before opening its widgets panel; until 5.1.11 it followed the window width.

## Layout Explorer (Checkpoint P)

**Settings → Look, layouts & modules → Layout Explorer → Find a feature** (`src/core/layout/featureAccess.ts`) answers, for every registered feature in every layout, from the registries alone: whether it exists, where, whether it shows by default, whether it can be switched on or moved, secondary workflows, platforms and its parts. A feature a layout does not have says why. Help links are pending until the Help Center (Prompts 2.4.1A9 and 2.4.1A10).

The feature registry stays build-time only: no application file imports it (`tests/featureArchitecture241A2.test.ts`). `scripts/features/feature-digest.ts` writes what the explorer needs to `src/core/layout/featureDigest.generated.ts` (about 62 KB of source). The build puts it, with `featureAccess.ts`, in its own `featureDigest` chunk (about 51 KB minified, `vite.config.ts`), which only the Find a feature tab loads; `npm run verify:bundle` checks that every chunk loads. `npm run features -- doc --write` regenerates it with the other generated documents, `npm run features -- check` and CI refuse a stale copy, and a contract test compares it with the registry.

## Verification

- `tests/layoutPreservation241A4.test.ts`: old, current, newer, absent and malformed documents; preserving and strict writes; migration; quarantine; profiles; history, transactions and interruption; imports; stable IDs.
- `tests/layoutReconciliation241A4.test.ts`: new-part policies, the frozen baseline, placement contracts at every size and text scale, custom layout reconciliation.
- `tests/layoutUi241A4.test.tsx`: the new-parts list and policy, history restore, read-only newer layouts, Find a feature, the measured Computer frame.
- Controlled mutants named `layouts.restore5111.*` put back the exact 5.1.11 behavior; each must be caught (`npm run features -- mutate`).
