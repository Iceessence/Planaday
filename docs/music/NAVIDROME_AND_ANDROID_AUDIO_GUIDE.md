# Planaday Music, Navidrome Server, Native Android Audio & Security Guide

## 1. Navidrome Dockge Stack Setup (Read-Only TrueNAS Plex Music Mount)

Use the standalone Compose file at `docker-compose.navidrome.yml`. It mounts your existing TrueNAS music collection **strictly read-only** (`read_only: true`) with UID/GID `3000:3000` and timezone `America/Los_Angeles` so it **never** duplicates files or interferes with Plex.

### Steps in Dockge
1. Open Dockge (`http://192.168.88.31:5001` or your Dockge URL) and click **+ Compose**.
2. Set Stack Name to **`navidrome`**.
3. Paste the full contents of `docker-compose.navidrome.yml` (summary below):
   - Image: `deluan/navidrome:latest`
   - User: `3000:3000`, `TZ=America/Los_Angeles`, Port: `4533:4533`
   - Volumes:
     - `navidrome_data:/data` (isolated Navidrome database, cache, playlists, and user accounts)
     - `/mnt/Home_Storage/Platz_Home/Server_Files/Plex/Music:/music:ro` (`create_host_path: false`)
4. Click **Save** → **Deploy**.
5. Wait ~15 seconds and open `http://192.168.88.31:4533` in your browser to create your Navidrome Admin account.
6. Verify scan progress in Navidrome Settings (initial scan reads ID3/FLAC/Vorbis tags without modifying any audio file).

### Creating Separate Accounts for You and Your Wife
1. In Navidrome Web UI → **Users** → **Create User**.
2. Create a separate account for your wife (e.g., `sarah`, non-admin, granted access to the shared `/music` library).
3. On your device in **Planaday → Music → Servers & Audio**:
   - Local URL: `http://192.168.88.31:4533`
   - Remote / Tailscale Fallback URL: `http://100.96.52.82:4533` (or your HTTPS reverse-proxy URL)
   - Bind to your profile and enter **your** Navidrome username + password.
4. On your wife's device/profile in **Planaday → Music → Servers & Audio**:
   - Bind to her profile and sign in with **her** Navidrome username + password.
   - Result: completely separate playlists, favorites, star ratings, listening history, and isolated offline download directories while reading the same TrueNAS music library!

---

## 2. Native Android Configuration & Audio Verification Checklist

Planaday's Android build (`scripts/configure-android.mjs`) automatically compiles and registers:
- **`PlanadayMediaService` + `PlanadayMediaPlugin`**: Jetpack Media3 (`1.5.1`) `ExoPlayer` + `MediaSessionService` (`foregroundServiceType="mediaPlayback"`), providing true background playback, lock-screen controls, Bluetooth AVRCP, headphone unplug auto-pause (`setHandleAudioBecomingNoisy(true)`), audio focus, gapless playlists, and native Android `Equalizer`.
- **`PlanadayAlarmAudioService` + `PlanadayAlarmReceiver` + `PlanadayAlarmAudioPlugin`**: Native `MediaPlayer` playback using explicit `AudioAttributes.USAGE_ALARM` (for alarms, timer completions, and configurable Pomodoro alerts), `USAGE_NOTIFICATION` (for ordinary reminders & stopwatch laps), and `USAGE_MEDIA` (for music & soundscapes). Never modifies hardware volume sliders.
- **`PlanadayChronometerPlugin`**: Custom `DecoratedCustomViewStyle` `RemoteViews` layouts (`planaday_chrono_compact.xml` / `planaday_chrono_expanded.xml`) with large 38sp tabular `<Chronometer>`, progress bar, stopwatch lap counter + last lap duration, configurable quick-add increments, and individual/grouped timer notifications.
- **`PlanadayOfflineMusicPlugin`**: App-private filesystem offline download manager (`ExternalFilesDir("planaday_music")/<profileScope>/`) with HTTP `Range` resume, Wi-Fi-only gating, SHA-256 verification, and `file://` URIs playable in airplane mode.

### Recommended Android Permissions on Your Phone
1. **Notifications**: Settings → Notifications & Sound → **Enable OS / Lock-Screen Notifications** (allow all Planaday channels).
2. **Alarms & Reminders (Android 12–15)**: Settings → Notifications & Sound → **Grant Exact Alarms** so `AlarmManager.setAlarmClock` fires reliably while locked.
3. **Battery Optimization**: Android Settings → Apps → Planaday → Battery → **Unrestricted** (prevents OEM killers from stopping long background Media3 playback or timed alarms).

### Physical Device Audio Isolation Test Procedure
1. Turn **Media Volume** all the way down to **0 (Muted)** using your phone's volume rocker.
2. Ensure **Alarm Volume** is turned up (e.g., 50–80%).
3. Open **Planaday → Settings → Notifications & Sound → Native Android Audio Stream Routing**.
4. Tap **Inspect OS Audio Streams** — verify `Media: 0/15`, `Alarm: >0`.
5. Tap **Test Alarm Stream** — confirm the alarm sounds clearly through Alarm Volume even though Media Volume is muted!
6. Start playing a track in **Planaday Music**, adjust Alarm Volume (confirm Music loudness is unchanged), then trigger a 5-second test timer — confirm music pauses/ducks/fades according to your chosen policy and resumes cleanly ONLY if it was playing beforehand.
7. Lock your screen and test **Play/Pause/Next/Prev** on the lock screen and Bluetooth headphones.
8. Download a track or album, enable **Airplane Mode**, and confirm the track plays smoothly with lock-screen controls!

---

## 3. Security & Privacy Architecture

- **Encrypted On-Device Secret Vault**: Navidrome passwords and ListenBrainz tokens are encrypted with Web Crypto AES-GCM (`src/core/secureVault.ts`) in non-synced IndexedDB keys (`device-vault-secrets-v1`). They are **never** stored in plaintext settings, `localStorage`, URLs, logs, sync payloads, or JSON/ZIP backups.
- **Short-Lived Media Stream Tickets**: When using the authenticated Planaday Docker proxy (`/api/navidrome/rest`, `/api/navidrome/ticket`, `/api/navidrome/media/:ticket`), browser `<audio>` and `<img>` elements receive opaque 30-minute stream tickets instead of Subsonic credentials in query parameters, with full HTTP `Range` passthrough for seeking.
- **SSRF Guard**: `server/navidromeProxy.ts` enforces `http://` or `https://` only, rejects embedded URL credentials, and blocks cloud metadata hosts (`169.254.169.254`, `metadata.google.internal`, etc.).
- **Backup & Sync Isolation**: Offline downloaded audio files and listening history live in separate platform file storage (Android app-private `planaday_music/`, Electron `userData/offline-music/`, or isolated browser Cache `planaday-offline-audio-v1` + separate `planaday-offline-music-meta-v1` metadata DB) — never inside `dayplana-v2`, Planaday JSON/ZIP backups, or Docker sync payloads.
- **Profile Isolation**: Both Navidrome server bindings (`server.profileId`) and offline music folders (`profileScope`) are scoped per user/profile so household members cannot see or delete each other's offline music or accounts.

---

## 4. Commercial Distribution, Codec & License Review

- **User-Owned Media Only**: Planaday is a BYO-server client. It does **not** bundle, host, or distribute any copyrighted music or operate a streaming service. Users connect their own self-hosted Navidrome server and authorized collection.
- **Navidrome (GPL-3.0)**: Navidrome runs as an independent external server container accessed strictly over the documented Subsonic / OpenSubsonic HTTP REST API. Zero Navidrome GPL source code is compiled into or distributed inside Planaday.
- **Jetpack Media3 / ExoPlayer (`1.5.1`)**: Licensed under **Apache License 2.0** (commercial distribution permitted with standard Apache 2.0 notice).
- **Audio Codecs & Pipeline Honesty**:
  - Decoding uses Android's built-in MediaCodec / ExoPlayer decoders (MP3, AAC, FLAC, ALAC/M4A, WAV, Ogg/Opus) or browser native decoders, plus optional server-side transcoding performed by the user's own Navidrome/FFmpeg installation.
  - Planaday displays exact codec/bitrate/sample-rate/transcoding metadata and explicitly identifies playback as **Media3 OS Audio Mixer** or **Browser/Web Audio Mixer** — never falsely claiming bit-perfect USB DAC bypass.
- **Commercial Entitlements**: Music is gated under the `'music'` entitlement key (included automatically for self-hosted builds, Founder/Owner Ed25519 licenses, and Planaday Pro).

---

## 5. Phase 3 Ecosystem Notes (Music Assistant, Android Auto & Wear OS)

- **Home Assistant & Music Assistant**: Planaday detects `media_player.*` entities (including Music Assistant `mass_player_type` speakers) in **Now Playing → Speakers** and **Smart Home**, providing transport controls, volume adjustment, and music/lighting scene triggers. For multiroom casting of Navidrome tracks across heterogeneous speakers (Sonos, Cast, AirPlay, Snapcast), pairing Home Assistant with the optional **Music Assistant** add-on provides the broadest codec/URL compatibility.
- **Android Auto & Wear OS**: Because `PlanadayMediaService` already extends Jetpack `MediaSessionService` and publishes standard Android `MediaSession` metadata & transport controls, **Wear OS media controls** (Play/Pause/Next/Prev/Volume on Wear OS watches) work automatically via the paired phone's system Media Controller. Full **Android Auto** in-car library browsing requires upgrading `PlanadayMediaService` to `MediaLibraryService`, adding an automotive `car_app_desc` manifest entry, and passing Google Play's Android Auto driver-distraction review in a dedicated Play Store track.
