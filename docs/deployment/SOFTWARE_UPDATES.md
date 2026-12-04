# Planaday software updates

How Planaday finds, checks and installs updates on Android, Windows and your Docker server. The technical design (keys, signatures, promotion) is in [UPDATE_SYSTEM_ARCHITECTURE.md](../development-program/UPDATE_SYSTEM_ARCHITECTURE.md).

## What "Verified" means

Planaday follows one release channel, **Verified**. A release reaches it only after the Android app, the Windows program and the Docker image were built from the same commit, passed every automated test and security gate, were published as a GitHub prerelease, and had their downloads, checksums and image digest checked again by the promotion workflow. The release information is then signed.

During the current development phase, Verified means *engineering-verified*. The owner tests each release on physical devices after it is published. Until that has happened, the release notes and the details in Settings → Software Updates say that physical-device testing is pending. If a release turns out to be defective, a newer corrective release follows; Planaday never offers an older version as an update, and every earlier release stays downloadable on GitHub.

Verified is not the same as a commercially stable release. Phase 01 versions are prereleases (`vX.Y.Z-rc.N`). Beta, Experimental and Stable channels are not offered yet; when they are, Verified stays the default and nobody is moved to another channel without choosing it.

## Getting the updater the first time

5.0.23 is the first version with the updater. Planaday 5.0.22 and earlier cannot find updates, so install 5.0.23 by hand once, from its [GitHub release](https://github.com/Iceessence/Planaday/releases/tag/v5.0.23-rc.1). Later versions then arrive through Settings → Software Updates.

- **Android:** download `Planaday-5.0.23-Android-<build>.apk` on the phone and open it. Android installs it over the existing app (same package and signing key), so data, sign-in and settings stay. Do not uninstall the old app first: that would erase its data.
- **Windows:** close Planaday, then put `Planaday-5.0.23-Windows-x64-Portable.exe` where your current program is (replace it, or keep the same file name your shortcut uses). Start it the same way as before, with the same profile, so your data stays.
- **Docker server:** make the [one-time Dockge change](#one-time-change) below. After that, Dockge's **Update** button installs each verified release.

## Settings → Software Updates

Open **Settings → Software Updates**, or tap the version label at the top of Settings. The page shows:

- The installed version (and Android build number), platform, connected server version and channel.
- The last successful check, the last attempt and the next automatic check.
- The latest verified release, what changed, known limitations, whether it upgrades stored data, and whether a backup is recommended.
- **Check for Updates**, **Download Update**, **Install Update** (Android) or **Update & Restart** (Windows), **Cancel Download**, **Retry Download**, **View Release Notes**, **Remind Me Later**, **Skip This Version**, **Open Manual Download**, **Manage Update Preferences** and **View Update History**.

Preferences (kept across updates):

| Setting | Default |
| --- | --- |
| Check for updates automatically | On, once a day |
| Check when Planaday opens | On |
| Check every | 6 hours, 12 hours, a day, 3 days or a week |
| Notify me about new versions | On (silent, once per version, never on the alarm channel) |
| Download new versions automatically | Off. When on: Wi-Fi or Ethernet only, no metered connections, and not below 30% battery, unless you change those. Installation always waits for you. |

Planaday never installs an update by itself. If GitHub is unreachable, rate-limited, or you are offline, Planaday keeps working normally and shows why the check failed.

Before installing, Planaday lists what needs attention: a ringing alarm (which must be dismissed first), an alarm due in the next 15 minutes, no Full ZIP backup in the last seven days, unsaved text, changes not yet synchronized, a database upgrade, playing music, and running timers (which continue afterwards). It offers **Create Full ZIP Backup** there. Low free storage and a server that is too old for the release are shown on the page before you download.

## Android

1. Choose **Download Update**. Planaday downloads the APK into its own storage and checks its size, SHA-256, package name (`com.dayplana.planner`), build number and signing certificate against the signed release information. A download that fails any check is deleted.
2. Choose **Install Update**. The first time, Android asks you to allow **Install unknown apps** for Planaday; choose **Open Android Setting**, allow it, and come back. The verified download is kept.
3. Android shows its own installation screen. Confirm it. Android may close Planaday while it installs. Your tasks, settings, server connection and credentials stay, because the package, signing key and storage are unchanged.

If you cancel, or Android refuses (for example on a device that blocks unknown sources by policy), Planaday reports it and the current version keeps running. You can always use **Open Manual Download** to install the APK from the GitHub release yourself.

A future Google Play edition would update through Google Play instead; this direct updater is turned off in such builds.

## Windows

In-app replacement works for the **portable** Planaday program (`Planaday-<version>-Windows-x64-Portable.exe`), run from a folder you own, with no administrator rights.

1. Choose **Download Update**. Planaday downloads the new program into its own data folder and checks its size and SHA-256 against the signed release information.
2. Choose **Update & Restart**. Planaday saves your work and closes. A small helper replaces the program file, keeps the previous one next to it as `<program>.exe.previous`, and opens the new version with the same profile, data and credentials (storage origin `http://127.0.0.1:41932` is unchanged).
3. If the new version does not confirm a successful start within 90 seconds, the helper restores the previous program and reopens it, and Settings → Software Updates explains what happened. Releases that upgrade stored data are not rolled back automatically, because an older version might not read the upgraded data; restore from your backup instead if needed.

The Windows program is not Authenticode-signed, so Windows SmartScreen may warn when you start a manually downloaded copy. In-app updates are protected by the signed SHA-256 instead.

In-app replacement is not offered (use **Open Manual Download**) when Planaday runs from a read-only or protected folder, through a link or junction, from an unpacked development copy, or on a non-x64 Windows. To return to the previous version manually: close Planaday, rename `<program>.exe` aside, and rename `<program>.exe.previous` to `<program>.exe`.

## Docker and Dockge

The server updates only when you press **Update** in Dockge. Nothing updates it unattended: no Watchtower, no Docker socket inside Planaday, no deployment from GitHub.

The moving tag `ghcr.io/iceessence/planaday:verified` always points at the image of the newest verified release, by immutable digest. Versioned tags (`:5.0.23`), commit tags (`:sha-<commit>`) and digests never change. `:latest` is not used.

### One-time change

Do this once, when you are ready to move the server to the newest verified release, because the first Update pulls it.

1. Back up the server: in a Planaday app, **Create Full ZIP Backup**, and follow the [cold backup procedure](README.md#stop-the-app-briefly-and-back-up-the-live-data) for the database volume and blob folder. Note the current digest (see [Record the running image](#record-the-running-image)) and `serverId` and `syncEpoch` from `/api/health`.
2. In Dockge, open the Planaday stack (**dayplana**) and choose **Edit**.
3. In the `dayplana` service, delete the line `pull_policy: never`. Leave no `pull_policy` on that service. Change nothing else: volumes, ports, environment, user, networks and any other services stay as they are.
4. If the stack also contains services built locally (for example a GPU worker with `build:`, or an image you built on the host), make sure each of them has `pull_policy: never`. Without it, Dockge's Update stops with "pull access denied" because those images are not in a registry.
5. In the stack's `.env`, set `PLANADAY_IMAGE=ghcr.io/iceessence/planaday:verified`.
6. Choose **Save**, then **Update**. Dockge pulls the verified image and recreates only the Planaday container.
7. Check `/api/health`: the expected `version`, the same `serverId` and `syncEpoch`, `"authEnabled": true` and `"endpointProof": 1`. Sync one device.

The current template is [dockge.compose.yml](dockge.compose.yml) with [dockge.env.example](dockge.env.example).

### Each later update

1. Settings → Software Updates in any app, or the GitHub release, tells you that a new verified release exists, whether to update the server first, whether it changes stored data, and whether a backup is recommended.
2. Back up as above when recommended.
3. In Dockge, open the stack and press **Update**.
4. Check `/api/health` as in step 7.

**Start** and **Restart** never pull a new image with this configuration. Only **Update** does.

### What was verified

On a disposable GitHub Actions runner, the real Dockge web interface (Dockge 1.5.0, Docker Compose 2.34.0) ran a stack built from [dockge.compose.yml](dockge.compose.yml), with two locally built stand-in GPU services and a local registry standing in for `:verified` (workflow [Verify Dockge Update (isolated)](../../.github/workflows/verify-dockge-update.yml), script [verify-dockge-update.mjs](../../scripts/verify-dockge-update.mjs)). After the tag advanced from 5.0.20 to 5.0.22, clicking **Update** in the browser:

- pulled the new image and recreated the Planaday container on it, which then reported 5.0.22;
- kept the server identity and sync epoch, the signed-in session, records, attachment bytes, the database volume, the blob bind mount, environment variables, the published port and the unprivileged user `3000:3000`;
- left both locally built GPU services running without rebuilding, pulling or recreating them.

| Planaday `pull_policy` | Local services | Start pulls? | Update moves to the new image? |
| --- | --- | --- | --- |
| not set (recommended) | `never` | No | **Yes** |
| `always` | `never` | Yes, on every Start | Yes |
| `missing` | `never` | No | No |
| `never` (5.0.x template) | `never` | No | No |
| not set | not set | No | No: Update fails on the local images |

Not verified there: your production server, its HTTPS reverse proxy and Tailscale. They run outside the Planaday container and Update does not touch them, but check them after the first update. Dockge's **Update** also pulls every other registry image in the same stack; services pinned to a digest or to an unchanged tag are not recreated.

### Record the running image

On the Docker host:

```bash
docker image inspect --format '{{join .RepoDigests "\n"}}' "$(docker inspect --format '{{.Image}}' dayplana)"
curl -fsS http://127.0.0.1:3000/api/health
```

Keep the `ghcr.io/iceessence/planaday@sha256:…` line and the health output with your backup notes. Every release page also lists its digest.

### Roll back

A rollback is your decision for your server. It does not change the verified channel for anyone else, and `:verified` is never moved backward as an ordinary rollback.

1. Read the newer release's notes. If it changed stored data (**Database upgrade** in Settings → Software Updates), an older image may not read the data: restore the backup taken before the update instead of only changing the image, following [Roll back](README.md#roll-back).
2. Back up the current state first (cold backup), so the rollback itself can be undone.
3. Pin the previous verified digest: in the stack `.env` set `PLANADAY_IMAGE=ghcr.io/iceessence/planaday@sha256:<previous digest>`, then **Save** and **Update** (Update pulls the pinned image if it is not on the host).
4. Check `/api/health`: the older `version`, the same `serverId` and `syncEpoch`. Apps from 5.0.19 onward check endpoint proof; rolling the server back below 5.0.19 makes those devices refuse it until it is updated again or the address is approved again in **Settings → Connections & Failover**.
5. When a fixed verified release is available, set `PLANADAY_IMAGE=ghcr.io/iceessence/planaday:verified` again and press **Update**.

## Update order

When a release says **Update the server first**, update the Docker stack before the apps. Settings → Software Updates shows the connected server's version and warns when the server is older than a release requires. A newer app talking to an older server, or the reverse, is listed in the release's compatibility notes; nothing is assumed compatible without a test.

## Troubleshooting

| Message | Meaning |
| --- | --- |
| This device is offline / GitHub could not be reached | Network, DNS or secure-connection problem. Planaday tries again later. |
| GitHub asked Planaday to wait | GitHub rate limit; the next check waits as GitHub asked. |
| Release information has expired | The signed information is more than 30 days old. Check again later; if it persists, the channel is not being refreshed. |
| Not signed by a trusted key / signed with a revoked key | The information was rejected. Nothing was downloaded. |
| Older release information was offered / Two different releases claim the same sequence | A replay or rollback attempt was ignored. |
| The download does not match the signed checksum | The file was deleted. Try again, or download manually and compare with `SHA256SUMS.txt`. |
| Test update trust — not a production build | You are running a test package. Do not use it for real data. |

Update history (Settings → Software Updates → View Update History) keeps the last 100 update events on the device, without credentials or personal data.
