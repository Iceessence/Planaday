import React from 'react';
import { Check, ExternalLink, RotateCcw, Star, X } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { useRecordById } from '../../core/queries';
import { isRecordReadOnly } from '../../core/recordVisibility';
import { updateRecord } from '../../core/repository';
import { completeActionAtomically } from '../../core/planActions';
import { ModalDialog } from './ModalDialog';
import { RelatedRecordsPanel } from './RelatedRecordsPanel';
import { useOpenRecord } from './recordNavigation';
import type { LifeRecord } from '../../core/types';
import { completionKindOf, completionToast, newOperationId } from '../../core/completionFeedback';

export const RecordInspector: React.FC = () => {
  const { inspectedRecordId, setInspectedRecordId, logicalToday, pushToast } = useApp();
  const record = useRecordById(inspectedRecordId) as LifeRecord | null;
  const openRecord = useOpenRecord();

  if (!inspectedRecordId || !record) return null;

  const isActionable = record.type === 'task' || record.type === 'chore';
  const rawPayload = (record.payload ?? {}) as Record<string, unknown>;
  const noteBody =
    record.type === 'note'
      ? String(rawPayload.content ?? '')
      : typeof rawPayload.notes === 'string'
        ? rawPayload.notes
        : typeof rawPayload.description === 'string'
          ? rawPayload.description
          : '';

  return (
    <ModalDialog
      open
      sheet
      onClose={() => setInspectedRecordId(null)}
      title={record.title || `${record.type.replace(/_/g, ' ')} details`}
      footer={
        <div className="dp-between" style={{ width: '100%', gap: 8, flexWrap: 'wrap' }}>
          {!isRecordReadOnly(record) && <div className="dp-row" style={{ gap: 6 }}>
            {isActionable && (
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                onClick={async () => {
                  const operationId = newOperationId();
                  const completing = record.type === 'chore' || record.status !== 'done';
                  const result = await completeActionAtomically(record.id, { completedDateIso: logicalToday, operationId });
                  if (result && !result.ok) { pushToast('Could not complete this item. Try again.', { tone: 'warn' }); return; }
                  const feedback = completionToast(completionKindOf(record.type), completing, operationId);
                  pushToast(feedback.message, feedback.options);
                }}
              >
                {record.status === 'done' ? <RotateCcw size={13} /> : <Check size={13} />}
                {record.type === 'chore' ? 'Complete Chore' : record.status === 'done' ? 'Reopen Task' : 'Mark Done'}
              </button>
            )}
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={async () => {
                await updateRecord(record.id, (c) => ({ ...c, isImportant: !c.isImportant }), {
                  undoLabel: `Toggled importance on "${record.title}"`,
                });
              }}
            >
              <Star size={13} /> {record.isImportant ? 'Important' : 'Mark Important'}
            </button>
          </div>}
          <div className="dp-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="dp-btn dp-btn-sm dp-btn-primary"
              onClick={() => {
                setInspectedRecordId(null);
                openRecord(record);
              }}
            >
              <ExternalLink size={13} /> Open in Full Module
            </button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setInspectedRecordId(null)}>
              <X size={13} /> Close
            </button>
          </div>
        </div>
      }
    >
      <div className="dp-stack" style={{ gap: 12 }}>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="dp-pill">{record.type.replace(/_/g, ' ')}</span>
          <span className="dp-pill">Status: {record.status}</span>
          {record.doDate && <span className="dp-pill">Do: {record.doDate}</span>}
          {record.dueDate && <span className="dp-pill">Due: {record.dueDate}</span>}
          {record.category && <span className="dp-pill">{record.category}</span>}
          {record.priority && record.priority !== 'none' && <span className="dp-pill">Priority: {record.priority}</span>}
        </div>

        {noteBody && (
          <div
            className="dp-card"
            style={{
              padding: 10,
              background: 'var(--dp-surface-2)',
              whiteSpace: 'pre-wrap',
              maxHeight: 200,
              overflowY: 'auto',
              fontSize: '0.86rem',
            }}
          >
            {noteBody.slice(0, 1200)}
            {noteBody.length > 1200 ? '…' : ''}
          </div>
        )}

        <RelatedRecordsPanel record={record} onNavigate={() => setInspectedRecordId(null)} />
      </div>
    </ModalDialog>
  );
};
