// Prompt 2.4.1A10: documentation coverage and accuracy checks that keep the Help Center current as Planaday grows.
// They check content, not only structure: an empty or generic article does not satisfy them.
import { describe, expect, it } from 'vitest';
import { LAYOUT_MODULES } from '../src/core/layout/layoutModules';
import { FEATURE_REGISTRY } from '../src/core/registry/featureRegistry';
import { ACTION_REGISTRY } from '../src/core/registry/actionRegistry';
import { SETTINGS_REGISTRY } from '../src/core/registry/settingsRegistry';
import { CENTER_CATEGORIES } from '../src/core/registry/settingsCenterCategories';
import { articles, buildLibrary } from '../src/help/library';

const lib = buildLibrary('en');
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const prose = (a: (typeof articles)[number]) => [a.title, ...a.body].join(' ');
const moduleOf = (a: (typeof articles)[number]) => lib.get(a.destination)?.module;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/);

describe('Help documentation coverage', () => {
  it('gives every layout module its own substantial overview at the module destination', () => {
    for (const m of LAYOUT_MODULES) {
      const overview = articles.find(a => a.id === 'about-' + m.id.replace(/_/g, '-'));
      expect(overview, m.id).toBeDefined();
      expect(overview!.destination).toBe('module.' + m.id);
      expect(overview!.body.length, m.id).toBeGreaterThanOrEqual(2);
      expect(words(overview!.body.join(' ')), m.id).toBeGreaterThanOrEqual(60);
    }
  });

  it('names every registered action by its label in an article for its module', () => {
    for (const action of ACTION_REGISTRY) {
      const text = articles.filter(a => moduleOf(a) === action.module).map(prose).join(' ').toLowerCase();
      expect(text.includes(action.label.toLowerCase()), action.id + ' ' + action.label).toBe(true);
    }
  });

  it('links every delivered registered feature from an authored article', () => {
    for (const feature of FEATURE_REGISTRY.filter(f => f.status !== 'planned')) {
      const id = 'feature.' + feature.id;
      expect(lib.has(id), id).toBe(true);
      expect(articles.some(a => a.destination === id || (a.related ?? []).includes(id)), id).toBe(true);
    }
  });

  it('documents every registered setting with its default and choices, or its panel controls', () => {
    for (const s of SETTINGS_REGISTRY) {
      const entry = lib.get('setting.' + s.id);
      expect(entry, s.id).toBeDefined();
      const body = entry!.body.join(' ');
      expect(/Default is|Default:|Open the panel/.test(body), s.id + ': ' + body).toBe(true);
      expect(words(body), s.id).toBeGreaterThanOrEqual(10);
    }
  });

  it('reaches every Settings category from an authored article', () => {
    for (const c of CENTER_CATEGORIES) {
      const id = 'center.' + c.id;
      expect(articles.some(a => a.destination === id || (a.related ?? []).includes(id)), id).toBe(true);
    }
  });

  it('keeps every article meaningful and its aliases distinct', () => {
    for (const a of articles) {
      expect(words(a.body.join(' ')), a.id).toBeGreaterThanOrEqual(20);
      const aliases = (a.aliases ?? []).map(x => x.toLowerCase());
      expect(new Set(aliases).size, a.id).toBe(aliases.length);
      expect(aliases.includes(a.title.toLowerCase()), a.id).toBe(false);
      for (const alias of aliases) expect(alias.trim().length > 1 && alias.length <= 60, a.id + ' ' + alias).toBe(true);
    }
  });

  it('marks server-dependent modules as not working offline', () => {
    for (const id of ['about-shared', 'about-smart-home', 'about-ai-assistant', 'about-music', 'connections'])
      expect(articles.find(a => a.id === id)?.offline, id).toBe(false);
  });
});

describe('Help accuracy guards', () => {
  const all = articles.map(a => ({ id: a.id, text: prose(a) }));

  it('never presents unshipped functionality as available', () => {
    const future = /Menu Pages|Zoom Canvas|Master Foundation|Master Library|Control Center|Listening Profile|Music Categor|Chore Workflow|Minimalist|\bCustom presentation/i;
    const qualified = /planned|not part of this version|not available in this version|cannot be chosen|not available yet|later update/i;
    for (const { id, text } of all)
      for (const s of sentences(text)) if (future.test(s)) expect(qualified.test(s), id + ': ' + s).toBe(true);
  });

  it('uses the real Shuffle Offline label and keeps the old name as a search alias only', () => {
    for (const { id, text } of all) expect(/Shuffle All Downloaded/i.test(text), id).toBe(false);
    const downloads = articles.find(a => a.id === 'downloads')!;
    expect(prose(downloads)).toContain('Shuffle Offline');
    expect(downloads.aliases).toContain('shuffle all downloaded');
  });

  it('does not claim that overlapping playback is fixed', () => {
    for (const { id, text } of all)
      for (const s of sentences(text)) if (/overlap/i.test(s) && /audio|song|playback|player/i.test(s))
        expect(/\bfixed\b|resolved|no longer/i.test(s), id + ': ' + s).toBe(false);
  });

  it('keeps the completed-play definition consistent with the statistics rules', () => {
    const stats = prose(articles.find(a => a.id === 'music-stats')!);
    expect(stats).toContain('A completed play always qualifies');
    expect(stats).toContain('natural finish with at least 50% unique coverage');
    expect(stats).toContain('Jumping straight to the end does not count');
  });

  it('says which AI Assistant settings change the All-in-One helpers (2.4.1A11)', () => {
    const text = all.find(a => a.id === 'about-all-in-one')!.text;
    expect(text).toContain('turning the AI Assistant on or off changes it too');
    expect(text).toContain('Explicit Privacy Opt-In, leave it as it is');
  });

  it('describes Diary saving outside Undo', () => {
    expect(prose(articles.find(a => a.id === 'about-diary')!)).toContain('not part of Undo');
  });
});
