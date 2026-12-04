/**
 * Prompt 1.10B: one description of Planaday's optional audio processing. The Web Audio graph (Windows and browser),
 * the Android DynamicsProcessing chain, the settings screens and the diagnostics all read it, so every platform applies
 * the same stages in the same order and none of them applies a gain twice.
 *
 * Processing order. Each stage runs at most once per signal path:
 *   1. Decode: the platform decoder. Planaday never re-encodes audio.
 *   2. Loudness gain: ReplayGain (track or album) or loudness normalization. One value per track, never both.
 *   3. Preamp.
 *   4. Ten-band equalizer.
 *   5. Clipping protection: automatic headroom equal to the largest boost that stages 3 and 4 can produce.
 *   6. Compressor (optional).
 *   7. Limiter (optional).
 *   8. Crossfade envelope, then the user's volume and alert ducking.
 *   9. Operating-system mixer and output device, which Planaday does not control.
 *
 * Pure Audio bypasses stages 2 to 7 and the crossfade envelope, and holds speed at 1x. Decoding, volume, ducking for
 * alarms and timers, and the operating system's own protections keep working. Pure Audio is not described as
 * bit-perfect, because Planaday cannot verify the operating-system mixer, Bluetooth codec or output hardware.
 */
import type { MusicConfig, MusicEqCustomPreset, MusicStreamQuality } from './types';
import type { NavidromeTrack } from './navidrome';

export type MusicAudioMode = 'custom' | 'pure';
export type AudioStageId = 'loudness' | 'preamp' | 'equalizer' | 'clipping' | 'compressor' | 'limiter' | 'crossfade' | 'gapless' | 'speed';
export type AudioStageState = 'active' | 'off' | 'bypassed' | 'unsupported';

export const EQ10_FREQUENCIES_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const LEGACY_EQ_FREQUENCIES_HZ = [60, 230, 910, 3600, 14000] as const;
export const EQ_BAND_LIMIT_DB = 12;
export const PREAMP_MIN_DB = -12;
export const PREAMP_MAX_DB = 6;
/** About one octave wide, so neighbouring bands meet near their half-gain points. */
export const EQ_BAND_Q = 1.41;
/** Time constant for every gain change, so slider moves and mode switches never click or jump. */
export const GAIN_SMOOTHING_SEC = 0.03;
export const CROSSFADE_MAX_SEC = 12;
/** ReplayGain 2.0 reference level. Normalization moves this reference to the chosen target. */
export const REPLAYGAIN_REFERENCE_LUFS = -18;
export const NORMALIZATION_TARGETS_LUFS = [-23, -18, -16, -14] as const;
export const DEFAULT_NORMALIZATION_TARGET_LUFS = -18;
/** Peak ceiling for loudness gain: matches the 0.98 linear margin used since 5.0.0. */
export const LOUDNESS_PEAK_CEILING = 0.98;
export const LOUDNESS_GAIN_MIN_DB = -24;
export const LOUDNESS_GAIN_MAX_DB = 12;

export interface Eq10Preset {
  id: string;
  name: string;
  bandsDb: number[];
  preampDb: number;
  builtIn: boolean;
}

/**
 * Built-in presets: gains in dB at 31, 62, 125, 250 and 500 Hz and 1, 2, 4, 8 and 16 kHz. No band exceeds +6 dB, and
 * clipping protection removes any boost from the peak level. They express taste, not better audio quality.
 */
export const BUILT_IN_EQ10_PRESETS: Eq10Preset[] = [
  { id: 'flat', name: 'Flat', bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preampDb: 0, builtIn: true },
  { id: 'bass_boost', name: 'Bass Boost', bandsDb: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], preampDb: 0, builtIn: true },
  { id: 'treble_boost', name: 'Treble Boost', bandsDb: [0, 0, 0, 0, 0, 0, 1, 3, 4, 5], preampDb: 0, builtIn: true },
  { id: 'vocal', name: 'Vocal Clarity', bandsDb: [-2, -2, -1, 0, 2, 3, 3, 2, 0, -1], preampDb: 0, builtIn: true },
  { id: 'acoustic', name: 'Acoustic', bandsDb: [2, 2, 1, 0, 1, 1, 2, 3, 2, 1], preampDb: 0, builtIn: true },
  { id: 'classical', name: 'Classical', bandsDb: [3, 2, 1, 0, 0, 0, -1, 0, 1, 2], preampDb: 0, builtIn: true },
  { id: 'electronic', name: 'Electronic', bandsDb: [5, 4, 2, 0, -1, 0, 1, 2, 3, 4], preampDb: 0, builtIn: true },
  { id: 'rock', name: 'Rock', bandsDb: [4, 3, 1, -1, -1, 0, 2, 3, 3, 3], preampDb: 0, builtIn: true },
  { id: 'pop', name: 'Pop', bandsDb: [-1, 0, 2, 3, 3, 2, 0, -1, -1, -1], preampDb: 0, builtIn: true },
  { id: 'jazz', name: 'Jazz', bandsDb: [3, 2, 1, 1, -1, -1, 0, 1, 2, 3], preampDb: 0, builtIn: true },
];

export interface CompressorSettings {
  thresholdDb: number;
  ratio: number;
  kneeDb: number;
  attackSec: number;
  releaseSec: number;
}
export type CompressorStrength = 'light' | 'medium' | 'strong';
export const COMPRESSOR_PRESETS: Record<CompressorStrength, CompressorSettings> = {
  light: { thresholdDb: -18, ratio: 2, kneeDb: 6, attackSec: 0.02, releaseSec: 0.25 },
  medium: { thresholdDb: -24, ratio: 3, kneeDb: 6, attackSec: 0.01, releaseSec: 0.25 },
  strong: { thresholdDb: -30, ratio: 4, kneeDb: 6, attackSec: 0.005, releaseSec: 0.2 },
};
/** A fast, hard-knee stage that holds peaks near -1 dBFS. */
export const LIMITER_SETTINGS: CompressorSettings = { thresholdDb: -1, ratio: 20, kneeDb: 0, attackSec: 0.002, releaseSec: 0.1 };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function sanitizeDb(value: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? clamp(Math.round(n * 10) / 10, min, max) : fallback;
}

export function sanitizeBands10(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== EQ10_FREQUENCIES_HZ.length) return null;
  return value.map((v) => sanitizeDb(v, -EQ_BAND_LIMIT_DB, EQ_BAND_LIMIT_DB));
}

function sanitizeLegacyBands(value: unknown): number[] {
  if (!Array.isArray(value)) return [0, 0, 0, 0, 0];
  return LEGACY_EQ_FREQUENCIES_HZ.map((_, i) => sanitizeDb(value[i], -EQ_BAND_LIMIT_DB, EQ_BAND_LIMIT_DB));
}

/** Linear interpolation in log frequency, holding the end values beyond the outermost points. */
function interpolateLogFrequency(freqs: readonly number[], values: readonly number[], target: number): number {
  if (target <= freqs[0]) return values[0];
  const last = freqs.length - 1;
  if (target >= freqs[last]) return values[last];
  for (let i = 0; i < last; i++) {
    if (target <= freqs[i + 1]) {
      const t = (Math.log(target) - Math.log(freqs[i])) / (Math.log(freqs[i + 1]) - Math.log(freqs[i]));
      return values[i] + t * (values[i + 1] - values[i]);
    }
  }
  return values[last];
}

/** Maps the five-band settings saved by 5.0.20 and earlier onto the ten-band grid, keeping the same overall curve. */
export function legacyBandsToTen(legacy: readonly number[]): number[] {
  const bands = sanitizeLegacyBands(legacy);
  return EQ10_FREQUENCIES_HZ.map((f) => Math.round(interpolateLogFrequency(LEGACY_EQ_FREQUENCIES_HZ, bands, f) * 10) / 10);
}

/** The five-band approximation written alongside ten-band settings, so an older version still hears a similar curve. */
export function tenBandsToLegacy(bands: readonly number[]): number[] {
  const ten = sanitizeBands10(bands) ?? EQ10_FREQUENCIES_HZ.map(() => 0);
  return LEGACY_EQ_FREQUENCIES_HZ.map((f) => Math.round(interpolateLogFrequency(EQ10_FREQUENCIES_HZ, ten, f)));
}

export interface ResolvedEqualizer {
  enabled: boolean;
  presetId: string;
  bandsDb: number[];
  preampDb: number;
  /** True when the ten-band curve was derived from five-band settings, including ones an older version edited. */
  migratedFromLegacy: boolean;
}

export function resolveEqualizer(config: Partial<MusicConfig> | null | undefined): ResolvedEqualizer {
  const legacy = sanitizeLegacyBands(config?.eqBandsDb);
  const ten = sanitizeBands10(config?.eqBands10Db);
  const mirror = config?.eqLegacyMirror;
  // An older version only edits the five-band list. If it no longer matches the mirror written with the ten-band list,
  // the five-band settings are newer and win.
  const editedByOlderVersion = Boolean(ten) && (!Array.isArray(mirror) || mirror.length !== legacy.length ||
    mirror.some((v, i) => Math.abs(Number(v) - legacy[i]) > 0.05));
  const enabled = Boolean(config?.eqEnabled);
  if (ten && !editedByOlderVersion) {
    return { enabled, presetId: config?.eqPreset || 'custom', bandsDb: ten, preampDb: sanitizeDb(config?.eqPreampDb, PREAMP_MIN_DB, PREAMP_MAX_DB), migratedFromLegacy: false };
  }
  const flat = legacy.every((v) => v === 0);
  return { enabled, presetId: flat ? 'flat' : 'custom', bandsDb: legacyBandsToTen(legacy), preampDb: ten ? sanitizeDb(config?.eqPreampDb, PREAMP_MIN_DB, PREAMP_MAX_DB) : 0, migratedFromLegacy: !flat };
}

/** The settings patch for an equalizer change: ten bands plus the five-band mirror that older versions read. */
export function equalizerSettingsPatch(eq: { enabled: boolean; presetId: string; bandsDb: readonly number[]; preampDb: number }): Partial<MusicConfig> {
  const bands = sanitizeBands10(eq.bandsDb) ?? EQ10_FREQUENCIES_HZ.map(() => 0);
  const legacy = tenBandsToLegacy(bands);
  return {
    eqEnabled: eq.enabled,
    eqPreset: eq.presetId,
    eqBands10Db: bands,
    eqPreampDb: sanitizeDb(eq.preampDb, PREAMP_MIN_DB, PREAMP_MAX_DB),
    eqBandsDb: legacy as [number, number, number, number, number],
    eqLegacyMirror: [...legacy],
  };
}

export function listEqPresets(config: Partial<MusicConfig> | null | undefined): Eq10Preset[] {
  const custom = (config?.eqCustomPresets ?? []).flatMap((p) => {
    const bands = sanitizeBands10(p?.bandsDb);
    if (!bands || typeof p.id !== 'string' || typeof p.name !== 'string' || !p.name.trim()) return [];
    return [{ id: p.id, name: p.name.trim().slice(0, 60), bandsDb: bands, preampDb: sanitizeDb(p.preampDb, PREAMP_MIN_DB, PREAMP_MAX_DB), builtIn: false }];
  });
  return [...BUILT_IN_EQ10_PRESETS, ...custom];
}

/** Custom preset changes. Built-in presets cannot be renamed, updated or deleted. */
export function editCustomEqPresets(
  presets: readonly MusicEqCustomPreset[] | undefined,
  change: { action: 'save'; name: string; bandsDb: readonly number[]; preampDb: number; id?: string; now?: string }
    | { action: 'rename'; id: string; name: string; now?: string }
    | { action: 'update'; id: string; bandsDb: readonly number[]; preampDb: number; now?: string }
    | { action: 'delete'; id: string },
): MusicEqCustomPreset[] {
  const list = [...(presets ?? [])];
  const now = ('now' in change && change.now) || new Date().toISOString();
  const name = (value: string) => {
    const trimmed = value.trim().slice(0, 60);
    if (!trimmed) throw new Error('Enter a preset name.');
    if (BUILT_IN_EQ10_PRESETS.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) throw new Error('That name belongs to a built-in preset.');
    return trimmed;
  };
  if (change.action !== 'save' && BUILT_IN_EQ10_PRESETS.some((p) => p.id === change.id)) throw new Error('Built-in presets cannot be changed.');
  const index = change.action === 'save' ? -1 : list.findIndex((p) => p.id === change.id);
  if (change.action !== 'save' && index < 0) throw new Error('That preset no longer exists.');
  switch (change.action) {
    case 'save': {
      if (list.length >= 30) throw new Error('You can keep up to 30 custom presets.');
      const id = change.id ?? `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      return [...list, { id, name: name(change.name), bandsDb: sanitizeBands10(change.bandsDb) ?? EQ10_FREQUENCIES_HZ.map(() => 0),
        preampDb: sanitizeDb(change.preampDb, PREAMP_MIN_DB, PREAMP_MAX_DB), updatedAt: now }];
    }
    case 'rename':
      list[index] = { ...list[index], name: name(change.name), updatedAt: now };
      return list;
    case 'update':
      list[index] = { ...list[index], bandsDb: sanitizeBands10(change.bandsDb) ?? list[index].bandsDb,
        preampDb: sanitizeDb(change.preampDb, PREAMP_MIN_DB, PREAMP_MAX_DB), updatedAt: now };
      return list;
    case 'delete':
      return list.filter((_, i) => i !== index);
  }
}

/**
 * Magnitude response in dB of the ten peaking filters in series, using the same formulas as the Web Audio
 * BiquadFilterNode ("Audio EQ Cookbook" peaking filter).
 */
export function equalizerResponseDb(bandsDb: readonly number[], frequencyHz: number, sampleRate = 48000): number {
  let total = 0;
  const w = (2 * Math.PI * frequencyHz) / sampleRate;
  for (let i = 0; i < EQ10_FREQUENCIES_HZ.length; i++) {
    const gain = bandsDb[i] ?? 0;
    if (!gain) continue;
    const f0 = Math.min(EQ10_FREQUENCIES_HZ[i], sampleRate / 2 - 1);
    const A = Math.pow(10, gain / 40);
    const w0 = (2 * Math.PI * f0) / sampleRate;
    const alpha = Math.sin(w0) / (2 * EQ_BAND_Q);
    const cos0 = Math.cos(w0);
    const b = [1 + alpha * A, -2 * cos0, 1 - alpha * A];
    const a = [1 + alpha / A, -2 * cos0, 1 - alpha / A];
    const evalPoly = (c: number[]) => {
      const re = c[0] + c[1] * Math.cos(w) + c[2] * Math.cos(2 * w);
      const im = -(c[1] * Math.sin(w) + c[2] * Math.sin(2 * w));
      return Math.hypot(re, im);
    };
    total += 20 * Math.log10(evalPoly(b) / evalPoly(a));
  }
  return total;
}

/** The largest boost of the equalizer curve between 20 Hz and 20 kHz. */
export function equalizerPeakBoostDb(bandsDb: readonly number[], sampleRate = 48000): number {
  if (!bandsDb.some((v) => v > 0)) return 0;
  let peak = 0;
  for (let step = 0; step <= 240; step++) {
    const f = 20 * Math.pow(1000, step / 240);
    if (f >= sampleRate / 2) break;
    peak = Math.max(peak, equalizerResponseDb(bandsDb, f, sampleRate));
  }
  return Math.round(peak * 100) / 100;
}

export type LoudnessTrack = Pick<NavidromeTrack, 'replayGainTrackDb' | 'replayGainAlbumDb' | 'replayGainTrackPeak' | 'replayGainAlbumPeak'>;
export interface LoudnessPrefs {
  mode: MusicAudioMode;
  replayGainMode: 'off' | 'track' | 'album';
  normalize: boolean;
  targetLufs: number;
}
export interface LoudnessResolution {
  gainDb: number;
  linear: number;
  stage: 'off' | 'replaygain' | 'normalization' | 'bypassed';
  source: 'track' | 'album' | 'none';
  peakLimited: boolean;
  note: string;
}

export function loudnessPrefsFromConfig(config: Partial<MusicConfig> | null | undefined): LoudnessPrefs {
  const target = Number(config?.normalizationTargetLufs);
  return {
    mode: config?.audioMode === 'pure' ? 'pure' : 'custom',
    replayGainMode: config?.replayGainMode === 'off' || config?.replayGainMode === 'album' ? config.replayGainMode : 'track',
    normalize: Boolean(config?.normalizeVolume),
    targetLufs: Number.isFinite(target) ? clamp(target, -30, -6) : DEFAULT_NORMALIZATION_TARGET_LUFS,
  };
}

/**
 * The single loudness gain for a track.
 * - ReplayGain Track uses the track gain and falls back to the album gain; Album does the reverse.
 * - Normalization uses the same ReplayGain values (Track when ReplayGain is off) and moves their -18 LUFS reference to
 *   the chosen target. It replaces ReplayGain rather than adding to it.
 * - A track without ReplayGain data plays at its original level. No gain is invented.
 * - Gain never lifts the stored peak above 0.98 of full scale. Without peak data, it is never positive.
 */
export function resolveLoudnessGain(track: Partial<LoudnessTrack> | null | undefined, prefs: LoudnessPrefs): LoudnessResolution {
  const unity = (stage: LoudnessResolution['stage'], note: string, source: LoudnessResolution['source'] = 'none'): LoudnessResolution =>
    ({ gainDb: 0, linear: 1, stage, source, peakLimited: false, note });
  if (prefs.mode === 'pure') return unity('bypassed', 'Bypassed by Pure Audio');
  if (!prefs.normalize && prefs.replayGainMode === 'off') return unity('off', 'Off');
  const stage = prefs.normalize ? 'normalization' : 'replaygain';
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const trackDb = num(track?.replayGainTrackDb);
  const albumDb = num(track?.replayGainAlbumDb);
  const preferAlbum = prefs.replayGainMode === 'album';
  const [gain, source] = preferAlbum
    ? albumDb !== null ? [albumDb, 'album' as const] : [trackDb, 'track' as const]
    : trackDb !== null ? [trackDb, 'track' as const] : [albumDb, 'album' as const];
  if (gain === null) return unity(stage, 'No loudness data for this track, so it plays at its original level');
  const offset = prefs.normalize ? prefs.targetLufs - REPLAYGAIN_REFERENCE_LUFS : 0;
  let gainDb = clamp(gain + offset, LOUDNESS_GAIN_MIN_DB, LOUDNESS_GAIN_MAX_DB);
  const trackPeak = num(track?.replayGainTrackPeak);
  const albumPeak = num(track?.replayGainAlbumPeak);
  const peak = (source === 'album' ? albumPeak ?? trackPeak : trackPeak ?? albumPeak) ?? 1;
  const ceilingDb = 20 * Math.log10(LOUDNESS_PEAK_CEILING / Math.max(peak, 1e-6));
  const peakLimited = gainDb > ceilingDb;
  if (peakLimited) gainDb = ceilingDb;
  gainDb = Math.round(gainDb * 100) / 100;
  const label = source === 'album' ? 'album' : 'track';
  const note = `${prefs.normalize ? `Normalized to ${prefs.targetLufs} LUFS using ${label} ReplayGain` : `ReplayGain ${label}`} ${gainDb > 0 ? '+' : ''}${gainDb.toFixed(1)} dB${peakLimited ? ' (held below the peak)' : ''}`;
  return { gainDb, linear: Math.pow(10, gainDb / 20), stage, source, peakLimited, note };
}

export interface PlatformAudioCapabilities {
  platform: 'web' | 'android';
  /** Ten bands with a preamp. False when only a device equalizer with fewer bands is available. */
  tenBandEqualizer: boolean;
  equalizerBands: number;
  compressor: boolean;
  limiter: boolean;
  /** Positive loudness and preamp gain. Android without DynamicsProcessing can only attenuate. */
  positiveGain: boolean;
  crossfade: boolean;
  /** 'sample_accurate' for Media3; 'reduced_gap' for the preloaded web player. */
  gapless: 'sample_accurate' | 'reduced_gap';
}

export const WEB_AUDIO_CAPABILITIES: PlatformAudioCapabilities = {
  platform: 'web', tenBandEqualizer: true, equalizerBands: 10, compressor: true, limiter: true, positiveGain: true, crossfade: true, gapless: 'reduced_gap',
};
export const ANDROID_DYNAMICS_CAPABILITIES: PlatformAudioCapabilities = {
  platform: 'android', tenBandEqualizer: true, equalizerBands: 10, compressor: true, limiter: true, positiveGain: true, crossfade: false, gapless: 'sample_accurate',
};

export interface AudioStage { id: AudioStageId; label: string; state: AudioStageState; detail: string }
export interface AudioProcessingChain {
  mode: MusicAudioMode;
  eqEnabled: boolean;
  presetId: string;
  bandsDb: number[];
  preampDb: number;
  /** Negative gain applied by clipping protection, or 0. */
  headroomDb: number;
  clippingProtection: boolean;
  compressor: CompressorSettings | null;
  compressorStrength: CompressorStrength;
  limiter: CompressorSettings | null;
  loudness: LoudnessPrefs;
  crossfadeSec: number;
  gapless: boolean;
  speedLocked: boolean;
  /** True when any optional stage other than per-track loudness changes the signal. */
  processing: boolean;
  stages: AudioStage[];
}

export function resolveAudioProcessingChain(config: Partial<MusicConfig> | null | undefined, caps: PlatformAudioCapabilities = WEB_AUDIO_CAPABILITIES): AudioProcessingChain {
  const pure = config?.audioMode === 'pure';
  const eq = resolveEqualizer(config);
  const loudness = loudnessPrefsFromConfig(config);
  const strength: CompressorStrength = config?.compressorStrength === 'light' || config?.compressorStrength === 'strong' ? config.compressorStrength : 'medium';
  const clippingProtection = config?.clippingProtection !== false;
  const eqActive = !pure && eq.enabled && (eq.preampDb !== 0 || eq.bandsDb.some((v) => v !== 0));
  const preampDb = eqActive ? (caps.positiveGain ? eq.preampDb : Math.min(0, eq.preampDb)) : 0;
  const bandsDb = eqActive ? eq.bandsDb : EQ10_FREQUENCIES_HZ.map(() => 0);
  const boost = eqActive ? preampDb + equalizerPeakBoostDb(bandsDb) : 0;
  const headroomDb = eqActive && clippingProtection && boost > 0 ? -Math.round(boost * 100) / 100 : 0;
  const compressor = !pure && config?.compressorEnabled === true && caps.compressor ? COMPRESSOR_PRESETS[strength] : null;
  const limiter = !pure && config?.limiterEnabled === true && caps.limiter ? LIMITER_SETTINGS : null;
  const configuredCrossfade = clamp(Math.round(Number(config?.crossfadeSec) || 0), 0, CROSSFADE_MAX_SEC);
  const crossfadeSec = pure || !caps.crossfade ? 0 : configuredCrossfade;
  const gapless = config?.gaplessEnabled !== false;
  const stage = (id: AudioStageId, label: string, state: AudioStageState, detail: string): AudioStage => ({ id, label, state, detail });
  const bypass = 'Bypassed by Pure Audio';
  const stages: AudioStage[] = [
    stage('loudness', 'ReplayGain and normalization', pure ? 'bypassed' : !loudness.normalize && loudness.replayGainMode === 'off' ? 'off' : 'active',
      pure ? bypass : loudness.normalize ? `Normalization to ${loudness.targetLufs} LUFS (${loudness.replayGainMode === 'album' ? 'album' : 'track'} values)`
        : loudness.replayGainMode === 'off' ? 'Off' : `ReplayGain ${loudness.replayGainMode}`),
    stage('preamp', 'Preamp', pure ? 'bypassed' : eqActive && preampDb !== 0 ? 'active' : 'off',
      pure ? bypass : eqActive ? `${preampDb > 0 ? '+' : ''}${preampDb} dB${!caps.positiveGain && eq.preampDb > 0 ? ' (boost not supported on this device)' : ''}` : 'Off'),
    stage('equalizer', `${caps.tenBandEqualizer ? 'Ten-band' : `${caps.equalizerBands}-band device`} equalizer`, pure ? 'bypassed' : eqActive ? 'active' : 'off',
      pure ? bypass : eqActive ? (BUILT_IN_EQ10_PRESETS.find((p) => p.id === eq.presetId)?.name ?? (eq.presetId === 'custom' ? 'Custom curve' : 'Custom preset')) : 'Off'),
    stage('clipping', 'Clipping protection', pure ? 'bypassed' : headroomDb < 0 ? 'active' : clippingProtection ? 'off' : 'off',
      pure ? bypass : headroomDb < 0 ? `Lowers the level by ${(-headroomDb).toFixed(1)} dB so equalizer and preamp boosts cannot clip`
        : clippingProtection ? 'Ready; no boost to offset' : 'Turned off'),
    stage('compressor', 'Compressor', pure ? 'bypassed' : !caps.compressor ? 'unsupported' : compressor ? 'active' : 'off',
      pure ? bypass : !caps.compressor ? 'Not available on this device' : compressor ? `${strength[0].toUpperCase()}${strength.slice(1)}` : 'Off'),
    stage('limiter', 'Limiter', pure ? 'bypassed' : !caps.limiter ? 'unsupported' : limiter ? 'active' : 'off',
      pure ? bypass : !caps.limiter ? 'Not available on this device' : limiter ? 'Holds peaks near -1 dBFS' : 'Off'),
    stage('crossfade', 'Crossfade', pure ? 'bypassed' : !caps.crossfade ? 'unsupported' : crossfadeSec > 0 ? 'active' : 'off',
      pure ? `${bypass}; your ${configuredCrossfade} s setting is kept` : !caps.crossfade ? 'Not available on Android; Media3 plays tracks back to back'
        : crossfadeSec > 0 ? `${crossfadeSec} s` : 'Off'),
    stage('gapless', 'Gapless playback', gapless ? 'active' : 'off',
      caps.gapless === 'sample_accurate' ? (gapless ? 'Media3 joins tracks without added silence' : 'Media3 always joins queued tracks; this switch has no effect on Android')
        : gapless ? 'The next track is preloaded to shorten the gap; transitions are not sample-accurate' : 'Off; the next track loads when the current one ends'),
    stage('speed', 'Playback speed', pure ? 'bypassed' : 'off', pure ? 'Held at 1x by Pure Audio' : 'Adjustable'),
  ];
  return {
    mode: pure ? 'pure' : 'custom', eqEnabled: eqActive, presetId: eq.presetId, bandsDb, preampDb, headroomDb, clippingProtection,
    compressor, compressorStrength: strength, limiter, loudness, crossfadeSec, gapless, speedLocked: pure,
    processing: eqActive || Boolean(compressor) || Boolean(limiter), stages,
  };
}

/** Settings patch for a listening-mode change. Custom settings are untouched, so returning to Custom restores them. */
export function audioModePatch(mode: MusicAudioMode): Partial<MusicConfig> {
  return { audioMode: mode };
}

export type MusicQualityRoute = 'wifi' | 'mobile' | 'tailscale';
export const STREAM_QUALITY_RANK: Record<MusicStreamQuality, number> = { original: 0, high_320: 1, balanced_192: 2, saver_128: 3, opus_96: 4 };
export interface StreamQualityDecision {
  quality: MusicStreamQuality;
  /** The rules that applied, for the quality indicator. */
  reason: string;
  forcedByPure: boolean;
}

/**
 * Chooses the stream quality for the current connection. Route rules left unset use the default stream quality. On a
 * Tailscale route over mobile data both rules apply and the lower quality wins. Pure Audio requests the original file
 * on every route. A route change never edits the saved preferences.
 */
export function resolveStreamQuality(config: Partial<MusicConfig> | null | undefined, route: { onMobileData: boolean; viaTailscale: boolean }): StreamQualityDecision {
  if (config?.audioMode === 'pure') return { quality: 'original', reason: 'Pure Audio requests the original file', forcedByPure: true };
  const valid = (q: unknown): q is MusicStreamQuality => typeof q === 'string' && q in STREAM_QUALITY_RANK;
  const base: MusicStreamQuality = valid(config?.streamQuality) ? config!.streamQuality : 'original';
  const rules = config?.streamQualityByRoute ?? {};
  const network = route.onMobileData ? rules.mobile : rules.wifi;
  let quality = valid(network) ? network : base;
  let reason = valid(network) ? (route.onMobileData ? 'Mobile data rule' : 'Wi-Fi rule') : 'Default quality';
  if (route.viaTailscale && valid(rules.tailscale) && STREAM_QUALITY_RANK[rules.tailscale] > STREAM_QUALITY_RANK[quality]) {
    quality = rules.tailscale;
    reason = 'Tailscale rule';
  }
  return { quality, reason, forcedByPure: false };
}

const LOSSLESS_SUFFIXES = new Set(['flac', 'wav', 'wave', 'aiff', 'aif', 'alac', 'ape', 'wv', 'dsf', 'dff']);
const LOSSY_SUFFIXES = new Set(['mp3', 'aac', 'ogg', 'oga', 'opus', 'wma', 'mpc']);

/** Whether the library reports a lossless file. M4A can hold ALAC or AAC, so it needs a reported bit depth. */
export function sourceLosslessness(track: Pick<NavidromeTrack, 'suffix' | 'contentType' | 'bitDepth'> | null | undefined): 'lossless' | 'lossy' | 'unknown' {
  const suffix = (track?.suffix || '').toLowerCase();
  if (LOSSLESS_SUFFIXES.has(suffix) || /flac|wav|aiff|alac/i.test(track?.contentType || '')) return 'lossless';
  if (suffix === 'm4a' || suffix === 'mp4') return track?.bitDepth ? 'lossless' : 'unknown';
  if (LOSSY_SUFFIXES.has(suffix) || /mpeg|aac|ogg|opus/i.test(track?.contentType || '')) return 'lossy';
  return 'unknown';
}

export interface AudioQualityLayer {
  id: 'source' | 'delivery' | 'decoded' | 'processing' | 'os' | 'hardware';
  label: string;
  value: string;
  /** 'measured' was read from the running player; 'metadata' comes from the library; 'requested' is what Planaday asked for. */
  basis: 'measured' | 'metadata' | 'requested' | 'not_available';
}

export interface AudioQualityInput {
  track: Pick<NavidromeTrack, 'suffix' | 'contentType' | 'bitDepth' | 'samplingRate' | 'bitRate' | 'channelCount'> | null;
  offline: boolean;
  quality: StreamQualityDecision;
  qualityLabel: string;
  fallbackApplied?: boolean;
  chain: AudioProcessingChain;
  loudness?: LoudnessResolution | null;
  platform: 'web' | 'android';
  /** Android: the format Media3 selected, e.g. "audio/flac · 44100 Hz · 2ch". */
  decoderFormat?: string | null;
  /** Web: the sample rate of the audio graph, measured from the AudioContext. */
  graphSampleRate?: number | null;
  /** Web: true only when the browser reports Windows, where Chromium always uses the shared-mode mixer. */
  windowsHost?: boolean;
  outputDevice?: string | null;
  /** Android: the mixer's native sample rate, when the device reports it. */
  mixerSampleRate?: number | null;
  /** Android: the AudioTrack Media3 created for the current audio. */
  outputTrack?: { sampleRate?: number; channels?: number; encoding?: string; offload?: boolean } | null;
  /** Android 14+: whether the USB route offers or uses a bit-perfect mixer. */
  bitPerfect?: string | null;
}

/** Prompt 1.10E: Android's output stage, described only from values the platform reported. */
export function describeAndroidOutput(input: Pick<AudioQualityInput, 'mixerSampleRate' | 'outputTrack' | 'bitPerfect' | 'track'>): { text: string; measured: boolean } {
  const track = input.outputTrack;
  const parts: string[] = [];
  if (track?.sampleRate) {
    parts.push(`Planaday's audio output: ${[track.encoding, `${track.sampleRate.toLocaleString()} Hz`, track.channels ? `${track.channels} ch` : '']
      .filter(Boolean).join(' · ')}${track.offload ? ' (hardware offload)' : ''}.`);
  }
  if (input.mixerSampleRate) {
    const resampled = track?.sampleRate && track.sampleRate !== input.mixerSampleRate;
    parts.push(`The Android mixer runs at ${input.mixerSampleRate.toLocaleString()} Hz${resampled ? ', so Android resamples this audio before the output device' : ''}.`);
  }
  if (input.bitPerfect === 'active') parts.push('Android reports a bit-perfect USB route for media. Planaday cannot confirm every sample reaches the DAC unchanged.');
  else if (input.bitPerfect === 'available') parts.push('This USB device offers a bit-perfect mode, which Planaday does not select.');
  if (!parts.length) return { text: 'Android audio mixer. The device has not reported its output format yet.', measured: false };
  return { text: parts.join(' '), measured: true };
}

export function describeAudioQualityLayers(input: AudioQualityInput): AudioQualityLayer[] {
  const t = input.track;
  const facts: string[] = [];
  if (t?.suffix) facts.push(t.suffix.toUpperCase());
  if (t?.bitDepth) facts.push(`${t.bitDepth}-bit`);
  if (t?.samplingRate) facts.push(`${(t.samplingRate / 1000).toFixed(1)} kHz`);
  if (t?.channelCount) facts.push(`${t.channelCount} ch`);
  if (t?.bitRate) facts.push(`${t.bitRate} kbps`);
  const lossless = sourceLosslessness(t);
  const source = facts.length ? `${facts.join(' · ')}${lossless === 'lossless' ? ' · lossless' : lossless === 'lossy' ? ' · lossy' : ''}` : 'Not reported by the library';
  const delivery = input.offline ? 'Downloaded file on this device'
    : input.quality.quality === 'original'
      ? `Original file, not transcoded${lossless === 'lossy' ? ' (a lossy original stays lossy)' : ''}`
      : `Transcoded by the server: ${input.qualityLabel} (${input.quality.reason.toLowerCase()})${input.fallbackApplied ? ', because the original could not be decoded here' : ''}`;
  const decoded = input.platform === 'android'
    ? input.decoderFormat ? `Media3 decoder input: ${input.decoderFormat}` : 'Waiting for the decoder'
    : !input.graphSampleRate ? 'Decoded by the browser'
      : t?.samplingRate && t.samplingRate !== input.graphSampleRate
        ? `Decoded by the browser and resampled from ${t.samplingRate.toLocaleString()} Hz to ${input.graphSampleRate.toLocaleString()} Hz for the audio graph`
        : t?.samplingRate
          ? `Decoded by the browser at ${input.graphSampleRate.toLocaleString()} Hz, the audio graph's rate, without resampling`
          : `Decoded by the browser; the audio graph runs at ${input.graphSampleRate.toLocaleString()} Hz`;
  const active = input.chain.stages.filter((s) => s.state === 'active' && s.id !== 'gapless' && s.id !== 'speed');
  const loudnessNote = input.loudness && input.loudness.stage !== 'off' && input.loudness.stage !== 'bypassed' ? input.loudness.note : null;
  const processing = input.chain.mode === 'pure'
    ? 'Pure Audio: no equalizer, loudness gain, compression, limiting or crossfade'
    : [loudnessNote, ...active.filter((s) => s.id !== 'loudness').map((s) => `${s.label}: ${s.detail}`)].filter(Boolean).join('; ') || 'None active';
  const android = input.platform === 'android' ? describeAndroidOutput(input) : null;
  const os = android
    ? android.text
    : input.windowsHost
      ? `Windows shared-mode audio mixer${input.graphSampleRate ? ` at ${input.graphSampleRate.toLocaleString()} Hz` : ''}. Exclusive mode is not used.`
      : `The browser hands audio to the operating system's mixer${input.graphSampleRate ? ` at ${input.graphSampleRate.toLocaleString()} Hz` : ''}. Exclusive output is not used.`;
  const hardware = input.outputDevice
    ? `${input.outputDevice}. A lossless source is not guaranteed to reach headphones losslessly; Bluetooth usually uses a lossy codec.`
    : 'Not reported by the operating system. A lossless source is not guaranteed to reach headphones losslessly.';
  return [
    { id: 'source', label: 'Original file', value: source, basis: facts.length ? 'metadata' : 'not_available' },
    { id: 'delivery', label: 'Streamed or downloaded', value: delivery, basis: input.offline ? 'measured' : 'requested' },
    { id: 'decoded', label: 'Decoded audio', value: decoded, basis: input.decoderFormat || input.graphSampleRate ? 'measured' : 'not_available' },
    { id: 'processing', label: 'Planaday processing', value: processing, basis: 'measured' },
    { id: 'os', label: 'Operating-system output', value: os, basis: android?.measured || (input.platform === 'web' && input.graphSampleRate) ? 'measured' : 'not_available' },
    { id: 'hardware', label: 'Output device', value: hardware, basis: input.outputDevice ? 'measured' : 'not_available' },
  ];
}

/**
 * Crossfade timing. The fade starts when the remaining time equals the configured duration, provided the track is at
 * least three times as long, the next track is a different queue entry, and repeat-one is off.
 */
export function crossfadeStartPoint(input: { durationSec: number; crossfadeSec: number; repeatMode: 'off' | 'all' | 'one'; hasNext: boolean }): number | null {
  if (input.crossfadeSec <= 0 || !input.hasNext || input.repeatMode === 'one') return null;
  if (!Number.isFinite(input.durationSec) || input.durationSec < input.crossfadeSec * 3) return null;
  return input.durationSec - input.crossfadeSec;
}

/**
 * Equal-power crossfade gains at progress p from 0 to 1. The outgoing track follows cos and the incoming one sin, so
 * the combined power stays constant.
 */
export function crossfadeGains(progress: number): { outgoing: number; incoming: number } {
  const p = clamp(progress, 0, 1);
  return { outgoing: Math.cos((p * Math.PI) / 2), incoming: Math.sin((p * Math.PI) / 2) };
}
