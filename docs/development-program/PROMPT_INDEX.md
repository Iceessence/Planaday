# Prompt index

The permanent execution index for the 45 numbered implementation batches, in order. Prompts 1.1–1.14 replace executing Consolidated Prompt 01 as one task. [Consolidated Prompt 01](sources/01_critical_data_preservation_android_signing_recovery_and_connection_repairs.txt) remains as reference and is not executed again. The owner starts each batch separately.

This table tracks batches. Requirement status lives in the linked phase records. Completing a batch does not close a requirement whose acceptance depends on another batch.

## Import verification

| Collection | Result |
| --- | --- |
| 32 consolidated prompts | All 35 archive members match [sources](sources) byte for byte. No files were duplicated. |
| 14 Phase 01 sub-prompts | All 17 archive members stored locally and unchanged. All 65 source blocks match their recorded SHA-256 and appear verbatim in their sub-prompt. All 3,875 master lines are covered once, with no gaps or overlaps. The master appendix reproduces the archived Consolidated Prompt 01, ignoring trailing whitespace. |
| Phase 01 register | 39 independent review entries, 10 formal requirements and 5 owner-reported issues. 54 total. |

The Phase 01 prompt texts are local-only until the review items they describe are fixed and verified. See [local material](#local-material).

## Phase 01 sub-prompts

Files are in `docs/development-program/private/phase-01/`, selected by the listed prefix. The exact path and source line ranges for each are in `PROMPT_INDEX_LOCAL.md` in that folder. [Phase record](phases/01.md)

| Batch | Title | Source file | Scope and references | Depends on | Implementation | Verification | Outstanding blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1.1 | Baseline and deleted-alarm cancellation | `Prompt_1.01_*.md` | ALARM-CANCEL-001; baseline for all 54 entries | — | Implemented in 5.0.4. [Record](phases/01.md#prompt-11-record) | 358 automated tests. Emulator 30/30. Physical phone outstanding | Physical-device acceptance needs the owner’s phone |
| 1.2 | Exact alarm timing, full-screen delivery and Android permissions | `Prompt_1.02_*.md` | ALARM-TIMING-001; S01.12 | 1.1 | Partial. Permission diagnostics and grant persistence exist | Emulator only | Physical-device acceptance |
| 1.3 | Windows storage identity and Android upgrade reliability | `Prompt_1.03_*.md` | AUDIT-018; S01.02; S01.03; S30.11; S24.08 | 1.2 | Partial. Android signing and upgrade path exist. Windows identity work not started | Emulator and isolated Windows upgrades | Legacy build 5021 uses a different signer. Owner-dependent |
| 1.4 | Server reliability hardening and version reporting | `Prompt_1.04_*.md` | AUDIT-001, 002, 006, 032 | 1.3 | Partial. AUDIT-006 already resolved | Automated tests for AUDIT-006 | — |
| 1.5 | Server data integrity and access hardening | `Prompt_1.05_*.md` | AUDIT-004, 009, 010, 036; prerequisites of AUDIT-014, 035 | 1.4 | Not started. Earlier safeguards retained | Not verified | — |
| 1.6 | Safe restore and migration framework | `Prompt_1.06_*.md` | AUDIT-019, 022; S01.04 (restore, migrations) | 1.5 | Partial. Preferences-only restore and export exclusions exist | Automated tests and one emulator restore | — |
| 1.7 | Offline artwork and synchronized manual covers | `Prompt_1.07_*.md` | MUSIC-ARTWORK-001 | 1.5, 1.6 | Not started | Not verified | Owner library and phone acceptance |
| 1.8 | Cross-device music ratings, history and device statistics | `Prompt_1.08_*.md` | MUSIC-SYNC-001; device rename acceptance | 1.5, 1.7 | Not started. Local stores and device rename exist | Device rename: automated and isolated browser | Owner multi-device acceptance |
| 1.9 | Collaboration artist statistics and native media preservation | `Prompt_1.09_*.md` | MUSIC-ARTIST-001; native media acceptance | 1.7, 1.8 | Not started | Not verified | Physical-device media acceptance |
| 1.10 | Unified connection manager and real failover | `Prompt_1.10_*.md` | S01.05; S01.06; Navidrome acceptance | 1.7, 1.8 | Partial. Planaday server addresses and verified selection exist | Automated tests. Owner confirmed same-PC reachability | Genuine off-LAN test by the owner |
| 1.11 | Smart Home visibility and live integration acceptance | `Prompt_1.11_*.md` | S01.07 | 1.10 | Partial. Discovery and navigation exist | Packaged emulator and Windows smoke checks | Live Home Assistant acceptance |
| 1.12 | Portable outbox, native state and disaster recovery | `Prompt_1.12_*.md` | S01.04; S24.08 (full restore) | 1.6, 1.8, 1.10 | Partial. Staged SQLite backup exists | Automated and isolated browser, backup only | Owner consent for TrueNAS acceptance |
| 1.13 | Independent review verification and future-phase tracking | `Prompt_1.13_*.md` | AUDIT-001–039 | 1.1–1.12 | Initial triage only | Static review only | — |
| 1.14 | Integrated testing, signed releases and owner acceptance | `Prompt_1.14_*.md` | All 54 entries; S08.09; S24.08; S30.11 | 1.1–1.13 | Not started | Not verified | All owner and physical-device acceptance |

## Consolidated prompts 02–32

Every batch requires the preceding batches to be complete, or their blockers recorded, before it starts. Each phase record lists its source IDs individually. Counts below exclude contextual preambles.

| Batch | Title | Source file | Source references | Depends on | Implementation | Verification | Outstanding blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 02 | Shared input components, Android keyboard and numeric editing | [sources/02_shared_input_components_android_keyboard_and_numeric_editing.txt](sources/02_shared_input_components_android_keyboard_and_numeric_editing.txt) | S25 (11), S29 (1), S30 (2). [Record](phases/02.md) | 1.14 and owner acceptance | Not started | Not verified | Preceding batches |
| 03 | Responsive layouts, Chores usability, accessibility and shared UI | [sources/03_responsive_layouts_chores_usability_accessibility_and_shared_ui.txt](sources/03_responsive_layouts_chores_usability_accessibility_and_shared_ui.txt) | S08 (5), S24 (1), S26 (14), S29 (5), S30 (4). [Record](phases/03.md) | 1.14, 02 | Not started | Not verified | Preceding batches |
| 04 | Native music playback, broken artwork and player reliability | [sources/04_native_music_playback_broken_artwork_and_player_reliability.txt](sources/04_native_music_playback_broken_artwork_and_player_reliability.txt) | S01 (3), S02 (1), S08 (1), S27 (15), S29 (5), S30 (2). [Record](phases/04.md) | 1.14, 02–03 | Not started | Not verified | Preceding batches |
| 05 | Native alarms, timers, stopwatch and clock reliability | [sources/05_native_alarms_timers_stopwatch_and_clock_reliability.txt](sources/05_native_alarms_timers_stopwatch_and_clock_reliability.txt) | S01 (1), S05 (15). [Record](phases/05.md) | 1.14, 02–04 | Not started | Not verified | Preceding batches |
| 06 | Application performance, offline responsiveness and scalability | [sources/06_application_performance_offline_responsiveness_and_scalability.txt](sources/06_application_performance_offline_responsiveness_and_scalability.txt) | S02 (13), S08 (1), S24 (2), S29 (2), S30 (1), S46 (1). [Record](phases/06.md) | 1.14, 02–05 | Not started | Not verified | Preceding batches |
| 07 | Master identity, database migration and extensible platform foundations | [sources/07_master_identity_database_migration_and_extensible_platform_foundations.txt](sources/07_master_identity_database_migration_and_extensible_platform_foundations.txt) | S09 (7), S31 (7), S36 (6), S46 (1), S47 (7). [Record](phases/07.md) | 1.14, 02–06 | Not started | Not verified | Preceding batches |
| 08 | Master login, registration, Google, passkeys, device trust and recovery | [sources/08_master_login_registration_google_passkeys_device_trust_and_recovery.txt](sources/08_master_login_registration_google_passkeys_device_trust_and_recovery.txt) | S13 (9), S32 (7), S33 (6), S34 (6), S35 (6), S41 (7), S42 (1), S46 (1). [Record](phases/08.md) | 1.14, 02–07 | Not started | Not verified | Preceding batches |
| 09 | Universal settings, workspaces, families, profiles and customization | [sources/09_universal_settings_workspaces_families_profiles_and_customization.txt](sources/09_universal_settings_workspaces_families_profiles_and_customization.txt) | S07 (1), S10 (13), S11 (9), S12 (9), S24 (2), S42 (1), S45 (7). [Record](phases/09.md) | 1.14, 02–08 | Not started | Not verified | Preceding batches |
| 10 | Multi-server connections, offline-first sync and distributed recovery | [sources/10_multi_server_connections_offline_first_sync_and_distributed_recovery.txt](sources/10_multi_server_connections_offline_first_sync_and_distributed_recovery.txt) | S07 (5), S08 (1), S14 (9), S29 (1), S30 (1), S42 (4). [Record](phases/10.md) | 1.14, 02–09 | Not started | Not verified | Preceding batches |
| 11 | End-to-end encryption, credential security and privacy boundaries | [sources/11_end_to_end_encryption_credential_security_and_privacy_boundaries.txt](sources/11_end_to_end_encryption_credential_security_and_privacy_boundaries.txt) | S07 (2), S48 (9). [Record](phases/11.md) | 1.14, 02–10 | Not started | Not verified | Preceding batches |
| 12 | Advanced Time Suite, notification routing and cross-device clock | [sources/12_advanced_time_suite_notification_routing_and_cross_device_clock.txt](sources/12_advanced_time_suite_notification_routing_and_cross_device_clock.txt) | S05 (15), S07 (1), S08 (1), S15 (9), S42 (1). [Record](phases/12.md) | 1.14, 02–11 | Not started | Not verified | Preceding batches |
| 13 | Album artwork management, online discovery and synchronized cache | [sources/13_album_artwork_management_online_discovery_and_synchronized_cache.txt](sources/13_album_artwork_management_online_discovery_and_synchronized_cache.txt) | S04 (1), S28 (21), S30 (1). [Record](phases/13.md) | 1.14, 02–12 | Not started | Not verified | Preceding batches |
| 14 | Music Metadata Studio, fingerprinting, identity and TrueNAS safety | [sources/14_music_metadata_studio_fingerprinting_identity_and_truenas_safety.txt](sources/14_music_metadata_studio_fingerprinting_identity_and_truenas_safety.txt) | S04 (11), S28 (2). [Record](phases/14.md) | 1.14, 02–13 | Not started | Not verified | Preceding batches |
| 15 | Music analytics, playlists, listening history and cross-device playback | [sources/15_music_analytics_playlists_listening_history_and_cross_device_playback.txt](sources/15_music_analytics_playlists_listening_history_and_cross_device_playback.txt) | S04 (12), S07 (3), S08 (1). [Record](phases/15.md) | 1.14, 02–14 | Not started | Not verified | Preceding batches |
| 16 | Permissions, camera, OCR, receipts, documents, location and weather | [sources/16_permissions_camera_ocr_receipts_documents_location_and_weather.txt](sources/16_permissions_camera_ocr_receipts_documents_location_and_weather.txt) | S06 (18), S07 (2), S08 (1). [Record](phases/16.md) | 1.14, 02–15 | Not started | Not verified | Preceding batches |
| 17 | Unique usernames, profiles, contact discovery and friendships | [sources/17_unique_usernames_profiles_contact_discovery_and_friendships.txt](sources/17_unique_usernames_profiles_contact_discovery_and_friendships.txt) | S16 (8), S37 (6), S38 (8), S39 (6). [Record](phases/17.md) | 1.14, 02–16 | Not started | Not verified | Preceding batches |
| 18 | Universal sharing, real-time collaboration and guest access | [sources/18_universal_sharing_real_time_collaboration_and_guest_access.txt](sources/18_universal_sharing_real_time_collaboration_and_guest_access.txt) | S17 (9), S18 (9), S40 (7), S46 (1), S55 (8). [Record](phases/18.md) | 1.14, 02–17 | Not started | Not verified | Preceding batches |
| 19 | Organizations, professional teams and enterprise SSO | [sources/19_organizations_professional_teams_and_enterprise_sso.txt](sources/19_organizations_professional_teams_and_enterprise_sso.txt) | S56 (10), S57 (8). [Record](phases/19.md) | 1.14, 02–18 | Not started | Not verified | Preceding batches |
| 20 | Home Assistant, multi-home smart dashboards, AI and automations | [sources/20_home_assistant_multi_home_smart_dashboards_ai_and_automations.txt](sources/20_home_assistant_multi_home_smart_dashboards_ai_and_automations.txt) | S03 (15), S07 (1), S08 (1), S20 (11). [Record](phases/20.md) | 1.14, 02–19 | Not started | Not verified | Preceding batches |
| 21 | Android launcher widgets, system shortcuts and desktop quick actions | [sources/21_android_launcher_widgets_system_shortcuts_and_desktop_quick_actions.txt](sources/21_android_launcher_widgets_system_shortcuts_and_desktop_quick_actions.txt) | S43 (10), S44 (7), S46 (1). [Record](phases/21.md) | 1.14, 02–20 | Not started | Not verified | Preceding batches |
| 22 | Wear OS companion, complications, tiles and watch face integration | [sources/22_wear_os_companion_complications_tiles_and_watch_face_integration.txt](sources/22_wear_os_companion_complications_tiles_and_watch_face_integration.txt) | S49 (10), S50 (7). [Record](phases/22.md) | 1.14, 02–21 | Not started | Not verified | Preceding batches |
| 23 | Encrypted messaging, shared focus sessions and accountability | [sources/23_encrypted_messaging_shared_focus_sessions_and_accountability.txt](sources/23_encrypted_messaging_shared_focus_sessions_and_accountability.txt) | S51 (10), S52 (8). [Record](phases/23.md) | 1.14, 02–22 | Not started | Not verified | Preceding batches |
| 24 | Family location sharing, emergency access and digital continuity | [sources/24_family_location_sharing_emergency_access_and_digital_continuity.txt](sources/24_family_location_sharing_emergency_access_and_digital_continuity.txt) | S53 (9), S54 (8). [Record](phases/24.md) | 1.14, 02–23 | Not started | Not verified | Preceding batches |
| 25 | Public API, webhooks and event-driven integration platform | [sources/25_public_api_webhooks_and_event_driven_integration_platform.txt](sources/25_public_api_webhooks_and_event_driven_integration_platform.txt) | S58 (9), S59 (9). [Record](phases/25.md) | 1.14, 02–24 | Not started | Not verified | Preceding batches |
| 26 | Developer SDK, extensions and plugin marketplace | [sources/26_developer_sdk_extensions_and_plugin_marketplace.txt](sources/26_developer_sdk_extensions_and_plugin_marketplace.txt) | S60 (9), S61 (9). [Record](phases/26.md) | 1.14, 02–25 | Not started | Not verified | Preceding batches |
| 27 | Community templates and reusable workspace systems | [sources/27_community_templates_and_reusable_workspace_systems.txt](sources/27_community_templates_and_reusable_workspace_systems.txt) | S62 (9). [Record](phases/27.md) | 1.14, 02–26 | Not started | Not verified | Preceding batches |
| 28 | Universal life timeline, custom metrics and personal analytics | [sources/28_universal_life_timeline_custom_metrics_and_personal_analytics.txt](sources/28_universal_life_timeline_custom_metrics_and_personal_analytics.txt) | S63 (10), S64 (11). [Record](phases/28.md) | 1.14, 02–27 | Not started | Not verified | Preceding batches |
| 29 | Server owner control center, administration and diagnostics | [sources/29_server_owner_control_center_administration_and_diagnostics.txt](sources/29_server_owner_control_center_administration_and_diagnostics.txt) | S19 (14), S65 (10). [Record](phases/29.md) | 1.14, 02–28 | Not started | Not verified | Preceding batches |
| 30 | Integrated ecosystem audit, commercial release and safe deployment | [sources/30_integrated_ecosystem_audit_commercial_release_and_safe_deployment.txt](sources/30_integrated_ecosystem_audit_commercial_release_and_safe_deployment.txt) | S01 (2), S07 (1), S08 (9), S24 (5), S29 (3), S30 (8), S46 (4), S66 (14). [Record](phases/30.md) | 1.14, 02–29 | Not started | Not verified | Preceding batches |
| 31 | ATLAS production hosting, security, scalability and deployment | [sources/31_atlas_production_hosting_security_scalability_and_deployment.txt](sources/31_atlas_production_hosting_security_scalability_and_deployment.txt) | S21 (9). [Record](phases/31.md) | 1.14, 02–30 | Deferred | Not verified | Separate owner authorization and infrastructure readiness |
| 32 | ATLAS Home Assistant OS migration and Green repurposing | [sources/32_atlas_home_assistant_os_migration_and_green_repurposing.txt](sources/32_atlas_home_assistant_os_migration_and_green_repurposing.txt) | S22 (8), S23 (6). [Record](phases/32.md) | 1.14, 02–31 | Deferred | Not verified | Separate owner authorization and infrastructure readiness |

## Local material

`docs/development-program/private/` and `prompt-import/` are excluded by [.gitignore](../../.gitignore). Codex, Claude Code and Antigravity read them from the shared checkout on the owner’s computer. The private folder has its own README, hash list, exact prompt index, detailed register and reconciliation.

- Never force-add them. Never quote or paraphrase their security detail in commits, pull requests, release notes, issues or workflow logs.
- Never run `git clean -x` or `git clean -X`. Both delete ignored files, and GitHub holds no copy.
- The owner keeps the original ZIP archives. Do not delete them.
- If the folder is missing, restore it from the archives and check the hashes below before starting a Phase 01 batch. If an archive is missing, ask the owner to place it in `prompt-import/` at the repository root.

| Archive | SHA-256 |
| --- | --- |
| `Planaday_32_Consolidated_Prompts_Reordered.zip` | `92aa6c8a267e8095cd0c32d9200dcc80677101bad08f52ede75a02b20b2e8877` |
| `Planaday_Phase_01_14_Organized_Prompts.zip` | `7e9e11824b85ab7913fea10bb6051bd58dbd74872b70148832f6e72b5c688ec2` |
