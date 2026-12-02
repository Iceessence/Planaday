// Prompt 1.6 (AUDIT-022): Android system backup stays enabled but never carries the Keystore-encrypted vault.
// Runs the real configure script against a minimal generated-project fixture.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

let dir: string;

function fixture(manifestExtra = '') {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-android-rules-'));
  const main = path.join(dir, 'android/app/src/main');
  fs.mkdirSync(path.join(main, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '5.0.12' }));
  fs.writeFileSync(path.join(dir, 'capacitor.config.json'), JSON.stringify({ appId: 'com.dayplana.planner', server: { androidScheme: 'http' } }));
  fs.writeFileSync(path.join(main, 'assets/capacitor.plugins.json'), JSON.stringify([{ pkg: '@capacitor/local-notifications', classpath: 'x' }]));
  fs.writeFileSync(path.join(main, 'AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:allowBackup="true"${manifestExtra} android:label="Planaday">
        <activity android:name=".MainActivity"></activity>
    </application>
</manifest>
`);
  fs.writeFileSync(path.join(dir, 'android/app/build.gradle'), `android {
    defaultConfig {
        applicationId "com.dayplana.planner"
        versionCode 1
        versionName "1.0"
    }
    buildTypes { release { minifyEnabled false } }
}
dependencies {
}
`);
  fs.writeFileSync(path.join(dir, 'android/variables.gradle'), 'ext {\n    compileSdkVersion = 35\n    targetSdkVersion = 35\n}\n');
  return main;
}

const run = (code = '5055') => execFileSync(process.execPath, [path.resolve('scripts/configure-android.mjs'), dir, code], { encoding: 'utf8' });

describe('Android backup rules', () => {
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('keeps backup enabled and excludes only the device vault (and re-downloadable music from cloud backup)', () => {
    const main = fixture();
    run();
    const manifest = fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('android:allowBackup="true"');
    expect(manifest).toContain('android:fullBackupContent="@xml/planaday_backup_rules"');
    expect(manifest).toContain('android:dataExtractionRules="@xml/planaday_data_extraction_rules"');
    const legacy = fs.readFileSync(path.join(main, 'res/xml/planaday_backup_rules.xml'), 'utf8');
    const modern = fs.readFileSync(path.join(main, 'res/xml/planaday_data_extraction_rules.xml'), 'utf8');
    expect(legacy).toContain('<exclude domain="sharedpref" path="planaday_device_secrets_v1.xml" />');
    expect(legacy).not.toMatch(/<include /);
    expect(modern.match(/planaday_device_secrets_v1\.xml/g)).toHaveLength(2);
    expect(modern).toMatch(/<cloud-backup>[\s\S]*planaday_music\/[\s\S]*<\/cloud-backup>/);
    expect(modern).not.toMatch(/<device-transfer>[\s\S]*planaday_music[\s\S]*<\/device-transfer>/);
    expect(modern).not.toMatch(/domain="database"|domain="root"/);
    expect(fs.readFileSync(path.join(dir, 'android/app/build.gradle'), 'utf8')).toMatch(/versionCode 5055/);
    run();
    expect(fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8').match(/fullBackupContent=/g)).toHaveLength(1);
  });

  it('refuses a template that disables backup instead of silently turning backup off', () => {
    fixture();
    const manifestPath = path.join(dir, 'android/app/src/main/AndroidManifest.xml');
    fs.writeFileSync(manifestPath, fs.readFileSync(manifestPath, 'utf8').replace('allowBackup="true"', 'allowBackup="false"'));
    expect(() => run()).toThrow();
  });
});
