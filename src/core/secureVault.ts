// On-device AES-GCM encrypted secret vault backed by IndexedDB (db.settings non-synced keys)
// Stores Home Assistant Long-Lived Access Tokens & BYOK AI API keys encrypted at rest so they
// NEVER live in plaintext synced settings, records, or localStorage!

import { db } from './db';

const VAULT_KEY_ID = 'device-vault-key-v1';
const VAULT_STORE_ID = 'device-vault-secrets-v1';

interface VaultKeyEntry {
  id: string;
  rawKeyB64?: string;
  cryptoKey?: CryptoKey;
}

interface VaultCipherEnvelope {
  ivB64: string;
  ctB64: string;
  updatedAt: string;
}

interface VaultStoreEntry {
  id: string;
  secrets: Record<string, VaultCipherEnvelope>;
}

function bytesToB64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return btoa(out);
}

function b64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getOrCreateAesKey(): Promise<CryptoKey | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;

  const existing = (await db.settings.get(VAULT_KEY_ID)) as unknown as VaultKeyEntry | undefined;
  if (existing?.cryptoKey) return existing.cryptoKey;
  if (existing?.rawKeyB64) {
    try {
      const raw = b64ToBytes(existing.rawKeyB64);
      return await subtle.importKey('raw', raw as unknown as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    } catch {
      // fall through to recreate
    }
  }

  // Try non-extractable CryptoKey in IndexedDB first (ideal in real Chromium/WebView),
  // falling back to generated raw bytes when structured-clone CryptoKey is unsupported (e.g., fake-indexeddb in tests).
  try {
    const nonExtractable = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await db.settings.put({ id: VAULT_KEY_ID, cryptoKey: nonExtractable } as never);
    return nonExtractable;
  } catch {
    const raw = new Uint8Array(32);
    globalThis.crypto.getRandomValues(raw);
    const key = await subtle.importKey('raw', raw as unknown as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    await db.settings.put({ id: VAULT_KEY_ID, rawKeyB64: bytesToB64(raw) } as never);
    return key;
  }
}

export async function saveVaultSecret(secretName: string, plaintext: string): Promise<void> {
  const cleanName = secretName.trim();
  if (!cleanName) return;
  const trimmed = plaintext.trim();
  const store = ((await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined) ?? {
    id: VAULT_STORE_ID,
    secrets: {},
  };

  if (!trimmed) {
    delete store.secrets[cleanName];
    await db.settings.put(store as never);
    return;
  }

  const key = await getOrCreateAesKey();
  if (!key || !globalThis.crypto?.subtle) {
    throw new Error('Secure Web Crypto API is unavailable in this environment.');
  }
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const cipher = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(trimmed) as unknown as BufferSource
  );
  store.secrets[cleanName] = {
    ivB64: bytesToB64(iv),
    ctB64: bytesToB64(new Uint8Array(cipher)),
    updatedAt: new Date().toISOString(),
  };
  await db.settings.put(store as never);
}

export async function loadVaultSecret(secretName: string): Promise<string> {
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  const env = store?.secrets?.[secretName.trim()];
  if (!env) return '';
  const key = await getOrCreateAesKey();
  if (!key || !globalThis.crypto?.subtle) return '';
  try {
    const iv = b64ToBytes(env.ivB64);
    const ct = b64ToBytes(env.ctB64);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ct as unknown as BufferSource
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return '';
  }
}

export async function hasVaultSecret(secretName: string): Promise<boolean> {
  const store = (await db.settings.get(VAULT_STORE_ID)) as unknown as VaultStoreEntry | undefined;
  return Boolean(store?.secrets?.[secretName.trim()]);
}

export async function deleteVaultSecret(secretName: string): Promise<void> {
  await saveVaultSecret(secretName, '');
}
