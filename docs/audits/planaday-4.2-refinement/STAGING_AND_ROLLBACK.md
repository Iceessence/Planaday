# Staging, production and rollback

The branch has local build, browser and CUDA evidence. No production release was deployed. The previous production observations do not establish the current running digest or verify the RTX 5050. Follow the [release checklist](../../../PLANADAY_RELEASE_CHECKLIST.md) before cutover.

## Isolated staging

1. Start from an explicitly identified reviewed source revision. Run `npm ci`, `npm test`, and `npm run build` with Node 24. The audit host invoked the same installed Vitest, TypeScript and Vite entry points through Node because npm is absent from its PATH.
2. Build with a dedicated Docker project and disposable storage. For example, from a host with a running Docker engine, use `docker compose -p planaday-refinement-stage build`, then run the staged app under that project with a loopback-only port. Use the synthetic data and a stage-specific owner token. Keep staged storage paths distinct from the live database volume and attachments bind.
3. Exercise the actual served app in two separate clients. Check pairing and authorized workspace access, two independent notes on the same day, reconnect, concurrent body edits, binary receipt, stable backlink IDs, and hash-checked restoration to a second staging stack.
4. Check startup and Docs/PDF modes on the exact built Android/desktop packages and target browsers. For GPU staging use the optional [GPU Compose overlay](../../../docker-compose.gpu.yml) in an isolated project with its own internal token. Set the staging build variable `BUILD_WITH_TORCH_CUDA=1` to include the CUDA benchmark runtime and leave it unset for the smaller CPU-capable build. Confirm CUDA with an actual benchmark and independently qualify OCR on the RTX 5050. Retain CPU operation for ordinary use. [Official PyTorch wheels](https://download.pytorch.org/whl/cu128/torch/)

## Production procedure pending approval

1. Record the running immutable image digest, version, active volume identity, attachments bind and host filesystem ownership. Preserve configuration without embedding secrets in the report or image.
2. Export recoverable client backups where appropriate. Capture a consistent SQLite snapshot and a complete attachments copy with a manifest. Record file sizes and SHA-256 and establish that the backup covers both runtime mounts. Independently restore into staging and verify records and bytes before the maintenance window.
3. Pin the reviewed new image digest and preserve the same user data mounts, identity settings and compatible process permissions. Review authentication, network boundaries and explicit allowed browser origins. Deploy only during an authorized maintenance window.
4. Verify health version and digest, client migration, current and pre-existing notes, paired sync, attachment reads, and an application backup. If the GPU overlay is in scope, record measured execution and make sure CPU fallback remains available.

## Rollback

Keep the prior image digest, original Compose settings and the verified pre-release stores. If staging or production verification fails, stop the updated writer, retain the new stores for investigation and put the prior digest on clones of the proven prior SQLite and blob stores. Confirm owner authentication, health, restored synthetic content, record totals and binary checksums before reopening clients. Review any changes authored after cutover so they can be recovered independently. Avoid connecting an older application build directly to a newer migrated store without compatibility proof.
