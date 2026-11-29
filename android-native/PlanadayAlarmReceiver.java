package com.dayplana.planner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

/**
 * Receives scheduled native AlarmManager triggers and lock-screen Dismiss / Snooze actions.
 * Starts PlanadayAlarmAudioService directly using USAGE_ALARM even when the screen is locked.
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
            context.startService(stopIntent);
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "dismiss");
            return;
        }

        if (ACTION_SNOOZE.equals(action)) {
            Intent stopIntent = new Intent(context, PlanadayAlarmAudioService.class);
            stopIntent.setAction(PlanadayAlarmAudioService.ACTION_STOP);
            context.startService(stopIntent);
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "snooze");
            return;
        }

        if (ACTION_FIRE.equals(action)) {
            Intent svc = new Intent(context, PlanadayAlarmAudioService.class);
            svc.setAction(PlanadayAlarmAudioService.ACTION_START);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_TITLE, intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_TITLE));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_BODY, intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_BODY));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_USAGE, intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_USAGE));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_SOUND_ID, intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_SOUND_ID));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_VOLUME, intent.getFloatExtra(PlanadayAlarmAudioService.EXTRA_VOLUME, 0.9f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_RAMP_SEC, intent.getIntExtra(PlanadayAlarmAudioService.EXTRA_RAMP_SEC, 15));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_LOOP, intent.getBooleanExtra(PlanadayAlarmAudioService.EXTRA_LOOP, true));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_VIBRATE, intent.getBooleanExtra(PlanadayAlarmAudioService.EXTRA_VIBRATE, true));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_MUSIC_POLICY, intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_MUSIC_POLICY));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_DUCK_LEVEL, intent.getFloatExtra(PlanadayAlarmAudioService.EXTRA_DUCK_LEVEL, 0.25f));
            svc.putExtra(PlanadayAlarmAudioService.EXTRA_AUTO_RESUME, intent.getBooleanExtra(PlanadayAlarmAudioService.EXTRA_AUTO_RESUME, true));
            ContextCompat.startForegroundService(context, svc);
            PlanadayAlarmAudioPlugin.dispatchAlarmEvent(alertId, "fired");
        }
    }
}
