# Registry Inventory

**Version:** 3 (Prompt 2.4.1, release 5.1.7; initialized in Prompt 2.4, release 5.1.5)
**Location:** [`src/core/registry/`](../../src/core/registry/), [`src/core/layout/`](../../src/core/layout/), [`src/core/presentationMode.ts`](../../src/core/presentationMode.ts), [`src/core/phoneModeMatrix.ts`](../../src/core/phoneModeMatrix.ts)
**Guards:**
- [`tests/registry24.test.ts`](../../tests/registry24.test.ts)
- [`tests/layoutExplorer24.test.ts`](../../tests/layoutExplorer24.test.ts)
- [`tests/layoutComparisonLedger24.test.ts`](../../tests/layoutComparisonLedger24.test.ts)
- [`tests/phoneScreens24.test.tsx`](../../tests/phoneScreens24.test.tsx)
- [`tests/shells24.test.tsx`](../../tests/shells24.test.tsx)
- [`tests/layoutPreferences24.test.ts`](../../tests/layoutPreferences24.test.ts)
- [`tests/settingsCoverage241.test.ts`](../../tests/settingsCoverage241.test.ts)
- [`tests/settingsPlacement241.test.tsx`](../../tests/settingsPlacement241.test.tsx)
- [`tests/settingsRecovery241.test.tsx`](../../tests/settingsRecovery241.test.tsx)
- [`tests/redesignCoverage241.test.ts`](../../tests/redesignCoverage241.test.ts)
- [`tests/designSystem241.test.tsx`](../../tests/designSystem241.test.tsx)
- [`tests/featureArchitecture241A2.test.ts`](../../tests/featureArchitecture241A2.test.ts) and `npm run features -- check` (5.1.10)

**Related:** [Presentation architecture](PRESENTATION_ARCHITECTURE.md) · [UI/UX redesign ledger](UI_REDESIGN_LEDGER.md) · [Layout comparison](LAYOUT_COMPARISON.md) · [Design system](DESIGN_SYSTEM.md) · [Redesign acceptance](REDESIGN_ACCEPTANCE.md)

Prompt 2.4 gives every action, widget, setting, customizable screen part and presentation one stable, namespaced ID. Layouts, preferences, profiles, shortcuts and tests store and refer to these IDs, never to component instances or translated labels. Rename a label freely; never rename an ID.

Counts updated for the `5.1.8` source. Prompt 2.4.1A1 added the action `time.pinnedAlarms`, the device setting `time_suite.bar` (Time Suite bar, a module panel binding `device.timeBar`) and the recorded device state `device.alarmPins` ([alarm pins and the Time Suite bar](ALARM_PINS_AND_TIME_BAR.md)). The per-alarm pin switches carry the stable IDs `time_suite.alarm.pin.notification` and `time_suite.alarm.pin.top_bar` in the alarm editor, the alarm menu and the Time Suite bar list. They act on one alarm, so they are not placeable module actions. Prompt 2.4.1 added 11 settings (`appearance.plannerTitle`, `today.weather`, `today.openBook` and eight `calendar.*` grid and display settings) and the four registries marked `5.1.7` in the summary, plus the recovery links. `5.1.6` had added the action `time.upcomingAlarms` and 9 Chores and Time Suite settings. The guards fail when a registry and the screens that use it disagree.

## 1. Summary

| Registry | File | Entries | What an entry is |
| --- | --- | --- | --- |
| Presentation modes | `presentationMode.ts` | 7: Simple, Advanced, Phone, Game Menu, Computer delivered; Minimalist, Custom planned | A mode and whether it can be selected. Planned modes are reserved IDs that no selector, profile or import can activate. |
| Layout modules | `layout/layoutModules.ts` | 59 modules covering the 62 routed views | The unit a layout, customization and settings page belong to (for example, `time_suite` covers Alarms, Clock, Timers and Stopwatch) |
| Phone matrix | `phoneModeMatrix.ts` | 62 views (6 marked `redesigned`) | How each view is presented in Phone Mode, and whether it has a purpose-designed phone screen |
| Actions | `registry/actionRegistry.ts` | **56** actions in 45 modules (`+1` in `5.1.8`: `time.pinnedAlarms`; `+1` in `5.1.6`: `time.upcomingAlarms`), plus 5 global handlers (`globalActions.ts`) | A command with one ID wherever it is placed |
| Widgets | `registry/widgetRegistry.ts` | 19 widgets in 11 modules | A glanceable card that a host can show |
| Settings | `registry/settingsRegistry.ts` | **125** settings (`+1` in `5.1.8`, `+11` in `5.1.7`, `+9` in `5.1.6`) | One stored value with its control, scope and placements |
| Settings Center categories | `registry/settingsCenterCategories.ts` | 23 categories in 5 groups, plus 7 recovery links (`CENTER_RECOVERY_LINKS`, 5.1.7) | A page of the Settings Center, with its deep link `#settings/<category>` |
| Settings coverage (5.1.7) | `registry/settingsCoverage.ts` | 5 audited preference stores; 166 stored fields bound by a setting or one of 20 panels; 92 fields recorded with their kind, reason and batch | Proof that every stored preference is reachable from the Settings Center exactly once |
| Settings containers (5.1.7) | `layout/settingsPlacement.ts` | 10 containers: inline, header, toolbar, menu, dropdown, sheet, tab, sidebar, panel, page | Where a module shows its chosen settings, which controls fit there and the stated fallback in Phone and narrow areas |
| Redesign ledger (5.1.7) | `registry/redesignCoverage.ts` | 62 views × 5 live layouts = 310 entries, each with a status, batch and dependencies | Whether a view is actually redesigned in a layout ([acceptance rules](REDESIGN_ACCEPTANCE.md)) |
| Design contracts (5.1.7) | `layout/designContract.ts` | 5 layout contracts and 13 composition contracts (list and detail, master and detail, agenda, dashboard, full-screen editor, canvas, hierarchy, music player, media library, time display, device control, context menu, focused record); six are built as shared components in `src/components/Common/compose/` | Each layout's input, density, touch, focus and overlay rules and how each shared arrangement lays out per layout ([design system](DESIGN_SYSTEM.md)) |
| Module surfaces | `registry/moduleSurfaces.ts` | 44 elements in 6 modules | A section, statistic or action of a module screen that a user can show, hide, move or reorder |
| Presentation comparison | `registry/presentationRegistry.ts` | 7 mode profiles, 16 aspects, 11 comparison groups, 59 modules | The facts the Layout Explorer and [LAYOUT_COMPARISON.md](LAYOUT_COMPARISON.md) show |
| Features (5.1.10) | `registry/featureRegistry.ts` | **14** features: 4 implemented and verified, 8 implemented, 1 platform-specific, 1 planned. Not yet claimed by a feature: 46 actions, 105 settings, 17 widgets ([adoption baseline](../../scripts/features/unregistered-baseline.json)) | Something a person can do or rely on, with its owner, status, dependencies, a plan for all seven presentations and evidence. It references the other registries by ID and copies nothing. Build-time only; the application does not import it. [Feature architecture](FEATURE_ARCHITECTURE.md), generated [feature registry](FEATURE_REGISTRY.md) and [settings reference](SETTINGS_REFERENCE.md) |

## 2. Actions

Every placement runs `executeAction`: header button, floating button, menu entry, Game Menu tile, Computer toolbar, keyboard shortcut or controller. `executeAction`:
1. checks availability: module enabled, signed in, online, a record selected;
2. asks for confirmation when the action needs it;
3. hands the request to the owning module.

The module performs the action with its own editor, validation and permission checks. A placement never gains a permission the module lacks. An action never writes records itself, and nothing runs on load or in a Layout Explorer preview.

| Property | Values at 5.1.5 |
| --- | --- |
| `safety` | `safe` 14 (opens a view or a read-only panel), `reversible` 40 (opens an editor, toggles playback). No `destructive` or `external` actions are registered. Deleting stays inside each module's own confirmed flow. |
| `handled` | 40 actions are performed by their module through `useActionHandler` (`registry/useActions.ts`), or by a `data-action` button that `ActionDispatcher` clicks. The other 14 only open their view, which is the whole action (for example `settings.open`, `trash.open`). |
| `confirmation` | All 54 are `none`. Their modules confirm discards and deletions themselves. |
| Global | `music.playPause`, `music.next`, `music.previous`, `music.shuffle` and `today.quickAdd` work from any screen. They call the same services the mini player and quick capture use. |

`data-action="<id>"` on a button marks it as that action's in-module control. `SurfaceActionProxy` (PhoneKit) keeps the marker when a redesigned phone screen moves the button into its menu or a user hides it, so shortcuts and Game Menu quick actions still reach it.

## 3. Widgets

The 19 widgets keep the IDs already stored in settings (`quickGlanceWidgets`, `homeWidgets`, `todayLeftWidgets` and others), so no stored choice changes meaning.

| Host | Widgets |
| --- | --- |
| Quick Glance | 8 |
| Home | 8 |
| Computer inspector | 7 |
| Game Menu hub | 7 |
| Custom (reserved for Prompt 2.6) | 19 |

Each entry records:
- data needs;
- size range, and whether the widget can be resized;
- refresh (`live`, `minute`, `on-change`, `manual`);
- offline support;
- an optional service (`weather`, `home_assistant`, `music_server`);
- its empty and unavailable states.

## 4. Settings

Each setting has one ID and one stored value. Its definition reads and writes that value, so these all change the same field:
- the Settings Center;
- a module's settings page;
- any copy a user exposes inside the module.

There is no second copy to drift. Settings whose editor is a larger panel (calendar layers, the theme designer, music audio) are `panel` entries that open that panel. They stay searchable and deep-linkable.

| Property | Values at 5.1.5 |
| --- | --- |
| Owners | Application-wide 36. Today 14, Calendar 13, Time Suite 9, Tasks 8, Chores 8, Notes 6, Task Calendar 3, Quick Glance 2, and Music, Finance, Diary, Smart Home and AI Assistant 1 each |
| Categories used | `module_settings` 65, `general` 8, `appearance` 8, `accessibility` 8, `notifications` 4, `presentation_modes` 2, `performance` 2, `connections` 2, `navigation` 2, `offline` 1, `security` 1, `diagnostics` 1 |
| Scope | `installation` 102 (the whole app on this installation, as before), `presentation` 2 (this device, per layout). Scopes describe existing behavior and change no storage. Device layouts are never synced. |
| Local exposure | 64 settings may be shown inside their module, as a sheet, section or header control (`module_sheet`, `module_section`, `module_header`). None is exposed by default. |
| Permission | Owner-only settings (server administration) are marked `permission: 'owner'`. The server still checks. |

Modules without registered settings still have a settings page (Settings → Modules → *module*). It holds the module's layout, its customization and the note that it "has no preferences of its own yet". Configuration that is not yet registered stays where it was: in the legacy Settings sections the Settings Center embeds, or in the module's own panels.

## 5. Settings Center

23 categories in 5 groups. The Phone presentation shows the categories first, then one page at a time with Back. Computer shows panes, and Game Menu shows tiles.

| Group | Categories |
| --- | --- |
| General | General |
| Look, layouts & modules | Appearance, Presentation modes, Layout Explorer, Layout profiles, Navigation, Module customization, Module settings |
| Notifications, accounts & workspaces | Notifications, Accounts, Workspaces |
| Connections, sync & data | Connections, Offline, Data & storage, Security |
| Accessibility, performance & system | Accessibility, Performance, Backups, Import & export, Updates, Diagnostics, Advanced, About |

Universal search covers the categories, every registered setting (with its module and category) and the module settings pages. Results deep-link to `#settings/<category>` or a module page.

Code: [`src/components/Settings/center/`](../../src/components/Settings/center/). Key files:
- `SettingsCenter.tsx`;
- `SettingControl.tsx`, the one control for every registered setting;
- `CenterPanels.tsx`;
- `LayoutPanels.tsx`;
- `ShellOptionsPanels.tsx`;
- `modulePanels.tsx`;
- `LayoutExplorer.tsx`.

## 6. Module surfaces

An element is a section, statistic or action of one module screen.
- **Presets** decide what shows by default:
  - Clean shows `primary` elements only;
  - Recommended and Compact add `recommended`;
  - Detailed adds `detailed`;
  - Power User adds `power`.
- **Customizations** are stored as differences from the preset (`show`, `hide`, `placement`, `order`), per module and presentation, on this device. Changing a preset or the global default never overwrites them.
- **Essential** elements can be moved but never hidden.

Only elements a screen actually renders through `useModuleSurface` are registered. Each lists the presentations (`modes`) whose screens render it, so module customization never offers a choice the screen ignores. At 5.1.5 all 44 belong to the purpose-designed Phone screens:

| Module | Elements |
| --- | --- |
| Today | 10 |
| Tasks | 8 |
| Chores | 7 |
| Habits | 7 |
| Shopping | 7 |
| Goals | 5 |

In each module the create action is essential: New task, Add to Today, New goal, New habit, Add item and New chore. Each later redesign adds its module's elements here.

## 7. Presentation comparison

`presentationRegistry.ts` is the single capability ledger behind:
- the Layout Explorer (Overview, Compare, Matrix and Ask);
- [LAYOUT_COMPARISON.md](LAYOUT_COMPARISON.md).

It combines three sources:
- **Mode profiles:** purpose, navigation, density, devices, input, settings visibility, customization, strengths and trade-offs.
- **Module facts:** what each module's Advanced screen holds, how you create and edit, its sections and services.
- **The Phone matrix**, which marks redesigned modules with their headline.

From these it builds the 16 aspects for every module and mode. Guards fail when:
- a module lacks facts;
- a planned mode is described as available;
- a redesigned module's Phone description does not use the redesign the matrix records.
