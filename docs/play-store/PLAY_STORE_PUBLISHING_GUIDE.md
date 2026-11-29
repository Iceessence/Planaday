# Planaday — Google Play Store Publishing & Automated Update Guide

This guide walks through every step to publish **Planaday** (`com.dayplana.planner`) on Google Play while preserving your own self-hosted Android APK, Windows `.exe`, and Docker editions.

---

## 1. Create Your Google Play Developer Account

1. Go to [Google Play Console](https://play.google.com/console/signup) and sign in with the Google account you want to own Planaday long-term.
2. Choose **Personal** (or **Organization** if you have an LLC + D-U-N-S number).
3. Pay the one-time **\$25 USD** Google Play registration fee and complete identity verification (government ID + payment profile).
4. Note for **Personal** accounts created after Nov 2023: Google requires a **Closed Testing** phase with at least **12 opted-in testers for 14 continuous days** before unlocking Production access. (Our workflow supports `internal`, `alpha`/`beta` closed tracks, and `production`!)

---

## 2. Generate Your Permanent Signing Keystore & Ed25519 Owner Licensing Keypair

### A. Permanent Android Upload Keystore (NEVER LOSE THIS FILE!)
Run once on your PC (store the `.jks` file and passwords in your password manager / encrypted backup — NEVER commit it to GitHub):

```bash
keytool -genkeypair -v \
  -keystore planaday-upload.jks \
  -alias planaday_upload \
  -keyalg RSA -keysize 2048 -validity 10000
```

Encode it to Base64 for GitHub Secrets:
- **PowerShell**: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("planaday-upload.jks")) | Set-Clipboard`
- **Linux/macOS**: `base64 -w 0 planaday-upload.jks`

### B. Cryptographic Founder/Owner License Keypair (Ed25519)
So you (and optionally your wife/family) unlock Planaday Pro on Google Play installs without purchasing your own app and without any insecure passwords:

```bash
node scripts/sign-owner-license.mjs keygen
```

- Save the **PRIVATE KEY** in your password manager (NEVER commit!).
- Copy the **PUBLIC KEY** for GitHub Secret `PLANADAY_OWNER_PUBLIC_KEY`.
- Generate your permanent founder certificate offline anytime:

```bash
node scripts/sign-owner-license.mjs sign \
  --private-key "<YOUR_PRIVATE_KEY>" \
  --subject "Peter Platz (Founder)" \
  --role founder_owner
```

Paste the resulting `pldlic1.<payload>.<signature>` token into **Settings → Plan & Licensing → Founder / Owner Entitlement**.

---

## 3. Configure GitHub Repository Secrets

In GitHub → `Iceessence/Planaday` → **Settings → Secrets and variables → Actions**, add:

| Secret Name | Value | Required For |
|---|---|---|
| `ANDROID_KEYSTORE_BASE64` | Base64 contents of `planaday-upload.jks` | Signed APK & Play Store `.aab` |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password | Signed APK & Play Store `.aab` |
| `ANDROID_KEY_ALIAS` | `planaday_upload` | Signed APK & Play Store `.aab` |
| `ANDROID_KEY_PASSWORD` | Key password | Signed APK & Play Store `.aab` |
| `PLANADAY_OWNER_PUBLIC_KEY` | Ed25519 public key from `keygen` | Founder/Owner Pro license verification |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | *(Optional)* Play Console API service account JSON | Automatic upload from GitHub Actions to Play tracks |

---

## 4. Create the App in Google Play Console

1. Click **Create app** → Name: **Planaday** → Default language: English (US) → App (not Game) → **Free** (uses optional in-app purchase for Planaday Pro).
2. Under **App content** (left sidebar), complete:
   - **Privacy Policy**: Host `docs/play-store/PRIVACY_POLICY.md` at a public URL (e.g., GitHub Pages `https://iceessence.github.io/Planaday/privacy`) and paste the URL.
   - **Data Safety**: Copy exact answers from `docs/play-store/DATA_SAFETY_FORM.md`.
   - **Ads**: Select *No, my app does not contain ads*.
   - **App access**: *All functionality is available without special access* (Free mode requires zero login!).
   - **Content rating (IARC)**: Complete questionnaire (productivity planner → Everyone / PEGI 3).
   - **Target audience**: Ages 13+ / 18+ (general everyday & professional planner).
3. Under **Main store listing**, paste descriptions from `docs/play-store/STORE_LISTING.md` and upload icons/screenshots.
4. Enroll in **Play App Signing** (default & recommended) so Google manages the final delivery key while your upload keystore signs every `.aab`.

---

## 5. Configure Paid Features (Google Play Billing)

1. In Play Console → **Monetize → Products → In-app products**, create:
   - **Product ID**: `planaday_pro_lifetime`
   - **Name**: `Planaday Pro (Lifetime)`
   - **Description**: Unlocks all advanced studios, multiple workspaces, self-hosted cross-device sync, family sharing, automation engine, Home Assistant Smart Home, and Local/BYOK AI.
   - **Price**: Set ONLY after you finalize your retail price (see `docs/play-store/PRICING_EVALUATION.md`).
2. *(Optional — ONLY if you later offer a hosted cloud sync relay)* Under **Subscriptions**, create `planaday_cloud_sync_monthly`.
3. Activate the product(s). Planaday's native `PlanadayBillingPlugin.java` (Play Billing v7) automatically queries prices, launches Google Play checkout, acknowledges purchases, supports **Restore Purchases**, and caches a 14-day offline entitlement grace window.

---

## 6. Give Other People Access (Internal, Closed Testing & Family)

- **Internal Testing (instant, up to 100 testers)**: Play Console → **Testing → Internal testing → Testers** → create an email list, add Gmail addresses, copy the **Opt-in URL**, and send it to testers.
- **Closed Testing (required 12 testers × 14 days for personal accounts)**: Play Console → **Testing → Closed testing** → create a track, add testers' emails, and share the join link.
- **Granting Free Pro Access to Family / Reviewers**:
  - **Best option (permanent, works offline)**: Sign a `family_grant` certificate with `node scripts/sign-owner-license.mjs sign --role family_grant --subject "Spouse"`.
  - **Play Store promo codes**: Play Console → **Monetize → Promo codes** to generate 1-time 100%-off codes for `planaday_pro_lifetime`.

---

## 7. Build & Push Updates via GitHub Actions

1. Every push to `main` automatically builds:
   - Your **Self-Hosted Signed Android APK** (`Planaday-Android-Signed-Release-APK`) with full self-hosted features unlocked and automatic monotonic `versionCode = 5000 + github.run_number` (seamless in-place Android upgrades!).
   - Your **Windows Desktop `.exe`** (`Planaday-Windows-Desktop-App`).
   - Your **Dockge / GHCR Docker Image** (`ghcr.io/iceessence/planaday:5.0.0`).
2. To build or release a **Google Play `.aab`**:
   - Go to GitHub → **Actions → Build Native Phone (Android APK / Play AAB) & Windows Desktop Apps → Run workflow**.
   - Check **`build_release_aab: true`**.
   - Either:
     - Leave `play_track: none`, download `Planaday-GooglePlay-Release-AAB` (`app-release.aab`), and drag-and-drop it into Play Console → Internal / Closed / Production → **Create new release**; **OR**
     - Select `play_track: internal` / `alpha` / `beta` / `production` (when `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` secret is configured) for fully automated Play Console uploads!
3. Users who installed from Google Play automatically receive in-place updates through Google Play with zero data loss (IndexedDB `dayplana-v2` persists cleanly across upgrades!).
