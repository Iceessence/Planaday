// Prompt 2.4.1A11 §7 (AL-004): the Command Palette offers what the module switches allow, through the shared check, and
// the NAV-02 address rule is unchanged: direct navigation still opens every registered destination.
import React, { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createRoot } from 'react-dom/client';
import { db, getOrInitSettings } from '../src/core/db';
import { AppProvider, useApp } from '../src/core/AppContext';
import { CommandPalette } from '../src/components/Common/CommandPalette';
import type { NavView } from '../src/core/types';

HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
HTMLDialogElement.prototype.close ??= function () { this.open = false; };
let unmount: (() => void) | undefined;
afterEach(() => {
  act(() => unmount?.()); unmount = undefined;
  document.body.replaceChildren();
});
const wait = async (test: () => unknown, label: string) => {
  for (let n = 0; n < 150; n++) {
    if (test()) return;
    await act(async () => { await new Promise(done => setTimeout(done, 20)); });
  }
  throw new Error('Timed out waiting for ' + label);
};

let app!: ReturnType<typeof useApp>;
async function renderApp(patch: Record<string, unknown> = {}, extra?: React.ReactNode) {
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, ...patch });
  function Fixture() {
    app = useApp();
    return <><output id="view">{app.activeView}</output>{extra}</>;
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  unmount = () => root.unmount();
  await act(async () => root.render(<AppProvider><Fixture /></AppProvider>));
  await wait(() => document.querySelector('#view')?.textContent, 'the app');
}
const view = () => document.querySelector('#view')!.textContent;
const go = async (target: NavView) => { await act(async () => { app.setActiveView(target); }); await wait(() => view() === target, target); };
const setModules = async (patch: Record<string, boolean>) => {
  await act(async () => { await app.patchSettings({ enabledModules: { ...app.settings.enabledModules, ...patch } }); });
  await wait(() => Object.entries(patch).every(([id, on]) => app.settings.enabledModules[id as never] === on), 'the module switches');
};
const offered = () => Array.from(document.querySelectorAll('dialog button')).map(el => el.textContent ?? '').join('\n');

describe('the palette follows the module switches [contract:navigation.palette.moduleSwitch]', () => {
  it('leaves out a turned-off module, AI Assistant included, keeps Smart Home for recovery, and offers modules again once on [contract:navigation.palette.moduleSwitch:permission,behavior]', async () => {
    await renderApp({}, <CommandPalette />);
    await act(async () => { app.setPaletteOpen(true); });
    await wait(() => offered().includes('Go to Rich Notes'), 'the palette');
    expect(app.settings.enabledModules.ai).toBe(false);
    expect(offered()).not.toContain('Go to Local & BYOK AI Assistant');
    await setModules({ ai: true, notes: false, smart_home: false });
    await wait(() => !offered().includes('Go to Rich Notes'), 'the palette update');
    expect(offered()).toContain('Go to Local & BYOK AI Assistant');
    expect(offered()).toContain('Go to Smart Home (Home Assistant)');
    expect(offered()).toContain('Go to Settings & Theme Studio');
    await setModules({ notes: true });
    await wait(() => offered().includes('Go to Rich Notes'), 'Notes again');
  });

  it('still offers destinations Simple leaves out of its menus [contract:navigation.palette.moduleSwitch:presentation]', async () => {
    await renderApp({ interfaceMode: 'simple' }, <CommandPalette />);
    await act(async () => { app.setPaletteOpen(true); });
    await wait(() => offered().includes('Go to Tasks'), 'the palette');
    expect(offered()).toContain('Go to PDF Reader & Editor');
    expect(offered()).toContain('Go to Home Dashboard');
  });
});

describe('direct navigation keeps the NAV-02 rule [contract:navigation.palette.moduleSwitch]', () => {
  it('opens a turned-off module and a destination Simple leaves out of its menus [contract:navigation.palette.moduleSwitch:workflow]', async () => {
    await renderApp({ interfaceMode: 'simple' });
    await setModules({ finance: false });
    await go('finance');
    await go('pdf_studio');
    expect(view()).toBe('pdf_studio');
  });
});
