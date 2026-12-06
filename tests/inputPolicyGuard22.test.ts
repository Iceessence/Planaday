// Prompt 2.2 (S25.06, S30.02): the repository-wide input policy, enforced with the same scanner that writes the counts in
// docs/development-program/INPUT_FIELD_LEDGER.md (`npm run inventory:inputs`), so the ledger and this guard agree.
//
// After Prompt 2.2 no source file may contain:
//   - a raw <input type="number"> (including a computed type that can become 'number');
//   - the 2.1 root-cause coercion `Number(e.target.value) || fallback` on a text or number field;
//   - a text or number field whose onChange writes a record or setting on every keystroke, directly or through a
//     helper in the same file.
// Documented exceptions are not text entry: native date/time pickers, range sliders, color and file pickers,
// checkboxes and closed-set <select> dropdowns. They are counted, never flagged.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain ESM script shared with scripts/input-inventory.mjs; it has no type declarations.
import { persistingHelpers, scanRepository, scanSource, totals } from '../scripts/lib/inputInventory.mjs';

type Row = {
  file: string;
  counts: Record<string, number>;
  findings: { number: number[]; antiPattern: number[]; keystrokeWrite: number[] };
};

const ROOT = path.resolve(__dirname, '..');

describe('Prompt 2.2 input policy: whole repository', () => {
  const rows = scanRepository(ROOT) as Row[];

  it('has no raw number fields, keystroke coercions or keystroke writes anywhere under src/', () => {
    const open = rows
      .filter(row => row.counts.number + row.counts.antiPattern + row.counts.keystrokeWrite > 0)
      .map(row => {
        const parts: string[] = [];
        if (row.findings.number.length) parts.push(`raw number field at L${row.findings.number.join(',')}`);
        if (row.findings.antiPattern.length) parts.push(`keystroke coercion at L${row.findings.antiPattern.join(',')}`);
        if (row.findings.keystrokeWrite.length) parts.push(`keystroke write at L${row.findings.keystrokeWrite.join(',')}`);
        return `${row.file}: ${parts.join('; ')} (use Fields.tsx or SafeInput/SafeTextarea; see INPUT_CONTROLS.md)`;
      });
    expect(open).toEqual([]);
  });

  it('scans the whole source tree and finds the shared and buffered controls in use', () => {
    const sum = totals(rows) as Record<string, number>;
    expect(rows.length).toBeGreaterThan(100);
    expect(sum.number).toBe(0);
    expect(sum.antiPattern).toBe(0);
    expect(sum.keystrokeWrite).toBe(0);
    // The 2.2 rollout moved every numeric field onto the shared controls (54 at 5.1.2).
    expect(sum.shared).toBeGreaterThanOrEqual(200);
    expect(sum.buffered).toBeGreaterThanOrEqual(60);
  });
});

describe('Prompt 2.2 input scanner rules', () => {
  it('counts raw number fields, including a computed type that can become number', () => {
    const { counts, findings } = scanSource([
      'const A = () => <input type="number" value={n} onChange={e => setN(e.target.value)} />;',
      "const B = () => <input type={kind === 'number' ? 'number' : 'text'} value={v} onChange={e => setV(e.target.value)} />;",
      "const C = () => <input type={secret ? 'password' : 'text'} value={v} onChange={e => setV(e.target.value)} />;",
    ].join('\n'));
    expect(counts.number).toBe(2);
    expect(findings.number).toEqual([1, 2]);
    expect(counts.text).toBe(1);
  });

  it('flags the 2.1 coercion pattern on inputs but not on closed-set selects', () => {
    const { counts } = scanSource([
      '<input value={n} onChange={e => setN(Number(e.target.value) || 1)} />',
      '<select value={v} onChange={e => setV(Number(e.target.value) || 1)}>',
      '</select>',
    ].join('\n'));
    expect(counts.antiPattern).toBe(1);
  });

  it('flags direct per-keystroke writes, with or without generic type arguments', () => {
    const { counts } = scanSource([
      '<input value={t} onChange={e => void updateRecord(id, { title: e.target.value })} />',
      '<textarea value={t} onChange={e => void updateRecord<NotePayload>(id, c => ({ ...c, payload: { body: e.target.value } }))} />',
      '<input value={t} onChange={e => void patchSettings({ plannerTitle: e.target.value })} />',
    ].join('\n'));
    expect(counts.keystrokeWrite).toBe(3);
  });

  it('follows helpers in the same file, through chains, but not local state setters', () => {
    const source = [
      'const updateThisTab = (updater: (t: Tab) => Tab) => {',
      '  const next = tabs.map(t => (t.id === id ? updater(t) : t));',
      '  void patchSettings({ customTabs: next });',
      '};',
      'const patchWidget = (wid: string, updater: (w: W) => W) => {',
      '  updateThisTab(c => ({ ...c, widgets: c.widgets.map(w => (w.id === wid ? updater(w) : w)) }));',
      '};',
      'const mutateGame = async (updater: (p: GamePayload) => GamePayload) => {',
      '  if (!game) return;',
      '  await updateRecord<GamePayload>(game.id, cur => ({ ...cur, payload: updater(cur.payload) }));',
      '};',
      'const editDraft = (patch: Partial<Draft>) => { setDrafts(d => ({ ...d, ...patch })); };',
      '<input value={w.title} onChange={e => patchWidget(w.id, c => ({ ...c, title: e.target.value }))} />',
      '<input value={g.genre} onChange={e => void mutateGame(p => ({ ...p, genre: e.target.value }))} />',
      '<input value={d.url} onChange={e => editDraft({ url: e.target.value })} />',
    ].join('\n');
    expect([...persistingHelpers(source)].sort()).toEqual(['mutateGame', 'patchWidget', 'updateThisTab']);
    const { counts, findings } = scanSource(source);
    expect(counts.keystrokeWrite).toBe(2);
    expect(findings.keystrokeWrite).toEqual([13, 14]);
  });

  it('does not flag buffered editors, read-only fields, pickers, sliders, toggles or commented-out code', () => {
    const { counts } = scanSource([
      '<SafeInput recordKey={`${id}:title`} externalValue={t} onCommit={title => updateRecord(id, { title })} />',
      '<input readOnly value={t} onChange={e => void updateRecord(id, { title: e.target.value })} />',
      '<input type="date" value={d} onChange={e => void updateRecord(id, { dueDate: e.target.value })} />',
      '<input type="range" value={v} onChange={e => void patchSettings({ volume: Number(e.target.value) })} />',
      '<input type="checkbox" checked={c} onChange={e => void updateRecord(id, { done: e.target.checked })} />',
      '// <input type="number" value={n} onChange={e => setN(Number(e.target.value) || 1)} />',
    ].join('\n'));
    expect(counts.buffered).toBe(1);
    expect(counts.number + counts.antiPattern + counts.keystrokeWrite).toBe(0);
    expect(counts.picker).toBe(1);
    expect(counts.range).toBe(1);
    expect(counts.toggle).toBe(1);
  });
});
