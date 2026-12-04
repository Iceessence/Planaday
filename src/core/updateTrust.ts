/**
 * Built-in trust anchors for Planaday software updates (Prompt 1.10C).
 *
 * The root key signs key sets only; its private half is kept offline by the owner. Release keys come from the signed key
 * set inside each channel document, so they can be rotated or revoked without a client change. The Windows main process
 * uses this same file: scripts/build-desktop-updater.mjs bundles it with updateSecurity.ts into desktop/updateVerifier.cjs
 * (parity checked by tests/desktopUpdater110c.test.ts).
 *
 * Test packages may replace these values at build time through VITE_PLANADAY_UPDATE_TEST_TRUST, and only together with
 * PLANADAY_ALLOW_TEST_UPDATE_TRUST=1. Such builds show "Test update trust" in Settings → Software Updates. Release builds
 * refuse them: scripts/verify-production-bundle.mjs, scripts/build-desktop-updater.mjs and the Windows CI job all fail.
 */
import { RELEASE_DOWNLOAD_PREFIX, type TrustedKey, type UpdateChannelId } from './updateSecurity';

export interface UpdateTrustConfig {
  rootKeys: TrustedKey[];
  /** Lowest key-set version any build accepts. Raise it after a key compromise. */
  minKeysetVersion: number;
  channelUrls: Partial<Record<UpdateChannelId, string>>;
  /** Release assets must start with this prefix followed by the release tag. */
  releaseDownloadPrefix: string;
  /** Hosts a release download may be redirected to (GitHub release storage). */
  downloadHosts: string[];
  testTrust: boolean;
}

export const PRODUCTION_UPDATE_TRUST: Readonly<UpdateTrustConfig> = Object.freeze({
  rootKeys: [{ keyid: '3ba077728a1859f83faa33ebc80fefde', publicKey: 'iBwVGh1Fwxz6CUcsERndLHbyGPDT2zqHWajIxOojXxE=' }],
  minKeysetVersion: 1,
  channelUrls: {
    verified: 'https://raw.githubusercontent.com/Iceessence/Planaday/update-channel/channels/verified.json',
  },
  releaseDownloadPrefix: RELEASE_DOWNLOAD_PREFIX,
  downloadHosts: ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'],
  testTrust: false,
});

function readTestTrust(): UpdateTrustConfig | null {
  const raw = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PLANADAY_UPDATE_TEST_TRUST;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<UpdateTrustConfig>;
    if (!Array.isArray(parsed.rootKeys) || !parsed.rootKeys.length || !parsed.channelUrls) return null;
    return {
      rootKeys: parsed.rootKeys,
      minKeysetVersion: parsed.minKeysetVersion ?? 1,
      channelUrls: parsed.channelUrls,
      releaseDownloadPrefix: parsed.releaseDownloadPrefix ?? PRODUCTION_UPDATE_TRUST.releaseDownloadPrefix,
      downloadHosts: parsed.downloadHosts ?? PRODUCTION_UPDATE_TRUST.downloadHosts,
      testTrust: true,
    };
  } catch {
    return null;
  }
}

export const UPDATE_TRUST: Readonly<UpdateTrustConfig> = readTestTrust() ?? PRODUCTION_UPDATE_TRUST;
