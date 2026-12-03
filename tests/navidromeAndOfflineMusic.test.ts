import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCipheriv, createHash, createHmac } from 'node:crypto';
import { exportFullJsonBackup } from '../src/core/backup';
import { db } from '../src/core/db';
import {
  filterSmartPlaylistFromPool,
  getServersForActiveProfile,
  loadNavidromePassword,
  md5Hex,
  saveNavidromePassword,
  searchNavidromeLibrary,
  testNavidromeConnection,
  type NavidromeTrack,
} from '../src/core/navidrome';
import {
  offlineMusicDb,
  offlineMusicManager,
} from '../src/core/offlineMusic';
import type { NavidromeServerConfig } from '../src/core/types';

describe('Navidrome Subsonic/OpenSubsonic API, Security & Mandatory Phase 1 Offline Music Downloads', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await offlineMusicDb.downloads.clear();
    await offlineMusicDb.history.clear();
    await offlineMusicDb.playerState.clear();
    delete (window as unknown as { Capacitor?: unknown; dayplanaDesktop?: unknown }).Capacitor;
    delete (window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop;
  });

  it('computes RFC 1321 MD5 correctly for Subsonic salted token authentication and falls back from local LAN URL to Tailscale URL', async () => {
    expect(md5Hex('hello')).toBe('5d41402abc4b2a76b9719d911017c592');
    expect(md5Hex('sesamec19b2d')).toBe('26719a1196d2a940705a59634eb18eab');

    const srv: NavidromeServerConfig = {
      id: 'navi_home',
      name: 'Home Navidrome',
      localUrl: 'http://192.168.88.31:4533',
      remoteUrl: 'http://100.96.52.82:4533',
      username: 'peter',
      authMode: 'token',
      useServerProxy: false,
      profileId: 'prof_me',
    };
    await saveNavidromePassword(srv.id, 'super-secret-music-pass');

    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.startsWith('http://192.168.88.31:4533')) {
        throw new Error('LAN unreachable away from home');
      }
      if (url.includes('ping.view')) {
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              version: '1.16.1',
              type: 'navidrome',
              serverVersion: '0.54.0',
              openSubsonic: true,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('getOpenSubsonicExtensions.view')) {
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              openSubsonicExtensions: [{ name: 'songLyrics', versions: [1] }, { name: 'transcodeOffset', versions: [1] }],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('search3.view')) {
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              searchResult3: {
                song: [{ id: 'tr_1', title: 'Midnight City', artist: 'M83', album: 'Hurry Up', duration: 243, suffix: 'flac', bitRate: 980 }],
                album: [],
                artist: [],
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const testRes = await testNavidromeConnection(srv, { fetchImpl: mockFetch });
    expect(testRes.ok).toBe(true);
    expect(testRes.capabilities?.activeUrl).toBe('http://100.96.52.82:4533');
    expect(testRes.capabilities?.openSubsonic).toBe(true);
    expect(testRes.capabilities?.extensions).toContain('songLyrics');
    // Verify plaintext password is NEVER placed in query string under token auth!
    expect(seenUrls.every((u) => !u.includes('super-secret-music-pass'))).toBe(true);

    const search = await searchNavidromeLibrary(srv, 'Midnight', { fetchImpl: mockFetch });
    expect(search.songs).toHaveLength(1);
    expect(search.songs[0].title).toBe('Midnight City');
    expect(search.songs[0].suffix).toBe('flac');
  });

  it('isolates husband and wife Navidrome accounts by profile and keeps passwords & offline downloads out of Planaday backups', async () => {
    const servers: NavidromeServerConfig[] = [
      { id: 'srv_peter', name: 'Peter Music', localUrl: 'http://192.168.88.31:4533', remoteUrl: '', username: 'peter', authMode: 'token', useServerProxy: false, profileId: 'prof_me' },
      { id: 'srv_wife', name: 'Sarah Music', localUrl: 'http://192.168.88.31:4533', remoteUrl: '', username: 'sarah', authMode: 'token', useServerProxy: false, profileId: 'prof_wife' },
    ];
    expect(getServersForActiveProfile(servers, 'prof_me').map((s) => s.id)).toEqual(['srv_peter']);
    expect(getServersForActiveProfile(servers, 'prof_wife').map((s) => s.id)).toEqual(['srv_wife']);

    await saveNavidromePassword('srv_peter', 'peter-private-pw-999');

    // Mock native Android file-storage offline download for prof_me
    const downloadTrack = vi.fn().mockResolvedValue({
      ok: true,
      fileUri: 'file:///storage/emulated/0/Android/data/com.dayplana.planner/files/planaday_music/local_prof_me/tr_flac_1.flac',
      sizeBytes: 32_000_000,
      sha256: 'abc123verified',
    });
    const listDownloads = vi.fn().mockResolvedValue({ files: [], totalBytes: 0 });
    const removeDownload = vi.fn().mockResolvedValue({ ok: true, removed: true });

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayOfflineMusic: { downloadTrack, listDownloads, removeDownload },
      },
    };

    const sampleTrack: NavidromeTrack = {
      id: 'tr_flac_1',
      serverId: 'srv_peter',
      title: 'Clair de Lune',
      artist: 'Debussy',
      album: 'Suite Bergamasque',
      albumId: 'alb_debussy',
      durationSec: 300,
      suffix: 'flac',
      sizeBytes: 32_000_000,
    };

    const dl1 = await offlineMusicManager.downloadTrack(sampleTrack, servers[0], {
      profileScope: 'local_prof_me',
      quality: 'original',
      wifiOnly: true,
      maxStorageMb: 2048,
      playlistId: 'pl_focus',
    });
    expect(dl1.ok).toBe(true);
    expect(dl1.record?.verified).toBe(true);
    expect(dl1.record?.storageBackend).toBe('android_native_fs');

    // Duplicate download must be deduplicated cleanly without re-downloading!
    const dl2 = await offlineMusicManager.downloadTrack(sampleTrack, servers[0], {
      profileScope: 'local_prof_me',
      quality: 'original',
    });
    expect(dl2.ok).toBe(true);
    expect(dl2.alreadyDownloaded).toBe(true);
    expect(downloadTrack).toHaveBeenCalledTimes(1);

    // Offline playback resolves file:// URI in airplane mode for prof_me, and returns NULL for prof_wife (profile isolation!)
    const uriMe = await offlineMusicManager.resolveOfflinePlayableUrl('local_prof_me', 'srv_peter', 'tr_flac_1');
    const uriWife = await offlineMusicManager.resolveOfflinePlayableUrl('local_prof_wife', 'srv_peter', 'tr_flac_1');
    expect(uriMe).toContain('file://');
    expect(uriWife).toBeNull();

    // Ordinary Planaday JSON backup MUST NOT contain Navidrome password OR offline downloaded music!
    const backupJson = await exportFullJsonBackup();
    expect(backupJson).not.toContain('peter-private-pw-999');
    expect(backupJson).not.toContain('abc123verified');
    expect(backupJson).not.toContain('tr_flac_1.flac');

    // Album removal cleans up verified offline track
    const removedCount = await offlineMusicManager.removeAlbumDownloads('local_prof_me', 'alb_debussy');
    expect(removedCount).toBe(1);
    expect(removeDownload).toHaveBeenCalledWith({ trackId: 'tr_flac_1', profileScope: 'local_prof_me' });
  });

  it('builds metadata-based Smart Playlists accurately (Forgotten Favorites, 1990s, Focus, Workout)', () => {
    const now = Date.now();
    const pool: NavidromeTrack[] = [
      { id: '1', serverId: 's', title: 'Old Gem', artist: 'A', album: 'B', durationSec: 200, starred: true, played: new Date(now - 90 * 86400_000).toISOString(), year: 1995, genre: 'Rock' },
      { id: '2', serverId: 's', title: 'Calm Piano', artist: 'C', album: 'D', durationSec: 240, genre: 'Ambient Instrumental', year: 2022, playCount: 1 },
      { id: '3', serverId: 's', title: 'Recent Hit', artist: 'E', album: 'F', durationSec: 180, starred: true, played: new Date(now - 2 * 86400_000).toISOString(), genre: 'Electronic', playCount: 25 },
    ];
    expect(filterSmartPlaylistFromPool('forgotten_favorites', pool, now).map((t) => t.id)).toEqual(['1']);
    expect(filterSmartPlaylistFromPool('decade_90s', pool, now).map((t) => t.id)).toEqual(['1']);
    expect(filterSmartPlaylistFromPool('focus', pool, now).map((t) => t.id)).toEqual(['2']);
    expect(filterSmartPlaylistFromPool('workout', pool, now).map((t) => t.id)).toEqual(['1', '3']);
  });

  it('reads existing HTTP-LAN Navidrome secrets and rejects new durable secrets without WebCrypto', async () => {
    const origCrypto = globalThis.crypto;
    // Simulate a non-HTTPS LAN browser origin (e.g. http://192.168.88.31:3005) where crypto.subtle is undefined
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        getRandomValues: (arr: Uint8Array) => origCrypto.getRandomValues(arr),
        subtle: undefined,
      },
    });
    try {
      await expect(saveNavidromePassword('srv_lan_http', 'not-written-on-http')).rejects.toThrow(/HTTPS/);
      const master = Buffer.alloc(32, 12);
      const nonce = Buffer.alloc(12, 17);
      const encKey = createHash('sha256').update(master).update('planaday-vault-enc-v1').digest();
      const macKey = createHash('sha256').update(master).update('planaday-vault-mac-v1').digest();
      const cipher = createCipheriv('chacha20', encKey, Buffer.concat([Buffer.from([1, 0, 0, 0]), nonce]));
      const ciphertext = Buffer.concat([cipher.update('LanHttpSecret!2026'), cipher.final()]);
      await db.settings.put({ id: 'device-vault-key-v1', rawKeyB64: master.toString('base64') } as never);
      await db.settings.put({ id: 'device-vault-secrets-v1', secrets: {
        navidrome_pwd_srv_lan_http: { alg: 'chacha20-hmac-sha256', ivB64: nonce.toString('base64'),
          ctB64: ciphertext.toString('base64'), macB64: createHmac('sha256', macKey).update(nonce).update(ciphertext).digest('base64'),
          updatedAt: '2026-12-02T00:00:00.000Z' },
      } } as never);
      const loaded = await loadNavidromePassword('srv_lan_http');
      expect(loaded).toBe('LanHttpSecret!2026');

      // Ciphertext stored in IndexedDB must not contain plaintext and must use ChaCha20+HMAC-SHA256
      const vaultRow = (await db.settings.get('device-vault-secrets-v1')) as unknown as {
        id: string;
        secrets: Record<string, { alg?: string; ivB64: string; ctB64: string; macB64?: string; updatedAt: string }>;
      };
      const entry = vaultRow.secrets['navidrome_pwd_srv_lan_http'];
      expect(entry.alg).toBe('chacha20-hmac-sha256');
      expect(JSON.stringify(vaultRow)).not.toContain('LanHttpSecret!2026');

      // Tampering with ciphertext must fail HMAC verification and return empty string
      const tampered = {
        ...vaultRow,
        secrets: {
          ...vaultRow.secrets,
          navidrome_pwd_srv_lan_http: { ...entry, ctB64: 'AAAA' + entry.ctB64.slice(4) },
        },
      };
      await db.settings.put(tampered as never);
      expect(await loadNavidromePassword('srv_lan_http')).toBe('');

      // Ordinary Planaday JSON backup must never include the vault key or secret
      const backupJson = await exportFullJsonBackup();
      expect(backupJson).not.toContain('LanHttpSecret!2026');
      expect(backupJson).not.toContain('device-vault-key-v1');
    } finally {
      Object.defineProperty(globalThis, 'crypto', { configurable: true, value: origCrypto });
    }
  });
});
