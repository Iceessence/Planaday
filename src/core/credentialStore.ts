// Prompt 1.6 (AUDIT-022): keep device credentials out of the plaintext settings row.
//
// The sync sign-in token and the push topic address used to live in the IndexedDB settings row, beside planner
// data and inside Android WebView backups. They now live in the existing secure vault (Android Keystore, Windows
// DPAPI, or the browser's non-extractable WebCrypto key) and are joined back onto the settings row in memory.
//
// Rules for the settings row field of each protected credential:
//   absent      -> the vault holds the value (or there is none)
//   ''          -> explicitly no credential
//   non-empty   -> plaintext that is not yet verified in the vault (new value, or the vault is unavailable)
// A plaintext value is removed only after the vault copy reads back identically. A vault that cannot be read
// never resets anything: the app keeps its data and settings and asks the person to sign in again.
import Dexie, { type DBCore, type DBCoreMutateRequest, type DBCoreTable, type Middleware } from 'dexie';
import type { AppSettings } from './types';

export const PROTECTED_SETTINGS_FIELDS = ['syncAuthToken', 'ntfyPushUrl'] as const;
export type ProtectedSettingsField = typeof PROTECTED_SETTINGS_FIELDS[number];

/** Vault entry names (scoped by account database). Never change these: existing devices depend on them. */
export const CREDENTIAL_VAULT_NAMES: Record<ProtectedSettingsField, string> = {
  syncAuthToken: 'sync_auth_token_v1',
  ntfyPushUrl: 'ntfy_push_url_v1',
};
const AI_KEY_VAULT_NAME = 'planaday_ai_api_key_v1';
const SETTINGS_ROW_ID = 'app-settings';
const CHANNEL_NAME = 'planaday-credentials-v1';

export type CredentialFieldState = 'none' | 'protected' | 'plaintext-pending' | 'plaintext-fallback' | 'unreadable';
export type CredentialStoreStatus =
  | 'not-started'
  | 'protected'
  | 'reauthentication-required'
  | 'fallback'
  | 'unavailable';

/** The vault operations this module uses; tests may inject failing or unreadable vaults. */
export interface CredentialVaultOps {
  backend(): Promise<string>;
  read(scope: string, name: string): Promise<{ status: 'found' | 'missing' | 'unreadable'; value: string }>;
  write(scope: string, name: string, value: string): Promise<void>;
}

async function defaultVaultOps(): Promise<CredentialVaultOps> {
  const vault = await import('./secureVault');
  return { backend: vault.getVaultBackend, read: vault.readVaultEntry, write: vault.writeVaultEntry };
}

interface ScopeState {
  status: CredentialStoreStatus;
  backend: string;
  fields: Record<ProtectedSettingsField, CredentialFieldState>;
  /** Values verified in the vault; '' = verified none. Never logged or reported. */
  secured: Partial<Record<ProtectedSettingsField, string>>;
  /** Random markers stored in the row; a different marker means another window changed the credential. */
  refs: Partial<Record<ProtectedSettingsField, string>>;
  migratedAt: string | null;
  lastError: string | null;
  queue: Promise<void>;
  database: VaultDatabase | null;
  vault: CredentialVaultOps | null;
  legacyEntriesRemaining: number;
}

/** The slice of DayplanaDB this module needs (kept structural to avoid an import cycle with db.ts). */
export interface VaultDatabase {
  name: string;
  settings: {
    get(key: string): Promise<AppSettings | undefined>;
    put(value: AppSettings): Promise<unknown>;
  };
  transaction<T>(mode: 'rw', table: unknown, scope: () => Promise<T>): Promise<T>;
}

export interface CredentialStorageSnapshot {
  status: CredentialStoreStatus;
  backend: string;
  /** Integration secrets still in the older browser vault (-1: could not check). */
  legacyEntriesRemaining: number;
  fields: Record<ProtectedSettingsField, CredentialFieldState>;
  migratedAt: string | null;
  lastError: string | null;
}

const scopes = new Map<string, ScopeState>();
let channel: BroadcastChannel | null = null;

function newScopeState(): ScopeState {
  return {
    status: 'not-started',
    backend: 'unknown',
    fields: { syncAuthToken: 'none', ntfyPushUrl: 'none' },
    secured: {},
    refs: {},
    migratedAt: null,
    lastError: null,
    queue: Promise.resolve(),
    database: null,
    vault: null,
    legacyEntriesRemaining: 0,
  };
}

function active(state: ScopeState | undefined): state is ScopeState {
  return Boolean(state && state.status !== 'not-started');
}

function randomRef(): string {
  const bytes = new Uint8Array(9);
  globalThis.crypto?.getRandomValues?.(bytes);
  return `cr_${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')}`;
}

function isSettingsRow(value: unknown): value is AppSettings & Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && (value as { id?: unknown }).id === SETTINGS_ROW_ID;
}

function refreshStatus(state: ScopeState) {
  const values = Object.values(state.fields);
  state.status = values.includes('unreadable')
    ? 'reauthentication-required'
    : values.includes('plaintext-fallback') ? 'fallback' : 'protected';
}

/** Called synchronously for every settings row written through Dexie. */
function onWrite(scope: string, row: AppSettings & Record<string, unknown>): AppSettings {
  const state = scopes.get(scope);
  if (!active(state)) return row;
  const out: Record<string, unknown> = { ...row };
  for (const field of PROTECTED_SETTINGS_FIELDS) {
    if (!(field in row)) continue;
    const value = row[field];
    if (value === undefined || value === null || value === '') {
      // A lost device key is not a reason to delete the entry: a new value overwrites it later.
      if (state.fields[field] === 'unreadable') {
        delete out[field];
        continue;
      }
      out[field] = '';
      if (state.secured[field] !== '') {
        state.secured[field] = '';
        state.fields[field] = 'none';
        schedule(scope, field, '');
      }
      continue;
    }
    if (typeof value !== 'string') continue;
    if (state.secured[field] === value && state.fields[field] === 'protected') {
      delete out[field];
      continue;
    }
    state.fields[field] = 'plaintext-pending';
    schedule(scope, field, value);
  }
  const refs = row.credentialRefs as Record<string, string> | undefined;
  if (refs === undefined && Object.keys(state.refs).length) out.credentialRefs = { ...state.refs };
  return out as unknown as AppSettings;
}

/** Called for every settings row read through Dexie. */
function onRead(scope: string, row: AppSettings & Record<string, unknown>): AppSettings {
  const state = scopes.get(scope);
  if (!active(state)) return row;
  let out: Record<string, unknown> | null = null;
  const refs = (row.credentialRefs ?? {}) as Partial<Record<ProtectedSettingsField, string>>;
  for (const field of PROTECTED_SETTINGS_FIELDS) {
    if (field in row && row[field] !== undefined) continue;
    const secured = state.secured[field];
    if (!secured) continue;
    if (refs[field] && state.refs[field] && refs[field] !== state.refs[field]) {
      // Another window stored a newer credential. Do not hand out the stale one; refresh in the background.
      void refreshFromVault(scope, field);
      continue;
    }
    out ??= { ...row };
    out[field] = secured;
  }
  return (out ?? row) as unknown as AppSettings;
}

function schedule(scope: string, field: ProtectedSettingsField, value: string) {
  const state = scopes.get(scope);
  if (!state) return;
  // Run outside the caller's transaction: the vault write must not join (or outlive) the settings write.
  state.queue = state.queue.then(() => Dexie.ignoreTransaction(() => persist(scope, field, value))).catch(() => undefined);
}

async function persist(scope: string, field: ProtectedSettingsField, value: string): Promise<void> {
  const state = scopes.get(scope);
  if (!state || !state.database) return;
  let vault: CredentialVaultOps;
  try {
    vault = state.vault ?? await defaultVaultOps();
    await vault.write(scope, CREDENTIAL_VAULT_NAMES[field], value);
    const check = await vault.read(scope, CREDENTIAL_VAULT_NAMES[field]);
    const ok = value ? check.status === 'found' && check.value === value : check.status === 'missing';
    if (!ok) throw new Error('The protected copy did not read back correctly.');
  } catch (error) {
    if (value) state.fields[field] = 'plaintext-fallback';
    state.lastError = error instanceof Error ? error.message : 'The secure vault refused the credential.';
    refreshStatus(state);
    return;
  }
  if (!value) {
    state.secured[field] = '';
    state.fields[field] = 'none';
    refreshStatus(state);
    return;
  }
  // Verified: drop the plaintext copy, but only if the row still holds exactly this value.
  const ref = randomRef();
  const database = state.database;
  const outcome = await database.transaction('rw', (database as unknown as { settings: unknown }).settings, async () => {
    const row = await database.settings.get(SETTINGS_ROW_ID) as (AppSettings & Record<string, unknown>) | undefined;
    if (!row) return 'gone' as const;
    if (row[field] !== value) return field in row && row[field] !== undefined ? 'superseded' as const : 'not-written' as const;
    const next: Record<string, unknown> = { ...row, credentialRefs: { ...(row.credentialRefs as object ?? {}), [field]: ref } };
    delete next[field];
    state.secured[field] = value;
    state.fields[field] = 'protected';
    state.refs[field] = ref;
    await database.settings.put(next as unknown as AppSettings);
    return 'stripped' as const;
  }).catch(() => 'failed' as const);
  if (outcome === 'not-written') {
    // The settings write that carried this value never committed: put the vault back to the verified value.
    await vault.write(scope, CREDENTIAL_VAULT_NAMES[field], state.secured[field] ?? '').catch(() => undefined);
    state.fields[field] = state.secured[field] ? 'protected' : 'none';
  }
  if (outcome === 'stripped') {
    state.migratedAt = new Date().toISOString();
    state.lastError = null;
    channel?.postMessage({ scope, field });
  } else if (state.fields[field] === 'plaintext-pending') {
    state.fields[field] = 'plaintext-fallback';
  }
  refreshStatus(state);
}

async function refreshFromVault(scope: string, field: ProtectedSettingsField): Promise<void> {
  const state = scopes.get(scope);
  if (!state?.database) return;
  const vault = state.vault ?? await defaultVaultOps();
  const entry = await vault.read(scope, CREDENTIAL_VAULT_NAMES[field]).catch(() => ({ status: 'unreadable' as const, value: '' }));
  const row = await state.database.settings.get(SETTINGS_ROW_ID).catch(() => undefined) as (AppSettings & Record<string, unknown>) | undefined;
  const ref = (row?.credentialRefs as Partial<Record<ProtectedSettingsField, string>> | undefined)?.[field];
  if (entry.status === 'found') {
    state.secured[field] = entry.value;
    state.fields[field] = 'protected';
    if (ref) state.refs[field] = ref;
  } else if (entry.status === 'missing' && !(ref && row && !(field in row && row[field] !== undefined))) {
    state.secured[field] = '';
    state.fields[field] = 'none';
    if (ref) state.refs[field] = ref;
  } else {
    // The newer credential cannot be read here. Never fall back to the superseded one; adopt the marker so reads
    // stop re-triggering this refresh, and ask for sign-in again.
    state.secured[field] = '';
    state.fields[field] = 'unreadable';
    if (ref) state.refs[field] = ref;
  }
  refreshStatus(state);
}

/** Dexie middleware registered on every DayplanaDB instance. Inactive until initCredentialStore runs. */
export function createCredentialMiddleware(scopeName: string): Middleware<DBCore> {
  return {
    stack: 'dbcore',
    name: 'planaday-credentials',
    create(down) {
      return {
        ...down,
        table(tableName: string): DBCoreTable {
          const table = down.table(tableName);
          if (tableName !== 'settings') return table;
          return {
            ...table,
            mutate(req: DBCoreMutateRequest) {
              if ((req.type === 'put' || req.type === 'add') && active(scopes.get(scopeName))) {
                const values = req.values.map(value => isSettingsRow(value) ? onWrite(scopeName, value) : value);
                return table.mutate({ ...req, values } as DBCoreMutateRequest);
              }
              return table.mutate(req);
            },
            get(req) {
              return table.get(req).then(value => isSettingsRow(value) ? onRead(scopeName, value) : value);
            },
            getMany(req) {
              return table.getMany(req).then(values => values.map(value => isSettingsRow(value) ? onRead(scopeName, value) : value));
            },
            query(req) {
              return table.query(req).then(result => req.values
                ? { ...result, result: result.result.map(value => isSettingsRow(value) ? onRead(scopeName, value) : value) }
                : result);
            },
          };
        },
      };
    },
  };
}

/**
 * Hydrate the credential cache for the active database and finish any pending migration. Must run before the
 * first settings read of a session. Safe to repeat; never deletes a working credential.
 */
export async function initCredentialStore(database: VaultDatabase, options: { vault?: CredentialVaultOps } = {}): Promise<CredentialStorageSnapshot> {
  const scope = database.name;
  const state = newScopeState();
  state.database = database;
  scopes.set(scope, state);
  let row: (AppSettings & Record<string, unknown>) | undefined;
  let hydrated = false;
  try {
    row = await database.settings.get(SETTINGS_ROW_ID) as (AppSettings & Record<string, unknown>) | undefined;
    const vault = options.vault ?? await defaultVaultOps();
    state.vault = vault;
    const readVaultEntry = vault.read;
    const writeVaultEntry = vault.write;
    state.backend = await vault.backend();
    const pending: Array<[ProtectedSettingsField, string]> = [];
    for (const field of PROTECTED_SETTINGS_FIELDS) {
      const stored = row?.[field];
      if (typeof stored === 'string' && stored) {
        pending.push([field, stored]);
        state.fields[field] = 'plaintext-pending';
        continue;
      }
      if (stored === '') {
        state.secured[field] = '';
        state.fields[field] = 'none';
        continue;
      }
      const entry = await readVaultEntry(scope, CREDENTIAL_VAULT_NAMES[field]);
      const marked = Boolean((row?.credentialRefs as Partial<Record<ProtectedSettingsField, string>> | undefined)?.[field]);
      if (entry.status === 'found') {
        state.secured[field] = entry.value;
        state.fields[field] = 'protected';
      } else if (entry.status === 'missing' && !marked) {
        state.secured[field] = '';
        state.fields[field] = 'none';
      } else {
        // Unreadable, or missing although this row recorded a verified vault copy (for example after an Android
        // system restore, which deliberately leaves device-bound secrets behind): ask to sign in again.
        state.fields[field] = 'unreadable';
      }
      const ref = (row?.credentialRefs as Partial<Record<ProtectedSettingsField, string>> | undefined)?.[field];
      if (ref) state.refs[field] = ref;
    }
    refreshStatus(state);
    hydrated = true;
    // One-time move of the pre-vault AI key left in old settings rows (the app already reads it from the vault).
    // Optional: a failure here is reported but never undoes the hydrated credentials above.
    const aiRow = row;
    if (aiRow && typeof aiRow.aiApiKey === 'string' && aiRow.aiApiKey.trim()) {
      try {
        const legacyKey = aiRow.aiApiKey.trim();
        const existing = await readVaultEntry(scope, AI_KEY_VAULT_NAME);
        if (existing.status === 'missing') await writeVaultEntry(scope, AI_KEY_VAULT_NAME, legacyKey);
        const check = await readVaultEntry(scope, AI_KEY_VAULT_NAME);
        if (check.status === 'found' && check.value === legacyKey) {
          await database.transaction('rw', (database as unknown as { settings: unknown }).settings, async () => {
            const current = await database.settings.get(SETTINGS_ROW_ID);
            if (current && current.aiApiKey?.trim() === legacyKey) await database.settings.put({ ...current, aiApiKey: '' });
          });
        }
      } catch (error) {
        state.lastError = error instanceof Error ? error.message : 'The AI key could not be protected yet.';
      }
    }
    for (const [field, value] of pending) await persist(scope, field, value);
    if (!options.vault && state.backend !== 'webcrypto-indexeddb') {
      const { migrateLegacyVaultEntries } = await import('./secureVault');
      const legacy = await migrateLegacyVaultEntries().catch(() => ({ migrated: 0, remaining: -1 }));
      state.legacyEntriesRemaining = legacy.remaining;
    }
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : 'The secure vault is unavailable.';
    if (!hydrated) {
      // The vault could not be reached. Plaintext keeps working, a credential the row says is in the vault is
      // reported as unreadable (sign in again), and routine saves cannot overwrite it while protection is down.
      for (const field of PROTECTED_SETTINGS_FIELDS) {
        const stored = row?.[field];
        const marked = Boolean((row?.credentialRefs as Partial<Record<ProtectedSettingsField, string>> | undefined)?.[field]);
        state.secured[field] = '';
        if (typeof stored === 'string' && stored) state.fields[field] = 'plaintext-fallback';
        else if (stored === undefined && marked) state.fields[field] = 'unreadable';
        else state.fields[field] = 'none';
      }
      refreshStatus(state);
      if (state.status === 'protected') state.status = 'unavailable';
    }
  }
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = event => {
      const data = event.data as { scope?: string; field?: ProtectedSettingsField } | undefined;
      if (data?.scope && data.field && PROTECTED_SETTINGS_FIELDS.includes(data.field)) void refreshFromVault(data.scope, data.field);
    };
  }
  return getCredentialStorageSnapshot(scope);
}

/** Wait for queued vault writes (call before reloading the page after a sign-in). */
export async function flushCredentialWrites(scope?: string): Promise<void> {
  const targets = scope ? [scopes.get(scope)] : [...scopes.values()];
  await Promise.all(targets.map(state => state?.queue));
}

export function getCredentialStorageSnapshot(scope: string): CredentialStorageSnapshot {
  const state = scopes.get(scope) ?? newScopeState();
  return {
    status: state.status,
    backend: state.backend,
    legacyEntriesRemaining: state.legacyEntriesRemaining,
    fields: { ...state.fields },
    migratedAt: state.migratedAt,
    lastError: state.lastError,
  };
}

export function needsReauthentication(scope: string): boolean {
  return scopes.get(scope)?.fields.syncAuthToken === 'unreadable';
}

/** Test helper: forget hydrated state so a fresh initCredentialStore runs. */
export function resetCredentialStoreForTests(): void {
  scopes.clear();
  channel?.close();
  channel = null;
}
