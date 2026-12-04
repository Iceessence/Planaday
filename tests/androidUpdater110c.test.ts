// Prompt 1.10C: Android in-app updater configuration and native safeguards.
// Runs the real configure script against a minimal generated-project fixture, and checks the native sources for the
// protections the emulator end-to-end test exercises (see docs/development-program/TESTING_AND_VERIFICATION.md).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RELEASE_DOWNLOAD_PREFIX } from '../src/core/updateSecurity';
import { PRODUCTION_UPDATE_TRUST } from '../src/core/updateTrust';

let dir: string;

function fixture() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-android-updater-'));
  const main = path.join(dir, 'android/app/src/main');
  fs.mkdirSync(path.join(main, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(main, 'java/com/dayplana/planner'), { recursive: true });
  fs.writeFileSync(path.join(main, 'java/com/dayplana/planner/MainActivity.java'), 'package com.dayplana.planner;\n');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '5.0.23' }));
  fs.writeFileSync(path.join(dir, 'capacitor.config.json'), JSON.stringify({ appId: 'com.dayplana.planner', server: { androidScheme: 'http' } }));
  fs.writeFileSync(path.join(main, 'assets/capacitor.plugins.json'), JSON.stringify([{ pkg: '@capacitor/local-notifications', classpath: 'x' }]));
  fs.writeFileSync(path.join(main, 'AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:allowBackup="true" android:label="Planaday">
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
  fs.mkdirSync(path.join(dir, 'android-native'), { recursive: true });
  for (const file of ['PlanadayUpdatePlugin.java', 'PlanadayUpdateReceiver.java']) {
    fs.copyFileSync(path.resolve('android-native', file), path.join(dir, 'android-native', file));
  }
  return main;
}

const run = (distribution?: string) => execFileSync(process.execPath, [path.resolve('scripts/configure-android.mjs'), dir, '5105'], {
  encoding: 'utf8', env: { ...process.env, PLANADAY_ANDROID_DISTRIBUTION: distribution ?? '' },
});

describe('Prompt 1.10C Android updater configuration', () => {
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('adds the install permission, a private result receiver and the plugin to the direct APK only', () => {
    const main = fixture();
    run();
    let manifest = fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />');
    expect(manifest).not.toContain('android.permission.INSTALL_PACKAGES"');
    expect(manifest).toMatch(/<receiver\s+android:name="\.PlanadayUpdateReceiver"\s+android:exported="false" \/>/);
    expect(manifest).toContain('<meta-data android:name="com.dayplana.planner.DISTRIBUTION" android:value="direct" />');
    const activity = fs.readFileSync(path.join(main, 'java/com/dayplana/planner/MainActivity.java'), 'utf8');
    expect(activity).toContain('registerPlugin(PlanadayUpdatePlugin.class);');
    expect(fs.existsSync(path.join(main, 'java/com/dayplana/planner/PlanadayUpdatePlugin.java'))).toBe(true);
    expect(fs.existsSync(path.join(main, 'java/com/dayplana/planner/PlanadayUpdateReceiver.java'))).toBe(true);
    run();
    manifest = fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8');
    expect(manifest.match(/REQUEST_INSTALL_PACKAGES/g)).toHaveLength(1);
    expect(manifest.match(/PlanadayUpdateReceiver/g)).toHaveLength(1);
    expect(manifest.match(/com\.dayplana\.planner\.DISTRIBUTION/g)).toHaveLength(1);

    // A future Play edition removes the self-updater's permission and receiver, even from a reused project.
    run('play');
    manifest = fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8');
    expect(manifest).not.toContain('REQUEST_INSTALL_PACKAGES');
    expect(manifest).not.toContain('PlanadayUpdateReceiver');
    expect(manifest).toContain('android:value="play"');
  });

  it('refuses unknown distribution names', () => {
    fixture();
    expect(() => run('sideways')).toThrow();
  });
});

describe('Prompt 1.10C Android native updater safeguards', () => {
  const plugin = fs.readFileSync(path.resolve('android-native/PlanadayUpdatePlugin.java'), 'utf8');
  const receiver = fs.readFileSync(path.resolve('android-native/PlanadayUpdateReceiver.java'), 'utf8');

  it('downloads only Planaday GitHub release assets over HTTPS through allowlisted redirects, without credentials', () => {
    expect(plugin).toContain(`RELEASE_PREFIX = "${RELEASE_DOWNLOAD_PREFIX}"`);
    for (const host of PRODUCTION_UPDATE_TRUST.downloadHosts) expect(plugin).toContain(`"${host}"`);
    expect(plugin).toContain('setInstanceFollowRedirects(false)');
    expect(plugin).toMatch(/hop <= MAX_REDIRECTS/);
    expect(plugin).not.toMatch(/Authorization|Cookie|setDefaultHostnameVerifier|TrustManager|ALLOW_ALL/);
    // Loopback test hosts only for debuggable test builds.
    expect(plugin).toMatch(/return debuggable\(\) && .*TEST_HOSTS\.contains\(host\)/);
  });

  it('verifies size, SHA-256, package, version code, minimum SDK and signer before installing', () => {
    expect(plugin).toContain('"checksum"');
    expect(plugin).toContain('"size_mismatch"');
    expect(plugin).toContain('"unsupported_package"');
    expect(plugin).toContain('"certificate_mismatch"');
    expect(plugin).toContain('"downgrade"');
    expect(plugin).toContain('"incompatible_sdk"');
    expect(plugin).toMatch(/getPackageArchiveInfo\(apk\.getPath\(\), signatureFlags\(\)\)/);
    // The stored APK is re-hashed and re-verified right before PackageInstaller receives it.
    expect(plugin.indexOf('fileSha256(apk).equals')).toBeLessThan(plugin.indexOf('createSession(params)'));
    expect(plugin).toContain('getNoBackupFilesDir()');
    expect(plugin).not.toMatch(/getExternal|FileProvider|MODE_WORLD_READABLE/);
  });

  it('reads sizes and version codes from the call as whole numbers of any JSON width', () => {
    // Capacitor's PluginCall.getLong() returns its default for numbers stored as Integer (found by the emulator
    // end-to-end test: every APK size and version code then read as -1 and every download was refused).
    expect(plugin).not.toMatch(/call\.getLong\(/);
    expect(plugin).toContain('final long size = wholeNumber(call, "size");');
    expect(plugin).toContain('final long versionCode = wholeNumber(call, "versionCode");');
    const helper = plugin.slice(plugin.indexOf('static long wholeNumber('), plugin.indexOf('static long wholeNumber(') + 700);
    expect(helper).toMatch(/value instanceof Integer \|\| value instanceof Long/);
    expect(helper).toMatch(/d == Math\.rint\(d\)/);
  });

  it('uses PackageInstaller with Android confirmation and a private mutable result intent', () => {
    expect(plugin).toContain('PackageInstaller.SessionParams.MODE_FULL_INSTALL');
    expect(plugin).not.toMatch(/setRequireUserAction\(\s*PackageInstaller\.SessionParams\.USER_ACTION_NOT_REQUIRED/);
    expect(plugin).toContain('new ComponentName(ctx, PlanadayUpdateReceiver.class)');
    expect(plugin).toContain('PendingIntent.FLAG_MUTABLE');
    expect(plugin).toContain('ACTION_MANAGE_UNKNOWN_APP_SOURCES');
    expect(receiver).toContain('STATUS_PENDING_USER_ACTION');
    expect(receiver).toContain('STATUS_FAILURE_ABORTED');
    expect(receiver).toContain('STATUS_FAILURE_CONFLICT');
  });
});
