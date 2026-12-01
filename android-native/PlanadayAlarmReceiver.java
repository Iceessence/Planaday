package com.dayplana.planner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

import java.io.IOException;

/**
 * Receives scheduled native AlarmManager triggers and lock-screen Dismiss / Snooze actions.
 * Starts PlanadayAlarmAudioService directly using USAGE_ALARM even when the screen is locked.
 * A callback rings only after the durable ledger confirms that its alarm, revision and occurrence are still valid.
 */
public class PlanadayAlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_FIRE = "com.dayplana.planner.NATIVE_ALARM_FIRE";
    public static final String ACTION_DISMISS = "com.dayplana.planner.NATIVE_ALARM_DISMISS";
    public static final String ACTION_SNOOZE = "com.dayplana.planner.NATIVE_ALARM_SNOOZE";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        String alertId = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID);
        if (alertId == null) alertId = "";

        if (ACTION_DISMISS.equals(action)) {
            Intent stopIntent = new Intent(context, PlanadayAlarmAudioService.class);
            stopIntent.setAction(PlanadayAlarmAudioService.ACTION_STOP);
            stopIntent.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
            context.startService(stopIntent);
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "dismiss");
            return;
        }

        if (ACTION_SNOOZE.equals(action)) {
            Intent stopIntent = new Intent(context, PlanadayAlarmAudioService.class);
            stopIntent.setAction(PlanadayAlarmAudioService.ACTION_STOP);
            stopIntent.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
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
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "snooze", handled);
            return;
        }

        if (ACTION_FIRE.equals(action)) {
            String revision = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_REVISION);
            if (revision == null) {
                PlanadayAlarmScheduler.suppressLegacy(context, alertId);
                return;
            }
            String kind = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_KIND);
            long occurrence = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);
            if (!PlanadayAlarmScheduler.deliver(context, alertId, revision, kind == null ? "" : kind, occurrence)) return;
            PlanadayAlarmLedger.Entry entry = PlanadayAlarmScheduler.ledger(context).entry(alertId);
            if (entry == null) return;
            boolean snoozed = PlanadayAlarmLedger.KIND_SNOOZE.equals(kind);

            Intent svc = new Intent(context, PlanadayAlarmAudioService.class);
            svc.setAction(PlanadayAlarmAudioService.ACTION_START);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_REVISION, revision);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_TITLE, (snoozed ? "Snoozed: " : "") + entry.param("title", "Planaday Alarm"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_BODY, entry.param("body", "Scheduled alarm"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_USAGE, entry.param("usage", "alarm"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_SOUND_ID, entry.param("soundId", "sunrise_harp"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_VOLUME, number(entry.param("volume", "0.9"), 0.9f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_RAMP_SEC, (int) number(entry.param("rampSec", "15"), 15f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_LOOP, !"false".equals(entry.param("loop", "true")));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_VIBRATE, !"false".equals(entry.param("vibrate", "true")));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_MUSIC_POLICY, entry.param("musicPolicy", "duck"));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_DUCK_LEVEL, number(entry.param("duckLevel", "0.25"), 0.25f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_AUTO_RESUME, !"false".equals(entry.param("autoResume", "true")));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_SNOOZE_MIN, entry.param("snoozeMin", "9"));
            ContextCompat.startForegroundService(context, svc);
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "fired");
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
