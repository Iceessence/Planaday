# Planaday Privacy Policy

**Effective Date:** 2026-11-29  
**Application ID:** `com.dayplana.planner`  
**Contact:** See the official Planaday repository / publisher contact listed on Google Play.

## 1. Local-First by Design
Planaday is an offline-first personal planner. By default, all of your calendar events, tasks, chores, notes, diary entries, timers, and attachments are stored **exclusively on your own device** inside local IndexedDB storage. Planaday contains **zero third-party advertising SDKs, zero analytics trackers, and zero data brokers**.

## 2. Optional Self-Hosted Synchronization & Family Sharing
If you choose to connect Planaday to your own self-hosted Planaday Docker server (over LAN, Tailscale, or HTTPS):
- Your synced records and binary attachments are transmitted directly between your device and **your own server**.
- Multi-user family accounts enforce per-user authentication and record-level access controls on your server so private records are not sent to unauthorized family devices.
- The developer of Planaday has zero access to data stored on your self-hosted server.

## 3. Optional Third-Party Integrations You Configure
Planaday only connects to external endpoints that **you explicitly configure**:
- **Home Assistant**: Connects directly (or via your own Docker server) to your Home Assistant URL using your Long-Lived Access Token, which is stored encrypted at rest on your device using Web Crypto AES-GCM.
- **Optional Local / BYOK AI**: Connects to your local Ollama server or an external AI provider (OpenAI-compatible, Anthropic, Gemini) using your own API key (stored encrypted on your device). Planaday blocks sending personal planner context to non-local AI APIs unless you explicitly enable the privacy opt-in toggle.
- **Weather / Recipe Import / Barcode Lookup**: Only queried when you explicitly trigger those optional features.

## 4. Purchases & Licensing
When downloaded via Google Play, optional Planaday Pro purchases are processed directly by **Google Play Billing**. Planaday receives only purchase status and tokens required to verify and restore your Pro entitlement.

## 5. Data Ownership, Export & Deletion
You retain 100% ownership of your data. You can export all local records and attachments anytime in JSON, ZIP, CSV, or Markdown formats from **Settings → Backup & Export**, and delete your local data anytime by clearing app storage or uninstalling Planaday.
