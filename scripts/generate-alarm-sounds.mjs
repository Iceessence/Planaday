// Generate the original Planaday alarm library. FFmpeg is a development-only encoder.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const output = fileURLToPath(new URL('../public/alarm-sounds/', import.meta.url));
mkdirSync(output, { recursive: true });
const rate = 24000;
const seconds = 16;
const samples = rate * seconds;
const tau = 2 * Math.PI;
const smooth = t => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t)))) / 2;

function tones(mix, notes, voice) {
  for (const [start, hz, duration, amplitude] of notes) {
    const offset = Math.round(start * rate);
    const length = Math.min(samples - offset, Math.round(duration * rate));
    for (let i = 0; i < length; i++) mix[offset + i] += amplitude * voice(i / rate, hz, duration);
  }
}

function piano(t, hz, duration) {
  const phase = tau * hz * t;
  return smooth(t / 0.10) * smooth((duration - t) / 0.4) *
    (Math.sin(phase) * Math.exp(-1.14 * t) + 0.26 * Math.sin(phase * 2.002) * Math.exp(-2.4 * t)
      + 0.11 * Math.sin(phase * 3.008) * Math.exp(-3.5 * t));
}

function pad(t, hz, duration) {
  const phase = tau * hz * t;
  return smooth(t / 2.5) * smooth((duration - t) / 2.8) *
    (0.65 * Math.sin(phase) + 0.25 * Math.sin(phase * 1.003) + 0.10 * Math.sin(phase * 2));
}

function bell(t, hz, duration) {
  const phase = tau * hz * t;
  return smooth(t / 0.15) * smooth((duration - t) / 0.45) *
    (0.8 * Math.sin(phase) * Math.exp(-1.7 * t) + 0.2 * Math.sin(phase * 2.41) * Math.exp(-4 * t));
}

function birdsong(t, hz, duration) {
  const sweep = 72 * Math.sin(t * tau * 4.8) + 130 * Math.sin(t * Math.PI / duration);
  const phase = tau * (hz * t + 40 * t * t) + sweep / 18;
  return smooth(t / 0.07) * smooth((duration - t) / 0.09) *
    (0.92 * Math.sin(phase) + 0.08 * Math.sin(phase * 2));
}

function flute(t, hz, duration) {
  const phase = tau * hz * t + 0.24 * Math.sin(tau * 4.2 * t);
  return smooth(t / 0.52) * smooth((duration - t) / 0.65) *
    (0.90 * Math.sin(phase) + 0.10 * Math.sin(phase * 2));
}

function noise(mix, seed, lowCut, highCut, amplitude, motion) {
  let state = seed;
  let upper = 0;
  let lower = 0;
  const upperCoeff = 1 - Math.exp(-tau * highCut / rate);
  const lowerCoeff = 1 - Math.exp(-tau * lowCut / rate);
  for (let i = 0; i < samples; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const white = state / 0x80000000 - 1;
    upper += upperCoeff * (white - upper);
    lower += lowerCoeff * (upper - lower);
    mix[i] += amplitude * (upper - lower) * motion(i / rate);
  }
}

const sounds = {
  morning_dew(mix) {
    tones(mix, [[0.6, 261.63, 3.1, 0.15], [3.6, 329.63, 3.2, 0.14], [6.55, 392, 3.7, 0.14],
      [9.9, 440, 2.2, 0.10], [11.4, 329.63, 3, 0.13], [13.6, 293.66, 2, 0.10]], piano);
  },
  first_light(mix) {
    tones(mix, [[0, 146.83, 9, 0.065], [0.5, 220, 8, 0.06], [1.8, 293.66, 7, 0.045],
      [5.8, 164.81, 10.2, 0.065], [6.3, 246.94, 9.7, 0.052], [8, 329.63, 7.7, 0.038]], pad);
  },
  forest_awakening(mix) {
    noise(mix, 30, 130, 1050, 0.15, t => 0.78 + 0.22 * Math.sin(tau * t / 16));
    tones(mix, [[1.5, 740, 0.28, 0.06], [1.88, 910, 0.25, 0.047], [4.1, 640, 0.45, 0.052],
      [7.6, 825, 0.32, 0.05], [8.2, 995, 0.29, 0.043], [11.8, 685, 0.52, 0.054],
      [13.1, 791, 0.37, 0.04]], birdsong);
  },
  ocean_sunrise(mix) {
    noise(mix, 31, 35, 480, 0.31, t => 0.32 + 0.68 * Math.pow(Math.sin(Math.PI * t / 5.3), 2));
    tones(mix, [[0.4, 196, 7.6, 0.055], [2.8, 293.66, 6, 0.053], [7.1, 220, 8.9, 0.048],
      [10.3, 329.63, 5.5, 0.042]], pad);
  },
  bamboo_garden(mix) {
    noise(mix, 32, 390, 2270, 0.072, t => 0.75 + 0.25 * Math.sin(tau * t / 3.2));
    noise(mix, 77, 185, 960, 0.082, t => 0.75 + 0.25 * Math.cos(tau * t / 5.3));
    tones(mix, [[0.9, 349.23, 1.2, 0.12], [2.2, 523.25, 1.2, 0.09], [5.2, 440, 1.2, 0.10],
      [6.8, 293.66, 1.4, 0.093], [9.4, 392, 1.1, 0.11], [11.1, 587.33, 1.2, 0.085],
      [13.4, 349.23, 1.5, 0.096]], bell);
  },
  celestial_drift(mix) {
    tones(mix, [[0, 261.63, 13.8, 0.056], [1.6, 392, 13.7, 0.039], [4.8, 523.25, 11, 0.027],
      [7.2, 329.63, 8.8, 0.03]], pad);
    tones(mix, [[2.2, 659.25, 2.4, 0.068], [5.4, 783.99, 2.4, 0.053], [10, 880, 2.5, 0.058],
      [12.8, 587.33, 2.5, 0.05]], bell);
  },
  gentle_rain(mix) {
    noise(mix, 33, 410, 3100, 0.13, t => 0.83 + 0.17 * Math.cos(tau * t / 8));
    noise(mix, 78, 140, 900, 0.075, t => 0.80 + 0.20 * Math.sin(tau * t / 4));
    tones(mix, [[2.8, 293.66, 2.8, 0.08], [6.1, 349.23, 3.3, 0.075], [9.6, 440, 3, 0.065],
      [13, 349.23, 2.8, 0.075]], piano);
  },
  mountain_morning(mix) {
    noise(mix, 34, 110, 680, 0.19, t => 0.66 + 0.34 * Math.sin(tau * t / 8));
    tones(mix, [[0.9, 392, 2.5, 0.08], [3.5, 440, 2.1, 0.08], [6.2, 523.25, 2.9, 0.075],
      [9.7, 493.88, 2.5, 0.068], [12.5, 392, 2.9, 0.08]], flute);
  },
};

for (const [id, render] of Object.entries(sounds)) {
  const mix = new Float64Array(samples);
  render(mix);
  let peak = 0;
  let sumSquares = 0;
  for (let i = 0; i < samples; i++) {
    mix[i] *= smooth(i / (rate * 0.45)) * smooth((samples - 1 - i) / (rate * 0.45));
    peak = Math.max(peak, Math.abs(mix[i]));
    sumSquares += mix[i] ** 2;
  }
  const rms = Math.sqrt(sumSquares / samples);
  const attenuation = Math.min(1, 0.24 / peak, 0.045 / rms);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) pcm.writeInt16LE(Math.round(mix[i] * attenuation * 32767), i * 2);
  const result = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 's16le',
    '-ar', String(rate), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '48k',
    '-map_metadata', '-1', join(output, id + '.mp3')], { input: pcm, stdio: ['pipe', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) throw result.error ?? new Error('Could not encode ' + id);
  console.log(id, 'peak dBFS', (20 * Math.log10(peak * attenuation)).toFixed(1),
    'RMS dBFS', (20 * Math.log10(rms * attenuation)).toFixed(1));
}
