/**
 * Platform adapters and notifications for software updates (Prompt 1.10C).
 *
 * Android: the PlanadayUpdate Capacitor plugin (android-native/PlanadayUpdatePlugin.java) downloads into app-private
 * storage, verifies size, SHA-256, package name, version code and signing certificate, then installs with
 * PackageInstaller so Android shows its own confirmation.
 * Windows: the Electron main process (desktop/updater.cjs) re-verifies the signed channel document, downloads and
 * hashes the portable executable, and replaces it through a narrowly scoped helper after Planaday exits.
 */
import { flushPendingEdits } from './pendingEdits';
import { PLANADAY_RELEASE } from './releaseInfo';
import {
  createIndexedDbUpdateStore, formatBytes, SoftwareUpdateError,
  type DownloadProgress, type InstallEvent, type InstalledApp, type InstallOutcome, type PlatformEnvironment,
  type StagedUpdate, type UpdateErrorKind, type UpdateNotifier, type UpdatePlatform, type UpdatePlatformAdapter,
} from './softwareUpdate';
import { SoftwareUpdateManager, webInstalledApp } from './softwareUpdateManager';
import { browserNetwork, readNetwork, type NetworkSnapshot } from './networkInfo';
import { UPDATE_TRUST } from './updateTrust';

export const OPEN_SOFTWARE_UPDATES_EVENT = 'planaday:open-software-updates';
export const SOFTWARE_UPDATE_NOTIFICATION_CHANNEL = 'planaday-software-updates';
/** Outside the alarm hash range (1…2,000,000,000), so it never replaces an alarm or timer notification. */
export const SOFTWARE_UPDATE_NOTIFICATION_ID = 2_000_100_001;

interface PluginListener { remove(): Promise<void> | void }

interface NativeStaged { version: string; versionCode: number; tag: string; sha256: string; size: number; verifiedAt: string }

interface NativeUpdatePlugin {
  getInstalledInfo(): Promise<{
    packageName: string; versionName: string; versionCode: number; sdkInt: number; abis: string[]; signerSha256: string[];
    distribution: 'direct' | 'play'; installerSupported: boolean; canRequestPackageInstalls: boolean;
  }>;
  getEnvironment(): Promise<{ freeBytes: number; network: string; metered: boolean; batteryPercent: number; charging: boolean }>;
  download(options: {
    url: string; sha256: string; size: number; versionCode: number; packageId: string; certificateSha256: string;
    version: string; tag: string; allowedHosts: string[];
  }): Promise<NativeStaged>;
  cancelDownload(): Promise<void>;
  getStagedUpdate(): Promise<{ staged: NativeStaged | null }>;
  discardStagedUpdate(): Promise<void>;
  install(): Promise<{ status: 'confirmation_shown' | 'permission_required' }>;
  openInstallPermissionSettings(): Promise<void>;
  openReleasePage(options: { url: string }): Promise<void>;
  takeLastInstallResult(): Promise<{ result: { status: 'success' | 'failed' | 'aborted'; version: string | null; message: string | null } | null }>;
  addListener(event: 'downloadProgress', cb: (e: { receivedBytes: number; totalBytes: number }) => void): Promise<PluginListener> | PluginListener;
  addListener(event: 'installStatus', cb: (e: { status: InstallEvent['status']; kind?: string; message?: string }) => void): Promise<PluginListener> | PluginListener;
}

interface LocalNotificationsPlugin {
  createChannel?(channel: Record<string, unknown>): Promise<void>;
  schedule?(options: { notifications: Array<Record<string, unknown>> }): Promise<unknown>;
  checkPermissions?(): Promise<{ display?: string }>;
  addListener?(event: string, cb: (e: { notification?: { id?: number; extra?: Record<string, unknown> } }) => void): Promise<PluginListener> | PluginListener;
}

interface CapacitorLike {
  isNativePlatform?: () => boolean;
  Plugins?: { PlanadayUpdate?: NativeUpdatePlugin; LocalNotifications?: LocalNotificationsPlugin };
}

interface DesktopUpdateFailure { ok: false; kind: UpdateErrorKind; message: string }
export interface DesktopUpdatesBridge {
  info(): Promise<{ version: string; arch: string; portable: boolean; canSelfUpdate: boolean; reason: string | null }>;
  environment(): Promise<{ freeBytes: number | null }>;
  download(input: { document: string; channel: string }): Promise<{ ok: true; staged: StagedUpdate } | DesktopUpdateFailure>;
  cancel(): Promise<void>;
  staged(): Promise<StagedUpdate | null>;
  discard(): Promise<void>;
  install(): Promise<{ ok: true } | DesktopUpdateFailure>;
  installAutomatically?(checkCommit: () => Promise<string | null>): Promise<{ ok: true } | DesktopUpdateFailure | { ok: false; kind: 'activity_hold'; message: string }>;
  openReleasePage(url: string): Promise<void>;
  takeLastResult(): Promise<{ status: 'success' | 'rolled_back' | 'failed'; version: string | null; message: string | null } | null>;
  /** Tells a waiting update helper that this version started and rendered (absent before 5.0.23). */
  confirmStartup?(): Promise<boolean>;
  onProgress(callback: (progress: DownloadProgress) => void): () => void;
}

function capacitor(): CapacitorLike | null {
  const cap = (globalThis as unknown as { Capacitor?: CapacitorLike }).Capacitor;
  return cap?.isNativePlatform?.() ? cap : null;
}

export function desktopUpdatesBridge(): DesktopUpdatesBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { dayplanaDesktop?: { updates?: DesktopUpdatesBridge } }).dayplanaDesktop?.updates ?? null;
}

export function detectUpdatePlatform(): UpdatePlatform {
  if (capacitor()) return 'android';
  if (typeof window !== 'undefined' && 'dayplanaDesktop' in window) return 'windows';
  return 'web';
}

function toError(error: unknown): never {
  const shaped = error as { code?: unknown; message?: unknown } | null;
  const code = typeof shaped?.code === 'string' ? shaped.code : 'unknown';
  throw new SoftwareUpdateError(code as UpdateErrorKind, typeof shaped?.message === 'string' ? shaped.message : 'The native updater failed.');
}

/** Prompt 2.4.1A4 (D-A3-002): the environment with the connection as `network` reports it (Windows asks Windows). */
async function browserEnvironment(freeBytes: number | null, network: NetworkSnapshot = browserNetwork()): Promise<PlatformEnvironment> {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & {
    getBattery?: () => Promise<{ level: number; charging: boolean }>;
  };
  let batteryPercent: number | null = null;
  let charging: boolean | null = null;
  try {
    const battery = await nav.getBattery?.();
    if (battery) { batteryPercent = Math.round(battery.level * 100); charging = battery.charging; }
  } catch { /* unsupported */ }
  return {
    freeBytes, network: network.kind, networkStatus: network.status, ...(network.reason ? { networkReason: network.reason } : {}),
    metered: network.metered, batteryPercent, charging,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Android

export function createAndroidUpdateAdapter(plugin: NativeUpdatePlugin): UpdatePlatformAdapter {
  const staged = (s: NativeStaged | null): StagedUpdate | null => (s ? { ...s, versionCode: s.versionCode } : null);
  return {
    platform: 'android',
    async installedApp(): Promise<InstalledApp> {
      const info = await plugin.getInstalledInfo();
      return {
        platform: 'android',
        version: info.versionName,
        versionCode: info.versionCode,
        arch: info.abis[0] ?? null,
        sdkInt: info.sdkInt,
        abis: info.abis,
        packageId: info.packageName,
        signerSha256: info.signerSha256.map((s) => s.toLowerCase()),
        distribution: info.distribution,
        canSelfUpdate: info.distribution === 'direct' && info.installerSupported,
        selfUpdateBlockedReason: info.distribution === 'play' ? 'This edition is updated through Google Play.'
          : info.installerSupported ? null : 'This Android build cannot install updates itself.',
        canRequestPackageInstalls: info.canRequestPackageInstalls,
      };
    },
    async environment() {
      const env = await plugin.getEnvironment();
      const network = (['wifi', 'ethernet', 'cellular', 'none'].includes(env.network) ? env.network : 'unknown') as PlatformEnvironment['network'];
      return { freeBytes: env.freeBytes, network, metered: env.metered, batteryPercent: env.batteryPercent >= 0 ? env.batteryPercent : null, charging: env.charging };
    },
    async download({ manifest }, onProgress) {
      const apk = manifest.android;
      if (!apk) throw new SoftwareUpdateError('wrong_platform', 'This release does not include an Android package.');
      const listener = await plugin.addListener('downloadProgress', (e) => onProgress({ receivedBytes: e.receivedBytes, totalBytes: e.totalBytes }));
      try {
        return staged(await plugin.download({
          url: apk.url, sha256: apk.sha256, size: apk.size, versionCode: apk.versionCode, packageId: apk.packageId,
          certificateSha256: apk.certificateSha256, version: manifest.release.version, tag: manifest.release.tag,
          allowedHosts: UPDATE_TRUST.downloadHosts,
        }).catch(toError))!;
      } finally {
        void listener.remove();
      }
    },
    cancelDownload: () => plugin.cancelDownload().catch(() => undefined),
    stagedUpdate: async () => staged((await plugin.getStagedUpdate()).staged),
    discardStaged: () => plugin.discardStagedUpdate().catch(() => undefined),
    async install(): Promise<InstallOutcome> {
      try {
        return await plugin.install();
      } catch (error) {
        const shaped = error as { code?: string; message?: string };
        return { status: 'failed', kind: (shaped.code as UpdateErrorKind) ?? 'install_failed', message: shaped.message ?? 'Android could not start the installation.' };
      }
    },
    openInstallPermissionSettings: () => plugin.openInstallPermissionSettings(),
    openReleasePage: (url) => plugin.openReleasePage({ url }),
    onInstallEvent(listener) {
      let handle: PluginListener | null = null;
      let removed = false;
      void Promise.resolve(plugin.addListener('installStatus', (e) => listener({ status: e.status, kind: e.kind as UpdateErrorKind | undefined, message: e.message })))
        .then((h) => { if (removed) void h.remove(); else handle = h; });
      return () => { removed = true; void handle?.remove(); };
    },
    async takeLastInstallResult() {
      return (await plugin.takeLastInstallResult()).result;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Windows

export function createWindowsUpdateAdapter(bridge: DesktopUpdatesBridge): UpdatePlatformAdapter {
  const failed = (r: DesktopUpdateFailure): never => { throw new SoftwareUpdateError(r.kind, r.message); };
  return {
    platform: 'windows',
    async installedApp(): Promise<InstalledApp> {
      const info = await bridge.info();
      return {
        platform: 'windows', version: info.version, versionCode: null, arch: info.arch, sdkInt: null, abis: [], packageId: null,
        signerSha256: [], distribution: 'direct', canSelfUpdate: info.canSelfUpdate, selfUpdateBlockedReason: info.reason,
        canRequestPackageInstalls: null,
      };
    },
    async environment() {
      const [{ freeBytes }, network] = await Promise.all([bridge.environment(), readNetwork()]);
      return browserEnvironment(freeBytes, network);
    },
    async download({ document, channel }, onProgress) {
      const off = bridge.onProgress(onProgress);
      try {
        const result = await bridge.download({ document, channel });
        return result.ok ? result.staged : failed(result);
      } finally {
        off();
      }
    },
    cancelDownload: () => bridge.cancel(),
    stagedUpdate: () => bridge.staged(),
    discardStaged: () => bridge.discard(),
    async install(_staged, checkCommit): Promise<InstallOutcome> {
      if (checkCommit && !bridge.installAutomatically) return { status: 'deferred', message: 'Windows could not coordinate a safe automatic restart.' };
      const result = checkCommit ? await bridge.installAutomatically!(checkCommit) : await bridge.install();
      if (!result.ok && result.kind === 'activity_hold') return { status: 'deferred', message: result.message };
      return result.ok ? { status: 'restarting' } : { status: 'failed', kind: result.kind, message: result.message };
    },
    openReleasePage: (url) => bridge.openReleasePage(url),
    takeLastInstallResult: () => bridge.takeLastResult(),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Notifications: a silent, low-importance channel of their own. Never the alarm channel, never a sound.

let androidChannelReady: Promise<void> | null = null;

function requestOpenSoftwareUpdates() {
  if (typeof window === 'undefined') return;
  try { window.sessionStorage?.setItem('planaday.pending-settings-tab', 'updates'); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(OPEN_SOFTWARE_UPDATES_EVENT));
}

export function createUpdateNotifier(platform: UpdatePlatform): UpdateNotifier | null {
  if (platform === 'android') {
    const notifications = capacitor()?.Plugins?.LocalNotifications;
    if (!notifications?.schedule) return null;
    void Promise.resolve(notifications.addListener?.('localNotificationActionPerformed', (e) => {
      if (e.notification?.extra?.planadayKind === 'software-update') requestOpenSoftwareUpdates();
    })).catch(() => undefined);
    return {
      async notify({ version, channel, summary, sizeBytes }) {
        const permission = await notifications.checkPermissions?.().catch(() => null);
        if (permission && permission.display !== 'granted') return false;
        androidChannelReady ??= Promise.resolve(notifications.createChannel?.({
          id: SOFTWARE_UPDATE_NOTIFICATION_CHANNEL, name: 'Software updates',
          description: 'New AI Verified Planaday versions. Silent and separate from alarms and timers.',
          importance: 2, visibility: 1, vibration: false, lights: false,
        })).catch(() => undefined);
        await androidChannelReady;
        await notifications.schedule!({
          notifications: [{
            id: SOFTWARE_UPDATE_NOTIFICATION_ID,
            title: `Planaday ${version} is available`,
            body: [`${channel === 'verified' ? 'AI Verified' : channel} release${sizeBytes ? `, ${formatBytes(sizeBytes)}` : ''}.`, ...summary.slice(0, 2)].join(' '),
            channelId: SOFTWARE_UPDATE_NOTIFICATION_CHANNEL,
            silent: true,
            autoCancel: true,
            extra: { planadayKind: 'software-update', version },
          }],
        });
        return true;
      },
    };
  }
  if (typeof Notification === 'undefined') return null;
  return {
    async notify({ version, channel, summary, sizeBytes }) {
      // Never ask for permission just for updates; only use it when the user already granted it.
      if (Notification.permission !== 'granted') return false;
      const note = new Notification(`Planaday ${version} is available`, {
        body: [`${channel === 'verified' ? 'AI Verified' : channel} release${sizeBytes ? `, ${formatBytes(sizeBytes)}` : ''}.`, ...summary.slice(0, 2)].join(' '),
        tag: 'planaday-software-update',
        silent: true,
      });
      note.onclick = () => { try { window.focus(); } catch { /* ignore */ } requestOpenSoftwareUpdates(); note.close(); };
      return true;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Singleton

let singleton: SoftwareUpdateManager | null = null;

export function getSoftwareUpdateManager(): SoftwareUpdateManager {
  if (singleton) return singleton;
  const platform = detectUpdatePlatform();
  let adapter: UpdatePlatformAdapter | null = null;
  let installed: InstalledApp = webInstalledApp();
  if (platform === 'android') {
    const plugin = capacitor()?.Plugins?.PlanadayUpdate;
    installed = { ...webInstalledApp(), platform: 'android', distribution: 'direct', selfUpdateBlockedReason: 'The Android updater is not available in this build.' };
    if (plugin) adapter = createAndroidUpdateAdapter(plugin);
  } else if (platform === 'windows') {
    const bridge = desktopUpdatesBridge();
    installed = { ...webInstalledApp(), platform: 'windows', arch: 'x64', distribution: 'direct', selfUpdateBlockedReason: 'The Windows updater is not available in this build.' };
    if (bridge) adapter = createWindowsUpdateAdapter(bridge);
  }
  singleton = new SoftwareUpdateManager({
    installed: { ...installed, version: installed.version || PLANADAY_RELEASE.version },
    adapter,
    store: createIndexedDbUpdateStore(),
    notifier: createUpdateNotifier(platform),
    beforeInstall: () => flushPendingEdits(),
  });
  return singleton;
}

/** Test hook. */
export function resetSoftwareUpdateManagerForTests() {
  singleton?.stop();
  singleton = null;
}
