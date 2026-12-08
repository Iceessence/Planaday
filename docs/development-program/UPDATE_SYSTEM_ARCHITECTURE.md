# Planaday update system architecture

Application versions follow the consolidated-prompt milestone and patch policy. The app compares version components numerically. Android build codes advance separately from the version string, and the signed channel advances its own sequence on promotions and refreshes. The single Verified channel uses the existing signing keys and promotes after engineering acceptance. Owner physical-device testing follows publication. [Release and version policy](GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure)

Prompt 1.10C. This record describes how Planaday discovers, authenticates, downloads and installs its own updates on Android, Windows and Docker, and how releases are promoted to the verified channel. Owner-facing instructions are in [SOFTWARE_UPDATES.md](../deployment/SOFTWARE_UPDATES.md). This file holds no key material, private addresses or security findings.

## 1. One discovery path for every platform

Planaday reads a single public channel document per release channel:

`https://raw.githubusercontent.com/Iceessence/Planaday/update-channel/channels/verified.json`

- It lives on the orphan branch `update-channel`, which contains only channel documents and their history. Ordinary development never touches that branch; only `.github/workflows/promote-verified.yml` writes to it, and never with a forced push.
- GitHub serves it anonymously with an ETag. Clients send `cache: 'no-cache'`, so an unchanged document costs a `304`. Redirects, credentials and referrers are refused or omitted. Planaday sync credentials are never sent to GitHub or GHCR.
- The document is at most 256 KiB. One check makes one small request; release assets are downloaded only after a user chooses to download (or enables automatic download).
- Android, Windows and the Docker server all describe the same release in one manifest. There is no separate per-platform discovery system.

Immutable records continue unchanged: versioned GitHub prereleases (`vX.Y.Z-rc.N`) with `SHA256SUMS.txt`, `provenance.json`, `android-build-info.txt` and `docker-image.txt`, versioned and source-commit Docker tags, and image digests. The channel is a separate, moving pointer to one of those immutable releases.

## 2. Document format

```json
{
  "format": "planaday-update-channel",
  "formatVersion": 1,
  "keyset":   { "payloadType": "application/vnd.planaday.update-keys.v1+json",     "payload": "<base64>", "signatures": [{ "keyid": "…", "sig": "<base64>" }] },
  "manifest": { "payloadType": "application/vnd.planaday.release-channel.v1+json", "payload": "<base64>", "signatures": [{ "keyid": "…", "sig": "<base64>" }] }
}
```

Both envelopes are [DSSE v1](https://github.com/secure-systems-lab/dsse). The design follows the role separation of The Update Framework (an offline root that delegates to an online signing role, with versioned metadata, expiry and rollback floors) without adopting its full repository layout, which Planaday's single-publisher model does not need.

### Key set (signed by the root key)

`schema`, `version` (only moves forward), `issued`, `expires`, `keys[]` (each: `keyid`, `role: "release"`, `algorithm: "ed25519"`, `publicKey`, `channels[]`, `notBefore`, `notAfter`) and `revokedKeyIds[]`. The committed copies are `release/update-keys/keyset-v1.json` (readable) and `keyset-v1.dsse.json` (signed).

### Release manifest (signed by a release key)

`schema`, `channel`, `sequence`, `issued`, `expires`, then:

| Section | Fields |
| --- | --- |
| `release` | version, tag, prerelease, publishedAt, sourceCommit, notesUrl (the GitHub release page), summary lines (plain text) |
| `android` | packageId, versionCode, minSdk, abis, certificateSha256, url, size, sha256 |
| `windows` | arch (`x64`), format (`portable`), url, size, sha256, authenticodeSigned (currently `false`) |
| `docker` | repository, versionTag, digest, platform, channelTag (`verified`) |
| `compatibility` | minServerVersion, minClientVersion, updateServerFirst, syncProtocolVersion, verifiedUpgradeFrom {android, windows, docker}, notes |
| `migration` | schemaChanges (required), notes |
| `backup` | recommended, notes |
| `limitations` | plain-text lines |
| `provenance` | nativeRun and dockerRun (Actions run URLs), checksumsUrl, provenanceUrl |
| `releaseNotes` (optional, since GOV-2026-12-07) | added, improved, fixed, knownIssues (plain-text lines, at most 12 each) |
| `verification` (optional, since GOV-2026-12-07) | The AI Verified report: format, status (`ai-verified`), version, sourceCommit, verifiedAt, sections (id, title, level, result, facts), metrics, runs ([release governance](RELEASE_GOVERNANCE.md#3-ai-verified-requirements)) |

Unknown fields are ignored, so `releaseNotes` and `verification` are an extension: apps from before the amendment verify the same signature and read the same release fields, and newer apps show the extension when present. From 5.1.9, Software Updates reads both only from the document whose signature it verified (`extensionsFromVerifiedDocument` in `src/core/releaseVerification.ts`, outside the verifier, so `desktop/updateVerifier.cjs` is unchanged). It shows a report only when the report names the offered version and source commit, uses known levels, results and metrics, contains plain text and leaves physical-device testing to the owner. Anything else is dropped without affecting the update itself. The builder cross-checks the report against the release files (native and Docker publication runs, the isolated Docker assertion count) and refuses a promotion without it (`build --require-verification`). An unknown `formatVersion` or major `schema` is refused with "download the update manually", so a future format can never be half-understood. Compatibility statements come from the reviewed per-release input file (`release/channel/inputs/<version>.json`); nothing is inferred.

## 3. Cryptography

| Item | Choice |
| --- | --- |
| Signature algorithm | Ed25519 (RFC 8032). Clients verify with `@noble/ed25519` (strict verification); the signer uses Node `crypto`. |
| Canonical representation | None needed: signatures cover the DSSE pre-authentication encoding `"DSSEv1" SP len(type) SP type SP len(payload) SP payload` of the exact published payload bytes. Clients parse the payload only after the signature verifies. |
| Key identifier | First 32 hex characters of SHA-256 over the raw 32-byte public key. |
| Root key | `3ba077728a1859f83faa33ebc80fefde`. Offline, held by the owner outside Git. Built into every client (`src/core/updateTrust.ts`) and into the Windows main-process verifier bundle. Signs key sets only. |
| Release key | `e15dc94535de067540b0a934fe52e43f`. Stored only in the GitHub Actions secret `PLANADAY_UPDATE_SIGNING_KEY`, available to the promotion workflow. Authorized for `verified` only, valid until 2029-12-01. |
| Tooling | `scripts/release/update-signing.mjs` (key generation, signing, assembly). Private keys are read from a file path or environment variable, never from the command line, and never printed. |

No private key is present in the repository, the Android APK, the Windows executable, the Docker image or any workflow log. Test builds may carry disposable test keys only through `VITE_PLANADAY_UPDATE_TEST_TRUST` together with `PLANADAY_ALLOW_TEST_UPDATE_TRUST=1`; such builds label themselves "Test update trust", and `verify-production-bundle.mjs`, `build-desktop-updater.mjs`, `verify-desktop-package.mjs` and the Windows CI job refuse them for release.

## 4. What a client checks, in order

`verifyChannelDocument` in `src/core/updateSecurity.ts` (the same code runs in the Android WebView, the Windows renderer and, bundled as `desktop/updateVerifier.cjs`, the Windows main process):

1. Document `format` and `formatVersion`.
2. Key-set envelope type and a valid signature from a built-in root key.
3. Key-set version is not below the device's floor (`max(build minimum, highest seen)`), and the key set has not expired.
4. Manifest envelope signed by a key from that key set that is not revoked, is authorized for the requested channel, and is inside its validity window.
5. Manifest schema and every field (lengths, patterns, enums). Artifact URLs must equal `https://github.com/Iceessence/Planaday/releases/download/<tag>/<file>`; the image repository must be `ghcr.io/iceessence/planaday`.
6. Manifest channel equals the requested channel; `issued` is not in the future (10-minute skew allowance); `expires` has not passed.
7. Sequence is not below the highest accepted sequence; an equal sequence must have the identical payload hash (replay conflict otherwise).

Only then are versions, URLs, sizes, checksums or compatibility statements used. Downloads are then checked against the signed size and SHA-256, so a checksum fetched from the same place as the executable is never trusted on its own. Android additionally requires the package `com.dayplana.planner`, a higher version code, and the signing certificate `b380fd46…28c9` before handing the APK to the system installer.

## 5. Freshness, offline use and failures

- Manifests expire 30 days after issue. `promote-verified.yml` re-signs the current manifest weekly (Mondays) with a higher sequence and the same release, so a working channel never expires. A frozen copy served by an attacker stops being accepted within 30 days, and never after a newer sequence was seen.
- The device stores the last verified document, the highest sequence with its payload hash, and the key-set floor. The stored document is re-verified, including expiry, every time it is used; an expired copy is never used to download.
- Offline, DNS, TLS, timeout (15 s), rate-limit (honouring `Retry-After`), interrupted reads, invalid signatures, expired metadata and revoked keys each produce a specific message in Settings → Software Updates. Planaday itself keeps working; automatic checks back off and never run more often than every 30 minutes.
- TLS certificate validation is never disabled.

## 6. Downgrade and replay protection

- The sequence floor rejects older manifests; equal sequence with different content is a replay conflict.
- The key-set version floor rejects older key sets after a rotation.
- Clients only offer versions higher than the installed one (Android also compares version codes).
- The promotion workflow refuses to move the channel to a lower version than the channel or the current `:verified` image.

## 7. Channel authorization

A release key lists the channels it may sign. The current key may sign `verified` only. Clients request one channel and refuse a manifest for any other. Only `verified` is exposed in the interface; `beta`, `experimental` and `stable` exist as reserved identifiers (`UpdateChannelId`) with no URL, so they cannot be selected.

### Future channels

To add Beta or Experimental later (separately authorized): create a key set version that authorizes a key (preferably a separate one) for the new channel, publish `channels/<name>.json` on `update-channel`, add its URL to `channelUrls`, add a selector that defaults to Verified and explains the risk, and keep users on Verified unless they opt in. Switching channels keeps the same sequence, key-set and version floors, so it cannot bypass signatures, minimum versions or compatibility checks. "Stable" is reserved for a future commercial release policy. A verified Phase 01 prerelease is a fully checked development build; it is not a commercially stable release.

## 8. Key rotation and compromise recovery

**Planned rotation of the release key** (no client change needed):
1. `node scripts/release/update-signing.mjs keygen-release-secret PLANADAY_UPDATE_SIGNING_KEY_NEXT` (stores the key in a new secret, prints only the public key and key ID).
2. Write `release/update-keys/keyset-v<N+1>.json` listing the new key (and the old one until it is retired), sign it offline with the root key (`PLANADAY_UPDATE_ROOT_KEY_FILE=<offline file> node scripts/release/update-signing.mjs sign-keyset …`), commit both files.
3. Swap the secrets, then promote or refresh. Clients accept the new key set because the root signed it, and raise their floor to N+1.

**Release key compromise:**
1. Delete the secret, create a new release key as above.
2. Sign a new key set version that lists only the new key and puts the old key ID in `revokedKeyIds`. Commit it.
3. Re-promote the current verified release with a sequence higher than anything the attacker could have published. Clients that see the new key set reject everything signed by the old key.
4. In the next release, raise `minKeysetVersion` in `src/core/updateTrust.ts` so new installs never accept the old key set.

**Root key compromise or loss:** the root is built into clients, so recovery needs a client release. Generate a new root offline, ship a release whose `rootKeys` lists the new key (and, during a planned rotation, the old one), raise `minKeysetVersion`, and sign key sets with the new root. Clients that never install that release keep trusting the old root; tell users to download the new release manually from GitHub. Keep the offline root key backed up in two places the owner controls.

**Expiry dates:** key set v1 and the release key expire on 2029-12-01. Publish a new key set before then.

## 9. Promotion workflow and recovery

`.github/workflows/promote-verified.yml`, run with the release tag by `npm run release:promote` as part of every release (the AI Verified gate, a dry run, then the real run; owner policy of Prompt 1.12 as amended by GOV-2026-12-07, no human approval unless the governance record requires it), by hand (`dry_run` defaults to true), or weekly to refresh. It uses one concurrency group (`planaday-verified-channel`), so two promotions never run at once. In order:

0. For a tag, the `ai-verified` job runs the policy gate in promote mode on a full checkout of `main` (records) with history and tags. A failure stops the run before the `promote` job starts. When `release/policy/governance.json` requires independent approval, the `approval-policy` and `independent-approval` jobs run next and the promotion waits for that approval.
1. Build the production verifier and read the current channel (anonymously) and the current `:verified` digest.
2. Refuse a draft release, resolve the tag's commit, download every asset anonymously, check `SHA256SUMS.txt`, read the APK's package, version code and signer (aapt2 and apksigner from build-tools 36.0.0, as in the native build; the parser also reads the per-scheme listing of build-tools 37 and refuses any signer line it does not recognize), and confirm the provenance names the same commit.
3. Confirm the native and Docker workflow runs for that commit succeeded, and read the image's digest, version and source labels anonymously from GHCR.
4. Refuse to move backward (channel version or `:verified` version label). A release that both the channel and `:verified` already name is not signed or moved again; only step 11 runs.
5. Build the manifest with sequence + 1, sign it with the release key, assemble it with the newest key set, and verify it with the same production verifier the clients use (including the sequence and replay floors).
6. Check every download URL and size. Upload the signed document as a workflow artifact (checkpoint).
7. Stop here on a dry run.
8. Point `:verified` at the immutable digest (`docker buildx imagetools create`, skipped when already equal; never `latest`).
9. Commit `channels/verified.json` and `channels/history/verified-<sequence>-<version>.json` to `update-channel` (fast-forward only).
10. Read the public URL until it serves the new document, verify it again, and confirm `:verified` resolves to the manifest's digest.
11. Attach the signed document to the release as `planaday-verified-channel-<sequence, 8 digits>.json` with `gh release upload` (never `--clobber`), download it back anonymously, compare and verify it. An identical existing asset is accepted; a different one with the same name stops the run, because release files are never replaced.

Every step is idempotent: rerunning the same tag after any interruption repeats checks, skips the tag move if it is already done, and signs a fresh sequence. Once both channels name the release, a rerun only completes a missing attachment.

### Partial promotion: detect, reconcile, resume

| Situation | How it shows | What to do |
| --- | --- | --- |
| Docker image published, native release failed | Image tag exists; no GitHub release (or a draft) | Do not promote. Fix forward with a new version; never reuse the version or retag the image. |
| Native release published, manifest not published | Release exists; channel still shows the previous version | Rerun the promotion for the tag. |
| Signed but stopped before publishing | Checkpoint artifact exists; channel unchanged | Rerun; a new sequence is signed. Signed-but-unpublished documents are harmless. |
| `:verified` advanced, channel not updated | The promotion warns that `:verified` and the channel disagree | Rerun the promotion for the same tag; it skips the tag move and publishes the channel. Until then, Dockge users may already receive the new server while clients still see the previous release; both are verified releases. |
| Channel and `:verified` published, attachment missing | The release has no `planaday-verified-channel-*.json` | Rerun the promotion for the same tag; it attaches the channel's current signed document and changes nothing else. |
| Developer stopped mid-promotion | Run log and `RELEASE_CHECKPOINTS.md` | Read the last run, then rerun for the same tag. |

The weekly refresh refuses to run while `:verified` and the channel disagree, so an inconsistent state is reported rather than hidden. GitHub releases, GHCR and the channel branch are independent systems; publication across them is ordered and verified, not atomic.

## 10. Platform installers (summary)

- **Android** (`android-native/PlanadayUpdatePlugin.java`): download to app-private storage, verify size, SHA-256, package, version code and signing certificate, then open the system installer through `PackageInstaller`. Android always asks the user; there is no silent installation. Unknown-source permission is requested only when needed. Identity: `com.dayplana.planner`, origin `http://localhost`, certificate SHA-256 `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`.
- **Windows** (`desktop/updater.cjs`): only the portable executable updates itself, without administrator rights. The main process downloads to the user-data `updates` folder, verifies the signed size and SHA-256, and a Windows PowerShell 5.1 helper replaces the program after it closes, keeps `<exe>.previous`, relaunches, waits for the new version to confirm start-up, and restores the previous program if it does not (unless the release changes stored data). Programs reached through links or junctions, or in folders the user cannot write, are told to update manually. Storage origin `http://127.0.0.1:41932` is unchanged. The executable is not Authenticode-signed and the interface says so.
- **Docker** (owner-initiated): the stack uses `ghcr.io/iceessence/planaday:verified` and the owner clicks Update in Dockge. See [SOFTWARE_UPDATES.md](../deployment/SOFTWARE_UPDATES.md#docker-and-dockge). The server never receives Docker socket access and nothing updates unattended.
