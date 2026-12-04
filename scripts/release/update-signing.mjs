// Planaday update metadata signing (Prompt 1.10C). Run it with node; it has no shebang because Windows checkouts use
// CRLF line endings, and a CRLF shebang breaks importing this module in tests.
//
// Envelope: DSSE v1 (https://github.com/secure-systems-lab/dsse), Ed25519 (RFC 8032) signatures over
// PAE(payloadType, payload). The payload bytes are signed exactly as published, so no JSON canonicalization is needed.
//
// Private keys never appear on the command line:
// - The offline root key is read from the file named by PLANADAY_UPDATE_ROOT_KEY_FILE.
// - The online release key is read from the PLANADAY_UPDATE_SIGNING_KEY environment variable (a GitHub Actions secret).
//
// Commands
//   keygen-root <outDir>                   Create an offline root key file (PKCS#8 PEM). Prints only the public key.
//   keygen-release-secret <secretName>     Create a release key and store it with `gh secret set`. Prints only the public key.
//   public-key                             Print the public key of PLANADAY_UPDATE_SIGNING_KEY or PLANADAY_UPDATE_ROOT_KEY_FILE.
//   sign-keyset <keyset.json> <out.json>   Sign a key set with the root key.
//   sign-manifest <manifest.json> <out.json>  Sign a release manifest with the release key.
//   assemble <keyset.dsse.json> <manifest.dsse.json> <out.json>  Write the published channel document.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const KEYSET_PAYLOAD_TYPE = 'application/vnd.planaday.update-keys.v1+json';
export const MANIFEST_PAYLOAD_TYPE = 'application/vnd.planaday.release-channel.v1+json';

/** DSSE pre-authentication encoding: "DSSEv1" SP LEN(type) SP type SP LEN(body) SP body, lengths in bytes. */
export function pae(payloadType, body) {
  const type = Buffer.from(payloadType, 'utf8');
  return Buffer.concat([
    Buffer.from(`DSSEv1 ${type.length} `, 'utf8'), type, Buffer.from(` ${body.length} `, 'utf8'), body,
  ]);
}

/** Raw 32-byte Ed25519 public key from a KeyObject. */
export function rawPublicKey(keyObject) {
  const der = createPublicKey(keyObject).export({ format: 'der', type: 'spki' });
  if (der.length !== 44) throw new Error('Expected an Ed25519 public key.');
  return der.subarray(12);
}

/** Key ID: the first 16 bytes of SHA-256 over the raw public key, in hex. */
export function keyIdFor(raw) {
  return createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

export function signEnvelope(payloadType, payloadBytes, privateKey) {
  const key = typeof privateKey === 'string' ? createPrivateKey(privateKey) : privateKey;
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Signing key must be Ed25519.');
  const raw = rawPublicKey(key);
  const sig = sign(null, pae(payloadType, payloadBytes), key);
  return {
    payloadType,
    payload: payloadBytes.toString('base64'),
    signatures: [{ keyid: keyIdFor(raw), sig: sig.toString('base64') }],
  };
}

function describe(keyObject) {
  const raw = rawPublicKey(keyObject);
  return { keyid: keyIdFor(raw), algorithm: 'ed25519', publicKey: raw.toString('base64') };
}

function readRootKey() {
  const file = process.env.PLANADAY_UPDATE_ROOT_KEY_FILE;
  if (!file) throw new Error('Set PLANADAY_UPDATE_ROOT_KEY_FILE to the offline root key file.');
  return createPrivateKey(readFileSync(file, 'utf8'));
}

function readReleaseKey() {
  const pem = process.env.PLANADAY_UPDATE_SIGNING_KEY;
  if (!pem || !pem.includes('PRIVATE KEY')) throw new Error('PLANADAY_UPDATE_SIGNING_KEY is not set.');
  return createPrivateKey(pem);
}

/** Payload bytes exactly as they will be signed and published. */
function payloadFromFile(file) {
  const text = readFileSync(file, 'utf8');
  JSON.parse(text); // must be JSON
  return Buffer.from(text.replace(/\r\n/g, '\n').trimEnd() + '\n', 'utf8');
}

function main(argv) {
  const [command, ...args] = argv;
  switch (command) {
    case 'keygen-root': {
      const outDir = resolve(args[0] || '');
      if (!args[0]) throw new Error('Usage: keygen-root <outDir>');
      mkdirSync(outDir, { recursive: true });
      const { privateKey } = generateKeyPairSync('ed25519');
      const info = describe(privateKey);
      const file = join(outDir, `planaday-update-root-${info.keyid.slice(0, 12)}.pem`);
      if (existsSync(file)) throw new Error('Refusing to overwrite an existing root key file.');
      writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
      console.log(JSON.stringify({ role: 'root', ...info, file }, null, 2));
      return;
    }
    case 'keygen-release-secret': {
      const name = args[0];
      if (!/^[A-Z][A-Z0-9_]{2,60}$/.test(name || '')) throw new Error('Usage: keygen-release-secret <SECRET_NAME>');
      const { privateKey } = generateKeyPairSync('ed25519');
      const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
      const result = spawnSync('gh', ['secret', 'set', name], { input: pem, stdio: ['pipe', 'inherit', 'inherit'] });
      if (result.status !== 0) throw new Error('gh secret set failed; the key was discarded.');
      console.log(JSON.stringify({ role: 'release', secret: name, ...describe(privateKey) }, null, 2));
      return;
    }
    case 'public-key': {
      const key = process.env.PLANADAY_UPDATE_SIGNING_KEY ? readReleaseKey() : readRootKey();
      console.log(JSON.stringify(describe(key), null, 2));
      return;
    }
    case 'sign-keyset': {
      const [input, output] = args;
      if (!input || !output) throw new Error('Usage: sign-keyset <keyset.json> <out.json>');
      writeFileSync(output, JSON.stringify(signEnvelope(KEYSET_PAYLOAD_TYPE, payloadFromFile(input), readRootKey()), null, 2) + '\n');
      return;
    }
    case 'sign-manifest': {
      const [input, output] = args;
      if (!input || !output) throw new Error('Usage: sign-manifest <manifest.json> <out.json>');
      writeFileSync(output, JSON.stringify(signEnvelope(MANIFEST_PAYLOAD_TYPE, payloadFromFile(input), readReleaseKey()), null, 2) + '\n');
      return;
    }
    case 'assemble': {
      const [keysetFile, manifestFile, output] = args;
      if (!keysetFile || !manifestFile || !output) throw new Error('Usage: assemble <keyset.dsse.json> <manifest.dsse.json> <out.json>');
      const doc = {
        format: 'planaday-update-channel',
        formatVersion: 1,
        keyset: JSON.parse(readFileSync(keysetFile, 'utf8')),
        manifest: JSON.parse(readFileSync(manifestFile, 'utf8')),
      };
      writeFileSync(output, JSON.stringify(doc, null, 2) + '\n');
      return;
    }
    default:
      throw new Error('Unknown command. See the header of scripts/release/update-signing.mjs.');
  }
}

if (String(process.argv[1] || '').split('\\').join('/').endsWith('scripts/release/update-signing.mjs')) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
