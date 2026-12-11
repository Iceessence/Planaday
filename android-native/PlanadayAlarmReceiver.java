package com.dayplana.planner;

import android.app.AlarmManager;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;

import androidx.core.content.ContextCompat;

import java.io.IOException;
import java.util.TimeZone;

/**
 * Receives scheduled native AlarmManager triggers and lock-screen Dismiss / Snooze actions.
 * Captures exact wall-clock and monotonic receipt timestamps immediately, acquires a brief handoff WakeLock so Doze
 * cannot suspend before foreground audio starts, and starts PlanadayAlarmAudioService directly using USAGE_ALARM even
 * when the screen is locked or the WebView is not running.
 */
public class PlanadayAlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_FIRE = "com.dayplana.planner.NATIVE_ALARM_FIRE";
    public static final String ACTION_DISMISS = "com.dayplana.planner.NATIVE_ALARM_DISMISS";
    public static final String ACTION_SNOOZE = "com.dayplana.planner.NATIVE_ALARM_SNOOZE";
    public static final String ACTION_SKIP_OCCURRENCE = "com.dayplana.planner.NATIVE_ALARM_SKIP_OCCURRENCE";
    public static final String ACTION_ADVANCE_REMINDER = "com.dayplana.planner.NATIVE_ALARM_ADVANCE_REMINDER";
    public static final String ACTION_UPCOMING_REFRESH = "com.dayplana.planner.NATIVE_ALARM_UPCOMING_REFRESH";
    /** Prompt 2.4.1A1: Unpin in a pinned alarm notification. Changes only that notification pin. */
    public static final String ACTION_UNPIN_NOTIFICATION = "com.dayplana.planner.NATIVE_ALARM_UNPIN_NOTIFICATION";
    /** Prompt 2.4.1A1: a pinned alarm notification was swiped away. The pin stays for the following ring. */
    public static final String ACTION_PIN_DISMISSED = "com.dayplana.planner.NATIVE_ALARM_PIN_DISMISSED";

    private static volatile PowerManager.WakeLock handoffWakeLock = null;

    static void releaseHandoffWakeLock() {
        PowerManager.WakeLock wl = handoffWakeLock;
        handoffWakeLock = null;
        if (wl != null) {
            try {
                if (wl.isHeld()) wl.release();
            } catch (RuntimeException ignored) {}
        }
    }

    private static void acquireHandoffWakeLock(Context context) {
        try {
            PowerManager pm = (PowerManager) context.getApplicationContext().getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            releaseHandoffWakeLock();
            PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Planaday:AlarmHandoff");
            wl.setReferenceCounted(false);
            wl.acquire(15_000L);
            handoffWakeLock = wl;
        } catch (RuntimeException ignored) {}
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        final long receiverWallMs = System.currentTimeMillis();
        final long receiverElapsedMs = SystemClock.elapsedRealtime();

        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        String alertId = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID);
        if (alertId == null) alertId = "";

        if (ACTION_UPCOMING_REFRESH.equals(action)) {
            PlanadayAlarmScheduler.refreshUpcoming(context);
            return;
        }

        if (ACTION_UNPIN_NOTIFICATION.equals(action)) {
            if (alertId.isEmpty()) return;
            try {
                if (PlanadayAlarmScheduler.unpinNotification(context, alertId, receiverWallMs)) {
                    PlanadayAlarmAudioPlugin.dispatchUnpinEvent(alertId, receiverWallMs);
                }
            } catch (IOException ignored) {
                // Ledger save failed: the notification stays truthful and the planner still owns the pin.
                PlanadayAlarmScheduler.refreshUpcoming(context);
            }
            return;
        }

        if (ACTION_PIN_DISMISSED.equals(action)) {
            long occurrence = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);
            if (!alertId.isEmpty() && occurrence > 0L) PlanadayAlarmScheduler.dismissPin(context, alertId, occurrence);
            return;
        }

        if (ACTION_ADVANCE_REMINDER.equals(action)) {
            String revision = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_REVISION);
            long occurrence = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);
            if (revision != null && !alertId.isEmpty() && occurrence > 0L) {
                PlanadayAlarmScheduler.deliverAdvance(context, alertId, revision, occurrence, receiverWallMs);
            }
            return;
        }

        if (ACTION_SKIP_OCCURRENCE.equals(action)) {
            String localKey = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_LOCAL_KEY);
            String revision = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_REVISION);
            long occurrence = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);
            try {
                PlanadayAlarmLedger.SkipOutcome outcome = PlanadayAlarmScheduler.skipOccurrence(
                        context, alertId, localKey == null ? "" : localKey, occurrence, revision);
                if (outcome.ok) {
                    PlanadayAlarmAudioPlugin.dispatchAlarmSkipEvent(
                            alertId, localKey == null ? "" : localKey, occurrence, receiverWallMs, revision == null ? "" : revision, outcome.alreadySkipped);
                }
            } catch (IOException ignored) {
                // Ledger save failed; refresh leaves existing UI truthful.
                PlanadayAlarmScheduler.refreshUpcoming(context);
            }
            return;
        }

        if (ACTION_DISMISS.equals(action)) {
            long occurrence = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);
            if (intent.hasExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE) &&
                    (!alertId.equals(PlanadayAlarmAudioService.getActiveAlertId()) || occurrence != PlanadayAlarmAudioService.getActiveOccurrenceMs())) return;
            PlanadayAlarmActivity.finishIfMatching(alertId);
            PlanadayUpcomingAlarmNotifier.cancelForAlarm(context, alertId);
            Intent stopIntent = new Intent(context, PlanadayAlarmAudioService.class);
            stopIntent.setAction(PlanadayAlarmAudioService.ACTION_STOP);
            stopIntent.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
            if (intent.hasExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE)) stopIntent.putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, occurrence);
            context.startService(stopIntent);
            PlanadayAlarmScheduler.refreshUpcoming(context);
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "dismiss", false, occurrence);
            return;
        }

        if (ACTION_SNOOZE.equals(action)) {
            long occurrence = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);
            if (intent.hasExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE) &&
                    (!alertId.equals(PlanadayAlarmAudioService.getActiveAlertId()) || occurrence != PlanadayAlarmAudioService.getActiveOccurrenceMs())) return;
            PlanadayAlarmActivity.finishIfMatching(alertId);
            PlanadayUpcomingAlarmNotifier.cancelForAlarm(context, alertId);
            Intent stopIntent = new Intent(context, PlanadayAlarmAudioService.class);
            stopIntent.setAction(PlanadayAlarmAudioService.ACTION_STOP);
            stopIntent.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
            if (intent.hasExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE)) stopIntent.putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, occurrence);
            context.startService(stopIntent);
            // Register the snooze here, so it works while the app is closed and belongs to a still-active alarm.
            PlanadayAlarmLedger.Entry entry = PlanadayAlarmScheduler.ledger(context).entry(alertId);
            boolean handled = false;
            try {
                long minutes = entry == null ? 9 : Math.max(1, Math.min(1440, Long.parseLong(entry.param("snoozeMin", "9"))));
                handled = PlanadayAlarmScheduler.snooze(context, alertId, System.currentTimeMillis() + minutes * 60_000L);
            } catch (IOException | NumberFormatException ignored) {
                // The open planner can still schedule it.
            }
            if (!handled) PlanadayAlarmScheduler.refreshUpcoming(context);
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "snooze", handled, occurrence);
            return;
        }

        if (ACTION_FIRE.equals(action)) {
            String revision = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_REVISION);
            if (revision == null) {
                PlanadayAlarmScheduler.suppressLegacy(context, alertId);
                return;
            }
            String kind = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_KIND);
            if (kind == null) kind = "";
            long occurrence = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);

            // Capture scheduling provenance before deliver() mutates active/snooze state.
            PlanadayAlarmLedger.Entry preEntry = PlanadayAlarmScheduler.ledger(context).entry(alertId);
            String scheduleApi = preEntry != null ? preEntry.scheduleApi : "";
            String localKey = preEntry == null ? "" : PlanadayAlarmLedger.deliveryKey(preEntry, kind, occurrence);

            if (!PlanadayAlarmScheduler.deliver(context, alertId, revision, kind, occurrence, receiverWallMs)) return;
            PlanadayAlarmLedger.Entry entry = PlanadayAlarmScheduler.ledger(context).entry(alertId);
            if (entry == null) return;

            boolean snoozed = PlanadayAlarmLedger.KIND_SNOOZE.equals(kind);
            boolean isTimer = PlanadayAlarmLedger.KIND_TIMER.equals(kind);

            if (isTimer) {
                // Clear the ticking countdown notification now that the timer has expired.
                PlanadayChronometerPlugin.cancelByKey(context, alertId);
            } else {
                // Immediately cancel any pre-alarm or stale upcoming notification for this occurrence before ringing.
                PlanadayUpcomingAlarmNotifier.cancelForOccurrence(context, alertId, occurrence);
            }

            // Capture observable power, lock and permission state at the moment Android delivered the callback.
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
            AlarmManager am = context.getSystemService(AlarmManager.class);
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            boolean dozeMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm != null && pm.isDeviceIdleMode();
            boolean batterySaver = pm != null && pm.isPowerSaveMode();
            boolean screenInteractive = pm != null && pm.isInteractive();
            boolean ignoringBatteryOpt = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm != null
                    && pm.isIgnoringBatteryOptimizations(context.getPackageName());
            boolean keyguardLocked = km != null && km.isKeyguardLocked();
            boolean exactPermitted = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || (am != null && am.canScheduleExactAlarms());
            boolean fullScreenAllowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    ? context.getPackageManager().checkPermission(android.Manifest.permission.USE_FULL_SCREEN_INTENT,
                            context.getPackageName()) == android.content.pm.PackageManager.PERMISSION_GRANTED
                    : nm != null && nm.canUseFullScreenIntent();
            boolean appAttached = PlanadayAlarmAudioPlugin.isBridgeAttached();

            acquireHandoffWakeLock(context);

            Intent svc = new Intent(context, PlanadayAlarmAudioService.class);
            svc.setAction(PlanadayAlarmAudioService.ACTION_START);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_REVISION, revision);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_KIND, kind);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, occurrence);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_LOCAL_KEY, localKey);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_TITLE, (snoozed ? "Snoozed: " : "") + entry.param("title", isTimer ? "Timer Finished" : "Planaday Alarm"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_BODY, entry.param("body", isTimer ? "Countdown complete" : "Scheduled alarm"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_USAGE, isTimer ? entry.param("usage", "alarm") : "alarm");
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_SOUND_ID, entry.param("soundId", "sunrise_harp"));
            float gain = number(entry.param("volume", "0.85"), 0.85f);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_VOLUME, gain);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_CONFIGURED_VOLUME,
                    number(entry.param("configuredVolume", ""), gain));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_RAMP_SEC, (int) number(entry.param("rampSec", isTimer ? "0" : "15"), isTimer ? 0f : 15f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_LOOP, !"false".equals(entry.param("loop", "true")));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_VIBRATE, !"false".equals(entry.param("vibrate", "true")));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_MUSIC_POLICY, entry.param("musicPolicy", "duck"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_DUCK_LEVEL, number(entry.param("duckLevel", "0.25"), 0.25f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_AUTO_RESUME, !"false".equals(entry.param("autoResume", "true")));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_SNOOZE_MIN, entry.param("snoozeMin", "9"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_MAX_RING_MS, (long) number(entry.param("maxRingMs", "0"), 0f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_AUTO_SNOOZE_ON_EXPIRY, "true".equals(entry.param("autoSnoozeOnExpiry", "false")));

            // Timing telemetry extras (no titles or sensitive content)
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_SCHEDULE_API, scheduleApi);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_RECEIVER_WALL_MS, receiverWallMs);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_RECEIVER_ELAPSED_MS, receiverElapsedMs);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_EXACT_PERMITTED, exactPermitted);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_FULLSCREEN_ALLOWED, fullScreenAllowed);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_DOZE_MODE, dozeMode);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_BATTERY_SAVER, batterySaver);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_SCREEN_INTERACTIVE, screenInteractive);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_KEYGUARD_LOCKED, keyguardLocked);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_IGNORING_BATTERY_OPT, ignoringBatteryOpt);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_APP_ATTACHED, appAttached);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_TIMEZONE_ID, TimeZone.getDefault().getID());

            try {
                ContextCompat.startForegroundService(context, svc);
            } catch (RuntimeException denied) {
                releaseHandoffWakeLock();
                PlanadayAlarmScheduler.missed(context, alertId, revision, kind, occurrence, localKey, false, false);
                return;
            }
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "fired", false, occurrence);
        }
    }

    private static float number(String value, float fallback) {
        try {
            return Float.parseFloat(value);
        } catch (NumberFormatException invalid) {
            return fallback;
        }
    }
}
