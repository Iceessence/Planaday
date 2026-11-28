# Feature verification and integrations

Baseline `ca03c387782de8827ce587e611451e4f87e4f5fa`, Planaday 4.2.0. The [existing application-wide matrix](../../../PLANADAY_FEATURE_MATRIX.csv) preserves established requirement IDs. This supplement records what the new branch independently checked. The [master scope](../../../PLANADAY_MASTER.md) and [integration manifest](../../../PLANADAY_INTEGRATION_MANIFEST.md) describe the current implementation. Developer claims in those files retain their original scope.

## Current workspace coverage

| Workspace family | Evidence completed in this branch | Open verification |
|---|---|---|
| Today, Notes, Daily Notes Archive | Chrome mode persistence, create, edit, links, old data, two views, offline reopen, stale-content recovery, measured desktop and mobile layout. Firefox and WebKit create/reload checks and IndexedDB tests for journal initialization and body preservation. | Physical IME, concurrent disconnected devices, attachment-rich large notes and extended sessions. |
| Projects and custom records | Chrome Projects → Notes → exact Project round trip and unlink. Existing legacy IDs are included by the derived query. | Other target-specific navigation, custom records and full multi-profile lifecycle. |
| Calendar, Tasks, Chores, Goals, Habits, Diary and Period Planner | Existing unit, persistence and navigation tests rerun. Workspace layout sweep reports visible entry measurements. | Populated date and calendar conflict scenarios, standalone lifecycle and accessibility across platforms. |
| Kitchen, Meals, Grocery, Finance, Health, People, Household and Travel | Navigation coverage and existing calculation or domain tests where already present. | Complete canonical planned-versus-actual transaction integration, including inventory and finance reconciliation. |
| Lab and reports | Existing checked-in Lab fixture and numerical reference cases rerun. | End-to-end sample custody, reporting, instrumentation and role-based review using synthetic data. |
| Calculator and office | 117 audit reference tests passed. Existing spreadsheet optimization suite rerun. | Compare all real exports and independent viewers, large sheets/slides, project-referenced files and iOS. |
| Creative tools, planner, File Hub and Photos | Current browser workspace sweep and checked-in smoke coverage. | Full interaction, dense files and native photo and pointer flows. |
| PDF and Scanner | Checked-in acceptance and browser reachability. Local GPU service image enhancement produced verified CPU output. | Device capture, real scanner/OCR quality, production CUDA OCR and portable PDF workflow. |
| Storage, sync, PWA and settings | Checked-in auth, backup, SQLite, queue and conflict suites, plus actual offline PWA Daily Notes flow. | Real two-machine sync and two-store restore under the branch build, deployment-native permissions and rollout. |
| Desktop, Android and iOS packages | Existing source, platform packagers and previous audits available as context. | Build and install this exact branch on supported real hardware. |

[All active workspace observations](evidence/browser-results.json) · [Full test log](evidence/vitest.txt)

## Integration matrix

| Source | Destination and transfer | Result on this branch |
|---|---|---|
| Today Spread | Notes and Daily Notes Archive use the same Note ID and body | Implemented and verified in Chrome. |
| Notes | Multiple planner dates use the same record. The archive uses the same date membership as Today | Implemented and verified in Chrome, including stable creation timestamp. Moving daily notes has separate model coverage. |
| Notes | Duplicate body and formatting; retain references to existing blobs and profile ownership | Implemented and verified in the repository test. Browser copy action and byte retrieval remain open. |
| Today and Notes | Scoped journal initialization, retaining legacy Diary text when opening from the archive | Implemented and verified at IndexedDB level, including simultaneous requests. |
| Project | Note or asset link stores one outgoing `EntityLink`. Notes derives the inverse reference | Implemented and verified in Chrome for Note, with legacy link and workspace filtering in repository test. |
| Note conversion | Task, Project and Diary creation preserve the source audience | Implemented and verified in IndexedDB fixtures. Existing backward links stay in place. |
| Task, chore, habit, calendar and goal | Canonical IDs and current planning actions | Existing behavior exercised in repository suite. Broader new linking requirements remain open. |
| Recipes, pantry, meals, grocery and finance | Existing domain actions and records | Additional planned-to-actual relationships and atomic approvals remain open. |
| Lab, Books, Games, PDF, Scanner, Office, Time, Travel and other modules | Existing record and reference structures | Cross-workspace integration and media deduplication still require module-specific tests. |

## Relationship model

- A note remains a `LifeRecord<NotePayload>`. `dailyRole` differentiates explicitly independent notes from the day’s journal. Legacy compatible candidates remain discoverable. `sourcePlannerDate`, `writtenForDate` and prior related days are read together and deduplicated.
- Backlinks project inverse relationships from visible records in the current workspace. Newly attached assets use `LifeRecord.links`. Older projects with payload `linkedRecordIds` remain readable and can be unlinked. The target record and any attachment bytes are retained.
- Drafts are keyed by record and field. Before saving a text body, both Daily Notes editors and Notes compare the persisted body with the last body seen in that editor session. A stale write leaves the committed text and a locally recoverable draft.
- Workspace/profile checks use the same visibility function as the rest of the application. The conversion workflow retains source ownership and sharing. This depends on the existing app identity/authorization design and is not a substitute for server authorization.

## Practical limitations

- Journal uniqueness is serialized within the browser database. Two devices that both create a journal offline can still arrive with distinct record IDs during a later sync.
- Independent notes currently use pinned/favorite/most recently changed ordering. Manual drag ordering, coordinated accessibility across workspaces, and consistent contextual note creation from every listed module remain open.
- Search in Projects shows up to 60 matches at a time and filters against all eligible visible records. Only Note targets have exact open navigation from that panel in this pass.
