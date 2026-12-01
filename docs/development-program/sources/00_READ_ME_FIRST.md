# Planaday — consolidated implementation sequence

66 original files → 32 ordered implementation prompts. 698 original content sections routed to specific workstreams; 8 continuity sections consolidated into the shared contract. 66 exact repeated requirements merged with traceable references. All 66 files are represented.

Use one numbered TXT prompt at a time, in order. Do not send the entire collection in a single turn. Require the developer to implement, test, and update the durable checklist before moving on. Prompts 31 and 32 are for the AI working on ATLAS infrastructure, with explicit authorization for production changes; the others are Planaday development prompts. The combined master file is a convenience copy, not a single prompt to execute.

**Revised priority:** keep the existing hosting and Home Assistant Green in service during prompts 01–30. ATLAS hosting and any migration off Green are low-priority, separately authorized tasks at the very end. The integrated application audit is prompt 30; prompts 31–32 include targeted post-change regression testing and updated release-readiness evidence.

The source coverage CSV is the traceability index; use it to locate each original section and verify implementation. It maps requirements at section level, not a claim that individual features have already been implemented. Repeated general development instructions are consolidated, overlapping subjects are grouped, and exact repeated content inside equivalent contexts is removed. Similar but nonidentical technical details and acceptance checks are intentionally retained to avoid dropping requirements. Original roadmap numbering in bodies is translated to source-file references, not execution order.

## Execution order

### Stage 1 — Critical reliability and performance

01. Critical data preservation, Android signing, recovery and connection repairs — 10 source sections; original files 1,8,24,30.
02. Shared input components, Android keyboard and numeric editing — 14 source sections; original files 25,29,30.
03. Responsive layouts, Chores usability, accessibility and shared UI — 29 source sections; original files 8,24,26,29,30.
04. Native music playback, broken artwork and player reliability — 27 source sections; original files 1,2,8,27,29,30.
05. Native alarms, timers, stopwatch and clock reliability — 16 source sections; original files 1,5.
06. Application performance, offline responsiveness and scalability — 20 source sections; original files 2,8,24,29,30,46.

### Stage 2 — Core platform architecture

07. Master identity, database migration and extensible platform foundations — 28 source sections; original files 9,31,36,46,47.
08. Master login, registration, Google, passkeys, device trust and recovery — 43 source sections; original files 13,32,33,34,35,41,42,46.
09. Universal settings, workspaces, families, profiles and customization — 42 source sections; original files 7,10,11,12,24,42,45.
10. Multi-server connections, offline-first sync and distributed recovery — 21 source sections; original files 7,8,14,29,30,42.
11. End-to-end encryption, credential security and privacy boundaries — 11 source sections; original files 7,48.
12. Advanced Time Suite, notification routing and cross-device clock — 27 source sections; original files 5,7,8,15,42.

### Stage 3 — Existing module expansion

13. Album artwork management, online discovery and synchronized cache — 23 source sections; original files 4,28,30.
14. Music Metadata Studio, fingerprinting, identity and TrueNAS safety — 13 source sections; original files 4,28.
15. Music analytics, playlists, listening history and cross-device playback — 16 source sections; original files 4,7,8.
16. Permissions, camera, OCR, receipts, documents, location and weather — 21 source sections; original files 6,7,8.
17. Unique usernames, profiles, contact discovery and friendships — 28 source sections; original files 16,37,38,39.
18. Universal sharing, real-time collaboration and guest access — 34 source sections; original files 17,18,40,46,55.
19. Organizations, professional teams and enterprise SSO — 18 source sections; original files 56,57.
20. Home Assistant, multi-home smart dashboards, AI and automations — 28 source sections; original files 3,7,8,20.

### Stage 4 — Device integration and connected experiences

21. Android launcher widgets, system shortcuts and desktop quick actions — 18 source sections; original files 43,44,46.
22. Wear OS companion, complications, tiles and watch face integration — 17 source sections; original files 49,50.
23. Encrypted messaging, shared focus sessions and accountability — 18 source sections; original files 51,52.
24. Family location sharing, emergency access and digital continuity — 17 source sections; original files 53,54.

### Stage 5 — Developer and community ecosystem

25. Public API, webhooks and event-driven integration platform — 18 source sections; original files 58,59.
26. Developer SDK, extensions and plugin marketplace — 18 source sections; original files 60,61.
27. Community templates and reusable workspace systems — 9 source sections; original files 62.

### Stage 6 — Analytics, administration and application release

28. Universal life timeline, custom metrics and personal analytics — 21 source sections; original files 63,64.
29. Server owner control center, administration and diagnostics — 24 source sections; original files 19,65.
30. Integrated ecosystem audit, commercial release and safe deployment — 46 source sections; original files 1,7,8,24,29,30,46,66.

### Stage 7 — Deferred ATLAS infrastructure and Home Assistant migration

31. ATLAS production hosting, security, scalability and deployment — 9 source sections; original files 21.
32. ATLAS Home Assistant OS migration and Green repurposing — 14 source sections; original files 22,23.

## Milestones
- After 01–06: confirm current app is usable and durable; record baseline upgrade, input, playback, clock and performance evidence.
- After 07–12: verify migration, authentication, tenant isolation, settings resolution, offline sync, encryption and notification routing before exposing social features.
- After 13–20: verify domain features and authorized sharing; test Home Assistant integration with the existing Green without requiring a VM migration.
- After 21–24: verify device integration, messaging, shared focus, family location and emergency access.
- After 25–27: verify API, SDK, marketplace and template capabilities.
- After 28–30: verify analytics, administration and independent application-wide cross-platform acceptance on the current authorized environment. Record external blockers and intentionally deferred infrastructure requirements. Release only when the intended environment satisfies the applicable release gates.
- 31–32: optional, lower-priority ATLAS hosting and approved Home Assistant migration; never cut over automatically. Re-run affected application acceptance checks after changes and update the release-readiness record.

## Renumbering from the previous consolidated collection
- Former 01–20 → unchanged.
- Former 23–32 → new 21–30, respectively.
- Former 21 → new 31 (ATLAS hosting).
- Former 22 → new 32 (Home Assistant migration and Green repurposing).

No repository or server was inspected or modified in making these prompts. The previous consolidated archive was the input. Original source requirement IDs are unchanged; only the execution sequence, cross-references, priority constraints and post-infrastructure verification instructions were revised.
