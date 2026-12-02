import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALARM_RINGTONES, audioEngine } from '../src/core/audio';
import { normalizeAlarmPayload } from '../src/core/alarmSchedule';
import { alarmRampSeconds, playbackGain, rampGain } from '../src/core/alarmVolume';
import { audioCoordinator, resolveAudioStreamForCategory } from '../src/core/audioCoordinator';

const volumes = [0, 1, 2, 3, 5, 10, 15, 25, 50, 75, 100];

afterEach(() => {
  audioCoordinator.__resetForTests();
  audioEngine.stopAlarmLoop();
  Reflect.deleteProperty(window, 'Capacitor');
  vi.unstubAllGlobals();
});

describe('individual alarm volume', () => {
  it.each(volumes)('preserves a saved %i percent', volume => {
    expect(normalizeAlarmPayload({ volume }).volume).toBe(volume);
  });

  it.each(volumes)('keeps a %i percent ramp monotonic and inside its target', volume => {
    const target = playbackGain(volume / 100);
    for (const duration of [5000, 300_000, 3_600_000]) {
      let last = rampGain(target, -1, duration);
      expect(last).toBe(0);
      for (let sample = 0; sample <= 100; sample++) {
        const gain = rampGain(target, duration * sample / 100, duration);
        expect(gain).toBeGreaterThanOrEqual(last);
        expect(gain).toBeLessThanOrEqual(target);
        last = gain;
      }
      expect(last).toBe(target);
      expect(rampGain(target, duration * 2, duration)).toBe(target);
    }
    expect(rampGain(target, 0, 0)).toBe(target);
  });

  it('clamps invalid gain and ramp duration inputs', () => {
    for (const value of [-0.1, NaN, Infinity, -Infinity]) expect(playbackGain(value)).toBe(0);
    expect(playbackGain(1.3)).toBe(1);
    expect(alarmRampSeconds(9000)).toBe(3600);
    expect(alarmRampSeconds(0)).toBe(0);
    expect(alarmRampSeconds(undefined)).toBe(30);
  });

  it('clamps finite out-of-range values and defaults missing or invalid values', () => {
    expect(normalizeAlarmPayload({ volume: -1 }).volume).toBe(0);
    expect(normalizeAlarmPayload({ volume: 101 }).volume).toBe(100);
    for (const volume of [undefined, null, '', '0', NaN, Infinity]) {
      expect(normalizeAlarmPayload({ volume }).volume).toBe(85);
    }
  });

  it('uses the Alarm stream for wake-up alarms with older routing preferences', () => {
    expect(resolveAudioStreamForCategory('alarm', { alarmsStream: 'media' })).toBe('alarm');
    expect(resolveAudioStreamForCategory('alarm', { alarmsStream: 'notification' })).toBe('alarm');
  });

  it('shares exact gains with Android previews, loop playback and distinct one-shot routes', async () => {
    const playAlarmPreview = vi.fn().mockResolvedValue({ ok: true });
    const stopAlarmPreview = vi.fn().mockResolvedValue({ ok: true });
    const startAlarm = vi.fn().mockResolvedValue({ ok: true });
    const stopAlarm = vi.fn().mockResolvedValue({ ok: true });
    const playOnce = vi.fn().mockResolvedValue({ ok: true });
    Object.assign(window, { Capacitor: {
      isNativePlatform: () => true,
      Plugins: { PlanadayAlarmAudio: { playAlarmPreview, stopAlarmPreview, startAlarm, stopAlarm, playOnce } },
    } });
    await audioCoordinator.startAlarmPreview('morning_dew', 0.01, 120);
    expect(playAlarmPreview).toHaveBeenCalledWith(expect.objectContaining({ soundId: 'morning_dew', volume: 0.01, rampSec: 120 }));
    await audioCoordinator.startAlertLoop({
      alertId: 'silent', category: 'alarm', title: '', body: '', volume01: 0, rampSec: 300, vibrate: false,
    });
    expect(stopAlarmPreview).toHaveBeenCalledOnce();
    expect(startAlarm).toHaveBeenCalledWith(expect.objectContaining({ volume: 0, rampSec: 300, usage: 'alarm', vibrate: false }));
    expect(await audioCoordinator.startAlarmPreview('morning_dew', 1, 0)).toBe(false);
    expect(playAlarmPreview).toHaveBeenCalledOnce();
    await audioCoordinator.stopAlertLoop('silent');
    await audioCoordinator.playCategoryBurst({ category: 'reminder', volume01: 0 });
    expect(playOnce).not.toHaveBeenCalled();
    await audioCoordinator.playCategoryBurst({ category: 'reminder', volume01: 0.01 });
    expect(playOnce).toHaveBeenCalledWith(expect.objectContaining({ volume: 0.01, usage: 'notification' }));
  });

  it('applies exact gain to bundled web audio and skips every source for a zero target', async () => {
    const instances: Array<{ url: string; volume: number; loop?: boolean }> = [];
    class Media {
      volume = 1;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      constructor(public url: string) { instances.push(this); }
    }
    vi.stubGlobal('Audio', Media);
    await audioEngine.startAlarmLoop('morning_dew', 0, 300);
    await audioEngine.startAlarmLoop('blob:missing', 0, 300);
    expect(instances).toHaveLength(0);
    await audioEngine.startAlarmLoop('morning_dew', 0.01, 0);
    expect(instances[0]).toMatchObject({ url: '/alarm-sounds/morning_dew.mp3', volume: 0.01, loop: true });
  });

  it('registers unique, stable IDs and ships eight non-empty MP3 assets', () => {
    const sounds = ALARM_RINGTONES.map(sound => sound.id);
    expect(new Set(sounds).size).toBe(16);
    expect(sounds.slice(0, 8)).toEqual([
      'sunrise_harp', 'classic_bell', 'radar_pulse', 'morning_chimes', 'retro_digital', 'bright_marimba', 'zen_bowl', 'urgent_siren',
    ]);
    const assets = ALARM_RINGTONES.filter(sound => sound.bundled).map(sound => sound.id + '.mp3');
    expect(assets).toHaveLength(8);
    const dir = resolve('public/alarm-sounds');
    expect(readdirSync(dir).sort()).toEqual(assets.sort());
    for (const asset of assets) {
      const bytes = readFileSync(join(dir, asset));
      expect(bytes.length).toBeGreaterThan(50000);
      expect(bytes.subarray(0, 3).toString()).toBe('ID3');
    }
  });
});
