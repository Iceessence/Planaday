# Presentation architecture

**Version:** 2 (Prompt 2.4.1, release 5.1.7; first written for Prompt 2.4, release 5.1.5)  
**Requirement matrix:** [Prompt 2.4 in the phase record](phases/02.md#prompt-24--module-redesigns-settings-center-layouts-and-layout-explorer)  
**Coverage:** [Presentation coverage ledger](PRESENTATION_COVERAGE_LEDGER.md) · [UI/UX redesign ledger](UI_REDESIGN_LEDGER.md) · [Layout comparison](LAYOUT_COMPARISON.md) · [Registry inventory](REGISTRY_INVENTORY.md)  
**Redesign (2.4.1):** [Design system](DESIGN_SYSTEM.md) · [Redesign directions](REDESIGN_DIRECTIONS.md) · [Redesign acceptance](REDESIGN_ACCEPTANCE.md)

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

- **Actions** (`actionRegistry.ts`). Each action records:
  - label, description, icon, module and view;
  - whether the module performs it (`handled`) or opening the view is the whole action;
  - requirements (signed in, online, a selected record) and the server role the module checks;
  - confirmation and safety class (`safe`, `reversible`, `destructive`, `external`);
  - supported modes, default and supported placements, shortcut and controller eligibility, offline availability and search keywords.

  Every placement calls `executeAction`. It checks availability, confirms when needed, opens the module's view and leaves a short-lived pending request. The module takes the request with `useActionHandler(ids, fn)` (`useActions.ts`), or `ActionDispatcher` clicks its `data-action` button. Either way, the module's own editor, validation, confirmation and permissions run unchanged. Global actions (music transport, quick capture; `globalActions.ts`) call the same services as the mini player. Nothing executes because a layout is loaded, previewed or rearranged.
- **Widgets** (`widgetRegistry.ts`) — keeps the existing Home, Quick Glance and Today widget IDs. Each entry records its data needs, hosts (Quick Glance, Home, Today, Computer inspector, Game Menu, the future Custom editor), size range, resizability, refresh, offline support, required service, and empty and unavailable states.
- **Settings** (`settingsRegistry.ts`) — 104 registered settings. Each records its ID, owner (a module or the app), Settings Center category, label, description, control and its validation, scope, platforms, modes, owner permission, dependencies and related modules. It also records whether it may be exposed locally and where, its search keywords, and a reader and writer for the one underlying value (`AppSettings` or device prefs). Settings the generic control cannot edit (calendar layers, theme designer, music audio) are `panel` settings that open their dedicated page. Configuration not yet registered stays in the legacy Settings sections the Settings Center embeds.
- **Module surfaces** (`moduleSurfaces.ts`) — the sections, statistics and actions of a module screen that a user can show, hide, move and reorder (`tasks.section.upcoming`, `shopping.action.scan`). Each records its tier (`primary`, `recommended`, `detailed`, `power`), allowed placements, the registered action it runs, whether it is essential, and the presentations whose screens render it. Only rendered elements are registered: at 5.1.5 these are the six purpose-designed Phone screens (44 elements). There is no separate sections registry. The Game Menu module band and the Computer module toolbar show the module's handled actions, and module tabs keep their own state. A shared section model, so that a Computer rail and Game Menu section tiles follow a module's tabs, is future work for the modules that need it.
- **Presentations** — per module and mode: implementation status, navigation, primary workflow, default visible and hidden controls, settings exposure, placements, screen sizes, input methods, customization, previews, limitations and the comparison text. It is the single capability ledger behind the Layout Explorer, the coverage ledger and `LAYOUT_COMPARISON.md`.

## 6. Customization

Customization is stored per module, mode and device. It covers:

- **Module surface elements:** visibility, placement among their allowed placements, and order within a placement. At 5.1.5 these are the sections and actions of the six purpose-designed Phone screens.
- **The preset:** `clean`, `recommended`, `compact`, `detailed` or `power`.
- **A layout shortcut** (`layoutShortcut`, off by default): a Layout entry beside the module's Settings entry that opens the module in the Layout Explorer.
- **Settings exposure**, with the settings chosen to expose locally. The choices offered are `hidden`, `shortcut` (the default), `sheet` and `inline`. `menu`, `tab`, `panel` and `header` are valid stored values reserved for later presentations; they are not offered while they would only open the same sheet.

User changes are stored as differences from the preset, so the preset's defaults are never lost. The placement vocabulary (`header`, `primaryToolbar`, `secondaryToolbar`, `fab`, `bottomNav`, `contextMenu`, `overflowMenu`, `sidebar`, `dashboard`, `detailPanel`, `inline`, `quickActions`, `secondaryPage`) is shared with Custom Mode (2.6). An element only lists the placements its screen renders.

Essential elements (`essential: true`, at 5.1.5 each redesigned module's create action) can be moved but not hidden. The customization UI shows them locked with the reason. Settings access, navigation, record editing, alarm dismissal, safety warnings and confirmation dialogs are not registered as surface elements, so no customization can hide them. Resetting presentation never touches business settings, data or integrations.

## 7. Settings Center

One Settings Center with the categories below. Existing panels are reconciled into them; nothing is removed. Every layout module has a settings page (`#settings/module/<module>`) that lists its registered settings with the shared generic controls and links its panel settings. Search covers settings, modules, categories, aliases, layout and visibility preferences, shows the owning module and category, and deep-links to the setting (`#settings/<category>/<setting-id>`).

General · Appearance · Presentation modes · Layout Explorer · Layout profiles · Navigation · Module customization · Module settings · Notifications · Accounts and profiles · Workspaces and families · Connections and integrations · Offline · Data and storage · Security and privacy · Accessibility · Performance · Backups and recovery · Import and export · Software updates · Diagnostics · Advanced administration · About.

Phone shows a searchable category list with nested pages; Computer shows category, list and detail panes; Game Menu shows focusable category tiles. Unsaved changes are protected by the existing protected-dialog flow.

**Prompt 2.4.1 additions (5.1.7):**

- **Recovery path.** The Settings Center root always shows "Recovery and essentials" links: module settings, safe layout reset, account, backups, export, diagnostics and Software Updates (`CENTER_RECOVERY_LINKS`). Search never filters them and no preference hides them. **Ctrl+,** (Cmd+, on a Mac) opens Settings from every shell unless a dialog is open. Each shell keeps its own Settings entry point (`tests/settingsRecovery241.test.tsx`).
- **Search.** A setting result names its module, category, description and scope, and opens that setting.
- **Coverage.** `src/core/registry/settingsCoverage.ts` accounts for every stored preference field once: bound by a registered setting or panel, or listed with its kind, reason and batch. A guard parses the type declarations, so a new stored field cannot bypass the Settings Center.
- **Placements.** A module can show chosen settings in one of ten containers (`src/core/layout/settingsPlacement.ts`): inline card, header row, sticky toolbar, overflow menu, dropdown, sheet, Settings tab, start-side sidebar, end-side panel or secondary page. `ModuleSettingsHost.tsx` renders all of them for every module. Individual settings can take their own container and order. A container holds only controls that fit it. Side columns fall back in Phone and in module areas narrower than 760 px with the reason shown, keeping the stored choice. Module content stays mounted behind tabs and pages, and Back closes menus, dropdowns, pages and the tab first. Placed controls are the registered settings, so they write through the same validation, scope and permission checks as the Settings Center. Owner-only settings and credentials are never placed in a module.

Pages load on demand through `lazyWithPreload` (`src/components/Common/lazyWithPreload.tsx`). Once React shows a Suspense fallback it keeps it for about 300 ms, so a plain `lazy()` page flashed "Loading…" on every first visit even when its code was already loaded. A preloadable page renders directly once its code is loaded. The Settings Center loads the embedded settings content (part of the start-up bundle) when its own chunk runs and the Layout Explorer when idle. A module loads its settings panel while it is open. Use `lazyWithPreload` for any new lazy page that is reached from a list.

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

The shared pieces:

- **Foundations:** shared tokens (`src/styles/tokens.css`) and shared input controls (`Fields.tsx`).
- **Phone Mode** (`src/components/Common/`):
  - **`PhoneLayout.tsx`** (2.2): module stage, floating primary action, form sheets, disclosures, protected dialogs and Back.
  - **PhoneKit** (2.4, `PhoneKit.tsx` with `src/styles/phoneKit.css`): the parts of the purpose-designed phone screens. These are the toolbar with its status line, tools and one module menu; sections and item rows with a one-tap check or Done; focused detail sheets; search; day labels; and `useModuleSurface` / `menuEntriesFor` for module customization. `useModuleSettingsEntry` (`ModuleSettingsAccess.tsx`) gives each module one Settings entry.
- **Game Menu and Computer:**
  - **shells** (`src/components/Shell/`): `GameMenuShell.tsx`, `ComputerShell.tsx` and `ShellParts.tsx` (recovery navigation, banners), plus `ShellWidgets.tsx`, `ContextMenu.tsx`, `spatialFocus.ts` and `useGamepad.ts`;
  - **module frames** (`ModuleFrames.tsx`): the Game Menu module band and the Computer workspace frame (toolbar, inspector with widgets, resizable panel).

- **Per-layout contracts and arrangements** (2.4.1): `src/core/layout/designContract.ts` records each layout's input, density, touch target, focus, overlay, Back and recovery rules. Per-layout tokens (`--dp-touch-min`, `--dp-cmp-gap`, `--dp-cmp-pad`, `--dp-focus-width`) apply on the module stage, and coarse pointers raise targets to 44 px. Six shared arrangements in `src/components/Common/compose/` (`MasterDetail`, `Agenda`, `Dashboard`, `FullScreenEditor`, `CanvasFrame`, `HierarchyNav`) lay out a module's own content differently in each layout. They fall back visibly in narrow areas, keep Back, Escape and focus right, and protect drafts. They hold no feature logic. No route uses them yet; the redesign batches 2.4.2–2.4.8 adopt them. Details: [Design system](DESIGN_SYSTEM.md).

How each phone screen is redesigned and the status of every view: [UI/UX redesign ledger](UI_REDESIGN_LEDGER.md). From 2.4.1 the five-layout status of every view is in `src/core/registry/redesignCoverage.ts`, with the rules in [Redesign acceptance](REDESIGN_ACCEPTANCE.md).

Consistency means shared typography, spacing, icons, focus rings, feedback, and empty, loading and error states. It does not mean identical layouts: each redesigned module arranges these parts around its own work. Primary mobile actions target 44–48 px. Motion respects `prefers-reduced-motion` and the app's reduced-motion setting.

## 10. Rules for new work

1. Register new actions, settings, widgets and sections before rendering them.
2. A new configuration panel inside a module's default layout fails the presentation policy guard unless it is registered with a local placement and is hidden by default.
3. Every new layout module needs a settings page entry and a comparison row for all seven modes.
4. Never store executable content in layout preferences.
5. Never mark a module redesigned because a registry or matrix entry exists. A ledger status of `verified` needs the evidence in [Redesign acceptance](REDESIGN_ACCEPTANCE.md#2-evidence-needed-to-set-verified): captures, a workflow test, the shared checks, a rubric score and performance against 5.1.6.
6. Arrange a redesigned route with the shared arrangements and the layout's contract. Do not copy one layout's screen into another, and do not add business logic to a layout.
7. Prompt 2.4.1A2 (5.1.10): register every new feature in the [feature registry](FEATURE_ARCHITECTURE.md) with a plan for all seven presentations before rendering it. Minimalist and Custom plans stay `future_dependency` until Prompts 2.5 and 2.6 deliver them. Follow the [new-feature workflow](FEATURE_ARCHITECTURE.md#5-new-feature-workflow); `npm run features -- check` refuses a new action, setting or widget that no feature claims.
