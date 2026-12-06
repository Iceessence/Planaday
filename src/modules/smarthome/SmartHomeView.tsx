import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  Bell,
  Camera,
  ExternalLink,
  Home,
  LayoutDashboard,
  Lightbulb,
  Lock,
  Pin,
  Play,
  Power,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Sparkles,
  Thermometer,
  Tv,
  Zap,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { DEFAULT_HOME_ASSISTANT_CONFIG } from '../../core/db';
import {
  callHomeAssistantService,
  classifyHaEntity,
  getCandidateHaUrls,
  getHaDomain,
  getHaFriendlyName,
  hasUsableHaState,
  HA_TOKEN_VAULT_KEY,
  HA_LAN_PERMISSION_REQUIRED,
  isSensitiveHomeAssistantAction,
  saveHomeAssistantToken,
  testHomeAssistantConnection,
  type HaDomainCategory,
  type HaEntityState,
} from '../../core/homeAssistant';
import { hasVaultSecret } from '../../core/secureVault';
import { classifyEndpointType, connectionManager, endpointTypeLabel, validateEndpointUrl } from '../../core/connectionManager';
import { canUseCommercialFeature } from '../../core/entitlements';
import { enableSmartHomeNavigation, isSmartHomeInNavigation } from '../../core/interfaceMode';
import { ModalDialog } from '../../components/Common/ModalDialog';
import type { HomeAssistantConfig } from '../../core/types';
import { useHomeAssistantConnection } from './useHomeAssistantConnection';

type SmartHomeTab = 'controls' | 'dashboard' | 'energy' | 'setup';
const PAGE_SIZE = 80;
const subscribeConnection = (listener: () => void) => connectionManager.subscribe(listener);
const lanBlocked = () => connectionManager.isLocalNetworkBlockedByAndroid();

export const SmartHomeView: React.FC = () => {
  const { settings } = useApp();
  if (!canUseCommercialFeature(settings, 'home_assistant')) {
    return <section className="dp-card"><h2>Smart Home</h2><p>Home Assistant Smart Home requires Planaday Pro.</p></section>;
  }
  return <SmartHomeControls key={settings.signedInUserId ?? 'local'} />;
};

const SmartHomeControls: React.FC = () => {
  const { settings, patchSettings, pushToast, setActiveView } = useApp();
  const cfg: HomeAssistantConfig = useMemo(
    () => ({ ...DEFAULT_HOME_ASSISTANT_CONFIG, ...(settings.homeAssistantConfig ?? {}) }),
    [settings.homeAssistantConfig]
  );

  const [tab, setTab] = useState<SmartHomeTab>(() => cfg.enabled ? 'controls' : 'setup');
  const [category, setCategory] = useState<'all' | HaDomainCategory>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [credentialRevision, setCredentialRevision] = useState(0);
  const { states, activeUrl, viaProxy, status, lastSync, lastEvent, retries, error, refresh: refreshStates } =
    useHomeAssistantConnection(cfg, settings, credentialRevision);
  const localPermissionBlocked = useSyncExternalStore(subscribeConnection, lanBlocked, () => false);
  const canControl = status === 'live' || status === 'snapshot';
  const loading = status === 'loading';
  const [statusMessage, setStatusMessage] = useState('');
  const [setupBusy, setSetupBusy] = useState(false);
  const [commandPending, setCommandPending] = useState(false);
  const sendingCommand = useRef(false);

  // Setup draft fields
  const [localUrlDraft, setLocalUrlDraft] = useState(cfg.localUrl);
  const [remoteUrlDraft, setRemoteUrlDraft] = useState(cfg.remoteUrl);
  const [dashboardPathDraft, setDashboardPathDraft] = useState(cfg.dashboardPath || '/lovelace/0');
  const [tokenDraft, setTokenDraft] = useState('');
  const [hasSavedToken, setHasSavedToken] = useState(false);
  const [notifyTarget, setNotifyTarget] = useState('notify');
  const [notifyMsg, setNotifyMsg] = useState('');

  // Mandatory confirmation dialog for sensitive actions (locks, garage/gate covers, alarm panels)
  const [confirmAction, setConfirmAction] = useState<{
    entity: HaEntityState;
    domain: string;
    service: string;
    serviceData: Record<string, unknown>;
    description: string;
  } | null>(null);

  useEffect(() => {
    void connectionManager.refreshAndroidLocalNetworkStatus();
    void hasVaultSecret(HA_TOKEN_VAULT_KEY).then(setHasSavedToken).catch(() => {
      setStatusMessage('Secure credential storage could not be opened.');
    });
  }, []);

  const patchHa = useCallback(
    (patch: Partial<HomeAssistantConfig>) => {
      void patchSettings({ homeAssistantConfig: { ...cfg, ...patch } }).catch(() => {
        pushToast('Could not save Smart Home settings.', { tone: 'warn' });
      });
    },
    [cfg, patchSettings, pushToast]
  );

  const openSettings = (tab: 'connections' | 'notifications') => {
    try { window.sessionStorage.setItem('planaday.pending-settings-tab', tab); } catch { /* storage unavailable */ }
    setActiveView('settings');
  };

  const draftConnection = (): HomeAssistantConfig => {
    const local = validateEndpointUrl(localUrlDraft, { allowSameOriginEmpty: true });
    const remote = validateEndpointUrl(remoteUrlDraft, { allowSameOriginEmpty: true });
    const replacements = new Map([[cfg.localUrl, local], [cfg.remoteUrl, remote]]);
    const endpoints = cfg.endpoints?.flatMap(ep => {
      const url = replacements.get(ep.url) ?? ep.url;
      if (!url) return [];
      if (url === ep.url) return [ep];
      return [{ ...ep, url, type: classifyEndpointType(url), trustStatus: 'user_approved' as const, quarantineReason: undefined }];
    });
    const next = {
      ...cfg, enabled: true, localUrl: local, remoteUrl: remote, endpoints,
      dashboardPath: dashboardPathDraft.trim() || '/lovelace/0',
    };
    if (!local && !remote && !endpoints?.length) throw new Error('Enter a Home Assistant server address.');
    return next;
  };

  const handleSetup = async (test: boolean) => {
    setSetupBusy(true);
    setStatusMessage('');
    try {
      const next = draftConnection();
      if (test) {
        const result = await testHomeAssistantConnection(next, settings, tokenDraft.trim() || undefined);
        setStatusMessage(result.message);
        return;
      }
      if (tokenDraft.trim()) {
        await saveHomeAssistantToken(tokenDraft.trim());
        setHasSavedToken(true);
        setTokenDraft('');
        setCredentialRevision(value => value + 1);
      }
      await patchSettings({ homeAssistantConfig: next });
      setTab('controls');
      setStatusMessage('Home Assistant settings saved.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Could not save or test the Home Assistant connection.');
    } finally {
      setSetupBusy(false);
    }
  };

  const runService = async (
    entity: HaEntityState | null,
    domain: string,
    service: string,
    serviceData: Record<string, unknown>,
    confirmed = false
  ) => {
    if (!canControl || sendingCommand.current || (entity && !hasUsableHaState(entity))) return;
    if (entity) {
      const current = states.find(state => state.entity_id === entity.entity_id);
      if (!current || current.state !== entity.state || current.last_updated !== entity.last_updated) {
        pushToast('The entity changed. Review its current state before sending a command.', { tone: 'warn' });
        return;
      }
    }
    if (isSensitiveHomeAssistantAction(domain, service, entity) && !confirmed) {
      setConfirmAction({
        entity: entity ?? { entity_id: `${domain}.device`, state: 'unknown', attributes: {} },
        domain,
        service,
        serviceData,
        description: `${domain}.${service} on ${entity ? getHaFriendlyName(entity) : String(serviceData.entity_id || domain)}`,
      });
      return;
    }

    sendingCommand.current = true;
    setCommandPending(true);
    try {
      const res = await callHomeAssistantService(cfg, settings, domain, service, serviceData, {
        confirmedSensitive: confirmed,
        entity,
      });
      if (res.ok) pushToast(`Executed ${domain}.${service}`, { tone: 'ok' });
      else pushToast(res.error || 'Home Assistant service call failed', { tone: 'warn' });
      if (res.ok || res.outcomeUnknown) refreshStates();
    } catch {
      pushToast('Could not prepare the Home Assistant command. Check the connection and saved token.', { tone: 'warn' });
    } finally {
      sendingCommand.current = false;
      setCommandPending(false);
    }
  };

  const togglePin = (entityId: string) => {
    const pinned = cfg.pinnedEntityIds ?? [];
    const next = pinned.includes(entityId) ? pinned.filter((x) => x !== entityId) : [...pinned, entityId];
    patchHa({ pinnedEntityIds: next });
    pushToast(pinned.includes(entityId) ? `Unpinned ${entityId}` : `Pinned ${entityId} to Today/Home/Quick Glance`);
  };

  const filteredStates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return states.filter((s) => {
      if (category !== 'all' && classifyHaEntity(s) !== category) return false;
      if (q) {
        const hay = `${s.entity_id} ${getHaFriendlyName(s)} ${s.state}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [states, category, search]);

  const energySensors = useMemo(() => states.filter((s) => classifyHaEntity(s) === 'energy'), [states]);
  const unavailableCount = states.filter(state => state.state === 'unavailable' || state.state === 'unknown').length;
  const pageCount = Math.max(1, Math.ceil(filteredStates.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const embedBase = activeUrl || (cfg.enabled ? getCandidateHaUrls(cfg, settings)[0] : '') || '';
  const embedSrc = embedBase ? `${embedBase}${cfg.dashboardPath?.startsWith('/') ? cfg.dashboardPath : `/${cfg.dashboardPath || 'lovelace/0'}`}` : '';

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Home size={22} /> Smart Home (Home Assistant)
          </h2>
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className={`dp-pill ${status === 'live' ? 'highlight' : ''}`} role="status">
            {status === 'live' ? 'Live updates' : status === 'snapshot' ? 'Last refresh' : loading ? 'Connecting…' :
              states.length ? 'Disconnected · Cached states' : 'Disconnected'}
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={refreshStates} disabled={loading || !cfg.enabled}>
            <RefreshCw size={14} /> {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>
      {!isSmartHomeInNavigation(settings) && (
        <button type="button" className="dp-btn" onClick={() => void patchSettings(enableSmartHomeNavigation(settings))
          .catch(() => pushToast('Could not save Smart Home navigation.', { tone: 'warn' }))}>
          Show Smart Home in navigation
        </button>
      )}
      {localPermissionBlocked && (
        <div className="dp-card dp-stack" style={{ padding: 12 }}>
          <p role="status">{HA_LAN_PERMISSION_REQUIRED} LAN dashboards, entity updates and controls need this access.</p>
          <button type="button" className="dp-btn" onClick={() => openSettings('notifications')}>Open Android permissions</button>
        </div>
      )}
      {error && <p className="dp-muted" role="status">{error}</p>}
      {lastSync && (
        <details>
          <summary>Home Assistant connection details</summary>
          <p className="dp-muted">
            {activeUrl ? `${endpointTypeLabel(classifyEndpointType(activeUrl))}${viaProxy ? ' via Planaday server' : ''} · ` : ''}
            Last successful refresh {new Date(lastSync).toLocaleTimeString()} · {states.length} entities · {unavailableCount} unavailable or unknown
            {lastEvent ? ` · Last event ${new Date(lastEvent).toLocaleTimeString()}` : ''}
            {retries ? ` · Reconnect attempts ${retries}` : ''}
          </p>
        </details>
      )}

      {/* Mode Tabs. Prompt 2.2: one scrolling row on a phone. */}
      <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Smart Home sections" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'controls' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('controls')}>
          <Lightbulb size={14} /> Native Controls ({states.length})
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'dashboard' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('dashboard')}>
          <LayoutDashboard size={14} /> Embedded HA Dashboard
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'energy' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('energy')}>
          <Zap size={14} /> Energy &amp; Notifications ({energySensors.length})
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'setup' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('setup')}>
          <Settings2 size={14} /> Connection &amp; Pinning
        </button>
      </div>

      {statusMessage && (
        <div className="dp-muted" role="status" style={{ fontSize: '0.82rem' }}>
          {statusMessage}
        </div>
      )}

      {/* TAB 1: Native Controls by Domain */}
      {tab === 'controls' && (
        <div className="dp-stack" style={{ gap: 10 }}>
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <input
              type="search"
              aria-label="Search Home Assistant entities"
              className="dp-input"
              style={{ flex: '1 1 200px' }}
              placeholder="Search lights, switches, climate, scenes, sensors…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(0); }}
            />
            {(
              [
                ['all', 'All'],
                ['lights_switches', '💡 Lights & Switches'],
                ['climate', '🌡 Climate'],
                ['scenes_scripts', '✨ Scenes & Scripts'],
                ['automations', '⚡ Automations'],
                ['media', '📺 Media'],
                ['sensors', '📡 Sensors'],
                ['cameras', '📷 Cameras'],
                ['security', '🔒 Security'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`dp-chip ${category === k ? 'active' : ''}`}
                aria-pressed={category === k}
                onClick={() => { setCategory(k); setPage(0); }}
              >
                {lbl}
              </button>
            ))}
          </div>

          {filteredStates.length === 0 ? (
            <div className="dp-card dp-stack" style={{ padding: 18 }}>
              <strong>{loading ? 'Loading Home Assistant entities…' : states.length ? 'No matching entities' :
                canControl ? 'Home Assistant returned no entities' : 'Home Assistant entities are unavailable'}</strong>
              {!cfg.enabled && <button type="button" className="dp-btn" onClick={() => setTab('setup')}>Configure connection</button>}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 230px), 1fr))', gap: 10 }}>
              {filteredStates.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((ent) => {
                const domain = getHaDomain(ent.entity_id);
                const name = getHaFriendlyName(ent);
                const pinned = (cfg.pinnedEntityIds ?? []).includes(ent.entity_id);
                const unit = typeof ent.attributes?.unit_of_measurement === 'string' ? ` ${ent.attributes.unit_of_measurement}` : '';
                const currentTemp = ent.attributes?.current_temperature;
                const targetTemp = ent.attributes?.temperature;
                const isOn = canControl && (ent.state === 'on' || ent.state === 'open' || ent.state === 'playing');
                const features = Number(ent.attributes?.supported_features) || 0;
                return (
                  <div
                    key={ent.entity_id}
                    className="dp-card dp-stack"
                    style={{
                      padding: 12,
                      gap: 8,
                      borderColor: isOn ? 'var(--dp-accent)' : undefined,
                    }}
                  >
                    <div className="dp-between" style={{ gap: 6 }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ fontSize: '0.88rem', overflowWrap: 'anywhere' }}>
                          {name}
                        </strong>
                        <span className="dp-muted" style={{ display: 'block', fontSize: '0.73rem', overflowWrap: 'anywhere' }}>{ent.entity_id}</span>
                      </div>
                      <button
                        type="button"
                        className={`dp-icon-btn ${pinned ? 'dp-btn-primary' : ''}`}
                        title={pinned ? 'Unpin from Today/Home' : 'Pin widget to Today, Home & Quick Glance'}
                        aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
                        onClick={() => togglePin(ent.entity_id)}
                      >
                        <Pin size={13} />
                      </button>
                    </div>

                    <div className="dp-between">
                      <span className={`dp-pill ${isOn ? 'highlight' : ''}`}>
                        {ent.state}{unit}
                      </span>
                      {domain === 'climate' && typeof currentTemp === 'number' && (
                        <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                          <Thermometer size={12} style={{ verticalAlign: '-2px' }} /> {currentTemp}° → {String(targetTemp ?? '—')}°
                        </span>
                      )}
                    </div>

                    {/* Domain-specific native controls */}
                    <fieldset className="dp-row" aria-label={`Controls for ${name}`}
                      disabled={!canControl || commandPending || !hasUsableHaState(ent)}
                      style={{ gap: 5, flexWrap: 'wrap', minWidth: 0, margin: 0, padding: 0, border: 0 }}>
                      {(domain === 'light' || domain === 'switch' || domain === 'fan' || domain === 'input_boolean' || domain === 'automation') && (
                        <button
                          type="button"
                          className={`dp-btn dp-btn-sm ${isOn ? 'dp-btn-primary' : ''}`}
                          onClick={() => void runService(ent, domain, isOn ? 'turn_off' : 'turn_on', { entity_id: ent.entity_id })}
                        >
                          <Power size={13} /> {isOn ? 'Turn Off' : 'Turn On'}
                        </button>
                      )}
                      {(domain === 'scene' || domain === 'script') && (
                        <button
                          type="button"
                          className="dp-btn dp-btn-primary dp-btn-sm"
                          onClick={() => void runService(ent, domain, 'turn_on', { entity_id: ent.entity_id })}
                        >
                          <Sparkles size={13} /> Activate
                        </button>
                      )}
                      {domain === 'climate' && (features & 1) !== 0 && typeof targetTemp === 'number' && (
                        <>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Lower target temperature on ${name}`}
                            disabled={typeof ent.attributes.min_temp === 'number' && targetTemp - 1 < ent.attributes.min_temp}
                            onClick={() => void runService(ent, 'climate', 'set_temperature', { entity_id: ent.entity_id, temperature: targetTemp - 1 })}
                          >
                            −1°
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Raise target temperature on ${name}`}
                            disabled={typeof ent.attributes.max_temp === 'number' && targetTemp + 1 > ent.attributes.max_temp}
                            onClick={() => void runService(ent, 'climate', 'set_temperature', { entity_id: ent.entity_id, temperature: targetTemp + 1 })}
                          >
                            +1°
                          </button>
                        </>
                      )}
                      {domain === 'media_player' && (
                        <>
                          {(features & 16) !== 0 && <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Previous track on ${name}`}
                            onClick={() => void runService(ent, 'media_player', 'media_previous_track', { entity_id: ent.entity_id })}
                          >
                            ⏮
                          </button>}
                          {(features & (ent.state === 'playing' ? 1 : 16384)) !== 0 && <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'media_player', ent.state === 'playing' ? 'media_pause' : 'media_play', { entity_id: ent.entity_id })}
                          >
                            <Tv size={13} /> {ent.state === 'playing' ? 'Pause' : 'Play'}
                          </button>}
                          {(features & 32) !== 0 && <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Next track on ${name}`}
                            onClick={() => void runService(ent, 'media_player', 'media_next_track', { entity_id: ent.entity_id })}
                          >
                            ⏭
                          </button>}
                          {(features & 1024) !== 0 && <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'media_player', 'volume_down', { entity_id: ent.entity_id })}
                          >
                            Vol −
                          </button>}
                          {(features & 1024) !== 0 && <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'media_player', 'volume_up', { entity_id: ent.entity_id })}
                          >
                            Vol +
                          </button>}
                          {Boolean(ent.attributes?.mass_player_type || ent.entity_id.includes('mass')) && (
                            <span className="dp-pill highlight">Music Assistant</span>
                          )}
                        </>
                      )}
                      {domain === 'lock' && (
                        <button
                          type="button"
                          className="dp-btn dp-btn-danger dp-btn-sm"
                          onClick={() =>
                            void runService(ent, 'lock', ent.state === 'locked' ? 'unlock' : 'lock', { entity_id: ent.entity_id })
                          }
                        >
                          <Lock size={13} /> {ent.state === 'locked' ? 'Unlock (Confirm)' : 'Lock (Confirm)'}
                        </button>
                      )}
                      {domain === 'cover' && (
                        <>
                          {(features & 1) !== 0 && <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'cover', 'open_cover', { entity_id: ent.entity_id })}
                          >
                            Open
                          </button>}
                          {(features & 2) !== 0 && <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'cover', 'close_cover', { entity_id: ent.entity_id })}
                          >
                            Close
                          </button>}
                        </>
                      )}
                      {domain === 'alarm_control_panel' && (ent.state !== 'disarmed' || (features & 1) !== 0) && (
                        <button
                          type="button"
                          className="dp-btn dp-btn-danger dp-btn-sm"
                          onClick={() =>
                            void runService(
                              ent,
                              'alarm_control_panel',
                              ent.state === 'disarmed' ? 'alarm_arm_home' : 'alarm_disarm',
                              { entity_id: ent.entity_id }
                            )
                          }
                        >
                          <ShieldAlert size={13} /> {ent.state === 'disarmed' ? 'Arm Home' : 'Disarm'}
                        </button>
                      )}
                      {domain === 'camera' && (
                        <span className="dp-muted" style={{ fontSize: '0.76rem', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Camera size={12} /> Camera ready in HA Dashboard
                        </span>
                      )}
                    </fieldset>
                  </div>
                );
              })}
            </div>
          )}
          {pageCount > 1 && (
            <nav className="dp-row" aria-label="Entity pages" style={{ flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="dp-btn" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous</button>
              <span role="status">Page {currentPage + 1} of {pageCount}</span>
              <button type="button" className="dp-btn" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
            </nav>
          )}
        </div>
      )}

      {/* TAB 2: Embedded Home Assistant Dashboard */}
      {tab === 'dashboard' && (
        <div className="dp-stack" style={{ gap: 10 }}>
          <div className="dp-card dp-between" style={{ padding: 12, flexWrap: 'wrap', gap: 8 }}>
            <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <label className="dp-muted" htmlFor="ha-dashboard-path">Dashboard path</label>
              <input
                id="ha-dashboard-path"
                className="dp-input"
                style={{ width: 'min(200px, 100%)' }}
                value={dashboardPathDraft}
                onChange={(e) => setDashboardPathDraft(e.target.value)}
                placeholder="/lovelace/0"
              />
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => patchHa({ dashboardPath: dashboardPathDraft.trim() || '/lovelace/0' })}>
                Load View
              </button>
            </div>
            {embedSrc && (
              <a href={embedSrc} target="_blank" rel="noreferrer" className="dp-btn dp-btn-primary dp-btn-sm">
                <ExternalLink size={13} /> Open Full HA Dashboard
              </a>
            )}
          </div>
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.78rem' }}>
            Note: Home Assistant restricts iframe embedding by default unless <code>use_x_frame_options: false</code> is allowed on your instance and HTTPS/mixed-content rules match. If blank below, use <strong>Open Full HA Dashboard</strong> or the <strong>Native Controls</strong> tab (powered by official HA APIs).
          </p>
          {embedSrc && cfg.allowEmbeddedDashboard ? (
            <iframe
              title="Home Assistant Dashboard"
              src={embedSrc}
              style={{ width: '100%', height: '65dvh', minHeight: 220, border: '1px solid var(--dp-border)', borderRadius: 12, background: 'var(--dp-surface-2)' }}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            />
          ) : (
            !embedSrc && <div className="dp-card">Connect Home Assistant in <strong>Connection &amp; Pinning</strong> to open the dashboard.</div>
          )}
        </div>
      )}

      {/* TAB 3: Energy Monitoring & Home Assistant Notifications */}
      {tab === 'energy' && (
        <div className="dp-stack" style={{ gap: 12 }}>
          <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
            <strong><Activity size={15} style={{ verticalAlign: '-2px' }} /> Energy &amp; Power Sensors ({energySensors.length})</strong>
            {energySensors.length === 0 ? (
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>No power/energy sensors (`W`, `kW`, `kWh`) detected yet.</p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 8 }}>
                {energySensors.map((s) => (
                  <div key={s.entity_id} className="dp-card dp-stack" style={{ padding: 10, gap: 3 }}>
                    <span className="dp-muted" style={{ fontSize: '0.76rem' }}>{getHaFriendlyName(s)}</span>
                    <strong style={{ fontSize: '1.1rem' }}>
                      {s.state} {String(s.attributes?.unit_of_measurement || '')}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            className="dp-card dp-stack"
            style={{ padding: 14, gap: 8 }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!notifyMsg.trim()) return;
              await runService(null, 'notify', notifyTarget.trim() || 'notify', { message: notifyMsg.trim(), title: 'Planaday' });
              setNotifyMsg('');
            }}
          >
            <strong><Bell size={15} style={{ verticalAlign: '-2px' }} /> Send Home Assistant Notification</strong>
            <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <input className="dp-input" aria-label="Notification service" style={{ width: 'min(180px, 100%)' }} value={notifyTarget} onChange={(e) => setNotifyTarget(e.target.value)} placeholder="notify service" />
              <input className="dp-input" aria-label="Notification message" style={{ flex: '1 1 180px', minWidth: 0 }} value={notifyMsg} onChange={(e) => setNotifyMsg(e.target.value)} placeholder="Message to send via Home Assistant…" />
              <button type="submit" disabled={!canControl || commandPending || !notifyMsg.trim()} className="dp-btn dp-btn-primary dp-btn-sm">
                <Play size={13} /> Send
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 4: Connection & Pinning Setup */}
      {tab === 'setup' && (
        <div className="dp-card dp-stack" style={{ padding: 16, gap: 12 }}>
          <h4 style={{ margin: 0 }}>Home Assistant connection</h4>
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
            Create a Long-Lived Access Token in Home Assistant under Profile → Security. Planaday keeps the token in this account’s encrypted device vault.
          </p>
          <div className="dp-grid-2" style={{ gap: 10 }}>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Local LAN URL</span>
              <input className="dp-input" type="url" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder="http://homeassistant.local:8123" value={localUrlDraft} onChange={(e) => setLocalUrlDraft(e.target.value)} />
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Remote / Tailscale / Nabu Casa Fallback URL (optional)</span>
              <input className="dp-input" type="url" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder="https://your-instance.ui.nabu.casa or http://100.x.y.z:8123" value={remoteUrlDraft} onChange={(e) => setRemoteUrlDraft(e.target.value)} />
            </label>
          </div>
          <label className="dp-stack" style={{ gap: 4 }}>
            <span className="dp-muted">
              Long-Lived Access Token {hasSavedToken ? '(Encrypted token saved ✓ — paste a new one to replace)' : '(Required)'}
            </span>
            <input
              type="password"
              autoComplete="off"
              className="dp-input"
              placeholder={hasSavedToken ? '•••••••••••••••• (stored encrypted in local vault)' : 'Paste Home Assistant Long-Lived Access Token…'}
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
            />
          </label>
          <div className="dp-row" style={{ gap: 14, flexWrap: 'wrap', fontSize: '0.84rem' }}>
            <label className="dp-row" style={{ gap: 6 }}>
              <input type="checkbox" checked={cfg.allowEmbeddedDashboard} onChange={(e) => patchHa({ allowEmbeddedDashboard: e.target.checked })} />
              <span>Embed Home Assistant dashboard</span>
            </label>
            <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={cfg.useServerProxy} onChange={(e) => patchHa({ useServerProxy: e.target.checked })} />
              <span>Route via Planaday Docker Server Proxy (avoids browser CORS issues)</span>
            </label>
            <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={cfg.showOnToday} onChange={(e) => patchHa({ showOnToday: e.target.checked })} />
              <span>Show Pinned Smart Home Widget on Today</span>
            </label>
            <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={cfg.showOnHome} onChange={(e) => patchHa({ showOnHome: e.target.checked })} />
              <span>Show Pinned Smart Home Widget on Home Dashboard</span>
            </label>
            <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={cfg.showOnQuickGlance} onChange={(e) => patchHa({ showOnQuickGlance: e.target.checked })} />
              <span>Show on Quick Glance</span>
            </label>
          </div>
          <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="dp-btn dp-btn-primary dp-btn-sm"
              disabled={setupBusy}
              onClick={() => void handleSetup(false)}
            >
              Save connection
            </button>
            <button type="button" className="dp-btn dp-btn-sm" disabled={setupBusy}
              onClick={() => void handleSetup(true)}>Test connection</button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettings('connections')}>Manage endpoints</button>
            {cfg.enabled && (
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                disabled={setupBusy || commandPending}
                onClick={() => patchHa({ enabled: false })}
              >
                Disconnect
              </button>
            )}
            {!cfg.enabled && hasSavedToken && (
              <button
                type="button"
                className="dp-btn dp-btn-danger dp-btn-sm"
                disabled={setupBusy}
                onClick={async () => {
                  try {
                    await saveHomeAssistantToken('');
                    setHasSavedToken(false);
                    setTokenDraft('');
                  } catch {
                    setStatusMessage('Could not clear the saved Home Assistant token.');
                  }
                }}
              >
                Clear saved token
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mandatory Security Confirmation Modal */}
      <ModalDialog open={Boolean(confirmAction)} onClose={() => setConfirmAction(null)} title="Confirm Sensitive Security Device Action">
        {confirmAction && (
          <div className="dp-stack" style={{ gap: 12 }}>
            <div className="dp-row" style={{ gap: 8, color: 'var(--dp-danger)' }}>
              <ShieldAlert size={20} />
              <strong>Confirm {confirmAction.description}?</strong>
            </div>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
              Locks, garage doors, gates, and alarm panels require explicit confirmation before Planaday sends the command to Home Assistant.
            </p>
            <div className="dp-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="dp-btn" onClick={() => setConfirmAction(null)}>Cancel</button>
              <button
                type="button"
                className="dp-btn dp-btn-danger"
                onClick={async () => {
                  const act = confirmAction;
                  setConfirmAction(null);
                  await runService(act.entity, act.domain, act.service, act.serviceData, true);
                }}
              >
                Confirm &amp; Execute
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
};
