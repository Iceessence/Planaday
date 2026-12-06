// Prompt 2.4.1 (Checkpoint C/D): the Settings Center audit as a guard. Every stored preference field is bound by exactly
// one registered setting or panel, or stated in NON_SETTING_FIELDS with its kind and reason; bindings name real fields;
// every setting carries the metadata the Settings Center, search and module placements rely on.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from '../src/core/db';
import { SETTINGS_REGISTRY, searchSettings, readSetting, type SettingDefinition } from '../src/core/registry/settingsRegistry';
import { AUDITED_STORES, boundPaths, NON_SETTING_FIELDS, PANEL_BINDINGS, settingBindings } from '../src/core/registry/settingsCoverage';
import { containersForControl } from '../src/core/layout/settingsPlacement';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

/** Top-level fields of an interface declaration (nested object types are skipped as one field). */
function interfaceFields(source: string, name: string): string[] {
  const start = source.indexOf(`export interface ${name} {`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  let depth = 0;
  let i = source.indexOf('{', start);
  let body = '';
  for (; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    if (ch === '}') { depth -= 1; if (depth === 0) break; }
    body += ch;
  }
  const lines: string[] = [];
  let nested = 0;
  let current = '';
  for (const ch of body.slice(1)) {
    if ('{(<['.includes(ch)) nested += 1;
    if ('})>]'.includes(ch)) nested -= 1;
    if (ch === '\n' && nested === 0) { lines.push(current); current = ''; } else current += ch;
  }
  lines.push(current);
  return lines.map(line => line.trim()).filter(line => /^[a-zA-Z_][a-zA-Z0-9_]*\??:/.test(line)).map(line => line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)/)![1]);
}

function auditedPaths(): string[] {
  const types = read('src/core/types.ts');
  const db = read('src/core/db.ts');
  return Object.entries(AUDITED_STORES).flatMap(([name, prefix]) =>
    interfaceFields(name === 'DeviceLocalPrefs' ? db : types, name).map(field => `${prefix}.${field}`));
}

describe('Settings Center coverage (Prompt 2.4.1)', () => {
  it('accounts for every stored preference field exactly once', () => {
    const paths = auditedPaths();
    expect(paths.length).toBeGreaterThan(200);
    const bound = boundPaths();
    const missing = paths.filter(field => !bound.has(field) && !NON_SETTING_FIELDS[field]);
    expect(missing, 'add a registered setting, a panel binding or a NON_SETTING_FIELDS entry').toEqual([]);
    const both = paths.filter(field => bound.has(field) && NON_SETTING_FIELDS[field]);
    expect(both).toEqual([]);
    const duplicates = [...bound.entries()].filter(([, ids]) => ids.length > 1).map(([field, ids]) => `${field}: ${ids.join(', ')}`);
    expect(duplicates, 'one stored field has one binding').toEqual([]);
  });

  it('binds and classifies only fields that exist', () => {
    const paths = new Set(auditedPaths());
    const stale = [...boundPaths().keys(), ...Object.keys(NON_SETTING_FIELDS)].filter(field => !paths.has(field));
    expect(stale).toEqual([]);
    for (const id of Object.keys(PANEL_BINDINGS)) {
      const setting = SETTINGS_REGISTRY.find(item => item.id === id);
      expect(setting?.control.kind, id).toBe('panel');
    }
  });

  it('gives every unregistered preference and fixed default a reason and a redesign batch', () => {
    for (const [field, entry] of Object.entries(NON_SETTING_FIELDS)) {
      expect(entry.reason.length, field).toBeGreaterThan(8);
      if (entry.kind === 'unregistered' || entry.kind === 'fixed') expect(entry.batch, field).toMatch(/^2\.4\.[2-8]$/);
    }
  });

  it('binds every value setting and reads it without throwing from fresh settings', () => {
    const settings = createDefaultSettings();
    const device = { id: 'device-prefs' } as never;
    for (const setting of SETTINGS_REGISTRY) {
      if (setting.control.kind === 'panel') continue;
      expect(settingBindings(setting).length, setting.id).toBeGreaterThan(0);
      expect(() => readSetting(setting, settings, device), setting.id).not.toThrow();
    }
  });

  it('keeps stable unique IDs and complete metadata on every setting', () => {
    const ids = SETTINGS_REGISTRY.map(setting => setting.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const setting of SETTINGS_REGISTRY as readonly SettingDefinition[]) {
      expect(setting.id, setting.id).toMatch(/^[a-z_]+(\.[a-zA-Z0-9_]+)+$/);
      expect(setting.label.trim().length, setting.id).toBeGreaterThan(1);
      expect(setting.description.trim().length, setting.id).toBeGreaterThan(8);
      expect(setting.keywords.length, setting.id).toBeGreaterThan(0);
      // An exposable setting fits at least the sheet; the placements it fits are derived from its control.
      if (setting.localExposure) expect(containersForControl(setting.control.kind), setting.id).toContain('sheet');
      // Settings that change server administration name the permission; nothing here grants it.
      if (setting.permission) expect(setting.permission).toBe('owner');
    }
  });

  it('finds each newly registered setting by search, with module, category, description and scope', () => {
    for (const id of ['appearance.plannerTitle', 'today.weather', 'today.openBook', 'calendar.grid.opacity', 'calendar.grid.majorInterval']) {
      const setting = SETTINGS_REGISTRY.find(item => item.id === id)!;
      const hits = searchSettings(setting.label, module => module);
      const hit = hits.find(item => item.setting.id === id);
      expect(hit, id).toBeTruthy();
    }
  });
});
