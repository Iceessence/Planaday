// The interaction audit's sample alarm must not be able to ring while the audit runs. The alarm editor defaults to 07:00
// and alarm creation offers no Undo, so a run that crossed 07:00 in the runner's time zone saw the ringing-alarm dialog,
// which Back must not close, in whichever workflow was open (native run 48006546244). fillAndSave now gives the sample
// alarm a time hours ahead, as the fixture's alarms have, and reports whether the editor took it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error JavaScript module without type declarations.
import { fillAndSave } from '../scripts/lib/workflowProbe.mjs';

const box = { width: 120, height: 24, top: 10, left: 10, right: 130, bottom: 34, x: 10, y: 10, toJSON() { return this; } };

function editor(fields: string): HTMLElement {
  document.body.innerHTML = `<div role="dialog" aria-label="New Alarm">${fields}<button type="submit">Create Alarm</button></div>`;
  return document.querySelector('[role="dialog"]') as HTMLElement;
}

describe('interaction audit sample alarm', () => {
  const original = Element.prototype.getBoundingClientRect;
  beforeEach(() => {
    Element.prototype.getBoundingClientRect = () => box as DOMRect;
    vi.useFakeTimers({ now: new Date(2026, 11, 8, 6, 59, 30), shouldAdvanceTime: true });
  });
  afterEach(() => {
    Element.prototype.getBoundingClientRect = original;
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('sets the alarm 12 hours from now instead of the editor default, so it cannot ring during a run', async () => {
    editor('<input type="text" aria-label="Alarm label"><input type="time" aria-label="Alarm time" value="07:00">');
    const result = await fillAndSave({ title: 'Audit sample alarms', settleMs: 5 });
    expect(result.submitted).toBe('Create Alarm');
    expect(result.alarm).toEqual({ time: '18:59', applied: true });
    expect((document.querySelector('[aria-label="Alarm time"]') as HTMLInputElement).value).toBe('18:59');
    expect((document.querySelector('[aria-label="Alarm label"]') as HTMLInputElement).value).toBe('Audit sample alarms');
  });

  it('negative control: reports an editor that keeps its own time, so the audit can flag it', async () => {
    const dialog = editor('<input type="text" aria-label="Alarm label"><input type="time" aria-label="Alarm time" value="07:00">');
    const time = dialog.querySelector('[aria-label="Alarm time"]') as HTMLInputElement;
    // A controlled field that ignores the change renders its old value again.
    time.addEventListener('input', () => { time.value = '07:00'; });
    const result = await fillAndSave({ title: 'Audit sample alarms', settleMs: 5 });
    expect(result.alarm).toEqual({ time: '18:59', applied: false });
  });

  it('leaves other editors and their time fields unchanged', async () => {
    editor('<input type="text" aria-label="Title"><input type="time" aria-label="Start time" value="07:30">');
    const result = await fillAndSave({ title: 'Audit sample calendar', settleMs: 5 });
    expect(result.submitted).toBe('Create Alarm');
    expect(result.alarm).toBeUndefined();
    expect((document.querySelector('[aria-label="Start time"]') as HTMLInputElement).value).toBe('07:30');
  });
});
