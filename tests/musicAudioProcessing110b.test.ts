import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANDROID_DYNAMICS_CAPABILITIES, BUILT_IN_EQ10_PRESETS, COMPRESSOR_PRESETS, EQ10_FREQUENCIES_HZ, LIMITER_SETTINGS, WEB_AUDIO_CAPABILITIES,
  audioModePatch, crossfadeGains, crossfadeStartPoint, describeAudioQualityLayers, editCustomEqPresets, equalizerPeakBoostDb,
  equalizerResponseDb, equalizerSettingsPatch, legacyBandsToTen, listEqPresets, loudnessPrefsFromConfig, resolveAudioProcessingChain,
  resolveEqualizer, resolveLoudnessGain, resolveStreamQuality, sourceLosslessness, tenBandsToLegacy,
} from '../src/core/musicAudioProcessing';
import { WebAudioProcessingGraph, compressorMakeupDb } from '../src/core/musicAudioGraph';
import { DEFAULT_MUSIC_CONFIG, createDefaultSettings } from '../src/core/db';
import * as navidrome from '../src/core/navidrome';
import { buildListeningDashboardReport, musicAnalytics } from '../src/core/musicAnalytics';
import { musicRatings } from '../src/core/musicRatings';
import { offlineMusicDb, offlineMusicManager } from '../src/core/offlineMusic';
import { musicPlayer } from '../src/core/musicPlayer';
import type { ArtistCreditPolicy } from '../src/core/musicArtistCredits';
import type { MusicConfig } from '../src/core/types';
import type { NavidromeTrack } from '../src/core/navidrome';

const cfg = (patch: Partial<MusicConfig> = {}): MusicConfig => ({ ...DEFAULT_MUSIC_CONFIG, ...patch });

describe('Prompt 1.10B equalizer', () => {
  it('ships ten documented built-in presets without excessive gain', () => {
    expect(BUILT_IN_EQ10_PRESETS.map((p) => p.name)).toEqual(['Flat', 'Bass Boost', 'Treble Boost', 'Vocal Clarity', 'Acoustic', 'Classical',
      'Electronic', 'Rock', 'Pop', 'Jazz']);
    for (const preset of BUILT_IN_EQ10_PRESETS) {
      expect(preset.bandsDb).toHaveLength(10);
      expect(Math.max(...preset.bandsDb)).toBeLessThanOrEqual(6);
      expect(Math.min(...preset.bandsDb)).toBeGreaterThanOrEqual(-6);
    }
    expect(EQ10_FREQUENCIES_HZ).toEqual([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
  });

  it('migrates five-band settings, writes a five-band mirror, and notices edits made by an older version', () => {
    const legacy = cfg({ eqEnabled: true, eqPreset: 'bass_boost', eqBandsDb: [5, 3, 0, -1, 1] });
    const migrated = resolveEqualizer(legacy);
    expect(migrated.migratedFromLegacy).toBe(true);
    expect(migrated.presetId).toBe('custom');
    expect(migrated.bandsDb[0]).toBe(5);
    expect(tenBandsToLegacy(migrated.bandsDb)).toEqual([5, 3, 0, -1, 1]);
    expect(tenBandsToLegacy(legacyBandsToTen([4, 2, 0, 1, 3]))).toEqual([4, 2, 0, 1, 3]);

    const patch = equalizerSettingsPatch({ enabled: true, presetId: 'treble_boost', bandsDb: BUILT_IN_EQ10_PRESETS[2].bandsDb, preampDb: -2 });
    const saved = cfg({ ...legacy, ...patch });
    expect(resolveEqualizer(saved)).toMatchObject({ presetId: 'treble_boost', preampDb: -2, migratedFromLegacy: false });
    expect(saved.eqBandsDb).toEqual(saved.eqLegacyMirror);
    // 5.0.20 after a rollback changes only eqBandsDb; returning to 5.0.21 honours that newer edit.
    const editedByOld = cfg({ ...saved, eqBandsDb: [6, 0, 0, 0, 0] });
    const reread = resolveEqualizer(editedByOld);
    expect(reread.migratedFromLegacy).toBe(true);
    expect(reread.bandsDb[0]).toBe(6);
    expect(reread.preampDb).toBe(-2);
    // Malformed values are clamped or ignored instead of reaching a filter.
    expect(resolveEqualizer(cfg({ eqBands10Db: [99, -99, NaN, 0, 0, 0, 0, 0, 0, 0] as number[], eqLegacyMirror: [0, 0, 0, 0, 0] })).bandsDb.slice(0, 3)).toEqual([12, -12, 0]);
  });

  it('computes the real filter response and offsets every boost with clipping protection', () => {
    const single = EQ10_FREQUENCIES_HZ.map((_, i) => (i === 5 ? 6 : 0));
    expect(equalizerResponseDb(single, 1000)).toBeCloseTo(6, 6);
    expect(Math.abs(equalizerResponseDb(single, 31))).toBeLessThan(0.1);
    expect(equalizerPeakBoostDb(EQ10_FREQUENCIES_HZ.map(() => 0))).toBe(0);
    const allUp = EQ10_FREQUENCIES_HZ.map(() => 6);
    const peak = equalizerPeakBoostDb(allUp);
    expect(peak).toBeGreaterThan(6);
    expect(peak).toBeLessThan(12);
    const chain = resolveAudioProcessingChain(cfg({ ...equalizerSettingsPatch({ enabled: true, presetId: 'custom', bandsDb: allUp, preampDb: 2 }) }));
    expect(chain.headroomDb).toBeCloseTo(-(2 + peak), 2);
    const unprotected = resolveAudioProcessingChain(cfg({ ...equalizerSettingsPatch({ enabled: true, presetId: 'custom', bandsDb: allUp, preampDb: 2 }), clippingProtection: false }));
    expect(unprotected.headroomDb).toBe(0);
    const cut = resolveAudioProcessingChain(cfg({ ...equalizerSettingsPatch({ enabled: true, presetId: 'custom', bandsDb: EQ10_FREQUENCIES_HZ.map(() => -6), preampDb: 0 }) }));
    expect(cut.headroomDb).toBe(0);
  });

  it('saves, renames, updates and deletes custom presets but never built-in ones', () => {
    let list = editCustomEqPresets([], { action: 'save', name: ' Night ', bandsDb: [1, 2, 3, 4, 5, 6, 5, 4, 3, 2], preampDb: -3, now: 't1' });
    expect(list).toHaveLength(1);
    const id = list[0].id;
    list = editCustomEqPresets(list, { action: 'rename', id, name: 'Late night', now: 't2' });
    list = editCustomEqPresets(list, { action: 'update', id, bandsDb: EQ10_FREQUENCIES_HZ.map(() => 1), preampDb: -1, now: 't3' });
    expect(list[0]).toMatchObject({ name: 'Late night', preampDb: -1, updatedAt: 't3' });
    expect(listEqPresets(cfg({ eqCustomPresets: list })).map((p) => p.name)).toContain('Late night');
    expect(() => editCustomEqPresets(list, { action: 'delete', id: 'flat' })).toThrow(/Built-in/);
    expect(() => editCustomEqPresets(list, { action: 'save', name: 'Rock', bandsDb: [], preampDb: 0 })).toThrow(/built-in/);
    expect(() => editCustomEqPresets(list, { action: 'rename', id, name: '   ' })).toThrow(/name/);
    expect(editCustomEqPresets(list, { action: 'delete', id })).toEqual([]);
  });
});

describe('Prompt 1.10B loudness', () => {
  const t = (patch: Partial<NavidromeTrack>) => ({ replayGainTrackDb: null, replayGainAlbumDb: null, replayGainTrackPeak: null, replayGainAlbumPeak: null, ...patch });
  const prefs = (patch: Partial<ReturnType<typeof loudnessPrefsFromConfig>> = {}) => ({ mode: 'custom' as const, replayGainMode: 'track' as const, normalize: false, targetLufs: -18, ...patch });

  it('applies track or album ReplayGain with the documented fallbacks and never invents gain', () => {
    const both = t({ replayGainTrackDb: -6, replayGainAlbumDb: -4, replayGainTrackPeak: 0.9, replayGainAlbumPeak: 0.95 });
    expect(resolveLoudnessGain(both, prefs()).gainDb).toBe(-6);
    expect(resolveLoudnessGain(both, prefs({ replayGainMode: 'album' })).gainDb).toBe(-4);
    expect(resolveLoudnessGain(t({ replayGainAlbumDb: -3 }), prefs()).source).toBe('album');
    expect(resolveLoudnessGain(t({ replayGainTrackDb: -5 }), prefs({ replayGainMode: 'album' })).source).toBe('track');
    const missing = resolveLoudnessGain(t({}), prefs({ normalize: true }));
    expect(missing).toMatchObject({ gainDb: 0, linear: 1, source: 'none' });
    expect(missing.note).toMatch(/original level/);
    expect(resolveLoudnessGain(both, prefs({ replayGainMode: 'off' }))).toMatchObject({ gainDb: 0, stage: 'off' });
  });

  it('normalizes to the target as one stage, holds gain below the peak, and is bypassed by Pure Audio', () => {
    const quiet = t({ replayGainTrackDb: 2, replayGainTrackPeak: 0.5 });
    const n14 = resolveLoudnessGain(quiet, prefs({ normalize: true, targetLufs: -14 }));
    expect(n14.stage).toBe('normalization');
    expect(n14.gainDb).toBeCloseTo(Math.min(6, 20 * Math.log10(0.98 / 0.5)), 2);
    expect(n14.peakLimited).toBe(true);
    // Normalization replaces ReplayGain: -18 LUFS target equals plain ReplayGain, so the gain is never applied twice.
    const loud = t({ replayGainTrackDb: -7, replayGainTrackPeak: 1 });
    expect(resolveLoudnessGain(loud, prefs({ normalize: true, targetLufs: -18 })).gainDb).toBe(resolveLoudnessGain(loud, prefs()).gainDb);
    expect(resolveLoudnessGain(loud, prefs({ normalize: true, targetLufs: -23 })).gainDb).toBe(-12);
    // Without peak data a positive gain is never applied.
    expect(resolveLoudnessGain(t({ replayGainTrackDb: 4 }), prefs()).gainDb).toBeLessThanOrEqual(0);
    expect(resolveLoudnessGain(loud, prefs({ mode: 'pure', normalize: true }))).toMatchObject({ gainDb: 0, stage: 'bypassed' });
  });

  it('keeps the Android service formula in step with the shared one', () => {
    const java = readFileSync('android-native/PlanadayMediaService.java', 'utf8');
    expect(java).toContain('float offset = normalize ? targetLufs + 18f : 0f;');
    expect(java).toContain('Math.max(-24f, Math.min(12f, gain + offset))');
    expect(java).toContain('20.0 * Math.log10(0.98 / Math.max(peak, 1e-6))');
    expect(java).toContain('boolean useAlbum = "album".equals(rgMode) ? hasAlbum : !hasTrack;');
  });
});

describe('Prompt 1.10B Pure and Custom Audio', () => {
  const custom = cfg({
    ...equalizerSettingsPatch({ enabled: true, presetId: 'rock', bandsDb: BUILT_IN_EQ10_PRESETS[7].bandsDb, preampDb: 1 }),
    compressorEnabled: true, compressorStrength: 'light', limiterEnabled: true, crossfadeSec: 6, normalizeVolume: true, normalizationTargetLufs: -14,
  });

  it('bypasses every optional stage in Pure Audio and restores the untouched Custom settings', () => {
    const pure = cfg({ ...custom, ...audioModePatch('pure') });
    const chain = resolveAudioProcessingChain(pure);
    expect(chain).toMatchObject({ mode: 'pure', eqEnabled: false, preampDb: 0, headroomDb: 0, compressor: null, limiter: null, crossfadeSec: 0, speedLocked: true, processing: false });
    for (const id of ['loudness', 'preamp', 'equalizer', 'clipping', 'compressor', 'limiter', 'crossfade', 'speed']) {
      expect(chain.stages.find((s) => s.id === id)?.state).toBe('bypassed');
    }
    expect(chain.stages.find((s) => s.id === 'gapless')?.state).toBe('active');
    expect(resolveLoudnessGain({ replayGainTrackDb: -9, replayGainTrackPeak: 1 }, loudnessPrefsFromConfig(pure)).gainDb).toBe(0);
    // Switching back changes only the mode.
    const back = cfg({ ...pure, ...audioModePatch('custom') });
    expect({ ...back, audioMode: undefined }).toEqual({ ...custom, audioMode: undefined });
    const restored = resolveAudioProcessingChain(back);
    expect(restored).toMatchObject({ mode: 'custom', eqEnabled: true, preampDb: 1, crossfadeSec: 6, speedLocked: false, processing: true });
    expect(restored.compressor).toEqual(COMPRESSOR_PRESETS.light);
    expect(restored.limiter).toEqual(LIMITER_SETTINGS);
  });

  it('reports Android limits honestly instead of offering nonfunctional controls', () => {
    const android = resolveAudioProcessingChain(custom, ANDROID_DYNAMICS_CAPABILITIES);
    expect(android.crossfadeSec).toBe(0);
    expect(android.stages.find((s) => s.id === 'crossfade')).toMatchObject({ state: 'unsupported' });
    const legacyDevice = resolveAudioProcessingChain(custom, { ...ANDROID_DYNAMICS_CAPABILITIES, tenBandEqualizer: false, equalizerBands: 5, compressor: false, limiter: false, positiveGain: false });
    expect(legacyDevice.compressor).toBeNull();
    expect(legacyDevice.preampDb).toBe(0);
    expect(legacyDevice.stages.find((s) => s.id === 'compressor')?.state).toBe('unsupported');
    expect(legacyDevice.stages.find((s) => s.id === 'equalizer')?.label).toBe('5-band device equalizer');
    expect(resolveAudioProcessingChain(custom, WEB_AUDIO_CAPABILITIES).crossfadeSec).toBe(6);
  });
});

describe('Prompt 1.10B stream quality and quality information', () => {
  it('chooses route-specific quality without changing settings, and Pure Audio requests the original', () => {
    const config = cfg({ streamQuality: 'high_320', streamQualityByRoute: { mobile: 'saver_128', tailscale: 'balanced_192' } });
    const frozen = JSON.stringify(config);
    expect(resolveStreamQuality(config, { onMobileData: false, viaTailscale: false })).toMatchObject({ quality: 'high_320', reason: 'Default quality' });
    expect(resolveStreamQuality(config, { onMobileData: true, viaTailscale: false })).toMatchObject({ quality: 'saver_128', reason: 'Mobile data rule' });
    expect(resolveStreamQuality(config, { onMobileData: false, viaTailscale: true })).toMatchObject({ quality: 'balanced_192', reason: 'Tailscale rule' });
    expect(resolveStreamQuality(config, { onMobileData: true, viaTailscale: true }).quality).toBe('saver_128');
    expect(resolveStreamQuality({ ...config, audioMode: 'pure' }, { onMobileData: true, viaTailscale: true })).toMatchObject({ quality: 'original', forcedByPure: true });
    expect(resolveStreamQuality(cfg({ streamQuality: 'bogus' as never }), { onMobileData: false, viaTailscale: false }).quality).toBe('original');
    expect(JSON.stringify(config)).toBe(frozen);
  });

  it('separates the six quality layers and never fabricates hardware details', () => {
    expect(sourceLosslessness({ suffix: 'flac' })).toBe('lossless');
    expect(sourceLosslessness({ suffix: 'm4a' })).toBe('unknown');
    expect(sourceLosslessness({ suffix: 'm4a', bitDepth: 24 })).toBe('lossless');
    expect(sourceLosslessness({ suffix: 'mp3' })).toBe('lossy');
    const chain = resolveAudioProcessingChain(cfg({ audioMode: 'pure' }));
    const layers = describeAudioQualityLayers({
      track: { suffix: 'flac', bitDepth: 24, samplingRate: 96000, channelCount: 2 }, offline: false,
      quality: { quality: 'original', reason: 'Pure Audio requests the original file', forcedByPure: true }, qualityLabel: 'Original',
      chain, platform: 'android', decoderFormat: null, outputDevice: null,
    });
    expect(layers.map((l) => l.id)).toEqual(['source', 'delivery', 'decoded', 'processing', 'os', 'hardware']);
    expect(layers[0].value).toContain('24-bit · 96.0 kHz · 2 ch · lossless');
    expect(layers[1].value).toBe('Original file, not transcoded');
    expect(layers[2].basis).toBe('not_available');
    expect(layers[3].value).toMatch(/^Pure Audio/);
    expect(layers[5]).toMatchObject({ basis: 'not_available' });
    expect(layers[5].value).toMatch(/not guaranteed/);
    const lossy = describeAudioQualityLayers({ track: { suffix: 'mp3', bitRate: 320 }, offline: false, quality: { quality: 'original', reason: 'Default quality', forcedByPure: false },
      qualityLabel: 'Original', chain, platform: 'web', graphSampleRate: 48000 });
    expect(lossy[1].value).toMatch(/lossy original stays lossy/);
    expect(lossy[4]).toMatchObject({ basis: 'measured' });
    // Only a browser that reports Windows is described as using the Windows mixer.
    expect(lossy[4].value).not.toMatch(/Windows/);
    const windows = describeAudioQualityLayers({ track: null, offline: false, quality: { quality: 'original', reason: 'Default quality', forcedByPure: false },
      qualityLabel: 'Original', chain, platform: 'web', graphSampleRate: 48000, windowsHost: true });
    expect(windows[4].value).toBe('Windows shared-mode audio mixer at 48,000 Hz. Exclusive mode is not used.');
    const decoded = (samplingRate?: number) => describeAudioQualityLayers({ track: { suffix: 'flac', samplingRate }, offline: false,
      quality: { quality: 'original', reason: 'Default quality', forcedByPure: false }, qualityLabel: 'Original', chain, platform: 'web', graphSampleRate: 48000 })[2].value;
    expect(decoded(44100)).toBe('Decoded by the browser and resampled from 44,100 Hz to 48,000 Hz for the audio graph');
    expect(decoded(48000)).toMatch(/without resampling/);
    expect(decoded()).toBe('Decoded by the browser; the audio graph runs at 48,000 Hz');
  });
});

describe('Prompt 1.10B dynamics and Web Audio graph', () => {
  it('matches the browser compressor make-up gain so dynamics never raise the level', () => {
    expect(compressorMakeupDb({ thresholdDb: 0, kneeDb: 0, ratio: 1 })).toBe(0);
    // Hard knee: curve(0 dBFS) = T + (0 - T) / R, make-up = 0.6 x its inverse.
    expect(compressorMakeupDb(LIMITER_SETTINGS)).toBeCloseTo(0.6 * (1 - 1 / 20), 4);
    for (const s of Object.values(COMPRESSOR_PRESETS)) {
      const hard = 0.6 * -(s.thresholdDb + -s.thresholdDb / s.ratio);
      expect(compressorMakeupDb(s)).toBeGreaterThan(hard - 2);
      expect(compressorMakeupDb(s)).toBeLessThan(hard + 2);
    }
  });

  it('routes Pure Audio through the direct path and Custom through the processing chain with make-up removed', () => {
    vi.useFakeTimers();
    const ctx = new FakeContext();
    const graph = new WebAudioProcessingGraph(ctx as unknown as BaseAudioContext);
    const source = ctx.createGain();
    const strip = graph.createStrip(source as unknown as AudioNode, 0.5);
    expect(strip.gain.gain.value).toBe(0.5);
    const custom = resolveAudioProcessingChain(cfg({ ...equalizerSettingsPatch({ enabled: true, presetId: 'custom', bandsDb: EQ10_FREQUENCIES_HZ.map((_, i) => (i === 2 ? 4 : 0)), preampDb: 0 }), limiterEnabled: true }));
    graph.apply(custom, 0);
    expect(ctx.gains().filter((g) => g.connections.length).length).toBeGreaterThan(5);
    const filters = ctx.nodes.filter((n) => n.kind === 'biquad');
    expect(filters).toHaveLength(10);
    expect(filters.map((f) => f.gain!.value)).toEqual([0, 0, 4, 0, 0, 0, 0, 0, 0, 0]);
    expect(filters.every((f) => f.type === 'peaking' && f.Q!.value === 1.41)).toBe(true);
    const [, limiter] = ctx.nodes.filter((n) => n.kind === 'compressor');
    expect(limiter.threshold!.value).toBe(-1);
    expect(graph.processing).toBe(true);
    graph.apply(resolveAudioProcessingChain(cfg({ ...custom, audioMode: 'pure', ...equalizerSettingsPatch({ enabled: true, presetId: 'custom', bandsDb: custom.bandsDb, preampDb: 0 }), limiterEnabled: true })), 0);
    expect(graph.processing).toBe(false);
    vi.runAllTimers();
    // After the switch the processing path is detached, so it costs nothing while Pure Audio plays.
    expect(ctx.disconnects.some(([from, to]) => from.kind === 'gain' && to?.kind === 'gain')).toBe(true);
    graph.setStripGain(strip, 0.8, 0);
    expect(strip.restingGain).toBe(0.8);
    vi.useRealTimers();
  });

  it('times crossfades and keeps their power constant', () => {
    expect(crossfadeStartPoint({ durationSec: 200, crossfadeSec: 6, repeatMode: 'off', hasNext: true })).toBe(194);
    expect(crossfadeStartPoint({ durationSec: 200, crossfadeSec: 6, repeatMode: 'one', hasNext: true })).toBeNull();
    expect(crossfadeStartPoint({ durationSec: 15, crossfadeSec: 6, repeatMode: 'all', hasNext: true })).toBeNull();
    expect(crossfadeStartPoint({ durationSec: 200, crossfadeSec: 0, repeatMode: 'off', hasNext: true })).toBeNull();
    expect(crossfadeStartPoint({ durationSec: 200, crossfadeSec: 6, repeatMode: 'off', hasNext: false })).toBeNull();
    for (let p = 0; p <= 1; p += 0.125) {
      const g = crossfadeGains(p);
      expect(g.outgoing ** 2 + g.incoming ** 2).toBeCloseTo(1, 12);
    }
  });
});

describe('Prompt 1.10B crossfade overlap accounting', () => {
  beforeEach(async () => {
    await offlineMusicDb.listeningEvents.clear();
    musicAnalytics.__resetForTests();
    musicRatings.__resetForTests();
  });

  it('never counts overlapping seconds twice, keeps completion and works with every allocation policy', async () => {
    const scope = 'local_primary';
    const mk = (id: string, credits: NavidromeTrack['artistCredits'], durationSec = 120): NavidromeTrack =>
      ({ id, serverId: 'xf', title: id, album: 'A', artist: credits![0].name, artistCredits: credits, durationSec }) as NavidromeTrack;
    const a = mk('a', [{ name: 'Lead', role: 'lead' }, { name: 'Guest', role: 'featured' }]);
    const b = mk('b', [{ name: 'Solo', role: 'lead' }]);
    const t0 = Date.UTC(2026, 10, 20, 12);
    const fade = 6;
    await musicAnalytics.startTrackSession({ profileScope: scope, track: a, offline: true, startPositionSec: 0, playing: true, source: 'planaday_web', nowMs: t0 });
    for (let s = 1; s <= 120 - fade; s++) musicAnalytics.onProgressTick(s, 120, t0 + s * 1000);
    // Crossfade starts at 114 s: A ends there (auto-ended), B starts while A fades out over the next 6 s.
    const fadeStart = t0 + (120 - fade) * 1000;
    await musicAnalytics.finalizeActiveSession('auto_ended', fadeStart, 120 - fade);
    await musicAnalytics.startTrackSession({ profileScope: scope, track: b, offline: true, startPositionSec: 0, playing: true, source: 'planaday_web', previousEndReason: 'auto_ended', nowMs: fadeStart });
    for (let s = 1; s <= 120; s++) musicAnalytics.onProgressTick(s, 120, fadeStart + s * 1000);
    await musicAnalytics.finalizeActiveSession('auto_ended', fadeStart + 120_000, 120);

    const events = await offlineMusicDb.listeningEvents.toArray();
    expect(events).toHaveLength(2);
    const byId = Object.fromEntries(events.map((e) => [e.trackId, e]));
    expect(byId.a.completedPlay).toBe(true);
    expect(byId.a.skipped).toBe(false);
    expect(byId.a.listenedSec).toBeCloseTo(114, 0);
    expect(byId.b.listenedSec).toBeCloseTo(120, 0);
    const wallSec = (fadeStart + 120_000 - t0) / 1000;
    const total = events.reduce((sum, e) => sum + e.listenedSec, 0);
    expect(total).toBeLessThanOrEqual(wallSec + 0.5);

    const policies: ArtistCreditPolicy[] = [{ mode: 'all', allocation: 'full' }, { mode: 'all', allocation: 'equal' }, { mode: 'all', allocation: 'role_weighted' }];
    const artistTotals: number[] = [];
    for (const artistPolicy of policies) {
      const report = await buildListeningDashboardReport({ profileScope: scope, artistPolicy });
      expect(report.totalListenedSec).toBeCloseTo(total, 1);
      artistTotals.push(report.topArtists.reduce((sum, r) => sum + r.totalListenedSec, 0));
    }
    // Full Credit intentionally gives each credited artist the whole listen; the split policies add up to the global time.
    expect(artistTotals[0]).toBeGreaterThan(total);
    expect(artistTotals[1]).toBeCloseTo(total, 0);
    expect(artistTotals[2]).toBeCloseTo(total, 0);
  });

  // Level 2 accelerated endurance: simulated clock and progress ticks, not continuous decoding or battery measurement.
  it.each([0.5, 2, 8, 24])('keeps crossfaded listening time within the wall clock over %s simulated hours', async (hours) => {
    const scope = 'local_primary';
    const trackSec = 240;
    const fade = 8;
    const tick = 8;
    const credits: Array<NonNullable<NavidromeTrack['artistCredits']>> = [
      [{ name: 'Lead', role: 'lead' }, { name: 'Guest', role: 'featured' }],
      [{ name: 'Solo', role: 'lead' }],
      [{ name: 'Lead', role: 'lead' }, { name: 'Partner', role: 'lead' }, { name: 'Guest', role: 'featured' }],
    ];
    const t0 = Date.UTC(2026, 10, 21, 0);
    const tracks = Math.ceil((hours * 3600 - fade) / (trackSec - fade));
    let now = t0;
    for (let i = 0; i < tracks; i++) {
      const c = credits[i % credits.length];
      const track = { id: `xf-${i % 11}`, serverId: 'xf', title: `Tone ${i % 11}`, album: 'A', artist: c[0].name, artistCredits: c, durationSec: trackSec } as NavidromeTrack;
      const last = i === tracks - 1;
      await musicAnalytics.startTrackSession({ profileScope: scope, track, offline: i % 2 === 0, startPositionSec: 0, playing: true, source: 'planaday_web',
        previousEndReason: i === 0 ? undefined : 'auto_ended', nowMs: now });
      const end = last ? trackSec : trackSec - fade;
      for (let s = tick; s <= end; s += tick) musicAnalytics.onProgressTick(s, trackSec, now + s * 1000);
      now += end * 1000;
      await musicAnalytics.finalizeActiveSession('auto_ended', now, end);
    }
    const events = await offlineMusicDb.listeningEvents.where('profileScope').equals(scope).toArray();
    expect(events).toHaveLength(tracks);
    const wallSec = (now - t0) / 1000;
    const total = events.reduce((sum, e) => sum + e.listenedSec, 0);
    expect(total).toBeLessThanOrEqual(wallSec + 0.5);
    expect(total).toBeCloseTo(wallSec, 0);
    expect(events.every((e) => e.completedPlay && !e.skipped)).toBe(true);
    const totals: number[] = [];
    for (const artistPolicy of [{ mode: 'all', allocation: 'full' }, { mode: 'all', allocation: 'equal' }, { mode: 'all', allocation: 'role_weighted' }] as ArtistCreditPolicy[]) {
      const report = await buildListeningDashboardReport({ profileScope: scope, artistPolicy });
      expect(report.totalListenedSec).toBeCloseTo(total, 0);
      totals.push(report.topArtists.reduce((sum, r) => sum + r.totalListenedSec, 0));
    }
    expect(totals[0]).toBeGreaterThan(total);
    expect(totals[1]).toBeCloseTo(total, 0);
    expect(totals[2]).toBeCloseTo(total, 0);
  }, 180_000);
});

// Minimal Web Audio stand-in that records topology and parameter values.
class FakeParam {
  value: number;
  constructor(v = 0) { this.value = v; }
  cancelScheduledValues() { return this; }
  cancelAndHoldAtTime() { return this; }
  setValueAtTime(v: number) { this.value = v; return this; }
  setTargetAtTime(v: number) { this.value = v; return this; }
  setValueCurveAtTime(curve: Float32Array) { this.value = curve[curve.length - 1]; return this; }
}
class FakeNode {
  connections: FakeNode[] = [];
  type?: string;
  gain?: FakeParam;
  frequency?: FakeParam;
  Q?: FakeParam;
  threshold?: FakeParam;
  knee?: FakeParam;
  ratio?: FakeParam;
  attack?: FakeParam;
  release?: FakeParam;
  fftSize = 0;
  constructor(readonly kind: string, private ctx: FakeContext) { ctx.nodes.push(this); }
  connect(to: FakeNode) { this.connections.push(to); return to; }
  disconnect(to?: FakeNode) {
    this.ctx.disconnects.push([this, to]);
    this.connections = to ? this.connections.filter((c) => c !== to) : [];
  }
}
class FakeContext {
  nodes: FakeNode[] = [];
  disconnects: Array<[FakeNode, FakeNode | undefined]> = [];
  currentTime = 0;
  sampleRate = 48000;
  destination = new FakeNode('destination', this);
  createGain() { const n = new FakeNode('gain', this); n.gain = new FakeParam(1); return n; }
  createBiquadFilter() { const n = new FakeNode('biquad', this); n.gain = new FakeParam(0); n.frequency = new FakeParam(350); n.Q = new FakeParam(1); return n; }
  createDynamicsCompressor() {
    const n = new FakeNode('compressor', this);
    n.threshold = new FakeParam(-24); n.knee = new FakeParam(30); n.ratio = new FakeParam(12); n.attack = new FakeParam(0.003); n.release = new FakeParam(0.25);
    return n;
  }
  createAnalyser() { return new FakeNode('analyser', this); }
  gains() { return this.nodes.filter((n) => n.kind === 'gain'); }
}

describe('Prompt 1.10B web playback start position', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    musicPlayer.__resetForTests();
  });

  it('keeps the requested start position when a playing element loads a new source', async () => {
    vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockImplementation(async (_scope, _server, id) => `file:///music/${id}.wav`);
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const first = { id: 'first', serverId: 'test', title: 'First', artist: 'Test', album: '', durationSec: 60 };
    const second = { ...first, id: 'second', title: 'Second' };
    await musicPlayer.playQueue([first], 0, true);
    const el = (musicPlayer as unknown as { htmlAudio: HTMLAudioElement }).htmlAudio;
    let readyState = 4;
    let currentTime = 30;
    Object.defineProperty(el, 'readyState', { configurable: true, get: () => readyState });
    Object.defineProperty(el, 'currentTime', { configurable: true, get: () => currentTime, set: (v: number) => { currentTime = v; } });

    await musicPlayer.playQueue([first, second], 1, true, { startPositionSec: 42 });
    expect((musicPlayer as unknown as { htmlAudio: HTMLAudioElement }).htmlAudio).toBe(el);
    // Chromium's load algorithm: the old position is dropped and reported before the new metadata arrives.
    readyState = 0;
    currentTime = 0;
    el.dispatchEvent(new Event('emptied'));
    el.dispatchEvent(new Event('timeupdate'));
    expect(musicPlayer.getSnapshot().positionSec).toBe(42);
    readyState = 1;
    el.dispatchEvent(new Event('loadedmetadata'));
    expect(currentTime).toBe(42);
    readyState = 4;
    currentTime = 42.25;
    el.dispatchEvent(new Event('timeupdate'));
    expect(musicPlayer.getSnapshot()).toMatchObject({ positionSec: 42.25, currentTrack: expect.objectContaining({ id: 'second' }) });
  });
});

describe('Prompt 1.10B original files this browser cannot decode', () => {
  const server = { id: 'decode-fixture', name: 'Fixture', localUrl: 'http://127.0.0.1:1', remoteUrl: '', username: 'fixture', authMode: 'token' as const, useServerProxy: false };
  const track = { id: 'lossless', serverId: server.id, title: 'Lossless', artist: 'Test', album: '', durationSec: 60, suffix: 'flac', bitDepth: 24 };

  beforeEach(() => {
    vi.restoreAllMocks();
    musicPlayer.__resetForTests();
  });

  async function startUndecodable(originalFallback: 'transcode' | 'stop') {
    const settings = createDefaultSettings();
    musicPlayer.setContext(server, { ...settings, musicConfig: { ...settings.musicConfig!, streamQuality: 'original', originalFallback } }, 'local_primary');
    vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockResolvedValue('');
    const resolveUrl = vi.spyOn(navidrome, 'resolveNavidromeMediaUrl').mockImplementation(async (_srv, _endpoint, params) =>
      `http://127.0.0.1:1/rest/stream.view?id=${params.id}&format=${params.format}${params.maxBitRate ? `&maxBitRate=${params.maxBitRate}` : ''}`);
    let rejectPlay: (reason: unknown) => void = () => undefined;
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectPlay = reject; }))
      .mockResolvedValue(undefined);
    vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const started = musicPlayer.playQueue([track], 0, true);
    const el = await vi.waitFor(() => {
      const current = (musicPlayer as unknown as { htmlAudio: HTMLAudioElement | null }).htmlAudio;
      expect(current?.src).toContain('format=raw');
      return current!;
    });
    // Chromium: the element reports the unsupported source, then rejects the pending play() call.
    Object.defineProperty(el, 'error', { configurable: true, value: { code: 4 } });
    el.dispatchEvent(new Event('error'));
    rejectPlay(new DOMException('The element has no supported sources.', 'NotSupportedError'));
    await started;
    return { el, resolveUrl };
  }

  it('replaces it with a labelled 320 kbps transcode', async () => {
    const { el, resolveUrl } = await startUndecodable('transcode');
    await vi.waitFor(() => expect(el.src).toContain('maxBitRate=320'));
    expect(resolveUrl).toHaveBeenLastCalledWith(server, 'stream', { id: 'lossless', format: 'mp3', maxBitRate: 320 }, expect.anything());
    expect(musicPlayer.getAudioDiagnostics().quality).toMatchObject({ requested: 'high_320', fallback: true });
    expect(musicPlayer.getSnapshot().pipelineInfo).toMatch(/original not decodable here/);
    expect(musicPlayer.getAudioQualityLayers()[1].value).toMatch(/because the original could not be decoded here/);
  });

  it('stops with an explanation when the fallback is turned off', async () => {
    const { resolveUrl } = await startUndecodable('stop');
    expect(resolveUrl).toHaveBeenCalledTimes(1);
    expect(musicPlayer.getSnapshot()).toMatchObject({ playing: false, error: expect.stringMatching(/cannot be decoded on this device/) });
  });
});

describe('Prompt 1.10B diagnostics accuracy regressions (5.0.22)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    musicPlayer.__resetForTests();
  });

  it('clears crossfade inProgress and notifies subscribers when a crossfade tail ends', () => {
    vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const el = document.createElement('audio');
    const timer = setTimeout(() => undefined, 60_000);
    (musicPlayer as unknown as { crossfadeTail: { el: HTMLAudioElement; timer: ReturnType<typeof setTimeout>; objectUrl: string | null } | null }).crossfadeTail = {
      el, timer, objectUrl: null,
    };
    expect(musicPlayer.getAudioDiagnostics().crossfade.inProgress).toBe(true);
    let notified = 0;
    const unsub = musicPlayer.subscribe(() => { notified++; });
    try {
      (musicPlayer as unknown as { cancelCrossfadeTail: (fadeSec?: number) => void }).cancelCrossfadeTail(0);
      expect(musicPlayer.getAudioDiagnostics().crossfade.inProgress).toBe(false);
      expect(notified).toBeGreaterThan(0);
    } finally {
      unsub();
    }
  });

  it('refreshes Android native processingActive on Pure/Custom toggle and records native stream quality', async () => {
    let pureState = false;
    const nativeMock = {
      setQueue: vi.fn(async () => ({ ok: true, count: 1 })),
      appendQueueItems: vi.fn(async () => ({ ok: true, count: 0 })),
      getState: vi.fn(async () => ({ playing: true, buffering: false, ended: false, playWhenReady: true, positionMs: 0, durationMs: 60000 })),
      pause: vi.fn(async () => ({ ok: true })),
      setVolume: vi.fn(async () => ({ ok: true })),
      setPlaybackSpeed: vi.fn(async () => ({ ok: true })),
      setRepeatMode: vi.fn(async () => ({ ok: true })),
      updateTrackActions: vi.fn(async () => ({ ok: true })),
      updateTrackArtwork: vi.fn(async () => ({ ok: true, updated: true })),
      readPlaybackJournal: vi.fn(async () => ({ events: [] })),
      acknowledgePlaybackJournal: vi.fn(async () => ({ ok: true })),
      setAudioProcessing: vi.fn(async (opts: { mode: string }) => {
        pureState = opts.mode === 'pure';
        return { ok: true };
      }),
      getAudioOutputInfo: vi.fn(async () => ({
        sdk: 36,
        dynamicsProcessing: true,
        processingActive: !pureState,
        deviceEqualizerBands: 0,
        loudnessDb: 0,
        pureAudio: pureState,
        decoderFormat: 'audio/raw · 44100 Hz · 2ch',
        outputDevice: 'Phone speaker',
      })),
    };
    const cap = (window as unknown as { Capacitor?: Record<string, unknown> });
    const prevCap = cap.Capacitor;
    cap.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: { PlanadayMedia: nativeMock },
    };
    try {
      const server = { id: 'and-fixture', name: 'Fixture', localUrl: 'http://127.0.0.1:1', remoteUrl: '', username: 'fixture', authMode: 'token' as const, useServerProxy: false };
      const track = { id: 't1', serverId: server.id, title: 'Tone A', artist: 'Test', album: '', durationSec: 60, suffix: 'wav' };
      vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockResolvedValue('');
      vi.spyOn(navidrome, 'resolveNavidromeMediaUrl').mockResolvedValue('http://127.0.0.1:1/rest/stream.view?id=t1&format=raw');
      const settings = createDefaultSettings();
      musicPlayer.setContext(server, { ...settings, musicConfig: { ...settings.musicConfig!, audioMode: 'custom', eqEnabled: true, eqBands10Db: [4, 3, 1, -1, -1, 0, 2, 3, 3, 3] } }, 'local_primary');
      await musicPlayer.playQueue([track], 0, true);
      await vi.waitFor(() => expect(musicPlayer.getAudioDiagnostics().native?.processingActive).toBe(true));
      expect(musicPlayer.getAudioDiagnostics().quality).toMatchObject({ requested: 'original', fallback: false });
      expect(musicPlayer.getAudioDiagnostics().native?.decoderFormat).toBe('audio/raw · 44100 Hz · 2ch');

      // Switch to Pure Audio: diagnostics must refresh processingActive -> false and path -> Android direct
      musicPlayer.setContext(server, { ...settings, musicConfig: { ...settings.musicConfig!, audioMode: 'pure', eqEnabled: true, eqBands10Db: [4, 3, 1, -1, -1, 0, 2, 3, 3, 3] } }, 'local_primary');
      await vi.waitFor(() => expect(musicPlayer.getAudioDiagnostics().native?.processingActive).toBe(false));
      expect(musicPlayer.getAudioDiagnostics().path).toBe('Android direct');

      // Switch back to Custom Audio: diagnostics must refresh processingActive -> true
      musicPlayer.setContext(server, { ...settings, musicConfig: { ...settings.musicConfig!, audioMode: 'custom', eqEnabled: true, eqBands10Db: [4, 3, 1, -1, -1, 0, 2, 3, 3, 3] } }, 'local_primary');
      await vi.waitFor(() => expect(musicPlayer.getAudioDiagnostics().native?.processingActive).toBe(true));
      expect(musicPlayer.getAudioDiagnostics().path).toBe('Android DynamicsProcessing');
    } finally {
      cap.Capacitor = prevCap;
    }
  });
});
