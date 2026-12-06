// Prompt 2.4 (UX-24-L14): docs/development-program/LAYOUT_COMPARISON.md carries the module × layout ledger generated
// from the presentation registry. This test fails when the document is out of date; run it with
// UPDATE_LAYOUT_LEDGER=1 to regenerate the table.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRESENTATION_MODES } from '../src/core/presentationMode';
import { comparedModules, comparisonEntry, type ImplementationStatus } from '../src/core/registry/presentationRegistry';

const FILE = path.join(__dirname, '../docs/development-program/LAYOUT_COMPARISON.md');
const START = '<!-- ledger:start -->';
const END = '<!-- ledger:end -->';

const MARK: Record<ImplementationStatus, string> = {
  delivered: '',
  delivered_frame: 'Frame · ',
  hidden_in_simple: '',
  planned: '',
};

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

function renderLedger(): string {
  const modes = PRESENTATION_MODES;
  const lines = [
    `| Module | ${modes.map(mode => mode.status === 'delivered' ? mode.label : `${mode.label} (planned)`).join(' | ')} |`,
    `|---|${modes.map(() => '---').join('|')}|`,
  ];
  for (const module of comparedModules()) {
    const cells = modes.map(mode => {
      const entry = comparisonEntry(module.id, mode.id);
      return entry.status === 'planned' ? 'Planned' : cell(`${MARK[entry.status]}${entry.headline}`);
    });
    lines.push(`| ${cell(module.label)} | ${cells.join(' | ')} |`);
  }
  return `${START}\n${lines.join('\n')}\n${END}`;
}

describe('Prompt 2.4 layout comparison ledger document', () => {
  it('matches the presentation registry', () => {
    const source = readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
    const start = source.indexOf(START);
    const end = source.indexOf(END);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const expected = renderLedger();
    if (process.env.UPDATE_LAYOUT_LEDGER === '1') {
      writeFileSync(FILE, `${source.slice(0, start)}${expected}${source.slice(end + END.length)}`);
      return;
    }
    expect(source.slice(start, end + END.length)).toBe(expected);
  });
});
