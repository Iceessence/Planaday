// Prompt 2.4.1A4 (A3-FIX-1, D-A3-002): one classification of the current connection for every "Wi-Fi only" choice.
//
// Automatic update downloads, Music's Wi-Fi-only downloads and sync's Wi-Fi-only rule all ask here, so they agree:
//  - Windows: the desktop app asks Windows (desktop/network.cjs) for Wi-Fi, Ethernet, mobile broadband, the cost and
//    the connectivity. Chromium alone cannot tell on Windows.
//  - Android: the WebView's connection type, and when it does not say, the native connectivity service through the
//    update plugin (the same source automatic update downloads have always used there).
//  - Other browsers: the connection type when the browser reports it.
// Unknown stays unknown. A "Wi-Fi only" choice waits on it and says why, with the way to proceed now (download
// manually or allow other connections); it is never treated as Wi-Fi, and the person's restriction is never switched
// off. Nothing here polls: the answer is read when a decision needs it, and connection-change events (online, offline,
// the browser's connection change) mark the next read as fresh and tell subscribers to decide again. When Windows does
// not answer, it is asked again twice, after 1 and after 5 minutes (see UNAVAILABLE_RETRY_MS), and no more.

export type NetworkKind = 'wifi' | 'ethernet' | 'cellular' | 'other' | 'none' | 'unknown';
/** known: the platform said what the connection is; unknown: it does not say; unavailable: asking failed. */
export type NetworkStatus = 'known' | 'unknown' | 'unavailable';

export interface NetworkSnapshot {
  kind: NetworkKind;
  metered: boolean | null;
  status: NetworkStatus;
  source: 'windows' | 'android' | 'browser';
  connectivity?: 'internet' | 'constrained' | 'local' | 'none';
  /** Why the type is unknown or unavailable. */
  reason?: string;
}

interface DesktopNetworkBridge { info(input?: { fresh?: boolean }): Promise<unknown> }
interface AndroidEnvironmentPlugin { getEnvironment(): Promise<{ network?: string; metered?: boolean }> }

type ConnectionLike = { type?: string; saveData?: boolean; addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void };

function connection(): ConnectionLike | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as unknown as { connection?: ConnectionLike }).connection;
}

function desktop(): { network?: DesktopNetworkBridge } | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { dayplanaDesktop?: { network?: DesktopNetworkBridge } }).dayplanaDesktop ?? null;
}

function androidPlugin(): AndroidEnvironmentPlugin | null {
  const cap = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { PlanadayUpdate?: AndroidEnvironmentPlugin } } }).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayUpdate ?? null : null;
}

const KINDS: readonly NetworkKind[] = ['wifi', 'ethernet', 'cellular', 'other', 'none', 'unknown'];

function offline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** What the browser or WebView says; `unknown` when it does not report the type. */
export function browserNetwork(): NetworkSnapshot {
  if (offline()) return { kind: 'none', metered: null, status: 'known', source: 'browser', connectivity: 'none' };
  const conn = connection();
  const type = conn?.type;
  const metered = conn?.saveData ? true : null;
  if (type === 'wifi' || type === 'ethernet' || type === 'cellular') return { kind: type, metered, status: 'known', source: 'browser' };
  if (type === 'none') return { kind: 'none', metered, status: 'known', source: 'browser' };
  if (type === 'bluetooth' || type === 'wimax' || type === 'other' || type === 'mixed') return { kind: 'other', metered, status: 'known', source: 'browser' };
  return { kind: 'unknown', metered, status: 'unknown', source: 'browser', reason: 'This device does not report whether it is on Wi-Fi.' };
}

/** Reads a snapshot from the desktop app, accepting only the shape desktop/network.cjs produces. */
export function parseDesktopSnapshot(value: unknown): NetworkSnapshot {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const kind = KINDS.includes(raw.kind as NetworkKind) ? raw.kind as NetworkKind : 'unknown';
  const status: NetworkStatus = raw.status === 'known' && kind !== 'unknown' ? 'known' : raw.status === 'unavailable' ? 'unavailable' : 'unknown';
  const connectivity = ['internet', 'constrained', 'local', 'none'].includes(raw.connectivity as string) ? raw.connectivity as NetworkSnapshot['connectivity'] : undefined;
  return {
    kind: status === 'known' ? kind : 'unknown',
    metered: typeof raw.metered === 'boolean' ? raw.metered : null,
    status, source: 'windows',
    ...(connectivity ? { connectivity } : {}),
    ...(status !== 'known' ? { reason: typeof raw.reason === 'string' && raw.reason ? raw.reason.slice(0, 200) : 'Windows could not report the connection type.' } : {}),
  };
}

let fresh = false;
let last: NetworkSnapshot | null = null;

/**
 * When Windows does not answer (a slow or failing query, for example while the computer is still busy after sign-in),
 * the question is asked again after 1 minute and after 5 more, and subscribers decide again once Windows answers, so a
 * waiting download or Wi-Fi Only sync does not wait for the next start. Bounded, not polling: no timer runs once
 * Windows has answered, nor after the second attempt until the connection changes.
 */
export const UNAVAILABLE_RETRY_MS: readonly number[] = [60_000, 5 * 60_000];
let retryDelays: readonly number[] = UNAVAILABLE_RETRY_MS;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
const changeListeners = new Set<() => void>();

function clearRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

/** After each answer: a Windows query that failed is asked again later, a bounded number of times. */
function afterAnswer(snapshot: NetworkSnapshot) {
  const windowsDidNotAnswer = snapshot.status === 'unavailable' && snapshot.source === 'windows' && !!desktop()?.network?.info;
  if (!windowsDidNotAnswer) {
    clearRetry();
    retries = 0;
    return;
  }
  if (retryTimer || retries >= retryDelays.length) return;
  const delay = retryDelays[Math.min(retries, retryDelays.length - 1)];
  retries += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void readNetwork({ fresh: true }).then((answer) => {
      if (answer.status === 'unavailable') return;
      for (const listener of [...changeListeners]) {
        try { listener(); } catch { /* one subscriber must not stop the others */ }
      }
    });
  }, delay);
}

async function ask(options: { fresh?: boolean }): Promise<NetworkSnapshot> {
  const bridge = desktop();
  if (bridge) {
    if (offline()) return { kind: 'none', metered: null, status: 'known', source: 'windows', connectivity: 'none' };
    if (!bridge.network?.info) return { kind: 'unknown', metered: null, status: 'unavailable', source: 'windows', reason: 'This copy of the desktop app cannot ask Windows for the connection type.' };
    const refresh = fresh || options.fresh === true;
    fresh = false;
    try {
      return parseDesktopSnapshot(await bridge.network.info({ fresh: refresh }));
    } catch {
      return { kind: 'unknown', metered: null, status: 'unavailable', source: 'windows', reason: 'Windows could not report the connection type.' };
    }
  }
  const seen = browserNetwork();
  const plugin = androidPlugin();
  if (seen.status === 'known' || !plugin) return seen;
  try {
    const env = await plugin.getEnvironment();
    const kind = env.network === 'wifi' || env.network === 'ethernet' || env.network === 'cellular' || env.network === 'none' ? env.network : null;
    if (kind) return { kind, metered: typeof env.metered === 'boolean' ? env.metered : null, status: 'known', source: 'android' };
  } catch { /* the WebView's answer stands */ }
  return { ...seen, source: 'android', reason: 'Android did not report the connection type.' };
}

/**
 * The connection now. Never throws; failures come back as `unavailable` with the reason. `fresh` (after a
 * connection change) asks again instead of using the desktop app's 15-second answer.
 */
export async function readNetwork(options: { fresh?: boolean } = {}): Promise<NetworkSnapshot> {
  const snapshot = await ask(options);
  last = snapshot;
  afterAnswer(snapshot);
  return snapshot;
}

/**
 * The most recent answer without asking again: for decisions that run often (sync's policy is evaluated on every
 * cycle), so the platform is asked only on connection changes and real decisions, never on a timer. The browser's own
 * report wins when it has one; offline always wins.
 */
export function lastNetwork(): NetworkSnapshot | null {
  const seen = browserNetwork();
  if (seen.status === 'known') return seen;
  return last;
}

/** Test seam: forget the remembered answer. */
export function resetNetworkInfo(): void {
  last = null;
  fresh = false;
  clearRetry();
  retries = 0;
  retryDelays = UNAVAILABLE_RETRY_MS;
}

/** Test seam: shorter waits before Windows is asked again. */
export function setNetworkRetryDelays(delays: readonly number[]): void {
  retryDelays = delays;
}

/** Calls `listener` when the connection may have changed (event-driven, no polling). */
export function subscribeNetworkChanges(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const changed = () => { fresh = true; retries = 0; listener(); };
  changeListeners.add(listener);
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  const conn = connection();
  conn?.addEventListener?.('change', changed);
  return () => {
    changeListeners.delete(listener);
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
    conn?.removeEventListener?.('change', changed);
  };
}

/**
 * Why a "Wi-Fi only" choice holds a transfer, or null when the connection is Wi-Fi or Ethernet. Every message starts
 * with "Waiting for Wi-Fi" or "Offline", so earlier wording stays recognizable.
 */
export function wifiOnlyHold(network: Pick<NetworkSnapshot, 'kind' | 'status' | 'reason'>): string | null {
  switch (network.kind) {
    case 'wifi':
    case 'ethernet':
      return null;
    case 'none':
      return 'Offline.';
    case 'cellular':
      return 'Waiting for Wi-Fi: this device is on mobile data.';
    case 'other':
      return 'Waiting for Wi-Fi: the connection is neither Wi-Fi nor Ethernet (for example tethering or a VPN without either underneath).';
    default:
      return network.status === 'unavailable'
        ? `Waiting for Wi-Fi: ${network.reason ?? 'the connection type could not be read.'}`.replace(/\.?$/, '.')
        : 'Waiting for Wi-Fi: this device does not report whether it is on Wi-Fi.';
  }
}

const KIND_LABELS: Record<NetworkKind, string> = {
  wifi: 'Wi-Fi', ethernet: 'Ethernet', cellular: 'Mobile data', other: 'Another kind of connection', none: 'Offline', unknown: 'Not reported',
};

/** One line for settings screens: the connection, its cost, and who reported it or why it is unknown. */
export function describeNetwork(network: { kind: NetworkKind; metered: boolean | null; status?: NetworkStatus; reason?: string; source?: NetworkSnapshot['source'] }): string {
  const parts = [KIND_LABELS[network.kind] ?? 'Not reported'];
  if (network.kind !== 'none' && network.metered !== null) parts.push(network.metered ? 'metered' : 'not metered');
  if (network.kind === 'unknown') parts.push(network.reason ?? 'this device does not report whether it is on Wi-Fi');
  else if (network.source === 'windows') parts.push('reported by Windows');
  return parts.join(' · ');
}
