# Planaday setup and updates

For the music reliability candidate, build your server, Windows and Android artifacts from the same candidate commit. Use the candidate commit in the archive commands below in place of the original release tag. Review the fixture verification and open release gates before updating your live stack. [5.0.0 music reliability candidate](../audits/planaday-final-music-reliability/README.md)

This guide upgrades your existing Dockge stack **dayplana** and installs matching **Planaday 5.0.0** Windows and Android clients. The web app comes with the server. Windows and Android each ship their own web bundle and need their own updates.

| Open | Address |
| --- | --- |
| Dockge stack manager | http://192.168.88.31:5001 |
| Planaday web app and native sync base URL | http://192.168.88.31:3000 |
| Version, sync protocol and server identity | http://192.168.88.31:3000/api/health |
| TrueNAS storage | 192.168.88.49 |

An earlier check reported version 4.1.0 and protocol 2 at the live address. Check the current health endpoint before an update. Version 5.0.0 keeps sync protocol 2. Use a source archive or image from the exact Git revision you intend to install on all devices.

These instructions cover the clients for the existing port 3000 deployment. Their Android package is `com.dayplana.planner` and their Windows app is named **Planaday**. The separate **Planaday Native** Kotlin project has Android package `com.planaday.nativeapp`, its own backups, and its own PostgreSQL sync stack on port 8420. Use that project's [setup guide](https://github.com/Iceessence/Planaday-Native/blob/main/README.md) and [Compose file](https://github.com/Iceessence/Planaday-Native/blob/main/deployment/docker-compose.yml) if those are the apps you have installed.

## Routine update from a published release

From 5.0.23, the stack can follow the verified channel: set `PLANADAY_IMAGE=ghcr.io/iceessence/planaday:verified`, remove `pull_policy: never` from the Planaday service once, and press **Update** in Dockge when you choose. See [Docker and Dockge](SOFTWARE_UPDATES.md#docker-and-dockge) for the one-time change, what was verified, and rollback. The pinned-digest procedure below still works, and is the way to pin or roll back to one exact release.

Planaday releases from 5.0.4 onward provide a tested server image. Each release includes the commands, digest, checksums, Windows and Android steps, and rollback details. The current prerelease is [v5.0.20-rc.1](https://github.com/Iceessence/Planaday/releases/tag/v5.0.20-rc.1).

1. Find the stack, its storage and the current health. Note `serverId` and `syncEpoch`.
2. `docker pull ghcr.io/iceessence/planaday@<digest from the release>`. If the stack still has `pull_policy: never`, pull first; otherwise Dockge's **Update** pulls it.
3. Back up the database volume and blob folder with the app stopped. Verify the archive listings and hashes before deployment. [Cold backup procedure](#stop-the-app-briefly-and-back-up-the-live-data)
4. Change only the image. Set `PLANADAY_IMAGE=ghcr.io/iceessence/planaday@<digest>` in the stack `.env`, or replace the literal `image:` line if your stack has one. Keep everything else. Save, then **Update** (or **Deploy**).
5. Check that health reports the new version, the same `serverId` and `syncEpoch`, `authEnabled: true` and a healthy container. Sync one device.
6. To roll back, put the previous image back and deploy. The release notes say whether the data changed and what was tested.

From 5.0.32 the image also makes combined backups of the database and attachments without stopping the server, checks them by hash and restores them into new storage. [Server disaster recovery](DISASTER_RECOVERY.md) covers these backups, an isolated restore test, the TrueNAS checks and recovery after a loss.

5.0.20 changes music playback, the player and the queue in the apps. The server image carries the same database schema and sync protocol as 5.0.19, and its health still reports `"endpointProof": 1`. Update the server first, then Windows, then Android in place.

5.0.19 lets signed-in devices confirm that a server address holds their sign-in before they send it, and `/api/health` reports `"endpointProof": 1`. Update the server first. Apps from 5.0.19 keep working with an older server through the earlier server ID check. If the server is rolled back after a device has synced with 5.0.19, that device blocks the server until the server is on 5.0.19 again or the address is approved again in **Settings → Connections & Failover**. The SQLite schema is unchanged.

5.0.17 adds shared profile artist credit defaults and track corrections to the 5.0.16 listening history and rating sync. Update the server before or together with the apps. Older apps keep their existing behavior, and 5.0.17 clients retain queued artist edits until a compatible server is available. The backup and upgrade path uses the existing settings, volumes, authentication keys and networking.

Use digests, not `latest`. The sections below describe the earlier build-from-source procedure and remain for reference.

## 1. Back up each device first

1. On each existing Android, Windows, or browser installation, go to **Settings & Themes → 3-Mode Sync → Sync Now** if the device already uses the server. Wait for the queue to drain where possible.
2. In **Settings & Themes → Backup & Export**, choose **1-Click Full ZIP Backup (with Blobs)**. Save each ZIP outside the app and label it by device and date. Keep any device with offline or unsynced data intact until you verify the records and attachments after the update.
3. In a spare installation or emulator, disconnect it from the production network and use **Import JSON / ZIP Backup** to confirm any critical export opens and contains the expected records and attachments. Imported records can overwrite records with matching IDs. A backup can restore connection settings, and an import clears the saved sync authorization.
4. Take the server backup below before deploying the new image. Keep a second copy of critical backups on separate storage.

## 2. Update the Dockge server

Run these Bash blocks on **the machine that runs the Dockge Docker engine** at `192.168.88.31`. Use an account that can run Docker and read the storage mounts. Stay in the same shell so the variables stay available.

### Find the current database volume and blob mount

~~~bash
docker inspect dayplana --format \
  '{{range .Mounts}}{{printf "%s\t%s\t%s\t%s\n" .Destination .Type .Name .Source}}{{end}}'
docker inspect dayplana --format \
  '{{index .Config.Labels "com.docker.compose.project.config_files"}}'

DB_VOLUME="$(docker inspect dayplana --format \
  '{{range .Mounts}}{{if and (eq .Destination "/data") (eq .Type "volume")}}{{.Name}}{{end}}{{end}}')"
BLOBS_DIR="$(docker inspect dayplana --format \
  '{{range .Mounts}}{{if and (eq .Destination "/data/blobs") (eq .Type "bind")}}{{.Source}}{{end}}{{end}}')"
STACK_DIR="$(docker inspect dayplana --format \
  '{{index .Config.Labels "com.docker.compose.project.working_dir"}}')"
OLD_IMAGE="$(docker inspect dayplana --format '{{.Image}}')"

printf 'Volume: %s\nBlobs: %s\nStack: %s\n' "$DB_VOLUME" "$BLOBS_DIR" "$STACK_DIR"
docker volume inspect "$DB_VOLUME" --format '{{.Name}} {{.Mountpoint}}'
findmnt --target "$BLOBS_DIR"
curl -fsS http://127.0.0.1:3000/api/health
~~~

Check that the volume name is present and the blob source is the intended path. Use `findmnt` to confirm it is backed by the intended storage. A disconnected TrueNAS mount can leave a local directory at the same path. Save the health response, especially `serverId` and `syncEpoch` if supplied. A different server identity after a routine update can mean the app opened a different database. Resolve any unexpected mounts before proceeding.

### Build the image while the old server is still running

Copy `planaday-5.0.0-source.tar.gz` from the release files into your home directory on the Dockge host. To recreate the archive, run the following in PowerShell from the release checkout.

~~~powershell
$archive = Join-Path $env:USERPROFILE 'Downloads\planaday-5.0.0-source.tar.gz'
git archive --format=tar.gz --prefix=planaday-5.0.0/ -o $archive v5.0.0
Get-FileHash $archive -Algorithm SHA256
~~~

On the Dockge host, run `sha256sum "$HOME/planaday-5.0.0-source.tar.gz"` and compare it to `SHA256SUMS.txt` from the release files. Then build the image.

~~~bash
NEW_IMAGE=planaday-local:5.0.0
ARCHIVE="$HOME/planaday-5.0.0-source.tar.gz"
BUILD_DIR="$(mktemp -d "$HOME/planaday-build-5.0.0.XXXXXX")"
(
  set -eu
  test -n "$BUILD_DIR"
  tar -xzf "$ARCHIVE" --strip-components=1 -C "$BUILD_DIR"
  docker build --tag "$NEW_IMAGE" --label org.opencontainers.image.version=5.0.0 "$BUILD_DIR"
  docker image inspect "$NEW_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.version"}}'
)
~~~

Confirm the last command prints `5.0.0`. After the release commit is published to GitHub, repository writers can open **Actions → Build and Publish Dayplana Docker Image → Run workflow** and select its branch. Verify the run has the intended full commit. Run `docker buildx imagetools inspect ghcr.io/iceessence/planaday:sha-<short-commit>` and check the revision label with `--format '{{json .Image.Config.Labels}}'`. Pull `ghcr.io/iceessence/planaday@sha256:<digest>` on the Dockge host and use that full digest reference as `PLANADAY_IMAGE`. [GitHub workflow dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

### Stop the app briefly and back up the live data

Choose a private backup directory with enough room for the database and attachments. These commands use your home directory and assume Dockge's usual `compose.yaml` filename. Change the filename in the two references to `$STACK_DIR/compose.yaml` if discovery printed a different one.

~~~bash
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$HOME/planaday-backups/$STAMP"
ROLLBACK_IMAGE="planaday-local:rollback-$STAMP"

(
  set -eu
  umask 077
  test -n "$DB_VOLUME"
  test -n "$BLOBS_DIR"
  test -d "$BLOBS_DIR"
  test -f "$STACK_DIR/compose.yaml"
  mkdir -p "$BACKUP_DIR"
  cp "$STACK_DIR/compose.yaml" "$BACKUP_DIR/compose.yaml"
  if [ -f "$STACK_DIR/.env" ]; then cp "$STACK_DIR/.env" "$BACKUP_DIR/stack.env"; fi
  curl -fsS http://127.0.0.1:3000/api/health > "$BACKUP_DIR/health-before.json"
  docker image tag "$OLD_IMAGE" "$ROLLBACK_IMAGE"
  printf '%s\n' "$ROLLBACK_IMAGE" > "$BACKUP_DIR/rollback-image.txt"
  docker stop dayplana
  docker run --rm --user 0:0 --entrypoint sh \
    --mount "type=volume,source=$DB_VOLUME,target=/backup-source,readonly" \
    "$OLD_IMAGE" -c 'tar -C /backup-source -czf - .' > "$BACKUP_DIR/database-volume.tgz"
  docker run --rm --user 0:0 --entrypoint sh \
    --mount "type=bind,source=$BLOBS_DIR,target=/backup-source,readonly" \
    "$OLD_IMAGE" -c 'tar -C /backup-source -czf - .' > "$BACKUP_DIR/blobs.tgz"
  tar -tzf "$BACKUP_DIR/database-volume.tgz" > "$BACKUP_DIR/database-files.txt"
  grep -Fx './dayplana.sqlite' "$BACKUP_DIR/database-files.txt"
  tar -tzf "$BACKUP_DIR/blobs.tgz" > "$BACKUP_DIR/blob-files.txt"
  (cd "$BACKUP_DIR" && sha256sum database-volume.tgz blobs.tgz > SHA256SUMS)
  printf 'Backup verified and saved to %s\n' "$BACKUP_DIR"
)
~~~

Proceed after the block succeeds and the blob listing looks right. If it fails after the stop, `docker start dayplana` resumes the original deployment so you can correct the issue. Keep the saved Compose and environment files private. The app's scheduled SQLite snapshots under `/data/blobs/db-backups` cover database recovery. The separate blob archive covers attachments.

### Apply the YAML

1. Open **Dockge → dayplana → Edit** and paste [dockge.compose.yml](dockge.compose.yml) into the existing stack. Preserve any additional services you currently use. Use [dockge.env.example](dockge.env.example) for the three keys in its **.env** editor. Keep unrelated existing entries. For the source-build route, the following command prints the actual values to paste when you have run all the server blocks above.

   `printf 'PLANADAY_IMAGE=%s\nPLANADAY_DB_VOLUME=%s\nPLANADAY_BLOBS_DIR=%s\n' "$NEW_IMAGE" "$DB_VOLUME" "$BLOBS_DIR"`

   ~~~dotenv
   PLANADAY_IMAGE=planaday-local:5.0.0
   PLANADAY_DB_VOLUME=REPLACE_WITH_EXISTING_DOCKER_VOLUME_NAME
   PLANADAY_BLOBS_DIR=/mnt/Home_Storage/Platz_Home/Server_Files/Dayplana/blobs
   ~~~

2. Click **Deploy**. For a shell-based deploy after saving the YAML and `.env`, run `cd "$STACK_DIR"` then `docker compose config --quiet && docker compose up -d --force-recreate dayplana`. [Dockge deploy behavior](https://github.com/louislam/dockge/blob/master/backend/stack.ts)
3. Verify **5.0.0**, protocol **2**, `authEnabled: true`, the expected mounts, and the same server identity as before if the old build reported it. `setupRequired: true` is expected until you set up the first owner. Then complete the pairing steps in section 6.

   ~~~bash
   curl -fsS http://127.0.0.1:3000/api/health
   docker inspect dayplana --format '{{.State.Health.Status}} {{.Image}}'
   docker inspect dayplana --format \
     '{{range .Mounts}}{{printf "%s\t%s\t%s\n" .Destination .Name .Source}}{{end}}'
   docker exec dayplana sh -c \
     'id && ls -ld /data /data/blobs && test -w /data && test -w /data/blobs'
   docker logs --tail 80 dayplana
   ~~~

The database volume is external by its exact engine name. Compose fails if that name is missing. The service keeps UID/GID `3000:3000`. For a fresh server, create the volume explicitly with `docker volume create planaday_db`, set `PLANADAY_DB_VOLUME=planaday_db`, and make the volume root and the intended mounted blob directory writable by UID/GID `3000:3000` before starting. The existing server should show your existing data. Stop and check the mounts first if the database appears empty. For later upgrades, prepare the new image, back up, then change `PLANADAY_IMAGE` and deploy. [Docker Compose named volumes](https://docs.docker.com/reference/compose-file/volumes/)

### Roll back

If the new app never opened or wrote to `/data`, set `PLANADAY_IMAGE` to the saved `ROLLBACK_IMAGE` and redeploy. If it did open the data or you are unsure, keep the current data intact and restore the cold backup into a new volume and a separate directory on the same verified backing storage. Export any newer edits from the affected devices first. Use the original `BACKUP_DIR`, `STAMP`, `BLOBS_DIR` and `ROLLBACK_IMAGE` from the backup step.

~~~bash
(
  set -eu
  cd "$BACKUP_DIR"
  sha256sum -c SHA256SUMS
  RESTORE_VOLUME="planaday-restore-$STAMP"
  RESTORE_BLOBS_DIR="$(dirname "$BLOBS_DIR")/blobs-restore-$STAMP"
  if docker volume inspect "$RESTORE_VOLUME" >/dev/null 2>&1; then
    printf 'Restore volume already exists. Choose a new restore name.\n' >&2
    exit 1
  fi
  mkdir "$RESTORE_BLOBS_DIR"
  docker volume create "$RESTORE_VOLUME"
  docker run --rm -i --user 0:0 --entrypoint sh \
    --mount "type=volume,source=$RESTORE_VOLUME,target=/restore" \
    "$ROLLBACK_IMAGE" -c 'tar -xzpf - -C /restore' < database-volume.tgz
  docker run --rm -i --user 0:0 --entrypoint sh \
    --mount "type=bind,source=$RESTORE_BLOBS_DIR,target=/restore" \
    "$ROLLBACK_IMAGE" -c 'tar -xzpf - -C /restore' < blobs.tgz
  printf 'PLANADAY_IMAGE=%s\nPLANADAY_DB_VOLUME=%s\nPLANADAY_BLOBS_DIR=%s\n' \
    "$ROLLBACK_IMAGE" "$RESTORE_VOLUME" "$RESTORE_BLOBS_DIR"
)
~~~

Set the printed values in the same stack's `.env`, verify the restored mount with `findmnt`, and redeploy. Keep clients disconnected while you check the restored storage. If the backup predates owner setup, run owner setup and re-pair. Reconnect one device first and check its data after a sync cycle. Clients can reconcile their local changes into a restored server when they detect a reset sync cursor.

## 3. Build the shared client bundle on Windows

Use **PowerShell 7**, **Git**, and **Node.js 24** with npm. These commands use the existing checkout to create a separate build tree. Pick another build directory if the example already exists. Keep the PowerShell window open so the desktop and Android commands can use its variables. [Node.js downloads](https://nodejs.org/en/download)

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$source = 'C:\Platz Apps\Planaday'
$revision = git -C $source rev-parse 'v5.0.0^{commit}'
$buildCheckout = Join-Path $env:USERPROFILE 'planaday-build-5.0.0'

$version = git -C $source show "${revision}:package.json" | ConvertFrom-Json
if ($version.version -ne '5.0.0') { throw 'Check out the Planaday 5.0.0 release commit first.' }
git -C $source worktree add --detach $buildCheckout $revision
Set-Location $buildCheckout
node --version
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build:client
~~~

For future releases, use a fresh build directory and substitute the new verified Git commit. Keep the server and native clients on matching source revisions when you want the same features.

## 4. Update the Windows desktop app

1. Use **Planaday 5.0.0.exe** from the release files, or build the **Windows x64 portable** package in the PowerShell session above. The local executable is unsigned. Verify its SHA-256 against the release checksum.

   ~~~powershell
   Set-Location $buildCheckout
   Copy-Item -LiteralPath .\dist -Destination .\desktop\web -Recurse
   Push-Location .\desktop
   try {
       npm.cmd install
       npm.cmd run dist:win
       Get-ChildItem .\release\*.exe | Select-Object FullName
       Get-FileHash .\release\*.exe -Algorithm SHA256
   } finally {
       Pop-Location
   }
   ~~~

2. After backing up, use **Quit Planaday** from the Windows notification-area icon. Keep the prior executable. Copy the new portable `.exe` from `desktop\release` to a permanent folder and run it from the same Windows account. If you use the setup installer, `npm.cmd run dist:win:installer` in `desktop` builds an installer and a portable executable.
3. Open a known note and attachment. Configure Docker Sync in section 6. For standalone use, choose **Mode 3 — Offline Computer**. Closing the window can leave the app running in the tray.
4. If the update appears to open an empty profile, quit all copies and check the usual local port with `Get-NetTCPConnection -State Listen -LocalPort 41932`. Identify any other process using the port and restart Planaday when it is free. Keep your backups and existing Electron data until the missing items are accounted for.

## 5. Update the Android app

### Build the APK

If your installed version code is below 500, you can sign the supplied `Planaday-5.0.0-release-unsigned.apk` directly with your existing sideload signing key. Open PowerShell in the release file folder. Substitute the Android SDK Build-Tools path, your private keystore file, and its alias. `apksigner` prompts for the passwords.

~~~powershell
$tools = 'C:\path\to\Android\Sdk\build-tools\35.0.0'
$keystore = 'C:\path\to\your-signing-key.jks'
& (Join-Path $tools 'zipalign.exe') -f -v 4 .\Planaday-5.0.0-release-unsigned.apk .\Planaday-5.0.0-aligned.apk
& (Join-Path $tools 'apksigner.bat') sign --ks $keystore --ks-key-alias YOUR_KEY_ALIAS --out .\Planaday-5.0.0.apk .\Planaday-5.0.0-aligned.apk
& (Join-Path $tools 'apksigner.bat') verify --print-certs .\Planaday-5.0.0.apk
~~~

To build and sign from source, use the following steps. [Android apksigner](https://developer.android.com/tools/apksigner)

1. Install Android Studio, **JDK 21**, **Android SDK Platform 35**, **SDK Build-Tools 35.0.0**, and **SDK Platform-Tools**. In Android Studio, open **Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK** and select JDK 21. [Capacitor 7 setup](https://capacitorjs.com/docs/v7/updating/7-0)
2. For an existing Android installation, run `adb shell dumpsys package com.dayplana.planner` and check `versionCode` and `versionName`. Planaday 5.0.0 uses code **500** by default. If the installed code is 500 or higher, choose a higher integer in the helper command. Android Studio's SDK Manager shows the SDK location if you need to run `adb.exe` from its `platform-tools` folder.
3. Run the following in the shared PowerShell session. The install saves the Capacitor packages in the disposable checkout so `cap sync` registers Local Notifications. The helper validates that registration and prepares the version, manifest, and release build settings.

   ~~~powershell
   Set-Location $buildCheckout
   npm.cmd install --save-exact '@capacitor/core@7.6.10' '@capacitor/cli@7.6.10' '@capacitor/android@7.6.10' '@capacitor/local-notifications@7.0.7'
   npx.cmd cap add android
   npx.cmd cap sync android
   node .\scripts\configure-android.mjs . 500
   ~~~

4. Open the generated `android` directory in Android Studio and let Gradle sync. Select **Build → Generate Signed Bundle / APK → APK**, select the `app` module, choose your keystore and alias, and select **release**. Android Studio shows the output location when the build finishes. Preserve the same keystore and credentials for future updates. For a debug build to test on an emulator, run `.\gradlew.bat assembleDebug` from the generated `android` directory in a shell with JDK 21 and the configured SDK. The debug output relative to the checkout is `android\app\build\outputs\apk\debug\app-debug.apk`.

### Install or update on the phone

- For an in-place update, keep application ID `com.dayplana.planner` and sign with the key used for the installed app. For a Play-installed build, use its Play track. Compare the signing certificate SHA-256 of two APKs using SDK Build-Tools `apksigner.bat verify --print-certs <apk-file>`. A debug APK from a previous CI run may use a different key. [Android app signing](https://developer.android.com/studio/publish/app-signing)
- Copy the APK to the phone and open it from Files, or connect with USB debugging and run `adb devices` followed by `adb install -r "C:\path\to\app-release.apk"`. Approve the device prompt for USB debugging. With Files, approve the prompt to allow installs from that app if shown. [Android Debug Bridge](https://developer.android.com/tools/adb)
- If Android reports a signature mismatch and you lack the original key, keep the original installation until you have verified the Full ZIP on a spare installation and confirmed any synced data on the server. Then uninstall the old app and install the APK signed with your new permanent key. Re-pair, sync, and recover missing local-only data from the verified ZIP. Test imports offline first.
- Open a known note and attachment. If you want reminders, enable Android **Notifications** and **Alarms & reminders** when prompted for exact native alarms, then check a test reminder on the physical phone. For standalone use, choose **Mode 2 — Offline Phone PWA**.

See the [unified release procedure](../development-program/GITHUB_RELEASE_MANAGEMENT.md#unified-release-procedure) for publishing from a verified source commit. The native workflow builds the permanent-signer Android APK and Windows portable package. The Docker workflow publishes the version and commit tags on manual dispatch and verifies an anonymous pull. Its summary supplies the immutable digest for `PLANADAY_IMAGE`.

## 6. Pair Android, Windows and the browser with the same server

For 5.0.10 or later, `/api/health` reports storage readiness and the running release. Established deployments using the current Compose template can set `PLANADAY_REQUIRE_EXISTING_DB=true` to require their existing database and attachment directory at boot. If startup reports missing storage, check the saved volume name and attachment mount before retrying. Browser clients calling a different origin can be approved individually in `PLANADAY_ALLOWED_ORIGINS`. A reverse proxy serving the web app and API under one origin works without an added origin.

The 5.0.13 Compose template adds two optional settings, both empty by default.

- `PLANADAY_ROTATION_TLS_PROXY_IP` names the IP address of a reverse proxy that terminates HTTPS and sends `X-Forwarded-Proto: https`. Without it, **Replace sign-in** works only over a direct HTTPS connection to the server or from loopback.
- `PLANADAY_PUSH_KEY_FILE` is the in-container path of a file holding a 64-character hex key, for example one created with `openssl rand -hex 32`. The server uses it to encrypt the saved relay destination. Keep the file outside the database volume so database backups do not carry the key. Make it readable by user `3000`, and mount it read-only with an added bind entry under `volumes`. Without a key, an existing destination keeps working but cannot be changed from the app. See [credential storage](../development-program/CREDENTIAL_STORAGE.md#relay-destination-on-the-server).

Before restoring a database backup taken before a device sign-in was replaced or revoked, read [restoring a server backup after a sign-in replacement](../development-program/CREDENTIAL_STORAGE.md#restoring-a-server-backup-after-a-sign-in-replacement).

For a protected ntfy topic, supply `NTFY_ACCESS_TOKEN` through the private container environment. An existing plain-text webhook can keep its endpoint and set `PLANADAY_PUSH_TRANSPORT=webhook` in the container environment. The server owner can inspect delivery outcomes and send a test under **Settings → Notifications & Sound → Background Push Relay**.

1. Open the installed Android or Windows app, or the browser app at your saved HTTPS server address. Go to **Settings & Themes → 3-Mode Sync → Mode 1 — Docker Sync Server**. Enter the approved base URL with its port if required, then select **Save & Test Connection**. The browser needs a secure origin to save new credentials.
2. Under **Server Authentication & Device Pairing**, select **Refresh Auth**. For initial setup on 5.0.10 or later, open the Planaday container logs in Dockge or run `docker logs dayplana` on the Docker host. Copy the current one-time setup code into Planaday, enter your owner name, passphrase and device label, then select **Enable Auth & Pair Owner**. Keep the setup code and logs private. A restart before setup issues a new code. Already initialized servers use normal sign-in or pairing.
3. In Windows and Android, select the same sync mode and save the same primary URL. Add any optional fallback before pairing. On the owner device, select **Generate Pairing Code**. On one receiving device, enter the code and select **Redeem Code** within ten minutes. Generate a fresh code for the next device. The owner UI currently issues owner-level tokens, so pair devices you control. Revoke lost devices in **Authorized Devices**. Changing a saved server URL can require pairing again.
4. Select **Sync Now**. Check that queued operations drain. Create a temporary test task and a small attachment on Windows and confirm both arrive on Android and the browser. Edit the task on Android and confirm the edit comes back. Create another test item with the phone offline, reconnect, and verify it reaches the other clients.

**Save & Test Connection** shows the server version and whether owner setup is needed. Confirm your records after pairing. For daily planning, open **Today** to see the current schedule. Use **Quick Capture**, enter `t: Book the venue`, and save it to **Tasks → Inbox**. If you want it on today's list immediately, choose **Plan for today** before saving. From the Inbox, choose **Plan today** to set its planned date without changing a separate hard due date. Choose **Find time for this task** if you want a calendar block. Use **Sync Now** to send queued changes immediately.

If the phone cannot open `/api/health` in its browser, check that it is on a network that can reach the Docker host. Guest Wi-Fi isolation and host firewalls can block that connection. For remote use, keep ports 3000 and 5001 off public router forwards. With Tailscale installed on the Docker host and tailnet HTTPS enabled, use `sudo tailscale serve --bg http://127.0.0.1:3000`. Use the printed HTTPS address as the native clients' fallback, or as their primary address if you always use Tailscale. Confirm both addresses report the same `serverId` and `syncEpoch`. For the web app, HTTPS enables browser features such as service workers and camera access. Sync or export from the old browser address first. Browser-local data is scoped to the origin, including its hostname, protocol and port. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) · [Browser secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts)

## Optional GPU worker

The YAML above supports ordinary CPU and offline use. If you set up NVIDIA Container Toolkit on the Docker host, use the worker definition in [docker-compose.gpu.yml](../../docker-compose.gpu.yml) as a reference. Add its `planaday-gpu` service and model-cache volume to this stack. Point its build context to the absolute path to `gpu-service` in the pinned checkout. Set `PLANADAY_GPU_URL=http://planaday-gpu:8100` on `dayplana` and put the same private, unique `PLANADAY_GPU_INTERNAL_TOKEN` in both services. Keep the worker on the Compose network. Once Planaday reports a working worker, use **Enable Self-Hosted GPU Offloading** in **Settings & Themes → 3-Mode Sync** for the intended workspaces and features. GPU operation on the live host still needs a runtime check.

## Verification for this revision

See [the feature check](FEATURE-CHECK-5.0.md) for what was exercised. Use the release checksums to verify copied files. The production Docker mount inspection, deployment, and Android signing with the key used on your phone are performed in your environment.

## Stage the ecosystem stabilization candidate

Use the full commit from the local `codex/planaday-ecosystem-stabilization` branch. The older `v5.0.0` tag identifies the earlier release. Apply the candidate to a separate test stack with a restored copy of the database and blobs. Give that stack its own container name, host port, database volume, and blob directory. Keep the production mounts untouched during the test.

~~~powershell
$source = 'C:\Platz Apps\Planaday'
$revision = git -C $source rev-parse 'codex/planaday-ecosystem-stabilization^{commit}'
$shortRevision = $revision.Substring(0, 12)
$archive = Join-Path $env:USERPROFILE "Downloads\planaday-5.0.0-$shortRevision-source.tar.gz"
git -C $source archive --format=tar.gz --prefix=planaday-5.0.0/ -o $archive $revision
Get-FileHash -LiteralPath $archive -Algorithm SHA256
~~~

Use that archive and tag the image `planaday-local:5.0.0-<short-revision>`. In section 3 use the same `$revision` and a fresh build directory.

1. On each existing client, sync, export a Full ZIP, and record the signed-in account. Avoid deleting browser or app data during an account migration. If an earlier family sign-in left unsynced data in a legacy cache, preserve the device and backup until the account's data is confirmed.
2. Follow section 2 with a source archive of the candidate commit and a unique image tag. Use the checked-in Compose file and keep the existing production volume and blob path when ready to upgrade the production stack. The candidate's database changes are additive. Use the cold backup procedure before rolling back any server that has already opened the database.
3. To enable the Docker integration relays, set `PLANADAY_NAVIDROME_ORIGINS` and `PLANADAY_HOME_ASSISTANT_ORIGINS` in the stack's `.env`. Each value is a comma-separated list of your actual trusted origins, including the scheme and port and without a trailing slash or path. The application may use a base path on an approved origin. For example, set `PLANADAY_NAVIDROME_ORIGINS=http://navidrome:4533` only when the Planaday container can resolve and reach that service. Supply credentials through Planaday's integration settings.
4. Build the Windows portable application from the same commit as the server. For Android, install SDK Platform 36 and Build Tools 36.0.0, then follow section 5 with the same commit. A local debug build is suitable for an emulator. An in-place handset update requires the existing app's signing key and a version code higher than the installed build.
5. Verify one private account and one read-only share, then revoke the share and sync the receiving device. Test a small attachment, a receipt correction and, if configured, Navidrome seeking and Home Assistant connectivity before moving the rest of the devices to the candidate. [Dockge stack YAML](dockge.compose.yml) · [Audit and release gates](../audits/planaday-ecosystem-stabilization/README.md)

### Build the 5.0.0 receipt corrections candidate

The local branch `codex/planaday-master-repair` contains the receipt corrections. Use the same commit for the server, Windows and Android. To get its full revision and create the server archive on Windows, run this in PowerShell.

~~~powershell
$source = 'C:\Platz Apps\Planaday'
$revision = git -C $source rev-parse 'codex/planaday-master-repair^{commit}'
$shortRevision = $revision.Substring(0, 12)
$archiveName = "planaday-5.0.0-$shortRevision-source.tar.gz"
$archive = Join-Path $env:USERPROFILE "Downloads\$archiveName"
git -C $source archive --format=tar.gz --prefix=planaday-5.0.0/ -o $archive $revision
Get-FileHash $archive -Algorithm SHA256
~~~

Copy that archive to the Dockge host, compare its `sha256sum` to the PowerShell hash, and use it as `ARCHIVE` in section 2. Set `NEW_IMAGE` to `planaday-local:5.0.0-<short-revision>`, substituting the PowerShell value of `$shortRevision`. Use the resulting image tag as `PLANADAY_IMAGE` in Dockge. For Windows and Android, use the same `$revision` in section 3 with a fresh build directory, then continue through sections 4–6. Preserve the desktop app's existing user-data directory and use the installed Android app's signing key and a higher version code for an in-place update. [Candidate verification](../audits/planaday-master-repair/README.md#receipt-corrections-checkpoint)
