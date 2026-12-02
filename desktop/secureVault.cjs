// Prompt 1.6 (AUDIT-022): Windows device secrets protected by the operating system (DPAPI through Electron
// safeStorage), bound to the signed-in Windows user. Mirrors the Android Keystore vault: same scope and name
// rules, verified writes, and no plaintext on disk. Ciphertext lives in the pinned profile folder.
const fs = require('node:fs');
const path = require('node:path');

const SCOPE_RE = /^dayplana-v2(?:\.guest|\.account\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)?$/;
const NAME_RE = /^[a-zA-Z0-9_-]{1,200}$/;
const MAX_VALUE_CHARS = 32768;
const FILE_NAME = 'planaday-secure-vault-v1.json';

function entryKey(input) {
  const scope = String(input?.scope ?? '');
  const name = String(input?.name ?? '');
  if (!SCOPE_RE.test(scope) || !NAME_RE.test(name)) throw new Error('Invalid vault identifier');
  return `${scope}:${name}`;
}

function createDesktopVault({ safeStorage, userDataDir }) {
  const file = () => path.join(userDataDir(), FILE_NAME);

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(file(), 'utf8'));
      return parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object'
        ? { version: 1, entries: { ...parsed.entries } }
        : { version: 1, entries: {} };
    } catch (error) {
      if (error && error.code === 'ENOENT') return { version: 1, entries: {} };
      // A damaged vault file is kept for inspection, never silently replaced.
      throw new Error('The desktop vault file could not be read');
    }
  }

  function save(data) {
    const target = file();
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, target);
  }

  function available() {
    try {
      return Boolean(safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  function decrypt(saved) {
    return safeStorage.decryptString(Buffer.from(saved, 'base64'));
  }

  return {
    status() {
      return { available: available() };
    },
    read(input) {
      const key = entryKey(input);
      if (!available()) throw new Error('Desktop vault unavailable');
      const saved = load().entries[key];
      if (typeof saved !== 'string') return { found: false, value: '' };
      return { found: true, value: decrypt(saved) };
    },
    write(input) {
      const key = entryKey(input);
      if (!available()) throw new Error('Desktop vault unavailable');
      const value = String(input?.value ?? '');
      if (value.length > MAX_VALUE_CHARS) throw new Error('Vault value is too large');
      const data = load();
      if (input?.ifMissing && typeof data.entries[key] === 'string') return { value: decrypt(data.entries[key]) };
      data.entries[key] = safeStorage.encryptString(value).toString('base64');
      save(data);
      return { value };
    },
    remove(input) {
      const key = entryKey(input);
      const data = load();
      if (!(key in data.entries)) return { deleted: false };
      delete data.entries[key];
      save(data);
      return { deleted: true };
    },
  };
}

module.exports = { createDesktopVault, entryKey, FILE_NAME };
