import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SoftwareUpdatesPanel, type SoftwareUpdatesPanelProps } from '../src/components/Settings/SoftwareUpdatesPanel';
import { createMemoryUpdateStore, type InstalledApp, type UpdatePlatformAdapter } from '../src/core/softwareUpdate';
import { SoftwareUpdateManager, webInstalledApp } from '../src/core/softwareUpdateManager';
import { channelDocument, FIXED_NOW, RELEASE_PREFIX, testKey } from './fixtures/updateChannelFixture';

vi.mock('../src/core/softwareUpdatePlatforms', async () => {
  const actual = await vi.importActual<typeof import('../src/core/softwareUpdatePlatforms')>('../src/core/softwareUpdatePlatforms');
  return { ...actual, getSoftwareUpdateManager: () => (globalThis as unknown as { __updateManager: SoftwareUpdateManager }).__updateManager };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const root = testKey();
const release = testKey();
const TRUST = {
  rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], minKeysetVersion: 1,
  channelUrls: { verified: 'https://updates.example/verified.json' }, releaseDownloadPrefix: RELEASE_PREFIX, downloadHosts: ['github.com'], testTrust: true,
};

function makeManager(installed: InstalledApp, adapter: UpdatePlatformAdapter | null) {
  const body = JSON.stringify(channelDocument({ root, release }));
  const manager = new SoftwareUpdateManager({
    installed, adapter, store: createMemoryUpdateStore(), trust: TRUST, now: () => FIXED_NOW,
    fetchImpl: (async () => new Response(body)) as unknown as typeof fetch,
  });
  (globalThis as unknown as { __updateManager: SoftwareUpdateManager }).__updateManager = manager;
  return manager;
}

const props: SoftwareUpdatesPanelProps = {
  serverVersion: '5.0.16', simpleMode: false, lastBackupAt: null, backupBusy: false, onCreateBackup: async () => undefined,
  runningTimers: 0, alarmRinging: false, alarmPayloads: [], pendingSyncCount: 2,
};

let host: HTMLDivElement | null = null;
let reactRoot: Root | null = null;
afterEach(() => {
  act(() => reactRoot?.unmount());
  host?.remove();
  host = null;
  reactRoot = null;
  (globalThis as unknown as { __updateManager?: SoftwareUpdateManager }).__updateManager?.stop();
});

async function render(manager: SoftwareUpdateManager, overrides: Partial<SoftwareUpdatesPanelProps> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  reactRoot = createRoot(host);
  await act(async () => { reactRoot!.render(<SoftwareUpdatesPanel {...props} {...overrides} />); });
  await act(async () => { await manager.check({ manual: true }); });
  return host;
}
const buttons = (el: HTMLElement) => [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());

describe('Prompt 1.10C Settings → Software Updates', () => {
  it('shows browser server guidance and renders release notes only as text', async () => {
    const el = await render(makeManager(webInstalledApp('5.0.22'), null));
    expect(el.textContent).toContain('Your Planaday server is running 5.0.16. A newer verified release (5.0.23) is available.');
    expect(el.textContent).toContain('<script>alert(1)</script> stays text');
    expect(el.querySelector('script')).toBeNull();
    expect(el.textContent).toContain('Test update trust');
    expect(buttons(el)).toEqual(expect.arrayContaining([
      'Check for Updates', 'View Release Notes', 'Open Manual Download', 'Manage Update Preferences', 'View Update History',
    ]));
    expect(buttons(el)).not.toContain('Download Update');
  });

  it('offers Android download, install, remind and skip actions and a pre-install confirmation', async () => {
    const installed: InstalledApp = {
      platform: 'android', version: '5.0.22', versionCode: 5098, arch: 'arm64-v8a', sdkInt: 34, abis: ['arm64-v8a'], packageId: 'com.dayplana.planner',
      signerSha256: ['b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9'], distribution: 'direct', canSelfUpdate: true,
      selfUpdateBlockedReason: null, canRequestPackageInstalls: false,
    };
    const adapter: UpdatePlatformAdapter = {
      platform: 'android', installedApp: async () => installed,
      environment: async () => ({ freeBytes: 4e9, network: 'wifi', metered: false, batteryPercent: 90, charging: true }),
      download: async () => { throw new Error('not used'); }, cancelDownload: async () => undefined, stagedUpdate: async () => null,
      discardStaged: async () => undefined, install: async () => ({ status: 'permission_required' }), openReleasePage: async () => undefined,
    };
    const el = await render(makeManager(installed, adapter));
    expect(el.textContent).toContain('Update available');
    expect(el.textContent).toContain('build 5105');
    expect(buttons(el)).toEqual(expect.arrayContaining(['Download Update', 'Download & Install', 'Remind Me Later', 'Skip This Version']));
    const install = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Download & Install')!;
    await act(async () => { install.click(); });
    expect(el.querySelector('[aria-label="Before installing"]')?.textContent).toContain('have not synced yet');
    expect(el.textContent).toContain('No Full ZIP backup is recorded');
    const prefs = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Manage Update Preferences')!;
    await act(async () => { prefs.click(); });
    expect(el.textContent).toContain('Automatic installation is not offered');
    const autoDownload = [...el.querySelectorAll('label')].find((l) => l.textContent?.includes('Download new versions automatically'))!.querySelector('input')!;
    expect(autoDownload.checked).toBe(false);
  });
});
