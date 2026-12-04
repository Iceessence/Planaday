#!/usr/bin/env node
// Prompt 1.10G. Checks a built APK's `aapt2 dump badging` output against release/release-config.json: package, SDK
// levels and permissions. The native workflow checks the same facts at build time; the promotion workflow runs this on
// the published APK, so a release whose APK drifted from the configuration is refused before it reaches the channel.
//   node scripts/release/apk-policy.mjs --badging <file>
import fs from 'node:fs';
import path from 'node:path';

export function apkPolicyProblems(badging, android) {
  const problems = [];
  const pkg = /^package: name='([^']+)'.*?compileSdkVersion='(\d+)'/m.exec(badging);
  if (pkg?.[1] !== android.applicationId) problems.push(`The APK package is ${pkg?.[1] ?? 'unreadable'}, not ${android.applicationId}.`);
  if (Number(pkg?.[2]) !== android.compileSdk) problems.push(`The APK compile SDK is ${pkg?.[2] ?? 'missing'}, not ${android.compileSdk}.`);
  const target = /^targetSdkVersion:'(\d+)'$/m.exec(badging)?.[1];
  if (Number(target) !== android.targetSdk) problems.push(`The APK target SDK is ${target ?? 'missing'}, not ${android.targetSdk}.`);
  const min = /^(?:minSdkVersion|sdkVersion):'(\d+)'$/m.exec(badging)?.[1];
  if (Number(min) !== android.minSdk) problems.push(`The APK minimum SDK is ${min ?? 'missing'}, not ${android.minSdk}.`);
  const permissions = new Set([...badging.matchAll(/^uses-permission: name='([^']+)'/gm)].map(m => m[1]));
  for (const p of android.requiredPermissions) if (!permissions.has(p)) problems.push(`The APK does not declare ${p}.`);
  for (const p of android.forbiddenPermissions) if (permissions.has(p)) problems.push(`The APK requests ${p}.`);
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const at = process.argv.indexOf('--badging');
  const file = at > 0 ? process.argv[at + 1] : null;
  if (!file) { console.error('Pass --badging <file>.'); process.exit(2); }
  const android = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../release/release-config.json'), 'utf8')).android;
  const problems = apkPolicyProblems(fs.readFileSync(file, 'utf8'), android);
  if (problems.length) { for (const p of problems) console.error(`::error::${p}`); process.exit(1); }
  console.log(`APK matches release/release-config.json (target SDK ${android.targetSdk}, ${android.requiredPermissions.length} required permissions).`);
}
