package com.dayplana.planner;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Capacitor plugin exposing genuine Android AudioAttributes audio routing (USAGE_ALARM, USAGE_NOTIFICATION,
 * USAGE_MEDIA), ledger-backed alarm and timer scheduling, full-screen and exact-alarm settings shortcuts,
 * runtime permission management, custom sound caching, and read-only timing/permission diagnostics.
 */
@CapacitorPlugin(
        name = "PlanadayAlarmAudio",
        permissions = {
                @Permission(alias = "camera", strings = {Manifest.permission.CAMERA}),
                @Permission(alias = "location_coarse", strings = {Manifest.permission.ACCESS_COARSE_LOCATION}),
                @Permission(alias = "location_fine", strings = {Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}),
                @Permission(alias = "notifications", strings = {"android.permission.POST_NOTIFICATIONS"}),
                @Permission(alias = "local_network", strings = {"android.permission.ACCESS_LOCAL_NETWORK"})
        }
)
public class PlanadayAlarmAudioPlugin extends Plugin {
    static final String PERM_LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK";
    private static final String PREFS_PERM_ASKED = "planaday_perm_asked";
    private static volatile PlanadayAlarmAudioPlugin activeInstance = null;
    private static volatile String pendingRoute = null;
    private static final ConcurrentLinkedQueue<JSObject> pendingEvents = new ConcurrentLinkedQueue<>();
    private static final String[] ALARM_PARAMS = {"title", "plainTitle", "body", "usage", "soundId", "volume", "configuredVolume", "rampSec", "loop",
            "vibrate", "musicPolicy", "duckLevel", "autoResume", "snoozeMin", "maxRingMs", "autoSnoozeOnExpiry", "repeatSummary", "profile"};
    private static final Handler audioHandler = new Handler(Looper.getMainLooper());
    private static PlanadayAlertPlayer previewPlayer;
    private static boolean editorPreview;
    private static Runnable previewTimeout;

    public static boolean isBridgeAttached() {
        PlanadayAlarmAudioPlugin inst = activeInstance;
        return inst != null && inst.getBridge() != null;
    }

    private String runtimePermissionState(String manifestPerm, boolean notApplicable) {
        if (notApplicable) return "not_applicable";
        Context context = getContext();
        if (ContextCompat.checkSelfPermission(context, manifestPerm) == PackageManager.PERMISSION_GRANTED) {
            return "granted";
        }
        SharedPreferences askedPrefs = context.getSharedPreferences(PREFS_PERM_ASKED, Context.MODE_PRIVATE);
        boolean askedBefore = askedPrefs.getBoolean(manifestPerm, false);
        Activity activity = getActivity();
        boolean canAskAgain = activity == null || ActivityCompat.shouldShowRequestPermissionRationale(activity, manifestPerm);
        if (askedBefore && !canAskAgain) {
            return "permanently_denied";
        }
        return askedBefore ? "denied" : "prompt";
    }

    /**
     * What Android will actually deliver. The runtime permission can be granted while the App info switch is off,
     * so "granted" requires delivery to be on. "blocked" means off in Android settings, where asking again cannot help.
     */
    static String notificationState(boolean deliveryEnabled, String runtimeState) {
        if (deliveryEnabled) return "granted";
        if ("granted".equals(runtimeState) || "not_applicable".equals(runtimeState)) return "blocked";
        return runtimeState;
    }

    /**
     * Android 17 (API 37) Local Network Protection requires ACCESS_LOCAL_NETWORK at runtime when both
     * device API and targetSdkVersion are 37+. Older OS versions and targetSdk < 37 inherit LAN access from INTERNET.
     */
    static boolean isLocalNetworkPermissionRequired(int sdkInt, int targetSdk) {
        return sdkInt >= 37 && targetSdk >= 37;
    }

    static String localNetworkState(int sdkInt, int targetSdk, boolean granted, boolean askedBefore, boolean canAskAgain) {
        if (!isLocalNetworkPermissionRequired(sdkInt, targetSdk)) return "not_applicable";
        if (granted) return "granted";
        if (askedBefore && !canAskAgain) return "permanently_denied";
        return askedBefore ? "denied" : "prompt";
    }

    @PluginMethod
    public void getDeviceDiagnostics(PluginCall call) {
        Context context = getContext();
        PackageManager packages = context.getPackageManager();
        String packageName = context.getPackageName();
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);

        boolean hasFullScreenPermission = packages.checkPermission(Manifest.permission.USE_FULL_SCREEN_INTENT, packageName)
                == PackageManager.PERMISSION_GRANTED;
        boolean canUseFullScreen = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                ? hasFullScreenPermission : notifications != null && notifications.canUseFullScreenIntent();
        boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || (alarms != null && alarms.canScheduleExactAlarms());
        boolean notifEnabled = NotificationManagerCompat.from(context).areNotificationsEnabled();
        String notificationRuntime = Build.VERSION.SDK_INT >= 33
                ? runtimePermissionState("android.permission.POST_NOTIFICATIONS", false) : "not_applicable";
        boolean notificationsPaused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && notifications != null
                && notifications.areNotificationsPaused();

        boolean cameraGranted = context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        boolean coarseGranted = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean fineGranted = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        int targetSdk = context.getApplicationInfo().targetSdkVersion;
        boolean localNetworkRequired = isLocalNetworkPermissionRequired(Build.VERSION.SDK_INT, targetSdk);
        String localNetworkState = runtimePermissionState(PERM_LOCAL_NETWORK, !localNetworkRequired);
        boolean localNetworkGranted = !localNetworkRequired || "granted".equals(localNetworkState);

        JSObject permissionStates = new JSObject()
                .put("camera", runtimePermissionState(Manifest.permission.CAMERA, false))
                .put("approximateLocation", runtimePermissionState(Manifest.permission.ACCESS_COARSE_LOCATION, false))
                .put("preciseLocation", runtimePermissionState(Manifest.permission.ACCESS_FINE_LOCATION, false))
                .put("notifications", notificationState(notifEnabled, notificationRuntime))
                .put("localNetwork", localNetworkState)
                .put("exactAlarms", Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                        ? "not_applicable"
                        : (canExact ? "granted" : "denied"))
                .put("fullScreenAlarms", Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                        ? (hasFullScreenPermission ? "granted" : "restricted")
                        : (canUseFullScreen ? "granted" : "denied"));

        boolean alarmChannelBlocked = false;
        boolean reminderChannelBlocked = false;
        int alarmChannelImportance = -1;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notifications != null) {
            PlanadayAlarmAudioService.ensureChannels(context);
            NotificationChannel ch = notifications.getNotificationChannel(PlanadayAlarmAudioService.ALARM_CHANNEL_ID);
            if (ch != null) {
                alarmChannelImportance = ch.getImportance();
                alarmChannelBlocked = alarmChannelImportance == NotificationManager.IMPORTANCE_NONE;
            }
            NotificationChannel reminders = notifications.getNotificationChannel(PlanadayAlarmAudioService.REMINDER_CHANNEL_ID);
            reminderChannelBlocked = reminders != null && reminders.getImportance() == NotificationManager.IMPORTANCE_NONE;
        }

        long osNextAlarmClockMs = 0L;
        boolean osNextAlarmIsPlanaday = false;
        if (alarms != null) {
            AlarmManager.AlarmClockInfo nextClock = alarms.getNextAlarmClock();
            if (nextClock != null) {
                osNextAlarmClockMs = nextClock.getTriggerTime();
                PendingIntent showIntent = nextClock.getShowIntent();
                osNextAlarmIsPlanaday = showIntent != null && packageName.equals(showIntent.getCreatorPackage());
            }
        }

        android.content.pm.PackageInfo webView = Build.VERSION.SDK_INT >= 26
                ? android.webkit.WebView.getCurrentWebViewPackage() : null;
        JSObject out = new JSObject()
                .put("packageName", packageName)
                .put("androidApi", Build.VERSION.SDK_INT)
                .put("androidRelease", Build.VERSION.RELEASE)
                .put("targetSdk", context.getApplicationInfo().targetSdkVersion)
                .put("compileSdk", context.getResources().getInteger(R.integer.planaday_compile_sdk))
                .put("webViewVersion", webView == null ? null : webView.versionName)
                .put("media3Version", androidx.media3.common.MediaLibraryInfo.VERSION)
                .put("nativePlaybackServiceActive", PlanadayMediaService.getInstance() != null)
                .put("camera", cameraGranted)
                .put("approximateLocation", coarseGranted)
                .put("preciseLocation", fineGranted)
                .put("notifications", notifEnabled)
                .put("localNetwork", localNetworkGranted)
                .put("localNetworkPermissionRequired", localNetworkRequired)
                .put("exactAlarms", canExact)
                .put("fullScreenAlarms", canUseFullScreen)
                .put("permissionStates", permissionStates)
                .put("alarmChannelBlocked", alarmChannelBlocked)
                .put("reminderChannelBlocked", reminderChannelBlocked)
                .put("notificationRuntimePermission", notificationRuntime)
                .put("notificationsPaused", notificationsPaused)
                .put("alarmChannelImportance", alarmChannelImportance)
                .put("powerSaveMode", power != null && power.isPowerSaveMode())
                .put("deviceIdleMode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && power != null && power.isDeviceIdleMode())
                .put("ignoringBatteryOptimizations", Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && power != null && power.isIgnoringBatteryOptimizations(packageName))
                .put("osNextAlarmClockMs", osNextAlarmClockMs)
                .put("osNextAlarmIsPlanaday", osNextAlarmIsPlanaday)
                .put("timeZoneId", TimeZone.getDefault().getID());

        if (audio != null) {
            out.put("alarmVolume", audio.getStreamVolume(AudioManager.STREAM_ALARM))
                    .put("alarmMaxVolume", audio.getStreamMaxVolume(AudioManager.STREAM_ALARM))
                    .put("ringerMode", audio.getRingerMode());
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && notifications != null) {
            out.put("dndFilter", notifications.getCurrentInterruptionFilter());
        }

        try {
            PackageInfo info = packages.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES);
            out.put("versionName", info.versionName).put("versionCode", info.getLongVersionCode());
            JSArray fingerprints = new JSArray();
            if (info.signingInfo != null) {
                for (android.content.pm.Signature signer : info.signingInfo.getApkContentsSigners()) {
                    byte[] digest = MessageDigest.getInstance("SHA-256").digest(signer.toByteArray());
                    StringBuilder hex = new StringBuilder(64);
                    for (byte item : digest) {
                        hex.append(Character.forDigit((item & 0xff) >>> 4, 16));
                        hex.append(Character.forDigit(item & 0x0f, 16));
                    }
                    fingerprints.put(hex.toString());
                }
            }
            out.put("signingCertificates", fingerprints);
        } catch (Exception ignored) {
            // Permission state remains useful when package metadata is unavailable.
        }
        call.resolve(out);
    }

    @PluginMethod
    public void requestRuntimePermission(PluginCall call) {
        String which = call.getString("permission", "");
        if (which == null || which.isEmpty()) {
            call.reject("Missing permission key.");
            return;
        }
        String alias;
        String manifestPerm;
        switch (which) {
            case "camera":
                alias = "camera";
                manifestPerm = Manifest.permission.CAMERA;
                break;
            case "location_coarse":
                alias = "location_coarse";
                manifestPerm = Manifest.permission.ACCESS_COARSE_LOCATION;
                break;
            case "location_fine":
                alias = "location_fine";
                manifestPerm = Manifest.permission.ACCESS_FINE_LOCATION;
                break;
            case "notifications":
                if (Build.VERSION.SDK_INT < 33) {
                    boolean enabled = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
                    call.resolve(new JSObject().put("status", enabled ? "granted" : "denied"));
                    return;
                }
                alias = "notifications";
                manifestPerm = "android.permission.POST_NOTIFICATIONS";
                break;
            case "local_network":
                if (!isLocalNetworkPermissionRequired(Build.VERSION.SDK_INT, getContext().getApplicationInfo().targetSdkVersion)) {
                    call.resolve(new JSObject().put("status", "not_applicable"));
                    return;
                }
                alias = "local_network";
                manifestPerm = PERM_LOCAL_NETWORK;
                break;
            default:
                call.reject("Unsupported runtime permission: " + which);
                return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), manifestPerm) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(new JSObject().put("status", "granted"));
            return;
        }
        getContext().getSharedPreferences(PREFS_PERM_ASKED, Context.MODE_PRIVATE)
                .edit().putBoolean(manifestPerm, true).apply();
        requestPermissionForAlias(alias, call, "handleRuntimePermissionResult");
    }

    @PermissionCallback
    private void handleRuntimePermissionResult(PluginCall call) {
        String which = call.getString("permission", "");
        String manifestPerm;
        switch (which == null ? "" : which) {
            case "camera":
                manifestPerm = Manifest.permission.CAMERA;
                break;
            case "location_coarse":
                manifestPerm = Manifest.permission.ACCESS_COARSE_LOCATION;
                break;
            case "location_fine":
                manifestPerm = Manifest.permission.ACCESS_FINE_LOCATION;
                break;
            case "notifications":
                manifestPerm = "android.permission.POST_NOTIFICATIONS";
                break;
            case "local_network":
                if (!isLocalNetworkPermissionRequired(Build.VERSION.SDK_INT, getContext().getApplicationInfo().targetSdkVersion)) {
                    call.resolve(new JSObject().put("status", "not_applicable"));
                    return;
                }
                manifestPerm = PERM_LOCAL_NETWORK;
                break;
            default:
                call.resolve(new JSObject().put("status", "denied"));
                return;
        }
        boolean granted = ContextCompat.checkSelfPermission(getContext(), manifestPerm) == PackageManager.PERMISSION_GRANTED;
        if (granted) {
            call.resolve(new JSObject().put("status", "granted"));
            return;
        }
        String state = runtimePermissionState(manifestPerm, false);
        call.resolve(new JSObject().put("status", state));
    }

    @PluginMethod
    public void openAppPermissionSettings(PluginCall call) {
        openSettingsIntent(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null)),
                "Android application settings are unavailable.");
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.fromParts("package", context.getPackageName(), null));
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                call.resolve(new JSObject().put("ok", true));
                return;
            } catch (RuntimeException ignored) {
                // Fall back to app details if OEM omits the special-access screen.
            }
        }
        openAppPermissionSettings(call);
    }

    @PluginMethod
    public void openFullScreenIntentSettings(PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    Uri.fromParts("package", context.getPackageName(), null));
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                call.resolve(new JSObject().put("ok", true));
                return;
            } catch (RuntimeException ignored) {
                // Fall back to notification settings below.
            }
        }
        openNotificationSettings(call);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                call.resolve(new JSObject().put("ok", true));
                return;
            } catch (RuntimeException ignored) {
                // Fall back to app details below.
            }
        }
        openAppPermissionSettings(call);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                call.resolve(new JSObject().put("ok", true));
                return;
            } catch (RuntimeException ignored) {
                // Fall back to app details below.
            }
        }
        openAppPermissionSettings(call);
    }

    private void openSettingsIntent(PluginCall call, Intent intent, String errMsg) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve(new JSObject().put("ok", true));
        } catch (RuntimeException error) {
            call.reject(errMsg);
        }
    }

    @PluginMethod
    public void cacheCustomAlarmSound(PluginCall call) {
        String soundId = call.getString("soundId", "");
        String base64 = call.getString("base64", "");
        String ext = call.getString("ext", "mp3");
        if (soundId == null || !soundId.startsWith("blob:") || base64 == null || base64.isEmpty()) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        String safeHash = soundId.substring(5).replaceAll("[^a-zA-Z0-9_-]", "");
        String safeExt = (ext != null && ext.matches("[a-zA-Z0-9]{1,5}")) ? ext.toLowerCase() : "mp3";
        if (safeHash.isEmpty()) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        try {
            File dir = new File(getContext().getNoBackupFilesDir(), "alarm_sounds");
            if (!dir.exists() && !dir.mkdirs()) {
                call.reject("Could not create alarm sound directory.");
                return;
            }
            byte[] decoded = Base64.decode(base64, Base64.DEFAULT);
            if (decoded.length == 0 || decoded.length > 8 * 1024 * 1024) {
                call.resolve(new JSObject().put("ok", false));
                return;
            }
            File out = new File(dir, safeHash + "." + safeExt);
            File tmp = new File(dir, safeHash + "." + safeExt + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(decoded);
                fos.flush();
                fos.getFD().sync();
            }
            if (!tmp.renameTo(out) && (!out.delete() || !tmp.renameTo(out))) {
                call.reject("Could not save custom alarm sound.");
                return;
            }
            call.resolve(new JSObject().put("ok", true).put("bytes", decoded.length));
        } catch (Exception error) {
            call.reject("Custom sound cache failed: " + error.getClass().getSimpleName());
        }
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        PlanadayAlarmAudioService.ensureChannels(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) audioHandler.post(PlanadayAlarmAudioPlugin::stopNativePreview);
        if (activeInstance == this) activeInstance = null;
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnPause() {
        if (editorPreview) stopNativePreview();
        super.handleOnPause();
    }

    public static void dispatchAlarmEvent(String alertId, String action) {
        dispatchAlarmEvent(alertId, action, false);
    }

    public static void dispatchAlarmEvent(String alertId, String action, boolean handled) {
        dispatchAlarmEvent(alertId, action, handled, 0L);
    }

    public static void dispatchAlarmEvent(String alertId, String action, boolean handled, long atMs) {
        JSObject ev = new JSObject();
        ev.put("handled", handled);
        ev.put("alertId", alertId);
        ev.put("action", action);
        ev.put("timestampMs", System.currentTimeMillis());
        if (atMs > 0) ev.put("occurrenceAtMs", atMs);
        PlanadayAlarmAudioPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("alarmAudioEvent", ev, true);
        } else {
            pendingEvents.add(ev);
        }
    }

    public static void dispatchAlarmSkipEvent(String alertId, String localKey, long occurrenceAtMs, long skippedAtMs, String revision, boolean alreadySkipped) {
        JSObject ev = new JSObject();
        ev.put("alertId", alertId);
        ev.put("action", "skip_occurrence");
        ev.put("localKey", localKey);
        ev.put("occurrenceAtMs", occurrenceAtMs);
        ev.put("skippedAtMs", skippedAtMs);
        ev.put("revision", revision);
        ev.put("alreadySkipped", alreadySkipped);
        ev.put("handled", true);
        ev.put("timestampMs", skippedAtMs);
        PlanadayAlarmAudioPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("alarmAudioEvent", ev, true);
        } else {
            pendingEvents.add(ev);
        }
    }

    /** Prompt 2.4.1A1: Unpin tapped in a pinned alarm notification. The open planner records it at once. */
    public static void dispatchUnpinEvent(String alertId, long atMs) {
        JSObject ev = new JSObject();
        ev.put("alertId", alertId);
        ev.put("action", "unpin_notification");
        ev.put("handled", true);
        ev.put("timestampMs", atMs);
        PlanadayAlarmAudioPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("alarmAudioEvent", ev, true);
        } else {
            pendingEvents.add(ev);
        }
    }

    /**
     * Prompt 2.4.1A1: View alarm (an alarm ID) or the pinned summary (null). Only a well-formed ID is accepted, and it
     * reaches the planner as data through the pending route, never as script text.
     */
    public static void openAlarmRoute(String alarmId) {
        String route;
        if (alarmId == null) route = "alarms:pinned";
        else if (alarmId.isEmpty() || alarmId.length() > 200 || !alarmId.matches("[A-Za-z0-9_:.-]+")) return;
        else route = "alarms:open:" + alarmId;
        pendingRoute = route;
        JSObject ev = new JSObject();
        ev.put("alertId", alarmId == null ? "" : alarmId);
        ev.put("action", "open_route");
        ev.put("route", route);
        ev.put("timestampMs", System.currentTimeMillis());
        PlanadayAlarmAudioPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("alarmAudioEvent", ev, true);
        }
    }

    public static void openUpcomingAlarms() {
        pendingRoute = "alarms:upcoming";
        JSObject ev = new JSObject();
        ev.put("alertId", "");
        ev.put("action", "open_upcoming");
        ev.put("route", "alarms:upcoming");
        ev.put("timestampMs", System.currentTimeMillis());
        PlanadayAlarmAudioPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("alarmAudioEvent", ev, true);
        }
    }

    @PluginMethod
    public void startAlarm(PluginCall call) {
        Context ctx = getContext();
        Intent svc = new Intent(ctx, PlanadayAlarmAudioService.class);
        svc.setAction(PlanadayAlarmAudioService.ACTION_START);
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, call.getString("alertId", "alarm_" + System.currentTimeMillis()));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_TITLE, call.getString("title", "Planaday Alarm"));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_BODY, call.getString("body", "Tap Dismiss or Snooze"));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_USAGE, call.getString("usage", "alarm"));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_SOUND_ID, call.getString("soundId", "sunrise_harp"));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_CUSTOM_B64, call.getString("customBase64", ""));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_CUSTOM_EXT, call.getString("customExt", "mp3"));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_VOLUME, call.getFloat("volume", 0.9f));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_CONFIGURED_VOLUME,
                call.getFloat("configuredVolume", call.getFloat("volume", 0.85f)));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_RAMP_SEC, call.getInt("rampSec", 15));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_LOOP, Boolean.TRUE.equals(call.getBoolean("loop", true)));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_VIBRATE, Boolean.TRUE.equals(call.getBoolean("vibrate", true)));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_MUSIC_POLICY, call.getString("musicPolicy", "duck"));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_DUCK_LEVEL, call.getFloat("duckLevel", 0.25f));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_AUTO_RESUME, Boolean.TRUE.equals(call.getBoolean("autoResume", true)));
        JSObject delivery = call.getObject("delivery");
        if (delivery != null) {
            String key = delivery.optString("key", "");
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_LOCAL_KEY, key);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_PLANNER_REVISION, delivery.optString("revision", ""));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, delivery.optLong("atMs", 0L));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_KIND, key.startsWith("snooze:") ? PlanadayAlarmLedger.KIND_SNOOZE : PlanadayAlarmLedger.KIND_MAIN);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_MAX_RING_MS, delivery.optLong("maxRingMs", 0L));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_AUTO_SNOOZE_ON_EXPIRY, delivery.optBoolean("autoSnooze", false));
        }
        try {
            ContextCompat.startForegroundService(ctx, svc);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not start native alarm audio service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopAlarm(PluginCall call) {
        Context ctx = getContext();
        Intent svc = new Intent(ctx, PlanadayAlarmAudioService.class);
        svc.setAction(PlanadayAlarmAudioService.ACTION_STOP);
        String alertId = call.getString("alertId");
        if (alertId != null && !alertId.isEmpty()) svc.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
        Long occurrenceAtMs = longArg(call, "occurrenceAtMs");
        if (occurrenceAtMs != null) svc.putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, occurrenceAtMs.longValue());
        try {
            ctx.startService(svc);
        } catch (Exception ignored) {}
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void openAlarmVolumeSettings(PluginCall call) {
        openSettingsIntent(call, new Intent(Settings.ACTION_SOUND_SETTINGS), "Android Sound settings are unavailable");
    }

    @PluginMethod
    public void playAlarmPreview(PluginCall call) {
        audioHandler.post(() -> playAudio(call, true));
    }

    @PluginMethod
    public void stopAlarmPreview(PluginCall call) {
        audioHandler.post(() -> {
            if (editorPreview) stopNativePreview();
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void playOnce(PluginCall call) {
        audioHandler.post(() -> playAudio(call, false));
    }

    private void playAudio(PluginCall call, boolean preview) {
        if (PlanadayAlarmAudioService.getActiveAlertId() != null || (!preview && editorPreview)) {
            call.resolve(new JSObject().put("ok", false).put("suppressed", true));
            return;
        }
        stopNativePreview();
        editorPreview = preview;
        String usage = preview ? "alarm" : call.getString("usage", "alarm");
        String soundId = call.getString("soundId", "sunrise_harp");
        float gain = PlanadayAlarmGain.normalize(call.getFloat("volume", 0.85f), 0.85f);
        int ramp = preview ? Math.max(0, Math.min(PlanadayAlarmGain.MAX_RAMP_SECONDS, call.getInt("rampSec", 0))) : 0;
        previewPlayer = new PlanadayAlertPlayer(getContext(), preview ? "preview" : "one_shot", usage, soundId,
                gain, gain, ramp, preview, PlanadayAlarmAudioPlugin::stopNativePreview);
        String source = previewPlayer.start(call.getString("customBase64", ""), call.getString("customExt", "mp3"));
        boolean audibleSource = !"unavailable".equals(source) && !"silent".equals(source);
        if (preview && audibleSource) {
            previewTimeout = PlanadayAlarmAudioPlugin::stopNativePreview;
            audioHandler.postDelayed(previewTimeout, ramp <= 0 ? 15_000L : ramp * 1000L + 5000L);
        } else if (!audibleSource) {
            stopNativePreview();
        }
        call.resolve(new JSObject().put("ok", !"unavailable".equals(source)).put("usage", usage)
                .put("silent", "silent".equals(source)));
    }

    /** Replace the complete set of alarms that may ring on this device. */
    @PluginMethod
    public void reconcileAlarms(PluginCall call) {
        try {
            List<PlanadayAlarmLedger.Request> requests = new ArrayList<>();
            JSONArray alarms = call.getArray("alarms", new JSArray());
            for (int i = 0; i < alarms.length(); i++) {
                JSONObject item = alarms.getJSONObject(i);
                String alarmId = item.getString("alarmId");
                if (alarmId.isEmpty()) continue;
                List<PlanadayAlarmLedger.Occurrence> occurrences = new ArrayList<>();
                JSONArray times = item.getJSONArray("occurrences");
                for (int j = 0; j < times.length(); j++) {
                    JSONObject time = times.getJSONObject(j);
                    occurrences.add(new PlanadayAlarmLedger.Occurrence(time.getLong("atMs"), time.optString("local")));
                }
                Map<String, String> params = new LinkedHashMap<>();
                for (String key : ALARM_PARAMS) if (item.has(key) && !item.isNull(key)) params.put(key, item.getString(key));
                Map<String, Long> skippedLocals = new LinkedHashMap<>();
                JSONArray skippedArr = item.optJSONArray("skippedOccurrences");
                if (skippedArr != null) {
                    for (int j = 0; j < skippedArr.length(); j++) {
                        JSONObject sk = skippedArr.optJSONObject(j);
                        if (sk != null && sk.has("key")) {
                            String k = sk.optString("key", "");
                            if (!k.isEmpty()) skippedLocals.put(k, sk.optLong("skippedAtMs", 0L));
                        }
                    }
                }
                Map<String, Long> unskippedLocals = new LinkedHashMap<>();
                JSONArray unskippedArr = item.optJSONArray("unskippedOccurrences");
                if (unskippedArr != null) {
                    for (int j = 0; j < unskippedArr.length(); j++) {
                        JSONObject un = unskippedArr.optJSONObject(j);
                        if (un != null && un.has("key")) {
                            String k = un.optString("key", "");
                            if (!k.isEmpty()) unskippedLocals.put(k, un.optLong("restoredAtMs", 0L));
                        }
                    }
                }
                requests.add(new PlanadayAlarmLedger.Request(alarmId, item.getString("revision"),
                        item.optBoolean("retainOnly"), occurrences, params, skippedLocals, unskippedLocals));
            }
            List<String> known = new ArrayList<>();
            JSONArray knownIds = call.getArray("knownIds", new JSArray());
            for (int i = 0; i < knownIds.length(); i++) known.add(knownIds.getString(i));
            // The countdown timers the planner is still running. An older planner sends none: timers are left alone.
            Set<String> runningTimers = null;
            JSONArray timerIds = call.getArray("timerIds", null);
            if (timerIds != null) {
                runningTimers = new HashSet<>();
                for (int i = 0; i < timerIds.length(); i++) runningTimers.add(timerIds.getString(i));
            }
            PlanadayAlarmLedger.UpcomingConfig upcomingConfig = null;
            JSObject cfgObj = call.getObject("upcomingConfig", null);
            if (cfgObj != null) {
                upcomingConfig = new PlanadayAlarmLedger.UpcomingConfig();
                upcomingConfig.enabled = cfgObj.optBoolean("enabled", false);
                upcomingConfig.windowHours = Math.max(1, Math.min(48, cfgObj.optInt("windowHours", 12)));
                upcomingConfig.showActions = cfgObj.optBoolean("showActions", true);
                upcomingConfig.groupMode = "summary_only".equals(cfgObj.optString("groupMode", "grouped")) ? "summary_only" : "grouped";
                upcomingConfig.privacyPrivate = cfgObj.optBoolean("privacyPrivate", false);
                upcomingConfig.advanceEnabled = cfgObj.optBoolean("advanceEnabled", false);
                upcomingConfig.advanceMin = Math.max(1, Math.min(120, cfgObj.optInt("advanceMin", 15)));
                upcomingConfig.notificationsEnabled = cfgObj.optBoolean("notificationsEnabled", true);
                upcomingConfig.notifyAlarms = cfgObj.optBoolean("notifyAlarms", true);
                upcomingConfig.use24Hour = cfgObj.optBoolean("use24Hour", false);
            }

            // Prompt 2.4.1A1: the alarms pinned to notifications on this device. Absent from an older planner: unchanged.
            List<PlanadayAlarmLedger.Pin> pins = null;
            JSONArray pinnedArr = call.getArray("pinnedAlarms", null);
            if (pinnedArr != null) {
                pins = new ArrayList<>();
                for (int i = 0; i < pinnedArr.length(); i++) {
                    JSONObject pin = pinnedArr.optJSONObject(i);
                    if (pin == null) continue;
                    String pinId = pin.optString("alarmId", "");
                    if (!pinId.isEmpty()) pins.add(new PlanadayAlarmLedger.Pin(pinId, pin.optLong("sinceMs", 0L)));
                }
            }

            PlanadayAlarmLedger.Plan plan = PlanadayAlarmScheduler.apply(getContext(), call.getString("scope", ""),
                    sequence(call), requests, known, runningTimers, upcomingConfig, pins);
            long now = System.currentTimeMillis();
            JSArray results = new JSArray();
            JSArray fired = new JSArray();
            JSArray missed = new JSArray();
            JSArray pendingSkipsArr = new JSArray();
            JSArray pendingUnpinsArr = new JSArray();
            JSArray pinnedShownArr = new JSArray();
            boolean pinsAllowed;
            JSArray snoozesArr = new JSArray();
            JSArray cancelled = new JSArray();
            for (String alarmId : plan.stop) cancelled.put(alarmId);
            synchronized (PlanadayAlarmScheduler.class) {
                PlanadayAlarmLedger ledger = PlanadayAlarmScheduler.ledger(getContext());
                String scope = call.getString("scope", "");
                for (PlanadayAlarmLedger.Event event : ledger.events()) {
                    if (!PlanadayAlarmLedger.isMissedEvent(event.kind)) continue;
                    String[] fields = event.detail.split(";", 3);
                    if (fields.length != 3 || !scope.equals(fields[2])) continue;
                    missed.put(new JSObject().put("alarmId", event.alarmId).put("key", fields[0])
                            .put("atMs", event.atMs).put("revision", fields[1])
                            .put("reason", PlanadayAlarmLedger.MISSED_DURATION.equals(event.kind) ? "duration_expired"
                                    : PlanadayAlarmLedger.MISSED_INTERRUPTED.equals(event.kind) ? "interrupted" : "overdue"));
                }
                for (PlanadayAlarmLedger.Request request : requests) {
                    PlanadayAlarmLedger.Entry entry = ledger.entry(request.alarmId);
                    JSObject result = new JSObject().put("alarmId", request.alarmId);
                    if (plan.stale.contains(request.alarmId)) result.put("armed", false).put("error", "stale");
                    else if (entry == null || !entry.active) result.put("armed", false);
                    else result.put("armed", ledger.nextAtMs(entry, now) > 0 && entry.lastError.isEmpty())
                            .put("atMs", ledger.nextAtMs(entry, now))
                            .put("exact", entry.exact)
                            .put("scheduleApi", entry.scheduleApi)
                            .put("error", entry.lastError);
                    results.put(result);
                }
                for (PlanadayAlarmLedger.Entry entry : ledger.entries()) {
                    if (!entry.active || PlanadayAlarmLedger.TYPE_TIMER.equals(entry.entryType)) continue;
                    for (Long atMs : entry.fired) fired.put(new JSObject().put("alarmId", entry.alarmId)
                            .put("revision", entry.revision).put("atMs", atMs.longValue()));
                    if (entry.snoozeAtMs > now && !entry.skippedLocals.containsKey("snooze:" + entry.snoozeAtMs)) {
                        snoozesArr.put(new JSObject().put("alarmId", entry.alarmId).put("atMs", entry.snoozeAtMs));
                    }
                }
                for (Map.Entry<String, Long> unpin : ledger.pendingUnpins().entrySet()) {
                    pendingUnpinsArr.put(new JSObject().put("alarmId", unpin.getKey()).put("atMs", unpin.getValue().longValue()));
                }
                pinsAllowed = PlanadayUpcomingAlarmNotifier.pinnedNotificationsAllowed(getContext(), ledger.upcomingConfig);
                if (pinsAllowed) {
                    int shown = 0;
                    for (PlanadayAlarmLedger.UpcomingItem item : ledger.computePinned(now)) {
                        if (shown++ >= PlanadayUpcomingAlarmNotifier.MAX_PINNED_NOTIFICATIONS) break;
                        pinnedShownArr.put(item.alarmId);
                    }
                }
                for (PlanadayAlarmLedger.PendingSkip ps : ledger.pendingSkips()) {
                    pendingSkipsArr.put(new JSObject()
                            .put("alarmId", ps.alarmId)
                            .put("localKey", ps.localKey)
                            .put("atMs", ps.atMs)
                            .put("skippedAtMs", ps.skippedAtMs)
                            .put("revision", ps.revision)
                            .put("kind", ps.kind));
                }
            }
            call.resolve(new JSObject().put("ok", true).put("results", results)
                    .put("cancelled", cancelled).put("fired", fired).put("missed", missed)
                    .put("pendingSkips", pendingSkipsArr).put("snoozes", snoozesArr)
                    .put("pendingUnpins", pendingUnpinsArr)
                    .put("pinnedNotifications", new JSObject().put("allowed", pinsAllowed).put("shown", pinnedShownArr)));
        } catch (Exception error) {
            call.reject("Alarm schedule could not be saved: " + error.getClass().getSimpleName());
        }
    }

    private static Long longArg(PluginCall call, String key) {
        Object val = call.getData().opt(key);
        if (val instanceof Number) return ((Number) val).longValue();
        return null;
    }

    /** Schedule a countdown timer using ELAPSED_REALTIME_WAKEUP through the same durable ledger. */
    @PluginMethod
    public void scheduleNativeTimer(PluginCall call) {
        String timerId = call.getString("timerId", "");
        Long remainingMs = longArg(call, "remainingMs");
        Long targetWallMs = longArg(call, "targetWallMs");
        if (timerId == null || timerId.isEmpty() || remainingMs == null || remainingMs <= 0L) {
            call.reject("Invalid timer schedule.");
            return;
        }
        long target = targetWallMs != null ? targetWallMs : (System.currentTimeMillis() + remainingMs);
        Map<String, String> params = new LinkedHashMap<>();
        for (String key : ALARM_PARAMS) {
            String value = call.getString(key);
            if (value != null) params.put(key, value);
        }
        if (!params.containsKey("usage")) params.put("usage", "alarm");
        if (!params.containsKey("loop")) params.put("loop", "true");
        if (!params.containsKey("rampSec")) params.put("rampSec", "0");
        try {
            PlanadayAlarmLedger.Entry entry = PlanadayAlarmScheduler.scheduleTimer(
                    getContext(), timerId, sequence(call), remainingMs, target, params);
            call.resolve(new JSObject()
                    .put("ok", entry != null && entry.lastError.isEmpty())
                    .put("exact", entry != null && entry.exact)
                    .put("scheduleApi", entry != null ? entry.scheduleApi : "failed")
                    .put("error", entry != null ? entry.lastError : "unknown"));
        } catch (Exception error) {
            call.reject("Timer schedule could not be saved: " + error.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void cancelNativeTimer(PluginCall call) {
        String timerId = call.getString("timerId", "");
        if (timerId == null || timerId.isEmpty()) {
            call.resolve(new JSObject().put("ok", true));
            return;
        }
        try {
            PlanadayAlarmScheduler.cancelTimer(getContext(), timerId, sequence(call), call.getString("reason", "cancelled"));
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("Timer cancellation could not be saved: " + error.getClass().getSimpleName());
        }
    }

    /** Stop one alarm now, including its snooze and any sound in progress. */
    @PluginMethod
    public void invalidateAlarm(PluginCall call) {
        String alarmId = call.getString("alarmId", "");
        if (alarmId == null || alarmId.isEmpty()) {
            call.reject("Missing alarm.");
            return;
        }
        try {
            PlanadayAlarmScheduler.invalidate(getContext(), alarmId, sequence(call), call.getString("reason", "cancelled"));
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("Alarm cancellation could not be saved: " + error.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void snoozeAlarm(PluginCall call) {
        try {
            Long atMs = longArg(call, "atMs");
            boolean ok = atMs != null && PlanadayAlarmScheduler.snooze(getContext(), call.getString("alarmId", ""), atMs);
            call.resolve(new JSObject().put("ok", ok));
        } catch (Exception error) {
            call.reject("Snooze could not be saved: " + error.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void skipAlarmOccurrence(PluginCall call) {
        try {
            String alarmId = call.getString("alarmId", "");
            String localKey = call.getString("localKey", "");
            String revision = call.getString("revision", "");
            Long atMs = longArg(call, "atMs");
            PlanadayAlarmLedger.SkipOutcome outcome = PlanadayAlarmScheduler.skipOccurrence(
                    getContext(), alarmId, localKey, atMs == null ? 0L : atMs, revision);
            call.resolve(new JSObject()
                    .put("ok", outcome.ok)
                    .put("alreadySkipped", outcome.alreadySkipped)
                    .put("reason", outcome.reason));
        } catch (Exception error) {
            call.reject("Skip could not be saved: " + error.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void undoSkipAlarmOccurrence(PluginCall call) {
        try {
            String alarmId = call.getString("alarmId", "");
            String localKey = call.getString("localKey", "");
            Long atMs = longArg(call, "atMs");
            PlanadayAlarmLedger.SkipOutcome outcome = PlanadayAlarmScheduler.undoSkipOccurrence(
                    getContext(), alarmId, localKey, atMs == null ? 0L : atMs);
            call.resolve(new JSObject().put("ok", outcome.ok).put("reason", outcome.reason));
        } catch (Exception error) {
            call.reject("Undo skip could not be saved: " + error.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void refreshUpcomingAlarms(PluginCall call) {
        PlanadayAlarmScheduler.refreshUpcoming(getContext());
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void drainPendingRoute(PluginCall call) {
        String route = pendingRoute;
        pendingRoute = null;
        JSObject out = new JSObject();
        if (route != null) out.put("route", route);
        call.resolve(out);
    }

    @PluginMethod
    public void claimOccurrence(PluginCall call) {
        try {
            Long atMs = longArg(call, "atMs");
            call.resolve(new JSObject().put("claimed", atMs == null
                    || PlanadayAlarmScheduler.claim(getContext(), call.getString("alarmId", ""), atMs)));
        } catch (Exception error) {
            call.reject("Alarm delivery could not be recorded: " + error.getClass().getSimpleName());
        }
    }

    /** Read-only. Titles are left out so the result can be shared for support. */
    @PluginMethod
    public void getAlarmRegistry(PluginCall call) {
        Context context = getContext();
        long now = System.currentTimeMillis();
        JSArray entries = new JSArray();
        JSArray events = new JSArray();
        JSArray timingSamples = new JSArray();
        JSObject out = new JSObject();
        synchronized (PlanadayAlarmScheduler.class) {
            PlanadayAlarmLedger ledger = PlanadayAlarmScheduler.ledger(context);
            for (PlanadayAlarmLedger.Entry entry : ledger.entries()) {
                entries.put(new JSObject()
                        .put("alarmId", entry.alarmId)
                        .put("entryType", entry.entryType)
                        .put("revision", entry.revision)
                        .put("active", entry.active)
                        .put("reason", entry.reason)
                        .put("changedAtMs", entry.changedAtMs)
                        .put("nextAtMs", entry.active ? ledger.nextAtMs(entry, now) : 0)
                        .put("snoozeAtMs", entry.snoozeAtMs)
                        .put("exact", entry.exact)
                        .put("scheduleApi", entry.scheduleApi)
                        .put("scheduledAtWallMs", entry.scheduledAtWallMs)
                        .put("timeZoneId", entry.timeZoneId)
                        .put("error", entry.lastError));
            }
            for (PlanadayAlarmLedger.Event event : ledger.events()) {
                events.put(new JSObject().put("atMs", event.atMs).put("alarmId", event.alarmId)
                        .put("kind", event.kind).put("detail", event.detail));
            }
            for (PlanadayAlarmLedger.TimingSample sample : ledger.timingSamples()) {
                JSObject item = new JSObject()
                        .put("alarmId", sample.alarmId)
                        .put("kind", sample.kind)
                        .put("scheduleApi", sample.scheduleApi)
                        .put("scheduledWallMs", sample.scheduledWallMs)
                        .put("receiverWallMs", sample.receiverWallMs)
                        .put("receiverLatencyMs", sample.receiverLatencyMs)
                        .put("notifDelayMs", sample.notifDelayMs)
                        .put("fullScreenDelayMs", sample.fullScreenDelayMs)
                        .put("audioDelayMs", sample.audioDelayMs)
                        .put("totalOnsetLatencyMs", sample.totalOnsetLatencyMs == Long.MIN_VALUE ? JSONObject.NULL : sample.totalOnsetLatencyMs)
                        .put("exactPermitted", sample.exactPermitted)
                        .put("fullScreenAllowed", sample.fullScreenAllowed)
                        .put("fullScreenAttached", sample.fullScreenAttached)
                        .put("dozeMode", sample.dozeMode)
                        .put("batterySaver", sample.batterySaver)
                        .put("screenInteractive", sample.screenInteractive)
                        .put("keyguardLocked", sample.keyguardLocked)
                        .put("ignoringBatteryOpt", sample.ignoringBatteryOpt)
                        .put("appAttached", sample.appAttached)
                        .put("soundSource", sample.soundSource)
                        .put("rampSec", sample.rampSec)
                        .put("timeZoneId", sample.timeZoneId);
                timingSamples.put(item);
            }
            out.put("initialized", ledger.initialized).put("corrupt", ledger.corrupt);
        }

        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || (alarms != null && alarms.canScheduleExactAlarms());
        boolean hasFullScreenPerm = context.getPackageManager().checkPermission(
                Manifest.permission.USE_FULL_SCREEN_INTENT, context.getPackageName()) == PackageManager.PERMISSION_GRANTED;
        boolean canFullScreen = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                ? hasFullScreenPerm : (notifications != null && notifications.canUseFullScreenIntent());
        long osNextAlarmClockMs = 0L;
        boolean osNextAlarmIsPlanaday = false;
        if (alarms != null) {
            AlarmManager.AlarmClockInfo nextClock = alarms.getNextAlarmClock();
            if (nextClock != null) {
                osNextAlarmClockMs = nextClock.getTriggerTime();
                PendingIntent show = nextClock.getShowIntent();
                osNextAlarmIsPlanaday = show != null && context.getPackageName().equals(show.getCreatorPackage());
            }
        }

        out.put("canScheduleExactAlarms", canExact)
                .put("canUseFullScreenIntent", canFullScreen)
                .put("notificationsEnabled", NotificationManagerCompat.from(context).areNotificationsEnabled())
                .put("powerSaveMode", power != null && power.isPowerSaveMode())
                .put("deviceIdleMode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && power != null && power.isDeviceIdleMode())
                .put("ignoringBatteryOptimizations", Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && power != null && power.isIgnoringBatteryOptimizations(context.getPackageName()))
                .put("osNextAlarmClockMs", osNextAlarmClockMs)
                .put("osNextAlarmIsPlanaday", osNextAlarmIsPlanaday)
                .put("timeZoneId", TimeZone.getDefault().getID());

        String ringing = PlanadayAlarmAudioService.getActiveAlertId();
        if (ringing != null) out.put("activeAlertId", ringing);
        call.resolve(out.put("entries", entries).put("events", events).put("timingSamples", timingSamples));
    }

    private static long sequence(PluginCall call) {
        Long seq = longArg(call, "seq");
        return seq == null ? System.currentTimeMillis() : seq;
    }

    @PluginMethod
    public void getAudioDiagnostics(PluginCall call) {
        audioHandler.post(() -> readAudioDiagnostics(call));
    }

    private void readAudioDiagnostics(PluginCall call) {
        Context ctx = getContext();
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        AlarmManager alarmMgr = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);

        JSObject out = new JSObject();
        if (am != null) {
            out.put("alarmVolume", am.getStreamVolume(AudioManager.STREAM_ALARM));
            out.put("alarmMaxVolume", am.getStreamMaxVolume(AudioManager.STREAM_ALARM));
            out.put("notificationVolume", am.getStreamVolume(AudioManager.STREAM_NOTIFICATION));
            out.put("notificationMaxVolume", am.getStreamMaxVolume(AudioManager.STREAM_NOTIFICATION));
            out.put("mediaVolume", am.getStreamVolume(AudioManager.STREAM_MUSIC));
            out.put("mediaMaxVolume", am.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            out.put("ringerMode", am.getRingerMode());
        }
        out.put("notificationsEnabled", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || (alarmMgr != null && alarmMgr.canScheduleExactAlarms());
        out.put("canScheduleExactAlarms", canExact);
        boolean canFullScreen = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                ? ctx.getPackageManager().checkPermission(Manifest.permission.USE_FULL_SCREEN_INTENT, ctx.getPackageName()) == PackageManager.PERMISSION_GRANTED
                : nm != null && nm.canUseFullScreenIntent();
        out.put("canUseFullScreenIntent", canFullScreen);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null) {
            out.put("dndFilter", nm.getCurrentInterruptionFilter());
        }
        out.put("lastAlert", PlanadayAlarmAudioService.audioSnapshot(ctx));
        out.put("lastPreview", editorPreview && previewPlayer != null
                ? previewPlayer.snapshot() : PlanadayAlertPlayer.lastSnapshot(ctx, "preview"));
        out.put("lastOneShot", !editorPreview && previewPlayer != null
                ? previewPlayer.snapshot() : PlanadayAlertPlayer.lastSnapshot(ctx, "one_shot"));
        call.resolve(out);
    }

    @PluginMethod
    public void drainPendingEvents(PluginCall call) {
        JSArray arr = new JSArray();
        JSObject item;
        while ((item = pendingEvents.poll()) != null) {
            arr.put(item);
        }
        call.resolve(new JSObject().put("events", arr));
    }

    static void stopNativePreview() {
        if (previewTimeout != null) {
            audioHandler.removeCallbacks(previewTimeout);
            previewTimeout = null;
        }
        if (previewPlayer != null) {
            previewPlayer.stop();
            previewPlayer = null;
        }
        editorPreview = false;
    }
}
