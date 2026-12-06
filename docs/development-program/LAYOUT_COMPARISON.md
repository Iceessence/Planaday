# Layout comparison (Prompt 2.4)

**Status:** delivered in 5.1.5 · **Requirements:** UX-24-L1–L15 · **Architecture:** [Presentation architecture §8](PRESENTATION_ARCHITECTURE.md#8-layout-explorer-and-previews)

The Layout Explorer is the one place to understand, compare, preview, try and apply Planaday's layouts. Open it from Settings → Layout Explorer, from a module's settings page (Compare this module's layouts), or from `#settings/layout_explorer/<module>`.

## The seven layouts

| Layout | Status | In short |
|---|---|---|
| Simple | Available | The essential daily planner; core modules, advanced controls hidden until switched on. |
| Advanced | Available | Every module and every detailed control; the full desktop workspace. |
| Phone | Available | Every Advanced feature arranged for a phone: bottom navigation, sheets, system Back. |
| Game Menu | Available | A full-screen menu of large tiles for touch, keyboard, remote or controller. |
| Computer | Available | A multi-pane workspace: sidebar, tabs, inspector, command bar and status bar. |
| Minimalist | Planned (Prompt 2.5) | Not available yet: it cannot be previewed, tried or chosen. |
| Custom | Planned (Prompt 2.6) | Not available yet: it cannot be previewed, tried or chosen. |

Game Menu and Computer show each module's Advanced screen inside their own frame. A module given one of them while the rest of the app uses another layout gets that frame on its own: a menu band of action tiles (Game Menu) or a toolbar and widgets panel (Computer). The Explorer says so, and never claims a separate module design for them.

## What the Explorer offers

- **Overview.** Each layout's purpose, philosophy, navigation, density, best devices, input, settings visibility, customization, strengths, tradeoffs and availability, plus recommendations for this device and what matters most.
- **Compare.** Two or more columns, stacked on phones. You can compare:
  - the whole app;
  - one module across layouts;
  - a module's current layout against another;
  - the default against your customization;
  - several modules in one layout.

  You can also filter by area:

  | Navigation | Visual density | Settings visibility | Panels |
  |---|---|---|---|
  | Widgets | Editing | Customization | Accessibility |
  | Device suitability | Input method | Shortcuts | |

  Show differences only hides the rows two columns describe the same way.
- **Module matrix.** Every module in every layout: a status and one-line headline per cell. Choosing a cell shows all sixteen aspects:

  | Main screen | Navigation | Primary actions | Secondary actions |
  |---|---|---|---|
  | Hidden by default | Detailed settings | Creating and editing | Screen pattern |
  | Widgets and panels | Customization | Recommended devices | Input |
  | Differences from other layouts | Workflow tradeoffs | Features and limitations | Implementation status |

  The module's current layout is marked "In use".
- **Ask.** Offline questions answered from the descriptions, with no AI service, for example "Which Music layout has a visible queue?" or "Which layout supports controller navigation?".
- **Live previews.** The real application in a frame at a real device size, on sample data:

  | Device | Size |
  |---|---|
  | Small phone | 360×740 |
  | Large phone | 430×932 |
  | Tablet | 820×1180 |
  | Desktop | 1440×900 |
  | Wide screen | 1920×1080 |

  Previews come in light or dark and can be tapped around. They are on by default on wide windows and off on phones to save memory. Every preview carries a "Preview · sample data" label.
- **Try it.** Applies the layout in memory to the real app. A banner in every shell offers Keep this layout, Exit preview and Restore previous layout. Nothing is saved until you keep it, and registered quick actions are paused while trying.
- **Use….** Choose where the layout applies, and see exactly what changes before anything is saved:
  - the whole app, keeping modules' own layouts;
  - the whole app and every module, removing their own layouts;
  - only this module;
  - modules you choose;
  - a new layout profile, without changing anything now.

  After applying you can continue customizing, or restore the previous layout.

## Live preview safety

A preview never sees or changes the user's data. `src/core/layout/previewSandbox.ts` seals the frame before the application starts:

| Area | In a preview |
|---|---|
| IndexedDB, Cache Storage | Every database and cache gets a name of its own under `planaday-layout-preview.<id>.`; the user's databases are never opened or listed |
| Local and session storage | In memory |
| Network | Refused, except same-origin downloads of the application's own files (no server API, sync, integrations, weather or update checks); WebSocket, EventSource and beacons refused |
| Sync and sign-in | Never started; credentials are never loaded |
| Notifications, vibration, sound | Off |
| Native bridges (Android, Windows) | Replaced by a web-only stub |
| Pop-ups, cross-tab channels, Web Locks | Off, or renamed into the preview |
| Links leaving the frame | Do nothing |

The preview starts only inside a frame of the same origin. Opened any other way, the parameter is ignored and the normal application starts. A frame's storage is removed when the frame closes; leftovers older than six hours are removed when the Explorer opens. Tests: `tests/layoutPreviewSandbox24.test.ts`.

## One authoritative ledger

`src/core/registry/presentationRegistry.ts` is the only source of these descriptions. It combines:

- registered facts: actions, widgets, module surfaces, the Phone matrix, Simple visibility and live summaries;
- a short hand-written description of each module's own screen.

`tests/layoutExplorer24.test.ts` fails when any of the following happens:

- a module, mode or aspect is missing;
- a description repeats across modules;
- a planned mode is shown as available;
- an entry names an action, widget or summary that is not registered;
- the Phone or Simple text disagrees with what the app does;
- Game Menu or Computer claims more than a frame.

The table below is generated from the registry, and `tests/layoutComparisonLedger24.test.ts` fails when it is out of date. To regenerate it, run `UPDATE_LAYOUT_LEDGER=1` with the vitest command for that file.

<!-- ledger:start -->
| Module | Simple | Advanced | Phone | Game Menu | Computer | Minimalist (planned) | Custom (planned) |
|---|---|---|---|---|---|---|---|
| Today | An open-book day spread; advanced controls hidden | An open-book day spread, every control | A day plan for the phone: what is still to come, priorities, tasks and chores, with Notes and At a glance tabs | Frame · An open-book day spread behind a menu tile with a live summary | Frame · An open-book day spread in a workspace tab | Planned | Planned |
| Calendar | The Flow Calendar; advanced controls hidden | The Flow Calendar, every control | The Flow Calendar: dedicated phone calendar | Frame · The Flow Calendar behind a menu tile with a live summary | Frame · The Flow Calendar in a workspace tab | Planned | Planned |
| Week / Month / Year | Hidden until switched on | Paper-style week, every control | Paper-style week: full-screen tool, panes stacked | Frame · Paper-style week behind a menu tile with details | Frame · Paper-style week in a workspace tab | Planned | Planned |
| Task Calendar | Hidden until switched on | Time-blocking rules, every control | Time-blocking rules: full-screen tool, panes stacked | Frame · Time-blocking rules behind a menu tile with details | Frame · Time-blocking rules in a workspace tab | Planned | Planned |
| Tasks | Task lists; advanced controls hidden | Task lists, every control | Today, Upcoming, Inbox and Projects as lists, a check on every task and quick add to the list in view | Frame · Task lists behind a menu tile with a live summary | Frame · Task lists in a workspace tab | Planned | Planned |
| Projects | Hidden until switched on | The project list, every control | The project list: cards in one column, forms in sheets | Frame · The project list behind a menu tile with details | Frame · The project list in a workspace tab | Planned | Planned |
| Goals | Hidden until switched on | Goal cards, every control | Progress toward each target, with milestones in a focused goal | Frame · Goal cards behind a menu tile with a live summary | Frame · Goal cards in a workspace tab | Planned | Planned |
| Habits & Routines | Hidden until switched on | Daily habit check-ins, every control | Daily check-ins with streaks, a week of days to tap, and routines to run | Frame · Daily habit check-ins behind a menu tile with a live summary | Frame · Daily habit check-ins in a workspace tab | Planned | Planned |
| Physical Planner | Hidden until switched on | A ring-bound planner book, every control | A ring-bound planner book: full-screen tool, panes stacked | Frame · A ring-bound planner book behind a menu tile with details | Frame · A ring-bound planner book in a workspace tab | Planned | Planned |
| Kanban Boards | Hidden until switched on | Boards of columns and cards, every control | Boards of columns and cards: board columns one at a time | Frame · Boards of columns and cards behind a menu tile with details | Frame · Boards of columns and cards in a workspace tab | Planned | Planned |
| Chores | Due chores grouped by room; advanced controls hidden | Due chores grouped by room, every control | What is due now and what is coming, with a Done button on every chore and the rooms that need attention | Frame · Due chores grouped by room behind a menu tile with a live summary | Frame · Due chores grouped by room in a workspace tab | Planned | Planned |
| Household Fairness | Hidden until switched on | Household members, every control | Household members: cards in one column, forms in sheets | Frame · Household members behind a menu tile with details | Frame · Household members in a workspace tab | Planned | Planned |
| People & Gifts | Hidden until switched on | Relationship cards, every control | Relationship cards: cards in one column, forms in sheets | Frame · Relationship cards behind a menu tile with details | Frame · Relationship cards in a workspace tab | Planned | Planned |
| Home, Pets & Bins | Hidden until switched on | Storage, every control | Storage: cards in one column, forms in sheets | Frame · Storage behind a menu tile with details | Frame · Storage in a workspace tab | Planned | Planned |
| Shared Family | Hidden until switched on | Shared family items, every control | Shared family items: cards in one column, forms in sheets | Frame · Shared family items behind a menu tile with details | Frame · Shared family items in a workspace tab | Planned | Planned |
| Clock & Alarms | Hidden until switched on | Clock tabs for Alarms, every control | Clock tabs for Alarms: dedicated phone clock | Frame · Clock tabs for Alarms behind a menu tile with a live summary | Frame · Clock tabs for Alarms in a workspace tab | Planned | Planned |
| Countdowns | Hidden until switched on | The Countdowns tab of Life Events, every control | The Countdowns tab of Life Events: cards in one column, forms in sheets | Frame · The Countdowns tab of Life Events behind a menu tile with a live summary | Frame · The Countdowns tab of Life Events in a workspace tab | Planned | Planned |
| Life Events | Hidden until switched on | Birthdays, every control | Birthdays: cards in one column, forms in sheets | Frame · Birthdays behind a menu tile with details | Frame · Birthdays in a workspace tab | Planned | Planned |
| Music | Hidden until switched on | Your Navidrome library, every control | Your Navidrome library: dedicated phone player | Frame · Your Navidrome library behind a menu tile with a live summary | Frame · Your Navidrome library in a workspace tab | Planned | Planned |
| Notes | Notes in notebooks, as in Advanced | Notes in notebooks, every control | Notes in notebooks: full-width writing surface | Frame · Notes in notebooks behind a menu tile with a live summary | Frame · Notes in notebooks in a workspace tab | Planned | Planned |
| Thought Inbox | Hidden until switched on | A capture box, every control | A capture box: cards in one column, forms in sheets | Frame · A capture box behind a menu tile with a live summary | Frame · A capture box in a workspace tab | Planned | Planned |
| Diary & Mood | The day’s entry editor; advanced controls hidden | The day’s entry editor, every control | The day’s entry editor: full-width writing surface | Frame · The day’s entry editor behind a menu tile with a live summary | Frame · The day’s entry editor in a workspace tab | Planned | Planned |
| Book Studio | Hidden until switched on | Book sections, every control | Book sections: full-width writing surface | Frame · Book sections behind a menu tile with details | Frame · Book sections in a workspace tab | Planned | Planned |
| Spaced Review | Hidden until switched on | The spaced review deck and a media shelf, every control | The spaced review deck and a media shelf: cards in one column, forms in sheets | Frame · The spaced review deck and a media shelf behind a menu tile with details | Frame · The spaced review deck and a media shelf in a workspace tab | Planned | Planned |
| Media & Hobbies | Hidden until switched on | A shelf of books, every control | A shelf of books: cards in one column, forms in sheets | Frame · A shelf of books behind a menu tile with details | Frame · A shelf of books in a workspace tab | Planned | Planned |
| Finance & Bills | Hidden until switched on | Balances, every control | Balances: tiles two across, sections stacked | Frame · Balances behind a menu tile with details | Frame · Balances in a workspace tab | Planned | Planned |
| Receipts & Catalog | Hidden until switched on | Receipt capture and import in five stages, every control | Receipt capture and import in five stages: cards in one column, forms in sheets | Frame · Receipt capture and import in five stages behind a menu tile with details | Frame · Receipt capture and import in five stages in a workspace tab | Planned | Planned |
| Pantry Lots | Hidden until switched on | Pantry lots by zone, every control | Pantry lots by zone: cards in one column, forms in sheets | Frame · Pantry lots by zone behind a menu tile with details | Frame · Pantry lots by zone in a workspace tab | Planned | Planned |
| Groceries | Hidden until switched on | Shopping lists by store, every control | A store list by aisle, one tap into the cart, then Finish shopping | Frame · Shopping lists by store behind a menu tile with a live summary | Frame · Shopping lists by store in a workspace tab | Planned | Planned |
| Meal Planner | Hidden until switched on | Meals planned by day across the week, every control | Meals planned by day across the week: cards in one column, forms in sheets | Frame · Meals planned by day across the week behind a menu tile with details | Frame · Meals planned by day across the week in a workspace tab | Planned | Planned |
| Recipes | Hidden until switched on | The recipe library and recipe cards, every control | The recipe library and recipe cards: cards in one column, forms in sheets | Frame · The recipe library and recipe cards behind a menu tile with details | Frame · The recipe library and recipe cards in a workspace tab | Planned | Planned |
| Smart Home | Hidden until switched on | Home Assistant controls grouped by domain, every control | Home Assistant controls grouped by domain: tiles two across, sections stacked | Frame · Home Assistant controls grouped by domain behind a menu tile with details | Frame · Home Assistant controls grouped by domain in a workspace tab | Planned | Planned |
| Automations | Hidden until switched on | When–if–then rules, every control | When–if–then rules: cards in one column, forms in sheets | Frame · When–if–then rules behind a menu tile with details | Frame · When–if–then rules in a workspace tab | Planned | Planned |
| AI Assistant | Hidden until switched on | Provider settings and the chat, every control | Provider settings and the chat: one readable column | Frame · Provider settings and the chat behind a menu tile with details | Frame · Provider settings and the chat in a workspace tab | Planned | Planned |
| Lab Management | Hidden until switched on | Laboratory sections for samples, every control | Laboratory sections for samples: full-screen tool, panes stacked | Frame · Laboratory sections for samples behind a menu tile with details | Frame · Laboratory sections for samples in a workspace tab | Planned | Planned |
| Health & Meds | Hidden until switched on | Medications, every control | Medications: tiles two across, sections stacked | Frame · Medications behind a menu tile with details | Frame · Medications in a workspace tab | Planned | Planned |
| Reports & Analytics | Hidden until switched on | Metrics and reports by period, every control | Metrics and reports by period: tiles two across, sections stacked | Frame · Metrics and reports by period behind a menu tile with details | Frame · Metrics and reports by period in a workspace tab | Planned | Planned |
| Insights & Heatmaps | Hidden until switched on | Visual summaries and an activity heatmap over …, every control | Visual summaries and an activity heatmap over …: tiles two across, sections stacked | Frame · Visual summaries and an activity heatmap over … behind a menu tile with details | Frame · Visual summaries and an activity heatmap over … in a workspace tab | Planned | Planned |
| History & Reviews | Hidden until switched on | A timeline of what happened, every control | A timeline of what happened: cards in one column, forms in sheets | Frame · A timeline of what happened behind a menu tile with details | Frame · A timeline of what happened in a workspace tab | Planned | Planned |
| Travel & Hosting | Hidden until switched on | Trips, every control | Trips: cards in one column, forms in sheets | Frame · Trips behind a menu tile with details | Frame · Trips in a workspace tab | Planned | Planned |
| Spreadsheets | Hidden until switched on | Workbooks, every control | Workbooks: full-screen tool, panes stacked | Frame · Workbooks behind a menu tile with details | Frame · Workbooks in a workspace tab | Planned | Planned |
| Presentations | Hidden until switched on | Slide decks, every control | Slide decks: full-screen tool, panes stacked | Frame · Slide decks behind a menu tile with details | Frame · Slide decks in a workspace tab | Planned | Planned |
| Whiteboard Canvas | Hidden until switched on | A free canvas, every control | A free canvas: full-screen tool, panes stacked | Frame · A free canvas behind a menu tile with details | Frame · A free canvas in a workspace tab | Planned | Planned |
| Game Dev Studio | Hidden until switched on | Game design documents, every control | Game design documents: full-screen tool, panes stacked | Frame · Game design documents behind a menu tile with details | Frame · Game design documents in a workspace tab | Planned | Planned |
| Code Sandbox | Hidden until switched on | A project picker, every control | A project picker: full-screen tool, panes stacked | Frame · A project picker behind a menu tile with details | Frame · A project picker in a workspace tab | Planned | Planned |
| Camera & Photos | Hidden until switched on | The photo library and a non-destructive editor, every control | The photo library and a non-destructive editor: full-screen tool, panes stacked | Frame · The photo library and a non-destructive editor behind a menu tile with details | Frame · The photo library and a non-destructive editor in a workspace tab | Planned | Planned |
| Note Scanner & OCR | Hidden until switched on | Document capture, every control | Document capture: full-screen tool, panes stacked | Frame · Document capture behind a menu tile with details | Frame · Document capture in a workspace tab | Planned | Planned |
| PDF Reader & Editor | Hidden until switched on | A PDF reader, every control | A PDF reader: full-screen tool, panes stacked | Frame · A PDF reader behind a menu tile with details | Frame · A PDF reader in a workspace tab | Planned | Planned |
| Universal Files | Hidden until switched on | Every stored file by document category, every control | Every stored file by document category: cards in one column, forms in sheets | Frame · Every stored file by document category behind a menu tile with details | Frame · Every stored file by document category in a workspace tab | Planned | Planned |
| Calculator & Graph | Hidden until switched on | Calculator modes including unit conversion and…, every control | Calculator modes including unit conversion and…: full-screen tool, panes stacked | Frame · Calculator modes including unit conversion and… behind a menu tile with details | Frame · Calculator modes including unit conversion and… in a workspace tab | Planned | Planned |
| Home | Hidden until switched on | A dashboard of what matters now, every control | A dashboard of what matters now: tiles two across, sections stacked | Frame · A dashboard of what matters now behind a menu tile with details | Frame · A dashboard of what matters now in a workspace tab | Planned | Planned |
| Quick Glance | Hidden until switched on | A compact summary, every control | A compact summary: tiles two across, sections stacked | Frame · A compact summary behind a menu tile with details | Frame · A compact summary in a workspace tab | Planned | Planned |
| All-in-One Scroll | Hidden until switched on | Your selected planning surfaces on one scrolli…, every control | Your selected planning surfaces on one scrolli…: tiles two across, sections stacked | Frame · Your selected planning surfaces on one scrolli… behind a menu tile with details | Frame · Your selected planning surfaces on one scrolli… in a workspace tab | Planned | Planned |
| Custom Spaces | Hidden until switched on | Spaces that gather notes and checklists for a …, every control | Spaces that gather notes and checklists for a …: cards in one column, forms in sheets | Frame · Spaces that gather notes and checklists for a … behind a menu tile with details | Frame · Spaces that gather notes and checklists for a … in a workspace tab | Planned | Planned |
| Rituals & Contexts | Hidden until switched on | Guided ritual checklists, every control | Guided ritual checklists: cards in one column, forms in sheets | Frame · Guided ritual checklists behind a menu tile with details | Frame · Guided ritual checklists in a workspace tab | Planned | Planned |
| Custom Tabs | Hidden until switched on | Your own tab of widgets and actions, every control | Your own tab of widgets and actions: cards in one column, forms in sheets | Frame · Your own tab of widgets and actions behind a menu tile with details | Frame · Your own tab of widgets and actions in a workspace tab | Planned | Planned |
| Settings | The Settings Center; always available | The Settings Center, every control | The Settings Center: nested settings with Back | Frame · The Settings Center behind a menu tile with details | Frame · The Settings Center in a workspace tab | Planned | Planned |
| Guide & Help | Hidden until switched on | The guide, every control | The guide: one readable column | Frame · The guide behind a menu tile with details | Frame · The guide in a workspace tab | Planned | Planned |
| Trash | Deleted items kept for 30 days; always available | Deleted items kept for 30 days, every control | Deleted items kept for 30 days: cards in one column, forms in sheets | Frame · Deleted items kept for 30 days behind a menu tile with a live summary | Frame · Deleted items kept for 30 days in a workspace tab | Planned | Planned |
<!-- ledger:end -->
