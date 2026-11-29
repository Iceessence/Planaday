# Planaday Commercial Pricing Evaluation (DRAFT — Awaiting Owner Approval)

> **Status:** `approvedByOwner: false` — No retail price has been finalized in code or store listings. Review these options and confirm your preferred price points before creating products in Google Play Console.

## Recommended Strategy: One-Time Lifetime Pro + Optional Recurring Cloud Relay Only

| Tier | SKU ID | Billing Model | What's Included | Suggested Price Range (For Your Review) |
|---|---|---|---|---|
| **Planaday Free** | *(none)* | Free forever | Simple planning experience (Calendar, Today, Notes, Tasks, Chores, Diary), 1 workspace, unlimited local records, offline storage, basic timers/notifications, full backup & export, zero ads. | **\$0** |
| **Planaday Pro (Lifetime)** | `planaday_pro_lifetime` | **One-time purchase** | All Advanced capabilities: multiple workspaces, self-hosted cross-device sync (Docker/LAN/Tailscale), family accounts & selective sharing, advanced customization, Creative/Pro studios, Lab Management, Receipt scanning & Pantry intelligence, PDF Studio, Automation engine, Home Assistant Smart Home, optional Local/BYOK AI. | **Option A:** \$14.99 – \$19.99 (high volume everyday buyers)<br>**Option B:** \$24.99 – \$29.99 (prosumer / self-hoster sweet spot)<br>**Option C:** \$9.99 introductory launch price → \$19.99 standard |
| **Planaday Cloud Relay** *(Future Optional)* | `planaday_cloud_sync_monthly` | **Optional monthly/yearly subscription** | *Only introduce if you later host managed cloud sync/backup infrastructure with ongoing server & bandwidth costs.* Self-hosters never need this. | **\$2.99 – \$4.99 / mo** *(only if hosted cloud is offered)* |

## Why This Model Fits Planaday Best
1. **Zero ongoing server cost for offline & self-hosted Pro**: Because users run their own Docker sync server, Home Assistant, Ollama, or BYOK AI keys, a **one-time lifetime purchase** has near-zero marginal cost and is a huge selling point against subscription-fatigued planner apps!
2. **Subscriptions strictly match recurring costs**: Only charge recurring fees if you ever run hosted cloud sync/push servers or managed AI credits.
3. **Never holds user data hostage**: Downgrading or switching devices always preserves full local read & export access (JSON/ZIP/CSV/Markdown).
4. **Founder / Owner & Family Access**: Secured via offline Ed25519 signed license certificates (`scripts/sign-owner-license.mjs`) and authenticated self-hosted Docker owner verification — zero hardcoded passwords, zero client cheats, and no permanent Play test purchases.
