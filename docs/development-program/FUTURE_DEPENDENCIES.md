# Future dependencies

Phase dependencies guide incremental design. Use the applicable numbered source files from the [roadmap](DEVELOPMENT_ROADMAP.md) for the full requirements and gates.

| Producer | Consumers and compatibility boundary |
| --- | --- |
| 01, durable upgrade and connection repairs | 07–11 and 20 rely on a proven upgrade path, preserved identity and credentials, dependable connection settings, and existing Smart Home access. |
| 02, reusable form controls | 03 and later module UI should reuse tested text, number, and native keyboard behavior. |
| 04, playback and artwork resolution | 13–15 extend the media session, artwork resolver, recording identity, and analytics. Retain read-only defaults for source music. |
| 05, native time and audio behavior | 12 and 21–23 extend schedules, notification routing and native time controls. |
| 06, baseline fixtures and budgets | Later phases and 30 rerun comparable scale and responsiveness tests. |
| 07–09, canonical identity, access and settings | 10–12 and later account-scoped modules rely on stable IDs, migration, account/tenant boundaries, settings resolution, and module/event contracts. |
| 10–12, sync, encryption and notification routing | Music replication, sharing, organizations, Smart Home, companion devices, messaging, and public integrations inherit those boundaries. Preserve consent, key lifecycle and offline behavior. |
| 16–19, native permissions and sharing | Family location and emergency access depend on privacy-scoped permission and authorized sharing contracts. Organization roles carry their own boundaries. |
| 25–27, public API and extensibility | SDK and marketplace reuse scoped APIs and extension lifecycle. Templates reuse the settings and module registry. |
| 28–30, analytics, administration and integrated verification | Reconcile source coverage and run independent platform and release checks on the current authorized environment. |
| 31–32, ATLAS and Home Assistant OS | Lower-priority infrastructure phases. Complete 01–30 using the current authorized hosting and Home Assistant Green. Work in 31–32 requires separate authorization, current backups, a verified rollback path, and targeted regression reruns. Green reuse follows verified migration and explicit approval. |
| 1.1–1.14, Phase 01 foundations | 04–05, 10, 12–15 and 24 extend the alarm authority, logical library identity, artwork, music sync, attribution and recovery work and must not replace it. Deferred review entries name their phase in the [register](phases/01.md#phase-01-tracking-register). |
| 1.1, alarm authority | 1.2 measures timing on it and adds permission states, boot before first unlock, custom sounds and full-screen delivery. 05 and 12 extend it for the Time Suite and notification routing. 10 adds cross-device acknowledgment and a live two-client test. 1.12 carries native state recovery. |
| 1.5, server data integrity, workspace & blob access, chore sync | 1.6 coordinates backup/restore and formal migration checks with additive `workspaces` and `blob_access` tables. 1.7–1.9 rely on immutable SHA-256 blobs and principal-derived device identity. Phase 09 extends `workspaces` and `getRecordCapabilities` for full workspace membership and granular collaboration permissions. Phase 10 owns the full remaining scope of `AUDIT-014` and `AUDIT-035` plus operation-level distributed merge / CRDT inventory deltas for concurrent offline pantry stock adjustments. |
| 1.6, safe restore and protected credentials | 1.7 and 1.8 add artwork and music data to the [portability policy](BACKUP_PORTABILITY_POLICY.md) through new restore categories and must keep the preview, checkpoint and no-credential rules. 1.10 reuses `prepareSyncAddressChange` identity checks for restored connections. 1.12 adds portable outbox and native state to the same restore pipeline and owns the combined server restore. Credentials stay in the single vault in [secureVault.ts](../../src/core/secureVault.ts). |
| 1.6.1, device sign-in replacement | 1.10 must keep replacement on HTTPS or loopback and preserve explicit approval of manually added addresses. The 1.12 combined server restore must include the authorization review in [credential storage](CREDENTIAL_STORAGE.md#restoring-a-server-backup-after-a-sign-in-replacement). Packaged Android system-backup evidence for `AUDIT-022` is recorded with the 5.0.13 verification. New credentials go through the vault-first path. |
| 1.7, offline artwork and manual cover sync | 1.8 (`MUSIC-SYNC-001`) and 1.9 (`MUSIC-ARTIST-001`) reuse `resolveLogicalLibraryId` ([musicLibraryIdentity.ts](../../src/core/musicLibraryIdentity.ts)), `musicArtworkManager`, and `<MusicArtwork />` so synced music stats, ratings, and artist pages share URL-independent library identity and offline artwork resolution. 1.10 connection failover should retain `invalidateNavidromeUrlCaches()` and strict no-redirect auth on direct cover fetches. 04, 13, and 14 extend `musicArtworkManager` and `music_artwork_override` without duplicating artwork caches or modifying user source audio files. |
| 1.8, cross-device music ratings and history | 1.9 (`MUSIC-ARTIST-001`) must derive artist statistics from the same device-filtered events (`buildListeningDashboardReport` with `AnalyticsQueryFilter.deviceIds`) and keep the `external:`/`legacy:` buckets separate. Native Media3 callbacks must keep deterministic session IDs so replayed events de-duplicate. 1.10 must keep library identity URL-independent through `musicLibraryRegistry` when switching routes. 1.12 should add per-operation rejection handling to planner pushes, a portable outbox, and restore undo for music data. Phases 04 and 13–15 extend music features on these records rather than adding parallel stores. |

## External verification dependencies

Prompt 1.4 and Prompt 1.5 use disposable server, destination and client fixtures. Live ntfy delivery, production LAN/Tailscale access, live Dockge server rollout, and physical multi-device Chores/sync acceptance need owner verification after deploying the published image. Operation-level distributed merge semantics for concurrent offline pantry quantity edits remain in Consolidated Prompt 10.

| Dependency | Evidence needed when applicable |
| --- | --- |
| Installed Android package and signing lineage | Actual installed artifact provenance, compatible certificate lineage and higher version code, then an in-place upgrade on a suitable test device or safe copy. Keep signing material private. |
| Live integrations | Authorized endpoints and suitable fixtures for LAN/Tailscale, Navidrome, Home Assistant, and AI providers. Test scoped alternatives locally where possible, and record live coverage separately. |
| Physical and commercial environments | Representative OEM keyboards, media controls and alarms, Wear OS hardware, and signed Play test distribution or test accounts where relevant. |
| Hosted storage operations | Verified volume/mount identity, matched data and blob backup, independent restore, and authorization for infrastructure changes. |

When deferring an item, record its requirement ID and owning phase, the exact external or later-phase dependency, compatible work completed now, and the remaining acceptance check. Complete independently actionable work within the current prompt.
