import Dexie, { type DBCore, type DBCoreTable, type Middleware } from 'dexie';
import type { AppSettings } from './types';

export const PROTECTED_SETTINGS_FIELDS = ['syncAuthToken', 'ntfyPushUrl'] as const;
export type ProtectedSettingsField = typeof PROTECTED_SETTINGS_FIELDS[number];
type Credentials = Partial<Record<ProtectedSettingsField, string>>;
type References = Partial<Record<ProtectedSettingsField, string>>;

/** Preserve the native vault namespace and these names for reading 5.0.12 and earlier. */
export const CREDENTIAL_VAULT_NAMES: Record<ProtectedSettingsField, string> = {
  syncAuthToken: 'sync_auth_token_v1',
  ntfyPushUrl: 'ntfy_push_url_v1',
};

export interface CredentialVaultOps {
  backend(): Promise<string>;
  read(scope: string, name: string): Promise<{ status: 'found' | 'missing' | 'unreadable'; value: string }>;
  write(scope: string, name: string, value: string): Promise<void>;
}

export interface VaultDatabase {
  name: string;
  settings: {
    get(key: string): Promise<AppSettings | undefined>;
    put(value: AppSettings): Promise<unknown>;
  };
  transaction<T>(mode: 'rw', table: unknown, scope: () => Promise<T>): Promise<T>;
}

export type CredentialFieldState = 'none' | 'protected' | 'plaintext-fallback' | 'unreadable';
export type CredentialStoreStatus = 'not-started' | 'protected' | 'reauthentication-required' | 'fallback' | 'unavailable';

export interface CredentialStorageSnapshot {
  status: CredentialStoreStatus;
  backend: string;
  legacyEntriesRemaining: number;
  fields: Record<ProtectedSettingsField, CredentialFieldState>;
  migratedAt: string | null;
  lastError: string | null;
  legacySignInMayBeExposed: boolean;
  legacyNotificationMayBeExposed: boolean;
}

interface ScopeState extends CredentialStorageSnapshot {
  values: Credentials;
  refs: References;
  database: VaultDatabase;
  vault: CredentialVaultOps;
  queue: Promise<unknown>;
  hydration: Promise<void>;
  hydrating: boolean;
}

const scopes = new Map<string, ScopeState>();
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;

export function subscribeCredentialStorage(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify() {
  for (const listener of listeners) listener();
}

export function randomCredentialId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function credentialVaultEntryName(field: ProtectedSettingsField, ref?: string): string {
  return ref?.startsWith('v2_') ? CREDENTIAL_VAULT_NAMES[field] + '_' + ref : CREDENTIAL_VAULT_NAMES[field];
}

function initialSnapshot(): CredentialStorageSnapshot {
  return {
    status: 'not-started', backend: 'unknown', legacyEntriesRemaining: 0,
    fields: { syncAuthToken: 'none', ntfyPushUrl: 'none' }, migratedAt: null, lastError: null,
    legacySignInMayBeExposed: false, legacyNotificationMayBeExposed: false,
  };
}

function updateStatus(state: ScopeState) {
  const fields = Object.values(state.fields);
  state.status = fields.includes('unreadable') ? 'reauthentication-required'
    : fields.includes('plaintext-fallback') ? 'fallback'
    : state.backend === 'unknown' ? 'unavailable' : 'protected';
}

function stripCredentials(row: AppSettings): AppSettings {
  const { syncAuthToken: _token, ntfyPushUrl: _push, aiApiKey: _ai, ...metadata } = row;
  if (metadata.entitlement?.purchaseToken) {
    const { purchaseToken: _purchase, ...entitlement } = metadata.entitlement;
    metadata.entitlement = entitlement;
  }
  return metadata as AppSettings;
}

function isSettingsRow(value: unknown): value is AppSettings {
  return Boolean(value && typeof value === 'object' && (value as AppSettings).id === 'app-settings');
}

function project(state: ScopeState | undefined, row: AppSettings): AppSettings {
  if (state?.hydrating) return row;
  const result = stripCredentials(row);
  if (!state) return result;
  for (const field of PROTECTED_SETTINGS_FIELDS) {
    const ref = row.credentialRefs?.[field];
    if (ref !== state.refs[field]) {
      void Dexie.ignoreTransaction(() => refreshScope(state, row));
      continue;
    }
    const value = state.values[field];
    if (value !== undefined) result[field] = value;
  }
  return result;
}

function sanitizeWrite(state: ScopeState | undefined, row: AppSettings): AppSettings {
  const clean = stripCredentials(row);
  for (const field of PROTECTED_SETTINGS_FIELDS) {
    // A failed legacy migration can keep using the old value in this session. Subsequent writes
    // cannot create another plaintext copy. Leave a recovery marker if the vault is still unavailable.
    if (!clean.credentialRefs?.[field] && state?.fields[field] === 'plaintext-fallback' && row[field]) {
      clean.credentialRefs = { ...clean.credentialRefs, [field]: 'recover' };
    }
  }
  return clean;
}

/** Final write boundary. It applies before initialization and to direct mutations, bulk writes and updates. */
export function createCredentialMiddleware(scopeName: string): Middleware<DBCore> {
  return {
    stack: 'dbcore',
    name: 'planaday-credentials',
    create(down) {
      return {
        ...down,
        table(name: string): DBCoreTable {
          const table = down.table(name);
          if (name !== 'settings') return table;
          const read = (value: unknown) => isSettingsRow(value) ? project(scopes.get(scopeName), value) : value;
          return {
            ...table,
            mutate(request) {
              if (request.type !== 'put' && request.type !== 'add') return table.mutate(request);
              // Dexie can forward partial updates to a lower middleware. Never forward secret changes there either.
              const safe = { ...request, values: request.values.map(value =>
                isSettingsRow(value) ? sanitizeWrite(scopes.get(scopeName), value) : value) };
              if ('changeSpec' in safe && safe.changeSpec) {
                safe.changeSpec = Object.fromEntries(Object.entries(safe.changeSpec).filter(([name]) =>
                  !['syncAuthToken', 'ntfyPushUrl', 'aiApiKey'].includes(name.split('.')[0]) &&
                  name !== 'entitlement.purchaseToken'));
              }
              return table.mutate(safe);
            },
            get: request => table.get(request).then(read),
            getMany: request => table.getMany(request).then(values => values.map(read)),
            query: request => table.query(request).then(result =>
              request.values ? { ...result, result: result.result.map(read) } : result),
          };
        },
      };
    },
  };
}

async function protectedRead(state: ScopeState, field: ProtectedSettingsField, ref?: string) {
  if (ref === 'none') return { value: '', kind: 'none' as const };
  if (ref === 'recover') return { value: undefined, kind: 'unreadable' as const };
  const entry = await state.vault.read(state.database.name, credentialVaultEntryName(field, ref))
    .catch(() => ({ status: 'unreadable' as const, value: '' }));
  if (entry.status === 'found') return { value: entry.value, kind: 'protected' as const };
  return !ref ? { value: '', kind: 'none' as const }
    : { value: undefined, kind: 'unreadable' as const };
}

async function refreshScope(state: ScopeState, row: AppSettings) {
  const incoming = row.credentialRefs ?? {};
  const prior = state.refs;
  const changes = await Promise.all(PROTECTED_SETTINGS_FIELDS
    .filter(field => incoming[field] !== prior[field])
    .map(async field => ({ field, ...(await protectedRead(state, field, incoming[field])) })));
  if (!changes.length || prior !== state.refs) return;
  state.refs = { ...incoming };
  for (const { field, kind, value } of changes) {
    state.fields[field] = kind;
    state.values[field] = value;
  }
  state.legacySignInMayBeExposed = row.legacySignInMayBeExposed ?? state.legacySignInMayBeExposed;
  state.legacyNotificationMayBeExposed = row.legacyNotificationMayBeExposed ?? state.legacyNotificationMayBeExposed;
  updateStatus(state);
  notify();
}

async function validateVaultWrite(state: ScopeState, name: string, value: string) {
  await state.vault.write(state.database.name, name, value);
  const check = await state.vault.read(state.database.name, name);
  if (value ? check.status !== 'found' || check.value !== value : check.status !== 'missing') {
    throw new Error('Credential storage could not read back the saved value.');
  }
}

async function commitCredentials(
  state: ScopeState, values: Credentials, nextRow: (current: AppSettings | undefined) => AppSettings | null,
): Promise<AppSettings | null> {
  const { database } = state;
  const staged: References = {};
  let retired: References = {};
  let row: AppSettings | null;
  try {
    for (const field of PROTECTED_SETTINGS_FIELDS) {
      const value = values[field];
      if (value === undefined) continue;
      const ref = value ? 'v2_' + randomCredentialId() : 'none';
      staged[field] = ref;
      if (value) await validateVaultWrite(state, credentialVaultEntryName(field, ref), value);
    }
    row = await database.transaction('rw', database.settings, async () => {
      const current = await database.settings.get('app-settings');
      const next = nextRow(current);
      if (!next) return null;
      retired = { ...current?.credentialRefs };
      const metadata = {
        ...stripCredentials(next),
        credentialRefs: { ...current?.credentialRefs, ...staged },
      };
      await database.settings.put(metadata);
      return metadata;
    });
  } catch {
    state.lastError = 'Could not safely save the credential. Your existing sign-in and planner data were kept.';
    notify();
    row = null;
  }
  if (!row) {
    for (const field of PROTECTED_SETTINGS_FIELDS) {
      const ref = staged[field];
      if (ref?.startsWith('v2_')) await state.vault.write(database.name, credentialVaultEntryName(field, ref), '').catch(() => undefined);
    }
    return null;
  }
  state.refs = { ...state.refs, ...staged };
  for (const field of PROTECTED_SETTINGS_FIELDS) {
    if (values[field] === undefined) continue;
    state.values[field] = values[field];
    state.fields[field] = values[field] ? 'protected' : 'none';
  }
  state.lastError = null;
  state.legacySignInMayBeExposed = Boolean(row.legacySignInMayBeExposed);
  state.legacyNotificationMayBeExposed = Boolean(row.legacyNotificationMayBeExposed);
  updateStatus(state);
  await refreshScope(state, row);
  channel?.postMessage({ scope: database.name });
  notify();
  for (const field of PROTECTED_SETTINGS_FIELDS) {
    if (staged[field] && retired[field] !== 'none' && retired[field] !== 'recover') {
      const previous = credentialVaultEntryName(field, retired[field]);
      await state.vault.write(database.name, previous, '').catch(() => undefined);
    }
  }
  return project(state, row);
}

function watchOtherWindows() {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  channel = new BroadcastChannel('planaday-credentials-v2');
  channel.onmessage = event => {
    const state = scopes.get(event.data?.scope);
    if (state) void state.database.settings.get('app-settings').catch(() => undefined);
  };
}

async function hydrate(state: ScopeState, customVault: boolean) {
  const { database, vault } = state;
  try {
    const row = await database.settings.get('app-settings');
    state.refs = { ...row?.credentialRefs };
    state.backend = await vault.backend().catch(() => 'unknown');
    const migration: Credentials = {};
    for (const field of PROTECTED_SETTINGS_FIELDS) {
      const ref = state.refs[field];
      const raw = row?.[field];
      if (raw) {
        migration[field] = raw;
        state.values[field] = raw;
        state.fields[field] = 'plaintext-fallback';
      } else if (raw !== '' || ref) {
        const entry = await protectedRead(state, field, ref);
        state.fields[field] = entry.kind;
        state.values[field] = entry.value;
      }
    }
    state.legacySignInMayBeExposed = Boolean(row?.legacySignInMayBeExposed || migration.syncAuthToken ||
      (state.refs.syncAuthToken && !/^(v2_|none)/.test(state.refs.syncAuthToken)) ||
      (state.values.syncAuthToken && !state.refs.syncAuthToken));
    state.legacyNotificationMayBeExposed = Boolean(row?.legacyNotificationMayBeExposed || migration.ntfyPushUrl ||
      (state.refs.ntfyPushUrl && !/^(v2_|none)/.test(state.refs.ntfyPushUrl)) ||
      (state.values.ntfyPushUrl && !state.refs.ntfyPushUrl));
    const changedRisk = row && (state.legacySignInMayBeExposed !== Boolean(row.legacySignInMayBeExposed) ||
      state.legacyNotificationMayBeExposed !== Boolean(row.legacyNotificationMayBeExposed));
    if (row && (Object.keys(migration).length || changedRisk || row.aiApiKey)) {
      let aiSaved = !row.aiApiKey;
      if (row.aiApiKey) {
        try {
          const name = 'planaday_ai_api_key_v1';
          const existing = await vault.read(database.name, name);
          if (existing.status === 'missing') await validateVaultWrite(state, name, row.aiApiKey.trim());
          aiSaved = existing.status !== 'unreadable';
        } catch { /* Preserve the prior row until the legacy AI credential can be verified. */ }
      }
      if (aiSaved) {
        const saved = await commitCredentials(state, migration, current => {
          if (!current || PROTECTED_SETTINGS_FIELDS.some(field => migration[field] && migration[field] !== current[field])) return null;
          return { ...current, legacySignInMayBeExposed: state.legacySignInMayBeExposed,
            legacyNotificationMayBeExposed: state.legacyNotificationMayBeExposed };
        });
        if (saved && Object.keys(migration).length) state.migratedAt = new Date().toISOString();
      }
    }
    if (!customVault && state.backend !== 'webcrypto-indexeddb' && state.backend !== 'unknown') {
      const { migrateLegacyVaultEntries } = await import('./secureVault');
      state.legacyEntriesRemaining = (await migrateLegacyVaultEntries().catch(() => ({ remaining: -1 }))).remaining;
    }
  } catch {
    state.lastError = 'Credential storage is unavailable. Your planner data is intact.';
  } finally {
    state.hydrating = false;
    updateStatus(state);
    notify();
  }
}

async function stateFor(database: VaultDatabase, customVault?: CredentialVaultOps): Promise<ScopeState> {
  const existing = scopes.get(database.name);
  if (existing) {
    await existing.hydration;
    return existing;
  }
  const store = await import('./secureVault');
  const raced = scopes.get(database.name);
  if (raced) {
    await raced.hydration;
    return raced;
  }
  const vault = customVault ?? { backend: store.getVaultBackend, read: store.readVaultEntry, write: store.writeVaultEntry };
  const state: ScopeState = {
    ...initialSnapshot(), values: {}, refs: {}, database, vault, queue: Promise.resolve(),
    hydration: Promise.resolve(), hydrating: true,
  };
  scopes.set(database.name, state);
  watchOtherWindows();
  state.hydration = hydrate(state, Boolean(customVault));
  await state.hydration;
  return state;
}

export async function initCredentialStore(database: VaultDatabase, options: { vault?: CredentialVaultOps } = {}): Promise<CredentialStorageSnapshot> {
  await stateFor(database, options.vault);
  return getCredentialStorageSnapshot(database.name);
}

export async function saveCredentialSettings(
  database: VaultDatabase, values: Credentials,
  nextRow: (current: AppSettings | undefined) => AppSettings | null,
): Promise<AppSettings> {
  const state = await stateFor(database);
  const saved = state.queue.then(() => commitCredentials(state, values, nextRow));
  state.queue = saved.catch(() => undefined);
  const result = await saved;
  if (!result) throw new Error(state.lastError ?? 'The sign-in changed on another window. Reload Planaday and try again.');
  return result;
}

export async function protectedCredentialVault(database: VaultDatabase): Promise<CredentialVaultOps> {
  return (await stateFor(database)).vault;
}

export async function flushCredentialWrites(scope?: string): Promise<void> {
  const targets = scope ? [scopes.get(scope)] : [...scopes.values()];
  await Promise.all(targets.map(state => state?.queue));
}

export function getCredentialStorageSnapshot(scope: string): CredentialStorageSnapshot {
  const state = scopes.get(scope);
  if (!state) return initialSnapshot();
  const { status, backend, legacyEntriesRemaining, fields, migratedAt, lastError, legacySignInMayBeExposed,
    legacyNotificationMayBeExposed } = state;
  return { status, backend, legacyEntriesRemaining, fields: { ...fields }, migratedAt, lastError,
    legacySignInMayBeExposed, legacyNotificationMayBeExposed };
}

export function needsReauthentication(scope: string): boolean {
  return scopes.get(scope)?.fields.syncAuthToken === 'unreadable';
}

export function resetCredentialStoreForTests(): void {
  scopes.clear();
  channel?.close();
  channel = undefined;
}
