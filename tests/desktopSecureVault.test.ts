// Prompt 1.6 (AUDIT-022): Windows DPAPI-backed vault used by the desktop shell. safeStorage is faked here; the
// packaged app uses Electron's real DPAPI binding (exercised in the isolated Windows portable check).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createDesktopVault, FILE_NAME } = require('../desktop/secureVault.cjs') as {
  createDesktopVault: (deps: { safeStorage: unknown; userDataDir: () => string }) => {
    status(): { available: boolean };
    read(input: unknown): { found: boolean; value: string };
    write(input: unknown): { value: string };
    remove(input: unknown): { deleted: boolean };
  };
  FILE_NAME: string;
};

const fakeSafeStorage = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (value: string) => Buffer.from(`dpapi:${Buffer.from(value).reverse().toString('hex')}`),
  decryptString: (buffer: Buffer) => {
    const text = buffer.toString();
    if (!text.startsWith('dpapi:')) throw new Error('Decryption failed');
    return Buffer.from(text.slice(6), 'hex').reverse().toString();
  },
});

describe('Desktop DPAPI vault', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-desktop-vault-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('stores only OS-encrypted values, scoped per account database', () => {
    const vault = createDesktopVault({ safeStorage: fakeSafeStorage(), userDataDir: () => dir });
    expect(vault.status()).toEqual({ available: true });
    vault.write({ scope: 'dayplana-v2', name: 'sync_auth_token_v1', value: 'fixture-token-1' });
    vault.write({ scope: 'dayplana-v2.account.srv_a.usr_b', name: 'sync_auth_token_v1', value: 'fixture-token-2' });
    expect(vault.read({ scope: 'dayplana-v2', name: 'sync_auth_token_v1' })).toEqual({ found: true, value: 'fixture-token-1' });
    expect(vault.read({ scope: 'dayplana-v2.account.srv_a.usr_b', name: 'sync_auth_token_v1' }).value).toBe('fixture-token-2');
    expect(fs.readFileSync(path.join(dir, FILE_NAME), 'utf8')).not.toContain('fixture-token');
    expect(vault.write({ scope: 'dayplana-v2', name: 'sync_auth_token_v1', value: 'other', ifMissing: true }).value).toBe('fixture-token-1');
    expect(vault.remove({ scope: 'dayplana-v2', name: 'sync_auth_token_v1' })).toEqual({ deleted: true });
    expect(vault.read({ scope: 'dayplana-v2', name: 'sync_auth_token_v1' })).toEqual({ found: false, value: '' });
  });

  it('rejects unsafe identifiers, refuses when DPAPI is unavailable, and never replaces a damaged file', () => {
    const vault = createDesktopVault({ safeStorage: fakeSafeStorage(), userDataDir: () => dir });
    expect(() => vault.read({ scope: '../evil', name: 'x' })).toThrow(/Invalid vault identifier/);
    expect(() => vault.write({ scope: 'dayplana-v2', name: 'a/b', value: 'x' })).toThrow(/Invalid vault identifier/);
    const off = createDesktopVault({ safeStorage: fakeSafeStorage(false), userDataDir: () => dir });
    expect(off.status()).toEqual({ available: false });
    expect(() => off.write({ scope: 'dayplana-v2', name: 'n', value: 'x' })).toThrow(/unavailable/);
    fs.writeFileSync(path.join(dir, FILE_NAME), '{damaged');
    expect(() => vault.write({ scope: 'dayplana-v2', name: 'n', value: 'x' })).toThrow(/could not be read/);
    expect(fs.readFileSync(path.join(dir, FILE_NAME), 'utf8')).toBe('{damaged');
  });

  it('reports a value encrypted by another Windows user or machine as unreadable instead of returning garbage', () => {
    fs.writeFileSync(path.join(dir, FILE_NAME), JSON.stringify({ version: 1, entries: { 'dayplana-v2:sync_auth_token_v1': Buffer.from('foreign').toString('base64') } }));
    const vault = createDesktopVault({ safeStorage: fakeSafeStorage(), userDataDir: () => dir });
    expect(() => vault.read({ scope: 'dayplana-v2', name: 'sync_auth_token_v1' })).toThrow();
  });
});
