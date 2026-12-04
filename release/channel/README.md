# Verified-channel inputs

`.github/workflows/promote-verified.yml` builds each signed release manifest from two sources:

- **Facts it measures itself** from the published GitHub release and GHCR: version, tag, source commit, Android version code, minimum SDK, ABIs, signing certificate, file sizes and SHA-256 checksums, the image digest and platform, and the workflow runs. Nothing here can override them.
- **Statements a developer reviewed**, in `inputs/<version>.json`. The workflow refuses to promote a version without this file.

Commit the input file together with the release records, before promoting. Write only what was tested; do not infer compatibility.

```json
{
  "version": "5.0.23",
  "summary": ["Plain-text lines shown in Settings → Software Updates (at most 12)."],
  "compatibility": {
    "minServerVersion": "5.0.20",
    "minClientVersion": "5.0.20",
    "updateServerFirst": true,
    "syncProtocolVersion": 2,
    "verifiedUpgradeFrom": {
      "android": ["5.0.22"],
      "windows": ["5.0.22"],
      "docker": ["5.0.16", "5.0.19", "5.0.20", "5.0.22"]
    },
    "notes": ["Plain text."]
  },
  "migration": { "schemaChanges": false, "notes": [] },
  "backup": { "recommended": true, "notes": ["Plain text."] },
  "limitations": ["Plain text."],
  "physicalDeviceTesting": { "status": "pending", "notes": ["What the owner still has to test on devices, plain text."] }
}
```

Rules enforced by `scripts/release/verified-channel.mjs`:

- `version` must equal the release being promoted.
- `minServerVersion`, `minClientVersion` (X.Y.Z), `updateServerFirst` (boolean), `syncProtocolVersion` (integer) and `migration.schemaChanges` (boolean) are required.
- `verifiedUpgradeFrom` lists only versions that were actually upgraded from in testing, per platform.
- Text is plain (no HTML, which clients never render), with bounded line counts and lengths.
- When `migration.schemaChanges` is `true`, the Windows updater does not roll back automatically, because the previous version may not read upgraded data.
- `physicalDeviceTesting.status` is `pending` or `passed` (owner policy, Prompt 1.12). `npm run release:promote` refuses an input without it. Use `pending` until the owner has tested the release on physical devices; it is published as the first limitation, with the notes, so the app says so. At most 19 other limitations while it is pending.

The promotion workflow, signing and recovery are described in [UPDATE_SYSTEM_ARCHITECTURE.md](../../docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md).
