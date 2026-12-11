// Compiles and runs the pure-Java alarm rules. Every CI image used by the workflows provides a JDK.
// A machine without one reports these as skipped instead of passed.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const hasJdk = spawnSync('javac', ['-version']).status === 0 && spawnSync('java', ['-version']).status === 0;

describe('native alarm ledger', () => {
  it.skipIf(!hasJdk)('keeps deleted alarms silent and valid alarms armed [contract:alarm.ringing.lifecycle:native]', { timeout: 60_000 }, () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-ledger-classes-'));
    try {
      execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.resolve('android-native/PlanadayAlarmLedger.java'),
        path.resolve('tests/native/AlarmLedgerTest.java')], { stdio: 'pipe' });
      const output = execFileSync('java', ['-cp', out, 'com.dayplana.planner.AlarmLedgerTest'], { encoding: 'utf8' });
      expect(output).toMatch(/PASSED \d+/);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
