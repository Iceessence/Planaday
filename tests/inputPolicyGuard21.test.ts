import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function walkTsx(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTsx(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const ANTI_PATTERN =
  /(Number|parseInt|parseFloat)\([^)]*\.value\)\s*(\|\||\?\?)|Math\.(min|max)\([^)]*(Number|parseInt|parseFloat)\([^)]*\.value\)/;

function scanFile(relPath: string): { numberInputs: number[]; antiPatterns: Array<{ line: number; text: string }> } {
  const full = path.join(ROOT, relPath);
  const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
  const numberInputs: number[] = [];
  const antiPatterns: Array<{ line: number; text: string }> = [];
  lines.forEach((line, i) => {
    if (/type=['"]number['"]/.test(line)) numberInputs.push(i + 1);
    if (ANTI_PATTERN.test(line)) {
      const start = Math.max(0, i - 10);
      const ctx = lines.slice(start, i + 1).join('\n');
      const lastSelect = ctx.lastIndexOf('<select');
      const lastInput = ctx.lastIndexOf('<input');
      // Closed-set <select> dropdowns cannot produce empty strings; only guard text/number input coercion.
      if (lastSelect > lastInput) return;
      antiPatterns.push({ line: i + 1, text: line.trim() });
    }
  });
  return { numberInputs, antiPatterns };
}

/**
 * Files already migrated to `src/components/Common/Fields.tsx` in Prompt 2.1.
 * None of these may re-introduce raw `<input type="number">` or per-keystroke numeric fallback clamping.
 */
const MIGRATED_FILES = [
  'src/components/Common/PeriodNavToolbar.tsx',
  'src/components/Settings/SettingsView.tsx',
  'src/modules/music/MusicView.tsx',
  'src/modules/music/NowPlayingQueue.tsx',
  'src/modules/plan/ChoreActionPanels.tsx',
  'src/modules/plan/ChoresView.tsx',
  'src/modules/plan/FlowCalendarView.tsx',
  'src/modules/time/AlarmEditorSheet.tsx',
  'src/modules/time/TimeSuiteView.tsx',
] as const;

/**
 * The Prompt 2.2 migration queue is empty: every module moved to the shared fields, so no file may contain a keystroke
 * numeric fallback. tests/inputPolicyGuard22.test.ts enforces the wider 2.2 policy (no raw number fields, no
 * keystroke writes) over the whole of src/ with the inventory scanner.
 */
const PROMPT_22_ALLOWLIST: Record<string, number> = {};

describe('Prompt 2.1 input policy static guard', () => {
  it('keeps all migrated Prompt 2.1 files free of raw type="number" and keystroke numeric fallback clamping', () => {
    const violations: string[] = [];
    for (const rel of MIGRATED_FILES) {
      const { numberInputs, antiPatterns } = scanFile(rel);
      if (numberInputs.length > 0) {
        violations.push(`${rel}: raw type="number" at lines ${numberInputs.join(', ')}`);
      }
      for (const hit of antiPatterns) {
        violations.push(`${rel}:${hit.line}: ${hit.text}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('prevents any new file or allowlisted module from adding keystroke numeric fallback anti-patterns', () => {
    const allFiles = [
      ...walkTsx(path.join(ROOT, 'src/modules')),
      ...walkTsx(path.join(ROOT, 'src/components')),
    ].map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));

    const violations: string[] = [];
    for (const rel of allFiles) {
      if (rel === 'src/components/Common/Fields.tsx') continue;
      const { antiPatterns } = scanFile(rel);
      const allowed = PROMPT_22_ALLOWLIST[rel] ?? 0;
      if (antiPatterns.length > allowed) {
        violations.push(
          `${rel}: found ${antiPatterns.length} keystroke numeric fallback(s) (allowed ${allowed}): ${antiPatterns
            .map((a) => `L${a.line}`)
            .join(', ')}`,
        );
      }
    }
    expect(violations).toEqual([]);
  });
});
