// Offline Web Audio Synthesized Ambient Soundscapes, Alarm Ringtones, Custom Blob Audio & Chimes
import { getBlobObjectUrl } from './db';
import type { AlarmRingtoneId } from './alarmSchedule';
import { alarmRampSeconds, playbackGain, rampGain } from './alarmVolume';

export type SoundscapeChannel = 'brown' | 'pink' | 'white' | 'rain' | 'cafe' | 'lofi';

export interface AlarmRingtoneDef {
  id: AlarmRingtoneId;
  name: string;
  emoji: string;
  description: string;
  loopIntervalMs: number;
  category: 'Piano and melodic' | 'Ambient' | 'Nature' | 'Traditional alarms';
  bundled?: boolean;
}

export const ALARM_RINGTONES: AlarmRingtoneDef[] = [
  { id: 'sunrise_harp', name: 'Sunrise Harp', emoji: '🌅', description: 'Warm ascending harp arpeggio', loopIntervalMs: 2600, category: 'Piano and melodic' },
  { id: 'classic_bell', name: 'Classic Twin Bell', emoji: '🔔', description: 'Crisp nostalgic double-ring bell', loopIntervalMs: 2100, category: 'Traditional alarms' },
  { id: 'radar_pulse', name: 'Radar Pulse', emoji: '📡', description: 'Modern rhythmic smartphone pulse', loopIntervalMs: 2000, category: 'Traditional alarms' },
  { id: 'morning_chimes', name: 'Morning Chimes', emoji: '🎐', description: 'Peaceful pentatonic wind chimes', loopIntervalMs: 2800, category: 'Piano and melodic' },
  { id: 'retro_digital', name: 'Retro Bedside Beep', emoji: '📟', description: 'Classic digital 4-beep clock', loopIntervalMs: 1800, category: 'Traditional alarms' },
  { id: 'bright_marimba', name: 'Bright Marimba', emoji: '🎵', description: 'Cheerful upbeat wake-up melody', loopIntervalMs: 2400, category: 'Piano and melodic' },
  { id: 'zen_bowl', name: 'Zen Singing Bowl', emoji: '🪷', description: 'Deep resonant temple harmonic', loopIntervalMs: 3200, category: 'Ambient' },
  { id: 'urgent_siren', name: 'Urgent Wake Alert', emoji: '🚨', description: 'High-contrast dual-tone wake-up', loopIntervalMs: 1700, category: 'Traditional alarms' },
  { id: 'morning_dew', name: 'Morning Dew', emoji: '🎹', description: 'Warm, widely spaced piano notes', loopIntervalMs: 16000, category: 'Piano and melodic', bundled: true },
  { id: 'first_light', name: 'First Light', emoji: '🌤️', description: 'Slowly evolving warm tones', loopIntervalMs: 16000, category: 'Ambient', bundled: true },
  { id: 'forest_awakening', name: 'Forest Awakening', emoji: '🌿', description: 'Soft birdsong and forest ambience', loopIntervalMs: 16000, category: 'Nature', bundled: true },
  { id: 'ocean_sunrise', name: 'Ocean Sunrise', emoji: '🌊', description: 'Soft waves and distant melodic tones', loopIntervalMs: 16000, category: 'Nature', bundled: true },
  { id: 'bamboo_garden', name: 'Bamboo Garden', emoji: '🎋', description: 'Mellow bamboo chimes over flowing water', loopIntervalMs: 16000, category: 'Nature', bundled: true },
  { id: 'celestial_drift', name: 'Celestial Drift', emoji: '✨', description: 'Airy pads with delicate bells', loopIntervalMs: 16000, category: 'Ambient', bundled: true },
  { id: 'gentle_rain', name: 'Gentle Rain', emoji: '🌧️', description: 'Light rainfall with soft piano', loopIntervalMs: 16000, category: 'Nature', bundled: true },
  { id: 'mountain_morning', name: 'Mountain Morning', emoji: '🏔️', description: 'Airy flute and a light breeze', loopIntervalMs: 16000, category: 'Nature', bundled: true },
];

export const ALARM_SOUND_CATEGORIES = ['Piano and melodic', 'Ambient', 'Nature', 'Traditional alarms'] as const;

export function getRingtoneLabel(ringtoneId?: string, customName?: string): string {
  if (!ringtoneId) return '🌅 Sunrise Harp';
  if (ringtoneId.startsWith('blob:')) return `🎶 ${customName || 'Custom Audio'}`;
  const found = ALARM_RINGTONES.find((r) => r.id === ringtoneId);
  return found ? `${found.emoji} ${found.name}` : '🌅 Sunrise Harp';
}

type ToneDef = { freq: number; delay: number; dur: number; wave: OscillatorType; gainMul?: number };

const RINGTONE_PATTERNS: Partial<Record<AlarmRingtoneId, ToneDef[]>> & { sunrise_harp: ToneDef[] } = {
  sunrise_harp: [
    { freq: 392.0, delay: 0.0, dur: 0.55, wave: 'sine' },
    { freq: 493.88, delay: 0.16, dur: 0.55, wave: 'sine' },
    { freq: 587.33, delay: 0.32, dur: 0.6, wave: 'sine' },
    { freq: 739.99, delay: 0.48, dur: 0.65, wave: 'sine' },
    { freq: 783.99, delay: 0.66, dur: 0.9, wave: 'triangle' },
    { freq: 987.77, delay: 0.86, dur: 1.0, wave: 'sine' },
  ],
  classic_bell: [
    { freq: 1180, delay: 0.0, dur: 0.11, wave: 'triangle' },
    { freq: 1480, delay: 0.09, dur: 0.11, wave: 'triangle' },
    { freq: 1180, delay: 0.18, dur: 0.11, wave: 'triangle' },
    { freq: 1480, delay: 0.27, dur: 0.11, wave: 'triangle' },
    { freq: 1180, delay: 0.36, dur: 0.11, wave: 'triangle' },
    { freq: 1480, delay: 0.45, dur: 0.14, wave: 'triangle' },
    { freq: 1180, delay: 0.85, dur: 0.11, wave: 'triangle' },
    { freq: 1480, delay: 0.94, dur: 0.11, wave: 'triangle' },
    { freq: 1180, delay: 1.03, dur: 0.11, wave: 'triangle' },
    { freq: 1480, delay: 1.12, dur: 0.15, wave: 'triangle' },
  ],
  radar_pulse: [
    { freq: 880, delay: 0.0, dur: 0.12, wave: 'sawtooth', gainMul: 0.55 },
    { freq: 1318.5, delay: 0.14, dur: 0.12, wave: 'sawtooth', gainMul: 0.55 },
    { freq: 880, delay: 0.28, dur: 0.12, wave: 'sawtooth', gainMul: 0.55 },
    { freq: 1318.5, delay: 0.42, dur: 0.12, wave: 'sawtooth', gainMul: 0.55 },
    { freq: 880, delay: 0.72, dur: 0.12, wave: 'sawtooth', gainMul: 0.55 },
    { freq: 1318.5, delay: 0.86, dur: 0.22, wave: 'sawtooth', gainMul: 0.55 },
  ],
  morning_chimes: [
    { freq: 523.25, delay: 0.0, dur: 0.7, wave: 'sine' },
    { freq: 659.25, delay: 0.22, dur: 0.7, wave: 'sine' },
    { freq: 783.99, delay: 0.44, dur: 0.75, wave: 'sine' },
    { freq: 1046.5, delay: 0.7, dur: 0.9, wave: 'sine' },
    { freq: 880.0, delay: 1.05, dur: 0.85, wave: 'sine' },
    { freq: 1174.66, delay: 1.35, dur: 0.95, wave: 'sine' },
  ],
  retro_digital: [
    { freq: 1040, delay: 0.0, dur: 0.1, wave: 'square', gainMul: 0.42 },
    { freq: 1040, delay: 0.15, dur: 0.1, wave: 'square', gainMul: 0.42 },
    { freq: 1040, delay: 0.3, dur: 0.1, wave: 'square', gainMul: 0.42 },
    { freq: 1040, delay: 0.45, dur: 0.1, wave: 'square', gainMul: 0.42 },
    { freq: 1040, delay: 0.88, dur: 0.1, wave: 'square', gainMul: 0.42 },
    { freq: 1040, delay: 1.03, dur: 0.1, wave: 'square', gainMul: 0.42 },
    { freq: 1040, delay: 1.18, dur: 0.1, wave: 'square', gainMul: 0.42 },
  ],
  bright_marimba: [
    { freq: 523.25, delay: 0.0, dur: 0.22, wave: 'triangle' },
    { freq: 659.25, delay: 0.16, dur: 0.22, wave: 'triangle' },
    { freq: 783.99, delay: 0.32, dur: 0.22, wave: 'triangle' },
    { freq: 659.25, delay: 0.48, dur: 0.2, wave: 'triangle' },
    { freq: 880.0, delay: 0.66, dur: 0.26, wave: 'triangle' },
    { freq: 1046.5, delay: 0.88, dur: 0.5, wave: 'triangle' },
  ],
  zen_bowl: [
    { freq: 261.63, delay: 0.0, dur: 2.3, wave: 'sine', gainMul: 0.85 },
    { freq: 523.25, delay: 0.02, dur: 1.9, wave: 'sine', gainMul: 0.45 },
    { freq: 784.88, delay: 0.04, dur: 1.5, wave: 'sine', gainMul: 0.22 },
  ],
  urgent_siren: [
    { freq: 960, delay: 0.0, dur: 0.2, wave: 'square', gainMul: 0.45 },
    { freq: 1280, delay: 0.22, dur: 0.2, wave: 'square', gainMul: 0.45 },
    { freq: 960, delay: 0.44, dur: 0.2, wave: 'square', gainMul: 0.45 },
    { freq: 1280, delay: 0.66, dur: 0.2, wave: 'square', gainMul: 0.45 },
    { freq: 1440, delay: 0.92, dur: 0.32, wave: 'sawtooth', gainMul: 0.5 },
  ],
};

class OfflineAudioEngine {
  private ctx: AudioContext | null = null;
  private channels = new Map<SoundscapeChannel, { stop: () => void; gain: GainNode }>();
  private channelVolumes: Record<SoundscapeChannel, number> = {
    brown: 0,
    pink: 0,
    white: 0,
    rain: 0,
    cafe: 0,
    lofi: 0,
  };
  private alarmIntervalId: number | null = null;
  private alarmRampTimeoutId: number | null = null;
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeObjectUrl: string | null = null;
  private activeAlarmGain: GainNode | null = null;
  private generation = 0;
  private alarmOscillators = new Set<OscillatorNode>();

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private playToneSequence(notes: ToneDef[], volume: number, alarmOutput?: GainNode) {
    if (!Number.isFinite(volume) || volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const clampedVol = playbackGain(volume);
    const now = ctx.currentTime;
    const multiplier = ({ wave, gainMul }: ToneDef) => gainMul ?? (wave === 'square' ? 0.38 : 0.72);
    const maxOverlap = Math.max(...notes.map(({ delay: at }) => notes.reduce((sum, note) =>
      note.delay <= at && note.delay + note.dur > at ? sum + multiplier(note) : sum, 0)));
    const attenuation = maxOverlap > 0.82 ? 0.82 / maxOverlap : 1;

    notes.forEach(({ freq, delay, dur, wave, gainMul }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      const peakGain = clampedVol * multiplier({ freq, delay, dur, wave, gainMul }) * attenuation;
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(0, now + delay);
      gain.gain.linearRampToValueAtTime(peakGain, now + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(peakGain * 0.001, now + delay + dur - 0.01);
      gain.gain.linearRampToValueAtTime(0, now + delay + dur);
      osc.connect(gain);
      gain.connect(alarmOutput ?? ctx.destination);
      if (alarmOutput) this.alarmOscillators.add(osc);
      osc.onended = () => { this.alarmOscillators.delete(osc); osc.disconnect(); gain.disconnect(); };
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.04);
    });
  }

  public playChime(
    type: 'soft' | 'bell' | 'complete' | 'marimba' | 'classic_alarm' | 'woodblock' | 'bright' = 'soft',
    volume = 0.45
  ) {
    const patterns: Record<string, ToneDef[]> = {
      soft: [{ freq: 587.33, delay: 0, dur: 0.55, wave: 'sine' }],
      bell: [
        { freq: 880, delay: 0, dur: 0.55, wave: 'sine' },
        { freq: 659.25, delay: 0.14, dur: 0.65, wave: 'sine' },
      ],
      complete: [
        { freq: 523.25, delay: 0, dur: 0.4, wave: 'sine' },
        { freq: 659.25, delay: 0.12, dur: 0.4, wave: 'sine' },
        { freq: 783.99, delay: 0.24, dur: 0.65, wave: 'sine' },
      ],
      marimba: [
        { freq: 440, delay: 0, dur: 0.28, wave: 'triangle' },
        { freq: 554.37, delay: 0.11, dur: 0.28, wave: 'triangle' },
        { freq: 659.25, delay: 0.22, dur: 0.35, wave: 'triangle' },
        { freq: 880, delay: 0.34, dur: 0.55, wave: 'triangle' },
      ],
      classic_alarm: [
        { freq: 920, delay: 0, dur: 0.14, wave: 'square' },
        { freq: 920, delay: 0.18, dur: 0.14, wave: 'square' },
        { freq: 920, delay: 0.36, dur: 0.14, wave: 'square' },
        { freq: 920, delay: 0.64, dur: 0.14, wave: 'square' },
        { freq: 920, delay: 0.82, dur: 0.14, wave: 'square' },
      ],
      woodblock: [
        { freq: 760, delay: 0, dur: 0.11, wave: 'triangle' },
        { freq: 1020, delay: 0.14, dur: 0.13, wave: 'triangle' },
      ],
      bright: [
        { freq: 659.25, delay: 0, dur: 0.22, wave: 'sine' },
        { freq: 880, delay: 0.11, dur: 0.22, wave: 'sine' },
        { freq: 1174.66, delay: 0.22, dur: 0.55, wave: 'sine' },
      ],
    };

    this.playToneSequence(patterns[type] ?? patterns.bell, volume);
  }

  public playRingtoneOnce(ringtoneId = 'sunrise_harp', volume = 0.75): Promise<void> {
    return this.playAlarmSound(ringtoneId, playbackGain(volume), 0, false);
  }

  public startAlarmLoop(ringtoneId = 'sunrise_harp', volume = 0.85, rampSec = 20): Promise<void> {
    return this.playAlarmSound(ringtoneId, playbackGain(volume), alarmRampSeconds(rampSec, 20) * 1000, true);
  }

  private async playAlarmSound(ringtoneId: string, target: number, rampMs: number, loop: boolean) {
    this.stopAlarmLoop();
    if (target === 0) return;
    const generation = this.generation;
    const custom = ringtoneId.startsWith('blob:');
    const def = ALARM_RINGTONES.find(ringtone => ringtone.id === ringtoneId);
    const customUrl = custom ? await getBlobObjectUrl(ringtoneId.slice(5), false, true).catch(() => null) : null;
    if (generation !== this.generation) {
      if (customUrl) URL.revokeObjectURL(customUrl);
      return;
    }

    const path = customUrl ?? (def?.bundled ? `${import.meta.env.BASE_URL}alarm-sounds/${def.id}.mp3` : null);
    let startedAt = performance.now();
    if (path && typeof Audio !== 'undefined') {
      const audio = new Audio(path);
      this.activeObjectUrl = customUrl;
      this.activeHtmlAudio = audio;
      audio.loop = loop;
      audio.volume = rampGain(target, 0, rampMs);
      let playing = false;
      const useFallback = () => {
        if (generation !== this.generation) return;
        this.stopAlarmLoop();
        this.startSynthPlayback('sunrise_harp', target, rampMs, playing ? performance.now() - startedAt : 0, loop);
      };
      audio.onerror = useFallback;
      audio.onended = () => {
        if (this.activeHtmlAudio === audio) this.stopAlarmLoop();
      };
      try {
        await audio.play();
        if (generation !== this.generation) return;
        playing = true;
        startedAt = performance.now();
        if (rampMs > 0) {
          const applyGain = () => {
            if (this.activeHtmlAudio !== audio) return;
            const elapsed = performance.now() - startedAt;
            audio.volume = rampGain(target, elapsed, rampMs);
            if (elapsed < rampMs) {
              this.alarmRampTimeoutId = window.setTimeout(applyGain, Math.min(50, rampMs - elapsed));
            }
          };
          applyGain();
        }
      } catch {
        useFallback();
      }
      return;
    }

    if (customUrl) URL.revokeObjectURL(customUrl);
    this.startSynthPlayback(def?.id ?? 'sunrise_harp', target, rampMs, 0, loop);
  }

  private startSynthPlayback(id: AlarmRingtoneId, target: number, rampMs: number, elapsed: number, loop: boolean) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const notes = RINGTONE_PATTERNS[id] ?? RINGTONE_PATTERNS.sunrise_harp;
    const interval = ALARM_RINGTONES.find(ringtone => ringtone.id === id)?.loopIntervalMs ?? 2600;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(rampGain(target, elapsed, rampMs), ctx.currentTime);
    if (rampMs > elapsed) {
      gain.gain.linearRampToValueAtTime(target, ctx.currentTime + (rampMs - elapsed) / 1000);
    }
    gain.connect(ctx.destination);
    this.activeAlarmGain = gain;
    const play = () => this.playToneSequence(notes, 1, gain);
    play();
    if (loop) this.alarmIntervalId = window.setInterval(play, interval);
  }

  public stopAlarmLoop(): void {
    this.generation++;
    this.activeAlarmGain?.disconnect();
    this.activeAlarmGain = null;
    for (const osc of this.alarmOscillators) { try { osc.stop(); } catch { /* already stopped */ } }
    this.alarmOscillators.clear();
    if (this.alarmIntervalId !== null) {
      window.clearInterval(this.alarmIntervalId);
      this.alarmIntervalId = null;
    }
    if (this.alarmRampTimeoutId !== null) {
      window.clearTimeout(this.alarmRampTimeoutId);
      this.alarmRampTimeoutId = null;
    }
    if (this.activeHtmlAudio) {
      try {
        this.activeHtmlAudio.onerror = null;
        this.activeHtmlAudio.onended = null;
        this.activeHtmlAudio.pause();
        this.activeHtmlAudio.currentTime = 0;
      } catch {
        // ignore
      }
      this.activeHtmlAudio = null;
    }
    if (this.activeObjectUrl) {
      try {
        URL.revokeObjectURL(this.activeObjectUrl);
      } catch {
        // ignore
      }
      this.activeObjectUrl = null;
    }
  }

  public speakStep(text: string) {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.rate = 0.96;
        window.speechSynthesis.speak(u);
      } catch {
        this.playChime('bell');
      }
    } else {
      this.playChime('bell');
    }
  }

  public getChannelVolumes(): Record<SoundscapeChannel, number> {
    return { ...this.channelVolumes };
  }

  public setChannelVolume(channel: SoundscapeChannel, volume: number) {
    const clamped = Math.max(0, Math.min(1, volume));
    this.channelVolumes[channel] = clamped <= 0.005 ? 0 : clamped;
    const existing = this.channels.get(channel);

    if (clamped <= 0.005) {
      if (existing) {
        const ctx = this.ctx;
        if (ctx) {
          existing.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12);
          setTimeout(() => existing.stop(), 350);
        } else {
          existing.stop();
        }
        this.channels.delete(channel);
      }
      return;
    }

    if (existing && this.ctx) {
      existing.gain.gain.setTargetAtTime(clamped * 0.35, this.ctx.currentTime, 0.12);
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.setTargetAtTime(clamped * 0.35, ctx.currentTime, 0.25);
    gain.connect(ctx.destination);

    if (channel === 'lofi') {
      const freqs = [220, 261.63, 329.63, 392];
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 650;
      filter.connect(gain);
      const oscs = freqs.map((f) => {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = f;
        o.connect(filter);
        o.start();
        return o;
      });
      this.channels.set(channel, {
        gain,
        stop: () => { oscs.forEach((o) => { try { o.stop(); } catch { /* noop */ } o.disconnect(); }); filter.disconnect(); gain.disconnect(); },
      });
      return;
    }

    const length = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    let b0 = 0, b1 = 0, b2 = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (channel === 'white') {
        data[i] = white * 0.45;
      } else if (channel === 'brown' || channel === 'cafe') {
        lastOut = (lastOut + 0.02 * white) / 1.02;
        data[i] = lastOut * 2.8;
      } else {
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.14;
      }
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    if (channel === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1100;
      filter.Q.value = 0.6;
    } else if (channel === 'cafe') {
      filter.type = 'lowpass';
      filter.frequency.value = 420;
    } else if (channel === 'brown') {
      filter.type = 'lowpass';
      filter.frequency.value = 300;
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 4800;
    }

    src.connect(filter);
    filter.connect(gain);
    src.start();

    this.channels.set(channel, {
      gain,
      stop: () => {
        try {
          src.stop();
          src.disconnect(); filter.disconnect(); gain.disconnect();
        } catch {
          // ignore
        }
      },
    });
  }

  public stopAll() {
    this.stopAlarmLoop();
    for (const ch of Array.from(this.channels.keys())) {
      this.setChannelVolume(ch, 0);
    }
  }
}

export const audioEngine = new OfflineAudioEngine();
