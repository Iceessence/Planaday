import React, { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { db, getOrInitSettings } from '../src/core/db';
import { AppProvider, useApp } from '../src/core/AppContext';
import { __resetBackNavigationForTests, handleBack } from '../src/core/backNavigation';
import { GuideView } from '../src/modules/life/GuideView';

HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
HTMLDialogElement.prototype.close ??= function () { this.open = false; };
let unmount: (() => void) | undefined;
afterEach(() => {
  act(() => unmount?.()); unmount = undefined;
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
  document.body.replaceChildren();
  __resetBackNavigationForTests();
  window.history.replaceState(null, '', '#');
});
const wait = async (test: () => unknown, label: string) => {
  for (let n = 0; n < 100; n++) {
    if (test()) return;
    await act(async () => { await new Promise(done => setTimeout(done, 20)); });
  }
  throw new Error('Timed out waiting for ' + label);
};
const buttonNamed = (name: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.trim().includes(name));

async function renderGuide(patch: Record<string, unknown> = {}) {
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, ...patch });
  function Fixture() {
    const app = useApp();
    const { setActiveView } = app;
    React.useEffect(() => { setActiveView('guide'); }, [setActiveView]);
    return <><output id="view">{app.activeView}</output>{app.activeView === 'guide' && <GuideView />}</>;
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  unmount = () => root.unmount();
  await act(async () => root.render(<AppProvider><Fixture /></AppProvider>));
  await wait(() => document.querySelector('#view')?.textContent, 'the app');
  await wait(() => buttonNamed('Help Center'), 'the Guide');
}
async function openHelp() {
  await act(async () => { const button = buttonNamed('Help Center')!; button.focus(); button.click(); });
  await wait(() => document.querySelector('dialog.dp-help input'), 'the Help Center');
}
async function searchFor(text: string) {
  const input = document.querySelector<HTMLInputElement>('dialog.dp-help input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Public Help Center entry from the Guide', () => {
  it('opens search first beneath the Guide, closes with Back and keeps the directory and changelog [contract:help.center.publicEntry:workflow,accessibility]', async () => {
    await renderGuide();
    expect(document.querySelector('dialog.dp-help')).toBeNull();
    await openHelp();
    expect(document.querySelector('dialog.dp-help article')).toBeNull();
    expect(document.querySelector('dialog.dp-help')!.getAttribute('aria-label')).toBe('Help and Feature Explorer');
    expect(document.activeElement).toBe(document.querySelector('dialog.dp-help input'));
    expect(buttonNamed('Feature Directory')).toBeTruthy();
    expect(buttonNamed('Changelog')).toBeTruthy();
    await act(async () => { handleBack(); });
    expect(document.querySelector('dialog.dp-help')).toBeNull();
    expect(document.querySelector('#view')!.textContent).toBe('guide');
    expect(document.activeElement).toBe(buttonNamed('Help Center'));
  });

  it('finds a topic by a search term offline, opens its live destination and changes no record [contract:help.center.publicEntry:workflow,offline]', async () => {
    await renderGuide();
    const records = await db.records.count();
    const requests = vi.spyOn(globalThis, 'fetch');
    await openHelp();
    await searchFor('shuffle all downloaded');
    await wait(() => document.querySelector('[data-topic="article.downloads"]'), 'the downloads topic');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-topic="article.downloads"]')!.click());
    expect(document.querySelector('dialog.dp-help article h2')!.textContent).toContain('downloaded music');
    await act(async () => document.querySelector<HTMLButtonElement>('dialog.dp-help article .dp-btn-primary')!.click());
    await wait(() => document.querySelector('#view')!.textContent === 'music', 'Music');
    expect(document.querySelector('dialog.dp-help')).toBeNull();
    expect(requests).not.toHaveBeenCalled();
    expect(await db.records.count()).toBe(records);
  });

  it('reports a turned-off module with its recovery and does not open it [contract:help.center.publicEntry:permission,recovery]', async () => {
    const settings = await getOrInitSettings();
    await renderGuide({ enabledModules: { ...settings.enabledModules, chores: false } });
    await openHelp();
    await searchFor('chores');
    await wait(() => document.querySelector('[data-topic="module.chores"]'), 'the Chores topic');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-topic="module.chores"]')!.click());
    const article = document.querySelector('dialog.dp-help article')!;
    expect(article.textContent).toContain('Disabled');
    expect(article.textContent).toContain('This module is turned off');
    expect(article.querySelector('.dp-btn-primary')).toBeNull();
    expect(document.querySelector('#view')!.textContent).toBe('guide');
  });

  it('marks a destination Permission required while Android reports the permission denied, then rechecks [contract:help.center.publicEntry:permission,native]', async () => {
    await renderGuide();
    let display = 'denied';
    let fullScreen = true;
    (globalThis as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true, getPlatform: () => 'android',
      Plugins: { PlanadayAlarmAudio: { getAlarmRegistry: async () => ({ canUseFullScreenIntent: fullScreen }) },
        LocalNotifications: { checkPermissions: async () => ({ display }), requestPermissions: async () => ({ display }) } },
    };
    await openHelp();
    await searchFor('alarm schedule');
    await wait(() => document.querySelector('[data-topic="feature.alarms.schedule"]'), 'the alarm schedule topic');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-topic="feature.alarms.schedule"]')!.click());
    await wait(() => document.querySelector('dialog.dp-help article')?.textContent?.includes('Permission required'), 'the denied state');
    expect(document.querySelector('dialog.dp-help article .dp-btn-primary')).toBeNull();
    expect(document.querySelector('#view')!.textContent).toBe('guide');
    display = 'granted';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await wait(() => !document.querySelector('dialog.dp-help article')?.textContent?.includes('Permission required'), 'the recheck');
    expect(document.querySelector('dialog.dp-help article .dp-btn-primary')).toBeTruthy();
    fullScreen = false;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await wait(() => document.querySelector('dialog.dp-help article')?.textContent?.includes('Permission required'), 'full screen revoked');
    expect(document.querySelector('dialog.dp-help article .dp-btn-primary')).toBeNull();
    fullScreen = true;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await wait(() => document.querySelector('dialog.dp-help article .dp-btn-primary'), 'full screen restored');
  });
});
