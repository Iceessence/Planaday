package com.dayplana.planner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Registers the eligible alarms again after a restart, app update, clock change or exact-alarm permission change,
 * without waiting for the WebView. Deleted and disabled alarms stay out because the ledger holds them as inactive.
 */
public class PlanadayAlarmBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null) return;
        switch (action) {
            case Intent.ACTION_BOOT_COMPLETED:
                PlanadayAlarmScheduler.rearm(context, true, true);
                break;
            case Intent.ACTION_TIMEZONE_CHANGED:
                PlanadayAlarmScheduler.rearm(context, true, false);
                break;
            case Intent.ACTION_MY_PACKAGE_REPLACED:
            case Intent.ACTION_TIME_CHANGED:
            case "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED":
                PlanadayAlarmScheduler.rearm(context, false, false);
                break;
            default:
                break;
        }
    }
}
