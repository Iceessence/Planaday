import { useEffect, useState, useSyncExternalStore } from 'react';
import { musicPlayer } from '../../core/musicPlayer';
import { musicPerformanceSettings, type MusicPerformancePreferences } from '../../core/musicPerformance';
import type { MusicConfig } from '../../core/types';

export function PlaybackPerformance({ compact = false }: { compact?: boolean }) {
  const { backend, playing, buffering } = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const [value, setValue] = useState<Awaited<ReturnType<typeof musicPlayer.getPerformanceDiagnostics>>>();
  useEffect(() => {
    let active = true;
    const update = () => { void musicPlayer.getPerformanceDiagnostics().then(result => { if (active) setValue(result); }); };
    update();
    const timer = window.setInterval(update, playing || buffering ? 2000 : 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [backend, playing, buffering]);
  if (!value) return <small>Reading playback performance…</small>;
  const metrics: Record<string, number | string> = value.performance;
  const available = (id: string) => typeof metrics[id] === 'number' && Number.isFinite(metrics[id]) && Number(metrics[id]) >= 0;
  const show = (id: string, unit: string) => available(id) ? `${Number(metrics[id]).toLocaleString()}${unit}` : 'Unavailable';
  const storage = (id: string) => available(id) ? `${(Number(metrics[id]) / (1024 * 1024)).toFixed(1)} MiB` : 'Unavailable';
  if (compact) return <small className="dp-muted">Buffer {show('bufferMs', ' ms')} · Active preloads {show('preloadCount', '')}</small>;
  return <div className="dp-stack" aria-label="Playback performance">
    <p>{backend === 'android_media3' ? 'Android Media3' : 'Web audio'} · Buffer {show('bufferMs', ' ms')} · Queue setup {show('queueInitMs', ' ms')}</p>
    {backend === 'android_media3' && <>
      <p>Ready {show('lastStartupMs', ' ms')} · First audio clock advance {show('firstOutputMs', ' ms')} · Transition {show('lastTransitionMs', ' ms')}</p>
      <p>Seek {show('lastSeekMs', ' ms')} · Recovery {show('lastRecoveryMs', ' ms')} · Underruns {show('underruns', '')} · Errors {show('errors', '')}</p>
      <p>Startup samples {show('sampleCount', '')} · Mean {show('meanStartupMs', ' ms')} · Median {show('medianStartupMs', ' ms')} · 95th percentile {show('p95StartupMs', ' ms')}</p>
      <p>Decoder {metrics.decoder || 'Unavailable'} · Decoder setup {show('decoderInitMs', ' ms')} · Throughput {available('throughputBps') ? `${(Number(metrics.throughputBps) / 1e6).toFixed(1)} Mbps` : 'Unavailable'}</p>
      <p>Cache {storage('cacheBytes')} · Reused {storage('reusedBytes')} · Stream transfer {storage('networkBytes')} · Completed preloads {show('completedPreloads', '')}</p>
      <small className="dp-muted">Device DSP, mixer resampling and DAC output are measured only when the platform exposes them. The audio clock reports software playback timing.</small>
    </>}
  </div>;
}

export function MusicPerformanceSettings({ musicCfg, onPatch }: { musicCfg: MusicConfig; onPatch: (value: Partial<MusicConfig>) => void }) {
  const configured = musicCfg.performance ?? {};
  const defaults = musicPerformanceSettings(configured);
  const [notice, setNotice] = useState('');
  const backend = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot).backend;
  const nativeDevice = Boolean((window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  const update = (value: Partial<MusicPerformancePreferences>) => onPatch({ performance: { ...configured, ...value } });
  const prefs = [
    ['preloadOnCellular', 'Preload on mobile data'], ['preloadOnTailscale', 'Preload on Tailscale'],
    ['preloadWhenCharging', 'Preload only when charging'], ['fullTrackCache', 'Allow full tracks in the temporary cache'],
  ] as const;
  const sizes = [ ['nextTracks', 'Upcoming tracks', 0, 5], ['previousTracks', 'Previous tracks', 0, 4],
    ['preloadSeconds', 'Seconds per track', 3, 60], ['preloadBudgetMb', 'Preload budget per pass in MiB', 1, 64],
    ['cacheMb', 'Maximum temporary cache in MiB', 0, 25600], ['startupMs', 'Target startup buffer in ms', 100, 2500],
    ['minBufferMs', 'Minimum buffer in ms', 3000, 30000], ['maxBufferMs', 'Maximum buffer in ms', 3000, 90000],
  ] as const;
  return <details className="dp-card dp-stack">
    <summary>Playback Performance</summary>
    <div className="dp-stack" style={{ gap: '0.65rem', marginTop: '0.65rem' }}>
      <small className="dp-muted">Android adapts its buffer and temporary cache to the current connection. These preferences leave stream quality and offline downloads unchanged.</small>
      <div className="dp-custom-settings-grid">
        <label>Preloading <select className="dp-input" value={configured.preloadMode ?? 'balanced'} disabled={!nativeDevice} onChange={event => update({ preloadMode: event.target.value as MusicPerformancePreferences['preloadMode'] })}>
          <option value="off">Disabled</option><option value="battery">Battery Saver</option><option value="balanced">Balanced</option><option value="instant">Instant Playback</option><option value="custom">Custom</option>
        </select></label>
        <label>Buffer policy <select className="dp-input" value={configured.bufferMode ?? 'balanced'} disabled={!nativeDevice} onChange={event => update({ bufferMode: event.target.value as MusicPerformancePreferences['bufferMode'] })}>
          <option value="low_latency">Low Latency</option><option value="balanced">Balanced</option><option value="stable">Stable</option><option value="custom">Custom</option>
        </select></label>
        {prefs.map(([id, label]) => <label key={id}><input type="checkbox" disabled={!nativeDevice} checked={Boolean(configured[id])} onChange={event => update({ [id]: event.target.checked })} /> {label}</label>)}
        {sizes.map(([id, label, min, max]) => <label key={id}>{label}<input type="number" className="dp-input" min={min} max={max}
          value={configured[id] ?? defaults[id]} disabled={!nativeDevice || (id.endsWith('Ms') ? configured.bufferMode !== 'custom' :
            (id === 'nextTracks' || id === 'previousTracks' || id === 'preloadSeconds') && configured.preloadMode !== 'custom')}
          onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) update({ [id]: event.target.valueAsNumber }); }} /></label>)}
      </div>
      {nativeDevice && <button className="dp-btn" type="button" onClick={async () => {
        setNotice(await musicPlayer.clearTemporaryAudio() ? 'Temporary stream cache cleared.' : 'Cache is in use or unavailable. Try after pausing playback.');
      }}>Clear temporary stream cache</button>}
      {notice && <small role="status">{notice}</small>}
      {(nativeDevice || backend === 'web_audio') && <PlaybackPerformance />}
    </div>
  </details>;
}
