# Server disaster recovery

From 5.0.32 the server image has its own recovery tool. A **combined backup** holds a consistent database snapshot and every attachment the snapshot references, with a manifest of hashes. The tool can check a backup and restore it into new, empty storage. It never overwrites existing data. The Docker release gate exercises the whole procedure on disposable storage for every release: live backup, loss of the database volume and attachment folder, restore, sign-in, pending-change replay without duplicates, rollback to the previous release, a test copy with its own identity, an interrupted restore, and a restore run as the wrong user.

This guide covers two kinds of work, and they are kept apart:

- **Production inspection** reads your live stack and TrueNAS. The only command here that writes to production is `backup`: it adds one new backup set and removes sets beyond the newest five in that folder.
- **Isolated recovery verification** restores a backup into a new volume and a new folder, and runs it as a separate container on another port with its own server identity. Your production volume, attachment folder, datasets, snapshots and shares are never touched.

The cold `tar` backup in the [setup guide](README.md#stop-the-app-briefly-and-back-up-the-live-data) stays valid before an update. A combined backup does not stop the server and can be checked by hash.

## What a combined backup contains, and what it leaves out

| Included | Not included: keep these with your stack secrets |
| --- | --- |
| A consistent SQLite snapshot (records, sign-in hashes, devices, server identity, sync epoch, music history, artwork overrides), integrity-checked before publication | The stack `.env` and Compose file |
| Every attachment the snapshot references, each checked by SHA-256 | The notification key file named by `PLANADAY_PUSH_KEY_FILE`. Without it, re-enter the notification address after a restore |
| `manifest.json`: sizes, hashes, server identity, the app version that made it, missing or damaged references | Your owner passphrase. The backup holds only its hash, so you sign in with the same passphrase after a restore |
| | Other device-side data, which each app backs up on its own |

The manifest records `secrets.included: false`. A set is published by one rename after it verifies, so a half-written set never looks like a backup. If a run fails, the previous set is unchanged.

## Storage and permissions

- **Service user.** The Compose file runs the server as `3000:3000`. Run every recovery command as that user: `docker exec dayplana …` does so automatically, and `docker run` needs `--user 3000:3000`. Another user gets a `PERMISSION_DENIED` refusal that writes nothing. Do not loosen permissions to get past it: run as the right user, or give that user access to the one folder concerned.
- **Default location.** Sets go to `/data/blobs/db-backups/combined/` inside the attachment folder, which is the `PLANADAY_BLOBS_DIR` mount on your TrueNAS dataset. That puts the database snapshot and the attachments on the same dataset, so a single TrueNAS snapshot and replication task covers the whole server.
- **Hard links.** On the same filesystem, unchanged attachments are hard-linked rather than copied, so each set costs about one database's worth of space. Where links are not supported, for example on some SMB mounts, the tool copies them and the `placement` field reports `linked` and `copied`. A linked file is the same file as the live one. It protects against an app-level loss, not against loss or damage of the dataset. Off-host copies (below) protect against that, as does `--copy`, which writes an independent copy.
- **Free space.** Before copying, the tool checks for 110% of the bytes it needs and stops with `INSUFFICIENT_STORAGE` if they are not free. Allow the database size plus the total attachment size for a `--copy` set or the first set on a filesystem without links. Allow about the database size for each linked set.
- **Retention.** The folder keeps the newest five sets that Planaday made. The tool removes older sets only after a new set is published, and it never touches other files there. For longer history, keep TrueNAS snapshots or copy sets to another folder.
- **Database on network storage.** SQLite does not run on a network share. The live database stays on the Docker volume (`PLANADAY_DB_VOLUME`), and the snapshot is taken on local storage before it is written to the dataset.

## Production inspection (read only)

Run these on the Docker host. None of them changes data.

~~~bash
curl -fsS http://127.0.0.1:3000/api/health          # version, serverId, syncEpoch, ready
docker exec dayplana node dist-server/disasterRecoveryCli.js audit   # every referenced attachment present and intact
docker exec dayplana node dist-server/disasterRecoveryCli.js list    # existing combined backups, newest first
docker exec dayplana id                              # expect uid=3000 gid=3000
docker inspect dayplana --format '{{range .Mounts}}{{.Type}} {{.Source}} -> {{.Destination}}{{"\n"}}{{end}}'
df -h "$BLOBS_DIR"                                    # free space on the attachment dataset
~~~

`audit` exits 0 when nothing is missing or damaged. A damaged attachment is reported, not removed: the server moves damaged files aside into `quarantine/`.

### TrueNAS (read only)

In the TrueNAS web interface, open **Datasets** and find the dataset that holds the attachment folder named by `PLANADAY_BLOBS_DIR`. Note:

1. Its used and available space, compared with the space needs above.
2. **Data Protection → Periodic Snapshot Tasks**: that the dataset, or a parent with recursion, has a schedule and a retention you are happy with.
3. **Data Protection → Replication Tasks** or **Cloud Sync Tasks**: that the dataset is copied to another pool or host. Without one, a combined backup on that dataset is not off-host.
4. The dataset's permissions: the folder must stay writable by uid 3000. Change nothing here. If it is not writable, the server already fails to store attachments, and that is the problem to fix first.

From a TrueNAS shell, the same facts are available read-only with `zfs list -o name,used,avail,mountpoint`, `zfs list -t snapshot -o name,creation -s creation <dataset>` and `midclt call pool.snapshottask.query`. Do not create, roll back or destroy snapshots, change shares or ACLs, or edit retention to test Planaday.

## Make and check a backup

~~~bash
docker exec dayplana node dist-server/disasterRecoveryCli.js backup
docker exec dayplana node dist-server/disasterRecoveryCli.js verify /data/blobs/db-backups/combined/<name from the backup output>
~~~

The same two steps are available as owner-only endpoints, `POST /api/storage/backup/combined` and `POST /api/storage/backup/verify`, which need the owner's sign-in. `backup` exits 0 for a complete set. Exit 3 means a referenced attachment was missing or damaged in the source and was left out; the output names how many, and `audit` lists them. `verify` re-hashes the database and every attachment and exits 0 only when everything matches.

Then copy the set off the host or the dataset. Copy the whole set folder and keep the files' contents unchanged. Some of the set's files are readable only by uid 3000, so copy as that user or as root, for example:

~~~bash
docker run --rm --user 0:0 --entrypoint sh -v "$BLOBS_DIR:/from:ro" -v "$OFFSITE_DIR:/to" "$IMAGE" \
  -c 'cp -a "/from/db-backups/combined/<name>" /to/'
~~~

A TrueNAS replication or cloud sync task of the dataset does the same automatically.

## Isolated recovery verification

This restores a set into new storage and starts it as a **test copy**: a separate container on port 3999 with a new server identity, so no client bound to your real server ever syncs with it. Use the image your server runs (`IMAGE=ghcr.io/iceessence/planaday@<digest>`) or a newer one.

~~~bash
SET=/path/to/folder/holding/the/set          # the off-host copy, or the dataset's db-backups/combined folder
NAME=<set name>
TEST_BLOBS=/path/to/a/new/empty/test/folder  # on any filesystem with room; never the production folder
docker volume create planaday_restore_test
mkdir -p "$TEST_BLOBS" && sudo chown 3000:3000 "$TEST_BLOBS" && chmod 700 "$TEST_BLOBS"

docker run --rm --user 3000:3000 -v planaday_restore_test:/data -v "$TEST_BLOBS:/data/blobs" -v "$SET:/backup:ro" "$IMAGE" \
  node dist-server/disasterRecoveryCli.js restore "/backup/$NAME" --target /data --new-identity

docker run -d --name planaday-restore-test --user 3000:3000 -p 3999:3000 -e PLANADAY_AUTH_REQUIRED=true \
  -v planaday_restore_test:/data -v "$TEST_BLOBS:/data/blobs" "$IMAGE"
curl -fsS http://127.0.0.1:3999/api/health
~~~

Check that `ready` is true, the `serverId` differs from production, and `syncEpoch` is one higher. In a private browser window, open port 3999 and sign in with your owner passphrase. Look at a few records and attachments, but do not pair a device with the test copy. It runs without the stack's `.env`, so it has no notification key and sends nothing. Afterwards remove it:

~~~bash
docker rm -f planaday-restore-test
docker volume rm planaday_restore_test
rm -rf "$TEST_BLOBS"
~~~

The backup set is only read during a restore, so it can stay on a read-only mount.

## Recover the real server

Do this only after a real loss, and keep the damaged volume and folder until the recovery is confirmed.

1. Stop the stack in Dockge. Keep the stack `.env`, the Compose file and the notification key file.
2. Create a new volume and, if the attachment folder was lost, a new empty folder owned by `3000:3000`. Restore **without** `--new-identity`, so clients recognise their server:

   ~~~bash
   docker volume create dayplana_db_restored
   docker run --rm --user 3000:3000 -v dayplana_db_restored:/data -v "$NEW_BLOBS_DIR:/data/blobs" -v "$SET:/backup:ro" "$IMAGE" \
     node dist-server/disasterRecoveryCli.js restore "/backup/$NAME" --target /data
   ~~~

3. In the stack `.env`, set `PLANADAY_DB_VOLUME=dayplana_db_restored` and, if it changed, `PLANADAY_BLOBS_DIR`. Then **Deploy**.
4. Health must show the same `serverId` and `syncEpoch` as before the loss. Sign in, then open each device. Changes they made after the backup are sent again once and are not duplicated.

The tool refuses a target that already holds a database (`TARGET_NOT_EMPTY`). If a restore is interrupted, the server refuses to start on that volume until you run **the same command again**, which finishes it and reports `resumed: true`. To roll back the application version afterwards, follow the release's rollback steps on the restored volume.

## Owner acceptance checklist

1. Production inspection: health, `audit` (no missing or damaged files), `list`, service user 3000, and enough free space.
2. TrueNAS inspection: snapshot schedule, retention and an off-host replication or cloud sync for the attachment dataset.
3. Make a backup, verify it, and confirm that an off-host copy exists.
4. Run the isolated recovery verification from that copy, then remove the test copy.
5. Note the date and the set name with your stack secrets.

Planaday's developers have not inspected or changed your TrueNAS system or production stack. These steps are for you to run.
