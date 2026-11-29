import React, { useMemo, useState } from 'react';
import { ExternalLink, Eye, Link2, NotebookPen, Plus, Unlink } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { getRelatedRecords } from '../../core/relationships';
import { createIndependentDailyNote } from '../../core/dailyNotes';
import { updateRecord } from '../../core/repository';
import { useOpenRecord } from './recordNavigation';
import type { EntityLink, LifeRecord, NotePayload } from '../../core/types';

const RELATION_OPTIONS: Array<{ value: EntityLink['relation']; label: string }> = [
  { value: 'attached_note', label: 'Note / Reference' },
  { value: 'mentions', label: 'Related / Mentions' },
  { value: 'depends_on', label: 'Depends On' },
  { value: 'parent', label: 'Parent / Container' },
  { value: 'scheduled_from', label: 'Scheduled From' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'expense', label: 'Expense' },
  { value: 'recipe', label: 'Recipe' },
  { value: 'supply', label: 'Supply' },
  { value: 'person', label: 'Person' },
  { value: 'asset', label: 'Asset' },
];

export const RelatedRecordsPanel: React.FC<{
  record: LifeRecord | null | undefined;
  title?: string;
  compact?: boolean;
  defaultNoteDateIso?: string;
  onNavigate?: () => void;
}> = ({ record, title = 'Related Records & Notes', compact = false, defaultNoteDateIso, onNavigate }) => {
  const { records, settings, activeDate, setInspectedRecordId, pushToast } = useApp();
  const openRecord = useOpenRecord();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [relation, setRelation] = useState<EntityLink['relation']>('mentions');
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [creatingNote, setCreatingNote] = useState(false);

  const related = useMemo(() => {
    if (!record) return [];
    return getRelatedRecords(record, records);
  }, [record, records]);

  const linkCandidates = useMemo(() => {
    if (!pickerOpen || !record) return [];
    const existingIds = new Set(related.map((r) => r.record.id));
    existingIds.add(record.id);
    const q = query.trim().toLowerCase();
    return records
      .filter((r) => {
        if (existingIds.has(r.id) || r.deletedAt) return false;
        if (!q) return true;
        return (
          r.title.toLowerCase().includes(q) ||
          r.type.replace(/_/g, ' ').includes(q) ||
          (r.tags ?? []).some((t) => t.toLowerCase().includes(q))
        );
      })
      .slice(0, 18);
  }, [pickerOpen, record, related, records, query]);

  if (!record) return null;

  const handleCreateLinkedNote = async (openAfter = true) => {
    if (creatingNote) return;
    setCreatingNote(true);
    try {
      const targetDate = defaultNoteDateIso || record.doDate || record.dueDate || activeDate;
      const noteTitle = newNoteTitle.trim() || `Note: ${record.title || record.type}`;
      const created = await createIndependentDailyNote(
        targetDate,
        noteTitle,
        {
          workspaceId: record.workspaceId,
          ownerProfileId: record.ownerProfileId ?? (settings.activeProfileId === 'all' ? null : settings.activeProfileId),
          sharedWithAll: record.sharedWithAll,
          sharedWithProfileIds: record.sharedWithProfileIds,
        },
        `Linked to ${record.type.replace(/_/g, ' ')}: **${record.title}**\n\n`
      );
      await updateRecord<NotePayload>(
        created.id,
        (cur) => ({
          ...cur,
          links: [
            ...(cur.links ?? []),
            { targetId: record.id, targetType: record.type, relation: 'attached_note', label: record.title },
          ],
        }),
        { skipUndo: true, skipRevision: true }
      );
      await updateRecord(
        record.id,
        (cur) => ({
          ...cur,
          links: [
            ...(cur.links ?? []).filter((l) => l.targetId !== created.id),
            { targetId: created.id, targetType: 'note', relation: 'attached_note', label: noteTitle },
          ],
        }),
        { undoLabel: `Linked note to "${record.title}"` }
      );
      setNewNoteTitle('');
      pushToast(`Created & linked note "${noteTitle}"`, { canUndo: true });
      if (openAfter) {
        onNavigate?.();
        openRecord(created);
      }
    } finally {
      setCreatingNote(false);
    }
  };

  const handleLinkExisting = async (target: LifeRecord) => {
    await updateRecord(
      record.id,
      (cur) => ({
        ...cur,
        links: [
          ...(cur.links ?? []).filter((l) => l.targetId !== target.id),
          { targetId: target.id, targetType: target.type, relation, label: target.title },
        ],
      }),
      { undoLabel: `Linked "${target.title}"` }
    );
    pushToast(`Linked "${target.title}"`, { canUndo: true });
    setQuery('');
    setPickerOpen(false);
  };

  const handleUnlink = async (target: LifeRecord, rel: string) => {
    if (rel === 'backlink') {
      await updateRecord(
        target.id,
        (cur) => ({
          ...cur,
          links: (cur.links ?? []).filter((l) => l.targetId !== record.id),
        }),
        { undoLabel: `Unlinked "${record.title}" from "${target.title}"` }
      );
    } else {
      await updateRecord(
        record.id,
        (cur) => ({
          ...cur,
          links: (cur.links ?? []).filter((l) => l.targetId !== target.id),
        }),
        { undoLabel: `Unlinked "${target.title}"` }
      );
    }
    pushToast(`Unlinked "${target.title}" (record kept intact)`, { canUndo: true });
  };

  return (
    <div
      className="dp-card dp-stack"
      style={{
        padding: compact ? 10 : 12,
        gap: 8,
        background: 'var(--dp-surface-2)',
      }}
    >
      <div className="dp-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Link2 size={14} aria-hidden="true" /> {title} ({related.length})
        </strong>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            disabled={creatingNote}
            onClick={() => void handleCreateLinkedNote(false)}
          >
            <NotebookPen size={13} aria-hidden="true" /> + Add Note
          </button>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => setPickerOpen((v) => !v)}
          >
            <Plus size={13} aria-hidden="true" /> {pickerOpen ? 'Close Linker' : 'Link Existing'}
          </button>
        </div>
      </div>

      {pickerOpen && (
        <div className="dp-card dp-stack" style={{ padding: 8, gap: 6, background: 'var(--dp-paper)' }}>
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="dp-input"
              style={{ flex: '1 1 160px', fontSize: '0.8rem', padding: '5px 8px' }}
              placeholder="Search notes, tasks, chores, recipes, events…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className="dp-select"
              aria-label="Link relation type"
              style={{ width: 'auto', fontSize: '0.8rem', padding: '5px 8px' }}
              value={relation}
              onChange={(e) => setRelation(e.target.value as EntityLink['relation'])}
            >
              {RELATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="dp-row" style={{ gap: 6 }}>
            <input
              type="text"
              className="dp-input"
              style={{ flex: 1, fontSize: '0.8rem', padding: '4px 8px' }}
              placeholder="Optional title for new linked note…"
              value={newNoteTitle}
              onChange={(e) => setNewNoteTitle(e.target.value)}
            />
            <button
              type="button"
              className="dp-btn dp-btn-sm dp-btn-primary"
              disabled={creatingNote}
              onClick={() => void handleCreateLinkedNote(true)}
            >
              Create & Open Note
            </button>
          </div>
          <div className="dp-stack" style={{ maxHeight: 170, overflowY: 'auto', gap: 4 }}>
            {linkCandidates.length === 0 ? (
              <span className="dp-muted" style={{ fontSize: '0.78rem' }}>No matching records to link.</span>
            ) : (
              linkCandidates.map((cand) => (
                <div key={cand.id} className="dp-between" style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid var(--dp-border)' }}>
                  <span style={{ fontSize: '0.8rem' }}>
                    <span className="dp-pill" style={{ marginInlineEnd: 6 }}>{cand.type.replace(/_/g, ' ')}</span>
                    {cand.title || '(Untitled)'}
                  </span>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => void handleLinkExisting(cand)}
                  >
                    Link
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {related.length === 0 ? (
        <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
          No linked records yet. Attach a note or connect any task, event, goal, receipt, or recipe.
        </span>
      ) : (
        <div className="dp-stack" style={{ gap: 5 }}>
          {related.map(({ record: target, relation: rel }) => (
            <div
              key={`${target.id}-${rel}`}
              className="dp-between"
              style={{
                padding: '5px 8px',
                borderRadius: 6,
                background: 'var(--dp-paper)',
                border: '1px solid var(--dp-border)',
                gap: 6,
                flexWrap: 'wrap',
              }}
            >
              <div className="dp-row" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                <span className="dp-pill" style={{ fontSize: '0.7rem' }}>{target.type.replace(/_/g, ' ')}</span>
                <span style={{ fontSize: '0.82rem', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {target.title || '(Untitled)'}
                </span>
                <span className="dp-muted" style={{ fontSize: '0.72rem' }}>
                  ({rel === 'backlink' ? 'linked here' : rel.replace(/_/g, ' ')})
                </span>
              </div>
              <div className="dp-row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  aria-label={`Inspect ${target.title || target.type}`}
                  onClick={() => setInspectedRecordId(target.id)}
                >
                  <Eye size={12} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  aria-label={`Open ${target.title || target.type}`}
                  onClick={() => {
                    onNavigate?.();
                    openRecord(target);
                  }}
                >
                  <ExternalLink size={12} aria-hidden="true" /> Open
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  aria-label={`Unlink ${target.title || target.type}`}
                  title="Remove link (keeps target record)"
                  onClick={() => void handleUnlink(target, rel)}
                >
                  <Unlink size={12} aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
