package com.dayplana.planner;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;

import androidx.core.app.NotificationCompat;

import java.io.File;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

/**
 * Applies the alarm and countdown-timer ledger to AlarmManager. The ledger is saved before any system call, so an
 * interruption leaves an alarm ineligible instead of audible. The file lives in no-backup storage because
 * registrations belong to one device.
 */
final class PlanadayAlarmScheduler {
    private static final String FILE_NAME = "planaday_alarm_ledger.bin";
    private static final int REVIEW_NOTIFICATION_ID = 930010;
    private static final int LEGACY_CODE_BASE = 940000;
    private static final int LEGACY_CODE_RANGE = 50000;
    private static PlanadayAlarmLedger cached;

    private PlanadayAlarmScheduler() {}

    static synchronized PlanadayAlarmLedger ledger(Context context) {
        if (cached == null) cached = PlanadayAlarmLedger.read(file(context));
        return cached;
    }

    static synchronized PlanadayAlarmLedger.Plan apply(Context context, String scope, long seq,
            List<PlanadayAlarmLedger.Request> requests, List<String> knownIds, Set<String> runningTimers) throws IOException {
        PlanadayAlarmLedger ledger = ledger(context);
        PlanadayAlarmLedger.Plan plan = ledger.apply(scope, seq, requests, System.currentTimeMillis(), runningTimers);
        save(context, ledger);
        for (String id : knownIds) cancelLegacy(context, id);
        execute(context, ledger, plan);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (notifications != null) notifications.cancel(REVIEW_NOTIFICATION_ID);
        return plan;
    }

    static synchronized PlanadayAlarmLedger.Entry scheduleTimer(Context context, String timerId, long seq,
            long remainingMs, long targetWallMs, Map<String, String> params) throws IOException {
        PlanadayAlarmLedger ledger = ledger(context);
        long nowWall = System.currentTimeMillis();
        long nowElapsed = SystemClock.elapsedRealtime();
        PlanadayAlarmLedger.Plan plan = ledger.scheduleTimer(timerId, seq, remainingMs, targetWallMs, nowWall, nowElapsed, params);
        save(context, ledger);
        execute(context, ledger, plan);
        return ledger.entry(timerId);
    }

    static synchronized void cancelTimer(Context context, String timerId, long seq, String reason) throws IOException {
        invalidate(context, timerId, seq, reason);
    }

    static synchronized void invalidate(Context context, String alarmId, long seq, String reason) throws IOException {
        PlanadayAlarmLedger ledger = ledger(context);
        PlanadayAlarmLedger.Plan plan = ledger.invalidate(alarmId, seq, reason, System.currentTimeMillis());
        IOException failure = null;
        try {
            save(context, ledger);
        } catch (IOException error) {
            failure = error; // Still cancel what Android holds, then report the failure so the planner retries.
        }
        cancelLegacy(context, alarmId);
        execute(context, ledger, plan);
        if (failure != null) throw failure;
    }

    static synchronized boolean snooze(Context context, String alarmId, long atMs) throws IOException {
        PlanadayAlarmLedger ledger = ledger(context);
        PlanadayAlarmLedger.Plan plan = ledger.snooze(alarmId, atMs, System.currentTimeMillis());
        if (plan == null) return false;
        save(context, ledger);
        execute(context, ledger, plan);
        return true;
    }

    static synchronized boolean claim(Context context, String alarmId, long atMs) throws IOException {
        PlanadayAlarmLedger ledger = ledger(context);
        boolean claimed = ledger.claim(alarmId, atMs, System.currentTimeMillis());
        save(context, ledger);
        return claimed;
    }

    /** Decide on a callback, record it, and register the alarm's following occurrence. */
    static synchronized boolean deliver(Context context, String alarmId, String revision, String kind, long atMs, long receiverWallMs) {
        PlanadayAlarmLedger ledger = ledger(context);
        PlanadayAlarmLedger.Decision decision = ledger.decide(alarmId, revision, kind, atMs, receiverWallMs);
        saveQuietly(context, ledger);
        if (!decision.fire) return false;
        execute(context, ledger, ledger.armFollowing(alarmId, receiverWallMs));
        return true;
    }

    static synchronized void recordDeliveryTiming(Context context, PlanadayAlarmLedger.TimingSample sample) {
        PlanadayAlarmLedger ledger = ledger(context);
        ledger.recordTiming(sample);
        saveQuietly(context, ledger);
    }

    static synchronized void recordFullScreenShown(Context context, String alarmId, long fullScreenDelayMs) {
        PlanadayAlarmLedger ledger = ledger(context);
        ledger.attachFullScreenDelay(alarmId, fullScreenDelayMs);
        saveQuietly(context, ledger);
    }

    /** An alarm registered by a version before the ledger. Its current state is unknown here, so it stays silent. */
    static synchronized void suppressLegacy(Context context, String alarmId) {
        PlanadayAlarmLedger ledger = ledger(context);
        ledger.log(System.currentTimeMillis(), alarmId, "suppressed", "earlier_version");
        saveQuietly(context, ledger);
        if (!ledger.initialized) showReviewNotice(context);
    }

    static synchronized boolean mayRing(Context context, String alarmId, String revision) {
        return ledger(context).mayRing(alarmId, revision);
    }

    static synchronized void rearm(Context context, boolean zoneChanged, boolean registrationsLost, String triggerReason) {
        PlanadayAlarmLedger ledger = ledger(context);
        long nowWall = System.currentTimeMillis();
        if (triggerReason != null && !triggerReason.isEmpty()) {
            ledger.log(nowWall, "", "rearm", triggerReason);
        }
        if (!ledger.initialized) {
            AlarmManager alarms = context.getSystemService(AlarmManager.class);
            AlarmManager.AlarmClockInfo next = alarms == null ? null : alarms.getNextAlarmClock();
            PendingIntent show = next == null ? null : next.getShowIntent();
            if (ledger.corrupt || show != null && context.getPackageName().equals(show.getCreatorPackage())) showReviewNotice(context);
            return;
        }
        PlanadayAlarmLedger.Plan plan = ledger.rearm(
                zoneChanged, registrationsLost, TimeZone.getDefault(), nowWall, SystemClock.elapsedRealtime());
        saveQuietly(context, ledger);
        execute(context, ledger, plan);
    }

    private static void execute(Context context, PlanadayAlarmLedger ledger, PlanadayAlarmLedger.Plan plan) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        for (PlanadayAlarmLedger.Handle handle : plan.cancel) cancel(context, alarms, handle);
        for (PlanadayAlarmLedger.Handle handle : plan.arm) {
            PlanadayAlarmLedger.Entry entry = ledger.entry(handle.alarmId);
            if (entry == null || !entry.active) continue;
            try {
                String api = arm(context, alarms, entry, handle);
                entry.scheduleApi = api;
                entry.exact = "setAlarmClock".equals(api) || "setExactAndAllowWhileIdle".equals(api);
                entry.scheduledAtWallMs = System.currentTimeMillis();
                entry.scheduledAtElapsedMs = SystemClock.elapsedRealtime();
                entry.timeZoneId = TimeZone.getDefault().getID();
                entry.lastError = "";
            } catch (RuntimeException error) {
                entry.scheduleApi = "failed";
                entry.exact = false;
                entry.lastError = error.getClass().getSimpleName();
            }
        }
        for (String alarmId : plan.stop) stopIfRinging(context, alarmId);
        saveQuietly(context, ledger);
    }

    private static String arm(Context context, AlarmManager alarms, PlanadayAlarmLedger.Entry entry, PlanadayAlarmLedger.Handle handle) {
        if (alarms == null) throw new IllegalStateException("AlarmManager unavailable");
        Intent intent = fireIntent(context, handle)
                .putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, entry.alarmId)
                .putExtra(PlanadayAlarmAudioService.EXTRA_REVISION, entry.revision)
                .putExtra(PlanadayAlarmAudioService.EXTRA_KIND, handle.kind)
                .putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, handle.atMs);
        PendingIntent operation = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms();

        if (PlanadayAlarmLedger.KIND_TIMER.equals(handle.kind) && handle.triggerElapsedMs > 0L) {
            if (canExact) {
                try {
                    alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, handle.triggerElapsedMs, operation);
                    return "setExactAndAllowWhileIdle";
                } catch (SecurityException denied) {
                    // Permission changed between the check and the call.
                }
            }
            alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, handle.triggerElapsedMs, operation);
            return "setAndAllowWhileIdle";
        }

        if (canExact) {
            try {
                if ("alarm".equals(entry.param("usage", "alarm"))) {
                    Intent show = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
                    if (show == null) show = new Intent(context, MainActivity.class);
                    PendingIntent showOperation = PendingIntent.getActivity(context, LEGACY_CODE_BASE - 1, show,
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    alarms.setAlarmClock(new AlarmManager.AlarmClockInfo(handle.atMs, showOperation), operation);
                    return "setAlarmClock";
                } else {
                    alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, handle.atMs, operation);
                    return "setExactAndAllowWhileIdle";
                }
            } catch (SecurityException denied) {
                // Permission changed between the check and the call.
            }
        }
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, handle.atMs, operation);
        return "setAndAllowWhileIdle";
    }

    private static void cancel(Context context, AlarmManager alarms, PlanadayAlarmLedger.Handle handle) {
        cancelOperation(alarms, PendingIntent.getBroadcast(context, 0, fireIntent(context, handle),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE));
    }

    private static void cancelOperation(AlarmManager alarms, PendingIntent operation) {
        if (operation == null) return;
        if (alarms != null) alarms.cancel(operation);
        operation.cancel();
    }

    /** The data URI is part of the PendingIntent identity, so two alarms can never share a registration. */
    private static Intent fireIntent(Context context, PlanadayAlarmLedger.Handle handle) {
        return new Intent(context, PlanadayAlarmReceiver.class)
                .setAction(PlanadayAlarmReceiver.ACTION_FIRE)
                .setData(new Uri.Builder().scheme("planaday-alarm").authority(handle.kind)
                        .appendPath(handle.alarmId).appendPath(Long.toString(handle.atMs)).build());
    }

    /** Earlier versions used a short request code without a URI. */
    private static void cancelLegacy(Context context, String alarmId) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        for (String id : new String[]{alarmId, "snooze-" + alarmId}) {
            int hash = id.hashCode();
            int code = LEGACY_CODE_BASE + (hash == Integer.MIN_VALUE ? 0 : Math.abs(hash)) % LEGACY_CODE_RANGE;
            Intent intent = new Intent(context, PlanadayAlarmReceiver.class).setAction(PlanadayAlarmReceiver.ACTION_FIRE);
            cancelOperation(alarms, PendingIntent.getBroadcast(context, code, intent,
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE));
        }
    }

    private static void stopIfRinging(Context context, String alarmId) {
        if (!alarmId.equals(PlanadayAlarmAudioService.getActiveAlertId())) return;
        Intent stop = new Intent(context, PlanadayAlarmAudioService.class)
                .setAction(PlanadayAlarmAudioService.ACTION_STOP)
                .putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alarmId);
        try {
            context.startService(stop);
        } catch (RuntimeException ignored) {
            // The service checks eligibility again when it starts.
        }
    }

    private static void showReviewNotice(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (notifications == null) return;
        PlanadayAlarmAudioService.ensureChannels(context);
        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (open == null) open = new Intent(context, MainActivity.class);
        PendingIntent content = PendingIntent.getActivity(context, REVIEW_NOTIFICATION_ID, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int icon = context.getApplicationInfo().icon;
        Notification notice = new NotificationCompat.Builder(context, PlanadayAlarmAudioService.REMINDER_CHANNEL_ID)
                .setSmallIcon(icon == 0 ? android.R.drawable.ic_lock_idle_alarm : icon)
                .setContentTitle("Open Planaday to confirm your alarms")
                .setContentText("Alarms set by the previous version need one check before they can ring.")
                .setContentIntent(content)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .build();
        try {
            notifications.notify(REVIEW_NOTIFICATION_ID, notice);
        } catch (RuntimeException ignored) {
            // Notification permission can be unavailable.
        }
    }

    private static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), FILE_NAME);
    }

    private static void save(Context context, PlanadayAlarmLedger ledger) throws IOException {
        ledger.write(file(context));
    }

    private static void saveQuietly(Context context, PlanadayAlarmLedger ledger) {
        try {
            save(context, ledger);
        } catch (IOException error) {
            ledger.log(System.currentTimeMillis(), "", "storage_error", "write");
        }
    }
}
