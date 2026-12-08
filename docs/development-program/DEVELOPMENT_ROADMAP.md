# Planaday development roadmap

This is the ordered program for the existing Planaday application. Implement each phase when the owner provides its prompt separately. See the [handoff](DEVELOPMENT_HANDOFF.md) for the current checkpoint and the [GitHub procedure](GITHUB_RELEASE_MANAGEMENT.md) for the release gates.

The source bundle is preserved as individual files under [sources](sources). The [sequencing notes](sources/00_READ_ME_FIRST.md), [coverage CSV](sources/00_Source_Coverage.csv), and [deduplication log](sources/00_Deduplication_Log.txt) accompany the exact numbered prompts. All 35 archive members matched the extracted files. The supplied ZIP SHA-256 is `92aa6c8a267e8095cd0c32d9200dcc80677101bad08f52ede75a02b20b2e8877`.

Prompts 01–30 use existing authorized hosting and Home Assistant Green. ATLAS and any migration off Green are deferred to 31–32. See [future dependencies](FUTURE_DEPENDENCIES.md) for shared foundations and affected regression checks.

Phase 01 is executed as prompts 1.1–1.14, with corrective batch 1.3A (Chores) inserted between 1.3 and 1.4, followed by 02–32. The [prompt index](PROMPT_INDEX.md) lists all 46 batches. Prompt 1.3A repairs Chores defects early; Prompt 03 still owns the full Chores redesign and its requirements.

Owner supplements 1.10A (5.0.20, playback reliability and queue identity) and 1.10B (5.0.22, high-fidelity audio, Pure Audio, equalizer, loudness, dynamics, crossfade and Role-Weighted Credit) were inserted after the Prompt 1.10 review. They deliver music work early but do not close Phase 04 or Phases 13–15, which extend the same playback engines and the [audio processing decision](ARCHITECTURE_DECISIONS.md#high-fidelity-audio-processing). Supplement 1.10C (5.0.23) followed 1.10B: the signed verified update channel, the Android and Windows updaters, one-click Dockge updates and the promotion workflow ([decision](ARCHITECTURE_DECISIONS.md#software-updates-and-the-verified-channel)). The single Verified channel is the permanent update policy. Prompt 1.13 reserves 5.1.0 for completion of 1.14. See the current [handoff](DEVELOPMENT_HANDOFF.md) for authorization and acceptance.

Consolidated Prompt 02 runs as owner-defined sub-prompts. After `2.4.1` (`5.1.7`) the owner inserted 11 protection assignments on December 7, 2026: `2.4.1A1`–`2.4.1A11` (`5.1.8`–`5.1.18`) establish the audit, independent protection, feature preservation, design contracts, data and runtime safeguards, the offline Help Center and documentation, and complete enforcement before any further redesign. The five-mode, Minimalist, Custom and final integration batches follow as `2.4.2`–`2.7.2` (`5.1.19`–`5.1.38`), and `2.8` completes Prompt 02 at `5.2.0`. Owner policy amendment GOV-2026-12-07 inserted maintenance assignment `2.4.1A1-M1` at `5.1.9`, which moves `2.4.1A2`–`2.4.1A11` to `5.1.10`–`5.1.19` and `2.4.2`–`2.7.2` to `5.1.20`–`5.1.39`; `2.8` stays at `5.2.0`. Consolidated Prompts 03–31 keep `5.3.0`–`5.31.0`, and Prompt 32 keeps `6.0.0`. The [prompt index](PROMPT_INDEX.md#consolidated-prompt-02-sub-prompts) has the full schedule.

## 01–06 Critical reliability and performance

Establish evidence for safe upgrades, shared inputs, responsive layouts, playback, timekeeping, and performance.

| Phase | Supplied prompt | Phase record | Content IDs |
| --- | --- | --- | ---: |
| 01 | [Critical data preservation, Android signing, recovery and connection repairs](sources/01_critical_data_preservation_android_signing_recovery_and_connection_repairs.txt) | [Record 01](phases/01.md) | 10 |
| 02 | [Shared input components, Android keyboard and numeric editing](sources/02_shared_input_components_android_keyboard_and_numeric_editing.txt) | [Record 02](phases/02.md) | 14 |
| 03 | [Responsive layouts, Chores usability, accessibility and shared UI](sources/03_responsive_layouts_chores_usability_accessibility_and_shared_ui.txt) | [Record 03](phases/03.md) | 29 |
| 04 | [Native music playback, broken artwork and player reliability](sources/04_native_music_playback_broken_artwork_and_player_reliability.txt) | [Record 04](phases/04.md) | 27 |
| 05 | [Native alarms, timers, stopwatch and clock reliability](sources/05_native_alarms_timers_stopwatch_and_clock_reliability.txt) | [Record 05](phases/05.md) | 16 |
| 06 | [Application performance, offline responsiveness and scalability](sources/06_application_performance_offline_responsiveness_and_scalability.txt) | [Record 06](phases/06.md) | 20 |

## 07–12 Core platform architecture

Verify identity migration, authentication, account isolation, settings, offline sync, encryption, and notification routing.

| Phase | Supplied prompt | Phase record | Content IDs |
| --- | --- | --- | ---: |
| 07 | [Master identity, database migration and extensible platform foundations](sources/07_master_identity_database_migration_and_extensible_platform_foundations.txt) | [Record 07](phases/07.md) | 28 |
| 08 | [Master login, registration, Google, passkeys, device trust and recovery](sources/08_master_login_registration_google_passkeys_device_trust_and_recovery.txt) | [Record 08](phases/08.md) | 43 |
| 09 | [Universal settings, workspaces, families, profiles and customization](sources/09_universal_settings_workspaces_families_profiles_and_customization.txt) | [Record 09](phases/09.md) | 42 |
| 10 | [Multi-server connections, offline-first sync and distributed recovery](sources/10_multi_server_connections_offline_first_sync_and_distributed_recovery.txt) | [Record 10](phases/10.md) | 21 |
| 11 | [End-to-end encryption, credential security and privacy boundaries](sources/11_end_to_end_encryption_credential_security_and_privacy_boundaries.txt) | [Record 11](phases/11.md) | 11 |
| 12 | [Advanced Time Suite, notification routing and cross-device clock](sources/12_advanced_time_suite_notification_routing_and_cross_device_clock.txt) | [Record 12](phases/12.md) | 27 |

## 13–20 Existing module expansion

Verify media, native capability, collaboration, and Smart Home workflows with the existing Home Assistant Green.

| Phase | Supplied prompt | Phase record | Content IDs |
| --- | --- | --- | ---: |
| 13 | [Album artwork management, online discovery and synchronized cache](sources/13_album_artwork_management_online_discovery_and_synchronized_cache.txt) | [Record 13](phases/13.md) | 23 |
| 14 | [Music Metadata Studio, fingerprinting, identity and TrueNAS safety](sources/14_music_metadata_studio_fingerprinting_identity_and_truenas_safety.txt) | [Record 14](phases/14.md) | 13 |
| 15 | [Music analytics, playlists, listening history and cross-device playback](sources/15_music_analytics_playlists_listening_history_and_cross_device_playback.txt) | [Record 15](phases/15.md) | 16 |
| 16 | [Permissions, camera, OCR, receipts, documents, location and weather](sources/16_permissions_camera_ocr_receipts_documents_location_and_weather.txt) | [Record 16](phases/16.md) | 21 |
| 17 | [Unique usernames, profiles, contact discovery and friendships](sources/17_unique_usernames_profiles_contact_discovery_and_friendships.txt) | [Record 17](phases/17.md) | 28 |
| 18 | [Universal sharing, real-time collaboration and guest access](sources/18_universal_sharing_real_time_collaboration_and_guest_access.txt) | [Record 18](phases/18.md) | 34 |
| 19 | [Organizations, professional teams and enterprise SSO](sources/19_organizations_professional_teams_and_enterprise_sso.txt) | [Record 19](phases/19.md) | 18 |
| 20 | [Home Assistant, multi-home smart dashboards, AI and automations](sources/20_home_assistant_multi_home_smart_dashboards_ai_and_automations.txt) | [Record 20](phases/20.md) | 28 |

## 21–24 Device integration and connected experiences

Verify widgets, wearable surfaces, messaging, shared focus, and family permissions.

| Phase | Supplied prompt | Phase record | Content IDs |
| --- | --- | --- | ---: |
| 21 | [Android launcher widgets, system shortcuts and desktop quick actions](sources/21_android_launcher_widgets_system_shortcuts_and_desktop_quick_actions.txt) | [Record 21](phases/21.md) | 18 |
| 22 | [Wear OS companion, complications, tiles and watch face integration](sources/22_wear_os_companion_complications_tiles_and_watch_face_integration.txt) | [Record 22](phases/22.md) | 17 |
| 23 | [Encrypted messaging, shared focus sessions and accountability](sources/23_encrypted_messaging_shared_focus_sessions_and_accountability.txt) | [Record 23](phases/23.md) | 18 |
| 24 | [Family location sharing, emergency access and digital continuity](sources/24_family_location_sharing_emergency_access_and_digital_continuity.txt) | [Record 24](phases/24.md) | 17 |

## 25–27 Developer and community ecosystem

Verify scoped APIs, the SDK and marketplace lifecycle, and portable templates.

| Phase | Supplied prompt | Phase record | Content IDs |
| --- | --- | --- | ---: |
| 25 | [Public API, webhooks and event-driven integration platform](sources/25_public_api_webhooks_and_event_driven_integration_platform.txt) | [Record 25](phases/25.md) | 18 |
| 26 | [Developer SDK, extensions and plugin marketplace](sources/26_developer_sdk_extensions_and_plugin_marketplace.txt) | [Record 26](phases/26.md) | 18 |
| 27 | [Community templates and reusable workspace systems](sources/27_community_templates_and_reusable_workspace_systems.txt) | [Record 27](phases/27.md) | 9 |

## 28–30 Analytics, administration, and application release

Reconcile source requirements and verify cross-platform release readiness on the current authorized environment.

| Phase | Supplied prompt | Phase record | Content IDs |
| --- | --- | --- | ---: |
| 28 | [Universal life timeline, custom metrics and personal analytics](sources/28_universal_life_timeline_custom_metrics_and_personal_analytics.txt) | [Record 28](phases/28.md) | 21 |
| 29 | [Server owner control center, administration and diagnostics](sources/29_server_owner_control_center_administration_and_diagnostics.txt) | [Record 29](phases/29.md) | 24 |
| 30 | [Integrated ecosystem audit, commercial release and safe deployment](sources/30_integrated_ecosystem_audit_commercial_release_and_safe_deployment.txt) | [Record 30](phases/30.md) | 46 |

## 31–32 Deferred ATLAS and Home Assistant infrastructure

Obtain separate authorization, verify staging and rollback, and rerun affected acceptance checks.

| Phase | Supplied prompt | Phase record | Content IDs |
| --- | --- | --- | ---: |
| 31 | [ATLAS production hosting, security, scalability and deployment](sources/31_atlas_production_hosting_security_scalability_and_deployment.txt) | [Record 31](phases/31.md) | 9 |
| 32 | [ATLAS Home Assistant OS migration and Green repurposing](sources/32_atlas_home_assistant_os_migration_and_green_repurposing.txt) | [Record 32](phases/32.md) | 14 |

Each phase record includes the mapped content IDs and contextual preambles. Shared contract IDs are tracked in the [master requirements checklist](MASTER_REQUIREMENTS_CHECKLIST.md). Keep status and release evidence in the phase records and the [progress ledger](IMPLEMENTATION_PROGRESS.md).
