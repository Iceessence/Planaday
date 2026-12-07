// Prompt 2.4.1A1 (OWNER-FIX-01, OWNER-FIX-10, OWNER-FIX-11): the shared layer, sticky-offset and bottom-clearance
// policy (src/styles/layers.css, docs/development-program/OVERLAY_POLICY.md).
//
// The geometry itself is verified in a real browser by `npm run audit:interaction` (scripts/interaction-audit.mjs),
// which scrolls every routed view in every presentation mode. These tests keep the policy from eroding between runs:
// the measured top insets, the collapse of pinned toolbars, and static guards that fail when a new sticky header
// guesses its offset, a page adds top padding to the scroll container, or a new z-index escalates past the shell.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  __resetShellInsetsForTests,
  getShellInsets,
  getShellTopInsets,
  refreshShellInsets,
  registerShellPart,
  registerShellTopPart,
  shellPartRef,
  shellTopPartRef,
} from '../src/core/shellInsets';
import { phoneToolbarCollapse } from '../src/components/Common/PhoneKit';

const root = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const variable = (name: string) => document.documentElement.style.getPropertyValue(name);

function bar(height: number, position: string): HTMLElement {
  const node = document.createElement('header');
  node.style.position = position;
  node.getBoundingClientRect = () => ({ height, width: 412, top: 0, left: 0, bottom: height, right: 412, x: 0, y: 0, toJSON: () => ({}) });
  document.body.appendChild(node);
  return node;
}

function content(overflowY: string): HTMLElement {
  const node = document.createElement('main');
  node.style.overflowY = overflowY;
  document.body.appendChild(node);
  return node;
}

describe('Prompt 2.4.1A1 shell top insets', () => {
  afterEach(() => {
    __resetShellInsetsForTests();
    document.body.innerHTML = '';
  });

  it('pins module headers directly under a sticky top bar when the document scrolls', () => {
    registerShellTopPart('top', bar(61, 'sticky'));
    registerShellTopPart('content', content('visible'));
    expect(getShellTopInsets()).toEqual({ topHeight: 61, stickyTop: 61, scroll: 'document', timebarHeight: 0 });
    expect(variable('--dp-sticky-top')).toBe('61px');
    expect(variable('--dp-shell-top-height')).toBe('61px');
    expect(document.documentElement.dataset.shellScroll).toBe('document');
  });

  it('pins module headers at the top of the content when the content scrolls (bottom mini player)', () => {
    registerShellTopPart('top', bar(61, 'sticky'));
    registerShellTopPart('content', content('auto'));
    expect(getShellTopInsets()).toEqual({ topHeight: 61, stickyTop: 0, scroll: 'content', timebarHeight: 0 });
    expect(variable('--dp-sticky-top')).toBe('0px');
    expect(document.documentElement.dataset.shellScroll).toBe('content');
  });

  it('uses no offset when the top bar scrolls away with the page', () => {
    registerShellTopPart('top', bar(61, 'static'));
    registerShellTopPart('content', content('visible'));
    expect(getShellTopInsets()).toEqual({ topHeight: 0, stickyTop: 0, scroll: 'document', timebarHeight: 0 });
  });

  it('publishes the Time Suite bar height, and zero once the bar is removed (OWNER-FIX-06)', () => {
    registerShellTopPart('top', bar(61, 'sticky'));
    registerShellTopPart('content', content('visible'));
    // The bar sits in normal flow under the top bar, so it never changes where sticky headers pin.
    const timebar = bar(48, 'static');
    registerShellTopPart('timebar', timebar);
    expect(getShellTopInsets()).toMatchObject({ stickyTop: 61, timebarHeight: 48 });
    expect(variable('--dp-shell-timebar-height')).toBe('48px');
    expect(document.documentElement.dataset.shellTimebar).toBe('shown');
    registerShellTopPart('timebar', null);
    timebar.remove();
    expect(getShellTopInsets()).toMatchObject({ stickyTop: 61, timebarHeight: 0 });
    expect(variable('--dp-shell-timebar-height')).toBe('0px');
    expect(document.documentElement.dataset.shellTimebar).toBe('none');
  });

  it('follows a scroll-model change when the bottom shell changes', () => {
    registerShellTopPart('top', bar(61, 'sticky'));
    const main = content('visible');
    registerShellTopPart('content', main);
    expect(getShellTopInsets().stickyTop).toBe(61);
    // Showing the bottom player switches <main> to its own scroll container; the bottom insets refresh the top.
    main.style.overflowY = 'auto';
    const player = document.createElement('div');
    player.getBoundingClientRect = () => ({ height: 64, width: 412, top: 0, left: 0, bottom: 64, right: 412, x: 0, y: 0, toJSON: () => ({}) });
    document.body.appendChild(player);
    registerShellPart('player', player);
    refreshShellInsets();
    expect(getShellTopInsets()).toMatchObject({ stickyTop: 0, scroll: 'content' });
  });

  // D-A1-020: with the bottom player the Computer shell scrolls a panel around <main> (.dp-cs-panel), and the Game
  // Menu shell .dp-gm-module. The top bar then stays put above the panel, so headers pin at the panel's top.
  const panelAround = (overflowY: string, scrollHeight: number, clientHeight: number) => {
    const panel = document.createElement('div');
    panel.style.overflowY = overflowY;
    Object.defineProperty(panel, 'scrollHeight', { configurable: true, value: scrollHeight });
    Object.defineProperty(panel, 'clientHeight', { configurable: true, value: clientHeight });
    const main = document.createElement('main');
    main.style.overflowY = 'visible';
    panel.appendChild(main);
    document.body.appendChild(panel);
    return main;
  };

  it('pins module headers at the top of a shell panel that scrolls around the content (D-A1-020)', () => {
    registerShellTopPart('top', bar(91, 'sticky'));
    registerShellTopPart('content', panelAround('auto', 2400, 586));
    expect(getShellTopInsets()).toEqual({ topHeight: 91, stickyTop: 0, scroll: 'content', timebarHeight: 0 });
    expect(variable('--dp-sticky-top')).toBe('0px');
  });

  it('keeps the document model when such a panel grows with its content instead of scrolling (D-A1-020)', () => {
    registerShellTopPart('top', bar(61, 'sticky'));
    registerShellTopPart('content', panelAround('auto', 9000, 9000));
    expect(getShellTopInsets()).toMatchObject({ stickyTop: 61, scroll: 'document' });
  });

  // Start-up: the shell's callback refs run one after another in one commit. They measure once, together, after the
  // commit (a microtask, before the frame is painted), and publish the same values as registering one by one.
  it('measures all shell parts registered through callback refs once, after the commit', async () => {
    const top = bar(61, 'sticky');
    const main = content('visible');
    const timebar = bar(48, 'static');
    const nav = document.createElement('nav');
    nav.getBoundingClientRect = () => ({ height: 72, width: 412, top: 0, left: 0, bottom: 72, right: 412, x: 0, y: 0, toJSON: () => ({}) });
    document.body.appendChild(nav);
    const measured: Element[] = [];
    const original = window.getComputedStyle;
    window.getComputedStyle = ((element: Element, pseudo?: string | null) => {
      measured.push(element);
      return original.call(window, element, pseudo);
    }) as typeof window.getComputedStyle;
    try {
      shellTopPartRef('top')(top);
      shellTopPartRef('content')(main);
      shellTopPartRef('timebar')(timebar);
      shellPartRef('nav')(nav);
      expect(measured).toHaveLength(0);
      await Promise.resolve();
      expect(getShellTopInsets()).toEqual({ topHeight: 61, stickyTop: 61, scroll: 'document', timebarHeight: 48 });
      expect(getShellInsets()).toMatchObject({ navHeight: 72, bottomInset: 72 });
      expect(variable('--dp-sticky-top')).toBe('61px');
      expect(variable('--dp-shell-timebar-height')).toBe('48px');
      expect(variable('--dp-shell-bottom-inset')).toBe('72px');
      // One pass: each registered element is measured once (<main> also walks its ancestors for the scroll model).
      for (const element of [top, main, timebar, nav]) expect(measured.filter(entry => entry === element)).toHaveLength(1);
      // Removing a part through its ref is measured after the commit too.
      shellTopPartRef('timebar')(null);
      timebar.remove();
      await Promise.resolve();
      expect(getShellTopInsets().timebarHeight).toBe(0);
      expect(document.documentElement.dataset.shellTimebar).toBe('none');
    } finally {
      window.getComputedStyle = original;
    }
  });
});

describe('Prompt 2.4.1A1 pinned toolbar collapse', () => {
  it('collapses a Phone toolbar to its pinned row (the section tabs)', () => {
    const header = document.createElement('header');
    header.style.paddingTop = '8px';
    header.innerHTML = '<div class="dp-pk-toolbar-row"></div><div class="dp-pk-daynav"></div><div class="dp-pk-segments"></div>';
    const segments = header.querySelector<HTMLElement>('.dp-pk-segments')!;
    Object.defineProperty(segments, 'offsetTop', { value: 112 });
    document.body.appendChild(header);
    expect(phoneToolbarCollapse(header)).toBe(104);
  });

  it('honours an explicit data-pk-pinned row and does not collapse a toolbar without one', () => {
    const header = document.createElement('header');
    header.innerHTML = '<div></div><div data-pk-pinned></div>';
    Object.defineProperty(header.lastElementChild!, 'offsetTop', { value: 40 });
    expect(phoneToolbarCollapse(header)).toBe(40);
    const plain = document.createElement('header');
    plain.innerHTML = '<div class="dp-pk-toolbar-row"></div>';
    expect(phoneToolbarCollapse(plain)).toBe(0);
  });
});

type Rule = { file: string; selector: string; body: string };

function cssRules(): Rule[] {
  const dir = path.join(root, 'src/styles');
  const rules: Rule[] = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.css'))) {
    const css = readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const pattern = /([^{}@]+)\{([^{}]*)\}/g;
    for (let match = pattern.exec(css); match; match = pattern.exec(css)) {
      rules.push({ file, selector: match[1].trim().replace(/\s+/g, ' '), body: match[2] });
    }
  }
  return rules;
}

/** Splits a selector list at top-level commas and expands `:is(a, b)` into one selector per alternative. */
function selectorList(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of selector) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += char;
  }
  parts.push(current);
  return parts
    .flatMap((part) => {
      const match = /:is\(([^()]*)\)/.exec(part);
      if (!match) return [part];
      return match[1].split(',').map((alternative) => part.replace(match[0], alternative.trim()));
    })
    .map((part) => part.trim().replace(/^:root\s+/, '').replace(/\s+/g, ' '));
}

const topOf = (body: string) => /(?:^|;|\s)top\s*:\s*([^;]+)/.exec(body)?.[1].trim() ?? null;
const usesShellOffset = (value: string) => /var\(--dp-(sticky-top|aio-sticky-base)\b/.test(value);

/**
 * Sticky elements that stick inside a scroller of their own or are part of the shell, so they stick at that
 * scroller's top rather than under the shell. Anything else that sticks to the top must use --dp-sticky-top.
 */
const STICKY_ALLOWED: Record<string, string> = {
  '.dp-topbar': 'the shell bar itself',
  '.dp-sidebar': 'a full-height shell column beside the content',
  '.dp-cs-sidebar': 'a full-height Computer shell column beside the content',
  '.dp-cs-resizer': 'a full-height Computer shell column beside the content',
  '.dp-cs-inspector': 'a full-height Computer shell column beside the content',
  '.dp-dialog-header': 'inside the dialog, which is its own scroller in the top layer',
  '.dp-music-table thead th': 'inside the track table scroller',
  '.dp-lx-matrix thead th': 'inside the Layout Explorer matrix scroller',
  '.dp-flow-day-header': "inside the flow calendar's own scroller",
};

describe('Prompt 2.4.1A1 overlay policy guards', () => {
  const rules = cssRules();
  const layerRules = rules.filter((rule) => rule.file === 'layers.css');

  it('gives every module sticky header the measured offset instead of a guessed one', () => {
    const offenders: string[] = [];
    for (const rule of rules) {
      if (rule.file === 'layers.css' || !/position\s*:\s*sticky/.test(rule.body)) continue;
      const top = topOf(rule.body);
      if (top === null || usesShellOffset(top)) continue; // Bottom-sticky bars have no top.
      for (const selector of selectorList(rule.selector)) {
        if (STICKY_ALLOWED[selector]) continue;
        const overridden = layerRules.some((layer) => {
          const value = topOf(layer.body);
          return value !== null && usesShellOffset(value) && selectorList(layer.selector).includes(selector);
        });
        if (!overridden) offenders.push(`${rule.file}: ${selector} sticks at ${top}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps sticky offsets in the layer stylesheet on the measured shell offset', () => {
    for (const rule of layerRules) {
      const top = topOf(rule.body);
      if (top !== null) expect(usesShellOffset(top), `${rule.selector}: ${top}`).toBe(true);
    }
  });

  it('keeps inline sticky styles off guessed top offsets', () => {
    // Spreadsheet header cells stick inside the grid's own scroller.
    const allowedFiles = new Set(['src/modules/studio/SpreadsheetView.tsx']);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else if (entry.name.endsWith('.tsx') && !allowedFiles.has(rel)) {
          const text = read(rel);
          for (const match of text.matchAll(/position:\s*'sticky'[^}]*?\btop:\s*([^,}]+)/g)) {
            if (!usesShellOffset(match[1])) offenders.push(`${rel}: top ${match[1].trim()}`);
          }
        }
      }
    };
    walk('src');
    expect(offenders).toEqual([]);
  });

  it('removes top padding from the module scroll container and isolates page decorations', () => {
    const layers = read('src/styles/layers.css');
    expect(layers).toMatch(/main#dp-main-content\s*\{\s*padding-top:\s*0;/);
    expect(layers).toMatch(/:is\(\.dp-paper-sheet, \.dp-book-page\):has\(> \.dp-decor-toolbar\)\s*\{\s*isolation:\s*isolate;/);
    expect(layers).toMatch(/\.dp-aio > section \{[^}]*isolation:\s*isolate;/);
    expect(layers).toMatch(/--dp-layer-sticky:\s*20;[\s\S]*--dp-layer-shell:\s*30;[\s\S]*--dp-layer-floating:\s*42;/);
  });

  it('leaves the navigation bar room under a sheet to its footer, so no scrolled content shows below the footer', () => {
    // Found in packaged Android acceptance: the interaction audit's desktop browser has no safe-area inset. A sheet
    // that pads itself for the navigation bar moves its sticky footer up by the same inset, so the footer must be the
    // only one to pad for it.
    const shell = read('src/styles/shell.css');
    const sheetPad = shell.search(/:root:not\(\[data-mobile-layout='desktop_zoom'\]\) dialog\.dp-dialog\.sheet \{[^}]*padding-bottom:\s*env\(safe-area-inset-bottom\)/);
    const withFooter = shell.search(/:root:not\(\[data-mobile-layout='desktop_zoom'\]\) dialog\.dp-dialog\.sheet:has\(> \.dp-dialog-footer\) \{\s*padding-bottom:\s*0;\s*\}/);
    expect(sheetPad).toBeGreaterThan(-1);
    expect(withFooter).toBeGreaterThan(sheetPad);
    // Both rules sit in the same media block: no block closes between them.
    expect(/\n\}/.test(shell.slice(sheetPad, withFooter))).toBe(false);
    expect(shell).toMatch(/dialog\.dp-dialog\.sheet \.dp-dialog-footer \{\s*padding-bottom:\s*max\(12px, env\(safe-area-inset-bottom, 0px\)\);/);
    expect(read('src/components/Common/ModalDialog.tsx')).toMatch(/<\/div>\s*\{footer && <div className="dp-dialog-footer">\{footer\}<\/div>\}\s*<\/dialog>/);
  });

  it('loads the layer stylesheet after the presentation styles and before print', () => {
    const main = read('src/main.tsx');
    const presentation = main.indexOf("import './styles/presentation.css'");
    const layers = main.indexOf("import './styles/layers.css'");
    const print = main.indexOf("import './styles/print.css'");
    expect(presentation).toBeGreaterThan(-1);
    expect(layers).toBeGreaterThan(presentation);
    expect(print).toBeGreaterThan(layers);
  });

  it('reserves the floating action room once (no per-module bottom padding on top of the stage)', () => {
    const mobile = read('src/styles/mobile.css');
    expect(mobile).not.toMatch(/\.dp-calendar-shell\s*\{\s*padding-bottom/);
    expect(mobile).not.toMatch(/\.dp-alarms-stage\s*\{\s*padding-bottom/);
    expect(read('src/styles/layers.css')).toMatch(/:has\(\.dp-module-stage\[data-module-presentation='phone'\]\)\s*\{\s*padding-bottom:\s*var\(--dp-space-2\);/);
  });

  it('does not escalate z-index past the shell outside the reviewed overlays', () => {
    // Existing full-screen surfaces from before the policy. New overlays use <dialog>/popover (the top layer) or the
    // --dp-layer-* tokens; adding to this list needs a reason in OVERLAY_POLICY.md.
    const reviewed = new Set([
      'compose.css:80', 'modules.css:100', 'music.css:950', 'presentation.css:1200', 'presentation.css:50',
      'presentation.css:60', 'presentation.css:55', 'presentation.css:2147483000', 'shell.css:60', 'tokens.css:100',
      'PlaylistManagerModal.tsx:960', 'SmartPlaylistBuilderModal.tsx:960', 'PdfStudioView.tsx:90', 'PresentationView.tsx:9999',
    ]);
    const found: string[] = [];
    for (const rule of rules) {
      for (const match of rule.body.matchAll(/z-index\s*:\s*(\d+)/g)) {
        if (Number(match[1]) >= 50) found.push(`${rule.file}:${match[1]}`);
      }
    }
    const walk = (dir: string) => {
      for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else if (entry.name.endsWith('.tsx')) {
          for (const match of read(rel).matchAll(/zIndex:\s*(\d+)/g)) if (Number(match[1]) >= 50) found.push(`${entry.name}:${match[1]}`);
        }
      }
    };
    walk('src');
    expect(found.filter((entry) => !reviewed.has(entry))).toEqual([]);
  });
});
