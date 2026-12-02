import { useEffect, useState } from 'react';
import { audioCoordinator, type NativeAudioDiagnostics } from '../../core/audioCoordinator';
import { detectRuntimePlatform } from '../../core/nativeAlarms';

export function AndroidAlarmVolume() {
  const android = detectRuntimePlatform().platform === 'capacitor-native';
  const [audio, setAudio] = useState<NativeAudioDiagnostics>();
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!android) return;
    let disposed = false;
    const refresh = async () => {
      if (document.hidden) return;
      const result = await audioCoordinator.getNativeAudioDiagnostics();
      if (!disposed) setAudio(result);
    };
    void refresh();
    const interval = window.setInterval(refresh, 2000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [android]);

  if (!android) {
    return <p className="dp-muted">Your computer or browser volume also affects this alarm.</p>;
  }

  return (
    <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
      <span className="dp-muted">
        Android Alarm volume {audio?.alarmVolume !== undefined && audio.alarmMaxVolume !== undefined
          ? <strong>{audio.alarmVolume} of {audio.alarmMaxVolume} steps</strong>
          : '· system steps unavailable'}
      </span>
      <button type="button" className="dp-btn dp-btn-sm" onClick={async () => {
        setUnavailable(!await audioCoordinator.openAlarmVolumeSettings());
      }}>
        Open Android Sound Settings
      </button>
      <span className="dp-muted">Android Alarm volume applies phone-wide. Media volume is separate.</span>
      {unavailable && <span role="status">Open Sound in Android Settings to adjust the Alarm slider.</span>}
    </div>
  );
}
