#!/usr/bin/env node
/**
 * Planaday Offline Ed25519 Owner / Founder License Generator
 *
 * Usage:
 *   1. Generate a permanent Ed25519 keypair (KEEP THE PRIVATE KEY OFFLINE & SECRET!):
 *        node scripts/sign-owner-license.mjs keygen
 *      - Put the printed PUBLIC key into GitHub Secret / build env `VITE_PLANADAY_OWNER_PUBLIC_KEY`.
 *      - Store the PRIVATE key safely in your password manager (NEVER commit to git!).
 *
 *   2. Sign a permanent Founder/Owner (or Family) license certificate:
 *        node scripts/sign-owner-license.mjs sign --private-key "<BASE64URL_PKCS8>" --subject "Peter Platz (Founder)" --role founder_owner
 *
 *   3. Paste the resulting `pldlic1.<payload>.<signature>` token into Planaday Settings -> Plan & Licensing.
 */

import crypto from 'node:crypto';

function toBase64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

const args = process.argv.slice(2);
const cmd = args[0] || 'help';

if (cmd === 'keygen') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubSpki = publicKey.export({ type: 'spki', format: 'der' });
  const privPkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
  console.log('\n=== Planaday Ed25519 Owner Licensing Keypair ===');
  console.log('PUBLIC KEY (safe to embed in VITE_PLANADAY_OWNER_PUBLIC_KEY):');
  console.log(toBase64Url(pubSpki));
  console.log('\nPRIVATE KEY (KEEP OFFLINE IN PASSWORD MANAGER — NEVER COMMIT!):');
  console.log(toBase64Url(privPkcs8));
  console.log('');
} else if (cmd === 'sign') {
  const getArg = (flag, fallback = '') => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const privB64 = getArg('--private-key');
  const subject = getArg('--subject', 'Founder / Owner');
  const role = getArg('--role', 'founder_owner');
  const expiresAt = getArg('--expires', '') || null;

  if (!privB64) {
    console.error('Missing --private-key "<BASE64URL_PKCS8>"');
    process.exit(1);
  }

  const privateKey = crypto.createPrivateKey({
    key: fromBase64Url(privB64),
    format: 'der',
    type: 'pkcs8',
  });

  const payload = {
    sub: subject,
    tier: 'pro',
    role: role === 'family_grant' ? 'family_grant' : 'founder_owner',
    issuedAt: new Date().toISOString(),
    expiresAt,
    appId: 'com.dayplana.planner',
  };
  const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signingInput = Buffer.from(`pldlic1.${payloadB64}`, 'utf8');
  const sig = crypto.sign(null, signingInput, privateKey);
  const token = `pldlic1.${payloadB64}.${toBase64Url(sig)}`;

  console.log('\n=== Signed Planaday Owner License Certificate ===');
  console.log(token);
  console.log('');
} else {
  console.log('Usage:');
  console.log('  node scripts/sign-owner-license.mjs keygen');
  console.log('  node scripts/sign-owner-license.mjs sign --private-key "<B64>" --subject "Founder" [--role founder_owner|family_grant]');
}
