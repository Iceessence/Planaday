import type { CSSProperties } from 'react';
import { createRecord, updateRecord } from './repository';
import type { AppSettings, LifeRecord, MiniPlayerLayoutId, MusicConfig } from './types';

export const playerElements = {
  artwork: 'Artwork', title: 'Song title', artist: 'Artist', album: 'Album and year', quality: 'Audio quality badge',
  favorite: 'Favorite', playlist: 'Add to Playlist', rating: 'Rating', download: 'Download', editArt: 'Edit artwork',
  statistics: 'Song stats', visualizer: 'Visualizer', waveform: 'Waveform', progress: 'Timeline', elapsed: 'Elapsed time',
  remaining: 'Remaining time', duration: 'Total duration', shuffle: 'Shuffle', previous: 'Previous track', play: 'Play or pause',
  next: 'Next track', repeat: 'Repeat', volume: 'Volume', equalizer: 'Equalizer', audio: 'Audio quality settings',
  performance: 'Playback performance', queue: 'Queue', lyrics: 'Lyrics', details: 'Details & Stats', connection: 'Connection',
  buffer: 'Buffer and preload', diagnostics: 'Playback diagnostics',
} as const;

export type PlayerElement = keyof typeof playerElements;
export const playerSurfaces = { mini: 'Mini Player', phone: 'Expanded Now Playing', desktop: 'Desktop Player', tablet: 'Tablet Player', landscape: 'Landscape Player' } as const;
export type PlayerSurface = keyof typeof playerSurfaces;
/** `overflow` places a visible action in the mini player's More menu instead of its row of buttons. */
export type PlayerComponent = { id: PlayerElement; visible: boolean; size: number; overflow?: boolean };
export interface PlayerLayout {
  components: PlayerComponent[];
  artwork: number;
  buttons: number;
  spacing: number;
  padding: number;
  rounding: number;
  align: 'start' | 'center' | 'end';
  vertical: 'start' | 'center' | 'end';
  background: 'theme' | 'dim' | 'artwork';
  captions: boolean;
  scrolling: boolean;
  autoFit: boolean;
  quickRows: number;
  /** Written by 5.0.26 and later. Earlier mini player layouts could not offer Download. */
  revision?: number;
}
type PresetName = 'compact' | 'balanced' | 'artwork' | 'advanced';
export interface PlayerLayoutPreferences {
  local?: Record<string, PlayerLayout>;
  presets?: Array<{ id: string; name: string; layout: PlayerLayout }>;
  sync?: boolean;
}

const expanded: PlayerElement[] = ['artwork', 'title', 'artist', 'album', 'quality', 'favorite', 'playlist', 'rating', 'download', 'visualizer',
  'progress', 'elapsed', 'remaining', 'shuffle', 'previous', 'play', 'next', 'repeat', 'volume', 'queue', 'lyrics', 'details'];
/** Prompt 1.10E completion: the layout format revision that added Download to the mini player. */
export const playerLayoutRevision = 2;
export const miniElements: PlayerElement[] = ['artwork', 'title', 'artist', 'playlist', 'previous', 'play', 'next', 'progress', 'favorite', 'rating', 'download', 'shuffle', 'repeat', 'queue'];
/** Mini player actions that start in its More menu, so the default row stays one line on a phone. */
const miniOverflowDefaults: PlayerElement[] = ['rating', 'download', 'shuffle', 'repeat', 'queue'];
export const playerButtonElements: PlayerElement[] = ['favorite', 'playlist', 'rating', 'download', 'editArt', 'statistics', 'shuffle', 'previous', 'play', 'next', 'repeat',
  'equalizer', 'audio', 'performance', 'queue', 'lyrics', 'details', 'diagnostics'];

export function defaultPlayerLayout(surface: PlayerSurface, preset: PresetName = 'balanced'): PlayerLayout {
  const visible = surface === 'mini' ? miniElements : [...expanded, ...(preset === 'advanced' ? ['connection', 'buffer', 'diagnostics'] as const : [])];
  return {
    components: [...visible, ...(Object.keys(playerElements) as PlayerElement[]).filter(id => !visible.includes(id))]
      .map(id => ({ id, visible: visible.includes(id), size: 100, ...(surface === 'mini' && miniOverflowDefaults.includes(id) ? { overflow: true } : {}) })),
    artwork: surface === 'mini' ? 40 : preset === 'compact' ? 164 : preset === 'artwork' ? 320 : 235,
    buttons: 44, spacing: 5, padding: 8, rounding: 10, align: 'center', vertical: 'center', background: 'theme', captions: false,
    scrolling: false, autoFit: true, quickRows: 2, revision: playerLayoutRevision,
  };
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}

export function normalizePlayerLayout(input: unknown, surface: PlayerSurface): PlayerLayout {
  const defaults = defaultPlayerLayout(surface);
  const raw = object(input);
  const size = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
  const seen = new Set<PlayerElement>();
  const components: PlayerComponent[] = [];
  // A mini layout saved before Download was a mini action stored it as hidden without the user choosing that.
  const legacyMini = surface === 'mini' && !(typeof raw.revision === 'number' && raw.revision >= playerLayoutRevision);
  for (const entry of Array.isArray(raw.components) ? raw.components.slice(0, 80) : []) {
    const item = object(entry);
    const id = item.id as PlayerElement;
    if (typeof id !== 'string' || !Object.hasOwn(playerElements, id) || seen.has(id) || (surface === 'mini' && !miniElements.includes(id))
      || (legacyMini && id === 'download')) continue;
    seen.add(id);
    const overflow = item.overflow === true && id !== 'play' && playerButtonElements.includes(id);
    components.push({ id, visible: id === 'play' || item.visible === true, size: size(item.size, 100, 75, 150), ...(overflow ? { overflow } : {}) });
  }
  components.push(...defaults.components.filter(item => !seen.has(item.id)));
  return {
    components, artwork: size(raw.artwork, defaults.artwork, surface === 'mini' ? 28 : 70, surface === 'mini' ? 80 : 420),
    buttons: size(raw.buttons, defaults.buttons, 44, 64), spacing: size(raw.spacing, defaults.spacing, 2, 24),
    padding: size(raw.padding, defaults.padding, 4, 32), rounding: size(raw.rounding, defaults.rounding, 0, 32),
    align: raw.align === 'start' || raw.align === 'end' ? raw.align : 'center',
    vertical: raw.vertical === 'start' || raw.vertical === 'end' ? raw.vertical : 'center',
    background: raw.background === 'dim' || raw.background === 'artwork' ? raw.background : 'theme',
    captions: raw.captions === true, scrolling: raw.scrolling === true, autoFit: raw.autoFit !== false,
    quickRows: size(raw.quickRows, defaults.quickRows, 1, 4),
    revision: playerLayoutRevision,
  };
}

export function playerLayoutKey(settings: AppSettings, surface: PlayerSurface, mode = settings.musicConfig?.layoutMode ?? 'simple') {
  return JSON.stringify([settings.activeWorkspaceId ?? '', settings.activeProfileId ?? '', mode, surface]);
}

const layoutKind = 'planaday.music.player-layout';
type LayoutRecord = { kind: typeof layoutKind; key: string; layout: PlayerLayout };

function playerLayoutRecord(records: LifeRecord[], key: string): LifeRecord<LayoutRecord> | undefined {
  return records.filter((r): r is LifeRecord<LayoutRecord> => r.type === 'saved_view' && !r.deletedAt && r.payload?.kind === layoutKind && r.payload.key === key)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))[0];
}

export function currentPlayerLayout(settings: AppSettings, records: LifeRecord[], surface: PlayerSurface, mode?: 'simple' | 'advanced') {
  const prefs = settings.musicConfig?.playerLayouts;
  const key = playerLayoutKey(settings, surface, mode);
  const synced = prefs?.sync ? playerLayoutRecord(records, key)?.payload.layout : undefined;
  const stored = synced ?? prefs?.local?.[key];
  return stored ? normalizePlayerLayout(stored, surface) : undefined;
}

export function savedSyncedPlayerLayout(settings: AppSettings, records: LifeRecord[], surface: PlayerSurface, mode: 'simple' | 'advanced') {
  const existing = playerLayoutRecord(records, playerLayoutKey(settings, surface, mode));
  return existing ? normalizePlayerLayout(existing.payload.layout, surface) : undefined;
}

export async function syncPlayerLayout(records: LifeRecord[], key: string, layout: PlayerLayout) {
  const existing = playerLayoutRecord(records, key);
  if (existing) {
    const updated = await updateRecord<LayoutRecord>(existing.id, current => ({ ...current, payload: { ...current.payload, layout } }));
    if (!updated) throw new Error('This workspace layout is read-only.');
  } else {
    await createRecord<LayoutRecord>('saved_view', 'Music player layout', { kind: layoutKind, key, layout }, { category: 'Music player layouts' });
  }
}

export function playerLayoutStyle(layout: PlayerLayout): CSSProperties {
  return {
    '--player-custom-art': `${layout.artwork}px`, '--player-custom-button': `${layout.buttons}px`,
    '--player-custom-gap': `${layout.spacing}px`, '--player-custom-pad': `${layout.padding}px`,
    '--player-custom-radius': `${layout.rounding}px`, '--player-custom-align': layout.align,
    '--player-custom-vertical': layout.vertical, '--player-custom-rows': layout.quickRows,
  } as CSSProperties;
}

/** Prompt 1.10E: how many action buttons fit beside the mini player's title at this width. */
export function miniInlineCapacity(width: number, buttonSize: number, gap: number): number {
  const usable = Number.isFinite(width) ? width - 150 : 360;
  return Math.max(3, Math.floor(usable / Math.max(44, buttonSize + gap)));
}

/**
 * Prompt 1.10E: splits visible mini player parts into the row and the More menu. Chosen overflow actions always go to the
 * menu; when the row is still too wide, the last actions in the user's order follow them. Play stays in the row.
 */
export function splitMiniPlayerParts(components: PlayerComponent[], capacity: number) {
  const visible = components.filter(item => item.visible);
  const overflow = new Set(visible.filter(item => item.overflow && item.id !== 'play').map(item => item.id));
  const row = visible.filter(item => playerButtonElements.includes(item.id) && !overflow.has(item.id));
  let inRow = row.length;
  for (let index = row.length - 1; index >= 0 && inRow > capacity; index--) {
    if (row[index].id === 'play') continue;
    overflow.add(row[index].id);
    inRow--;
  }
  return {
    inline: visible.filter(item => !overflow.has(item.id)),
    overflow: visible.filter(item => overflow.has(item.id)),
  };
}

/** Prompt 2.1 (MUSIC-21-14): the built-in mini-player layouts offered in Music settings. */
export const MINI_PLAYER_LAYOUTS: ReadonlyArray<{ id: MiniPlayerLayoutId; label: string; description: string }> = [
  { id: 'compact', label: 'Compact', description: 'One row: artwork, title, Play, Next and More, with a thin progress line.' },
  { id: 'standard', label: 'Standard', description: 'Compact plus a seek bar and Favorite.' },
  { id: 'expanded', label: 'Expanded', description: 'Standard plus every control chosen below.' },
  { id: 'collapsed', label: 'Collapsed', description: 'Title and Play only; everything else in More.' },
];

/**
 * The mini-player layout in effect: this device's choice for the current presentation mode, then the workspace
 * setting, then Compact. A custom layout from the layout editor still takes precedence where one is saved.
 */
export function resolveMiniPlayerLayout(
  music: Pick<MusicConfig, 'miniPlayerLayout'> | undefined,
  byMode: Partial<Record<string, MiniPlayerLayoutId>> | undefined,
  presentationMode: string,
): MiniPlayerLayoutId {
  const device = byMode?.[presentationMode];
  const known = (value: unknown): value is MiniPlayerLayoutId => MINI_PLAYER_LAYOUTS.some(layout => layout.id === value);
  if (known(device)) return device;
  return known(music?.miniPlayerLayout) ? music.miniPlayerLayout : 'compact';
}
