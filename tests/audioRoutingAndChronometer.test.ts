import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  audioCoordinator,
  resolveAudioStreamForCategory,
} from '../src/core/audioCoordinator';
import { DEFAULT_AUDIO_ROUTING_PREFS, DEFAULT_NOTIFICATION_PREFS } from '../src/core/db';
import { formatChronometerDuration, upsertNativeChronometerNotification } from '../src/core/nativeAlarms';

describe('Native Android Audio Routing (USAGE_ALARM) & Alarm-Music Coordination', () => {
  beforeEach(() => {
    audioCoordinator.__resetForTests();
    vi.restoreAllMocks();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('routes Alarms & Timer completions to system alarm stream, Reminders to notification, and Music/Soundscapes to media by default', () => {
    expect(resolveAudioStreamForCategory('alarm', DEFAULT_AUDIO_ROUTING_PREFS)).toBe('alarm');
    expect(resolveAudioStreamForCategory('timer_completion', DEFAULT_AUDIO_ROUTING_PREFS)).toBe('alarm');
    expect(resolveAudioStreamForCategory('pomodoro_completion', DEFAULT_AUDIO_ROUTING_PREFS)).toBe('alarm');
    expect(resolveAudioStreamForCategory('stopwatch_lap', DEFAULT_AUDIO_ROUTING_PREFS)).toBe('notification');
    expect(resolveAudioStreamForCategory('reminder', DEFAULT_AUDIO_ROUTING_PREFS)).toBe('notification');
    expect(resolveAudioStreamForCategory('music', DEFAULT_AUDIO_ROUTING_PREFS)).toBe('media');
    expect(resolveAudioStreamForCategory('soundscape', DEFAULT_AUDIO_ROUTING_PREFS)).toBe('media');

    // User-configurable Pomodoro & Stopwatch lap categories
    expect(
      resolveAudioStreamForCategory('pomodoro_completion', {
        ...DEFAULT_AUDIO_ROUTING_PREFS,
        pomodoroCompletionStream: 'notification',
      })
    ).toBe('notification');
    expect(
      resolveAudioStreamForCategory('stopwatch_lap', {
        ...DEFAULT_AUDIO_ROUTING_PREFS,
        stopwatchLapStream: 'media',
      })
    ).toBe('media');
  });

  it('invokes native PlanadayAlarmAudio plugin with usage="alarm" even when Media volume is 0 and never alters system volume', async () => {
    const startAlarm = vi.fn().mockResolvedValue({ ok: true });
    const stopAlarm = vi.fn().mockResolvedValue({ ok: true });
    const playOnce = vi.fn().mockResolvedValue({ ok: true, usage: 'alarm' });
    const getAudioDiagnostics = vi.fn().mockResolvedValue({
      alarmVolume: 6,
      alarmMaxVolume: 7,
      mediaVolume: 0, // Muted media volume!
      mediaMaxVolume: 15,
      notificationVolume: 4,
      notificationMaxVolume: 7,
      notificationsEnabled: true,
      canScheduleExactAlarms: true,
    });

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayAlarmAudio: { startAlarm, stopAlarm, playOnce, getAudioDiagnostics },
      },
    };

    const diag = await audioCoordinator.getNativeAudioDiagnostics();
    expect(diag.nativeAvailable).toBe(true);
    expect(diag.mediaVolume).toBe(0);
    expect(diag.alarmVolume).toBe(6);

    const started = await audioCoordinator.startAlertLoop({
      alertId: 'alm_morning',
      category: 'alarm',
      title: 'Wake Up',
      body: '06:30',
      soundId: 'sunrise_harp',
      volume01: 0.9,
      rampSec: 15,
      prefs: DEFAULT_NOTIFICATION_PREFS,
    });
    expect(started.usedNative).toBe(true);
    expect(started.stream).toBe('alarm');
    expect(startAlarm).toHaveBeenCalledWith(
      expect.objectContaining({
        alertId: 'alm_morning',
        usage: 'alarm',
        soundId: 'sunrise_harp',
        loop: true,
      })
    );

    const testRes = await audioCoordinator.playCategoryBurst({
      category: 'timer_completion',
      soundId: 'classic_bell',
      prefs: DEFAULT_NOTIFICATION_PREFS,
    });
    expect(testRes.usedNative).toBe(true);
    expect(testRes.stream).toBe('alarm');
    expect(playOnce).toHaveBeenCalledWith(expect.objectContaining({ usage: 'alarm', soundId: 'classic_bell' }));

    await audioCoordinator.stopAlertLoop('alm_morning');
    expect(stopAlarm).toHaveBeenCalledTimes(1);
  });

  it('coordinates alarm and music playback accurately: pauses/ducks playing music, resumes after dismiss, and NEVER resumes music that was already paused', async () => {
    let musicPlaying = true;
    const pauseForAlert = vi.fn(() => {
      musicPlaying = false;
    });
    const setDuckFactor = vi.fn();
    const fadeOutForAlert = vi.fn(() => {
      musicPlaying = false;
    });
    const resumeAfterAlert = vi.fn(() => {
      musicPlaying = true;
    });

    const unregister = audioCoordinator.registerMusicHooks({
      isPlaying: () => musicPlaying,
      pauseForAlert,
      setDuckFactor,
      fadeOutForAlert,
      resumeAfterAlert,
    });

    // Scenario A: Music IS playing + policy = pause + autoResume = true
    await audioCoordinator.startAlertLoop({
      alertId: 'alm_1',
      category: 'alarm',
      title: 'Alarm 1',
      body: 'Test',
      volume01: 0.8,
      prefs: {
        ...DEFAULT_NOTIFICATION_PREFS,
        audioRouting: { ...DEFAULT_AUDIO_ROUTING_PREFS, alarmMusicPolicy: 'pause', autoResumeMusicAfterAlert: true },
      },
    });
    expect(pauseForAlert).toHaveBeenCalledTimes(1);
    expect(musicPlaying).toBe(false);

    await audioCoordinator.stopAlertLoop('alm_1');
    expect(resumeAfterAlert).toHaveBeenCalledTimes(1);
    expect(musicPlaying).toBe(true);

    // Scenario B: User deliberately paused music BEFORE alarm fires -> must NOT unexpectedly resume!
    musicPlaying = false;
    resumeAfterAlert.mockClear();
    pauseForAlert.mockClear();
    await audioCoordinator.startAlertLoop({
      alertId: 'alm_2',
      category: 'alarm',
      title: 'Alarm 2',
      body: 'Test',
      volume01: 0.8,
      prefs: {
        ...DEFAULT_NOTIFICATION_PREFS,
        audioRouting: { ...DEFAULT_AUDIO_ROUTING_PREFS, alarmMusicPolicy: 'pause', autoResumeMusicAfterAlert: true },
      },
    });
    expect(pauseForAlert).not.toHaveBeenCalled();
    await audioCoordinator.stopAlertLoop('alm_2');
    expect(resumeAfterAlert).not.toHaveBeenCalled();
    expect(musicPlaying).toBe(false);

    // Scenario C: Duck mode lowers music volume and restores to 1.0 on dismiss
    musicPlaying = true;
    setDuckFactor.mockClear();
    await audioCoordinator.startAlertLoop({
      alertId: 'alm_3',
      category: 'alarm',
      title: 'Alarm 3',
      body: 'Test',
      volume01: 0.8,
      prefs: {
        ...DEFAULT_NOTIFICATION_PREFS,
        audioRouting: { ...DEFAULT_AUDIO_ROUTING_PREFS, alarmMusicPolicy: 'duck', duckLevelPct: 20, autoResumeMusicAfterAlert: true },
      },
    });
    expect(setDuckFactor).toHaveBeenCalledWith(0.2);
    await audioCoordinator.stopAlertLoop('alm_3');
    expect(setDuckFactor).toHaveBeenLastCalledWith(1.0);

    unregister();
  });

  it('suppresses duplicate timer completion bursts within the dedupe window and formats MM:SS, HH:MM:SS, and multi-day chronometers cleanly', async () => {
    const first = await audioCoordinator.playCategoryBurst({
      category: 'timer_completion',
      soundId: 'bell',
      dedupeKey: 'tmr:same:123',
      prefs: DEFAULT_NOTIFICATION_PREFS,
      coordinateMusic: false,
    });
    const dup = await audioCoordinator.playCategoryBurst({
      category: 'timer_completion',
      soundId: 'bell',
      dedupeKey: 'tmr:same:123',
      prefs: DEFAULT_NOTIFICATION_PREFS,
      coordinateMusic: false,
    });
    expect(first.suppressed).toBeUndefined();
    expect(dup.suppressed).toBe(true);

    // Duration formats: MM:SS, HH:MM:SS, Days+HH:MM:SS
    expect(formatChronometerDuration(95)).toBe('01:35');
    expect(formatChronometerDuration(3665)).toBe('01:01:05');
    expect(formatChronometerDuration(90061)).toBe('1d 01:01:01');

    // Enhanced custom chronometer payload reaches native plugin with quickAddSec, progress bar, lap badge & groupMode
    const upsertChronometer = vi.fn().mockResolvedValue({ ok: true, notificationId: 920123 });
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: { PlanadayChronometer: { upsertChronometer, cancelChronometer: vi.fn() } },
    };

    const ok = await upsertNativeChronometerNotification({
      id: 'tmr_pasta',
      kind: 'timer',
      title: 'Pasta Boil',
      body: 'Ends at 6:15 PM',
      running: true,
      countDown: true,
      baseEpochMs: Date.now() + 600_000,
      actions: ['pause_resume', 'add_quick', 'stop'],
      quickAddSec: 300,
      useCustomLayout: true,
      showProgressBar: true,
      progressMaxSec: 600,
      progressElapsedSec: 120,
      groupMode: 'grouped',
      staticTimeLabel: '08:00',
    });
    expect(ok).toBe(true);
    expect(upsertChronometer).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tmr_pasta',
        quickAddSec: 300,
        useCustomLayout: true,
        showProgressBar: true,
        groupMode: 'grouped',
      })
    );
  });
});
