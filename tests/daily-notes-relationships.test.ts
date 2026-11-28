import { beforeEach, describe, expect, it } from 'vitest';
import { db, updateSettings } from '../src/core/db';
import {
  convertDailyNoteToTarget, createIndependentDailyNote, findCanonicalDailyNote, getNotesForPlannerDate,
  duplicateNote, getOrCreateDailyJournal, moveNoteToDate, notePlannerDates,
} from '../src/core/dailyNotes';
import { getRelatedRecords } from '../src/core/relationships';
import { createRecord, updateRecord } from '../src/core/repository';
import type { DiaryPayload, NotePayload } from '../src/core/types';

const date = '2030-01-17';
const scope = { workspaceId: 'ws_personal', profileId: 'all' };

beforeEach(async () => {
  await Promise.all(db.tables.map(table => table.clear()));
});

describe('Daily Notes and canonical related records', () => {
  it('serializes journal creation, keeps the legacy journal body, and never uses independent notes as the journal', async () => {
    const independent = await createIndependentDailyNote(date, 'Independent');
    const diary = await createRecord<DiaryPayload>('diary', 'Legacy diary', { date, dailyNotes: 'Original content' });
    const results = await Promise.all([
      getOrCreateDailyJournal(date, scope),
      getOrCreateDailyJournal(date, scope, 'Competing initialization'),
    ]);
    expect(results.filter(result => result.created)).toHaveLength(1);
    expect(results[1].note.id).toBe(results[0].note.id);
    expect(results[0].note.payload.content).toBe('Original content');
    expect(results[0].note.links?.[0].targetId).toBe(diary.id);
    const records = await db.records.toArray();
    expect(findCanonicalDailyNote(records, date)?.id).toBe(results[0].note.id);
    expect(getNotesForPlannerDate(records, date).map(note => note.id).sort()).toEqual([independent.id, results[0].note.id].sort());
  });

  it('retains creation date and rejects accidental archive and independent promotion', async () => {
    const archived = await createRecord<NotePayload>('note', 'Archived old journal', {
      notebookId: 'nb_personal', writtenForDate: date, content: 'Archived content', isDailyNote: true, archived: true,
    });
    const alternate = await createIndependentDailyNote(date, 'Second date');
    const updated = await updateRecord<NotePayload>(alternate.id, current => ({
      ...current,
      payload: { ...current.payload, touchedDates: [date, '2030-02-01', '2030-02-01'] },
    }));
    expect(notePlannerDates(updated?.payload)).toEqual([date, '2030-02-01']);
    expect(updated?.createdAt).toBe(alternate.createdAt);
    expect(findCanonicalDailyNote([archived, updated!], date)).toBeUndefined();
  });

  it('creates a journal from private legacy text without broadening its audience', async () => {
    const diary = await createRecord<DiaryPayload>('diary', 'Private legacy diary', { date, dailyNotes: 'Private legacy body' }, {
      ownerProfileId: 'profile_author', sharedWithProfileIds: ['profile_reader'],
    });
    const { note } = await getOrCreateDailyJournal(date, scope);
    expect(note.payload.content).toBe('Private legacy body');
    expect(note.ownerProfileId).toBe(diary.ownerProfileId);
    expect(note.sharedWithProfileIds).toEqual(diary.sharedWithProfileIds);
    expect(note.sharedWithAll).toBe(false);
  });

  it('preserves private conversion scope when another profile is active', async () => {
    const privateNote = await createRecord<NotePayload>('note', 'Private note', {
      notebookId: 'nb_personal', writtenForDate: date, content: 'Private fixture',
    }, { workspaceId: 'ws_work', ownerProfileId: 'profile_owner' });
    const sharedDiary = await createRecord<DiaryPayload>('diary', 'Shared household diary', {
      date, narrative: 'Shared fixture',
    }, { workspaceId: 'ws_work', ownerProfileId: null });
    await updateSettings({ activeWorkspaceId: 'ws_personal', activeProfileId: 'all' });
    for (const target of ['task', 'project', 'diary'] as const) {
      const { createdOrUpdated } = await convertDailyNoteToTarget(privateNote, target, [sharedDiary]);
      expect(createdOrUpdated.workspaceId).toBe('ws_work');
      expect(createdOrUpdated.ownerProfileId).toBe('profile_owner');
      expect(createdOrUpdated.links?.[0].targetId).toBe(privateNote.id);
    }
    expect((await db.records.get(sharedDiary.id))?.payload.narrative).toBe('Shared fixture');
  });

  it('moves an independent note and duplicates it without replacing its attachment references', async () => {
    const initial = await createIndependentDailyNote(date, 'Lab observation');
    const moved = await updateRecord<NotePayload>(initial.id, current => ({
      ...current,
      payload: moveNoteToDate({
        ...current.payload, touchedDates: [date, '2030-02-04'], attachmentBlobIds: ['fixture-hash'],
      }, '2030-02-09'),
    }));
    const copy = await duplicateNote(moved!);
    expect(copy.id).not.toBe(initial.id);
    expect(moved?.createdAt).toBe(initial.createdAt);
    expect(notePlannerDates(moved?.payload)).toEqual(['2030-02-09', '2030-02-04']);
    expect(copy.payload.attachmentBlobIds).toEqual(['fixture-hash']);
    expect(copy.payload.dailyRole).toBe('independent');
  });

  it('derives backlinks from legacy and canonical records using the visible workspace', async () => {
    const note = await createIndependentDailyNote(date, 'One note');
    const legacy = await createRecord('project', 'Legacy project', { linkedRecordIds: [note.id] });
    const canonical = await createRecord('project', 'Canonical project', {}, {
      links: [{ targetId: note.id, targetType: 'note', relation: 'attached_note' }],
    });
    const otherWorkspace = await createRecord('project', 'Different workspace', { linkedRecordIds: [note.id] }, { workspaceId: 'ws_work' });
    const rows = [note, legacy, canonical, otherWorkspace];
    expect(getRelatedRecords(note, rows).map(item => item.record.id)).toEqual([legacy.id, canonical.id]);
    expect(getRelatedRecords(canonical, rows)).toEqual([{ record: note, relation: 'attached_note' }]);
    expect(getRelatedRecords(note, [note, canonical])).toEqual([{ record: canonical, relation: 'backlink' }]);
  });
});
