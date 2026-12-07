package com.dayplana.planner;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Native Android manager for:
 *  1. Silent grouped rolling upcoming-alarm overview notifications (default 12-hour window) with per-occurrence
 *     "Skip this one" actions that run even while the WebView is closed.
 *  2. Optional independent individual pre-alarm advance reminders (canceled immediately on fire, dismiss, snooze,
 *     skip, edit, disable, delete, or reboot).
 *  3. Cleanup of legacy Capacitor LocalNotifications alarm status slot (910004) so stale "Rings in 15m" banners
 *     never linger after an alarm fires or is dismissed.
 *  4. Silent notifications for alarms the user pinned to notifications (Prompt 2.4.1A1), with View alarm, Skip this one
 *     and Unpin. A ring shown by a pinned notification is left out of the upcoming overview.
 *
 * Uses a dedicated notification group strictly separate from PlanadayAlarmAudioService.ACTIVE_ALERT_GROUP so active
 * ringing full-screen alerts are never folded into or suppressed by informational upcoming notifications.
 */
final class PlanadayUpcomingAlarmNotifier {
    /** Legacy JS LocalNotifications slot (PERSISTENT_SLOT_IDS.alarm) canceled on every lifecycle transition. */
    static final int LEGACY_STATUS_ALARM_ID = 910004;
    static final int SUMMARY_NOTIFICATION_ID = 931000;
    static final int CHILD_ID_BASE = 931100;
    static final int CHILD_ID_RANGE = 8800; // 931100..939899
    static final int ADVANCE_ID_BASE = 930100;
    static final int ADVANCE_ID_RANGE = 900; // 930100..930999
    static final int MAX_CHILD_NOTIFICATIONS = 20;
    /** Prompt 2.4.1A1: pinned alarm notifications 939911..939914 under group summary 939910. */
    static final int PINNED_SUMMARY_ID = 939910;
    static final int PINNED_ID_BASE = 939911;
    static final int MAX_PINNED_NOTIFICATIONS = 4;
    static final String GROUP_PINNED_ALARMS = "com.dayplana.planner.PINNED_ALARMS";

    static final String GROUP_UPCOMING_ALARMS = "com.dayplana.planner.UPCOMING_ALARMS";
    static final String STATUS_CHANNEL_ID = "planaday_status";

    private static final String EXTRA_NOTIF_ALARM_ID = "planaday_alarm_id";
    private static final String EXTRA_NOTIF_OCCURRENCE = "planaday_occurrence";
    private static final String EXTRA_NOTIF_LOCAL_KEY = "planaday_local_key";
    private static final String EXTRA_NOTIF_REVISION = "planaday_revision";
    private static final String EXTRA_NOTIF_KIND = "planaday_notif_kind";
    private static final int REFRESH_REQ_CODE = 939901;

    private PlanadayUpcomingAlarmNotifier() {}

    static void ensureStatusChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(STATUS_CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(
                STATUS_CHANNEL_ID,
                "Live Status & Upcoming Alarms",
                NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Silent informational notifications for upcoming alarms and live status. Never plays alarm sound.");
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    static boolean canPostNotifications(Context context) {
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(context, "android.permission.POST_NOTIFICATIONS")
                    != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    static int childNotificationId(String alarmId, String localKey) {
        return CHILD_ID_BASE + positiveMod((alarmId + "|" + localKey).hashCode(), CHILD_ID_RANGE);
    }

    static int advanceNotificationId(String alarmId, long occAtMs) {
        return ADVANCE_ID_BASE + positiveMod((alarmId + "|adv|" + occAtMs).hashCode(), ADVANCE_ID_RANGE);
    }

    private static int positiveMod(int hash, int range) {
        return (hash == Integer.MIN_VALUE ? 0 : Math.abs(hash)) % range;
    }

    /** Immediately clears legacy slot 910004 plus any advance/child notification for one occurrence. */
    static void cancelForOccurrence(Context context, String alarmId, long occAtMs) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.cancel(LEGACY_STATUS_ALARM_ID);
        if (alarmId == null || alarmId.isEmpty()) return;
        if (occAtMs > 0L) nm.cancel(advanceNotificationId(alarmId, occAtMs));
        try {
            StatusBarNotification[] active = nm.getActiveNotifications();
            if (active == null) return;
            for (StatusBarNotification sbn : active) {
                int id = sbn.getId();
                boolean inAdvance = id >= ADVANCE_ID_BASE && id < ADVANCE_ID_BASE + ADVANCE_ID_RANGE;
                boolean inChild = id >= CHILD_ID_BASE && id < CHILD_ID_BASE + CHILD_ID_RANGE;
                if (!inAdvance && !inChild) continue;
                Bundle extras = sbn.getNotification() != null ? sbn.getNotification().extras : null;
                if (extras == null) continue;
                if (!alarmId.equals(extras.getString(EXTRA_NOTIF_ALARM_ID))) continue;
                long nOcc = extras.getLong(EXTRA_NOTIF_OCCURRENCE, 0L);
                if (occAtMs <= 0L || nOcc == occAtMs) {
                    nm.cancel(id);
                }
            }
        } catch (RuntimeException ignored) {
            // Some restricted device states may refuse getActiveNotifications().
        }
    }

    /** Immediately clears legacy slot 910004 plus all advance & upcoming child notifications for an alarm. */
    static void cancelForAlarm(Context context, String alarmId) {
        cancelForOccurrence(context, alarmId, 0L);
    }

    /**
     * Reconciles posted pinned, upcoming and advance notifications against the durable ledger and schedules the next
     * boundary refresh. Runs after every schedule change, ring, snooze, dismiss, skip, unpin, boot and app update.
     */
    static void refresh(Context context, PlanadayAlarmLedger ledger, long nowMs) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.cancel(LEGACY_STATUS_ALARM_ID);

        // Always purge any stale advance-reminder notifications whose alarm/occurrence is no longer eligible.
        purgeStaleAdvanceReminders(nm, ledger, nowMs);

        // A ring shown by a pinned notification is left out of the upcoming overview, so it is never shown twice.
        Set<String> pinnedRings = new HashSet<>();
        long pinnedNext = refreshPinned(context, nm, ledger, nowMs, pinnedRings);
        long upcomingNext = refreshUpcomingOverview(context, nm, ledger, nowMs, pinnedRings);
        long next = pinnedNext <= 0L ? upcomingNext : upcomingNext <= 0L ? pinnedNext : Math.min(pinnedNext, upcomingNext);
        scheduleNextRefresh(context, next);
    }

    /** True when Android and the planner both allow Planaday's silent status notifications on this device. */
    static boolean pinnedNotificationsAllowed(Context context, PlanadayAlarmLedger.UpcomingConfig cfg) {
        return (cfg == null || cfg.notificationsEnabled) && canPostNotifications(context);
    }

    /**
     * Prompt 2.4.1A1 (OWNER-FIX-05): one silent notification per pinned alarm, at most MAX_PINNED_NOTIFICATIONS, grouped
     * under a summary that lists every pinned alarm and opens the full pinned list. Each shows the next ring, counts
     * down live within a day of it, and offers View alarm, Skip this one and Unpin. Returns the next refresh instant.
     */
    private static long refreshPinned(Context context, NotificationManager nm, PlanadayAlarmLedger ledger, long nowMs,
            Set<String> shownRings) {
        PlanadayAlarmLedger.UpcomingConfig cfg = ledger.upcomingConfig;
        List<PlanadayAlarmLedger.UpcomingItem> items = ledger.computePinned(nowMs);
        if (items.isEmpty() || !pinnedNotificationsAllowed(context, cfg)) {
            cancelAllPinned(nm);
            return 0L;
        }
        ensureStatusChannel(context);
        boolean privateMode = cfg != null && cfg.privacyPrivate;
        boolean use24 = cfg != null && cfg.use24Hour;
        boolean showSkip = cfg == null || cfg.showActions;
        boolean grouped = items.size() > 1;
        int icon = smallIcon(context);
        int limit = Math.min(items.size(), MAX_PINNED_NOTIFICATIONS);
        for (int i = 0; i < limit; i++) {
            PlanadayAlarmLedger.UpcomingItem item = items.get(i);
            shownRings.add(item.alarmId + "|" + item.atMs);
            String timeText = formatClock(item.atMs, use24);
            String dayTag = dayLabel(item.atMs, nowMs);
            String day = dayTag.isEmpty() ? "Today" : dayTag;
            boolean countdown = item.atMs - nowMs <= PlanadayAlarmLedger.PIN_COUNTDOWN_MS;
            String title = privateMode
                    ? (item.snoozed ? "Snoozed alarm · " : "Pinned alarm · ") + timeText
                    : (item.snoozed ? "Snoozed: " : "") + item.title + " · " + timeText;
            StringBuilder body = new StringBuilder(day);
            if (!privateMode && item.repeatSummary != null && !item.repeatSummary.isEmpty()) body.append(" · ").append(item.repeatSummary);
            if (!countdown) body.append(" · Rings ").append(formatCountdown(item.atMs - nowMs));

            Notification publicVersion = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                    .setSmallIcon(icon)
                    .setContentTitle("Pinned alarm · " + timeText)
                    .setContentText(day)
                    .setSilent(true)
                    .setCategory(NotificationCompat.CATEGORY_STATUS)
                    .build();

            Bundle extras = new Bundle();
            extras.putString(EXTRA_NOTIF_ALARM_ID, item.alarmId);
            extras.putLong(EXTRA_NOTIF_OCCURRENCE, item.atMs);
            extras.putString(EXTRA_NOTIF_LOCAL_KEY, item.localKey);
            extras.putString(EXTRA_NOTIF_REVISION, item.revision);
            extras.putString(EXTRA_NOTIF_KIND, "pinned");

            int id = PINNED_ID_BASE + i;
            PendingIntent view = openAlarmIntent(context, id, item.alarmId);
            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                    .setSmallIcon(icon)
                    .setContentTitle(title)
                    .setContentText(body.toString())
                    .setSubText("Pinned")
                    .setWhen(item.atMs)
                    .setShowWhen(true)
                    .setUsesChronometer(countdown)
                    .setChronometerCountDown(countdown)
                    .setSortKey(String.format(Locale.US, "%015d_%s", item.atMs, item.alarmId))
                    .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
                    .setSilent(true)
                    .setOnlyAlertOnce(true)
                    // Kept out of "Clear all". Android may still let the user swipe it away; the deleteIntent records
                    // that, and the pin returns for the following ring.
                    .setOngoing(true)
                    .setAutoCancel(false)
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setCategory(NotificationCompat.CATEGORY_STATUS)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(publicVersion)
                    .setContentIntent(view)
                    .setDeleteIntent(dismissPinIntent(context, item.alarmId, item.atMs))
                    .addExtras(extras)
                    .addAction(android.R.drawable.ic_menu_view, "View alarm", view);
            if (grouped) builder.setGroup(GROUP_PINNED_ALARMS);
            if (showSkip) {
                builder.addAction(android.R.drawable.ic_media_next, "Skip this one",
                        skipOccurrenceIntent(context, item.alarmId, item.localKey, item.atMs, item.revision));
            }
            builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Unpin", unpinIntent(context, item.alarmId));
            try {
                nm.notify(id, builder.build());
            } catch (RuntimeException ignored) {}
        }
        for (int i = limit; i < MAX_PINNED_NOTIFICATIONS; i++) nm.cancel(PINNED_ID_BASE + i);

        if (!grouped) {
            nm.cancel(PINNED_SUMMARY_ID);
        } else {
            int count = items.size();
            NotificationCompat.InboxStyle inbox = new NotificationCompat.InboxStyle()
                    .setBigContentTitle(count + " pinned alarms");
            for (int i = 0; i < Math.min(count, 6); i++) {
                PlanadayAlarmLedger.UpcomingItem item = items.get(i);
                String d = dayLabel(item.atMs, nowMs);
                inbox.addLine((d.isEmpty() ? "" : d + " ") + formatClock(item.atMs, use24)
                        + (privateMode ? " — Pinned alarm" : " — " + item.title));
            }
            String more = count > limit ? "+" + (count - limit) + " more · Tap to see all pinned alarms" : "Tap to see all pinned alarms";
            inbox.setSummaryText(more);
            Notification publicSummary = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                    .setSmallIcon(icon)
                    .setContentTitle(count + " pinned alarms")
                    .setSilent(true)
                    .setCategory(NotificationCompat.CATEGORY_STATUS)
                    .build();
            NotificationCompat.Builder summary = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                    .setSmallIcon(icon)
                    .setContentTitle(count + " pinned alarms")
                    .setContentText(more)
                    .setStyle(inbox)
                    .setNumber(count)
                    .setGroup(GROUP_PINNED_ALARMS)
                    .setGroupSummary(true)
                    .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
                    .setSilent(true)
                    .setOnlyAlertOnce(true)
                    .setOngoing(true)
                    .setAutoCancel(false)
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setCategory(NotificationCompat.CATEGORY_STATUS)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(publicSummary)
                    .setContentIntent(openPinnedListIntent(context));
            try {
                nm.notify(PINNED_SUMMARY_ID, summary.build());
            } catch (RuntimeException ignored) {}
        }
        return ledger.nextPinnedTransitionMs(nowMs);
    }

    private static void cancelAllPinned(NotificationManager nm) {
        nm.cancel(PINNED_SUMMARY_ID);
        for (int i = 0; i < MAX_PINNED_NOTIFICATIONS; i++) nm.cancel(PINNED_ID_BASE + i);
    }

    /** The rolling upcoming-alarm overview. Returns the next refresh instant, or 0 when it is off. */
    private static long refreshUpcomingOverview(Context context, NotificationManager nm, PlanadayAlarmLedger ledger,
            long nowMs, Set<String> pinnedRings) {
        PlanadayAlarmLedger.UpcomingConfig cfg = ledger.upcomingConfig;
        if (cfg == null || !cfg.enabled || !cfg.notificationsEnabled || !cfg.notifyAlarms || !canPostNotifications(context)) {
            cancelAllUpcoming(nm);
            return 0L;
        }

        ensureStatusChannel(context);
        int windowHours = cfg.normalizedWindowHours();
        long windowMs = windowHours * 3_600_000L;
        List<PlanadayAlarmLedger.UpcomingItem> items = new ArrayList<>();
        for (PlanadayAlarmLedger.UpcomingItem item : ledger.computeUpcomingInWindow(nowMs, windowMs)) {
            if (!pinnedRings.contains(item.alarmId + "|" + item.atMs)) items.add(item);
        }

        if (items.isEmpty()) {
            cancelAllUpcoming(nm);
            return ledger.nextUpcomingTransitionMs(nowMs, windowMs);
        }

        boolean grouped = !"summary_only".equals(cfg.groupMode);
        Set<Integer> keepChildIds = new HashSet<>();
        int icon = smallIcon(context);
        PendingIntent openUpcoming = openUpcomingIntent(context);

        if (grouped) {
            int limit = Math.min(items.size(), MAX_CHILD_NOTIFICATIONS);
            for (int i = 0; i < limit; i++) {
                PlanadayAlarmLedger.UpcomingItem item = items.get(i);
                int id = childNotificationId(item.alarmId, item.localKey);
                keepChildIds.add(id);
                String timeText = formatClock(item.atMs, cfg.use24Hour);
                String dayTag = dayLabel(item.atMs, nowMs);
                String remaining = formatCountdown(item.atMs - nowMs);
                String visibleTitle = cfg.privacyPrivate
                        ? (item.snoozed ? "Snoozed alarm · " : "Upcoming alarm · ") + timeText
                        : (item.snoozed ? "Snoozed: " : "") + item.title + " · " + timeText;
                StringBuilder body = new StringBuilder();
                if (!dayTag.isEmpty()) body.append(dayTag).append(" · ");
                body.append("Rings ").append(remaining);
                if (!cfg.privacyPrivate && item.repeatSummary != null && !item.repeatSummary.isEmpty()) {
                    body.append(" · ").append(item.repeatSummary);
                }

                Notification publicVersion = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                        .setSmallIcon(icon)
                        .setContentTitle((item.snoozed ? "Snoozed alarm · " : "Upcoming alarm · ") + timeText)
                        .setContentText((dayTag.isEmpty() ? "" : dayTag + " · ") + "Rings " + remaining)
                        .setSilent(true)
                        .setCategory(NotificationCompat.CATEGORY_STATUS)
                        .build();

                Bundle extras = new Bundle();
                extras.putString(EXTRA_NOTIF_ALARM_ID, item.alarmId);
                extras.putLong(EXTRA_NOTIF_OCCURRENCE, item.atMs);
                extras.putString(EXTRA_NOTIF_LOCAL_KEY, item.localKey);
                extras.putString(EXTRA_NOTIF_REVISION, item.revision);
                extras.putString(EXTRA_NOTIF_KIND, "upcoming_child");

                NotificationCompat.Builder builder = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                        .setSmallIcon(icon)
                        .setContentTitle(visibleTitle)
                        .setContentText(body.toString())
                        .setWhen(item.atMs)
                        .setShowWhen(true)
                        .setSortKey(String.format(Locale.US, "%015d_%s", item.atMs, item.alarmId))
                        .setGroup(GROUP_UPCOMING_ALARMS)
                        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
                        .setSilent(true)
                        .setOnlyAlertOnce(true)
                        .setOngoing(false)
                        .setAutoCancel(false)
                        .setPriority(NotificationCompat.PRIORITY_LOW)
                        .setCategory(NotificationCompat.CATEGORY_STATUS)
                        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                        .setPublicVersion(publicVersion)
                        .setContentIntent(openUpcoming)
                        .addExtras(extras);

                if (cfg.showActions) {
                    builder.addAction(
                            android.R.drawable.ic_media_next,
                            "Skip this one",
                            skipOccurrenceIntent(context, item.alarmId, item.localKey, item.atMs, item.revision)
                    );
                }
                try {
                    nm.notify(id, builder.build());
                } catch (RuntimeException ignored) {}
            }
        }

        // Remove any previously posted child notifications no longer in `keepChildIds`.
        cancelUnusedChildren(nm, keepChildIds);

        // Post group summary notification
        PlanadayAlarmLedger.UpcomingItem first = items.get(0);
        int count = items.size();
        String firstTime = formatClock(first.atMs, cfg.use24Hour);
        String firstDay = dayLabel(first.atMs, nowMs);
        String firstRemaining = formatCountdown(first.atMs - nowMs);
        String summaryTitle = count == 1
                ? (cfg.privacyPrivate ? "1 upcoming alarm · " + firstTime : "Upcoming alarm: " + first.title + " (" + firstTime + ")")
                : count + " upcoming alarms in next " + windowHours + "h";
        String summaryText = count == 1
                ? (firstDay.isEmpty() ? "" : firstDay + " · ") + (first.snoozed ? "Snoozed · " : "") + "Rings " + firstRemaining
                : "Next: " + firstTime + (cfg.privacyPrivate ? "" : " " + first.title) + " (" + firstRemaining + ") · Tap to manage";

        NotificationCompat.InboxStyle inbox = new NotificationCompat.InboxStyle()
                .setBigContentTitle(summaryTitle);
        int previewLimit = Math.min(count, 6);
        for (int i = 0; i < previewLimit; i++) {
            PlanadayAlarmLedger.UpcomingItem item = items.get(i);
            String d = dayLabel(item.atMs, nowMs);
            String line = (d.isEmpty() ? "" : d + " ")
                    + formatClock(item.atMs, cfg.use24Hour)
                    + (item.snoozed ? " [Snoozed]" : "")
                    + (cfg.privacyPrivate ? " — Upcoming alarm" : " — " + item.title);
            inbox.addLine(line);
        }
        if (count > previewLimit) {
            inbox.setSummaryText("+" + (count - previewLimit) + " more — tap to manage all");
        } else {
            inbox.setSummaryText("Next " + windowHours + " hours · Tap to manage");
        }

        Notification publicSummary = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                .setSmallIcon(icon)
                .setContentTitle(count == 1 ? "1 upcoming alarm · " + firstTime : count + " upcoming alarms in next " + windowHours + "h")
                .setContentText("Next at " + firstTime + " · Rings " + firstRemaining)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .build();

        NotificationCompat.Builder summaryBuilder = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                .setSmallIcon(icon)
                .setContentTitle(summaryTitle)
                .setContentText(summaryText)
                .setStyle(inbox)
                .setNumber(count)
                .setWhen(first.atMs)
                .setShowWhen(true)
                .setGroup(GROUP_UPCOMING_ALARMS)
                .setGroupSummary(true)
                .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setOngoing(false)
                .setAutoCancel(false)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicSummary)
                .setContentIntent(openUpcoming);

        if (!grouped && count == 1 && cfg.showActions) {
            summaryBuilder.addAction(
                    android.R.drawable.ic_media_next,
                    "Skip this one",
                    skipOccurrenceIntent(context, first.alarmId, first.localKey, first.atMs, first.revision)
            );
        }
        try {
            nm.notify(SUMMARY_NOTIFICATION_ID, summaryBuilder.build());
        } catch (RuntimeException ignored) {}

        return ledger.nextUpcomingTransitionMs(nowMs, windowMs);
    }

    /** Posts an independent optional pre-alarm reminder with a "Skip this one" action. */
    static void showAdvanceReminder(Context context, PlanadayAlarmLedger ledger, PlanadayAlarmLedger.Entry entry,
            long occAtMs, String localKey, long nowMs) {
        if (entry == null || occAtMs <= nowMs || !canPostNotifications(context)) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        ensureStatusChannel(context);

        PlanadayAlarmLedger.UpcomingConfig cfg = ledger.upcomingConfig;
        boolean privateMode = cfg != null && cfg.privacyPrivate;
        boolean use24 = cfg != null && cfg.use24Hour;
        String title = entry.param("plainTitle", entry.param("title", "Planaday Alarm"));
        if (title.startsWith("\u23F0 ")) title = title.substring(2).trim();
        String timeText = formatClock(occAtMs, use24);
        String remaining = formatCountdown(occAtMs - nowMs);
        int icon = smallIcon(context);

        Notification publicVersion = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                .setSmallIcon(icon)
                .setContentTitle("Upcoming alarm · " + timeText)
                .setContentText("Rings " + remaining)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .build();

        Bundle extras = new Bundle();
        extras.putString(EXTRA_NOTIF_ALARM_ID, entry.alarmId);
        extras.putLong(EXTRA_NOTIF_OCCURRENCE, occAtMs);
        extras.putString(EXTRA_NOTIF_LOCAL_KEY, localKey);
        extras.putString(EXTRA_NOTIF_REVISION, entry.revision);
        extras.putString(EXTRA_NOTIF_KIND, "advance_reminder");

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, STATUS_CHANNEL_ID)
                .setSmallIcon(icon)
                .setContentTitle(privateMode ? "Upcoming alarm · " + timeText : "Upcoming: " + title + " (" + timeText + ")")
                .setContentText("Will ring " + remaining)
                .setWhen(occAtMs)
                .setShowWhen(true)
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setTimeoutAfter(Math.max(1_000L, occAtMs - nowMs))
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion)
                .setContentIntent(openUpcomingIntent(context))
                .addExtras(extras);

        if (cfg == null || cfg.showActions) {
            String key = (localKey == null || localKey.isEmpty()) ? Long.toString(occAtMs) : localKey;
            builder.addAction(
                    android.R.drawable.ic_media_next,
                    "Skip this one",
                    skipOccurrenceIntent(context, entry.alarmId, key, occAtMs, entry.revision)
            );
        }
        try {
            nm.notify(advanceNotificationId(entry.alarmId, occAtMs), builder.build());
        } catch (RuntimeException ignored) {}
    }

    private static void purgeStaleAdvanceReminders(NotificationManager nm, PlanadayAlarmLedger ledger, long nowMs) {
        try {
            StatusBarNotification[] active = nm.getActiveNotifications();
            if (active == null) return;
            String ringingId = PlanadayAlarmAudioService.getActiveAlertId();
            long ringingOcc = PlanadayAlarmAudioService.getActiveOccurrenceMs();
            for (StatusBarNotification sbn : active) {
                int id = sbn.getId();
                if (id < ADVANCE_ID_BASE || id >= ADVANCE_ID_BASE + ADVANCE_ID_RANGE) continue;
                Bundle extras = sbn.getNotification() != null ? sbn.getNotification().extras : null;
                if (extras == null) { nm.cancel(id); continue; }
                String alarmId = extras.getString(EXTRA_NOTIF_ALARM_ID, "");
                long occAt = extras.getLong(EXTRA_NOTIF_OCCURRENCE, 0L);
                String localKey = extras.getString(EXTRA_NOTIF_LOCAL_KEY, "");
                String rev = extras.getString(EXTRA_NOTIF_REVISION, "");
                PlanadayAlarmLedger.Entry entry = ledger.entry(alarmId);
                boolean stale = entry == null
                        || !entry.active
                        || PlanadayAlarmLedger.TYPE_TIMER.equals(entry.entryType)
                        || (!rev.isEmpty() && !rev.equals(entry.revision))
                        || occAt <= nowMs
                        || entry.fired.contains(occAt)
                        || (!localKey.isEmpty() && entry.skippedLocals.containsKey(localKey))
                        || (alarmId.equals(ringingId) && (ringingOcc == 0L || ringingOcc == occAt))
                        || (ledger.upcomingConfig != null && (!ledger.upcomingConfig.notificationsEnabled || !ledger.upcomingConfig.notifyAlarms));
                if (stale) nm.cancel(id);
            }
        } catch (RuntimeException ignored) {}
    }

    private static void cancelAllUpcoming(NotificationManager nm) {
        nm.cancel(SUMMARY_NOTIFICATION_ID);
        cancelUnusedChildren(nm, new HashSet<>());
    }

    private static void cancelUnusedChildren(NotificationManager nm, Set<Integer> keep) {
        try {
            StatusBarNotification[] active = nm.getActiveNotifications();
            if (active == null) return;
            for (StatusBarNotification sbn : active) {
                int id = sbn.getId();
                if (id >= CHILD_ID_BASE && id < CHILD_ID_BASE + CHILD_ID_RANGE && !keep.contains(id)) {
                    nm.cancel(id);
                }
            }
        } catch (RuntimeException ignored) {}
    }

    private static PendingIntent skipOccurrenceIntent(Context context, String alarmId, String localKey, long occAtMs, String revision) {
        Intent intent = new Intent(context, PlanadayAlarmReceiver.class)
                .setAction(PlanadayAlarmReceiver.ACTION_SKIP_OCCURRENCE)
                .setData(new Uri.Builder()
                        .scheme("planaday-alarm")
                        .authority("skip")
                        .appendPath(alarmId)
                        .appendPath(localKey)
                        .appendPath(revision == null ? "" : revision)
                        .build())
                .putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alarmId)
                .putExtra(PlanadayAlarmAudioService.EXTRA_LOCAL_KEY, localKey)
                .putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, occAtMs)
                .putExtra(PlanadayAlarmAudioService.EXTRA_REVISION, revision);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Opens Planaday on one alarm. One request code per notification slot, so each View opens its own alarm. */
    private static PendingIntent openAlarmIntent(Context context, int requestCode, String alarmId) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction("com.dayplana.planner.OPEN_ALARM")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra("planaday_action", "open_alarm")
                .putExtra("planaday_alarm_id", alarmId);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent openPinnedListIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction("com.dayplana.planner.OPEN_PINNED_ALARMS")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra("planaday_action", "open_pinned_alarms");
        return PendingIntent.getActivity(context, PINNED_SUMMARY_ID, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent unpinIntent(Context context, String alarmId) {
        Intent intent = new Intent(context, PlanadayAlarmReceiver.class)
                .setAction(PlanadayAlarmReceiver.ACTION_UNPIN_NOTIFICATION)
                .setData(new Uri.Builder().scheme("planaday-alarm").authority("unpin").appendPath(alarmId).build())
                .putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alarmId);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent dismissPinIntent(Context context, String alarmId, long occAtMs) {
        Intent intent = new Intent(context, PlanadayAlarmReceiver.class)
                .setAction(PlanadayAlarmReceiver.ACTION_PIN_DISMISSED)
                .setData(new Uri.Builder().scheme("planaday-alarm").authority("pin-dismissed").appendPath(alarmId)
                        .appendPath(Long.toString(occAtMs)).build())
                .putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alarmId)
                .putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, occAtMs);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent openUpcomingIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction("com.dayplana.planner.OPEN_UPCOMING_ALARMS")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra("planaday_action", "open_upcoming_alarms");
        return PendingIntent.getActivity(context, SUMMARY_NOTIFICATION_ID, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void scheduleNextRefresh(Context context, long atMs) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        Intent intent = new Intent(context, PlanadayAlarmReceiver.class)
                .setAction(PlanadayAlarmReceiver.ACTION_UPCOMING_REFRESH);
        PendingIntent existing = PendingIntent.getBroadcast(context, REFRESH_REQ_CODE, intent,
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (atMs <= 0L) {
            if (existing != null) {
                alarms.cancel(existing);
                existing.cancel();
            }
            return;
        }
        PendingIntent op = PendingIntent.getBroadcast(context, REFRESH_REQ_CODE, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC, atMs, op);
            } else {
                alarms.set(AlarmManager.RTC, atMs, op);
            }
        } catch (RuntimeException ignored) {}
    }

    private static int smallIcon(Context context) {
        int icon = context.getApplicationInfo().icon;
        return icon == 0 ? android.R.drawable.ic_lock_idle_alarm : icon;
    }

    private static String formatClock(long atMs, boolean use24Hour) {
        SimpleDateFormat fmt = new SimpleDateFormat(use24Hour ? "HH:mm" : "h:mm a", Locale.getDefault());
        return fmt.format(new Date(atMs));
    }

    private static String dayLabel(long atMs, long nowMs) {
        Calendar now = Calendar.getInstance();
        now.setTimeInMillis(nowMs);
        Calendar target = Calendar.getInstance();
        target.setTimeInMillis(atMs);
        if (now.get(Calendar.YEAR) == target.get(Calendar.YEAR)
                && now.get(Calendar.DAY_OF_YEAR) == target.get(Calendar.DAY_OF_YEAR)) {
            return "";
        }
        Calendar tomorrow = (Calendar) now.clone();
        tomorrow.add(Calendar.DAY_OF_YEAR, 1);
        if (tomorrow.get(Calendar.YEAR) == target.get(Calendar.YEAR)
                && tomorrow.get(Calendar.DAY_OF_YEAR) == target.get(Calendar.DAY_OF_YEAR)) {
            return "Tomorrow";
        }
        return new SimpleDateFormat("EEE, MMM d", Locale.getDefault()).format(new Date(atMs));
    }

    private static String formatCountdown(long diffMs) {
        if (diffMs <= 0L) return "now";
        long totalMin = (diffMs + 59_999L) / 60_000L;
        long hrs = totalMin / 60L;
        long mins = totalMin % 60L;
        if (hrs >= 24L) {
            long days = hrs / 24L;
            return "in " + days + "d " + (hrs % 24L) + "h";
        }
        if (hrs > 0L) return "in " + hrs + "h " + mins + "m";
        return "in " + mins + "m";
    }
}
