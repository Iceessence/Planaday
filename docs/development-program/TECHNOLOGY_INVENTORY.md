# Planaday technology and maintenance

Android 17 and Windows 11 x64 are the primary native platforms. Test OS behavior, storage origins, signing identity and in-place data upgrades separately. Assess new OS releases as they stabilize and keep the installation floor at or below the owner's OS. Keep data migrations that protect existing installations.

## Prompt 1.10F platform and runtime decisions

| Component | 5.0.26 baseline | 1.10F candidate | Decision and acceptance |
| --- | --- | --- | --- |
| Android SDK | Compile 36, target 36, min 23 | Compile 37, target 37, min 23 (`5.0.29`) | Stable SDK 37.0 revision 2. Upgraded from target 36 (`5.0.27`) to target 37 (`5.0.29`) with runtime `ACCESS_LOCAL_NETWORK` permission UX, Settings recovery, denial failover to Tailscale/HTTPS, LAN failback, offline continuity, exact screen-off alarm wake (`4 ms`), and verified signed `5.0.26/5.0.27 → 5.0.29` in-place upgrades on API 37 AOSP. Physical Wi-Fi `RESTRICT_LOCAL_NETWORK` kernel enforcement requires a connected Android 17 phone. [SDK](https://developer.android.com/about/versions/17/setup-sdk) · [Local network protection](https://developer.android.com/privacy-and-security/local-network-permission) |
| Android toolchain | AGP 8.7.2, Gradle 8.11.1, JDK 21, Build Tools 36 | AGP 9.1.1, Gradle 9.3.1, JDK 21 LTS, APK inspection with Build Tools 37.0.0 | Upgrade to an AGP that supports API 37. Pin the Gradle distribution and verify its checksum. Native and promotion workflows verify APK identity, `targetSdkVersion:'37'`, `ACCESS_LOCAL_NETWORK`, and single permanent signer with Build Tools 37.0.0. Keep the generated Capacitor template compatibility switch until a Capacitor major migration is tested. [AGP compatibility](https://developer.android.com/build/releases/about-agp) · [AGP 9.1.1](https://developer.android.com/build/releases/agp-9-1-0-release-notes) |
| Android shell and plugins | Capacitor 7.6.10, Local Notifications 7.0.7 | Same pinned versions | Capacitor and Local Notifications 9.0.0 are available. A major bridge migration needs its own alarm, timer, notification, Android permission, WebView and updater checks. [Capacitor Android](https://capacitorjs.com/docs/android) · [Capacitor releases](https://github.com/ionic-team/capacitor/releases) |
| Media3 | 1.5.1 | Stable 1.11.1, September 10, 2026 (tuned in `5.0.29`) | All directly used modules aligned, including transitive decoders and containers. `5.0.29` adds `AudioOnlyRenderersFactory`, 4x adaptive PCM buffer (`363 ms` on API 37), Android 12+ `100 ms` `AudioTrack` start threshold, restored audio-only `isReadyForDecoding()`, conditional pause on autoplay, and removes ineffective `LOCAL_PRELOAD` while retaining `PlanadayStreamCache` and the AIFF PCM extractor. [Media3](https://developer.android.com/jetpack/androidx/releases/media3) · [Preloading](https://developer.android.com/media/media3/exoplayer/preloading-media) |
| Android transport and storage | Media3 OkHttp data source, SQLite-backed SimpleCache, Android Keystore, system WebView | Same architecture | Reuse the client and cache; keep quality, cache scope, credentials, cert validation and prior cache keys. WebView is OS-managed. The API 37 Google APIs image reported WebView 145.0.7632.218. Evaluate HTTP alternatives with actual authenticated ranges, latency and routing before adopting another stack. |
| Play Billing | 8.0.0 | 8.0.0 | The Play bundle has a separate release gate. Billing API or distribution changes need a billing acceptance run. [Billing releases](https://developer.android.com/google/play/billing/release-notes) |
| Windows portable | Electron 39.2.7, Electron Builder 26.x | Electron 45.6.1, Chromium 156.0.8078.129, Node 24.23.0, Electron Builder 26.18.1 | Electron 39 is out of support. Electron 45.6.1 is stable on December 4 and receives supported Chromium updates. Keep the existing packaged origin, renderer isolation and DPAPI vault. Exercise old and new ciphertext in one disposable profile before moving to the asynchronous vault API for Electron 46. [Electron 45.6.1](https://releases.electronjs.org/release/v45.6.1) · [Release schedule](https://releases.electronjs.org/schedule) · [Safe storage](https://www.electronjs.org/docs/latest/api/safe-storage) |
| Windows audio | Chromium shared OS audio path | Same path | Exclusive WASAPI would require a native path, decoded PCM ownership, endpoint negotiation and new tests for lifecycle, DSP, device changes and statistics. The portable build has no direct or exclusive audio mode. [WASAPI](https://learn.microsoft.com/en-us/windows/win32/coreaudio/wasapi) |
| Planaday server | Node 24 Alpine, Fastify 5, built-in Node SQLite, server-sent events | Node 24.23.0 LTS on Alpine 3.24 by digest, Fastify 5, patched static delivery | Preserve the SQLite, blob, sync and authentication formats. CI builds use the package lock. The previous server remains compatible with the new client. The patched server dependencies are delivered in the companion Docker image. [Node releases](https://nodejs.org/en/about/previous-releases) · [Node image](https://hub.docker.com/_/node) |
| Production integrations | Separate Navidrome, Tailscale and reverse-proxy services | Existing protocols and configured routes | Assess actual health, account-private sync, music formats and TLS separately. Deployments, GPU devices and network services have their own maintenance process. |
| GPU service | CUDA 12.8.1 image on Ubuntu 22.04, Python 3, FastAPI, Uvicorn, Pydantic, Pillow and NumPy, optional Torch 2.7.1+cu128 or Paddle | Same image configuration | Check installed Python versions inside a disposable image and validate OCR and CUDA on hardware before changing the production stack. The server release does not rebuild or migrate the GPU service. [CUDA releases](https://docs.nvidia.com/cuda/cuda-toolkit-release-notes/index.html) · [Ubuntu release cycle](https://ubuntu.com/about/release-cycle) |
| Native release and updates | GitHub-hosted Ubuntu and Windows, JDK 21, Node 24, Android APK signer, Ed25519 channel | Existing signing and verification workflow | Preserve the Android certificate, package code progression, Windows portable identity, independent image digest and signed manifest. [Release procedure](GITHUB_RELEASE_MANAGEMENT.md) |

## Maintenance workflow

- Dependabot checks npm in the root and desktop packages, GitHub Actions, Docker bases and GPU Python dependencies weekly. Review automated changes as proposals. Minor and patch updates are grouped where appropriate. Review major migrations independently.
- At the beginning of each native or release batch, compare the generated Android Gradle, JDK, SDK, WebView, AndroidX, Media3, Billing, Capacitor and OkHttp versions with the official compatibility and maintenance pages. Capture `debugRuntimeClasspath` and inspect packaged metadata. The generated Android project is outside Git, so Dependabot cannot see Gradle changes in it.
- Use a checked-in lockfile and pin release-critical inputs. Use a supported LTS runtime where appropriate. Confirm licensing and redistribution for new binaries and libraries. Review security advisories and record decisions in the local review register, using counts and neutral status in public records.
- Run the full regression gate, platform build and applicable prior-version upgrade checks before release. Use packaged playback and isolated server tests where the change affects those paths. Automatic dependency proposals do not publish or deploy. The verified channel uses its existing release and dry-run gates.

## Android runtime graph and hosted actions

The generated Android runtime graph includes Activity 1.9.2, AppCompat 1.7.0, AndroidX Core/KTX 1.15.0, SplashScreen 1.0.1, Fragment 1.8.4, AndroidX Media 1.7.0, AndroidX WebKit 1.12.1, Kotlin standard library 2.2.10 and Coroutines 1.7.3. Media3 resolves OkHttp 4.12.0 and Okio 3.6.0. Camera access uses the WebView integration and permissions in the existing bridge. Alarms and timers use platform scheduling and notifications. Music uses the SQLite cache index and playback journal. There is no application-owned WorkManager or Room migration in this batch. A coordinated AndroidX and Capacitor upgrade should resolve these packages together and repeat permission, alarm and release acceptance. [AndroidX versions](https://developer.android.com/jetpack/androidx/versions) · [OkHttp releases](https://square.github.io/okhttp/changelogs/changelog/)

Since Prompt 1.10G every action is pinned to a full commit SHA, with the version in a comment, and `npm run release:preflight` refuses an unpinned `uses:` line. The two workflows that sign and promote releases or test the owner's update path kept the v4 majors they had already passed with, now pinned, so their behavior did not change in this batch. Migrate them in a separate reviewed batch with a promotion dry run and a Dockge update test.

| GitHub Action | Docker image and native build workflows | Promote Verified and Verify Dockge Update | Official stable on December 4, 2026 |
| --- | --- | --- | --- |
| [Checkout](https://github.com/actions/checkout/releases) | v7.0.1 `3d3c42e5` | v4.4.0 `11d5960a` | v7.0.1 (2026-07-20) |
| [Setup Node](https://github.com/actions/setup-node/releases) | v7.2.0 `8fccf151` | v4.4.0 `49933ea5` | v7.2.0 (2026-12-02) |
| [Setup Java](https://github.com/actions/setup-java/releases) | v6.3.0 `d1374f8a` | not used | v6.3.0 (2026-11-14) |
| [Upload Artifact](https://github.com/actions/upload-artifact/releases) | v7.0.2 `cf430e03` | v4.6.2 `ea165f8d` | v7.0.2 (2026-10-07) |
| [Download Artifact](https://github.com/actions/download-artifact/releases) | v8.0.2 `9000827c` | not used | v8.0.2 |
| [Cache](https://github.com/actions/cache/releases) | v6.1.0 `55cc8345` | not used | v6.1.0 |
| [Docker build-push](https://github.com/docker/build-push-action/releases) | v7.4.0 `c3c9e263` (default Docker driver; no layer cache, measured slower) | not used | v7.4.0 |
| [Gradle setup](https://github.com/gradle/actions/releases) | v6.4.1 `8da46b53` (read-only cache outside `main`) | not used | v6.4.1 |

Dependabot proposes action updates weekly as SHA bumps. Test the signing secret scope, artifact layout, version tags and anonymous image pulls when migrating action majors. The Docker image is built with the runner's default Docker driver and containerd image store, which keeps the published image shape (OCI index with a minimal provenance attestation) identical to the earlier plain `docker build`.

## Direct shared frontend, server and development dependencies

Versions are lockfile resolutions. The public npm registry stable tags and their release dates were checked December 4, 2026. The recommended version for this candidate is the resolved version where the full regression gate passes.

| Component | 5.0.26 | Candidate | Registry stable | Stable release date | Decision |
| --- | --- | --- | --- | --- | --- |
| [@fastify/cors](https://www.npmjs.com/package/@fastify/cors) | 11.4.3 | 11.4.3 | 11.4.3 | 2026-11-13 | Current stable resolution. |
| [@fastify/static](https://www.npmjs.com/package/@fastify/static) | 8.3.0 | 11.0.0 | 11.0.0 | 2026-11-26 | Upgraded. Patched static asset delivery; full server and image regressions required. |
| [@noble/ed25519](https://www.npmjs.com/package/@noble/ed25519) | 3.2.0 | 3.2.0 | 3.2.0 | 2026-08-27 | Keep the verified updater and offline tool format stable. |
| [@types/dompurify](https://www.npmjs.com/package/@types/dompurify) | 3.2.0 | 3.2.0 | 3.2.0 | 2024-11-19 | Existing dev-only stub; remove with a type dependency cleanup. |
| [@types/node](https://www.npmjs.com/package/@types/node) | 22.20.5 | 22.20.5 | 26.6.11 | 2026-11-26 | Types can advance separately after build and server regression. |
| [@types/react](https://www.npmjs.com/package/@types/react) | 19.3.0 | 19.3.0 | 19.3.3 | 2026-11-25 | Retain verified version; review upstream changes before upgrading. |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom) | 19.3.0 | 19.3.0 | 19.3.0 | 2026-09-09 | Current stable resolution. |
| [@vitejs/plugin-react](https://www.npmjs.com/package/@vitejs/plugin-react) | 4.7.0 | 4.7.0 | 6.3.1 | 2026-12-02 | Retain verified version; review upstream changes before upgrading. |
| [dexie](https://www.npmjs.com/package/dexie) | 4.4.7 | 4.4.7 | 4.4.7 | 2026-10-19 | Current stable resolution. |
| [dexie-react-hooks](https://www.npmjs.com/package/dexie-react-hooks) | 1.1.7 | 1.1.7 | 4.4.0 | 2026-03-18 | Retain verified version; review upstream changes before upgrading. |
| [dompurify](https://www.npmjs.com/package/dompurify) | 3.5.0 | 3.5.0 | 3.5.1 | 2026-12-02 | Retain verified version; review upstream changes before upgrading. |
| [esbuild](https://www.npmjs.com/package/esbuild) | 0.28.2 | 0.28.2 | 0.28.2 | 2026-08-08 | Pinned for the bundled Windows update verifier. |
| [fake-indexeddb](https://www.npmjs.com/package/fake-indexeddb) | 6.2.8 | 6.2.8 | 6.2.8 | 2026-11-08 | Current stable resolution. |
| [fastify](https://www.npmjs.com/package/fastify) | 5.12.8 | 5.12.8 | 5.12.8 | 2026-11-02 | Current stable resolution. |
| [fflate](https://www.npmjs.com/package/fflate) | 0.8.3 | 0.8.3 | 0.8.3 | 2026-05-16 | Current stable resolution. |
| [jsdom](https://www.npmjs.com/package/jsdom) | 26.1.0 | 26.1.0 | 31.0.1 | 2026-11-13 | Retain verified version; review upstream changes before upgrading. |
| [lucide-react](https://www.npmjs.com/package/lucide-react) | 0.483.0 | 0.483.0 | 1.87.0 | 2026-12-03 | Retain verified version; review upstream changes before upgrading. |
| [pdf-lib](https://www.npmjs.com/package/pdf-lib) | 1.17.1 | 1.17.1 | 1.17.1 | 2021-11-06 | Current stable resolution. |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist) | 6.5.438 | 6.5.438 | 6.5.438 | 2026-11-01 | Keep PDF runtime and worker paired. |
| [react](https://www.npmjs.com/package/react) | 19.3.1 | 19.3.1 | 19.3.1 | 2026-10-14 | Maintain React and React DOM together. |
| [react-dom](https://www.npmjs.com/package/react-dom) | 19.3.1 | 19.3.1 | 19.3.1 | 2026-10-14 | Maintain React and React DOM together. |
| [temporal-polyfill](https://www.npmjs.com/package/temporal-polyfill) | 0.3.2 | 0.3.2 | 1.0.9 | 2026-11-29 | Retain verified version; review upstream changes before upgrading. |
| [tesseract.js](https://www.npmjs.com/package/tesseract.js) | 7.0.0 | 7.0.0 | 7.0.0 | 2025-12-15 | Current stable resolution. |
| [tsx](https://www.npmjs.com/package/tsx) | 4.23.15 | 4.23.15 | 4.23.15 | 2026-09-20 | Current stable resolution. |
| [typescript](https://www.npmjs.com/package/typescript) | 5.9.3 | 5.9.3 | 7.0.2 | 2026-07-08 | Retain verified version; review upstream changes before upgrading. |
| [vite](https://www.npmjs.com/package/vite) | 6.4.6 | 6.4.6 | 8.4.1 | 2026-12-02 | Patched Vite 6 line; avoids a simultaneous bundler migration. |
| [vitest](https://www.npmjs.com/package/vitest) | 3.2.7 | 3.2.7 | 5.1.2 | 2026-11-25 | Both 4.1.12 and 5.1.2 timed out in three artwork regressions. Keep the current local and CI runner with the full tests. The production image excludes it. |


## Prompt 1.13 follow-up

The accepted candidate retains Android SDK 37, Media3 1.11.1, Electron 45.6.1, and the pinned build inputs. The root runtime dependency audit reported zero advisories. GitHub's Dependabot alerts endpoint was disabled. The complete development and desktop packaging audits recorded outstanding toolchain advisories in the local 1.13 audit. Runner qualification is assigned to 06 and packaging-chain qualification to 29. The required upstream fixes cross major versions. Open major upgrades and pinned Actions proposals stay in the reviewed maintenance queue.
