# Presentation architecture

**Version:** 1 (Prompt 2.4, target release 5.1.5)  
**Requirement matrix:** [Prompt 2.4 in the phase record](phases/02.md#prompt-24--module-redesigns-settings-center-layouts-and-layout-explorer)  
**Coverage:** [Presentation coverage ledger](PRESENTATION_COVERAGE_LEDGER.md) · [UI/UX redesign ledger](UI_REDESIGN_LEDGER.md) · [Layout comparison](LAYOUT_COMPARISON.md) · [Registry inventory](REGISTRY_INVENTORY.md)

Planaday is one application with several presentations. Every presentation mode uses the same records, services, sync, permissions, input controls, notifications and native integrations. A presentation only changes how a screen is arranged and which controls are shown where. This document is the permanent design contract for presentation work in Prompts 2.4–2.8 and later.

## 1. Modes

Stable IDs never change; labels may.

| ID | Label | Status (2.4) | Capability | Purpose |
| --- | --- | --- | --- | --- |
| `simple` | Simple | Delivered | `simple` | Essential daily workflows with reduced options |
| `advanced` | Advanced | Delivered | `advanced` | The full feature set with the classic sidebar shell |
| `phone` | Phone | Delivered | `advanced` | Touch-first, one-handed, purpose-designed per module |
| `game_menu` | Game Menu | Delivered in 2.4 | `advanced` | Menu-driven hub with large focusable items, keyboard and controller navigation |
| `computer` | Computer | Delivered in 2.4 | `advanced` | Desktop workspace: tabs, panes, inspector, shortcuts, persistent panel sizes |
| `minimalist` | Minimalist | Planned (2.5) | — | User-defined nested menus. Listed, never selectable |
| `custom` | Custom | Planned (2.6) | — | Drag-and-resize layouts. Listed, never selectable |

`src/core/presentationMode.ts` is the only mode registry. A planned mode can be stored in an imported profile (forward compatibility) but resolution skips it, the UI shows it as planned, and no control activates it.

## 2. Shell and module presentation

Two presentations are resolved separately:

- **Shell presentation** — the application frame: navigation, top bar, status, player slot. It always follows the application-wide default for this device.
- **Module presentation** — how one module's screen is arranged. It follows the module's override, or the application-wide default when the module inherits.

`:root[data-presentation]` carries the shell mode. `.dp-module-stage[data-module-presentation]` carries the module's mode. Module styles are scoped to the stage attribute, shell styles to the root attribute, so a Phone-presented module inside a Computer shell gets phone styling while the shell keeps its desktop frame.

`ModuleStage` provides `ModulePresentationContext` (`view`, layout module, module mode, shell mode, capability, resolved customization). `usePhoneMode()` and the new `useModulePresentation()` read the context, so existing module code follows the module's mode automatically. Code outside a module stage reads the shell mode.

Mixed combinations never duplicate navigation: the shell owns global navigation (sidebar, bottom tabs, game hub, workspace tabs); a module frame owns only local navigation (its sections). Android Back and Escape walk local navigation first, then the shell history (existing `backNavigation.ts`). A desktop-oriented module presentation on a narrow screen collapses its panes into stacked sections and says so in a notice; it never silently switches to another mode.

Nested screens (editors, sheets, detail pages) inherit their module's presentation. Stable sub-view IDs (`time.alarms`, `music.nowPlaying`) are registered for later sub-view overrides; 2.4 does not offer sub-view overrides.

## 3. Layout modules

Overrides apply to layout modules (`src/core/layout/layoutModules.ts`). Each routed view belongs to exactly one layout module. Views that are tabs of one screen share a module (Time Suite: `clock`, `alarms`, `timers`, `stopwatch`); views with distinct content keep their own (Goals and Habits are separate modules although they share a component). The registry also carries each module's label, icon, navigation group, category, sections and settings page.

## 4. Preferences and inheritance

### 4.1 Storage

| Data | Where | Scope | Synced |
| --- | --- | --- | --- |
| Application-wide default (device) | `DeviceLocalPrefs.presentationMode` (existing field, unchanged meaning) | This device, default context | No |
| Per-context layout state | `DeviceLocalPrefs.layout.contexts[contextKey]` | This device and the active family profile | No |
| Saved layout profiles | `AppSettings.layoutProfiles` | This installation; travels only through an explicit backup restore or profile export/import | No (Planaday does not sync settings) |
| Workspace capability | `AppSettings.interfaceMode` (existing) | Workspace | Backup only |

`contextKey` is `default` unless several family profiles exist, in which case it is `profile:<id>`, so one person's layout never changes another's.

A context holds: `defaultMode` (non-default contexts only; the default context uses `presentationMode`), `moduleOverrides`, `activeLayoutProfileId`, `customizations` keyed `<module>::<mode>` (kept for every module/mode pair, active or not), Computer workspace state (sidebar side and width, open tabs, inspector, panel sizes, density, landing view), Game Menu state (orientation, density, labels, tile size, favorites, quick actions, transitions) and one restore point.

Only declarative IDs and plain values are stored. No functions, executable strings, HTML, tokens, credentials or record content.

### 4.2 Resolution order

For a module `m` on this device:

1. The module override saved on this device (in the active context).
2. The module override of the active layout profile.
3. The application-wide default saved on this device.
4. The application-wide default of the active layout profile.
5. The workspace preference (`interfaceMode`: Simple, otherwise Advanced).
6. The platform default (Advanced; Android offers Phone as an optional recommendation).

A level is skipped when its mode is unknown, planned or not permitted, and the skip is reported. `resolveModuleLayout()` returns the mode and its source (`device-override`, `profile-override`, `device-default`, `profile-default`, `workspace`, `platform`), which Settings shows next to every module. The shell resolves levels 3–6.

### 4.3 Changing layouts

Every change goes through `applyLayoutChange(scope)`:

| Scope | Effect |
| --- | --- |
| `global-preserve` | Sets the device default. Overrides are untouched. |
| `global-reset` | Sets the device default and clears device overrides. Requires confirmation that names the number of overrides removed. Customizations are kept. |
| `module` | Sets one module's override. |
| `modules` | Sets overrides for the selected modules. Shows the count first. |
| `category` | Sets overrides for every module in a category. Shows the count first. |
| `profile` | Writes the choice into the active layout profile instead of the device. |
| `preview` | Applies in memory only, with a banner offering Apply, Exit preview and Restore previous. Nothing is saved. |
| `inherit` | Removes one or more module overrides. |

Before any saving change the previous state is kept as the context's restore point. Applying a layout profile clears the device-level default and overrides so the profile takes effect; the restore point brings them back.

### 4.4 Validation and recovery

`normalizeLayoutState()` validates everything read from storage or imported: unknown keys dropped, unknown module IDs kept but inert, planned or unknown modes kept for forward compatibility but never resolved, sizes clamped, lists de-duplicated. Malformed state never blocks startup; it falls back to the resolved defaults and records a diagnostic. Profile export (`planaday-layout-profile` v1 JSON) contains presentation preferences only.

## 5. Registries

All in `src/core/registry/`. IDs are namespaced by layout module (`chores.create`) and permanent. Tests reject duplicates, dangling references and module entries without settings pages or comparison rows.

- **Actions** — label, description, icon, module, context (`module`, `record`, `global`), record type, permission requirement, offline availability, safety class (`normal`, `destructive`, `safety-critical`, `secure-entry`), confirmation, supported modes, default and supported placements, shortcut and controller eligibility, placement exceptions with reasons. The handler is the same function the module's own button calls: a mounted module registers it with `useActionHandler(id, fn)`. From another screen (Game Menu quick action, Computer command bar) an action navigates to its module with an intent the module consumes, so validation, confirmation and permissions run unchanged. Nothing executes because a layout is loaded, previewed or rearranged.
- **Widgets** — reconciles the existing Home, Quick Glance, Today and Custom Tab widget IDs; data requirements, supported layouts, sizes, refresh, offline, permission, configuration schema, empty and unavailable states.
- **Settings** — every user-facing setting: ID, module, category, label, description, type, default, validation, scope, dependencies, platforms, modes, permission, local placements, search terms, and an accessor to the one underlying value (`AppSettings`, `modulePrefs`, or device prefs). Settings the generic control cannot edit (connection forms, server lists) are `panel` settings that open their dedicated page.
- **Sections** — each module's navigable sections (`chores.section.due`, `music.section.albums`). Module tabs bind to the section state with `useModuleSection()`, so the Computer section rail, the Game Menu section tiles and the module's own tabs always agree and are never shown twice.
- **Presentations** — per module and mode: implementation status, navigation, primary workflow, default visible and hidden controls, settings exposure, placements, screen sizes, input methods, customization, previews, limitations and the comparison text. It is the single capability ledger behind the Layout Explorer, the coverage ledger and `LAYOUT_COMPARISON.md`.

## 6. Customization

Per module, mode and context: visibility of every registered action, section, widget, panel, filter and settings shortcut; individual settings exposed locally; settings exposure (`hidden`, `shortcut`, `menu`, `sheet`, `tab`, `panel`, `inline`, `header`); placement of actions among their supported placements (`header`, `primaryToolbar`, `secondaryToolbar`, `fab`, `bottomNav`, `contextMenu`, `overflowMenu`, `sidebar`, `dashboard`, `detailPanel`, `inline`, `quickActions`, `secondaryPage`); order within a placement; a module-specific preset (`clean`, `recommended`, `compact`, `detailed`, `power`). Presets are data in the presentation registry. User changes are stored as differences from the preset, so the preset's defaults are never lost.

Essential controls (`essential: true`: Settings access, navigation, record editing entry points, alarm dismissal, safety warnings, confirmation dialogs) cannot be hidden; the customization UI shows them as locked with the reason. Resetting presentation never touches business settings, data or integrations.

## 7. Settings Center

One Settings Center with the categories below. Existing panels are reconciled into them; nothing is removed. Every layout module has a settings page (`#settings/module/<module>`) that lists its registered settings with the shared generic controls and links its panel settings. Search covers settings, modules, categories, aliases, layout and visibility preferences, shows the owning module and category, and deep-links to the setting (`#settings/<category>/<setting-id>`).

General · Appearance · Presentation modes · Layout Explorer · Layout profiles · Navigation · Module customization · Module settings · Notifications · Accounts and profiles · Workspaces and families · Connections and integrations · Offline · Data and storage · Security and privacy · Accessibility · Performance · Backups and recovery · Import and export · Software updates · Diagnostics · Advanced administration · About.

Phone shows a searchable category list with nested pages; Computer shows category, list and detail panes; Game Menu shows focusable category tiles. Unsaved changes are protected by the existing protected-dialog flow.

## 8. Layout Explorer and previews

The Layout Explorer (Settings → Layout Explorer, `#settings/layout_explorer[/<module>]`) reads the presentation registry (`src/core/registry/presentationRegistry.ts`). It has four tabs: an overview of all seven modes, Compare (whole app, one module across modes, current against another, default against customized, several modules in one mode; columns stack on phones), the module × mode matrix with all sixteen aspects, and Ask (offline capability search, no AI). Compare has filters, Show differences only and recommendations. Apply actions always show the exact scope first. Details: [Layout comparison](LAYOUT_COMPARISON.md).

**Live previews** run the real application in a frame at a real device size (small phone, large phone, tablet, desktop, wide), in light or dark, on the application's own sample data. The frame is sealed before anything starts (`src/core/layout/previewSandbox.ts`):

- Every IndexedDB database and Cache Storage cache it opens is renamed under `planaday-layout-preview.<id>.`.
- Local and session storage are in memory.
- Network requests are refused except same-origin downloads of the application's files, and so are WebSocket, EventSource and beacons.
- Notifications, vibration, media playback, pop-ups, cross-tab channels, Web Lock names and native bridges (Capacitor, desktop) are off.
- Sync never starts, and links that would leave the frame do nothing.

The preview starts only inside a same-origin frame. The Explorer removes a frame's storage when the frame closes, and removes leftovers older than six hours when it opens. This replaces the screenshot-and-diagram plan in the earlier draft of this section.

**Try this layout** applies the layout in memory only to the real application, with a banner in every shell: Keep this layout, Exit preview, Restore previous layout. Nothing is saved until the user keeps it. Registered quick actions are paused while trying. Exiting restores the exact prior state, and restarting the app also exits.

## 9. Design system

Shared tokens (`src/styles/tokens.css`), shared input controls (`Fields.tsx`), shared Phone pieces (`PhoneLayout.tsx`) and the composition primitives in `src/components/Presentation/` (section rail, section tiles, split panes with keyboard-accessible resizers, inspector, toolbar, action menu, settings access, dashboard grid). Consistency means shared typography, spacing, icons, focus rings, feedback, empty, loading and error states; it does not mean identical layouts. Primary mobile actions target 44–48 px. Motion respects `prefers-reduced-motion` and the app's reduced-motion setting.

## 10. Rules for new work

1. Register new actions, settings, widgets and sections before rendering them.
2. A new configuration panel inside a module's default layout fails the presentation policy guard unless it is registered with a local placement and is hidden by default.
3. Every new layout module needs a settings page entry and a comparison row for all seven modes.
4. Never store executable content in layout preferences.
5. Never mark a module redesigned because a registry or matrix entry exists; the redesign ledger needs screenshots and a workflow check.
