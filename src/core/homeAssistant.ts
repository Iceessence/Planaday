// Official Home Assistant REST & WebSocket Client for Planaday
// - Supports local LAN + remote failover URLs
// - Stores Long-Lived Access Tokens ONLY in the AES-GCM encrypted local vault (never plaintext settings!)
// - Optionally routes through authenticated Planaday Docker proxy (/api/ha/*) when browser CORS restricts direct calls
// - Enforces explicit confirmation for sensitive security actions (locks, garage/gate covers, alarm panels)

import {
  buildHomeAssistantServiceProfile,
  connectionManager,
  DEFAULT_CONNECTION_TIMEOUTS,
  isLanEndpointType,
  isLanEndpointUrl,
  sortServiceEndpoints,
  validateEndpointUrl,
  type EndpointProbeResult,
  type OrderedServiceRoute,
} from './connectionManager';
import { loadVaultSecret, saveVaultSecret } from './secureVault';
import { canUseCommercialFeature } from './entitlements';
import { resolvePlanadayProxyConnection, type SyncConnectionSettings } from './sync';
import type { AppSettings, ConnectionEndpoint, HomeAssistantConfig } from './types';

type HaSettings = SyncConnectionSettings & Partial<Pick<AppSettings, 'entitlement'>>;
type HaProfile = ReturnType<typeof buildHomeAssistantServiceProfile>;
const HA_PRO_REQUIRED = 'Home Assistant Smart Home requires Planaday Pro.';
export const HA_LAN_PERMISSION_REQUIRED = 'Android Local Network permission is required for Home Assistant on your LAN. Allow it in Settings or use a Tailscale or HTTPS endpoint.';
const HA_UNREACHABLE = 'Could not reach Home Assistant. Check the network, address, and HTTPS certificate.';

function isHaLanBlocked(url: string, type?: ConnectionEndpoint['type']): boolean {
  return connectionManager.isLocalNetworkBlockedByAndroid() &&
    (isLanEndpointUrl(url) || (type !== undefined && isLanEndpointType(type)));
}

function canReachHaEndpoint(endpoint: ConnectionEndpoint): boolean {
  try {
    return Boolean(validateEndpointUrl(endpoint.url)) && !isHaLanBlocked(endpoint.url, endpoint.type);
  } catch {
    return false;
  }
}

function noHaRoute(profile: HaProfile, endpoint?: ConnectionEndpoint): string {
  if ((endpoint ? [endpoint] : profile.endpoints.filter(ep => ep.enabled)).some(ep => isHaLanBlocked(ep.url, ep.type))) {
    return HA_LAN_PERMISSION_REQUIRED;
  }
  return 'No usable Home Assistant endpoint. Check addresses and trust in Connection Manager.';
}

export const HA_TOKEN_VAULT_KEY = 'home_assistant_llat_v1';

export interface HaEntityState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed?: string;
  last_updated?: string;
}

export type HaDomainCategory =
  | 'lights_switches'
  | 'climate'
  | 'sensors'
  | 'energy'
  | 'scenes_scripts'
  | 'automations'
  | 'media'
  | 'cameras'
  | 'security'
  | 'other';

export function getHaDomain(entityId: string): string {
  const idx = entityId.indexOf('.');
  return idx > 0 ? entityId.slice(0, idx).toLowerCase() : '';
}

export function getHaFriendlyName(entity: HaEntityState): string {
  const fn = entity.attributes?.friendly_name;
  return typeof fn === 'string' && fn.trim() ? fn.trim() : entity.entity_id;
}

export function hasUsableHaState(entity: HaEntityState): boolean {
  return entity.state !== 'unavailable' && (entity.state !== 'unknown' || getHaDomain(entity.entity_id) === 'scene');
}

export function classifyHaEntity(entity: HaEntityState): HaDomainCategory {
  const domain = getHaDomain(entity.entity_id);
  const dc = String(entity.attributes?.device_class || '').toLowerCase();
  const unit = String(entity.attributes?.unit_of_measurement || '').toLowerCase();

  if (domain === 'light' || domain === 'switch' || domain === 'input_boolean' || domain === 'fan') {
    return 'lights_switches';
  }
  if (domain === 'climate') return 'climate';
  if (domain === 'scene' || domain === 'script') return 'scenes_scripts';
  if (domain === 'automation') return 'automations';
  if (domain === 'media_player') return 'media';
  if (domain === 'camera') return 'cameras';
  if (domain === 'lock' || domain === 'alarm_control_panel') return 'security';
  if (domain === 'cover') {
    if (dc === 'garage' || dc === 'gate' || dc === 'door' || /garage|gate/i.test(entity.entity_id)) {
      return 'security';
    }
    return 'lights_switches';
  }
  if (
    domain === 'sensor' &&
    (dc === 'energy' || dc === 'power' || unit === 'kwh' || unit === 'wh' || unit === 'w' || unit === 'kw')
  ) {
    return 'energy';
  }
  if (domain === 'sensor' || domain === 'binary_sensor' || domain === 'weather' || domain === 'person' || domain === 'device_tracker') {
    return 'sensors';
  }
  return 'other';
}

/**
 * Security Guard: returns true for any sensitive security/access-control Home Assistant action
 * that MUST require an explicit user confirmation dialog before execution (and is blocked from unattended automations).
 */
export function isSensitiveHomeAssistantAction(
  domain: string,
  service: string,
  entity?: Pick<HaEntityState, 'entity_id' | 'attributes'> | null
): boolean {
  const d = domain.toLowerCase();
  const s = service.toLowerCase();
  if (d === 'lock' || d === 'alarm_control_panel') return true;
  if (d === 'cover') {
    const dc = String(entity?.attributes?.device_class || '').toLowerCase();
    const id = (entity?.entity_id || '').toLowerCase();
    if (dc === 'garage' || dc === 'gate' || dc === 'door' || /garage|gate|door/.test(id)) {
      return true;
    }
  }
  if (s.includes('unlock') || s.includes('disarm') || s.includes('open_cover')) {
    return true;
  }
  return false;
}

export async function saveHomeAssistantToken(token: string): Promise<void> {
  await saveVaultSecret(HA_TOKEN_VAULT_KEY, token);
}

export async function loadHomeAssistantToken(): Promise<string> {
  return loadVaultSecret(HA_TOKEN_VAULT_KEY);
}

export function getCandidateHaUrls(
  cfg: HomeAssistantConfig,
  settings?: Partial<AppSettings> | null
): string[] {
  const profile = buildHomeAssistantServiceProfile(cfg, settings ?? {});
  return sortServiceEndpoints(profile, { includeDisabled: false, includeQuarantined: false })
    .filter(canReachHaEndpoint)
    .map((ep) => ep.url)
    .filter((url) => !connectionManager.isEndpointQuarantined(profile.serviceId, url));
}

function getOrderedHaUrls(cfg: HomeAssistantConfig, settings: Partial<AppSettings> | null | undefined, fetchImpl: typeof fetch): OrderedServiceRoute {
  const profile = buildHomeAssistantServiceProfile(cfg, settings ?? {});
  connectionManager.syncFetchContext(profile.serviceId, profile, fetchImpl);
  return connectionManager.orderCandidates(profile, getCandidateHaUrls(cfg, settings), { fetchIdentity: fetchImpl });
}

function haProbeTimeoutMs(profile: { probeTimeoutMs?: number }): number {
  return Math.max(400, profile.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs);
}

async function fetchWithBoundedTimeout(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const abort = () => ctrl.abort();
  if (externalSignal?.aborted) abort();
  externalSignal?.addEventListener('abort', abort, { once: true });
  try {
    ctrl.signal.throwIfAborted();
    const options = { ...init, cache: 'no-store' as const, credentials: 'omit' as const, redirect: 'error' as const };
    // Node-based loopback fixtures can have a DOM AbortSignal from a different realm. Check
    // compatibility before sending anything, so even an ambiguous POST failure cannot be retried.
    if (/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(input)) {
      try {
        new Request(input, { signal: ctrl.signal });
      } catch (err) {
        if (!(err instanceof TypeError) || !/AbortSignal|signal/i.test(err.message)) throw err;
        return await Promise.race([
          fetchImpl(input, options),
          new Promise<never>((_, reject) => {
            ctrl.signal.addEventListener('abort', () => reject(new Error('Request timed out')), { once: true });
          }),
        ]);
      }
    }
    return await fetchImpl(input, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abort);
  }
}

type HaProxy = Awaited<ReturnType<typeof resolvePlanadayProxyConnection>>;
type HaIdentity = { locationName?: string; version?: string };
type HaFailure = { ok: false; error: string; authRequired?: boolean; identityMismatch?: boolean; serverUnavailable?: boolean };
type HaRead = ({ ok: true; viaProxy: boolean; states: HaEntityState[] } & HaIdentity) | HaFailure;

function checkHaIdentity(expected?: string, reported?: string): HaFailure | undefined {
  if (!expected) return;
  if (typeof reported !== 'string' || !reported.trim()) {
    return { ok: false, error: 'Could not confirm the configured Home Assistant instance name.' };
  }
  if (expected.trim().toLowerCase() !== reported.trim().toLowerCase()) {
    return { ok: false, error: 'This endpoint reports a different Home Assistant instance name.', identityMismatch: true };
  }
}

function haHttpFailure(status: number): HaFailure {
  if (status === 401) return { ok: false, authRequired: true, error: 'Home Assistant rejected the token. Check or replace the saved token.' };
  if (status === 403) return { ok: false, authRequired: true, error: 'Home Assistant denied access. Check the token account’s permissions.' };
  return { ok: false, serverUnavailable: status >= 500, error: `Home Assistant returned HTTP ${status}. Check the address and service.` };
}

function isHaState(value: unknown): value is HaEntityState {
  if (!value || typeof value !== 'object') return false;
  const entity = value as Partial<HaEntityState>;
  return typeof entity.entity_id === 'string' && typeof entity.state === 'string' &&
    Boolean(entity.attributes && typeof entity.attributes === 'object');
}

async function readHaEndpoint(
  url: string, token: string, kind: 'test' | 'states', expectedIdentity: string | undefined,
  proxy: HaProxy, fetchImpl: typeof fetch, timeoutMs: number, signal?: AbortSignal, allowDirectFallback = true,
): Promise<HaRead> {
  if (proxy) {
    try {
      const response = await fetchWithBoundedTimeout(fetchImpl, `${proxy.base}/api/ha/${kind}`, {
        method: 'POST',
        headers: proxy.headers,
        body: JSON.stringify({ baseUrl: url, token, includeIdentity: Boolean(expectedIdentity) }),
      }, timeoutMs, signal);
      const body = await response.json() as HaIdentity & { ok?: boolean; states?: unknown[]; error?: string };
      if ((response.status === 401 || response.status === 403) && body.error === `Home Assistant HTTP ${response.status}`) {
        return haHttpFailure(response.status);
      }
      if (response.ok && body.ok && (kind === 'test' || Array.isArray(body.states))) {
        const failure = checkHaIdentity(expectedIdentity, body.locationName);
        if (!failure) return {
          ok: true, viaProxy: true, locationName: body.locationName, version: body.version,
          states: (body.states ?? []).filter(isHaState),
        };
        if (failure.identityMismatch || !allowDirectFallback) return failure;
        // Older Planaday proxies do not provide an instance name. Check the approved address directly.
      }
    } catch {
      // Proxy test and states calls are read-only. A direct read can recover from proxy failure.
    }
    if (!allowDirectFallback) return { ok: false, error: 'The Planaday server could not confirm the Home Assistant connection.' };
  }

  const get = (path: string) => fetchWithBoundedTimeout(fetchImpl, url + path, {
    headers: { Authorization: `Bearer ${token}` },
  }, timeoutMs, signal);

  try {
    const response = await get(kind === 'test' ? '/api/' : '/api/states');
    if (!response.ok) return haHttpFailure(response.status);
    const body: unknown = await response.json().catch(() => null);
    if (kind === 'states' ? !Array.isArray(body) : !body || typeof body !== 'object' || typeof (body as { message?: string }).message !== 'string') {
      return { ok: false, identityMismatch: true, error: 'The endpoint did not return a Home Assistant API response. Check the server address.' };
    }
    let identity: HaIdentity = {};
    if (kind === 'test' || expectedIdentity) {
      const config = await get('/api/config').catch(() => null);
      if (config?.ok) {
        const value = await config.json().catch(() => ({})) as { location_name?: string; version?: string };
        identity = { locationName: value.location_name, version: value.version };
      }
      const failure = checkHaIdentity(expectedIdentity, identity.locationName);
      if (failure) return failure;
    }
    return { ok: true, viaProxy: false, ...identity, states: Array.isArray(body) ? body.filter(isHaState) : [] };
  } catch {
    return { ok: false, error: HA_UNREACHABLE };
  }
}

export async function testHomeAssistantConnection(
  cfg: HomeAssistantConfig,
  settings: HaSettings,
  tokenOverride?: string,
  fetchImpl: typeof fetch = fetch,
  testEndpoint?: ConnectionEndpoint,
): Promise<{ ok: boolean; activeUrl?: string; viaProxy?: boolean; locationName?: string; version?: string; message: string }> {
  if (!canUseCommercialFeature(settings, 'home_assistant')) return { ok: false, message: HA_PRO_REQUIRED };
  const token = (tokenOverride ?? await loadHomeAssistantToken()).trim();
  if (!token) return { ok: false, message: 'Enter a Home Assistant Long-Lived Access Token from Profile → Security.' };
  const profile = buildHomeAssistantServiceProfile(cfg, settings);
  const candidates = testEndpoint
    ? (canReachHaEndpoint(testEndpoint) ? [testEndpoint.url] : [])
    : getCandidateHaUrls(cfg, settings);
  if (!candidates.length) return { ok: false, message: noHaRoute(profile, testEndpoint) };
  const proxy = cfg.useServerProxy ? await resolvePlanadayProxyConnection(settings, fetchImpl) : null;
  let message = HA_UNREACHABLE;
  for (const url of candidates) {
    if (isHaLanBlocked(url, profile.endpoints.find(ep => ep.url === url)?.type)) continue;
    const result = await readHaEndpoint(url, token, 'test', profile.expectedIdentity, proxy, fetchImpl, profile.timeoutMs ?? 8000);
    if (result.ok) return {
      ok: true, activeUrl: url, viaProxy: result.viaProxy, locationName: result.locationName, version: result.version,
      message: result.viaProxy ? 'Home Assistant connection passed through the Planaday server.' : 'Home Assistant connection passed.',
    };
    message = result.error;
    if (result.authRequired) break;
  }
  return { ok: false, message };
}

export async function fetchHomeAssistantStates(
  cfg: HomeAssistantConfig,
  settings: HaSettings,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ ok: boolean; states: HaEntityState[]; activeUrl?: string; viaProxy?: boolean; error?: string; authRequired?: boolean }> {
  if (!canUseCommercialFeature(settings, 'home_assistant')) return { ok: false, states: [], error: HA_PRO_REQUIRED };
  if (!cfg.enabled) return { ok: false, states: [], error: 'Home Assistant is disconnected.' };
  const token = (await loadHomeAssistantToken()).trim();
  if (!token) return { ok: false, states: [], error: 'No Home Assistant token is saved. Add one in Connection & Pinning.', authRequired: true };
  const profile = buildHomeAssistantServiceProfile(cfg, settings);
  if (!getCandidateHaUrls(cfg, settings).length) return { ok: false, states: [], error: noHaRoute(profile) };
  if (signal?.aborted) return { ok: false, states: [] };
  const route = getOrderedHaUrls(cfg, settings, fetchImpl);
  const proxy = cfg.useServerProxy ? await resolvePlanadayProxyConnection(settings, fetchImpl) : null;
  let lastError = HA_UNREACHABLE;

  for (const url of route.ordered) {
    if (signal?.aborted) return { ok: false, states: [] };
    const type = profile.endpoints.find(ep => ep.url === url)?.type;
    if (isHaLanBlocked(url, type)) continue;
    const started = Date.now();
    const timeoutMs = route.failbackProbeUrls.has(url) ? haProbeTimeoutMs(profile) : Math.max(2000, Math.min(20000, profile.timeoutMs ?? 8000));
    const result = await readHaEndpoint(url, token, 'states', profile.expectedIdentity, proxy, fetchImpl, timeoutMs, signal);
    if (signal?.aborted) return { ok: false, states: [] };
    if (isHaLanBlocked(url, type)) continue;
    if (result.ok) {
      connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - started, authVerified: true });
      return { ok: true, states: result.states, activeUrl: url, viaProxy: result.viaProxy };
    }
    lastError = result.error;
    if (result.identityMismatch) {
      connectionManager.quarantineRuntimeEndpoint(profile.serviceId, url, lastError, 'home_assistant');
    } else {
      connectionManager.recordRequestFailure(profile, url, {
        reason: lastError, authRequired: result.authRequired, serverUnavailable: result.serverUnavailable,
      });
    }
    if (result.authRequired) return { ok: false, states: [], error: lastError, authRequired: true };
  }
  return { ok: false, states: [], error: lastError };
}


export async function callHomeAssistantService(
  cfg: HomeAssistantConfig,
  settings: HaSettings,
  domain: string,
  service: string,
  serviceData: Record<string, unknown> = {},
  opts: { confirmedSensitive?: boolean; entity?: HaEntityState | null; fetchImpl?: typeof fetch } = {}
): Promise<{ ok: boolean; activeUrl?: string; error?: string; outcomeUnknown?: boolean }> {
  if (!canUseCommercialFeature(settings, 'home_assistant')) return { ok: false, error: HA_PRO_REQUIRED };
  if (!cfg.enabled) return { ok: false, error: 'Home Assistant is disconnected.' };
  if (isSensitiveHomeAssistantAction(domain, service, opts.entity) && !opts.confirmedSensitive) {
    return {
      ok: false,
      error: `Confirmation required before executing sensitive smart-home action ${domain}.${service}.`,
    };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const token = (await loadHomeAssistantToken()).trim();
  const profile = buildHomeAssistantServiceProfile(cfg, settings);
  connectionManager.syncFetchContext(profile.serviceId, profile, fetchImpl);
  if (!getCandidateHaUrls(cfg, settings).length || !token) {
    return { ok: false, error: token ? noHaRoute(profile) : 'Home Assistant is not configured.' };
  }
  profile.endpoints = profile.endpoints.filter(canReachHaEndpoint);

  // When no verified proxy is available nothing has been sent yet, so the direct route is still a single attempt.
  const proxy = cfg.useServerProxy ? await resolvePlanadayProxyConnection(settings, fetchImpl) : null;
  const timeoutMs = Math.max(2000, Math.min(20000, cfg.timeoutMs ?? profile.timeoutMs ?? 8000));

  // Independent Prompt 1.10 review: a service call is not idempotent. Choose exactly one endpoint with a safe read
  // (or the healthy cached route), then send the command once. Never repeat it on another endpoint, and never fall
  // from the proxy to a direct call: a lost response does not mean the command did not run.
  const probeHa = async (url: string, signal: AbortSignal): Promise<EndpointProbeResult> => {
    const started = Date.now();
    try {
      const res = proxy
        ? await fetchWithBoundedTimeout(fetchImpl, `${proxy.base}/api/ha/test`, {
            method: 'POST', headers: proxy.headers, body: JSON.stringify({ baseUrl: url, token }),
          }, haProbeTimeoutMs(profile), signal)
        : await fetchWithBoundedTimeout(fetchImpl, `${url}/api/`, {
            headers: { Authorization: `Bearer ${token}` },
          }, haProbeTimeoutMs(profile), signal);
      const latencyMs = Date.now() - started;
      if (res.status === 401 || res.status === 403) {
        return { ok: false, latencyMs, authRequired: true, error: `Home Assistant authentication failed (HTTP ${res.status}).` };
      }
      const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('text/html')) {
        return { ok: false, latencyMs, identityMismatch: true, error: 'Endpoint returned HTML instead of Home Assistant API.' };
      }
      if (proxy) {
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        return res.ok && json.ok ? { ok: true, latencyMs } : { ok: false, latencyMs, serverUnavailable: res.status >= 500, error: `Planaday proxy returned HTTP ${res.status}.` };
      }
      return res.ok ? { ok: true, latencyMs } : { ok: false, latencyMs, serverUnavailable: res.status >= 500, error: `Home Assistant HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, error: HA_UNREACHABLE };
    }
  };
  const selection = await connectionManager.selectEndpoint(profile, (ep, signal) => probeHa(ep.url, signal), { fetchIdentity: fetchImpl });
  if (!selection.ok || !selection.endpoint) {
    return { ok: false, error: selection.error || 'Home Assistant is unreachable. The command was not sent.' };
  }
  const url = selection.endpoint.url;
  if (profile.expectedIdentity) {
    const result = await readHaEndpoint(url, token, 'test', profile.expectedIdentity, proxy, fetchImpl, timeoutMs, undefined, false);
    if (!result.ok) {
      if (result.identityMismatch) connectionManager.quarantineRuntimeEndpoint(profile.serviceId, url, result.error, 'home_assistant');
      return { ok: false, error: result.error };
    }
  }
  if (isHaLanBlocked(url, selection.endpoint.type)) return { ok: false, error: HA_LAN_PERMISSION_REQUIRED };
  const started = Date.now();
  const unconfirmed = 'Home Assistant did not confirm the command. Check the device before trying again. The command may have run.';
  try {
    const res = proxy
      ? await fetchWithBoundedTimeout(fetchImpl, `${proxy.base}/api/ha/call-service`, {
          method: 'POST',
          headers: proxy.headers,
          body: JSON.stringify({ baseUrl: url, token, domain, service, serviceData }),
        }, timeoutMs)
      : await fetchWithBoundedTimeout(fetchImpl, `${url}/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(serviceData),
        }, timeoutMs);
    if (res.status === 401 || res.status === 403) {
      const error = `Home Assistant authentication failed (HTTP ${res.status}).`;
      connectionManager.recordRequestFailure(profile, url, { reason: error, authRequired: true });
      return { ok: false, activeUrl: url, error };
    }
    const json = proxy ? ((await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }) : null;
    if (res.ok && (!proxy || json?.ok)) {
      connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - started, authVerified: true });
      return { ok: true, activeUrl: url };
    }
    const outcomeUnknown = res.status >= 500 || res.ok;
    const error = outcomeUnknown ? unconfirmed : `${proxy ? 'Planaday proxy' : 'Home Assistant'} returned HTTP ${res.status}.`;
    connectionManager.recordRequestFailure(profile, url, { reason: error, serverUnavailable: res.status >= 500 });
    return { ok: false, activeUrl: url, error, outcomeUnknown };
  } catch {
    // The request may have reached Home Assistant before the connection failed or timed out.
    connectionManager.recordRequestFailure(profile, url, { reason: unconfirmed });
    return {
      ok: false,
      activeUrl: url,
      outcomeUnknown: true,
      error: unconfirmed,
    };
  }
}

/** Marks the subscription ready after Home Assistant acknowledges it and sends a complete snapshot. */
export function subscribeHomeAssistantWebSocket(
  baseUrl: string,
  token: string,
  onSnapshot: (states: HaEntityState[]) => void,
  onChange: (entityId: string, state: HaEntityState | null) => void,
  onDisconnect: () => void,
): () => void {
  const wsUrl = baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '') + '/api/websocket';
  let closed = false;
  let ready = false;
  let ws: WebSocket | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let nextPing = 3;
  let awaitingPong = false;

  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(handshake);
    clearInterval(heartbeat);
    ws?.close();
  };
  const fail = () => {
    if (closed) return;
    stop();
    onDisconnect();
  };
  const handshake = setTimeout(fail, 8000);
  try {
    ws = new WebSocket(wsUrl);
    ws.onmessage = (evt) => {
      if (closed) return;
      try {
        const msg = JSON.parse(String(evt.data)) as {
          type?: string;
          id?: number;
          success?: boolean;
          result?: unknown;
          event?: { data?: { entity_id?: string; new_state?: unknown } };
        };
        if (msg.type === 'auth_required') {
          ws?.send(JSON.stringify({ type: 'auth', access_token: token }));
        } else if (msg.type === 'auth_ok') {
          ws?.send(JSON.stringify({ id: 1, type: 'subscribe_events', event_type: 'state_changed' }));
        } else if (msg.type === 'auth_invalid') {
          fail();
        } else if (msg.type === 'result' && msg.id === 1) {
          if (msg.success) ws?.send(JSON.stringify({ id: 2, type: 'get_states' }));
          else fail();
        } else if (msg.type === 'result' && msg.id === 2 && !ready) {
          if (!msg.success || !Array.isArray(msg.result)) {
            fail();
            return;
          }
          clearTimeout(handshake);
          ready = true;
          onSnapshot(msg.result.filter(isHaState));
          heartbeat = setInterval(() => {
            if (awaitingPong || ws?.readyState !== WebSocket.OPEN) {
              fail();
              return;
            }
            awaitingPong = true;
            ws.send(JSON.stringify({ id: nextPing++, type: 'ping' }));
          }, 25_000);
        } else if (msg.type === 'pong' && msg.id === nextPing - 1) {
          awaitingPong = false;
        } else if (ready && msg.type === 'event' && msg.id === 1) {
          const change = msg.event?.data;
          if (typeof change?.entity_id !== 'string') return;
          const state = change.new_state;
          if (state === null) onChange(change.entity_id, null);
          else if (isHaState(state) && state.entity_id === change.entity_id) onChange(change.entity_id, state);
        }
      } catch {
        // ignore malformed frames
      }
    };
    ws.onerror = fail;
    ws.onclose = fail;
  } catch {
    fail();
  }
  return stop;
}
