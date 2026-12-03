import { seedProtectedSettings } from './credentialFixtures';
// Prompt 1.6: restore preview UI, credential-free diagnostics and the sign-in recovery path.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RestorePanel } from '../src/components/Settings/RestorePanel';
import { AppProvider } from '../src/core/AppContext';
import { exportFullZipBackup } from '../src/core/backup';
import { initCredentialStore, resetCredentialStoreForTests } from '../src/core/credentialStore';
import { createDefaultSettings, db, getOrInitSettings, updateSettings } from '../src/core/db';
import { recordReleaseHistory, readReleaseHistory, RELEASE_HISTORY_KEY } from '../src/core/releaseHistory';
import { createRecord } from '../src/core/repository';
import { collectStorageDiagnostics, formatSanitizedDiagnosticsReport } from '../src/core/storageDiagnostics';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));
const TOKEN = 'fixture-diagnostics-token-q7';

describe('Restore UI and recovery diagnostics', () => {
  let host: HTMLDivElement;
  let root: Root | null = null;
  beforeEach(async () => {
    resetCredentialStoreForTests();
    await Promise.all(db.tables.map(table => table.clear()));
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    root = null;
    host.remove();
    resetCredentialStoreForTests();
    localStorage.removeItem(RELEASE_HISTORY_KEY);
  });

  it('shows a preview with categories, restores the selection, reports the result and offers undo', async () => {
    await db.settings.put({ ...createDefaultSettings(), onboardingCompleted: true, syncServerUrl: 'http://planner.local:3005', themePresetId: 'at-backup' });
    const note = await createRecord('note', 'Backed up note', { content: 'x' });
    const zip = await exportFullZipBackup();
    await db.records.delete(note.id);
    await updateSettings({ syncServerUrl: 'http://planner-new.local:3005', themePresetId: 'later' });

    root = createRoot(host);
    await act(async () => { root!.render(<AppProvider><RestorePanel /></AppProvider>); });
    await act(async () => { await settle(300); });
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([zip], 'planaday-full-backup.zip', { type: 'application/zip' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await settle(400); });

    const preview = host.querySelector('[aria-label="Backup preview"]');
    expect(preview?.textContent).toContain('Verified (SHA-256)');
    expect(preview?.textContent).toMatch(/1 valid of 1: 1 new/);
    const boxes = Array.from(host.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    const labelOf = (box: HTMLInputElement) => box.closest('label')?.textContent ?? '';
    expect(boxes.find(box => labelOf(box).startsWith('Sync server addresses'))?.checked).toBe(false);
    expect(boxes.find(box => labelOf(box).startsWith('Planner records'))?.checked).toBe(true);

    const restore = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Restore selected')!;
    await act(async () => { restore.click(); await settle(500); });
    const report = host.querySelector('[aria-label="Restore report"]');
    expect(report?.textContent).toContain('Restore complete and verified');
    expect(report?.textContent).toMatch(/1 added/);
    expect(await db.records.get(note.id)).toBeTruthy();
    expect(await getOrInitSettings()).toMatchObject({ syncServerUrl: 'http://planner-new.local:3005', themePresetId: 'at-backup' });

    const undo = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.startsWith('Undo last restore'));
    expect(undo).toBeTruthy();
    await act(async () => { undo!.click(); await settle(500); });
    expect((await db.records.get(note.id))?.deletedAt).toBeTruthy();
    expect((await getOrInitSettings()).themePresetId).toBe('later');
  });

  it('shows a readable error and changes nothing when the file is not a backup', async () => {
    await db.settings.put({ ...createDefaultSettings(), onboardingCompleted: true });
    const before = JSON.stringify(await db.settings.toArray());
    root = createRoot(host);
    await act(async () => { root!.render(<AppProvider><RestorePanel /></AppProvider>); });
    await act(async () => { await settle(300); });
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['hello'], 'notes.json')], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await settle(300); });
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/not valid JSON/);
    expect(JSON.stringify(await db.settings.toArray())).toBe(before);
  });

  it('reports upgrade, credential and recovery state without revealing credentials', async () => {
    localStorage.setItem(RELEASE_HISTORY_KEY, JSON.stringify({ currentVersion: '5.0.10', currentSchema: 3, currentSince: '2026-11-01T00:00:00.000Z', previousVersion: null, previousSchema: null }));
    const history = recordReleaseHistory();
    expect(history).toMatchObject({ previousVersion: '5.0.10', previousSchema: 3 });
    expect(readReleaseHistory()?.currentVersion).not.toBe('5.0.10');
    await seedProtectedSettings({ ...createDefaultSettings(), syncServerUrl: 'http://planner.local:3005', syncAuthToken: TOKEN,
      ntfyPushUrl: 'https://ntfy.example.test/fixture-secret-topic', signedInServerId: 'srv_fixture_identity_0001', signedInUserId: 'usr_owner', lastSyncEpoch: 4 });
    await initCredentialStore(db);
    const settings = await getOrInitSettings();
    const snapshot = await collectStorageDiagnostics({ settings });
    const report = formatSanitizedDiagnosticsReport(snapshot);
    expect(snapshot.migration).toMatchObject({
      previousReleaseVersion: '5.0.10',
      credentialStorage: { status: 'protected', syncToken: 'Protected', pushTopic: 'Protected' },
      syncEpoch: 4,
    });
    expect(report).toContain('Previous release on this device: v5.0.10');
    expect(report).toContain('Credential storage: protected');
    for (const text of [report, JSON.stringify(snapshot)]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain('fixture-secret-topic');
    }
  });
});
