# Performance baseline

## Prompt 2.4.1A11 measurements

| Measure | 5.1.20 (CI runtime gate) | Change from 5.1.19 | Headroom |
| --- | ---: | ---: | ---: |
| JavaScript | 5,943,062 bytes | +8,569 | 12,263 |
| CSS | 150,186 bytes | none | 2,417 |
| Eager entry | 3,488,604 bytes | +3,213 | 555,096 |

The local measurement quoted in the release notes and channel facts reads 11 bytes more JavaScript and eager entry, the same constant offset as for 5.1.19. The shared registries are build-time only, so the labels wording correction left the bundle byte-identical. Code splitting is assigned to Prompt 06.

The signed APK grew from 6,442,858 to 6,445,440 bytes. The Windows portable grew from 113,159,737 to 113,162,900 bytes. On both exact packages the Help Center opened in 367 ms or less and searched in under 6 ms. No startup benchmark was repeated, so the startup figures below remain those of 5.1.19.

CI timings:

- Native [49400347823](https://github.com/Iceessence/Planaday/actions/runs/49400347823): 688 s wall and 79 runner-minutes across 16 jobs (5.1.19: 662 s and 77).
- Docker [49400347827](https://github.com/Iceessence/Planaday/actions/runs/49400347827): 331 s wall and 33 runner-minutes across 12 jobs.
- Publication [49404497799](https://github.com/Iceessence/Planaday/actions/runs/49404497799): 153 s.

## Prompt 2.4.1A10 measurements

Seven startup samples per set on the Phone presentation using web assets from the exact signed APKs of 5.1.18 (build 5320) and 5.1.19 (build 5328), on the established 16-record fixture and its 4,687-record scaled form, measured back to back on the same host. The 4,687-record pair was repeated three times. All times in milliseconds. The host also ran isolated emulators. These figures describe the measured samples, with no claim of a statistically significant difference.

| Release | Records | Median usable | Median navigation | Typing p95 | Long text p95 | Heap MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 5.1.18 | 16 | 108 | 14.3 | 7.8 | 12 | 13.1 |
| 5.1.19 | 16 | 104.7 | 15.2 | 8 | 11.9 | 13.1 |
| 5.1.18 | 4,687 | 181.3, 211.4, 196.2 | 54.8, 73.2, 61.8 | 11.9–12.1 | 15.9–16.2 | 21–21.1 |
| 5.1.19 | 4,687 | 197.5, 193, 196.9 | 51.3, 63.6, 64.3 | 12–12.1 | 14.4–16 | 20.8–21 |

The exact runtime gate measured 5,934,493 bytes JavaScript, 150,186 CSS and 3,485,391 eager entry. Relative to 5.1.18 that is +11,112, +127 and +1,927 bytes, leaving 20,832 bytes of JavaScript headroom under the unchanged budget. The 138 Help articles ship as a separate 144,736-byte verified data file loaded only when the Help Center opens. The bundled web assets grew from 65 files and 8,133,126 bytes to 66 files and 8,289,191 bytes. The signed APK grew from 6,391,066 to 6,442,858 bytes and the Windows portable from 113,123,409 to 113,159,737 bytes. On both exact packages the Help Center opened in 364 ms or less and searched in 5 ms or less. CI timings for 49222437824 and 49222437826 were 662 and 299 seconds wall time, 77 and 34 runner minutes. All original budgets remain in force.

Footprint obligations for later assignments: each assignment states its JavaScript, CSS and eager-entry change and the remaining headroom. Growth is absorbed through modular boundaries, lazy loading and route splitting, shared components, on-demand loading, static content kept out of executable code, efficient search indexes, virtualization of long lists and removal of duplicate libraries. Startup-critical and total code, installed package size, memory, interaction latency, storage and cache use are measured against the previous release. Protected measurement definitions and thresholds change only with separately reviewed owner authorization.

## Prompt 2.4.1A9 measurements

Seven startup samples per set using build 5320 web assets from the exact signed APK, on the established 16-record fixture and its 4,687-record scaled form. All times in milliseconds. The host also ran isolated emulators and a portable test instance. These figures describe the measured samples, with no claim of a statistically significant difference.

| Presentation | Records | Median usable | Median navigation | Typing p95 | Long text p95 | Heap MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Phone | 16 | 111 | 14.1 | 11.6 | 12 | 12.9 |
| Advanced | 16 | 124.3 | 22.6 | 11.4 | 12.4 | 14.1 |
| Computer | 16 | 137.6 | 21.6 | 11.9 | 12 | 14.8 |
| Phone | 4,687 | 188.7 | 63.9 | 12 | 15.8 | 21 |
| Advanced | 4,687 | 171.3 | 75.1 | 12.1 | 16 | 21.9 |
| Computer | 4,687 | 193.9 | 76.7 | 13 | 16 | 22.6 |

The exact runtime gate measured 5,923,381 bytes JavaScript, 150,059 CSS and 3,483,464 eager entry. Relative to 5.1.17 that is +34,828, 0 and +824 bytes; the Help library is a separate chunk with no startup import. On both exact packages Help imported in 13 ms or less and searched in 5 ms or less. CI timings for 49153756203 and 49155071390 were 680 and 326 seconds wall time, 75 and 33 runner minutes. All original budgets remain in force.

## Prompt 2.4.1A8-F1 measurements

Seven startup samples per set using build 5314 web assets. All times in milliseconds. The harness treats an explicit scale of zero as scaled, so the two large runs are both reported and the separate small run omitted the scale argument. The machine also ran verification activities. These figures describe the measured samples, with no claim of a statistically significant improvement.

| Presentation | Records | Median usable | Median navigation | Typing p95 | Long text p95 | Heap MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Phone | 16 | 110.3 | 15.8 | 11.8 | 14.5 | 13.1 |
| Advanced | 16 | 120.9 | 24.9 | 7.9 | 12.6 | 14.2 |
| Computer | 16 | 142.4 | 27.4 | 7.8 | 12.9 | 14.9 |
| Phone | 4,687 | 190.5 / 193.8 | 59.6 / 75.3 | 11.9 / 11.9 | 15.2 / 17.9 | 21 / 21.1 |
| Advanced | 4,687 | 182.1 / 206 | 79.4 / 94 | 13.2 / 12 | 15.9 / 16 | 21.9 / 22 |
| Computer | 4,687 | 185.2 / 204.5 | 91.2 / 87.6 | 12 / 12.8 | 16 / 15.9 | 22.6 / 22.7 |

The exact runtime gate measured 5,888,553 bytes JavaScript, 150,059 CSS and 3,482,640 eager entry. Relative to 5.1.16 that is +13,584, +456 and −496,084 bytes respectively. CI timings for 49036885620 and 49036885750 were 680 and 368 seconds wall time, 75 and 33 runner minutes. Windows restore retained its five-second limit. All original budgets remain in force.

## Prompt 2.4.1A8 runtime comparison

December 11, 2026. The comparison used archived and candidate signed APK web assets on the same Windows host. The predecessor retest reused the 16-record fixture and ran two interleaved blocks of seven cold starts per release. Phone medians for 5.1.14 were 103.2 and 93.5 ms and for 5.1.15 were 96.1 and 101.1 ms. Typing p95 was 8.0 and 8.7 ms on 5.1.14 and 7.9 and 8.0 ms on 5.1.15. The 5.1.7 foundation measured 93.7 ms and 8.0 ms. Some samples approached 393 ms. The direction changed across runs, so the earlier A7 timing differences did not reproduce consistently under these conditions.

The exact 5.1.16 APK (build 5305) supplied the assets for seven startup samples per presentation and fixture size. Startup is the median time to first usable screen. Navigation is median route time, typing is p95, and heap is browser JavaScript memory from the benchmark.

| Presentation | Records | Startup | Navigation | Typing | Heap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phone | 16 | 90.7 ms | 12.2 ms | 8.0 ms | 13.5 MB |
| Advanced | 16 | 97.1 ms | 19.5 ms | 11.5 ms | 14.6 MB |
| Computer | 16 | 108.0 ms | 19.7 ms | 7.9 ms | 15.4 MB |
| Phone | 4,687 | 163.4 ms | 44.4 ms | 11.9 ms | 21.5 MB |
| Advanced | 4,687 | 178.1 ms | 58.1 ms | 12.2 ms | 22.5 MB |
| Computer | 4,687 | 157.1 ms | 63.6 ms | 11.9 ms | 22.9 MB |

The [exact runtime job](https://github.com/Iceessence/Planaday/actions/runs/48859643447) measured 5,874,969 B JavaScript, 149,603 B CSS and 3,978,724 B for the eager entry. JavaScript grew by 19,644 B and the eager entry by 15,024 B compared with 5.1.15. The committed [runtime limits](../../release/verification/runtime-budgets.json) passed. The browser results do not measure native cold boot, acoustic output, physical suspend or owner workloads. The [exact Docker candidate](https://github.com/Iceessence/Planaday/actions/runs/48859643500) completed in 348 seconds with 3,824 passing checks from 47 baselines. The permanent CI budget reports remain bound to the candidate and run attempt.

## Prompt 2.4.1A7 comparison with 5.1.14 and 5.1.7

December 11, 2026. The same Windows 11 x64 host ran the exact web bytes from signed Android builds 5242, 5294 and 5299 in isolated headless Chrome profiles. The 16-record fixture ran five cold loads per version and presentation, for 45 samples. Navigation, 50-character typing and browser heap were measured on the same fixture.

| Measurement | 5.1.7 | 5.1.14 | 5.1.15 |
| --- | ---: | ---: | ---: |
| Phone first usable screen, median | 115.2 ms | 121.5 ms | 129.2 ms |
| Advanced first usable screen, median | 119.1 ms | 155.7 ms | 135.6 ms |
| Computer first usable screen, median | 131.0 ms | 158.1 ms | 153.1 ms |
| Phone Tasks navigation | 16.2 ms | 18.1 ms | 15.4 ms |
| Advanced Tasks navigation | 45.4 ms | 33.9 ms | 23.7 ms |
| Computer Tasks navigation | 23.4 ms | 36.1 ms | 25.1 ms |
| Phone typing, 95th percentile | 8.0 ms | 7.8 ms | 11.6 ms |
| Advanced typing, 95th percentile | 11.8 ms | 7.9 ms | 8.0 ms |
| Computer typing, 95th percentile | 11.6 ms | 11.8 ms | 11.6 ms |
| Browser heap, Phone / Advanced / Computer | 13.4 / 14.6 / 15.1 MB | 13.7 / 14.5 / 15.6 MB | 13.6 / 14.8 / 15.5 MB |
| Shipped JavaScript | 5,649,500 B | 5,853,660 B | 5,855,325 B |
| CSS | 143,855 B | 149,603 B | 149,603 B |
| Entry and eagerly loaded files | 3,825,803 B | 3,962,035 B | 3,963,700 B |

JavaScript grew by 1,665 B from 5.1.14 and the number of additional chunks stayed at 43. The 5.1.15 Phone cold-start median and typing latency increased on this host. Advanced and Computer cold-start medians and all three Tasks navigation measurements were lower than 5.1.14. The median SQLite open and close time over 30 operations per version on the fixed 2,000-record and acknowledgement fixture was 2.949, 2.877 and 2.908 ms respectively. These measurements describe the local fixtures and host. [Compatibility evidence](DATABASE_MIGRATIONS.md#prompt-241a7-compatibility-5115)

The 5.1.15 synthetic scale run measured a 28.86 ms year aggregation and a 25.46 ms monthly summary over 10,000 records. The two mixed-version loopback task round trips measured 114.15 ms for a 5.1.14 client and 5.1.15 server and 124.27 ms for the reverse pairing. Each pairing was exercised once and includes local save, delivery and acknowledgement. [Mixed-version verification](TESTING_AND_VERIFICATION.md#prompt-241a7-verification)

| Exact CI run | Wall time | Runner time |
| --- | ---: | ---: |
| [Native candidate](https://github.com/Iceessence/Planaday/actions/runs/48729185786) | 644 s | 71 min |
| [Docker candidate](https://github.com/Iceessence/Planaday/actions/runs/48729185893) | 303 s | 33 min |
| [Docker publication](https://github.com/Iceessence/Planaday/actions/runs/48730847423) | 79 s | 4 min |
| [Promotion dry run](https://github.com/Iceessence/Planaday/actions/runs/48795240286) | 71 s | 2 min |
| [Promotion](https://github.com/Iceessence/Planaday/actions/runs/48795519239) | 136 s | 2 min |
| [Post-release native](https://github.com/Iceessence/Planaday/actions/runs/48797043625) | 633 s | 75 min |
| [Post-release Docker](https://github.com/Iceessence/Planaday/actions/runs/48797043579) | 309 s | 32 min |

The new integrity job took 36 s on the exact native run and 28 s on the post-release run. The last interaction shard determined the post-release native wall time. Docker publication reused the accepted archive. The added 5.1.15 baseline scenario ran in 9.542 s in post-release Docker CI.

## Prompt 2.4.1A6 comparison with 5.1.13 and 5.1.7

December 10, 2026. This comparison used the web bytes extracted from signed Android builds 5242, 5286 and 5294, a 16-record fixture, Windows 11 x64 and isolated headless Chrome profiles. It ran five cold loads per build and presentation, for 45 samples. A separate Phone run measured navigation and typing on the same fixture.

| Measurement | 5.1.7 | 5.1.13 | 5.1.14 |
| --- | ---: | ---: | ---: |
| Phone first usable screen, median | 105.6 ms | 119.5 ms | 117.0 ms |
| Advanced first usable screen, median | 125.3 ms | 133.9 ms | 123.0 ms |
| Computer first usable screen, median | 143.3 ms | 163.2 ms | 146.4 ms |
| Phone Tasks navigation | 17.2 ms | 20.2 ms | 17.4 ms |
| Phone typing, 95th percentile | 11.6 ms | 8.4 ms | 11.8 ms |
| Shipped JavaScript | 5,649,500 B | 5,848,775 B | 5,853,660 B |
| CSS | 143,855 B | 149,603 B | 149,603 B |
| Entry and eagerly loaded files | 3,825,803 B | 3,957,835 B | 3,962,035 B |

The longest 5.1.14 cold sample was 193.4 ms. JavaScript grew by 4,885 B from the immediate predecessor. Both releases have 43 additional chunks beyond the entry. The samples describe this test host. The production bundle check found the design and quality test markers absent.

| Exact CI run | Wall time | Runner time |
| --- | ---: | ---: |
| [Native candidate](https://github.com/Iceessence/Planaday/actions/runs/48681935055) | 670 s | 72 min |
| [Docker candidate](https://github.com/Iceessence/Planaday/actions/runs/48681934954) | 287 s | 32 min |
| [Docker publication](https://github.com/Iceessence/Planaday/actions/runs/48683817364) | 72 s | 4 min |
| [Promotion dry run](https://github.com/Iceessence/Planaday/actions/runs/48684349969) | 87 s | 2 min |
| [Promotion](https://github.com/Iceessence/Planaday/actions/runs/48684590385) | 125 s | 2 min |
| [Post-release native](https://github.com/Iceessence/Planaday/actions/runs/48685326749) | 639 s | 69 min |
| [Post-release Docker](https://github.com/Iceessence/Planaday/actions/runs/48685326751) | 279 s | 32 min |

The new workflow job ran for 162 s in parallel. The last interaction shard determined the native wall time. Docker publication reused the accepted archive. The 5.1.13 historical scenario measured 12.23 s on this candidate and supplies the initial weight for 5.1.14. The post-release run measured the 5.1.14 scenario at 12.373 s.

## Prompt 2.4.1A5 comparison with 5.1.12 and 5.1.7 (5.1.13)

The December 10, 2026 follow-up measured the build with the narrow Digital Planner correction in headless Chrome on Windows 11 x64. It uses the established 16-record fixture, isolated profiles and loopback HTTP. All 72 startup blocks completed, with 24 interleaved blocks per presentation, eight per build, and five cold starts per block. The final viewport check changed 25 bytes in the lazy planner module. The entry stayed the same size and its changed asset names refer to the rebuilt files. The original full benchmark of `6eda1c7` also completed and remains evidence for the earlier build.

The recovered original medians for 5.1.7, 5.1.12 and the earlier 5.1.13 build were 105.45, 106.05 and 105.90 ms in Phone, 111.90, 117.65 and 113.05 ms in Advanced, and 121.75, 125.65 and 123.65 ms in Computer. Its JavaScript, CSS and HTML matched the rebuild of that source. The table below records the startup-only rerun after the narrow planner fix.

| First usable screen, median of 40 cold loads per build | 5.1.7 | 5.1.12 | 5.1.13 | Mann–Whitney p versus 5.1.12 / 5.1.7 | p with first sample of each block omitted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phone | 91.6 ms | 92.3 ms | 99.3 ms | 0.513 / 0.160 | 0.167 / 0.029 |
| Advanced | 105.7 ms | 104.3 ms | 107.4 ms | 0.832 / 0.729 | 0.867 / 0.428 |
| Computer | 110.4 ms | 121.4 ms | 116.2 ms | 0.662 / 0.027 | 0.372 / 0.006 |

No comparison against 5.1.12 detected a start-up difference at the 0.05 level. Computer measured about 5.8 ms slower than 5.1.7. The Phone comparison against 5.1.7 reached that level only after omitting the first load of each block. The pooled tests are descriptive, because five loads share each block. The longest observed 5.1.13 start-up was 409.0 ms, within the existing 1,000 ms budget in this environment. Physical-device performance and statistical equivalence remain unverified.

| Production assets | 5.1.7 | 5.1.12 | 5.1.13 | Change from 5.1.12 |
| --- | ---: | ---: | ---: | ---: |
| Shipped JavaScript | 5,649,511 B | 5,846,399 B | 5,848,786 B | +2,387 B (0.041%) |
| CSS | 143,855 B | 148,757 B | 149,603 B | +846 B |
| Entry and eagerly loaded files | 3,825,814 B | 3,955,706 B | 3,957,846 B | +2,140 B |

The production bundle check evaluated all 44 JavaScript chunks, including the entry, and found the design contract and rule sentinels absent. The benchmark tool counts 43 additional chunks for both 5.1.12 and 5.1.13.

### CI and release timings (5.1.13)

Measured with `npm run ci:timings` against the recorded workflow IDs. The native candidate includes three additional design shards. The Docker workflow reused the immutable verified candidate at publication.

| Run | Wall time | Runner time |
| --- | ---: | ---: |
| [Exact native candidate 48567527388](https://github.com/Iceessence/Planaday/actions/runs/48567527388) | 663 s | 70 min |
| [Exact Docker candidate 48567527475](https://github.com/Iceessence/Planaday/actions/runs/48567527475) | 307 s | 34 min |
| [Native engineering acceptance 48570015903](https://github.com/Iceessence/Planaday/actions/runs/48570015903) | 636 s | 67 min |
| [Docker engineering acceptance 48570016083](https://github.com/Iceessence/Planaday/actions/runs/48570016083) | 288 s | 32 min |
| [Docker publication 48570077084](https://github.com/Iceessence/Planaday/actions/runs/48570077084) | 80 s | 4 min |
| [Promotion dry run 48623131105](https://github.com/Iceessence/Planaday/actions/runs/48623131105) | 72 s | 2 min |
| [Promotion 48623454767](https://github.com/Iceessence/Planaday/actions/runs/48623454767) | 82 s | 2 min |
| [First post-release Docker 48624880173](https://github.com/Iceessence/Planaday/actions/runs/48624880173) | 301 s | 32 min |
| [Corrected post-release Native 48626612163](https://github.com/Iceessence/Planaday/actions/runs/48626612163) | 638 s | 70 min |
| [Corrected post-release Docker 48626612279](https://github.com/Iceessence/Planaday/actions/runs/48626612279) | 284 s | 33 min |

The predecessor upgrade scenario took 12.42 s on the exact Docker candidate. The 5.1.13 baseline uses that measurement as its initial scheduling weight. The first two runs including the 5.1.13 image measured its own scenario at 12.51 and 12.00 s.

## Prompt 2.4.1A4 comparison with 5.1.11 and 5.1.7 (5.1.12)

Measured December 9, 2026, 10:13–10:35 (Phone) and 12:38–13:21 (Advanced and Computer) Pacific, on Windows 11 x64. These are host-side measurements in isolated headless Chrome profiles over loopback HTTP, not physical Android or Windows hardware.

- **Builds:**
  - the published 5.1.7 source, built with the same toolchain for the 5.1.10 record;
  - the 5.1.11 production build used for the 5.1.11 record;
  - the 5.1.12 production build of the release source `cdb2cc9` (`npm run verify:bundle` passed, 44 chunks).
- **Data:** the synthetic fixture used since 5.1.8 (16 records).
- **Tool:** [`scripts/bench-presentation.mjs`](../../scripts/bench-presentation.mjs), 5 cold loads per block. From 5.1.12 it also times the first opening of Find a feature in Layout Explorer and one search in it.
- **Design:** one run of 24 interleaved blocks per layout, in three rotated orders, so every build takes every position. That gives eight blocks and 40 start-up samples per build and layout. Nothing else ran on the host.
- **Statistics:** start-up figures pool every cold load, with a two-sided Mann-Whitney test; every other figure is the median of the eight block values per build.
- **What changed at run time:**
  - Stored layouts are read through the preserving layout document, and a layout change keeps one copy of the earlier document in the device-only layout history.
  - Layout Explorer has a Find a feature tab, loaded on first use with the generated feature digest in its own chunk; Settings has Layout history & recovery.
  - Merged completion notifications with one Undo, reminder timing fixes and notification placement (D-A4-003 to D-A4-006).
  - The Windows connection query, which runs only in the Windows app and is not part of these browser measurements.
  - The behavioral contracts, mutation hooks and generated documents remain build-time files; `npm run verify:bundle` finds none of them in the production bundle.

### Start-up against 5.1.11 and 5.1.7

| First usable screen | 5.1.7 | 5.1.11 | 5.1.12 | `p` against 5.1.11 / 5.1.7, pooled | first load of each block dropped |
| --- | ---: | ---: | ---: | --- | --- |
| Phone, pooled median (`n = 40`) | 85.8 ms | 92.1 ms | 82.6 ms | 0.023 / 0.64 | 0.0022 / 0.56 |
| Advanced, pooled median | 95.9 ms | 93.6 ms | 98.8 ms | 0.32 / 0.68 | 0.23 / 0.94 |
| Computer, pooled median | 105.1 ms | 107.0 ms | 109.3 ms | 0.30 / 0.19 | 0.20 / 0.059 |

- **No start-up difference from 5.1.7 was measured in any layout, and none from 5.1.11 in Advanced or Computer.** A `p` value above 0.05 is not evidence that the builds are equal.
- **Phone:** 5.1.12 measured 9.5 ms lower than 5.1.11 (`p` 0.023, 0.0022 with the first load dropped). That is not claimed as an improvement. In the same run 5.1.11 measured 6.3 ms higher than 5.1.7 (`p` 0.11 / 0.060), while the 5.1.11 record measured 5.1.11 within 1.2 ms of 5.1.7 in Phone, and 5.1.12 does not differ from 5.1.7. The 5.1.11 Phone blocks were the slow ones in this run.
- **Computer** starts 4–8 ms later than 5.1.7 (`p` 0.19 pooled, 0.059 with the first load dropped). 5.1.11 showed the same direction in this run (1.9–3.7 ms, `p` 0.65 / 0.41). This is the gap that releases since 5.1.8 have shown against 5.1.7 in one layout or another ([Prompt 2.4.1A3](#start-up-against-5110-519-and-517)).
- No established budget is exceeded. Offline start-up under 1,000 ms is met; Prompt 06 owns regression budgets.

### Other measures (median of eight block values, 5.1.11 → 5.1.12)

| Measure | Phone | Advanced | Computer |
| --- | --- | --- | --- |
| DOMContentLoaded (ms) | 49.9 → 47.0 | 44.1 → 46.1 | 44.8 → 48.5 |
| Module navigation median (ms) | 12.3 → 11.8 | 17.7 → 17.2 | 19.0 → 18.3 |
| Typing p95, 50 keystrokes (ms) | 8.1 → 8.0 | 8.1 → 8.1 | 8.0 → 8.0 |
| Typing p95 at the end of 60,000 characters (ms) | 12.0 → 11.9 | 11.7 → 12.0 | 11.8 → 11.4 |
| Scrolling frame p95 (ms) | 4.3 → 4.5 | 4.6 → 4.7 | 4.5 → 4.8 |
| Settings Center open (ms) | 10.8 → 10.4 | 14.9 → 15.5 | 18.4 → 18.5 |
| Settings search, one query (ms) | 6.6 → 6.8 | 6.6 → 7.3 | 7.3 → 6.2 |
| Layout Explorer first open (ms) | 14.0 → 16.0 | 19.7 → 18.5 | 19.3 → 20.1 |
| Find a feature first open / one search (ms, new) | 315.9 / 8.4 | 315.9 / 8.4 | 315.0 / 8.4 |
| App-wide layout switch forward / back (ms) | 25.7 → 26.2 / 20.8 → 20.8 | 83.0 → 36.4 / 28.1 → 28.6 | 32.2 → 29.1 / 29.2 → 29.1 |
| Module layout change (ms) | 16.7 → 16.6 | 16.7 → 16.6 | 16.7 → 16.6 |
| JS heap after navigation (MB) | 13.5 → 13.5 | 14.5 → 14.6 | 15.1 → 15.4 |
| DOM nodes / event listeners | 1,190 / 362 → 1,205 / 366 | 1,786 / 378 → 1,796 / 382 | 2,024 / 401 → 2,034 / 405 |
| Idle main-thread task time per 10 s (ms) | 5.3 → 3.8 | 6.4 → 6.4 | 0.5 → 0.5 |
| IndexedDB writes: start-up / navigation / idle / typing | 1 / 2 / 0 / 0 → same | 1 / 2 / 0 / 0 → same | 1 / 18 / 0 / 0 → same |
| IndexedDB writes, layout switch and back | 3 → 6 | 3 → 6 | 2 → 4 |

- **IndexedDB writes for a layout switch and back doubled, by design:** each change also writes one copy of the earlier layout to the device-only layout history (the `layout-history` settings row), which Layout history & recovery restores from. Start-up, navigation, idle and typing write nothing new.
- **Find a feature** takes 311–319 ms to first open in every block and layout, then 8.4 ms per search. The data chunk is 51,540 B over loopback; the steady figure is consistent with React's 300 ms delay before it reveals lazily loaded content (`FALLBACK_THROTTLE_MS` in React 19.3.1), so most of it is that delay. Loading the chunk before the tab is chosen would avoid it; this is listed for the next comparison, not as a defect.
- **DOM nodes** rose by 10–15 and **listeners** by 4 in every layout; heap stayed within 0.3 MB. They were not attributed element by element.
- The per-block values overlap for every other measure. **Advanced layout switch forward** takes one of two levels per block (5.1.11 35.3–139.7 ms, 5.1.7 28.2–104.3 ms); every 5.1.12 block measured the lower level (29.2–41.7 ms). That is not claimed as an improvement.
- **Layout switch back** in Advanced and Computer is about 4 ms above 5.1.7 in 5.1.12 and in 5.1.11 alike (5.1.7 24.7 / 24.9, 5.1.11 28.1 / 29.2, 5.1.12 28.6 / 29.1 ms); 5.1.12 did not change it.
- **The open observations from earlier records did not recur:** Settings Center open is within 0.7 ms of 5.1.11 in every layout, Computer Chores navigation is 21.9 ms (5.1.11 23.9, 5.1.7 20.5) and Phone Settings search 6.8 ms (5.1.11 6.6, 5.1.7 7.7).

### Bundle (`5.1.11` → `5.1.12`)

- **JavaScript:** all shipped JavaScript grew by 101,008 B (`+1.76 %`, 5,745,391 → 5,846,399 B).
  - The start-up files account for 36,816 B of it (3,918,890 → 3,955,706 B, `+0.94 %`): the preserving layout document, reconciliation and placement contracts, the Windows connection handling and the notification changes, mostly in the shared studio chunk (+33,129 B) and the app core (+3,100 B).
  - The rest loads on demand: the feature digest (51,540 B, new) and the Find a feature screen (2,956 B, new) when Find a feature first opens, and the Settings Center (+9,234 B, Layout history & recovery) and Layout Explorer (+818 B) chunks.
- **CSS:** +222 B (148,535 → 148,757 B).
- **Since 5.1.7** the start-up files grew by 129,892 B.

### Not measured

- Large-data runs (about 4,687 records), core calculations (`scripts/bench-core.ts`) and the 5.1.8 code paths (`scripts/bench-a1.ts`) were not repeated. The six scale-budget test files (39 tests) passed alone locally and in CI.
- The Windows connection query was timed in the packaged acceptance only (1.3 s for the PowerShell answer, outside start-up).
- Physical Android and Windows hardware is pending with the owner's physical-device testing.

### Prompt 2.4.1A4 CI timings (`5.1.12`, 43 baselines / 8 shards, `npm run ci:timings`)

- **Native CI run (`48363599135` on `cdb2cc9`):** **625 s wall**, `57 min` runner, `10` jobs, queue at most 2 s.
  - Jobs: `preflight` 12 s, `capability-gate` 29 s, `windows-helper-tests` 101 s, signed `android-apk` (`5276`) 178 s, `windows-tests` 255 s, `desktop-windows` 355 s, `linux-tests` 368 s, and `interaction-audit` shards 572, 604 and 624 s.
  - The interaction audit is still the longest path, about 90–115 s longer per shard than in 5.1.11: the notification ledger after every step and the `@notifications` stage in seven configurations (D-A4-001). `linux-tests` is 74 s longer: the suite has 122 more tests (163 s) and kills 73 controlled mutants instead of 43 (191 s).
  - These are single runs on shared runners. No timeout, budget or check was changed; each audit shard stays far below its 30-minute limit.
- **Docker candidate push (`48363599205` on `cdb2cc9`):** **332 s wall**, `34 min` runner, `12` jobs, 3,512 of 3,512 assertions across 43 baselines. Receiving and loading the candidate took about 26–43 s per shard, and the shard runs 88–134 s.
- **Image publication (`48409135175`, reusing the verified candidate):** **78 s wall**, `4 min` runner, first attempt.

## Prompt 2.4.1A3 comparison with 5.1.10, 5.1.9 and 5.1.7 (5.1.11)

Measured December 8, 2026, 17:10–17:54 Pacific, on Windows 11 x64. These are host-side measurements in isolated headless Chrome profiles over loopback HTTP, not physical Android or Windows hardware.

- **Builds:**
  - the published 5.1.7 and 5.1.9 sources, built with the same toolchain for the 5.1.10 record;
  - the 5.1.10 build of `dddaec9` used for that record;
  - the 5.1.11 production build of the release source's application files.
- **Data:** the synthetic fixture used since 5.1.8 (16 records).
- **Tool:** [`scripts/bench-presentation.mjs`](../../scripts/bench-presentation.mjs), 5 cold loads per block.
- **Design:** one run of 16 interleaved blocks per layout, in the order 5.1.10, 5.1.11, 5.1.7, 5.1.9, 5.1.11, 5.1.10, 5.1.9, 5.1.7, then again. That gives four blocks and 20 start-up samples per build and layout. Nothing else ran on the host.
- **Statistics:** start-up figures pool every cold load; every other figure is the median of the four block values per build.
- **What changed at run time:**
  - `softwareUpdateManager.ts` and `SoftwareUpdateBootstrap.tsx` (D-A2-003). The readiness check is now registered when the app is ready instead of 8 seconds later. Until the update manager restores its stored state at its 8-second start, registering it does no work.
  - The changelog entry, the version strings and the 5.1.10 row of the Verified releases list.
  - The behavioral contracts, the preservation tools, the mutation hook and the generated documents are build-time files. No application file imports them, and `npm run verify:bundle` finds none of them in the production bundle.

### Start-up against 5.1.10, 5.1.9 and 5.1.7

| First usable screen | 5.1.7 | 5.1.9 | 5.1.10 | 5.1.11 | `p` against 5.1.10 / 5.1.9 / 5.1.7, pooled | first load of each block dropped |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Phone, pooled median (`n = 20`) | 78.1 ms | 80.5 ms | 86.8 ms | 79.3 ms | 0.24 / 0.88 / 0.76 | 0.13 / 0.81 / 0.61 |
| Advanced, pooled median | 79.2 ms | 83.4 ms | 79.4 ms | 81.4 ms | 0.94 / 0.22 / 0.95 | 0.88 / 0.32 / 0.72 |
| Computer, pooled median | 88.9 ms | 90.1 ms | 94.3 ms | 94.8 ms | 0.43 / 0.24 / 0.074 | 0.47 / 0.16 / 0.035 |

- **No start-up difference from 5.1.10 or 5.1.9 was measured in any layout.** A `p` value above 0.05 is not evidence that the builds are equal. The Phone median is lower in 5.1.11 than in 5.1.10 by 7.5 ms (`p` 0.24). That is not claimed as an improvement: no start-up code changed.
- **Against 5.1.7**, Computer starts about 6–9 ms later (`p` 0.074 pooled, 0.035 with the first load dropped).
  - In the same run, 5.1.10 was 5.4 ms later than 5.1.7 in Computer (`p` 0.56) and 8.8 ms later in Phone (`p` 0.10 / 0.035), while 5.1.11 showed no Phone difference.
  - This is the gap that 5.1.8, 5.1.9 and 5.1.10 already showed against 5.1.7 ([Prompt 2.4.1A2](#start-up-against-517)). It appears in a different layout from run to run, and this release does not change it.
- No established budget is exceeded. Offline start-up under 1,000 ms is met; Prompt 06 owns regression budgets.

### Other measures (median of four block values, 5.1.10 → 5.1.11)

| Measure | Phone | Advanced | Computer |
| --- | --- | --- | --- |
| DOMContentLoaded (ms) | 50.7 → 42.9 | 40.3 → 41.7 | 43.4 → 42.5 |
| Module navigation median (ms) | 19.3 → 19.0 | 19.8 → 20.9 | 24.4 → 22.6 |
| Typing p95, 50 keystrokes (ms) | 13.3 → 12.1 | 10.4 → 9.7 | 10.0 → 11.7 |
| Settings Center open (ms) | 19.3 → 22.4 | 21.4 → 22.8 | 20.5 → 22.2 |
| Settings search, one query (ms) | 6.8 → 8.7 | 6.1 → 5.5 | 7.0 → 7.3 |
| App-wide layout switch forward / back (ms) | 41.2 → 46.5 / 36.7 → 39.1 | 91.3 → 50.5 / 29.3 → 31.2 | 34.9 → 35.1 / 35.7 → 35.0 |
| Applying a layout profile (ms) | 18.2 → 20.4 | 99.3 → 84.2 | 99.6 → 101.3 |
| Chores navigation (ms) | 17.0 → 17.4 | 27.2 → 21.9 | 27.5 → 33.3 |
| JS heap after navigation (MB) | 13.4 → 13.5 | 14.6 → 14.6 | 15.1 → 15.1 |
| DOM nodes / event listeners | 1,190 / 362 → 1,190 / 362 | 1,786 / 378 → 1,786 / 378 | 2,024 / 401 → 2,024 / 401 |
| IndexedDB writes: start-up / navigation / layout switch and back | 1 / 2 / 3 → same | 1 / 2 / 3 → same | 1 / 18 / 2 → same |

- DOM nodes, listeners, heap and IndexedDB writes are identical.
- The per-block values overlap for every measure except two:
  - **Phone DOMContentLoaded** was lower in every 5.1.11 block (41.1–45.2 against 48.4–52.2 ms). 5.1.9 and 5.1.7 measured 44.5 and 43.3 ms in the same run, so 5.1.10's blocks were the outliers.
  - **Advanced profile application** was lower in every 5.1.11 block (82.1–89.9 against 93.3–102.0 ms).

  Neither is claimed as an improvement: the code they run did not change.
- **Settings Center open** was 1.4–3.1 ms higher in all three layouts, with overlapping block values (Phone 20.2–24.8 against 16.1–20.9 ms). 5.1.9 and 5.1.7 measured 18.9–23.3 ms in the same run, and the Settings Center code did not change. It is listed for the next comparison, together with the 5.1.10 observations: Chores navigation (Computer 27.5 → 33.3 ms, overlapping) and Phone settings search (6.8 → 8.7 ms, overlapping; 5.1.7 measured 9.1 ms).
- Layout switch forward and typing p95 take one of two levels per block in every build, as in earlier records, so their medians move in both directions.

### Bundle (`5.1.10` → `5.1.11`)

- **JavaScript:** all shipped JavaScript grew by 2,779 B (`+0.05 %`, 5,742,612 → 5,745,391 B). The start-up files account for 2,658 B of it (3,916,232 → 3,918,890 B).
- **CSS** is unchanged (148,535 B).
- **Where the growth comes from:** the update manager's decision and stop handling (D-A2-003), the 5.1.11 changelog entry, the version strings and the 5.1.10 row of the Verified releases list.
- **Since 5.1.7** the start-up files grew by 93,076 B.

### Not measured

- Large-data runs (about 4,687 records), core calculations (`scripts/bench-core.ts`) and the 5.1.8 code paths (`scripts/bench-a1.ts`) were not repeated, because no code they exercise changed.
- Physical Android and Windows hardware is pending with the owner's physical-device testing.

### Prompt 2.4.1A3 CI timings (`5.1.11`, 42 baselines / 8 shards, `npm run ci:timings`)

- **Native CI run (`48215843068` on `aa61b6a`):** **511 s wall**, `48 min` runner, `10` jobs, queue at most 3 s.
  - Jobs: `preflight` 8 s, `capability-gate` 35 s, `windows-helper-tests` 105 s, signed `android-apk` (`5270`) 146 s, `windows-tests` 267 s, `desktop-windows` 276 s, `linux-tests` 294 s, and `interaction-audit` shards 482, 506 and 510 s.
  - `linux-tests` now runs the complete suite in two parts (132 s) and then kills all 43 controlled mutants (134 s), so it is 137 s longer than in 5.1.10. `windows-tests` runs the suite in two parts (238 s), 89 s longer, because the six scale budgets now run alone after the rest (D-A3-001). Neither job is on the longest path; the interaction audit still is, and the wall time is 20 s shorter than 5.1.10's.
  - These are single runs on shared runners. No timeout, budget or check was changed.
- **Docker candidate push (`48215843061` on `aa61b6a`):** **281 s wall**, `31 min` runner, `12` jobs, 3,434 of 3,434 assertions across 42 baselines. Receiving and loading the candidate took about 24–51 s per shard (97–203 s for four shards in 5.1.10), and the shard runs 91–105 s.
- **Image publication (`48238150043`, reusing the verified candidate):** **67 s wall**, `4 min` runner, first attempt.

## Prompt 2.4.1A2 comparison with 5.1.9 and 5.1.7 (5.1.10)

Measured December 8, 2026 on Windows 11 x64. These are host-side measurements in isolated headless Chrome profiles over loopback HTTP, not physical Android or Windows hardware.

- **Builds:** the published 5.1.7 and 5.1.9 sources built with the same toolchain, against the 5.1.10 source `dddaec9`.
- **Data:** the synthetic fixture used since 5.1.8 (16 records, `scripts/presentation-fixture.ts`).
- **Tool:** [`scripts/bench-presentation.mjs`](../../scripts/bench-presentation.mjs), 5 cold loads per block. Start-up figures pool every cold load; every other figure is the median of the block values per build.
- **Runs:**
  - **Run 1:** 9 blocks per layout in the order 5.1.7, 5.1.9, 5.1.10, 5.1.10, 5.1.9, 5.1.7, 5.1.7, 5.1.9, 5.1.10, so 15 start-up samples per build and layout. Release artifacts were downloading during its Computer blocks, so that layout's run 1 figures are confounded.
  - **Run 2:** the same design on a quiet host. It is the reference run below.
  - **Run 3 (follow-up):** Computer only, 8 blocks in the order 5.1.9, 5.1.10, 5.1.10, 5.1.9, 5.1.9, 5.1.10, 5.1.10, 5.1.9, so 20 start-up samples per build. It checks the Settings Center difference run 2 showed in Computer.
  - **Run 4 (follow-up):** the run 3 design for Phone and Advanced, for the Settings Center differences run 1 showed in Phone and run 2 in Advanced.
- **What changed at run time:** 5.1.10 changes only `alarmSchedule.ts` (the daylight-saving correction), the changelog entry, the version strings and one Verified-release row. The feature registry, its tools and its generated documents are build-time files: no application file imports the registry, and `npm run verify:bundle` confirms the production bundle has none of it.

### Start-up against 5.1.9

| First usable screen | Phone 5.1.9 | Phone 5.1.10 | Advanced 5.1.9 | Advanced 5.1.10 | Computer 5.1.9 | Computer 5.1.10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Run 2: pooled median (`n = 15`) | 73.6 ms | 80.5 ms | 88.5 ms | 84.8 ms | 99.7 ms | 97.2 ms |
| Run 2: median, first load of each block dropped (`n = 12`) | 73.3 ms | 76.8 ms | 85.5 ms | 84.4 ms | 98.2 ms | 96.3 ms |
| Run 2: Mann-Whitney `p`, pooled / first load dropped | 0.19 / 0.065 | | 0.52 / 0.56 | | 0.55 / 0.27 | |
| Run 1: pooled median (`n = 15`) | 76.5 ms | 76.1 ms | 88.3 ms | 86.9 ms | 89.8 ms | 94.4 ms |
| Run 1: Mann-Whitney `p`, pooled / first load dropped | 0.69 / 0.91 | | 0.92 / 0.91 | | 0.37 / 0.18 | |
| Run 3: pooled median (`n = 20`) | | | | | 91.1 ms | 91.5 ms |
| Run 3: median, first load dropped (`n = 16`) | | | | | 89.0 ms | 89.8 ms |
| Run 3: Mann-Whitney `p`, pooled / first load dropped | | | | | 0.96 / 0.85 | |
| Run 4: pooled median (`n = 20`) | 78.9 ms | 79.5 ms | 82.8 ms | 84.3 ms | | |
| Run 4: median, first load dropped (`n = 16`) | 77.8 ms | 78.0 ms | 80.9 ms | 82.6 ms | | |
| Run 4: Mann-Whitney `p`, pooled / first load dropped | 0.62 / 0.61 | | 0.54 / 0.43 | | | |

- **No start-up difference from 5.1.9 was measured.** No run shows a difference in either direction that a rank test supports, and the signs change between runs. The two follow-ups, with 20 samples per build, agree (`p` 0.43–0.96). A `p` value above 0.05 is not evidence that the builds are equal.
- The start-up files grew by 1,708 B (`+0.04 %`), from the changes above.

### Start-up against 5.1.7

| First usable screen, pooled median | 5.1.7 | 5.1.9 | 5.1.10 | 5.1.10 − 5.1.7, `p` pooled / first load dropped | 5.1.9 − 5.1.7, `p` pooled / first load dropped |
| --- | ---: | ---: | ---: | --- | --- |
| Phone, run 2 | 75.0 ms | 73.6 ms | 80.5 ms | +5.5 ms, 0.28 / 0.21 | −1.4 ms, 0.85 / 0.60 |
| Advanced, run 2 | 77.7 ms | 88.5 ms | 84.8 ms | +7.1 ms, 0.078 / 0.021 | +10.8 ms, 0.10 / 0.015 |
| Advanced, run 1 | 80.4 ms | 88.3 ms | 86.9 ms | +6.5 ms, 0.10 / 0.028 | +7.9 ms, 0.17 / 0.040 |
| Computer, run 2 | 82.9 ms | 99.7 ms | 97.2 ms | +14.3 ms, 0.0075 / 0.0003 | +16.8 ms, 0.0075 / 0.0001 |
| Computer, run 1 (confounded) | 84.2 ms | 89.8 ms | 94.4 ms | +10.2 ms, 0.040 / 0.0079 | +5.6 ms, 0.065 / 0.021 |

- **Computer starts later than in 5.1.7, and so does 5.1.9:** about 10–17 ms, significant in both runs. **Advanced** is about 7 ms later with the first load of each block dropped (`p` 0.02–0.03), and 5.1.9 shows the same gap (`p` 0.015–0.04). **Phone** shows no difference.
- **The gap predates 5.1.10.** 5.1.9 against 5.1.7 shows it to the same extent, and 5.1.10 against 5.1.9 shows none. The start-up files grew by 88,710 B from 5.1.7 to 5.1.9 (Prompt 2.4.1A1 and maintenance 2.4.1A1-M1) and by 1,708 B from 5.1.9 to 5.1.10. The 5.1.8 record already reported this direction against 5.1.7 ([Prompt 2.4.1A1](#start-up-regression-found-and-partly-fixed)); its source is not isolated.
- No established budget is exceeded. The only start-up budget, offline start-up under 1,000 ms, is met. Prompt 06 owns regression budgets.

### Settings Center open

| Settings Center open, median of block values | Phone 5.1.9 | Phone 5.1.10 | Advanced 5.1.9 | Advanced 5.1.10 | Computer 5.1.9 | Computer 5.1.10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Run 1 (3 blocks each) | 10.7 ms | 13.6 ms | 17.0 ms | 18.2 ms | 18.8 ms | 18.6 ms |
| Run 2 (3 blocks each) | 13.1 ms | 14.2 ms | 17.6 ms | 20.6 ms | 18.2 ms | 22.3 ms |
| Run 3 (4 blocks each) | | | | | 18.6 ms | 18.1 ms |
| Run 4 (4 blocks each) | 15.0 ms | 14.0 ms | 17.5 ms | 16.8 ms | | |

- **No Settings Center difference was confirmed.** Single runs showed Phone 10.7 → 13.6 ms (run 1), Advanced 17.6 → 20.6 ms and Computer 18.2 → 22.3 ms (run 2, block values not overlapping in Computer).
- The interleaved follow-ups did not reproduce any of them: Computer 18.6 → 18.1 ms (run 3), Phone 15.0 → 14.0 ms and Advanced 17.5 → 16.8 ms (run 4). The Settings Center code did not change in 5.1.10.

### Other measures (run 2, median of three block values)

| Measure | Phone 5.1.7 | Phone 5.1.9 | Phone 5.1.10 | Advanced 5.1.7 | Advanced 5.1.9 | Advanced 5.1.10 | Computer 5.1.7 | Computer 5.1.9 | Computer 5.1.10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DOMContentLoaded (ms) | 41.7 | 40.2 | 41.6 | 38.3 | 39.0 | 41.3 | 38.0 | 40.1 | 39.6 |
| Module navigation median (ms) | 13.4 | 11.9 | 13.3 | 17.8 | 18.5 | 18.5 | 20.8 | 20.0 | 20.5 |
| Typing p95, 50 keystrokes (ms) | 8.1 | 8.2 | 8.1 | 8.1 | 8.1 | 8.1 | 8.1 | 8.1 | 8.0 |
| Typing p95 at the end of 60,000 characters (ms) | 11.9 | 12.0 | 12.1 | 12.0 | 11.9 | 12.0 | 11.9 | 11.9 | 12.0 |
| Scrolling frame p95 (ms) | 4.4 | 4.4 | 4.3 | 4.8 | 5.0 | 4.4 | 4.4 | 4.9 | 5.2 |
| Settings search, one query (ms) | 7.3 | 5.5 | 7.7 | 8.0 | 7.1 | 7.0 | 5.6 | 8.2 | 7.1 |
| Settings page median (ms) | 10.4 | 10.9 | 11.7 | 14.3 | 14.0 | 14.0 | 14.0 | 14.7 | 14.7 |
| Layout Explorer first open (ms) | 16.2 | 14.0 | 14.5 | 20.3 | 20.4 | 19.5 | 22.2 | 19.8 | 21.9 |
| App-wide layout switch forward (ms) | 25.7 | 34.5 | 29.3 | 96.1 | 96.2 | 78.7 | 37.3 | 36.2 | 37.5 |
| App-wide layout switch back (ms) | 20.8 | 20.9 | 20.3 | 24.6 | 33.3 | 33.3 | 24.0 | 34.0 | 37.4 |
| Module layout change (ms) | 16.6 | 16.6 | 16.6 | 16.6 | 16.5 | 16.7 | 16.5 | 16.6 | 16.6 |
| JS heap after navigation (MB) | 13.4 | 13.5 | 13.5 | 14.4 | 14.6 | 14.6 | 15.0 | 15.2 | 15.2 |
| DOM nodes | 1,189 | 1,190 | 1,190 | 1,785 | 1,786 | 1,786 | 2,023 | 2,024 | 2,024 |
| Event listeners | 360 | 362 | 362 | 376 | 378 | 378 | 399 | 401 | 401 |
| Idle main-thread task time per 10 s (ms) | 0.6 | 0.6 | 2.9 | 6.6 | 6.9 | 6.7 | 0.4 | 0.5 | 0.5 |
| IndexedDB writes: start-up / navigation / layout switch and back | 1 / 2 / 3 | 1 / 2 / 3 | 1 / 2 / 3 | 1 / 2 / 3 | 1 / 2 / 3 | 1 / 2 / 3 | 1 / 18 / 2 | 1 / 18 / 2 | 1 / 18 / 2 |

- Against 5.1.9, typing, scrolling, navigation, memory, DOM size, listeners and IndexedDB writes match within run-to-run variation. The DOM and listener counts are identical.
- **Layout switch forward** takes either about 25–60 ms or about 80–130 ms in every build, so its block medians jump in both directions (Advanced 96.2 → 78.7 ms in run 2 and 77.3 → 50.3 ms in run 4; Computer 30.5 → 57.0 ms in run 3, with block values 26.0–104.2 and 29.0–99.1 ms; Phone 36.8 → 49.1 ms in run 4). Neither direction is a change.
- **Layout switch back** in Computer (34.0 → 37.4 ms in run 2) has overlapping block values (33.4–36.8 and 33.4–37.5 ms) and was 28.5 against 28.8 ms in run 3. 5.1.9 was already slower than 5.1.7 here (24.0 ms).
- **Idle task time** on Phone (0.6 → 2.9 ms per 10 s) has overlapping block values (0.5–5.5 and 0.5–7.8 ms), and was 5.7 against 5.3 ms in run 4.
- **Typing p95** takes either about 8 or about 11–12 ms per block in both builds; in Advanced, run 4 gave 8.1 against 9.6 ms (block values 8.0–11.6 and 8.0–11.7 ms).
- **Open observations, not established changes:**
  - **Chores navigation** was higher in 5.1.10 in run 4: Advanced 20.5 → 28.1 ms (block values 18.1–21.6 and 21.2–35.6 ms) and Phone 12.7 → 16.5 ms (overlapping). Runs 1 and 2 showed no such direction (Advanced 19.8 → 21.2 and 20.5 → 19.8 ms; Phone 12.1 → 11.1 and 14.3 → 12.0 ms). No chores code changed, and nothing it imports.
  - **Settings search on Phone**, a single query, was higher in 5.1.10 in run 2 (5.5 → 7.7 ms) and run 4 (5.2 → 7.4 ms, block values 4.9–8.3 and 6.0–8.7 ms). 5.1.7 measured 7.3 ms in run 2, and Advanced and Computer show no such direction. The search code did not change.
  - Both are listed for the next comparison.
- Lower 5.1.10 figures (Advanced layout switch forward, Computer chores navigation 32.2 → 23.5 ms in run 2 but 22.6 → 21.7 ms in run 3) are not claimed as improvements: they are within run-to-run variation, and the code they run did not change.

### Bundle (`5.1.9` → `5.1.10`)

All shipped JavaScript grew by 1,708 B (`+0.03 %`, 5,740,904 → 5,742,612 B), all of it in the start-up files (3,914,524 → 3,916,232 B). CSS is unchanged (148,535 B), and there are 42 JS chunks. The growth is the daylight-saving correction in `alarmSchedule.ts`, the 5.1.10 changelog entry, the version strings and the 5.1.9 row of the Verified releases list. From 5.1.7 to 5.1.10 the start-up files grew by 90,418 B.

### Not measured

- Large-data runs (about 4,687 records), core calculations (`scripts/bench-core.ts`) and the 5.1.8 code paths (`scripts/bench-a1.ts`) were not repeated: no code they exercise changed.
- Physical Android and Windows hardware: pending with the owner's physical-device testing.

### Prompt 2.4.1A2 CI timings (`5.1.10`, 41 baselines / 8 shards, `npm run ci:timings`)

- **Native CI run (`48097720303` on `dddaec9`):** **531 s wall**, `45 min` runner, `10` jobs, queue at most 2 s.
  - Jobs: `preflight` 17 s, `capability-gate` 32 s, `windows-helper-tests` 92 s, `linux-tests` 157 s (including `npm run features -- check`), `windows-tests` 178 s, signed `android-apk` (`5265`) 189 s, `desktop-windows` 280 s, and `interaction-audit` shards 496, 495 and 520 s.
  - Against 5.1.9 the wall time is 52 s longer. The interaction audit is still the longest job; it gained the cleanup check after every workflow and the deliberate ringing stage, which waits for the next whole minute in five configurations. The test and build jobs were 26–61 s shorter. These are single runs on shared runners; no timeout or check was changed.
- **Docker candidate push (`48097720364` on `dddaec9`):** **463 s wall**, `45 min` runner, `12` jobs, 3,356 of 3,356 assertions across 41 baselines. Four shards spent 97–203 s receiving the candidate image, against 36–86 s for the others; the shard runs themselves took 81–117 s.
- **Image publication (`48107135370`, reusing the verified candidate):** **59 s wall**, `4 min` runner, on its second attempt. The first attempt stopped before publishing anything when GitHub refused the candidate download (HTTP 503).

## Maintenance 2.4.1A1-M1 comparison with 5.1.8 (5.1.9)

Measured December 7, 2026 on Windows 11 x64. These are host-side measurements in isolated headless Chrome profiles over loopback HTTP, not physical Android or Windows hardware.

- **Builds:** the published 5.1.8 source built with the same toolchain, against the 5.1.9 source.
- **Data:** the same synthetic fixture as for 5.1.8 (16 records, `scripts/presentation-fixture.ts`).
- **Tool:** [`scripts/bench-presentation.mjs`](../../scripts/bench-presentation.mjs) in 6-block interleaved ABBAAB runs (5.1.8, 5.1.9, 5.1.9, 5.1.8, 5.1.8, 5.1.9), 5 cold loads per block, so 15 start-up samples per build and mode. Every other figure is the median of the three block values per build.
- **Two runs:** a first run on a candidate before the last changes (the Software Updates fix below, the ongoing-activity checks and wording, about 1.6 kB of start-up code) and a final run on the 5.1.9 source.
- **Host load:** three disposable Android emulators for the packaged acceptance ran during both runs. In the final run, 8 of the 90 cold loads took 372–391 ms, in both builds (Phone: 2 of 5.1.8's and 4 of 5.1.9's; Advanced: 2 of 5.1.8's). Medians and rank tests are used because of them; the means are not comparable.

### Start-up

| First usable screen | Phone 5.1.8 | Phone 5.1.9 | Advanced 5.1.8 | Advanced 5.1.9 | Computer 5.1.8 | Computer 5.1.9 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First run: pooled median (`n = 15`) | 74.9 ms | 76.3 ms | 85.7 ms | 80.7 ms | 91.6 ms | 92.2 ms |
| First run: median, first load of each block dropped (`n = 12`) | 73.8 ms | 73.4 ms | 82.5 ms | 80.3 ms | 90.7 ms | 87.3 ms |
| First run: Mann-Whitney `p`, pooled / first load dropped | 0.84 / 0.84 | | 0.22 / 0.13 | | 0.82 / 0.82 | |
| Final run: pooled median (`n = 15`) | 90.1 ms | 92.7 ms | 93.5 ms | 96.1 ms | 105.4 ms | 105.5 ms |
| Final run: median, first load dropped (`n = 12`) | 85.4 ms | 87.4 ms | 93.3 ms | 91.5 ms | 103.0 ms | 104.1 ms |
| Final run: Mann-Whitney `p`, pooled / first load dropped | 0.18 / 0.14 | | 0.41 / 0.47 | | 0.29 / 0.20 | |
| DOMContentLoaded, block medians: first run | 41.7 ms | 43.3 ms | 42.1 ms | 40.9 ms | 40.5 ms | 40.5 ms |
| DOMContentLoaded, block medians: final run | 46.3 ms | 51.1 ms | 46.8 ms | 49.6 ms | 45.8 ms | 50.3 ms |

- **No start-up difference was measured.** Neither run shows a difference in either direction that a rank test supports (`p` 0.13–0.84), and the signs change between runs. A `p` value above 0.05 is not evidence that the builds are equal.
- **DOMContentLoaded** was 2.8–4.8 ms later in the final run and between 1.2 ms earlier and 1.6 ms later in the first. Each figure is the median of three block values, and the block values overlap in every mode (barely on Phone: 46.2–48.9 against 48.7–51.6 ms). The start-up files are 39,469 B (`+1.02 %`) larger (see the bundle below), which is consistent with a small parse-time cost, but this run does not establish one.
- The final run's absolute times are 8–16 ms higher than the first run's in both builds; the host was busier.
- There is no established browser start-up budget: Prompt 06 owns regression budgets. The only start-up budget, offline start-up under 1,000 ms, is met.

### Other measures (final run, median of three block values)

| Measure | Phone 5.1.8 | Phone 5.1.9 | Advanced 5.1.8 | Advanced 5.1.9 | Computer 5.1.8 | Computer 5.1.9 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Module navigation median (ms) | 13.8 | 13.8 | 22.2 | 22.5 | 23.0 | 21.6 |
| Typing p95, 50 keystrokes (ms) | 11.8 | 11.7 | 11.9 | 11.5 | 11.0 | 11.8 |
| Typing p95 at the end of 60,000 characters (ms) | 12.4 | 12.5 | 11.9 | 12.4 | 12.6 | 12.6 |
| Scrolling frame p95 (ms) | 4.6 | 4.5 | 4.9 | 4.3 | 4.7 | 4.7 |
| Settings Center open (ms) | 16.5 | 13.5 | 25.1 | 22.4 | 22.2 | 22.4 |
| Settings search, one query (ms) | 7.4 | 6.8 | 6.0 | 8.4 | 6.4 | 6.8 |
| Settings page median (ms) | 13.0 | 11.2 | 16.8 | 16.0 | 18.2 | 15.5 |
| Layout Explorer first open (ms) | 18.4 | 16.3 | 22.4 | 24.0 | 20.0 | 21.9 |
| App-wide layout switch forward (ms) | 33.0 | 33.8 | 58.5 | 61.1 | 35.3 | 33.7 |
| App-wide layout switch back (ms) | 20.9 | 20.8 | 30.4 | 33.3 | 33.3 | 33.9 |
| Module layout change (ms) | 16.5 | 16.6 | 16.6 | 16.8 | 16.7 | 16.6 |
| JS heap after navigation (MB) | 13.4 | 13.5 | 14.5 | 14.6 | 15.1 | 15.1 |
| DOM nodes | 1,190 | 1,190 | 1,796 | 1,786 | 2,024 | 2,024 |
| Event listeners | 362 | 362 | 378 | 378 | 401 | 401 |
| Idle main-thread task time per 10 s (ms) | 3.1 | 6.0 | 10.8 | 9.1 | 0.6 | 0.5 |
| IndexedDB writes: start-up | 1 | 1 | 1 | 1 | 1 | 1 |

- Typing, scrolling, navigation, module layout changes, memory, DOM size, listeners and write counts match within run-to-run variation.
- **Settings search** in Advanced (6.0 → 8.4 ms) is one query per block; its block values overlap (5.5–7.1 and 5.3–8.9 ms), the search code is unchanged, the search code and its registry are unchanged, and it stays under one 60 Hz frame.
- **Layout switch back** in Advanced (30.4 → 33.3 ms) has overlapping block values (29.3–32.3 and 29.2–38.2 ms). The layout code is unchanged since 5.1.8.
- **Idle task time** on Phone (3.1 → 6.0 ms per 10 s) has overlapping block values (0.5–9.1 and 0.5–10.3 ms).
- Lower 5.1.9 figures (Settings Center open, Settings pages, Phone Layout Explorer) are not claimed as improvements: they are within run-to-run variation, and Software Updates has more to render than in 5.1.8.

### Settings navigation investigated

The first comparison, on a candidate before the fix below, showed a higher Settings page median: Computer 13.6 → 18.0 ms and Advanced 13.3 → 15.8 ms.

- **Where:** per page, only Settings → Software Updates (`#settings/updates`) changed. The seven other pages were unchanged in every mode: appearance, notifications, accounts, connections, security, diagnostics and backups. Software Updates is not loaded or rendered on unrelated Settings pages: its code ships in the `settings` chunk, which is already preloaded at start-up, and it renders only on its own page. Before the fix, its own page settled about 6–7 ms later than 5.1.8's in Advanced and Computer and about 5 ms later on Phone.
- **Cause** (a stage probe in a scratch copy of the benchmark, 6 opens per build, Computer): the first render took as long as 5.1.8's (first change after 6.5 ms in both). 5.1.9 then rendered a third time. Mark as Personally Verified appeared only after an IndexedDB read of the versions that ran on the device, which finished after the first paint ([D-M1-002](DEFECT_INVENTORY.md#d-m1-002-software-updates-rendered-a-third-time-after-opening)).
- **Fix:** the update manager reads that list when it starts (8 seconds after Planaday opens) and keeps it. The page renders it in its first render and re-renders only when it changes. `tests/dualVerification241A1M1.test.tsx` checks that the button is in the first render and fails without the fix.
- **After the fix** (same probe, two runs of 6 opens per build): Software Updates settles in 10.9–14.1 ms against 5.1.8's 10.7–15.1 ms, with two renders in both. It has 327 elements against 284; the 43 extra elements are the AI Verified status and the Personally Verified card. In the final run, the Settings page median is no higher than 5.1.8's in any mode.
- **Lazy loading:** the verification report, release history (its changelog data is a dynamic import), preferences and update history already render only when opened. Profiling showed no unnecessary work on other pages, so no further splitting was done.
- There is no established budget for a single Settings page.

### Bundle (`5.1.8` → `5.1.9`)

All shipped JavaScript grew by 41,028 B (`+0.72 %`). CSS is unchanged, and there are still 41 JS chunks. The start-up files grew from 3,874,823 to 3,914,292 B (`+1.02 %`).

The causes come from source maps of both builds, taken from a candidate about 1.6 kB smaller than the final one. The difference is the ongoing-activity checks (`updateActivities.ts`, `restoreActivity.ts`), the cached "ran on this device" list and longer preference wording.

| Chunk | Change | Cause |
| --- | ---: | --- |
| `studioShared` (start-up) | +20,708 B | Update manager changes (`softwareUpdateManager.ts` +6.9 kB): Personally Verified, automatic installation and its guard, report extensions. Report parsing (`releaseVerification.ts`, new, 4.6 kB). The 5.1.9 changelog entry (+2.6 kB). Personally Verified records (`personalVerification.ts`, new, 2.4 kB). Preferences, the readiness check and the version 2 store (`softwareUpdate.ts` +1.6 kB). The channel history (`verifiedReleases.ts`, new, 1.0 kB). The ongoing-activity checks and restore flag (about 1.4 kB). |
| `settings` (start-up) | +18,752 B | Software Updates page (`SoftwareUpdatesPanel.tsx`): status, report, Personally Verified, release history and preferences |
| `SoftwareUpdateBootstrap` (on demand, after start-up) | +1,559 B | The automatic-installation guard and its notice |
| `appCore` (start-up) | +9 B | Version string |

### Not measured

- Large-data runs (about 4,687 records) were not repeated: no code that loads or lists records changed (the backup-restore change only marks a restore as running).
- Core calculations (`scripts/bench-core.ts`) and the 5.1.8 code paths (`scripts/bench-a1.ts`) were not repeated: none of their modules changed.
- Physical Android and Windows hardware: pending with the owner's physical-device testing.

### Maintenance 2.4.1A1-M1 CI timings (`5.1.9`, 40 baselines / 8 shards, `npm run ci:timings`)

- **Native CI run (`47999863369` on `7f4f2cf`):** **479 s wall**, `45 min` runner, `10` jobs, queue at most 2 s.
  - Jobs: `preflight` 15 s, `capability-gate` 27 s, `windows-helper-tests` 116 s, `linux-tests` 183 s, `windows-tests` 239 s, signed `android-apk` (`5261`) 249 s, `desktop-windows` 283 s, and `interaction-audit` shards 434, 471 and 478 s.
  - Against 5.1.8 the wall time is 13 s longer. The interaction audit is still the longest job; it gained the two Software Updates probes in each of the 26 configurations (52 view runs). The test and build jobs took 34–49 s longer (`linux-tests` +34 s, `windows-tests` +42 s, `android-apk` +49 s, `desktop-windows` +40 s) with 55 more tests. These are single runs on shared runners, so part of the difference may be runner variation; no timeout or check was changed.
- **Docker candidate push (`47999863333` on `7f4f2cf`):** **265 s wall**, `32 min` runner, `12` jobs, 3,278 of 3,278 assertions across 40 baselines. The `5.1.8` upgrade measured **10.28 s**, now its scheduling weight in `release/docker-baselines.json`.
- **Image publication (`48002470399`, reusing the verified candidate `47999863333`):** **55 s wall**, `4 min` runner, after the re-run of the `publish` job that the registry connection error had stopped.
- **Promotion:** dry run `48003497632` 74 s, real run `48003731977` 81 s, both approval jobs skipped.

## Prompt 2.4.1A1 comparison with 5.1.7 (5.1.8)

Measured December 7, 2026 on Windows 11 x64. These are host-side measurements in isolated headless Chrome profiles over loopback HTTP, not physical Android or Windows hardware.

- **Builds:** the 5.1.7 release source built with the same toolchain, against the 5.1.8 candidate.
- **Data:** the same synthetic fixture (16 records, `scripts/presentation-fixture.ts`). Large-data runs add about 4,687 records (`--scale 1`).
- **Tool:** [`scripts/bench-presentation.mjs`](../../scripts/bench-presentation.mjs).
  - The matrix ran ABBA blocks (5.1.7, 5.1.8, 5.1.8, 5.1.7), with 3 cold loads per block, so 6 start-up samples per build. Large data ran one block per build.
  - Every other figure is the mean of the two block values. Most are single samples per block.
- **Start-up follow-up:** 6-block interleaved ABBAAB runs (5 cold loads per block, 15 per build), as for 5.1.7, before and after the start-up fix below.

### Start-up regression found and partly fixed

The matrix showed the 5.1.8 candidate about 8–10 ms slower to its first usable screen than 5.1.7 on Phone and Computer. Interleaved runs confirmed it:

| Interleaved ABBAAB, first usable screen | Phone 5.1.7 | Phone 5.1.8 | Change | Computer 5.1.7 | Computer 5.1.8 | Change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Before the fix: median, first load of each block dropped (`n = 12`) | 70.8 ms | 79.2 ms | **+8.4 ms (+11.8 %)**, `p = 0.006` | 83.1 ms | 91.2 ms | **+8.1 ms (+9.8 %)**, `p = 0.007` |
| Before the fix: pooled median (`n = 15`) | 73.3 ms | 79.8 ms | +6.5 ms (+8.9 %), `p = 0.044` | 83.9 ms | 95.2 ms | +11.3 ms (+13.5 %), `p = 0.065` |
| After the fix: median, first load dropped (`n = 12`) | 69.8 ms | 73.8 ms | **+4.0 ms (+5.7 %)**, `p = 0.013` | 84.5 ms | 91.1 ms | **+6.6 ms (+7.9 %)**, `p = 0.074` |
| After the fix: pooled median (`n = 15`) | 71.0 ms | 75.3 ms | +4.3 ms (+6.1 %), `p = 0.059` | 86.0 ms | 91.8 ms | +5.8 ms (+6.7 %), `p = 0.221` |

The p values are from two-sided Mann-Whitney tests. A p value above 0.05 is not evidence that the builds are equal.

- **Cause:** source-mapped CPU profiles of 10 Phone cold starts per build put the added script time in two places, both new in 5.1.8.
  - **Phone toolbar collapse** (`usePinnedCollapse` in `PhoneKit.tsx`): +2.24 ms self time.
  - **Shell inset measurements** (`shellInsets.ts`): +1.55 ms.
  - Both read layout during React's first commit. The toolbar collapse measured in a layout effect, and the shell measured again after each of the five shell elements registered (top bar, `<main>`, Time Suite bar, navigation, mini player). Each read forced a style and layout pass before the frame.
- **Fix:** the shell's callback refs now record their element and measure all parts once, in a microtask after the commit. The toolbar collapse waits for its `ResizeObserver`'s first report, which arrives after layout and before paint. A toolbar without section tabs writes nothing.
  - Direct calls to `registerShellPart` and `registerShellTopPart` still measure at once.
  - `overlayPolicy241A1` checks that each shell element is measured once and that the published values are unchanged.
- **After the fix:** profiled main-thread script time at start-up is the same as 5.1.7 (74.7 against 74.8 ms; `PhoneKit.tsx` +0.32 ms, `shellInsets.ts` +0.44 ms).
  - The remaining difference to the first usable screen is main-thread idle time (+2.9 ms in the profile), not script. Its source is not isolated.
  - There is no established browser start-up budget: Prompt 06 owns regression budgets. The only start-up budget, offline start-up under 1,000 ms, is met.
  - The difference is recorded as a known issue. The changelog states it instead of claiming parity.

### Sample data (ABBA matrix, candidate before the start-up fix)

| Measure | Phone 5.1.7 | Phone 5.1.8 | Advanced 5.1.7 | Advanced 5.1.8 | Computer 5.1.7 | Computer 5.1.8 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold start to first usable screen (ms) | 79.2 | 89.8 | 81.0 | 89.2 | 90.5 | 101.2 |
| DOMContentLoaded (ms) | 42.0 | 51.6 | 39.0 | 40.2 | 44.9 | 49.0 |
| Module navigation median (ms) | 13.4 | 14.6 | 17.6 | 18.6 | 18.6 | 18.1 |
| Typing p95, 50 keystrokes (ms) | 8.1 | 8.1 | 8.1 | 8.0 | 8.1 | 8.1 |
| Typing p95 at the end of 60,000 characters (ms) | 12.3 | 12.0 | 10.4 | 8.2 | 11.8 | 11.3 |
| Scrolling frame p95 (ms) | 4.3 | 4.4 | 5.1 | 4.8 | 4.5 | 4.6 |
| Settings Center open (ms) | 15.1 | 17.0 | 18.6 | 18.5 | 18.3 | 18.9 |
| Settings search, one query (ms) | 5.7 | 7.5 | 5.3 | 5.9 | 6.6 | 6.3 |
| Settings page median (ms) | 11.3 | 11.8 | 12.8 | 13.8 | 15.1 | 14.8 |
| Layout Explorer first open (ms) | 16.8 | 15.4 | 20.7 | 20.4 | 20.1 | 19.4 |
| Layout Explorer live preview (ms) | 350.3 | 368.6 | 317.1 | 322.9 | 322.2 | 340.6 |
| App-wide layout switch (ms) | 41.0 | 51.7 | 89.3 | 71.5 | 88.4 | 59.2 |
| Module layout change (ms) | 16.8 | 16.4 | 16.6 | 16.6 | 16.4 | 17.1 |
| JS heap after navigation (MB) | 13.3 | 13.4 | 14.4 | 14.4 | 15.0 | 15.1 |
| DOM nodes | 1,196 | 1,197 | 1,789 | 1,795 | 2,023 | 2,033 |
| Event listeners | 361 | 363 | 377 | 379 | 399 | 402 |
| Idle main-thread task time per 10 s (ms) | 0.5 | 0.6 | 0.9 | 0.6 | 1.9 | 0.5 |
| IndexedDB writes: start-up / 50 keystrokes / 10 s idle | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |

### Large data (4,687 records, one block per build)

| Measure | Phone 5.1.7 | Phone 5.1.8 | Advanced 5.1.7 | Advanced 5.1.8 |
| --- | ---: | ---: | ---: | ---: |
| Cold start to first usable screen (ms) | 123.3 | 123.2 | 128.5 | 124.6 |
| Module navigation median (ms) | 43.0 | 41.6 | 55.2 | 55.1 |
| Tasks / Chores navigation (ms) | 43.0 / 41.0 | 41.6 / 42.5 | 55.2 / 109.3 | 55.1 / 102.6 |
| Typing p95, 50 keystrokes (ms) | 8.1 | 8.2 | 8.1 | 8.0 |
| Settings Center open (ms) | 41.9 | 30.1 | 54.3 | 34.2 |
| Settings search, one query (ms) | 6.2 | 8.1 | 5.9 | 8.5 |
| Layout Explorer first open (ms) | 35.1 | 35.0 | 40.3 | 39.2 |
| JS heap after navigation (MB) | 21.4 | 21.4 | 22.2 | 22.3 |

### Reading the results

- **Start-up:** see above.
  - With large data, start-up is the same in both builds: data loading dominates.
  - DOMContentLoaded in the matrix (Phone 42.0 → 51.6 ms) did not hold up: the interleaved runs after the fix measured block medians of 38.6 and 40.6 ms.
- **No regression found** in typing, scrolling, Settings pages, the Layout Explorer, module layout changes, memory, idle CPU or write counts.
- **Navigation:** per-view medians are within ±2 ms between runs, except Phone Today. It was +3.6 ms before the fix and +2.7 ms after it, in both interleaved runs.
- **Layout switch:**
  - Switching back from Advanced to Computer and from Computer to Phone was 3–12 ms slower in both interleaved runs.
  - The forward switch from Computer to Advanced is bimodal in both builds (about 25 ms or 80–115 ms per block), so it is not attributed to either.
  - Both are recorded with the start-up difference.
- **Settings search** (one query, one sample per run) varies by 1–2.6 ms between runs in both directions and stays under one 60 Hz frame (8.7 ms or less). The search code is unchanged since 5.1.7. One more registered setting (the Time Suite bar) is searched.
- **Settings Center open with large data** (41.9 → 30.1 and 54.3 → 34.2 ms) is a single sample per build and is not claimed as an improvement.

### Bundle (`5.1.7` → `5.1.8`)

All shipped JavaScript grew by 49,813 B (`+0.88 %`) and CSS by 4,571 B. There are still 41 JS chunks. The start-up files grew from 3,825,814 to 3,874,036 B (`+1.26 %`). The causes below are from source maps.

| Chunk | Change | Cause |
| --- | ---: | --- |
| `studioShared` (start-up) | +28,321 B | Notification manager (`toastManager.ts` +8.9 kB), alarm pins (`alarmPins.ts`, `alarmPinStore.ts`, `alarmAuthority.ts` +7.1 kB), suggestion lists (`Fields.tsx`, `listboxPlacement.ts` +4.5 kB), changelog +2.8 kB, shell and keyboard insets and the toolbar collapse (+3.6 kB) |
| `appCore` (start-up) | +15,660 B | Time Suite bar (`MiniBar.tsx` +6.8 kB), batch and scoped Undo (`repository.ts` +3.3 kB), pin controls (`AlarmPinControls.tsx` +2.3 kB), notification wiring (`AppContext.tsx` +1.3 kB), two icons |
| `index.css` (start-up) | +4,378 B | Layer and sticky policy, Time Suite bar and notification placement |
| `mindTime`, `TimeSuiteSettings`, `SettingsCenter` (on demand) | +5,904 B | Pinned alarms view and the bar's per-device settings |

### Core calculations

The benchmarked modules (`alarmSchedule.ts`, `alarmVolume.ts`, `recurrence.ts`, `choreEngine.ts`, `temporal.ts`) are unchanged since 5.1.7, so differences are host noise. Figures are p50 / p95 over 200 runs (`scripts/bench-core.ts --runs 200`).

| Benchmark | Workload | 5.1.7 | 5.1.8 |
| --- | --- | ---: | ---: |
| `computeUpcomingAlarmsInWindow` | 500 alarms, 12 h, `includeSkipped` | 1.079 / 1.316 ms | 1.170 / 1.652 ms |
| `skipAlarmOccurrencePayload` | one skip payload | 0.007 / 0.012 ms | 0.007 / 0.008 ms |
| `computeRoomHealthSummary` | 1,000 chores, 12 rooms, 4 units | 1.430 / 1.716 ms | 1.440 / 1.901 ms |
| `addCalendarIntervalIso` | 10,000 operations, Jan 31 anchor | 3.234 / 3.562 ms | 3.291 / 3.630 ms |
| `planChoreSnooze` | 1,000 chores | 1.224 / 1.599 ms | 1.232 / 1.472 ms |

### Notification manager, Undo, alarm pins and the Time Suite bar (`scripts/bench-a1.ts`)

[`scripts/bench-a1.ts`](../../scripts/bench-a1.ts) measures the 5.1.8 code paths in Node 24 with fake IndexedDB (`node node_modules/tsx/dist/cli.mjs scripts/bench-a1.ts --runs 50`).

- 5.1.7 had no notification manager, alarm pins or Time Suite bar, so those rows have no 5.1.7 figure.
- Step-by-step Undo is the 5.1.7 path (one `performUndo` per entry), measured on the same data as batch Undo.

| Benchmark | Workload | p50 (ms) | p95 (ms) | Runs |
| --- | --- | ---: | ---: | ---: |
| Notification coalescing | 1 / 5 / 20 / 100 completions in one group, then dismiss | 0.005 / 0.012 / 0.023 / 0.086 | 0.008 / 0.029 / 0.038 / 0.149 | 200 |
| Complete tasks, one operation | 1 / 5 / 20 / 100 tasks | 0.696 / 3.376 / 14.371 / 89.035 | 1.960 / 4.229 / 20.657 / 90.497 | 50 / 50 / 13 / 5 |
| Batch Undo (5.1.8, `performUndoEntries`) | 1 / 5 / 20 entries | 0.675 / 1.624 / 5.155 | 0.944 / 1.896 / 9.601 | 50 / 50 / 13 |
| Step-by-step Undo (5.1.7 path, `performUndo` each) | 1 / 5 / 20 entries | 0.701 / 3.269 / 13.276 | 2.638 / 4.125 / 16.173 | 50 / 50 / 13 |
| `withAlarmPin` | toggle each of 100 pinned alarms off and on | 0.964 | 1.197 | 200 |
| `describePinnedAlarms` | 500 alarms, 100 pinned | 0.207 | 0.339 | 200 |
| `composeTimeBar` | 100 pinned alarms, 20 timers, 5 stopwatches, next alarm | 0.007 | 0.014 | 200 |
| `composeTimeBar` (empty) | nothing eligible: the bar is removed | 0.001 | 0.006 | 200 |
| `placeListbox` (suggestion placement) | 10,000 field positions, keyboard covering 42 % | 0.066 | 0.099 | 200 |

- A burst of 100 completions shows one notification ("100 completed"), with none queued.
- Batch Undo restores the records in one transaction. It takes 1.6 ms for 5 entries against 3.3 ms step by step (about 2× faster), and 5.2 ms for 20 entries against 13.3 ms (about 2.6×).
- The Undo stack keeps the newest 20 entries (`MAX_UNDO_STEPS`). Above 20, the notification offers no Undo, so the 100-task row measures completion only.

Help Center, documentation and later-stage metrics named in the protection assignments do not apply until the stages that build them (`2.4.1A2` onward).

### Prompt 2.4.1A1 CI timings (`5.1.8`, 39 baselines / 8 shards, `npm run ci:timings`)

- **Native CI run (`47916666723` on `47213b6`):** **466 s wall**, `43 min` runner, `10` jobs, queue at most 3 s.
  - Jobs: `preflight` 12 s, `capability-gate` 20 s, `windows-helper-tests` 106 s, `linux-tests` 149 s, `windows-tests` 197 s, signed `android-apk` (`5255`) 200 s, `desktop-windows` 243 s, and `interaction-audit` shards 441, 463 and 465 s.
  - The wall time rises from 5.1.7's 260 s because the interaction audit (new in 5.1.8, 26 configurations in three parallel shards) is now the longest job. It is a release gate, not overhead to remove. The build and test jobs are within 17 s of 5.1.7 (`linux-tests` +13 s, `android-apk` +8 s, `windows-tests` −10 s, `desktop-windows` −17 s).
- **Docker candidate push (`47916666968` on `47213b6`):** **282 s wall**, `32 min` runner, `12` jobs, 3,200 of 3,200 assertions across 39 baselines. The `5.1.7` upgrade measured **11.44 s**, now its scheduling weight in `release/docker-baselines.json`.
- **Image publication (`47919629835`, reusing the verified candidate `47916666968`):** **87 s wall**, `4 min` runner, `4` jobs.
- **Promotion dry run (`47921130215`):** the `promote` job took 48 s.
- The GitHub Actions incident of December 7, 2026 delayed the first candidate's runs. Those runs are excluded here; the [phase record](phases/02.md#ci-recovery-after-the-github-actions-incident-december-7-2026) lists them.

## Prompt 2.4.1 comparison with published 5.1.6 (5.1.7)

Measured December 6, 2026 on Windows 11 x64. These are host-side measurements in isolated headless Chrome profiles over loopback HTTP, not physical Android or Windows hardware.

- **Builds:** the published `5.1.6` production build against the `5.1.7` source build.
- **Data:** the same synthetic fixture (16 records, `scripts/presentation-fixture.ts`). Large-data runs add about 4,687 records over four months and a long note (`--scale 1`).
- **Tool:** [`scripts/bench-presentation.mjs`](../../scripts/bench-presentation.mjs), 5 cold loads per layout (3 for large data), run sequentially: 5.1.6 first, then 5.1.7, per layout.

### Sample data

| Measure | Phone 5.1.6 | Phone 5.1.7 | Advanced 5.1.6 | Advanced 5.1.7 | Computer 5.1.6 | Computer 5.1.7 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold start to first usable screen (ms) | 68.5 | 70.8 | 84.1 | 81.3 | 88.5 | 95.1 |
| Module navigation median (ms) | 11.6 | 11.3 | 17.9 | 16.5 | 18.3 | 17.8 |
| Typing p95, 50 keystrokes (ms) | 8.1 | 8.0 | 8.0 | 8.1 | 8.0 | 8.1 |
| Typing p95 at the end of 60,000 characters (ms) | 10.0 | 8.9 | 11.6 | 11.0 | 11.2 | 11.9 |
| Scrolling frame p95 (ms) | 5.0 | 4.4 | 5.3 | 4.9 | 4.3 | 4.9 |
| Settings Center open (ms) | 10.7 | 10.6 | 14.8 | 14.9 | 18.6 | 18.3 |
| Settings search, one query (ms) | 6.1 | 7.3 | 7.8 | 7.2 | 5.1 | 7.4 |
| Settings page median (ms) | 10.4 | 9.8 | 14.0 | 12.5 | 13.5 | 14.2 |
| Layout Explorer first open (ms) | 17.5 | 14.2 | 21.4 | 19.4 | 20.7 | 19.6 |
| Layout Explorer live preview (ms) | 290.3 | 309.3 | 298.5 | 297.3 | 296.4 | 280.3 |
| App-wide layout switch (ms) | 23.6 | 25.9 | 83.3 | 33.1 | 22.8 | 24.1 |
| Computer panel keyboard resize p50 (ms) | — | — | — | — | 12.0 | 12.0 |
| JS heap after navigation (MB) | 13.3 | 13.4 | 14.6 | 14.6 | 14.9 | 15.2 |
| DOM nodes | 1,172 | 1,189 | 1,768 | 1,785 | 2,006 | 2,023 |
| Idle main-thread task time per 10 s (ms) | 0.5 | 0.5 | 6.4 | 2.9 | 3.9 | 0.5 |
| IndexedDB writes: start-up / 50 keystrokes / 10 s idle | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |

### Large data (4,687 records)

| Measure | Phone 5.1.6 | Phone 5.1.7 | Advanced 5.1.6 | Advanced 5.1.7 |
| --- | ---: | ---: | ---: | ---: |
| Cold start to first usable screen (ms) | 137.7 | 125.0 | 132.7 | 120.0 |
| Module navigation median (ms) | 39.5 | 40.3 | 51.8 | 55.6 |
| Tasks / Chores navigation (ms) | 40.0 / 38.7 | 40.3 / 40.6 | 47.4 / 100.8 | 45.3 / 98.5 |
| Typing p95, 50 keystrokes (ms) | 8.1 | 8.1 | 8.7 | 11.7 |
| Settings Center open (ms) | 31.4 | 26.4 | 31.8 | 34.1 |
| Settings search, one query (ms) | 6.4 | 6.6 | 5.2 | 8.7 |
| Layout Explorer first open (ms) | 31.9 | 31.2 | 35.5 | 38.4 |
| JS heap after navigation (MB) | 21.2 | 21.4 | 22.0 | 22.2 |

### Bundle (`5.1.6` → `5.1.7`)

All shipped JavaScript grew by 27,415 B (`+0.49%`) and CSS by 4,256 B. There are still 41 JS chunks.

| Chunk | Change | Cause |
| --- | ---: | --- |
| `studioShared` (start-up) | +23,143 B | Settings coverage and placement metadata, the ten placement containers (`ModuleSettingsHost`) and 11 more registered settings |
| `index.css` | +4,256 B | Placement containers, recovery links and per-layout tokens (`presentation.css`) |
| `SettingsCenter` (on demand) | +3,509 B | Recovery links and scoped search results |
| `presentationRegistry` and `LayoutExplorer` (on demand) | +884 B | The "Redesign status" row |

The shared arrangements in `src/components/Common/compose/` and their `compose.css` are not imported by any route yet, so they are not in the bundle.

### Core calculations

[`scripts/bench-core.ts`](../../scripts/bench-core.ts) now reproduces the five 2.4-F1 calculations (200 runs each). `5.1.6` measured them with one-off scripts that were not committed. The benchmarked modules and their imports are byte-identical to `5.1.6` (`alarmSchedule.ts`, `alarmVolume.ts`, `recurrence.ts`, `choreEngine.ts`, `temporal.ts`), so these figures are the 5.1.6 code on the reconstructed workload. Differences from the 5.1.6 figures come from the workload reconstruction and the host, not from code changes.

| Benchmark | Workload | 5.1.6 record p50 / p95 | 5.1.7 script p50 / p95 |
| --- | --- | ---: | ---: |
| `computeUpcomingAlarmsInWindow` | 500 alarms, 12 h, `includeSkipped` | 1.202 / 2.205 ms | 1.079 / 1.316 ms |
| `skipAlarmOccurrencePayload` | one skip payload | 0.006 / 0.012 ms | 0.007 / 0.012 ms |
| `computeRoomHealthSummary` | 1,000 chores, 12 rooms, 4 units | 1.264 / 1.462 ms | 1.430 / 1.716 ms |
| `addCalendarIntervalIso` | 10,000 operations, Jan 31 anchor | 4.754 / 4.988 ms | 3.234 / 3.562 ms |
| `planChoreSnooze` | 1,000 chores | 1.331 / 1.733 ms | 1.224 / 1.599 ms |

Later batches compare against the 5.1.7 script figures, which are reproducible: `node node_modules/tsx/dist/cli.mjs scripts/bench-core.ts --runs 200`.

### Reading the results

- **No regression found** in navigation, typing, scrolling, Settings pages, the Layout Explorer, memory, idle CPU or write counts. Large-data Tasks, Chores, Room Health and paging keep their 5.1.5 fixes.
- **Settings search** (one query, one sample per run) rose by about 1–3.5 ms in three of five runs and fell in two. The result list now has 11 more settings and a subtitle per result with module, category, description and scope. Every result stays under one 60 Hz frame (8.7 ms or less).
- **Advanced app-wide layout switch** at 83.3 ms in 5.1.6 was a single-sample outlier; the large-data run measured 31.3 ms.

### Computer cold-startup follow-up: counterbalanced (`cb`) vs 6-block interleaved ABBA (`il-1..6`)

Because the initial 5-load sequential Computer sample showed `88.5 → 95.1 ms`, two follow-up passes (`n = 15` cold loads per build, same `v516/dist` vs `5.1.7` `dist`, entry `3,795,867 → 3,823,349 B` [`+27,482 B` / `+0.72%`]) were run:

1. **Single-block counterbalanced (`cb`, `5.1.7` first then `5.1.6`, `n = 15`/build):** `5.1.6` median **`84.1 ms`** (`DCL 37.7 ms`) vs `5.1.7` median **`91.2 ms`** (`DCL 38.4 ms`), delta **`+7.1 ms` (`+8.4%`)**; settings search `7.0 ms` (`5.1.6`) vs `6.3 ms` (`5.1.7`).
2. **6-block interleaved ABBAAB (`il-1..6`, order `5.1.6, 5.1.7, 5.1.7, 5.1.6, 5.1.6, 5.1.7`, 5 loads/block, `n = 15`/build):** Block medians were `il-1 (5.1.6): 86.8 ms`, `il-2 (5.1.7): 87.7 ms`, `il-3 (5.1.7): 89.4 ms`, `il-4 (5.1.6): 79.8 ms`, `il-5 (5.1.6): 86.1 ms`, `il-6 (5.1.7): 84.0 ms` (each block's first load carried a Chromium cold-JIT spike: `142.4, 142.1, 175.8, 104.6, 144.3, 179.9 ms`). Settings search across blocks: `5.1.6` `[5.9, 6.1, 6.1]` (median `6.1 ms`) vs `5.1.7` `[6.7, 7.6, 5.0]` (median `6.7 ms`, `+0.6 ms`).

| Series (`il-1..6`, pooled) | `n` | Min | Q1 | **Median** | Mean | Q3 | IQR | p90 / p95 | Max | SD | Outliers (`1.5×IQR`) | **Trimmed med (`n = 12`)** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| `5.1.6` (`v516/dist`) | 15 | 71.1 | 78.9 | **86.0 ms** | 110.95 | 99.8 | 20.9 | 143.54 / 211.50 | 368.3 | 74.58 | `142.4, 144.3, 368.3` | **84.75 ms** |
| `5.1.7` (`bench517/dist`) | 15 | 77.6 | 81.75 | **87.7 ms** | 101.99 | 97.5 | 15.75 | 162.32 / 177.03 | 179.9 | 34.52 | `142.1, 175.8, 179.9` | **84.25 ms** |
| Delta (`5.1.7 − 5.1.6`) | — | +6.5 | +2.85 | **+1.7 ms (+1.98%)** | −8.96 | −2.3 | −5.15 | +18.78 / −34.47 | −188.4 | −40.06 | — | **−0.50 ms (−0.59%)** |

- **Statistical note & disposition:** Mann-Whitney `U = 101.0`, `z = −0.477`, `p = 0.6334` (**explicitly not treated as proof of equivalence**). The sequential `+7.1 ms` difference in `cb` did not reproduce under interleaved ABBA blocks; the `+1.7 ms` raw median aligns with `+23,143 B` `studioShared` + `+4,256 B` `index.css` (`+0.72%` eager entry parse), no Computer-specific code changed, and `ModuleSettingsHost` renders zero DOM wrapper nodes when `access !== 'containers'`. No risky speculative optimization is warranted.

### Prompt 2.4.1 CI timings (`5.1.7`, 38 baselines / 8 shards, `npm run ci:timings`)

- **Native CI run (`47726643597` on `3b1353c`):** `preflight` `9 s`, `windows-helper-tests` `107 s`, `linux-tests` `136 s`, signed `android-apk` (`5242`) `192 s`, `windows-tests` `207 s`, `desktop-windows` `260 s`.
- **Docker CI timings (`npm run ci:timings`):**
  - Superseded candidate push `47722480412` (`17af195`): **249 s wall**, `30 min` runner, `12` jobs (`5.1.6` upgrade `11.33 s`).
  - Final candidate push `47726643649` (`3b1353c`): **273 s wall**, `30 min` runner, `12` jobs (`5.1.6` upgrade **`11.18 s`**).
  - Acceptance metadata push `47727698757` (`8555bfc`): **272 s wall**, `29 min` runner, `12` jobs.
  - Accepted candidate reuse publish `47727722761` (`8555bfc`, reusing `47726643649`): **56 s wall**, `4 min` runner, `4` jobs.
  - Verified promotion dry run `47727957687` (`41 s`) & real promotion `47728088930` (`42 s`).
  - Rolling medians: Docker `push` **`261.5 s` wall** (`30.5 min` runner, `n = 12`); Docker `workflow_dispatch` publish **`64.0 s` wall** (`4 min` runner, `n = 2`).

## Prompt 2.4-F1 core calculation and CI timings (5.1.6)

Measured December 6, 2026 on Windows 11 x64 (`tsx` micro-benchmarks on release commit `d50818a`, host-side, not physical Android hardware). Event-driven native Android scheduling (`PlanadayUpcomingAlarmNotifier` scheduling a single `AlarmManager.RTC` transition at `nextUpcomingTransitionMs`) replaces the legacy 30-second foreground JS `setInterval` for slot `910004` whenever `hasNativeAlarmLedger()` is true.

| Benchmark | Workload | `p50` | `p95` |
| --- | --- | ---: | ---: |
| `computeUpcomingAlarmsInWindow` | 500 alarms, 12-hour window, `includeSkipped: true` | **1.202 ms** | **2.205 ms** |
| `skipAlarmOccurrencePayload` | Single occurrence skip payload construction | **0.006 ms** | **0.012 ms** |
| `computeRoomHealthSummary` | 1,000 chores, 12 rooms, 4 units (`days`/`weeks`/`months`/`years`) | **1.264 ms** | **1.462 ms** |
| `addCalendarIntervalIso` | 10,000 UTC calendar operations (`Jan 31` anchor clamping) | **4.754 ms** | **4.988 ms** |
| `planChoreSnooze` | 1,000 chores (global + per-chore overrides) | **1.331 ms** | **1.733 ms** |

- **Production bundle (`5.1.6`):** `dist/assets` = `45` files (`7,031,145` B total; lazy `TimeSuiteSettings` chunk `12,287` B). Passes `npm run verify:bundle` with `0` errors.
- **Native CI run (`47707297433` on `d50818a`):** `preflight` `6 s`, `windows-helper-tests` `91 s`, `linux-tests` `127 s`, signed `android-apk` (`5231`) `154 s`, `windows-tests` `226 s`, `desktop-windows` `258 s`.
- **Docker CI timings (`npm run ci:timings`, 37 baselines / 8 shards):**
  - Candidate push `47707297351` (`d50818a`): **240 s wall**, `32 min` runner, `12` jobs (`5.1.5` upgrade measured **`9.29 s`**).
  - Accepted candidate publish `47709168524` (`f067d27`, reusing `47707297351`): **72 s wall**, `4 min` runner, `4` jobs.
  - Metadata push runs: `47709147570` (`f067d27`, `257 s` wall), `47709723452` (`9ce6750`, `266 s` wall).
  - Verified promotion `47709822812`: **42 s**.
  - Rolling medians reported by `npm run ci:timings`: Docker push `266.5 s` wall (`29 min` runner, `n = 10`); Docker `workflow_dispatch` publish `64.5 s` wall (`4 min` runner, `n = 2`).
- **Not measured here:** Real Android physical-device Doze / overnight battery impact remains pending owner physical-device testing.

## Prompt 2.4 presentation, bundle and startup comparison (5.1.5 vs published 5.1.4)

Measured December 6, 2026 on Windows 11 x64 in isolated headless Chrome profiles over loopback HTTP using [`scripts/bench-presentation.mjs`](../../scripts/bench-presentation.mjs) against the published `5.1.4` production build and the `5.1.5` production build on identical built-in sample data (`16` records) and a scaled collection (`4,687` records spread across 4 months + a 600-paragraph note). These are host-side browser measurements, not physical Android or Windows hardware baselines.

### Bundle size (`5.1.4` → final `5.1.5`, after lazy `presentationRegistry` split)

| Scope | `5.1.4` raw / gzip (level 9) | `5.1.5` pre-split raw / gzip | `5.1.5` final raw / gzip | Delta vs `5.1.4` |
| --- | ---: | ---: | ---: | ---: |
| Entry / start-up chunks (JS + CSS in `index.html`) | `3,458.6 KiB` / `1,113.4 KB` | `3,711.7 KiB` / `1,191.6 KB` (`+7.3%` raw) | **`3,670.1 KiB` / `1,176.7 KB`** | `+211.5 KiB` (`+6.1%` raw) / `+63.3 KB` (`+5.7%` gz) |
| All shipped JS + CSS (42 JS chunks + CSS) | `5,170.5 KiB` / `1,595.8 KB` | `5,562.3 KiB` / `1,715.7 KB` | **`5,562.9 KiB` / `1,715.9 KB`** | `+392.4 KiB` (`+7.6%` raw) / `+120.1 KB` (`+7.5%` gz) |

- **What accounts for the growth:** `studioShared.js` `+124.4 KiB` raw (`PhoneKit`, module frames, layout preferences/profiles, action/widget/settings/surface registries — reduced by **`−41.6 KiB` raw / `−14.5 KiB` gz** after splitting `presentationRegistry.ts` out of eager `studioShared` in `vite.config.ts`); `appCore.js` `+49.5 KiB` (`GameMenuShell`, `ComputerShell`, `ShellParts`, `ShellWidgets`); `calendarPlan.js` `+46.6 KiB` (Tasks, Chores, Goals, Habits Phone screens); `todaySpread.js` `+9.3 KiB`; `kitchenLife.js` `+8.9 KiB`; `mindTime.js` `−12.3 KiB` (Time Suite settings moved out); CSS `+39.4 KiB` (`index.css` `+27.1 KiB`, `studioShared.css` `+12.3 KiB`).
- **Loaded on demand (not in start-up preload):** `SettingsCenter` (`48.8 KiB`), `presentationRegistry` (`41.6 KiB`, moved out of `studioShared`), `LayoutExplorer` (`28.5 KiB`), and `TimeSuiteSettings` (`9.3 KiB`). Both Android and Windows ship these assets inside the local package, so size affects parse time rather than network download.

### Repeated 15-cold-load startup measurements (`bench5` pre-split & `bench6` post-split)

Cold-load `firstUsableScreenMs` (`Today`, sample data, `n = 15` per series). Both `5.1.4` and `5.1.5` occasionally exhibit `~362–382 ms` single-load outliers (`1.5 × IQR` rule).

| Pass / Configuration | `n` | DCL med | Min | Q1 | **Median** | Mean | Q3 | IQR | p90 / p95 | Max | SD | Outliers (`1.5×IQR`) | Trimmed med |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| `bench5` `5.1.4` Phone (seq #1) | 15 | 41.0 ms | 67.2 | 72.1 | **83.2 ms** | 84.8 | 87.3 | 15.3 | 91.6 / 112.1 | 154.1 | 20.9 | `154.1` (`n=14`) | 82.4 ms |
| `bench5` `5.1.5` Phone pre-split (seq #2) | 15 | 40.7 ms | 68.0 | 70.4 | **72.0 ms** | 93.9 | 78.0 | 7.5 | 84.5 / 172.9 | 374.5 | 77.8 | `374.5` (`n=14`) | 71.8 ms |
| `bench5` `5.1.4` Advanced (seq #3) | 15 | 34.5 ms | 65.1 | 70.0 | **76.4 ms** | 100.7 | 84.3 | 14.2 | 137.1 / 227.9 | 365.2 | 77.4 | `169.0, 365.2` (`n=13`) | 74.5 ms |
| `bench5` `5.1.5` Advanced pre-split (seq #4) | 15 | 43.0 ms | 79.7 | 86.8 | **99.9 ms** | 99.0 | 106.6 | 19.8 | 115.3 / 121.8 | 130.2 | 14.2 | none (`n=15`) | 99.9 ms |
| `bench5` `5.1.5` Computer pre-split (seq #5) | 15 | 44.8 ms | 85.3 | 90.2 | **101.6 ms** | 106.6 | 106.8 | 16.6 | 132.7 / 155.8 | 184.1 | 25.9 | `143.7, 184.1` (`n=13`) | 96.8 ms |
| `bench6` `5.1.5` Advanced **final** (rev #1) | 15 | 42.6 ms | 73.6 | 76.6 | **80.4 ms** | 86.5 | 88.6 | 12.0 | 95.6 / 113.6 | 147.4 | 18.3 | `147.4` (`n=14`) | 80.1 ms |
| `bench6` `5.1.4` Advanced **final** (rev #2) | 15 | 36.3 ms | 67.7 | 72.9 | **77.0 ms** | 115.9 | 86.3 | 13.4 | 253.8 / 365.4 | 371.4 | 102.2 | `362.8, 371.4` (`n=13`) | 76.7 ms |
| `bench6` `5.1.5` Phone **final** (rev #3) | 15 | 40.9 ms | 68.3 | 71.3 | **77.9 ms** | 135.7 | 84.7 | 13.4 | 370.9 / 374.3 | 381.6 | 123.7 | `370.7, 371.1, 381.6` (`n=12`) | 76.2 ms |

- **Interpretation & statistical checks (two-sided Mann-Whitney U, non-parametric):**
  - Earlier 5-load runs (`bench2`–`bench4`) showed `5.1.5` Advanced `+3.9` to `+10.6 ms` over `5.1.4` (`75.2→79.8`, `74.2→78.1`, `77.8→88.4 ms`) and Phone nearly flat (`73.2→76.5`, `74.6→74.8`, `73.3→75.9 ms`).
  - In `bench5` (pre-split, sequential), Phone `5.1.5` median was `−11.2 ms` (`−13.5%`, `U = 74`, `p = 0.1103`), while Advanced `5.1.5` was `+23.5 ms` (`+30.8%`, `U = 39`, `z = −3.05`, `p = 0.0023`; DCL `+8.5 ms`) and Computer `5.1.5` was `+25.2 ms` vs `5.1.4` Advanced (`+1.7 ms` vs `5.1.5` Advanced, `p = 0.4679`). Note `bench5` ran sequentially rather than interleaved, so host drift could amplify part of the difference.
  - Code inspection found `src/core/registry/presentationRegistry.ts` (`62.9 KB` source, `41.6 KiB` minified) was imported solely by lazy `LayoutExplorer.tsx` yet pulled into the eager `studioShared` startup chunk by `vite.config.ts`. After splitting it out, counterbalanced `bench6` (`5.1.5` first, then `5.1.4`) measured Advanced `5.1.5` at **`80.4 ms` vs `77.0 ms`** (`+3.4 ms`, `+4.4%`, trimmed `+3.4 ms`, DCL `+6.3 ms`; `U = 86.5`, `z = −1.08`, `p = 0.2808` — consistent with the remaining `+6.1%` eager entry bundle parse cost for `GameMenuShell`/`ComputerShell`/registries and no longer statistically distinguishable at `n = 15`). `Layout Explorer` first open stayed fast (`15.1 ms` Phone / `21.0 ms` Advanced / `32.6 ms` at 4,687 records) because `SettingsCenter` preloads it on idle via `lazyWithPreload`.

### Sample-data matrix (`bench4`, 16 records, `n = 5` runs)

| Measure | `5.1.4` Phone | `5.1.5` Phone | `5.1.4` Advanced | `5.1.5` Advanced | `5.1.5` Computer |
| --- | ---: | ---: | ---: | ---: | ---: |
| Module navigation (median, 12 views × 3) | 14.3 ms | 12.4 ms | 17.0 ms | 17.3 ms | 18.3 ms |
| JS heap after full round (post-GC) | 13.5 MB | 13.2 MB | 14.0 MB | 14.4 MB | 15.0 MB |
| DOM nodes / listeners | 1,027 / 343 | 1,178 / 353 | 1,541 / 418 | 1,767 / 368 | 2,015 / 391 |
| Idle main-thread time (per 10 s) | 6.8 ms | 0.4 ms | 6.8 ms | 6.9 ms | 0.5 ms |
| Guide scroll frame p50 / p95 (over 50 ms) | 4.2 / 4.7 ms (0) | 4.2 / 4.9 ms (0) | 4.2 / 5.2 ms (0) | 4.2 / 4.7 ms (0) | 4.2 / 4.4 ms (0) |
| Typing 50 chars p50 / p95 / max | 7.9 / 8.0 / 9.0 ms | 8.0 / 8.0 / 9.3 ms | 7.9 / 8.1 / 9.1 ms | 8.0 / 8.1 / 9.0 ms | 7.7 / 8.0 / 9.6 ms |
| Typing after 60,000 chars p50 / max | 9.5 / 12.0 ms | 8.0 / 11.2 ms | 8.0 / 12.2 ms | 8.2 / 13.0 ms | 8.0 / 11.0 ms |
| Settings open / search / page med | 10.3 / 6.8 / 10.3 ms | 10.1 / 5.5 / 10.7 ms | 18.3 / 7.2 / 13.4 ms | 14.9 / 8.1 / 13.5 ms | 15.1 / 8.1 / 14.4 ms |
| Layout Explorer 1st / later / Compare | — | 17.7 / 15.1 / 11.8 ms | — | 18.8 / 16.6 / 15.4 ms | 18.7 / 18.0 / 12.9 ms |
| Sandboxed live preview frame load | — | 324.5 ms | — | 296.3 ms | 322.4 ms |
| Whole-app layout switch / back | — | 26.1 / 20.9 ms | — | 121.1 / 20.8 ms | 91.5 / 37.3 ms |
| Module own layout change / open (`tasks→simple`) | — | 16.2 / 11.7 ms | — | 16.7 / 16.8 ms | 16.7 / 15.7 ms |
| Mixed-layout nav median (3 overrides) | — | 12.2 ms | — | 15.7 ms | 17.5 ms |
| Profile apply / sidebar keyboard resize p50 | — | 16.2 ms / — | — | 64.8 ms / — | 67.2 ms / 12.0 ms |
| IndexedDB writes (start / 36 nav / idle / typing) | 1 / 2 / 0 / 0 | 1 / 2 / 0 / 0 | 1 / 2 / 0 / 0 | 1 / 2 / 0 / 0 | 1 / 18\* / 0 / 0 |

\*In Computer Mode, `16` of the `18` navigation IDB writes are intentional `settings:device-prefs` updates persisting the open module tabs and remembered tab view (`UX-24-I3`). Zero writes occur while idle or typing in every mode.

### Large-dataset matrix (4,687 records, `bench4` & final `bench6` Phone re-check)

| Measure | `5.1.4` Phone (`bench4`) | `5.1.5` Phone unopt (`bench3`) | `5.1.5` Phone (`bench4`) | `5.1.5` Phone **final** (`bench6`) | `5.1.4` Adv (`bench4`) | `5.1.5` Adv (`bench4`) | `5.1.5` Comp (`bench4`) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Startup DCL / first usable | 42.2 / 117.6 ms | 48.1 / 128.5 ms | 41.4 / 122.9 ms | **39.3 / 122.6 ms** | 36.3 / 118.0 ms | 48.1 / 123.1 ms | 41.8 / 123.9 ms |
| Nav median (12 views × 3) | 41.0 ms | 42.5 ms | 37.2 ms | **39.4 ms** | 51.2 ms | 46.2 ms | 43.9 ms |
| `today` | 40.2 ms | — | 38.9 ms | 46.7 ms | 44.0 ms | 46.2 ms | 43.9 ms |
| `tasks` | 40.1 ms | **106.2 ms** | 37.4 ms | **44.2 ms** | 44.9 ms | 43.0 ms | 42.1 ms |
| `chores` | 80.6 ms | 49.2 ms | 37.2 ms | **37.8 ms** | 100.2 ms | 96.2 ms | 102.1 ms |
| `goals` / `habits` | 82.2 / 50.1 ms | — | 30.6 / 34.2 ms | **33.1 / 39.4 ms** | 93.4 / 56.6 ms | 99.4 / 59.4 ms | 93.9 / 52.0 ms |
| `shopping` | 32.5 ms | — | 31.3 ms | **28.2 ms** | 42.2 ms | 40.8 ms | 29.8 ms |
| `pantry` (slowest, unchanged) | 117.8 ms | 114.4 ms | 120.9 ms | 119.3 ms | 134.6 ms | 164.4 ms† | 130.9 ms |

- **Regressions caught and resolved in 2.4:**
  1. **First Settings Center page flash (`306 ms → 27–28 ms`):** React held a Suspense fallback ~300 ms even when the `SettingsView` chunk was already in the startup graph. Fixed with `lazyWithPreload` (`src/components/Common/lazyWithPreload.tsx`) and idle preloading of `LayoutExplorer` and per-module settings panels (`settingsViewLoader.ts`, `SettingsCenter.tsx`, `ModuleSettingsAccess.tsx`).
  2. **Phone Tasks large-dataset regression (`106.2 ms → 37.4–44.2 ms`):** Fixed cached UTC `Intl.DateTimeFormat` formatting for ISO dates (`src/core/temporal.ts`), cached `phoneDayLabel` per `(todayIso, dateIso)` (`PhoneKit.tsx`), and `Show more` pagination (`30` per section) on Tasks `Overdue` / `Earlier` / `Today` / `Search results` and Chores `Overdue` / `Due today` / `Upcoming` / single `Room` / `All` (`100` per section).
  3. **Eager `presentationRegistry` bundle split (`−41.6 KiB` raw / `−14.5 KiB` gz):** Moved `presentationRegistry.ts` into its own lazy chunk (`vite.config.ts`).
- †`pantry` (only 2 `data-action` markers added since `5.1.4`) varied between `125–164 ms` across repeated runs of both `5.1.4` (`134.6–148.2 ms`) and `5.1.5` (`129.5–164.4 ms`); not a Prompt 2.4 regression.
- **Not measured here:** Large music libraries require a live music server (`src/modules/music` and `src/core/offlineMusic.ts` are unchanged since `5.1.4`; see Prompt 1.7/1.8/1.10F baselines below). Physical Android 17 and Windows 11 timing remains part of pending owner acceptance.

### CI and release timings (5.1.5)

Measured December 6, 2026 on GitHub-hosted runners via `npm run ci:timings -- --limit 10` and Actions job timestamps (36 historical baselines in `release/docker-baselines.json` during candidate build, 8 verification shards, 2,966 assertions).

| Workflow / run | Event | Commit | Wall time | Runner minutes | Outcome |
| --- | --- | --- | ---: | ---: | --- |
| [Docker verify `47692002373`](https://github.com/Iceessence/Planaday/actions/runs/47692002373) | `push` | `0f21e9c` | 254 s | 28 min (12 jobs) | Passed (2,966/2,966, 36 baselines; `5.1.4` measured `11.392 s`) |
| [Docker publish `47693783575`](https://github.com/Iceessence/Planaday/actions/runs/47693783575) | `workflow_dispatch` (reuse) | `6b519c4` (source `0f21e9c`) | 57 s | 4 min (4 jobs) | Passed (published `sha256:85083dd4…`, anonymous pull verified) |
| [Native `47692002355`](https://github.com/Iceessence/Planaday/actions/runs/47692002355) | `push` | `0f21e9c` | 219 s (`desktop-windows` 211 s slowest) | 6 parallel jobs | Passed (`preflight` 7 s, `windows-helper-tests` 97 s, signed `android-apk` 148 s, `linux-tests` 154 s, `windows-tests` 205 s, `desktop-windows` 211 s) |
| Promote [dry run `47694158706`](https://github.com/Iceessence/Planaday/actions/runs/47694158706) · [real `47694347941`](https://github.com/Iceessence/Planaday/actions/runs/47694347941) | `workflow_dispatch` | `78a844d` | 49 s · 56 s | 1 min each | Passed (Verified sequence 11) |

Rolling medians across recent passing Docker runs (`npm run ci:timings -- --limit 10`): `push` wall **267 s** (29 runner min, `n = 9`); `workflow_dispatch` reuse-publication wall **57 s** (4 runner min, `n = 1`).

## Prompt 2.3 input latency and CI timings (5.1.4)

### Input latency and responsive accessibility (Chromium CDP on built `5.1.4` `dist/`)

Measured December 5, 2026 on Windows 11 x64 against the production Vite bundle (`dist/`) over loopback HTTP via real Chrome DevTools Protocol (`Input.dispatchKeyEvent` + double `requestAnimationFrame` paint settlement). These are host-side browser measurements, not physical Android hardware measurements.

| Measure | Observed (`5.1.4`) | Notes |
| --- | ---: | --- |
| 50-char rapid typing (`Chore name`, keystroke-to-paint `p50` / `p95` / `max`) | `33.2–33.3 ms` / `34.2–34.3 ms` / `34.6–34.7 ms` | Two 60 Hz animation frames; 0 dropped chars, 0 remounts, 0 console/page errors |
| Per-keystroke canonical IndexedDB writes while typing (`tests/inputPerformance23.test.tsx`) | `0` | Canonical record writes happen only on explicit commit/blur/pause; concurrent Dexie remote sync leaves active edits intact (`local 25` survives `remote 7` on 120-chore live fixture) |
| Long-document middle insertion (`12,000+` chars) | `0` dropped chars / `0` caret jumps | Verified in `tests/inputPerformance23.test.tsx` (`SafeTextarea` / `useBufferedText`) |
| `prefers-reduced-motion: reduce` | `0.01 ms` transitions, `scroll-behavior: auto` | Verified computed `animationDuration`, `transitionDuration` (`1e-05s`), and `scrollBehavior: auto` |
| Horizontal overflow across 12 viewports (`320`–`3840` px) + `150%` / `200%` text scaling | `0 px` everywhere | Verified at `390×844` and `1440×900` at both `150%` and `200%` text scale |

### CI and release timings (5.1.4)

Measured December 5, 2026 on GitHub-hosted runners via `npm run ci:timings` and Actions job API timestamps (35 historical baselines in `release/docker-baselines.json` during candidate build, 8 verification shards, 2,888 assertions).

| Workflow / run | Event | Commit | Wall time | Runner minutes | Outcome |
| --- | --- | --- | ---: | ---: | --- |
| [Docker verify `47616285952`](https://github.com/Iceessence/Planaday/actions/runs/47616285952) | `push` | `e17f1b8` | 243 s | 30 min (12 jobs) | Passed (2,888/2,888, 35 baselines; `5.1.3` measured `13.615 s`) |
| [Docker publish `47617631601`](https://github.com/Iceessence/Planaday/actions/runs/47617631601) | `workflow_dispatch` (reuse) | `75edba0` (source `e17f1b8`) | 56 s | 4 min (4 jobs) | Passed (published `sha256:37837be2…`; earlier dispatch `47617538219` hit transient HTTP 502) |
| [Docker push `47617522267`](https://github.com/Iceessence/Planaday/actions/runs/47617522267) | `push` | `75edba0` | 248 s | 27 min (12 jobs) | Passed |
| [Docker push `47617947933`](https://github.com/Iceessence/Planaday/actions/runs/47617947933) | `push` | `12c8d2e` | 256 s | 28 min (12 jobs) | Passed |
| [Native `47616285923`](https://github.com/Iceessence/Planaday/actions/runs/47616285923) | `push` | `e17f1b8` | 254 s (`desktop-windows` 246 s slowest) | 6 parallel jobs | Passed (`preflight` 7 s, `windows-helper-tests` 99 s, `linux-tests` 154 s, signed `android-apk` 187 s, `windows-tests` 196 s, `desktop-windows` 246 s) |
| Promote dry runs [`47617952007`](https://github.com/Iceessence/Planaday/actions/runs/47617952007) / [`47618074874`](https://github.com/Iceessence/Planaday/actions/runs/47618074874) · [real `47618211190`](https://github.com/Iceessence/Planaday/actions/runs/47618211190) | `workflow_dispatch` | `12c8d2e` | 35 s / 44 s · 43 s | 1 min each | Passed (Verified sequence 10) |

Rolling medians across recent passing Docker runs (`npm run ci:timings`): `push` wall **254 s** (28 runner min, `n = 10`); `workflow_dispatch` reuse-publication wall **64 s** (4 runner min, `n = 2`).

## Prompt 2.2 CI and release timings (5.1.3)

Measured December 5, 2026 on GitHub-hosted runners via `npm run ci:timings -- --limit 10` and Actions job API timestamps (34 historical baselines in `release/docker-baselines.json`, 8 verification shards, 2,810 assertions).

| Workflow / run | Event | Commit | Wall time | Runner minutes | Outcome |
| --- | --- | --- | ---: | ---: | --- |
| [Docker verify `47606114879`](https://github.com/Iceessence/Planaday/actions/runs/47606114879) | `push` | `e89ac07` | 263 s | 26 min (12 jobs) | Passed (2,810/2,810, 34 baselines; `5.1.2` measured `11.368 s`) |
| [Docker publish `47610489727`](https://github.com/Iceessence/Planaday/actions/runs/47610489727) | `workflow_dispatch` (reuse) | `f9af0d7` (source `e89ac07`) | 72 s | 4 min (4 jobs) | Passed (published `sha256:6f7a149a…`) |
| [Docker push `47610698768`](https://github.com/Iceessence/Planaday/actions/runs/47610698768) | `push` | `e857a6c` | 289 s | 29 min (12 jobs) | Passed |
| [Native `47606114904`](https://github.com/Iceessence/Planaday/actions/runs/47606114904) | `push` | `e89ac07` | 278 s (`desktop-windows` slowest) | 6 parallel jobs | Passed (`preflight` 8 s, `windows-helper-tests` 90 s, `linux-tests` 143 s, signed `android-apk` 150 s, `windows-tests` 175 s, `desktop-windows` 278 s) |
| [Promote dry run `47610702511`](https://github.com/Iceessence/Planaday/actions/runs/47610702511) / [real `47610782752`](https://github.com/Iceessence/Planaday/actions/runs/47610782752) | `workflow_dispatch` | `e857a6c` | 52 s / 37 s | 1 min each | Passed (Verified sequence 9) |

Rolling medians across recent passing Docker runs: `push` wall **261.0 s** (28 runner min, `n = 10`); `workflow_dispatch` reuse-publication wall **72.0 s** (4 runner min, `n = 1`).

## Prompt 2.1 CI and release timings (5.1.2)

Measured December 5, 2026 on GitHub-hosted runners via `npm run ci:timings -- --limit 10` (33 historical baselines in `release/docker-baselines.json`, 8 verification shards, 2,732 assertions).

| Workflow / run | Event | Commit | Wall time | Runner minutes | Outcome |
| --- | --- | --- | ---: | ---: | --- |
| [Docker verify `47583493305`](https://github.com/Iceessence/Planaday/actions/runs/47583493305) | `push` | `1de83ee` | 257 s | 30 min (12 jobs) | Passed (2,732/2,732, 33 baselines) |
| [Docker publish `47584719013`](https://github.com/Iceessence/Planaday/actions/runs/47584719013) | `workflow_dispatch` (reuse) | `cf6a221` (source `1de83ee`) | 71 s | 4 min (4 jobs) | Passed (published `sha256:ba97f679…`) |
| [Docker push `47585011072`](https://github.com/Iceessence/Planaday/actions/runs/47585011072) | `push` | `8a22f15` | 287 s | 28 min (12 jobs) | Passed |
| [Native `47583493302`](https://github.com/Iceessence/Planaday/actions/runs/47583493302) | `push` | `1de83ee` | 254 s (`desktop-windows` slowest) | 6 parallel jobs | Passed (`preflight` 8 s, `windows-helper-tests` 103 s, `windows-tests` 135 s, `linux-tests` 139 s, signed `android-apk` 147 s, `desktop-windows` 254 s) |
| [Promote dry run `47585014238`](https://github.com/Iceessence/Planaday/actions/runs/47585014238) / [real `47585107681`](https://github.com/Iceessence/Planaday/actions/runs/47585107681) | `workflow_dispatch` | `8a22f15` | 51 s / 60 s | 1 min each | Passed (Verified sequence 8) |

Rolling medians across recent passing Docker runs: `push` wall **259.0 s** (27 runner min, `n = 10`); `workflow_dispatch` reuse-publication wall **78.5 s** (4 runner min, `n = 2`).

## Prompt 1.10G CI and release engineering

Measured December 4, 2026 on GitHub-hosted runners with `npm run ci:timings` ([script](../../scripts/ci/workflow-timings.mjs)), which reads job and step timestamps from the Actions API. Wall time runs from the first job's start to the last job's end. Runner minutes are per job, rounded up. Standard hosted runners are free for this public repository. Single runs carry hosted-runner variance: the same 8-worker verification took 115–137 s across five runs.

### Docker workflow

| Measure | Before (one sequential job) | After (Prompt 1.10G) |
| --- | --- | --- |
| Push run: test, build and verify | Median **981 s** (n = 7), 16–18 runner minutes | **245 s** (`5fbaf8d`), 253 s, 278 s and 318 s on the other passing push runs; 24–27 runner minutes |
| Verifying an existing image | Not possible separately | Gate passed after **155 s** at 8 workers. The run took 174 s because the parallel application-suite job finished last. |
| Application suite before the image | 128–154 s, in series before the build | 128–159 s, in parallel with the build (off the critical path) |
| Image build | 59–63 s (plain build, no cache) | 72 s without a cache. With the BuildKit Actions cache it took 106–112 s cold and 76 s warm, so the cache was removed (see below). |
| Historical image pulls | Inside the 710–758 s test step, one runner, 26 images | Per shard, by digest, in parallel: candidate load plus pulls took 13–40 s per shard (108 s for all 26 images on one runner) |
| Historical verification | 710–758 s for 26 images | Verify phase of 120–137 s for 27 images at 8 workers; 115 s for 26 |
| Candidate transfer | None (same job) | Save and compress 3–4 s, upload 3–4 s, download 3–83 s per shard (usually under 15 s) |
| Aggregation gate | None | 7–12 s |
| Publication and anonymous pull | 8 s and 6 s | Same steps. Not run in this batch, because no application release was made. |

The sequential verifier itself is faster too. With one worker, the same 2,111 checks ran in 482 s, compared with the old 710–758 s step. Readiness is now polled every 200 ms (server health) and 250 ms (container health) instead of every 1 s and 1.5 s, within the same 60 s and 90 s limits.

### Worker benchmark (same image, verification only)

All five runs verified the published 5.0.29 image (`sha256:97eabec6…`) against 26 historical images. The image was pulled by digest, so no build ran. Every run executed the same 2,111 distinct checks, plus the three candidate-identity checks repeated on each additional shard.

| Workers | Run | Verify phase | Gate passed | Runner minutes | Checks executed |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | [47410430315](https://github.com/Iceessence/Planaday/actions/runs/47410430315) | 597 s | 644 s | 15 | 2,111 |
| 4 | [47412292033](https://github.com/Iceessence/Planaday/actions/runs/47412292033) | 190 s | 223 s | 19 | 2,120 |
| 6 | [47412297793](https://github.com/Iceessence/Planaday/actions/runs/47412297793) | 146 s | 199 s | 21 | 2,126 |
| 8 | [47410434717](https://github.com/Iceessence/Planaday/actions/runs/47410434717) | 115 s | 155 s | 21 | 2,132 |
| 12 | [47411773327](https://github.com/Iceessence/Planaday/actions/runs/47411773327) | 86 s | 115 s | 28 | 2,144 |

**The default stays at 8 workers.** Each shard carries 22–45 s of fixed overhead inside its job (checkout, candidate download, load and baseline pulls), and the gate adds 7–12 s. Going from 8 to 12 workers saved 29 s of verify phase (40 s to the gate) for 7 more runner minutes. A push starts the Docker and native workflows together; at 8 workers they need 18 concurrent jobs, and at 12 they would need 22, more than the Free plan's limit of about 20, so jobs would queue. Shards are balanced by each image's measured duration (5.0.2–5.0.9 take 30–35 s each; later images 10–13 s; the new-install and lifecycle scenario 20 s), stored in `release/docker-baselines.json`. The plan's total is 515 s of verifier work.

**Layer cache, measured and removed.** The image's dependency layers depended on the per-commit revision argument, so no layer was ever reused. With that fixed, fetching the two cached `npm ci` layers from the Actions cache still took longer than running both installs in parallel (about 7–10 s). Exporting the cache added 8–75 s, and the web build that dominates the time (32–36 s) changes with every commit. The image is built without a cache. It is still built once, from `git archive` of the source commit, and never rebuilt for publication.

### Native workflow

| Measure | Before | After |
| --- | --- | --- |
| Push run | Median **474 s** (n = 2 passing of the last 10; most failed on the Windows timeouts recorded in known issues) | **273 s** (`574a7b9`) and **283 s** (`e3aeb9d`, with the separate helper-test job), all jobs passed; 15–17 runner minutes |
| Structure | Two jobs, each running the complete suite before its own build | Configuration preflight (9 s), then Linux tests (102 s), Windows tests (180–201 s), the Windows update-helper tests (114 s, in a separate job since `e3aeb9d`), the Android APK (169–203 s) and the Windows portable (259 s), all in parallel |
| Android APK | 250–324 s, including the suite (102–131 s) and the Gradle build (122–181 s) | 203 s with no suite inside; Gradle build 119 s using the Gradle cache |
| Windows portable | 400–604 s, including the suite (169–360 s), packaging (144–180 s) and the start check (38–65 s) | 259–288 s, with no suite inside: bundle 54–61 s, packaging 132–143 s, then the start check |

### Promotion dry run

Before: median 55 s (n = 9). After: 45 s ([47408058574](https://github.com/Iceessence/Planaday/actions/runs/47408058574), including the new APK policy check). The work is unchanged, so this is runner variance, not an improvement.

### Monitoring

`npm run release:status` reconstructs a release's state from Git, Actions, releases, GHCR and the channel in one call. `npm run release:wait` blocks once on a run instead of polling. Each verification run writes `docker-verification-summary` (JSON and Markdown in the step summary). No AI-usage savings are claimed, because they were not measured.

## Prompt 1.10F Media3 1.11.1 latency recovery — interleaved A/B/C/D/E comparison (5.0.29)

Measured December 4, 2026 on the same Android 17 AOSP emulator (`emulator-5604`, API 37, 44.1 kHz production FLAC on a 48 kHz mixer) using a 3-round counterbalanced interleaved harness (`n = 30` local/cached trials per build, `n = 8` uncached LAN/Tailscale IP trials per build; raw log in private `110f-evidence/planaday-110f-interleaved-abcde.jsonl`).

Builds compared:
- **A (`5.0.26` ref):** Media3 1.5.1, `bufferMs = 363`.
- **B (`5.0.27` ref):** Media3 1.11.1 upstream defaults, `bufferMs = 500`, `LOCAL_PRELOAD` off.
- **C:** Media3 1.11.1 + `4x` adaptive PCM buffer (`363 ms`), `LOCAL_PRELOAD` off.
- **D:** Media3 1.11.1 + `4x` adaptive PCM buffer (`363 ms`), `LOCAL_PRELOAD` on (`2000 ms`).
- **E (`5.0.29` shipped):** Media3 1.11.1 + `AudioOnlyRenderersFactory` + `4x` adaptive PCM buffer (`363 ms`) + Android 12+ `100 ms` `AudioTrack.setStartThresholdInFrames` + audio-only `isReadyForDecoding()` + conditional `pause()` + `LOCAL_PRELOAD` removed.

Root cause established via Media3 1.5.1 vs 1.11.1 bytecode disassembly: (1) `DefaultAudioTrackBufferSizeProvider` switched from `4x minBufferSize` (`363 ms`) to fixed `500 ms`, driving p95 spikes (`185 → 392 ms`); (2) `MediaCodecAudioRenderer.isReady()` dropped `super.isReady()` (`isReadyForDecoding()`), shifting `STATE_READY` / `AudioTrack.play()` 11–17 ms later; (3) `AudioTrackPositionTracker.getCurrentPositionUs()` added `!audioTimestampPoller.isWaitingForAdvancingTimestamp()` gating `onAudioPositionAdvancing(playoutStartSystemTimeMs)`, deferring callback arrival (`firstAudioMs`) by ~27–32 ms after actual audio playout began while passing the backdated `playoutStartSystemTimeMs` (`playoutStartMs`).

| Operation | Trials | A (`5.0.26` M3 1.5.1) med (p95) | B (`5.0.27` M3 1.11.1) med (p95) | C (`363 ms`, no preload) med (p95) | D (`363 ms`, preload) med (p95) | E (`5.0.29` shipped) `firstAudioMs` med (p95) | E (`5.0.29` shipped) `playoutStartMs` med (p95) | E stages `rdy / trk / dec` med |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Warm downloaded startup | 30 | 154 (249) | 189 (280) | 181.5 (303) | 183.5 (278) | 175.5 (265) | **149 (248)** | 57.5 / 72 / 52.5 |
| Warm cached startup | 30 | 161.5 (183) | 183 (216) | 185 (208) | 185.5 (207) | 180 (195) | **150 (164)** | 63.5 / 79 / 58 |
| Cached seek | 30 | 116.5 (127) | 132.5 (142) | 133 (147) | 137 (151) | 124.5 (142) | **94.5 (112)** | 18 / 33 / — |
| Cached switch | 30 | 176 (188) | 194 (214) | 191.5 (223) | 201.5 (232) | 192 (215) | **160.5 (188)** | 84.5 / 96 / — |
| Uncached LAN | 8 | 791.5 (812) | 803 (849) | 819 (886) | 812.5 (871) | 795.5 (820) | **768.5 (793)** | 660 / 696 / — |
| Uncached Tailscale IP | 8 | 779 (796) | 813.5 (840) | 787 (821) | 813 (836) | 792 (835) | **760 (807)** | 656 / 680 / — |

All builds recorded `0` failures, `0` underruns and `0` errors. Candidate E passed 5/5 compatible gapless transitions (`reconfigured = 0`, `underrunsNearTransition = 0`) and outperformed `5.0.26` on actual `playoutStartMs` across every scenario (5–23 ms faster, meeting the `< 100 ms` target on cached seek at `94.5 ms`), while eliminating the `5.0.27` p95 spikes and matching/beating `5.0.26` internal stage latencies.

Full application path under `targetSdk = 37` (`5.0.28`/`5.0.29` application code, same API 37 emulator, `n = 30` local/cached, `n = 8` new LAN file):
- Cached startup: `firstAudioMs` `206 ms` (`p95 240`), `playoutStartMs` `174 ms` (`p95 207`), `readyMs` `88 ms` (vs `5.0.27` `229.5 ms` / `readyMs 137.5 ms`).
- Cached seek: `firstAudioMs` `130 ms`, `playoutStartMs` `101 ms`, `readyMs` `19.5 ms` (vs `5.0.27` `139 ms` / `readyMs 36 ms`).
- Resume: `firstAudioMs` `96 ms`, `playoutStartMs` `65.5 ms` (vs `5.0.27` `100.5 ms`).
- Cached switch: `firstAudioMs` `192.5 ms` (`p95 214`), `playoutStartMs` `163 ms` (`p95 183`) (vs `5.0.27` `212 ms` / `p95 253 ms`).
- First play new LAN file (`n = 8`): `firstAudioMs` `374 ms`, `playoutStartMs` `344.5 ms` (vs `5.0.27` `414 ms`).
- Full-library 17,340-track shuffle (`n = 30`, batched Web Crypto CSPRNG + O(N) separation pass): 30/30 anchored & playing, `min 9 ms`, `mean 74 ms`, `median 93 ms`, `p95 149 ms` (down from `179 ms` p95 on `5.0.27`).
- Exact alarm screen-off delivery (`targetSdk = 37`): `4 ms` receiver latency while `screenInteractive: false`.

Windows 11 x64 `5.0.29` isolated startup probe (3 empty + 3 relaunch disposable profiles, no emulator contending for CPU): empty `5.24, 5.32, 5.39 s` (median `5.32 s`), relaunch `5.43, 5.33, 5.27 s` (median `5.33 s`), renderer JS heap `12.25–12.43 MB`.

Android 17 sustained screen-off endurance (`emulator-5608`, 1.10F Media3 1.11.1 foreground service): **2 hours 2 minutes 28 seconds (`7,348 s`)**, 123/123 dark playing samples, 27 automatic FLAC↔MP3 transitions, `0` underruns, `0` errors, process PSS `156,152 → 141,555 KiB` (`min 137,886`, `max 156,152`, `-14,597 KiB` delta; zero growth).

## Prompt 1.10F Android 17 playback timing (initial 5.0.27 regression baseline)

An Android 17 AOSP emulator played the same production FLAC files through the same native bridge timing harness. The 5.0.26 reference for this comparison was the native source from `668bcdc` rebuilt for instrumentation with Media3 1.5.1. The 5.0.27 native candidate used Media3 1.11.1. The public signed 5.0.26 APK was separately installed for upgrade acceptance. The table measures from the native command to audio clock advance, in milliseconds. The audio clock does not measure speaker or DAC onset.

| Operation | Trials per build | 5.0.26 min / median / mean / p95 / max | 5.0.27 min / median / mean / p95 / max | Median target |
| --- | ---: | --- | --- | ---: |
| Warm downloaded startup | 30 | 138 / 162.5 / 166 / 185 / 302 | 180 / 199 / 232 / 392 / 402 | ≤100 |
| Warm cached startup | 30 | 147 / 164 / 167 / 204 / 211 | 171 / 185.5 / 190 / 217 / 222 | ≤100 |
| Cached seek | 30 | 97 / 117.5 / 117 / 131 / 134 | 118 / 138 / 138 / 154 / 157 | ≤100 |
| Cached switch | 30 | 155 / 181 / 183 / 206 / 213 | 175 / 202.5 / 203 / 224 / 227 | ≤100 |
| Uncached LAN | 10 | 735 / 763.5 / 766 / 809 / 809 | 779 / 797.5 / 803 / 844 / 844 | ≤300 |
| Uncached Tailscale IP | 10 | 739 / 755.5 / 761 / 805 / 805 | 740 / 763 / 774 / 861 / 861 | ≤750 |

Every trial reached the audio clock. The candidate missed each listed median target. Median warm downloaded startup was 22.5% longer, cached startup 13.1% longer, cached seek 17.4% longer and cached switching 11.9% longer in this harness. Launch and network scheduling varied across these sequential runs. The result establishes an observed software regression in this emulator and method. Actual device impact and causality need alternating hardware measurements. Downloaded-start median decoder-ready time was 57.5 → 70.5 ms and AudioTrack-initialized time was 80 → 85.5 ms. Those stages measure elapsed time from the command and cannot be added together. Uncached source opening still needs a network-stage diagnosis on a real route.

On the 5.0.27 build, 30 alternating downloaded-next trials per condition measured 198.5 ms median and 225 ms p95 with native preparation disabled, and 202 ms median and 224 ms p95 with it enabled. All trials reached the audio clock. The optional native buffer target was reported in all enabled trials. These samples show no meaningful startup improvement. The candidate completed five same-format gapless transitions with no output reconfiguration or underrun near the transitions. The candidate run reported 102,495,205 reused stream-cache bytes and 25,862,909 network bytes across the measured window, ending with 11,502,438 bytes in the temporary cache.

On the 5.0.27 application path, cached startup, seek and switch had UI acknowledgement medians of 0, 20 and 38.5 ms and p95 values of 0, 26 and 46 ms across 30 trials each. The application timing harness reported median first audio of 229.5 ms at startup, 139 ms after seeking, 100.5 ms on resume and 212 ms on switching. All 30 full-library shuffles retained the playing entry and the 17,340-track queue. Shuffle took 94.5 ms median and 179 ms p95 against the 50 ms median target.

The repeat separates the earlier source-open and application timings. The uncached bridge path measured 518.5 ms median to source open on LAN and 519 ms over Tailscale IP. Eight plays of new files on the application's cache-writing network path measured 56.5 ms median to source open and 414 ms to audio. Windows range requests to the live source took 2–7 ms. These paths exercised different cache and connection states. Separate DNS, connection and handshake measurements on the phone remain open.

Media3 1.11.1 selects a 500 ms target buffer for PCM by default. The earlier adaptive calculation produced a 363 ms buffer on this emulator. Both builds sent 44.1 kHz stereo PCM to a 48 kHz mixer. A disposable 1.11.1 build used the public output-buffer provider to request 363 ms. Thirty downloaded starts measured 188.5 ms median and 214 ms p95, compared with 199 ms and 392 ms on the published configuration. Cached startup, seek and switch medians were 182, 134.5 and 205 ms. Five compatible transitions remained gapless by the software counters. The experiment used sequential runs and the Android emulator. Establish a repeatable improvement on real output routes before adopting a smaller buffer. [Media3 1.5.1 provider](https://github.com/androidx/media/blob/1.5.1/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/audio/DefaultAudioTrackBufferSizeProvider.java) · [Media3 1.11.1 provider](https://github.com/androidx/media/blob/1.11.1/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/audio/DefaultAudioTrackBufferSizeProvider.java)

## Prompt 1.10F Windows portable startup probe

The public Windows x64 executables ran on Windows 11 build 26300 with alternating order and separate disposable profiles. Timings begin at portable executable launch and end when the shell document is loaded with a rendered action. They include portable extraction and the probe's polling overhead. Each condition had three launches per version.

| Profile | 5.0.26 launch times | 5.0.27 launch times | Median renderer JavaScript heap |
| --- | --- | --- | --- |
| Empty | 5.99, 6.03, 6.05 s | 6.22, 6.30, 6.37 s | 8.33 MB → 7.86 MB |
| Same profile relaunch | 6.08, 6.12, 6.25 s | 6.64, 6.71, 6.81 s | 8.11 MB → 7.71 MB |

The candidate started later in this sample. The heap snapshots describe renderer JavaScript. Whole-process memory, GPU activity and main-thread startup traces need a separate dataset.

## Prompt 1.10E music playback latency (5.0.26)

Measured December 4, 2026 on an Android API 36 emulator (x86_64, 44.1 kHz FLAC from the live Navidrome library), with the app's own clocks. Thirty trials per case unless stated. "First audio" ends when Media3 reports that the audio clock first advances, which is the closest software point to sound leaving the device. It cannot include the delay of a physical DAC, Bluetooth link or speaker. No physical-device or battery measurements.

| Case | First audio, median (p95) | Target | Notes |
| --- | ---: | ---: | --- |
| Full-library shuffle (17,340 tracks), app path | `63.5 ms` (`154 ms`) | under 100 ms | Met. Active track kept on 30 of 30 trials |
| Warm offline startup, plugin | `142 ms` (`158 ms`) | under 100 ms | Not met. 5.0.25 reported `207 ms` by host polling until the position advanced; host polling here reads `160 ms`, ending at the first clock advance instead |
| Cached stream startup, plugin / app path | `151.5 ms` / `178.5 ms` (`204 ms`) | — | App UI acknowledged the request in `0 ms` |
| Cached seek, plugin / app path | `113.5 ms` (`134 ms`) / `112 ms` | under 100 ms | Not met. UI acknowledged in `14 ms`. The 5.0.25 figure of `61 ms` came from a different test (a seek to 1.5 s in a track that had just started, ending when the polled position passed the target) and is not directly comparable |
| Cached track switch, plugin / app path | `168 ms` (`184 ms`) / `178.5 ms` (`196 ms`) | under 100 ms | Not met. 5.0.25 reported `217 ms` by host polling; host polling here reads `190 ms`. UI and title updated in `22 ms` |
| Resume, app path | `10.5 ms` to playing | — | Reported apart from startup |
| Uncached first play over LAN, app path | `522.5 ms` (`896 ms`) | — | Eight trials in an earlier run during this batch; source open `75.5 ms` median, `536 ms` p95 |
| Uncached startup, plugin, LAN / Tailscale IP | `877.5 ms` / `866.5 ms` | — | No cache key. Opening the connection took about `520 ms` inside the emulator; the same request from Windows reaches its first byte in `3–24 ms` |

Stage breakdown of warm offline startup: file source open `6.5 ms`, player ready `53 ms`, FLAC decoder created `49.5 ms`, AudioTrack created `60 ms`, then about `80 ms` until the output clock advances. Android's mixer ran at 48,000 Hz with 1,088-frame buffers while the track played as 44,100 Hz 16-bit PCM in a `363 ms` AudioTrack buffer, so Android resampled.

What did not help: setting an AudioTrack start threshold of 0, 60 or 100 ms left offline startup at about `142 ms` and switching at about `164 ms`, so the change was removed. Media3 1.5.1 creates a new AudioTrack and FLAC decoder for each startup, switch and seek, because differing FLAC initialization data prevents codec reuse. Renderer pre-warming needs Media3 1.6 or later, a dependency upgrade outside this batch.

Gapless: 5 of 5 automatic transitions had no AudioTrack reconfiguration and no underruns. Errors and underruns were 0 across the latency trials.

## Prompt 1.10C software updates (5.0.23)

Measured December 3, 2026 on the Windows development host (packaged portable in an isolated profile), an API 36 emulator, and against the live channel. Download times use a loopback test server, so they show processing cost rather than internet speed. No physical-device or battery measurements.

| Measurement | Observed | Notes |
| --- | ---: | --- |
| Update check, changed document (HTTP 200) | `12 ms` | In the page, loopback test channel |
| Update check, unchanged (HTTP 304) | `7 ms` | The browser HTTP cache revalidates with the ETag |
| Live channel fetch from `raw.githubusercontent.com` | `230–290 ms` | Five requests, `7,598` bytes, from the development host |
| Signature verification | first `17.15 ms`, median `2.21 ms`, max `2.8 ms` | Key set and manifest, Ed25519 (`@noble/ed25519`, strict) |
| Streaming SHA-256 | `96 MB` in `73.5 ms` (`1,247 MB/s`) | Resident memory grew `32 MB` |
| Renderer heap during a check | `18.4 → 19.2 MB` | |
| Windows download and verification | `91.6 MB` in at most `711 ms` | Loopback; staged copy needs about one program size (`96 MB`) |
| Windows Update & Restart | `10.7 s` from the click to a confirmed restart | Replacing the file takes about `1 s`; most of the rest is the new version starting |
| Android download and verification | `11.2 MB` in `0.28 s`; APK checks about `32 ms` | Process PSS `132 MB` during download |
| Android installation | installed version code reported `896 ms` after confirmation | Emulator |
| Start-up | The update manager starts `8 s` after the first render | Only the start-up confirmation runs earlier; no check blocks rendering |
| Idle network | `0` requests in about `4.5 min` | Checks follow the schedule (daily and on open by default) |

Compared with 5.0.22: the production bundle has 36 chunks instead of 35, and nothing new runs before the first render.

## Prompt 1.10B audio processing and role-weighted attribution (5.0.22)

Measured December 3, 2026 on Windows (Node `24.17.0`, Vitest `3.2.7`, Chrome `OfflineAudioContext` stereo 48 kHz) and in GitHub Actions (`47216456857`). These are host-side and Chromium DSP measurements, not mobile hardware or battery measurements.

| Fixture / measurement | Observed | Notes |
| --- | ---: | --- |
| 100,000-event artist rankings — Full / Equal / Role-Weighted (local focused) | `443.9 / 434.7 / 443.0 ms` | Unrounded floating-point accumulation; totals match wall clock (`18,000,000 s`) |
| 100,000-event artist rankings — Full / Equal / Role-Weighted (local concurrent 78 files) | `1,104.5 / 1,068.8 / 1,045.4 ms` | Budget `< 8,000 ms` per policy |
| 100,000-event artist rankings — Full / Equal / Role-Weighted (Windows CI `47216456857`) | `1,252.6 / 1,895.1 / 1,574.7 ms` | All 680/680 tests passed under strict `$LASTEXITCODE` gating |
| Real Chromium `OfflineAudioContext` — Pure Audio pass-through sample delta | `0` (exact float32) | Dry path bypasses all wet nodes; wet chain disconnected when idle |
| Real Chromium `OfflineAudioContext` — 10-band EQ (`1 kHz +6 dB`, `62 Hz +5 dB`) | `+6.000 dB`, `+5.000 dB` | Peaking filters, `Q = 1.41`, 30 ms smoothed gain ramps |
| Real Chromium `OfflineAudioContext` — Clipping protection (`+6 dB` EQ + `+3 dB` preamp on 0.95 sine) | `-9 dB` headroom, peak `0.9500` | Peak strictly below `1.0` full scale |
| Real Chromium `OfflineAudioContext` — Compressor + limiter makeup cancellation (`-30 dBFS` / `0.95` sine) | `0.000 dB` quiet gain, `0.2016` hot peak | Zero unintended boost on quiet signals; peaks strictly bounded |
| Real Chromium `OfflineAudioContext` — Full chain CPU (10 s stereo 48 kHz) | `99.3 ms` (`9.93 ms / audio s`) | `< 1%` single-core real-time overhead |
| Level 2 accelerated crossfade endurance (`0.5 / 2 / 8 / 24` simulated hours) | `425 ms` for 24 h | Listening total matches wall clock; simulation only, no continuous decoding or battery measurement |
| Packaged Windows `5.0.22` (`137 s` playback + crossfade + Pure↔Custom) | JS heap `9.9 → 11.4 MB` | `132.6 s` recorded across 8 completed listens; `0` exceptions |
| Packaged Android API 36 `5.0.22` (`212 s` playback + Pure↔Custom + screen-off) | Process PSS `105,713 → 118,780 KiB` | `200 s` recorded across 10 completed listens; `0` exceptions; no battery claim from emulator |
| Production bundle start-up gate (`verify:bundle`, `5.0.22`) | `2,631 ms` (35 chunks) | `0` exceptions, `0` console errors |

## Prompt 1.10A music playback

Native lead-source resolution has no preceding artwork work or dependency on an upcoming track. The browser uses one audio element and drops the unused network preload. Native artwork decoding runs away from the playback thread. Foreground progress polling pauses when the document is hidden. The focused regression exercises album-art deferral, queue-tail deferral, and repeated playback-journal delivery over synthetic durations. See [the verification record](TESTING_AND_VERIFICATION.md#prompt-110a-verification) for measured and pending checks.

## Prompt 1.10 review timings (5.0.19)

Measured December 3, 2026 on Windows (Node `24.22.3`, Vitest `3.2.7`) against loopback servers in [connectionManagerReview110.test.tsx](../../tests/connectionManagerReview110.test.tsx). These are network-path timings on one computer, not mobile measurements.

| Scenario | Observed | Notes |
| --- | ---: | --- |
| Navidrome request while the home address accepts connections and never answers, fallback cached (R110-11) | `1,342 ms` | Check timeout `1,200 ms`; the request timeout is `9,000 ms`. Before 5.0.19 the request waited for the request timeout. |
| Home Assistant command whose response never arrives (R110-05) | `2,020 ms` | Ends at the `2,000 ms` request timeout with an unknown outcome; no second endpoint is tried. |
| Navidrome playlist change whose response never arrives (R110-14) | `2,018 ms` | Same rule as Home Assistant. |
| Sync after a network change with an impersonating device on the old address (R110-02) | `97 ms` | Includes the proof exchange with the real server through a proxy. |

The 5.0.18 figures below labelled "failover" (`0.2–0.5 ms`) measure in-memory endpoint selection with instant mock checks. They are not network failover times. Real failover time is bounded by the check timeout (default `1,200 ms` in these fixtures) when the preferred address does not answer. On a new network, the first Navidrome or Home Assistant request can still wait for its request timeout once.

## Prompt 1.10 connection manager and failover benchmark (5.0.18)

Measured December 3, 2026 on Windows (Node `24.17.0`, Vitest `3.2.7`, synthetic multi-endpoint fixtures in `tests/connectionManagerPrompt110.test.tsx`, `[BENCH-P110-CONN]`):

| Operation | Focused run | Concurrent full suite (75 files) | Budget / notes |
| --- | ---: | ---: | --- |
| Active LAN → Tailscale failover selection | `0.2–0.3 ms` | `0.5 ms` | Bounded probe timeouts; primary preference race `250 ms` when LAN stalls |
| Cached active-route selection (average) | `0.016–0.017 ms` | `0.043 ms` | Zero redundant probing while cached route is healthy |
| Offline startup with unreachable endpoints | `409.9–410.8 ms` | `416.1 ms` | Non-blocking local-first startup (`< 1,000 ms` budget) |
| 20 rapid network transitions (flapping stress) | `1.9–2.6 ms` | `7.4 ms` | Cooldown & backoff prevent retry storms |
| Large-library (5,000 tracks) route switch | `0.7–0.8 ms` | `1.4 ms` | URL-independent `logicalLibraryId` requires zero metadata migration |
| Production bundle start-up gate (`verify:bundle`) | `2,625 ms` (35 chunks) | `2,627 ms` (35 chunks) | `appCore` `454.15 kB` (`129.92 kB` gzip), `settings` `228.93 kB` (`60.30 kB` gzip), `0` runtime errors |

Packaged API 36 Android cold offline relaunch (`svc wifi disable`, `svc data disable`, `am force-stop`) measured `272 ms` activity launch time (`0` crashes). Mobile off-LAN cellular/Tailscale round-trip latency remains an owner-environment check.

## Prompt 1.9 collaboration credit benchmark

On 50,000 synthetic historical events referencing 5,000 tracks, the local focused run built legacy artist rankings in 215.6 ms and equal-split rankings in 210.6 ms. In the concurrent full local suite the same fixture took 514.8 ms and 535.9 ms respectively. Verify-only CI measured 655.5 ms and 517.9 ms. Both policies allocated 12,000,000 seconds in that fixture. These measurements describe host-side fixtures. Mobile latency remains unmeasured.

In the 100,000-catalog-track/10,000-event regression, the 5.0.16 post-release CI run ranked 40 artists with listening history in 37.9 ms. The 5.0.17 publish run took 833.3 ms and ranked 1,000 artists, including those with catalog tracks and no plays. That cold ranking has more work, including distinct track memberships and rating counts for catalog-only artists. At 1,250 events the publish run took 22.0 ms for the device-filtered report, compared with 41.3 ms in the 5.0.16 post-release run. These runs use separate CI runners. The signed emulator and portable-app fixtures verified playback while keeping the mobile performance measurement open.

Measurements from November 30, 2026 (Pacific time) on Windows, Node `24.22.3`, Planaday `5.0.0` at `0345fd29a6dc9ec5b25ce4deff0ed1f50fad9dd2`. The focused run used one Vitest worker and synthetic fixtures. The IndexedDB tests used the test implementation. Wall-clock measurements may vary with host load and should be compared using matched environments and fixtures.

```powershell
node node_modules/vitest/vitest.mjs run tests/performance-benchmarks.test.ts tests/scaleBenchmarks.test.ts tests/dailyNotesScale.test.ts tests/musicExpandedAnalytics.test.ts tests/musicRepairsAndAnalytics.test.ts --maxWorkers 1 --reporter=dot --no-color
```

| Fixture and operation | Observed |
| --- | --- |
| Search index, 100,000 records | Build 516.5 ms, query p50 2.30 ms and p95 16.53 ms, and incremental upsert 0.14 ms. |
| IndexedDB CRUD, 100 local actions | p50 0.61 ms and p95 0.97 ms. |
| Planning, 10,000 records across 365 days | Year aggregation 9.66 ms. Month summary 9.33 ms. |
| Notes, 1,000 on one date | Sort 0.46 ms. |
| IndexedDB, 2,000 records | Full scan 8.02 ms. Selective date window 9.76 ms. |
| Music, 100,000 tracks | Combined filter/sort 3.7 ms (1,513 matches). Fisher–Yates shuffle 131.2 ms. Library health 255.8 ms. |
| Music analytics | Completion for 10,000 albums 25.9 ms. Heatmaps over 10,000 events 13.4 ms. Artist rankings 12.1 ms. |
| Web entry and modulepreloads | Generated `dist/index.html` references 10 JavaScript files totaling 2,547,220 raw bytes and 819,493 gzip bytes. Two stylesheets total 61,844 raw bytes and 12,543 gzip bytes. Gzip total is the sum of files compressed individually at level 9. |
| Offline assets | `dist/offline-manifest.json` lists 42 assets. |

These measurements cover synthetic operations and static build output. Browser startup and navigation latency, device memory, scroll frame pacing, live synchronization, and battery impact still need matched runtime measurements. The build preloads PDF/scanner-related assets and reports circular and oversized chunks. Prompt 06 owns performance profiling and regression budgets.

## Prompt 01 candidate rerun

On November 30, 2026 (Pacific time), the application candidate at `979432b1f7ed3bb12f3f5549e9b6a23dcee9bea5` passed the same one-worker suite with **24 tests in 5 files**. Search over 100,000 records measured 16.19 ms p95 and local CRUD measured 1.33 ms p95. The 10,000-record planning fixture ran year aggregation in 12.38 ms and month aggregation in 4.74 ms. The covered 100,000-track filter/sort and shuffle took 3.7 ms and 126.3 ms respectively. These are single local runs with the existing fixtures. The preferred endpoint probe yields to a verified alternate after 250 ms when the preferred address stalls, as exercised in the fixture test.

Keep historical metrics and their methodology available for comparison. The [prior performance audit](../../PLANADAY_PERFORMANCE_AUDIT.md) and [paired planning timings](../audits/planaday-final-music-reliability/evidence/planning-benchmark-paired.json) describe earlier revisions and fixtures.

## Prompt 1.7 offline artwork scale benchmark (5.0.15)

Measured December 2, 2026 on Windows (Node `24.17.0`, Vitest `3.2.7`, synthetic PNG fixtures in `tests/musicArtworkPrompt17.test.tsx`):

- **1,000 tracks across 100 albums concurrent artwork resolution:** **384 ms** total wall time, coalesced to bounded unique album/coverArt fetches with maximum in-flight provider concurrency `<= 3` (verified via `AsyncSemaphore(3)` and `inFlightProviderFetch`).
- **Memory & disk bounds:** Bounded lazy ObjectURL cache capped at `96` entries with automatic `URL.revokeObjectURL` eviction; unpinned disk cache capped at `96 MiB` / `1,200` entries with LRU eviction strictly sparing pinned offline covers and manual overrides.
- **Production bundle verification (`5.0.15`):** `dist/` built cleanly (`2,011` modules in `5.44 s`) and mounted `#root` (`77,794` bytes) in headless Edge/Chromium with `0` uncaught runtime exceptions.

## Prompt 1.8 music sync benchmark (5.0.16)

Measured December 2, 2026 with the synthetic fixtures in `tests/musicSyncPrompt18.test.ts` against a disposable local server (Windows, Node `24.17.0`), and again in GitHub Actions:

| Measure | Local | CI |
| --- | --- | --- |
| Record one listen (local write, no network) | ≈0.29 ms | 0.33 ms |
| Upload 1,250 listens (bounded batches) | ≈630 ms, 7 pushes | 601 ms, 7 pushes |
| Upload size | ≈1,210 bytes per listen | 1,210 bytes per listen |
| Paged pull of 1,250 listens on a new device | ≈205 ms | 136 ms |
| Device-filtered listening report | ≈12 ms | 19 ms |

Uploads are batched and acknowledged, pulls are paged by sequence number using `idx_records_ws_type_seq`, and analytics run on demand rather than per listen. Sync runs within the existing cadence and Sync Now. There is no extra polling.

## Prompt 1.11 Smart Home timing

Single packaged observations with 4,000 synthetic Home Assistant states in disposable profiles. Times are milliseconds from entry-point activation to the heading and the rendered inventory count. The filter targets the last entity. CDP sampling, runner load and fixture response time are included. These samples describe the tested runs and are too few for a latency trend.

| Platform and package | Viewport width | Open | Entity count | Filter | Event to control update |
| --- | ---: | ---: | ---: | ---: | ---: |
| Android API 37 emulator, 5.0.26 | 320 | 311 | 794 | 30 | — |
| Android API 37 emulator, 5.0.29 | 320 | 310 | 376 | 437 | — |
| Android API 37 emulator, 5.0.31 over 5.0.26 | 320 | 1,151 | 1,996 | 27 | 65 |
| Android API 37 emulator, 5.0.31 over 5.0.29 | 320 | 1,340 | 1,420 | 14 | 62 |
| Windows portable, 5.0.26 | 1,344 | 345 | 355 | 7 | — |
| Windows portable, 5.0.29 | 1,344 | 343 | 350 | 4 | — |
| Windows portable, 5.0.31 over 5.0.26 | 1,344 | 418 | 419 | 4 | 53 |
| Windows portable, 5.0.31 over 5.0.29 | 1,344 | 397 | 407 | 4 | 58 |

The Android emulator took longer to open and load in the two candidate observations. Each list page renders at most 80 controls. Packaged clients reconnected after the fixture closed its socket. Long-duration Smart Home CPU and memory were outside the measured sample.

### 5.0.31 CI and Docker publication

- Docker verification took 243 s wall clock. The image build step took 53 s, the build job took 70 s, and the eight shards plus aggregation took 154 s from first shard start. The gate received 2,288 of 2,288 expected assertions from 28 historical baselines. [Verification run](https://github.com/Iceessence/Planaday/actions/runs/47423605029)
- Docker publication reused the tested archive. The dispatch took 230 s including 148 s waiting for native success. The publication job took 50 s, including 9 s to push and 8 s to pull anonymously. [Publication run](https://github.com/Iceessence/Planaday/actions/runs/47424448263)
- The six-job native workflow took 450 s. Android compilation took 117 s. Windows bundle building, packaging, and the isolated upgrade check took 82 s, 191 s, and 41 s. [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/47423605003)

## Prompt 1.12 disaster recovery gate and 5.0.32 publication

The complete disaster recovery scenario adds 53 runtime assertions to the runtime shard. Measured in run 47449282104, the runtime scenario took 31 s instead of 20 s. `release/docker-baselines.json` records that figure so the shard planner balances it. The Docker gate now checks 29 historical images and 2,420 assertions.

- The Docker push verification took 259 s wall clock. The build job took 87 s, and the eight shards plus aggregation took 152 s from first shard start (shards 99–142 s). [Verification run](https://github.com/Iceessence/Planaday/actions/runs/47451636228)
- The Docker publication run took 271 s. The push run was still running, so there was no tested archive to reuse, and the publication run verified the image again in 8 shards (137 s from first shard start). The native gate waited 197 s for the signed native run, and the publish job took 29 s. [Publication run](https://github.com/Iceessence/Planaday/actions/runs/47451797164)
- The native workflow took 265 s. Android compilation and signing took 189 s, and the Windows desktop build and package took 243 s. [Native workflow](https://github.com/Iceessence/Planaday/actions/runs/47451636277)
- The promotion dry run took 32 s and the real promotion 62 s.


## Prompt 1.13 candidate and publication timing

| Run | Wall time | Outcome |
| --- | ---: | --- |
| [Native candidate](https://github.com/Iceessence/Planaday/actions/runs/47463935934) | 266 s | Six successful jobs, including Windows portable, signed Android and the Windows update helper. |
| [Docker candidate](https://github.com/Iceessence/Planaday/actions/runs/47463935973) | 275 s | Eight shards, 30 historical images, 2,498 of 2,498 assertions. |
| [Accepted Docker publication](https://github.com/Iceessence/Planaday/actions/runs/47464633281) | 72 s | Candidate reuse and acceptance checks followed by immutable tag publication and anonymous pull. |

Times come from `npm run ci:timings`. Packaged engineering acceptance was performed between candidate execution and Docker publication. Native audio benchmarks retained their prior endpoints and limits.

## Prompt 1.14 candidate, publication and integrated timing (5.1.0)

| Run | Wall time | Outcome |
| --- | ---: | --- |
| [Native candidate](https://github.com/Iceessence/Planaday/actions/runs/47481004387) | 249 s | Six successful jobs, 16 runner-minutes. |
| [Docker candidate](https://github.com/Iceessence/Planaday/actions/runs/47481004371) | 265 s | Eight shards, 31 historical images, 2,576 of 2,576 assertions, 24 runner-minutes. |
| [Accepted Docker publication](https://github.com/Iceessence/Planaday/actions/runs/47485622282) | 55 s | Reused the verified archive, then published the immutable tags and pulled anonymously. |
| [Promotion dry run](https://github.com/Iceessence/Planaday/actions/runs/47485903768) · [Promotion](https://github.com/Iceessence/Planaday/actions/runs/47485958694) | 35 s · 38 s | Signed and verified Verified sequence 6. |
| Records push at `82baf51` ([native](https://github.com/Iceessence/Planaday/actions/runs/47485889909) · [Docker](https://github.com/Iceessence/Planaday/actions/runs/47485889843)) | 280 s · 257 s | Both passed. The earlier push at `dc284cb` was superseded by it and cancelled by the workflow concurrency group. |

Times come from `npm run ci:timings`. The Docker push median over the last ten runs is 252 s.

Integrated application timing on the 5.1.0 candidates (Android 17 emulator with a software GPU, Windows 11 portable). These are engineering measurements, not physical-device baselines:

- Screen-off alarm delivery after a reboot: the receiver requested the alarm audio service 49 ms after the scheduled time, the service started at 67 ms, and the full-screen alarm screen was displayed after about 1.03 s.
- Offline replay: two queued Android alarm operations synced within 5 s of reconnecting. Failback to the primary route took about 40 s after it returned.
- Android in-app installation of 5167 over 5163 took about 3 s from the system confirmation to the new package.
- Mixed use on a restored Windows profile: 51 view changes across 17 screens, a median of about 20 ms and a worst case of 113 ms beyond a fixed 350 ms settle delay. JS heap 19 → 22 MB. No errors.

Runtime code is unchanged from 5.0.33, so the earlier music and start-up baselines stand.

## Prompt 2.0 candidate, publication and records timing (5.1.1)

| Run | Wall time | Outcome |
| --- | ---: | --- |
| First candidate `b060873` ([native](https://github.com/Iceessence/Planaday/actions/runs/47532284935) · [Docker](https://github.com/Iceessence/Planaday/actions/runs/47532309944)) | 238 s · 260 s | Both passed; the candidate was rejected later in packaged acceptance. |
| [Native candidate](https://github.com/Iceessence/Planaday/actions/runs/47534813818) | 264 s | Six successful jobs, 17 runner-minutes. |
| [Docker candidate](https://github.com/Iceessence/Planaday/actions/runs/47534815994) | 300 s | Eight shards, 32 historical images, 2,654 of 2,654 assertions, 26 runner-minutes. Up to 81 s of runner queueing is included. |
| [Accepted Docker publication](https://github.com/Iceessence/Planaday/actions/runs/47536321932) | 86 s | Reused the verified archive, then published the immutable tags and pulled anonymously. The push run at `9600292` was cancelled by the workflow concurrency group. |
| Promotion dry runs [47536612552](https://github.com/Iceessence/Planaday/actions/runs/47536612552) and [47536738051](https://github.com/Iceessence/Planaday/actions/runs/47536738051) · [Promotion](https://github.com/Iceessence/Planaday/actions/runs/47536851689) | 39 s, 50 s · 41 s | Signed and verified Verified sequence 7. |
| Records push at `879bf86` ([native](https://github.com/Iceessence/Planaday/actions/runs/47557348352) · [Docker](https://github.com/Iceessence/Planaday/actions/runs/47557348291)) | 278 s · 269 s | Both passed. 33 historical images, 2,732 of 2,732 assertions. |

Times come from `npm run ci:timings`. Medians over the last six push runs: Docker 259 s (26.5 runner-minutes), native 261 s (16.5 runner-minutes). Adding the 33rd baseline added 78 assertions; the 269 s records run is within the usual run-to-run variance. CI was not re-optimized in 2.0.

Prompt 2.0 adds record validation to the application context and sync. The every-category test opens all modules twice with 77 sparse records in about 22 s under jsdom. The packaged 53-module sweeps on Android and Windows checked for errors, not timing. No new performance baseline was measured; the 5.1.0 entries stand.
