// Prompt 2.1 (MUSIC-21-05–08): one canonical, measured record of the bottom shell.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { __resetShellInsetsForTests, getShellInsets, refreshShellInsets, registerShellPart, shellPartRef } from '../src/core/shellInsets';

function element(height: number): HTMLElement {
  const node = document.createElement('div');
  node.getBoundingClientRect = () => ({ height, width: 360, top: 0, left: 0, bottom: height, right: 360, x: 0, y: 0, toJSON: () => ({}) });
  document.body.appendChild(node);
  return node;
}

const variable = (name: string) => document.documentElement.style.getPropertyValue(name);

describe('Prompt 2.1 shell insets', () => {
  afterEach(() => {
    __resetShellInsetsForTests();
    document.body.innerHTML = '';
  });

  it('publishes the measured navigation and player heights for every bottom offset', () => {
    registerShellPart('nav', element(83.4));
    registerShellPart('player', element(61));
    expect(getShellInsets()).toEqual({ navHeight: 83.4, playerHeight: 61, bottomInset: 144.4 });
    expect(variable('--dp-shell-nav-height')).toBe('83.4px');
    expect(variable('--dp-shell-player-height')).toBe('61px');
    expect(variable('--dp-shell-bottom-inset')).toBe('144.4px');
    expect(document.documentElement.dataset.shellPlayer).toBe('bottom');
  });

  it('measures a navigation bar again after it unmounts for the keyboard and mounts as a new element', async () => {
    // 5.1.1 kept observing the removed bar and reserved no room, so the player slid underneath the navigation.
    // The callback ref measures after React's commit (a microtask, Prompt 2.4.1A1), so each step awaits it.
    const committed = () => Promise.resolve();
    const ref = shellPartRef('nav');
    expect(shellPartRef('nav')).toBe(ref);
    registerShellPart('player', element(58));
    ref(element(70));
    await committed();
    expect(getShellInsets().navHeight).toBe(70);
    ref(null);
    await committed();
    expect(getShellInsets()).toMatchObject({ navHeight: 0, bottomInset: 58 });
    ref(element(118)); // two rows after the keyboard closed
    await committed();
    expect(getShellInsets()).toMatchObject({ navHeight: 118, bottomInset: 176 });
    expect(variable('--dp-shell-nav-height')).toBe('118px');
  });

  it('counts a part as absent when it is not displayed or no longer in the document', () => {
    const nav = element(72);
    registerShellPart('nav', nav);
    nav.style.display = 'none';
    expect(refreshShellInsets().navHeight).toBe(0);
    nav.style.display = '';
    expect(refreshShellInsets().navHeight).toBe(72);
    // Now Playing hides the shell with visibility; its room is kept so nothing jumps when it closes.
    nav.style.visibility = 'hidden';
    expect(refreshShellInsets().navHeight).toBe(72);
    nav.remove();
    expect(refreshShellInsets().navHeight).toBe(0);
    expect(document.documentElement.dataset.shellPlayer).toBe('none');
  });

  it('leaves no hard-coded navigation estimate in the shell and player stylesheets', () => {
    for (const file of ['src/styles/shell.css', 'src/styles/music.css']) {
      const css = readFileSync(file, 'utf8');
      expect(css, file).not.toMatch(/--dp-mobile-nav-height|--dp-player-nav-height|--dp-player-height\b/);
      expect(css, file).not.toMatch(/calc\(104px|bottom: calc\(74px/);
    }
    expect(readFileSync('src/styles/music.css', 'utf8')).toMatch(
      /\.dp-main-col:has\(> \.pos-bottom:not\(\.mobile-sidebar-fallback\)\) \{\s*height: 100dvh;\s*padding-bottom: var\(--dp-shell-nav-height, 0px\);/,
    );
    const nav = readFileSync('src/components/Shell/MobileNav.tsx', 'utf8');
    expect(nav).toContain("ref={shellPartRef('nav')}");
    expect(nav).not.toContain("setProperty('--dp-mobile-nav-height'");
  });
});
