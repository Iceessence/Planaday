import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { db, getOrInitSettings, sha256Hex, updateSettings } from '../src/core/db';
import {
  ARTWORK_VALIDATION_LIMITS,
  validateAndSanitizeArtwork,
} from '../src/core/artworkValidation';
import { extractEmbeddedArtworkFromAudioBytes } from '../src/core/embeddedArtwork';
import {
  ensureLogicalLibraryId,
  makeArtworkIndexKey,
  resolveLogicalLibraryId,
  sanitizeArtworkDiagnosticText,
} from '../src/core/musicLibraryIdentity';
import {
  getExplicitTrackOverridesForAlbum,
  resolveManualArtworkOverride,
} from '../src/core/musicArtworkOverrides';
import {
  ARTWORK_SOURCE_PRECEDENCE,
  musicArtworkManager,
  trackToArtworkTarget,
  type ResolvedArtwork,
} from '../src/core/musicArtwork';
import { musicPlayer } from '../src/core/musicPlayer';
import { musicRatings } from '../src/core/musicRatings';
import {
  fetchNavidromeCoverArtBytes,
  invalidateNavidromeUrlCaches,
  saveNavidromePassword,
  type NavidromeTrack,
} from '../src/core/navidrome';
import {
  makeOfflineKey,
  offlineMusicDb,
  offlineMusicManager,
  type OfflineTrackRecord,
} from '../src/core/offlineMusic';
import type { NavidromeServerConfig } from '../src/core/types';
import { MusicArtwork } from '../src/modules/music/MusicArtwork';
import { ArtworkEditorModal } from '../src/modules/music/ArtworkEditorModal';

// --- Synthetic non-copyrighted binary fixture generators ---

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  dv.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

/** Creates a genuine, valid synthetic PNG with distinct RGB color and optional sensitive tEXt/eXIf metadata. */
function makeSyntheticPng(
  r: number,
  g: number,
  b: number,
  opts: { width?: number; height?: number; withExifText?: string } = {}
): Uint8Array<ArrayBuffer> {
  const width = opts.width ?? 4;
  const height = opts.height ?? 4;
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrDv = new DataView(ihdr.buffer);
  ihdrDv.setUint32(0, width, false);
  ihdrDv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = new Uint8Array(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0;
    for (let x = 0; x < width; x++) {
      const p = y * rowSize + 1 + x * 3;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
    }
  }
  const idat = new Uint8Array(deflateSync(Buffer.from(raw)));
  const chunks = [sig, makePngChunk('IHDR', ihdr)];
  if (opts.withExifText) {
    const textBytes = new TextEncoder().encode(`Comment\0${opts.withExifText}`);
    chunks.push(makePngChunk('tEXt', textBytes));
    chunks.push(makePngChunk('eXIf', new TextEncoder().encode(`EXIF-GPS:${opts.withExifText}`)));
  }
  chunks.push(makePngChunk('IDAT', idat), makePngChunk('IEND', new Uint8Array(0)));
  return concatBytes(...chunks);
}

/** Creates a minimal valid synthetic JPEG with SOF0, optional APP1 EXIF, SOS, and EOI. */
function makeSyntheticJpeg(opts: { width?: number; height?: number; exifText?: string } = {}): Uint8Array {
  const w = opts.width ?? 16;
  const h = opts.height ?? 16;
  const soi = new Uint8Array([0xff, 0xd8]);
  const parts: Uint8Array[] = [soi];
  if (opts.exifText) {
    const payload = new TextEncoder().encode(`Exif\0\0${opts.exifText}`);
    const seg = new Uint8Array(4 + payload.length);
    seg[0] = 0xff;
    seg[1] = 0xe1; // APP1
    seg[2] = ((payload.length + 2) >> 8) & 0xff;
    seg[3] = (payload.length + 2) & 0xff;
    seg.set(payload, 4);
    parts.push(seg);
  }
  // SOF0 marker (length 11: 2 len + 1 prec + 2 h + 2 w + 1 comps + 3 comp)
  const sof0 = new Uint8Array([0xff, 0xc0, 0x00, 0x0b, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, 0x01, 0x01, 0x11, 0x00]);
  // Minimal SOS + dummy scan data + EOI
  const sos = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0x00, 0xff, 0xd9]);
  parts.push(sof0, sos);
  return concatBytes(...parts);
}

/** Creates a synthetic MP3 buffer containing an ID3v2.3 APIC front-cover frame + synthetic audio frames. */
function makeSyntheticMp3WithApic(coverBytes: Uint8Array, mime = 'image/png'): Uint8Array<ArrayBuffer> {
  const mimeBytes = new TextEncoder().encode(mime);
  // APIC payload: encoding(0) + mime + 0x00 + picType(3=front cover) + desc("") + 0x00 + image bytes
  const apicPayload = concatBytes(
    new Uint8Array([0x00]),
    mimeBytes,
    new Uint8Array([0x00, 0x03, 0x00]),
    coverBytes
  );
  const frameHeader = new Uint8Array(10);
  frameHeader.set(new TextEncoder().encode('APIC'), 0);
  new DataView(frameHeader.buffer).setUint32(4, apicPayload.length, false);
  const tagSize = frameHeader.length + apicPayload.length;
  // Syncsafe 28-bit integer for ID3v2 header
  const id3Header = new Uint8Array([
    0x49, 0x44, 0x33, // "ID3"
    0x03, 0x00, // v2.3.0
    0x00, // flags
    (tagSize >> 21) & 0x7f,
    (tagSize >> 14) & 0x7f,
    (tagSize >> 7) & 0x7f,
    tagSize & 0x7f,
  ]);
  const dummyAudio = new Uint8Array(256).fill(0x55);
  return concatBytes(id3Header, frameHeader, apicPayload, dummyAudio);
}

/** Creates a synthetic FLAC buffer containing a METADATA_BLOCK_PICTURE (type 6) + dummy frames. */
function makeSyntheticFlacWithPicture(coverBytes: Uint8Array, mime = 'image/png'): Uint8Array<ArrayBuffer> {
  const mimeBytes = new TextEncoder().encode(mime);
  const pic = new Uint8Array(32 + mimeBytes.length + coverBytes.length);
  const dv = new DataView(pic.buffer);
  let o = 0;
  dv.setUint32(o, 3, false); o += 4; // Front Cover
  dv.setUint32(o, mimeBytes.length, false); o += 4;
  pic.set(mimeBytes, o); o += mimeBytes.length;
  dv.setUint32(o, 0, false); o += 4; // desc len
  dv.setUint32(o, 4, false); o += 4; // width
  dv.setUint32(o, 4, false); o += 4; // height
  dv.setUint32(o, 24, false); o += 4; // depth
  dv.setUint32(o, 0, false); o += 4; // colors
  dv.setUint32(o, coverBytes.length, false); o += 4;
  pic.set(coverBytes, o);

  // Metadata block header: last-block=1 (0x80) | blockType=6 (PICTURE) => 0x86, 24-bit BE length
  const blockHdr = new Uint8Array([
    0x86,
    (pic.length >> 16) & 0xff,
    (pic.length >> 8) & 0xff,
    pic.length & 0xff,
  ]);
  const flacMagic = new TextEncoder().encode('fLaC');
  const dummyFrames = new Uint8Array(128).fill(0xaa);
  return concatBytes(flacMagic, blockHdr, pic, dummyFrames);
}

function makeServer(overrides: Partial<NavidromeServerConfig> = {}): NavidromeServerConfig {
  const base: NavidromeServerConfig = {
    id: 'srv_home',
    name: 'Home Navidrome',
    localUrl: 'http://198.51.100.31:4533',
    remoteUrl: 'https://music.tailnet.ts.net:4533',
    username: 'listener',
    authMode: 'token',
    useServerProxy: false,
    profileId: 'all',
    ...overrides,
  };
  base.logicalLibraryId = overrides.logicalLibraryId ?? ensureLogicalLibraryId(base);
  return base;
}

function makeTrack(id: string, overrides: Partial<NavidromeTrack> = {}): NavidromeTrack {
  return {
    id,
    serverId: 'srv_home',
    title: `Synthetic Track ${id}`,
    artist: 'Synthetic Artist',
    albumArtist: 'Synthetic Artist',
    album: 'Synthetic Album',
    albumId: 'al_synth_1',
    durationSec: 215,
    coverArt: 'cv_al_synth_1',
    suffix: 'mp3',
    bitRate: 320,
    ...overrides,
  };
}

function makeImageResponse(bytes: Uint8Array, contentType = 'image/png', status = 200): Response {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Response(ab, { status, headers: { 'Content-Type': contentType } });
}

describe('Prompt 1.7 (MUSIC-ARTWORK-001) — Offline Artwork, Backfill, Security, Manual Covers & Performance', () => {
  const profileScope = 'prof_art_test';
  let origCreateObjectURL: typeof URL.createObjectURL | undefined;
  let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;
  let origCaches: CacheStorage | undefined;
  let webCacheStore: Map<string, Response>;
  let blobUrlSeq = 0;

  beforeEach(async () => {
    musicPlayer.__resetForTests();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    blobUrlSeq = 0;
    webCacheStore = new Map();
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => `blob:http://localhost/synth-art-${++blobUrlSeq}`);
    URL.revokeObjectURL = vi.fn();
    if (typeof HTMLMediaElement !== 'undefined') {
      HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
      HTMLMediaElement.prototype.pause = vi.fn();
    }

    origCaches = globalThis.caches;
    const fakeCache = {
      put: vi.fn(async (key: string, resp: Response) => {
        webCacheStore.set(key, resp.clone());
      }),
      match: vi.fn(async (key: string) => {
        const hit = webCacheStore.get(key);
        return hit ? hit.clone() : undefined;
      }),
      delete: vi.fn(async (key: string) => webCacheStore.delete(key)),
    };
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        open: vi.fn(async () => fakeCache),
      },
    });

    await db.records.clear();
    await db.blobs.clear();
    await db.outbox.clear();
    await offlineMusicDb.downloads.clear();
    await offlineMusicDb.artworkAssets.clear();
    await offlineMusicDb.artworkIndex.clear();
    await offlineMusicDb.ratings.clear();
    await offlineMusicDb.listeningEvents.clear();
    await musicArtworkManager.__resetForTests();
    invalidateNavidromeUrlCaches();

    const s = await getOrInitSettings();
    await updateSettings({
      ...s,
      operatingMode: 'offline-computer',
      signedInUserId: 'usr_owner',
      activeWorkspaceId: 'ws_personal',
      workspaces: [{ id: 'ws_personal', name: 'Personal', emoji: '🏠', color: '#a97434' }],
    });
    await saveNavidromePassword('srv_home', 'synthetic-test-pass-123');
    await saveNavidromePassword('srv_other', 'synthetic-other-pass-456');
  });

  afterEach(() => {
    if (origCreateObjectURL) URL.createObjectURL = origCreateObjectURL;
    if (origRevokeObjectURL) URL.revokeObjectURL = origRevokeObjectURL;
    if (origCaches !== undefined) {
      Object.defineProperty(globalThis, 'caches', { configurable: true, value: origCaches });
    }
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    delete (window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Items 1, 2, 3, 4: new downloads persist audio & artwork, online streams resolve art, and offline local audio + Media3 serve verified local artwork with ZERO network calls', async () => {
    const srv = makeServer();
    const track = makeTrack('tr_repro_1', { title: 'Synthetic Opening', album: 'Synthetic LP', coverArt: 'cv_repro_1' });
    const coverPng = makeSyntheticPng(180, 90, 40);
    const audioBytes = new Uint8Array(1024).fill(0x42);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('getCoverArt')) return makeImageResponse(coverPng, 'image/png');
      if (url.includes('download') || url.includes('stream')) {
        return new Response(audioBytes, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
      }
      return new Response('Not found', { status: 404 });
    });

    // Mock Android native offline + Media3 plugins to verify real native file:// URI handoff (NEVER blob: URLs!)
    const nativeFiles = new Map<string, { base64: string; uri: string; pinned: boolean }>();
    const nativeVault = new Map<string, string>();
    const setQueueSpy = vi.fn(async (_opts: { items: Array<{ offline?: boolean; artworkFileUri?: string; artworkUrl?: string }> }) => ({ ok: true, count: 1 }));
    const updateTrackArtworkSpy = vi.fn(async () => ({ ok: true, updated: true }));

    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      convertFileSrc: (u: string) => `http://localhost/_capacitor_file_${u.replace('file://', '')}`,
      Plugins: {
        PlanadaySecureVault: {
          readSecret: vi.fn(async ({ scope, name }: { scope: string; name: string }) => {
            const v = nativeVault.get(`${scope}:${name}`);
            return { found: v !== undefined, value: v ?? '' };
          }),
          writeSecret: vi.fn(async ({ scope, name, value }: { scope: string; name: string; value: string }) => {
            nativeVault.set(`${scope}:${name}`, value);
            return { value };
          }),
          deleteSecret: vi.fn(async ({ scope, name }: { scope: string; name: string }) => ({
            deleted: nativeVault.delete(`${scope}:${name}`),
          })),
        },
        PlanadayOfflineMusic: {
          downloadTrack: vi.fn(async ({ trackId }: { trackId: string }) => ({
            ok: true,
            fileUri: `file:///data/user/0/com.dayplana.planner/files/planaday_music/${trackId}.mp3`,
            sizeBytes: audioBytes.byteLength,
            sha256: await sha256Hex(audioBytes.buffer),
          })),
          cancelDownload: vi.fn(async () => ({ ok: true })),
          removeDownload: vi.fn(async () => ({ ok: true, removed: true })),
          clearProfileDownloads: vi.fn(async () => ({ ok: true, removedCount: 1 })),
          listDownloads: vi.fn(async () => ({ files: [], totalBytes: 0 })),
          saveArtwork: vi.fn(async ({ hash, base64, ext, pinned }: { hash: string; base64: string; ext: string; pinned: boolean }) => {
            const uri = `file:///data/user/0/com.dayplana.planner/files/planaday_artwork/${pinned ? 'pinned' : 'cache'}/${hash}.${ext}`;
            nativeFiles.set(hash, { base64, uri, pinned });
            return { ok: true, fileUri: uri, sizeBytes: coverPng.byteLength, sha256: hash };
          }),
          verifyArtwork: vi.fn(async ({ hash }: { hash: string }) => {
            const hit = nativeFiles.get(hash);
            return hit ? { ok: true, exists: true, fileUri: hit.uri, sizeBytes: coverPng.byteLength, sha256: hash } : { ok: true, exists: false };
          }),
          deleteArtwork: vi.fn(async ({ hash }: { hash: string }) => ({ ok: true, removed: nativeFiles.delete(hash) })),
          extractEmbeddedArtwork: vi.fn(async () => ({ ok: true, found: false })),
        },
        PlanadayMedia: {
          setQueue: setQueueSpy,
          updateTrackArtwork: updateTrackArtworkSpy,
          updateTrackActions: vi.fn(async () => ({ ok: true })),
          play: vi.fn(async () => ({ ok: true, playing: true })),
          pause: vi.fn(async () => ({ ok: true })),
          stop: vi.fn(async () => ({ ok: true })),
          next: vi.fn(async () => ({ ok: true })),
          previous: vi.fn(async () => ({ ok: true })),
          seekTo: vi.fn(async () => ({ ok: true })),
          setVolume: vi.fn(async () => ({ ok: true })),
          setPlaybackSpeed: vi.fn(async () => ({ ok: true })),
          setRepeatMode: vi.fn(async () => ({ ok: true })),
          setShuffle: vi.fn(async () => ({ ok: true })),
          setEqualizer: vi.fn(async () => ({ ok: true })),
          getState: vi.fn(async () => ({ playing: true, mediaItemCount: 1, hasArtwork: true, artworkSourceType: 'bytes', artworkByteCount: coverPng.byteLength })),
        },
      },
    };

    musicArtworkManager.ensureHooksWired();
    await saveNavidromePassword('srv_home', 'synthetic-test-pass-123');
    const settings = await getOrInitSettings();

    // 1. Download track online -> persists BOTH audio AND verified pinned artwork
    const dlRes = await offlineMusicManager.downloadTrack(track, srv, {
      profileScope,
      quality: 'original',
      wifiOnly: false,
      maxStorageMb: 512,
      settings,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(dlRes.ok).toBe(true);
    const savedRec = await offlineMusicManager.getOfflineRecord(profileScope, srv.id, track.id);
    expect(savedRec?.artworkStatus).toBe('saved');
    expect(savedRec?.artworkHash).toMatch(/^[a-f0-9]{64}$/);
    expect(savedRec?.artworkLocalUri).toContain('planaday_artwork/pinned/');

    // 2. Simulate full offline / airplane mode + memory cache clear (app restart)
    musicArtworkManager.clearMemoryCache();
    const offlineFetchFail = vi.fn(async () => {
      throw new TypeError('Network unreachable (airplane mode)');
    });

    const resolvedOffline = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      trackId: track.id,
      albumId: track.albumId,
      albumName: track.album,
      artistName: track.artist,
      coverArtId: track.coverArt,
      variant: 'full',
      settings,
      fetchImpl: offlineFetchFail as unknown as typeof fetch,
    });

    expect(resolvedOffline.status).toBe('saved');
    expect(resolvedOffline.source).toBe('local_pinned');
    expect(resolvedOffline.localAvailable).toBe(true);
    expect(resolvedOffline.webUrl).toContain('_capacitor_file_');
    expect(resolvedOffline.nativeFileUri).toMatch(/^file:\/\/.*planaday_artwork\/pinned\//);
    expect(resolvedOffline.nativeFileUri.startsWith('blob:')).toBe(false);
    // ZERO network calls when verified local offline artwork exists!
    expect(offlineFetchFail).not.toHaveBeenCalled();

    // 3. Start Media3 first, then publish the verified artwork in place.
    musicPlayer.setContext(srv, settings, profileScope);
    await musicPlayer.playQueue([track], 0, true);
    expect(setQueueSpy).toHaveBeenCalled();
    const firstItem = setQueueSpy.mock.calls[0]?.[0]?.items[0];
    expect(firstItem?.offline).toBe(true);
    expect(firstItem?.artworkFileUri).toBeUndefined();
    await vi.waitFor(() => expect(updateTrackArtworkSpy).toHaveBeenCalledWith(expect.objectContaining({
      trackId: track.id, artworkFileUri: expect.stringMatching(/^file:\/\/.*planaday_artwork\/pinned\//),
    })));

    // 4. Online streaming track (not downloaded) also resolves and caches artwork cleanly
    const onlineTrack = makeTrack('tr_online_only', { albumId: 'al_online_2', album: 'Online LP', coverArt: 'cv_online_2' });
    const resolvedOnline = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      trackId: onlineTrack.id,
      albumId: onlineTrack.albumId,
      albumName: onlineTrack.album,
      artistName: onlineTrack.artist,
      coverArtId: onlineTrack.coverArt,
      settings,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(resolvedOnline.status).toBe('saved');
    expect(resolvedOnline.localAvailable).toBe(true);
    expect(resolvedOnline.webUrl).toBeTruthy();
  });

  it('Items 5, 6, 7, 8: repairs legacy downloads non-destructively, preserves audio SHA-256 identically, resumes after two interruptions, and stays idempotent on repeat', async () => {
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const covers: Record<string, Uint8Array> = {
      cv_alb_1: makeSyntheticPng(20, 120, 200),
      cv_alb_2: makeSyntheticPng(200, 120, 20),
      cv_alb_3: makeSyntheticPng(80, 200, 120),
    };

    // Seed 6 legacy offline downloads across 3 albums with NO artwork fields (pre-1.7 schema)
    const initialAudioHashes = new Map<string, string>();
    for (let a = 1; a <= 3; a++) {
      for (let t = 1; t <= 2; t++) {
        const trackId = `legacy_a${a}_t${t}`;
        const audio = new Uint8Array(512).fill(a * 17 + t);
        const audioSha = await sha256Hex(audio.buffer);
        initialAudioHashes.set(trackId, audioSha);
        const key = makeOfflineKey(profileScope, srv.id, trackId);
        const cacheUrl = `https://offline.planaday.local/${encodeURIComponent(key)}`;
        const cache = await caches.open('planaday-offline-audio-v1');
        await cache.put(cacheUrl, new Response(audio, { headers: { 'Content-Type': 'audio/mpeg' } }));

        const legacyRec: OfflineTrackRecord = {
          key,
          profileScope,
          serverId: srv.id,
          trackId,
          albumId: `al_leg_${a}`,
          playlistIds: [],
          track: makeTrack(trackId, { albumId: `al_leg_${a}`, album: `Legacy Album ${a}`, coverArt: `cv_alb_${a}` }),
          quality: 'original',
          storageBackend: 'web_cache',
          fileUri: cacheUrl,
          sizeBytes: audio.byteLength,
          sha256: audioSha,
          downloadedAt: '2026-01-01T00:00:00.000Z',
          verified: true,
        };
        await offlineMusicDb.downloads.put(legacyRec);
      }
    }

    let remoteCoverFetches = 0;
    let remoteAudioFetches = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('download') || url.includes('stream')) {
        remoteAudioFetches++;
        return new Response('Audio should never be redownloaded!', { status: 500 });
      }
      remoteCoverFetches++;
      const m = /[?&]id=([^&]+)/.exec(url);
      const id = m ? decodeURIComponent(m[1]) : '';
      const bytes = covers[id];
      return bytes ? makeImageResponse(bytes, 'image/png') : new Response('Not found', { status: 404 });
    });

    // Pass 1: Interrupt after group 0 completes
    const pass1 = await musicArtworkManager.repairOfflineArtwork({
      profileScope,
      servers: [srv],
      settings,
      maxConcurrency: 1,
      fetchImpl: fetchMock as unknown as typeof fetch,
      afterGroupHook: (idx) => {
        if (idx === 0) musicArtworkManager.cancelArtworkRepair();
      },
    });
    expect(pass1.cancelled).toBe(true);
    expect(pass1.repaired).toBe(2); // 2 tracks in Album 1 repaired before cancellation

    // Pass 2: Resume and interrupt after group 1 completes
    const pass2 = await musicArtworkManager.repairOfflineArtwork({
      profileScope,
      servers: [srv],
      settings,
      maxConcurrency: 1,
      fetchImpl: fetchMock as unknown as typeof fetch,
      afterGroupHook: (idx) => {
        if (idx === 1) musicArtworkManager.cancelArtworkRepair();
      },
    });
    expect(pass2.cancelled).toBe(true);
    expect(pass2.alreadyValid).toBe(2); // Album 1 skipped (already valid!)
    expect(pass2.repaired).toBe(2); // Album 2 repaired

    // Pass 3: Resume cleanly to completion (Album 3 repaired, Albums 1 & 2 alreadyValid)
    const pass3 = await musicArtworkManager.repairOfflineArtwork({
      profileScope,
      servers: [srv],
      settings,
      maxConcurrency: 1,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(pass3.cancelled).toBe(false);
    expect(pass3.phase).toBe('completed');
    expect(pass3.alreadyValid).toBe(4);
    expect(pass3.repaired).toBe(2);
    // Album deduplication: exactly 3 provider cover fetches across 6 tracks!
    expect(remoteCoverFetches).toBe(3);
    // ZERO audio downloads!
    expect(remoteAudioFetches).toBe(0);

    // Pass 4: Idempotent repeat -> ZERO remote fetches, all 6 alreadyValid
    const fetchesBeforeRepeat = remoteCoverFetches;
    const pass4 = await musicArtworkManager.repairOfflineArtwork({
      profileScope,
      servers: [srv],
      settings,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(pass4.alreadyValid).toBe(6);
    expect(pass4.repaired).toBe(0);
    expect(remoteCoverFetches).toBe(fetchesBeforeRepeat);

    // Verify EVERY audio file's actual bytes & SHA-256 remained 100% unchanged!
    const allRecs = await offlineMusicManager.listOfflineTracks(profileScope);
    expect(allRecs).toHaveLength(6);
    for (const rec of allRecs) {
      expect(rec.artworkStatus).toBe('saved');
      const ab = await offlineMusicManager.readOfflineAudioBytes(rec);
      expect(ab).not.toBeNull();
      const afterSha = await sha256Hex(ab!);
      expect(afterSha).toBe(initialAudioHashes.get(rec.trackId));
      expect(rec.sha256).toBe(initialAudioHashes.get(rec.trackId));
    }
  });

  it('Item 9: extracts embedded cover artwork read-only from downloaded MP3 (ID3v2 APIC) and FLAC (PICTURE) without altering audio bytes', async () => {
    const mp3Cover = makeSyntheticPng(10, 200, 150);
    const flacCover = makeSyntheticPng(220, 40, 180);
    const mp3Bytes = makeSyntheticMp3WithApic(mp3Cover, 'image/png');
    const flacBytes = makeSyntheticFlacWithPicture(flacCover, 'image/png');

    // Direct parser checks
    const extMp3 = extractEmbeddedArtworkFromAudioBytes(mp3Bytes);
    expect(extMp3).not.toBeNull();
    expect(extMp3!.container).toBe('id3v2');
    expect(extMp3!.bytes.byteLength).toBe(mp3Cover.byteLength);

    const extFlac = extractEmbeddedArtworkFromAudioBytes(flacBytes);
    expect(extFlac).not.toBeNull();
    expect(extFlac!.container).toBe('flac');
    expect(extFlac!.bytes.byteLength).toBe(flacCover.byteLength);

    // End-to-end offline fallback when upstream server has no cover (HTTP 404)
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const mp3Sha = await sha256Hex(mp3Bytes.buffer);
    const key = makeOfflineKey(profileScope, srv.id, 'tr_emb_mp3');
    const cacheUrl = `https://offline.planaday.local/${encodeURIComponent(key)}`;
    const cache = await caches.open('planaday-offline-audio-v1');
    await cache.put(cacheUrl, new Response(mp3Bytes, { headers: { 'Content-Type': 'audio/mpeg' } }));

    await offlineMusicDb.downloads.put({
      key,
      profileScope,
      serverId: srv.id,
      trackId: 'tr_emb_mp3',
      albumId: 'al_emb_1',
      playlistIds: [],
      track: makeTrack('tr_emb_mp3', { albumId: 'al_emb_1', album: 'Embedded LP', coverArt: undefined }),
      quality: 'original',
      storageBackend: 'web_cache',
      fileUri: cacheUrl,
      sizeBytes: mp3Bytes.byteLength,
      sha256: mp3Sha,
      downloadedAt: new Date().toISOString(),
      verified: true,
    });

    const resolved = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      trackId: 'tr_emb_mp3',
      albumId: 'al_emb_1',
      albumName: 'Embedded LP',
      artistName: 'Synthetic Artist',
      allowRemoteFetch: false,
      settings,
    });
    expect(resolved.status).toBe('saved');
    expect(resolved.source).toBe('embedded_audio');
    expect(resolved.localAvailable).toBe(true);

    // Verify audio bytes remain byte-for-byte unchanged
    const recAfter = await offlineMusicManager.getOfflineRecord(profileScope, srv.id, 'tr_emb_mp3');
    const audioAfter = await offlineMusicManager.readOfflineAudioBytes(recAfter!);
    expect(await sha256Hex(audioAfter!)).toBe(mp3Sha);
  });

  it('Item 10: missing artwork & runtime image load errors render a clean themed placeholder with Retry/Add Cover — NEVER a broken image icon or raw alt text', async () => {
    const onEdit = vi.fn();
    const host1 = document.createElement('div');
    document.body.appendChild(host1);
    const root1 = createRoot(host1);
    await act(async () => {
      root1.render(
        <MusicArtwork
          profileScope={profileScope}
          track={makeTrack('tr_missing_1', { album: 'reputation', coverArt: undefined })}
          resolvedOverride={{
            webUrl: '',
            nativeFileUri: '',
            source: 'placeholder',
            status: 'unavailable_from_source',
            hash: null,
            revision: 'placeholder:unavailable',
            mimeType: null,
            width: 0,
            height: 0,
            sizeBytes: 0,
            localAvailable: false,
            isManualOverride: false,
            overrideScope: null,
            logicalLibraryId: 'lib_1',
          }}
          variant="full"
          showPlaceholderActions
          onEditCover={onEdit}
        />
      );
    });

    expect(host1.querySelector('img')).toBeNull();
    expect(host1.textContent).toMatch(/No cover available from server/i);
    const addBtn = Array.from(host1.querySelectorAll('button')).find((b) => /Add Cover/i.test(b.textContent || ''));
    expect(addBtn).toBeDefined();
    await act(async () => {
      addBtn!.click();
    });
    expect(onEdit).toHaveBeenCalledTimes(1);
    await act(async () => {
      root1.unmount();
    });
    host1.remove();

    // Runtime <img> onError cleanly switches to themed placeholder (no broken icon!)
    const host2 = document.createElement('div');
    document.body.appendChild(host2);
    const root2 = createRoot(host2);
    await act(async () => {
      root2.render(
        <MusicArtwork
          profileScope={profileScope}
          track={makeTrack('tr_err_1', { album: 'reputation' })}
          resolvedOverride={{
            webUrl: 'blob:http://localhost/expired-url',
            nativeFileUri: '',
            source: 'local_cache',
            status: 'saved',
            hash: 'a'.repeat(64),
            revision: 'rev1',
            mimeType: 'image/png',
            width: 64,
            height: 64,
            sizeBytes: 120,
            localAvailable: true,
            isManualOverride: false,
            overrideScope: null,
            logicalLibraryId: 'lib_1',
          }}
          variant="full"
          showPlaceholderActions
        />
      );
    });
    const img = host2.querySelector('img');
    expect(img).not.toBeNull();
    await act(async () => {
      img!.dispatchEvent(new Event('error'));
    });
    expect(host2.querySelector('img')).toBeNull();
    expect(host2.querySelector('[data-artwork-source="placeholder"]')).not.toBeNull();
    await act(async () => {
      root2.unmount();
    });
    host2.remove();
  });

  it('Item 11: validates actual image content, rejects invalid/corrupted/truncated/oversized/pixel-bomb inputs safely, and strips EXIF/metadata', async () => {
    // 1. HTML error page masquerading as JPEG -> rejected
    const htmlFake = new TextEncoder().encode('<!doctype html><html><body>502 Bad Gateway</body></html>');
    const resHtml = await validateAndSanitizeArtwork(htmlFake, { skipBrowserDecode: true });
    expect(resHtml.ok).toBe(false);
    expect(resHtml.code).toBe('UNSUPPORTED_FORMAT');

    // 2. Truncated JPEG (missing SOS / EOI) -> rejected
    const truncJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00]);
    const resTrunc = await validateAndSanitizeArtwork(truncJpeg, { skipBrowserDecode: true });
    expect(resTrunc.ok).toBe(false);

    // 3. Oversized payload (> 10 MiB) -> rejected
    const tooBig = new Uint8Array(ARTWORK_VALIDATION_LIMITS.maxRawBytes + 128);
    tooBig.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const resBig = await validateAndSanitizeArtwork(tooBig, { skipBrowserDecode: true });
    expect(resBig.ok).toBe(false);
    expect(resBig.code).toBe('TOO_LARGE');

    // 4. Pixel-bomb PNG header (9000x9000 = 81 MP > 25 MP limit) -> rejected before decode!
    const bombPng = makeSyntheticPng(1, 2, 3, { width: 1, height: 1 });
    const dvBomb = new DataView(bombPng.buffer, bombPng.byteOffset, bombPng.byteLength);
    dvBomb.setUint32(16, 9000, false);
    dvBomb.setUint32(20, 9000, false);
    const resBomb = await validateAndSanitizeArtwork(bombPng, { skipBrowserDecode: true });
    expect(resBomb.ok).toBe(false);
    expect(resBomb.code).toBe('DIMENSIONS_OUT_OF_RANGE');

    // 5. Valid PNG with sensitive tEXt & eXIf metadata -> accepted & stripped cleanly!
    const pngWithSecret = makeSyntheticPng(50, 100, 150, { withExifText: 'GPS-SECRET-COORDS-12345' });
    const resPng = await validateAndSanitizeArtwork(pngWithSecret, { skipBrowserDecode: true });
    expect(resPng.ok).toBe(true);
    expect(resPng.metadataStripped).toBe(true);
    expect(new TextDecoder().decode(resPng.sanitizedBytes!)).not.toContain('GPS-SECRET-COORDS-12345');

    // 6. Valid JPEG with APP1 EXIF -> accepted & APP1 stripped cleanly!
    const jpgWithExif = makeSyntheticJpeg({ width: 32, height: 32, exifText: 'PRIVATE-CAMERA-SERIAL-9876' });
    const resJpg = await validateAndSanitizeArtwork(jpgWithExif, { skipBrowserDecode: true });
    expect(resJpg.ok).toBe(true);
    expect(resJpg.metadataStripped).toBe(true);
    expect(new TextDecoder().decode(resJpg.sanitizedBytes!)).not.toContain('PRIVATE-CAMERA-SERIAL-9876');
  });

  it('Items 12, 13, 17: HTTP errors do not destroy cached art, expired auth never leaks credentials, and untrusted redirects are blocked', async () => {
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const validPng = makeSyntheticPng(99, 144, 210);

    // Seed valid cached artwork first
    const okFetch = vi.fn(async () => makeImageResponse(validPng, 'image/png'));
    const initial = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      trackId: 'tr_http_1',
      albumId: 'al_http_1',
      albumName: 'Resilient LP',
      artistName: 'Synthetic Artist',
      coverArtId: 'cv_http_1',
      settings,
      fetchImpl: okFetch as unknown as typeof fetch,
    });
    expect(initial.status).toBe('saved');

    // Force refresh hits HTTP 500 -> MUST keep existing valid cached artwork!
    const failFetch = vi.fn(async () => new Response('Internal error', { status: 500 }));
    const after500 = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      trackId: 'tr_http_1',
      albumId: 'al_http_1',
      albumName: 'Resilient LP',
      artistName: 'Synthetic Artist',
      coverArtId: 'cv_http_1',
      forceRefresh: true,
      settings,
      fetchImpl: failFetch as unknown as typeof fetch,
    });
    expect(after500.status).toBe('saved');
    expect(after500.hash).toBe(initial.hash);

    // Expired auth (Subsonic error code 40) -> clean sanitized message without password/token/salt
    const authFailFetch = vi.fn(async () =>
      new Response(JSON.stringify({ 'subsonic-response': { status: 'failed', error: { code: 40, message: 'Wrong username or password' } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const authRes = await fetchNavidromeCoverArtBytes(srv, 'cv_auth_err', 600, {
      settings,
      fetchImpl: authFailFetch as unknown as typeof fetch,
    });
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) {
      expect(authRes.reason).toBe('auth_error');
      expect(authRes.error).not.toContain('synthetic-test-pass-123');
      expect(authRes.error).not.toMatch(/[?&](p|t|s)=/);
    }

    // Untrusted redirect -> fetchNavidromeCoverArtBytes MUST pass redirect: 'error' and refuse 302
    const redirectFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      return new Response('', { status: 302, headers: { Location: 'https://evil.example.com/steal-creds' } });
    });
    const redirRes = await fetchNavidromeCoverArtBytes(srv, 'cv_redir_test', 600, {
      settings,
      fetchImpl: redirectFetch as unknown as typeof fetch,
    });
    expect(redirRes.ok).toBe(false);
    if (!redirRes.ok) {
      expect(redirRes.reason).toBe('untrusted_redirect');
    }
  });

  it('Item 14: rapid track switching always displays the latest track cover and ignores stale out-of-order artwork responses', async () => {
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const tA = makeTrack('tr_rapid_A', { albumId: 'al_A', album: 'Album A', coverArt: 'cv_A' });
    const tB = makeTrack('tr_rapid_B', { albumId: 'al_B', album: 'Album B', coverArt: 'cv_B' });
    const tC = makeTrack('tr_rapid_C', { albumId: 'al_C', album: 'Album C', coverArt: 'cv_C' });

    let resolveA!: (v: ResolvedArtwork) => void;
    const hashA = '1'.repeat(64);
    const hashC = '3'.repeat(64);

    vi.spyOn(musicArtworkManager, 'resolveArtwork').mockImplementation((input) => {
      if (input.trackId === 'tr_rapid_A') {
        return new Promise<ResolvedArtwork>((res) => {
          resolveA = res;
        });
      }
      if (input.trackId === 'tr_rapid_C') {
        return Promise.resolve({
          webUrl: 'blob:http://localhost/cover-C',
          nativeFileUri: '',
          source: 'local_cache',
          status: 'saved',
          hash: hashC,
          revision: 'rev-C',
          mimeType: 'image/png',
          width: 300,
          height: 300,
          sizeBytes: 500,
          localAvailable: true,
          isManualOverride: false,
          overrideScope: null,
          logicalLibraryId: srv.logicalLibraryId!,
        });
      }
      return Promise.resolve({
        webUrl: 'blob:http://localhost/cover-B',
        nativeFileUri: '',
        source: 'local_cache',
        status: 'saved',
        hash: '2'.repeat(64),
        revision: 'rev-B',
        mimeType: 'image/png',
        width: 300,
        height: 300,
        sizeBytes: 500,
        localAvailable: true,
        isManualOverride: false,
        overrideScope: null,
        logicalLibraryId: srv.logicalLibraryId!,
      });
    });

    musicPlayer.setContext(srv, settings, profileScope);
    await musicPlayer.playQueue([tA, tB, tC], 0, false);
    await musicPlayer.playQueuedTrack(1);
    await musicPlayer.playQueuedTrack(2);

    // Now resolve the stale delayed response for Track A!
    resolveA({
      webUrl: 'blob:http://localhost/cover-A-STALE',
      nativeFileUri: '',
      source: 'local_cache',
      status: 'saved',
      hash: hashA,
      revision: 'rev-A',
      mimeType: 'image/png',
      width: 300,
      height: 300,
      sizeBytes: 500,
      localAvailable: true,
      isManualOverride: false,
      overrideScope: null,
      logicalLibraryId: srv.logicalLibraryId!,
    });
    await new Promise((r) => setTimeout(r, 25));

    const snap = musicPlayer.getSnapshot();
    expect(snap.currentTrack?.id).toBe('tr_rapid_C');
    expect(snap.currentCoverUrl).toBe('blob:http://localhost/cover-C');
    expect(snap.currentArtwork?.hash).toBe(hashC);
  });

  it('Items 16, 18, 19, 20, 30: LAN/Tailscale logical library reuse, separate library isolation, album deduplication, reference-aware delete & pinned-safe eviction', async () => {
    const srvLan = makeServer({
      id: 'srv_lan_view',
      localUrl: 'http://198.51.100.31:4533',
      remoteUrl: '',
      logicalLibraryId: 'lib_shared_navidrome_1',
    });
    const srvTailscale = makeServer({
      id: 'srv_ts_view',
      localUrl: '',
      remoteUrl: 'https://home-nas.tailnet.ts.net:4533',
      logicalLibraryId: 'lib_shared_navidrome_1',
    });
    const srvSeparateLib = makeServer({
      id: 'srv_other',
      localUrl: 'http://10.0.0.50:4533',
      remoteUrl: '',
      username: 'otheruser',
      logicalLibraryId: 'lib_completely_separate_2',
    });

    const settings = await getOrInitSettings();
    const cover1 = makeSyntheticPng(12, 34, 56);
    const unpinnedCoverA = makeSyntheticPng(201, 202, 203);
    const unpinnedCoverB = makeSyntheticPng(211, 212, 213);

    // 1. Save manual override on LAN server -> immediately resolves on Tailscale server (same logicalLibraryId), NOT on separate library!
    const saveRes = await musicArtworkManager.saveManualCover({
      fileOrBytes: cover1,
      profileScope,
      logicalLibraryId: resolveLogicalLibraryId(srvLan),
      serverId: srvLan.id,
      targetScope: 'album',
      targetId: 'album_id:al_shared_1',
      albumId: 'al_shared_1',
      albumName: 'Shared Album',
      settings,
      skipBrowserDecode: true,
    });
    expect(saveRes.ok).toBe(true);

    const resolvedViaTailscale = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srvTailscale,
      albumId: 'al_shared_1',
      albumName: 'Shared Album',
      allowRemoteFetch: false,
      settings,
    });
    expect(resolvedViaTailscale.status).toBe('saved');
    expect(resolvedViaTailscale.isManualOverride).toBe(true);
    expect(resolvedViaTailscale.hash).toBe(saveRes.blobHash);

    // Separate music library MUST remain isolated even with identical albumId!
    const resolvedOtherLib = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srvSeparateLib,
      albumId: 'al_shared_1',
      albumName: 'Shared Album',
      allowRemoteFetch: false,
      settings,
    });
    expect(resolvedOtherLib.isManualOverride).toBe(false);
    expect(resolvedOtherLib.source).toBe('placeholder');

    // 2. Album deduplication & reference-aware delete: two offline tracks share one pinned cover asset
    const pinnedPng = makeSyntheticPng(44, 88, 132);
    const vPinned = await validateAndSanitizeArtwork(pinnedPng, { skipBrowserDecode: true });
    const k1 = makeOfflineKey(profileScope, srvLan.id, 'tr_dedup_1');
    const k2 = makeOfflineKey(profileScope, srvLan.id, 'tr_dedup_2');
    await musicArtworkManager.persistValidatedArtwork({
      bytes: vPinned.sanitizedBytes!,
      mimeType: vPinned.mimeType!,
      width: vPinned.width!,
      height: vPinned.height!,
      sha256: vPinned.sha256!,
      sourceKind: 'local_pinned',
      pinned: true,
      refKey: `offline:${k1}`,
    });
    await musicArtworkManager.pinAssetReference(vPinned.sha256!, `offline:${k2}`);

    const assetBoth = await offlineMusicDb.artworkAssets.get(vPinned.sha256!);
    expect(assetBoth?.refKeys).toHaveLength(2);

    // Deleting track 1 preserves shared artwork for track 2!
    const rel1 = await musicArtworkManager.releaseOfflineTrackReferences([k1]);
    expect(rel1.retainedShared).toBe(1);
    expect(rel1.deletedAssets).toBe(0);
    expect(await offlineMusicDb.artworkAssets.get(vPinned.sha256!)).toBeDefined();

    // 3. Ordinary unpinned cache eviction CANNOT remove pinned offline artwork!
    musicArtworkManager.setCacheLimitsForTesting({ maxUnpinnedEntries: 1, maxUnpinnedBytes: 100 });
    const vA = await validateAndSanitizeArtwork(unpinnedCoverA, { skipBrowserDecode: true });
    const vB = await validateAndSanitizeArtwork(unpinnedCoverB, { skipBrowserDecode: true });
    await musicArtworkManager.persistValidatedArtwork({
      bytes: vA.sanitizedBytes!,
      mimeType: vA.mimeType!,
      width: vA.width!,
      height: vA.height!,
      sha256: vA.sha256!,
      sourceKind: 'local_cache',
      pinned: false,
    });
    await musicArtworkManager.persistValidatedArtwork({
      bytes: vB.sanitizedBytes!,
      mimeType: vB.mimeType!,
      width: vB.width!,
      height: vB.height!,
      sha256: vB.sha256!,
      sourceKind: 'local_cache',
      pinned: false,
    });
    // Both unpinned entries exceed 100-byte limit and get evicted, while pinned offline cover & manual cover remain intact!
    expect(await offlineMusicDb.artworkAssets.get(vPinned.sha256!)).toBeDefined();
    expect(await offlineMusicDb.artworkAssets.get(saveRes.blobHash!)).toBeDefined();

    // Deleting the last remaining offline track cleanly removes the unreferenced pinned asset
    const rel2 = await musicArtworkManager.releaseOfflineTrackReferences([k2]);
    expect(rel2.deletedAssets).toBe(1);
    expect(await offlineMusicDb.artworkAssets.get(vPinned.sha256!)).toBeUndefined();
  });

  it('Items 15, 21, 22, 23, 24, 25, 31: manual selection, preview, album-wide & track-level overrides, track override protection, replacement, reset/removal, multi-surface consistency & rating/history preservation', async () => {
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const track1 = makeTrack('tr_man_1', { title: 'Song One', albumId: 'al_man_1', album: 'Custom LP', coverArt: 'cv_orig' });
    const track2 = makeTrack('tr_man_2', { title: 'Song Two', albumId: 'al_man_1', album: 'Custom LP', coverArt: 'cv_orig' });
    const albumPng1 = makeSyntheticPng(255, 0, 0);
    const albumPng2 = makeSyntheticPng(0, 255, 0);
    const track2Png = makeSyntheticPng(0, 0, 255);
    const providerPng = makeSyntheticPng(128, 128, 128);
    // An artwork change can refresh a subscribed surface before the explicit request below.
    const providerFetch = vi.fn(async (input: RequestInfo | URL) => String(input).includes('getCoverArt')
      ? makeImageResponse(providerPng, 'image/png')
      : new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', providerFetch);

    // Seed rating & listening history BEFORE artwork changes to assert 100% preservation
    await musicRatings.setRating(profileScope, track1, 18, { source: 'planaday' }); // 9.0★
    await offlineMusicDb.listeningEvents.put({
      id: 'ev_preserve_1',
      profileScope,
      serverId: srv.id,
      trackId: track1.id,
      title: track1.title,
      artist: track1.artist,
      album: track1.album,
      durationSec: track1.durationSec,
      listenedSec: 210,
      uniqueCoveredSec: 210,
      uniqueCoveragePct: 97,
      qualifiedPlay: true,
      completedPlay: true,
      skipped: false,
      earlySkip: false,
      lateSkip: false,
      outcome: 'completed',
      isRepeat: false,
      offline: false,
      deviceId: 'dev_test',
      startedAt: '2026-03-01T10:00:00.000Z',
      endedAt: '2026-03-01T10:03:30.000Z',
      dateIso: '2026-03-01',
      hourOfDay: 10,
      source: 'planaday_web',
    });

    // 1. UI ArtworkEditorModal selection, live preview & save (Items 21, 22, 23)
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const modalHost = document.createElement('div');
    document.body.appendChild(modalHost);
    const modalRoot = createRoot(modalHost);
    await act(async () => {
      modalRoot.render(
        <ArtworkEditorModal
          open={true}
          target={{ initialScope: 'album', track: track1, albumTracks: [track1, track2] }}
          profileScope={profileScope}
          server={srv}
          settings={settings}
          onClose={onClose}
          onSaved={onSaved}
        />
      );
    });

    const fileInput = modalHost.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const validFile = new File([albumPng1], 'custom-album.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { value: [validFile], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
    });

    expect(modalHost.textContent).toMatch(/Validated PNG · 4×4/i);
    expect(modalHost.querySelector('img[alt="Preview of selected cover"]')).not.toBeNull();

    const saveBtn = Array.from(modalHost.querySelectorAll('button')).find((b) => /Save Cover/i.test(b.textContent || ''));
    expect(saveBtn).toBeDefined();
    await act(async () => {
      saveBtn!.click();
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(onSaved).toHaveBeenCalledWith({ scope: 'album', action: 'saved' });
    await act(async () => {
      modalRoot.unmount();
    });
    modalHost.remove();

    // Multi-surface consistency: BOTH tracks & two separate <MusicArtwork> surfaces resolve the exact same album override!
    const r1 = await musicArtworkManager.resolveArtwork({ profileScope, server: srv, trackId: track1.id, albumId: track1.albumId, albumName: track1.album, allowRemoteFetch: false, settings });
    const r2 = await musicArtworkManager.resolveArtwork({ profileScope, server: srv, trackId: track2.id, albumId: track2.albumId, albumName: track2.album, allowRemoteFetch: false, settings });
    expect(r1.source).toBe('manual_album');
    expect(r2.source).toBe('manual_album');
    expect(r1.hash).toBe(r2.hash);

    // 2. Track-level override on track 2 takes precedence over album override (Item 24)
    const saveT2 = await musicArtworkManager.saveManualCover({
      fileOrBytes: track2Png,
      profileScope,
      logicalLibraryId: srv.logicalLibraryId!,
      serverId: srv.id,
      targetScope: 'track',
      targetId: `track_id:${track2.id}`,
      albumId: track2.albumId,
      trackTitle: track2.title,
      settings,
      skipBrowserDecode: true,
    });
    expect(saveT2.ok).toBe(true);

    const afterT2Track1 = await musicArtworkManager.resolveArtwork({ profileScope, server: srv, trackId: track1.id, albumId: track1.albumId, allowRemoteFetch: false, settings });
    const afterT2Track2 = await musicArtworkManager.resolveArtwork({ profileScope, server: srv, trackId: track2.id, albumId: track2.albumId, allowRemoteFetch: false, settings });
    expect(afterT2Track1.source).toBe('manual_album');
    expect(afterT2Track2.source).toBe('manual_track');
    expect(afterT2Track2.hash).toBe(saveT2.blobHash);

    // 3. Replacing album cover WITHOUT replaceTrackOverrides preserves track 2's explicit override!
    const explicitOvs = await getExplicitTrackOverridesForAlbum({
      profileScope,
      logicalLibraryId: srv.logicalLibraryId!,
      trackIds: [track1.id, track2.id],
      settings,
    });
    expect(explicitOvs).toHaveLength(1);

    const replaceAlbum = await musicArtworkManager.saveManualCover({
      fileOrBytes: albumPng2,
      profileScope,
      logicalLibraryId: srv.logicalLibraryId!,
      serverId: srv.id,
      targetScope: 'album',
      targetId: `album_id:${track1.albumId}`,
      albumId: track1.albumId,
      affectedTrackIds: [track1.id, track2.id],
      replaceTrackOverrides: false,
      settings,
      skipBrowserDecode: true,
    });
    expect(replaceAlbum.ok).toBe(true);

    const t1Replaced = await musicArtworkManager.resolveArtwork({ profileScope, server: srv, trackId: track1.id, albumId: track1.albumId, allowRemoteFetch: false, settings });
    const t2Preserved = await musicArtworkManager.resolveArtwork({ profileScope, server: srv, trackId: track2.id, albumId: track2.albumId, allowRemoteFetch: false, settings });
    expect(t1Replaced.hash).toBe(replaceAlbum.blobHash);
    expect(t2Preserved.hash).toBe(saveT2.blobHash); // Track override preserved!

    // 4. Invalid replacement image MUST NOT discard existing valid cover!
    const badReplace = await musicArtworkManager.saveManualCover({
      fileOrBytes: new TextEncoder().encode('not-an-image'),
      profileScope,
      logicalLibraryId: srv.logicalLibraryId!,
      serverId: srv.id,
      targetScope: 'album',
      targetId: `album_id:${track1.albumId}`,
      settings,
      skipBrowserDecode: true,
    });
    expect(badReplace.ok).toBe(false);
    const t1StillValid = await musicArtworkManager.resolveArtwork({ profileScope, server: srv, trackId: track1.id, albumId: track1.albumId, allowRemoteFetch: false, settings });
    expect(t1StillValid.hash).toBe(replaceAlbum.blobHash);

    // 5. Reset/Remove overrides returns cleanly to original provider artwork (Item 25)
    await musicArtworkManager.removeManualCover({
      profileScope,
      logicalLibraryId: srv.logicalLibraryId!,
      serverId: srv.id,
      targetScope: 'album',
      targetId: `album_id:${track1.albumId}`,
      settings,
    });
    const ovCheck = await resolveManualArtworkOverride({
      profileScope,
      logicalLibraryId: srv.logicalLibraryId!,
      trackId: track1.id,
      albumId: track1.albumId,
      settings,
    });
    expect(ovCheck).toBeNull();

    const resetBack = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      trackId: track1.id,
      albumId: track1.albumId,
      coverArtId: track1.coverArt,
      settings,
      fetchImpl: providerFetch as unknown as typeof fetch,
    });
    expect(resetBack.isManualOverride).toBe(false);
    expect(resetBack.status).toBe('saved');
    expect(resetBack.hash).toBe(await sha256Hex(providerPng.buffer));

    // 6. Ratings and listening history 100% preserved across all artwork edits & resets (Item 31)
    expect(musicRatings.getCachedHalfStars(profileScope, srv.id, track1.id)).toBe(18);
    const hist = await offlineMusicDb.listeningEvents.get('ev_preserve_1');
    expect(hist?.qualifiedPlay).toBe(true);
    expect(hist?.listenedSec).toBe(210);
  });

  it('Items 34, 35, 37: Android backup rules preserve pinned art & exclude cache, desktop artwork IPC path rules enforced, and repair never interrupts active playback', async () => {
    // 1. Verify configure-android.mjs excludes regenerable planaday_artwork/cache/ while keeping planner data & pinned art (Item 34)
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-android-art-'));
    try {
      const androidMain = path.join(tmpRoot, 'android/app/src/main');
      fs.mkdirSync(path.join(androidMain, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({ version: '5.0.14' }));
      fs.writeFileSync(
        path.join(tmpRoot, 'capacitor.config.json'),
        JSON.stringify({ appId: 'com.dayplana.planner', server: { androidScheme: 'http', hostname: 'localhost' } })
      );
      fs.writeFileSync(path.join(androidMain, 'assets/capacitor.plugins.json'), JSON.stringify([{ pkg: '@capacitor/local-notifications' }]));
      fs.writeFileSync(
        path.join(androidMain, 'AndroidManifest.xml'),
        '<manifest><application android:allowBackup="true"><activity></activity></application></manifest>'
      );
      fs.writeFileSync(
        path.join(tmpRoot, 'android/app/build.gradle'),
        'android {\n  defaultConfig {\n    applicationId "com.dayplana.planner"\n    versionCode 5063\n    versionName "5.0.13"\n  }\n  buildTypes { release { minifyEnabled false } }\n}\ndependencies {\n}\n'
      );
      fs.writeFileSync(path.join(tmpRoot, 'android/variables.gradle'), 'ext { compileSdkVersion = 35\n targetSdkVersion = 35 }');

      execFileSync(process.execPath, [path.resolve('scripts/configure-android.mjs'), tmpRoot, '5064']);
      const backupRules = fs.readFileSync(path.join(androidMain, 'res/xml/planaday_backup_rules.xml'), 'utf8');
      const dataRules = fs.readFileSync(path.join(androidMain, 'res/xml/planaday_data_extraction_rules.xml'), 'utf8');
      expect(backupRules).toContain('planaday_artwork/cache/');
      expect(backupRules).not.toContain('planaday_artwork/pinned/');
      expect(dataRules).toContain('planaday_artwork/cache/');
      expect(dataRules).toContain('planaday_device_secrets_v1.xml');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }

    // 2. Verify Windows desktop offline artwork bridge persists & verifies content-addressed files cleanly (Item 35)
    const deskFiles = new Map<string, string>();
    (window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop = {
      isDesktop: true,
      platform: 'win32',
      music: {
        downloadTrack: vi.fn(),
        cancelDownload: vi.fn(),
        removeDownload: vi.fn(),
        clearProfileDownloads: vi.fn(),
        listDownloads: vi.fn(),
        saveArtwork: vi.fn(async ({ hash, ext, pinned }: { hash: string; ext: string; pinned: boolean }) => {
          const uri = `http://127.0.0.1:41932/offline-artwork/${pinned ? 'pinned' : 'cache'}/${hash}.${ext}`;
          deskFiles.set(hash, uri);
          return { ok: true, fileUri: uri, sizeBytes: 120, sha256: hash };
        }),
        verifyArtwork: vi.fn(async ({ hash }: { hash: string }) => {
          const uri = deskFiles.get(hash);
          return uri ? { ok: true, exists: true, fileUri: uri, sizeBytes: 120, sha256: hash } : { ok: true, exists: false };
        }),
        deleteArtwork: vi.fn(async ({ hash }: { hash: string }) => ({ ok: true, removed: deskFiles.delete(hash) })),
      },
    };
    const deskPng = makeSyntheticPng(70, 140, 210);
    const deskVal = await validateAndSanitizeArtwork(deskPng, { skipBrowserDecode: true });
    const persistedDesk = await musicArtworkManager.persistValidatedArtwork({
      bytes: deskVal.sanitizedBytes!,
      mimeType: deskVal.mimeType!,
      width: deskVal.width!,
      height: deskVal.height!,
      sha256: deskVal.sha256!,
      sourceKind: 'local_pinned',
      pinned: true,
      refKey: 'offline:desk_1',
    });
    expect(persistedDesk.storageBackend).toBe('electron_fs');
    expect(persistedDesk.localUri).toMatch(/^http:\/\/127\.0\.0\.1:41932\/offline-artwork\/pinned\/[a-f0-9]{64}\.png$/);

    // 3. Artwork repair does NOT interrupt or reset active music playback (Item 37)
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const playingTrack = makeTrack('tr_playing_now', { albumId: 'al_play', coverArt: 'cv_play' });
    musicPlayer.setContext(srv, settings, profileScope);
    await musicPlayer.playQueue([playingTrack], 0, false);
    const beforeTrackId = musicPlayer.getSnapshot().currentTrack?.id;
    const beforeQueueLen = musicPlayer.getSnapshot().queue.length;

    await musicArtworkManager.repairOfflineArtwork({
      profileScope,
      servers: [srv],
      settings,
      fetchImpl: (async () => makeImageResponse(deskPng)) as unknown as typeof fetch,
    });

    expect(musicPlayer.getSnapshot().currentTrack?.id).toBe(beforeTrackId);
    expect(musicPlayer.getSnapshot().queue.length).toBe(beforeQueueLen);
  });

  it('Item 36 & Section 20: large-library (1,000 tracks / 100 albums) resolution stays bounded, coalesces duplicates, limits concurrency & produces privacy-safe sanitized diagnostics', async () => {
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const samplePng = makeSyntheticPng(33, 66, 99);

    let inFlightCount = 0;
    let maxObservedConcurrency = 0;
    let totalNetworkCalls = 0;

    const boundedFetch = vi.fn(async () => {
      inFlightCount++;
      maxObservedConcurrency = Math.max(maxObservedConcurrency, inFlightCount);
      totalNetworkCalls++;
      await new Promise((r) => setTimeout(r, 2));
      inFlightCount--;
      return makeImageResponse(samplePng, 'image/png');
    });

    // Request resolution concurrently for 1,000 tracks across 20 albums (50 tracks per album)
    const started = performance.now();
    const promises = Array.from({ length: 1000 }, (_, i) => {
      const albumIdx = i % 20;
      return musicArtworkManager.resolveArtwork({
        profileScope,
        server: srv,
        trackId: `tr_scale_${i}`,
        albumId: `al_scale_${albumIdx}`,
        albumName: `Scale Album ${albumIdx}`,
        artistName: 'Scale Artist',
        coverArtId: `cv_scale_${albumIdx}`,
        variant: 'thumb',
        settings,
        fetchImpl: boundedFetch as unknown as typeof fetch,
      });
    });

    const results = await Promise.all(promises);
    const elapsedMs = performance.now() - started;

    expect(results.every((r) => r.status === 'saved')).toBe(true);
    // Bounded provider concurrency <= 3!
    expect(maxObservedConcurrency).toBeLessThanOrEqual(3);
    // Request coalescing + album cache reuse: far fewer than 1,000 calls (<= 20 albums!)
    expect(totalNetworkCalls).toBeLessThanOrEqual(20);
    // Fast bounded latency on 1,000-track batch
    expect(elapsedMs).toBeLessThan(8000);

    // Memory URL cache stays strictly bounded (<= 96)
    const diag = await musicArtworkManager.getDiagnosticsSummary(profileScope, settings);
    expect(diag.memoryUrlEntries).toBeLessThanOrEqual(96);
    expect(diag.precedence).toEqual(ARTWORK_SOURCE_PRECEDENCE);

    // Privacy-safe diagnostics sanitizer redacts tokens, passwords, raw URLs, and private filesystem paths
    const dirty = 'Failed at http://198.51.100.31:4533/rest/getCoverArt?u=alice&p=MySecretPass&t=deadbeef1234567890&s=salt99 Bearer tok_secret_xyz C:\\Users\\demo-user\\Music\\song.mp3 /data/user/0/com.dayplana.planner/files/art.jpg';
    const clean = sanitizeArtworkDiagnosticText(dirty);
    expect(clean).not.toContain('MySecretPass');
    expect(clean).not.toContain('deadbeef1234567890');
    expect(clean).not.toContain('tok_secret_xyz');
    expect(clean).not.toContain('198.51.100.31');
    expect(clean).not.toContain('C:\\Users\\demo-user');
    expect(clean).not.toContain('/data/user/0/');

    const reportText = musicArtworkManager.formatSanitizedDiagnosticsText(diag);
    expect(reportText).toContain('Planaday Artwork Diagnostics');
    expect(reportText).not.toContain('synthetic-test-pass-123');
  });

  it('Prompt 2.1 (MUSIC-21-17): an untagged song never shows the album cover of another untagged file; tagged albums still share theirs', async () => {
    const srv = makeServer();
    const settings = await getOrInitSettings();
    const valid = await validateAndSanitizeArtwork(makeSyntheticPng(200, 40, 160), { skipBrowserDecode: true });
    await musicArtworkManager.persistValidatedArtwork({
      bytes: valid.sanitizedBytes!, mimeType: valid.mimeType!, width: valid.width!, height: valid.height!, sha256: valid.sha256!,
      sourceKind: 'navidrome_provider', pinned: false,
    });
    const now = new Date().toISOString();
    const row = (scope: 'album' | 'provider' | 'track', entityId: string, providerCoverId?: string) => ({
      key: makeArtworkIndexKey(profileScope, srv.logicalLibraryId!, scope, entityId), profileScope, logicalLibraryId: srv.logicalLibraryId!,
      entityScope: scope, entityId, hash: valid.sha256!, revision: `provider:${providerCoverId ?? entityId}`, sourceKind: 'navidrome_provider' as const,
      status: 'saved' as const, providerCoverId, lastSuccessAt: now, updatedAt: now,
    });
    // What earlier versions stored after showing one untagged file's cover: the shared unknown album's keys, and
    // the same cover under another untagged song's track key.
    await offlineMusicDb.artworkIndex.bulkPut([
      row('album', 'album_id:al_unknown', 'al-unknown'),
      row('provider', 'al-unknown', 'al-unknown'),
      row('track', 'track_id:tr_untagged_b', 'al-unknown'),
      row('album', 'album_id:al_synth_1', 'cv_al_synth_1'),
    ]);
    const untagged = (id: string, coverArt?: string) => makeTrack(id, {
      title: 'Holiday Song', album: '[Unknown Album]', albumId: 'al_unknown', artist: '[Unknown Artist]', albumArtist: undefined, coverArt,
    });
    const resolve = (track: NavidromeTrack) => musicArtworkManager.resolveArtwork(trackToArtworkTarget(track, {
      profileScope, server: srv, allowRemoteFetch: false, settings,
    }));
    expect(trackToArtworkTarget(untagged('tr_untagged_a', 'al-unknown'), { profileScope, server: srv }).coverArtId).toBeUndefined();
    const a = await resolve(untagged('tr_untagged_a', 'al-unknown'));
    expect(a.source).toBe('placeholder');
    expect(a.hash ?? null).toBeNull();
    const b = await resolve(untagged('tr_untagged_b', 'al-unknown'));
    expect(b.source).toBe('placeholder');
    // A tagged album keeps sharing its cover across its songs.
    const tagged = await resolve(makeTrack('tr_tagged'));
    expect(tagged.status).toBe('saved');
    expect(tagged.hash).toBe(valid.sha256);
    // An untagged file with its own cover (Navidrome mf-…) still shows it.
    await offlineMusicDb.artworkIndex.put(row('provider', 'mf-tr_untagged_c', 'mf-tr_untagged_c'));
    const own = await resolve(untagged('tr_untagged_c', 'mf-tr_untagged_c'));
    expect(own.status).toBe('saved');
  });
});
