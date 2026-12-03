// Official Home Assistant REST & WebSocket Client for Planaday
// - Supports local LAN + remote failover URLs
// - Stores Long-Lived Access Tokens ONLY in the AES-GCM encrypted local vault (never plaintext settings!)
// - Optionally routes through authenticated Planaday Docker proxy (/api/ha/*) when browser CORS restricts direct calls
// - Enforces explicit confirmation for sensitive security actions (locks, garage/gate covers, alarm panels)

import {
  buildHomeAssistantServiceProfile,
  connectionManager,
  sortServiceEndpoints,
} from './connectionManager';
import { loadVaultSecret, saveVaultSecret } from './secureVault';
import { resolvePlanadayProxyConnection, type SyncConnectionSettings } from './sync';
import type { AppSettings, HomeAssistantConfig } from './types';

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
  const sorted = sortServiceEndpoints(profile, { includeDisabled: false, includeQuarantined: false })
    .map((ep) => ep.url)
    .filter((u) => Boolean(u) && /^https?:\/\//i.test(u) && !connectionManager.isEndpointQuarantined(profile.serviceId, u));
  if (sorted.length > 0) return [...new Set(sorted)];
  const urls: string[] = [];
  for (const raw of [cfg.localUrl, cfg.remoteUrl]) {
    const clean = (raw || '').trim().replace(/\/+$/, '');
    if (clean && /^https?:\/\//i.test(clean) && !urls.includes(clean) && !connectionManager.isEndpointQuarantined(profile.serviceId, clean)) {
      urls.push(clean);
    }
  }
  return urls;
}

function getOrderedHaUrls(cfg: HomeAssistantConfig, settings: Partial<AppSettings> | null | undefined, fetchImpl: typeof fetch): string[] {
  const profile = buildHomeAssistantServiceProfile(cfg, settings ?? {});
  connectionManager.syncFetchContext(profile.serviceId, profile, fetchImpl);
  const candidates = getCandidateHaUrls(cfg, settings);
  const cached = connectionManager.getCachedRouteForService(profile, { fetchIdentity: fetchImpl });
  if (cached && !cached.shouldCheckHigherPriority && candidates.includes(cached.url)) {
    return [cached.url, ...candidates.filter((u) => u !== cached.url)];
  }
  return candidates;
}

async function fetchWithBoundedTimeout(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    try {
      return await fetchImpl(input, { ...init, redirect: 'error', signal: ctrl.signal });
    } catch (err) {
      if (!ctrl.signal.aborted && err instanceof TypeError && /AbortSignal|signal/i.test(err.message)) {
        const isLoopback = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(input);
        if (isLoopback) {
          return await Promise.race([
            fetchImpl(input, { ...init, redirect: 'error' }),
            new Promise<never>((_, reject) => {
              ctrl.signal.addEventListener('abort', () => reject(new Error('Request timed out')), { once: true });
            }),
          ]);
        }
      }
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function testHomeAssistantConnection(
  cfg: HomeAssistantConfig,
  settings: SyncConnectionSettings,
  tokenOverride?: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; activeUrl?: string; viaProxy?: boolean; locationName?: string; version?: string; message: string }> {
  const token = (tokenOverride ?? (await loadHomeAssistantToken())).trim();
  const profile = buildHomeAssistantServiceProfile(cfg, settings);
  const candidates = getOrderedHaUrls(cfg, settings, fetchImpl);
  if (candidates.length === 0) {
    return { ok: false, message: 'Enter your Home Assistant Local URL or Remote/Tailscale URL first.' };
  }
  if (!token) {
    return { ok: false, message: 'Enter your Home Assistant Long-Lived Access Token (Profile → Security → Long-Lived Access Tokens).' };
  }

  const proxy = cfg.useServerProxy ? await resolvePlanadayProxyConnection(settings, fetchImpl) : null;
  const timeoutMs = Math.max(2000, Math.min(20000, cfg.timeoutMs ?? profile.timeoutMs ?? 8000));
  let lastError = 'Could not connect to Home Assistant.';

  for (const url of candidates) {
    const started = Date.now();
    if (proxy) {
      try {
        const res = await fetchWithBoundedTimeout(fetchImpl, `${proxy.base}/api/ha/test`, {
          method: 'POST',
          headers: proxy.headers,
          body: JSON.stringify({ baseUrl: url, token }),
        }, timeoutMs);
        const json = (await res.json()) as { ok?: boolean; message?: string; locationName?: string; version?: string; error?: string };
        if (res.ok && json.ok) {
          if (cfg.expectedLocationName && json.locationName && json.locationName.toLowerCase() !== cfg.expectedLocationName.toLowerCase()) {
            connectionManager.quarantineRuntimeEndpoint(profile.serviceId, url, `Endpoint location "${json.locationName}" does not match expected Home Assistant instance.`, 'home_assistant');
            lastError = 'Home Assistant identity verification failed.';
            continue;
          }
          connectionManager.recordRequestSuccess(profile, url, {
            latencyMs: Date.now() - started,
            authVerified: true,
            identity: json.locationName || json.version,
          });
          return {
            ok: true,
            activeUrl: url,
            viaProxy: true,
            locationName: json.locationName,
            version: json.version,
            message: json.message || `Connected to ${url} via Planaday Server Proxy`,
          };
        }
        lastError = json.error || `Proxy returned HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
          connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
          break;
        }
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, serverUnavailable: res.status >= 500 });
        continue;
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
        connectionManager.recordRequestFailure(profile, url, { reason: lastError });
      }
    }

    try {
      const res = await fetchWithBoundedTimeout(fetchImpl, `${url}/api/`, {
        headers: { Authorization: `Bearer ${token}` },
      }, timeoutMs);
      if (res.status === 401 || res.status === 403) {
        lastError = `Home Assistant authentication failed (HTTP ${res.status}).`;
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
        break;
      }
      if (res.ok) {
        const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
        if (ct && ct.includes('text/html')) {
          connectionManager.quarantineRuntimeEndpoint(profile.serviceId, url, 'Endpoint returned HTML instead of Home Assistant API.', 'home_assistant');
          lastError = 'Endpoint returned HTML instead of Home Assistant API.';
          continue;
        }
        const json = (await res.json().catch(() => ({}))) as { message?: string };
        let locationName: string | undefined;
        let version: string | undefined;
        if (cfg.expectedLocationName) {
          const cfgRes = await fetchWithBoundedTimeout(fetchImpl, `${url}/api/config`, {
            headers: { Authorization: `Bearer ${token}` },
          }, Math.min(timeoutMs, 4000)).catch(() => null);
          if (cfgRes?.ok) {
            const cfgJson = (await cfgRes.json().catch(() => ({}))) as { location_name?: string; version?: string };
            locationName = cfgJson.location_name;
            version = cfgJson.version;
            if (locationName && locationName.toLowerCase() !== cfg.expectedLocationName.toLowerCase()) {
              connectionManager.quarantineRuntimeEndpoint(profile.serviceId, url, `Endpoint location "${locationName}" does not match expected Home Assistant instance.`, 'home_assistant');
              lastError = 'Home Assistant identity verification failed.';
              continue;
            }
          }
        }
        connectionManager.recordRequestSuccess(profile, url, {
          latencyMs: Date.now() - started,
          authVerified: true,
          identity: locationName || version || 'Home Assistant',
        });
        return { ok: true, activeUrl: url, viaProxy: false, locationName, version, message: json.message || `Connected directly to ${url}` };
      }
      lastError = `Home Assistant HTTP ${res.status}`;
      connectionManager.recordRequestFailure(profile, url, { reason: lastError, serverUnavailable: res.status >= 500 });
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
      connectionManager.recordRequestFailure(profile, url, { reason: lastError });
    }
  }

  return { ok: false, message: lastError };
}

export async function fetchHomeAssistantStates(
  cfg: HomeAssistantConfig,
  settings: SyncConnectionSettings,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; states: HaEntityState[]; activeUrl?: string; error?: string }> {
  const token = (await loadHomeAssistantToken()).trim();
  const profile = buildHomeAssistantServiceProfile(cfg, settings);
  const candidates = getOrderedHaUrls(cfg, settings, fetchImpl);
  if (!candidates.length || !token) {
    return { ok: false, states: [], error: 'Home Assistant URL or token not configured.' };
  }

  const proxy = cfg.useServerProxy ? await resolvePlanadayProxyConnection(settings, fetchImpl) : null;
  const timeoutMs = Math.max(2000, Math.min(20000, cfg.timeoutMs ?? profile.timeoutMs ?? 8000));
  let lastError = 'Could not load Home Assistant states.';

  for (const url of candidates) {
    const started = Date.now();
    if (proxy) {
      try {
        const res = await fetchWithBoundedTimeout(fetchImpl, `${proxy.base}/api/ha/states`, {
          method: 'POST',
          headers: proxy.headers,
          body: JSON.stringify({ baseUrl: url, token }),
        }, timeoutMs);
        const json = (await res.json()) as { ok?: boolean; states?: HaEntityState[]; error?: string };
        if (res.ok && json.ok && Array.isArray(json.states)) {
          connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - started, authVerified: true });
          return { ok: true, states: json.states, activeUrl: url };
        }
        lastError = json.error || `Proxy HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
          connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
          break;
        }
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, serverUnavailable: res.status >= 500 });
        continue;
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
        connectionManager.recordRequestFailure(profile, url, { reason: lastError });
      }
    }
    try {
      const res = await fetchWithBoundedTimeout(fetchImpl, `${url}/api/states`, {
        headers: { Authorization: `Bearer ${token}` },
      }, timeoutMs);
      if (res.status === 401 || res.status === 403) {
        lastError = `Home Assistant authentication failed (HTTP ${res.status}).`;
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
        break;
      }
      if (res.ok) {
        const states = (await res.json()) as HaEntityState[];
        if (!Array.isArray(states)) {
          connectionManager.quarantineRuntimeEndpoint(profile.serviceId, url, 'Endpoint did not return a Home Assistant states array.', 'home_assistant');
          lastError = 'Invalid Home Assistant states response.';
          continue;
        }
        connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - started, authVerified: true });
        return { ok: true, states, activeUrl: url };
      }
      lastError = `Home Assistant HTTP ${res.status}`;
      connectionManager.recordRequestFailure(profile, url, { reason: lastError, serverUnavailable: res.status >= 500 });
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
      connectionManager.recordRequestFailure(profile, url, { reason: lastError });
    }
  }

  return { ok: false, states: [], error: lastError };
}

export async function callHomeAssistantService(
  cfg: HomeAssistantConfig,
  settings: SyncConnectionSettings,
  domain: string,
  service: string,
  serviceData: Record<string, unknown> = {},
  opts: { confirmedSensitive?: boolean; entity?: HaEntityState | null; fetchImpl?: typeof fetch } = {}
): Promise<{ ok: boolean; activeUrl?: string; error?: string }> {
  if (isSensitiveHomeAssistantAction(domain, service, opts.entity) && !opts.confirmedSensitive) {
    return {
      ok: false,
      error: `Confirmation required before executing sensitive smart-home action ${domain}.${service}.`,
    };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const token = (await loadHomeAssistantToken()).trim();
  const profile = buildHomeAssistantServiceProfile(cfg, settings);
  const candidates = getOrderedHaUrls(cfg, settings, fetchImpl);
  if (!candidates.length || !token) {
    return { ok: false, error: 'Home Assistant is not configured.' };
  }

  const proxy = cfg.useServerProxy ? await resolvePlanadayProxyConnection(settings, fetchImpl) : null;
  const timeoutMs = Math.max(2000, Math.min(20000, cfg.timeoutMs ?? profile.timeoutMs ?? 8000));
  let lastError = 'Service call failed.';

  for (const url of candidates) {
    const started = Date.now();
    if (proxy) {
      try {
        const res = await fetchWithBoundedTimeout(fetchImpl, `${proxy.base}/api/ha/call-service`, {
          method: 'POST',
          headers: proxy.headers,
          body: JSON.stringify({ baseUrl: url, token, domain, service, serviceData }),
        }, timeoutMs);
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (res.ok && json.ok) {
          connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - started, authVerified: true });
          return { ok: true, activeUrl: url };
        }
        lastError = json.error || `Proxy HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
          connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
          break;
        }
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, serverUnavailable: res.status >= 500 });
        continue;
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
        connectionManager.recordRequestFailure(profile, url, { reason: lastError });
      }
    }
    try {
      const res = await fetchWithBoundedTimeout(fetchImpl, `${url}/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(serviceData),
      }, timeoutMs);
      if (res.status === 401 || res.status === 403) {
        lastError = `Home Assistant authentication failed (HTTP ${res.status}).`;
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
        break;
      }
      if (res.ok) {
        connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - started, authVerified: true });
        return { ok: true, activeUrl: url };
      }
      lastError = `Home Assistant HTTP ${res.status}`;
      connectionManager.recordRequestFailure(profile, url, { reason: lastError, serverUnavailable: res.status >= 500 });
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
      connectionManager.recordRequestFailure(profile, url, { reason: lastError });
    }
  }
  return { ok: false, error: lastError };
}

/**
 * Connects to Home Assistant's official WebSocket API (`/api/websocket`) for live entity state updates.
 * Automatically falls back gracefully when WebSocket is blocked or unavailable.
 */
export function subscribeHomeAssistantWebSocket(
  baseUrl: string,
  token: string,
  onStateChanged: (entity: HaEntityState) => void,
  onStatus?: (connected: boolean) => void
): () => void {
  if (typeof WebSocket === 'undefined' || !baseUrl || !token) {
    onStatus?.(false);
    return () => {};
  }
  const wsUrl = baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '') + '/api/websocket';
  let closed = false;
  let ws: WebSocket | null = null;
  let msgId = 1;

  try {
    ws = new WebSocket(wsUrl);
    ws.onmessage = (evt) => {
      if (closed) return;
      try {
        const msg = JSON.parse(String(evt.data)) as {
          type?: string;
          event?: { data?: { new_state?: HaEntityState } };
        };
        if (msg.type === 'auth_required') {
          ws?.send(JSON.stringify({ type: 'auth', access_token: token }));
        } else if (msg.type === 'auth_ok') {
          onStatus?.(true);
          ws?.send(JSON.stringify({ id: msgId++, type: 'subscribe_events', event_type: 'state_changed' }));
        } else if (msg.type === 'auth_invalid') {
          onStatus?.(false);
          ws?.close();
        } else if (msg.type === 'event' && msg.event?.data?.new_state) {
          onStateChanged(msg.event.data.new_state);
        }
      } catch {
        // ignore malformed frames
      }
    };
    ws.onerror = () => onStatus?.(false);
    ws.onclose = () => onStatus?.(false);
  } catch {
    onStatus?.(false);
  }

  return () => {
    closed = true;
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };
}
