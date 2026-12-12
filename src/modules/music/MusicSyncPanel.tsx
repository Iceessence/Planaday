import React, { useEffect, useState } from 'react';
import { Link2, RefreshCw, Smartphone, UserPlus } from 'lucide-react';
import { useActionConfirmation } from '../../components/Common/ActionConfirmation';
import { useApp } from '../../core/AppContext';
import {
  adoptSignedOutHistory,
  getMusicSyncStatus,
  loadStoredMusicSyncStatus,
  subscribeMusicSyncStatus,
  type MusicSyncStatus,
} from '../../core/musicSync';
import { linkMusicLibraries } from '../../core/musicLibraryRegistry';
import { describeMusicDeviceKey, notifyMusicSyncDirty } from '../../core/musicAnalytics';
import { getLocalInstallationIds } from '../../core/musicDeviceIdentity';
import type { MusicDeviceRecord } from '../../core/offlineMusic';

// Prompt 1.8 (MUSIC-SYNC-001): visible synchronization state for listening history, ratings and devices.

interface MusicSyncPanelProps {
  devices: MusicDeviceRecord[];
  notify: (msg: string) => void;
}

function describePhase(status: MusicSyncStatus): string {
  const pending = status.pendingEvents + status.pendingRatings + status.pendingDeviceRatings;
  switch (status.phase) {
    case 'synced':
      return 'Listening history and ratings are up to date across your signed-in devices.';
    case 'pending':
      return `${pending.toLocaleString()} change(s) are saved on this device and will upload on the next sync.`;
    case 'syncing':
      return 'Syncing listening history and ratings…';
    case 'offline':
      return `Your Planaday server is unreachable. ${pending.toLocaleString()} change(s) are kept on this device and will upload automatically.`;
    case 'server_update_required':
      return 'Your Planaday server must be updated to 5.0.16 or later before listening history and ratings can sync across devices. Everything stays on this device until then; nothing is lost.';
    case 'signed_out':
      return 'Sign in to a Planaday server to sync listening history and ratings across your devices. History recorded while signed out stays on this device.';
    case 'error':
      return status.lastError ? `Music sync stopped: ${status.lastError}` : 'Music sync stopped. It will retry on the next sync.';
    default:
      return 'Music sync has not run on this device yet.';
  }
}

function fmtWhen(iso?: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString() : 'never';
}

export const MusicSyncPanel: React.FC<MusicSyncPanelProps> = ({ devices, notify }) => {
  const { settings, triggerSyncNow } = useApp();
  const askToConfirm = useActionConfirmation();
  const [status, setStatus] = useState<MusicSyncStatus>(getMusicSyncStatus());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadStoredMusicSyncStatus(settings).then((s) => {
      if (alive && getMusicSyncStatus().phase === 'idle') setStatus(s);
    });
    const unsubscribe = subscribeMusicSyncStatus((s) => {
      if (alive) setStatus(s);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [settings.signedInServerId, settings.signedInUserId]);

  const localIds = getLocalInstallationIds();
  const labels = new Map(devices.map((d) => [d.deviceId, d]));
  const unassigned = status.migration?.unassignedSignedOutEvents ?? 0;
  const suggestions = status.librarySuggestions ?? [];

  const runSync = async () => {
    setBusy(true);
    try {
      await triggerSyncNow();
    } finally {
      setBusy(false);
    }
  };

  const adopt = async () => {
    if (!await askToConfirm({
      title: 'Add signed-out listening to this account?',
      message: `${unassigned.toLocaleString()} listen(s) recorded on this device will sync to your other devices. The originals stay on this device.`,
      confirmLabel: 'Add to this account',
      tone: 'default',
    })) return;
    setBusy(true);
    try {
      const count = await adoptSignedOutHistory();
      notify(`Added ${count.toLocaleString()} signed-out listen(s) to this account.`);
      notifyMusicSyncDirty();
    } finally {
      setBusy(false);
    }
  };

  const link = async (serverId: string, other: string, label: string) => {
    if (!await askToConfirm({
      title: 'Link these Navidrome libraries?',
      message: `Ratings, listening history and covers will be shared with "${label}". Only link libraries that contain the same music.`,
      confirmLabel: 'Link libraries',
    })) return;
    setBusy(true);
    try {
      const res = await linkMusicLibraries(serverId, other);
      notify(res.ok ? 'Libraries linked. Your devices will now share music data for this library.' : res.error ?? 'Could not link the libraries.');
      if (res.ok) notifyMusicSyncDirty();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dp-card dp-stack" style={{ gap: '0.55rem' }} aria-label="Music sync">
      <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <strong>Cross-Device Listening History &amp; Ratings</strong>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => void runSync()} disabled={busy || status.phase === 'syncing' || !settings.syncAuthToken}>
          <RefreshCw size={13} /> Sync Now
        </button>
      </div>
      <div style={{ fontSize: '0.82rem' }} role="status">{describePhase(status)}</div>
      <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
        Last synced: {fmtWhen(status.lastSyncAt)} · Waiting to upload: {status.pendingEvents.toLocaleString()} listen(s), {(status.pendingRatings + status.pendingDeviceRatings).toLocaleString()} rating(s)
        {status.pendingProviderFavorites > 0 && <> · {status.pendingProviderFavorites.toLocaleString()} favorite(s) waiting for Navidrome</>}
        <br />
        Uploaded {status.uploadedEvents.toLocaleString()} listen(s) and {status.uploadedRatings.toLocaleString()} rating(s) · Already on the server: {status.duplicateEventsAcknowledged.toLocaleString()} · Received {status.receivedEvents.toLocaleString()} listen(s) and {status.receivedRatings.toLocaleString()} rating(s) · Conflicts resolved: {status.conflictsResolved.toLocaleString()}
      </div>

      {status.migration && (
        <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
          History preparation ({fmtWhen(status.migration.completedAt)}): {status.migration.installationEvents.toLocaleString()} listen(s) attributed to this device, {status.migration.legacyPlatformEvents.toLocaleString()} earlier listen(s) kept as platform history, {status.migration.importedEvents.toLocaleString()} imported, {status.migration.historyBackfilled.toLocaleString()} restored from the play log, {status.migration.ratingsQueued.toLocaleString()} rating(s) queued. Navidrome play counts were not added to Planaday listening time.
        </div>
      )}

      {unassigned > 0 && settings.syncAuthToken && (
        <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <span>{unassigned.toLocaleString()} listen(s) were recorded on this device while signed out and are not part of this account.</span>
          <button type="button" className="dp-btn dp-btn-sm" disabled={busy} onClick={() => void adopt()}>
            <UserPlus size={13} /> Add to This Account
          </button>
        </div>
      )}

      {suggestions.map((s) => (
        <div key={`${s.serverId}:${s.otherLogicalLibraryId}`} className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <span>
            Another device uses a Navidrome library named <strong>{s.otherLabel}</strong> that may be the same as <strong>{s.serverName}</strong> here.
          </span>
          <button type="button" className="dp-btn dp-btn-sm" disabled={busy} onClick={() => void link(s.serverId, s.otherLogicalLibraryId, s.otherLabel)}>
            <Link2 size={13} /> Link Libraries
          </button>
        </div>
      ))}

      {devices.length > 0 && (
        <details>
          <summary style={{ cursor: 'pointer', fontSize: '0.8rem' }}>
            <Smartphone size={13} /> Devices on this account ({devices.length})
          </summary>
          <div className="dp-stack" style={{ gap: '0.25rem', marginTop: '0.35rem' }}>
            {devices
              .slice()
              .sort((a, b) => String(b.lastUsedAt ?? '').localeCompare(String(a.lastUsedAt ?? '')))
              .map((d) => (
                <div key={d.deviceId} className="dp-row-between" style={{ fontSize: '0.78rem' }}>
                  <span>{describeMusicDeviceKey(d.deviceId, labels, localIds)}</span>
                  <span className="dp-muted">Last active {fmtWhen(d.lastUsedAt)}</span>
                </div>
              ))}
          </div>
          <div className="dp-muted" style={{ fontSize: '0.74rem', marginTop: '0.3rem' }}>
            History from signed-out or removed devices is kept. Renaming a device in Settings changes only its label.
          </div>
        </details>
      )}
    </div>
  );
};
