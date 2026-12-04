import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ClipboardCopy,
  Globe,
  HardDrive,
  Home,
  Music,
  Network,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useApp, useSyncState } from '../../core/AppContext';
import {
  addServiceEndpoint,
  applyPriorityOrderToProfile,
  buildServiceProfilesFromSettings,
  buildSettingsPatchForServiceProfile,
  classifyEndpointType,
  connectionManager,
  DEFAULT_CONNECTION_TIMEOUTS,
  DEFAULT_ENDPOINT_PRIORITY_ORDER,
  endpointTypeLabel,
  formatConnectionIndicator,
  isLanEndpointType,
  moveServiceEndpoint,
  promoteServiceEndpoint,
  redactEndpointForDiagnostics,
  redactSensitiveConnectionText,
  removeServiceEndpoint,
  sortServiceEndpoints,
  updateServiceEndpoint,
  validateEndpointUrl,
  type AndroidLocalNetworkStatus,
  type ServiceRuntimeDiagnostics,
} from '../../core/connectionManager';
import {
  openNativeAppPermissionSettings,
  requestNativeRuntimePermission,
} from '../../core/nativeAlarms';
import { prepareSyncAddressChange } from '../../core/sync';
import { collectKnownConnectionSecrets, mapWithConcurrency, testConnectionEndpoint } from '../../core/connectionEndpointTest';
import type {
  ConnectionEndpoint,
  ConnectionServiceKind,
  ConnectionServiceProfile,
  EndpointNetworkType,
} from '../../core/types';

const ALL_NETWORK_TYPES: EndpointNetworkType[] = [
  'lan_ip',
  'lan_host',
  'tailscale_ip',
  'tailscale_magicdns',
  'remote_https',
  'reverse_proxy',
  'custom',
];

function serviceIcon(kind: ConnectionServiceKind) {
  switch (kind) {
    case 'planaday_sync':
      return <Wifi size={15} aria-hidden="true" />;
    case 'planaday_storage':
      return <HardDrive size={15} aria-hidden="true" />;
    case 'navidrome':
      return <Music size={15} aria-hidden="true" />;
    case 'home_assistant':
      return <Home size={15} aria-hidden="true" />;
    case 'ollama':
    case 'local_ai':
      return <Sparkles size={15} aria-hidden="true" />;
    case 'gpu_ocr':
    case 'image_processing':
      return <Server size={15} aria-hidden="true" />;
    case 'notifications_ntfy':
    case 'metadata_fingerprinting':
      return <Globe size={15} aria-hidden="true" />;
    default:
      return <Network size={15} aria-hidden="true" />;
  }
}

function toneColor(tone: 'ok' | 'warn' | 'danger' | 'neutral'): string {
  if (tone === 'ok') return 'var(--dp-ok)';
  if (tone === 'danger') return 'var(--dp-danger)';
  if (tone === 'warn') return 'var(--dp-warn, #b47438)';
  return 'var(--dp-border)';
}

export const ConnectionManagerPanel: React.FC = () => {
  const { settings, patchSettings, pushToast, triggerSyncNow, setActiveView } = useApp();
  const syncState = useSyncState();
  const baseId = useId();

  const [diagTick, setDiagTick] = useState(0);
  const [localNetworkStatus, setLocalNetworkStatus] = useState<AndroidLocalNetworkStatus>(() =>
    connectionManager.getAndroidLocalNetworkStatus()
  );
  const [requestingLocalNetwork, setRequestingLocalNetwork] = useState(false);
  const [selectedServiceId, setSelectedServiceId] = useState<string>('planaday_sync');
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  // Add endpoint form state
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newTypeOverride, setNewTypeOverride] = useState<'auto' | EndpointNetworkType>('auto');
  const [newEnabled, setNewEnabled] = useState(true);
  const [newUrlTouched, setNewUrlTouched] = useState(false);
  const [newUrlError, setNewUrlError] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editType, setEditType] = useState<EndpointNetworkType>('lan_ip');
  const [editError, setEditError] = useState('');

  // Custom service creation
  const [customServiceName, setCustomServiceName] = useState('');

  useEffect(() => {
    connectionManager.installNetworkListeners();
    void connectionManager.refreshAndroidLocalNetworkStatus().then(setLocalNetworkStatus);
    return connectionManager.subscribe(() => {
      setDiagTick((t) => t + 1);
      setLocalNetworkStatus(connectionManager.getAndroidLocalNetworkStatus());
    });
  }, []);

  const profiles = useMemo(() => buildServiceProfilesFromSettings(settings), [settings]);
  const configuredLanServices = useMemo(
    () => profiles.filter((p) => p.endpoints.some((ep) => ep.enabled !== false && isLanEndpointType(ep.type))),
    [profiles]
  );

  const handleRequestLocalNetworkPermission = useCallback(async () => {
    setRequestingLocalNetwork(true);
    setErrorMessage('');
    try {
      const result = await requestNativeRuntimePermission('local_network');
      const updated = await connectionManager.refreshAndroidLocalNetworkStatus();
      setLocalNetworkStatus(updated);
      if (result === 'granted' || updated.granted) {
        const msg = 'Android Local Network permission granted. Local LAN routes are active again.';
        setStatusMessage(msg);
        pushToast(msg);
      } else if (result === 'permanently_denied') {
        const msg = 'Local Network access is blocked in Android settings. Open Android App Settings to allow it.';
        setErrorMessage(msg);
        pushToast(msg, { tone: 'warn' });
      } else if (result === 'denied') {
        const msg = 'Local Network permission denied. Offline data, downloaded music, and remote Tailscale/HTTPS routes remain available.';
        setStatusMessage(msg);
        pushToast(msg, { tone: 'warn' });
      }
    } finally {
      setRequestingLocalNetwork(false);
    }
  }, [pushToast]);

  const handleOpenLocalNetworkSettings = useCallback(async () => {
    const opened = await openNativeAppPermissionSettings();
    if (!opened) {
      setStatusMessage('Open Android Settings → Apps → Planaday → Permissions → Nearby devices / Local network.');
    }
  }, []);
  const diagnosticsMap = useMemo(() => {
    void diagTick;
    const map = new Map<string, ServiceRuntimeDiagnostics>();
    for (const p of profiles) {
      map.set(p.serviceId, connectionManager.getServiceDiagnostics(p));
    }
    return map;
  }, [profiles, diagTick]);

  const activeProfile: ConnectionServiceProfile = useMemo(() => {
    return profiles.find((p) => p.serviceId === selectedServiceId) ?? profiles[0];
  }, [profiles, selectedServiceId]);

  const activeDiag = diagnosticsMap.get(activeProfile.serviceId) ?? connectionManager.getServiceDiagnostics(activeProfile);
  const orderedEndpoints = useMemo(
    () => sortServiceEndpoints(activeProfile, { includeDisabled: true, includeQuarantined: true }),
    [activeProfile]
  );

  const persistProfile = useCallback(
    async (nextProfile: ConnectionServiceProfile, notice?: string) => {
      setErrorMessage('');
      try {
        if (nextProfile.serviceKind === 'planaday_sync') {
          const orderedEnabled = sortServiceEndpoints(nextProfile);
          const primaryEp = orderedEnabled[0] ?? nextProfile.endpoints[0];
          const fallbackEp = orderedEnabled[1] ?? nextProfile.endpoints.find((e) => e.id !== primaryEp?.id);
          const extras = nextProfile.endpoints
            .filter((e) => e.id !== primaryEp?.id && e.id !== fallbackEp?.id && Boolean(e.url))
            .map((e) => ({
              id: e.id,
              name: e.name,
              url: e.url,
              type: e.type,
              enabled: e.enabled !== false && e.trustStatus !== 'quarantined',
              trustStatus: e.trustStatus,
            }));

          const primaryChanged = (primaryEp?.url ?? '') !== (settings.syncServerUrl || '');
          if (primaryChanged && settings.signedInServerId) {
            const { patch } = await prepareSyncAddressChange(settings, primaryEp?.url ?? '', fallbackEp?.url ?? '', { extra: extras });
            const cmPatch = buildSettingsPatchForServiceProfile(settings, nextProfile);
            await patchSettings({ ...cmPatch, ...patch });
          } else {
            const cmPatch = buildSettingsPatchForServiceProfile(settings, nextProfile);
            await patchSettings(cmPatch);
          }
        } else {
          const patch = buildSettingsPatchForServiceProfile(settings, nextProfile);
          await patchSettings(patch);
        }
        if (notice) {
          setStatusMessage(notice);
          pushToast(notice);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not save endpoint configuration.';
        setErrorMessage(msg);
        pushToast(msg, { tone: 'warn' });
      }
    },
    [patchSettings, pushToast, settings]
  );

  const testSingleEndpoint = useCallback(
    async (profile: ConnectionServiceProfile, ep: ConnectionEndpoint): Promise<{ ok: boolean; message: string }> => {
      const key = `${profile.serviceId}:${ep.id}`;
      setTestingKey(key);
      setErrorMessage('');
      try {
        // Independent Prompt 1.10 review: the core check proves Planaday identity, never sends the sync token to an
        // unverified endpoint, and never makes the tested endpoint the active route.
        const res = await testConnectionEndpoint(profile, ep, settings);
        if (res.quarantineReason) {
          await persistProfile(updateServiceEndpoint(profile, ep.id, { trustStatus: 'quarantined', quarantineReason: res.quarantineReason }));
        }
        return { ok: res.ok, message: res.message };
      } finally {
        setTestingKey(null);
      }
    },
    [persistProfile, settings]
  );

  const handleTestAllServices = async () => {
    setTestingAll(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const targets = profiles
        .map((profile) => ({ profile, first: sortServiceEndpoints(profile)[0] }))
        .filter((t): t is { profile: ConnectionServiceProfile; first: ConnectionEndpoint } => Boolean(t.first));
      // At most three tests at a time, so one slow address does not hold up the rest.
      const results = await mapWithConcurrency(targets, 3, (t) => testSingleEndpoint(t.profile, t.first));
      const total = results.length;
      const passed = results.filter((r) => r.ok).length;
      const summary = total
        ? `Tested ${total} configured service(s): ${passed} reachable, ${total - passed} unavailable.`
        : 'No endpoints configured to test yet.';
      setStatusMessage(summary);
      pushToast(summary);
    } finally {
      setTestingAll(false);
    }
  };

  const handleAddEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewUrlTouched(true);
    try {
      const validated = validateEndpointUrl(newUrl, {
        allowSameOriginEmpty: activeProfile.serviceKind === 'planaday_sync',
        stripApiSuffix: activeProfile.serviceKind === 'planaday_sync' || activeProfile.serviceKind === 'planaday_storage',
      });
      setNewUrlError('');
      const chosenType = newTypeOverride === 'auto' ? classifyEndpointType(validated) : newTypeOverride;
      const next = addServiceEndpoint(activeProfile, {
        name: newName.trim() || `${endpointTypeLabel(chosenType)} Endpoint`,
        url: validated,
        type: chosenType,
        enabled: newEnabled,
        trustStatus: 'user_approved',
      });
      await persistProfile(next, `Added endpoint "${newName.trim() || endpointTypeLabel(chosenType)}" to ${activeProfile.name}.`);
      setNewName('');
      setNewUrl('');
      setNewTypeOverride('auto');
      setNewEnabled(true);
      setNewUrlTouched(false);
    } catch (err) {
      setNewUrlError(err instanceof Error ? err.message : 'Invalid endpoint URL.');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    try {
      validateEndpointUrl(editUrl, {
        allowSameOriginEmpty: activeProfile.serviceKind === 'planaday_sync',
        stripApiSuffix: activeProfile.serviceKind === 'planaday_sync' || activeProfile.serviceKind === 'planaday_storage',
      });
      setEditError('');
      const next = updateServiceEndpoint(activeProfile, editingId, {
        name: editName,
        url: editUrl,
        type: editType,
      });
      await persistProfile(next, `Updated endpoint "${editName.trim() || editUrl}".`);
      setEditingId(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Invalid endpoint URL.');
    }
  };

  const handleCopyRedactedDiagnostics = async () => {
    // Literal secrets from this device are removed too, in addition to the structural and pattern redaction.
    const knownSecrets = await collectKnownConnectionSecrets(settings).catch(() => [] as string[]);
    const report = connectionManager.exportRedactedDiagnosticsReport(settings, knownSecrets);
    try {
      await navigator.clipboard?.writeText(report);
      setStatusMessage('Copied redacted connection diagnostics to clipboard (all tokens, passwords, and private topic URLs removed).');
      pushToast('Copied redacted connection diagnostics.');
    } catch {
      setStatusMessage(report);
    }
  };

  const handleAddCustomService = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = customServiceName.trim();
    if (!label) return;
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `svc_${Date.now()}`;
    const serviceId = `custom:${slug}`;
    const nextProfile: ConnectionServiceProfile = {
      serviceId,
      serviceKind: 'custom',
      logicalServerId: serviceId,
      name: label,
      endpoints: [],
      priorityOrder: [...(settings.connectionManagerConfig?.defaultPriorityOrder ?? DEFAULT_ENDPOINT_PRIORITY_ORDER)],
      allowAutoFailback: true,
    };
    await persistProfile(nextProfile, `Created logical service "${label}".`);
    setSelectedServiceId(serviceId);
    setCustomServiceName('');
  };

  const updateGlobalConfig = (patch: Partial<NonNullable<typeof settings.connectionManagerConfig>>) => {
    const current = settings.connectionManagerConfig ?? {
      schemaVersion: 1 as const,
      defaultPriorityOrder: [...DEFAULT_ENDPOINT_PRIORITY_ORDER],
      defaultProbeTimeoutMs: DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs,
      defaultRequestTimeoutMs: DEFAULT_CONNECTION_TIMEOUTS.requestTimeoutMs,
      defaultCooldownMs: DEFAULT_CONNECTION_TIMEOUTS.cooldownMs,
      defaultFailbackCooldownMs: DEFAULT_CONNECTION_TIMEOUTS.failbackCooldownMs,
      allowAutoFailback: true,
      services: {},
    };
    void patchSettings({ connectionManagerConfig: { ...current, ...patch } });
  };

  const movePriorityType = (type: EndpointNetworkType, delta: -1 | 1) => {
    const order = [...activeProfile.priorityOrder];
    const idx = order.indexOf(type);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    const next = applyPriorityOrderToProfile(activeProfile, order);
    void persistProfile(next, `Updated failover priority order for ${activeProfile.name}.`);
  };

  const activeBadge = formatConnectionIndicator(activeDiag.indicator);
  const detectedNewType = newUrl.trim() ? classifyEndpointType(newUrl) : null;

  return (
    <div className="dp-stack" style={{ gap: 14 }}>
      {/* Header & Global Controls */}
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Network size={18} aria-hidden="true" /> Unified Connection Manager &amp; Automatic Failover
            </h3>
            <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
              Configure multiple routes (LAN, Tailscale IP, MagicDNS, HTTPS reverse proxy) for each logical service. Planaday prefers fast local LAN at home, fails over automatically when away, verifies server identity before sending credentials, and returns safely when local routes recover.
            </p>
          </div>
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="dp-btn dp-btn-primary dp-btn-sm"
              disabled={testingAll}
              onClick={() => void handleTestAllServices()}
            >
              <RefreshCw size={13} aria-hidden="true" /> {testingAll ? 'Testing Services…' : 'Test All Services'}
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() => void triggerSyncNow().catch(() => pushToast('Sync check finished offline.', { tone: 'warn' }))}
            >
              Sync Now
            </button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleCopyRedactedDiagnostics()}>
              <ClipboardCopy size={13} aria-hidden="true" /> Copy Redacted Diagnostics
            </button>
          </div>
        </div>

        {/* Global Summary Strip */}
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <span className="dp-pill" style={{ borderColor: syncState.serverReachable ? 'var(--dp-ok)' : 'var(--dp-border)' }}>
            {syncState.serverReachable ? <Wifi size={12} aria-hidden="true" /> : <WifiOff size={12} aria-hidden="true" />}{' '}
            Planaday Sync: {formatConnectionIndicator(syncState.connectionIndicator ?? (syncState.serverReachable ? 'connected_local' : 'offline')).label}
          </span>
          <span className="dp-pill">
            Auto-Failback: {settings.connectionManagerConfig?.allowAutoFailback !== false ? 'On' : 'Off'}
          </span>
          <span className="dp-pill">
            Probe Timeout: {settings.connectionManagerConfig?.defaultProbeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs}ms
          </span>
          <span className="dp-pill">
            Failback Cooldown: {Math.round((settings.connectionManagerConfig?.defaultFailbackCooldownMs ?? DEFAULT_CONNECTION_TIMEOUTS.failbackCooldownMs) / 1000)}s
          </span>
        </div>

        {localNetworkStatus.required && (
          <div
            role={localNetworkStatus.granted ? 'status' : 'alert'}
            className="dp-card dp-stack"
            style={{
              padding: '10px 12px',
              gap: 6,
              borderColor: localNetworkStatus.granted ? 'var(--dp-ok)' : 'var(--dp-warn, #b47438)',
              background: 'var(--dp-surface-2)',
              fontSize: '0.82rem',
            }}
          >
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <strong>
                {localNetworkStatus.granted
                  ? 'Android 17 Local Network Access: Granted'
                  : localNetworkStatus.state === 'permanently_denied'
                    ? 'Android 17 Local Network Access: Blocked in Android Settings'
                    : localNetworkStatus.state === 'denied'
                      ? 'Android 17 Local Network Access: Denied'
                      : 'Android 17 Local Network Access: Permission Required for LAN'}
              </strong>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {!localNetworkStatus.granted && localNetworkStatus.state !== 'permanently_denied' && (
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    disabled={requestingLocalNetwork}
                    onClick={() => void handleRequestLocalNetworkPermission()}
                  >
                    {requestingLocalNetwork ? 'Requesting…' : 'Allow Local Network'}
                  </button>
                )}
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => void handleOpenLocalNetworkSettings()}
                >
                  Open Android Settings
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => void connectionManager.refreshAndroidLocalNetworkStatus().then(setLocalNetworkStatus)}
                >
                  Re-check
                </button>
              </div>
            </div>
            <p className="dp-muted" style={{ margin: 0 }}>
              {localNetworkStatus.granted
                ? 'Local LAN endpoints for Planaday Sync, Navidrome music, Home Assistant, local AI/GPU services, and local discovery are allowed on this Android 17 device.'
                : 'Android 17 requires Local Network permission before Planaday can reach local LAN addresses (Planaday Sync, Navidrome, Home Assistant, local AI/GPU, and local discovery). While denied or revoked, offline data and downloaded music continue working and Planaday automatically prioritizes remote Tailscale or HTTPS routes.'}
            </p>
            {!localNetworkStatus.granted && configuredLanServices.length > 0 && (
              <p className="dp-muted" style={{ margin: 0 }}>
                Affected configured LAN services: {configuredLanServices.map((s) => s.name).join(', ')}.
              </p>
            )}
          </div>
        )}

        {statusMessage && (
          <div role="status" aria-live="polite" className="dp-card" style={{ padding: '8px 10px', background: 'var(--dp-surface-2)', fontSize: '0.82rem' }}>
            {statusMessage}
          </div>
        )}
        {errorMessage && (
          <div role="alert" className="dp-card" style={{ padding: '8px 10px', borderColor: 'var(--dp-danger)', color: 'var(--dp-danger)', fontSize: '0.82rem' }}>
            {errorMessage}
          </div>
        )}
      </div>

      {/* Service Overview Grid */}
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h4 style={{ margin: 0 }}>Logical Services ({profiles.length})</h4>
          <form className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }} onSubmit={handleAddCustomService} aria-label="Add custom service profile">
            <label htmlFor={`${baseId}-custom-svc`} className="dp-muted" style={{ fontSize: '0.8rem' }}>
              New service
            </label>
            <input
              id={`${baseId}-custom-svc`}
              className="dp-input"
              style={{ width: 170 }}
              value={customServiceName}
              onChange={(e) => setCustomServiceName(e.target.value)}
              placeholder="e.g. Custom Mirror"
            />
            <button type="submit" className="dp-btn dp-btn-sm">
              <Plus size={13} aria-hidden="true" /> Add Service
            </button>
          </form>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))',
            gap: 8,
          }}
        >
          {profiles.map((profile) => {
            const diag = diagnosticsMap.get(profile.serviceId) ?? connectionManager.getServiceDiagnostics(profile);
            const badge = formatConnectionIndicator(diag.indicator);
            const selected = profile.serviceId === activeProfile.serviceId;
            const hasQuarantine = diag.endpoints.some((e) => e.quarantined);
            return (
              <button
                key={profile.serviceId}
                type="button"
                className="dp-card"
                aria-pressed={selected}
                onClick={() => {
                  setSelectedServiceId(profile.serviceId);
                  setEditingId(null);
                  setErrorMessage('');
                }}
                style={{
                  textAlign: 'start',
                  cursor: 'pointer',
                  padding: 10,
                  borderColor: selected ? 'var(--dp-accent)' : hasQuarantine ? 'var(--dp-danger)' : undefined,
                  borderWidth: selected ? 2 : 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div className="dp-between" style={{ gap: 6 }}>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.86rem' }}>
                    {serviceIcon(profile.serviceKind)} {profile.name}
                  </strong>
                  <span className="dp-pill" style={{ fontSize: '0.72rem', borderColor: toneColor(badge.tone) }}>
                    {badge.shortLabel}
                  </span>
                </div>
                <div className="dp-muted" style={{ fontSize: '0.76rem', wordBreak: 'break-all' }}>
                  {diag.activeUrl
                    ? `Active: ${diag.activeUrl}`
                    : profile.endpoints.length > 0
                      ? `${profile.endpoints.filter((e) => e.enabled).length} enabled endpoint(s)`
                      : 'No endpoints configured'}
                </div>
                {hasQuarantine && (
                  <span style={{ fontSize: '0.74rem', color: 'var(--dp-danger)', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <ShieldAlert size={12} aria-hidden="true" /> Quarantined endpoint detected
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Service Detail & Endpoint Management */}
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 12 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              {serviceIcon(activeProfile.serviceKind)} {activeProfile.name}
            </h4>
            <div className="dp-muted" style={{ fontSize: '0.8rem', marginTop: 4 }}>
              Logical ID: <code>{activeProfile.logicalServerId}</code>
              {activeProfile.profileScope && activeProfile.profileScope !== 'all' ? ` · Profile Scope: ${activeProfile.profileScope}` : ''}
              {activeDiag.nextFallbackUrl ? ` · Next Fallback: ${activeDiag.nextFallbackUrl}` : ''}
            </div>
          </div>
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="dp-pill" style={{ borderColor: toneColor(activeBadge.tone), fontWeight: 600 }}>
              {activeBadge.tone === 'ok' ? (
                <CheckCircle2 size={13} aria-hidden="true" />
              ) : activeBadge.tone === 'danger' ? (
                <ShieldAlert size={13} aria-hidden="true" />
              ) : (
                <AlertTriangle size={13} aria-hidden="true" />
              )}{' '}
              {activeBadge.label}
            </span>
            {activeProfile.serviceKind === 'navidrome' && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('music')}>
                Open Music
              </button>
            )}
            {activeProfile.serviceKind === 'home_assistant' && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('smart_home')}>
                Open Smart Home
              </button>
            )}
            {(activeProfile.serviceKind === 'ollama' || activeProfile.serviceKind === 'local_ai') && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('ai_assistant')}>
                Open AI Assistant
              </button>
            )}
          </div>
        </div>

        {activeProfile.routing === 'mirrors_sync' && (
          <div role="note" className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)', fontSize: '0.82rem' }}>
            This service uses the Planaday Sync Server addresses and their verified route. Change addresses on the Planaday Sync Server card.
          </div>
        )}
        {activeProfile.routing === 'not_used' && (
          <div role="note" className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)', fontSize: '0.82rem' }}>
            Planaday does not send traffic to this service yet. Addresses saved here are kept for a later release, and tests only check that they answer.
          </div>
        )}
        {orderedEndpoints.some((e) => /^http:\/\//i.test(e.url) && e.type !== 'lan_ip' && e.type !== 'tailscale_ip' && e.type !== 'tailscale_magicdns') && (
          <div role="note" className="dp-card" style={{ padding: 10, borderColor: 'var(--dp-warn, #b47438)', fontSize: '0.82rem' }}>
            <strong>Unencrypted address:</strong> an <code>http://</code> address outside your home network or Tailscale sends credentials without encryption. Use HTTPS or Tailscale for access away from home.
          </div>
        )}
        {(activeProfile.serviceKind === 'navidrome' || activeProfile.serviceKind === 'home_assistant') &&
          orderedEndpoints.some((e) => /^http:\/\//i.test(e.url)) && (
          <div role="note" className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)', fontSize: '0.82rem' }}>
            {activeProfile.serviceKind === 'navidrome' ? 'Navidrome' : 'Home Assistant'} cannot prove its identity before it receives your credentials. Planaday sends them only to the addresses you approved here, so on another network a private address may belong to a different device. Prefer Tailscale or HTTPS when away from home.
          </div>
        )}

        {activeProfile.serviceKind === 'notifications_ntfy' && (
          <div className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)', fontSize: '0.82rem' }}>
            Notification relay secrets (<code>ntfy</code> private topic URLs) stay encrypted in device storage and are never shown in connection diagnostics. Configure your private topic in <strong>Settings → Notifications &amp; Sound</strong>; relay traffic automatically uses verified Planaday endpoints below.
          </div>
        )}

        {activeDiag.endpoints.some((e) => e.quarantined) && (
          <div role="alert" className="dp-card" style={{ padding: 10, borderColor: 'var(--dp-danger)', fontSize: '0.82rem' }}>
            <strong>Identity Verification Warning:</strong> One or more endpoints were quarantined because the responding server did not match the expected service identity. Credentials are never sent to quarantined endpoints. Verify the address before approving or removing it.
          </div>
        )}

        {/* Endpoint List */}
        <div className="dp-stack" style={{ gap: 8 }}>
          <h5 style={{ margin: 0 }}>Configured Endpoints ({orderedEndpoints.length})</h5>
          {orderedEndpoints.length === 0 ? (
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              No endpoints configured yet for {activeProfile.name}. Add a LAN IP, Tailscale IP, MagicDNS, or HTTPS address below.
            </p>
          ) : (
            orderedEndpoints.map((ep, idx) => {
              const rt = activeDiag.endpoints.find((d) => d.endpointId === ep.id);
              const isQuarantined = Boolean(rt?.quarantined || ep.trustStatus === 'quarantined');
              const isActive = activeDiag.activeEndpointId === ep.id || (activeDiag.activeUrl && activeDiag.activeUrl === redactEndpointForDiagnostics(ep.url, activeProfile.serviceKind));
              const isPreferred = activeProfile.preferredEndpointId === ep.id;
              const isEditing = editingId === ep.id;

              return (
                <div
                  key={ep.id}
                  className="dp-card dp-stack"
                  style={{
                    padding: 10,
                    gap: 8,
                    borderColor: isQuarantined ? 'var(--dp-danger)' : isActive ? 'var(--dp-ok)' : undefined,
                    opacity: ep.enabled ? 1 : 0.72,
                  }}
                >
                  {isEditing ? (
                    <form className="dp-stack" style={{ gap: 8 }} onSubmit={handleSaveEdit}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                        <div className="dp-stack" style={{ gap: 4 }}>
                          <label htmlFor={`${baseId}-edit-name-${ep.id}`} className="dp-muted" style={{ fontSize: '0.78rem' }}>
                            Endpoint Name
                          </label>
                          <input
                            id={`${baseId}-edit-name-${ep.id}`}
                            className="dp-input"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            required
                          />
                        </div>
                        <div className="dp-stack" style={{ gap: 4 }}>
                          <label htmlFor={`${baseId}-edit-url-${ep.id}`} className="dp-muted" style={{ fontSize: '0.78rem' }}>
                            Endpoint URL
                          </label>
                          <input
                            id={`${baseId}-edit-url-${ep.id}`}
                            className="dp-input"
                            inputMode="url"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            aria-invalid={Boolean(editError)}
                            value={editUrl}
                            onChange={(e) => {
                              setEditUrl(e.target.value);
                              setEditError('');
                            }}
                          />
                        </div>
                        <div className="dp-stack" style={{ gap: 4 }}>
                          <label htmlFor={`${baseId}-edit-type-${ep.id}`} className="dp-muted" style={{ fontSize: '0.78rem' }}>
                            Network Type
                          </label>
                          <select
                            id={`${baseId}-edit-type-${ep.id}`}
                            className="dp-select"
                            value={editType}
                            onChange={(e) => setEditType(e.target.value as EndpointNetworkType)}
                          >
                            {ALL_NETWORK_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {endpointTypeLabel(t)}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      {editError && (
                        <div role="alert" style={{ color: 'var(--dp-danger)', fontSize: '0.8rem' }}>
                          {editError}
                        </div>
                      )}
                      <div className="dp-row" style={{ gap: 6 }}>
                        <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
                          Save Endpoint
                        </button>
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <div className="dp-stack" style={{ gap: 2 }}>
                          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <strong>{ep.name}</strong>
                            <span className="dp-pill" style={{ fontSize: '0.72rem' }}>
                              #{idx + 1} · {endpointTypeLabel(ep.type)}
                            </span>
                            {isActive && (
                              <span className="dp-pill highlight" style={{ fontSize: '0.72rem', borderColor: 'var(--dp-ok)' }}>
                                Active Route
                              </span>
                            )}
                            {isPreferred && (
                              <span className="dp-pill" style={{ fontSize: '0.72rem' }}>
                                <Star size={11} aria-hidden="true" /> Preferred
                              </span>
                            )}
                            {isQuarantined ? (
                              <span className="dp-pill" style={{ fontSize: '0.72rem', borderColor: 'var(--dp-danger)', color: 'var(--dp-danger)' }}>
                                <ShieldAlert size={11} aria-hidden="true" /> Quarantined
                              </span>
                            ) : (
                              <span className="dp-pill" style={{ fontSize: '0.72rem' }}>
                                <ShieldCheck size={11} aria-hidden="true" /> {rt?.identityStatus === 'verified' ? 'Verified' : 'Approved'}
                              </span>
                            )}
                            {typeof rt?.latencyMs === 'number' && (
                              <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
                                {rt.latencyMs}ms
                              </span>
                            )}
                          </div>
                          <code style={{ fontSize: '0.8rem', wordBreak: 'break-all' }}>
                            {redactEndpointForDiagnostics(ep.url, activeProfile.serviceKind)}
                          </code>
                          {(rt?.quarantineReason || rt?.failureReason) && (
                            <span style={{ fontSize: '0.78rem', color: isQuarantined ? 'var(--dp-danger)' : 'var(--dp-muted)' }}>
                              {rt.quarantineReason || rt.failureReason}
                            </span>
                          )}
                        </div>

                        <div className="dp-row" style={{ gap: 4, flexWrap: 'wrap' }}>
                          <label className="dp-row" style={{ gap: 4, fontSize: '0.78rem', cursor: 'pointer', paddingInlineEnd: 6 }}>
                            <input
                              type="checkbox"
                              checked={ep.enabled}
                              onChange={(e) => {
                                const next = updateServiceEndpoint(activeProfile, ep.id, { enabled: e.target.checked });
                                void persistProfile(next, `${e.target.checked ? 'Enabled' : 'Disabled'} ${ep.name}.`);
                              }}
                            />
                            <span>Enabled</span>
                          </label>

                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            disabled={testingKey !== null}
                            onClick={async () => {
                              const res = await testSingleEndpoint(activeProfile, ep);
                              setStatusMessage(`${ep.name}: ${res.message}`);
                              pushToast(`${ep.name}: ${res.message}`, { tone: res.ok ? 'ok' : 'warn' });
                            }}
                          >
                            {testingKey === `${activeProfile.serviceId}:${ep.id}` ? 'Testing…' : 'Test'}
                          </button>

                          {isQuarantined && (
                            <button
                              type="button"
                              className="dp-btn dp-btn-sm"
                              disabled={testingKey !== null}
                              onClick={async () => {
                                connectionManager.clearRuntimeQuarantine(activeProfile.serviceId, ep.url);
                                const unquarantined = updateServiceEndpoint(activeProfile, ep.id, {
                                  trustStatus: 'user_approved',
                                  quarantineReason: undefined,
                                });
                                const check = await testSingleEndpoint(unquarantined, { ...ep, trustStatus: 'user_approved' });
                                if (check.ok) {
                                  await persistProfile(
                                    updateServiceEndpoint(unquarantined, ep.id, { trustStatus: 'verified' }),
                                    `Re-verified and approved ${ep.name}.`
                                  );
                                } else {
                                  setErrorMessage(`Could not verify ${ep.name}: ${check.message}`);
                                }
                              }}
                            >
                              Re-verify &amp; Approve
                            </button>
                          )}

                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Promote ${ep.name} to preferred`}
                            disabled={isQuarantined || (idx === 0 && isPreferred)}
                            onClick={() => {
                              const next = promoteServiceEndpoint(activeProfile, ep.id);
                              void persistProfile(next, `Promoted ${ep.name} as preferred endpoint.`);
                            }}
                          >
                            Promote
                          </button>

                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Move ${ep.name} up`}
                            disabled={idx === 0}
                            onClick={() => void persistProfile(moveServiceEndpoint(activeProfile, ep.id, -1))}
                          >
                            <ArrowUp size={13} aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Move ${ep.name} down`}
                            disabled={idx === orderedEndpoints.length - 1}
                            onClick={() => void persistProfile(moveServiceEndpoint(activeProfile, ep.id, 1))}
                          >
                            <ArrowDown size={13} aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Edit ${ep.name}`}
                            onClick={() => {
                              setEditingId(ep.id);
                              setEditName(ep.name);
                              setEditUrl(ep.url);
                              setEditType(ep.type);
                              setEditError('');
                            }}
                          >
                            Edit
                          </button>

                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Remove ${ep.name}`}
                            onClick={() => {
                              const next = removeServiceEndpoint(activeProfile, ep.id);
                              void persistProfile(next, `Removed endpoint "${ep.name}".`);
                            }}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Add Endpoint Form (hidden where the addresses come from the Planaday Sync Server card) */}
        {activeProfile.routing !== 'mirrors_sync' && (
        <form className="dp-card dp-stack" style={{ padding: 12, gap: 10, background: 'var(--dp-surface-2)' }} onSubmit={handleAddEndpoint} noValidate>
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }} className="dp-stack">
            <legend style={{ fontWeight: 600, fontSize: '0.88rem', marginBottom: 6 }}>
              Add Endpoint to {activeProfile.name}
            </legend>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
              <div className="dp-stack" style={{ gap: 4 }}>
                <label htmlFor={`${baseId}-ep-name`} className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Endpoint Label
                </label>
                <input
                  id={`${baseId}-ep-name`}
                  name="endpointName"
                  className="dp-input"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Home Wi-Fi, Tailscale IP, MagicDNS"
                />
              </div>

              <div className="dp-stack" style={{ gap: 4 }}>
                <label htmlFor={`${baseId}-ep-url`} className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Endpoint URL <span aria-hidden="true">*</span>
                </label>
                <input
                  id={`${baseId}-ep-url`}
                  name="endpointUrl"
                  className="dp-input"
                  required
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={Boolean(newUrlError)}
                  aria-describedby={`${baseId}-ep-url-help${newUrlError ? ` ${baseId}-ep-url-err` : ''}`}
                  value={newUrl}
                  onChange={(e) => {
                    setNewUrl(e.target.value);
                    if (newUrlError) setNewUrlError('');
                  }}
                  onBlur={() => {
                    if (!newUrl.trim()) return;
                    setNewUrlTouched(true);
                    try {
                      validateEndpointUrl(newUrl, {
                        allowSameOriginEmpty: activeProfile.serviceKind === 'planaday_sync',
                        stripApiSuffix: activeProfile.serviceKind === 'planaday_sync' || activeProfile.serviceKind === 'planaday_storage',
                      });
                      setNewUrlError('');
                    } catch (err) {
                      setNewUrlError(err instanceof Error ? err.message : 'Invalid endpoint URL.');
                    }
                  }}
                  placeholder="http://192.0.2.10:3000 or https://host.example.ts.net"
                />
                <span id={`${baseId}-ep-url-help`} className="dp-muted" style={{ fontSize: '0.75rem' }}>
                  {detectedNewType
                    ? `Detected type: ${endpointTypeLabel(detectedNewType)}`
                    : 'Supports HTTP(S), custom ports, IPv4/IPv6, Tailscale 100.x, MagicDNS, and reverse proxy paths.'}
                </span>
                {newUrlTouched && newUrlError && (
                  <span id={`${baseId}-ep-url-err`} role="alert" style={{ color: 'var(--dp-danger)', fontSize: '0.78rem' }}>
                    {newUrlError}
                  </span>
                )}
              </div>

              <div className="dp-stack" style={{ gap: 4 }}>
                <label htmlFor={`${baseId}-ep-type`} className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Endpoint Type
                </label>
                <select
                  id={`${baseId}-ep-type`}
                  name="endpointType"
                  className="dp-select"
                  value={newTypeOverride}
                  onChange={(e) => setNewTypeOverride(e.target.value as 'auto' | EndpointNetworkType)}
                >
                  <option value="auto">Auto-detect ({detectedNewType ? endpointTypeLabel(detectedNewType) : 'LAN / Tailscale / Remote'})</option>
                  {ALL_NETWORK_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {endpointTypeLabel(t)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
              <label className="dp-row" style={{ gap: 6, cursor: 'pointer', fontSize: '0.82rem' }}>
                <input type="checkbox" checked={newEnabled} onChange={(e) => setNewEnabled(e.target.checked)} />
                <span>Enable immediately for automatic failover</span>
              </label>
              <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
                <Plus size={14} aria-hidden="true" /> Add Endpoint
              </button>
            </div>
          </fieldset>
        </form>
        )}

        {/* Failover Priority Order & Timing Policy */}
        <details className="dp-details">
          <summary>Failover Route Priority &amp; Timeout Settings</summary>
          <div className="dp-stack" style={{ gap: 10, marginTop: 10 }}>
            <div className="dp-stack" style={{ gap: 6 }}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Preferred Route Order for {activeProfile.name}:
                </span>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    const next = applyPriorityOrderToProfile(activeProfile, [...DEFAULT_ENDPOINT_PRIORITY_ORDER]);
                    void persistProfile(next, 'Reset priority order to LAN → Tailscale → Remote HTTPS → Custom.');
                  }}
                >
                  Reset Default Order
                </button>
              </div>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {activeProfile.priorityOrder.map((t, idx) => (
                  <span key={t} className="dp-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.76rem' }}>
                    {idx + 1}. {endpointTypeLabel(t)}
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      style={{ padding: '1px 5px', minHeight: 24 }}
                      aria-label={`Move ${endpointTypeLabel(t)} earlier in route order`}
                      disabled={idx === 0}
                      onClick={() => movePriorityType(t, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      style={{ padding: '1px 5px', minHeight: 24 }}
                      aria-label={`Move ${endpointTypeLabel(t)} later in route order`}
                      disabled={idx === activeProfile.priorityOrder.length - 1}
                      onClick={() => movePriorityType(t, 1)}
                    >
                      ↓
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <div className="dp-stack" style={{ gap: 4 }}>
                <label htmlFor={`${baseId}-probe-ms`} className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Probe Timeout (ms)
                </label>
                <input
                  id={`${baseId}-probe-ms`}
                  type="number"
                  min={500}
                  max={15000}
                  step={250}
                  className="dp-input"
                  value={activeProfile.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs}
                  onChange={(e) => {
                    const val = Math.max(500, Math.min(15000, Number(e.target.value) || 2500));
                    void persistProfile({ ...activeProfile, probeTimeoutMs: val });
                  }}
                />
              </div>

              <div className="dp-stack" style={{ gap: 4 }}>
                <label htmlFor={`${baseId}-req-ms`} className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Request Timeout (ms)
                </label>
                <input
                  id={`${baseId}-req-ms`}
                  type="number"
                  min={2000}
                  max={30000}
                  step={500}
                  className="dp-input"
                  value={activeProfile.timeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.requestTimeoutMs}
                  onChange={(e) => {
                    const val = Math.max(2000, Math.min(30000, Number(e.target.value) || 8000));
                    void persistProfile({ ...activeProfile, timeoutMs: val });
                  }}
                />
              </div>

              <div className="dp-stack" style={{ gap: 4 }}>
                <label htmlFor={`${baseId}-failback-sec`} className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Failback Cooldown (seconds)
                </label>
                <input
                  id={`${baseId}-failback-sec`}
                  type="number"
                  min={5}
                  max={600}
                  step={5}
                  className="dp-input"
                  value={Math.round((activeProfile.failbackCooldownMs ?? DEFAULT_CONNECTION_TIMEOUTS.failbackCooldownMs) / 1000)}
                  onChange={(e) => {
                    const sec = Math.max(5, Math.min(600, Number(e.target.value) || 45));
                    void persistProfile({ ...activeProfile, failbackCooldownMs: sec * 1000 });
                  }}
                />
              </div>
            </div>

            <div className="dp-row" style={{ gap: 14, flexWrap: 'wrap', fontSize: '0.82rem' }}>
              <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={activeProfile.allowAutoFailback !== false}
                  onChange={(e) => void persistProfile({ ...activeProfile, allowAutoFailback: e.target.checked })}
                />
                <span>Automatically return to preferred LAN endpoint when it recovers</span>
              </label>
              <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={settings.connectionManagerConfig?.allowAutoFailback !== false}
                  onChange={(e) => updateGlobalConfig({ allowAutoFailback: e.target.checked })}
                />
                <span>Global auto-failback default</span>
              </label>
            </div>
          </div>
        </details>

        {/* Connection Diagnostics & Failover History */}
        <details className="dp-details">
          <summary>
            Connection Diagnostics &amp; Failover History ({activeDiag.recentFailovers.length} recent event{activeDiag.recentFailovers.length === 1 ? '' : 's'})
          </summary>
          <div className="dp-stack" style={{ gap: 10, marginTop: 10, fontSize: '0.8rem' }}>
            <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="dp-pill">Last Success: {activeDiag.lastSuccessAt ? new Date(activeDiag.lastSuccessAt).toLocaleString() : 'Never'}</span>
              <span className="dp-pill">Last Auth Check: {activeDiag.lastAuthSuccessAt ? new Date(activeDiag.lastAuthSuccessAt).toLocaleString() : 'Not recorded'}</span>
              <span className="dp-pill">Last Failover: {activeDiag.lastFailoverAt ? new Date(activeDiag.lastFailoverAt).toLocaleString() : 'None'}</span>
            </div>

            {activeDiag.endpoints.length > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                  <caption style={{ textAlign: 'start', fontWeight: 600, marginBottom: 4 }}>
                    Per-Endpoint Health Status (Redacted)
                  </caption>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--dp-border)', textAlign: 'start' }}>
                      <th scope="col" style={{ padding: '4px 6px', textAlign: 'start' }}>Endpoint</th>
                      <th scope="col" style={{ padding: '4px 6px', textAlign: 'start' }}>Type</th>
                      <th scope="col" style={{ padding: '4px 6px', textAlign: 'start' }}>Status</th>
                      <th scope="col" style={{ padding: '4px 6px', textAlign: 'start' }}>Identity</th>
                      <th scope="col" style={{ padding: '4px 6px', textAlign: 'start' }}>Latency</th>
                      <th scope="col" style={{ padding: '4px 6px', textAlign: 'start' }}>Failures</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeDiag.endpoints.map((ep) => (
                      <tr key={ep.endpointId} style={{ borderBottom: '1px solid var(--dp-border)' }}>
                        <td style={{ padding: '4px 6px', wordBreak: 'break-all' }}>{ep.url}</td>
                        <td style={{ padding: '4px 6px' }}>{endpointTypeLabel(ep.type)}</td>
                        <td style={{ padding: '4px 6px' }}>{ep.status}</td>
                        <td style={{ padding: '4px 6px' }}>{ep.verifiedIdentity || ep.identityStatus}</td>
                        <td style={{ padding: '4px 6px' }}>{typeof ep.latencyMs === 'number' ? `${ep.latencyMs}ms` : '—'}</td>
                        <td style={{ padding: '4px 6px' }}>{ep.failureCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeDiag.recentFailovers.length > 0 ? (
              <ul style={{ margin: 0, paddingInlineStart: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {activeDiag.recentFailovers.slice().reverse().slice(0, 12).map((ev, i) => (
                  <li key={`${ev.at}-${i}`}>
                    <strong>{ev.kind}</strong> ({new Date(ev.at).toLocaleTimeString()}): {ev.reason}
                    {ev.fromUrl ? ` · from ${ev.fromUrl}` : ''}
                    {ev.toUrl ? ` → ${ev.toUrl}` : ''}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dp-muted" style={{ margin: 0 }}>
                No failover or quarantine events recorded for this service yet.
              </p>
            )}
          </div>
        </details>
      </div>
    </div>
  );
};
