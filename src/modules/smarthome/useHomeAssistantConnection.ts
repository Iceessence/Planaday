import { useCallback, useEffect, useRef, useState } from 'react';
import { evaluateAutomations } from '../../core/automations';
import { connectionManager } from '../../core/connectionManager';
import {
  fetchHomeAssistantStates,
  getCandidateHaUrls,
  getHaFriendlyName,
  loadHomeAssistantToken,
  subscribeHomeAssistantWebSocket,
  type HaEntityState,
} from '../../core/homeAssistant';
import type { AppSettings, HomeAssistantConfig } from '../../core/types';

interface Snapshot {
  states: HaEntityState[];
  status: 'loading' | 'live' | 'snapshot' | 'offline';
  activeUrl?: string;
  viaProxy?: boolean;
  error?: string;
  lastSync?: number;
  lastEvent?: number;
  retries: number;
}

const EMPTY: Snapshot = { states: [], status: 'offline', retries: 0 };

export function useHomeAssistantConnection(cfg: HomeAssistantConfig, settings: AppSettings, credentialRevision: number) {
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY);
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);
  // Pinning, theme changes and unrelated settings updates leave the connection alone.
  const configuration = JSON.stringify({
    enabled: cfg.enabled, local: cfg.localUrl, remote: cfg.remoteUrl, endpoints: cfg.endpoints,
    proxy: cfg.useServerProxy, identity: cfg.expectedLocationName, timeout: cfg.timeoutMs,
    manager: settings.connectionManagerConfig, mode: settings.operatingMode, server: settings.syncServerUrl,
    fallback: settings.syncFallbackUrl, alternates: settings.syncFallbackEndpoints,
    serverId: settings.signedInServerId, previousServer: settings.lastSyncServerId,
    account: settings.signedInUserId,
  });
  const current = useRef({ cfg, settings });
  current.current = { cfg, settings };

  useEffect(() => {
    const { cfg, settings } = current.current;
    setSnapshot(EMPTY);
    if (!cfg.enabled) return;

    let stopped = false;
    let request: AbortController | undefined;
    let stopSocket: (() => void) | undefined;
    let socketUrl: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let paint: number | undefined;
    let retries = 0;
    let eventSequence = 0;
    let active: Snapshot = { ...EMPTY, status: 'loading' };
    let entities = new Map<string, HaEntityState>();

    const publish = (patch: Partial<Snapshot>) => {
      active = { ...active, ...patch };
      setSnapshot(active);
    };
    const replace = (states: HaEntityState[]) => {
      entities = new Map(states.map(entity => [entity.entity_id, entity]));
      return [...entities.values()];
    };
    const closeSocket = () => {
      stopSocket?.();
      stopSocket = undefined;
      socketUrl = undefined;
    };
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (!stopped && !document.hidden && navigator.onLine !== false) timer = setTimeout(() => void read(), delay);
    };
    const retryLater = () => {
      retries += 1;
      publish({ retries });
      schedule(Math.min(60_000, 3000 * 2 ** Math.min(retries - 1, 5)));
    };

    async function read() {
      if (stopped || document.hidden || navigator.onLine === false) return;
      clearTimeout(timer);
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const beforeRead = eventSequence;
      if (!active.lastSync) publish({ status: 'loading', error: undefined });
      try {
        // Check Android permission before opening the first route or resuming from system settings.
        await connectionManager.refreshAndroidLocalNetworkStatus();
        if (controller.signal.aborted) return;
        const result = await fetchHomeAssistantStates(cfg, settings, fetch, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.ok || !result.activeUrl) {
          closeSocket();
          publish({ status: 'offline', error: result.error, activeUrl: undefined });
          if (!result.authRequired) retryLater();
          return;
        }

        const url = result.activeUrl;
        if (socketUrl !== url) closeSocket();
        const live = Boolean(socketUrl) && active.status === 'live';
        publish({
          states: live && beforeRead !== eventSequence ? [...entities.values()] : replace(result.states),
          status: live ? 'live' : 'snapshot',
          activeUrl: url,
          viaProxy: result.viaProxy,
          lastSync: Date.now(),
          error: undefined,
        });
        if (socketUrl) {
          if (getCandidateHaUrls(cfg, settings)[0] !== url) schedule(60_000);
          return;
        }

        const token = await loadHomeAssistantToken();
        if (controller.signal.aborted || !token) return;
        // The owner-approved URL can support WebSocket even when browser CORS requires a REST proxy.
        // If the socket cannot be reached directly, the same route still provides REST snapshots.
        socketUrl = url;
        stopSocket = subscribeHomeAssistantWebSocket(url, token,
          states => {
            eventSequence += 1;
            retries = 0;
            publish({ states: replace(states), status: 'live', lastSync: Date.now(), retries });
            if (getCandidateHaUrls(cfg, settings)[0] !== url) schedule(60_000);
          },
          (id, state) => {
            const previous = entities.get(id);
            if (state) {
              if (state.last_updated && previous?.last_updated && state.last_updated <= previous.last_updated) return;
              entities.set(id, state);
              if (previous?.state !== state.state) {
                void evaluateAutomations('ha_entity_state', { entityId: id, state: state.state, itemName: getHaFriendlyName(state) });
              }
            } else if (!entities.delete(id)) return;
            eventSequence += 1;
            paint ??= requestAnimationFrame(() => {
              paint = undefined;
              publish({ states: [...entities.values()], lastEvent: Date.now() });
            });
          },
          () => {
            const wasLive = active.status === 'live';
            closeSocket();
            if (wasLive) publish({ status: 'offline', error: 'Live updates disconnected. Reconnecting to Home Assistant…' });
            // Keep a recent REST snapshot usable if only WebSocket is unavailable.
            retryLater();
          },
        );
      } catch {
        if (controller.signal.aborted) return;
        closeSocket();
        publish({ status: 'offline', error: 'Home Assistant could not refresh. Check the connection and saved token.' });
        retryLater();
      }
    }

    const suspend = () => {
      clearTimeout(timer);
      request?.abort();
      closeSocket();
      if (paint !== undefined) cancelAnimationFrame(paint);
      paint = undefined;
    };
    const reconnect = () => {
      suspend();
      publish({ status: 'offline', activeUrl: undefined, error: navigator.onLine === false ? 'This device is offline.' : undefined });
      void read();
    };
    const onVisibility = () => {
      if (document.hidden) reconnect();
    };
    refreshRef.current = () => void read();
    const unsubscribe = connectionManager.subscribeNetworkChanges(reconnect);
    document.addEventListener('visibilitychange', onVisibility);
    if (navigator.onLine === false) reconnect();
    else void read();
    return () => {
      stopped = true;
      suspend();
      refreshRef.current = () => {};
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [configuration, credentialRevision, settings.syncAuthToken, settings.syncEndpointProofServerIds]);

  return { ...snapshot, refresh };
}
