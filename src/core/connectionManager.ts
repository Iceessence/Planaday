// Prompt 1.10 (S01.05 / S01.06): Unified Connection Manager, Secure Endpoint Management and Automatic Failover.
//
// Pure leaf module in the appCore Vite chunk — MUST NEVER import other runtime app modules to prevent circular-init issues.
import type {
  AiConfig,
  AppSettings,
  ConnectionEndpoint,
  ConnectionManagerConfig,
  ConnectionServiceKind,
  ConnectionServiceProfile,
  ConnectionStatusIndicator,
  EndpointNetworkType,
  EndpointTrustStatus,
  GpuConfig,
  HomeAssistantConfig,
  NavidromeServerConfig,
  SyncFallbackEndpoint,
} from './types';

export const DEFAULT_ENDPOINT_PRIORITY_ORDER: readonly EndpointNetworkType[] = [
  'lan_ip',
  'lan_host',
  'tailscale_ip',
  'tailscale_magicdns',
  'remote_https',
  'reverse_proxy',
  'custom',
];

export const DEFAULT_CONNECTION_TIMEOUTS = Object.freeze({
  probeTimeoutMs: 2500,
  requestTimeoutMs: 8000,
  retryBackoffBaseMs: 2000,
  cooldownMs: 30_000,
  failbackCooldownMs: 45_000,
  primaryPreferenceMs: 250,
});

export const CONNECTION_DIAGNOSTICS_STORAGE_KEY = 'connection-diagnostics';
const MAX_FAILOVER_EVENTS_PER_SERVICE = 30;
const MAX_DIAGNOSTIC_REASON_LEN = 220;

export interface ConnectionDiagnosticsStore {
  load: () => Promise<string | null>;
  save: (serialized: string) => Promise<void>;
  clear?: () => Promise<void>;
}

export interface EndpointProbeResult<TMeta = unknown> {
  ok: boolean;
  latencyMs?: number;
  identity?: string;
  identityMismatch?: boolean;
  authRequired?: boolean;
  serverUnavailable?: boolean;
  error?: string;
  meta?: TMeta;
}

export interface EndpointRuntimeDiagnostics {
  endpointId: string;
  url: string;
  name: string;
  type: EndpointNetworkType;
  enabled: boolean;
  trustStatus: EndpointTrustStatus;
  status: 'healthy' | 'unhealthy' | 'probing' | 'cooldown' | 'quarantined' | 'auth_required' | 'unknown';
  latencyMs?: number;
  failureCount: number;
  cooldownUntilMs?: number;
  backoffMs?: number;
  lastCheckedAt?: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastAuthSuccessAt?: string;
  failureReason?: string;
  identityStatus: 'verified' | 'user_approved' | 'unverified' | 'mismatch';
  verifiedIdentity?: string;
  quarantined: boolean;
  quarantineReason?: string;
}

export interface ConnectionFailoverEvent {
  at: string;
  serviceId: string;
  fromUrl?: string;
  toUrl?: string;
  fromType?: EndpointNetworkType;
  toType?: EndpointNetworkType;
  reason: string;
  kind: 'selected' | 'failover' | 'failback' | 'quarantine' | 'auth_required' | 'offline' | 'recovered';
}

export interface ServiceRuntimeDiagnostics {
  serviceId: string;
  serviceKind: ConnectionServiceKind;
  logicalServerId: string;
  name: string;
  indicator: ConnectionStatusIndicator;
  activeEndpointId: string | null;
  activeUrl: string | null;
  activeType: EndpointNetworkType | null;
  nextFallbackUrl: string | null;
  lastCheckedAt?: string;
  lastSuccessAt?: string;
  lastAuthSuccessAt?: string;
  lastFailoverAt?: string;
  lastError?: string;
  endpoints: EndpointRuntimeDiagnostics[];
  recentFailovers: ConnectionFailoverEvent[];
}

export interface EndpointSelectionResult<TMeta = unknown> {
  ok: boolean;
  endpoint: ConnectionEndpoint | null;
  probe?: EndpointProbeResult<TMeta>;
  fromCache: boolean;
  indicator: ConnectionStatusIndicator;
  error?: string;
  triedUrls: string[];
}

// ------------------------------------------------------------------ URL validation, classification & redaction

export function normalizeEndpointUrl(
  raw: string,
  opts: { allowSameOriginEmpty?: boolean; stripApiSuffix?: boolean } = {}
): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return opts.allowSameOriginEmpty ? '' : '';
  let url = trimmed;
  if (opts.stripApiSuffix) {
    url = url.replace(/\/api(?:\/.*)?$/i, '');
  }
  url = url.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) {
    const looksLikeTsHttps = /\.ts\.net(?:\/|$)/i.test(url) && !/^[^/]+:\d+/.test(url);
    url = `${looksLikeTsHttps ? 'https' : 'http'}://${url}`;
  }
  return url;
}

export function validateEndpointUrl(
  raw: string,
  opts: { allowSameOriginEmpty?: boolean; stripApiSuffix?: boolean } = {}
): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    if (opts.allowSameOriginEmpty) return '';
    throw new Error('Enter an HTTP or HTTPS endpoint URL.');
  }
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    throw new Error('Use an HTTP or HTTPS server address.');
  }
  const normalized = normalizeEndpointUrl(trimmed, opts);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Enter a valid HTTP or HTTPS server address.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Use an HTTP or HTTPS server address.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Do not embed usernames or passwords in an endpoint URL.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Remove query parameters and fragments from the endpoint base URL.');
  }
  if (!parsed.hostname) {
    throw new Error('Endpoint address is missing a host name or IP address.');
  }
  return normalized;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return nums as [number, number, number, number];
}

export function classifyEndpointType(rawUrl: string): EndpointNetworkType {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return 'lan_host';
  try {
    const parsed = new URL(normalizeEndpointUrl(trimmed));
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host.endsWith('.ts.net')) return 'tailscale_magicdns';
    const ipv4 = parseIpv4Octets(host);
    if (ipv4) {
      const [a, b] = ipv4;
      // Tailscale uses RFC 6598 CGNAT 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
      if (a === 100 && b >= 64 && b <= 127) return 'tailscale_ip';
      if (
        a === 10 ||
        a === 127 ||
        (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 169 && b === 254)
      ) {
        return 'lan_ip';
      }
      return parsed.protocol === 'https:' ? 'remote_https' : 'custom';
    }
    // IPv6 literals only: loopback, unique-local fc00::/7 and link-local fe80::/10. A hostname such as
    // "fdroid.example.org" is not an address and must never be treated as private.
    if (host.includes(':')) {
      if (host === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe[89ab][0-9a-f]?:/.test(host)) return 'lan_ip';
      return parsed.protocol === 'https:' ? 'remote_https' : 'custom';
    }
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.lan') ||
      host.endsWith('.home.arpa') ||
      host.endsWith('.internal') ||
      !host.includes('.')
    ) {
      return 'lan_host';
    }
    if (parsed.protocol === 'https:') {
      if (parsed.pathname && parsed.pathname !== '/' && parsed.pathname.length > 1) {
        return 'reverse_proxy';
      }
      return 'remote_https';
    }
    return 'custom';
  } catch {
    return 'custom';
  }
}

export function isLanEndpointType(type: EndpointNetworkType): boolean {
  return type === 'lan_ip' || type === 'lan_host';
}

export function isLanEndpointUrl(rawUrl: string): boolean {
  return isLanEndpointType(classifyEndpointType(rawUrl));
}

export function isLocalOrTailscaleEndpoint(rawUrl: string): boolean {
  const type = classifyEndpointType(rawUrl);
  return type === 'lan_ip' || type === 'lan_host' || type === 'tailscale_ip' || type === 'tailscale_magicdns';
}

export type AndroidLocalNetworkPermissionState =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'permanently_denied'
  | 'not_applicable'
  | 'unknown';

export interface AndroidLocalNetworkStatus {
  required: boolean;
  granted: boolean;
  state: AndroidLocalNetworkPermissionState;
  androidApi?: number;
  targetSdk?: number;
}

export function endpointTypeLabel(type: EndpointNetworkType): string {
  switch (type) {
    case 'lan_ip':
      return 'LAN IP';
    case 'lan_host':
      return 'LAN Host';
    case 'tailscale_ip':
      return 'Tailscale IP';
    case 'tailscale_magicdns':
      return 'Tailscale MagicDNS';
    case 'remote_https':
      return 'Remote HTTPS';
    case 'reverse_proxy':
      return 'Reverse Proxy';
    case 'custom':
    default:
      return 'Custom';
  }
}

export function endpointTypeToIndicator(type: EndpointNetworkType): ConnectionStatusIndicator {
  if (type === 'lan_ip' || type === 'lan_host') return 'connected_local';
  if (type === 'tailscale_ip' || type === 'tailscale_magicdns') return 'connected_tailscale';
  return 'connected_remote';
}

export function formatConnectionIndicator(indicator: ConnectionStatusIndicator): {
  label: string;
  shortLabel: string;
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
} {
  switch (indicator) {
    case 'connected_local':
      return { label: 'Connected locally', shortLabel: 'LAN', tone: 'ok' };
    case 'connected_tailscale':
      return { label: 'Connected through Tailscale', shortLabel: 'Tailscale', tone: 'ok' };
    case 'connected_remote':
      return { label: 'Connected remotely', shortLabel: 'Remote', tone: 'ok' };
    case 'connecting':
      return { label: 'Connecting…', shortLabel: 'Connecting', tone: 'neutral' };
    case 'offline':
      return { label: 'Offline', shortLabel: 'Offline', tone: 'warn' };
    case 'auth_required':
      return { label: 'Authentication required', shortLabel: 'Auth needed', tone: 'warn' };
    case 'server_unavailable':
      return { label: 'Server unavailable', shortLabel: 'Unavailable', tone: 'warn' };
    case 'identity_mismatch':
      return { label: 'Identity verification failure', shortLabel: 'Identity alert', tone: 'danger' };
    case 'connection_error':
      return { label: 'Connection error', shortLabel: 'Error', tone: 'danger' };
    case 'not_checked':
      return { label: 'Not checked yet', shortLabel: 'Not checked', tone: 'neutral' };
    case 'unconfigured':
    default:
      return { label: 'Not configured', shortLabel: 'Not set', tone: 'neutral' };
  }
}

const SECRET_KEY_NAMES =
  'access_token|refresh_token|id_token|token|auth_token|password|passwd|pass|passphrase|secret|client_secret|api_?key|apikey|x-api-key|x-goog-api-key|authorization|auth|cookie|set-cookie|session|sessionid|sid|salt|signature|sig';

/**
 * Removes credentials from free text without truncating it. Structural rules come first: every URL loses its
 * query string, fragment and user-info, whatever the parameter names are. Keyword and token-shape rules then catch
 * credentials outside URLs. Literal known secrets are removed when the caller supplies them.
 */
export function scrubSensitiveText(input: string, knownSecrets: readonly string[] = []): string {
  if (!input) return '';
  let out = input;
  for (const secret of knownSecrets) {
    const s = (secret || '').trim();
    if (s.length >= 6) out = out.split(s).join('[REDACTED]');
  }
  return out
    // Structural: URL user-info, query strings and fragments are never needed for connection troubleshooting.
    .replace(/\b((?:https?|wss?):\/\/)[^\s/@"'<>]+@/gi, '$1[REDACTED]@')
    .replace(/\b((?:https?|wss?):\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, '$1?[REDACTED-QUERY]')
    // Query fragments outside a full URL (for example "?u=x&t=y&s=z" in an error message): every value, any name.
    .replace(/([?&][A-Za-z0-9_.\-[\]]+=)[^&\s"'#<>]*/g, '$1[REDACTED]')
    // Authorization schemes and cookie headers wherever they appear.
    .replace(/\b(Bearer|Basic|Digest|Token)(\s+)[A-Za-z0-9._~+/=:-]{4,}/gi, '$1$2[REDACTED]')
    .replace(/\b((?:set-)?cookie)(["']?\s*[:=]\s*)[^\n\r]*/gi, '$1$2[REDACTED]')
    // key=value, key: value and "key":"value" forms for credential-like names.
    .replace(new RegExp(`(["']?)\\b(${SECRET_KEY_NAMES})\\1(\\s*[:=]\\s*)(["']?)[^"'&,;\\s}\\]]+`, 'gi'), '$1$2$1$3$4[REDACTED]')
    // Token shapes that are credentials regardless of context.
    .replace(/\bpld_[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, '[REDACTED]')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, (m) => (/^(?:ep|srv|svc|nav|ha|custom)_[a-z0-9_]+$/.test(m) ? m : '[REDACTED]'))
    // ntfy topic paths act as shared secrets.
    .replace(/(https?:\/\/[^/\s"']*ntfy[^/\s"']*\/)([^\s?#"']+)/gi, '$1[REDACTED-TOPIC]');
}

/** Bounded, single-line reason text for UI and event fields. */
export function redactSensitiveConnectionText(input: string, maxLen = MAX_DIAGNOSTIC_REASON_LEN): string {
  if (!input) return '';
  return scrubSensitiveText(input).slice(0, maxLen);
}

export function redactEndpointForDiagnostics(url: string, serviceKind?: ConnectionServiceKind): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return 'Same-Origin';
  try {
    const parsed = new URL(normalizeEndpointUrl(trimmed));
    const origin = `${parsed.protocol}//${parsed.host}`;
    if (serviceKind === 'notifications_ntfy' || /ntfy/i.test(parsed.hostname)) {
      return parsed.pathname && parsed.pathname !== '/' ? `${origin}/[REDACTED-TOPIC]` : origin;
    }
    const safePath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    return `${origin}${safePath}`;
  } catch {
    return redactSensitiveConnectionText(trimmed);
  }
}

// ------------------------------------------------------------------ Canonical service IDs & profile derivation

export function makeServiceId(kind: ConnectionServiceKind, logicalId?: string): string {
  if (kind === 'navidrome') return `navidrome:${logicalId || 'default'}`;
  if (kind === 'custom') return `custom:${logicalId || 'default'}`;
  return kind;
}

function makeEndpointId(serviceId: string, url: string, fallbackIdx = 0): string {
  const clean = (url || 'same_origin')
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
  return `ep_${serviceId.replace(/[^a-z0-9]+/gi, '_')}_${clean || `idx${fallbackIdx}`}`;
}

function dedupeEndpoints(list: ConnectionEndpoint[]): ConnectionEndpoint[] {
  const seenUrls = new Set<string>();
  const seenIds = new Set<string>();
  const out: ConnectionEndpoint[] = [];
  for (let i = 0; i < list.length; i++) {
    const ep = list[i];
    const normUrl = ep.url ? normalizeEndpointUrl(ep.url) : '';
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);
    let id = ep.id || makeEndpointId('svc', normUrl, i);
    while (seenIds.has(id)) id = `${id}_${i}`;
    seenIds.add(id);
    out.push({
      ...ep,
      id,
      url: normUrl,
      type: ep.type || classifyEndpointType(normUrl),
      priority: typeof ep.priority === 'number' && Number.isFinite(ep.priority) ? ep.priority : i,
    });
  }
  return out;
}

function getGlobalConfig(settings: Partial<AppSettings>): ConnectionManagerConfig {
  const cfg = settings.connectionManagerConfig;
  return {
    schemaVersion: 1,
    defaultPriorityOrder:
      Array.isArray(cfg?.defaultPriorityOrder) && cfg!.defaultPriorityOrder.length
        ? [...cfg!.defaultPriorityOrder]
        : [...DEFAULT_ENDPOINT_PRIORITY_ORDER],
    defaultProbeTimeoutMs: cfg?.defaultProbeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs,
    defaultRequestTimeoutMs: cfg?.defaultRequestTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.requestTimeoutMs,
    defaultCooldownMs: cfg?.defaultCooldownMs ?? DEFAULT_CONNECTION_TIMEOUTS.cooldownMs,
    defaultFailbackCooldownMs: cfg?.defaultFailbackCooldownMs ?? DEFAULT_CONNECTION_TIMEOUTS.failbackCooldownMs,
    allowAutoFailback: cfg?.allowAutoFailback ?? true,
    services: cfg?.services ?? {},
  };
}

function mergeStoredEndpoints(
  legacyEndpoints: ConnectionEndpoint[],
  overrideEndpoints?: ConnectionEndpoint[]
): ConnectionEndpoint[] {
  if (!overrideEndpoints?.length) return dedupeEndpoints(legacyEndpoints);
  const byUrl = new Map<string, ConnectionEndpoint>();
  for (const ep of overrideEndpoints) {
    const norm = ep.url ? normalizeEndpointUrl(ep.url) : '';
    byUrl.set(norm, { ...ep, url: norm });
  }
  const merged: ConnectionEndpoint[] = [...overrideEndpoints.map((ep) => ({ ...ep, url: ep.url ? normalizeEndpointUrl(ep.url) : '' }))];
  for (const legacy of legacyEndpoints) {
    const norm = legacy.url ? normalizeEndpointUrl(legacy.url) : '';
    if (!byUrl.has(norm)) {
      merged.push({ ...legacy, url: norm, priority: merged.length });
    }
  }
  return dedupeEndpoints(merged);
}

function isWebPwaRuntime(): boolean {
  if (typeof window === 'undefined') return true;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return false;
  if ('dayplanaDesktop' in window) return false;
  return true;
}

function buildPlanadaySyncProfile(settings: Partial<AppSettings>, globalCfg: ConnectionManagerConfig): ConnectionServiceProfile {
  const serviceId = 'planaday_sync';
  const override = globalCfg.services[serviceId];
  const legacy: ConnectionEndpoint[] = [];
  const primary = normalizeEndpointUrl(settings.syncServerUrl || '', { allowSameOriginEmpty: true, stripApiSuffix: true });
  if (primary) {
    const type = classifyEndpointType(primary);
    legacy.push({
      id: makeEndpointId(serviceId, primary, 0),
      name: `Primary (${endpointTypeLabel(type)})`,
      url: primary,
      type,
      enabled: true,
      priority: 0,
      trustStatus: settings.signedInServerId ? 'verified' : 'user_approved',
    });
  } else if (isWebPwaRuntime()) {
    legacy.push({
      id: makeEndpointId(serviceId, '', 0),
      name: 'Same-Origin Docker',
      url: '',
      type: 'lan_host',
      enabled: true,
      priority: 0,
      trustStatus: 'verified',
    });
  }
  const fb = normalizeEndpointUrl(settings.syncFallbackUrl || '', { stripApiSuffix: true });
  if (fb) {
    const type = classifyEndpointType(fb);
    legacy.push({
      id: makeEndpointId(serviceId, fb, 1),
      name: `Fallback (${endpointTypeLabel(type)})`,
      url: fb,
      type,
      enabled: true,
      priority: legacy.length,
      trustStatus: 'user_approved',
    });
  }
  for (const [idx, extra] of (settings.syncFallbackEndpoints ?? []).entries()) {
    const url = normalizeEndpointUrl(extra.url || '', { stripApiSuffix: true });
    if (!url) continue;
    const type = extra.type ?? classifyEndpointType(url);
    legacy.push({
      id: extra.id || makeEndpointId(serviceId, url, idx + 2),
      name: extra.name || `Fallback ${idx + 2} (${endpointTypeLabel(type)})`,
      url,
      type,
      enabled: extra.enabled !== false,
      priority: legacy.length,
      trustStatus: extra.trustStatus ?? 'user_approved',
    });
  }

  // Always reconcile override metadata (names/types/quarantine) with live legacy URLs so direct edits stay aligned.
  const endpoints = override?.endpoints?.length
    ? mergeStoredEndpoints(legacy, override.endpoints.filter((ep) => {
        // Keep endpoints still configured in syncServerUrl/syncFallbackUrl/syncFallbackEndpoints or explicitly disabled in override
        if (!ep.enabled) return true;
        return legacy.some((l) => l.url === (ep.url ? normalizeEndpointUrl(ep.url, { stripApiSuffix: true }) : ''));
      }))
    : dedupeEndpoints(legacy);

  const logicalServerId = settings.signedInServerId || settings.lastSyncServerId || 'planaday-sync-default';
  return {
    serviceId,
    serviceKind: 'planaday_sync',
    logicalServerId,
    name: override?.name || 'Planaday Sync Server',
    endpoints,
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...globalCfg.defaultPriorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? null,
    timeoutMs: override?.timeoutMs ?? globalCfg.defaultRequestTimeoutMs,
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
    expectedIdentity: settings.signedInServerId ?? settings.lastSyncServerId ?? override?.expectedIdentity,
    boundAccountKey: settings.signedInUserId && settings.signedInServerId ? `${settings.signedInServerId}:${settings.signedInUserId}` : undefined,
  };
}

function buildPlanadayStorageProfile(
  syncProfile: ConnectionServiceProfile,
  globalCfg: ConnectionManagerConfig
): ConnectionServiceProfile {
  const serviceId = 'planaday_storage';
  const override = globalCfg.services[serviceId];
  // Backup and storage requests always travel through the verified Planaday Sync endpoints. Earlier 5.0.18
  // builds let this card store its own endpoint list, which no request ever used; it is ignored here.
  const endpoints = syncProfile.endpoints.map((ep) => ({ ...ep }));
  return {
    serviceId,
    serviceKind: 'planaday_storage',
    logicalServerId: syncProfile.logicalServerId,
    name: override?.name || 'Planaday Backup & Storage',
    routing: 'mirrors_sync',
    endpoints,
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...syncProfile.priorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? syncProfile.preferredEndpointId ?? null,
    timeoutMs: override?.timeoutMs ?? globalCfg.defaultRequestTimeoutMs,
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
    expectedIdentity: syncProfile.expectedIdentity,
    boundAccountKey: syncProfile.boundAccountKey,
  };
}

export function buildNavidromeServiceProfile(
  server: NavidromeServerConfig,
  settings: Partial<AppSettings> = {}
): ConnectionServiceProfile {
  const globalCfg = getGlobalConfig(settings);
  const serviceId = makeServiceId('navidrome', server.id);
  const override = globalCfg.services[serviceId];
  const legacy: ConnectionEndpoint[] = [];
  if (server.localUrl?.trim()) {
    const url = normalizeEndpointUrl(server.localUrl);
    const type = classifyEndpointType(url);
    legacy.push({
      id: makeEndpointId(serviceId, url, 0),
      name: `Local (${endpointTypeLabel(type)})`,
      url,
      type,
      enabled: true,
      priority: 0,
      trustStatus: 'user_approved',
    });
  }
  if (server.remoteUrl?.trim()) {
    const url = normalizeEndpointUrl(server.remoteUrl);
    const type = classifyEndpointType(url);
    legacy.push({
      id: makeEndpointId(serviceId, url, 1),
      name: `Remote (${endpointTypeLabel(type)})`,
      url,
      type,
      enabled: true,
      priority: legacy.length,
      trustStatus: 'user_approved',
    });
  }
  const baseEndpoints = server.endpoints?.length
    ? mergeStoredEndpoints(legacy, server.endpoints)
    : override?.endpoints?.length
      ? mergeStoredEndpoints(legacy, override.endpoints)
      : dedupeEndpoints(legacy);

  return {
    serviceId,
    serviceKind: 'navidrome',
    logicalServerId: server.logicalLibraryId || server.id,
    name: server.name ? `Navidrome — ${server.name}` : 'Navidrome Music Server',
    endpoints: baseEndpoints,
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...globalCfg.defaultPriorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? null,
    timeoutMs: server.timeoutMs ?? override?.timeoutMs ?? globalCfg.defaultRequestTimeoutMs,
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
    useServerProxy: server.useServerProxy,
    profileScope: server.profileId || 'all',
    expectedIdentity: server.expectedServerType || override?.expectedIdentity,
  };
}

export function buildHomeAssistantServiceProfile(
  cfg: HomeAssistantConfig | undefined,
  settings: Partial<AppSettings> = {}
): ConnectionServiceProfile {
  const globalCfg = getGlobalConfig(settings);
  const serviceId = 'home_assistant';
  const override = globalCfg.services[serviceId];
  const legacy: ConnectionEndpoint[] = [];
  if (cfg?.localUrl?.trim()) {
    const url = normalizeEndpointUrl(cfg.localUrl);
    const type = classifyEndpointType(url);
    legacy.push({
      id: makeEndpointId(serviceId, url, 0),
      name: `Local (${endpointTypeLabel(type)})`,
      url,
      type,
      enabled: true,
      priority: 0,
      trustStatus: 'user_approved',
    });
  }
  if (cfg?.remoteUrl?.trim()) {
    const url = normalizeEndpointUrl(cfg.remoteUrl);
    const type = classifyEndpointType(url);
    legacy.push({
      id: makeEndpointId(serviceId, url, 1),
      name: `Remote (${endpointTypeLabel(type)})`,
      url,
      type,
      enabled: true,
      priority: legacy.length,
      trustStatus: 'user_approved',
    });
  }
  const endpoints = cfg?.endpoints
    ? mergeStoredEndpoints(legacy, cfg.endpoints)
    : override?.endpoints?.length
      ? mergeStoredEndpoints(legacy, override.endpoints)
      : dedupeEndpoints(legacy);

  return {
    serviceId,
    serviceKind: 'home_assistant',
    logicalServerId: cfg?.expectedLocationName || 'home-assistant-default',
    name: override?.name || 'Home Assistant Smart Home',
    endpoints,
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...globalCfg.defaultPriorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? null,
    timeoutMs: cfg?.timeoutMs ?? override?.timeoutMs ?? globalCfg.defaultRequestTimeoutMs,
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
    useServerProxy: cfg?.useServerProxy,
    expectedIdentity: cfg?.expectedLocationName || override?.expectedIdentity,
  };
}

export function buildAiServiceProfile(
  cfg: AiConfig | undefined,
  settings: Partial<AppSettings> = {}
): ConnectionServiceProfile {
  const globalCfg = getGlobalConfig(settings);
  const kind: ConnectionServiceKind = cfg?.provider === 'ollama' || !cfg?.provider ? 'ollama' : 'local_ai';
  const serviceId = kind;
  const override = globalCfg.services[serviceId] ?? globalCfg.services.ollama ?? globalCfg.services.local_ai;
  const legacy: ConnectionEndpoint[] = [];
  const rawPrimary = (cfg?.endpoint || settings.aiEndpoint || '').trim();
  if (rawPrimary) {
    const url = normalizeEndpointUrl(rawPrimary);
    const type = classifyEndpointType(url);
    legacy.push({
      id: makeEndpointId(serviceId, url, 0),
      name: `Primary (${endpointTypeLabel(type)})`,
      url,
      type,
      enabled: true,
      priority: 0,
      trustStatus: 'user_approved',
    });
  }
  const endpoints = cfg?.endpoints?.length
    ? mergeStoredEndpoints(legacy, cfg.endpoints)
    : override?.endpoints?.length
      ? mergeStoredEndpoints(legacy, override.endpoints)
      : dedupeEndpoints(legacy);

  return {
    serviceId,
    serviceKind: kind,
    logicalServerId: `ai-${cfg?.provider || 'ollama'}`,
    name: override?.name || (kind === 'ollama' ? 'Ollama Local AI' : `AI Provider (${cfg?.provider || 'local'})`),
    endpoints,
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...globalCfg.defaultPriorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? null,
    timeoutMs: cfg?.timeoutMs ?? override?.timeoutMs ?? Math.max(globalCfg.defaultRequestTimeoutMs, 15_000),
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
  };
}

export function buildGpuServiceProfile(
  kind: 'gpu_ocr' | 'image_processing',
  gpuCfg: GpuConfig | undefined,
  syncProfile: ConnectionServiceProfile,
  settings: Partial<AppSettings> = {}
): ConnectionServiceProfile {
  const globalCfg = getGlobalConfig(settings);
  const serviceId = kind;
  const override = globalCfg.services[serviceId];
  const explicitEndpoints = kind === 'gpu_ocr' ? gpuCfg?.endpoints : gpuCfg?.imageEndpoints;
  const endpoints = explicitEndpoints?.length
    ? dedupeEndpoints(explicitEndpoints)
    : override?.endpoints?.length
      ? dedupeEndpoints(override.endpoints)
      : syncProfile.endpoints.map((ep) => ({ ...ep }));

  return {
    serviceId,
    serviceKind: kind,
    logicalServerId: explicitEndpoints?.length ? `${kind}-direct` : syncProfile.logicalServerId,
    name: override?.name || (kind === 'gpu_ocr' ? 'GPU OCR Worker' : 'Image Processing Service'),
    endpoints,
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...globalCfg.defaultPriorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? null,
    timeoutMs: gpuCfg?.timeoutMs ?? override?.timeoutMs ?? 20_000,
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
    useServerProxy: gpuCfg?.useSyncServerProxy ?? !explicitEndpoints?.length,
    expectedIdentity: !explicitEndpoints?.length ? syncProfile.expectedIdentity : override?.expectedIdentity,
    // Only GPU OCR sends traffic today. No Planaday feature calls a separate image-processing service yet.
    routing: kind === 'image_processing' ? 'not_used' : explicitEndpoints?.length ? 'direct' : 'mirrors_sync',
  };
}

function buildNotificationsProfile(
  syncProfile: ConnectionServiceProfile,
  settings: Partial<AppSettings>,
  globalCfg: ConnectionManagerConfig
): ConnectionServiceProfile {
  const serviceId = 'notifications_ntfy';
  const override = globalCfg.services[serviceId];
  // Push configuration is delivered through the verified Planaday Sync endpoints (see nativeAlarms.ts).
  const endpoints = syncProfile.endpoints.map((ep) => ({ ...ep }));
  return {
    serviceId,
    serviceKind: 'notifications_ntfy',
    logicalServerId: syncProfile.logicalServerId,
    name: override?.name || 'Notifications & ntfy Relay',
    routing: 'mirrors_sync',
    endpoints,
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...syncProfile.priorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? syncProfile.preferredEndpointId ?? null,
    timeoutMs: override?.timeoutMs ?? globalCfg.defaultRequestTimeoutMs,
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
    expectedIdentity: syncProfile.expectedIdentity,
    boundAccountKey: settings.signedInUserId && settings.signedInServerId ? `${settings.signedInServerId}:${settings.signedInUserId}` : undefined,
  };
}

function buildMetadataProfile(globalCfg: ConnectionManagerConfig): ConnectionServiceProfile {
  const serviceId = 'metadata_fingerprinting';
  const override = globalCfg.services[serviceId];
  return {
    serviceId,
    serviceKind: 'metadata_fingerprinting',
    logicalServerId: 'metadata-fingerprinting-default',
    name: override?.name || 'Metadata & Fingerprinting',
    // Reserved for the Music Metadata Studio (Prompt 14). No current feature sends traffic here.
    routing: 'not_used',
    endpoints: dedupeEndpoints(override?.endpoints ?? []),
    priorityOrder: override?.priorityOrder?.length ? [...override.priorityOrder] : [...globalCfg.defaultPriorityOrder],
    preferredEndpointId: override?.preferredEndpointId ?? null,
    timeoutMs: override?.timeoutMs ?? globalCfg.defaultRequestTimeoutMs,
    probeTimeoutMs: override?.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
    retryBackoffBaseMs: override?.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
    cooldownMs: override?.cooldownMs ?? globalCfg.defaultCooldownMs,
    failbackCooldownMs: override?.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
    allowAutoFailback: override?.allowAutoFailback ?? globalCfg.allowAutoFailback,
  };
}

export function buildServiceProfilesFromSettings(settings: Partial<AppSettings>): ConnectionServiceProfile[] {
  const globalCfg = getGlobalConfig(settings);
  const profiles: ConnectionServiceProfile[] = [];
  const syncProfile = buildPlanadaySyncProfile(settings, globalCfg);
  profiles.push(syncProfile);
  profiles.push(buildPlanadayStorageProfile(syncProfile, globalCfg));

  for (const srv of settings.musicConfig?.servers ?? []) {
    profiles.push(buildNavidromeServiceProfile(srv, settings));
  }

  profiles.push(buildHomeAssistantServiceProfile(settings.homeAssistantConfig, settings));
  profiles.push(buildAiServiceProfile(settings.aiConfig, settings));
  profiles.push(buildGpuServiceProfile('gpu_ocr', settings.gpuConfig, syncProfile, settings));
  profiles.push(buildGpuServiceProfile('image_processing', settings.gpuConfig, syncProfile, settings));
  profiles.push(buildNotificationsProfile(syncProfile, settings, globalCfg));
  profiles.push(buildMetadataProfile(globalCfg));

  // Include any user-defined custom services
  for (const [serviceId, partial] of Object.entries(globalCfg.services)) {
    if (!serviceId.startsWith('custom:') && partial.serviceKind !== 'custom') continue;
    if (profiles.some((p) => p.serviceId === serviceId)) continue;
    profiles.push({
      serviceId,
      serviceKind: 'custom',
      logicalServerId: partial.logicalServerId || serviceId,
      name: partial.name || 'Custom Service',
      // Custom services are monitored and tested only. No Planaday feature routes traffic through them.
      routing: 'not_used',
      endpoints: dedupeEndpoints(partial.endpoints ?? []),
      priorityOrder: partial.priorityOrder?.length ? [...partial.priorityOrder] : [...globalCfg.defaultPriorityOrder],
      preferredEndpointId: partial.preferredEndpointId ?? null,
      timeoutMs: partial.timeoutMs ?? globalCfg.defaultRequestTimeoutMs,
      probeTimeoutMs: partial.probeTimeoutMs ?? globalCfg.defaultProbeTimeoutMs,
      retryBackoffBaseMs: partial.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs,
      cooldownMs: partial.cooldownMs ?? globalCfg.defaultCooldownMs,
      failbackCooldownMs: partial.failbackCooldownMs ?? globalCfg.defaultFailbackCooldownMs,
      allowAutoFailback: partial.allowAutoFailback ?? globalCfg.allowAutoFailback,
      expectedIdentity: partial.expectedIdentity,
    });
  }

  return profiles;
}

export function getServiceProfile(
  settings: Partial<AppSettings>,
  serviceId: string
): ConnectionServiceProfile | null {
  return buildServiceProfilesFromSettings(settings).find((p) => p.serviceId === serviceId) ?? null;
}

// ------------------------------------------------------------------ Endpoint sorting & pure CRUD helpers

export function sortServiceEndpoints(
  profile: ConnectionServiceProfile,
  opts: { includeDisabled?: boolean; includeQuarantined?: boolean } = {}
): ConnectionEndpoint[] {
  const order = profile.priorityOrder?.length ? profile.priorityOrder : DEFAULT_ENDPOINT_PRIORITY_ORDER;
  const typeRank = (t: EndpointNetworkType) => {
    const idx = order.indexOf(t);
    return idx >= 0 ? idx : order.length;
  };
  return [...(profile.endpoints ?? [])]
    .filter((ep) => (opts.includeDisabled ? true : ep.enabled !== false))
    .filter((ep) => (opts.includeQuarantined ? true : ep.trustStatus !== 'quarantined'))
    .sort((a, b) => {
      if (profile.preferredEndpointId) {
        if (a.id === profile.preferredEndpointId && b.id !== profile.preferredEndpointId) return -1;
        if (b.id === profile.preferredEndpointId && a.id !== profile.preferredEndpointId) return 1;
      }
      const pDiff = (a.priority ?? 0) - (b.priority ?? 0);
      if (pDiff !== 0) return pDiff;
      return typeRank(a.type) - typeRank(b.type);
    });
}

export function applyPriorityOrderToProfile(
  profile: ConnectionServiceProfile,
  priorityOrder: EndpointNetworkType[]
): ConnectionServiceProfile {
  const rank = (t: EndpointNetworkType) => {
    const idx = priorityOrder.indexOf(t);
    return idx >= 0 ? idx : priorityOrder.length;
  };
  const sorted = [...profile.endpoints]
    .sort((a, b) => rank(a.type) - rank(b.type) || a.priority - b.priority)
    .map((ep, idx) => ({ ...ep, priority: idx }));
  return {
    ...profile,
    priorityOrder: [...priorityOrder],
    endpoints: sorted,
  };
}

export function addServiceEndpoint(
  profile: ConnectionServiceProfile,
  input: { name?: string; url: string; type?: EndpointNetworkType; enabled?: boolean; trustStatus?: EndpointTrustStatus }
): ConnectionServiceProfile {
  const validated = validateEndpointUrl(input.url, {
    allowSameOriginEmpty: profile.serviceKind === 'planaday_sync',
    stripApiSuffix: profile.serviceKind === 'planaday_sync' || profile.serviceKind === 'planaday_storage',
  });
  const type = input.type || classifyEndpointType(validated);
  const now = new Date().toISOString();
  const existingIdx = profile.endpoints.findIndex((ep) => ep.url === validated);
  if (existingIdx >= 0) {
    const copy = [...profile.endpoints];
    copy[existingIdx] = {
      ...copy[existingIdx],
      name: input.name?.trim() || copy[existingIdx].name,
      type,
      enabled: input.enabled ?? copy[existingIdx].enabled,
      trustStatus: input.trustStatus ?? copy[existingIdx].trustStatus,
      updatedAt: now,
    };
    return { ...profile, endpoints: copy };
  }
  const ep: ConnectionEndpoint = {
    id: makeEndpointId(profile.serviceId, validated, profile.endpoints.length),
    name: input.name?.trim() || `${endpointTypeLabel(type)} Endpoint`,
    url: validated,
    type,
    enabled: input.enabled ?? true,
    priority: profile.endpoints.length,
    trustStatus: input.trustStatus ?? 'user_approved',
    addedAt: now,
    updatedAt: now,
  };
  const next = applyPriorityOrderToProfile(
    { ...profile, endpoints: [...profile.endpoints, ep] },
    profile.priorityOrder
  );
  return next;
}

export function updateServiceEndpoint(
  profile: ConnectionServiceProfile,
  endpointId: string,
  patch: Partial<Pick<ConnectionEndpoint, 'name' | 'url' | 'type' | 'enabled' | 'trustStatus' | 'quarantineReason' | 'lastVerifiedIdentity' | 'lastVerifiedAt'>>
): ConnectionServiceProfile {
  const now = new Date().toISOString();
  const endpoints = profile.endpoints.map((ep) => {
    if (ep.id !== endpointId) return ep;
    let nextUrl = ep.url;
    if (patch.url !== undefined) {
      nextUrl = validateEndpointUrl(patch.url, {
        allowSameOriginEmpty: profile.serviceKind === 'planaday_sync',
        stripApiSuffix: profile.serviceKind === 'planaday_sync' || profile.serviceKind === 'planaday_storage',
      });
    }
    const nextType = patch.type ?? (patch.url !== undefined ? classifyEndpointType(nextUrl) : ep.type);
    return {
      ...ep,
      ...patch,
      url: nextUrl,
      type: nextType,
      name: patch.name !== undefined ? patch.name.trim() || ep.name : ep.name,
      updatedAt: now,
    };
  });
  return { ...profile, endpoints: dedupeEndpoints(endpoints) };
}

export function removeServiceEndpoint(
  profile: ConnectionServiceProfile,
  endpointId: string
): ConnectionServiceProfile {
  const endpoints = profile.endpoints
    .filter((ep) => ep.id !== endpointId)
    .map((ep, idx) => ({ ...ep, priority: idx }));
  return {
    ...profile,
    endpoints,
    preferredEndpointId: profile.preferredEndpointId === endpointId ? null : profile.preferredEndpointId,
  };
}

export function moveServiceEndpoint(
  profile: ConnectionServiceProfile,
  endpointId: string,
  direction: -1 | 1
): ConnectionServiceProfile {
  const ordered = [...profile.endpoints].sort((a, b) => a.priority - b.priority);
  const idx = ordered.findIndex((ep) => ep.id === endpointId);
  const target = idx + direction;
  if (idx < 0 || target < 0 || target >= ordered.length) return profile;
  [ordered[idx], ordered[target]] = [ordered[target], ordered[idx]];
  return {
    ...profile,
    endpoints: ordered.map((ep, i) => ({ ...ep, priority: i })),
  };
}

export function promoteServiceEndpoint(
  profile: ConnectionServiceProfile,
  endpointId: string
): ConnectionServiceProfile {
  const target = profile.endpoints.find((ep) => ep.id === endpointId);
  if (!target) return profile;
  const rest = profile.endpoints
    .filter((ep) => ep.id !== endpointId)
    .sort((a, b) => a.priority - b.priority);
  const reordered = [{ ...target, enabled: true }, ...rest].map((ep, i) => ({ ...ep, priority: i }));
  return {
    ...profile,
    preferredEndpointId: endpointId,
    endpoints: reordered,
  };
}

/**
 * Produces an isolated AppSettings patch updating ONLY the specified service profile
 * and its matching legacy fields — never overwriting unrelated integrations or endpoints.
 */
export function buildSettingsPatchForServiceProfile(
  settings: AppSettings,
  profile: ConnectionServiceProfile
): Partial<AppSettings> {
  const globalCfg = getGlobalConfig(settings);
  const orderedAll = [...profile.endpoints].sort((a, b) => a.priority - b.priority);
  const orderedEnabled = sortServiceEndpoints(profile);
  const nextServices: Record<string, Partial<ConnectionServiceProfile>> = {
    ...(globalCfg.services ?? {}),
    [profile.serviceId]: {
      serviceId: profile.serviceId,
      serviceKind: profile.serviceKind,
      logicalServerId: profile.logicalServerId,
      name: profile.name,
      endpoints: orderedAll,
      priorityOrder: [...profile.priorityOrder],
      preferredEndpointId: profile.preferredEndpointId ?? null,
      timeoutMs: profile.timeoutMs,
      probeTimeoutMs: profile.probeTimeoutMs,
      retryBackoffBaseMs: profile.retryBackoffBaseMs,
      cooldownMs: profile.cooldownMs,
      failbackCooldownMs: profile.failbackCooldownMs,
      allowAutoFailback: profile.allowAutoFailback,
      useServerProxy: profile.useServerProxy,
      profileScope: profile.profileScope,
      expectedIdentity: profile.expectedIdentity,
    },
  };

  const patch: Partial<AppSettings> = {
    connectionManagerConfig: {
      ...globalCfg,
      services: nextServices,
    },
  };

  if (profile.serviceKind === 'planaday_sync') {
    const primaryEp = orderedEnabled[0] ?? orderedAll[0];
    const fallbackEp = orderedEnabled[1] ?? orderedAll.filter((e) => e.id !== primaryEp?.id)[0];
    const extras: SyncFallbackEndpoint[] = orderedAll
      .filter((e) => e.id !== primaryEp?.id && e.id !== fallbackEp?.id && Boolean(e.url))
      .map((e) => ({
        id: e.id,
        name: e.name,
        url: e.url,
        type: e.type,
        enabled: e.enabled !== false && e.trustStatus !== 'quarantined',
        trustStatus: e.trustStatus,
      }));
    if (primaryEp && primaryEp.url !== settings.syncServerUrl) {
      patch.syncServerUrl = primaryEp.url;
    } else if (!primaryEp && settings.syncServerUrl) {
      patch.syncServerUrl = '';
    }
    patch.syncFallbackUrl = fallbackEp?.url ?? '';
    patch.syncFallbackEndpoints = extras;
  } else if (profile.serviceKind === 'navidrome' && settings.musicConfig) {
    const serverId = profile.serviceId.startsWith('navidrome:') ? profile.serviceId.slice('navidrome:'.length) : profile.logicalServerId;
    const servers = (settings.musicConfig.servers ?? []).map((srv) => {
      if (srv.id !== serverId) return srv;
      const localEp = orderedAll.find((e) => e.type === 'lan_ip' || e.type === 'lan_host') ?? orderedAll[0];
      const remoteEp = orderedAll.find((e) => e.id !== localEp?.id) ?? orderedAll[1];
      return {
        ...srv,
        localUrl: localEp?.url ?? '',
        remoteUrl: remoteEp?.url ?? '',
        endpoints: orderedAll,
        timeoutMs: profile.timeoutMs ?? srv.timeoutMs,
      };
    });
    patch.musicConfig = { ...settings.musicConfig, servers };
  } else if (profile.serviceKind === 'home_assistant' && settings.homeAssistantConfig) {
    const localEp = orderedAll.find((e) => e.type === 'lan_ip' || e.type === 'lan_host') ?? orderedAll[0];
    const remoteEp = orderedAll.find((e) => e.id !== localEp?.id) ?? orderedAll[1];
    patch.homeAssistantConfig = {
      ...settings.homeAssistantConfig,
      localUrl: localEp?.url ?? '',
      remoteUrl: remoteEp?.url ?? '',
      endpoints: orderedAll,
      timeoutMs: profile.timeoutMs ?? settings.homeAssistantConfig.timeoutMs,
      expectedLocationName: profile.expectedIdentity ?? settings.homeAssistantConfig.expectedLocationName,
    };
  } else if ((profile.serviceKind === 'ollama' || profile.serviceKind === 'local_ai') && settings.aiConfig) {
    const primaryEp = orderedEnabled[0] ?? orderedAll[0];
    patch.aiConfig = {
      ...settings.aiConfig,
      endpoint: primaryEp?.url ?? settings.aiConfig.endpoint,
      endpoints: orderedAll,
      timeoutMs: profile.timeoutMs ?? settings.aiConfig.timeoutMs,
    };
    if (primaryEp?.url) patch.aiEndpoint = primaryEp.url;
  } else if ((profile.serviceKind === 'gpu_ocr' || profile.serviceKind === 'image_processing') && settings.gpuConfig) {
    patch.gpuConfig = {
      ...settings.gpuConfig,
      ...(profile.serviceKind === 'gpu_ocr' ? { endpoints: orderedAll } : { imageEndpoints: orderedAll }),
      timeoutMs: profile.timeoutMs ?? settings.gpuConfig.timeoutMs,
      useSyncServerProxy: profile.useServerProxy,
    };
  }

  return patch;
}

// ------------------------------------------------------------------ Runtime Connection Manager Engine

interface InternalEndpointState {
  endpointId: string;
  url: string;
  name: string;
  type: EndpointNetworkType;
  enabled: boolean;
  trustStatus: EndpointTrustStatus;
  status: EndpointRuntimeDiagnostics['status'];
  latencyMs?: number;
  failureCount: number;
  cooldownUntilMs?: number;
  backoffMs?: number;
  lastCheckedAt?: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastAuthSuccessAt?: string;
  failureReason?: string;
  identityStatus: EndpointRuntimeDiagnostics['identityStatus'];
  verifiedIdentity?: string;
  quarantined: boolean;
  quarantineReason?: string;
}

interface InternalServiceState {
  serviceId: string;
  serviceKind: ConnectionServiceKind;
  logicalServerId: string;
  name: string;
  indicator: ConnectionStatusIndicator;
  activeEndpointId: string | null;
  activeUrl: string | null;
  activeType: EndpointNetworkType | null;
  lastCheckedAt?: string;
  lastSuccessAt?: string;
  lastAuthSuccessAt?: string;
  lastFailoverAt?: string;
  lastFailoverAtMs: number;
  lastError?: string;
  lastFetchIdentity?: unknown;
  networkChangedSinceCheck: boolean;
  /** Consecutive failed attempts to return to a higher-priority endpoint; widens the failback interval. */
  failbackFailures: number;
  /** The route that was active before a failure cleared it, so the next success is recorded as a failover. */
  previousActiveUrl?: string | null;
  previousActiveType?: EndpointNetworkType | null;
  endpoints: Map<string, InternalEndpointState>;
  recentFailovers: ConnectionFailoverEvent[];
}

const FAILOVER_EVENT_KINDS: ReadonlySet<ConnectionFailoverEvent['kind']> = new Set([
  'selected', 'failover', 'failback', 'quarantine', 'auth_required', 'offline', 'recovered',
]);
const MAX_FAILBACK_BACKOFF_STEPS = 4; // 45 s default window grows to at most 12 minutes while the preferred route stays down

function sanitizeHydratedEvent(serviceId: string, raw: unknown): ConnectionFailoverEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const ev = raw as Record<string, unknown>;
  const kind = ev.kind as ConnectionFailoverEvent['kind'];
  if (typeof kind !== 'string' || !FAILOVER_EVENT_KINDS.has(kind)) return null;
  const at = typeof ev.at === 'string' && !Number.isNaN(Date.parse(ev.at)) ? ev.at : null;
  if (!at) return null;
  const str = (v: unknown) => (typeof v === 'string' && v ? redactSensitiveConnectionText(v) : undefined);
  return {
    at,
    serviceId,
    kind,
    fromUrl: str(ev.fromUrl),
    toUrl: str(ev.toUrl),
    fromType: typeof ev.fromType === 'string' ? (ev.fromType as EndpointNetworkType) : undefined,
    toType: typeof ev.toType === 'string' ? (ev.toType as EndpointNetworkType) : undefined,
    reason: str(ev.reason) ?? '',
  };
}

export interface OrderedServiceRoute {
  /** Candidate URLs in the order to try. */
  ordered: string[];
  /** Higher-priority URLs being re-tried while a healthy fallback is cached. Use the short probe timeout for these. */
  failbackProbeUrls: Set<string>;
  /** The healthy cached route, when one exists for the current network. */
  cachedUrl: string | null;
}

type PersistedDiagnosticsPayload = {
  version: 1;
  updatedAt: string;
  services: Record<string, {
    serviceKind: ConnectionServiceKind;
    logicalServerId: string;
    name: string;
    indicator: ConnectionStatusIndicator;
    activeUrl: string | null;
    activeType: EndpointNetworkType | null;
    lastCheckedAt?: string;
    lastSuccessAt?: string;
    lastAuthSuccessAt?: string;
    lastFailoverAt?: string;
    lastError?: string;
    recentFailovers: ConnectionFailoverEvent[];
  }>;
};

type ConnectionListener = (serviceId?: string) => void;
type NetworkChangeListener = (reason: string) => void;

class UnifiedConnectionManager {
  private services = new Map<string, InternalServiceState>();
  private listeners = new Set<ConnectionListener>();
  private networkListeners = new Set<NetworkChangeListener>();
  private networkHooksInstalled = false;
  private networkCleanup: (() => void) | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private diagnosticsStore: ConnectionDiagnosticsStore | null = null;
  private lastPersistedSerialized: string | null = null;
  /** Increments on every network or foreground change. Identity checks are valid only within one epoch. */
  private networkEpoch = 0;
  private androidLocalNetworkStatus: AndroidLocalNetworkStatus = {
    required: false,
    granted: true,
    state: 'not_applicable',
  };

  public getAndroidLocalNetworkStatus(): AndroidLocalNetworkStatus {
    return { ...this.androidLocalNetworkStatus };
  }

  public isLocalNetworkBlockedByAndroid(): boolean {
    return this.androidLocalNetworkStatus.required && !this.androidLocalNetworkStatus.granted;
  }

  public setAndroidLocalNetworkStatus(next: AndroidLocalNetworkStatus): void {
    const prevBlocked = this.isLocalNetworkBlockedByAndroid();
    const prev = this.androidLocalNetworkStatus;
    const changed =
      prev.required !== next.required ||
      prev.granted !== next.granted ||
      prev.state !== next.state ||
      prev.androidApi !== next.androidApi ||
      prev.targetSdk !== next.targetSdk;
    this.androidLocalNetworkStatus = { ...next };
    const nowBlocked = this.isLocalNetworkBlockedByAndroid();

    if (prevBlocked && !nowBlocked) {
      // Permission granted after denial/upgrade: clear LAN cooldowns and re-enable immediate LAN failback.
      this.markNetworkChanged('local_network_granted');
      return;
    }

    if (!prevBlocked && nowBlocked) {
      // Permission revoked or newly enforced after targetSdk 37 upgrade: release active LAN routes so
      // requests immediately fall back to Tailscale / HTTPS or offline mode without waiting for LAN timeouts.
      const nowIso = new Date().toISOString();
      for (const st of this.services.values()) {
        if (st.activeUrl !== null && (st.activeType ? isLanEndpointType(st.activeType) : isLanEndpointUrl(st.activeUrl))) {
          st.previousActiveUrl = st.activeUrl;
          st.previousActiveType = st.activeType;
          st.activeEndpointId = null;
          st.activeUrl = null;
          st.activeType = null;
          st.indicator = 'offline';
          st.lastError = 'Android 17 Local Network permission is required for LAN endpoints.';
          this.pushEvent(
            st,
            {
              kind: 'offline',
              fromUrl: st.previousActiveUrl,
              fromType: st.previousActiveType ?? undefined,
              reason: 'Android 17 Local Network permission revoked or not granted',
            },
            nowIso
          );
        }
      }
      this.markNetworkChanged('local_network_blocked');
      return;
    }

    if (changed) this.emit();
  }

  public async refreshAndroidLocalNetworkStatus(): Promise<AndroidLocalNetworkStatus> {
    if (typeof window === 'undefined') return this.getAndroidLocalNetworkStatus();
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {
          PlanadayAlarmAudio?: {
            getDeviceDiagnostics?: () => Promise<{
              androidApi?: number;
              targetSdk?: number;
              localNetwork?: boolean;
              localNetworkPermissionRequired?: boolean;
              permissionStates?: { localNetwork?: string };
            }>;
          };
        };
      };
    }).Capacitor;
    const getDiag = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayAlarmAudio?.getDeviceDiagnostics : undefined;
    if (!getDiag) return this.getAndroidLocalNetworkStatus();
    try {
      const diag = await getDiag();
      const androidApi = typeof diag?.androidApi === 'number' ? diag.androidApi : undefined;
      const targetSdk = typeof diag?.targetSdk === 'number' ? diag.targetSdk : undefined;
      const required = Boolean(
        diag?.localNetworkPermissionRequired ??
        (typeof androidApi === 'number' && typeof targetSdk === 'number' && androidApi >= 37 && targetSdk >= 37)
      );
      const rawState = diag?.permissionStates?.localNetwork;
      const state: AndroidLocalNetworkPermissionState = !required
        ? 'not_applicable'
        : rawState === 'granted' || rawState === 'prompt' || rawState === 'denied' || rawState === 'permanently_denied' || rawState === 'not_applicable'
          ? rawState
          : diag?.localNetwork
            ? 'granted'
            : 'unknown';
      const status: AndroidLocalNetworkStatus = {
        required,
        granted: !required || Boolean(diag?.localNetwork) || state === 'granted',
        state,
        androidApi,
        targetSdk,
      };
      this.setAndroidLocalNetworkStatus(status);
      return status;
    } catch {
      return this.getAndroidLocalNetworkStatus();
    }
  }

  public registerDiagnosticsStore(store: ConnectionDiagnosticsStore | null): void {
    this.diagnosticsStore = store;
    if (store) {
      void this.hydrateDiagnostics();
    }
  }

  public getLastPersistedDiagnostics(): string | null {
    return this.lastPersistedSerialized;
  }

  public getNetworkEpoch(): number {
    return this.networkEpoch;
  }

  private async hydrateDiagnostics(): Promise<void> {
    try {
      const raw = await this.diagnosticsStore?.load();
      if (!raw) return;
      const parsed = JSON.parse(raw) as PersistedDiagnosticsPayload;
      if (parsed?.version !== 1 || !parsed.services || typeof parsed.services !== 'object') return;
      this.lastPersistedSerialized = raw;
      for (const [serviceId, rawSnap] of Object.entries(parsed.services)) {
        if (this.services.has(serviceId) || !rawSnap || typeof rawSnap !== 'object') continue;
        const snap = rawSnap as Partial<PersistedDiagnosticsPayload['services'][string]>;
        const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined);
        const lastFailoverAt = iso(snap.lastFailoverAt);
        this.services.set(serviceId, {
          serviceId,
          serviceKind: typeof snap.serviceKind === 'string' ? snap.serviceKind : 'custom',
          logicalServerId: typeof snap.logicalServerId === 'string' ? snap.logicalServerId : serviceId,
          name: typeof snap.name === 'string' ? snap.name : serviceId,
          // History only. A status from an earlier session is never shown as the current state.
          indicator: 'not_checked',
          activeEndpointId: null,
          activeUrl: null,
          activeType: null,
          lastCheckedAt: iso(snap.lastCheckedAt),
          lastSuccessAt: iso(snap.lastSuccessAt),
          lastAuthSuccessAt: iso(snap.lastAuthSuccessAt),
          lastFailoverAt,
          lastFailoverAtMs: lastFailoverAt ? Date.parse(lastFailoverAt) || 0 : 0,
          lastError: typeof snap.lastError === 'string' ? redactSensitiveConnectionText(snap.lastError) : undefined,
          networkChangedSinceCheck: true,
          failbackFailures: 0,
          endpoints: new Map(),
          recentFailovers: Array.isArray(snap.recentFailovers)
            ? snap.recentFailovers
                .map((ev) => sanitizeHydratedEvent(serviceId, ev))
                .filter((ev): ev is ConnectionFailoverEvent => ev !== null)
                .slice(-MAX_FAILOVER_EVENTS_PER_SERVICE)
            : [],
        });
      }
    } catch {
      // Ignore corrupt or unavailable diagnostics store
    }
  }

  /** Clears runtime state and the persisted history for this installation's active account. */
  public async clearDiagnostics(): Promise<void> {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.services.clear();
    this.lastPersistedSerialized = null;
    try {
      await this.diagnosticsStore?.clear?.();
    } catch {
      // Best effort
    }
    this.emit();
  }

  private schedulePersistDiagnostics(): void {
    if (!this.diagnosticsStore) return;
    if (this.persistTimer !== null) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistDiagnosticsNow();
    }, 250);
  }

  public async persistDiagnosticsNow(): Promise<string> {
    const payload: PersistedDiagnosticsPayload = {
      version: 1,
      updatedAt: new Date().toISOString(),
      services: {},
    };
    for (const [serviceId, st] of this.services.entries()) {
      payload.services[serviceId] = {
        serviceKind: st.serviceKind,
        logicalServerId: st.logicalServerId,
        name: st.name,
        indicator: st.indicator,
        activeUrl: st.activeUrl ? redactEndpointForDiagnostics(st.activeUrl, st.serviceKind) : null,
        activeType: st.activeType,
        lastCheckedAt: st.lastCheckedAt,
        lastSuccessAt: st.lastSuccessAt,
        lastAuthSuccessAt: st.lastAuthSuccessAt,
        lastFailoverAt: st.lastFailoverAt,
        lastError: st.lastError ? redactSensitiveConnectionText(st.lastError) : undefined,
        recentFailovers: st.recentFailovers.slice(-MAX_FAILOVER_EVENTS_PER_SERVICE).map((ev) => ({
          ...ev,
          fromUrl: ev.fromUrl ? redactEndpointForDiagnostics(ev.fromUrl, st.serviceKind) : undefined,
          toUrl: ev.toUrl ? redactEndpointForDiagnostics(ev.toUrl, st.serviceKind) : undefined,
          reason: redactSensitiveConnectionText(ev.reason),
        })),
      };
    }
    // Fields are redacted individually above; this pass removes anything credential-shaped that slipped into
    // free text. It never truncates, so the stored document stays valid JSON.
    const serialized = scrubSensitiveText(JSON.stringify(payload));
    this.lastPersistedSerialized = serialized;
    try {
      await this.diagnosticsStore?.save(serialized);
    } catch {
      // Best effort persistence only
    }
    return serialized;
  }

  private emit(serviceId?: string): void {
    this.schedulePersistDiagnostics();
    for (const fn of this.listeners) {
      try {
        fn(serviceId);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  public subscribe(listener: ConnectionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public subscribeNetworkChanges(listener: NetworkChangeListener): () => void {
    this.installNetworkListeners();
    this.networkListeners.add(listener);
    return () => this.networkListeners.delete(listener);
  }

  public installNetworkListeners(): void {
    if (this.networkHooksInstalled || typeof window === 'undefined') return;
    this.networkHooksInstalled = true;
    const onOnline = () => this.markNetworkChanged('online');
    const onOffline = () => this.markNetworkChanged('offline');
    const onConnChange = () => this.markNetworkChanged('connection_change');
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this.markNetworkChanged('foreground_resume');
        void this.refreshAndroidLocalNetworkStatus();
      }
    };
    void this.refreshAndroidLocalNetworkStatus();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const conn = (navigator as Navigator & { connection?: EventTarget }).connection;
    conn?.addEventListener?.('change', onConnChange);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible);
    }
    this.networkCleanup = () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      conn?.removeEventListener?.('change', onConnChange);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
      }
      this.networkHooksInstalled = false;
    };
  }

  public markNetworkChanged(reason = 'network_change'): void {
    this.networkEpoch += 1;
    for (const st of this.services.values()) {
      st.networkChangedSinceCheck = true;
      st.failbackFailures = 0;
      for (const ep of st.endpoints.values()) {
        if (!ep.quarantined) {
          ep.cooldownUntilMs = undefined;
          ep.backoffMs = undefined;
        }
      }
      if (reason === 'offline') {
        if (st.activeUrl !== null) {
          st.previousActiveUrl = st.activeUrl;
          st.previousActiveType = st.activeType;
        }
        st.indicator = 'offline';
        st.activeEndpointId = null;
        st.activeUrl = null;
        st.activeType = null;
      }
    }
    for (const fn of this.networkListeners) {
      try {
        fn(reason);
      } catch {
        // Ignore
      }
    }
    this.emit();
  }

  private ensureService(profile: ConnectionServiceProfile): InternalServiceState {
    let st = this.services.get(profile.serviceId);
    if (!st) {
      st = {
        serviceId: profile.serviceId,
        serviceKind: profile.serviceKind,
        logicalServerId: profile.logicalServerId,
        name: profile.name,
        indicator: profile.endpoints.length ? 'not_checked' : 'unconfigured',
        activeEndpointId: null,
        activeUrl: null,
        activeType: null,
        lastFailoverAtMs: 0,
        networkChangedSinceCheck: false,
        failbackFailures: 0,
        endpoints: new Map(),
        recentFailovers: [],
      };
      this.services.set(profile.serviceId, st);
    } else {
      st.serviceKind = profile.serviceKind;
      st.logicalServerId = profile.logicalServerId;
      st.name = profile.name;
    }

    for (const ep of profile.endpoints) {
      const existing = st.endpoints.get(ep.url);
      if (!existing) {
        st.endpoints.set(ep.url, {
          endpointId: ep.id,
          url: ep.url,
          name: ep.name,
          type: ep.type,
          enabled: ep.enabled !== false,
          trustStatus: ep.trustStatus ?? 'user_approved',
          status: ep.trustStatus === 'quarantined' ? 'quarantined' : 'unknown',
          failureCount: 0,
          identityStatus:
            ep.trustStatus === 'quarantined'
              ? 'mismatch'
              : ep.trustStatus === 'verified'
                ? 'verified'
                : ep.trustStatus === 'user_approved'
                  ? 'user_approved'
                  : 'unverified',
          verifiedIdentity: ep.lastVerifiedIdentity,
          quarantined: ep.trustStatus === 'quarantined',
          quarantineReason: ep.quarantineReason,
        });
      } else {
        existing.endpointId = ep.id;
        existing.name = ep.name;
        existing.type = ep.type;
        existing.enabled = ep.enabled !== false;
        existing.trustStatus = ep.trustStatus ?? existing.trustStatus;
        if (ep.trustStatus === 'quarantined') {
          existing.quarantined = true;
          existing.status = 'quarantined';
          existing.identityStatus = 'mismatch';
          existing.quarantineReason = ep.quarantineReason ?? existing.quarantineReason;
        }
      }
    }
    return st;
  }

  private pushEvent(st: InternalServiceState, event: Omit<ConnectionFailoverEvent, 'at' | 'serviceId'>, nowIso: string): void {
    st.recentFailovers.push({
      ...event,
      at: nowIso,
      serviceId: st.serviceId,
      fromUrl: event.fromUrl ? redactEndpointForDiagnostics(event.fromUrl, st.serviceKind) : undefined,
      toUrl: event.toUrl ? redactEndpointForDiagnostics(event.toUrl, st.serviceKind) : undefined,
      reason: redactSensitiveConnectionText(event.reason),
    });
    if (st.recentFailovers.length > MAX_FAILOVER_EVENTS_PER_SERVICE) {
      st.recentFailovers = st.recentFailovers.slice(-MAX_FAILOVER_EVENTS_PER_SERVICE);
    }
  }

  public getActiveEndpointUrl(serviceId: string): string | null {
    const st = this.services.get(serviceId);
    if (!st || st.activeUrl === null) return null;
    const ep = st.endpoints.get(st.activeUrl);
    if (ep?.quarantined || ep?.enabled === false) return null;
    return st.activeUrl;
  }

  public isEndpointQuarantined(serviceId: string, url: string): boolean {
    const st = this.services.get(serviceId);
    if (!st) return false;
    const norm = url ? normalizeEndpointUrl(url) : '';
    return Boolean(st.endpoints.get(norm)?.quarantined);
  }

  public quarantineRuntimeEndpoint(serviceId: string, url: string, reason: string, serviceKind: ConnectionServiceKind = 'custom'): void {
    const nowIso = new Date().toISOString();
    const norm = url ? normalizeEndpointUrl(url) : '';
    let st = this.services.get(serviceId);
    if (!st) {
      st = {
        serviceId,
        serviceKind,
        logicalServerId: serviceId,
        name: serviceId,
        indicator: 'identity_mismatch',
        activeEndpointId: null,
        activeUrl: null,
        activeType: null,
        lastFailoverAtMs: 0,
        networkChangedSinceCheck: false,
        failbackFailures: 0,
        endpoints: new Map(),
        recentFailovers: [],
      };
      this.services.set(serviceId, st);
    }
    const safeReason = redactSensitiveConnectionText(reason);
    const existing = st.endpoints.get(norm) ?? {
      endpointId: makeEndpointId(serviceId, norm, 0),
      url: norm,
      name: redactEndpointForDiagnostics(norm, st.serviceKind),
      type: classifyEndpointType(norm),
      enabled: true,
      trustStatus: 'quarantined' as EndpointTrustStatus,
      status: 'quarantined' as const,
      failureCount: 0,
      identityStatus: 'mismatch' as const,
      quarantined: true,
      quarantineReason: safeReason,
    };
    existing.quarantined = true;
    existing.trustStatus = 'quarantined';
    existing.status = 'quarantined';
    existing.identityStatus = 'mismatch';
    existing.quarantineReason = safeReason;
    existing.failureReason = safeReason;
    existing.lastCheckedAt = nowIso;
    existing.lastFailureAt = nowIso;
    st.endpoints.set(norm, existing);
    if (st.activeUrl === norm || st.activeUrl === null) {
      if (st.activeUrl === norm) {
        st.previousActiveUrl = st.activeUrl;
        st.previousActiveType = st.activeType;
      }
      st.activeEndpointId = null;
      st.activeUrl = null;
      st.activeType = null;
      st.indicator = 'identity_mismatch';
    }
    st.lastError = safeReason;
    this.pushEvent(st, { kind: 'quarantine', fromUrl: norm, reason: safeReason }, nowIso);
    this.emit(serviceId);
  }

  public clearRuntimeQuarantine(serviceId: string, url: string): void {
    const st = this.services.get(serviceId);
    if (!st) return;
    const norm = url ? normalizeEndpointUrl(url) : '';
    const ep = st.endpoints.get(norm);
    if (!ep) return;
    ep.quarantined = false;
    ep.quarantineReason = undefined;
    ep.trustStatus = 'user_approved';
    ep.identityStatus = 'user_approved';
    ep.status = 'unknown';
    ep.cooldownUntilMs = undefined;
    ep.failureCount = 0;
    this.emit(serviceId);
  }

  public recordRequestSuccess(
    profile: ConnectionServiceProfile,
    url: string,
    opts: { latencyMs?: number; authVerified?: boolean; identity?: string; nowMs?: number } = {}
  ): void {
    const st = this.ensureService(profile);
    const nowMs = opts.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const norm = url ? normalizeEndpointUrl(url) : '';
    const epDef = profile.endpoints.find((e) => e.url === norm);
    const epState = st.endpoints.get(norm);
    // A late success from an endpoint that was removed, disabled or quarantined while the request was in flight
    // must never become the active route.
    if (!epDef || epDef.enabled === false || epDef.trustStatus === 'quarantined' || epState?.quarantined) return;
    const epType = epDef.type ?? epState?.type ?? classifyEndpointType(norm);
    const prevUrl = st.activeUrl ?? st.previousActiveUrl ?? null;
    const prevType = st.activeUrl !== null ? st.activeType : (st.previousActiveType ?? null);
    st.previousActiveUrl = null;
    st.previousActiveType = null;

    if (epState) {
      epState.status = 'healthy';
      epState.failureCount = 0;
      epState.cooldownUntilMs = undefined;
      epState.backoffMs = undefined;
      epState.failureReason = undefined;
      epState.lastCheckedAt = nowIso;
      epState.lastSuccessAt = nowIso;
      if (opts.authVerified) epState.lastAuthSuccessAt = nowIso;
      if (typeof opts.latencyMs === 'number') epState.latencyMs = Math.max(0, Math.round(opts.latencyMs));
      if (opts.identity) {
        epState.verifiedIdentity = opts.identity;
        epState.identityStatus = 'verified';
        epState.trustStatus = 'verified';
      }
    }

    st.activeEndpointId = epDef.id ?? epState?.endpointId ?? null;
    st.activeUrl = norm;
    st.activeType = epType;
    st.indicator = endpointTypeToIndicator(epType);
    st.lastCheckedAt = nowIso;
    st.lastSuccessAt = nowIso;
    if (opts.authVerified) st.lastAuthSuccessAt = nowIso;
    st.lastError = undefined;
    st.networkChangedSinceCheck = false;

    if (prevUrl !== null && prevUrl !== norm) {
      const sorted = sortServiceEndpoints(profile);
      const prevIdx = sorted.findIndex((e) => e.url === prevUrl);
      const nextIdx = sorted.findIndex((e) => e.url === norm);
      const isFailback = prevIdx >= 0 && nextIdx >= 0 && nextIdx < prevIdx;
      if (isFailback) st.failbackFailures = 0;
      st.lastFailoverAt = nowIso;
      st.lastFailoverAtMs = nowMs;
      this.pushEvent(
        st,
        {
          kind: isFailback ? 'failback' : 'failover',
          fromUrl: prevUrl,
          toUrl: norm,
          fromType: prevType ?? undefined,
          toType: epType,
          reason: isFailback ? 'Returned to higher-priority endpoint' : 'Switched to healthy alternate endpoint',
        },
        nowIso
      );
    } else if (prevUrl === null) {
      this.pushEvent(
        st,
        {
          kind: 'selected',
          toUrl: norm,
          toType: epType,
          reason: `Connected via ${endpointTypeLabel(epType)}`,
        },
        nowIso
      );
    }

    this.emit(profile.serviceId);
  }

  public recordRequestFailure(
    profile: ConnectionServiceProfile,
    url: string,
    opts: {
      reason: string;
      authRequired?: boolean;
      identityMismatch?: boolean;
      serverUnavailable?: boolean;
      nowMs?: number;
    }
  ): void {
    const st = this.ensureService(profile);
    const nowMs = opts.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const norm = url ? normalizeEndpointUrl(url) : '';
    const safeReason = redactSensitiveConnectionText(opts.reason);

    if (opts.identityMismatch) {
      this.quarantineRuntimeEndpoint(profile.serviceId, norm, safeReason, profile.serviceKind);
      return;
    }

    const epState = st.endpoints.get(norm);
    if (epState) {
      epState.lastCheckedAt = nowIso;
      epState.lastFailureAt = nowIso;
      epState.failureReason = safeReason;
      if (opts.authRequired) {
        epState.status = 'auth_required';
      } else {
        epState.failureCount += 1;
        const base = profile.retryBackoffBaseMs ?? DEFAULT_CONNECTION_TIMEOUTS.retryBackoffBaseMs;
        const maxCooldown = profile.cooldownMs ?? DEFAULT_CONNECTION_TIMEOUTS.cooldownMs;
        const backoffMs = Math.min(maxCooldown, base * Math.pow(2, Math.min(epState.failureCount - 1, 6)));
        epState.backoffMs = backoffMs;
        epState.cooldownUntilMs = nowMs + backoffMs;
        epState.status = 'cooldown';
      }
    }

    st.lastCheckedAt = nowIso;
    st.lastError = safeReason;

    // A higher-priority endpoint failed while a lower-priority route is still active: that was a failback attempt.
    // Restart the failback window (and widen it) so later requests go straight to the working route instead of
    // waiting for the preferred endpoint's timeout on every call.
    if (!opts.authRequired && st.activeUrl !== null && st.activeUrl !== norm) {
      const sorted = sortServiceEndpoints(profile);
      const failedIdx = sorted.findIndex((e) => e.url === norm);
      const activeIdx = sorted.findIndex((e) => e.url === st.activeUrl);
      if (failedIdx >= 0 && activeIdx > failedIdx) {
        if (!st.networkChangedSinceCheck) {
          st.failbackFailures = Math.min(st.failbackFailures + 1, MAX_FAILBACK_BACKOFF_STEPS);
        }
        st.lastFailoverAtMs = nowMs;
      }
    }

    if (opts.authRequired) {
      st.indicator = 'auth_required';
      this.pushEvent(st, { kind: 'auth_required', fromUrl: norm, reason: safeReason }, nowIso);
    } else if (st.activeUrl === norm) {
      st.previousActiveUrl = st.activeUrl;
      st.previousActiveType = st.activeType;
      st.activeEndpointId = null;
      st.activeUrl = null;
      st.activeType = null;
      st.indicator = opts.serverUnavailable ? 'server_unavailable' : 'offline';
    }
    this.emit(profile.serviceId);
  }

  public syncFetchContext(serviceId: string, profile: ConnectionServiceProfile, fetchIdentity: unknown): void {
    const st = this.ensureService(profile);
    if (st.lastFetchIdentity !== undefined && st.lastFetchIdentity !== fetchIdentity) {
      st.activeEndpointId = null;
      st.activeUrl = null;
      st.activeType = null;
      st.networkChangedSinceCheck = false;
      for (const ep of st.endpoints.values()) {
        const persistedQuarantine = profile.endpoints.some((p) => p.url === ep.url && p.trustStatus === 'quarantined');
        if (!persistedQuarantine) {
          ep.quarantined = false;
          ep.quarantineReason = undefined;
          if (ep.status === 'quarantined') ep.status = 'unknown';
          if (ep.identityStatus === 'mismatch') ep.identityStatus = 'user_approved';
        }
        ep.cooldownUntilMs = undefined;
        ep.backoffMs = undefined;
        ep.failureCount = 0;
      }
    }
    st.lastFetchIdentity = fetchIdentity;
  }

  public getCachedRouteForService(
    profile: ConnectionServiceProfile,
    opts: { fetchIdentity?: unknown; nowMs?: number } = {}
  ): { url: string; shouldCheckHigherPriority: boolean } | null {
    const st = this.ensureService(profile);
    if (opts.fetchIdentity !== undefined) {
      this.syncFetchContext(profile.serviceId, profile, opts.fetchIdentity);
    }
    if (st.activeUrl === null) return null;
    // A route checked on another network is not trusted on this one, whatever its priority.
    if (st.networkChangedSinceCheck) return null;
    const nowMs = opts.nowMs ?? Date.now();
    const eligible = sortServiceEndpoints(profile, { includeDisabled: false, includeQuarantined: false })
      .filter((ep) => !st.endpoints.get(ep.url)?.quarantined);
    const activeIdx = eligible.findIndex((e) => e.url === st.activeUrl);
    if (activeIdx < 0) return null;
    const rt = st.endpoints.get(st.activeUrl);
    if (!rt || rt.status !== 'healthy' || rt.quarantined) return null;
    if (rt.cooldownUntilMs && rt.cooldownUntilMs > nowMs) return null;
    const allowAutoFailback = profile.allowAutoFailback ?? true;
    const shouldCheckHigherPriority =
      allowAutoFailback && activeIdx > 0 && nowMs - st.lastFailoverAtMs >= this.failbackWindowMs(profile, st);
    return { url: st.activeUrl, shouldCheckHigherPriority };
  }

  private failbackWindowMs(profile: ConnectionServiceProfile, st: InternalServiceState): number {
    const base = profile.failbackCooldownMs ?? DEFAULT_CONNECTION_TIMEOUTS.failbackCooldownMs;
    return base * Math.pow(2, Math.min(st.failbackFailures, MAX_FAILBACK_BACKOFF_STEPS));
  }

  /**
   * Orders an integration's candidate URLs for one request. The healthy cached route for this network comes first.
   * When the failback window has elapsed, higher-priority endpoints come before it and are listed in
   * `failbackProbeUrls`, so the caller gives them the short probe timeout instead of the full request timeout.
   * Quarantined endpoints are dropped and endpoints in cooldown go last.
   */
  public orderCandidates(
    profile: ConnectionServiceProfile,
    candidates: readonly string[],
    opts: { fetchIdentity?: unknown; nowMs?: number } = {}
  ): OrderedServiceRoute {
    const nowMs = opts.nowMs ?? Date.now();
    const st = this.ensureService(profile);
    const route = this.getCachedRouteForService(profile, opts);
    const unique = [...new Set(candidates.map((c) => normalizeEndpointUrl(c)).filter(Boolean))].filter(
      (u) => !st.endpoints.get(u)?.quarantined && !profile.endpoints.some((e) => e.url === u && e.trustStatus === 'quarantined')
    );
    const cooling = (u: string) => {
      const until = st.endpoints.get(u)?.cooldownUntilMs;
      return Boolean(until && until > nowMs);
    };
    const isBlockedLan = (u: string) => {
      if (!this.isLocalNetworkBlockedByAndroid()) return false;
      const epType = profile.endpoints.find((e) => e.url === u)?.type ?? st.endpoints.get(u)?.type ?? classifyEndpointType(u);
      return isLanEndpointType(epType);
    };
    const sortByAvailability = (urls: readonly string[]) => [
      ...urls.filter((u) => !isBlockedLan(u) && !cooling(u)),
      ...urls.filter((u) => !isBlockedLan(u) && cooling(u)),
      ...urls.filter((u) => isBlockedLan(u)),
    ];
    const failbackProbeUrls = new Set<string>();
    if (route && unique.includes(route.url) && !isBlockedLan(route.url)) {
      const idx = unique.indexOf(route.url);
      const higher = route.shouldCheckHigherPriority ? unique.slice(0, idx).filter((u) => !isBlockedLan(u)) : [];
      for (const u of higher) failbackProbeUrls.add(u);
      const rest = unique.filter((u) => u !== route.url && !failbackProbeUrls.has(u));
      return {
        ordered: [...higher, route.url, ...sortByAvailability(rest)],
        failbackProbeUrls,
        cachedUrl: route.url,
      };
    }
    return {
      ordered: sortByAvailability(unique),
      failbackProbeUrls,
      cachedUrl: null,
    };
  }

  /**
   * Records the result of a manual or background health check without changing the active route.
   * Used by the settings tests so that "Test" never redirects live traffic to an endpoint.
   */
  public recordProbeHealth(
    profile: ConnectionServiceProfile,
    url: string,
    result: { ok: boolean; latencyMs?: number; error?: string; authRequired?: boolean; nowMs?: number }
  ): void {
    const st = this.ensureService(profile);
    const norm = url ? normalizeEndpointUrl(url) : '';
    const ep = st.endpoints.get(norm);
    if (!ep) return;
    const nowIso = new Date(result.nowMs ?? Date.now()).toISOString();
    ep.lastCheckedAt = nowIso;
    if (typeof result.latencyMs === 'number') ep.latencyMs = Math.max(0, Math.round(result.latencyMs));
    if (result.ok) {
      ep.lastSuccessAt = nowIso;
      ep.failureReason = undefined;
      if (!ep.quarantined) ep.status = 'healthy';
    } else {
      ep.lastFailureAt = nowIso;
      ep.failureReason = redactSensitiveConnectionText(result.error || 'Endpoint unreachable');
      if (!ep.quarantined) ep.status = result.authRequired ? 'auth_required' : 'unhealthy';
    }
    this.emit(profile.serviceId);
  }

  public async selectEndpoint<TMeta = unknown>(
    profile: ConnectionServiceProfile,
    probeFn: (endpoint: ConnectionEndpoint, signal: AbortSignal) => Promise<EndpointProbeResult<TMeta>>,
    opts: {
      fetchIdentity?: unknown;
      forceProbe?: boolean;
      skipCache?: boolean;
      primaryPreferenceMs?: number;
      nowMs?: number;
    } = {}
  ): Promise<EndpointSelectionResult<TMeta>> {
    const st = this.ensureService(profile);
    const nowMs = opts.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // If caller changed fetchImpl (e.g. a new mock fetch in tests), reset transient cache cleanly.
    if (opts.fetchIdentity !== undefined) {
      this.syncFetchContext(profile.serviceId, profile, opts.fetchIdentity);
    }

    const allOrdered = sortServiceEndpoints(profile, { includeDisabled: false, includeQuarantined: false });
    const eligible = allOrdered.filter((ep) => !st.endpoints.get(ep.url)?.quarantined);
    if (!eligible.length) {
      const hasQuarantined = profile.endpoints.some(
        (ep) => ep.trustStatus === 'quarantined' || st.endpoints.get(ep.url)?.quarantined
      );
      const indicator: ConnectionStatusIndicator = hasQuarantined ? 'identity_mismatch' : 'unconfigured';
      st.indicator = indicator;
      st.activeEndpointId = null;
      st.activeUrl = null;
      st.activeType = null;
      this.emit(profile.serviceId);
      return {
        ok: false,
        endpoint: null,
        fromCache: false,
        indicator,
        error: hasQuarantined
          ? 'All configured endpoints are quarantined due to identity verification failure.'
          : 'No enabled endpoints are configured for this service.',
        triedUrls: [],
      };
    }

    const allowAutoFailback = profile.allowAutoFailback ?? true;

    // Fast path: reuse healthy active endpoint when it is top-priority OR within failback cooldown (zero flapping!).
    // Never blindly trust a cached route immediately after a network-change event!
    if (!opts.forceProbe && !opts.skipCache && !st.networkChangedSinceCheck && st.activeUrl !== null) {
      const activeIdx = eligible.findIndex((e) => e.url === st.activeUrl);
      const activeRuntime = st.endpoints.get(st.activeUrl);
      if (
        activeIdx >= 0 &&
        activeRuntime &&
        activeRuntime.status === 'healthy' &&
        !activeRuntime.quarantined &&
        (!activeRuntime.cooldownUntilMs || activeRuntime.cooldownUntilMs <= nowMs)
      ) {
        const shouldCheckHigherPriority =
          allowAutoFailback &&
          activeIdx > 0 &&
          nowMs - st.lastFailoverAtMs >= this.failbackWindowMs(profile, st);

        if (!shouldCheckHigherPriority) {
          return {
            ok: true,
            endpoint: eligible[activeIdx],
            fromCache: true,
            indicator: endpointTypeToIndicator(eligible[activeIdx].type),
            triedUrls: [],
          };
        }

        // Safely probe higher-priority endpoints to see if preferred LAN recovered; keep current route if not!
        const higher = eligible.slice(0, activeIdx);
        const recovered = await this.probeCandidates(profile, st, higher, probeFn, {
          primaryPreferenceMs: opts.primaryPreferenceMs ?? DEFAULT_CONNECTION_TIMEOUTS.primaryPreferenceMs,
          nowMs,
        });
        if (recovered.winner) {
          this.recordRequestSuccess(profile, recovered.winner.endpoint.url, {
            latencyMs: recovered.winner.result.latencyMs,
            identity: recovered.winner.result.identity,
            nowMs,
          });
          return {
            ok: true,
            endpoint: recovered.winner.endpoint,
            probe: recovered.winner.result,
            fromCache: false,
            indicator: endpointTypeToIndicator(recovered.winner.endpoint.type),
            triedUrls: recovered.triedUrls,
          };
        }
        // Preferred endpoint still unreachable — stay on the healthy active fallback and reset failback window!
        st.lastFailoverAtMs = nowMs;
        st.networkChangedSinceCheck = false;
        return {
          ok: true,
          endpoint: eligible[activeIdx],
          fromCache: true,
          indicator: endpointTypeToIndicator(eligible[activeIdx].type),
          triedUrls: recovered.triedUrls,
        };
      }
    }

    // Filter out endpoints currently in active cooldown unless ALL eligible endpoints are cooling down.
    const ready = opts.forceProbe
      ? eligible
      : eligible.filter((ep) => {
          const rt = st.endpoints.get(ep.url);
          return !rt?.cooldownUntilMs || rt.cooldownUntilMs <= nowMs;
        });
    const toProbe = ready.length > 0 ? ready : eligible;

    st.indicator = 'connecting';
    const outcome = await this.probeCandidates(profile, st, toProbe, probeFn, {
      primaryPreferenceMs: opts.primaryPreferenceMs ?? DEFAULT_CONNECTION_TIMEOUTS.primaryPreferenceMs,
      nowMs,
    });

    if (outcome.winner) {
      this.recordRequestSuccess(profile, outcome.winner.endpoint.url, {
        latencyMs: outcome.winner.result.latencyMs,
        identity: outcome.winner.result.identity,
        nowMs,
      });
      return {
        ok: true,
        endpoint: outcome.winner.endpoint,
        probe: outcome.winner.result,
        fromCache: false,
        indicator: endpointTypeToIndicator(outcome.winner.endpoint.type),
        triedUrls: outcome.triedUrls,
      };
    }

    // If only non-cooling endpoints were probed and all failed, also try any previously cooling eligible endpoints once!
    if (toProbe.length < eligible.length) {
      const remaining = eligible.filter((ep) => !toProbe.some((p) => p.url === ep.url));
      if (remaining.length) {
        const secondTry = await this.probeCandidates(profile, st, remaining, probeFn, {
          primaryPreferenceMs: opts.primaryPreferenceMs ?? DEFAULT_CONNECTION_TIMEOUTS.primaryPreferenceMs,
          nowMs,
        });
        if (secondTry.winner) {
          this.recordRequestSuccess(profile, secondTry.winner.endpoint.url, {
            latencyMs: secondTry.winner.result.latencyMs,
            identity: secondTry.winner.result.identity,
            nowMs,
          });
          return {
            ok: true,
            endpoint: secondTry.winner.endpoint,
            probe: secondTry.winner.result,
            fromCache: false,
            indicator: endpointTypeToIndicator(secondTry.winner.endpoint.type),
            triedUrls: [...outcome.triedUrls, ...secondTry.triedUrls],
          };
        }
        outcome.triedUrls.push(...secondTry.triedUrls);
        outcome.sawIdentityMismatch = outcome.sawIdentityMismatch || secondTry.sawIdentityMismatch;
        outcome.sawAuthRequired = outcome.sawAuthRequired || secondTry.sawAuthRequired;
        outcome.sawServerUnavailable = outcome.sawServerUnavailable || secondTry.sawServerUnavailable;
        if (!outcome.lastError && secondTry.lastError) outcome.lastError = secondTry.lastError;
      }
    }

    const indicator: ConnectionStatusIndicator = outcome.sawIdentityMismatch
      ? 'identity_mismatch'
      : outcome.sawAuthRequired
        ? 'auth_required'
        : outcome.sawServerUnavailable
          ? 'server_unavailable'
          : 'offline';
    st.indicator = indicator;
    st.activeEndpointId = null;
    st.activeUrl = null;
    st.activeType = null;
    st.lastCheckedAt = nowIso;
    st.lastError = outcome.lastError ? redactSensitiveConnectionText(outcome.lastError) : 'No configured endpoint could be reached.';
    this.pushEvent(st, { kind: indicator === 'auth_required' ? 'auth_required' : 'offline', reason: st.lastError }, nowIso);
    this.emit(profile.serviceId);

    return {
      ok: false,
      endpoint: null,
      fromCache: false,
      indicator,
      error: st.lastError,
      triedUrls: outcome.triedUrls,
    };
  }

  private async probeCandidates<TMeta>(
    profile: ConnectionServiceProfile,
    st: InternalServiceState,
    candidates: ConnectionEndpoint[],
    probeFn: (endpoint: ConnectionEndpoint, signal: AbortSignal) => Promise<EndpointProbeResult<TMeta>>,
    opts: { primaryPreferenceMs: number; nowMs: number }
  ): Promise<{
    winner: { endpoint: ConnectionEndpoint; result: EndpointProbeResult<TMeta> } | null;
    triedUrls: string[];
    sawIdentityMismatch: boolean;
    sawAuthRequired: boolean;
    sawServerUnavailable: boolean;
    lastError?: string;
  }> {
    const probeTimeoutMs = Math.max(400, profile.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs);
    const triedUrls = candidates.map((c) => c.url);
    const controllers = candidates.map(() => new AbortController());
    let sawIdentityMismatch = false;
    let sawAuthRequired = false;
    let sawServerUnavailable = false;
    let lastError: string | undefined;
    // Set once a winner is chosen (or every probe has settled). Probes that settle afterwards were aborted by the
    // winner or are stale, and must not be recorded as endpoint failures.
    let decided = false;

    const runOne = async (ep: ConnectionEndpoint, idx: number): Promise<{ index: number; endpoint: ConnectionEndpoint; result: EndpointProbeResult<TMeta> }> => {
      const controller = controllers[idx];
      const started = Date.now();
      let timer: ReturnType<typeof setTimeout> | null = null;
      const rt = st.endpoints.get(ep.url);
      const prevStatus = rt?.status ?? 'unknown';
      if (rt) rt.status = 'probing';
      try {
        const timeoutPromise = new Promise<EndpointProbeResult<TMeta>>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve({ ok: false, latencyMs: Date.now() - started, error: `Probe timed out after ${probeTimeoutMs}ms` });
          }, probeTimeoutMs);
        });
        const result = await Promise.race([
          probeFn(ep, controller.signal).catch((err): EndpointProbeResult<TMeta> => ({
            ok: false,
            latencyMs: Date.now() - started,
            error: err instanceof Error ? err.message : String(err),
          })),
          timeoutPromise,
        ]);
        if (decided && !result.identityMismatch) {
          if (rt && rt.status === 'probing') rt.status = prevStatus;
          return { index: idx, endpoint: ep, result: { ...result, ok: false } };
        }
        if (result.identityMismatch) {
          sawIdentityMismatch = true;
          this.quarantineRuntimeEndpoint(
            profile.serviceId,
            ep.url,
            result.error || 'Endpoint responded with a different service identity.',
            profile.serviceKind
          );
          return { index: idx, endpoint: ep, result: { ...result, ok: false } };
        }
        if (result.authRequired) {
          sawAuthRequired = true;
          this.recordRequestFailure(profile, ep.url, {
            reason: result.error || 'Authentication required',
            authRequired: true,
            nowMs: opts.nowMs,
          });
          return { index: idx, endpoint: ep, result: { ...result, ok: false } };
        }
        if (!result.ok) {
          if (result.serverUnavailable) sawServerUnavailable = true;
          lastError = result.error || lastError;
          this.recordRequestFailure(profile, ep.url, {
            reason: result.error || 'Endpoint unreachable',
            serverUnavailable: result.serverUnavailable,
            nowMs: opts.nowMs,
          });
        }
        return { index: idx, endpoint: ep, result };
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const promises = candidates.map((ep, idx) => runOne(ep, idx));

    const abortOthers = (winnerIdx: number) => {
      controllers.forEach((c, i) => {
        if (i !== winnerIdx && !c.signal.aborted) {
          try {
            c.abort();
          } catch {
            // ignore
          }
        }
      });
    };

    // Give top-priority endpoint (typically LAN) a brief preference window so LAN wins cleanly when reachable,
    // while immediately falling through to Tailscale/remote if LAN fails fast or exceeds preference window.
    if (promises.length > 1 && opts.primaryPreferenceMs > 0) {
      let prefTimer: ReturnType<typeof setTimeout> | null = null;
      const firstOutcome = await Promise.race([
        promises[0],
        new Promise<null>((resolve) => {
          prefTimer = setTimeout(() => resolve(null), opts.primaryPreferenceMs);
        }),
      ]);
      if (prefTimer) clearTimeout(prefTimer);
      if (firstOutcome && firstOutcome.result.ok) {
        decided = true;
        abortOthers(0);
        return {
          winner: { endpoint: firstOutcome.endpoint, result: firstOutcome.result },
          triedUrls,
          sawIdentityMismatch,
          sawAuthRequired,
          sawServerUnavailable,
          lastError,
        };
      }
    }

    const pending = new Map(promises.map((p, idx) => [idx, p]));
    while (pending.size > 0) {
      const settled = await Promise.race(pending.values());
      pending.delete(settled.index);
      if (settled.result.ok) {
        decided = true;
        abortOthers(settled.index);
        return {
          winner: { endpoint: settled.endpoint, result: settled.result },
          triedUrls,
          sawIdentityMismatch,
          sawAuthRequired,
          sawServerUnavailable,
          lastError,
        };
      }
    }

    return {
      winner: null,
      triedUrls,
      sawIdentityMismatch,
      sawAuthRequired,
      sawServerUnavailable,
      lastError,
    };
  }

  public getServiceDiagnostics(
    profile: ConnectionServiceProfile
  ): ServiceRuntimeDiagnostics {
    const st = this.ensureService(profile);
    const ordered = sortServiceEndpoints(profile, { includeDisabled: true, includeQuarantined: true });
    const eligible = sortServiceEndpoints(profile);
    const nextFallback = eligible.find((ep) => ep.url !== st.activeUrl && !st.endpoints.get(ep.url)?.quarantined);
    const endpoints: EndpointRuntimeDiagnostics[] = ordered.map((ep) => {
      const rt = st.endpoints.get(ep.url);
      return {
        endpointId: ep.id,
        url: redactEndpointForDiagnostics(ep.url, profile.serviceKind),
        name: ep.name,
        type: ep.type,
        enabled: ep.enabled !== false,
        trustStatus: rt?.quarantined ? 'quarantined' : (rt?.trustStatus ?? ep.trustStatus ?? 'user_approved'),
        status: rt?.status ?? (ep.trustStatus === 'quarantined' ? 'quarantined' : 'unknown'),
        latencyMs: rt?.latencyMs,
        failureCount: rt?.failureCount ?? 0,
        cooldownUntilMs: rt?.cooldownUntilMs,
        backoffMs: rt?.backoffMs,
        lastCheckedAt: rt?.lastCheckedAt,
        lastSuccessAt: rt?.lastSuccessAt,
        lastFailureAt: rt?.lastFailureAt,
        lastAuthSuccessAt: rt?.lastAuthSuccessAt,
        failureReason: rt?.failureReason ? redactSensitiveConnectionText(rt.failureReason) : undefined,
        identityStatus: rt?.identityStatus ?? (ep.trustStatus === 'quarantined' ? 'mismatch' : 'user_approved'),
        verifiedIdentity: rt?.verifiedIdentity ?? ep.lastVerifiedIdentity,
        quarantined: Boolean(rt?.quarantined || ep.trustStatus === 'quarantined'),
        quarantineReason: rt?.quarantineReason ?? ep.quarantineReason,
      };
    });

    const effectiveIndicator: ConnectionStatusIndicator =
      profile.endpoints.length === 0
        ? 'unconfigured'
        : st.indicator;

    return {
      serviceId: profile.serviceId,
      serviceKind: profile.serviceKind,
      logicalServerId: profile.logicalServerId,
      name: profile.name,
      indicator: effectiveIndicator,
      activeEndpointId: st.activeEndpointId,
      activeUrl: st.activeUrl !== null ? redactEndpointForDiagnostics(st.activeUrl, profile.serviceKind) : null,
      activeType: st.activeType,
      nextFallbackUrl: nextFallback ? redactEndpointForDiagnostics(nextFallback.url, profile.serviceKind) : null,
      lastCheckedAt: st.lastCheckedAt,
      lastSuccessAt: st.lastSuccessAt,
      lastAuthSuccessAt: st.lastAuthSuccessAt,
      lastFailoverAt: st.lastFailoverAt,
      lastError: st.lastError ? redactSensitiveConnectionText(st.lastError) : undefined,
      endpoints,
      recentFailovers: [...st.recentFailovers],
    };
  }

  public getAllDiagnostics(settings: Partial<AppSettings>): ServiceRuntimeDiagnostics[] {
    return buildServiceProfilesFromSettings(settings).map((p) => this.getServiceDiagnostics(p));
  }

  public exportRedactedDiagnosticsReport(settings: Partial<AppSettings>, knownSecrets: readonly string[] = []): string {
    const report = {
      generatedAt: new Date().toISOString(),
      operatingMode: settings.operatingMode ?? 'unknown',
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      androidLocalNetwork: this.getAndroidLocalNetworkStatus(),
      services: this.getAllDiagnostics(settings),
    };
    // Whole-document scrub without truncation, so the copied report stays complete, valid JSON.
    return scrubSensitiveText(JSON.stringify(report, null, 2), knownSecrets);
  }

  public resetForTests(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.networkCleanup?.();
    this.networkCleanup = null;
    this.services.clear();
    this.listeners.clear();
    this.networkListeners.clear();
    this.lastPersistedSerialized = null;
    this.androidLocalNetworkStatus = { required: false, granted: true, state: 'not_applicable' };
    // Advance rather than reset, so verification cached against an earlier epoch can never match again.
    this.networkEpoch += 1;
    void this.diagnosticsStore?.clear?.().catch(() => undefined);
  }
}

export const connectionManager = new UnifiedConnectionManager();
