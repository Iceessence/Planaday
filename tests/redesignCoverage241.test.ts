// Prompt 2.4.1 (Checkpoints A and D): guards for the redesign ledger, the nested-workflow inventory and the Layout
// Explorer's honesty. A routed view without a batch, a nested piece missing from the inventory, a fitted or framed
// screen counted as redesigned, or an Explorer description claiming a redesign the ledger does not record fails here.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import { LAYOUT_MODULES } from '../src/core/layout/layoutModules';
import { PRESENTATION_MODES } from '../src/core/presentationMode';
import { comparisonEntry } from '../src/core/registry/presentationRegistry';
import {
  batchForView, fiveModeGaps, FUTURE_MODES, LIVE_MODES, REDESIGN_BATCHES, REDESIGN_STATUSES, redesignEntry, redesignLedger, VIEW_DEPENDENCIES,
} from '../src/core/registry/redesignCoverage';
import type { NavView } from '../src/core/types';
// @ts-expect-error -- plain ESM script shared with scripts/presentation-inventory.mjs; it has no type declarations.
import { nestedInventory } from '../scripts/lib/nestedInventory.mjs';
// @ts-expect-error -- plain ESM script shared with scripts/input-inventory.mjs; it has no type declarations.
import { matrixEntries, screenCoverage } from '../scripts/lib/screenCoverage.mjs';

const ROOT = path.resolve(__dirname, '..');
const VIEWS = Object.keys(PHONE_MODULE_MATRIX) as NavView[];

describe('redesign ledger (Prompt 2.4.1)', () => {
  it('assigns every routed view to exactly one batch, 2.4.2 to 2.4.8', () => {
    const routed = (screenCoverage(ROOT) as Array<{ view: string }>).map(screen => screen.view).sort();
    expect(routed).toEqual([...VIEWS].sort());
    const assigned = Object.values(REDESIGN_BATCHES).flatMap(batch => batch.views);
    expect([...assigned].sort()).toEqual([...VIEWS].sort());
    expect(new Set(assigned).size).toBe(assigned.length);
    for (const view of VIEWS) expect(batchForView(view)).toMatch(/^2\.4\.[2-8]$/);
  });

  it('covers every view in the five live layouts and both future layouts', () => {
    const ledger = redesignLedger(VIEWS);
    expect(ledger).toHaveLength(VIEWS.length * (LIVE_MODES.length + FUTURE_MODES.length));
    expect(LIVE_MODES.length * VIEWS.length).toBe(310);
    for (const entry of ledger) {
      expect(entry.current.length, `${entry.view} ${entry.mode}`).toBeGreaterThan(10);
      if (FUTURE_MODES.includes(entry.mode as never)) expect(entry.status).toBe('future');
    }
  });

  it('never counts a fitted, framed or pending screen as redesigned', () => {
    for (const entry of redesignLedger(VIEWS)) {
      if (['fitted', 'shell_only', 'pending', 'partial', 'prior_unreviewed', 'future', 'blocked'].includes(entry.status)) {
        expect(REDESIGN_STATUSES[entry.status].complete, `${entry.view} ${entry.mode}`).toBe(false);
      }
      // Game Menu and Computer frames are never a redesign of the screen inside them.
      if (entry.mode === 'game_menu' || entry.mode === 'computer') expect(entry.status).not.toBe('verified');
    }
    // The Phone purpose-designed set is exactly the phoneModeMatrix redesigned(...) set.
    const redesigned = [...(matrixEntries(ROOT) as Map<string, { redesigned?: boolean }>).entries()].filter(([, e]) => e.redesigned).map(([view]) => view).sort();
    const prior = VIEWS.filter(view => redesignEntry(view, 'phone').status === 'prior_unreviewed').sort();
    expect(prior).toEqual(redesigned);
  });

  it('records evidence that exists for every complete or earlier-designed entry', () => {
    for (const entry of redesignLedger(VIEWS)) {
      if (entry.status === 'future') continue;
      const capture = entry.evidence.split('; ').find(part => part.endsWith('.jpg'));
      expect(capture, `${entry.view} ${entry.mode}`).toBeTruthy();
      expect(existsSync(path.join(ROOT, capture!)), capture).toBe(true);
    }
  });

  it('reports the five-mode gate honestly: nothing is complete before the batches run', () => {
    const gaps = fiveModeGaps(VIEWS);
    expect(gaps).toHaveLength(310);
    expect(VIEWS.filter(view => LIVE_MODES.every(mode => REDESIGN_STATUSES[redesignEntry(view, mode).status].complete))).toEqual([]);
  });

  it('names only real views as dependencies', () => {
    for (const [view, dependency] of Object.entries(VIEW_DEPENDENCIES)) {
      expect(VIEWS, view).toContain(view);
      for (const other of dependency!.views) expect(VIEWS, `${view} → ${other}`).toContain(other);
      expect(dependency!.note.length).toBeGreaterThan(10);
    }
  });
});

describe('nested-workflow inventory (Prompt 2.4.1)', () => {
  const file = path.join(ROOT, 'docs/development-program/presentation-inventory.json');

  it('is current: every dialog, sheet, form, tab and action of every routed view is listed', () => {
    const committed = JSON.parse(readFileSync(file, 'utf8'));
    const fresh = nestedInventory(ROOT).sort((a: { view: string }, b: { view: string }) => a.view.localeCompare(b.view));
    expect(committed.entries, 'run node scripts/presentation-inventory.mjs').toEqual(JSON.parse(JSON.stringify(fresh)));
  });

  it('gives every nested piece a unique stable ID inside a view that has a batch', () => {
    const committed = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ view: NavView; pieces: Array<{ id: string }> }> };
    const ids = committed.entries.flatMap(entry => entry.pieces.map(piece => piece.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(300);
    for (const entry of committed.entries) {
      expect(batchForView(entry.view)).toBeTruthy();
      for (const piece of entry.pieces) expect(piece.id.startsWith(`${entry.view}/`)).toBe(true);
    }
  });
});

describe('Layout Explorer accuracy (Prompt 2.4.1)', () => {
  it('shows each module’s redesign status from the ledger, never a redesign the ledger does not record', () => {
    for (const module of LAYOUT_MODULES) {
      for (const mode of PRESENTATION_MODES) {
        const entry = comparisonEntry(module.id, mode.id);
        const text = entry.aspects.redesign;
        expect(text.length, `${module.id} ${mode.id}`).toBeGreaterThan(10);
        const statuses = module.views.map(view => redesignEntry(view, mode.id as never).status);
        if (!statuses.some(status => REDESIGN_STATUSES[status].complete)) {
          expect(text, `${module.id} ${mode.id}`).not.toMatch(/Redesigned and verified|Earlier design, reviewed/);
        }
        if (mode.status !== 'delivered') expect(text).toMatch(/not available yet/i);
      }
    }
  });
});
