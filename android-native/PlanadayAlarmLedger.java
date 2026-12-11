package com.dayplana.planner;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collection;
import java.util.GregorianCalendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.zip.CRC32;

/**
 * Durable record of which Planaday alarms and countdown timers may ring on this device. Plain Java with no Android
 * types, so the rules run in ordinary JVM tests. The receiver consults it even when the WebView is not running.
 *
 * Every entry carries the logical alarm ID, a schedule revision and a sequence number from the planner. Removing an
 * alarm leaves an inactive entry, so a late callback or an older request cannot bring it back.
 *
 * Format 2 adds per-entry scheduling API provenance, monotonic countdown timer anchors, and a bounded ring buffer of
 * sanitized delivery timing samples (no alarm titles or personal notes). Format 1 files from 5.0.4 are read seamlessly.
 */
final class PlanadayAlarmLedger {
    static final String KIND_MAIN = "main";
    static final String KIND_SNOOZE = "snooze";
    static final String KIND_TIMER = "timer";
    static final String KIND_ADVANCE = "advance";
    static final String TYPE_ALARM = "alarm";
    static final String TYPE_TIMER = "timer";

    /** A due alarm can arrive late when Android uses inexact delivery. Keep it valid for this long. */
    static final long DUE_RETENTION_MS = 2L * 60 * 60 * 1000;
    static final long TOMBSTONE_RETENTION_MS = 120L * 24 * 60 * 60 * 1000;
    static final long SKIP_RETENTION_MS = 7L * 24 * 60 * 60 * 1000;

    private static final int MAGIC = 0x504C4131; // PLA1
    private static final int FORMAT_V1 = 1;
    private static final int FORMAT_V2 = 2;
    private static final int FORMAT_V3 = 3;
    /** Format 4 (5.1.8) appends the alarms pinned to notifications, unacknowledged Unpin taps and dismissed pins. */
    private static final int FORMAT = 4;
    private static final int MAX_EVENTS = 60;
    private static final int MAX_MISSED_EVENTS = 120;
    static final long ALARM_LATE_GRACE_MS = 300_000L;
    private static final long MISSED_LOOKBACK_MS = 7L * 86_400_000L;
    static final String MISSED_DURATION = "alarm_missed_duration";
    static final String MISSED_OVERDUE = "alarm_missed_overdue";
    static final String MISSED_INTERRUPTED = "alarm_missed_interrupted";
    private static final String PENDING_DELIVERY = "alarm_delivery_pending";
    private static final String ACTIVE_DELIVERY = "alarm_delivery_active";
    private static final int MAX_FIRED = 24;
    private static final int MAX_TIMING_SAMPLES = 30;
    private static final int MAX_SKIPS_PER_ENTRY = 64;
    private static final int MAX_PENDING_SKIPS = 64;
    static final int MAX_PINNED = 100;
    /** Within this long of the ring, a pinned notification counts down live; further out it shows the date and time. */
    static final long PIN_COUNTDOWN_MS = 24L * 60 * 60 * 1000;

    static final class Occurrence {
        final long atMs;
        final String local; // yyyy-MM-ddTHH:mm on the wall clock

        Occurrence(long atMs, String local) {
            this.atMs = atMs;
            this.local = local == null ? "" : local;
        }
    }

    static final class Request {
        final String alarmId;
        final String revision;
        /** Keep an alarm that is already registered, without registering a new one. */
        final boolean retainOnly;
        final List<Occurrence> occurrences;
        final Map<String, String> params;
        final Map<String, Long> skippedLocals;
        final Map<String, Long> unskippedLocals;

        Request(String alarmId, String revision, boolean retainOnly, List<Occurrence> occurrences, Map<String, String> params) {
            this(alarmId, revision, retainOnly, occurrences, params, null, null);
        }

        Request(String alarmId, String revision, boolean retainOnly, List<Occurrence> occurrences, Map<String, String> params,
                Map<String, Long> skippedLocals, Map<String, Long> unskippedLocals) {
            this.alarmId = alarmId;
            this.revision = revision;
            this.retainOnly = retainOnly;
            this.occurrences = occurrences;
            this.params = params;
            this.skippedLocals = skippedLocals == null ? new LinkedHashMap<>() : new LinkedHashMap<>(skippedLocals);
            this.unskippedLocals = unskippedLocals == null ? new LinkedHashMap<>() : new LinkedHashMap<>(unskippedLocals);
        }
    }

    static final class PendingSkip {
        final String alarmId;
        final String localKey;
        final long atMs;
        final long skippedAtMs;
        final String revision;
        final String kind;

        PendingSkip(String alarmId, String localKey, long atMs, long skippedAtMs, String revision, String kind) {
            this.alarmId = alarmId == null ? "" : alarmId;
            this.localKey = localKey == null ? "" : localKey;
            this.atMs = atMs;
            this.skippedAtMs = skippedAtMs;
            this.revision = revision == null ? "" : revision;
            this.kind = kind == null ? KIND_MAIN : kind;
        }
    }

    /**
     * An alarm the planner asked to show as a pinned notification on this device (Prompt 2.4.1A1, OWNER-FIX-05). The
     * pin follows the alarm definition: each refresh shows its next ring. `sinceMs` is when the pin was last switched
     * on, so an Unpin tapped later wins and an Unpin tapped earlier does not.
     */
    static final class Pin {
        final String alarmId;
        final long sinceMs;

        Pin(String alarmId, long sinceMs) {
            this.alarmId = alarmId == null ? "" : alarmId;
            this.sinceMs = sinceMs;
        }
    }

    static final class UpcomingConfig {
        boolean enabled = false;
        int windowHours = 12;
        boolean showActions = true;
        String groupMode = "grouped"; // grouped | summary_only
        boolean privacyPrivate = false;
        boolean advanceEnabled = false;
        int advanceMin = 15;
        boolean notificationsEnabled = true;
        boolean notifyAlarms = true;
        boolean use24Hour = false;

        int normalizedWindowHours() {
            return Math.max(1, Math.min(48, windowHours));
        }

        int normalizedAdvanceMin() {
            return Math.max(1, Math.min(120, advanceMin));
        }
    }

    static final class UpcomingItem {
        final String alarmId;
        final String title;
        final String localKey;
        final long atMs;
        final String revision;
        final boolean snoozed;
        final String repeatSummary;
        final String profile;

        UpcomingItem(String alarmId, String title, String localKey, long atMs, String revision,
                boolean snoozed, String repeatSummary, String profile) {
            this.alarmId = alarmId;
            this.title = title;
            this.localKey = localKey;
            this.atMs = atMs;
            this.revision = revision;
            this.snoozed = snoozed;
            this.repeatSummary = repeatSummary;
            this.profile = profile;
        }
    }

    static final class SkipOutcome {
        final boolean ok;
        final boolean alreadySkipped;
        final String reason;
        final Plan plan;

        SkipOutcome(boolean ok, boolean alreadySkipped, String reason, Plan plan) {
            this.ok = ok;
            this.alreadySkipped = alreadySkipped;
            this.reason = reason;
            this.plan = plan;
        }
    }

    static final class Entry {
        final String alarmId;
        String scope = "";
        String revision = "";
        long seq;
        boolean active;
        String reason = "";
        long changedAtMs;
        long snoozeAtMs;
        boolean exact;
        String lastError = "";
        String scheduleApi = ""; // setAlarmClock | setExactAndAllowWhileIdle | setAndAllowWhileIdle | failed
        long scheduledAtWallMs;
        long scheduledAtElapsedMs;
        String timeZoneId = "";
        String entryType = TYPE_ALARM; // alarm | timer
        long timerRemainingMs;
        long timerAnchoredElapsedMs;
        long timerTargetWallMs;
        List<Occurrence> occurrences = new ArrayList<>();
        Set<Long> due = new HashSet<>();
        List<Long> fired = new ArrayList<>();
        Set<Long> armedMain = new HashSet<>();
        Set<Long> armedAdvance = new HashSet<>();
        long armedSnooze;
        Map<String, Long> skippedLocals = new LinkedHashMap<>();
        Map<String, String> params = new LinkedHashMap<>();

        Entry(String alarmId) {
            this.alarmId = alarmId;
        }

        String param(String key, String fallback) {
            String value = params.get(key);
            return value == null || value.isEmpty() ? fallback : value;
        }
    }

    /** One exact operating-system registration. */
    static final class Handle {
        final String alarmId;
        final String kind;
        final long atMs; // Wall epoch for main/snooze/advance occurrence identity, or target wall epoch for timer identity
        final long triggerElapsedMs; // Non-zero for ELAPSED_REALTIME_WAKEUP timers
        final long fireAtMs; // Wall trigger epoch (equals atMs except KIND_ADVANCE where it is atMs - advanceMs)

        Handle(String alarmId, String kind, long atMs) {
            this(alarmId, kind, atMs, 0L, atMs);
        }

        Handle(String alarmId, String kind, long atMs, long triggerElapsedMs) {
            this(alarmId, kind, atMs, triggerElapsedMs, atMs);
        }

        Handle(String alarmId, String kind, long atMs, long triggerElapsedMs, long fireAtMs) {
            this.alarmId = alarmId;
            this.kind = kind;
            this.atMs = atMs;
            this.triggerElapsedMs = triggerElapsedMs;
            this.fireAtMs = fireAtMs;
        }
    }

    static final class Plan {
        final List<Handle> cancel = new ArrayList<>();
        final List<Handle> arm = new ArrayList<>();
        /** Alarms that may no longer be audible. */
        final Set<String> stop = new HashSet<>();
        final Set<String> stale = new HashSet<>();
    }

    static final class Decision {
        final boolean fire;
        final String reason;
        final long latencyMs; // Signed: negative means early, positive means late

        Decision(boolean fire, String reason, long latencyMs) {
            this.fire = fire;
            this.reason = reason;
            this.latencyMs = latencyMs;
        }
    }

    static final class Event {
        final long atMs;
        final String alarmId;
        final String kind;
        final String detail;

        Event(long atMs, String alarmId, String kind, String detail) {
            this.atMs = atMs;
            this.alarmId = alarmId;
            this.kind = kind;
            this.detail = detail;
        }
    }

    /** Sanitized timing record for one alarm or timer delivery (no titles or personal notes). */
    static final class TimingSample {
        String alarmId = "";
        String kind = KIND_MAIN;
        String scheduleApi = "";
        long scheduledWallMs;
        long receiverWallMs;
        long receiverLatencyMs; // Signed: receiverWallMs - scheduledWallMs
        long notifDelayMs = -1L; // notifElapsedMs - receiverElapsedMs
        long fullScreenDelayMs = -1L; // fullScreenElapsedMs - receiverElapsedMs
        long audioDelayMs = -1L; // audioStartElapsedMs - receiverElapsedMs
        long totalOnsetLatencyMs = Long.MIN_VALUE; // audioStartWallMs - scheduledWallMs (signed)
        boolean exactPermitted;
        boolean fullScreenAllowed;
        boolean fullScreenAttached;
        boolean dozeMode;
        boolean batterySaver;
        boolean screenInteractive;
        boolean keyguardLocked;
        boolean ignoringBatteryOpt;
        boolean appAttached;
        String soundSource = ""; // synth | custom | synth_fallback
        int rampSec;
        String timeZoneId = "";
    }

    boolean initialized;
    boolean corrupt;
    UpcomingConfig upcomingConfig = new UpcomingConfig();
    private final Map<String, Entry> entries = new LinkedHashMap<>();
    private final List<Event> events = new ArrayList<>();
    private final List<TimingSample> timingSamples = new ArrayList<>();
    private final List<PendingSkip> pendingSkips = new ArrayList<>();
    private final Map<String, Long> pinned = new LinkedHashMap<>();
    /** Unpin taps the planner has not acknowledged yet: alarm ID to tap time. */
    private final Map<String, Long> pendingUnpins = new LinkedHashMap<>();
    /** Pinned notifications swiped away: alarm ID to the ring they showed. They return for the following ring. */
    private final Map<String, Long> dismissedPins = new LinkedHashMap<>();

    List<PendingSkip> pendingSkips() {
        return pendingSkips;
    }

    Map<String, Long> pendingUnpins() {
        return pendingUnpins;
    }

    boolean isPinned(String alarmId) {
        return pinned.containsKey(alarmId) && !pendingUnpins.containsKey(alarmId);
    }

    /**
     * Replaces the pinned set with the planner's. An Unpin tap stays in force until the planner has seen it: it ends
     * when the planner stops sending the pin, or sends a pin switched on again after the tap.
     */
    void setPinned(List<Pin> incoming) {
        Map<String, Long> next = new LinkedHashMap<>();
        if (incoming != null) {
            for (Pin pin : incoming) {
                if (pin == null || pin.alarmId.isEmpty() || next.size() >= MAX_PINNED) continue;
                next.put(pin.alarmId, Math.max(0L, pin.sinceMs));
            }
        }
        pendingUnpins.entrySet().removeIf(item -> {
            Long since = next.get(item.getKey());
            return since == null || since > item.getValue();
        });
        dismissedPins.keySet().retainAll(next.keySet());
        pinned.clear();
        pinned.putAll(next);
    }

    /** Records an Unpin tapped in a notification. The alarm, its schedule and its reminders are not touched. */
    boolean unpin(String alarmId, long nowMs) {
        if (alarmId == null || !pinned.containsKey(alarmId) || pendingUnpins.containsKey(alarmId)) return false;
        pendingUnpins.put(alarmId, nowMs);
        dismissedPins.remove(alarmId);
        log(nowMs, alarmId, "unpin", "notification");
        return true;
    }

    /** Records that the pinned notification showing the ring at `atMs` was swiped away. The pin itself stays. */
    boolean dismissPin(String alarmId, long atMs) {
        if (alarmId == null || !pinned.containsKey(alarmId) || atMs <= 0L) return false;
        dismissedPins.put(alarmId, atMs);
        return true;
    }

    /**
     * The pinned alarms to show now, in the order they ring: active alarms with a ring ahead, not unpinned, and not
     * swiped away for that same ring. A deleted, disabled or finished alarm has no ring ahead and is never shown.
     */
    List<UpcomingItem> computePinned(long nowMs) {
        List<UpcomingItem> items = new ArrayList<>();
        for (Map.Entry<String, Long> pin : pinned.entrySet()) {
            String alarmId = pin.getKey();
            if (pendingUnpins.containsKey(alarmId)) continue;
            Entry entry = entries.get(alarmId);
            if (entry == null || !entry.active || TYPE_TIMER.equals(entry.entryType)) continue;
            long atMs = nextAtMs(entry, nowMs);
            if (atMs <= 0L) continue;
            Long dismissed = dismissedPins.get(alarmId);
            if (dismissed != null && dismissed == atMs) continue;
            boolean snoozed = atMs == entry.snoozeAtMs;
            String localKey = snoozed ? "snooze:" + atMs : localKeyForEpoch(entry, atMs);
            if (localKey.isEmpty()) localKey = Long.toString(atMs);
            String title = entry.param("plainTitle", entry.param("title", "Planaday Alarm"));
            if (title.startsWith("⏰ ")) title = title.substring(2).trim();
            items.add(new UpcomingItem(alarmId, title, localKey, atMs, entry.revision, snoozed,
                    entry.param("repeatSummary", ""), entry.param("profile", "")));
        }
        items.sort((a, b) -> {
            int cmp = Long.compare(a.atMs, b.atMs);
            return cmp != 0 ? cmp : a.alarmId.compareTo(b.alarmId);
        });
        return items;
    }

    /** Next instant a pinned notification must change: its ring passes, or it comes within the live countdown. */
    long nextPinnedTransitionMs(long nowMs) {
        long best = 0L;
        for (UpcomingItem item : computePinned(nowMs)) {
            long cand = item.atMs - PIN_COUNTDOWN_MS > nowMs ? item.atMs - PIN_COUNTDOWN_MS : item.atMs;
            if (cand > nowMs && (best == 0L || cand < best)) best = cand;
        }
        return best;
    }

    Collection<Entry> entries() {
        return entries.values();
    }

    Entry entry(String alarmId) {
        return entries.get(alarmId);
    }

    List<Event> events() {
        return events;
    }

    List<TimingSample> timingSamples() {
        return timingSamples;
    }

    void log(long nowMs, String alarmId, String kind, String detail) {
        events.add(new Event(nowMs, alarmId, kind, detail));
        boolean missed = isLifecycleEvent(kind);
        int allowed = missed ? MAX_MISSED_EVENTS : MAX_EVENTS;
        for (int i = events.size() - 1; i >= 0; i--) {
            if (isLifecycleEvent(events.get(i).kind) == missed && --allowed < 0) events.remove(i);
        }
    }

    static boolean isMissedEvent(String kind) {
        return MISSED_DURATION.equals(kind) || MISSED_OVERDUE.equals(kind) || MISSED_INTERRUPTED.equals(kind);
    }

    static boolean isLifecycleEvent(String kind) {
        return PENDING_DELIVERY.equals(kind) || ACTIVE_DELIVERY.equals(kind) || isMissedEvent(kind);
    }

    boolean recordMissed(Entry entry, String deliveryKind, long atMs, String reason) {
        return recordMissed(entry, atMs, entry == null ? "" : deliveryKey(entry, deliveryKind, atMs), reason);
    }

    static String deliveryKey(Entry entry, String kind, long atMs) {
        String key = KIND_SNOOZE.equals(kind) ? "snooze:" + atMs : localKeyForEpoch(entry, atMs);
        // Reconciliation may already have replaced the expired occurrence with the next scheduled one.
        if (key.isEmpty()) {
            String[] revision = entry.revision.split("\\|", -1);
            if (revision.length < 2 || !revision[1].matches("\\d{2}:\\d{2}")) return "";
            Calendar when = Calendar.getInstance();
            when.setTimeInMillis(atMs);
            key = String.format(Locale.ROOT, "%04d-%02d-%02dT%s", when.get(Calendar.YEAR), when.get(Calendar.MONTH) + 1,
                    when.get(Calendar.DAY_OF_MONTH), revision[1]);
        }
        return key;
    }

    boolean recordMissed(Entry entry, long atMs, String key, String reason) {
        if (entry == null || atMs <= 0 || !entry.active || TYPE_TIMER.equals(entry.entryType) || key == null || key.isEmpty()) return false;
        if (entry.skippedLocals.containsKey(key)) return false;
        String detail = key + ";" + entry.revision + ";" + entry.scope;
        for (Event prior : events) {
            if (isMissedEvent(prior.kind) && prior.atMs == atMs && prior.alarmId.equals(entry.alarmId) && prior.detail.equals(detail)) return false;
        }
        settleDelivery(entry, atMs);
        markFired(entry, atMs);
        log(atMs, entry.alarmId, reason, detail);
        return true;
    }

    private void claimDelivery(Entry entry, String kind, long atMs) {
        String key = deliveryKey(entry, kind, atMs);
        if (!key.isEmpty()) log(atMs, entry.alarmId, PENDING_DELIVERY, key + ";" + entry.revision + ";" + entry.scope);
    }

    boolean startDelivery(Entry entry, long atMs, String key, boolean bounded) {
        boolean changed = settleDelivery(entry, atMs);
        if (bounded && key != null && !key.isEmpty()) {
            log(atMs, entry.alarmId, ACTIVE_DELIVERY, key + ";" + entry.revision + ";" + entry.scope);
            return true;
        }
        return changed;
    }

    boolean settleDelivery(Entry entry, long atMs) {
        String suffix = ";" + entry.revision + ";" + entry.scope;
        return events.removeIf(event -> (PENDING_DELIVERY.equals(event.kind) || ACTIVE_DELIVERY.equals(event.kind)) && event.atMs == atMs
                && event.alarmId.equals(entry.alarmId) && event.detail.endsWith(suffix));
    }

    void recoverInterrupted(String activeAlarmId, long activeAtMs) {
        for (Event event : new ArrayList<>(events)) {
            if (!ACTIVE_DELIVERY.equals(event.kind) || (event.alarmId.equals(activeAlarmId) && event.atMs == activeAtMs)) continue;
            Entry entry = entries.get(event.alarmId);
            if (entry == null || !entry.active) continue;
            String suffix = ";" + entry.revision + ";" + entry.scope;
            if (!event.detail.endsWith(suffix)) continue;
            recordMissed(entry, event.atMs, event.detail.substring(0, event.detail.length() - suffix.length()), MISSED_INTERRUPTED);
        }
    }

    private void recordOverdue(Entry entry, long nowMs, long graceMs) {
        recordOverdue(entry, nowMs, graceMs, false);
    }

    private void recordOverdue(Entry entry, long nowMs, long graceMs, boolean registrationsLost) {
        long since = Math.max(entry.changedAtMs, nowMs - MISSED_LOOKBACK_MS);
        String suffix = ";" + entry.revision + ";" + entry.scope;
        for (Event event : new ArrayList<>(events)) {
            if (PENDING_DELIVERY.equals(event.kind) && event.alarmId.equals(entry.alarmId) && event.detail.endsWith(suffix)
                    && event.atMs >= since && (nowMs - event.atMs > graceMs || (registrationsLost && event.atMs <= nowMs))) {
                recordMissed(entry, event.atMs, event.detail.substring(0, event.detail.length() - suffix.length()), MISSED_OVERDUE);
            }
        }
        for (Occurrence occurrence : entry.occurrences) {
            if (occurrence.atMs >= since && nowMs - occurrence.atMs > graceMs && !entry.fired.contains(occurrence.atMs)) {
                recordMissed(entry, KIND_MAIN, occurrence.atMs, MISSED_OVERDUE);
            }
        }
        if (entry.snoozeAtMs > 0 && nowMs - entry.snoozeAtMs > graceMs) {
            recordMissed(entry, KIND_SNOOZE, entry.snoozeAtMs, MISSED_OVERDUE);
            entry.snoozeAtMs = 0;
        }
    }

    void recordTiming(TimingSample sample) {
        if (sample == null) return;
        timingSamples.add(sample);
        while (timingSamples.size() > MAX_TIMING_SAMPLES) timingSamples.remove(0);
    }

    void attachFullScreenDelay(String alarmId, long delayMs) {
        for (int i = timingSamples.size() - 1; i >= 0; i--) {
            TimingSample sample = timingSamples.get(i);
            if (!sample.alarmId.equals(alarmId)) continue;
            // Only the newest delivery of this alarm. An older one never receives a later screen's delay.
            if (sample.fullScreenDelayMs < 0) sample.fullScreenDelayMs = Math.max(0L, delayMs);
            return;
        }
    }

    /** Replace the complete set of alarms that may ring. Anything left out stops being eligible. Timers are left alone. */
    Plan apply(String scope, long seq, List<Request> requests, long nowMs) {
        return apply(scope, seq, requests, nowMs, null);
    }

    /**
     * Replace the complete set of alarms that may ring. Timers are armed one by one, but a timer missing from
     * {@code runningTimers} (deleted, finished or switched off in the planner) stops. Null leaves timers alone.
     */
    Plan apply(String scope, long seq, List<Request> requests, long nowMs, Set<String> runningTimers) {
        Plan plan = new Plan();
        Set<String> wanted = new HashSet<>();
        for (Request request : requests) wanted.add(request.alarmId);
        for (Entry entry : entries.values()) {
            if (TYPE_TIMER.equals(entry.entryType)) {
                if (runningTimers == null || !entry.active || runningTimers.contains(entry.alarmId) || entry.seq > seq) continue;
                deactivate(entry, seq, "timer_not_running", nowMs, plan);
                continue;
            }
            if (!entry.active || wanted.contains(entry.alarmId) || entry.seq > seq) continue;
            deactivate(entry, seq, entry.scope.equals(scope) ? "not_eligible" : "other_account", nowMs, plan);
        }
        for (Request request : requests) {
            Entry entry = entries.get(request.alarmId);
            if (entry != null && entry.seq > seq) {
                plan.stale.add(request.alarmId);
                log(nowMs, request.alarmId, "stale_request", "");
                continue;
            }
            boolean registered = entry != null && entry.active && entry.scope.equals(scope);
            if (request.retainOnly && !registered) {
                if (entry != null && entry.active) deactivate(entry, seq, "other_account", nowMs, plan);
                continue;
            }
            if (entry == null) {
                entry = new Entry(request.alarmId);
                entries.put(request.alarmId, entry);
            }
            boolean same = registered && entry.revision.equals(request.revision);
            if (same) {
                collectDue(entry, nowMs);
                mergeIncomingSkipState(entry, request, nowMs);
                recordOverdue(entry, nowMs, ALARM_LATE_GRACE_MS);
            } else {
                cancelHandles(entry, plan);
                if (entry.active) plan.stop.add(entry.alarmId);
                entry.snoozeAtMs = 0;
                entry.due.clear();
                entry.fired.clear();
                entry.skippedLocals.clear();
                clearPendingSkipsForAlarm(entry.alarmId);
                if (!request.skippedLocals.isEmpty()) {
                    for (Map.Entry<String, Long> sk : request.skippedLocals.entrySet()) {
                        long restoreStamp = request.unskippedLocals.containsKey(sk.getKey())
                                ? request.unskippedLocals.get(sk.getKey()) : -1L;
                        if (restoreStamp > sk.getValue()) continue;
                        entry.skippedLocals.put(sk.getKey(), sk.getValue());
                    }
                    trimSkippedLocals(entry, nowMs);
                }
                entry.changedAtMs = nowMs;
            }
            entry.entryType = TYPE_ALARM;
            entry.scope = scope;
            entry.revision = request.revision;
            entry.seq = seq;
            entry.active = true;
            entry.reason = "";
            entry.occurrences = new ArrayList<>(request.occurrences);
            entry.params = new LinkedHashMap<>(request.params);
            armNext(entry, nowMs, plan);
        }
        // A changed schedule stops only what it replaced. An unchanged ringing alarm keeps ringing.
        initialized = true;
        corrupt = false;
        prune(nowMs);
        return plan;
    }

    /** Schedule a duration-based countdown timer anchored to monotonic elapsed time, with wall-clock persistence for reboot. */
    Plan scheduleTimer(String timerId, long seq, long remainingMs, long targetWallMs, long nowWallMs, long nowElapsedMs,
            Map<String, String> params) {
        Plan plan = new Plan();
        if (timerId == null || timerId.isEmpty() || remainingMs <= 0L) return plan;
        Entry entry = entries.get(timerId);
        if (entry == null) {
            entry = new Entry(timerId);
            entries.put(timerId, entry);
        }
        cancelHandles(entry, plan);
        entry.entryType = TYPE_TIMER;
        entry.scope = "timer";
        entry.revision = "timer|" + targetWallMs + "|" + remainingMs;
        entry.seq = Math.max(seq, entry.seq);
        entry.active = true;
        entry.reason = "";
        entry.changedAtMs = nowWallMs;
        entry.snoozeAtMs = 0;
        entry.due.clear();
        entry.fired.clear();
        entry.timerRemainingMs = remainingMs;
        entry.timerAnchoredElapsedMs = nowElapsedMs;
        entry.timerTargetWallMs = targetWallMs;
        entry.occurrences = new ArrayList<>();
        entry.occurrences.add(new Occurrence(targetWallMs, ""));
        entry.params = new LinkedHashMap<>(params);
        entry.armedMain.add(targetWallMs);
        plan.arm.add(new Handle(timerId, KIND_TIMER, targetWallMs, nowElapsedMs + remainingMs));
        initialized = true;
        corrupt = false;
        return plan;
    }

    /** Cancel a countdown timer immediately and stop any ringing completion alert. */
    Plan cancelTimer(String timerId, long seq, String reason, long nowWallMs) {
        return invalidate(timerId, seq, reason, nowWallMs);
    }

    /** Make one alarm or timer ineligible. Unknown IDs also get a marker, so late callbacks stay silent. */
    Plan invalidate(String alarmId, long seq, String reason, long nowMs) {
        Plan plan = new Plan();
        Entry entry = entries.get(alarmId);
        if (entry == null) {
            entry = new Entry(alarmId);
            entries.put(alarmId, entry);
        }
        deactivate(entry, Math.max(seq, entry.seq), reason, nowMs, plan);
        return plan;
    }

    /** Called when Android delivers a managed callback. A positive answer also records the delivery and signed latency. */
    Decision decide(String alarmId, String revision, String kind, long atMs, long nowMs) {
        Entry entry = entries.get(alarmId);
        String refusal = null;
        if (entry == null) refusal = "unknown";
        else if (!entry.active) refusal = "cancelled";
        else if (!entry.revision.equals(revision)) refusal = "obsolete_revision";
        else if (KIND_SNOOZE.equals(kind)) {
            if (entry.snoozeAtMs != atMs || atMs == 0) refusal = "obsolete_snooze";
            else if (entry.skippedLocals.containsKey("snooze:" + atMs)) refusal = "skipped";
        } else if (KIND_ADVANCE.equals(kind)) {
            String localKey = localKeyForEpoch(entry, atMs);
            if (entry.fired.contains(atMs)) refusal = "already_fired";
            else if (atMs <= nowMs) refusal = "expired";
            else if (!hasOccurrence(entry, atMs)) refusal = "obsolete_occurrence";
            else if (!localKey.isEmpty() && entry.skippedLocals.containsKey(localKey)) refusal = "skipped";
            else if (!upcomingConfig.notificationsEnabled || !upcomingConfig.notifyAlarms || !upcomingConfig.advanceEnabled) {
                refusal = "advance_disabled";
            }
        } else if (KIND_TIMER.equals(kind)) {
            if (entry.fired.contains(atMs)) refusal = "duplicate";
            else if (entry.timerTargetWallMs != atMs && !hasOccurrence(entry, atMs)) refusal = "obsolete_timer";
        } else if (entry.fired.contains(atMs)) refusal = "duplicate";
        else if (isOccurrenceEpochSkipped(entry, atMs)) refusal = "skipped";
        else if (!entry.due.contains(atMs) && !hasOccurrence(entry, atMs)) refusal = "obsolete_occurrence";
        long latencyMs = nowMs - atMs;
        if (refusal != null) {
            if (KIND_ADVANCE.equals(kind) && entry != null) entry.armedAdvance.remove(atMs);
            log(nowMs, alarmId, "suppressed", refusal);
            return new Decision(false, refusal, latencyMs);
        }
        if ((KIND_MAIN.equals(kind) || KIND_SNOOZE.equals(kind)) && latencyMs > ALARM_LATE_GRACE_MS) {
            recordMissed(entry, kind, atMs, MISSED_OVERDUE);
            if (KIND_SNOOZE.equals(kind)) {
                entry.snoozeAtMs = 0;
                entry.armedSnooze = 0;
            }
            return new Decision(false, MISSED_OVERDUE, latencyMs);
        }
        if (KIND_SNOOZE.equals(kind)) {
            claimDelivery(entry, kind, atMs);
            entry.snoozeAtMs = 0;
            entry.armedSnooze = 0;
        } else if (KIND_ADVANCE.equals(kind)) {
            entry.armedAdvance.remove(atMs);
            log(nowMs, alarmId, "advance_reminder", localKeyForEpoch(entry, atMs));
            return new Decision(true, "", latencyMs);
        } else if (KIND_TIMER.equals(kind)) {
            markFired(entry, atMs);
            entry.armedMain.remove(atMs);
            entry.active = false;
            entry.reason = "completed";
            entry.changedAtMs = nowMs;
        } else {
            claimDelivery(entry, kind, atMs);
            markFired(entry, atMs);
            entry.armedMain.remove(atMs);
            entry.armedAdvance.remove(atMs);
        }
        String timingNote = latencyMs < 0
                ? kind + " early " + (-latencyMs) + " ms"
                : kind + " late " + latencyMs + " ms";
        log(nowMs, alarmId, "delivered", timingNote);
        return new Decision(true, "", latencyMs);
    }

    /** The open app wants to ring. Only the first of the app and the Android callback gets to. */
    boolean claim(String alarmId, long atMs, long nowMs) {
        Entry entry = entries.get(alarmId);
        // Check delivery first. A timer stops being active once Android rings it, and must not ring again here.
        if (entry != null && entry.fired.contains(atMs)) return false;
        if (entry == null || !entry.active) return true; // The planner has already checked its own record.
        markFired(entry, atMs);
        if (TYPE_TIMER.equals(entry.entryType)) {
            entry.active = false;
            entry.reason = "completed";
            entry.changedAtMs = nowMs;
        } else claimDelivery(entry, KIND_MAIN, atMs);
        log(nowMs, alarmId, "delivered", "app");
        return true;
    }

    Plan snooze(String alarmId, long atMs, long nowMs) {
        Entry entry = entries.get(alarmId);
        if (entry == null || !entry.active || TYPE_TIMER.equals(entry.entryType) || atMs <= nowMs) return null;
        Plan plan = new Plan();
        if (entry.armedSnooze != 0) plan.cancel.add(new Handle(alarmId, KIND_SNOOZE, entry.armedSnooze));
        entry.snoozeAtMs = atMs;
        entry.armedSnooze = atMs;
        plan.arm.add(new Handle(alarmId, KIND_SNOOZE, atMs));
        log(nowMs, alarmId, "snoozed", "");
        return plan;
    }

    /**
     * Skips a single occurrence of an alarm without disabling a recurring alarm and without stopping any
     * other (or currently ringing) alarm. Safe when called from a notification action while the WebView is closed.
     */
    SkipOutcome skipOccurrence(String alarmId, String localKey, long atMs, String expectedRevision,
            String activeRingingAlertId, long activeRingingOccurrenceMs, long nowMs) {
        Plan plan = new Plan();
        if (alarmId == null || alarmId.isEmpty() || localKey == null || localKey.isEmpty()) {
            return new SkipOutcome(false, false, "invalid", plan);
        }
        Entry entry = entries.get(alarmId);
        if (entry == null) return new SkipOutcome(false, false, "unknown", plan);
        if (TYPE_TIMER.equals(entry.entryType)) return new SkipOutcome(false, false, "timer_unsupported", plan);
        if (!entry.active) return new SkipOutcome(false, false, "cancelled", plan);
        if (expectedRevision != null && !expectedRevision.isEmpty() && !entry.revision.equals(expectedRevision)) {
            log(nowMs, alarmId, "skip_ignored", "obsolete_revision");
            return new SkipOutcome(false, false, "obsolete_revision", plan);
        }
        boolean isSnooze = localKey.startsWith("snooze:");
        long targetAtMs = atMs;
        if (targetAtMs <= 0L) {
            if (isSnooze) {
                try { targetAtMs = Long.parseLong(localKey.substring(7)); } catch (NumberFormatException ignored) { targetAtMs = 0L; }
            } else {
                for (Occurrence occ : entry.occurrences) {
                    if (localKey.equals(occ.local)) { targetAtMs = occ.atMs; break; }
                }
            }
        }
        if (alarmId.equals(activeRingingAlertId) && targetAtMs > 0L && activeRingingOccurrenceMs == targetAtMs) {
            log(nowMs, alarmId, "skip_ignored", "currently_ringing");
            return new SkipOutcome(false, false, "currently_ringing", plan);
        }
        if (entry.skippedLocals.containsKey(localKey)) {
            return new SkipOutcome(true, true, "already_skipped", plan);
        }
        if (targetAtMs > 0L && targetAtMs <= nowMs) {
            log(nowMs, alarmId, "skip_ignored", "expired");
            return new SkipOutcome(false, false, "expired", plan);
        }
        if (!isSnooze && targetAtMs > 0L && entry.fired.contains(targetAtMs)) {
            log(nowMs, alarmId, "skip_ignored", "already_fired");
            return new SkipOutcome(false, false, "already_fired", plan);
        }
        entry.skippedLocals.put(localKey, nowMs);
        trimSkippedLocals(entry, nowMs);
        recordPendingSkip(new PendingSkip(alarmId, localKey, targetAtMs, nowMs, entry.revision, isSnooze ? KIND_SNOOZE : KIND_MAIN));
        if (isSnooze) {
            if (entry.armedSnooze != 0 && (targetAtMs == 0L || entry.armedSnooze == targetAtMs)) {
                plan.cancel.add(new Handle(alarmId, KIND_SNOOZE, entry.armedSnooze));
                entry.armedSnooze = 0;
            }
            if (targetAtMs == 0L || entry.snoozeAtMs == targetAtMs) {
                entry.snoozeAtMs = 0;
            }
        } else {
            if (targetAtMs > 0L) {
                entry.due.remove(targetAtMs);
                if (entry.armedMain.remove(targetAtMs)) plan.cancel.add(new Handle(alarmId, KIND_MAIN, targetAtMs));
                if (entry.armedAdvance.remove(targetAtMs)) plan.cancel.add(new Handle(alarmId, KIND_ADVANCE, targetAtMs));
            }
            armNext(entry, nowMs, plan);
        }
        log(nowMs, alarmId, "skipped", localKey);
        return new SkipOutcome(true, false, "", plan);
    }

    /** Undoes a skip only while the occurrence instant is still in the future. */
    SkipOutcome undoSkipOccurrence(String alarmId, String localKey, long atMs, long nowMs) {
        Plan plan = new Plan();
        Entry entry = entries.get(alarmId);
        if (entry == null || !entry.active || TYPE_TIMER.equals(entry.entryType)) {
            return new SkipOutcome(false, false, "unavailable", plan);
        }
        if (!entry.skippedLocals.containsKey(localKey)) {
            return new SkipOutcome(false, false, "not_skipped", plan);
        }
        long targetAtMs = atMs;
        if (targetAtMs <= 0L) {
            for (Occurrence occ : entry.occurrences) {
                if (localKey.equals(occ.local)) { targetAtMs = occ.atMs; break; }
            }
        }
        if (targetAtMs <= nowMs) {
            return new SkipOutcome(false, false, "expired", plan);
        }
        entry.skippedLocals.remove(localKey);
        removePendingSkip(alarmId, localKey);
        armNext(entry, nowMs, plan);
        log(nowMs, alarmId, "unskipped", localKey);
        return new SkipOutcome(true, false, "", plan);
    }

    /** Returns every unskipped, unfired scheduled (and snoozed) alarm occurrence inside `(nowMs, nowMs + windowMs]`. */
    List<UpcomingItem> computeUpcomingInWindow(long nowMs, long windowMs) {
        List<UpcomingItem> items = new ArrayList<>();
        if (windowMs <= 0L) return items;
        long endMs = nowMs + windowMs;
        Set<String> seen = new HashSet<>();
        for (Entry entry : entries.values()) {
            if (!entry.active || TYPE_TIMER.equals(entry.entryType)) continue;
            String title = entry.param("plainTitle", entry.param("title", "Planaday Alarm"));
            if (title.startsWith("\u23F0 ")) title = title.substring(2).trim();
            String repeatSummary = entry.param("repeatSummary", "");
            String profile = entry.param("profile", "");
            if (entry.snoozeAtMs > nowMs && entry.snoozeAtMs <= endMs) {
                String sKey = "snooze:" + entry.snoozeAtMs;
                if (!entry.skippedLocals.containsKey(sKey)) {
                    String id = entry.alarmId + "|" + sKey;
                    if (seen.add(id)) {
                        items.add(new UpcomingItem(entry.alarmId, title, sKey, entry.snoozeAtMs, entry.revision, true, repeatSummary, profile));
                    }
                }
            }
            for (Occurrence occ : entry.occurrences) {
                if (occ.atMs <= nowMs || occ.atMs > endMs) continue;
                if (entry.fired.contains(occ.atMs)) continue;
                if (!occ.local.isEmpty() && entry.skippedLocals.containsKey(occ.local)) continue;
                String key = occ.local.isEmpty() ? Long.toString(occ.atMs) : occ.local;
                String id = entry.alarmId + "|" + key;
                if (seen.add(id)) {
                    items.add(new UpcomingItem(entry.alarmId, title, key, occ.atMs, entry.revision, false, repeatSummary, profile));
                }
            }
        }
        items.sort((a, b) -> {
            int cmp = Long.compare(a.atMs, b.atMs);
            if (cmp != 0) return cmp;
            cmp = a.alarmId.compareTo(b.alarmId);
            return cmp != 0 ? cmp : a.localKey.compareTo(b.localKey);
        });
        return items;
    }

    /** Next wall-clock instant when the rolling window contents change (entering or leaving/firing), or 0 if none. */
    long nextUpcomingTransitionMs(long nowMs, long windowMs) {
        if (windowMs <= 0L) return 0L;
        long best = 0L;
        for (Entry entry : entries.values()) {
            if (!entry.active || TYPE_TIMER.equals(entry.entryType)) continue;
            if (entry.snoozeAtMs > nowMs && !entry.skippedLocals.containsKey("snooze:" + entry.snoozeAtMs)) {
                long cand = entry.snoozeAtMs > nowMs + windowMs ? entry.snoozeAtMs - windowMs : entry.snoozeAtMs;
                if (cand > nowMs && (best == 0L || cand < best)) best = cand;
            }
            for (Occurrence occ : entry.occurrences) {
                if (occ.atMs <= nowMs || entry.fired.contains(occ.atMs)) continue;
                if (!occ.local.isEmpty() && entry.skippedLocals.containsKey(occ.local)) continue;
                long cand = occ.atMs > nowMs + windowMs ? occ.atMs - windowMs : occ.atMs;
                if (cand > nowMs && (best == 0L || cand < best)) best = cand;
            }
        }
        return best;
    }

    /** True while an alarm or timer that was allowed to fire may keep ringing. */
    boolean mayRing(String alarmId, String revision) {
        Entry entry = entries.get(alarmId);
        if (entry == null || !entry.revision.equals(revision)) return false;
        if (TYPE_TIMER.equals(entry.entryType)) return entry.active || "completed".equals(entry.reason);
        return entry.active;
    }

    /** Register what is still ahead after a boot, update, clock, timezone or permission change. Missed alarms are not replayed. */
    Plan rearm(boolean zoneChanged, boolean registrationsLost, TimeZone zone, long nowMs) {
        return rearm(zoneChanged, registrationsLost, zone, nowMs, 0L);
    }

    Plan rearm(boolean zoneChanged, boolean registrationsLost, TimeZone zone, long nowMs, long nowElapsedMs) {
        Plan plan = new Plan();
        for (Entry entry : entries.values()) {
            if (!entry.active) continue;
            if (TYPE_TIMER.equals(entry.entryType)) {
                if (registrationsLost) {
                    // After reboot, monotonic elapsed time resets; reconstruct remaining duration from persisted target wall time.
                    entry.armedMain.clear();
                    long remaining = entry.timerTargetWallMs - nowMs;
                    if (remaining > 500L) {
                        entry.timerRemainingMs = remaining;
                        entry.timerAnchoredElapsedMs = nowElapsedMs;
                        entry.armedMain.add(entry.timerTargetWallMs);
                        plan.arm.add(new Handle(entry.alarmId, KIND_TIMER, entry.timerTargetWallMs, nowElapsedMs + remaining));
                    } else {
                        entry.active = false;
                        entry.reason = "missed_reboot";
                        entry.changedAtMs = nowMs;
                        log(nowMs, entry.alarmId, "missed", "timer device off");
                    }
                } else if (!zoneChanged && nowElapsedMs > 0L) {
                    // Permission or package-replace refresh: re-arm with exact monotonic remaining duration, immune to wall-clock shifts!
                    long elapsedSinceAnchor = Math.max(0L, nowElapsedMs - entry.timerAnchoredElapsedMs);
                    long remaining = entry.timerRemainingMs - elapsedSinceAnchor;
                    if (remaining > 500L) {
                        plan.arm.add(new Handle(entry.alarmId, KIND_TIMER, entry.timerTargetWallMs, nowElapsedMs + remaining));
                    }
                }
                continue;
            }
            if (registrationsLost) {
                recordOverdue(entry, nowMs, ALARM_LATE_GRACE_MS, true);
                entry.armedMain.clear();
                entry.armedAdvance.clear();
                entry.due.clear();
                entry.armedSnooze = 0;
            }
            if (zoneChanged) {
                cancelHandles(entry, plan);
                entry.due.clear();
                List<Occurrence> moved = new ArrayList<>();
                for (Occurrence occurrence : entry.occurrences) {
                    long atMs = wallClockToEpoch(occurrence.local, zone);
                    moved.add(new Occurrence(atMs < 0 ? occurrence.atMs : atMs, occurrence.local));
                }
                entry.occurrences = moved;
            } else if (!registrationsLost) {
                collectDue(entry, nowMs);
                recordOverdue(entry, nowMs, ALARM_LATE_GRACE_MS);
            }
            if (registrationsLost) {
                long recent = 0L;
                for (Occurrence occurrence : entry.occurrences) {
                    if (occurrence.atMs <= nowMs && nowMs - occurrence.atMs <= ALARM_LATE_GRACE_MS
                            && !entry.fired.contains(occurrence.atMs) && !entry.skippedLocals.containsKey(occurrence.local)) {
                        recent = Math.max(recent, occurrence.atMs);
                    }
                }
                if (recent > 0L) {
                    entry.due.add(recent);
                    entry.armedMain.add(recent);
                    plan.arm.add(new Handle(entry.alarmId, KIND_MAIN, recent));
                }
                if (entry.snoozeAtMs > 0L && entry.snoozeAtMs <= nowMs && nowMs - entry.snoozeAtMs <= ALARM_LATE_GRACE_MS
                        && !entry.skippedLocals.containsKey("snooze:" + entry.snoozeAtMs)) {
                    plan.arm.add(new Handle(entry.alarmId, KIND_SNOOZE, entry.snoozeAtMs));
                }
            }
            armNext(entry, nowMs, plan);
        }
        return plan;
    }

    /** After a delivery, register the following occurrence of the same alarm. */
    Plan armFollowing(String alarmId, long nowMs) {
        Plan plan = new Plan();
        Entry entry = entries.get(alarmId);
        if (entry != null && entry.active && !TYPE_TIMER.equals(entry.entryType)) armNext(entry, nowMs, plan);
        return plan;
    }

    long nextAtMs(Entry entry, long nowMs) {
        if (TYPE_TIMER.equals(entry.entryType)) {
            return entry.active && entry.timerTargetWallMs > nowMs ? entry.timerTargetWallMs : 0;
        }
        long best = (entry.snoozeAtMs > nowMs && !entry.skippedLocals.containsKey("snooze:" + entry.snoozeAtMs))
                ? entry.snoozeAtMs : 0;
        for (Occurrence occurrence : entry.occurrences) {
            if (occurrence.atMs > nowMs && !entry.fired.contains(occurrence.atMs)
                    && (occurrence.local.isEmpty() || !entry.skippedLocals.containsKey(occurrence.local))
                    && (best == 0 || occurrence.atMs < best)) best = occurrence.atMs;
        }
        return best;
    }

    private void deactivate(Entry entry, long seq, String reason, long nowMs, Plan plan) {
        cancelHandles(entry, plan);
        boolean changed = entry.active || entry.reason.isEmpty();
        entry.active = false;
        entry.seq = seq;
        entry.snoozeAtMs = 0;
        entry.due.clear();
        entry.skippedLocals.clear();
        clearPendingSkipsForAlarm(entry.alarmId);
        entry.occurrences = new ArrayList<>();
        entry.params = new LinkedHashMap<>();
        entry.timerRemainingMs = 0;
        entry.timerAnchoredElapsedMs = 0;
        entry.timerTargetWallMs = 0;
        plan.stop.add(entry.alarmId);
        if (changed) {
            entry.reason = reason;
            entry.changedAtMs = nowMs;
            log(nowMs, entry.alarmId, "cancelled", reason);
        }
    }

    private void cancelHandles(Entry entry, Plan plan) {
        String mainKind = TYPE_TIMER.equals(entry.entryType) ? KIND_TIMER : KIND_MAIN;
        for (Long atMs : entry.armedMain) plan.cancel.add(new Handle(entry.alarmId, mainKind, atMs));
        for (Long atMs : entry.armedAdvance) plan.cancel.add(new Handle(entry.alarmId, KIND_ADVANCE, atMs));
        if (entry.armedSnooze != 0) plan.cancel.add(new Handle(entry.alarmId, KIND_SNOOZE, entry.armedSnooze));
        entry.armedMain.clear();
        entry.armedAdvance.clear();
        entry.armedSnooze = 0;
    }

    /** Remember alarms that are due and still on their way from Android. */
    private void collectDue(Entry entry, long nowMs) {
        Set<Long> keep = new HashSet<>();
        for (Long atMs : entry.armedMain) {
            if (atMs <= nowMs && nowMs - atMs <= DUE_RETENTION_MS && !entry.fired.contains(atMs)) keep.add(atMs);
        }
        entry.due = keep;
    }

    private void armNext(Entry entry, long nowMs, Plan plan) {
        long next = 0;
        for (Occurrence occurrence : entry.occurrences) {
            if (occurrence.atMs <= nowMs || entry.fired.contains(occurrence.atMs)) continue;
            if (!occurrence.local.isEmpty() && entry.skippedLocals.containsKey(occurrence.local)) continue;
            if (next == 0 || occurrence.atMs < next) next = occurrence.atMs;
        }
        Set<Long> armed = new HashSet<>();
        for (Long atMs : entry.armedMain) {
            if (atMs == next || (entry.due.contains(atMs) && !isOccurrenceEpochSkipped(entry, atMs))) armed.add(atMs);
            else plan.cancel.add(new Handle(entry.alarmId, KIND_MAIN, atMs));
        }
        if (next != 0) {
            armed.add(next);
            plan.arm.add(new Handle(entry.alarmId, KIND_MAIN, next));
        }
        entry.armedMain = armed;

        // Optional independent pre-alarm advance reminder for `next` occurrence only.
        long wantAdvanceOcc = 0L;
        long advanceFireAt = 0L;
        if (next != 0 && upcomingConfig.notificationsEnabled && upcomingConfig.notifyAlarms
                && upcomingConfig.advanceEnabled && upcomingConfig.normalizedAdvanceMin() > 0) {
            long candidate = next - upcomingConfig.normalizedAdvanceMin() * 60_000L;
            if (candidate > nowMs) {
                wantAdvanceOcc = next;
                advanceFireAt = candidate;
            }
        }
        Set<Long> nextAdv = new HashSet<>();
        for (Long occAt : entry.armedAdvance) {
            if (occAt == wantAdvanceOcc) nextAdv.add(occAt);
            else plan.cancel.add(new Handle(entry.alarmId, KIND_ADVANCE, occAt));
        }
        if (wantAdvanceOcc != 0L) {
            nextAdv.add(wantAdvanceOcc);
            plan.arm.add(new Handle(entry.alarmId, KIND_ADVANCE, wantAdvanceOcc, 0L, advanceFireAt));
        }
        entry.armedAdvance = nextAdv;

        if (entry.snoozeAtMs > nowMs && !entry.skippedLocals.containsKey("snooze:" + entry.snoozeAtMs)) {
            entry.armedSnooze = entry.snoozeAtMs;
            plan.arm.add(new Handle(entry.alarmId, KIND_SNOOZE, entry.snoozeAtMs));
        } else if (entry.armedSnooze != 0) {
            plan.cancel.add(new Handle(entry.alarmId, KIND_SNOOZE, entry.armedSnooze));
            entry.armedSnooze = 0;
        }
    }

    private void mergeIncomingSkipState(Entry entry, Request request, long nowMs) {
        Map<String, Long> merged = new LinkedHashMap<>();
        for (Map.Entry<String, Long> sk : request.skippedLocals.entrySet()) {
            merged.put(sk.getKey(), sk.getValue());
        }
        // Keep pending native closed-app skips until acknowledged by incoming request or superseded by a strictly newer undo.
        List<PendingSkip> keepPending = new ArrayList<>();
        for (PendingSkip ps : pendingSkips) {
            if (!ps.alarmId.equals(entry.alarmId)) {
                keepPending.add(ps);
                continue;
            }
            Long reqRestore = request.unskippedLocals.get(ps.localKey);
            if (reqRestore != null && reqRestore > ps.skippedAtMs) {
                continue; // Explicitly undone later in the planner.
            }
            Long reqSkip = request.skippedLocals.get(ps.localKey);
            if (reqSkip != null && reqSkip >= ps.skippedAtMs) {
                continue; // Planner acknowledged and persisted this native skip.
            }
            // Planner has not ingested this native skip yet; preserve it so reconciliation never resurrects the alarm!
            Long prev = merged.get(ps.localKey);
            if (prev == null || ps.skippedAtMs > prev) merged.put(ps.localKey, ps.skippedAtMs);
            keepPending.add(ps);
        }
        pendingSkips.clear();
        pendingSkips.addAll(keepPending);
        // Apply explicit undo-skip tombstones (strictly newer restore beats skip; ties favor skip).
        for (Map.Entry<String, Long> un : request.unskippedLocals.entrySet()) {
            Long skStamp = merged.get(un.getKey());
            if (skStamp != null && un.getValue() > skStamp) merged.remove(un.getKey());
        }
        entry.skippedLocals = merged;
        trimSkippedLocals(entry, nowMs);
    }

    private void recordPendingSkip(PendingSkip skip) {
        removePendingSkip(skip.alarmId, skip.localKey);
        pendingSkips.add(skip);
        while (pendingSkips.size() > MAX_PENDING_SKIPS) pendingSkips.remove(0);
    }

    private void removePendingSkip(String alarmId, String localKey) {
        pendingSkips.removeIf(item -> item.alarmId.equals(alarmId) && item.localKey.equals(localKey));
    }

    private void clearPendingSkipsForAlarm(String alarmId) {
        pendingSkips.removeIf(item -> item.alarmId.equals(alarmId));
    }

    private static void trimSkippedLocals(Entry entry, long nowMs) {
        long cutoff = nowMs - SKIP_RETENTION_MS;
        entry.skippedLocals.entrySet().removeIf(e -> e.getValue() > 0 && e.getValue() < cutoff);
        while (entry.skippedLocals.size() > MAX_SKIPS_PER_ENTRY) {
            String firstKey = entry.skippedLocals.keySet().iterator().next();
            entry.skippedLocals.remove(firstKey);
        }
    }

    static String localKeyForEpoch(Entry entry, long atMs) {
        for (Occurrence occ : entry.occurrences) {
            if (occ.atMs == atMs) return occ.local;
        }
        return "";
    }

    private static boolean isOccurrenceEpochSkipped(Entry entry, long atMs) {
        String key = localKeyForEpoch(entry, atMs);
        return !key.isEmpty() && entry.skippedLocals.containsKey(key);
    }

    private static boolean hasOccurrence(Entry entry, long atMs) {
        for (Occurrence occurrence : entry.occurrences) if (occurrence.atMs == atMs) return true;
        return false;
    }

    private static void markFired(Entry entry, long atMs) {
        entry.due.remove(atMs);
        if (!entry.fired.contains(atMs)) entry.fired.add(atMs);
        while (entry.fired.size() > MAX_FIRED) entry.fired.remove(0);
    }

    private void prune(long nowMs) {
        List<String> old = new ArrayList<>();
        for (Entry entry : entries.values()) {
            if (!entry.active && nowMs - entry.changedAtMs > TOMBSTONE_RETENTION_MS) old.add(entry.alarmId);
        }
        for (String alarmId : old) entries.remove(alarmId);
    }

    /**
     * Converts a local wall-clock string ("yyyy-MM-ddTHH:mm") into an epoch millisecond in `zone`.
     * Policy for DST transitions:
     * - Spring-forward gap (non-existent local time): advances to the first valid instant after the gap (never early).
     * - Fall-back overlap (ambiguous local time): deterministically selects the first (earlier DST) occurrence so a
     *   daily alarm never fires twice on fall-back day.
     */
    static long wallClockToEpoch(String local, TimeZone zone) {
        if (local == null || !local.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}")) return -1;
        int year = Integer.parseInt(local.substring(0, 4));
        int month = Integer.parseInt(local.substring(5, 7)) - 1;
        int day = Integer.parseInt(local.substring(8, 10));
        int hour = Integer.parseInt(local.substring(11, 13));
        int minute = Integer.parseInt(local.substring(14, 16));
        Calendar calendar = new GregorianCalendar(zone);
        calendar.clear();
        calendar.set(year, month, day, hour, minute, 0);
        long epoch = calendar.getTimeInMillis();
        // On DST fall-back overlap, GregorianCalendar can pick standard time; check one DST savings earlier to pick
        // the first valid occurrence with the exact same local wall-clock hour and minute.
        int savings = zone.getDSTSavings();
        if (savings > 0) {
            Calendar earlier = new GregorianCalendar(zone);
            earlier.setTimeInMillis(epoch - savings);
            if (earlier.get(Calendar.YEAR) == year
                    && earlier.get(Calendar.MONTH) == month
                    && earlier.get(Calendar.DAY_OF_MONTH) == day
                    && earlier.get(Calendar.HOUR_OF_DAY) == hour
                    && earlier.get(Calendar.MINUTE) == minute) {
                return earlier.getTimeInMillis();
            }
        }
        return epoch;
    }

    // Storage. One checksummed file written to a temporary name first. Reads Formats 1 to 4 and writes Format 4.

    static PlanadayAlarmLedger read(File file) {
        PlanadayAlarmLedger ledger = new PlanadayAlarmLedger();
        File source = file.exists() ? file : new File(file.getPath() + ".tmp");
        if (!source.exists()) return ledger;
        try {
            byte[] bytes = readAll(source);
            DataInputStream header = new DataInputStream(new ByteArrayInputStream(bytes));
            if (header.readInt() != MAGIC) throw new IOException("magic");
            int format = header.readInt();
            if (format != FORMAT_V1 && format != FORMAT_V2 && format != FORMAT_V3 && format != FORMAT) throw new IOException("format");
            long checksum = header.readLong();
            int length = header.readInt();
            if (length < 0 || length != header.available()) throw new IOException("length");
            byte[] body = new byte[length];
            header.readFully(body);
            CRC32 crc = new CRC32();
            crc.update(body);
            if (crc.getValue() != checksum) throw new IOException("checksum");
            ledger.readBody(new DataInputStream(new ByteArrayInputStream(body)), format);
            return ledger;
        } catch (IOException | RuntimeException error) {
            PlanadayAlarmLedger empty = new PlanadayAlarmLedger();
            empty.corrupt = true;
            return empty;
        }
    }

    void write(File file) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        writeBody(new DataOutputStream(body));
        byte[] bytes = body.toByteArray();
        CRC32 crc = new CRC32();
        crc.update(bytes);
        File temporary = new File(file.getPath() + ".tmp");
        try (FileOutputStream stream = new FileOutputStream(temporary)) {
            DataOutputStream out = new DataOutputStream(stream);
            out.writeInt(MAGIC);
            out.writeInt(FORMAT);
            out.writeLong(crc.getValue());
            out.writeInt(bytes.length);
            out.write(bytes);
            out.flush();
            stream.getFD().sync();
        }
        if (!temporary.renameTo(file) && (!file.delete() || !temporary.renameTo(file))) throw new IOException("rename");
    }

    private static byte[] readAll(File file) throws IOException {
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            return out.toByteArray();
        }
    }

    private void writeBody(DataOutputStream out) throws IOException {
        out.writeBoolean(initialized);
        out.writeInt(entries.size());
        for (Entry entry : entries.values()) {
            out.writeUTF(entry.alarmId);
            out.writeUTF(entry.scope);
            out.writeUTF(entry.revision);
            out.writeLong(entry.seq);
            out.writeBoolean(entry.active);
            out.writeUTF(entry.reason);
            out.writeLong(entry.changedAtMs);
            out.writeLong(entry.snoozeAtMs);
            out.writeBoolean(entry.exact);
            out.writeUTF(entry.lastError);
            out.writeUTF(entry.scheduleApi);
            out.writeLong(entry.scheduledAtWallMs);
            out.writeLong(entry.scheduledAtElapsedMs);
            out.writeUTF(entry.timeZoneId);
            out.writeUTF(entry.entryType);
            out.writeLong(entry.timerRemainingMs);
            out.writeLong(entry.timerAnchoredElapsedMs);
            out.writeLong(entry.timerTargetWallMs);
            out.writeInt(entry.occurrences.size());
            for (Occurrence occurrence : entry.occurrences) {
                out.writeLong(occurrence.atMs);
                out.writeUTF(occurrence.local);
            }
            writeLongs(out, entry.due);
            writeLongs(out, entry.fired);
            writeLongs(out, entry.armedMain);
            writeLongs(out, entry.armedAdvance);
            out.writeLong(entry.armedSnooze);
            out.writeInt(entry.skippedLocals.size());
            for (Map.Entry<String, Long> skip : entry.skippedLocals.entrySet()) {
                out.writeUTF(skip.getKey());
                out.writeLong(skip.getValue());
            }
            out.writeInt(entry.params.size());
            for (Map.Entry<String, String> param : entry.params.entrySet()) {
                out.writeUTF(param.getKey());
                out.writeUTF(param.getValue());
            }
        }
        out.writeInt(events.size());
        for (Event event : events) {
            out.writeLong(event.atMs);
            out.writeUTF(event.alarmId);
            out.writeUTF(event.kind);
            out.writeUTF(event.detail);
        }
        out.writeInt(timingSamples.size());
        for (TimingSample sample : timingSamples) {
            out.writeUTF(sample.alarmId);
            out.writeUTF(sample.kind);
            out.writeUTF(sample.scheduleApi);
            out.writeLong(sample.scheduledWallMs);
            out.writeLong(sample.receiverWallMs);
            out.writeLong(sample.receiverLatencyMs);
            out.writeLong(sample.notifDelayMs);
            out.writeLong(sample.fullScreenDelayMs);
            out.writeLong(sample.audioDelayMs);
            out.writeLong(sample.totalOnsetLatencyMs);
            out.writeBoolean(sample.exactPermitted);
            out.writeBoolean(sample.fullScreenAllowed);
            out.writeBoolean(sample.fullScreenAttached);
            out.writeBoolean(sample.dozeMode);
            out.writeBoolean(sample.batterySaver);
            out.writeBoolean(sample.screenInteractive);
            out.writeBoolean(sample.keyguardLocked);
            out.writeBoolean(sample.ignoringBatteryOpt);
            out.writeBoolean(sample.appAttached);
            out.writeUTF(sample.soundSource);
            out.writeInt(sample.rampSec);
            out.writeUTF(sample.timeZoneId);
        }
        // Format 3 tail: upcoming alarm notification configuration + unacknowledged native skips
        out.writeBoolean(upcomingConfig.enabled);
        out.writeInt(upcomingConfig.windowHours);
        out.writeBoolean(upcomingConfig.showActions);
        out.writeUTF(upcomingConfig.groupMode == null ? "grouped" : upcomingConfig.groupMode);
        out.writeBoolean(upcomingConfig.privacyPrivate);
        out.writeBoolean(upcomingConfig.advanceEnabled);
        out.writeInt(upcomingConfig.advanceMin);
        out.writeBoolean(upcomingConfig.notificationsEnabled);
        out.writeBoolean(upcomingConfig.notifyAlarms);
        out.writeBoolean(upcomingConfig.use24Hour);
        out.writeInt(pendingSkips.size());
        for (PendingSkip ps : pendingSkips) {
            out.writeUTF(ps.alarmId);
            out.writeUTF(ps.localKey);
            out.writeLong(ps.atMs);
            out.writeLong(ps.skippedAtMs);
            out.writeUTF(ps.revision);
            out.writeUTF(ps.kind);
        }
        // Format 4 tail: pinned alarms, unacknowledged Unpin taps and swiped-away pinned notifications
        writeStampMap(out, pinned);
        writeStampMap(out, pendingUnpins);
        writeStampMap(out, dismissedPins);
        out.flush();
    }

    private static void writeStampMap(DataOutputStream out, Map<String, Long> values) throws IOException {
        out.writeInt(values.size());
        for (Map.Entry<String, Long> item : values.entrySet()) {
            out.writeUTF(item.getKey());
            out.writeLong(item.getValue());
        }
    }

    private static void readStampMap(DataInputStream in, Map<String, Long> values) throws IOException {
        int count = in.readInt();
        if (count < 0 || count > MAX_PINNED * 4) throw new IOException("pins");
        for (int i = 0; i < count; i++) values.put(in.readUTF(), in.readLong());
    }

    private void readBody(DataInputStream in, int format) throws IOException {
        initialized = in.readBoolean();
        int count = in.readInt();
        for (int i = 0; i < count; i++) {
            Entry entry = new Entry(in.readUTF());
            entry.scope = in.readUTF();
            entry.revision = in.readUTF();
            entry.seq = in.readLong();
            entry.active = in.readBoolean();
            entry.reason = in.readUTF();
            entry.changedAtMs = in.readLong();
            entry.snoozeAtMs = in.readLong();
            entry.exact = in.readBoolean();
            entry.lastError = in.readUTF();
            if (format >= FORMAT_V2) {
                entry.scheduleApi = in.readUTF();
                entry.scheduledAtWallMs = in.readLong();
                entry.scheduledAtElapsedMs = in.readLong();
                entry.timeZoneId = in.readUTF();
                entry.entryType = in.readUTF();
                entry.timerRemainingMs = in.readLong();
                entry.timerAnchoredElapsedMs = in.readLong();
                entry.timerTargetWallMs = in.readLong();
            }
            int occurrences = in.readInt();
            for (int j = 0; j < occurrences; j++) entry.occurrences.add(new Occurrence(in.readLong(), in.readUTF()));
            readLongs(in, entry.due);
            readLongs(in, entry.fired);
            readLongs(in, entry.armedMain);
            if (format >= FORMAT_V3) readLongs(in, entry.armedAdvance);
            entry.armedSnooze = in.readLong();
            if (format >= FORMAT_V3) {
                int skipCount = in.readInt();
                for (int j = 0; j < skipCount; j++) entry.skippedLocals.put(in.readUTF(), in.readLong());
            }
            int params = in.readInt();
            Map<String, String> values = new HashMap<>();
            for (int j = 0; j < params; j++) values.put(in.readUTF(), in.readUTF());
            entry.params = new LinkedHashMap<>(values);
            entries.put(entry.alarmId, entry);
        }
        int eventCount = in.readInt();
        for (int i = 0; i < eventCount; i++) events.add(new Event(in.readLong(), in.readUTF(), in.readUTF(), in.readUTF()));
        if (format >= FORMAT_V2) {
            int sampleCount = in.readInt();
            for (int i = 0; i < sampleCount; i++) {
                TimingSample sample = new TimingSample();
                sample.alarmId = in.readUTF();
                sample.kind = in.readUTF();
                sample.scheduleApi = in.readUTF();
                sample.scheduledWallMs = in.readLong();
                sample.receiverWallMs = in.readLong();
                sample.receiverLatencyMs = in.readLong();
                sample.notifDelayMs = in.readLong();
                sample.fullScreenDelayMs = in.readLong();
                sample.audioDelayMs = in.readLong();
                sample.totalOnsetLatencyMs = in.readLong();
                sample.exactPermitted = in.readBoolean();
                sample.fullScreenAllowed = in.readBoolean();
                sample.fullScreenAttached = in.readBoolean();
                sample.dozeMode = in.readBoolean();
                sample.batterySaver = in.readBoolean();
                sample.screenInteractive = in.readBoolean();
                sample.keyguardLocked = in.readBoolean();
                sample.ignoringBatteryOpt = in.readBoolean();
                sample.appAttached = in.readBoolean();
                sample.soundSource = in.readUTF();
                sample.rampSec = in.readInt();
                sample.timeZoneId = in.readUTF();
                timingSamples.add(sample);
            }
        }
        if (format >= FORMAT_V3) {
            upcomingConfig.enabled = in.readBoolean();
            upcomingConfig.windowHours = in.readInt();
            upcomingConfig.showActions = in.readBoolean();
            upcomingConfig.groupMode = in.readUTF();
            upcomingConfig.privacyPrivate = in.readBoolean();
            upcomingConfig.advanceEnabled = in.readBoolean();
            upcomingConfig.advanceMin = in.readInt();
            upcomingConfig.notificationsEnabled = in.readBoolean();
            upcomingConfig.notifyAlarms = in.readBoolean();
            upcomingConfig.use24Hour = in.readBoolean();
            int psCount = in.readInt();
            for (int i = 0; i < psCount; i++) {
                pendingSkips.add(new PendingSkip(in.readUTF(), in.readUTF(), in.readLong(), in.readLong(), in.readUTF(), in.readUTF()));
            }
        }
        if (format >= FORMAT) {
            readStampMap(in, pinned);
            readStampMap(in, pendingUnpins);
            readStampMap(in, dismissedPins);
        }
    }

    private static void writeLongs(DataOutputStream out, Collection<Long> values) throws IOException {
        out.writeInt(values.size());
        for (Long value : values) out.writeLong(value);
    }

    private static void readLongs(DataInputStream in, Collection<Long> values) throws IOException {
        int count = in.readInt();
        for (int i = 0; i < count; i++) values.add(in.readLong());
    }
}
