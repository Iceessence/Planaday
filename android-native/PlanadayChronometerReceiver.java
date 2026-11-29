package com.dayplana.planner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Receives lock-screen & notification-shade action taps for Planaday live timers and stopwatches,
 * forwarding configurable quick-add/subtract increments (deltaSec) to PlanadayChronometerPlugin.
 */
public class PlanadayChronometerReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra(PlanadayChronometerPlugin.EXTRA_ID);
        String kind = intent.getStringExtra(PlanadayChronometerPlugin.EXTRA_KIND);
        String action = intent.getStringExtra(PlanadayChronometerPlugin.EXTRA_ACTION);
        String linkedId = intent.getStringExtra(PlanadayChronometerPlugin.EXTRA_LINKED_ID);
        int deltaSec = intent.getIntExtra(PlanadayChronometerPlugin.EXTRA_DELTA_SEC, 0);
        if (id == null || action == null) return;
        PlanadayChronometerPlugin.dispatchNativeAction(
                context.getApplicationContext(),
                id,
                kind == null ? "timer" : kind,
                action,
                linkedId,
                deltaSec
        );
    }
}
