// Prompt 1.7 independent review (F2) and Prompt 1.8 (MUSIC-SYNC-001): one logical Navidrome library across devices.
//
// Each installation configures Navidrome on its own, so before this registry the same library had a different
// logicalLibraryId on every device and synchronized manual covers could not apply elsewhere. The registry is a small
// synchronized `music_library` record per library in the account's private workspace. It stores only keyed hashes of
// the Navidrome username and server origins (never addresses or credentials).
//
// Two libraries are linked automatically only when the same Navidrome username is reachable at a shared origin
// (for example the same LAN or Tailscale address). Libraries that merely share metadata are never merged; a matching
// username without a shared address is offered to the person as a link suggestion. Linking is deterministic: the
// earliest registered library keeps its ID on every device and the others record `mergedInto`, while each device
// keeps its earlier IDs as aliases so existing covers, ratings and history stay attached.

import { db, getOrInitSettings, sha256Hex, updateSettings } from './db';
import { createRecord, updateRecord } from './repository';
import { resolveLogicalLibraryId, stableShortHash } from './musicLibraryIdentity';
import type { AppSettings, LifeRecord, NavidromeServerConfig } from './types';

export interface MusicLibraryRegistryPayload {
  schema: 1;
  logicalLibraryId: string;
  provider: 'navidrome';
  label: string;
  usernameKey: string;
  originKeys: string[];
  createdAtMs: number;
  mergedInto?: string | null;
  linkedBy?: 'automatic' | 'user';
  linkedAtMs?: number;
}

export type MusicLibraryRecord = LifeRecord<MusicLibraryRegistryPayload>;

export interface LibraryLinkSuggestion {
  serverId: string;
  serverName: string;
  localLogicalLibraryId: string;
  otherLogicalLibraryId: string;
  otherLabel: string;
}

export interface RegistryReconcileResult {
  adopted: Array<{ serverId: string; from: string; to: string }>;
  suggestions: LibraryLinkSuggestion[];
}

type RegistrySettings = Pick<AppSettings, 'signedInServerId' | 'signedInUserId' | 'musicConfig' | 'activeWorkspaceId'>;

const MAX_ORIGIN_KEYS = 16;

function sha256Text(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  return sha256Hex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}
let aliasCache = new Map<string, Set<string>>();
let aliasCacheReady = false;
let reconcileInFlight: Promise<RegistryReconcileResult> | null = null;

export function resolvePrivateWorkspaceId(settings: Pick<AppSettings, 'signedInUserId'>): string {
  const userId = settings.signedInUserId;
  if (!userId || userId === 'usr_owner') return 'ws_personal';
  return `ws_user_${userId.slice(4)}`;
}

function accountKey(settings: RegistrySettings): string {
  return `${settings.signedInServerId ?? 'local'}:${settings.signedInUserId ?? 'local'}`;
}

export function makeLibraryRecordId(settings: Pick<AppSettings, 'signedInUserId'>, logicalLibraryId: string): string {
  return `mlib_${settings.signedInUserId ?? 'local'}_${stableShortHash(logicalLibraryId)}${stableShortHash(`${logicalLibraryId}#`)}`;
}

/** Scheme, host and port only. Paths, credentials and query strings never contribute. */
export function normalizeLibraryOrigin(raw: string | undefined | null): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    return `${url.protocol}//${url.hostname.toLowerCase().replace(/\.$/, '')}:${port}`;
  } catch {
    return null;
  }
}

export async function computeLibraryFingerprint(
  server: Pick<NavidromeServerConfig, 'username' | 'localUrl' | 'remoteUrl' | 'endpoints'>,
  settings: RegistrySettings
): Promise<{ usernameKey: string; originKeys: string[] }> {
  const account = accountKey(settings);
  const usernameKey = await sha256Text(`planaday-music-user|${account}|${String(server.username ?? '').trim().toLowerCase()}`);
  const rawUrls = [
    server.localUrl,
    server.remoteUrl,
    ...(server.endpoints ?? []).map((ep) => ep.url),
  ];
  const origins = rawUrls.map((u) => normalizeLibraryOrigin(u)).filter((o): o is string => Boolean(o));
  const originKeys = await Promise.all([...new Set(origins)].map((o) => sha256Text(`planaday-music-origin|${account}|${o}`)));
  return { usernameKey, originKeys };
}

function isOwnRegistryRecord(rec: LifeRecord, settings: RegistrySettings): rec is MusicLibraryRecord {
  if (rec.type !== 'music_library' || rec.deletedAt) return false;
  if (rec.sharePermission === 'read' || rec.sharePermission === 'edit') return false;
  const userId = settings.signedInUserId ?? null;
  if (userId && rec.ownerUserId && rec.ownerUserId !== userId) return false;
  const p = rec.payload as Partial<MusicLibraryRegistryPayload> | undefined;
  return Boolean(p && typeof p.logicalLibraryId === 'string' && typeof p.usernameKey === 'string' && Array.isArray(p.originKeys));
}

async function loadRegistry(settings: RegistrySettings): Promise<MusicLibraryRecord[]> {
  const rows = await db.records.where('type').equals('music_library').toArray();
  return rows.filter((r): r is MusicLibraryRecord => isOwnRegistryRecord(r, settings));
}

/** Follows `mergedInto` links to the surviving library ID (cycle-safe). */
function canonicalOf(libraryId: string, byLib: Map<string, MusicLibraryRecord>): string {
  let current = libraryId;
  const seen = new Set<string>();
  while (!seen.has(current)) {
    seen.add(current);
    const next = byLib.get(current)?.payload.mergedInto;
    if (!next || next === current) return current;
    current = next;
  }
  return [...seen].sort()[0];
}

function rankKey(rec: MusicLibraryRecord): [number, string] {
  return [rec.payload.createdAtMs || 0, rec.payload.logicalLibraryId];
}

function earlier(a: MusicLibraryRecord, b: MusicLibraryRecord): MusicLibraryRecord {
  const [ta, ia] = rankKey(a);
  const [tb, ib] = rankKey(b);
  if (ta !== tb) return ta < tb ? a : b;
  return ia <= ib ? a : b;
}

function rebuildAliasCache(records: MusicLibraryRecord[], servers: NavidromeServerConfig[]): void {
  const byLib = new Map(records.map((r) => [r.payload.logicalLibraryId, r]));
  const groups = new Map<string, Set<string>>();
  const add = (canonical: string, id: string) => {
    let set = groups.get(canonical);
    if (!set) {
      set = new Set([canonical]);
      groups.set(canonical, set);
    }
    set.add(id);
  };
  for (const rec of records) add(canonicalOf(rec.payload.logicalLibraryId, byLib), rec.payload.logicalLibraryId);
  for (const server of servers) {
    const lib = resolveLogicalLibraryId(server);
    const canonical = canonicalOf(lib, byLib);
    add(canonical, lib);
    for (const legacy of server.legacyLogicalLibraryIds ?? []) add(canonical, legacy);
  }
  const next = new Map<string, Set<string>>();
  for (const set of groups.values()) for (const id of set) next.set(id, set);
  aliasCache = next;
  aliasCacheReady = true;
}

/** Every library ID that names the same library as `logicalLibraryId` (always includes itself). */
export function getLibraryAliasesSync(logicalLibraryId: string): string[] {
  const set = aliasCache.get(logicalLibraryId);
  return set ? [...set] : [logicalLibraryId];
}

export async function getLibraryAliases(logicalLibraryId: string, settingsInput?: RegistrySettings | null): Promise<string[]> {
  if (!aliasCacheReady) {
    const settings = settingsInput ?? (await getOrInitSettings());
    rebuildAliasCache(await loadRegistry(settings), settings.musicConfig?.servers ?? []);
  }
  return getLibraryAliasesSync(logicalLibraryId);
}

export function invalidateLibraryAliasCache(): void {
  aliasCacheReady = false;
}

/** Local Navidrome configuration that holds `logicalLibraryId` (directly or as an alias), if any. */
export function findServerForLibrary(logicalLibraryId: string, servers: NavidromeServerConfig[]): NavidromeServerConfig | null {
  const aliases = new Set(getLibraryAliasesSync(logicalLibraryId));
  for (const server of servers) {
    const lib = resolveLogicalLibraryId(server);
    if (aliases.has(lib) || (server.legacyLogicalLibraryIds ?? []).some((id) => aliases.has(id))) return server;
  }
  return null;
}

async function writeRegistryRecord(
  settings: RegistrySettings,
  existing: MusicLibraryRecord | undefined,
  payload: MusicLibraryRegistryPayload
): Promise<void> {
  if (existing) {
    await updateRecord<MusicLibraryRegistryPayload>(existing.id, (cur) => ({ ...cur, title: payload.label, payload }), { skipUndo: true, skipRevision: true });
    return;
  }
  await createRecord<MusicLibraryRegistryPayload>(
    'music_library',
    payload.label,
    payload,
    { id: makeLibraryRecordId(settings, payload.logicalLibraryId), workspaceId: resolvePrivateWorkspaceId(settings) },
    { skipUndo: true, skipRevision: true }
  );
}

async function adoptLibrary(
  settings: RegistrySettings,
  serverId: string,
  from: string,
  to: string,
  ownRecord: MusicLibraryRecord | undefined,
  linkedBy: 'automatic' | 'user'
): Promise<void> {
  if (ownRecord && ownRecord.payload.mergedInto !== to) {
    await writeRegistryRecord(settings, ownRecord, { ...ownRecord.payload, mergedInto: to, linkedBy, linkedAtMs: Date.now() });
  }
  const servers = settings.musicConfig?.servers ?? [];
  const nextServers = servers.map((s) => {
    if (s.id !== serverId) return s;
    const legacy = new Set([...(s.legacyLogicalLibraryIds ?? []), from]);
    legacy.delete(to);
    return { ...s, logicalLibraryId: to, legacyLogicalLibraryIds: [...legacy] };
  });
  if (settings.musicConfig) {
    await updateSettings({ musicConfig: { ...settings.musicConfig, servers: nextServers } });
    settings.musicConfig = { ...settings.musicConfig, servers: nextServers };
  }
}

/**
 * Registers this device's Navidrome libraries, follows links made on other devices and links libraries that share a
 * username and an origin. Safe to run repeatedly (after every sync pull and whenever a server is saved).
 */
export async function reconcileMusicLibraryRegistry(settingsInput?: RegistrySettings | null): Promise<RegistryReconcileResult> {
  if (reconcileInFlight) return reconcileInFlight;
  reconcileInFlight = (async () => {
    const settings = { ...(settingsInput ?? (await getOrInitSettings())) } as RegistrySettings;
    const result: RegistryReconcileResult = { adopted: [], suggestions: [] };
    const servers = settings.musicConfig?.servers ?? [];
    let records = await loadRegistry(settings);
    if (!servers.length) {
      rebuildAliasCache(records, servers);
      return result;
    }

    for (const server of [...servers]) {
      const lib = resolveLogicalLibraryId(server);
      const fp = await computeLibraryFingerprint(server, settings);
      let own = records.find((r) => r.payload.logicalLibraryId === lib);
      const mergedOriginKeys = [...new Set([...(own?.payload.originKeys ?? []), ...fp.originKeys])].slice(-MAX_ORIGIN_KEYS);
      const label = server.name?.trim() || 'Navidrome library';
      if (!own || own.payload.usernameKey !== fp.usernameKey || own.payload.label !== label ||
        mergedOriginKeys.length !== own.payload.originKeys.length) {
        await writeRegistryRecord(settings, own, {
          schema: 1,
          logicalLibraryId: lib,
          provider: 'navidrome',
          label,
          usernameKey: fp.usernameKey,
          originKeys: mergedOriginKeys,
          createdAtMs: own?.payload.createdAtMs ?? Date.now(),
          mergedInto: own?.payload.mergedInto ?? null,
          ...(own?.payload.linkedBy ? { linkedBy: own.payload.linkedBy, linkedAtMs: own.payload.linkedAtMs } : {}),
        });
        records = await loadRegistry(settings);
        own = records.find((r) => r.payload.logicalLibraryId === lib);
      }
      const byLib = new Map(records.map((r) => [r.payload.logicalLibraryId, r]));

      // 1. A link made on another device (or earlier here) already names the surviving library.
      const followed = canonicalOf(lib, byLib);
      if (followed !== lib) {
        await adoptLibrary(settings, server.id, lib, followed, own, own?.payload.linkedBy ?? 'automatic');
        result.adopted.push({ serverId: server.id, from: lib, to: followed });
        records = await loadRegistry(settings);
        continue;
      }

      // 2. Same Navidrome username reachable at a shared origin: the same library, linked automatically.
      const originSet = new Set(fp.originKeys);
      const survivors = records.filter((r) => !r.payload.mergedInto && r.payload.logicalLibraryId !== lib);
      const matches = survivors.filter((r) => r.payload.usernameKey === fp.usernameKey && r.payload.originKeys.some((k) => originSet.has(k)));
      if (matches.length && own) {
        const winner = [own, ...matches].reduce(earlier);
        if (winner.payload.logicalLibraryId !== lib) {
          await adoptLibrary(settings, server.id, lib, winner.payload.logicalLibraryId, own, 'automatic');
          result.adopted.push({ serverId: server.id, from: lib, to: winner.payload.logicalLibraryId });
          records = await loadRegistry(settings);
          continue;
        }
      }

      // 3. Same username, no shared origin: never merged automatically. Offer it to the person instead.
      const localLibs = new Set(servers.map((s) => resolveLogicalLibraryId(s)));
      for (const other of survivors) {
        if (other.payload.usernameKey !== fp.usernameKey || matches.includes(other) || localLibs.has(other.payload.logicalLibraryId)) continue;
        result.suggestions.push({
          serverId: server.id,
          serverName: label,
          localLogicalLibraryId: lib,
          otherLogicalLibraryId: other.payload.logicalLibraryId,
          otherLabel: other.payload.label,
        });
      }
    }
    rebuildAliasCache(records, settings.musicConfig?.servers ?? []);
    return result;
  })().finally(() => {
    reconcileInFlight = null;
  });
  return reconcileInFlight;
}

/** User-approved link between a local Navidrome configuration and a library registered on another device. */
export async function linkMusicLibraries(serverId: string, otherLogicalLibraryId: string): Promise<{ ok: boolean; canonical?: string; error?: string }> {
  const settings = { ...(await getOrInitSettings()) } as RegistrySettings;
  const server = (settings.musicConfig?.servers ?? []).find((s) => s.id === serverId);
  if (!server) return { ok: false, error: 'That Navidrome server is no longer configured on this device.' };
  const records = await loadRegistry(settings);
  const lib = resolveLogicalLibraryId(server);
  const own = records.find((r) => r.payload.logicalLibraryId === lib);
  const other = records.find((r) => r.payload.logicalLibraryId === otherLogicalLibraryId);
  if (!own || !other) return { ok: false, error: 'Sync this device first so both libraries are registered.' };
  const winner = earlier(own, other);
  const loser = winner === own ? other : own;
  if (winner === own) {
    await writeRegistryRecord(settings, other, { ...other.payload, mergedInto: lib, linkedBy: 'user', linkedAtMs: Date.now() });
  } else {
    await adoptLibrary(settings, serverId, lib, winner.payload.logicalLibraryId, own, 'user');
  }
  invalidateLibraryAliasCache();
  await reconcileMusicLibraryRegistry();
  void loser;
  return { ok: true, canonical: winner.payload.logicalLibraryId };
}

export function __resetLibraryRegistryForTests(): void {
  aliasCache = new Map();
  aliasCacheReady = false;
  reconcileInFlight = null;
}
