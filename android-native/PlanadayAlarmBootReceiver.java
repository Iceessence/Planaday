package com.dayplana.planner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Registers the eligible alarms and countdown timers again after a restart, app update, clock change, timezone change
 * or exact-alarm permission change, without waiting for the WebView. Deleted and disabled alarms stay out because the
 * ledger holds them as inactive.
 */
public class PlanadayAlarmBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null) return;
        switch (action) {
            case Intent.ACTION_BOOT_COMPLETED:
            case "android.intent.action.QUICKBOOT_POWERON":
                PlanadayAlarmScheduler.rearm(context, true, true, "boot");
                break;
            case Intent.ACTION_TIMEZONE_CHANGED:
                PlanadayAlarmScheduler.rearm(context, true, false, "timezone_changed");
                break;
            case Intent.ACTION_MY_PACKAGE_REPLACED:
                PlanadayAlarmScheduler.rearm(context, false, false, "package_replaced");
                break;
            case Intent.ACTION_TIME_CHANGED:
                PlanadayAlarmScheduler.rearm(context, false, false, "time_changed");
                break;
            case "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED":
                PlanadayAlarmScheduler.rearm(context, false, false, "exact_alarm_permission_changed");
                break;
            default:
                break;
        }
    }
}
