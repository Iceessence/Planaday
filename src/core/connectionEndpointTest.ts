// Independent Prompt 1.10 review: the connection settings "Test" action, as a testable core function.
// - Planaday addresses get the same identity check as sync (server ID plus proof of the device token).
// - The sync token is attached only to an address that passed that check, never to a GPU or third-party endpoint.
// - A test records endpoint health. It never makes the tested endpoint the active route.
import {
  classifyEndpointType,
  connectionManager,
  DEFAULT_CONNECTION_TIMEOUTS,
  isLanEndpointType,
  redactSensitiveConnectionText,
} from './connectionManager';
import { verifySyncEndpointNow } from './sync';
import type { AppSettings, ConnectionEndpoint, ConnectionServiceProfile } from './types';

export interface EndpointTestOutcome {
  ok: boolean;
  message: string;
  /** Set when the endpoint answered as a different service: the caller saves it as quarantined. */
  quarantineReason?: string;
}

async function boundedGet(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { method: 'GET', headers, credentials: 'omit', redirect: 'error', signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function testConnectionEndpoint(
  profile: ConnectionServiceProfile,
  ep: ConnectionEndpoint,
  settings: AppSettings,
  fetchImpl: typeof fetch = fetch
): Promise<EndpointTestOutcome> {
  const started = Date.now();
  const kind = profile.serviceKind;
  const endpointType = ep.type || classifyEndpointType(ep.url);
  if (isLanEndpointType(endpointType) && connectionManager.isLocalNetworkBlockedByAndroid()) {
    const message =
      'Android 17 Local Network permission is not granted. Allow Local Network access in Settings to connect to local LAN services, or use a Tailscale or HTTPS route.';
    connectionManager.recordProbeHealth(profile, ep.url, { ok: false, error: message });
    return { ok: false, message };
  }
  try {
    if (kind === 'planaday_sync' || kind === 'planaday_storage' || kind === 'notifications_ntfy') {
      const check = await verifySyncEndpointNow(settings, ep.url, fetchImpl);
      if (check.ok) {
        connectionManager.recordProbeHealth(profile, ep.url, { ok: true, latencyMs: check.latencyMs });
        if (connectionManager.isEndpointQuarantined(profile.serviceId, ep.url)) {
          connectionManager.clearRuntimeQuarantine(profile.serviceId, ep.url);
        }
        const how = check.proven
          ? 'identity proved with this device sign-in'
          : settings.syncAuthToken
            ? 'server ID matches; this server version cannot prove its identity yet'
            : 'server ID matches';
        return { ok: true, message: `Verified ${ep.name} (${check.latencyMs}ms · ${how}).` };
      }
      if (check.identityMismatch) {
        connectionManager.quarantineRuntimeEndpoint(profile.serviceId, ep.url, check.error, kind);
        return { ok: false, message: check.error, quarantineReason: check.error };
      }
      connectionManager.recordProbeHealth(profile, ep.url, { ok: false, error: check.error, authRequired: check.authRequired });
      return { ok: false, message: check.error };
    }

    if (kind === 'navidrome') {
      const { testNavidromeConnection } = await import('./navidrome');
      const serverId = profile.serviceId.startsWith('navidrome:') ? profile.serviceId.slice('navidrome:'.length) : profile.logicalServerId;
      const srv = settings.musicConfig?.servers.find((s) => s.id === serverId);
      if (!srv) return { ok: false, message: 'Navidrome server profile not found.' };
      const singleServer = { ...srv, localUrl: ep.url, remoteUrl: '', endpoints: [{ ...ep, enabled: true }] };
      const res = await testNavidromeConnection(singleServer, { settings, fetchImpl });
      return res.ok
        ? { ok: true, message: `Connected to ${ep.name} (${Date.now() - started}ms · ${res.capabilities?.type || 'Navidrome'} ${res.capabilities?.serverVersion || ''}).`.replace(/ \)\.$/, ').') }
        : { ok: false, message: res.error || 'Navidrome endpoint test failed.' };
    }

    if (kind === 'home_assistant') {
      const { testHomeAssistantConnection } = await import('./homeAssistant');
      const haCfg = settings.homeAssistantConfig;
      if (!haCfg) return { ok: false, message: 'Home Assistant is not configured.' };
      const singleHa = { ...haCfg, localUrl: ep.url, remoteUrl: '', endpoints: [{ ...ep, enabled: true }] };
      const res = await testHomeAssistantConnection(singleHa, settings, undefined, fetchImpl);
      return { ok: res.ok, message: res.message };
    }

    if (kind === 'ollama' || kind === 'local_ai') {
      const { testAiConnection } = await import('./aiClient');
      const aiCfg = settings.aiConfig;
      if (!aiCfg) return { ok: false, message: 'AI provider is not configured.' };
      const singleAi = { ...aiCfg, endpoint: ep.url, endpoints: [{ ...ep, enabled: true }] };
      const res = await testAiConnection(singleAi, { settings, fetchImpl });
      return { ok: res.ok, message: res.message };
    }

    const timeoutMs = Math.max(1500, profile.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs);
    const headers: Record<string, string> = {};
    let probeUrl = ep.url;
    if (kind === 'gpu_ocr' || kind === 'image_processing') {
      if (profile.useServerProxy) {
        // GPU work goes through the Planaday server. Only an address verified as that server may receive the token.
        const check = await verifySyncEndpointNow(settings, ep.url, fetchImpl);
        if (!check.ok) {
          const message = `${ep.name} did not verify as your Planaday server, so the sign-in token was not sent. ${check.error}`;
          connectionManager.recordProbeHealth(profile, ep.url, { ok: false, error: message });
          return { ok: false, message };
        }
        if (settings.syncAuthToken) headers.Authorization = `Bearer ${settings.syncAuthToken}`;
        probeUrl = `${ep.url}/api/gpu/status`;
      } else {
        probeUrl = `${ep.url}/health`;
      }
    }
    const res = await boundedGet(fetchImpl, probeUrl, headers, timeoutMs);
    const latencyMs = Date.now() - started;
    if (res.status === 401 || res.status === 403) {
      connectionManager.recordProbeHealth(profile, ep.url, { ok: false, latencyMs, authRequired: true, error: `HTTP ${res.status}` });
      return { ok: false, message: `Authentication required (HTTP ${res.status}).` };
    }
    if (res.ok) {
      connectionManager.recordProbeHealth(profile, ep.url, { ok: true, latencyMs });
      return { ok: true, message: `Reached ${ep.name} (${latencyMs}ms · HTTP ${res.status}).` };
    }
    connectionManager.recordProbeHealth(profile, ep.url, { ok: false, latencyMs, error: `HTTP ${res.status}` });
    return { ok: false, message: `Endpoint responded with HTTP ${res.status}.` };
  } catch (err) {
    const message = redactSensitiveConnectionText(err instanceof Error ? err.message : 'Endpoint unreachable.');
    connectionManager.recordProbeHealth(profile, ep.url, { ok: false, error: message });
    return { ok: false, message };
  }
}

/** Runs `worker` over `items` with at most `limit` in flight, keeping result order. */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(lanes);
  return results;
}

/** Credentials that must never appear in a copied diagnostics report, loaded best-effort from this device. */
export async function collectKnownConnectionSecrets(settings: AppSettings): Promise<string[]> {
  const secrets: string[] = [];
  if (settings.syncAuthToken) secrets.push(settings.syncAuthToken);
  if (settings.ntfyPushUrl) secrets.push(settings.ntfyPushUrl);
  const tasks: Array<Promise<unknown>> = [
    import('./homeAssistant').then((m) => m.loadHomeAssistantToken()).then((v) => v && secrets.push(v)),
    import('./aiClient').then((m) => m.loadAiApiKey()).then((v) => v && secrets.push(v)),
    import('./navidrome').then(async (m) => {
      for (const server of settings.musicConfig?.servers ?? []) {
        const password = await m.loadNavidromePassword(server.id).catch(() => '');
        if (password) secrets.push(password);
      }
    }),
  ];
  await Promise.all(tasks.map((t) => t.catch(() => undefined)));
  return secrets;
}
