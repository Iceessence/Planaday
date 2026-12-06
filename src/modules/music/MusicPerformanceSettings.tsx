import { useEffect, useState, useSyncExternalStore } from 'react';
import { useApp } from '../../core/AppContext';
import { musicArtworkManager } from '../../core/musicArtwork';
import { musicPlayer } from '../../core/musicPlayer';
import {
  formatStorageBytes, musicCacheChoice, musicCacheEfficiency, musicCachePatch, musicCachePresetsMb, musicPerformanceSettings,
  type MusicCacheChoice, type MusicPerformancePreferences,
} from '../../core/musicPerformance';
import { getOfflineProfileScope, offlineMusicManager } from '../../core/offlineMusic';
import type { MusicConfig } from '../../core/types';
import { IntegerInput } from '../../components/Common/Fields';

type Metrics = Record<string, unknown>;
type Diagnostics = Awaited<ReturnType<typeof musicPlayer.getPerformanceDiagnostics>>;

function isNativeDevice(): boolean {
  return Boolean((window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
}

function numberOf(source: Metrics | undefined, id: string): number | undefined {
  const value = source?.[id];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function ms(source: Metrics | undefined, id: string): string {
  const value = numberOf(source, id);
  return value === undefined ? 'Unavailable' : `${value.toLocaleString()} ms`;
}

function count(source: Metrics | undefined, id: string): string {
  const value = numberOf(source, id);
  return value === undefined ? 'Unavailable' : value.toLocaleString();
}

function usePerformance(active: boolean) {
  const { backend, playing, buffering } = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const [value, setValue] = useState<Diagnostics>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    const update = () => {
      void musicPlayer.refreshAudioOutputInfo().catch(() => undefined);
      void musicPlayer.getPerformanceDiagnostics().then(result => { if (live) setValue(result); });
    };
    update();
    const timer = window.setInterval(update, playing || buffering ? 2000 : 5000);
    return () => { live = false; window.clearInterval(timer); };
  }, [active, backend, playing, buffering]);
  return { backend, value };
}

/** Prompt 1.10E: Details & Stats performance monitor. Values the platform does not report are labelled unavailable. */
export function PlaybackPerformance({ compact = false }: { compact?: boolean }) {
  const { backend, value } = usePerformance(true);
  if (!value) return <small>Reading playback performance…</small>;
  const metrics = value.performance as Metrics;
  if (compact) {
    return <small className="dp-muted">Buffer {ms(metrics, 'bufferMs')} · Active preloads {count(metrics, 'preloadCount')}</small>;
  }
  const native = backend === 'android_media3';
  const stages = (metrics.stages ?? {}) as Metrics;
  const output = (value.audio.native?.output ?? metrics.output ?? {}) as Metrics;
  const efficiency = musicCacheEfficiency(Number(metrics.reusedBytes), Number(metrics.networkBytes));
  const throughput = numberOf(metrics, 'throughputBps');
  const mixerRate = value.audio.native?.mixerSampleRate;
  const mixerFrames = value.audio.native?.mixerFramesPerBuffer;
  const trackInits = numberOf(output, 'audioTrackInits');
  return <div className="dp-stack dp-performance-monitor" aria-label="Playback performance">
    <p>{native ? 'Android Media3' : 'Web audio'} · Buffer {ms(metrics, 'bufferMs')} · Queue setup {ms(metrics, 'queueInitMs')}</p>
    <p>Startup to first audio: last {ms(metrics, 'lastStartupMs')} ·
      {' '}{count(metrics, 'startupSampleCount')} samples · mean {ms(metrics, 'meanStartupMs')} · median {ms(metrics, 'medianStartupMs')} ·
      {' '}95th percentile {ms(metrics, 'p95StartupMs')}</p>
    <p>Track switching to first audio: last {ms(metrics, 'lastTransitionMs')} · {count(metrics, 'transitionSampleCount')} samples · mean {ms(metrics, 'meanTransitionMs')} ·
      {' '}median {ms(metrics, 'medianTransitionMs')} · 95th percentile {ms(metrics, 'p95TransitionMs')}</p>
    <p>Seek {ms(metrics, 'lastSeekMs')} · Resume {ms(metrics, 'lastResumeMs')}{native && <> · Connection recovery {ms(metrics, 'lastRecoveryMs')} · Underruns {count(metrics, 'underruns')} ·
      {' '}Buffering total {ms(metrics, 'bufferingMs')} · Errors {count(metrics, 'errors')}</>}</p>
    {native
      ? <small className="dp-muted">Startup, switching and seek end when Android's audio clock first advances. Resume ends when Media3 reports playing, because the audio clock does not report every resume.</small>
      : <small className="dp-muted">On Windows and in browsers, timing ends when the audio element reports playing. The operating system and output device add their own delay afterward.</small>}
    {native && <>
      <details>
        <summary>Latency breakdown of the last {String(stages.kind || 'request')}</summary>
        <ul className="dp-performance-stages">
          <li>Planaday processing before Android: {ms(stages, 'appMs')}</li>
          <li>JavaScript-to-Android bridge: {ms(stages, 'bridgeMs')}</li>
          <li>Wait for the player thread: {ms(stages, 'mainThreadMs')}</li>
          <li>Source opened ({String(stages.sourceKind || 'not opened')}): at {ms(stages, 'sourceReadyMs')}, open took {ms(stages, 'sourceOpenMs')}</li>
          <li>Decoder ready: at {ms(stages, 'decoderReadyMs')} ({String(metrics.decoder || 'decoder unavailable')}, setup {ms(metrics, 'decoderInitMs')})</li>
          <li>Audio output (AudioTrack) created: {numberOf(stages, 'audioTrackMs') === undefined ? 'reused or not reported' : `at ${ms(stages, 'audioTrackMs')}`}</li>
          <li>Playing reported by Media3: at {ms(stages, 'readyMs')}</li>
          <li>First audio clock advance: at {ms(stages, 'firstAudioMs')}</li>
        </ul>
        <small className="dp-muted">Times after the bridge count from when Android's player thread handled the request. Audio focus is requested inside Media3 and is part of "Playing". Mixer, DAC, speaker and Bluetooth delay come after the audio clock and are not visible to apps.</small>
      </details>
      <p>Output {String(output.encoding || 'Unavailable')}{numberOf(output, 'sampleRate') ? ` · ${Number(output.sampleRate).toLocaleString()} Hz` : ''}
        {numberOf(output, 'channels') ? ` · ${output.channels} ch` : ''} · AudioTrack buffer {ms(output, 'bufferMs')}
        {' '}· Mixer {mixerRate ? `${mixerRate.toLocaleString()} Hz` : 'Unavailable'}{mixerFrames ? `, ${mixerFrames} frames per buffer` : ''}</p>
      <p>Gapless evidence: {count(output, 'autoTransitions')} automatic transitions · {count(output, 'reconfiguredTransitions')} needed a new audio output ·
        {' '}{count(output, 'transitionUnderruns')} underruns near a transition · {trackInits === undefined ? 'Unavailable' : trackInits.toLocaleString()} AudioTrack creations</p>
      <p>Throughput {throughput === undefined ? 'Unavailable' : `${(throughput / 1e6).toFixed(1)} Mbps`} ·
        {' '}Temporary cache {formatStorageBytes(numberOf(metrics, 'cacheBytes'))} · Reused {formatStorageBytes(numberOf(metrics, 'reusedBytes'))} ·
        {' '}Transferred {formatStorageBytes(numberOf(metrics, 'networkBytes'))} · Hit rate {efficiency.hitRate === null ? 'Unavailable' : `${Math.round(efficiency.hitRate * 100)}%`} ·
        {' '}Active stream byte preloads {count(metrics, 'preloadCount')} · Completed stream byte preloads {count(metrics, 'completedPreloads')}</p>
      {numberOf(metrics, 'nativePreloadTargetMs') !== undefined && <p>Native preparation for the next download:
        {' '}{metrics.nativePreloadSuppressed === true ? 'Paused for this playback session' : Number(metrics.nativePreloadTargetMs) > 0
          ? `Buffer target ${ms(metrics, 'nativePreloadTargetMs')}` : 'Idle'}</p>}
      <small className="dp-muted">Memory in use by the player process: {formatStorageBytes(numberOf(metrics, 'memoryBytes'))}. The audio clock reports software playback timing; it cannot measure the speaker or DAC.</small>
    </>}
  </div>;
}

/** Prompt 1.10E: temporary stream cache size, storage use and selective clearing. Offline downloads are never cleared here. */
export function MusicCacheSettings({ musicCfg, onPatch }: { musicCfg: MusicConfig; onPatch: (value: Partial<MusicConfig>) => void }) {
  const { settings } = useApp();
  const configured = musicCfg.performance ?? {};
  const choice = musicCacheChoice(configured);
  const nativeDevice = isNativeDevice();
  const profileScope = getOfflineProfileScope(settings);
  const [usage, setUsage] = useState<{ downloads?: { usedBytes: number; count: number }; artwork?: { pinnedBytes: number; cachedBytes: number; cachedCount: number };
    stream?: Metrics; free?: number }>({});
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const update = (value: Partial<MusicPerformancePreferences>) => onPatch({ performance: { ...configured, ...value } });

  useEffect(() => {
    let live = true;
    void Promise.all([
      offlineMusicManager.getProfileStorageUsageBytes(profileScope).catch(() => undefined),
      musicArtworkManager.getStorageUsage().catch(() => undefined),
      musicPlayer.getPerformanceDiagnostics().catch(() => undefined),
      typeof navigator !== 'undefined' && navigator.storage?.estimate ? navigator.storage.estimate().catch(() => undefined) : Promise.resolve(undefined),
    ]).then(([downloads, artwork, diagnostics, estimate]) => {
      if (!live) return;
      const stream = diagnostics?.performance as Metrics | undefined;
      const nativeFree = numberOf(stream, 'availableBytes');
      const free = nativeFree ?? (estimate?.quota !== undefined && estimate.usage !== undefined ? Math.max(0, estimate.quota - estimate.usage) : undefined);
      setUsage({ downloads, artwork, stream, free });
    });
    return () => { live = false; };
  }, [profileScope, revision]);

  const efficiency = musicCacheEfficiency(Number(usage.stream?.reusedBytes), Number(usage.stream?.networkBytes));
  const streamBytes = numberOf(usage.stream, 'cacheBytes');
  const total = (nativeDevice ? streamBytes ?? 0 : 0) + (usage.downloads?.usedBytes ?? 0) + (usage.artwork ? usage.artwork.cachedBytes + usage.artwork.pinnedBytes : 0);
  return <details className="dp-card dp-stack">
    <summary>Audio Cache</summary>
    <div className="dp-stack" style={{ gap: '0.65rem', marginTop: '0.65rem' }}>
      <small className="dp-muted">The temporary stream cache keeps recently played and preloaded original audio on {nativeDevice ? 'this device' : 'Android devices'} so it can start again without the network. Offline downloads are stored separately and are never removed by these controls.</small>
      <div className="dp-custom-settings-grid">
        <label>Temporary stream cache <select className="dp-input" value={choice} disabled={!nativeDevice}
          onChange={event => update(musicCachePatch(event.target.value as MusicCacheChoice, configured))}>
          <option value="off">Off</option>
          {musicCachePresetsMb.map(mb => <option key={mb} value={String(mb)}>{mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}</option>)}
          <option value="custom">Custom</option>
          <option value="unlimited">Unlimited (keeps 1 GB free)</option>
        </select></label>
        {/* Prompt 2.2: saved once when the field is left; a value outside 1–25600 is refused, never clamped. */}
        {choice === 'custom' && <IntegerInput label="Custom size in MiB" min={1} max={25600} disabled={!nativeDevice}
          value={configured.cacheMb ?? musicPerformanceSettings(configured).cacheMb}
          onCommit={next => { if (next !== null) update({ cacheUnlimited: false, cacheMb: next }); }} />}
      </div>
      <dl className="dp-cache-usage">
        <div><dt>Total music storage</dt><dd>{formatStorageBytes(total)}</dd></div>
        <div><dt>Temporary stream cache</dt><dd>{nativeDevice ? formatStorageBytes(streamBytes) : 'Android only'}</dd></div>
        <div><dt>Offline downloads</dt><dd>{usage.downloads ? `${formatStorageBytes(usage.downloads.usedBytes)} · ${usage.downloads.count.toLocaleString()} songs` : 'Unavailable'}</dd></div>
        <div><dt>Artwork</dt><dd>{usage.artwork ? `${formatStorageBytes(usage.artwork.pinnedBytes)} kept for downloads and manual covers · ${formatStorageBytes(usage.artwork.cachedBytes)} cached` : 'Unavailable'}</dd></div>
        <div><dt>Available device storage</dt><dd>{formatStorageBytes(usage.free)}</dd></div>
        {nativeDevice && <>
          <div><dt>Cache hit rate</dt><dd>{efficiency.hitRate === null ? 'No streamed audio yet' : `${Math.round(efficiency.hitRate * 100)}%`}</dd></div>
          <div><dt>Audio reused versus transferred</dt><dd>{formatStorageBytes(numberOf(usage.stream, 'reusedBytes'))} reused · {formatStorageBytes(numberOf(usage.stream, 'networkBytes'))} transferred</dd></div>
          <div><dt>Estimated network data saved</dt><dd>{formatStorageBytes(efficiency.savedBytes)}</dd></div>
        </>}
      </dl>
      <small className="dp-muted">Hit rate and data saved count this app session, including preloading. Clearing the temporary cache resets them.</small>
      <div className="dp-row dp-playlist-quick-actions">
        {nativeDevice && <button className="dp-btn" type="button" onClick={async () => {
          setNotice(await musicPlayer.clearTemporaryAudio() ? 'Temporary stream cache cleared. Offline downloads were kept.' : 'Cache is in use or unavailable. Try after pausing playback.');
          setRevision(value => value + 1);
        }}>Clear temporary stream cache</button>}
        <button className="dp-btn" type="button" onClick={async () => {
          const result = await musicArtworkManager.clearUnreferencedArtwork().catch(() => null);
          setNotice(result ? `Removed ${result.evictedCount.toLocaleString()} cached covers (${formatStorageBytes(result.evictedBytes)}). Covers for downloads and manual covers were kept.` : 'Could not clear the artwork cache.');
          setRevision(value => value + 1);
        }}>Clear cached artwork</button>
      </div>
      {notice && <small role="status">{notice}</small>}
    </div>
  </details>;
}

export function MusicPerformanceSettings({ musicCfg, onPatch }: { musicCfg: MusicConfig; onPatch: (value: Partial<MusicConfig>) => void }) {
  const configured = musicCfg.performance ?? {};
  const defaults = musicPerformanceSettings(configured);
  const backend = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot).backend;
  const nativeDevice = isNativeDevice();
  const update = (value: Partial<MusicPerformancePreferences>) => onPatch({ performance: { ...configured, ...value } });
  const prefs = [
    ['preloadOnCellular', 'Preload on mobile data'], ['preloadOnTailscale', 'Preload on Tailscale'],
    ['preloadWhenCharging', 'Preload only when charging'], ['fullTrackCache', 'Allow full tracks in the temporary cache'],
  ] as const;
  const sizes = [ ['nextTracks', 'Upcoming tracks', 0, 5], ['previousTracks', 'Previous tracks', 0, 4],
    ['preloadSeconds', 'Seconds per track', 3, 60], ['preloadBudgetMb', 'Preload budget per pass in MiB', 1, 64],
    ['startupMs', 'Target startup buffer in ms', 100, 2500],
    ['minBufferMs', 'Minimum buffer in ms', 3000, 30000], ['maxBufferMs', 'Maximum buffer in ms', 3000, 90000],
  ] as const;
  return <>
    <details className="dp-card dp-stack">
      <summary>Playback Performance</summary>
      <div className="dp-stack" style={{ gap: '0.65rem', marginTop: '0.65rem' }}>
        <small className="dp-muted">Android adapts its buffer and preloading to the connection. These preferences leave audio quality and offline downloads unchanged. Windows uses the browser's own buffering.</small>
        <div className="dp-custom-settings-grid">
          <label>Preloading <select className="dp-input" value={configured.preloadMode ?? 'balanced'} disabled={!nativeDevice} onChange={event => update({ preloadMode: event.target.value as MusicPerformancePreferences['preloadMode'] })}>
            <option value="off">Disabled</option><option value="battery">Battery Saver</option><option value="balanced">Balanced</option><option value="instant">Instant Playback</option><option value="custom">Custom</option>
          </select></label>
          <label>Buffer policy <select className="dp-input" value={configured.bufferMode ?? 'balanced'} disabled={!nativeDevice} onChange={event => update({ bufferMode: event.target.value as MusicPerformancePreferences['bufferMode'] })}>
            <option value="low_latency">Ultra-Low Latency</option><option value="balanced">Balanced</option><option value="stable">Stable Streaming</option><option value="custom">Custom</option>
          </select></label>
          {prefs.map(([id, label]) => <label key={id}><input type="checkbox" disabled={!nativeDevice} checked={Boolean(configured[id])} onChange={event => update({ [id]: event.target.checked })} /> {label}</label>)}
          {sizes.map(([id, label, min, max]) => <IntegerInput key={id} label={label} min={min} max={max}
            value={configured[id] ?? defaults[id]} disabled={!nativeDevice || (id.endsWith('Ms') ? configured.bufferMode !== 'custom' :
              (id === 'nextTracks' || id === 'previousTracks' || id === 'preloadSeconds') && configured.preloadMode !== 'custom')}
            onCommit={next => { if (next !== null) update({ [id]: next }); }} />)}
        </div>
        <button className="dp-btn" type="button" onClick={() => onPatch({ performance: {} })}>Restore recommended performance settings</button>
        {(nativeDevice || backend === 'web_audio') && <PlaybackPerformance />}
      </div>
    </details>
    <MusicCacheSettings musicCfg={musicCfg} onPatch={onPatch} />
  </>;
}
