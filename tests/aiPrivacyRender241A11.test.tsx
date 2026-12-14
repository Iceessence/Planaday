// Prompt 2.4.1A11 §8: All-in-One → Automations & AI → Propose Suggestion, rendered with synthetic settings and a
// controlled fetch. A refused suggestion says so and makes no request to the AI host.
import React, { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { db, getOrInitSettings } from '../src/core/db';
import { AppProvider } from '../src/core/AppContext';
import { StudioExtrasView } from '../src/modules/life/StudioExtrasView';
import { AiAssistantView } from '../src/modules/ai/AiAssistantView';
import type { AiConfig } from '../src/core/types';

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

describe('AI Assistant settings keep the All-in-One helpers [contract:ai.send.consent]', () => {
  const checkbox = (label: string) => Array.from(document.querySelectorAll('label')).find(l => l.textContent?.includes(label))!.querySelector('input')!;
  const saved = () => db.settings.get('app-settings');
  const until = async (check: () => Promise<boolean>, label: string) => {
    for (let n = 0; n < 150; n++) {
      if (await check()) return;
      await act(async () => { await new Promise(done => setTimeout(done, 20)); });
    }
    throw new Error('Timed out waiting for ' + label);
  };
  it('turning on the opt-in where a refusal points leaves the helpers on; only the assistant switch changes them [contract:ai.send.consent:persistence,workflow]', async () => {
    const base = await getOrInitSettings();
    await db.settings.put({ ...base, onboardingCompleted: true, aiEnabled: true, aiConfig: { ...base.aiConfig, enabled: false, allowExternalData: false } as AiConfig });
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    unmount = () => root.unmount();
    await act(async () => root.render(<AppProvider><AiAssistantView /></AppProvider>));
    await wait(() => Array.from(document.querySelectorAll('label')).some(l => l.textContent?.includes('Explicit Privacy Opt-In')), 'the opt-in');
    await act(async () => { checkbox('Explicit Privacy Opt-In').click(); });
    await until(async () => (await saved())?.aiConfig?.allowExternalData === true, 'the opt-in to be saved');
    expect((await saved())?.aiEnabled).toBe(true);
    expect((await saved())?.aiConfig?.enabled).toBe(false);
    await act(async () => { checkbox('Enable Optional AI Assistant').click(); });
    await until(async () => (await saved())?.aiConfig?.enabled === true, 'the assistant switch to be saved');
    expect((await saved())?.aiEnabled).toBe(true);
    await act(async () => { checkbox('Enable Optional AI Assistant').click(); });
    await until(async () => (await saved())?.aiConfig?.enabled === false, 'the assistant switch off to be saved');
    expect((await saved())?.aiEnabled).toBe(false);
  });
});
