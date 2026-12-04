// Prompt 1.12: owner-run disaster recovery commands, shipped in the server image as dist-server/disasterRecoveryCli.js.
//
//   node dist-server/disasterRecoveryCli.js backup  [--data /data] [--out <dir>] [--copy]
//   node dist-server/disasterRecoveryCli.js verify  <backup set directory>
//   node dist-server/disasterRecoveryCli.js restore <backup set directory> --target <new data directory> [--new-identity]
//   node dist-server/disasterRecoveryCli.js audit   [--data /data]
//   node dist-server/disasterRecoveryCli.js list    [--dir <directory>]
//
// Every command prints one JSON document. Restore refuses a target that already holds a database.
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  auditServerStorage,
  COMBINED_DIRECTORY,
  createCombinedServerBackup,
  DisasterRecoveryError,
  listCombinedBackups,
  restoreCombinedServerBackup,
  verifyCombinedServerBackup,
} from './disasterRecovery.js';

const version = (createRequire(import.meta.url)('../package.json') as { version: string }).version;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  const dataDir = path.resolve(option(args, '--data') ?? process.env.DATA_DIR ?? '/data');
  const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  switch (command) {
    case 'backup': {
      const result = await createCombinedServerBackup({
        dataDir, version, directory: option(args, '--out'), linkAttachments: !args.includes('--copy'),
      });
      const { manifest } = result;
      print({ ok: true, name: result.name, path: result.path, complete: manifest.complete, serverId: manifest.serverId, syncEpoch: manifest.syncEpoch,
        records: manifest.stats.records, attachments: manifest.blobs.length, attachmentBytes: manifest.blobBytes, placement: manifest.blobPlacement,
        missingReferences: manifest.references.missing.length, damagedLeftOut: manifest.references.corruptedInSource.length });
      return manifest.complete ? 0 : 3;
    }
    case 'verify': {
      if (!args[0]) throw new DisasterRecoveryError('Usage: verify <backup set directory>', 'USAGE');
      const result = await verifyCombinedServerBackup(path.resolve(args[0]));
      print({ ok: result.ok, problems: result.problems, warnings: result.warnings, serverId: result.manifest?.serverId ?? null,
        createdAt: result.manifest?.createdAt ?? null, attachments: result.manifest?.blobs.length ?? null });
      return result.ok ? 0 : 2;
    }
    case 'restore': {
      const target = option(args, '--target');
      if (!args[0] || !target) throw new DisasterRecoveryError('Usage: restore <backup set directory> --target <new data directory> [--new-identity]', 'USAGE');
      print({ ok: true, ...await restoreCombinedServerBackup({ setDir: path.resolve(args[0]), targetDataDir: path.resolve(target), newIdentity: args.includes('--new-identity') }) });
      return 0;
    }
    case 'audit': {
      const audit = await auditServerStorage(dataDir);
      print({ ok: audit.missing.length === 0 && audit.corrupted.length === 0, referenced: audit.referenced.length, present: audit.present.length,
        missing: audit.missing, corrupted: audit.corrupted, unreferenced: audit.unreferenced.length });
      return audit.missing.length === 0 && audit.corrupted.length === 0 ? 0 : 3;
    }
    case 'list': {
      print(await listCombinedBackups(path.resolve(option(args, '--dir') ?? path.join(dataDir, 'blobs', 'db-backups', COMBINED_DIRECTORY))));
      return 0;
    }
    default:
      throw new DisasterRecoveryError('Commands: backup, verify, restore, audit, list. See the header of server/disasterRecoveryCli.ts.', 'USAGE');
  }
}

main(process.argv.slice(2)).then(code => { process.exitCode = code; }, (error: unknown) => {
  const code = error instanceof DisasterRecoveryError ? error.code : 'FAILED';
  process.stdout.write(`${JSON.stringify({ ok: false, code, error: error instanceof Error ? error.message : String(error) })}\n`);
  process.exitCode = 1;
});
