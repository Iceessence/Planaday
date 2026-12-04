import type { CSSProperties } from 'react';
import { createRecord, updateRecord } from './repository';
import type { AppSettings, LifeRecord } from './types';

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
export type PlayerComponent = { id: PlayerElement; visible: boolean; size: number };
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
}
type PresetName = 'compact' | 'balanced' | 'artwork' | 'advanced';
export interface PlayerLayoutPreferences {
  local?: Record<string, PlayerLayout>;
  presets?: Array<{ id: string; name: string; layout: PlayerLayout }>;
  sync?: boolean;
}

const expanded: PlayerElement[] = ['artwork', 'title', 'artist', 'album', 'quality', 'favorite', 'playlist', 'rating', 'download', 'visualizer',
  'progress', 'elapsed', 'remaining', 'shuffle', 'previous', 'play', 'next', 'repeat', 'volume', 'queue', 'lyrics', 'details'];
export const miniElements: PlayerElement[] = ['artwork', 'title', 'artist', 'playlist', 'previous', 'play', 'next', 'progress', 'favorite', 'rating', 'shuffle', 'repeat', 'queue'];
export const playerButtonElements: PlayerElement[] = ['favorite', 'playlist', 'rating', 'download', 'editArt', 'statistics', 'shuffle', 'previous', 'play', 'next', 'repeat',
  'equalizer', 'audio', 'performance', 'queue', 'lyrics', 'details', 'diagnostics'];

export function defaultPlayerLayout(surface: PlayerSurface, preset: PresetName = 'balanced'): PlayerLayout {
  const visible = surface === 'mini' ? miniElements : [...expanded, ...(preset === 'advanced' ? ['connection', 'buffer', 'diagnostics'] as const : [])];
  return {
    components: [...visible, ...(Object.keys(playerElements) as PlayerElement[]).filter(id => !visible.includes(id))]
      .map(id => ({ id, visible: visible.includes(id), size: 100 })),
    artwork: surface === 'mini' ? 40 : preset === 'compact' ? 164 : preset === 'artwork' ? 320 : 235,
    buttons: 44, spacing: 5, padding: 8, rounding: 10, align: 'center', vertical: 'center', background: 'theme', captions: false,
    scrolling: false, autoFit: true, quickRows: 2,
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
  for (const entry of Array.isArray(raw.components) ? raw.components.slice(0, 80) : []) {
    const item = object(entry);
    const id = item.id as PlayerElement;
    if (typeof id !== 'string' || !Object.hasOwn(playerElements, id) || seen.has(id) || (surface === 'mini' && !miniElements.includes(id))) continue;
    seen.add(id);
    components.push({ id, visible: id === 'play' || item.visible === true, size: size(item.size, 100, 75, 150) });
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
