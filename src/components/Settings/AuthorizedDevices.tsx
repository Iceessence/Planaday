import React, { useState } from 'react';
import { ModalDialog } from '../Common/ModalDialog';

export interface DeviceSignIn {
  tokenId: string;
  userId?: string;
  deviceId: string;
  label: string;
  role: string;
  createdAt: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
}

interface Props {
  devices: DeviceSignIn[];
  currentTokenId: string;
  canRemove: boolean;
  busy: boolean;
  onAction: (action: 'revoke' | 'remove', device: DeviceSignIn) => Promise<boolean>;
}

export function AuthorizedDevices({ devices, currentTokenId, canRemove, busy, onAction }: Props) {
  const [showRevoked, setShowRevoked] = useState(false);
  const [removeTokenId, setRemoveTokenId] = useState<string>();
  const toRemove = devices.find(({ tokenId }) => tokenId === removeTokenId && tokenId !== currentTokenId);
  const groups = new Map<string, DeviceSignIn[]>();
  const activeCount = devices.filter((device) => !device.revokedAt).length;
  const revokedCount = devices.length - activeCount;
  for (const device of devices) {
    if (device.revokedAt && !showRevoked) continue;
    const key = device.userId ? JSON.stringify([device.userId, device.deviceId]) : device.tokenId;
    const group = groups.get(key);
    if (group) group.push(device);
    else groups.set(key, [device]);
  }

  const rows = (group: DeviceSignIn[]) => group.map((device) => (
    <div key={device.tokenId} className="dp-between" style={{ padding: '6px 8px', gap: 6, flexWrap: 'wrap' }}>
      <div>
        <strong>{device.label}</strong> <span className="dp-pill">{device.role}</span>{' '}
        <span className="dp-muted">({device.deviceId})</span>
        {device.tokenId === currentTokenId && <span className="dp-pill highlight">This sign-in</span>}
        {device.revokedAt && <span className="dp-muted"> · Revoked</span>}
        <div className="dp-muted">
          Created {new Date(device.createdAt).toLocaleString()} · {device.lastUsedAt
            ? `Last used ${new Date(device.lastUsedAt).toLocaleString()}` : 'Never used'}
        </div>
      </div>
      <div className="dp-row" style={{ gap: 6 }}>
        {!device.revokedAt && (
          <button type="button" className="dp-btn dp-btn-danger dp-btn-sm" disabled={busy}
            onClick={() => void onAction('revoke', device)}>Revoke</button>
        )}
        {canRemove && device.tokenId !== currentTokenId && (
          <button type="button" className="dp-btn dp-btn-sm" disabled={busy}
            onClick={() => setRemoveTokenId(device.tokenId)}>Remove from list</button>
        )}
      </div>
    </div>
  ));

  return (
    <div className="dp-stack" style={{ gap: 4, fontSize: '0.8rem' }}>
      <div className="dp-between" style={{ gap: 6, flexWrap: 'wrap' }}>
        <strong>Authorized Devices ({activeCount} active sign-ins)</strong>
        {revokedCount > 0 && (
          <button type="button" className="dp-btn dp-btn-sm" aria-pressed={showRevoked}
            onClick={() => setShowRevoked(!showRevoked)}>
            {showRevoked ? 'Hide revoked' : `Show revoked (${revokedCount})`}
          </button>
        )}
      </div>
      {!canRemove && <span className="dp-muted">Update the Planaday server to remove individual sign-ins from this list.</span>}
      {Array.from(groups, ([key, group]) => {
        const current = group.find(({ tokenId }) => tokenId === currentTokenId);
        const representative = current ?? group[0];
        const style = { border: '1px solid var(--dp-border)', borderRadius: 6 };
        if (group.length === 1) return <div key={key} style={style}>{rows(group)}</div>;
        return (
          <details key={key} style={style}>
            <summary style={{ padding: '6px 8px', cursor: 'pointer' }}>
              <strong>{representative.label}</strong> <span className="dp-muted">({representative.deviceId}) · {group.length} sign-ins</span>
              {current && <span className="dp-pill highlight">Includes this sign-in</span>}
            </summary>
            {rows(group)}
          </details>
        );
      })}
      <ModalDialog open={canRemove && Boolean(toRemove)} dismissible={!busy} onClose={() => { if (!busy) setRemoveTokenId(undefined); }}
        title="Remove device sign-in?">
        {toRemove && (
          <div className="dp-stack">
            <p>Remove the sign-in for {toRemove.label} ({toRemove.deviceId}) created {new Date(toRemove.createdAt).toLocaleString()}?</p>
            {!toRemove.revokedAt && <p>This also revokes server access for this sign-in. The device can sign in again.</p>}
            <div className="dp-row" style={{ justifyContent: 'flex-end', gap: 6 }}>
              <button type="button" className="dp-btn" disabled={busy} onClick={() => setRemoveTokenId(undefined)}>Cancel</button>
              <button type="button" className="dp-btn dp-btn-danger" disabled={busy} onClick={async () => {
                if (await onAction('remove', toRemove)) setRemoveTokenId(undefined);
              }}>Remove sign-in</button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
