import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider } from '../src/core/AppContext';
import { db, getOrInitSettings } from '../src/core/db';
import { SettingControl } from '../src/components/Settings/center/SettingControl';
import { settingDefinition } from '../src/core/registry/settingsRegistry';
import TimeSuiteSettings from '../src/modules/time/TimeSuiteSettings';

describe('A8 shared alarm settings', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

  it('shares a named duration control and its stored value across both settings surfaces [contract:alarm.ringing.lifecycle:presentation,accessibility]', async () => {
    const definition = settingDefinition('time_suite.alarm.ringingLimit')!;
    const selector = '[data-setting-id="time_suite.alarm.ringingLimit"] select';
    await act(async () => root.render(<AppProvider><TimeSuiteSettings /></AppProvider>));
    const field = host.querySelector<HTMLSelectElement>(selector)!;
    expect(field).toBeTruthy();
    expect(field.getAttribute('aria-label') ?? field.labels?.[0]?.textContent).toContain('Maximum alarm ringing duration');
    expect([...field.options].map(option => option.text)).toEqual(['Until dismissed', '1 minute', '2 minutes', '5 minutes', '10 minutes', '15 minutes', '30 minutes', '60 minutes']);
    expect(field.value).toBe('0');
    await act(async () => {
      field.value = '15';
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(async () => expect((await getOrInitSettings()).notificationPrefs.alarmMaxRingMinutes).toBe(15));
    await act(async () => root.render(<AppProvider><SettingControl setting={definition} /></AppProvider>));
    expect(host.querySelector<HTMLSelectElement>(selector)?.value).toBe('15');
  });
});
