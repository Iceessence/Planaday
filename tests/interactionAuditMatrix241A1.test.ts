// Prompt 2.4.1A1 (OWNER-FIX-08): the interaction audit's configuration matrix keeps every owner-listed responsive
// configuration and interaction state, and the CI shards together run exactly the full set.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error JavaScript module without type declarations.
import { DEFAULT_CONFIGS, MIXED_PRESENTATIONS, SETTINGS_PAGE_CONFIGS, WORKFLOW_CONFIGS, parseConfig, shardConfigs } from '../scripts/interaction-audit.mjs';

type Config = { label: string; mode: string; width: number; height: number; player: string; textScale: number; timeBar: string; moduleOverrides: Record<string, string> | null };
const configs = (DEFAULT_CONFIGS as string[]).map(label => parseConfig(label) as Config);

describe('interaction audit matrix (OWNER-FIX-08)', () => {
  it('covers every owner-listed width, both text scales and phone landscape', () => {
    const widths = new Set(configs.map(config => config.width));
    for (const width of [320, 360, 390, 412, 430, 480, 768, 1024, 1280, 1920, 2560, 3440, 3840]) expect(widths.has(width), `${width} px`).toBe(true);
    expect(configs.some(config => config.textScale === 150)).toBe(true);
    expect(configs.some(config => config.textScale === 200)).toBe(true);
    expect(configs.some(config => config.mode === 'phone' && config.width > config.height)).toBe(true);
    // Tablet portrait and landscape.
    expect(configs.some(config => config.width === 768 && config.height === 1024)).toBe(true);
    expect(configs.some(config => config.width === 1024 && config.height === 768)).toBe(true);
  });

  it('covers all five presentations and mixed presentations', () => {
    expect(new Set(configs.map(config => config.mode))).toEqual(new Set(['phone', 'simple', 'advanced', 'game_menu', 'computer']));
    const mixed = configs.filter(config => config.moduleOverrides);
    expect(mixed.length).toBeGreaterThanOrEqual(2);
    for (const config of mixed) {
      expect(Object.values(config.moduleOverrides!).some(mode => mode !== config.mode)).toBe(true);
      expect(config.moduleOverrides).toBe((MIXED_PRESENTATIONS as Record<string, unknown>)[config.mode]);
    }
  });

  it('covers both persistent bars together, each alone and neither', () => {
    const states = new Set(configs.map(config => `${config.player === 'bottom' ? 'player' : 'no-player'}+${config.timeBar === 'off' ? 'no-bar' : 'bar'}`));
    expect(states).toEqual(new Set(['player+bar', 'no-player+bar', 'player+no-bar', 'no-player+no-bar']));
  });

  it('runs the interaction workflow and the Settings pages in configurations that the full set contains', () => {
    for (const label of [...WORKFLOW_CONFIGS, ...SETTINGS_PAGE_CONFIGS] as string[]) expect(DEFAULT_CONFIGS).toContain(label);
    const workflow = (WORKFLOW_CONFIGS as string[]).map(label => parseConfig(label) as Config);
    expect(workflow.filter(config => config.mode === 'phone').length).toBeGreaterThanOrEqual(5);
    expect(new Set(workflow.map(config => config.mode))).toEqual(new Set(['phone', 'simple', 'advanced', 'game_menu', 'computer']));
  });

  it('splits the full set into disjoint CI shards that together are exactly the full set', () => {
    for (const n of [1, 2, 3, 4]) {
      const parts = Array.from({ length: n }, (_, index) => shardConfigs(DEFAULT_CONFIGS, index + 1, n) as string[]);
      const all = parts.flat();
      expect(all.length).toBe(DEFAULT_CONFIGS.length);
      expect(new Set(all)).toEqual(new Set(DEFAULT_CONFIGS));
    }
    expect(() => shardConfigs(DEFAULT_CONFIGS, 4, 3)).toThrow();
    const workflow = readFileSync(path.resolve(__dirname, '../.github/workflows/build-apps.yml'), 'utf8');
    expect(workflow).toMatch(/shard: \[1, 2, 3\]/);
    expect(workflow).toContain('--shard ${{ matrix.shard }}/3');
  });

  it('rejects malformed configurations', () => {
    expect(() => parseConfig('phone@412:sidebar')).toThrow();
    expect(() => parseConfig('computer@1280x800:bottom:mixed')).toThrow();
  });
});
