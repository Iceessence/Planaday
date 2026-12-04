// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { aiffToWave } from '../src/core/musicAiff';
import { musicPerformanceSettings, originalStreamCacheKey } from '../src/core/musicPerformance';
import { normalizePlayerLayout, playerLayoutKey } from '../src/core/musicPlayerLayouts';
import type { NavidromeTrack } from '../src/core/navidrome';
import type { AppSettings } from '../src/core/types';

function aiFile(compression?: string) {
  const formatSize = compression ? 24 : 18;
  const audioHeader = 20 + formatSize;
  const buffer = new ArrayBuffer(audioHeader + 20);
  const data = new DataView(buffer);
  const text = (position: number, value: string) => Array.from(value).forEach((character, index) => data.setUint8(position + index, character.charCodeAt(0)));
  text(0, 'FORM'); data.setUint32(4, buffer.byteLength - 8); text(8, compression ? 'AIFC' : 'AIFF');
  text(12, 'COMM'); data.setUint32(16, formatSize); data.setUint16(20, 1); data.setUint32(22, 2); data.setUint16(26, 16);
  data.setUint16(28, 16398); data.setUint32(30, 0xac440000); // 44,100 Hz as an 80-bit extended value
  if (compression) text(38, compression);
  text(audioHeader, 'SSND'); data.setUint32(audioHeader + 4, 12);
  data.setInt16(audioHeader + 16, -1200, compression === 'sowt'); data.setInt16(audioHeader + 18, 3456, compression === 'sowt');
  return buffer;
}

describe('original AIFF PCM playback', () => {
  it.each([undefined, 'NONE', 'twos', 'sowt'])('preserves the exact samples, rate and depth for %s', async compression => {
    const wav = await aiffToWave(aiFile(compression)).arrayBuffer();
    const fields = new DataView(wav);
    expect(fields.getUint32(24, true)).toBe(44100);
    expect(fields.getUint16(34, true)).toBe(16);
    expect(fields.getInt16(44, true)).toBe(-1200);
    expect(fields.getInt16(46, true)).toBe(3456);
  });

  it('rejects unsupported compression and truncated samples', () => {
    expect(() => aiffToWave(aiFile('alaw'))).toThrow('Unsupported');
    expect(() => aiffToWave(aiFile().slice(0, -1))).toThrow('Incomplete');
  });
});

describe('music performance policy', () => {
  it('bounds buffer duration and temporary disk budgets independently from preloading', () => {
    const capped = musicPerformanceSettings({ preloadMode: 'off', cacheMb: 2500000, bufferMode: 'custom', minBufferMs: 14500, maxBufferMs: 20 });
    expect(capped).toMatchObject({ nextTracks: 0, previousTracks: 0, cacheMb: 25600, minBufferMs: 14500, maxBufferMs: 14500 });
    expect(musicPerformanceSettings({ preloadMode: 'instant' })).toMatchObject({ nextTracks: 4, preloadOnCellular: false, preloadOnTailscale: false });
  });

  it('isolates raw cache by account and revision without any URL or file path dependency', () => {
    const track = { id: 'one', serverId: 'a', sourceRevision: 'original', path: 'private/music.flac' } as NavidromeTrack;
    const first = originalStreamCacheKey('owner', 'person', track);
    expect(first).toMatch(/^planaday-audio-v1:[a-f0-9]{64}$/);
    expect(originalStreamCacheKey('owner', 'person', { ...track, path: 'different/path.flac' })).toBe(first);
    expect(originalStreamCacheKey('other', 'person', track)).not.toBe(first);
    expect(originalStreamCacheKey('owner', 'person', { ...track, sourceRevision: 'replacement' })).not.toBe(first);
    expect(originalStreamCacheKey('owner', 'person', { ...track, sourceRevision: undefined })).toBeUndefined();
  });
});

describe('player layout storage and import', () => {
  it('keeps surfaces, workspaces and modes separate', () => {
    const settings = { activeWorkspaceId: 'workspace', activeProfileId: 'profile' } as AppSettings;
    expect(new Set([playerLayoutKey(settings, 'mini'), playerLayoutKey(settings, 'phone'), playerLayoutKey(settings, 'mini', 'advanced'),
      playerLayoutKey({ ...settings, activeWorkspaceId: 'other' }, 'mini')]).size).toBe(4);
  });

  it('preserves explicit order, bounds sizes and retains play/pause in an imported layout', () => {
    const layout = normalizePlayerLayout({ buttons: -15, artwork: 2000, background: 'url(example.test)',
      components: [{ id: 'next', visible: true, size: 85 }, { id: 'play', visible: false, size: 900 }, { id: 'next' }, { id: 'constructor' }] }, 'phone');
    expect(layout).toMatchObject({ buttons: 44, artwork: 420, background: 'theme' });
    expect(layout.components.slice(0, 2)).toEqual([{ id: 'next', visible: true, size: 85 }, { id: 'play', visible: true, size: 150 }]);
    expect(layout.components.filter(item => item.id === 'next')).toHaveLength(1);
    expect(normalizePlayerLayout(layout, 'mini').components.find(item => item.id === 'play')?.visible).toBe(true);
  });
});
