# Credential storage

Prompt 1.6 (`AUDIT-022`) inventory of where Planaday keeps sign-in material, and how 5.0.12 moves it into protected device storage without signing anyone out. All examples in tests use synthetic values.

## Inventory

| Credential or sensitive value | Where it lives from 5.0.12 | Before 5.0.12 | Exported in backups |
| --- | --- | --- | --- |
| Sync device token (`syncAuthToken`) | Device vault entry `sync_auth_token_v1`, scoped to the account database name. The settings row keeps only an opaque `credentialRefs` marker. | Plaintext in the IndexedDB settings row. | Never. |
| Push notification topic URL (`ntfyPushUrl`) | Device vault entry `ntfy_push_url_v1`, same scope. | Plaintext in the settings row. | Never. |
| AI provider key | Device vault entry `planaday_ai_api_key_v1`. A leftover plaintext copy in the settings row is moved into the vault at startup. | Vault, with a legacy settings field. | Never. |
| Home Assistant long-lived token | Device vault entry `home_assistant_llat_v1`. | Same. | Never. |
| Navidrome passwords | Device vault entries `navidrome_pwd_<server id>`. | Same. | Never. |
| ListenBrainz token, Last.fm session | Device vault entries `music_listenbrainz_token_v1`, `music_lastfm_session_v1`. | Same. | Never. |
| Play purchase token (`entitlement.purchaseToken`) | Settings row. It is device purchase state, not a sign-in, and Play Billing can provide it again. | Same. | Never (stripped on export). |
| Server account passwords and device tokens | Server SQLite: scrypt password hashes and SHA-256 token hashes only. | Same. | Server backups contain hashes only. |
| Active account database selector | `localStorage` key `ACCOUNT_DATABASE_KEY` holds a database name, not a credential. | Same. | No. |
| Release history | `localStorage` key `planaday.release-history.v1`: current and previous app version and schema. Not a credential. | New in 5.0.12. | No. |

## Device vault backends

The existing vault in [secureVault.ts](../../src/core/secureVault.ts) is the single place secrets are written. 5.0.12 adds a Windows backend to it; no second vault system exists.

| Platform | Backend | Protection |
| --- | --- | --- |
| Android | Native plugin `PlanadaySecureVault`, Keystore alias `planaday_vault_aes_v1`, encrypted values in app preferences `planaday_device_secrets_v1`. | AES-GCM key held by Android Keystore and never exported. |
| Windows desktop | Electron `safeStorage` (Windows DPAPI), file `planaday-secure-vault-v1.json` in the app's user-data folder, written atomically with owner-only permissions. IPC handlers accept requests only from the app's own loopback origin. | Bound to the Windows user account. |
| Browser and PWA | Existing WebCrypto vault: a non-extractable AES-GCM key and encrypted entries in the account database (`device-vault-*` rows). | Non-extractable browser key. Protects against copying exported data, not against code running in the same origin. |

Android and Windows import any entries left in the older browser vault the first time they are read, verify the native copy, and only then remove the old copy. If the native write fails the old copy stays and keeps working.

## How the sync token moves

A Dexie middleware ([credentialStore.ts](../../src/core/credentialStore.ts)) sits under the settings table, so the 88 existing places that read `settings.syncAuthToken` are unchanged.

1. At startup, before account checks run, the store reads the vault and joins the values back onto the settings the app sees.
2. If the row still holds a plaintext value, it is written to the vault, read back, and compared. Only an identical read-back removes the plaintext. Any failure leaves the plaintext in place and reports `fallback`.
3. New tokens from sign-in or pairing are saved to the row first, then copied into the vault and removed from the row after the same verification. A slow vault never loses a fresh sign-in.
4. Sign-out writes an empty value. The vault entry is removed and the row records an explicit empty value.
5. Each verified vault write gets a new random `credentialRefs` marker. Other windows see the marker change and re-read the vault, so they never send a token that another window replaced.

Field states: `none`, `protected`, `plaintext-pending`, `plaintext-fallback`, `unreadable`. Store states: `not-started`, `protected`, `fallback`, `unavailable`, `reauthentication-required`. These appear in redacted diagnostics.

The migration has no schema or protocol version change. It is idempotent: running it again on a protected row does nothing. It is resumable: an interrupted run leaves either the plaintext or a verified vault copy, and the next start finishes the job.

## When the device key is missing

A restored or transferred profile can carry a vault entry that the new device cannot decrypt. After an Android system restore the entry is simply absent, because the backup rules leave it behind, while the settings row still holds its `credentialRefs` marker. Both cases report `reauthentication-required`, and the app shows "Sign in again to resume sync" with a Sign in button. It does not clear the database, settings, server addresses, account selection or onboarding state, and unrelated saves never delete the unreadable entry. A fresh sign-in replaces it.

If the vault cannot be reached at all during startup, plaintext credentials keep working, and vault-backed ones are treated the same way. Protection stays switched on, so routine settings saves cannot record "signed out" or "no push topic" over the protected copies. Startup waits for the vault instead of timing out, because settings read before that point would not yet include the protected values.

A failed vault read is never treated as a damaged database.

## Android backup rules

5.0.12 adds `android:fullBackupContent` and `android:dataExtractionRules` (generated by [configure-android.mjs](../../scripts/configure-android.mjs)). Both exclude `planaday_device_secrets_v1.xml` from cloud backup and device-to-device transfer, because its Keystore key cannot travel. Cloud backup also excludes downloaded offline music files. Planner data, the WebView database and other preferences stay eligible for backup. The alarm schedule ledger already lives in no-backup storage. `allowBackup` is not disabled.

An actual Android system backup and restore has not been run. The rules are verified by unit test and in the packaged manifest.

## Limits

- A Windows profile copied to another user account or computer cannot decrypt DPAPI entries and asks for sign-in again.
- Browser and PWA protection is limited to what the browser allows. Use a desktop or Android build when a stronger store is needed.
- Account databases other than the active one keep their legacy row until that account is next opened, when the same migration runs.
- Ordinary backups never contain credentials. Credential export is not offered.
