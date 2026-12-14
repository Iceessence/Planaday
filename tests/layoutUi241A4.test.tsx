// Prompt 2.4.1A4: the layout protection a person sees, in the running app (jsdom).
//   Checkpoint O: Layout settings list parts added after a screen was customized, and the policy for them.
//   §17.1: Layout history & recovery restores a copy, and the restore can itself be undone.
//   Expanded safeguards: a layout from a newer version is shown read-only and never overwritten.
//   Checkpoint P: the Layout Explorer's "Find a feature" tab, against the registries.
//   Checkpoint AJ: the Computer frame decides its widgets panel from its own width, not the window's.
//
// Behavioral contracts: [contract:layouts.newParts.discovery] [contract:layouts.preservation.history]
// [contract:layouts.preservation.write] [contract:layouts.featureAccess] [contract:layouts.placement.contracts]
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getDevicePrefs, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { featureAccess } from '../src/core/layout/featureAccess';
import { FEATURE_DIGEST } from '../src/core/layout/featureDigest.generated';
import { buildFeatureDigest } from '../scripts/features/feature-digest';
import { exitLayoutPreview } from '../src/core/layout/layoutPreview';
import { emptyLayoutContext, layoutContextKey } from '../src/core/layout/layoutPrefs';
import { readLayoutHistory } from '../src/core/layout/layoutHistory';
import { FEATURE_REGISTRY, FEATURE_STATUSES, FUTURE_PRESENTATIONS, LIVE_PRESENTATIONS } from '../src/core/registry/featureRegistry';
import { isElementVisible, surfaceElement, surfaceForModule } from '../src/core/registry/moduleSurfaces';
import { MODULE_PANEL_MIN_FRAME_WIDTH } from '../src/components/Common/ModuleFrames';

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}

const tick = (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function until(check: () => boolean, attempts = 300) {
  for (let i = 0; i < attempts && !check(); i++) await tick();
  return check();
}
const click = async (element: Element | null | undefined) => {
  if (!element) throw new Error('element not found');
  await act(async () => { (element as HTMLElement).click(); });
};
const button = (root: ParentNode, text: string | RegExp) => Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
  .find(item => typeof text === 'string' ? item.textContent?.trim() === text : text.test(item.textContent ?? ''));
async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

let mounted: Array<{ root: Root; container: HTMLElement }> = [];
async function mount(hash: string, ready: string) {
  window.history.replaceState(null, '', hash);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => { root.render(<App />); });
  expect(await until(() => Boolean(container.querySelector(ready)))).toBe(true);
  return container;
}

const TODAY_IDS = surfaceForModule('today').map(element => element.id);
/** Today customized before an update added Free time and Open Calendar (simulated by leaving them out of `known`). */
async function seedCustomizedToday(extra: Record<string, unknown> = {}) {
  const settings = await getOrInitSettings();
  await saveDevicePrefs({
    presentationMode: 'advanced',
    layout: {
      version: 1,
      futureRoot: 'kept',
      contexts: {
        [layoutContextKey(settings)]: {
          ...emptyLayoutContext(), moduleOverrides: { today: 'phone' },
          customizations: { 'today::phone': { preset: 'recommended', hide: ['today.section.priorities'], known: TODAY_IDS.filter(id => id !== 'today.section.freeTime' && id !== 'today.action.calendar'), futureKnob: 7 } },
          ...extra,
        },
      },
    },
  } as unknown as Parameters<typeof saveDevicePrefs>[0]);
}
const storedContext = async () => {
  const layout = (await getDevicePrefs()).layout as unknown as { contexts: Record<string, Record<string, unknown>> } & Record<string, unknown>;
  return { layout, context: Object.values(layout.contexts)[0] as Record<string, unknown> & { customizations: Record<string, Record<string, unknown>> } };
};

beforeEach(async () => {
  __resetBackNavigationForTests();
  exitLayoutPreview();
  await db.records.clear();
  await db.settings.clear();
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true });
});

afterEach(async () => {
  for (const { root, container } of mounted) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  mounted = [];
  exitLayoutPreview();
  window.history.replaceState(null, '', '#');
});

describe('[contract:layouts.newParts.discovery] Layout settings: parts added after you customized a screen', () => {
  it('lists them with where they went, and showing one keeps everything else you chose [contract:layouts.newParts.discovery:workflow]', async () => {
    await seedCustomizedToday();
    const container = await mount('#settings/module_customization', '[data-testid="module-layouts-panel"]');
    const row = container.querySelector<HTMLElement>('[data-module="today"][role="listitem"]')!;
    await click(button(row, 'Customize'));
    expect(await until(() => Boolean(container.querySelector('[data-testid="module-new-parts"]')))).toBe(true);
    const parts = Array.from(container.querySelectorAll<HTMLElement>('[data-new-part]'));
    expect(parts.map(part => [part.dataset.newPart, part.dataset.outcome])).toEqual([
      ['today.section.freeTime', 'listed'],
      ['today.action.calendar', 'menu'],
    ]);
    // Nothing the person placed or hid changed: Priorities stays hidden.
    expect(isElementVisible(surfaceElement('today.section.priorities')!, { preset: 'recommended', hide: ['today.section.priorities'] })).toBe(false);

    await click(button(parts[0], 'Show it in its place'));
    expect(await until(() => !container.querySelector('[data-new-part="today.section.freeTime"]'))).toBe(true);
    const { layout, context } = await storedContext();
    const today = context.customizations['today::phone'];
    expect(today.show).toEqual(expect.arrayContaining(['today.section.freeTime']));
    expect(today.hide).toEqual(expect.arrayContaining(['today.section.priorities']));
    expect(today.known).toEqual(expect.arrayContaining(TODAY_IDS));
    expect(today.futureKnob).toBe(7);
    expect(layout.futureRoot).toBe('kept');
    expect(layout).toMatchObject({ version: 2, compat: 1 });
    // The change was snapshotted first.
    expect((await readLayoutHistory()).length).toBe(1);
  }, 30_000);

  it('the policy for new parts is a saved choice [contract:layouts.newParts.discovery:persistence]', async () => {
    await seedCustomizedToday();
    const container = await mount('#settings/module_customization', '[data-testid="new-component-policy"]');
    const select = container.querySelector<HTMLSelectElement>('[data-testid="new-component-policy"] select')!;
    expect(select.value).toBe('discover');
    await choose(select, 'hidden');
    expect(await until(() => select.value === 'hidden')).toBe(true);
    await tick(100);
    expect((await storedContext()).context.newComponentPolicy).toBe('hidden');
  }, 30_000);
});

describe('[contract:layouts.preservation.history] Layout history & recovery', () => {
  it('restores the copy from before a change, after confirmation, and keeps the restore undoable [contract:layouts.preservation.history:workflow]', async () => {
    await seedCustomizedToday();
    const container = await mount('#settings/module_customization', '[data-testid="new-component-policy"]');
    await choose(container.querySelector<HTMLSelectElement>('[data-testid="new-component-policy"] select')!, 'manual');
    await tick(100);
    expect((await storedContext()).context.newComponentPolicy).toBe('manual');
    await act(async () => { mounted[0].root.unmount(); });
    mounted = [];

    const view = await mount('#settings/layout_history', '[data-history-entry]');
    expect(view.querySelector('[data-testid="layout-format"]')!.textContent).toMatch(/2/);
    await click(view.querySelector('[data-history-entry] button'));
    await click(await (async () => { await until(() => Boolean(view.querySelector('[data-testid="confirm-layout-restore"]'))); return view.querySelector('[data-testid="confirm-layout-restore"]'); })());
    expect(await until(() => view.querySelectorAll('[data-history-entry]').length === 2)).toBe(true);
    const { layout, context } = await storedContext();
    expect(context.newComponentPolicy).toBeUndefined();
    expect(layout).toMatchObject({ version: 1, futureRoot: 'kept' });
    expect((await readLayoutHistory()).map(entry => entry.kind)).toEqual(['layout', 'restore']);
  }, 30_000);

  it('shows what this version cannot read', async () => {
    await seedCustomizedToday({ futureContextField: { a: 1 } });
    const view = await mount('#settings/layout_history', '[data-testid="layout-recovery"]');
    expect(view.querySelector('[data-testid="layout-unreadable-count"]')!.textContent).toMatch(/[1-9]/);
  }, 30_000);
});

describe('[contract:layouts.preservation.write] layouts saved by a newer version', () => {
  it('are shown read-only, and a change is refused without writing anything [contract:layouts.preservation.write:validation]', async () => {
    const settings = await getOrInitSettings();
    const newer = { version: 9, contexts: { [layoutContextKey(settings)]: { ...emptyLayoutContext(), moduleOverrides: { notes: 'phone' } } }, hologram: true };
    await saveDevicePrefs({ presentationMode: 'advanced', layout: newer } as unknown as Parameters<typeof saveDevicePrefs>[0]);
    const container = await mount('#settings/module_customization', '[data-testid="layout-read-only"]');
    expect(container.querySelector('[data-testid="layout-read-only"]')!.textContent).toMatch(/newer version of Planaday/);
    // The newer layout still applies: Notes uses Phone.
    const notes = container.querySelector<HTMLElement>('[data-module="notes"][role="listitem"]')!;
    expect(notes.textContent).toMatch(/Phone/);
    await choose(container.querySelector<HTMLSelectElement>('[data-testid="new-component-policy"] select')!, 'hidden');
    await tick(150);
    expect((await getDevicePrefs()).layout).toEqual(newer);
    expect(await readLayoutHistory()).toEqual([]);
  }, 30_000);
});

describe('[contract:layouts.featureAccess] Layout Explorer: find a feature', () => {
  it('every answer comes from the registries, for every feature in every layout [contract:layouts.featureAccess:validation]', () => {
    // The application reads a generated digest, never the registry: the committed digest must be what the registry gives.
    expect(FEATURE_DIGEST).toEqual(buildFeatureDigest(FEATURE_REGISTRY));
    expect(FEATURE_DIGEST.map(entry => entry.id)).toEqual(FEATURE_REGISTRY.map(feature => feature.id));
    for (const feature of FEATURE_REGISTRY) {
      const digest = FEATURE_DIGEST.find(entry => entry.id === feature.id)!;
      for (const mode of [...LIVE_PRESENTATIONS, ...FUTURE_PRESENTATIONS]) {
        const access = featureAccess(digest, mode);
        const integration = feature.presentations[mode];
        expect(access.where).toBe(integration.where);
        expect(access.kind).toBe(integration.kind);
        if (integration.kind === 'future_dependency' || integration.kind === 'unavailable') expect(access.exists).toBe(false);
        if (!access.exists) {
          expect(access.visibleByDefault || access.canEnable || access.canMove || access.secondaryWorkflow).toBe(false);
          expect(access.explanation).toBeTruthy();
        }
        for (const part of access.parts) expect(part.visibleByDefault).toBe(isElementVisible(surfaceElement(part.id)!, {}));
        expect(access.help.status).toBe(FEATURE_STATUSES[feature.status].delivered ? 'available' : 'unavailable');
        expect(access.platformRestricted).toBe(Object.values(feature.platforms).some(value => value !== 'full') || integration.kind === 'platform_specific');
      }
    }
  });

  it('loads on demand, searches, and switches layouts [contract:layouts.featureAccess:workflow]', async () => {
    await saveDevicePrefs({ presentationMode: 'advanced' });
    const container = await mount('#settings/layout_explorer', '[data-testid="layout-explorer"]');
    await click(container.querySelector('#lx-tab-features'));
    expect(await until(() => Boolean(container.querySelector('[data-testid="layout-features"]')))).toBe(true);
    const cards = () => Array.from(container.querySelectorAll<HTMLElement>('[data-feature]'));
    expect(cards()).toHaveLength(FEATURE_REGISTRY.length);
    await type(container.querySelector<HTMLInputElement>('[data-testid="layout-features"] input')!, 'alarms.skipOccurrence');
    expect(cards().map(card => card.dataset.feature)).toEqual(['alarms.skipOccurrence']);
    const where = cards()[0].querySelector('[data-fact="where"]')!.textContent;
    expect(where).toContain(FEATURE_REGISTRY.find(feature => feature.id === 'alarms.skipOccurrence')!.presentations.advanced.where);
    await choose(container.querySelector<HTMLSelectElement>('[data-testid="layout-features"] select')!, 'minimalist');
    expect(cards()[0].dataset.exists).toBe('no');
    expect(cards()[0].querySelector('[data-fact="explanation"]')!.textContent).toMatch(/Minimalist|2\.5/);
    expect(cards()[0].querySelector('[data-fact="help"]')!.textContent).toMatch(/Help Center: search for “.+”/);
  }, 30_000);
});

describe('[contract:layouts.placement.contracts] the Computer frame measures itself', () => {
  let width = 600;
  const Original = globalThis.ResizeObserver;
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
    globalThis.ResizeObserver = class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        const w = (target as HTMLElement).dataset.testid === 'module-workspace' ? width : 900;
        queueMicrotask(() => this.callback([{ target, contentRect: { width: w } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver));
      }
      unobserve() { /* nothing */ }
      disconnect() { /* nothing */ }
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => { globalThis.ResizeObserver = Original; });

  async function notesInComputer() {
    const settings = await getOrInitSettings();
    await saveDevicePrefs({
      presentationMode: 'advanced',
      layout: { version: 1, contexts: { [layoutContextKey(settings)]: { ...emptyLayoutContext(), moduleOverrides: { notes: 'computer' } } } },
    } as Parameters<typeof saveDevicePrefs>[0]);
    return mount('#view/notes', '[data-testid="module-workspace"]');
  }

  it('a narrow frame in a wide window keeps its widgets panel closed [contract:layouts.placement.contracts:presentation]', async () => {
    width = MODULE_PANEL_MIN_FRAME_WIDTH - 1;
    const container = await notesInComputer();
    await tick(100);
    expect(container.querySelector('[data-testid="module-workspace"]')!.getAttribute('data-panel')).toBe('closed');
  }, 30_000);

  it('a frame wide enough for content beside the panel opens it [contract:layouts.placement.contracts:presentation]', async () => {
    width = MODULE_PANEL_MIN_FRAME_WIDTH;
    const container = await notesInComputer();
    expect(await until(() => container.querySelector('[data-testid="module-workspace"]')!.getAttribute('data-panel') === 'open')).toBe(true);
  }, 30_000);
});
