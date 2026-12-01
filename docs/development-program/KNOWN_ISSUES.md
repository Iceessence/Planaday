# Known issues and verification gaps

These entries describe the state seen or carried forward at initialization on November 30, 2026. Source and test evidence can coexist with a pending owner-environment check. Reproduce reports before identifying a root cause or marking a fix.

| Area | Evidence and present status | Phase or follow-up |
| --- | --- | --- |
| Android upgrade data and settings loss | Owner report in the supplied Prompt 01. Installed APK lineage, signing certificate, upgrade state and physical-device reproduction are pending. Existing emulator evidence does not establish the reported cause. | 01 |
| LAN/Tailscale connection persistence and Smart Home navigation | Owner reports in Prompt 01. The repo already contains sync/fallback configuration and a Smart Home view with routing. Reproduction on affected settings, endpoints and navigation modes remains open. | 01 |
| Android inputs and layouts | The audit records OEM keyboard, system text scaling and physical phone coverage gaps. Prompt 02 describes IME and numeric input problems. | 02–03 |
| Music | Prior evidence covers local fixture streams, queue restoration, and Media3 on an emulator. Live full-length playback, long-running ticket renewal, custom media controls on hardware, and live catalog scale remain open. Older unscoped preference-based playback records are outside the journal importer. | 04, 13–15 |
| Alarms, timers and notifications | Prior API 36 emulator evidence covers stopwatch notification controls and restart. Physical lock-screen, Doze, volume routing, custom alarm sounds, and reboot qualification remain open. | 05, 12 |
| Build and performance | The current build reports five circular chunk notices, one oversized chunk warning, and a mixed static/dynamic import notice for `musicPlayer.ts`. PDF/scanner-related assets are preloaded in the generated index. Tests emitted React `act()` warnings and a PDF.js Node environment warning. | 06, 30 |
| Receipt reconciliation | The prior audit documents a successful corrected metadata workflow and that real OCR missed the receipt time. Cross-device simultaneous import reconciliation remains open. | 10, 16, 30 |
| Automation safety and recovery | Prior evidence covers a synchronized execution claim. Recovering a failure after the claim and end-to-end authorization for sensitive Home Assistant actions remain open. | 10, 20 |
| Commercial release | Prior evidence identifies incomplete backend purchase/refund verification and a full entitlement matrix, together with an outstanding authorized signed Play workflow and internal-track acceptance. | 08–09, 30 |
| Production backup and restore | Isolated fixture coverage exists. Current live volume identity, combined database and blob backup coverage, and live restore readiness were outside initialization. Retain historical `CONT-001` and `CONT-009` for comparison. | 01, 29–30. Recheck affected results in 31–32 if authorized. |
| Platform and soak evidence | Live browser, emulator and Windows packaging evidence exists in prior audits. Physical Android, iOS Safari/PWA, OEM keyboard, and longer mixed-use soak evidence remains uneven. | Applicable phases and final verification in 30 |

Historical ledgers and newer findings are available in the [legacy issue register](../../PLANADAY_ISSUES.md), [independent verification blockers](../audits/planaday-independent-review-continuation/22_REMAINING_VERIFICATION_BLOCKERS.md), [ecosystem stabilization audit](../audits/planaday-ecosystem-stabilization/README.md), and [5.0.0 music reliability audit](../audits/planaday-final-music-reliability/README.md).
