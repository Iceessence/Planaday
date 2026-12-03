import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  fetchHomeAssistantStates,
  getCandidateHaUrls,
  getHaDomain,
  getHaFriendlyName,
  HA_TOKEN_VAULT_KEY,
  isSensitiveHomeAssistantAction,
  loadHomeAssistantToken,
  saveHomeAssistantToken,
  subscribeHomeAssistantWebSocket,
  testHomeAssistantConnection,
  type HaDomainCategory,
  type HaEntityState,
} from '../../core/homeAssistant';
import { hasVaultSecret } from '../../core/secureVault';
import { evaluateAutomations } from '../../core/automations';
import { ModalDialog } from '../../components/Common/ModalDialog';
import type { HomeAssistantConfig } from '../../core/types';

type SmartHomeTab = 'controls' | 'dashboard' | 'energy' | 'setup';

export const SmartHomeView: React.FC = () => {
  const { settings, patchSettings, pushToast } = useApp();
  const cfg: HomeAssistantConfig = useMemo(
    () => ({ ...DEFAULT_HOME_ASSISTANT_CONFIG, ...(settings.homeAssistantConfig ?? {}) }),
    [settings.homeAssistantConfig]
  );

  const [tab, setTab] = useState<SmartHomeTab>(() => (cfg.enabled && (cfg.localUrl || cfg.remoteUrl) ? 'controls' : 'setup'));
  const [category, setCategory] = useState<'all' | HaDomainCategory>('all');
  const [search, setSearch] = useState('');
  const [states, setStates] = useState<HaEntityState[]>([]);
  const [activeUrl, setActiveUrl] = useState<string>('');
  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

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
    void hasVaultSecret(HA_TOKEN_VAULT_KEY).then(setHasSavedToken);
  }, []);

  const patchHa = useCallback(
    (patch: Partial<HomeAssistantConfig>) => {
      void patchSettings({ homeAssistantConfig: { ...cfg, ...patch } });
    },
    [cfg, patchSettings]
  );

  const refreshStates = useCallback(async () => {
    if (!cfg.enabled && !localUrlDraft && !remoteUrlDraft) return;
    setLoading(true);
    const res = await fetchHomeAssistantStates(cfg, settings);
    setLoading(false);
    if (res.ok) {
      setStates(res.states);
      if (res.activeUrl) setActiveUrl(res.activeUrl);
      setStatusMessage(`Loaded ${res.states.length} Home Assistant entities from ${res.activeUrl || 'Home Assistant'}.`);
    } else {
      setStatusMessage(res.error || 'Could not reach Home Assistant.');
    }
  }, [cfg, settings, localUrlDraft, remoteUrlDraft]);

  // Live WebSocket subscription + gentle REST fallback when enabled
  useEffect(() => {
    if (!cfg.enabled) return;
    let unsubWs: (() => void) | null = null;
    let unsubNetwork: (() => void) | null = null;
    let cancelled = false;
    let connectSeq = 0;

    const connect = async () => {
      const seq = ++connectSeq;
      unsubWs?.();
      unsubWs = null;
      await refreshStates();
      const token = await loadHomeAssistantToken();
      const { connectionManager } = await import('../../core/connectionManager');
      if (cancelled || seq !== connectSeq) return;
      unsubNetwork ??= connectionManager.subscribeNetworkChanges(() => {
        // The socket authenticates with the token: re-select the route on the new network before reconnecting.
        if (!cancelled) void connect();
      });
      // Independent Prompt 1.10 review: only the route just checked, and only while it is still configured.
      const active = connectionManager.getActiveEndpointUrl('home_assistant');
      const url = active && getCandidateHaUrls(cfg, settings).includes(active) ? active : null;
      if (!cancelled && url && token) {
        unsubWs = subscribeHomeAssistantWebSocket(
          url,
          token,
          (newState) => {
            setStates((prev) => {
              const idx = prev.findIndex((e) => e.entity_id === newState.entity_id);
              if (idx < 0) return [...prev, newState];
              const copy = [...prev];
              copy[idx] = newState;
              return copy;
            });
            // Feed real-time HA entity state changes into Planaday's local automation engine!
            void evaluateAutomations('ha_entity_state', {
              entityId: newState.entity_id,
              state: newState.state,
              itemName: getHaFriendlyName(newState),
            });
          },
          setWsConnected
        );
      } else {
        setWsConnected(false);
      }
    };
    void connect();

    return () => {
      cancelled = true;
      unsubWs?.();
      unsubNetwork?.();
    };
  }, [cfg.enabled, cfg.localUrl, cfg.remoteUrl, refreshStates]);

  const runService = async (
    entity: HaEntityState | null,
    domain: string,
    service: string,
    serviceData: Record<string, unknown>,
    confirmed = false
  ) => {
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

    const res = await callHomeAssistantService(cfg, settings, domain, service, serviceData, {
      confirmedSensitive: confirmed,
      entity,
    });
    if (res.ok) {
      pushToast(`Executed ${domain}.${service}`, { tone: 'ok' });
      void refreshStates();
    } else {
      pushToast(res.error || 'Home Assistant service call failed', { tone: 'warn' });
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
  const embedBase = activeUrl || getCandidateHaUrls(cfg)[0] || '';
  const embedSrc = embedBase ? `${embedBase}${cfg.dashboardPath?.startsWith('/') ? cfg.dashboardPath : `/${cfg.dashboardPath || 'lovelace/0'}`}` : '';

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Home size={22} /> Smart Home (Home Assistant)
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Control lights, switches, climate, sensors, scenes, scripts, automations, media, energy, cameras, and dashboards using official Home Assistant APIs.
          </p>
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className={`dp-pill ${wsConnected ? 'highlight' : ''}`}>
            {wsConnected ? '● Live WebSocket' : cfg.enabled ? 'REST Ready' : 'Not Connected'}
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => void refreshStates()} disabled={loading}>
            <RefreshCw size={14} /> {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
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
              className="dp-input"
              style={{ flex: '1 1 200px' }}
              placeholder="Search lights, switches, climate, scenes, sensors…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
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
                onClick={() => setCategory(k)}
              >
                {lbl}
              </button>
            ))}
          </div>

          {filteredStates.length === 0 ? (
            <div className="dp-card dp-stack" style={{ padding: 18 }}>
              <strong>No Home Assistant entities loaded</strong>
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                Configure your Home Assistant URL and Long-Lived Access Token in the <strong>Connection &amp; Pinning</strong> tab to load live devices.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
              {filteredStates.slice(0, 80).map((ent) => {
                const domain = getHaDomain(ent.entity_id);
                const name = getHaFriendlyName(ent);
                const pinned = (cfg.pinnedEntityIds ?? []).includes(ent.entity_id);
                const unit = typeof ent.attributes?.unit_of_measurement === 'string' ? ` ${ent.attributes.unit_of_measurement}` : '';
                const currentTemp = ent.attributes?.current_temperature;
                const targetTemp = ent.attributes?.temperature;
                const isOn = ent.state === 'on' || ent.state === 'open' || ent.state === 'playing';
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
                        <strong style={{ fontSize: '0.88rem', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {name}
                        </strong>
                        <span className="dp-muted" style={{ fontSize: '0.73rem' }}>{ent.entity_id}</span>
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
                    <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap' }}>
                      {(domain === 'light' || domain === 'switch' || domain === 'fan' || domain === 'input_boolean' || domain === 'automation') && (
                        <button
                          type="button"
                          className={`dp-btn dp-btn-sm ${isOn ? 'dp-btn-primary' : ''}`}
                          onClick={() => void runService(ent, domain, 'toggle', { entity_id: ent.entity_id })}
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
                      {domain === 'climate' && typeof targetTemp === 'number' && (
                        <>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'climate', 'set_temperature', { entity_id: ent.entity_id, temperature: targetTemp - 1 })}
                          >
                            −1°
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'climate', 'set_temperature', { entity_id: ent.entity_id, temperature: targetTemp + 1 })}
                          >
                            +1°
                          </button>
                        </>
                      )}
                      {domain === 'media_player' && (
                        <>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Previous track on ${name}`}
                            onClick={() => void runService(ent, 'media_player', 'media_previous_track', { entity_id: ent.entity_id })}
                          >
                            ⏮
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'media_player', 'media_play_pause', { entity_id: ent.entity_id })}
                          >
                            <Tv size={13} /> Play / Pause
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Next track on ${name}`}
                            onClick={() => void runService(ent, 'media_player', 'media_next_track', { entity_id: ent.entity_id })}
                          >
                            ⏭
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'media_player', 'volume_down', { entity_id: ent.entity_id })}
                          >
                            Vol −
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'media_player', 'volume_up', { entity_id: ent.entity_id })}
                          >
                            Vol +
                          </button>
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
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'cover', 'open_cover', { entity_id: ent.entity_id })}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void runService(ent, 'cover', 'close_cover', { entity_id: ent.entity_id })}
                          >
                            Close
                          </button>
                        </>
                      )}
                      {domain === 'alarm_control_panel' && (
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
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Embedded Home Assistant Dashboard */}
      {tab === 'dashboard' && (
        <div className="dp-stack" style={{ gap: 10 }}>
          <div className="dp-card dp-between" style={{ padding: 12, flexWrap: 'wrap', gap: 8 }}>
            <div className="dp-row" style={{ gap: 8, flex: 1 }}>
              <span className="dp-muted" style={{ fontSize: '0.82rem' }}>Dashboard Path:</span>
              <input
                className="dp-input"
                style={{ width: 200 }}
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
          {embedSrc ? (
            <iframe
              title="Home Assistant Dashboard"
              src={embedSrc}
              style={{ width: '100%', height: '65dvh', minHeight: 420, border: '1px solid var(--dp-border)', borderRadius: 12, background: 'var(--dp-surface-2)' }}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            />
          ) : (
            <div className="dp-card">Configure your Home Assistant URL in <strong>Connection &amp; Pinning</strong> first.</div>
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
              <input className="dp-input" style={{ width: 180 }} value={notifyTarget} onChange={(e) => setNotifyTarget(e.target.value)} placeholder="notify service (e.g., mobile_app_phone)" />
              <input className="dp-input" style={{ flex: 1, minWidth: 180 }} value={notifyMsg} onChange={(e) => setNotifyMsg(e.target.value)} placeholder="Message to send via Home Assistant…" />
              <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
                <Play size={13} /> Send
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 4: Connection & Pinning Setup */}
      {tab === 'setup' && (
        <div className="dp-card dp-stack" style={{ padding: 16, gap: 12 }}>
          <h4 style={{ margin: 0 }}>Home Assistant Connection (Encrypted On-Device Token Vault)</h4>
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
            Create a Long-Lived Access Token inside Home Assistant (Profile → Security → Long-Lived Access Tokens). Planaday encrypts your token at rest using AES-GCM inside your device&apos;s IndexedDB vault and never saves it in plaintext settings.
          </p>
          <div className="dp-grid-2" style={{ gap: 10 }}>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Local LAN URL</span>
              <input className="dp-input" placeholder="http://homeassistant.local:8123 or http://192.168.88.50:8123" value={localUrlDraft} onChange={(e) => setLocalUrlDraft(e.target.value)} />
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Remote / Tailscale / Nabu Casa Fallback URL (optional)</span>
              <input className="dp-input" placeholder="https://your-instance.ui.nabu.casa or http://100.x.y.z:8123" value={remoteUrlDraft} onChange={(e) => setRemoteUrlDraft(e.target.value)} />
            </label>
          </div>
          <label className="dp-stack" style={{ gap: 4 }}>
            <span className="dp-muted">
              Long-Lived Access Token {hasSavedToken ? '(Encrypted token saved ✓ — paste a new one to replace)' : '(Required)'}
            </span>
            <input
              type="password"
              className="dp-input"
              placeholder={hasSavedToken ? '•••••••••••••••• (stored encrypted in local vault)' : 'Paste Home Assistant Long-Lived Access Token…'}
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
            />
          </label>
          <div className="dp-row" style={{ gap: 14, flexWrap: 'wrap', fontSize: '0.84rem' }}>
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
              onClick={async () => {
                try {
                  if (tokenDraft.trim()) {
                    await saveHomeAssistantToken(tokenDraft.trim());
                    setHasSavedToken(true);
                    setTokenDraft('');
                  }
                  const nextCfg: HomeAssistantConfig = {
                    ...cfg,
                    enabled: true,
                    localUrl: localUrlDraft.trim().replace(/\/+$/, ''),
                    remoteUrl: remoteUrlDraft.trim().replace(/\/+$/, ''),
                    dashboardPath: dashboardPathDraft.trim() || '/lovelace/0',
                  };
                  await patchSettings({ homeAssistantConfig: nextCfg });
                  const res = await testHomeAssistantConnection(nextCfg, settings);
                  setStatusMessage(res.message);
                  pushToast(res.message, { tone: res.ok ? 'ok' : 'warn' });
                  if (res.ok) {
                    setTab('controls');
                    void refreshStates();
                  }
                } catch (err) {
                  const msg = err instanceof Error ? err.message : 'Unable to save Home Assistant credentials.';
                  setStatusMessage(msg);
                  pushToast(msg, { tone: 'warn' });
                }
              }}
            >
              Save &amp; Test Connection
            </button>
            {cfg.enabled && (
              <button
                type="button"
                className="dp-btn dp-btn-danger dp-btn-sm"
                onClick={async () => {
                  await saveHomeAssistantToken('');
                  setHasSavedToken(false);
                  patchHa({ enabled: false });
                  setStates([]);
                  pushToast('Disconnected Home Assistant and cleared local token.');
                }}
              >
                Disconnect &amp; Clear Token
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
