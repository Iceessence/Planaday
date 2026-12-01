# Android update and recovery

Use this runbook for the existing Capacitor app with package ID `com.dayplana.planner`. Identify the exact installed distribution and version code before selecting an update.

The owner's working GitHub Actions archive matches build **5021**, version **5.0.0**, with APK certificate SHA-256 `c6811e51c0d4c8f606658e75880da653c522f65cf3cd0ec9d571159ee92da729`. The archive download digest identifies the artifact, and the inner APK's signing certificate determines Android update compatibility. The permanent sideload certificate authorized for future builds has SHA-256 `b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9`. To retain app-local data, keep the old installation intact through backup and restore verification. [Artifact evidence](phases/01.md#android-artifact-and-upgrade-evidence)

The [5.0.2 prerelease](https://github.com/Iceessence/Planaday/releases/tag/v5.0.2-rc.1) provides permanent-signer build 5029. Android installed it in place on API 36 after building the same-signer path from 5.0.1 code 5026 to 5.0.2 codes 5027 and 5029. The restored note, an active countdown, and camera and notification grants survived. Android requires removal of a mismatched previously installed package before accepting a fresh installation on that device. Removal deletes app-local data. The owner declined the personal backup check. Verification of the earlier debug-to-permanent transition used an isolated fixture.

## Capture the installed package identity

1. On the installed app, record the version and version code from Android App info, or use Settings → Notifications & Sound → Android permissions and reliability if that screen is available. It reports the installed APK certificate SHA-256.
2. When the older app lacks the screen, use the exact downloaded APK or pull the installed base APK from a specifically authorized device. Use Android SDK `aapt2 dump badging` and `apksigner verify --print-certs` to record the package ID, version code and public certificate fingerprint. Run `adb shell pm path com.dayplana.planner` to locate the installed base APK when necessary. Keep copies and any backups private. Record the device's provenance and the candidate checksum.
3. Before installation, compare the package ID, signing lineage and version code. For the tested single-certificate APKs, different fingerprints blocked an in-place upgrade. Google Play delivery uses the Play app-signing identity. A Play upload key authenticates the upload and may differ from the installed signing identity. [Android app signing](https://developer.android.com/studio/publish/app-signing)

## Maintain one signing identity per distribution

- Keep the authorized permanent sideload keystore in the repository's Actions secret store with `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. For an existing distribution, compare the public `ANDROID_SIGNING_CERT_SHA256` Actions variable with the installed signer. When starting an approved new distribution, compare it with the authorized key and verify the one-time migration separately. Set `ANDROID_MINIMUM_INSTALLED_VERSION_CODE` to the highest installed code the planned update must supersede. Keep the private signing material outside Git and chat.
- Run the native workflow with **Require an APK signed by the existing Planaday sideload certificate** for update qualification. It verifies the package, version, certificate and checksum before uploading the APK. Test-only debug APKs use a separate artifact name and can have a different signing certificate each run. Use them on disposable installations.
- For a Play distribution, verify the upload key and Play-signed installed APK against the appropriate certificates in Play Console. Qualify an actual in-place Play test track update separately.

## If Android rejects the update

1. Keep the existing installation and its storage intact. Android rejected the mismatched artifact in the Phase 01 emulator run and left the prior package and app-private fixture in place. An uninstall would remove app-private data. [Phase 01 evidence](phases/01.md#android-artifact-and-upgrade-evidence)
2. Seek a candidate signed by the exact installed identity or an authorized compatible signing lineage, with a higher version code. If the original runner-generated debug key is unavailable, record the incompatibility and preserve the old installation.
3. While the old installation still opens, verify sync and export a fresh ZIP. Compare important records and attachment hashes by restoring the backup to a disposable installation. Keep a private copy of any still-pending changes and note which integrations will need authorized re-entry. The ZIP contains record data and metadata. Native credentials, Keystore material, native downloads, device-only state and the exact outbox are outside its current portable guarantee.
4. Plan and separately authorize any one-time migration that would require removing the old package. If the old data has already been deleted, recovery depends on an existing backup, another synced copy, or another recoverable store.
