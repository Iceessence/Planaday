// Prompt 2.4.1A5 (Checkpoints AF and AH): the Node half of the design audit. PNG decoding, perceptual fingerprints,
// structural comparison and the judge that applies each rule's enforcement (gate, ratchet against the known
// discrepancies, review) to a run. The browser half (scripts/lib/designProbe.mjs designProbe) is exercised by the
// design audit's own negative-control stage, which injects one fault per runtime rule into a real screen.

import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { compareFingerprint, compareStructure, decodePng, fingerprint } from '../scripts/lib/designProbe.mjs';
// @ts-expect-error plain ESM module without types
import { NEGATIVE_CONTROLS, captureFrom, compareView, judge, longRecords, parseDesignConfig } from '../scripts/design-audit.mjs';
// @ts-expect-error plain ESM module without types
import { configFile } from '../scripts/design/visual-gate.mjs';
import { DESIGN_RULES } from '../src/core/registry/designRules';

/** A filtered RGB PNG of `width` × `height` whose pixel colour is `color(x, y)`. */
function png(width: number, height: number, color: (x: number, y: number) => [number, number, number]) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = y % 2 ? 2 : 1; // alternate Up and Sub filters
    const line = Buffer.alloc(width * 3);
    for (let x = 0; x < width; x += 1) line.set(color(x, y), x * 3);
    for (let i = 0; i < line.length; i += 1) {
      const filter = raw[y * (width * 3 + 1)];
      const left = i >= 3 ? line[i - 3] : 0;
      const up = y > 0 ? (() => { const prev = Buffer.alloc(width * 3); for (let x = 0; x < width; x += 1) prev.set(color(x, y - 1), x * 3); return prev[i]; })() : 0;
      raw[y * (width * 3 + 1) + 1 + i] = (line[i] - (filter === 1 ? left : up) + 256) & 0xff;
    }
  }
  const chunk = (type: string, data: Buffer) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const TOLERANCE = { blockThreshold: 24, maxMeanDifference: 1.5, maxChangedShare: 0.02 };
const POLICY = { fingerprint: { columns: 8, ...TOLERANCE }, structure: { maxMissingControls: 0, maxAddedControls: 0 }, density: { maxAboveFoldIncrease: 0.25 } };
const control = (name: string, region = 'main') => ({ role: 'button', name, region, stage: true, box: [0, 0, 48, 48] });
const shot = (structureNames: string[], color = 200, primaryVisible = true, aboveFold = 4) => ({
  structure: { controls: structureNames.map(n => control(n)), headings: [[1, 'Tasks']], landmarks: ['main', 'nav'] },
  fingerprint: fingerprint(decodePng(png(64, 64, () => [color, color, color])), 8),
  metrics: { aboveFold, primaryVisible, primaryName: primaryVisible ? 'New task' : null },
});

describe('PNG decoding and fingerprints (2.4.1A5)', () => {
  it('decodes filtered PNG rows exactly', () => {
    const image = decodePng(png(5, 4, (x, y) => [x * 40, y * 50, 7]));
    expect([image.width, image.height]).toEqual([5, 4]);
    expect([...image.rgba.subarray((3 * 5 + 4) * 4, (3 * 5 + 4) * 4 + 4)]).toEqual([160, 150, 7, 255]);
  });
  it('treats identical screens as equal and a changed region as a change', () => {
    const left = fingerprint(decodePng(png(64, 64, () => [255, 255, 255])), 8);
    const same = fingerprint(decodePng(png(64, 64, () => [255, 255, 255])), 8);
    const block = fingerprint(decodePng(png(64, 64, (x, y) => (x < 32 && y < 16 ? [0, 0, 0] : [255, 255, 255]))), 8);
    expect(compareFingerprint(left, same, TOLERANCE)).toMatchObject({ comparable: true, within: true, meanDifference: 0 });
    expect(compareFingerprint(left, block, TOLERANCE)).toMatchObject({ comparable: true, within: false, changedShare: 0.125 });
  });
  it('matches controls by role, name and region', () => {
    const before = shot(['New task', 'Filter']).structure;
    expect(compareStructure(before, shot(['Filter', 'New task']).structure, POLICY.structure).within).toBe(true);
    expect(compareStructure(before, shot(['Filter']).structure, POLICY.structure)).toMatchObject({ within: false, missing: ['button|New task|main ×1'] });
  });
});

describe('the design audit’s judge (2.4.1A5)', () => {
  const label = 'phone@390x844:bottom';
  const state = (extra = {}) => ({ references: { [configFile(label)]: { config: label, views: { tasks: shot(['New task', 'Filter']) } } }, index: { environment: { platform: 'linux', browser: 'Chrome/150' } }, ledger: { entries: [{ rule: 'control.touch-target', view: 'tasks', selector: 'button.small', configs: { [label]: 1 }, batch: '2.4.2' }] }, changes: {}, ...extra });
  const run = (result: Record<string, unknown>, negative: unknown = null) => ({ configs: [{ label, results: { tasks: { checks: 10, ...shot(['New task', 'Filter']), findings: [], ...result } } }], negative });
  const judged = (r: unknown, s = state()) => judge({ run: r, state: s, policy: POLICY, version: '5.1.14', environment: { platform: 'linux', browser: 'Chrome/150' }, environmentMode: 'strict' });

  it('parses the design configurations', () => {
    expect(parseDesignConfig('computer@1440x900:bottom:dark')).toMatchObject({ mode: 'computer', width: 1440, height: 900, dark: true, empty: false });
    expect(parseDesignConfig('phone@360x740:bottom:150:empty')).toMatchObject({ textScale: 150, empty: true, dark: false });
    expect(parseDesignConfig('phone@390x844:bottom:long')).toMatchObject({ long: true, empty: false });
  });
  it('lengthens the person\u2019s record text, not other fields, for the long-text configurations', () => {
    const [record] = longRecords([{ id: 't1', type: 'task', title: 'Pay rent', status: 'open', dueDate: null }]);
    expect(record).toMatchObject({ id: 't1', type: 'task', status: 'open', dueDate: null });
    expect(record.title).toBe('Páý réñt · Gemeinschaftsveranstaltungsräumlichkeiten Páý réñt');
  });
  it('passes a run that matches its references and known discrepancies', () => {
    const r = run({ findings: [{ rule: 'control.touch-target', selector: 'button.small', detail: '40×40' }] });
    expect(judged(r).failures).toEqual([]);
  });
  it('fails a gate finding, a new ratchet finding and a lost primary action', () => {
    const r = run({ ...shot(['Filter'], 200, false), findings: [
      { rule: 'control.unlabeled', selector: 'button.icon', detail: 'button without an accessible name' },
      { rule: 'control.touch-target', selector: 'button.small', detail: '40×40' }, { rule: 'control.touch-target', selector: 'button.small', detail: '40×40' },
    ] });
    const failures = judged(r).failures.join('\n');
    expect(failures).toMatch(/tasks: control\.unlabeled button without an accessible name/);
    expect(failures).toMatch(/tasks: control\.touch-target 2 > 1 known/);
    expect(failures).toMatch(/tasks: primary-action\.lost "New task" is no longer a visible control/);
    expect(failures).toMatch(/tasks: structure\.change missing button\|New task\|main/);
  });
  it('fails a visual change beyond the tolerance but only reviews a density increase', () => {
    const changed = judged(run({ ...shot(['New task', 'Filter'], 40) }));
    expect(changed.failures.join('\n')).toMatch(/visual\.change mean difference/);
    const dense = judged(run({ ...shot(['New task', 'Filter'], 200, true, 9) }));
    expect(dense.failures).toEqual([]);
    expect(dense.review.join('\n')).toMatch(/density\.increase 4 → 9/);
  });
  it('refuses another rendering environment in strict mode instead of passing', () => {
    const verdict = judge({ run: run({}), state: state(), policy: POLICY, version: '5.1.14', environment: { platform: 'win32', browser: 'Chrome/150' }, environmentMode: 'strict' });
    expect(verdict.failures.join('\n')).toMatch(/^environment: the references were captured with Chrome\/150 on linux/);
  });
  it('fails a negative control that did not fire, and a rule without one', () => {
    const negative = DESIGN_RULES.filter(rule => rule.negativeControl.startsWith('audit:')).map(rule => ({ config: label, rule: rule.id, fired: rule.id !== 'control.overlap', detail: '' }));
    const failures = judged(run({}, negative)).failures;
    expect(failures).toContain(`negative control control.overlap in ${label} did not fire: `);
    expect(failures).toContain('the rule control.overlap has no firing negative control in this run');
  });
  it('enforces gate rules but not the comparisons while the first references are established', () => {
    const bootstrap = { references: {}, index: null, ledger: { entries: [] }, changes: { '5.1.13.json': JSON.stringify({ version: '5.1.13', records: [{ classification: 'initial-baseline' }] }) } };
    const r = run({ findings: [{ rule: 'control.unlabeled', selector: 'b', detail: 'unnamed' }, { rule: 'text.contrast', selector: 'p', detail: '3:1' }] });
    const verdict = judge({ run: r, state: bootstrap, policy: POLICY, version: '5.1.13', environment: { platform: 'linux', browser: 'Chrome/150' }, environmentMode: 'strict' });
    expect(verdict.bootstrap).toBe(true);
    expect(verdict.failures).toEqual(['phone@390x844:bottom tasks: control.unlabeled unnamed']);
    expect(judge({ run: r, state: { ...bootstrap, changes: {} }, policy: POLICY, version: '5.1.13', environment: { platform: 'linux', browser: 'Chrome/150' }, environmentMode: 'strict' }).failures)
      .toContain('release/visual/references is empty: capture the references in CI and commit them with a change record');
  });
  it('keeps a matching reference byte-identical when it captures, so only real changes appear', () => {
    const s = state();
    const same = captureFrom({ run: run({ ...shot(['New task', 'Filter']) }), state: s, policy: POLICY, environment: {}, commit: null });
    expect(same.files[configFile(label)].views.tasks).toBe(s.references[configFile(label)].views.tasks);
    const changed = captureFrom({ run: run({ ...shot(['New task'], 40) }), state: s, policy: POLICY, environment: {}, commit: null });
    expect(changed.files[configFile(label)].views.tasks).not.toBe(s.references[configFile(label)].views.tasks);
  });
  it('injects a fault for every runtime and reference rule', () => {
    const audited = DESIGN_RULES.filter(rule => rule.negativeControl.startsWith('audit:')).map(rule => rule.id).sort();
    expect(NEGATIVE_CONTROLS.map((c: { rule: string }) => c.rule).sort()).toEqual(audited);
    expect(compareView(shot(['A']), shot(['A']), POLICY).results).toEqual([]);
  });
});
