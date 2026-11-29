package com.dayplana.planner;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Native Android Chronometer plugin for Planaday timers & stopwatches.
 * Uses Android's native NotificationCompat chronometer (setUsesChronometer + setChronometerCountDown)
 * so elapsed/remaining time ticks continuously at OS level with zero JS polling and minimal battery drain,
 * supporting multiple simultaneous timers/stopwatches and lock-screen action buttons.
 */
@CapacitorPlugin(name = "PlanadayChronometer")
public class PlanadayChronometerPlugin extends Plugin {
    public static final String CHANNEL_ID = "planaday_chronometer";
    public static final String ACTION_CHRONO = "com.dayplana.planner.CHRONO_ACTION";
    public static final String EXTRA_ID = "chrono_id";
    public static final String EXTRA_KIND = "chrono_kind";
    public static final String EXTRA_ACTION = "chrono_action";
    public static final String EXTRA_LINKED_ID = "chrono_linked_id";

    private static volatile PlanadayChronometerPlugin activeInstance = null;
    private static final ConcurrentLinkedQueue<JSObject> pendingActions = new ConcurrentLinkedQueue<>();

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        ensureChannel(getContext());
        if (getActivity() != null) {
            forwardLaunchIntentIfChrono(getActivity().getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        forwardLaunchIntentIfChrono(intent);
    }

    private void forwardLaunchIntentIfChrono(Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra(EXTRA_ID);
        String action = intent.getStringExtra(EXTRA_ACTION);
        if (id == null || id.isEmpty() || !"open".equals(action)) return;
        String kind = intent.getStringExtra(EXTRA_KIND);
        String linkedId = intent.getStringExtra(EXTRA_LINKED_ID);
        intent.removeExtra(EXTRA_ACTION);
        dispatchNativeAction(getContext(), id, kind == null ? "timer" : kind, "open", linkedId);
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static int notificationIdForKey(String key) {
        int h = key == null ? 0 : key.hashCode();
        int positive = h == Integer.MIN_VALUE ? 0 : Math.abs(h);
        return 920000 + (positive % 60000);
    }

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;
        NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Planaday Live Timers & Stopwatches",
                NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Live ticking timer and stopwatch controls visible on your lock screen without sound spam.");
        ch.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        ch.enableVibration(false);
        ch.setSound(null, null);
        nm.createNotificationChannel(ch);
    }

    @PluginMethod
    public void upsertChronometer(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.trim().isEmpty()) {
            call.reject("Missing chronometer id");
            return;
        }
        String kind = call.getString("kind", "timer");
        String title = call.getString("title", "Planaday Timer");
        String body = call.getString("body", "");
        String subText = call.getString("subText", "");
        String linkedRecordId = call.getString("linkedRecordId", "");
        boolean running = Boolean.TRUE.equals(call.getBoolean("running", true));
        boolean countDown = Boolean.TRUE.equals(call.getBoolean("countDown", "timer".equals(kind)));
        boolean ongoing = Boolean.TRUE.equals(call.getBoolean("ongoing", true));
        Long baseEpochMs = call.getLong("baseEpochMs");
        if (baseEpochMs == null) {
            baseEpochMs = System.currentTimeMillis();
        }

        List<String> actions = new ArrayList<>();
        JSArray arr = call.getArray("actions");
        if (arr != null) {
            JSONArray raw = arr;
            for (int i = 0; i < raw.length() && actions.size() < 3; i++) {
                String a = raw.optString(i, "");
                if (!a.isEmpty()) actions.add(a);
            }
        }
        if (actions.isEmpty()) {
            if ("stopwatch".equals(kind)) {
                actions.add("pause_resume");
                actions.add("lap");
                actions.add("reset");
            } else {
                actions.add("pause_resume");
                actions.add("add_1m");
                actions.add("stop");
            }
        }

        Context ctx = getContext();
        ensureChannel(ctx);
        int notifId = notificationIdForKey(id);

        Intent openIntent = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (openIntent == null) {
            openIntent = new Intent(ctx, MainActivity.class);
        }
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra(EXTRA_ID, id);
        openIntent.putExtra(EXTRA_KIND, kind);
        openIntent.putExtra(EXTRA_ACTION, "open");
        if (linkedRecordId != null && !linkedRecordId.isEmpty()) {
            openIntent.putExtra(EXTRA_LINKED_ID, linkedRecordId);
        }

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent contentPi = PendingIntent.getActivity(ctx, notifId, openIntent, piFlags);

        int iconRes = ctx.getApplicationInfo().icon;
        if (iconRes == 0) {
            iconRes = android.R.drawable.ic_lock_idle_alarm;
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(iconRes)
                .setContentTitle(title)
                .setContentText(body)
                .setContentIntent(contentPi)
                .setOngoing(ongoing)
                .setAutoCancel(!ongoing)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setColor(0xFFA97434)
                .setStyle(new NotificationCompat.BigTextStyle()
                        .setBigContentTitle(title)
                        .bigText(body));

        if (subText != null && !subText.isEmpty()) {
            builder.setSubText(subText);
        }

        if (running) {
            builder.setShowWhen(true)
                    .setWhen(baseEpochMs)
                    .setUsesChronometer(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                builder.setChronometerCountDown(countDown);
            }
        } else {
            builder.setUsesChronometer(false)
                    .setShowWhen(false);
        }

        for (int i = 0; i < actions.size(); i++) {
            String act = actions.get(i);
            String label = labelForAction(act, running);
            PendingIntent actPi = buildActionPendingIntent(ctx, notifId * 10 + i + 1, id, kind, act, linkedRecordId, piFlags);
            builder.addAction(0, label, actPi);
        }

        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                nm.notify(notifId, builder.build());
            } catch (SecurityException se) {
                call.reject("Notification permission denied: " + se.getMessage());
                return;
            }
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("notificationId", notifId);
        call.resolve(res);
    }

    @PluginMethod
    public void cancelChronometer(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.trim().isEmpty()) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        cancelByKey(getContext(), id);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void drainPendingActions(PluginCall call) {
        JSArray out = new JSArray();
        JSObject item;
        while ((item = pendingActions.poll()) != null) {
            out.put(item);
        }
        JSObject res = new JSObject();
        res.put("actions", out);
        call.resolve(res);
    }

    public static void cancelByKey(Context ctx, String id) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && id != null) {
            nm.cancel(notificationIdForKey(id));
        }
    }

    public static void dispatchNativeAction(Context ctx, String id, String kind, String action, String linkedRecordId) {
        if ("stop".equals(action)) {
            cancelByKey(ctx, id);
        }
        JSObject ev = new JSObject();
        ev.put("id", id);
        ev.put("kind", kind);
        ev.put("action", action);
        if (linkedRecordId != null && !linkedRecordId.isEmpty()) {
            ev.put("linkedRecordId", linkedRecordId);
        }
        ev.put("timestampMs", System.currentTimeMillis());

        PlanadayChronometerPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("chronometerAction", ev, true);
        } else {
            pendingActions.add(ev);
        }
    }

    private static PendingIntent buildActionPendingIntent(
            Context ctx,
            int requestCode,
            String id,
            String kind,
            String action,
            String linkedRecordId,
            int piFlags
    ) {
        if ("open".equals(action)) {
            Intent openIntent = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (openIntent == null) openIntent = new Intent(ctx, MainActivity.class);
            openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            openIntent.putExtra(EXTRA_ID, id);
            openIntent.putExtra(EXTRA_KIND, kind);
            openIntent.putExtra(EXTRA_ACTION, "open");
            if (linkedRecordId != null && !linkedRecordId.isEmpty()) {
                openIntent.putExtra(EXTRA_LINKED_ID, linkedRecordId);
            }
            return PendingIntent.getActivity(ctx, requestCode, openIntent, piFlags);
        }
        Intent intent = new Intent(ctx, PlanadayChronometerReceiver.class);
        intent.setAction(ACTION_CHRONO);
        intent.putExtra(EXTRA_ID, id);
        intent.putExtra(EXTRA_KIND, kind);
        intent.putExtra(EXTRA_ACTION, action);
        if (linkedRecordId != null && !linkedRecordId.isEmpty()) {
            intent.putExtra(EXTRA_LINKED_ID, linkedRecordId);
        }
        return PendingIntent.getBroadcast(ctx, requestCode, intent, piFlags);
    }

    private static String labelForAction(String action, boolean running) {
        switch (action) {
            case "pause_resume":
                return running ? "Pause" : "Resume";
            case "stop":
                return "Stop";
            case "reset":
                return "Reset";
            case "lap":
                return "Lap";
            case "add_1m":
                return "+1m";
            case "sub_1m":
                return "-1m";
            case "restart":
                return "Restart";
            case "open":
                return "Open";
            default:
                return action;
        }
    }
}
