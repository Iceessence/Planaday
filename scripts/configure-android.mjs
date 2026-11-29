import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [projectRoot = '.', cliRequestedCode] = process.argv.slice(2);
const requestedCode = cliRequestedCode || process.env.ANDROID_VERSION_CODE || undefined;
const root = resolve(projectRoot);
const readJson = name => JSON.parse(readFileSync(resolve(root, name), 'utf8'));
const { version } = readJson('package.json');
const versionParts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
if (!versionParts) throw new Error('Expected a numeric Planaday release version in package.json.');
const [, major, minor, patch] = versionParts.map(Number);
const versionCode = requestedCode ?? String(major * 100 + minor * 10 + patch);
if (!/^[1-9]\d*$/.test(versionCode) || Number(versionCode) > 2_100_000_000 ||
  (!requestedCode && (minor > 9 || patch > 9))) {
  throw new Error('Supply a valid Android version code as the second argument.');
}
if (readJson('capacitor.config.json').appId !== 'com.dayplana.planner') {
  throw new Error('Expected Planaday application ID com.dayplana.planner.');
}

const androidMain = 'android/app/src/main';
const plugins = readJson(`${androidMain}/assets/capacitor.plugins.json`);
if (!plugins.some(plugin => plugin.pkg === '@capacitor/local-notifications')) {
  throw new Error('Save Local Notifications in package.json and run cap sync android first.');
}

const manifestPath = resolve(root, androidMain, 'AndroidManifest.xml');
const gradlePath = resolve(root, 'android/app/build.gradle');
let manifest = readFileSync(manifestPath, 'utf8');
let gradle = readFileSync(gradlePath, 'utf8');
const codePattern = /^([ \t]*versionCode\s+)\d+[ \t]*$/m;
const namePattern = /^([ \t]*versionName\s+)"[^"]+"[ \t]*$/m;
if (!manifest.includes('<application') || !manifest.includes('</activity>') ||
  !codePattern.test(gradle) || !namePattern.test(gradle) || !/minifyEnabled\s+(?:false|true)/.test(gradle)) {
  throw new Error('Android template changed. Review the generated manifest and Gradle file.');
}

const permissions = [
  'INTERNET', 'ACCESS_NETWORK_STATE', 'POST_NOTIFICATIONS', 'SCHEDULE_EXACT_ALARM',
  'RECEIVE_BOOT_COMPLETED', 'VIBRATE', 'WAKE_LOCK', 'CAMERA',
].map(name => `android.permission.${name}`)
  .filter(name => !manifest.includes(`"${name}"`))
  .map(name => `    <uses-permission android:name="${name}" />`);
if (!manifest.includes('"android.hardware.camera"')) {
  permissions.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
}
if (permissions.length) {
  manifest = manifest.replace(/^([ \t]*)<application/m, `${permissions.join('\n')}\n$1<application`);
}
if (!manifest.includes('android:networkSecurityConfig=')) {
  manifest = manifest.replace('<application', '<application android:networkSecurityConfig="@xml/network_security_config"');
}
if (!manifest.includes('android:usesCleartextTraffic=')) {
  manifest = manifest.replace('<application', '<application android:usesCleartextTraffic="true"');
}
if (!manifest.includes('application/pdf')) {
  const intents = [
    ['VIEW', 'application/pdf', true],
    ['SEND', 'image/*', false],
    ['SEND', 'application/pdf', false],
  ].map(([action, type, browsable]) => `
            <intent-filter>
                <action android:name="android.intent.action.${action}" />
                <category android:name="android.intent.category.DEFAULT" />${browsable ? '\n                <category android:name="android.intent.category.BROWSABLE" />' : ''}
                <data android:mimeType="${type}" />
            </intent-filter>`);
  manifest = manifest.replace(/^[ \t]*<\/activity>/m, `${intents.join('')}\n        </activity>`);
}

gradle = gradle.replace(codePattern, (_, prefix) => prefix + versionCode)
  .replace(namePattern, (_, prefix) => `${prefix}"${version}"`)
  .replace(/minifyEnabled\s+false/, 'minifyEnabled true');
if (!/shrinkResources\s+true/.test(gradle)) {
  gradle = gradle.replace(/minifyEnabled\s+true/, 'minifyEnabled true\n            shrinkResources true');
}

const xmlDir = resolve(root, androidMain, 'res/xml');
mkdirSync(xmlDir, { recursive: true });
writeFileSync(resolve(xmlDir, 'network_security_config.xml'), `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`);
writeFileSync(manifestPath, manifest);
writeFileSync(gradlePath, gradle);
console.log(`Configured Planaday Android ${version} (versionCode ${versionCode}).`);
