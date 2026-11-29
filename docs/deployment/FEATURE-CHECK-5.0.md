# Planaday 5.0.0 feature check

Verification used synthetic planning, notes, shopping and document data. Browser clients and the two-device sync server used disposable storage. The existing Dockge server was checked through its public health endpoint.

## What passed

| Area | Exercised behavior |
| --- | --- |
| First run and planning | Completed first-run setup, captured an undated task, opened it in Tasks Inbox, moved it to Today, and reserved a free calendar slot. The Inbox regression test also checks that a hard deadline survives the move. |
| Notes | Created and edited notes in succession. Verified that switching away from a focused edit keeps each body with its original note. |
| Two-device sync | Used separate browser profiles and a local SQLite server. A saved note reached both profiles, a regular PNG attachment reached the recipient, and an offline note edit stayed in the local queue before syncing on reconnect. |
| Everyday records | Created and reopened tasks, chores, goals, habits, pantry lots and groceries. Edited a task description and verified project milestones, a book chapter, a game project, and a lab sample after saving. |
| Receipt reconciliation | Pasted a two-item receipt, reviewed the parsed lines and matching total, confirmed the import, and reopened the receipt in the library with two pantry lots and a linked expense. |
| Offline PDF | On the first visit to the PDF Reader, disconnected the browser network, imported a test file and rendered its page as an image. |
| Exports | Exercised calendar ICS, Book Studio Markdown and Word-compatible output, Whiteboard SVG, Code Sandbox download, Presentations HTML, and spreadsheet CSV and Excel exports. |
| Navigation and layout | Opened all 57 visible workspace routes at desktop, mobile portrait and mobile landscape sizes. The 228 measured route and viewport combinations completed without a page error or horizontal page overflow. |
| Windows | Built the x64 portable executable and launched the packaged Electron app with an isolated profile. Captured and reopened a task in the packaged app. |
| Android | Built the debug and unsigned release APKs. Installed the debug package on the API 36 emulator and confirmed the app started and displayed first-run setup. |
| Automated checks | Type checking and 208 tests passed. The suite covers receipt parsing and reconciliation, task scheduling, backups, auth, attachment verification, record conflicts, and workspace behavior. |

## Fixes found during use

- Creating a new note could leave the old editor on screen while the local query refreshed. The editor now waits for creation and opens the saved new note directly, with focus on the title. The cross-device note, image and offline-edit checks passed when rerun.
- Planning the last Inbox task removed its focused button and left keyboard focus at the browser root. Focus now returns to the selected Inbox filter.
- The public sync test showed zero records when the server withheld its count. It now shows the reachable version and owner setup or authentication status when supplied.
- The web installation omitted the PDF worker from its cached asset list. The worker is now in the manifest. Immutable same-origin assets can be reused when a module request adds a header that differs from the initial precache request.

## Environment-dependent verification

This pass covers the main workflows plus route reachability across the wider app. Camera and microphone behavior, real-device alarms, the production GPU worker, external integrations, and the live Dockge storage mount need checks in their actual environment. Android release signing needs the key used by the installed APK. The [deployment guide](README.md) includes the update, test-sync and rollback steps.
