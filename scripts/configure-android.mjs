import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
// Prompt 1.10C: 'direct' (GitHub APK, in-app updater) or 'play' (a future Google Play edition, updated by Play).
const distribution = process.env.PLANADAY_ANDROID_DISTRIBUTION || 'direct';
if (!['direct', 'play'].includes(distribution)) throw new Error('PLANADAY_ANDROID_DISTRIBUTION must be direct or play.');
const capacitor = readJson('capacitor.config.json');
if (capacitor.appId !== 'com.dayplana.planner' || capacitor.server?.androidScheme !== 'http' ||
  (capacitor.server.hostname ?? 'localhost') !== 'localhost' || capacitor.server.url) {
  throw new Error('Preserve the Planaday application ID com.dayplana.planner and packaged WebView origin http://localhost.');
}

const androidMain = 'android/app/src/main';
const plugins = readJson(`${androidMain}/assets/capacitor.plugins.json`);
if (!plugins.some(plugin => plugin.pkg === '@capacitor/local-notifications')) {
  throw new Error('Save Local Notifications in package.json and run cap sync android first.');
}

const manifestPath = resolve(root, androidMain, 'AndroidManifest.xml');
const gradlePath = resolve(root, 'android/app/build.gradle');
const variablesPath = resolve(root, 'android/variables.gradle');
const projectGradlePath = resolve(root, 'android/build.gradle');
const wrapperPath = resolve(root, 'android/gradle/wrapper/gradle-wrapper.properties');
const gradlePropertiesPath = resolve(root, 'android/gradle.properties');
let manifest = readFileSync(manifestPath, 'utf8');
let gradle = readFileSync(gradlePath, 'utf8');
if (!/^\s*applicationId\s+['"]com\.dayplana\.planner['"]\s*$/m.test(gradle)) {
  throw new Error('The generated Android application ID must be com.dayplana.planner.');
}
const codePattern = /^([ \t]*versionCode\s+)\d+[ \t]*$/m;
const namePattern = /^([ \t]*versionName\s+)"[^"]+"[ \t]*$/m;
if (!manifest.includes('<application') || !manifest.includes('</activity>') ||
  !codePattern.test(gradle) || !namePattern.test(gradle) || !/minifyEnabled\s+(?:false|true)/.test(gradle)) {
  throw new Error('Android template changed. Review the generated manifest and Gradle file.');
}
const variables = readFileSync(variablesPath, 'utf8');
if (!/compileSdkVersion\s*=\s*\d+/.test(variables) || !/targetSdkVersion\s*=\s*\d+/.test(variables)) {
  throw new Error('Android SDK settings are missing in the generated Gradle variables.');
}
// Prompt 1.10G: SDK levels come from release/release-config.json, the same file the workflow checks the APK against.
const releaseConfig = JSON.parse(readFileSync(new URL('../release/release-config.json', import.meta.url), 'utf8')).android;
const { compileSdk, targetSdk, minSdk } = releaseConfig;
if (![compileSdk, targetSdk, minSdk].every(Number.isInteger)) throw new Error('release/release-config.json needs whole-number Android SDK levels.');
// The built APK's minimum SDK is checked again from its badging in the workflow and at promotion.
const generatedMinSdk = /minSdkVersion\s*=\s*(\d+)/.exec(variables)?.[1];
if (generatedMinSdk !== undefined && Number(generatedMinSdk) !== minSdk) {
  throw new Error(`The Android template sets minSdkVersion ${generatedMinSdk}; release/release-config.json expects ${minSdk}.`);
}
writeFileSync(variablesPath, variables
  .replace(/(compileSdkVersion\s*=\s*)\d+/, (_, prefix) => `${prefix}${compileSdk}`)
  .replace(/(targetSdkVersion\s*=\s*)\d+/, (_, prefix) => `${prefix}${targetSdk}`));
if (existsSync(projectGradlePath)) {
  const projectGradle = readFileSync(projectGradlePath, 'utf8');
  const androidPlugin = /com\.android\.tools\.build:gradle:[^'"\s]+/;
  if (!androidPlugin.test(projectGradle)) throw new Error('Android Gradle Plugin declaration is missing.');
  writeFileSync(projectGradlePath, projectGradle.replace(androidPlugin, 'com.android.tools.build:gradle:9.1.1'));
  const wrapper = readFileSync(wrapperPath, 'utf8');
  const distribution = /^distributionUrl=.*$/m;
  if (!distribution.test(wrapper)) throw new Error('Gradle wrapper distribution is missing.');
  writeFileSync(wrapperPath, wrapper.replace(distribution,
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.3.1-bin.zip')
    .replace(/^distributionSha256Sum=.*\r?\n?/m, '')
    .trimEnd() + '\ndistributionSha256Sum=b266d5ff6b90eada6dc3b20cb090e3731302e553a27c5d3e4df1f0d76beaff06\n');
  const properties = readFileSync(gradlePropertiesPath, 'utf8')
    .replace(/^android\.(newDsl|builtInKotlin)=.*\r?\n?/gm, '');
  writeFileSync(gradlePropertiesPath, `${properties.trimEnd()}\nandroid.newDsl=false\nandroid.builtInKotlin=false\n`);
  gradle = gradle.replace(/getDefaultProguardFile\('proguard-android\.txt'\)/g,
    "getDefaultProguardFile('proguard-android-optimize.txt')");
}
const valuesDir = resolve(root, androidMain, 'res/values');
mkdirSync(valuesDir, { recursive: true });
writeFileSync(resolve(valuesDir, 'planaday_build_sdk.xml'),
  `<resources><integer name="planaday_compile_sdk">${compileSdk}</integer></resources>\n`);

const permissions = [
  'INTERNET',
  'ACCESS_NETWORK_STATE',
  'ACCESS_LOCAL_NETWORK',
  'POST_NOTIFICATIONS',
  'SCHEDULE_EXACT_ALARM',
  'USE_FULL_SCREEN_INTENT',
  'RECEIVE_BOOT_COMPLETED',
  'VIBRATE',
  'WAKE_LOCK',
  'CAMERA',
  'ACCESS_COARSE_LOCATION',
  'ACCESS_FINE_LOCATION',
  'FOREGROUND_SERVICE',
  'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'MODIFY_AUDIO_SETTINGS',
  // Prompt 1.10C: the direct APK installs its own verified updates through PackageInstaller (Android confirms each one).
  ...(distribution === 'direct' ? ['REQUEST_INSTALL_PACKAGES'] : []),
].map(name => `android.permission.${name}`)
  .filter(name => !manifest.includes(`"${name}"`))
  .map(name => `    <uses-permission android:name="${name}" />`);
if (!manifest.includes('"android.hardware.camera"')) {
  permissions.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
}
if (permissions.length) {
  manifest = manifest.replace(/^([ \t]*)<application/m, `${permissions.join('\n')}\n$1<application`);
}
if (distribution === 'play') {
  // Store builds never carry the self-updater's install permission or result receiver.
  manifest = manifest
    .replace(/^[ \t]*<uses-permission android:name="android\.permission\.REQUEST_INSTALL_PACKAGES" \/>\n/m, '')
    .replace(/\n[ \t]*<receiver\s+android:name="\.PlanadayUpdateReceiver"[^>]*\/>/, '');
}
const distributionMeta = `<meta-data android:name="com.dayplana.planner.DISTRIBUTION" android:value="${distribution}" />`;
if (/<meta-data android:name="com\.dayplana\.planner\.DISTRIBUTION"[^>]*\/>/.test(manifest)) {
  manifest = manifest.replace(/<meta-data android:name="com\.dayplana\.planner\.DISTRIBUTION"[^>]*\/>/, distributionMeta);
} else {
  manifest = manifest.replace(/<\/application>/, `    ${distributionMeta}\n    </application>`);
}
if (!manifest.includes('android:networkSecurityConfig=')) {
  manifest = manifest.replace('<application', '<application android:networkSecurityConfig="@xml/network_security_config"');
}
// Prompt 1.6 (AUDIT-022): keep Android backup on, but never back up or transfer the Keystore-encrypted vault
// (its key cannot leave the device, so a restored copy could never be decrypted) or re-downloadable music.
if (!manifest.includes('android:fullBackupContent=')) {
  manifest = manifest.replace('<application', '<application android:fullBackupContent="@xml/planaday_backup_rules"');
}
if (!manifest.includes('android:dataExtractionRules=')) {
  manifest = manifest.replace('<application', '<application android:dataExtractionRules="@xml/planaday_data_extraction_rules"');
}
if (/android:allowBackup="false"/.test(manifest)) {
  throw new Error('Android backup must stay enabled; exclusions are applied by the Planaday backup rules.');
}
// Prompt 2.1 (NAV-02): Back reaches the app through OnBackPressedDispatcher, with predictive Back where supported.
if (!manifest.includes('android:enableOnBackInvokedCallback=')) {
  manifest = manifest.replace('<application', '<application android:enableOnBackInvokedCallback="true"');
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

// Register native Android Services (Media3 MediaSessionService + USAGE_ALARM Audio Service) and BroadcastReceivers
const serviceAndReceiverBlocks = [];
if (!manifest.includes('PlanadayMediaService')) {
  serviceAndReceiverBlocks.push(`
        <service
            android:name=".PlanadayMediaService"
            android:exported="true"
            android:foregroundServiceType="mediaPlayback">
            <intent-filter>
                <action android:name="androidx.media3.session.MediaSessionService" />
            </intent-filter>
        </service>`);
}
if (!manifest.includes('PlanadayAlarmAudioService')) {
  serviceAndReceiverBlocks.push(`
        <service
            android:name=".PlanadayAlarmAudioService"
            android:exported="false"
            android:foregroundServiceType="mediaPlayback" />`);
}
if (!manifest.includes('PlanadayAlarmReceiver')) {
  serviceAndReceiverBlocks.push(`
        <receiver
            android:name=".PlanadayAlarmReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="com.dayplana.planner.NATIVE_ALARM_FIRE" />
                <action android:name="com.dayplana.planner.NATIVE_ALARM_DISMISS" />
                <action android:name="com.dayplana.planner.NATIVE_ALARM_SNOOZE" />
                <action android:name="com.dayplana.planner.NATIVE_ALARM_SKIP_OCCURRENCE" />
                <action android:name="com.dayplana.planner.NATIVE_ALARM_ADVANCE_REMINDER" />
                <action android:name="com.dayplana.planner.NATIVE_ALARM_UPCOMING_REFRESH" />
                <action android:name="com.dayplana.planner.NATIVE_ALARM_UNPIN_NOTIFICATION" />
                <action android:name="com.dayplana.planner.NATIVE_ALARM_PIN_DISMISSED" />
            </intent-filter>
        </receiver>`);
}
if (!manifest.includes('PlanadayAlarmActivity')) {
  serviceAndReceiverBlocks.push(`
        <activity
            android:name=".PlanadayAlarmActivity"
            android:exported="false"
            android:launchMode="singleTop"
            android:excludeFromRecents="true"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:taskAffinity=""
            android:theme="@android:style/Theme.DeviceDefault.NoActionBar" />`);
}
if (!manifest.includes('PlanadayAlarmBootReceiver')) {
  serviceAndReceiverBlocks.push(`
        <receiver
            android:name=".PlanadayAlarmBootReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />
            </intent-filter>
        </receiver>`);
}
if (!manifest.includes('PlanadayChronometerReceiver')) {
  serviceAndReceiverBlocks.push(`
        <receiver
            android:name=".PlanadayChronometerReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="com.dayplana.planner.CHRONO_ACTION" />
            </intent-filter>
        </receiver>`);
}
if (distribution === 'direct' && !manifest.includes('PlanadayUpdateReceiver')) {
  // Prompt 1.10C: PackageInstaller results. Not exported; only Planaday's own PendingIntent reaches it.
  serviceAndReceiverBlocks.push(`
        <receiver
            android:name=".PlanadayUpdateReceiver"
            android:exported="false" />`);
}
if (serviceAndReceiverBlocks.length) {
  manifest = manifest.replace(/<\/application>/, `${serviceAndReceiverBlocks.join('\n')}\n    </application>`);
}

gradle = gradle.replace(codePattern, (_, prefix) => prefix + versionCode)
  .replace(namePattern, (_, prefix) => `${prefix}"${version}"`)
  .replace(/minifyEnabled\s+false/, 'minifyEnabled true');
if (!/shrinkResources\s+true/.test(gradle)) {
  gradle = gradle.replace(/minifyEnabled\s+true/, 'minifyEnabled true\n            shrinkResources true');
}

// Keep the directly used Media3 modules on a single version, including when reconfiguring a build.
const media3Version = '1.11.1';
const media3Modules = ['common', 'database', 'datasource', 'datasource-okhttp', 'exoplayer', 'extractor', 'session'];
const depsToInject = [];
if (gradle.includes('com.android.billingclient:billing')) {
  gradle = gradle.replace(/com\.android\.billingclient:billing:[^'"]+/, 'com.android.billingclient:billing:8.0.0');
} else {
  depsToInject.push("    implementation 'com.android.billingclient:billing:8.0.0'");
}
for (const module of media3Modules) {
  const dependency = `androidx.media3:media3-${module}`;
  const declaration = new RegExp(`${dependency}:[^'"]+`, 'g');
  if (declaration.test(gradle)) {
    gradle = gradle.replace(declaration, `${dependency}:${media3Version}`);
  } else {
    depsToInject.push(`    implementation '${dependency}:${media3Version}'`);
  }
}
if (depsToInject.length) {
  gradle = gradle.replace(/dependencies\s*\{/, `dependencies {\n${depsToInject.join('\n')}`);
}

// Copy native Java plugins & services into Android source tree
const javaPkgDir = resolve(root, androidMain, 'java/com/dayplana/planner');
mkdirSync(javaPkgDir, { recursive: true });
const nativeFiles = [
  'PlanadayChronometerPlugin.java',
  'PlanadayChronometerReceiver.java',
  'PlanadayBillingPlugin.java',
  'PlanadayAlarmAudioService.java',
  'PlanadayAlarmGain.java',
  'PlanadayAlertPlayer.java',
  'PlanadayAlarmActivity.java',
  'PlanadayAlarmReceiver.java',
  'PlanadayAlarmLedger.java',
  'PlanadayUpcomingAlarmNotifier.java',
  'PlanadayAlarmScheduler.java',
  'PlanadayAlarmBootReceiver.java',
  'PlanadayAlarmAudioPlugin.java',
  'PlanadayMediaService.java',
  'PlanadayAiffExtractor.java',
  'PlanadayAudioMetrics.java',
  'PlanadayStreamCache.java',
  'PlanadayPlaybackJournal.java',
  'PlanadaySecureVaultPlugin.java',
  'PlanadayMediaPlugin.java',
  'PlanadayOfflineMusicPlugin.java',
  'PlanadayUpdatePlugin.java',
  'PlanadayUpdateReceiver.java',
  'PlanadayNavigationPlugin.java',
];
for (const file of nativeFiles) {
  const src = resolve(root, 'android-native', file);
  if (existsSync(src)) {
    copyFileSync(src, resolve(javaPkgDir, file));
  }
}

// Generate large, high-legibility custom RemoteViews layouts for live Android Chronometer notifications
const layoutDir = resolve(root, androidMain, 'res/layout');
mkdirSync(layoutDir, { recursive: true });
writeFileSync(resolve(layoutDir, 'planaday_chrono_compact.xml'), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:orientation="horizontal"
    android:gravity="center_vertical"
    android:paddingStart="4dp"
    android:paddingEnd="4dp">

    <LinearLayout
        android:layout_width="0dp"
        android:layout_height="wrap_content"
        android:layout_weight="1"
        android:orientation="vertical">

        <TextView
            android:id="@+id/chrono_title"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:maxLines="1"
            android:ellipsize="end"
            android:textStyle="bold"
            android:textSize="14sp"
            style="@style/TextAppearance.Compat.Notification.Title" />

        <TextView
            android:id="@+id/chrono_subtitle"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:maxLines="1"
            android:ellipsize="end"
            android:textSize="12sp"
            style="@style/TextAppearance.Compat.Notification.Info" />
    </LinearLayout>

    <Chronometer
        android:id="@+id/chrono_meter"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_marginStart="8dp"
        android:fontFamily="monospace"
        android:textStyle="bold"
        android:textSize="24sp"
        style="@style/TextAppearance.Compat.Notification.Title" />

    <TextView
        android:id="@+id/chrono_static_time"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_marginStart="8dp"
        android:fontFamily="monospace"
        android:textStyle="bold"
        android:textSize="22sp"
        android:visibility="gone"
        style="@style/TextAppearance.Compat.Notification.Title" />
</LinearLayout>
`);

writeFileSync(resolve(layoutDir, 'planaday_chrono_expanded.xml'), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:orientation="vertical"
    android:paddingStart="4dp"
    android:paddingEnd="4dp"
    android:paddingBottom="4dp">

    <TextView
        android:id="@+id/chrono_title"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:maxLines="1"
        android:ellipsize="end"
        android:textStyle="bold"
        android:textSize="15sp"
        style="@style/TextAppearance.Compat.Notification.Title" />

    <Chronometer
        android:id="@+id/chrono_meter"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="2dp"
        android:fontFamily="monospace"
        android:textStyle="bold"
        android:textSize="38sp"
        style="@style/TextAppearance.Compat.Notification.Title" />

    <TextView
        android:id="@+id/chrono_static_time"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="2dp"
        android:fontFamily="monospace"
        android:textStyle="bold"
        android:textSize="34sp"
        android:visibility="gone"
        style="@style/TextAppearance.Compat.Notification.Title" />

    <TextView
        android:id="@+id/chrono_subtitle"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="2dp"
        android:maxLines="2"
        android:ellipsize="end"
        android:textSize="13sp"
        style="@style/TextAppearance.Compat.Notification.Info" />

    <TextView
        android:id="@+id/chrono_lap_badge"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="3dp"
        android:maxLines="1"
        android:ellipsize="end"
        android:textStyle="bold"
        android:textSize="12sp"
        android:visibility="gone"
        style="@style/TextAppearance.Compat.Notification.Info" />

    <ProgressBar
        android:id="@+id/chrono_progress"
        style="?android:attr/progressBarStyleHorizontal"
        android:layout_width="match_parent"
        android:layout_height="6dp"
        android:layout_marginTop="6dp"
        android:indeterminate="false"
        android:visibility="gone" />
</LinearLayout>
`);

// Register the native Planaday Capacitor plugins & Quick-Rate deep-link forwarding in MainActivity.java
const mainActivityPath = resolve(javaPkgDir, 'MainActivity.java');
if (existsSync(mainActivityPath)) {
  const updatedMainActivity = `package com.dayplana.planner;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PlanadayChronometerPlugin.class);
        registerPlugin(PlanadayBillingPlugin.class);
        registerPlugin(PlanadayAlarmAudioPlugin.class);
        registerPlugin(PlanadayMediaPlugin.class);
        registerPlugin(PlanadayOfflineMusicPlugin.class);
        registerPlugin(PlanadaySecureVaultPlugin.class);
        registerPlugin(PlanadayUpdatePlugin.class);
        registerPlugin(PlanadayNavigationPlugin.class);
        super.onCreate(savedInstanceState);
        dispatchPlanadayIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchPlanadayIntent(intent);
    }

    private void dispatchPlanadayIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra("planaday_action");
        if ("open_music_notification".equals(action)) {
            intent.removeExtra("planaday_action");
            PlanadayMediaPlugin.openMediaNotification();
        }
        if ("open_upcoming_alarms".equals(action)) {
            intent.removeExtra("planaday_action");
            PlanadayAlarmAudioPlugin.openUpcomingAlarms();
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() ->
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('planaday:open-upcoming-alarms'));",
                        null
                    )
                );
            }
        }
        // Prompt 2.4.1A1: View alarm in a pinned alarm notification, and the pinned group summary. The alarm ID only
        // travels through the plugin's pending route, never into script text.
        if ("open_alarm".equals(action)) {
            String alarmId = intent.getStringExtra("planaday_alarm_id");
            intent.removeExtra("planaday_action");
            intent.removeExtra("planaday_alarm_id");
            PlanadayAlarmAudioPlugin.openAlarmRoute(alarmId);
        }
        if ("open_pinned_alarms".equals(action)) {
            intent.removeExtra("planaday_action");
            PlanadayAlarmAudioPlugin.openAlarmRoute(null);
        }
        if ("quick_rate_music".equals(action)) {
            PlanadayMediaPlugin.emitCustomAction("journal");
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() ->
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('planaday:quick-rate-music'));",
                        null
                    )
                );
            }
        }
    }
}
`;
  writeFileSync(mainActivityPath, updatedMainActivity);
}

// Preserve Capacitor native plugins, Google Play Billing & Media3 classes under R8 shrinking
const proguardPath = resolve(root, 'android/app/proguard-rules.pro');
const existingProguard = existsSync(proguardPath) ? readFileSync(proguardPath, 'utf8') : '';
if (!existingProguard.includes('androidx.media3')) {
  writeFileSync(
    proguardPath,
    `${existingProguard.trimEnd()}\n
# Keep Planaday native Capacitor plugins, services, and receivers
-keep class com.dayplana.planner.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
# Keep Google Play Billing v8 & Jetpack Media3 ExoPlayer / MediaSession classes
-keep class com.android.billingclient.api.** { *; }
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**
`
  );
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
const vaultExclusion = '<exclude domain="sharedpref" path="planaday_device_secrets_v1.xml" />';
const musicExclusion = '<exclude domain="file" path="planaday_music/" />';
const artworkCacheExclusion = '<exclude domain="file" path="planaday_artwork/cache/" />';
writeFileSync(resolve(xmlDir, 'planaday_backup_rules.xml'), `<?xml version="1.0" encoding="utf-8"?>
<!-- Android 11 and older. Everything else (planner data, settings) stays in the system backup. -->
<full-backup-content>
    ${vaultExclusion}
    ${musicExclusion}
    ${artworkCacheExclusion}
</full-backup-content>
`);
writeFileSync(resolve(xmlDir, 'planaday_data_extraction_rules.xml'), `<?xml version="1.0" encoding="utf-8"?>
<!-- Android 12 and newer. -->
<data-extraction-rules>
    <cloud-backup>
        ${vaultExclusion}
        ${musicExclusion}
        ${artworkCacheExclusion}
    </cloud-backup>
    <device-transfer>
        ${vaultExclusion}
    </device-transfer>
</data-extraction-rules>
`);
writeFileSync(manifestPath, manifest);
writeFileSync(gradlePath, gradle);
console.log(`Configured Planaday Android ${version} (versionCode ${versionCode}) with Media3, Alarm Audio (USAGE_ALARM), Offline Music, Chronometer RemoteViews & Play Billing.`);
