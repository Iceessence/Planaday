export type ArtistCreditRole = 'lead' | 'co_primary' | 'featured' | 'unknown';
export type ArtistRoleView = 'combined' | 'primary' | 'featured' | 'unknown';
export type ArtistAttributionMode = 'all' | 'main' | 'separate' | 'legacy';
/**
 * Full Credit gives every credited performer one whole credit. Equal Split and Role-Weighted Credit distribute one
 * event's credit across its performers. Role-Weighted Credit (Prompt 1.10B) weights each primary performer 2 and each
 * featured performer 1; unresolved performers carry a neutral weight of 1.
 */
export type ArtistCreditAllocation = 'full' | 'equal' | 'role_weighted';
export interface ArtistCreditPolicy {
  mode: ArtistAttributionMode;
  allocation: ArtistCreditAllocation;
}
/** Relative weights per role. Kept as data so other ratios can be offered later without changing the engine. */
export interface ArtistRoleWeights { primary: number; featured: number; unknown: number }
export const ROLE_WEIGHTED_2_1: Readonly<ArtistRoleWeights> = Object.freeze({ primary: 2, featured: 1, unknown: 1 });
/**
 * Stored form of the 2:1 preset. Clients before 5.0.21 accept only `full` and `equal`, so the preset is stored as
 * Equal Split plus this marker: older clients read it as Equal Split with the same mode instead of discarding it.
 */
export const ROLE_WEIGHTED_MARKER = 'role_2_1';
export function isSplitAllocation(allocation: ArtistCreditAllocation): boolean {
  return allocation === 'equal' || allocation === 'role_weighted';
}
export interface ArtistCredit {
  name: string;
  providerId?: string;
  role: ArtistCreditRole;
  joinPhrase?: string;
}
export interface ArtistCreditSource {
  artist: string;
  artistId?: string;
  artistCredits?: ArtistCredit[];
  artistCreditDisplay?: string;
}
export interface ResolvedArtistCredit {
  credits: ArtistCredit[];
  provenance: 'provider' | 'catalog' | 'text' | 'correction' | 'unresolved';
  unresolved: boolean;
}
export interface ArtistShare {
  key: string;
  artistKey: string;
  label: string;
  entityId?: string;
  role?: Exclude<ArtistRoleView, 'combined'>;
  weight: number;
}

export const LEGACY_ARTIST_POLICY: ArtistCreditPolicy = { mode: 'legacy', allocation: 'full' };
export const ARTIST_CREDIT_VERSION = 1;
const roles = new Set<ArtistCreditRole>(['lead', 'co_primary', 'featured', 'unknown']);
const feature = /\s+(?:\(\s*)?\b(?:feat\.?|ft\.?|featuring)\s+/iu;
const joins = /\s+(?:[&+x×/]|and)\s+|\s*[•·,;]\s*/giu;
const missingArtist = /^(?:unknown(?: artist)?|various artists?)$/iu;

export function artistNameKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function boundedText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.trim().length <= max ? value.trim() || undefined : undefined;
}

export function readArtistCreditPolicy(value: unknown): ArtistCreditPolicy | undefined {
  const { mode, allocation, weighting } = object(value);
  if (mode !== 'all' && mode !== 'main' && mode !== 'separate' && mode !== 'legacy') return;
  if (allocation === 'role_weighted') return { mode, allocation };
  if (allocation !== 'full' && allocation !== 'equal') return;
  // An unknown future weighting stays a split: Equal Split is the safe, normalized fallback.
  return { mode, allocation: allocation === 'equal' && weighting === ROLE_WEIGHTED_MARKER ? 'role_weighted' : allocation };
}

/** The synchronized form of a policy, readable by clients that predate Role-Weighted Credit. */
export function encodeArtistCreditPolicy(policy: ArtistCreditPolicy): Record<string, string> {
  return policy.allocation === 'role_weighted'
    ? { mode: policy.mode, allocation: 'equal', weighting: ROLE_WEIGHTED_MARKER }
    : { mode: policy.mode, allocation: policy.allocation };
}

export function readArtistCredits(value: unknown): ArtistCredit[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 64) return;
  const credits: ArtistCredit[] = [];
  for (const entry of value) {
    const raw = object(entry);
    const name = boundedText(raw.name, 300);
    const providerId = boundedText(raw.providerId, 300);
    const joinPhrase = boundedText(raw.joinPhrase, 80);
    if (!name || !roles.has(raw.role as ArtistCreditRole) || (raw.providerId !== undefined && !providerId) ||
        (raw.joinPhrase !== undefined && !joinPhrase)) return;
    credits.push({ name, providerId, role: raw.role as ArtistCreditRole, joinPhrase });
  }
  return credits;
}

function providerRole(value: unknown): ArtistCreditRole {
  switch (typeof value === 'string' ? artistNameKey(value).replace(/[ -]/g, '_') : '') {
    case 'lead': case 'primary': case 'main': return 'lead';
    case 'artist': case 'co_primary': return 'co_primary';
    case 'featured': case 'featured_artist': case 'guest': return 'featured';
    default: return 'unknown';
  }
}

type ArtistCreditChange = { profileScope: string; changedAt: number; changeId: string };
export type ArtistCreditRecordPayload = ArtistCreditChange & (
  { kind: 'preference'; policy: ArtistCreditPolicy } |
  { kind: 'correction'; libraryId: string; trackId: string; credits: ArtistCredit[] | null; previousCredits: ArtistCredit[] | null }
);

export function readArtistCreditRecord(value: unknown): ArtistCreditRecordPayload | undefined {
  const raw = object(value);
  const profileScope = boundedText(raw.profileScope, 300);
  const changeId = boundedText(raw.changeId, 160);
  if (!profileScope || !changeId || typeof raw.changedAt !== 'number' || !Number.isSafeInteger(raw.changedAt) || raw.changedAt < 0) return;
  const change = { profileScope, changeId, changedAt: raw.changedAt };
  if (raw.kind === 'preference') {
    const policy = readArtistCreditPolicy(raw.policy);
    return policy && { ...change, kind: raw.kind, policy };
  }
  if (raw.kind !== 'correction') return;
  const libraryId = boundedText(raw.libraryId, 300);
  const trackId = boundedText(raw.trackId, 300);
  const credits = raw.credits === null ? null : readArtistCredits(raw.credits);
  const previousCredits = raw.previousCredits === null ? null : readArtistCredits(raw.previousCredits);
  if (!libraryId || !trackId || credits === undefined || previousCredits === undefined) return;
  return { ...change, kind: raw.kind, libraryId, trackId, credits, previousCredits };
}

export function compareArtistCreditChanges(a: ArtistCreditChange, b: ArtistCreditChange): number {
  return a.changedAt - b.changedAt || (a.changeId < b.changeId ? -1 : a.changeId > b.changeId ? 1 : 0);
}

/** OpenSubsonic track artists are distinct from album artists and other contributors. */
export function readProviderArtistCredits(raw: Record<string, unknown>): ArtistCredit[] | undefined {
  const result: ArtistCredit[] = [];
  const refs = Array.isArray(raw.artists) ? raw.artists : [];
  for (const ref of refs.slice(0, 64)) {
    const artist = object(ref);
    const name = boundedText(artist.name, 300);
    if (!name) continue;
    result.push({
      name,
      providerId: boundedText(artist.id, 300),
      role: providerRole(artist.role),
      joinPhrase: boundedText(artist.joinPhrase, 80),
    });
  }
  if (Array.isArray(raw.contributors)) {
    for (const entry of raw.contributors.slice(0, 64)) {
      const contributor = object(entry);
      const role = providerRole(contributor.role);
      if (role === 'unknown') continue;
      const artist = object(contributor.artist);
      const name = boundedText(artist.name, 300);
      if (!name) continue;
      const providerId = boundedText(artist.id, 300);
      const index = result.findIndex((credit) => providerId ? credit.providerId === providerId : artistNameKey(credit.name) === artistNameKey(name));
      if (index >= 0 && result[index].role === 'unknown') result[index] = { ...result[index], role };
      else if (index < 0 && result.length < 64) result.push({ name, providerId, role });
    }
  }
  return result.length ? result : undefined;
}

export type KnownArtistNames = ReadonlyMap<string, ReadonlySet<string>>;
const noKnownArtists: KnownArtistNames = new Map();

export function addKnownArtist(names: Map<string, Set<string>>, name: string, id: string): void {
  const key = artistNameKey(name);
  if (!key || missingArtist.test(key)) return;
  const ids = names.get(key);
  if (ids) { if (id) ids.add(id); }
  else names.set(key, new Set(id ? [id] : []));
}

function uniqueProviderId(name: string, names: KnownArtistNames): string | undefined {
  const ids = names.get(artistNameKey(name));
  return ids?.size === 1 ? ids.values().next().value : undefined;
}

/** Accept a partition only if every piece matches a known name and the partition is unique. */
function knownParts(text: string, names: KnownArtistNames): Array<{ name: string; joinPhrase?: string }> | undefined {
  if (names.has(artistNameKey(text))) return [{ name: text }];
  const separators = [...text.matchAll(joins)];
  if (!separators.length || separators.length > 20) return;
  const matches = new Map<number, Array<Array<{ name: string; joinPhrase?: string }>>>();
  for (let start = separators.length; start >= 0; start--) {
    const offset = start ? separators[start - 1].index! + separators[start - 1][0].length : 0;
    const options: Array<Array<{ name: string; joinPhrase?: string }>> = [];
    for (let end = start; end <= separators.length && options.length < 2; end++) {
      const name = text.slice(offset, separators[end]?.index ?? text.length).trim();
      if (!names.has(artistNameKey(name))) continue;
      const tail = end === separators.length ? [[]] : matches.get(end + 1) ?? [];
      for (const parts of tail) options.push([{ name, joinPhrase: separators[end]?.[0].trim() }, ...parts]);
    }
    matches.set(start, options);
  }
  const options = matches.get(0);
  return options?.length === 1 ? options[0] : undefined;
}

function resolveText(source: ArtistCreditSource, names: KnownArtistNames): ResolvedArtistCredit {
  const raw = (source.artistCreditDisplay || source.artist).trim();
  const credit = (name: string, role: ArtistCreditRole, joinPhrase?: string): ArtistCredit => ({
    name, role, joinPhrase, providerId: uniqueProviderId(name, names),
  });
  if (raw && !missingArtist.test(raw)) {
    if (names.has(artistNameKey(raw))) {
      return { credits: [{ ...credit(raw, 'lead'), providerId: source.artistId || uniqueProviderId(raw, names) }], provenance: 'catalog', unresolved: false };
    }
    const marker = feature.exec(raw);
    if (marker) {
      const first = raw.slice(0, marker.index).trim().replace(/\($/u, '').trim();
      const last = raw.slice(marker.index + marker[0].length).trim().replace(/\)$/u, '').trim();
      const parts = (value: string) => knownParts(value, names) ?? (value && !missingArtist.test(value) && ![...value.matchAll(joins)].length ? [{ name: value }] : undefined);
      const primary = parts(first);
      const guests = last.split(feature).map(parts);
      if (primary && guests.every((g) => g !== undefined)) {
        return {
          credits: [
            ...primary.map((part, index) => credit(part.name, primary.length === 1 ? 'lead' : 'co_primary', index === primary.length - 1 ? marker[0].trim() : part.joinPhrase)),
            ...guests.flatMap((group) => group!.map((part) => credit(part.name, 'featured', part.joinPhrase))),
          ],
          provenance: 'text', unresolved: false,
        };
      }
    } else {
      const parts = knownParts(raw, names);
      if (parts?.length) return { credits: parts.map((p) => credit(p.name, 'co_primary', p.joinPhrase)), provenance: 'catalog', unresolved: false };
      if (![...raw.matchAll(joins)].length) {
        return { credits: [{ ...credit(raw, 'lead'), providerId: source.artistId }], provenance: 'text', unresolved: false };
      }
    }
  }
  return { credits: [{ name: raw || 'Unknown Artist', role: 'unknown' }], provenance: 'unresolved', unresolved: true };
}

export function resolveArtistCredit(
  source: ArtistCreditSource,
  known: KnownArtistNames = noKnownArtists,
  correction?: ArtistCredit[],
): ResolvedArtistCredit {
  if (correction) return { credits: correction, provenance: 'correction', unresolved: correction.some((c) => c.role === 'unknown') };
  if (!source.artistCredits?.length) return resolveText(source, known);
  const names = new Map<string, Set<string>>();
  for (const c of source.artistCredits) addKnownArtist(names, c.name, c.providerId || '');
  const text = resolveText(source, names);
  const byName = new Map(text.unresolved ? [] : text.credits.map((c) => [artistNameKey(c.name), c]));
  const providerHasLead = source.artistCredits.some((c) => c.role === 'lead');
  const credits = source.artistCredits.map((c) => {
    if (c.role !== 'unknown') return c;
    const key = artistNameKey(c.name);
    const inferred = (names.get(key)?.size ?? 0) <= 1 ? byName.get(key) : undefined;
    const role = inferred?.role ?? (source.artistCredits!.length === 1 ? 'lead' : 'unknown');
    return { ...c, joinPhrase: c.joinPhrase ?? inferred?.joinPhrase, role: providerHasLead && role === 'lead' ? 'co_primary' as const : role };
  });
  return { credits, provenance: 'provider', unresolved: credits.some((c) => c.role === 'unknown') };
}

const rolePriority: Record<ArtistCreditRole, number> = { lead: 4, co_primary: 3, featured: 2, unknown: 1 };

export function allocateArtistCredit(
  scope: string,
  source: ArtistCreditSource,
  resolved: ResolvedArtistCredit,
  policy: ArtistCreditPolicy,
  roleView: ArtistRoleView = 'combined',
): ArtistShare[] {
  const names = new Map<string, Set<string>>();
  for (const c of resolved.credits) if (c.providerId) addKnownArtist(names, c.name, c.providerId);
  const distinct = new Map<string, ArtistCredit>();
  for (const c of resolved.credits) {
    const providerId = c.providerId ?? uniqueProviderId(c.name, names);
    // A name-only entry with multiple provider candidates carries no additional identity.
    if (!providerId && (names.get(artistNameKey(c.name))?.size ?? 0) > 1) continue;
    const key = JSON.stringify([scope, providerId ? 'provider' : resolved.provenance === 'unresolved' ? 'unresolved' : 'name', providerId ?? artistNameKey(c.name)]);
    const prior = distinct.get(key);
    if (!prior || rolePriority[c.role] > rolePriority[prior.role]) distinct.set(key, { ...c, providerId });
  }
  const list = [...distinct];
  if (policy.mode === 'legacy') {
    const label = source.artist || 'Unknown Artist';
    const key = JSON.stringify([scope, 'legacy', artistNameKey(label)]);
    const entityId = list.length === 1 && artistNameKey(list[0][1].name) === artistNameKey(label) ? list[0][1].providerId : undefined;
    return [{ key, artistKey: key, label, entityId, weight: 1 }];
  }
  const main = list.find(([, c]) => c.role === 'lead') ?? list.find(([, c]) => c.role === 'co_primary');
  const unknown = list.find(([, c]) => c.role === 'unknown');
  if (policy.mode === 'main' && !main && list.length > 1) {
    const label = source.artist || source.artistCreditDisplay || 'Unknown Artist';
    const key = JSON.stringify([scope, 'unresolved', artistNameKey(label)]);
    return [{ key, artistKey: key, label, role: 'unknown', weight: 1 }];
  }
  const eligible = policy.mode === 'main' ? [main ?? (list.length === 1 ? unknown : undefined)].filter((entry) => entry !== undefined) : list;
  const weights = shareWeights(eligible.map(([, c]) => c.role), policy.allocation);
  // The denominator always covers every eligible performer, so a role view never re-normalizes its subset.
  return eligible.flatMap(([artistKey, c], index) => {
    const role = c.role === 'lead' || c.role === 'co_primary' ? 'primary' : c.role;
    if (policy.mode === 'separate' && roleView !== 'combined' && roleView !== role) return [];
    return [{ key: artistKey, artistKey, label: c.name, entityId: c.providerId, role, weight: weights[index] }];
  });
}

/**
 * Per-performer credit for one event. Full Credit returns 1 each. Split allocations return non-negative fractions
 * that sum to 1 for any non-empty list; values are never rounded here.
 */
export function shareWeights(
  roles: readonly ArtistCreditRole[],
  allocation: ArtistCreditAllocation,
  ratio: Readonly<ArtistRoleWeights> = ROLE_WEIGHTED_2_1,
): number[] {
  if (allocation === 'full' || !roles.length) return roles.map(() => 1);
  if (allocation === 'equal') return roles.map(() => 1 / roles.length);
  const raw = roles.map((role) => role === 'lead' || role === 'co_primary' ? ratio.primary : role === 'featured' ? ratio.featured : ratio.unknown);
  const usable = raw.map((w) => Number.isFinite(w) && w > 0 ? w : 0);
  const total = usable.reduce((sum, w) => sum + w, 0);
  // A ratio with no usable weight cannot divide credit; fall back to an equal split rather than NaN.
  return total > 0 ? usable.map((w) => w / total) : roles.map(() => 1 / roles.length);
}
