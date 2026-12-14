import { escape, fill, navigate, requireOutcome, rows, until } from '../browser.mjs';

// 2.4.1A11 (AL-004): the Command Palette offers what Settings → Navigation's module switches allow. AI Assistant is off
// by default, so the palette leaves it out; turning it on with the real switch makes the palette offer it.
const MODULE_LABEL = 'Optional Local / BYOK AI Assistant';
const PALETTE_ENTRY = 'Go to Local & BYOK AI Assistant';

async function paletteOffers(cdp, outcome) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 });
  }
  await until(() => cdp.eval('!!document.querySelector(\'dialog[open] input[aria-label="Search commands"]\')'), outcome, 'Ctrl+K did not open the Command Palette');
  const offered = await cdp.eval(`[...document.querySelectorAll('dialog[open] button')].some(button => button.textContent.includes(${JSON.stringify(PALETTE_ENTRY)}))`);
  await escape(cdp);
  await until(() => cdp.eval('!document.querySelector(\'dialog[open] input[aria-label="Search commands"]\')'), outcome, 'the Command Palette did not close');
  return offered;
}

export default async function paletteModuleSwitch(cdp, _fixture, record, fault) {
  // The persisted settings record decides each phase, not the rendered switch alone.
  const stored = async phase => {
    const settings = (await rows(cdp, 'settings')).filter(row => row.id === 'app-settings');
    requireOutcome(settings.length === 1, phase, 'The synthetic app settings record is missing or duplicated');
    record.identity(phase, settings[0].id);
    return settings[0].enabledModules?.ai !== false;
  };
  const baseline = await rows(cdp, 'records');
  await navigate(cdp, 'settings', '#settings/navigation');
  await fill(cdp, 'input[aria-label="Search modules"]', 'BYOK', 'off');
  const box = `(() => [...document.querySelectorAll('label')].find(label => label.querySelector('strong')?.textContent.trim() === ${JSON.stringify(MODULE_LABEL)})?.querySelector('input[type=checkbox]'))()`;
  await until(() => cdp.eval(`!!${box}`), 'off', `Settings → Navigation does not list ${MODULE_LABEL}`);
  const off = { offered: await paletteOffers(cdp, 'off'), stored: await stored('off') };
  requireOutcome(!off.offered && !off.stored, 'off', `with the module off the palette offered it (${JSON.stringify(off)})`);
  record('off', off);

  if (fault !== 'palette-switch-unsaved') {
    const point = await until(() => cdp.eval(`(() => {
      const input = ${box};
      if (!input) return null;
      input.scrollIntoView({ block: 'center' });
      const rect = input.getBoundingClientRect();
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      return input.contains(document.elementFromPoint(x, y)) || document.elementFromPoint(x, y) === input ? { x, y } : null;
    })()`), 'on', 'the module switch is unavailable or covered');
    for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
    await until(() => rows(cdp, 'settings').then(list => list.find(row => row.id === 'app-settings')?.enabledModules?.ai === true), 'on', 'turning the module on was not saved');
  }
  const on = { offered: await paletteOffers(cdp, 'on'), stored: await stored('on') };
  requireOutcome(on.offered && on.stored, 'on', `with the module on the palette did not offer it (${JSON.stringify(on)})`);
  record('on', on);
  record.isolation(baseline, await rows(cdp, 'records'));
}
