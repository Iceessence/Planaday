# Architecture decisions

## Application baseline

| Area | Current implementation and entry points |
| --- | --- |
| Shared client | React 19, TypeScript, and Vite in [src](../../src). The app shell and lazy views are wired through [App.tsx](../../src/App.tsx). The production service worker precaches a build manifest for offline use. |
| Local data | Dexie over IndexedDB, with canonical records and associated settings, revisions, drafts, outbox, and blobs. [Database](../../src/core/db.ts) · [Repository](../../src/core/repository.ts) |
| Server and sync | Fastify 5 on Node 24, `node:sqlite` in WAL mode for server records and metadata, filesystem attachments, and SSE sync notifications. Local writes queue through the existing outbox. Have clients identify the server and track the sync epoch when reconciling changes. [Sync](../../src/core/sync.ts) · [Server](../../server/index.ts) · [Storage](../../server/db.ts) |
| Accounts and access | Existing owner setup, device tokens/pairing, family users, account databases, profile/workspace visibility, and record shares. Server-confirmed sign-in chooses the namespace. `localStorage` holds the active database selector, while the scoped database holds settings. [Account session](../../src/core/accountSession.ts) · [Server auth](../../server/auth.ts) · [Record visibility](../../src/core/recordVisibility.ts) |
| Integrations | Navidrome for music, Home Assistant for Smart Home, automation rules and claims, an optional bring-your-own-key AI client, and optional GPU processing. Android integration secrets use an account-scoped Keystore bridge with lazy import from the existing vault. Browser and desktop use the account-local vault. [Vault](../../src/core/secureVault.ts) · [Server integrations](../../server) · [GPU worker](../../gpu-service) |
| Android | Capacitor wrapper for app ID `com.dayplana.planner`. The build configuration generates the Android project and copies native source for Media3, alarm and chronometer services, secure vault, offline music, and Play Billing. Build metadata and actual installed signing lineage are tracked separately. [Capacitor configuration](../../capacitor.config.json) · [Wrapper configuration](../../scripts/configure-android.mjs) · [Native source](../../android-native) |
| Desktop | Electron wrapper shares the built web client under app ID `com.dayplana.desktop` and has a preload bridge and Windows packaging scripts. The package manifest also declares macOS and Linux packaging commands. [Desktop main](../../desktop/main.cjs) · [Desktop package](../../desktop/package.json) |
| Availability | Browser PWA, standalone local client, and optional Docker/Dockge sync server. [Deployment guide](../deployment/README.md) |

The deployment guide also identifies a separate Kotlin Planaday Native application with package ID `com.planaday.nativeapp` and its own sync stack. This program's inspected repository is the React/Capacitor/Electron application with package ID `com.dayplana.planner`. Confirm the installed package and source artifact before upgrade tests. [Deployment guide](../deployment/README.md)

## Existing capability inventory

- Planning and knowledge include Calendar, Day/Week/Month/Year spreads, tasks, chores, goals, habits, notes, diary, search, personal journals, projects, and the physical-style planner.
- Household and professional tools include kitchen and pantry, groceries, finance, receipts with OCR and reconciliation, laboratory records, reports, and custom workspaces.
- Creative and file tools include spreadsheets, presentations, calculator, Kanban, whiteboard, writing, photo editor, scanner, PDF Studio, and the file hub.
- Time, media, and connected workflows include alarms, timers, stopwatch, world clocks, a Navidrome player and local listening analytics, Home Assistant controls, automations, and the AI assistant.
- Platform facilities include guest/local use, device pairing, family sign-in and record sharing, offline edits and sync, backups, and configurable navigation and workspaces. These capabilities were identified from entry points, implementation and existing audits. See [verification scope](TESTING_AND_VERIFICATION.md) for the workflows actually tested during initialization.

## Decision register

| ID | Decision | Rationale and consequence |
| --- | --- | --- |
| ADR-001 | Build on the existing app and preserve durable identities. | Application IDs, signing identities, WebView origin, account namespaces, database names, mounts and vault layout affect upgrades. Use the [migration register](DATABASE_MIGRATIONS.md) when changing anything persistent. |
| ADR-002 | Reuse existing domain, account, sync, and native services. | Existing data and modules share these boundaries. The prompt that owns a future interface or migration records its concrete design when authorized. |
| ADR-003 | Keep the program ledger and supplied source files under `docs/development-program/`. | The new sequence and original source IDs remain discoverable from the root README. Earlier audits remain available in their original context. |
| ADR-004 | Keep deployment and version qualification explicit. | Candidate source, installed applications, and live server versions each need their own evidence. Prompts 01–30 use the current authorized hosting and Home Assistant Green. Record any infrastructure-dependent rerun in [future dependencies](FUTURE_DEPENDENCIES.md). |
| ADR-005 | Keep alternate addresses inside the existing Planaday server and account scope. | Existing primary and fallback address fields remain compatible. Additional addresses are optional in the same settings row. Signed-in and fallback selection uses the previously bound Planaday server ID and a credential-free probe before sending authorized requests. This verifies Planaday identity within the network transport's trust model. It does not establish an independent Home Assistant or Navidrome instance identity. [Prompt 01](phases/01.md) |
| ADR-006 | Group sign-ins by account and installation and retire individual credentials on removal. | One installation can have multiple issued tokens. The owner can identify the current token and retire a different token without removing the installation's planner records or other sign-ins. The server preserves audit history, protects the requesting token, and advertises removal support. Grouping and optional revoked history work with the prior server. [Prompt 01](phases/01.md) |
| ADR-007 | One shared instruction file for three interchangeable developers. | `AGENTS.md` is authoritative. `CLAUDE.md` imports it. Codex and Antigravity read it directly, so no other instruction file is added. Keep it well under 32 KiB, a commonly cited Codex default limit. |
| ADR-008 | Keep unresolved review detail local while the repository is public. | Owner decision, December 1, 2026. Git-ignored files in the shared checkout serve every developer. Public records use IDs, neutral titles and status. GitHub holds no copy, so the owner's archives are the backup of the supplied prompts. The local register and reconciliation have no second copy. |
| ADR-009 | The planner record decides alarm eligibility, and Android keeps a durable checked copy. | Callbacks arrive without the WebView, so the receiver needs its own state. Full-set reconciliation with sequence numbers makes retries and races safe. Unverifiable callbacks stay silent. 1.2, 05, 10 and 12 extend this authority and do not add another. |
| ADR-010 | Release all three platforms from one commit after every application change, and test the server image before it is published. | Owner policy, December 1, 2026. The image is built once, tested on disposable storage and pushed unchanged. Published tags are immutable and `latest` is not automatic. Deployment stays with the owner. |
| ADR-011 | Apply wake-up gain at the player and leave phone-wide volume to Android. | Scheduled alarms and explicit previews share native playback and its monotonic ramp. The Alert service controls source ownership, including for custom fallback and silent visual alarms. Browser playback uses the local output device. [Prompt 1.2 audio correction](phases/01.md#prompt-12-alarm-audio-correction) |

Record later decisions with the phase, date, status, context, trade-offs, compatibility implications, verification, and commit in this register or the linked phase record.
