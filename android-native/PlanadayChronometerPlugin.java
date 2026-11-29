package com.dayplana.planner;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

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
import java.util.Locale;

/**
 * Upgraded Native Android Chronometer plugin for Planaday timers, Pomodoros, intervals & stopwatches.
 * - Uses native Android <Chronometer> inside custom DecoratedCustomViewStyle RemoteViews for large,
 *   ultra-readable continuously ticking digits (24sp compact / 38sp expanded) with ZERO 1s JS polling!
 * - Supports MM:SS, HH:MM:SS, and multi-day (Xd HH:MM:SS) display, countdown progress bars,
 *   stopwatch lap count & latest lap duration, configurable quick-add increments, individual vs
 *   grouped timer notifications, lock-screen visibility, and direct action buttons.
 */
@CapacitorPlugin(name = "PlanadayChronometer")
public class PlanadayChronometerPlugin extends Plugin {
    public static final String CHANNEL_ID = "planaday_chronometer";
    public static final String GROUP_KEY_TIMERS = "com.dayplana.planner.GROUP_TIMERS";
    public static final int GROUP_SUMMARY_ID = 929999;

    public static final String ACTION_CHRONO = "com.dayplana.planner.CHRONO_ACTION";
    public static final String EXTRA_ID = "chrono_id";
    public static final String EXTRA_KIND = "chrono_kind";
    public static final String EXTRA_ACTION = "chrono_action";
    public static final String EXTRA_LINKED_ID = "chrono_linked_id";
    public static final String EXTRA_DELTA_SEC = "chrono_delta_sec";

    private static volatile PlanadayChronometerPlugin activeInstance = null;
    private static final String ACTION_PREFS = "planaday_chronometer_actions";
    private static final String ACTION_QUEUE = "pending_actions";
    private static final Object ACTION_LOCK = new Object();

    private static JSONArray readActions(SharedPreferences prefs) {
        try {
            return new JSONArray(prefs.getString(ACTION_QUEUE, "[]"));
        } catch (Exception invalid) {
            return new JSONArray();
        }
    }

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
        dispatchNativeAction(getContext(), id, kind == null ? "timer" : kind, "open", linkedId, 0);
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
        return 920000 + (positive % 9000);
    }

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Planaday Live Timers & Stopwatches",
                NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Large live ticking timer, Pomodoro, and stopwatch controls visible on your lock screen.");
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
        boolean liveTimeEnabled = Boolean.TRUE.equals(call.getBoolean("liveTimeEnabled", true));
        boolean useCustomLayout = Boolean.TRUE.equals(call.getBoolean("useCustomLayout", true));
        boolean showProgressBar = Boolean.TRUE.equals(call.getBoolean("showProgressBar", true));
        boolean lockScreenVisible = Boolean.TRUE.equals(call.getBoolean("lockScreenVisible", true));
        boolean grouped = "grouped".equals(call.getString("groupMode", "individual"));
        int quickAddSec = Math.max(5, call.getInt("quickAddSec", 60));
        int progressMax = Math.max(0, call.getInt("progressMaxSec", 0));
        int progressCur = Math.max(0, call.getInt("progressElapsedSec", 0));
        int lapCount = Math.max(0, call.getInt("lapCount", 0));
        String lastLapText = call.getString("lastLapText", "");
        String staticTimeLabel = call.getString("staticTimeLabel", "");

        Long baseEpochMs = call.getLong("baseEpochMs");
        if (baseEpochMs == null) baseEpochMs = System.currentTimeMillis();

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
                actions.add("add_quick");
                actions.add("stop");
            }
        }

        Context ctx = getContext();
        ensureChannel(ctx);
        int notifId = notificationIdForKey(id);

        Intent openIntent = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (openIntent == null) openIntent = new Intent(ctx, MainActivity.class);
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
        if (iconRes == 0) iconRes = android.R.drawable.ic_lock_idle_alarm;

        long nowMs = System.currentTimeMillis();
        long deltaMs = Math.abs(baseEpochMs - nowMs);
        boolean isMultiDay = deltaMs >= 86400_000L;
        long elapsedBase = SystemClock.elapsedRealtime() + (baseEpochMs - nowMs);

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
                .setVisibility(lockScreenVisible ? NotificationCompat.VISIBILITY_PUBLIC : NotificationCompat.VISIBILITY_PRIVATE)
                .setColor(0xFFA97434);

        if (subText != null && !subText.isEmpty()) {
            builder.setSubText(subText);
        }
        if (grouped) {
            builder.setGroup(GROUP_KEY_TIMERS);
        }

        // Attach large, high-legibility custom RemoteViews layout with native OS <Chronometer>
        int compactLayoutId = ctx.getResources().getIdentifier("planaday_chrono_compact", "layout", ctx.getPackageName());
        int expandedLayoutId = ctx.getResources().getIdentifier("planaday_chrono_expanded", "layout", ctx.getPackageName());

        if (useCustomLayout && compactLayoutId != 0 && expandedLayoutId != 0) {
            RemoteViews compact = new RemoteViews(ctx.getPackageName(), compactLayoutId);
            RemoteViews expanded = new RemoteViews(ctx.getPackageName(), expandedLayoutId);
            populateCustomViews(
                    ctx, compact, expanded,
                    title, body, subText,
                    running, countDown, liveTimeEnabled, isMultiDay, elapsedBase,
                    staticTimeLabel, deltaMs,
                    showProgressBar && countDown && progressMax > 0,
                    progressMax, progressCur,
                    lapCount, lastLapText
            );
            builder.setStyle(new NotificationCompat.DecoratedCustomViewStyle())
                    .setCustomContentView(compact)
                    .setCustomBigContentView(expanded);
        } else {
            builder.setStyle(new NotificationCompat.BigTextStyle()
                    .setBigContentTitle(title)
                    .bigText(body));
            if (running && liveTimeEnabled && !isMultiDay) {
                builder.setShowWhen(true)
                        .setWhen(baseEpochMs)
                        .setUsesChronometer(true);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    builder.setChronometerCountDown(countDown);
                }
            } else {
                builder.setUsesChronometer(false).setShowWhen(false);
            }
            if (showProgressBar && countDown && progressMax > 0) {
                builder.setProgress(progressMax, Math.min(progressMax, progressCur), false);
            }
        }

        for (int i = 0; i < actions.size(); i++) {
            String act = actions.get(i);
            int deltaForAct = 0;
            if ("add_quick".equals(act)) deltaForAct = quickAddSec;
            else if ("sub_quick".equals(act)) deltaForAct = -quickAddSec;
            else if ("add_1m".equals(act)) deltaForAct = 60;
            else if ("sub_1m".equals(act)) deltaForAct = -60;
            String label = labelForAction(act, running, quickAddSec);
            PendingIntent actPi = buildActionPendingIntent(ctx, notifId * 10 + i + 1, id, kind, act, linkedRecordId, deltaForAct, piFlags);
            builder.addAction(0, label, actPi);
        }

        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                nm.notify(notifId, builder.build());
                if (grouped) {
                    NotificationCompat.Builder summary = new NotificationCompat.Builder(ctx, CHANNEL_ID)
                            .setSmallIcon(iconRes)
                            .setContentTitle("Planaday Active Timers")
                            .setContentText("Expand to control your running timers & stopwatches")
                            .setGroup(GROUP_KEY_TIMERS)
                            .setGroupSummary(true)
                            .setOngoing(true)
                            .setOnlyAlertOnce(true)
                            .setPriority(NotificationCompat.PRIORITY_LOW)
                            .setVisibility(lockScreenVisible ? NotificationCompat.VISIBILITY_PUBLIC : NotificationCompat.VISIBILITY_PRIVATE);
                    nm.notify(GROUP_SUMMARY_ID, summary.build());
                }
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

    private void populateCustomViews(
            Context ctx,
            RemoteViews compact,
            RemoteViews expanded,
            String title,
            String body,
            String subText,
            boolean running,
            boolean countDown,
            boolean liveTimeEnabled,
            boolean isMultiDay,
            long elapsedBase,
            String staticTimeLabel,
            long deltaMs,
            boolean hasProgress,
            int progressMax,
            int progressCur,
            int lapCount,
            String lastLapText
    ) {
        String pkg = ctx.getPackageName();
        int idTitle = ctx.getResources().getIdentifier("chrono_title", "id", pkg);
        int idSubtitle = ctx.getResources().getIdentifier("chrono_subtitle", "id", pkg);
        int idChrono = ctx.getResources().getIdentifier("chrono_meter", "id", pkg);
        int idStaticTime = ctx.getResources().getIdentifier("chrono_static_time", "id", pkg);
        int idProgress = ctx.getResources().getIdentifier("chrono_progress", "id", pkg);
        int idLapBadge = ctx.getResources().getIdentifier("chrono_lap_badge", "id", pkg);

        String fallbackFormatted = (staticTimeLabel != null && !staticTimeLabel.isEmpty())
                ? staticTimeLabel
                : formatDurationHuman(deltaMs);
        boolean useLiveWidget = running && liveTimeEnabled && !isMultiDay;

        for (RemoteViews rv : new RemoteViews[]{compact, expanded}) {
            if (idTitle != 0) rv.setTextViewText(idTitle, title);
            if (idSubtitle != 0) {
                String sub = (body != null && !body.isEmpty()) ? body : (subText != null ? subText : "");
                rv.setTextViewText(idSubtitle, sub);
            }
            if (idChrono != 0 && idStaticTime != 0) {
                if (useLiveWidget) {
                    rv.setViewVisibility(idChrono, View.VISIBLE);
                    rv.setViewVisibility(idStaticTime, View.GONE);
                    rv.setChronometer(idChrono, elapsedBase, null, true);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        rv.setChronometerCountDown(idChrono, countDown);
                    }
                } else {
                    rv.setViewVisibility(idChrono, View.GONE);
                    rv.setViewVisibility(idStaticTime, View.VISIBLE);
                    rv.setTextViewText(idStaticTime, fallbackFormatted);
                }
            }
        }

        if (idProgress != 0) {
            if (hasProgress) {
                expanded.setViewVisibility(idProgress, View.VISIBLE);
                expanded.setProgressBar(idProgress, progressMax, Math.min(progressMax, progressCur), false);
            } else {
                expanded.setViewVisibility(idProgress, View.GONE);
            }
        }
        if (idLapBadge != 0) {
            if (lapCount > 0) {
                String lapStr = "Laps: " + lapCount + (lastLapText != null && !lastLapText.isEmpty() ? "  •  Last: " + lastLapText : "");
                expanded.setViewVisibility(idLapBadge, View.VISIBLE);
                expanded.setTextViewText(idLapBadge, lapStr);
            } else {
                expanded.setViewVisibility(idLapBadge, View.GONE);
            }
        }
    }

    private static String formatDurationHuman(long ms) {
        long totalSec = Math.max(0L, ms / 1000L);
        long days = totalSec / 86400L;
        long hrs = (totalSec % 86400L) / 3600L;
        long mins = (totalSec % 3600L) / 60L;
        long secs = totalSec % 60L;
        if (days > 0) {
            return String.format(Locale.US, "%dd %02d:%02d:%02d", days, hrs, mins, secs);
        }
        if (hrs > 0) {
            return String.format(Locale.US, "%02d:%02d:%02d", hrs, mins, secs);
        }
        return String.format(Locale.US, "%02d:%02d", mins, secs);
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
    public void cancelGroupSummary(PluginCall call) {
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(GROUP_SUMMARY_ID);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void drainPendingActions(PluginCall call) {
        JSArray out = new JSArray();
        synchronized (ACTION_LOCK) {
            SharedPreferences prefs = getContext().getSharedPreferences(ACTION_PREFS, Context.MODE_PRIVATE);
            JSONArray actions = readActions(prefs);
            if (!prefs.edit().remove(ACTION_QUEUE).commit()) {
                call.reject("Could not drain the saved chronometer actions.");
                return;
            }
            for (int index = 0; index < actions.length(); index++) {
                out.put(actions.optJSONObject(index));
            }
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

    public static void dispatchNativeAction(Context ctx, String id, String kind, String action, String linkedRecordId, int deltaSec) {
        if ("stop".equals(action)) {
            cancelByKey(ctx, id);
        }
        JSObject ev = new JSObject();
        ev.put("id", id);
        ev.put("kind", kind);
        ev.put("action", action);
        if (deltaSec != 0) ev.put("deltaSec", deltaSec);
        if (linkedRecordId != null && !linkedRecordId.isEmpty()) {
            ev.put("linkedRecordId", linkedRecordId);
        }
        ev.put("timestampMs", System.currentTimeMillis());

        PlanadayChronometerPlugin inst = activeInstance;
        if (inst != null && inst.getBridge() != null) {
            inst.notifyListeners("chronometerAction", ev, true);
        } else {
            synchronized (ACTION_LOCK) {
                SharedPreferences prefs = ctx.getSharedPreferences(ACTION_PREFS, Context.MODE_PRIVATE);
                JSONArray actions = readActions(prefs);
                JSONArray bounded = new JSONArray();
                for (int index = Math.max(0, actions.length() - 127); index < actions.length(); index++) {
                    bounded.put(actions.optJSONObject(index));
                }
                bounded.put(ev);
                prefs.edit().putString(ACTION_QUEUE, bounded.toString()).commit();
            }
        }
    }

    private static PendingIntent buildActionPendingIntent(
            Context ctx,
            int requestCode,
            String id,
            String kind,
            String action,
            String linkedRecordId,
            int deltaSec,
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
        if (deltaSec != 0) intent.putExtra(EXTRA_DELTA_SEC, deltaSec);
        if (linkedRecordId != null && !linkedRecordId.isEmpty()) {
            intent.putExtra(EXTRA_LINKED_ID, linkedRecordId);
        }
        return PendingIntent.getBroadcast(ctx, requestCode, intent, piFlags);
    }

    private static String formatQuickLabel(String prefix, int sec) {
        if (sec >= 60 && sec % 60 == 0) return prefix + (sec / 60) + "m";
        return prefix + sec + "s";
    }

    private static String labelForAction(String action, boolean running, int quickAddSec) {
        switch (action) {
            case "pause_resume":
                return running ? "Pause" : "Resume";
            case "stop":
                return "Stop";
            case "reset":
                return "Reset";
            case "lap":
                return "Lap";
            case "add_quick":
                return formatQuickLabel("+", quickAddSec);
            case "sub_quick":
                return formatQuickLabel("-", quickAddSec);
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
