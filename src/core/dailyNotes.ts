import { db } from './db';
import { isRecordVisibleForProfile } from './recordVisibility';
import { createRecord, updateRecord } from './repository';
import type { DiaryPayload, EntityLink, LifeRecord, NotePayload, TaskPayload } from './types';

export type DailyNoteCategory = NonNullable<NotePayload['dailyCategory']>;
export const DAILY_NOTES_MODES = [
  ['journal', 'Daily journal'],
  ['independent', 'Independent notes'],
  ['both', 'Journal and independent notes'],
] as const;

export const DAILY_NOTE_CATEGORIES: Array<{ id: DailyNoteCategory; label: string; emoji: string }> = [
  { id: 'daily_specific', label: 'Daily-Specific', emoji: '📅' },
  { id: 'general_knowledge', label: 'General Knowledge', emoji: '📚' },
  { id: 'ideas', label: 'Ideas', emoji: '💡' },
  { id: 'reminders', label: 'Reminders', emoji: '📌' },
  { id: 'research', label: 'Research', emoji: '🔬' },
  { id: 'uncategorized', label: 'Uncategorized', emoji: '📝' },
];

export function isDailyArchiveNote(rec: LifeRecord): rec is LifeRecord<NotePayload> {
  if (rec.type !== 'note' || rec.deletedAt) return false;
  const p = rec.payload as NotePayload | undefined;
  return Boolean(p?.isDailyNote || notePlannerDates(p).length);
}

export function notePlannerDates(payload: NotePayload | undefined): string[] {
  return [...new Set([payload?.sourcePlannerDate, payload?.writtenForDate,
    ...(Array.isArray(payload?.touchedDates) ? payload.touchedDates : [])]
    .filter((date): date is string => typeof date === 'string' && date.length > 0))];
}

/**
 * Finds the single canonical Daily Note record for a given YYYY-MM-DD date.
 * Guarantees Today Spread and Notes → Daily Notes Archive reference the EXACT same record ID (zero duplication).
 */
export function findCanonicalDailyNote(
  records: LifeRecord[],
  dateIso: string
): LifeRecord<NotePayload> | undefined {
  const candidates = records.filter(
    (r): r is LifeRecord<NotePayload> =>
      r.type === 'note' &&
      !r.deletedAt &&
      r.status !== 'archived' &&
      !r.payload?.archived &&
      Boolean(r.payload?.isDailyNote) &&
      r.payload.dailyRole !== 'independent' &&
      (r.payload.sourcePlannerDate === dateIso || r.payload.writtenForDate === dateIso)
  );
  if (candidates.length === 0) return undefined;
  // Prefer the oldest/primary canonical daily scratchpad for that date
  return candidates.sort((a, b) =>
    Number(b.payload.dailyRole === 'journal') - Number(a.payload.dailyRole === 'journal') ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  )[0];
}

export function canonicalDailyJournalId(
  workspaceId: string,
  ownerProfileId: string | null | undefined,
  dateIso: string
): string {
  const scope = ownerProfileId && ownerProfileId !== 'all' ? ownerProfileId : 'shared';
  return `journal_${workspaceId}_${scope}_${dateIso}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function canonicalPeriodReflectionId(
  workspaceId: string,
  ownerProfileId: string | null | undefined,
  periodKey: string
): string {
  const scope = ownerProfileId && ownerProfileId !== 'all' ? ownerProfileId : 'shared';
  return `prefl_${workspaceId}_${scope}_${periodKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function getNotesForPlannerDate(records: LifeRecord[], dateIso: string): Array<LifeRecord<NotePayload>> {
  return records
    .filter(
      (r): r is LifeRecord<NotePayload> =>
        r.type === 'note' &&
        !r.deletedAt &&
        notePlannerDates(r.payload).includes(dateIso)
    )
    .sort((a, b) => {
      const oa = a.payload.dailySortOrderByDate?.[dateIso] ?? Number.MAX_SAFE_INTEGER;
      const ob = b.payload.dailySortOrderByDate?.[dateIso] ?? Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      return (
        Number(Boolean(b.payload.pinned)) - Number(Boolean(a.payload.pinned)) ||
        Number(Boolean(b.payload.favorite)) - Number(Boolean(a.payload.favorite)) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.id.localeCompare(b.id)
      );
    });
}

export async function reorderDailyNotesForDate(dateIso: string, orderedNoteIds: string[]): Promise<void> {
  for (let i = 0; i < orderedNoteIds.length; i++) {
    const id = orderedNoteIds[i];
    await updateRecord<NotePayload>(
      id,
      (cur) => ({
        ...cur,
        payload: {
          ...cur.payload,
          dailySortOrderByDate: {
            ...(cur.payload.dailySortOrderByDate ?? {}),
            [dateIso]: i,
          },
        },
      }),
      { skipUndo: true, skipRevision: true }
    );
  }
}

interface DailyNoteOptions {
  id?: string;
  title?: string;
  dailyCategory?: DailyNoteCategory;
  notebookId?: string;
  diaryRecordId?: string | null;
  periodKey?: string;
  workspaceId?: string;
  ownerProfileId?: string | null;
  sharedWithAll?: boolean;
  sharedWithProfileIds?: string[];
  assigneeId?: string | null;
}

export function createIndependentDailyNote(dateIso: string, title: string, opts: DailyNoteOptions = {}, content = '') {
  return createDatedNote(dateIso, content, 'independent', { ...opts, title });
}

export function moveNoteToDate(payload: NotePayload, date: string): NotePayload {
  if (payload.dailyRole !== 'independent') return { ...payload, writtenForDate: date };
  const otherDates = (payload.touchedDates ?? []).filter(day => day !== payload.sourcePlannerDate && day !== payload.writtenForDate);
  return { ...payload, writtenForDate: date, sourcePlannerDate: date, touchedDates: [...new Set([...otherDates, date])] };
}

export function duplicateNote(note: LifeRecord<NotePayload>): Promise<LifeRecord<NotePayload>> {
  return createRecord('note', `${note.title} (copy)`, {
    ...note.payload,
    archived: false,
    dailyRole: note.payload.isDailyNote || note.payload.dailyRole ? 'independent' : undefined,
  } satisfies NotePayload, {
    workspaceId: note.workspaceId,
    ownerProfileId: note.ownerProfileId ?? null,
    sharedWithAll: note.sharedWithAll,
    sharedWithProfileIds: note.sharedWithProfileIds,
    assigneeId: note.assigneeId,
    category: note.category,
    color: note.color,
    tags: note.tags,
    links: note.links,
  });
}

export function getOrCreateDailyJournal(
  dateIso: string,
  scope: { workspaceId: string; profileId: string },
  initialContent?: string,
  options: Pick<DailyNoteOptions, 'diaryRecordId'> = {}
): Promise<{ note: LifeRecord<NotePayload>; created: boolean }> {
  // The read and first write share an IndexedDB transaction across tabs, using deterministic canonical IDs
  // to prevent two offline devices from generating split daily journals on sync.
  return db.transaction('rw', [db.settings, db.records, db.outbox, db.revisions, db.undoStack, db.redoStack], async () => {
    const ownerProfileId = scope.profileId === 'all' ? null : scope.profileId;
    const canonicalId = canonicalDailyJournalId(scope.workspaceId, ownerProfileId, dateIso);
    const directCanon = (await db.records.get(canonicalId)) as LifeRecord<NotePayload> | undefined;
    if (directCanon && !directCanon.deletedAt && directCanon.status !== 'archived' && !directCanon.payload?.archived) {
      return { note: directCanon, created: false };
    }
    const rows = await db.records.where('[workspaceId+type]').equals([scope.workspaceId, 'note']).toArray();
    const existing = findCanonicalDailyNote(rows.filter(row => isRecordVisibleForProfile(row, scope.profileId)), dateIso);
    if (existing) return { note: existing, created: false };
    const hasMatchingDiary = (row: LifeRecord) => row.type === 'diary' && row.workspaceId === scope.workspaceId &&
      !row.deletedAt && row.payload?.date === dateIso && isRecordVisibleForProfile(row, scope.profileId);
    const explicitDiary = options.diaryRecordId ? await db.records.get(options.diaryRecordId) : undefined;
    let legacyDiary = explicitDiary && hasMatchingDiary(explicitDiary) ? explicitDiary : undefined;
    if (!legacyDiary && initialContent === undefined) {
      const diaries = await db.records.where('[workspaceId+type]').equals([scope.workspaceId, 'diary'])
        .filter(row => hasMatchingDiary(row) && Boolean(row.payload.dailyNotes)).toArray();
      legacyDiary = diaries.find(row => (row.ownerProfileId ?? null) === ownerProfileId) ?? diaries[0];
    }
    const targetOwner = legacyDiary ? legacyDiary.ownerProfileId ?? null : ownerProfileId;
    const resolvedCanonicalId = canonicalDailyJournalId(scope.workspaceId, targetOwner, dateIso);
    const existingResolved = await db.records.get(resolvedCanonicalId) as LifeRecord<NotePayload> | undefined;
    if (existingResolved && !existingResolved.deletedAt) {
      return { note: existingResolved, created: false };
    }
    const note = await createDatedNote(dateIso, initialContent ?? legacyDiary?.payload.dailyNotes ?? '', 'journal', {
      id: resolvedCanonicalId,
      diaryRecordId: legacyDiary?.id,
      workspaceId: scope.workspaceId,
      ownerProfileId: targetOwner,
      sharedWithAll: legacyDiary?.sharedWithAll,
      sharedWithProfileIds: legacyDiary?.sharedWithProfileIds,
      assigneeId: legacyDiary?.assigneeId,
    });
    return { note, created: true };
  });
}

/**
 * Updates the existing canonical Daily Note for `dateIso` or creates it once — never duplicates records!
 */
export async function upsertCanonicalDailyNote(
  records: LifeRecord[],
  dateIso: string,
  content: string,
  opts?: DailyNoteOptions
): Promise<LifeRecord<NotePayload>> {
  const existing = findCanonicalDailyNote(records, dateIso);
  if (existing) {
    const updated = await updateRecord<NotePayload>(
      existing.id,
      (cur) => {
        const nextLinks = [...(cur.links ?? [])];
        if (opts?.diaryRecordId && !nextLinks.some((l) => l.targetId === opts.diaryRecordId)) {
          nextLinks.push({
            targetId: opts.diaryRecordId,
            targetType: 'diary',
            relation: 'daily_source',
            label: `Daily Planner ${dateIso}`,
          });
        }
        return {
          ...cur,
          title: opts?.title ?? cur.title,
          links: nextLinks,
          payload: {
            ...cur.payload,
            content,
            isDailyNote: true,
            dailyRole: 'journal',
            sourcePlannerDate: cur.payload.sourcePlannerDate || dateIso,
            writtenForDate: cur.payload.writtenForDate || dateIso,
            dailyCategory: opts?.dailyCategory ?? cur.payload.dailyCategory ?? 'daily_specific',
            notebookId: opts?.notebookId ?? cur.payload.notebookId ?? 'nb_personal',
            touchedDates: Array.from(new Set([...(cur.payload.touchedDates ?? []), dateIso])),
          },
        };
      },
      { skipUndo: true, skipRevision: true }
    );
    return updated ?? existing;
  }

  return createDatedNote(dateIso, content, 'journal', opts);
}

function createDatedNote(dateIso: string, content: string, dailyRole: 'journal' | 'independent', opts?: DailyNoteOptions) {
  const initialLinks: EntityLink[] = opts?.diaryRecordId
    ? [{ targetId: opts.diaryRecordId, targetType: 'diary', relation: 'daily_source', label: `Daily Planner ${dateIso}` }]
    : [];

  return createRecord<NotePayload>(
    'note',
    opts?.title || `Daily Note — ${dateIso}`,
    {
      notebookId: opts?.notebookId || 'nb_personal',
      writtenForDate: dateIso,
      sourcePlannerDate: dateIso,
      isDailyNote: true,
      dailyRole,
      dailyCategory: opts?.dailyCategory ?? 'daily_specific',
      periodKey: opts?.periodKey,
      content,
      citations: [],
      attachmentBlobIds: [],
      voiceMemoBlobIds: [],
      touchedDates: [dateIso],
    },
    {
      id: opts?.id,
      category: 'Daily Notes',
      workspaceId: opts?.workspaceId,
      ownerProfileId: opts?.ownerProfileId,
      sharedWithAll: opts?.sharedWithAll,
      sharedWithProfileIds: opts?.sharedWithProfileIds,
      assigneeId: opts?.assigneeId,
      tags: ['daily-note'],
      links: initialLinks,
    },
    { skipUndo: dailyRole === 'journal' }
  );
}

/**
 * Converts or promotes a Daily Note into a Task, Project, Diary reflection, or Permanent Knowledge Note
 * while preserving the original note and creating automatic bidirectional EntityLink backlinks!
 */
export async function convertDailyNoteToTarget(
  note: LifeRecord<NotePayload>,
  target: 'task' | 'project' | 'diary' | 'permanent_knowledge',
  existingRecords: LifeRecord[],
  opts?: { notebookId?: string }
): Promise<{ createdOrUpdated: LifeRecord; summary: string }> {
  const dateIso = note.payload.sourcePlannerDate || note.payload.writtenForDate || new Date().toISOString().slice(0, 10);
  // A conversion copies authored content. Keep the source audience even when
  // the action is invoked from an all-profiles view.
  const sharing = {
    workspaceId: note.workspaceId,
    ownerProfileId: note.ownerProfileId ?? null,
    sharedWithAll: note.sharedWithAll ?? false,
    sharedWithProfileIds: note.sharedWithProfileIds ?? [],
    assigneeId: note.assigneeId ?? null,
  };
  const sameAudience = (target: LifeRecord<DiaryPayload>) =>
    target.workspaceId === sharing.workspaceId &&
    (target.ownerProfileId ?? null) === sharing.ownerProfileId &&
    Boolean(target.sharedWithAll) === sharing.sharedWithAll &&
    (target.assigneeId ?? null) === sharing.assigneeId &&
    new Set(target.sharedWithProfileIds ?? []).size === new Set(sharing.sharedWithProfileIds).size &&
    (target.sharedWithProfileIds ?? []).every(id => sharing.sharedWithProfileIds.includes(id));

  const appendBacklink = async (targetRec: LifeRecord, label: string) => {
    await updateRecord<NotePayload>(
      note.id,
      (cur) => {
        const links = [...(cur.links ?? [])];
        if (!links.some((l) => l.targetId === targetRec.id)) {
          links.push({
            targetId: targetRec.id,
            targetType: targetRec.type,
            relation: 'converted_to',
            label,
          });
        }
        return { ...cur, links };
      },
      { skipUndo: true, skipRevision: true }
    );
  };

  if (target === 'task') {
    const task = await createRecord<TaskPayload>(
      'task',
      note.title.replace(/^Daily Note\s+—\s+/, 'Follow-up: '),
      {
        notes: note.payload.content || '',
        subtasks: [],
        boardColumn: 'next',
        sourceProvenance: `daily_note:${note.id}`,
      },
      {
        ...sharing,
        doDate: dateIso,
        tags: Array.from(new Set([...(note.tags ?? []), 'from-daily-note'])),
        links: [{ targetId: note.id, targetType: 'note', relation: 'daily_source', label: note.title }],
      }
    );
    await appendBacklink(task, `Task: ${task.title}`);
    return { createdOrUpdated: task, summary: `Converted to Task "${task.title}" with automatic backlink` };
  }

  if (target === 'project') {
    const project = await createRecord<Record<string, unknown>>(
      'project',
      note.title.replace(/^Daily Note\s+—\s+/, 'Project: '),
      {
        description: note.payload.content || '',
        stage: 'planning',
        sourceDate: dateIso,
        sourceNoteId: note.id,
        milestones: [],
      },
      {
        ...sharing,
        category: 'Projects',
        tags: Array.from(new Set([...(note.tags ?? []), 'from-daily-note'])),
        links: [{ targetId: note.id, targetType: 'note', relation: 'daily_source', label: note.title }],
      }
    );
    await appendBacklink(project, `Project: ${project.title}`);
    return { createdOrUpdated: project, summary: `Created Project "${project.title}" with automatic backlink` };
  }

  if (target === 'diary') {
    const existingDiary = existingRecords.find(
      (r): r is LifeRecord<DiaryPayload> =>
        r.type === 'diary' && !r.deletedAt && r.payload?.date === dateIso && sameAudience(r)
    );
    const snippet = (note.payload.content || note.title).trim();
    if (existingDiary) {
      const updated = await updateRecord<DiaryPayload>(existingDiary.id, (cur) => {
        if (cur.deletedAt || !sameAudience(cur)) throw new Error('The diary’s sharing changed. Review it before retrying.');
        const prevNar = cur.payload.narrative ? `${cur.payload.narrative}\n\n` : '';
        const links = [...(cur.links ?? [])];
        if (!links.some((l) => l.targetId === note.id)) {
          links.push({ targetId: note.id, targetType: 'note', relation: 'daily_source', label: note.title });
        }
        return {
          ...cur,
          links,
          payload: {
            ...cur.payload,
            narrative: prevNar.includes(snippet) ? cur.payload.narrative : `${prevNar}${snippet}`,
          },
        };
      });
      const rec = updated ?? existingDiary;
      await appendBacklink(rec, `Diary ${dateIso}`);
      return { createdOrUpdated: rec, summary: `Linked into Diary for ${dateIso}` };
    }
    const diary = await createRecord<DiaryPayload>(
      'diary',
      `Daily Reflection — ${dateIso}`,
      { date: dateIso, narrative: snippet },
      {
        ...sharing,
        category: 'Diary',
        tags: ['reflection', 'from-daily-note'],
        links: [{ targetId: note.id, targetType: 'note', relation: 'daily_source', label: note.title }],
      }
    );
    await appendBacklink(diary, `Diary ${dateIso}`);
    return { createdOrUpdated: diary, summary: `Created Diary entry for ${dateIso} with automatic backlink` };
  }

  // Promote in-place to Permanent Knowledge Note — ZERO duplication!
  const nowIso = new Date().toISOString();
  const promoted = await updateRecord<NotePayload>(note.id, (cur) => ({
    ...cur,
    tags: Array.from(new Set([...(cur.tags ?? []), 'knowledge-base'])),
    payload: {
      ...cur.payload,
      dailyCategory: 'general_knowledge',
      promotedToKnowledgeAt: nowIso,
      notebookId: opts?.notebookId ?? cur.payload.notebookId,
      pinned: true,
    },
  }));
  return {
    createdOrUpdated: promoted ?? note,
    summary: `Promoted "${note.title}" to Permanent Knowledge Note (same record, original date ${dateIso} preserved)`,
  };
}
