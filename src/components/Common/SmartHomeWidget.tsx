import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Home, Power, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { DEFAULT_HOME_ASSISTANT_CONFIG } from '../../core/db';
import { connectionManager } from '../../core/connectionManager';
import { canUseCommercialFeature } from '../../core/entitlements';
import {
  callHomeAssistantService,
  fetchHomeAssistantStates,
  getHaDomain,
  getHaFriendlyName,
  hasUsableHaState,
  isSensitiveHomeAssistantAction,
  type HaEntityState,
} from '../../core/homeAssistant';
import { ModalDialog } from './ModalDialog';

export interface SmartHomeWidgetProps {
  entityIds?: string[];
  compact?: boolean;
  title?: string;
}

export const SmartHomeWidget: React.FC<SmartHomeWidgetProps> = (props) => {
  const { settings } = useApp();
  if (!canUseCommercialFeature(settings, 'home_assistant')) return null;
  return <ConnectedSmartHomeWidget key={settings.signedInUserId ?? 'local'} {...props} />;
};

const ConnectedSmartHomeWidget: React.FC<SmartHomeWidgetProps> = ({ entityIds, compact = false, title = 'Smart Home' }) => {
  const { settings, setActiveView, pushToast } = useApp();
  const cfg = { ...DEFAULT_HOME_ASSISTANT_CONFIG, ...(settings.homeAssistantConfig ?? {}) };
  const targetIds = entityIds?.length ? entityIds : cfg.pinnedEntityIds;

  const [states, setStates] = useState<HaEntityState[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshedAt, setRefreshedAt] = useState(0);
  const [fresh, setFresh] = useState(false);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const request = useRef<AbortController | undefined>(undefined);
  const [pendingConfirm, setPendingConfirm] = useState<{
    entity: HaEntityState;
    domain: string;
    service: string;
    label: string;
  } | null>(null);

  const currentConfig = useRef({ cfg, settings, targetIds });
  currentConfig.current = { cfg, settings, targetIds };
  const load = useCallback(async () => {
    const { cfg, settings, targetIds } = currentConfig.current;
    if (!cfg.enabled) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(null);
    setFresh(false);
    setPendingConfirm(null);
    try {
      await connectionManager.refreshAndroidLocalNetworkStatus();
      if (controller.signal.aborted) return;
      const res = await fetchHomeAssistantStates(cfg, settings, fetch, controller.signal);
      if (controller.signal.aborted) return;
      if (res.ok) {
        const ids = new Set(targetIds);
        const filtered = ids.size ? res.states.filter((s) => ids.has(s.entity_id)) : res.states.slice(0, 6);
        setStates(filtered);
        setRefreshedAt(Date.now());
        setFresh(true);
      } else setError(res.error || 'Home Assistant offline');
    } catch {
      if (!controller.signal.aborted) setError('Could not refresh Home Assistant. Check the connection.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  const targetKey = JSON.stringify(targetIds);
  useEffect(() => {
    setStates([]);
    setRefreshedAt(0);
    setFresh(false);
    setPendingConfirm(null);
    void load();
    const unsubscribe = connectionManager.subscribeNetworkChanges(() => void load());
    return () => {
      unsubscribe();
      request.current?.abort();
    };
  }, [settings.homeAssistantConfig, settings.connectionManagerConfig, settings.operatingMode, settings.syncServerUrl,
    settings.syncAuthToken, targetKey, load]);

  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), Math.max(0, refreshedAt + 60_000 - Date.now()));
    return () => clearTimeout(timer);
  }, [fresh, refreshedAt]);

  const executeEntityAction = async (entity: HaEntityState, confirmed = false) => {
    if (!fresh || Date.now() - refreshedAt >= 60_000 || inFlight.current || !hasUsableHaState(entity)) return;
    const domain = getHaDomain(entity.entity_id);
    let service = entity.state === 'on' ? 'turn_off' : 'turn_on';
    if (domain === 'scene' || domain === 'script') service = 'turn_on';
    else if (domain === 'lock') service = entity.state === 'locked' ? 'unlock' : 'lock';
    else if (domain === 'cover') service = entity.state === 'open' ? 'close_cover' : 'open_cover';
    else if (domain === 'alarm_control_panel') service = entity.state === 'disarmed' ? 'alarm_arm_home' : 'alarm_disarm';

    if (isSensitiveHomeAssistantAction(domain, service, entity) && !confirmed) {
      setPendingConfirm({
        entity,
        domain,
        service,
        label: `${service.replace(/_/g, ' ')} on ${getHaFriendlyName(entity)}`,
      });
      return;
    }

    inFlight.current = true;
    setSending(true);
    try {
      const res = await callHomeAssistantService(
        cfg, settings, domain, service, { entity_id: entity.entity_id }, { confirmedSensitive: confirmed, entity },
      );
      if (res.ok) pushToast(`Sent ${domain}.${service} to ${getHaFriendlyName(entity)}`);
      else pushToast(res.error || 'Action failed', { tone: 'warn' });
      if (res.ok || res.outcomeUnknown) await load();
    } catch {
      pushToast('Could not prepare the Home Assistant command.', { tone: 'warn' });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  if (!cfg.enabled) {
    return (
      <div className="dp-card dp-between" style={{ padding: compact ? 10 : 12, gap: 8 }}>
        <div className="dp-row" style={{ gap: 6 }}>
          <Home size={15} />
          <span style={{ fontSize: '0.84rem' }}>Connect Home Assistant to pin smart-home controls here.</span>
        </div>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('smart_home')}>
          Setup HA
        </button>
      </div>
    );
  }

  return (
    <div className="dp-card dp-stack" style={{ padding: compact ? 10 : 12, gap: 8 }}>
      <div className="dp-between">
        <strong style={{ fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Home size={15} /> {title}
        </strong>
        <div className="dp-row" style={{ gap: 4 }}>
          <button type="button" className="dp-icon-btn" aria-label="Refresh Home Assistant" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} />
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('smart_home')}>
            Open →
          </button>
        </div>
      </div>

      {error && <div className="dp-muted" role="status" style={{ fontSize: '0.78rem' }}>{error}</div>}
      {refreshedAt > 0 && (
        <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
          {fresh ? 'Last refresh' : 'Cached states'} · {new Date(refreshedAt).toLocaleTimeString()}
        </div>
      )}

      {states.length === 0 && !error ? (
        <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
          {loading ? 'Loading Home Assistant devices…' : 'No pinned entities yet. Pin lights, scenes, or sensors in Smart Home.'}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 140px), 1fr))', gap: 6 }}>
          {states.map((ent) => {
            const domain = getHaDomain(ent.entity_id);
            const coverFeature = ent.state === 'open' ? 2 : 1;
            const isActionable = domain === 'cover'
              ? Boolean(Number(ent.attributes?.supported_features) & coverFeature)
              : ['light', 'switch', 'fan', 'scene', 'script', 'lock', 'input_boolean'].includes(domain);
            const isOn = fresh && ['on', 'open', 'unlocked'].includes(ent.state);
            const unit = typeof ent.attributes?.unit_of_measurement === 'string' ? ` ${ent.attributes.unit_of_measurement}` : '';
            return (
              <button
                key={ent.entity_id}
                type="button"
                disabled={!isActionable || !fresh || sending || !hasUsableHaState(ent)}
                className={`dp-card dp-stack ${isOn ? 'dp-btn-primary' : ''}`}
                style={{
                  padding: '8px 10px',
                  gap: 3,
                  textAlign: 'start',
                  cursor: isActionable ? 'pointer' : 'default',
                  borderColor: isOn ? 'var(--dp-accent)' : undefined,
                }}
                onClick={() => isActionable && void executeEntityAction(ent, false)}
              >
                <div className="dp-between" style={{ width: '100%' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {getHaFriendlyName(ent)}
                  </span>
                  {domain === 'scene' || domain === 'script' ? <Sparkles size={12} /> : isActionable ? <Power size={12} /> : null}
                </div>
                <span style={{ fontSize: '0.74rem', opacity: 0.85 }}>
                  {ent.state}{unit}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <ModalDialog open={Boolean(pendingConfirm)} onClose={() => setPendingConfirm(null)} title="Confirm Sensitive Security Action">
        {pendingConfirm && (
          <div className="dp-stack" style={{ gap: 12 }}>
            <div className="dp-row" style={{ gap: 8, color: 'var(--dp-danger)' }}>
              <ShieldAlert size={20} />
              <strong>Confirm {pendingConfirm.label}?</strong>
            </div>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
              Planaday requires explicit confirmation before controlling locks, garage doors, gates, or alarm panels.
            </p>
            <div className="dp-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="dp-btn" onClick={() => setPendingConfirm(null)}>Cancel</button>
              <button
                type="button"
                className="dp-btn dp-btn-danger"
                onClick={async () => {
                  const target = pendingConfirm;
                  setPendingConfirm(null);
                  await executeEntityAction(target.entity, true);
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
