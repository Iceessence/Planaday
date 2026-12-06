// Prompt 2.2 (PHONE-02, S25.08–S25.10): every routed view has a dedicated Phone presentation, stable view IDs and
// deep links stay consistent with App.tsx, and the shared Phone pieces protect drafts on Cancel, Escape and Back.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ presentationMode: 'phone' as 'phone' | 'advanced' }));
vi.mock('../src/core/AppContext', () => ({ useApp: () => app }));

import { __resetBackNavigationForTests, handleBack } from '../src/core/backNavigation';
import { hasPhonePrimaryAction, parseViewHash, PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import { DialogActions, ModuleStage, PhoneDisclosure, PhoneFormSheet, ProtectedDialog } from '../src/components/Common/PhoneLayout';
// @ts-expect-error -- plain ESM script shared with scripts/input-inventory.mjs; it has no type declarations.
import { matrixEntries, screenCoverage, unnamedIconButtons } from '../scripts/lib/screenCoverage.mjs';

const ROOT = path.resolve(__dirname, '..');
const LAYOUTS = ['list', 'dashboard', 'editor', 'reader', 'tool', 'board', 'calendar', 'clock', 'music', 'settings'];

describe('Prompt 2.2 Phone Mode rollout', () => {
  it('gives every view a dedicated Phone presentation with a layout pattern and a described scope', () => {
    const entries = Object.entries(PHONE_MODULE_MATRIX);
    expect(entries.length).toBeGreaterThanOrEqual(62);
    const notDedicated = entries.filter(([, entry]) => entry.presentation !== 'dedicated').map(([view]) => view);
    expect(notDedicated).toEqual([]);
    for (const [view, entry] of entries) {
      expect(LAYOUTS, view).toContain(entry.layout);
      expect(entry.scope.trim().length, view).toBeGreaterThanOrEqual(10);
      expect(['2.1', '2.2'], view).toContain(entry.completes);
      // Bedtime is not a Clock tab (owner decision in 2.1); no scope may promise one.
      expect(entry.scope, view).not.toMatch(/bedtime/i);
    }
  });

  it('matches the views App.tsx routes, one for one, with each screen source on disk', () => {
    const screens = screenCoverage(ROOT) as Array<{ view: string; file: string | null; files: string[]; phone: { presentation: string } | null }>;
    const routed = screens.map(screen => screen.view).sort();
    expect(routed).toEqual(Object.keys(PHONE_MODULE_MATRIX).sort());
    for (const screen of screens) {
      expect(screen.file, screen.view).not.toBeNull();
      expect(screen.files.length, screen.view).toBeGreaterThan(0);
      expect(screen.phone?.presentation, screen.view).toBe('dedicated');
    }
  });

  it('reads the matrix source the same way the coverage ledger does', () => {
    const parsed = matrixEntries(ROOT) as Map<string, { layout: string; primaryAction: boolean }>;
    expect(parsed.size).toBe(Object.keys(PHONE_MODULE_MATRIX).length);
    for (const [view, entry] of Object.entries(PHONE_MODULE_MATRIX)) {
      expect(parsed.get(view)?.layout, view).toBe(entry.layout);
      expect(parsed.get(view)?.primaryAction, view).toBe(entry.primaryAction === true);
    }
  });

  it('opens deep links only for real, routable views', () => {
    expect(parseViewHash('#view/chores')).toBe('chores');
    expect(parseViewHash('  #view/home_assets ')).toBe('home_assets');
    expect(parseViewHash('#view/custom_tab')).toBeNull();
    expect(parseViewHash('#view/bedtime')).toBeNull();
    expect(parseViewHash('#view/Chores')).toBeNull();
    expect(parseViewHash('#view/chores/extra')).toBeNull();
    expect(parseViewHash('#settings/modules')).toBeNull();
    expect(parseViewHash('#view/__proto__')).toBeNull();
    for (const view of Object.keys(PHONE_MODULE_MATRIX)) {
      if (view !== 'custom_tab') expect(parseViewHash(`#view/${view}`)).toBe(view);
    }
  });

  it('lets a view with its own primary action replace the shell Quick Capture button', () => {
    expect(hasPhonePrimaryAction('chores')).toBe(true);
    expect(hasPhonePrimaryAction('all_in_one')).toBe(true);
    expect(hasPhonePrimaryAction('settings')).toBe(false);
    expect(hasPhonePrimaryAction('music')).toBe(false);
  });

  it('names every icon-only button for screen readers (aria-label, aria-labelledby or title)', () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
      entry.isDirectory() ? walk(path.join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [path.join(dir, entry.name)] : []);
    const unnamed = walk(path.join(ROOT, 'src')).flatMap(file => {
      const lines = unnamedIconButtons(readFileSync(file, 'utf8')) as number[];
      return lines.map(line => `${path.relative(ROOT, file).split(path.sep).join('/')}:${line}`);
    });
    expect(unnamed).toEqual([]);
    expect(unnamedIconButtons('<button type="button" onClick={go}><Trash2 size={12} /></button>')).toEqual([1]);
    expect(unnamedIconButtons('<button type="button" aria-label="Delete card" onClick={go}><Trash2 size={12} /></button>')).toEqual([]);
    expect(unnamedIconButtons('<button type="button" onClick={go}><Plus size={12} /> Add</button>')).toEqual([]);
  });

  it('keeps toasts out of the Back stack so a saved-form toast never swallows Back', () => {
    const toast = readFileSync(path.join(ROOT, 'src/components/Common/ToastStack.tsx'), 'utf8');
    expect(toast).toMatch(/data-back="ignore"/);
  });
});

describe('Prompt 2.2 shared Phone pieces', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    __resetBackNavigationForTests();
    document.body.innerHTML = '';
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    app.presentationMode = 'phone';
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
  });
  afterEach(() => act(() => root.unmount()));

  const footerButtons = () => [...document.querySelectorAll('.dp-dialog-footer button')] as HTMLButtonElement[];
  const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text) as HTMLButtonElement | undefined;

  it('ModuleStage names the view and its Phone layout with stable attributes', async () => {
    await act(async () => root.render(<ModuleStage view="pantry"><p>Pantry</p></ModuleStage>));
    const stage = host.querySelector('.dp-module-stage') as HTMLElement;
    expect(stage.dataset.view).toBe('pantry');
    expect(stage.dataset.phoneLayout).toBe(PHONE_MODULE_MATRIX.pantry.layout);
  });

  it('a dirty ProtectedDialog asks before discarding on Cancel; Keep editing keeps the draft', async () => {
    const onClose = vi.fn();
    const onDiscard = vi.fn();
    await act(async () => root.render(
      <ProtectedDialog open title="Edit occasion" dirty onClose={onClose} onDiscard={onDiscard}
        footer={requestClose => <DialogActions formId="dp-test-form" onCancel={requestClose} saveLabel="Save" />}>
        <form id="dp-test-form"><input aria-label="Name" defaultValue="Changed" /></form>
      </ProtectedDialog>,
    ));
    await act(async () => { button('Cancel')!.click(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Keep editing')).toBeDefined();
    await act(async () => { button('Keep editing')!.click(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();

    await act(async () => { button('Cancel')!.click(); });
    await act(async () => { button('Discard')!.click(); });
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('system Back on a dirty sheet asks first instead of closing', async () => {
    const onClose = vi.fn();
    await act(async () => root.render(
      <ProtectedDialog open title="New chore" dirty onClose={onClose}><p>Draft</p></ProtectedDialog>,
    ));
    await act(async () => { handleBack(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Discard changes?');
  });

  it('a clean dialog closes at once, and Save submits the caller form by id', async () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    await act(async () => root.render(
      <ProtectedDialog open title="Edit" onClose={onClose}
        footer={requestClose => <DialogActions formId="dp-clean-form" onCancel={requestClose} saveLabel="Save" />}>
        <form id="dp-clean-form" onSubmit={onSubmit}><input aria-label="Name" /></form>
      </ProtectedDialog>,
    ));
    const save = footerButtons().find(b => b.textContent === 'Save')!;
    expect(save.getAttribute('form')).toBe('dp-clean-form');
    expect(save.type).toBe('submit');
    await act(async () => { (document.getElementById('dp-clean-form') as HTMLFormElement).requestSubmit(save); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => { button('Cancel')!.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('DialogActions holds Save while a field is invalid', async () => {
    await act(async () => root.render(<DialogActions formId="f" onCancel={() => {}} saveLabel="Add" saveDisabled />));
    expect(button('Add')!.disabled).toBe(true);
  });

  it('PhoneFormSheet is a sheet on a phone and the unchanged inline form elsewhere', async () => {
    await act(async () => root.render(
      <PhoneFormSheet phone={false} open onClose={() => {}} title="New task"><form id="inline-form" /></PhoneFormSheet>,
    ));
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.getElementById('inline-form')).not.toBeNull();

    await act(async () => root.render(
      <PhoneFormSheet phone open onClose={() => {}} title="New task"><form id="sheet-form" /></PhoneFormSheet>,
    ));
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('.dp-phone-form-sheet #sheet-form')).not.toBeNull();
  });

  it('PhoneDisclosure collapses on a phone with every control one tap away, and is unchanged elsewhere', async () => {
    await act(async () => root.render(
      <PhoneDisclosure phone label="Sort & filter" summary="2 active"><button type="button">Due date</button></PhoneDisclosure>,
    ));
    const toggle = host.querySelector('.dp-phone-disclosure-toggle') as HTMLButtonElement;
    const body = host.querySelector('.dp-phone-disclosure-body') as HTMLElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.hidden).toBe(true);
    expect(toggle.getAttribute('aria-controls')).toBe(body.id);
    await act(async () => { toggle.click(); });
    expect(body.hidden).toBe(false);
    expect(body.querySelector('button')?.textContent).toBe('Due date');

    await act(async () => root.render(
      <PhoneDisclosure phone={false} label="Sort & filter"><button type="button">Due date</button></PhoneDisclosure>,
    ));
    expect(host.querySelector('.dp-phone-disclosure')).toBeNull();
    expect(host.querySelector('button')?.textContent).toBe('Due date');
  });
});
