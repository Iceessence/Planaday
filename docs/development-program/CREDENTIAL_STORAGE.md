# Credential storage

## Device sign-in replacement and active storage

Planaday 5.0.13 writes a new device sign-in or relay address to the appropriate vault and reads it back before changing the settings reference. The settings write boundary strips populated credential fields regardless of initialization. The Android vault uses the original Keystore alias and stores its encrypted entries in Android's no-backup directory. Windows uses the existing DPAPI vault. A browser uses a nonextractable WebCrypto key and encrypted entries in a separate browser database. Browser vault protection is browser-local. Open a supported HTTPS origin or the installed app when the browser cannot protect a new credential. Earlier browser-encrypted integration entries can be read for migration. App launch, vault failure and reauthentication preserve planner storage.

In **Settings → 3-Mode Sync & Storage → Server Authentication & Device Pairing**, choose **Replace sign-in** while using a saved HTTPS address. The server issues an expiring replacement for the current device. The client can use **Resume replacement** after interruption. Only the replaced device authorization changes, and its existing permissions, account and sync position carry forward. In the Authorized Devices list, review any other obsolete sign-ins that might appear in older backups.

Android still backs up planner data. Historical WebView database journals and backups can retain older bytes, and there is no supported, lossless per-value compaction operation exposed to the app. Replacing or revoking the affected authorization invalidates those old bytes at the server. Restoring a raw server backup from before replacement can restore the old authorization, so follow [restoring a server backup after a sign-in replacement](#restoring-a-server-backup-after-a-sign-in-replacement) before exposing the restored server to clients. A notification provider controls access to its own topics and tokens. Update the destination and subscribers and retire the old access at the provider.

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
| Android | Native plugin `PlanadaySecureVault`, Keystore alias `planaday_vault_aes_v1`. From 5.0.13 the encrypted values live in `planaday_device_secrets_v1.json` in Android's no-backup directory, imported once from the 5.0.12 preferences file `planaday_device_secrets_v1`, which is left in place and stays excluded from backup. | AES-GCM key held by Android Keystore and never exported. |
| Windows desktop | Electron `safeStorage` (Windows DPAPI), file `planaday-secure-vault-v1.json` in the app's user-data folder, written atomically with owner-only permissions. IPC handlers accept requests only from the app's own loopback origin. | Bound to the Windows user account. |
| Browser and PWA | From 5.0.13 a non-extractable AES-GCM key and encrypted entries in the separate browser database `planaday-browser-credential-vault`. Entries in the account database (`device-vault-*` rows) from earlier releases are still read for migration. | Non-extractable browser key. Protects against copying exported data, not against code running in the same origin. |

Android and Windows import any entries left in the older browser vault the first time they are read, verify the native copy, and only then remove the old copy. If the native write fails the old copy stays and keeps working.

## How the sync token moves

A Dexie middleware ([credentialStore.ts](../../src/core/credentialStore.ts)) sits under the settings table, so the 88 existing places that read `settings.syncAuthToken` are unchanged.

1. At startup, before account checks run, the store reads the vault and joins the values back onto the settings the app sees.
2. If the row still holds a plaintext value, it is written to the vault, read back, and compared. Only an identical read-back removes the plaintext. Any failure leaves the plaintext in place and reports `fallback`.
3. From 5.0.13, new tokens from sign-in, pairing and sign-in replacement go to the vault first and are read back before the row records its reference. The write boundary drops any populated credential field from a settings write, even before startup finishes, so a new token never reaches the settings database. If the vault cannot store it, the sign-in reports an error and the previous state is kept. (5.0.12 saved the row first and moved the value afterwards.)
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

Both backup-rule formats were independently checked in the signed 5.0.13 manifest. The new vault is in Android's no-backup directory. API 36 LocalTransport backups from a fresh installation and an upgraded profile omitted the vault and their active credentials. Both restored profiles opened the planner and asked for sign-in, and the upgraded profile successfully reauthenticated. [Verification](TESTING_AND_VERIFICATION.md#prompt-161-verification)

## Sign-in replacement

**Replace sign-in** (Settings → 3-Mode Sync & Storage → Server Authentication & Device Pairing) gives the current device a new sign-in without signing out.

1. The client asks `/api/auth/rotation/start` with its current sign-in. The server returns an expiring replacement (10 minutes) and keeps only its verifier in `auth_token_rotations`. The replacement has no data access yet, and the current sign-in keeps working.
2. The client writes the replacement to the vault as a pending entry and reads it back.
3. The client confirms with `/api/auth/rotation/confirm`. The server swaps the verifier on the same device entry, so the account, device ID, workspace permissions and sync position carry forward. The previous sign-in is refused at once and its live connections are closed.
4. The client makes the replacement its active sign-in and clears the pending entry.

A lost response or a restart at any step is recovered with **Resume replacement**, which reuses the pending entry. Repeating a confirmation is harmless. If the replacement expires before confirmation, the current sign-in still works and the owner starts again.

Restrictions:

- The client sends the request only to a saved HTTPS address, or to a loopback address. The server accepts it only over HTTPS, from loopback, or from the TLS proxy named in `PLANADAY_ROTATION_TLS_PROXY_IP` with `X-Forwarded-Proto: https`.
- A sign-in provided through the server environment (`PLANADAY_OWNER_TOKEN`) is refused. Change it on the host, restart, and revoke the old "Docker Env Owner Token" entry in Authorized Devices.
- Replacement changes one device. Review the other entries in Authorized Devices and revoke any that are no longer used.

## Relay destination on the server

From 5.0.13 the server encrypts a newly saved push relay destination with the 32-byte hex key in the file named by `PLANADAY_PUSH_KEY_FILE` (AES-256-GCM) and removes the plain value. Without a key file:

- an existing saved destination keeps working, but changing it through the app is refused until a key file is configured or the destination is changed on the host;
- a new destination is held in memory until the server restarts;
- `NTFY_PUSH_URL` from the environment still works.

Server settings responses report only whether a destination is configured. Access to an old topic is controlled by the relay provider, so retire it there after changing the destination.

## Rollback and server restore restrictions

| Situation | What happens | Verified |
| --- | --- | --- |
| Server rolled back from 5.0.13 to 5.0.12 with current data | Replaced sign-ins stay refused, and replacements stay valid. 5.0.12 ignores `auth_token_rotations` and has no replacement endpoint, so the app asks to update the server before another replacement. | Docker matrix: previous sign-in refused after rollback, data kept, re-upgrade kept the same sign-in. |
| Rollback after the destination was encrypted | 5.0.12 cannot read the encrypted destination, so server-sent relay notifications stop until re-upgrade or until the destination is entered again (5.0.12 would store it unencrypted). | From the code. Not exercised in the Docker matrix. |
| Client rolled back | Keep the installed Android APK for an in-place update. Windows 5.0.12 uses the DPAPI vault but only understands its original entry name. A sign-in saved or replaced by 5.0.13 can therefore require reauthentication after a downgrade. Existing records and settings use the same profile. | 5.0.13 uses versioned entry references, verified on the isolated Windows upgrade and restart. A packaged Windows downgrade was outside this release check. |
| Server database restored from a backup taken before a replacement or revocation | The restored database carries the authorizations as they were when the backup was taken. Sign-ins replaced or revoked later **work again**, and sign-ins issued later are refused. | A disposable restore of a real SQLite snapshot reactivated the earlier authorization and rejected the later one. Revocation on the isolated restored server returned the historical authorization to HTTP 401. |

### Restoring a server backup after a sign-in replacement

Follow this before the restored server is reachable by other devices, or straight after it starts:

1. Sign in as the owner from a device you control. Its current sign-in may be refused, so sign in with the passphrase.
2. Open Authorized Devices. Revoke every entry that was replaced, revoked or retired after the backup date, including entries for lost devices.
3. Sign each affected device in again. A new sign-in creates a new entry in protected storage.
4. If the environment owner sign-in changed after the backup, revoke the old "Docker Env Owner Token" entry as well.

Planner records, attachments, server identity and sync epoch follow the normal [restore procedure](../deployment/README.md). Never restore a raw database backup onto a server that clients can reach without doing the above.

## Limits

- A Windows profile copied to another user account or computer cannot decrypt DPAPI entries and asks for sign-in again.
- Browser and PWA protection is limited to what the browser allows. Use a desktop or Android build when a stronger store is needed.
- Account databases other than the active one keep their legacy row until that account is next opened, when the same migration runs.
- Planaday's JSON and ZIP exports exclude credential fields and the vault. Android system archives follow the separate policy above.
