import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { makeDesignFixture } from '../scripts/design-audit.mjs';
// @ts-expect-error plain ESM module without types
import { clockInstant } from '../scripts/interaction-audit.mjs';

const { clock } = JSON.parse(readFileSync('release/visual/policy.json', 'utf8'));

type RecordIdentity = {
  id: string;
  type: string;
  title: string;
  payload: { startDate?: string; endDate?: string; endTime?: string };
};

it('generates the same record identities and History review candidates in independent design shards', async () => {
  const anchor = clockInstant(clock.instant, clock.timeZone);
  const first = await makeDesignFixture(clock, anchor - Date.now());
  const second = await makeDesignFixture(clock, anchor - Date.now());
  const identities = (records: RecordIdentity[]) => records.map(({ id, type, title }) => ({ id, type, title }));
  expect(identities(first.records)).toEqual(identities(second.records));
  expect(new Set(first.records.map((record: RecordIdentity) => record.id)).size).toBe(first.records.length);

  // The workspace index uses primary-key order for equal workspace IDs. History keeps that order
  // when start dates tie and shows the first six eligible events.
  const reviewTitles = (records: RecordIdentity[]) => records
    .filter(({ type, payload }) => type === 'event' && payload.endDate === clock.instant.slice(0, 10) && payload.endTime! <= '14:00')
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    .slice(0, 6)
    .map(record => record.title);
  const expected = [2, 3, 5, 6, 8, 9].map(copy => `Morning Coffee & Daily Planning (${copy})`);
  expect(reviewTitles(first.records)).toEqual(expected);
  expect(reviewTitles(second.records)).toEqual(expected);
}, 15_000);
