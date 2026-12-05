// Prompt 2.1 (MUSIC-21-16): download counts are measured and kept apart.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { offlineDownloadSummary } from '../src/core/musicShuffle';

const record = (id: string, patch: Partial<{ verified: boolean; sizeBytes: number; fileUri: string }> = {}) => ({
  verified: true, sizeBytes: 1000, fileUri: `file:///music/${id}.flac`, track: { serverId: 'server', id }, ...patch,
});

describe('Prompt 2.1 download counts', () => {
  it('counts verified and playable downloads separately from incomplete and failed ones', () => {
    const summary = offlineDownloadSummary([
      record('a'), record('b'), record('c'),
      record('d', { verified: false }),
      record('e', { sizeBytes: 0 }),
      record('f', { fileUri: '' }),
    ], new Set(['server:c']));
    expect(summary).toEqual({ total: 6, verified: 4, playable: 2, unverified: 2, failedPlayback: 1 });
    // The same server-local ID on another server is a different track.
    expect(offlineDownloadSummary([record('a')], new Set(['other:a'])).playable).toBe(1);
    expect(offlineDownloadSummary([])).toEqual({ total: 0, verified: 0, playable: 0, unverified: 0, failedPlayback: 0 });
  });

  it('asks before clearing, removing or replacing downloads, and states that audio is never changed by artwork repair', () => {
    const view = readFileSync('src/modules/music/MusicView.tsx', 'utf8');
    expect(view).toContain("title: 'Clear all downloads for this profile?'");
    expect(view).toContain("title: 'Remove this download?'");
    expect(view).toContain("title: 'Replace the selected covers?'");
    expect(view).toContain("title: 'Repair missing album covers?'");
    expect(view).not.toMatch(/onClick=\{async \(\) => \{\s*await offlineMusicManager\.(clearAllProfileDownloads|removeDownloadedTrack)/);
    expect(view).toContain('Audio files are never downloaded again or changed.');
    expect(view).not.toContain('verified tracks)</strong>');
  });
});
