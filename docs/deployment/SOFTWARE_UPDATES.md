# Planaday software updates

How Planaday finds, checks and installs updates on Android, Windows and your Docker server. The technical design (keys, signatures, promotion) is in [UPDATE_SYSTEM_ARCHITECTURE.md](../development-program/UPDATE_SYSTEM_ARCHITECTURE.md).

## What "Verified" means

Planaday follows one release channel, **Verified**. A release reaches it only after the Android app, the Windows program and the Docker image were built from the same commit, passed every automated test and security gate, were published as a GitHub prerelease, and had their downloads, checksums and image digest checked again by the promotion workflow. The release information is then signed.

Verified is not the same as a commercially stable release. Phase 01 versions are prereleases (`vX.Y.Z-rc.N`). Beta, Experimental and Stable channels are not offered yet; when they are, Verified stays the default and nobody is moved to another channel without choosing it.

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

The section below is completed once the isolated Dockge verification has run; see the [release checkpoints](../development-program/RELEASE_CHECKPOINTS.md).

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
