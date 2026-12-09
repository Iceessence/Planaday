// Prompt 2.1 (PHONE-02, NAV-02, LAYOUT-02-01 foundation): presentation modes, the Phone Mode matrix and Back.
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetBackNavigationForTests,
  canGoBack,
  handleBack,
  installBackNavigation,
  registerBackHandler,
  registerBackLayer,
  setBackHistory,
  setLayerBackStep,
} from '../src/core/backNavigation';
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import {
  capabilityForPresentation,
  PRESENTATION_MODES,
  presentationModeChoice,
  resolvePresentationMode,
  selectablePresentationModes,
  shouldRecommendPhoneMode,
} from '../src/core/presentationMode';
import { ModalDialog } from '../src/components/Common/ModalDialog';
import { ActionSheet, ConfirmSheet } from '../src/components/Common/Mobile';

describe('Prompt 2.1 presentation modes', () => {
  it('reserves stable identifiers for all seven modes and offers only the delivered ones', () => {
    expect(PRESENTATION_MODES.map(mode => mode.id)).toEqual(['simple', 'advanced', 'phone', 'game_menu', 'computer', 'minimalist', 'custom']);
    // Prompt 2.4 delivered Game Menu and Computer; Minimalist (2.5) and Custom (2.6) stay planned.
    expect(selectablePresentationModes().map(mode => mode.id)).toEqual(['simple', 'advanced', 'phone', 'game_menu', 'computer']);
    expect(presentationModeChoice('computer')).toEqual({ device: { presentationMode: 'computer' }, settings: { interfaceMode: 'advanced' } });
    expect(() => presentationModeChoice('minimalist')).toThrow(/not available yet/);
    expect(() => presentationModeChoice('custom')).toThrow(/not available yet/);
  });

  it('prefers the device choice, then the workspace preference, and never switches an existing installation silently', () => {
    expect(resolvePresentationMode({ interfaceMode: 'simple' }, undefined)).toBe('simple');
    expect(resolvePresentationMode({ interfaceMode: 'advanced' }, undefined)).toBe('advanced');
    expect(resolvePresentationMode(undefined, undefined)).toBe('advanced');
    // An Android phone may use Phone while the same account's Windows computer keeps Advanced.
    expect(resolvePresentationMode({ interfaceMode: 'advanced' }, 'phone')).toBe('phone');
    expect(resolvePresentationMode({ interfaceMode: 'simple' }, 'phone')).toBe('phone');
    // A planned or unknown stored value falls back instead of breaking the shell.
    expect(resolvePresentationMode({ interfaceMode: 'simple' }, 'custom')).toBe('simple');
    expect(resolvePresentationMode({ interfaceMode: 'advanced' }, 42)).toBe('advanced');
    expect(shouldRecommendPhoneMode('android', undefined)).toBe(true);
    expect(shouldRecommendPhoneMode('android', 'advanced')).toBe(false);
    expect(shouldRecommendPhoneMode('other', undefined)).toBe(false);
  });

  it('gives Phone the full Advanced capability and changes nothing but the mode and its capability', () => {
    expect(capabilityForPresentation('phone')).toBe('advanced');
    expect(capabilityForPresentation('simple')).toBe('simple');
    expect(presentationModeChoice('phone')).toEqual({ device: { presentationMode: 'phone' }, settings: { interfaceMode: 'advanced' } });
    expect(presentationModeChoice('simple')).toEqual({ device: { presentationMode: 'simple' }, settings: { interfaceMode: 'simple' } });
  });

  it('lists every view the shell can render in the Phone Mode matrix', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    const rendered = new Set([...app.matchAll(/activeView === '([a-z_]+)'/g)].map(match => match[1]));
    expect(rendered.size).toBeGreaterThan(40);
    for (const view of rendered) expect(PHONE_MODULE_MATRIX, view).toHaveProperty(view);
    // The five views 2.1 completed stay dedicated and attributed to 2.1; every other view is completed by 2.2
    // (tests/phoneModeModules22.test.tsx checks that rollout).
    const completedIn21 = Object.entries(PHONE_MODULE_MATRIX).filter(([, entry]) => entry.completes === '2.1').map(([view]) => view).sort();
    expect(completedIn21).toEqual(['alarms', 'clock', 'music', 'stopwatch', 'timers']);
    for (const view of completedIn21) expect(PHONE_MODULE_MATRIX[view as keyof typeof PHONE_MODULE_MATRIX].presentation).toBe('dedicated');
  });
});

function openDialog(attrs: Record<string, string> = {}): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  for (const [name, value] of Object.entries(attrs)) dialog.setAttribute(name, value);
  dialog.setAttribute('open', '');
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.removeAttribute('open');
  });
  document.body.appendChild(dialog);
  return dialog;
}

describe('Prompt 2.1 Back precedence', () => {
  beforeEach(() => {
    __resetBackNavigationForTests();
    document.body.innerHTML = '';
    document.documentElement.dataset.keyboardOpen = 'false';
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('takes exactly one step per press: keyboard, topmost layer, unsaved changes, editor, detail, module history, then the system', () => {
    const calls: string[] = [];
    setBackHistory(1, () => { calls.push('history'); setBackHistory(0, null); });
    const removeDetail = registerBackHandler('detail', () => { calls.push('detail'); removeDetail(); });
    const removeEditor = registerBackHandler('editor', () => { calls.push('editor'); removeEditor(); });
    const removeUnsaved = registerBackHandler('unsaved', () => { calls.push('unsaved'); removeUnsaved(); });
    const dialog = openDialog();
    const input = document.createElement('input');
    dialog.appendChild(input);
    input.focus();
    document.documentElement.dataset.keyboardOpen = 'true';

    expect(handleBack()).toBe(true);
    expect(document.activeElement).not.toBe(input); // the keyboard first; the dialog is still open
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(handleBack()).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(false);
    for (let press = 0; press < 4; press++) expect(handleBack()).toBe(true);
    expect(calls).toEqual(['unsaved', 'editor', 'detail', 'history']);
    expect(canGoBack()).toBe(false);
    expect(handleBack()).toBe(false); // Android's own root behavior
  });

  it('closes the most recently opened layer first and never dismisses a protected one [contract:alarms.ringing.back]', () => {
    const lower = openDialog();
    const closeMenu = vi.fn();
    const removeMenu = registerBackLayer(closeMenu);
    handleBack();
    expect(closeMenu).toHaveBeenCalledTimes(1);
    expect(lower.hasAttribute('open')).toBe(true);
    removeMenu();
    const alarm = openDialog({ 'data-back': 'protect' });
    expect(handleBack()).toBe(true);
    expect(alarm.hasAttribute('open')).toBe(true);
    expect(lower.hasAttribute('open')).toBe(true);
  });

  it('lets a layer go back inside itself before it closes, as Now Playing does from Queue to the player', () => {
    const nowPlaying = openDialog();
    let tab = 'queue';
    setLayerBackStep(nowPlaying, () => {
      if (tab === 'player') return false;
      tab = 'player';
      return true;
    });
    handleBack();
    expect(tab).toBe('player');
    expect(nowPlaying.hasAttribute('open')).toBe(true);
    handleBack();
    expect(nowPlaying.hasAttribute('open')).toBe(false);
  });

  it('keeps the Android Back callback enabled only while Planaday has something to go back from', async () => {
    let backPressed: (() => void) | null = null;
    const native = {
      setBackHandling: vi.fn().mockResolvedValue({ enabled: true }),
      performSystemBack: vi.fn().mockResolvedValue(undefined),
      addListener: vi.fn((_event: string, listener: () => void) => {
        backPressed = listener;
        return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) });
      }),
    };
    (window as unknown as { Capacitor: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: { PlanadayNavigation: native } };
    installBackNavigation();
    await Promise.resolve();
    expect(native.setBackHandling).toHaveBeenLastCalledWith({ enabled: false });
    const back = vi.fn(() => setBackHistory(0, null));
    setBackHistory(1, back);
    await Promise.resolve();
    expect(native.setBackHandling).toHaveBeenLastCalledWith({ enabled: true });
    backPressed!();
    expect(back).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(native.setBackHandling).toHaveBeenLastCalledWith({ enabled: false });
    // A press that arrives after the state changed is handed to the system instead of being swallowed.
    backPressed!();
    await vi.waitFor(() => expect(native.performSystemBack).toHaveBeenCalledTimes(1));
  });

  it('registers the Android navigation plugin with predictive Back in the generated project', () => {
    const script = readFileSync('scripts/configure-android.mjs', 'utf8');
    expect(script).toContain("'PlanadayNavigationPlugin.java'");
    expect(script).toContain('registerPlugin(PlanadayNavigationPlugin.class);');
    expect(script).toContain('android:enableOnBackInvokedCallback="true"');
    const plugin = readFileSync('android-native/PlanadayNavigationPlugin.java', 'utf8');
    expect(plugin).toContain('getOnBackPressedDispatcher().addCallback(activity, callback)');
    expect(plugin).toContain('@CapacitorPlugin(name = "PlanadayNavigation")');
    expect(plugin).not.toMatch(/onTouchEvent|MotionEvent|GestureDetector/);
  });
});

describe('Prompt 2.1 shared sheets and Back', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    __resetBackNavigationForTests();
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
  });
  afterEach(() => act(() => root.unmount()));

  it('closes a sheet with Back, keeps a ringing alarm, and shows every action with its full label [contract:alarms.ringing.back:presentation]', async () => {
    const closeSheet = vi.fn();
    const select = vi.fn();
    const dismissAlarm = vi.fn();
    await act(async () => root.render(<>
      <ModalDialog open title="Alarm" onClose={dismissAlarm} backProtected><p>Wake up</p></ModalDialog>
      <ActionSheet open title="Song actions" onClose={closeSheet} actions={[
        { id: 'download', label: 'Download Song', onSelect: select },
        { id: 'details', label: 'Details', onSelect: select },
        'separator',
        { id: 'stats', label: 'Statistics', onSelect: select },
      ]} />
    </>));
    const items = [...document.querySelectorAll('.dp-action-sheet-item')].map(item => item.textContent);
    expect(items).toEqual(['Download Song', 'Details', 'Statistics']);
    await act(async () => { handleBack(); });
    expect(closeSheet).toHaveBeenCalledTimes(1);
    expect(dismissAlarm).not.toHaveBeenCalled();
  });

  it('confirms a destructive action with the cancel button focused first', async () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    await act(async () => root.render(<ConfirmSheet open title="Clear downloads?" message="32 downloaded songs will be removed from this device."
      confirmLabel="Clear 32 downloads" onConfirm={confirm} onCancel={cancel} />));
    expect(document.activeElement?.textContent).toBe('Cancel');
    const buttons = [...document.querySelectorAll('.dp-dialog-footer button')] as HTMLButtonElement[];
    expect(buttons.map(button => button.textContent)).toEqual(['Cancel', 'Clear 32 downloads']);
    await act(async () => buttons[1].click());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });
});
