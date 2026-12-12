// Prompt 2.0: review screens for the two recovery holds.
// - KI-114-1: restored alarm changes that were waiting to sync are held until a person decides what happens to them.
// - KI-114-2: items whose stored data is damaged are kept apart from the planner views; queued changes the server would
//   refuse are held so they cannot block the rest of the sync queue.
// Nothing here deletes data silently: every action keeps what it replaces in History first.
import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useActionConfirmation } from '../Common/ActionConfirmation';
import { useApp } from '../../core/AppContext';
import { db } from '../../core/db';
import {
  describeAlarmRecovery,
  listAlarmRecoveries,
  reviewRecoveredAlarm,
  type AlarmRecoveryChoice,
  type AlarmRecoveryItem,
} from '../../core/alarmRecovery';
import { pendingOperationIssue, summarizeRecordIssue } from '../../core/recordValidation';
import { moveDamagedRecordToTrash, repairDamagedRecord, resolveHeldOperation, REPAIR_REVISION_LABEL } from '../../core/repository';
import { SYNC_INVALID_REVISION_LABEL } from '../../core/sync';

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'The action could not be completed.');

function formatWhen(value: string | null | undefined): string {
  if (!value || !Number.isFinite(Date.parse(value))) return 'unknown time';
  return new Date(value).toLocaleString();
}

const choiceLabel: Record<'original' | 'disabled', string> = {
  original: 'Restore as it was',
  disabled: 'Restore switched off',
};

function AlarmRecoveryRow({ item }: { item: AlarmRecoveryItem }) {
  const { triggerSyncNow, pushToast, settings } = useApp();
  const askToConfirm = useActionConfirmation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmServer, setConfirmServer] = useState(false);
  const usesServer = settings.operatingMode === 'docker-sync';

  const decide = async (choice: AlarmRecoveryChoice) => {
    if (choice === 'discard' && !await askToConfirm({
      title: 'Discard restored alarm change?',
      message: 'The alarm on this device stays switched off. This change will be removed from the sync queue.',
      confirmLabel: 'Discard change',
    })) return;
    setBusy(true);
    setError('');
    try {
      await reviewRecoveredAlarm(item.opId, choice, confirmServer);
      if (choice === 'original' || choice === 'disabled') {
        pushToast(usesServer ? 'Approved. The alarm change will be sent with the next sync.' : 'The restored alarm was applied on this device.');
        if (usesServer) void triggerSyncNow().catch(() => undefined);
      } else if (choice === 'discard') {
        pushToast('Restored alarm change discarded.');
      } else {
        pushToast('The restored alarm change stays held.');
      }
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const original = item.original;
  return (
    <li className="dp-stack" data-testid="alarm-recovery-item" style={{ gap: 6, padding: 10, background: 'var(--dp-surface-2)', borderRadius: 8, listStyle: 'none' }}>
      <strong>{item.title}</strong>
      <span className="dp-muted" style={{ fontSize: '0.84rem' }}>
        {item.deletes
          ? 'The backup contained an unsent deletion of this alarm.'
          : original
            ? `In the backup: ${original.time}, ${original.schedule}, ${original.enabled ? 'switched on' : 'switched off'}.`
            : 'The backup contained an unsent change to this alarm.'}
        {' '}Change made {formatWhen(item.createdAt)}{item.restoredAt ? `, restored ${formatWhen(item.restoredAt)}` : ''}.
        {item.importedLocally ? ' The alarm was added to this device switched off.' : ' The alarm already on this device was left unchanged.'}
      </span>
      <span className="dp-pill" style={{ alignSelf: 'flex-start' }}>
        {item.status === 'held' ? 'Held: waiting for your decision'
          : item.status === 'sending' ? 'Being sent'
            : `Approved: ${choiceLabel[item.choice ?? 'original']} (sent with the next sync)`}
      </span>
      {item.problem && <span role="alert" style={{ color: 'var(--dp-warn)' }}>{item.problem}</span>}
      {item.needsServerConfirmation && item.status === 'held' && (
        <label className="dp-row" style={{ gap: 6 }}>
          <input type="checkbox" checked={confirmServer} onChange={event => setConfirmServer(event.target.checked)} />
          <span>This change was made for a different sync server. Send it to the server this device uses now.</span>
        </label>
      )}
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {item.deletes ? (
          <button type="button" className="dp-btn dp-btn-sm" disabled={busy || item.status !== 'held'} onClick={() => void decide('original')}>
            Apply the restored deletion
          </button>
        ) : (
          <>
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={busy || item.status !== 'held'} onClick={() => void decide('original')}>
              {original?.enabled ? 'Restore as it was (switched on)' : 'Restore as it was'}
            </button>
            <button type="button" className="dp-btn dp-btn-sm" disabled={busy || item.status !== 'held'} onClick={() => void decide('disabled')}>
              Restore switched off
            </button>
          </>
        )}
        <button type="button" className="dp-btn dp-btn-sm" disabled={busy || item.status === 'held'} onClick={() => void decide('hold')}>
          Keep held
        </button>
        <button type="button" className="dp-btn dp-btn-sm" disabled={busy} onClick={() => void decide('discard')}>
          Discard restored change
        </button>
      </div>
      {error && <span role="alert" style={{ color: 'var(--dp-danger, #b42318)' }}>{error}</span>}
    </li>
  );
}

/** Settings → 3-Mode Sync & Storage: restored alarm changes waiting for a decision. Hidden when there are none. */
export const AlarmRecoveryPanel: React.FC = () => {
  const { settings } = useApp();
  const ops = useLiveQuery(() => listAlarmRecoveries(), []);
  const items = useMemo(() => (ops ?? []).map(op => describeAlarmRecovery(op, settings)), [ops, settings]);
  if (!items.length) return null;
  return (
    <div className="dp-card dp-stack" data-testid="alarm-recovery-panel" style={{ borderColor: 'var(--dp-warn)' }}>
      <h4 style={{ margin: 0 }}>Restored alarm changes ({items.length}) — your decision needed</h4>
      <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
        A backup you restored contained alarm changes that had not been sent yet. They are held: nothing was switched on,
        rung or sent. <strong>Restore as it was</strong> applies the alarm exactly as in the backup, on this device and,
        after sync, on your other devices. <strong>Restore switched off</strong> keeps its settings but leaves it off
        everywhere. <strong>Keep held</strong> leaves the decision for later; held changes stay held after restarts.
        <strong> Discard</strong> drops only the pending change; alarms restored to this device are kept (switched off).
        A change is refused if the alarm was deleted or changed on another device since the backup.
      </p>
      <ul className="dp-stack" style={{ margin: 0, padding: 0, gap: 8 }}>
        {items.map(item => <AlarmRecoveryRow key={item.opId} item={item} />)}
      </ul>
    </div>
  );
};

/** Settings → 3-Mode Sync & Storage: damaged items, held queued changes and damaged copies received from sync. */
export const RecordRepairPanel: React.FC = () => {
  const { recordsNeedingRepair, logicalToday, pushToast } = useApp();
  const askToConfirm = useActionConfirmation();
  const heldOps = useLiveQuery(async () => (await db.outbox.toArray())
    .filter(op => !op.alarmRecovery)
    .map(op => ({ op, issue: pendingOperationIssue(op) }))
    .filter((entry): entry is { op: typeof entry.op; issue: string } => Boolean(entry.issue)), []) ?? [];
  const preserved = useLiveQuery(async () => (await db.revisions
    .filter(rev => rev.label === SYNC_INVALID_REVISION_LABEL || rev.label === REPAIR_REVISION_LABEL)
    .toArray()).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), []) ?? [];
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const run = async (key: string, action: () => Promise<unknown>, done: string, confirmation?: Parameters<typeof askToConfirm>[0]) => {
    if (confirmation && !await askToConfirm(confirmation)) return;
    setBusy(key);
    setError('');
    try {
      await action();
      pushToast(done);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy('');
    }
  };

  const receivedDamaged = preserved.filter(rev => rev.label === SYNC_INVALID_REVISION_LABEL);
  const keptBeforeRepair = preserved.filter(rev => rev.label === REPAIR_REVISION_LABEL);
  const nothing = !recordsNeedingRepair.length && !heldOps.length && !receivedDamaged.length;

  return (
    <div className="dp-card dp-stack" data-testid="record-repair-panel" style={nothing ? undefined : { borderColor: 'var(--dp-warn)' }}>
      <h4 style={{ margin: 0 }}>Damaged items &amp; held sync changes</h4>
      {nothing ? (
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>No damaged items or held changes on this device.</p>
      ) : (
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
          Items whose stored data is damaged are kept apart so the rest of Planaday keeps working. They were not deleted.
          <strong> Repair</strong> fixes only the damaged fields (for example a missing due date becomes today) and keeps
          the damaged original in History. Only identifiers and the problem are shown here, never the item's contents.
        </p>
      )}
      {error && <span role="alert" style={{ color: 'var(--dp-danger, #b42318)' }}>{error}</span>}

      {recordsNeedingRepair.length > 0 && (
        <div className="dp-stack" style={{ gap: 6 }}>
          <strong>Kept apart ({recordsNeedingRepair.length})</strong>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {recordsNeedingRepair.map(({ record, issue }, index) => {
              const summary = summarizeRecordIssue(record, issue);
              const key = `${summary.id}:${index}`;
              return (
                <li key={key} data-testid="damaged-record" style={{ marginBottom: 6 }}>
                  <span>{summary.type} <code>{summary.id}</code>: {issue}</span>
                  <div className="dp-row" style={{ gap: 6, marginTop: 4 }}>
                    <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={Boolean(busy)}
                      onClick={() => void run(key, () => repairDamagedRecord(summary.id, logicalToday), 'Item repaired. The damaged original is kept in History.')}>
                      Repair
                    </button>
                    <button type="button" className="dp-btn dp-btn-sm" disabled={Boolean(busy)}
                      onClick={() => void run(key, () => moveDamagedRecordToTrash(summary.id, logicalToday), 'Moved to Trash. The damaged original is kept in History.',
                        { title: 'Move damaged item to Trash?', confirmLabel: 'Move to Trash',
                          message: 'You can restore this item from Trash. Its damaged original is kept in History.' })}>
                      Move to Trash
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {heldOps.length > 0 && (
        <div className="dp-stack" style={{ gap: 6 }}>
          <strong>Held sync changes ({heldOps.length})</strong>
          <span className="dp-muted" style={{ fontSize: '0.84rem' }}>
            The server would refuse these queued changes, so they are held and the rest of the queue syncs normally.
          </span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {heldOps.map(({ op, issue }) => (
              <li key={String(op.opId)} data-testid="held-operation" style={{ marginBottom: 6 }}>
                <span><code>{typeof op.recordId === 'string' ? op.recordId : '(missing identifier)'}</code>: {issue} Queued {formatWhen(op.createdAt)}.</span>
                <div className="dp-row" style={{ gap: 6, marginTop: 4 }}>
                  <button type="button" className="dp-btn dp-btn-sm" disabled={Boolean(busy)}
                    onClick={() => void run(String(op.opId), () => resolveHeldOperation(op.opId, 'send-local'), "This device's current copy will be sent instead.")}>
                    Send this device's copy instead
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" disabled={Boolean(busy)}
                    onClick={() => void run(String(op.opId), () => resolveHeldOperation(op.opId, 'discard'), 'Held change removed from the queue and kept in History.',
                      { title: 'Discard held sync change?', confirmLabel: 'Discard held change',
                        message: 'The change will be removed from the sync queue and kept in History.' })}>
                    Discard held change
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {receivedDamaged.length > 0 && (
        <div className="dp-stack" style={{ gap: 4 }}>
          <strong>Damaged copies received from sync ({receivedDamaged.length})</strong>
          <span className="dp-muted" style={{ fontSize: '0.84rem' }}>
            Another device sent copies this device could not use. This device kept its own version; the received copies are
            preserved in History for each item.
          </span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {receivedDamaged.slice(0, 20).map(rev => <li key={rev.id}><code>{rev.recordId}</code>, received {formatWhen(rev.timestamp)}</li>)}
          </ul>
        </div>
      )}
      {keptBeforeRepair.length > 0 && (
        <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
          {keptBeforeRepair.length} original(s) kept in History from earlier repairs.
        </span>
      )}
    </div>
  );
};
