/**
 * Prompt 1.10B: sound and quality settings shared by Music settings and the expanded player. Every control drives the
 * real processing chain (musicAudioProcessing.ts); controls a platform cannot apply say so instead of pretending.
 */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { musicPlayer } from '../../core/musicPlayer';
import {
  BUILT_IN_EQ10_PRESETS, CROSSFADE_MAX_SEC, EQ10_FREQUENCIES_HZ, EQ_BAND_LIMIT_DB, NORMALIZATION_TARGETS_LUFS, PREAMP_MAX_DB, PREAMP_MIN_DB,
  editCustomEqPresets, equalizerSettingsPatch, listEqPresets, resolveEqualizer, type AudioQualityLayer,
} from '../../core/musicAudioProcessing';
import type { MusicConfig, MusicStreamQuality } from '../../core/types';
import { MusicPerformanceSettings } from './MusicPerformanceSettings';
import { MusicPlayerCustomization } from './MusicPlayerCustomization';

type Patch = (patch: Partial<MusicConfig>) => void;

const QUALITY_OPTIONS: Array<[MusicStreamQuality, string]> = [
  ['original', 'Original quality (lossless when the file is lossless)'],
  ['high_320', 'High (320 kbps MP3)'],
  ['balanced_192', 'Balanced (192 kbps MP3)'],
  ['saver_128', 'Data saver (128 kbps MP3)'],
  ['opus_96', 'Bandwidth saver (96 kbps Opus)'],
];

const bandLabel = (hz: number) => (hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`);
const signedDb = (db: number) => `${db > 0 ? '+' : ''}${Number(db.toFixed(1))} dB`;

function useChain(musicCfg: MusicConfig) {
  useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  return musicPlayer.getAudioProcessingChain(musicCfg);
}

export function AudioModeSwitch({ musicCfg, onPatch }: { musicCfg: MusicConfig; onPatch: Patch }) {
  const pure = musicCfg.audioMode === 'pure';
  return (
    <fieldset className="dp-stack" style={{ gap: '0.3rem', border: 0, padding: 0, margin: 0 }}>
      <legend className="visually-hidden">Listening mode</legend>
      <div className="dp-row" role="radiogroup" aria-label="Listening mode" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
        {([['custom', 'Custom Audio'], ['pure', 'Pure Audio']] as const).map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={(id === 'pure') === pure}
            className={`dp-btn dp-btn-sm ${(id === 'pure') === pure ? 'dp-btn-primary' : ''}`}
            onClick={() => onPatch({ audioMode: id })}>
            {label}
          </button>
        ))}
      </div>
      <small className="dp-muted">
        {pure
          ? 'Pure Audio plays the original stream at 1x without equalizer, ReplayGain, normalization, preamp, compression, limiting or crossfade. Your Custom settings are kept. The operating system and output device may still resample or process audio, so this is not a bit-perfect guarantee.'
          : 'Custom Audio applies the equalizer, loudness and dynamics settings you choose below.'}
      </small>
    </fieldset>
  );
}

/** Ten-band equalizer with preamp and presets. Moving a slider previews live; the setting is saved when you stop. */
export function EqualizerEditor({ musicCfg, onPatch }: { musicCfg: MusicConfig; onPatch: Patch }) {
  const saved = useMemo(() => resolveEqualizer(musicCfg), [musicCfg]);
  const [draft, setDraft] = useState(saved);
  const [presetName, setPresetName] = useState('');
  const [message, setMessage] = useState('');
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useChain({ ...musicCfg, ...equalizerSettingsPatch(draft) });
  useEffect(() => setDraft(saved), [saved]);
  useEffect(() => () => {
    if (commitTimer.current) clearTimeout(commitTimer.current);
    musicPlayer.previewAudioSettings(null);
  }, []);
  const presets = listEqPresets(musicCfg);
  const selected = presets.find((p) => p.id === draft.presetId);
  const pure = musicCfg.audioMode === 'pure';
  const caps = chain.stages.find((s) => s.id === 'equalizer');

  const change = (next: typeof draft, immediate = false) => {
    setDraft(next);
    const patch = equalizerSettingsPatch(next);
    musicPlayer.previewAudioSettings(patch);
    if (commitTimer.current) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => onPatch(patch), immediate ? 0 : 350);
  };
  const editPresets = (action: Parameters<typeof editCustomEqPresets>[1], after?: (list: NonNullable<MusicConfig['eqCustomPresets']>) => void) => {
    try {
      const list = editCustomEqPresets(musicCfg.eqCustomPresets, action);
      onPatch({ eqCustomPresets: list });
      after?.(list);
      setMessage('');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'The preset could not be changed.');
    }
  };

  return (
    <div className="dp-stack" style={{ gap: '0.5rem' }} aria-label="Equalizer">
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
        <label className="dp-row" style={{ gap: '0.35rem' }}>
          <input type="checkbox" checked={draft.enabled} disabled={pure} onChange={(e) => change({ ...draft, enabled: e.target.checked }, true)} />
          Equalizer
        </label>
        <label className="dp-row" style={{ gap: '0.35rem' }}>
          Preset
          <select className="dp-input" value={selected ? draft.presetId : 'custom'} disabled={pure} onChange={(e) => {
            const preset = presets.find((p) => p.id === e.target.value);
            if (preset) change({ ...draft, enabled: true, presetId: preset.id, bandsDb: [...preset.bandsDb], preampDb: preset.preampDb }, true);
          }}>
            {!selected && <option value="custom">Custom curve</option>}
            <optgroup label="Built-in">
              {BUILT_IN_EQ10_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
            {presets.some((p) => !p.builtIn) && <optgroup label="Your presets">
              {presets.filter((p) => !p.builtIn).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>}
          </select>
        </label>
        <button type="button" className="dp-btn dp-btn-sm" disabled={pure}
          onClick={() => change({ ...draft, presetId: 'flat', bandsDb: EQ10_FREQUENCIES_HZ.map(() => 0), preampDb: 0 }, true)}>
          Reset to flat
        </button>
      </div>
      {pure && <small className="dp-muted">Pure Audio bypasses the equalizer. Your curve is kept for Custom Audio.</small>}
      {saved.migratedFromLegacy && !pure && <small className="dp-muted">Converted from your earlier five-band settings.</small>}
      {caps?.state === 'unsupported' || (caps && !caps.label.startsWith('Ten')) ? (
        <small className="dp-muted">This device offers {caps.label.toLowerCase()} only, so the ten-band curve is approximated at its bands and the preamp can only lower the level.</small>
      ) : null}
      <div className="dp-music-eq-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(52px, 1fr))', gap: '0.35rem' }}>
        <label className="dp-stack" style={{ gap: '0.2rem', alignItems: 'center' }}>
          <span className="dp-muted" style={{ fontSize: '0.72rem' }}>Preamp</span>
          <input type="range" className="dp-music-slider" min={PREAMP_MIN_DB} max={PREAMP_MAX_DB} step={0.5} value={draft.preampDb} disabled={pure}
            aria-label="Preamp" aria-valuetext={signedDb(draft.preampDb)}
            style={{ '--attr-min': PREAMP_MIN_DB, '--attr-max': PREAMP_MAX_DB, '--control-value': draft.preampDb } as React.CSSProperties}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => change({ ...draft, enabled: true, presetId: 'custom', preampDb: Number(e.target.value) })} />
          <span style={{ fontSize: '0.72rem' }}>{signedDb(draft.preampDb)}</span>
        </label>
        {EQ10_FREQUENCIES_HZ.map((hz, i) => (
          <label key={hz} className="dp-stack" style={{ gap: '0.2rem', alignItems: 'center' }}>
            <span className="dp-muted" style={{ fontSize: '0.72rem' }}>{bandLabel(hz)}</span>
            <input type="range" className="dp-music-slider" min={-EQ_BAND_LIMIT_DB} max={EQ_BAND_LIMIT_DB} step={0.5} value={draft.bandsDb[i]} disabled={pure}
              aria-label={`Equalizer ${bandLabel(hz)}`} aria-valuetext={signedDb(draft.bandsDb[i])}
              style={{ '--attr-min': -EQ_BAND_LIMIT_DB, '--attr-max': EQ_BAND_LIMIT_DB, '--control-value': draft.bandsDb[i] } as React.CSSProperties}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => change({ ...draft, enabled: true, presetId: 'custom', bandsDb: draft.bandsDb.map((v, j) => (j === i ? Number(e.target.value) : v)) })} />
            <span style={{ fontSize: '0.72rem' }}>{signedDb(draft.bandsDb[i])}</span>
          </label>
        ))}
      </div>
      {!pure && draft.enabled && (
        <small className="dp-muted" data-testid="eq-headroom">
          {chain.headroomDb < 0
            ? `Clipping protection lowers the level by ${(-chain.headroomDb).toFixed(1)} dB so these boosts cannot clip.`
            : musicCfg.clippingProtection === false ? 'Clipping protection is off. Large boosts can distort loud passages.' : 'No boost to offset; clipping protection is idle.'}
        </small>
      )}
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
        <input className="dp-input" style={{ maxWidth: '14rem' }} placeholder="Preset name" aria-label="Preset name" maxLength={60} value={presetName}
          disabled={pure} onChange={(e) => setPresetName(e.target.value)} />
        <button type="button" className="dp-btn dp-btn-sm" disabled={pure || !presetName.trim()}
          onClick={() => editPresets({ action: 'save', name: presetName, bandsDb: draft.bandsDb, preampDb: draft.preampDb }, (list) => {
            change({ ...draft, enabled: true, presetId: list[list.length - 1].id }, true);
            setPresetName('');
          })}>Save as preset</button>
        {selected && !selected.builtIn && <>
          <button type="button" className="dp-btn dp-btn-sm" disabled={pure || !presetName.trim()}
            onClick={() => editPresets({ action: 'rename', id: selected.id, name: presetName }, () => setPresetName(''))}>Rename</button>
          <button type="button" className="dp-btn dp-btn-sm" disabled={pure}
            onClick={() => editPresets({ action: 'update', id: selected.id, bandsDb: draft.bandsDb, preampDb: draft.preampDb })}>Update preset</button>
          <button type="button" className="dp-btn dp-btn-sm" disabled={pure}
            onClick={() => editPresets({ action: 'delete', id: selected.id }, () => change({ ...draft, presetId: 'custom' }, true))}>Delete preset</button>
        </>}
      </div>
      {message && <small role="alert">{message}</small>}
      <small className="dp-muted">Presets change the tone to taste; they do not improve the recording&apos;s quality.</small>
    </div>
  );
}

const basisLabel: Record<AudioQualityLayer['basis'], string> = {
  measured: 'measured',
  metadata: 'from library',
  requested: 'requested',
  not_available: 'not reported',
};

/** Source-to-output quality information. Unknown values are shown as unknown, never estimated. */
export function AudioQualityPanel() {
  useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useEffect(() => { void musicPlayer.refreshAudioOutputInfo(); }, []);
  const layers = musicPlayer.getAudioQualityLayers();
  return (
    <dl className="dp-stack" style={{ gap: '0.25rem', margin: 0 }} aria-label="Audio quality">
      {layers.map((layer) => (
        <div key={layer.id} className="dp-stack" style={{ gap: 0 }}>
          <dt style={{ fontSize: '0.78rem', fontWeight: 600 }}>{layer.label} <span className="dp-muted" style={{ fontWeight: 400 }}>({basisLabel[layer.basis]})</span></dt>
          <dd style={{ margin: 0, fontSize: '0.8rem' }}>{layer.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AudioProcessingStages({ musicCfg }: { musicCfg: MusicConfig }) {
  const chain = useChain(musicCfg);
  return (
    <ul className="dp-stack" style={{ gap: '0.15rem', margin: 0, paddingInlineStart: '1.1rem' }} aria-label="Audio processing">
      {chain.stages.map((stage) => (
        <li key={stage.id} style={{ fontSize: '0.78rem' }}>
          <strong>{stage.label}</strong>: {stage.state === 'active' ? 'on' : stage.state === 'bypassed' ? 'bypassed' : stage.state === 'unsupported' ? 'not available' : 'off'}
          {stage.detail && stage.detail !== 'Off' ? ` (${stage.detail})` : ''}
        </li>
      ))}
    </ul>
  );
}

/** Music settings section: listening mode, quality, equalizer, loudness, dynamics and transitions. */
export function MusicSoundSettings({ musicCfg, onPatch }: { musicCfg: MusicConfig; onPatch: Patch }) {
  const chain = useChain(musicCfg);
  const pure = musicCfg.audioMode === 'pure';
  const routes = musicCfg.streamQualityByRoute ?? {};
  const crossfadeStage = chain.stages.find((s) => s.id === 'crossfade');
  const gaplessStage = chain.stages.find((s) => s.id === 'gapless');
  const routeSelect = (route: 'wifi' | 'mobile' | 'tailscale', label: string) => (
    <label className="dp-stack" style={{ gap: '0.2rem' }}>
      <span>{label}</span>
      <select className="dp-input" value={routes[route] ?? 'same'} disabled={pure}
        onChange={(e) => onPatch({ streamQualityByRoute: { ...routes, [route]: e.target.value === 'same' ? undefined : e.target.value as MusicStreamQuality } })}>
        <option value="same">Same as default</option>
        {QUALITY_OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
  );
  return (
    <div className="dp-card dp-stack" aria-label="Sound and quality">
      <strong>Audio &amp; Player Settings</strong>
      <AudioModeSwitch musicCfg={musicCfg} onPatch={onPatch} />
      <label>Apply an audio quality preset
        <select className="dp-input" value="" onChange={event => {
          const preset = event.target.value;
          if (preset === 'pure') onPatch({ audioMode: 'pure', originalFallback: 'stop' });
          if (preset === 'lossless') onPatch({ audioMode: 'custom', streamQuality: 'original', streamQualityByRoute: {}, originalFallback: 'stop', aiffPcmFallback: true });
          if (preset === 'high') onPatch({ audioMode: 'custom', streamQuality: 'original', streamQualityByRoute: { mobile: 'high_320' } });
          if (preset === 'balanced') onPatch({ audioMode: 'custom', streamQuality: 'balanced_192', streamQualityByRoute: {} });
          if (preset === 'saver') onPatch({ audioMode: 'custom', streamQuality: 'opus_96', streamQualityByRoute: {},
            performance: { ...musicCfg.performance, preloadMode: 'battery' } });
          if (preset === 'custom') onPatch({ audioMode: 'custom' });
        }}>
          <option value="" disabled>Choose a preset</option>
          <option value="pure">Original / Pure Audio</option><option value="lossless">Lossless Compatibility</option>
          <option value="high">High Quality · Original with 320 kbps on mobile</option><option value="balanced">Balanced · 192 kbps MP3</option>
          <option value="saver">Data Saver · 96 kbps Opus and light preloading</option><option value="custom">Custom</option>
        </select>
      </label>
      <MusicPerformanceSettings musicCfg={musicCfg} onPatch={onPatch} />
      <MusicPlayerCustomization musicCfg={musicCfg} onPatch={onPatch} />

      <details open>
        <summary>Streaming and download quality</summary>
        <div className="dp-stack" style={{ gap: '0.5rem', marginTop: '0.4rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
            <label className="dp-stack" style={{ gap: '0.2rem' }}>
              <span>Default streaming quality</span>
              <select className="dp-input" value={musicCfg.streamQuality} disabled={pure}
                onChange={(e) => onPatch({ streamQuality: e.target.value as MusicStreamQuality })}>
                {QUALITY_OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
              </select>
            </label>
            {routeSelect('wifi', 'On Wi-Fi or Ethernet')}
            {routeSelect('mobile', 'On mobile data')}
            {routeSelect('tailscale', 'Through Tailscale')}
            <label className="dp-stack" style={{ gap: '0.2rem' }}>
              <span>Download quality</span>
              <select className="dp-input" value={musicCfg.downloadQuality} onChange={(e) => onPatch({ downloadQuality: e.target.value as MusicStreamQuality })}>
                {QUALITY_OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
              </select>
            </label>
            <label className="dp-stack" style={{ gap: '0.2rem' }}>
              <span>If an original file cannot be decoded here</span>
              <select className="dp-input" value={musicCfg.originalFallback ?? 'stop'}
                onChange={(e) => onPatch({ originalFallback: e.target.value === 'stop' ? 'stop' : 'transcode' })}>
                <option value="transcode">Play a 320 kbps transcode and say so</option>
                <option value="stop">Stop and explain</option>
              </select>
            </label>
          </div>
          <small className="dp-muted">
            {pure ? 'Pure Audio streams original files on every connection, including mobile data. ' : ''}
            On a Tailscale connection over mobile data, the lower of the two settings applies. Changing networks never changes these settings.
            Original quality keeps lossy files lossy; transcoding never makes audio lossless.
          </small>
          <label><input type="checkbox" checked={musicCfg.aiffPcmFallback !== false}
            onChange={event => onPatch({ aiffPcmFallback: event.target.checked })} /> Convert AIFF to lossless PCM in the Windows and web player</label>
        </div>
      </details>

      <details>
        <summary>Equalizer</summary>
        <div style={{ marginTop: '0.4rem' }}><EqualizerEditor musicCfg={musicCfg} onPatch={onPatch} /></div>
      </details>

      <details>
        <summary>Loudness</summary>
        <div className="dp-stack" style={{ gap: '0.5rem', marginTop: '0.4rem' }}>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              ReplayGain
              <select className="dp-input" value={musicCfg.replayGainMode} disabled={pure}
                onChange={(e) => onPatch({ replayGainMode: e.target.value as MusicConfig['replayGainMode'] })}>
                <option value="off">Off</option>
                <option value="track">Track</option>
                <option value="album">Album</option>
              </select>
            </label>
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              <input type="checkbox" checked={musicCfg.normalizeVolume} disabled={pure} onChange={(e) => onPatch({ normalizeVolume: e.target.checked })} />
              Loudness normalization
            </label>
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              Target
              <select className="dp-input" value={String(musicCfg.normalizationTargetLufs ?? -18)} disabled={pure || !musicCfg.normalizeVolume}
                onChange={(e) => onPatch({ normalizationTargetLufs: Number(e.target.value) })}>
                {NORMALIZATION_TARGETS_LUFS.map((t) => <option key={t} value={t}>{t} LUFS{t === -18 ? ' (ReplayGain reference)' : t === -14 ? ' (louder)' : t === -23 ? ' (quieter)' : ''}</option>)}
              </select>
            </label>
          </div>
          <small className="dp-muted">
            Track uses the track gain and falls back to the album gain; Album does the reverse. Normalization uses the same values with your
            target instead of adding a second gain. Tracks without ReplayGain data play at their original level. Gain is held below each
            track&apos;s recorded peak.
          </small>
        </div>
      </details>

      <details>
        <summary>Dynamics and clipping</summary>
        <div className="dp-stack" style={{ gap: '0.45rem', marginTop: '0.4rem' }}>
          <label className="dp-row" style={{ gap: '0.35rem' }}>
            <input type="checkbox" checked={musicCfg.clippingProtection !== false} disabled={pure}
              onChange={(e) => onPatch({ clippingProtection: e.target.checked })} />
            Clipping protection: lowers the level by the largest equalizer and preamp boost, so boosts cannot clip
          </label>
          {chain.stages.find((s) => s.id === 'compressor')?.state === 'unsupported'
            ? <small className="dp-muted">Compression is not available on this device.</small>
            : <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.compressorEnabled === true} disabled={pure} onChange={(e) => onPatch({ compressorEnabled: e.target.checked })} />
                Compressor: narrows the gap between loud and quiet passages
              </label>
              <select className="dp-input" aria-label="Compressor strength" value={musicCfg.compressorStrength ?? 'medium'} disabled={pure || !musicCfg.compressorEnabled}
                onChange={(e) => onPatch({ compressorStrength: e.target.value as MusicConfig['compressorStrength'] })}>
                <option value="light">Light</option>
                <option value="medium">Medium</option>
                <option value="strong">Strong</option>
              </select>
            </div>}
          {chain.stages.find((s) => s.id === 'limiter')?.state === 'unsupported'
            ? <small className="dp-muted">The limiter is not available on this device.</small>
            : <label className="dp-row" style={{ gap: '0.35rem' }}>
              <input type="checkbox" checked={musicCfg.limiterEnabled === true} disabled={pure} onChange={(e) => onPatch({ limiterEnabled: e.target.checked })} />
              Limiter: holds peaks near -1 dBFS
            </label>}
          <small className="dp-muted">The compressor and limiter only lower loud passages; Planaday removes the automatic make-up gain so they never raise the overall level.</small>
        </div>
      </details>

      <details>
        <summary>Track transitions</summary>
        <div className="dp-stack" style={{ gap: '0.45rem', marginTop: '0.4rem' }}>
          <label className="dp-row" style={{ gap: '0.35rem' }}>
            <input type="checkbox" checked={musicCfg.gaplessEnabled} onChange={(e) => onPatch({ gaplessEnabled: e.target.checked })} />
            Gapless playback
          </label>
          <small className="dp-muted">{gaplessStage?.detail}</small>
          <label className="dp-stack" style={{ gap: '0.2rem' }}>
            <span>Crossfade: {musicCfg.crossfadeSec > 0 ? `${musicCfg.crossfadeSec} s` : 'Off'}</span>
            <input type="range" className="dp-music-slider" min={0} max={CROSSFADE_MAX_SEC} step={1} value={musicCfg.crossfadeSec}
              disabled={pure || crossfadeStage?.state === 'unsupported'} aria-label="Crossfade length" aria-valuetext={`${musicCfg.crossfadeSec} seconds`}
              style={{ '--attr-min': 0, '--attr-max': CROSSFADE_MAX_SEC, '--control-value': musicCfg.crossfadeSec } as React.CSSProperties}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => onPatch({ crossfadeSec: Number(e.target.value) })} />
          </label>
          <small className="dp-muted">
            {crossfadeStage?.state === 'unsupported' || crossfadeStage?.state === 'bypassed' ? `${crossfadeStage.detail}. ` : ''}
            Crossfade applies to automatic transitions; skipping, seeking or pausing ends the fade at once, and repeat-one restarts without a fade.
            Overlapping seconds count once in your listening time.
          </small>
        </div>
      </details>

      <details>
        <summary>What you are hearing</summary>
        <div className="dp-stack" style={{ gap: '0.5rem', marginTop: '0.4rem' }}>
          <AudioQualityPanel />
          <AudioProcessingStages musicCfg={musicCfg} />
        </div>
      </details>
    </div>
  );
}

/** Advanced audio diagnostics for the Playback diagnostics panel. */
export function AudioDiagnosticsDetails() {
  useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const d = musicPlayer.getAudioDiagnostics();
  return (
    <div className="dp-stack" style={{ gap: '0.2rem' }} aria-label="Advanced audio diagnostics">
      <p>{d.mode === 'pure' ? 'Pure Audio' : 'Custom Audio'} · {d.path}{d.graphSampleRate ? ` · graph ${d.graphSampleRate} Hz (${d.graphState})` : ''}</p>
      <p>
        Stream {d.quality ? `${d.quality.requested} (${d.quality.reason}${d.quality.fallback ? ', decode fallback' : ''})` : 'not started'} ·
        Preamp {signedDb(d.preampDb)} · Headroom {signedDb(d.headroomDb)}
      </p>
      <p>
        Loudness {d.loudness ? `${signedDb(d.loudness.gainDb)}${d.loudness.peakLimited ? ' (peak limited)' : ''} · track gain ${d.loudness.trackGainDb != null ? signedDb(d.loudness.trackGainDb) : 'none'} · album gain ${d.loudness.albumGainDb != null ? signedDb(d.loudness.albumGainDb) : 'none'} · peaks ${d.loudness.trackPeak ?? 'none'} / ${d.loudness.albumPeak ?? 'none'}` : 'no track'}
      </p>
      <p>
        Gapless {d.gapless.enabled ? 'on' : 'off'} ({d.gapless.kind === 'sample_accurate' ? 'Media3' : 'preloaded'}{d.gapless.nextPreloaded ? ', next track ready' : ''}) ·
        Crossfade {d.crossfade.seconds ? `${d.crossfade.seconds} s` : 'off'}{d.crossfade.inProgress ? ', fading now' : ''}
      </p>
      {d.native && <p>
        Android {d.native.sdk} · DynamicsProcessing {d.native.dynamicsProcessing ? 'available' : 'unavailable'}{d.native.processingActive ? ' and active' : ''} ·
        Decoder {d.native.decoderFormat || 'not reported'} · Output {d.native.outputDevice || 'not reported'}
      </p>}
      {d.eqBandsDb && <p>Equalizer {d.eqBandsDb.map((v, i) => `${bandLabel(EQ10_FREQUENCIES_HZ[i])} ${signedDb(v)}`).join(', ')}</p>}
    </div>
  );
}
