// Prompt 2.4.1A11 §8: All-in-One → Automations & AI → Propose Suggestion, rendered with synthetic settings and a
// controlled fetch. A refused suggestion says so and makes no request to the AI host.
import React, { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { db, getOrInitSettings } from '../src/core/db';
import { AppProvider } from '../src/core/AppContext';
import { StudioExtrasView } from '../src/modules/life/StudioExtrasView';

let unmount: (() => void) | undefined;
afterEach(() => {
  act(() => unmount?.()); unmount = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
const wait = async (test: () => unknown, label: string) => {
  for (let n = 0; n < 150; n++) {
    if (test()) return;
    await act(async () => { await new Promise(done => setTimeout(done, 20)); });
  }
  throw new Error('Timed out waiting for ' + label);
};
const propose = () => Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Propose Suggestion'));

async function renderHelper(patch: Record<string, unknown>) {
  const base = await getOrInitSettings();
  await db.settings.put({ ...base, onboardingCompleted: true, aiEnabled: true, aiModel: 'synthetic-model', ...patch });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  unmount = () => root.unmount();
  await act(async () => root.render(<AppProvider><StudioExtrasView mode="automations" /></AppProvider>));
  await wait(propose, 'Propose Suggestion');
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text for the AI suggestion"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Synthetic test text: buy flour.');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Propose Suggestion in All-in-One [contract:ai.send.consent]', () => {
  it('refuses an external endpoint without the opt-in, says nothing was sent, and makes no request [contract:ai.send.consent:workflow,accessibility]', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const base = await getOrInitSettings();
    await renderHelper({ aiEndpoint: 'https://ai.example.test', aiConfig: { ...base.aiConfig, allowExternalData: false } });
    await act(async () => { propose()!.click(); });
    await wait(() => document.querySelector('[role="alert"]')?.textContent?.includes('Nothing was sent.'), 'the refusal');
    expect(document.querySelector('[role="alert"]')!.textContent).toMatch(/Privacy Guard/);
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes('ai.example.test'))).toEqual([]);
  });

  it('sends the pasted text to a local endpoint and shows the proposal for review [contract:ai.send.consent:workflow]', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => String(url).includes('127.0.0.1:11434')
      ? new Response(JSON.stringify({ response: 'Synthetic proposal' }), { headers: { 'Content-Type': 'application/json' } })
      : new Response('{}'));
    await renderHelper({ aiEndpoint: 'http://127.0.0.1:11434' });
    await act(async () => { propose()!.click(); });
    await wait(() => document.body.textContent?.includes('Synthetic proposal'), 'the proposal');
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).startsWith('http://127.0.0.1:11434/api/generate'))).toHaveLength(1);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});
