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
    static final String TYPE_ALARM = "alarm";
    static final String TYPE_TIMER = "timer";

    /** A due alarm can arrive late when Android uses inexact delivery. Keep it valid for this long. */
    static final long DUE_RETENTION_MS = 2L * 60 * 60 * 1000;
    static final long TOMBSTONE_RETENTION_MS = 120L * 24 * 60 * 60 * 1000;

    private static final int MAGIC = 0x504C4131; // PLA1
    private static final int FORMAT_V1 = 1;
    private static final int FORMAT = 2;
    private static final int MAX_EVENTS = 60;
    private static final int MAX_FIRED = 24;
    private static final int MAX_TIMING_SAMPLES = 30;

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

        Request(String alarmId, String revision, boolean retainOnly, List<Occurrence> occurrences, Map<String, String> params) {
            this.alarmId = alarmId;
            this.revision = revision;
            this.retainOnly = retainOnly;
            this.occurrences = occurrences;
            this.params = params;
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
        long armedSnooze;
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
        final long atMs; // Wall epoch for main/snooze, or target wall epoch for timer identity
        final long triggerElapsedMs; // Non-zero for ELAPSED_REALTIME_WAKEUP timers

        Handle(String alarmId, String kind, long atMs) {
            this(alarmId, kind, atMs, 0L);
        }

        Handle(String alarmId, String kind, long atMs, long triggerElapsedMs) {
            this.alarmId = alarmId;
            this.kind = kind;
            this.atMs = atMs;
            this.triggerElapsedMs = triggerElapsedMs;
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
    private final Map<String, Entry> entries = new LinkedHashMap<>();
    private final List<Event> events = new ArrayList<>();
    private final List<TimingSample> timingSamples = new ArrayList<>();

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
        while (events.size() > MAX_EVENTS) events.remove(0);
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
            } else {
                cancelHandles(entry, plan);
                if (entry.active) plan.stop.add(entry.alarmId);
                entry.snoozeAtMs = 0;
                entry.due.clear();
                entry.fired.clear();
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
        } else if (KIND_TIMER.equals(kind)) {
            if (entry.fired.contains(atMs)) refusal = "duplicate";
            else if (entry.timerTargetWallMs != atMs && !hasOccurrence(entry, atMs)) refusal = "obsolete_timer";
        } else if (entry.fired.contains(atMs)) refusal = "duplicate";
        else if (!entry.due.contains(atMs) && !hasOccurrence(entry, atMs)) refusal = "obsolete_occurrence";
        long latencyMs = nowMs - atMs;
        if (refusal != null) {
            log(nowMs, alarmId, "suppressed", refusal);
            return new Decision(false, refusal, latencyMs);
        }
        if (KIND_SNOOZE.equals(kind)) {
            entry.snoozeAtMs = 0;
            entry.armedSnooze = 0;
        } else if (KIND_TIMER.equals(kind)) {
            markFired(entry, atMs);
            entry.armedMain.remove(atMs);
            entry.active = false;
            entry.reason = "completed";
            entry.changedAtMs = nowMs;
        } else {
            markFired(entry, atMs);
            entry.armedMain.remove(atMs);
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
        }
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
                for (Long atMs : entry.armedMain) {
                    if (atMs <= nowMs && !entry.fired.contains(atMs)) log(nowMs, entry.alarmId, "missed", "device off");
                }
                entry.armedMain.clear();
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
        long best = entry.snoozeAtMs > nowMs ? entry.snoozeAtMs : 0;
        for (Occurrence occurrence : entry.occurrences) {
            if (occurrence.atMs > nowMs && !entry.fired.contains(occurrence.atMs) && (best == 0 || occurrence.atMs < best)) best = occurrence.atMs;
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
        if (entry.armedSnooze != 0) plan.cancel.add(new Handle(entry.alarmId, KIND_SNOOZE, entry.armedSnooze));
        entry.armedMain.clear();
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
            if (next == 0 || occurrence.atMs < next) next = occurrence.atMs;
        }
        Set<Long> armed = new HashSet<>();
        for (Long atMs : entry.armedMain) {
            if (atMs == next || entry.due.contains(atMs)) armed.add(atMs);
            else plan.cancel.add(new Handle(entry.alarmId, KIND_MAIN, atMs));
        }
        if (next != 0) {
            armed.add(next);
            plan.arm.add(new Handle(entry.alarmId, KIND_MAIN, next));
        }
        entry.armedMain = armed;
        if (entry.snoozeAtMs > nowMs) {
            entry.armedSnooze = entry.snoozeAtMs;
            plan.arm.add(new Handle(entry.alarmId, KIND_SNOOZE, entry.snoozeAtMs));
        }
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

    // Storage. One checksummed file written to a temporary name first. Supports reading Format 1 and Format 2.

    static PlanadayAlarmLedger read(File file) {
        PlanadayAlarmLedger ledger = new PlanadayAlarmLedger();
        File source = file.exists() ? file : new File(file.getPath() + ".tmp");
        if (!source.exists()) return ledger;
        try {
            byte[] bytes = readAll(source);
            DataInputStream header = new DataInputStream(new ByteArrayInputStream(bytes));
            if (header.readInt() != MAGIC) throw new IOException("magic");
            int format = header.readInt();
            if (format != FORMAT_V1 && format != FORMAT) throw new IOException("format");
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
            out.writeLong(entry.armedSnooze);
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
        out.flush();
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
            if (format >= FORMAT) {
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
            entry.armedSnooze = in.readLong();
            int params = in.readInt();
            Map<String, String> values = new HashMap<>();
            for (int j = 0; j < params; j++) values.put(in.readUTF(), in.readUTF());
            entry.params = new LinkedHashMap<>(values);
            entries.put(entry.alarmId, entry);
        }
        int eventCount = in.readInt();
        for (int i = 0; i < eventCount; i++) events.add(new Event(in.readLong(), in.readUTF(), in.readUTF(), in.readUTF()));
        if (format >= FORMAT) {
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
