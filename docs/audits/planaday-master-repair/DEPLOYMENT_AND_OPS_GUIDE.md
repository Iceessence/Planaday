# Planaday Deployment & Operations Guide (`DEPLOYMENT_AND_OPS_GUIDE.md`)

This guide complements [docs/deployment/README.md](../../deployment/README.md) with the updated Planaday `5.0.0` Master Repair CI/CD workflows, Dockge compose template, Android permanent signing setup, and Windows desktop packaging.

## 1. Dockge `compose.yaml` (Self-Hosted Server on `192.168.88.31`)

Preserves `/data/dayplana.sqlite`, `/data/blobs` (TrueNAS bind mount), and Sync Protocol 2 cleanly. Replace `PLANADAY_IMAGE` with either your locally built tag or the immutable `@sha256:...` digest printed in the **Build and Publish Dayplana Docker Image** GitHub Actions workflow summary.

```yaml
services:
  dayplana:
    image: ${PLANADAY_IMAGE:-ghcr.io/iceessence/planaday:5.0.0}
    container_name: dayplana
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - PORT=3000
      - DATA_DIR=/data
      - BLOBS_DIR=/data/blobs
      - TZ=America/Los_Angeles
    volumes:
      - dayplana_data:/data
      - /mnt/truenas/planaday/blobs:/data/blobs
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000/api/health || exit 1"]
      interval: 30s
      timeout: 5s
      retries: 3

volumes:
  dayplana_data:
    external: true
```

### Safe Server Update Steps
1. Export a **1-Click Full ZIP Backup (with Blobs)** from at least one synced client first.
2. Back up `/data/dayplana.sqlite` (via `sqlite3 .backup` or stopping container briefly + copying volume) and verify `findmnt --target /mnt/truenas/planaday/blobs` confirms TrueNAS is mounted.
3. Update `PLANADAY_IMAGE` in Dockge to the new immutable `ghcr.io/iceessence/planaday@sha256:...` digest (or rebuild `planaday-local:5.0.0`), click **Update / Deploy**, and verify `curl -fsS http://127.0.0.1:3000/api/health` returns the same `serverId` and `syncEpoch`.

## 2. Android Permanent Release Signing & In-Place Upgrades

`.github/workflows/build-apps.yml` now automatically assigns a monotonic `ANDROID_VERSION_CODE` (`5000 + github.run_number`) via `scripts/configure-android.mjs` and signs `app-release.apk` automatically when these four GitHub Repository Secrets are configured (**Settings → Secrets and variables → Actions**):

| Secret Name | Purpose |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded contents of your permanent `.jks` keystore (`[Convert]::ToBase64String([IO.File]::ReadAllBytes("planaday.jks"))`) |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias inside the keystore |
| `ANDROID_KEY_PASSWORD` | Key password |

- **When all 4 secrets are set**: CI uploads **`Planaday-Android-Signed-Release-APK`** (`app-release.apk`). Every future build upgrades in-place on Android without uninstalling or wiping IndexedDB data.
- **When secrets are absent**: CI emits a warning and uploads **`Planaday-Android-Debug-APK`** (`app-debug.apk`) for testing only.
- **Background Lock-Screen Notifications**: After installing on Android, open Android **App Info → Notifications** (allow all channels), **Alarms & reminders → Allow setting alarms and reminders**, and **Battery → Unrestricted**, then enable native notifications in Planaday **Settings → Notifications & Sound**.

## 3. Windows Desktop App (`.exe`)

- Download **`Planaday-Windows-Desktop-App`** from the **Build Native Phone (Android APK) & Windows Desktop Apps** workflow run, or build locally from PowerShell:
  ```powershell
  npm.cmd ci
  npm.cmd run build:client
  Copy-Item -Recurse -Force dist desktop\web
  Push-Location desktop
  npm.cmd install
  npm.cmd run dist:win
  Pop-Location
  ```
- Quit Planaday from the system tray before replacing the portable `.exe`; existing Electron user data and IndexedDB records persist automatically.

## 4. Rollback Plan

1. **Server**: Revert `PLANADAY_IMAGE` in Dockge to the previous image digest and restore the pre-upgrade SQLite backup if needed (`owner_profile_id` and `dedupe_key` columns are strictly additive and safe across rolling restarts).
2. **Clients**: Keep the prior portable `.exe` and Full ZIP Backup with Blobs until all notes, receipts, and attachments are verified on the upgraded release.
