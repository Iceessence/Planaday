# Runtime reliability and recovery

## Alarms

Clock & Alarms settings and Settings Center use the same maximum ringing duration. Until dismissed is the default. The alarm editor can inherit it or set an explicit duration. The limit applies to one scheduled ring. Optional automatic snooze uses that alarm's duration and adds at most one automatic snooze when the original ring expires. A zero snooze allowance for the alarm prevents this action. Sound previews use their existing controls.

The device captures the scheduled instant, its local occurrence key, and its schedule revision before delivery. The local planner claims delivery in IndexedDB and uses a cancellable elapsed deadline. Android also preserves the claim in its existing alarm ledger and uses the foreground audio service's monotonic clock. Time-zone changes recalculate future wall schedules. Retrying or resuming a view does not restart an active elapsed deadline.

An eligible delivery within five minutes of its scheduled time may still ring. The five-minute window preserves the protected three-minute late-delivery case. After that window, recovery records an overdue occurrence. The planner reviews at most seven recent days after it started observing, and Android reviews the eligible schedules already in its ledger. Current eligibility, the alarm revision, and recorded delivery or skip state determine whether an occurrence is still in scope. The exact cause of a late or absent delivery may be unknown. The app only reports the cause where observed.

Missed occurrences remain visible through the Alarms view and its registered action. Android can show a silent notification that opens the alarm when permissions allow. The notification uses a generic title for lock-screen privacy. One notification per alarm represents the latest notification on this device, while the record keeps up to 64 historical occurrences. A completed one-time alarm is consumed, and a repeating alarm retains its subsequent schedule. The additive record fields include `ringingLimitV1` and `missedOccurrencesV1`. A current server preserves known state when an older client edits other fields. See the [data policy](DATA_INTEGRITY.md) and [database migrations](DATABASE_MIGRATIONS.md).

## Lifecycle and performance verification

Run the protected runtime job together with the native, behavior, visual, workflow, integrity and Docker jobs. Its artifact binds observed suites and deterministic bundle sizes to the accepted source, run and attempt. [Runtime budgets](../../release/verification/runtime-budgets.json) retain the measured foundation and predecessor. Timing comparisons need multiple samples on a comparable host. The deliberate browser ringing check retains the existing Back and Dismiss exercise and adds a distinct 60-second occurrence with an observed expiry and stored result. Browser observations and actual packaged Android and Windows evidence have separate scopes.

## Candidate and release recovery

| Severity | Response |
| --- | --- |
| Data loss, incompatible storage, wrong recipient or unsafe artifact | Block the candidate. If already released, stop further promotion activity, preserve the exact evidence and tell the owner which versions and data paths are affected. |
| Reproducible crash, missed critical alarm, runaway resource use or broken native workflow | Keep the exact failed result. Triage in an isolated profile, exercise the corresponding negative control and rerun mandatory acceptance on a corrected source. |
| Limited environment or incomplete coverage | Record which path was measured, simulated or unavailable. Missing mandatory evidence blocks acceptance. |

Prefer a documented compatible forward recovery or a verified backup on a copy. Rehearse interrupted download, refusal of an invalid manifest or hash, replacement failure, rollback where storage is compatible and an isolated restore before making release claims. Retain historical artifacts and provenance. Use the existing [release procedure](GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure) and [disaster recovery guide](../deployment/DISASTER_RECOVERY.md). The owner controls deployment and emergency action on production installations.
