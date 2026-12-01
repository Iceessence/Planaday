package com.dayplana.planner;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Capacitor plugin exposing genuine Android AudioAttributes audio routing (USAGE_ALARM, USAGE_NOTIFICATION,
 * USAGE_MEDIA), ledger-backed alarm scheduling, independent category test tones, and read-only audio diagnostics.
 */
@CapacitorPlugin(name = "PlanadayAlarmAudio")
public class PlanadayAlarmAudioPlugin extends Plugin {
    private static volatile PlanadayAlarmAudioPlugin activeInstance = null;
    private static final ConcurrentLinkedQueue<JSObject> pendingEvents = new ConcurrentLinkedQueue<>();
    private static final String[] ALARM_PARAMS = {"title", "body", "usage", "soundId", "volume", "rampSec", "loop",
            "vibrate", "musicPolicy", "duckLevel", "autoResume", "snoozeMin"};
    private MediaPlayer previewPlayer = null;

    @PluginMethod
    public void getDeviceDiagnostics(PluginCall call) {
        Context context = getContext();
        PackageManager packages = context.getPackageManager();
        String packageName = context.getPackageName();
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        boolean hasFullScreenPermission = packages.checkPermission(Manifest.permission.USE_FULL_SCREEN_INTENT, packageName)
                == PackageManager.PERMISSION_GRANTED;
        boolean canUseFullScreen = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                ? hasFullScreenPermission : notifications != null && notifications.canUseFullScreenIntent();
        JSObject out = new JSObject()
                .put("packageName", packageName)
                .put("androidApi", Build.VERSION.SDK_INT)
                .put("camera", context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
                .put("approximateLocation", context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED)
                .put("preciseLocation", context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED)
                .put("notifications", NotificationManagerCompat.from(context).areNotificationsEnabled())
                .put("exactAlarms", Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms != null && alarms.canScheduleExactAlarms())
                .put("fullScreenAlarms", canUseFullScreen);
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
    public void openAppPermissionSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null));
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Android application settings are unavailable.");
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
        releasePreviewPlayer();
        if (activeInstance == this) activeInstance = null;
        super.handleOnDestroy();
    }

    public static void dispatchAlarmEvent(String alertId, String action) {
        dispatchAlarmEvent(alertId, action, false);
    }

    public static void dispatchAlarmEvent(String alertId, String action, boolean handled) {
        JSObject ev = new JSObject();
        ev.put("handled", handled);
        ev.put("alertId", alertId);
        ev.put("action", action);
        ev.put("timestampMs", System.currentTimeMillis());
        PlanadayAlarmAudioPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("alarmAudioEvent", ev, true);
        } else {
            pendingEvents.add(ev);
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
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_RAMP_SEC, call.getInt("rampSec", 15));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_LOOP, Boolean.TRUE.equals(call.getBoolean("loop", true)));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_VIBRATE, Boolean.TRUE.equals(call.getBoolean("vibrate", true)));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_MUSIC_POLICY, call.getString("musicPolicy", "duck"));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_DUCK_LEVEL, call.getFloat("duckLevel", 0.25f));
        svc.putExtra(PlanadayAlarmAudioService.EXTRA_AUTO_RESUME, Boolean.TRUE.equals(call.getBoolean("autoResume", true)));
        try {
            ContextCompat.startForegroundService(ctx, svc);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.reject("Could not start native alarm audio service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopAlarm(PluginCall call) {
        releasePreviewPlayer();
        Context ctx = getContext();
        Intent svc = new Intent(ctx, PlanadayAlarmAudioService.class);
        svc.setAction(PlanadayAlarmAudioService.ACTION_STOP);
        String alertId = call.getString("alertId");
        if (alertId != null && !alertId.isEmpty()) svc.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
        try {
            ctx.startService(svc);
        } catch (Exception ignored) {}
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void playOnce(PluginCall call) {
        String usage = call.getString("usage", "alarm");
        String soundId = call.getString("soundId", "sunrise_harp");
        String customB64 = call.getString("customBase64", "");
        String customExt = call.getString("customExt", "mp3");
        float relVol = Math.max(0.05f, Math.min(1.0f, call.getFloat("volume", 0.85f)));

        try {
            releasePreviewPlayer();
            File audioFile;
            if (customB64 != null && !customB64.isEmpty()) {
                String safeExt = (customExt != null && customExt.matches("[a-zA-Z0-9]{1,5}")) ? customExt : "mp3";
                audioFile = new File(getContext().getCacheDir(), "planaday_preview_" + System.currentTimeMillis() + "." + safeExt);
                try (FileOutputStream fos = new FileOutputStream(audioFile)) {
                    fos.write(Base64.decode(customB64, Base64.DEFAULT));
                }
            } else {
                audioFile = PlanadayAlarmAudioService.ensureSynthWavFile(getContext(), soundId);
            }

            AudioAttributes attrs = PlanadayAlarmAudioService.buildAudioAttributes(usage);
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(attrs);
            mp.setDataSource(audioFile.getAbsolutePath());
            mp.setVolume(relVol, relVol);
            mp.setOnCompletionListener(player -> releasePreviewPlayer());
            mp.prepare();
            mp.start();
            previewPlayer = mp;

            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("usage", usage);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Native test audio failed: " + e.getMessage());
        }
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
                for (String key : ALARM_PARAMS) if (item.has(key)) params.put(key, item.getString(key));
                requests.add(new PlanadayAlarmLedger.Request(alarmId, item.getString("revision"),
                        item.optBoolean("retainOnly"), occurrences, params));
            }
            List<String> known = new ArrayList<>();
            JSONArray knownIds = call.getArray("knownIds", new JSArray());
            for (int i = 0; i < knownIds.length(); i++) known.add(knownIds.getString(i));

            PlanadayAlarmLedger.Plan plan = PlanadayAlarmScheduler.apply(getContext(), call.getString("scope", ""),
                    sequence(call), requests, known);
            long now = System.currentTimeMillis();
            JSArray results = new JSArray();
            JSArray fired = new JSArray();
            JSArray cancelled = new JSArray();
            for (String alarmId : plan.stop) cancelled.put(alarmId);
            synchronized (PlanadayAlarmScheduler.class) {
            PlanadayAlarmLedger ledger = PlanadayAlarmScheduler.ledger(getContext());
            for (PlanadayAlarmLedger.Request request : requests) {
                PlanadayAlarmLedger.Entry entry = ledger.entry(request.alarmId);
                JSObject result = new JSObject().put("alarmId", request.alarmId);
                if (plan.stale.contains(request.alarmId)) result.put("armed", false).put("error", "stale");
                else if (entry == null || !entry.active) result.put("armed", false);
                else result.put("armed", ledger.nextAtMs(entry, now) > 0 && entry.lastError.isEmpty())
                        .put("atMs", ledger.nextAtMs(entry, now)).put("exact", entry.exact).put("error", entry.lastError);
                results.put(result);
            }
            for (PlanadayAlarmLedger.Entry entry : ledger.entries()) {
                if (!entry.active) continue;
                for (Long atMs : entry.fired) fired.put(new JSObject().put("alarmId", entry.alarmId)
                        .put("revision", entry.revision).put("atMs", atMs.longValue()));
            }
            }
            call.resolve(new JSObject().put("ok", true).put("results", results)
                    .put("cancelled", cancelled).put("fired", fired));
        } catch (Exception error) {
            call.reject("Alarm schedule could not be saved: " + error.getClass().getSimpleName());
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
            Long atMs = call.getLong("atMs");
            boolean ok = atMs != null && PlanadayAlarmScheduler.snooze(getContext(), call.getString("alarmId", ""), atMs);
            call.resolve(new JSObject().put("ok", ok));
        } catch (Exception error) {
            call.reject("Snooze could not be saved: " + error.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void claimOccurrence(PluginCall call) {
        try {
            Long atMs = call.getLong("atMs");
            call.resolve(new JSObject().put("claimed", atMs == null
                    || PlanadayAlarmScheduler.claim(getContext(), call.getString("alarmId", ""), atMs)));
        } catch (Exception error) {
            call.reject("Alarm delivery could not be recorded: " + error.getClass().getSimpleName());
        }
    }

    /** Read-only. Titles are left out so the result can be shared for support. */
    @PluginMethod
    public void getAlarmRegistry(PluginCall call) {
        long now = System.currentTimeMillis();
        JSArray entries = new JSArray();
        JSArray events = new JSArray();
        JSObject out = new JSObject();
        synchronized (PlanadayAlarmScheduler.class) {
        PlanadayAlarmLedger ledger = PlanadayAlarmScheduler.ledger(getContext());
        for (PlanadayAlarmLedger.Entry entry : ledger.entries()) {
            entries.put(new JSObject().put("alarmId", entry.alarmId).put("revision", entry.revision)
                    .put("active", entry.active).put("reason", entry.reason).put("changedAtMs", entry.changedAtMs)
                    .put("nextAtMs", entry.active ? ledger.nextAtMs(entry, now) : 0).put("snoozeAtMs", entry.snoozeAtMs)
                    .put("exact", entry.exact).put("error", entry.lastError));
        }
        for (PlanadayAlarmLedger.Event event : ledger.events()) {
            events.put(new JSObject().put("atMs", event.atMs).put("alarmId", event.alarmId)
                    .put("kind", event.kind).put("detail", event.detail));
        }
        out.put("initialized", ledger.initialized).put("corrupt", ledger.corrupt);
        }
        String ringing = PlanadayAlarmAudioService.getActiveAlertId();
        if (ringing != null) out.put("activeAlertId", ringing);
        call.resolve(out.put("entries", entries).put("events", events));
    }

    private static long sequence(PluginCall call) {
        Long seq = call.getLong("seq");
        return seq == null ? System.currentTimeMillis() : seq;
    }

    @PluginMethod
    public void getAudioDiagnostics(PluginCall call) {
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null) {
            out.put("dndFilter", nm.getCurrentInterruptionFilter());
        }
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

    private void releasePreviewPlayer() {
        if (previewPlayer != null) {
            try {
                if (previewPlayer.isPlaying()) previewPlayer.stop();
                previewPlayer.release();
            } catch (Exception ignored) {}
            previewPlayer = null;
        }
    }
}
