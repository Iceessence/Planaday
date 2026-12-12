import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { ActionConfirmationProvider, useActionConfirmation } from '../src/components/Common/ActionConfirmation';
import { applySettingsToDocument } from '../src/core/AppContext';
import { getOrInitSettings } from '../src/core/db';
import { THEME_PRESETS } from '../src/data/themes';

it('keeps the selected accent in both palettes without overwriting stored theme colors', async () => {
  const settings = await getOrInitSettings();
  const preset = THEME_PRESETS[0];
  const customTokens = { ...preset.tokens, primaryAccent: '#4f7a65' };
  const original = structuredClone(customTokens);
  for (const colorScheme of ['dark', 'light'] as const) {
    applySettingsToDocument({ ...settings, themePresetId: preset.id, customTokens, colorScheme });
    expect(document.documentElement.dataset.palette).toBe(colorScheme);
    expect(document.documentElement.style.getPropertyValue('--dp-accent')).toBe(original.primaryAccent);
    expect(customTokens).toEqual(original);
  }
});

describe('Action confirmation lifecycle', () => {
  it('requires explicit confirmation and drops requests on navigation or loss of the caller', async () => {
    HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
    HTMLDialogElement.prototype.close ??= function () { this.open = false; };
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const decisions: boolean[] = [];
    function Caller() {
      const ask = useActionConfirmation();
      return <button onClick={async () => decisions.push(await ask({
        title: 'Continue?', confirmLabel: 'Proceed', message: 'Confirm this change.',
      }))}>Start</button>;
    }
    const render = (scope: string, show = true) => act(async () => {
      root.render(<ActionConfirmationProvider scope={scope}>{show && <Caller />}</ActionConfirmationProvider>);
    });
    const click = (name: string) => act(async () => {
      const button = [...host.querySelectorAll('button')].find(item => item.textContent === name)!;
      button.focus();
      button.click();
    });
    try {
      await render('first');
      await click('Start');
      expect(document.activeElement?.textContent).toBe('Cancel');
      await click('Cancel');
      expect(document.activeElement?.textContent).toBe('Start');
      await click('Start');
      await click('Proceed');
      await click('Start');
      await render('second');
      expect(host.querySelector('dialog[open]')).toBeNull();
      await click('Start');
      await render('second', false);
      expect(host.querySelector('dialog[open]')).toBeNull();
      expect(decisions).toEqual([false, true, false, false]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
