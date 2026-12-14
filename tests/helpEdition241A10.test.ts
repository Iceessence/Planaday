import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readEdition } from '../src/help/edition';
import { authored } from '../src/help/authored';
import { buildLibrary, version } from '../src/help/library';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const edition = { format: 1, version, articles: authored() };
const source = JSON.stringify(edition);
const serve = (text: string, ok = true) => {
  const mock = vi.fn(async () => ({ ok, text: async () => text }));
  vi.stubGlobal('fetch', mock);
  return mock;
};
afterEach(() => vi.unstubAllGlobals());

it('round trips every bundled paragraph, translation and destination through the installed edition', async () => {
  const request = serve(source);
  const articles = await readEdition(digest(source), version);
  expect(articles).toEqual(edition.articles);
  expect(articles.length).toBeGreaterThanOrEqual(138);
  expect(buildLibrary('es-MX', articles)).toEqual(buildLibrary('es-MX'));
  expect(request).toHaveBeenCalledExactlyOnceWith('/assets/help-' + digest(source) + '.json',
    { mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
});

it('rejects corruption, truncation, another edition or format, and an empty library', async () => {
  serve(source.replace('Snooze', 'Delete'));
  await expect(readEdition(digest(source), version)).rejects.toThrow('Damaged');
  serve(source.slice(0, -3));
  await expect(readEdition(digest(source), version)).rejects.toThrow('Damaged');
  for (const override of [{ version: '0.0.0' }, { format: 2 }, { articles: [] }]) {
    const wrong = JSON.stringify({ ...edition, ...override });
    serve(wrong);
    await expect(readEdition(digest(wrong), version)).rejects.toThrow('Incompatible');
  }
});

it('refuses arbitrary paths before making a request and recovers from a missing copy', async () => {
  const request = serve('', false);
  await expect(readEdition('../index.html', version)).rejects.toThrow('Invalid');
  expect(request).not.toHaveBeenCalled();
  await expect(readEdition(digest(source), version)).rejects.toThrow('Missing');
  serve(source);
  await expect(readEdition(digest(source), version)).resolves.toEqual(edition.articles);
});

it('explains the controls behind panel links and distinguishes offline playback choices', () => {
  const entries = buildLibrary();
  const body = (id: string) => entries.get(id)!.body.join(' ');
  expect(body('setting.time_suite.clock')).toMatch(/100 to 240 px.*148 px/);
  expect(body('setting.music.audio')).toMatch(/128 to 65536 MB.*2048 MB/);
  expect(body('setting.music.audio')).toMatch(/0 to 12 seconds.*0 seconds.*Pure Audio/);
  expect(body('article.about-music')).toMatch(/Play All Offline.*Shuffle Offline/);
  expect(body('article.about-time-suite')).toContain('falls back to a notification');
});
