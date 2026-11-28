# Planaday 4.2.0 audit and implementation

November 28, 2026. Development branch `codex/planaday-audit-refinement`, based on `ca03c387782de8827ce587e611451e4f87e4f5fa`. The recovery ref `codex/planaday-4.2-baseline` preserves that exact revision. It contains the prior 108-file upgrade and the repository’s existing release, architecture and performance work. This change has no migration that rewrites existing records or attachment bytes. All runtime fixtures were synthetic and isolated.

## Issue register

| ID | Severity | Finding and how to see it | Fix and verification |
|---|---|---|---|
| RFX-01 | P1 | In the baseline, opening the archive first for a day with legacy Diary text could create an empty canonical Note. The saved Diary text would stop appearing in Today’s journal. | Transactional get-or-create reads legacy Diary text and preserves its audience. The focused tests include competing initializers and private legacy content. Separate offline devices remain open. |
| RFX-02 | P1 | A pending editor body started before a newer saved body could silently replace it. In the browser, a second durable write was inserted before the stale editor blurred. | Both editors check the body at commit and preserve stale text as a recoverable draft. The browser observed the newer body unchanged and the draft marked for recovery. |
| RFX-03 | P1 | The previous draft inbox queried every draft without filtering original notes by workspace/profile. Daily Note conversion previously used the active creation defaults rather than the source audience. Both are source-level findings. | The inbox derives its rows from visible notes and checks the target again at restore. Conversion preserves source workspace, ownership and sharing. Tests exercise private conversion against an unrelated shared diary. Physical multi-user and remote access policies were outside this check. |
| RFX-04 | P2 | The Today fixture had eight alternatives to the journal and only six rendered. There was no preference for selecting the journal or independent notes. | Three persistent modes, uncapped reachable note list, collapsible editors and date links. Chrome verified eight alternatives, creation, same-record editing, preference reload, and offline creation/reload. |
| RFX-05 | P2 | Projects stored asset IDs privately in their payload. A related Note could not discover this relationship through the typed graph, and a project backlink could open a different project. | Code reads legacy and canonical links, newly writes typed links, derives backlinks and navigates to the exact project. The browser verified linking, both directions, unlinking and retention of the original Note. |
| RFX-06 | P2 | GPU diagnostics treated NVIDIA driver visibility as CUDA availability. An OCR response could label a Paddle run as VLM. The CPU benchmark fallback timed a different operation. | Diagnostics distinguish runtime and execution. OCR reports the selected Paddle engine, CPU enhancement identifies its processor, and the benchmark warms and measures the same matrix product on both paths. CUDA execution and CPU fallback passed with the local service. OCR engine quality and deployment execution remain open. |
| RFX-07 | P2 | Earlier narrow screens and controls were in the 4.0 audit. The new Daily Notes panel initially inherited a 34px small-button shell rule even after adding a touch size. | The new panel applies a more specific phone/touch rule. Chrome measured all panel buttons at 44px or larger at 320px and 390px. |

Affected files and verification scope are listed below. Prior issue IDs and status remain in the [master issue register](../../../PLANADAY_ISSUES.md).

## Build and client verification

- **197 of 197 tests passed in 16 suites**, up from 191 on the checkpoint. Six focused tests cover journal initialization, archive matching, date relocation and referenced copies, legacy and canonical backlinks, and profile preservation. The unchanged suite includes 117 precision cases as well as sync, SQLite, backup, PDF and scanner fixtures. One existing jsdom scenario emits React `act(...)` warnings and still passes. [Full test log](evidence/vitest.txt)
- Both TypeScript checks and the production Vite bundle passed. Vite warns about the existing PDF engine exceeding 500 kB minified. The PDF route remains lazy and that warning remains open. Both Compose files resolved together with `docker compose config --quiet`. The local Docker Desktop engine pipe was unavailable for a container run. [Build](evidence/production-build.txt)
- Chromium 158 checked 56 reachable workspaces at desktop, 320 px, 390 px and 844 × 390 landscape. The 224 route observations captured no page exceptions and no positive main-stage overflow at 320 px for the sparse fixtures. Opening and resizing a workspace establishes layout reachability. Dense nested content and feature lifecycles have separate coverage needs. [Browser results](evidence/browser-results.json)
- Firefox 153 and WebKit 26.5 each opened Today, saved a note and recovered its body after reload at desktop and 393 px. This independently rechecked startup in the Firefox engine that stalled in the previous audit. WebKit ran on Windows. [Four cross-engine cases](evidence/browser-engines.json)
- The isolated Chromium PWA test waited for service-worker control, disabled the network, then reloaded, created and edited a daily note, reloaded again and found the note. It used a warmed offline cache. [Offline case](evidence/browser-results.json)
- Daily Notes rendered at 1440 × 900, 390 × 844 and 320 × 700 with zero measured panel overflow. The selected Notes/Projects workflow had no page exception. [Desktop](evidence/today-final-desktop.png) · [390 px phone](evidence/today-final-phone.png) · [320 px phone](evidence/today-final-narrow.png) · [Baseline desktop](evidence/today-baseline-desktop.png)

## Design and accessibility

Daily Notes uses the active Planaday theme, existing paper and surface colors, shared button and field components, and local save announcements. The heading, archive action and preference form a separate section. The journal and linked notes are visually distinct, and the notes list mounts only the expanded inline editor. Native select and button elements expose programmatic labels, expanded state and keyboard interaction. The small-screen toolbar wraps and the title breaks across lines. Fixed navigation and Quick Capture remain available, so a card partly below the fold may require scrolling.

The 320 and 390 px screenshots and computed dimensions were independently inspected. Contrast across all user themes, full keyboard paths, voice access, screen-reader testing and accessibility across the remaining workspaces are still open.

## Before and after performance

Windows build 26100, 64-bit, Intel Core i9-14900K, Chrome 158.0.8127.88, local static preview on loopback. Each build used ten fresh headless browser contexts. Startup measures `goto` through visible Today controls. Cached navigation measures Tasks → Today after warming both routes with the same seeded settings and nine notes. Medians use the middle pair and p95 uses nearest rank with ten samples. The samples do not isolate OS cache, storage health, CPU or startup overhead on other hardware.

| Measurement | Checkpoint median / p95 | Refined median / p95 |
|---|---:|---:|
| Fresh browser context → Today | 210.94 / 222.70 ms | 208.45 / 212.95 ms |
| Cached Tasks → Today | 21.93 / 29.55 ms | 22.74 / 26.89 ms |

The sampled timings are close across revisions. The difference does not establish a general speedup. See prior independently scoped perf concerns and developer benchmark history in [performance audit](../../../PLANADAY_PERFORMANCE_AUDIT.md), and the current [raw measurements](evidence/browser-results.json). This branch has no new memory/CPU profiling or long-duration benchmark.

To replay, build the checkpoint and current sources into separate output directories. In a disposable source tree, copy the baseline artifact into `node_modules/.planaday-refinement-baseline-dist` and the current artifact into `node_modules/.planaday-refinement-final-dist`. From the root, pass the path to the installed Playwright `index.mjs` and an output directory to `node docs/audits/planaday-4.2-refinement/evidence/browser-check.mjs`. The script uses stock Chrome and randomized loopback listeners. Keep physical client and live Docker release qualification separate.

## GPU execution

The loopback GPU service completed its authenticated benchmark on the local **RTX 5080** with PyTorch 2.7.1 and CUDA 12.8. The seven warmed 1,024 × 1,024 FP32 matrix products measured **2.042 ms CPU vs 0.157 ms CUDA** median, excluding transfers. An independent CUDA-event check produced a matching matrix result on `cuda:0`. This is a matrix-kernel demonstration. OCR, perspective correction, image enhancement and normal UI are distinct workloads.

The no-runtime run still saw the adapter via the NVIDIA driver, reported CUDA unavailable, measured **3.213 ms** on NumPy CPU and returned a null GPU measurement. A synthetic image came back with the expected dimensions and a CPU label in both configurations. Production RTX 5050, Docker NVIDIA passthrough and accelerated OCR remain open. [CUDA result](evidence/gpu-cuda-local.json) · [CPU fallback](evidence/gpu-cpu-fallback.json) · [PyTorch timing semantics](https://docs.pytorch.org/docs/stable/notes/cuda.html)

## Modified files

| Area | Files |
|---|---|
| Local editor and visibility | `src/components/Common/SafeTextEditor.tsx`, `src/components/Common/viewSafety.ts`, `src/core/recordVisibility.ts` |
| Note architecture and settings | `src/core/dailyNotes.ts`, `src/core/db.ts`, `src/core/types.ts`, `src/components/Settings/SettingsView.tsx` |
| Today and shared Notes | `src/modules/plan/TodaySpread.tsx`, `src/modules/mind/NotesView.tsx`, `src/styles/modules.css` |
| Projects and navigation | `src/core/relationships.ts`, `src/core/AppContext.tsx`, `src/modules/creative/ProjectsView.tsx` |
| GPU service | `gpu-service/app.py`, `gpu-service/Dockerfile`, `docker-compose.gpu.yml` |
| Tests and reports | `tests/daily-notes-relationships.test.ts`, `CHANGELOG.md`, this audit directory and its evidence |

## Work that remains

1. Verify exact deployment identity and isolated two-store recovery. Then run multi-device conflict/sync across browser, native Android and Electron using the same fixture. Verify iOS Safari and physical keyboards.
2. Continue the canonical relationships program with tasks and calendar, then use previewed, atomic planned-to-actual workflows for inventory, meals, finance and laboratory. Preserve workspace ownership and revision history.
3. Advance Notes editor/table, templates and cross-notebook depth, date/ordering controls and attachment resilience. Profile 50K–100K notes, 100K records and media-heavy multi-hour sessions.
4. Finish populated functional checks for each workspace and do assistive and touch-specific checks. Verify all exports in independent readers and qualify scanner and OCR on the target device.
5. Confirm real GPU workload coverage and the release gates on a Docker host before an owner-authorized cutover. [Staging and rollback](STAGING_AND_ROLLBACK.md)

[Feature and integration matrix](FEATURE_AND_INTEGRATION_MATRIX.md) · [Chromium replay](evidence/browser-check.mjs) · [Firefox and WebKit replay](evidence/engines-check.mjs) · [GPU replay](evidence/gpu-check.py)
