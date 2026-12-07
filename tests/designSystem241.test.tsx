// Prompt 2.4.1 (Checkpoint B): the design contracts and the composition primitives. Each presentation has its own
// contract (no field repeated word for word across presentations), each primitive arranges its work differently per
// presentation, falls back visibly on narrow areas, keeps Back, Escape and focus right, protects drafts and holds no
// feature logic. The CSS tokens match the contracts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ presentation: 'advanced' as string }));
vi.mock('../src/core/AppContext', () => ({
  useApp: () => ({ presentationMode: app.presentation, settings: {}, devicePrefs: {} }),
}));

import { COMPOSITIONS, compositionArrangement, MODE_CONTRACTS, type ModeDesignContract } from '../src/core/layout/designContract';
import { batchForView, LIVE_MODES } from '../src/core/registry/redesignCoverage';
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import { __resetBackNavigationForTests, handleBack } from '../src/core/backNavigation';
import { Agenda, CanvasFrame, Dashboard, FullScreenEditor, HierarchyNav, MasterDetail, pathTo, visibleRows } from '../src/components/Common/compose';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

describe('presentation design contracts (Prompt 2.4.1)', () => {
  it('define every live presentation with its own words for every aspect', () => {
    expect(Object.keys(MODE_CONTRACTS).sort()).toEqual([...LIVE_MODES].sort());
    const textKeys = (Object.keys(MODE_CONTRACTS.simple) as Array<keyof ModeDesignContract>)
      .filter(key => typeof MODE_CONTRACTS.simple[key] === 'string' && (MODE_CONTRACTS.simple[key] as string).length > 20);
    expect(textKeys.length).toBeGreaterThanOrEqual(10);
    for (const key of textKeys) {
      const values = LIVE_MODES.map(mode => MODE_CONTRACTS[mode][key] as string);
      expect(new Set(values).size, key).toBe(LIVE_MODES.length);
    }
  });

  it('keeps touch targets at 44 px or more wherever touch or a controller is expected', () => {
    for (const mode of LIVE_MODES) {
      const contract = MODE_CONTRACTS[mode];
      if (contract.input !== 'pointer') expect(contract.touchTarget, mode).toBeGreaterThanOrEqual(44);
    }
    expect(MODE_CONTRACTS.phone.touchTarget).toBeGreaterThanOrEqual(48);
  });

  it('has CSS tokens on the module stage that match each contract, with 44 px on coarse pointers', () => {
    const css = read('src/styles/presentation.css');
    for (const mode of LIVE_MODES) {
      const rule = css.match(new RegExp(String.raw`\.dp-module-stage\[data-module-presentation='${mode}'\] \{([^}]*)\}`));
      expect(rule, mode).toBeTruthy();
      expect(rule![1]).toContain(`--dp-touch-min: ${MODE_CONTRACTS[mode].touchTarget}px`);
    }
    expect(css).toMatch(/@media \(pointer: coarse\)[\s\S]{0,200}--dp-touch-min: 44px/);
  });
});

describe('composition contracts (Prompt 2.4.1)', () => {
  it('arrange every composition for all five presentations, described without generic repeats', () => {
    const descriptions: string[] = [];
    for (const entry of COMPOSITIONS) {
      for (const mode of LIVE_MODES) {
        expect(entry.arrangement[mode], `${entry.id} ${mode}`).toBeTruthy();
        expect(entry.description[mode].length, `${entry.id} ${mode}`).toBeGreaterThan(25);
        descriptions.push(entry.description[mode]);
      }
      // A primitive that looks the same everywhere is a generic template, which the owner ruled out.
      expect(new Set(Object.values(entry.arrangement)).size, entry.id).toBeGreaterThanOrEqual(4);
    }
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  it('names an implementation that exists, or the batch that builds it', () => {
    for (const entry of COMPOSITIONS) {
      const file = entry.implementation.match(/^(src\/[^\s(]+\.tsx?)/)?.[1];
      if (file) expect(existsSync(path.join(ROOT, file)), file).toBe(true);
      else expect(entry.implementation, entry.id).toMatch(/Prompt 2\.1|2\.4\.[2-8]|src\/components\/Shell|today/);
    }
  });

  it('implements every arrangement of the primitives built in 2.4.1', () => {
    const css = read('src/styles/compose.css');
    for (const entry of COMPOSITIONS.filter(item => item.implementation.startsWith('src/components/Common/compose/'))) {
      const source = read(entry.implementation.split(' ')[0]);
      for (const arrangement of new Set(Object.values(entry.arrangement))) {
        expect(css.includes(`'${arrangement}'`) || source.includes(`'${arrangement}'`), `${entry.id} ${arrangement}`).toBe(true);
      }
    }
  });

  it('falls back only from side-by-side arrangements, and says so', () => {
    expect(compositionArrangement('list_detail', 'advanced', 500)).toEqual({ arrangement: 'drill', narrowFallback: true });
    expect(compositionArrangement('list_detail', 'advanced', 1000)).toEqual({ arrangement: 'split', narrowFallback: false });
    expect(compositionArrangement('list_detail', 'simple', 320)).toEqual({ arrangement: 'inline', narrowFallback: false });
    expect(compositionArrangement('agenda', 'computer', 600)).toEqual({ arrangement: 'grouped', narrowFallback: true });
    expect(compositionArrangement('canvas', 'phone', 360)).toEqual({ arrangement: 'bottom_tools', narrowFallback: false });
    expect(compositionArrangement('full_screen_editor', 'game_menu', 400)).toEqual({ arrangement: 'stage', narrowFallback: false });
  });

  it('keeps feature logic out of the primitives', () => {
    const dir = path.join(ROOT, 'src/components/Common/compose');
    for (const file of readdirSync(dir)) {
      const source = readFileSync(path.join(dir, file), 'utf8');
      expect(source, file).not.toMatch(/from '[./]*(?:core\/db|core\/AppContext|modules\/|core\/sync|core\/data)/);
      expect(source, file).not.toMatch(/useApp\(|db\.|fetch\(/);
    }
  });
});

describe('storyboards for every route (Prompt 2.4.1)', () => {
  const doc = read('docs/development-program/REDESIGN_DIRECTIONS.md');
  const sections = doc.replace(/\r\n/g, '\n').split(/\n### `/).slice(1).map(chunk => ({ view: chunk.slice(0, chunk.indexOf('`')), body: chunk }));
  const LABELS = ['Simple', 'Advanced', 'Phone', 'Game Menu', 'Computer', 'Acceptance'] as const;
  const directions = (body: string) => {
    const found = new Map<string, string>();
    for (const m of body.matchAll(/^- \*\*(Simple|Advanced|Phone|Game Menu|Computer|Acceptance):\*\*([\s\S]*?)(?=^- \*\*|^#{2,3} |(?![\s\S]))/gm)) {
      found.set(m[1], m[2].replace(/\s+/g, ' ').trim());
    }
    return found;
  };

  it('covers every routed view once, under the batch the ledger assigns', () => {
    expect(sections.map(section => section.view).sort()).toEqual(Object.keys(PHONE_MODULE_MATRIX).sort());
    for (const { view, body } of sections) expect(body, view).toContain(`Batch ${batchForView(view as never)}.`);
  });

  it('gives each view its own direction in all five layouts and its acceptance checks, never a repeated template', () => {
    const seen = new Map<string, string>();
    for (const { view, body } of sections) {
      const found = directions(body);
      for (const label of LABELS) {
        const text = found.get(label);
        expect(text, `${view} ${label}`).toBeTruthy();
        expect(text!.length, `${view} ${label}`).toBeGreaterThan(50);
        if (label === 'Acceptance') continue;
        expect(seen.get(text!), `${view} ${label} repeats ${seen.get(text!)}`).toBeUndefined();
        seen.set(text!, `${view} ${label}`);
      }
      // A view's five directions differ from each other.
      expect(new Set(LABELS.slice(0, 5).map(label => found.get(label))).size, view).toBe(5);
    }
    expect(seen.size).toBe(Object.keys(PHONE_MODULE_MATRIX).length * 5);
  });

  it('cites only captures that exist', () => {
    const base = 'docs/audits/phase-02-prompt-2.4.1/';
    const docs = [doc, read('docs/development-program/DESIGN_SYSTEM.md')].join('\n');
    const cited = [...docs.matchAll(/(?:docs\/audits\/phase-02-prompt-2\.4\.1\/)?(screens\/5\.1\.6\/[A-Za-z0-9_{},./-]+\.jpg)/g)].map(m => m[1]);
    expect(cited.length).toBeGreaterThan(10);
    for (const ref of cited) {
      const braces = ref.match(/\{([^}]+)\}/);
      const files = braces ? braces[1].split(',').map(part => ref.replace(braces[0], part)) : [ref];
      for (const file of files) expect(existsSync(path.join(ROOT, base, file)), file).toBe(true);
    }
  });
});

describe('composition primitives (Prompt 2.4.1)', () => {
  let host: HTMLDivElement;
  let root: Root;
  const setWidth = (width: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  const render = (mode: string, node: React.ReactElement) => {
    app.presentation = mode;
    act(() => root.render(node));
  };
  const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector) as T;

  beforeEach(() => {
    if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
    }
    __resetBackNavigationForTests();
    setWidth(1280);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  describe('MasterDetail', () => {
    const Harness: React.FC<{ persistent?: boolean; startOpen?: boolean }> = ({ persistent, startOpen = true }) => {
      const [open, setOpen] = React.useState(startOpen);
      return (
        <MasterDetail label="Notes" persistent={persistent} master={<button type="button" onClick={() => setOpen(true)}>Open note</button>}
          detail={open ? <p>Note body</p> : null} detailTitle="Shopping ideas" onCloseDetail={() => setOpen(false)}
          placeholder={<p>Choose a note</p>} inspector={<p>Tags</p>} />
      );
    };

    it('drills in on a phone, keeps the list mounted and closes on Back', () => {
      render('phone', <Harness />);
      expect(q('[data-composition]').dataset.arrangement).toBe('drill');
      expect(q('.dp-cmp-md-master').hidden).toBe(true);
      expect(host.textContent).toContain('Note body');
      act(() => { expect(handleBack()).toBe(true); });
      expect(q('.dp-cmp-md-master').hidden).toBe(false);
      expect(host.textContent).not.toContain('Note body');
    });

    it('shows the record as a focused card above the list in Simple', () => {
      render('simple', <Harness />);
      const region = q('[data-composition]');
      expect(region.dataset.arrangement).toBe('inline');
      const detailIndex = [...region.children].findIndex(child => child.classList.contains('dp-cmp-md-detail'));
      const masterIndex = [...region.children].findIndex(child => child.classList.contains('dp-cmp-md-master'));
      expect(detailIndex).toBeLessThan(masterIndex);
      expect(q('.dp-cmp-md-master').hidden).toBe(false);
    });

    it('uses list, detail and inspector panes in Computer; Escape closes the detail and Back does not', () => {
      render('computer', <Harness />);
      expect(q('[data-composition]').dataset.arrangement).toBe('panes');
      expect(q('.dp-cmp-md-inspector')).not.toBeNull();
      expect(handleBack()).toBe(false);
      act(() => { q('.dp-cmp-md-detail').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(host.textContent).not.toContain('Note body');
    });

    it('keeps a placeholder beside the list in Advanced and a focus-taking panel in Game Menu', () => {
      render('advanced', <Harness persistent startOpen={false} />);
      expect(q('[data-composition]').dataset.arrangement).toBe('split');
      expect(q('.dp-cmp-md-detail[data-placeholder]')?.textContent).toContain('Choose a note');
      render('game_menu', <Harness persistent startOpen={false} />);
      expect(q('[data-composition]').dataset.arrangement).toBe('menu');
      act(() => q<HTMLButtonElement>('.dp-cmp-md-master button').click());
      expect(document.activeElement).toBe(q('.dp-cmp-md-detail'));
    });

    it('stacks with a visible note when an Advanced area is narrow', () => {
      setWidth(600);
      render('advanced', <Harness />);
      expect(q('[data-composition]').dataset.arrangement).toBe('drill');
      expect(q('[data-testid="composition-narrow-note"]')).not.toBeNull();
    });
  });

  describe('Agenda', () => {
    const groups = [
      { id: 'overdue', label: 'Overdue', tone: 'overdue' as const, items: [{ id: 'a', content: 'Pay rent' }] },
      { id: 'today', label: 'Today', tone: 'now' as const, items: [{ id: 'b', content: 'Water plants' }, { id: 'c', content: 'Call Sam' }] },
      { id: 'later', label: 'Later', items: [{ id: 'd', content: 'Book flights' }] },
    ];

    it('opens only the first group in Simple and pages through groups in Game Menu', () => {
      render('simple', <Agenda label="Upcoming" groups={groups} />);
      expect(q('[data-composition]').dataset.arrangement).toBe('focus');
      expect(host.querySelectorAll('details')).toHaveLength(2);
      render('game_menu', <Agenda label="Upcoming" groups={groups} />);
      expect(host.textContent).toContain('Pay rent');
      expect(host.textContent).not.toContain('Water plants');
      act(() => q<HTMLButtonElement>('button[aria-label="Next: Today"]').click());
      expect(host.textContent).toContain('Water plants');
    });

    it('uses a sticky timeline on a phone, columns in Computer and an empty state with nothing scheduled', () => {
      render('phone', <Agenda label="Upcoming" groups={groups} />);
      expect(q('[data-composition]').dataset.arrangement).toBe('timeline');
      render('computer', <Agenda label="Upcoming" groups={groups} />);
      expect(q('[data-composition]').dataset.arrangement).toBe('columns');
      render('advanced', <Agenda label="Upcoming" groups={groups.map(group => ({ ...group, items: [] }))} />);
      expect(q('[role="status"]')?.textContent).toContain('Nothing scheduled');
    });
  });

  describe('Dashboard', () => {
    const cards = [
      { id: 'weather', title: 'Weather', content: 'Sunny' },
      { id: 'tasks', title: 'Tasks', content: '3 due', essential: true, action: { label: 'Open Tasks', onRun: vi.fn() } },
      { id: 'music', title: 'Music', content: 'Paused', size: 'large' as const },
      { id: 'chores', title: 'Chores', content: '2 due', essential: true },
    ];

    it('shows the essentials with Show more in Simple, without removing anything', () => {
      render('simple', <Dashboard label="Home" cards={cards} />);
      expect([...host.querySelectorAll('.dp-cmp-db-title')].map(node => node.textContent)).toEqual(['Tasks', 'Chores']);
      act(() => q<HTMLButtonElement>('.dp-cmp-db-more').click());
      expect(host.querySelectorAll('.dp-cmp-db-card')).toHaveLength(4);
    });

    it('puts essential cards first on a phone, makes tiles focusable in Game Menu and sizes cards on the Computer board', () => {
      render('phone', <Dashboard label="Home" cards={cards} />);
      expect([...host.querySelectorAll('.dp-cmp-db-title')].map(node => node.textContent)).toEqual(['Tasks', 'Chores', 'Weather', 'Music']);
      render('game_menu', <Dashboard label="Home" cards={cards} />);
      expect(q('.dp-cmp-db-card[tabindex="0"]')).not.toBeNull();
      render('computer', <Dashboard label="Home" cards={cards} />);
      expect(q('[data-composition]').dataset.arrangement).toBe('board');
      expect(q('.dp-cmp-db-card[data-size="large"]')).not.toBeNull();
    });
  });

  describe('FullScreenEditor', () => {
    it('asks before discarding a draft, whichever way it closes', () => {
      const onClose = vi.fn();
      render('phone', <FullScreenEditor title="Chapter 3" dirty onClose={onClose} onSave={vi.fn()}><textarea aria-label="Text" /></FullScreenEditor>);
      expect(q('[data-composition]').dataset.overlay).toBe('true');
      act(() => { handleBack(); });
      expect(onClose).not.toHaveBeenCalled();
      expect(q('dialog[open]')?.textContent).toContain('Discard changes?');
      act(() => [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(button => button.textContent === 'Discard')!.click());
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('saves with Ctrl+S, keeps Escape for fields and closes a clean editor directly', () => {
      const onSave = vi.fn();
      const onClose = vi.fn();
      render('computer', <FullScreenEditor title="Recipe" onClose={onClose} onSave={onSave} outline={<p>Steps</p>} inspector={<p>Tags</p>}><input aria-label="Name" /></FullScreenEditor>);
      expect(q('[data-composition]').dataset.arrangement).toBe('workspace');
      expect(q('.dp-cmp-fe-outline')).not.toBeNull();
      expect(q('.dp-cmp-fe-inspector')).not.toBeNull();
      const input = q<HTMLInputElement>('input');
      act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })); });
      expect(onSave).toHaveBeenCalledTimes(1);
      act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(onClose).not.toHaveBeenCalled();
      act(() => { q('.dp-cmp-fe-title').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('uses a centered column with Cancel and Save in Simple and puts details behind one button', () => {
      render('simple', <FullScreenEditor title="Note" onClose={vi.fn()} onSave={vi.fn()} inspector={<p>Tags</p>}><p>Body</p></FullScreenEditor>);
      expect(q('[data-composition]').dataset.arrangement).toBe('focus');
      expect(q('.dp-cmp-fe-actions')?.textContent).toContain('Cancel');
      expect(host.textContent).not.toContain('Tags');
      act(() => q<HTMLButtonElement>('button[aria-expanded="false"]').click());
      expect(host.textContent).toContain('Tags');
    });
  });

  describe('CanvasFrame', () => {
    const frame = () => <CanvasFrame label="Whiteboard" tools={<button type="button">Pen</button>} moreTools={<button type="button">Connector</button>}
      inspector={<p>Stroke width</p>} status="Zoom 100%"><div data-testid="surface" /></CanvasFrame>;

    it('puts tools under the thumb on a phone and properties in a sheet', () => {
      render('phone', frame());
      const region = q('[data-composition]');
      expect(region.dataset.arrangement).toBe('bottom_tools');
      const children = [...region.children];
      expect(children.findIndex(child => child.classList.contains('dp-cmp-cv-tools'))).toBeGreaterThan(children.findIndex(child => child.classList.contains('dp-cmp-cv-surface')));
      act(() => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Properties')!.click());
      expect(q('dialog[open]')?.textContent).toContain('Stroke width');
    });

    it('shows rail, inspector and status in the Computer studio, and more tools on request in Simple', () => {
      render('computer', frame());
      expect(q('[data-composition]').dataset.arrangement).toBe('studio');
      expect(q('.dp-cmp-cv-tools').getAttribute('aria-orientation')).toBe('vertical');
      expect(q('.dp-cmp-cv-inspector')?.textContent).toContain('Stroke width');
      expect(q('.dp-cmp-cv-status')?.textContent).toContain('Zoom 100%');
      render('simple', frame());
      expect(host.textContent).not.toContain('Connector');
      act(() => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'More tools')!.click());
      expect(host.textContent).toContain('Connector');
    });
  });

  describe('HierarchyNav', () => {
    const nodes = [
      { id: 'work', label: 'Work', children: [{ id: 'clients', label: 'Clients', children: [{ id: 'acme', label: 'Acme' }] }, { id: 'admin', label: 'Admin' }] },
      { id: 'home', label: 'Home' },
    ];

    it('finds paths and visible rows', () => {
      expect(pathTo(nodes, 'acme').map(node => node.id)).toEqual(['work', 'clients', 'acme']);
      expect(visibleRows(nodes, new Set(['work'])).map(row => row.node.id)).toEqual(['work', 'clients', 'admin', 'home']);
    });

    it('is a keyboard tree in Advanced and Computer', () => {
      const onSelect = vi.fn();
      render('advanced', <HierarchyNav label="Notebooks" nodes={nodes} onSelect={onSelect} />);
      const first = q('[role="treeitem"]');
      expect(first.getAttribute('aria-expanded')).toBe('false');
      act(() => { first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
      expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(4);
      act(() => { q('[role="treeitem"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      expect(onSelect).toHaveBeenCalledWith(nodes[0]);
    });

    it('drills one level per page on a phone with Back, and opens columns in Game Menu', () => {
      render('phone', <HierarchyNav label="Notebooks" nodes={nodes} onSelect={vi.fn()} />);
      act(() => q<HTMLButtonElement>('.dp-cmp-hn-item').click());
      expect(host.textContent).toContain('Clients');
      expect(host.textContent).not.toContain('Home');
      act(() => { expect(handleBack()).toBe(true); });
      expect(host.textContent).toContain('Home');
      render('game_menu', <HierarchyNav label="Notebooks" nodes={nodes} onSelect={vi.fn()} />);
      act(() => q<HTMLButtonElement>('.dp-cmp-hn-item').click());
      expect(host.querySelectorAll('.dp-cmp-hn-level')).toHaveLength(2);
    });

    it('shows the path as breadcrumbs in Simple', () => {
      render('simple', <HierarchyNav label="Notebooks" nodes={nodes} onSelect={vi.fn()} />);
      act(() => q<HTMLButtonElement>('.dp-cmp-hn-item').click());
      const crumbs = q('nav[aria-label="Notebooks path"]');
      expect(crumbs.textContent).toContain('Work');
      act(() => crumbs.querySelector<HTMLButtonElement>('button')!.click());
      expect(host.textContent).toContain('Home');
    });
  });
});
