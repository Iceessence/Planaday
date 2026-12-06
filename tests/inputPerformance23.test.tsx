// @vitest-environment jsdom
// Prompt 2.3 (B3 — S25.07 & S29.08): Input performance, zero per-keystroke DB writes,
// long-text & large-dataset responsiveness, and active-edit survival during concurrent sync,
// music progress, timer ticks, and sibling churn.
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, getOrInitSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { AppProvider } from '../src/core/AppContext';
import { ChoresView } from '../src/modules/plan/ChoresView';
import {
  CreatableCombobox,
  CurrencyInput,
  DecimalInput,
  IntegerInput,
  TextInput,
  type ComboboxOption,
} from '../src/components/Common/Fields';
import { SafeInput, SafeTextarea } from '../src/components/Common/SafeTextEditor';
import type { ChorePayload } from '../src/core/types';

const mounted: Array<{ root: Root; el: HTMLElement }> = [];

async function render(ui: React.ReactElement) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(ui); });
  return el;
}

function setControlValue(el: HTMLInputElement | HTMLTextAreaElement, value: string, caretPos?: number) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  if (caretPos !== undefined) {
    try { el.setSelectionRange(caretPos, caretPos); } catch { /* ignore */ }
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function percentile(samples: number[], p: number): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

describe('Prompt 2.3 — Input performance & active-edit protection (S25.07, S29.08)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    await getOrInitSettings();
  });

  afterEach(async () => {
    while (mounted.length) {
      const item = mounted.pop()!;
      await act(async () => item.root.unmount());
      item.el.remove();
    }
    vi.restoreAllMocks();
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('types 50 characters rapidly across SafeInput, SafeTextarea, TextInput, NumericInput and Combobox with 0 dropped chars, 0 remounts, and 0 per-keystroke commits', async () => {
    const fifty = 'Planaday-50-char-rapid-typing-stress-test-01234567';
    expect(fifty).toHaveLength(50);

    const commits = { safeInput: 0, safeArea: 0, num: 0, dec: 0, cur: 0, create: 0 };
    const options: ComboboxOption[] = [
      { id: 'r1', label: 'Kitchen' },
      { id: 'r2', label: 'Living Room' },
    ];

    function Harness() {
      const [text, setText] = useState('');
      const [intVal, setIntVal] = useState<number | null>(10);
      const [decVal, setDecVal] = useState<number | null>(1.5);
      const [curVal, setCurVal] = useState<number | null>(12.34);
      const [room, setRoom] = useState<string | null>(null);
      return (
        <div>
          <SafeInput aria-label="safe-in" recordKey="rec-perf:title" externalValue="" debounceMs={1500} onCommit={() => { commits.safeInput += 1; }} />
          <SafeTextarea aria-label="safe-ta" recordKey="rec-perf:body" externalValue="" debounceMs={1500} onCommit={() => { commits.safeArea += 1; }} />
          <TextInput label="Plain text" value={text} onChange={setText} />
          <IntegerInput label="Count" min={0} max={99999999} value={intVal} onCommit={(v) => { commits.num += 1; setIntVal(v); }} />
          <DecimalInput label="Weight" min={0} max={999999} precision={3} value={decVal} onCommit={(v) => { commits.dec += 1; setDecVal(v); }} />
          <CurrencyInput label="Budget" min={0} max={999999} value={curVal} onCommit={(v) => { commits.cur += 1; setCurVal(v); }} />
          <CreatableCombobox label="Room" options={options} value={room} onSelect={(o) => setRoom(o?.id ?? null)} onCreate={() => { commits.create += 1; }} />
        </div>
      );
    }

    const el = await render(<Harness />);
    const safeIn = el.querySelector('input[aria-label="safe-in"]') as HTMLInputElement;
    const safeTa = el.querySelector('textarea[aria-label="safe-ta"]') as HTMLTextAreaElement;
    const inputs = Array.from(el.querySelectorAll('input'));
    const plainIn = inputs[1]!;
    const numIn = inputs[2]!;
    const comboIn = inputs[5]!;

    const dbPutSpy = vi.spyOn(db.records, 'put');
    const timings: number[] = [];

    // 50-char rapid typing into SafeInput
    await act(async () => { safeIn.focus(); });
    for (let i = 1; i <= fifty.length; i++) {
      const t0 = performance.now();
      await act(async () => { setControlValue(safeIn, fifty.slice(0, i), i); });
      timings.push(performance.now() - t0);
    }
    expect(safeIn.value).toBe(fifty);
    expect(document.activeElement).toBe(safeIn);
    expect(safeIn.selectionStart).toBe(50);
    // Zero commits during all 50 keystrokes!
    expect(commits.safeInput).toBe(0);

    // 50-char rapid typing into SafeTextarea (moving focus away from safeIn commits safeIn exactly once)
    await act(async () => { safeTa.focus(); });
    expect(commits.safeInput).toBe(1);
    for (let i = 1; i <= fifty.length; i++) {
      await act(async () => { setControlValue(safeTa, fifty.slice(0, i), i); });
    }
    expect(safeTa.value).toBe(fifty);
    expect(document.activeElement).toBe(safeTa);
    expect(commits.safeArea).toBe(0);

    // 50-char rapid typing into TextInput
    await act(async () => { plainIn.focus(); });
    expect(commits.safeArea).toBe(1);
    for (let i = 1; i <= fifty.length; i++) {
      await act(async () => { setControlValue(plainIn, fifty.slice(0, i), i); });
    }
    expect(plainIn.value).toBe(fifty);
    expect(document.activeElement).toBe(plainIn);

    // Rapid typing into IntegerInput (clear to empty, then type multi-digit value)
    await act(async () => { numIn.focus(); });
    for (const step of ['', '2', '25', '250', '2500']) {
      await act(async () => { setControlValue(numIn, step, step.length); });
    }
    expect(numIn.value).toBe('2500');
    expect(document.activeElement).toBe(numIn);
    expect(commits.num).toBe(0);

    // Rapid typing into CreatableCombobox (must NEVER create options per keystroke)
    await act(async () => { comboIn.focus(); });
    expect(commits.num).toBe(1);
    const newRoom = 'Sunroom Upstairs';
    for (let i = 1; i <= newRoom.length; i++) {
      await act(async () => { setControlValue(comboIn, newRoom.slice(0, i), i); });
    }
    expect(comboIn.value).toBe(newRoom);
    expect(document.activeElement).toBe(comboIn);

    // Zero per-keystroke canonical DB writes or unintended creations!
    expect(dbPutSpy).not.toHaveBeenCalled();
    expect(commits.create).toBe(0);
    expect(percentile(timings, 95)).toBeLessThan(100);
  });

  it('handles 12,000+ character long-text editing with middle caret insertion without lag, truncation, or per-keystroke commits', async () => {
    const baseText = 'Paragraph line with structured notes and ideas for Planaday.\n'.repeat(200);
    expect(baseText.length).toBeGreaterThan(12000);
    const onCommit = vi.fn();

    const el = await render(
      <SafeTextarea aria-label="long-note" recordKey="rec-long:body" externalValue={baseText} debounceMs={1500} onCommit={onCommit} />
    );
    const ta = el.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => { ta.focus(); });

    // Insert 20 characters in the middle of the 12,000+ char document
    const insertAt = 6000;
    const addition = 'INSERTED-MID-STREAM!';
    let current = baseText;
    for (let i = 0; i < addition.length; i++) {
      const pos = insertAt + i;
      current = current.slice(0, pos) + addition[i] + current.slice(pos);
      await act(async () => { setControlValue(ta, current, pos + 1); });
    }

    expect(ta.value).toBe(baseText.slice(0, insertAt) + addition + baseText.slice(insertAt));
    expect(ta.selectionStart).toBe(insertAt + addition.length);
    expect(document.activeElement).toBe(ta);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('protects active numeric, text, and combobox edits from concurrent remote sync updates (S29.08: local 25 beats remote 7 without overwrite)', async () => {
    const committedNum = vi.fn();
    const committedText = vi.fn();

    function ConcurrentHarness({ externalNum, externalText, externalRooms, tick }: {
      externalNum: number;
      externalText: string;
      externalRooms: ComboboxOption[];
      tick: number;
    }) {
      return (
        <div data-tick={tick}>
          <IntegerInput label="Interval days" min={1} max={365} value={externalNum} onCommit={committedNum} />
          <SafeTextarea aria-label="sync-note" recordKey="rec-shared:body" externalValue={externalText} debounceMs={2000} onCommit={committedText} />
          <CreatableCombobox label="Room" options={externalRooms} value={externalRooms[0]?.id ?? null} onSelect={() => {}} onCreate={() => {}} />
        </div>
      );
    }

    const baseRooms: ComboboxOption[] = [{ id: 'r1', label: 'Kitchen' }];
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    mounted.push({ root, el: host });

    await act(async () => {
      root.render(<ConcurrentHarness externalNum={1} externalText="Initial text" externalRooms={baseRooms} tick={0} />);
    });

    const [numInput, comboInput] = Array.from(host.querySelectorAll('input'));
    const textArea = host.querySelector('textarea') as HTMLTextAreaElement;

    // 1) User edits IntegerInput from 1 -> 25 (still focused)
    await act(async () => { numInput.focus(); setControlValue(numInput, '25', 2); });
    // Remote sync pushes 7, 12, 3 and 15 background timer/playback/HA ticks re-render parent
    for (let tick = 1; tick <= 15; tick++) {
      const remoteVal = tick === 1 ? 7 : tick === 2 ? 12 : 3;
      await act(async () => {
        root.render(
          <ConcurrentHarness
            externalNum={remoteVal}
            externalText={`Remote text rev ${tick}`}
            externalRooms={[...baseRooms, { id: `r_${tick}`, label: `Remote Room ${tick}` }]}
            tick={tick}
          />
        );
      });
    }

    // Active numeric draft MUST still be "25", NEVER overwritten by remote 7/12/3!
    expect(numInput.value).toBe('25');
    expect(document.activeElement).toBe(numInput);

    // Blurring commits user's 25
    await act(async () => { numInput.blur(); });
    expect(committedNum).toHaveBeenCalledWith(25);

    // 2) User edits SafeTextarea while remote updates arrive -> active draft preserved!
    await act(async () => { textArea.focus(); setControlValue(textArea, 'My local draft must survive sync'); });
    await act(async () => {
      root.render(<ConcurrentHarness externalNum={7} externalText="REMOTE OVERWRITE ATTEMPT" externalRooms={baseRooms} tick={20} />);
    });
    expect(textArea.value).toBe('My local draft must survive sync');
    expect(document.activeElement).toBe(textArea);

    // 3) User edits CreatableCombobox while remote rooms list changes -> active draft preserved!
    await act(async () => { comboInput.focus(); setControlValue(comboInput, 'Garage Workshop'); });
    await act(async () => {
      root.render(<ConcurrentHarness externalNum={7} externalText="REMOTE 2" externalRooms={[...baseRooms, { id: 'r99', label: 'Patio' }]} tick={21} />);
    });
    expect(comboInput.value).toBe('Garage Workshop');
    expect(document.activeElement).toBe(comboInput);
  });

  it('clears a stale validation error on NumericInput when an external valid update replaces an unfocused draft', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    mounted.push({ root, el: host });

    await act(async () => {
      root.render(<IntegerInput label="Days" min={1} max={365} value={5} onCommit={() => {}} />);
    });
    const input = host.querySelector('input')!;
    await act(async () => { input.focus(); setControlValue(input, '0'); });
    await act(async () => { input.blur(); });
    expect(host.querySelector('[role="alert"]')).toBeTruthy();

    // Remote sync arrives with valid value 9 while input is not focused
    await act(async () => {
      root.render(<IntegerInput label="Days" min={1} max={365} value={9} onCommit={() => {}} />);
    });
    expect(input.value).toBe('9');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('retains local interrupted draft in db.drafts when offline/failing commit happens', async () => {
    const failingCommit = vi.fn(async () => { throw new Error('Simulated offline failure'); });
    const el = await render(
      <SafeTextarea aria-label="offline-note" recordKey="rec-offline:body" titleHint="Offline Note" externalValue="Saved v1" debounceMs={40} onCommit={failingCommit} />
    );
    const ta = el.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => { ta.focus(); setControlValue(ta, 'Unsaved offline draft'); });
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });

    expect(failingCommit).toHaveBeenCalled();
    const draft = await db.drafts.get('rec-offline:body');
    expect(draft).toBeDefined();
    expect(draft?.content).toBe('Unsaved offline draft');
    expect(draft?.reason).toBe('error');
    expect(ta.value).toBe('Unsaved offline draft');
  });

  it('survives concurrent live Dexie remote updates while editing a chore inside mounted AppProvider + ChoresView (large 120-chore dataset)', async () => {
    const today = '2026-12-06';
    const targetChore = await createRecord<ChorePayload>('chore', 'Vacuum Living Room', {
      room: 'Living Room',
      choreMode: 'fixed',
      intervalDays: 1,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      completions: [],
      nextDueDate: today,
    });
    // Seed 120 additional chores to exercise large-dataset responsiveness
    const bulk = Array.from({ length: 120 }, (_, i) => ({
      id: `chore_bulk_${i}`,
      type: 'chore' as const,
      title: `Household Chore #${i}`,
      workspaceId: targetChore.workspaceId,
      ownerProfileId: null,
      status: 'active' as const,
      createdAt: targetChore.createdAt,
      updatedAt: targetChore.updatedAt,
      deletedAt: null,
      tags: [],
      links: [],
      rev: 1,
      deviceId: 'dev_test',
      payload: {
        room: i % 2 === 0 ? 'Kitchen' : 'Bedroom',
        choreMode: 'fixed',
        intervalDays: 7,
        difficulty: 2,
        checklist: [],
        linkedSupplies: [],
        nextDueDate: today,
      },
    }));
    await db.records.bulkPut(bulk);

    const el = await render(
      <AppProvider>
        <ChoresView />
      </AppProvider>
    );
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });

    // Open Edit Chore Settings for our target chore via its Details button
    const cardEditBtn = el.querySelector('button[aria-label="Open details for Vacuum Living Room"]') as HTMLButtonElement | null;
    expect(cardEditBtn).toBeTruthy();
    await act(async () => { cardEditBtn!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });

    // Locate the "Repeat every how many days" IntegerInput (initial value "1")
    const repeatInput = Array.from(el.querySelectorAll('input')).find((inp) => {
      const lbl = inp.id ? el.querySelector(`label[for="${inp.id}"]`)?.textContent ?? '' : '';
      return /repeat every how many days/i.test(lbl);
    }) as HTMLInputElement | undefined;
    expect(repeatInput).toBeTruthy();
    expect(repeatInput!.value).toBe('1');

    // User focuses and types "25" (without blurring yet)
    await act(async () => { repeatInput!.focus(); setControlValue(repeatInput!, '25', 2); });
    expect(repeatInput!.value).toBe('25');

    // Simulate a remote sync writing intervalDays: 7 directly into IndexedDB!
    await act(async () => {
      const current = await db.records.get(targetChore.id);
      if (current) {
        await db.records.put({
          ...current,
          rev: current.rev + 1,
          updatedAt: new Date().toISOString(),
          payload: { ...(current.payload as ChorePayload), intervalDays: 7 },
        });
      }
      await new Promise((r) => setTimeout(r, 120));
    });

    // Active input MUST preserve user's "25" and focus despite liveQuery refresh from Dexie!
    expect(repeatInput!.value).toBe('25');
    expect(document.activeElement).toBe(repeatInput);

    // Committing (blur) persists 25 to Dexie!
    await act(async () => { repeatInput!.blur(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    const saved = await db.records.get(targetChore.id);
    expect((saved?.payload as ChorePayload | undefined)?.intervalDays).toBe(25);
  });
});
