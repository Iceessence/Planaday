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
 * Durable record of which Planaday alarms may ring on this device. Plain Java with no Android types, so the rules run
 * in ordinary JVM tests. The receiver consults it even when the WebView is not running.
 *
 * Every entry carries the logical alarm ID, a schedule revision and a sequence number from the planner. Removing an
 * alarm leaves an inactive entry, so a late callback or an older request cannot bring it back.
 */
final class PlanadayAlarmLedger {
    static final String KIND_MAIN = "main";
    static final String KIND_SNOOZE = "snooze";
    /** A due alarm can arrive late when Android uses inexact delivery. Keep it valid for this long. */
    static final long DUE_RETENTION_MS = 2L * 60 * 60 * 1000;
    static final long TOMBSTONE_RETENTION_MS = 120L * 24 * 60 * 60 * 1000;

    private static final int MAGIC = 0x504C4131; // PLA1
    private static final int FORMAT = 1;
    private static final int MAX_EVENTS = 60;
    private static final int MAX_FIRED = 24;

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
        final long atMs;

        Handle(String alarmId, String kind, long atMs) {
            this.alarmId = alarmId;
            this.kind = kind;
            this.atMs = atMs;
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

        Decision(boolean fire, String reason) {
            this.fire = fire;
            this.reason = reason;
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

    boolean initialized;
    boolean corrupt;
    private final Map<String, Entry> entries = new LinkedHashMap<>();
    private final List<Event> events = new ArrayList<>();

    Collection<Entry> entries() {
        return entries.values();
    }

    Entry entry(String alarmId) {
        return entries.get(alarmId);
    }

    List<Event> events() {
        return events;
    }

    void log(long nowMs, String alarmId, String kind, String detail) {
        events.add(new Event(nowMs, alarmId, kind, detail));
        while (events.size() > MAX_EVENTS) events.remove(0);
    }

    /** Replace the complete set of alarms that may ring. Anything left out stops being eligible. */
    Plan apply(String scope, long seq, List<Request> requests, long nowMs) {
        Plan plan = new Plan();
        Set<String> wanted = new HashSet<>();
        for (Request request : requests) wanted.add(request.alarmId);
        for (Entry entry : entries.values()) {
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

    /** Make one alarm ineligible. Unknown IDs also get a marker, so late callbacks stay silent. */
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

    /** Called when Android delivers a managed callback. A positive answer also records the delivery. */
    Decision decide(String alarmId, String revision, String kind, long atMs, long nowMs) {
        Entry entry = entries.get(alarmId);
        String refusal = null;
        if (entry == null) refusal = "unknown";
        else if (!entry.active) refusal = "cancelled";
        else if (!entry.revision.equals(revision)) refusal = "obsolete_revision";
        else if (KIND_SNOOZE.equals(kind)) {
            if (entry.snoozeAtMs != atMs || atMs == 0) refusal = "obsolete_snooze";
        } else if (entry.fired.contains(atMs)) refusal = "duplicate";
        else if (!entry.due.contains(atMs) && !hasOccurrence(entry, atMs)) refusal = "obsolete_occurrence";
        if (refusal != null) {
            log(nowMs, alarmId, "suppressed", refusal);
            return new Decision(false, refusal);
        }
        if (KIND_SNOOZE.equals(kind)) {
            entry.snoozeAtMs = 0;
            entry.armedSnooze = 0;
        } else {
            markFired(entry, atMs);
            entry.armedMain.remove(atMs);
        }
        log(nowMs, alarmId, "delivered", kind + " late " + Math.max(0, nowMs - atMs) + " ms");
        return new Decision(true, "");
    }

    /** The open app wants to ring. Only the first of the app and the Android callback gets to. */
    boolean claim(String alarmId, long atMs, long nowMs) {
        Entry entry = entries.get(alarmId);
        if (entry == null || !entry.active) return true; // The planner has already checked its own record.
        if (entry.fired.contains(atMs)) return false;
        markFired(entry, atMs);
        log(nowMs, alarmId, "delivered", "app");
        return true;
    }

    Plan snooze(String alarmId, long atMs, long nowMs) {
        Entry entry = entries.get(alarmId);
        if (entry == null || !entry.active || atMs <= nowMs) return null;
        Plan plan = new Plan();
        if (entry.armedSnooze != 0) plan.cancel.add(new Handle(alarmId, KIND_SNOOZE, entry.armedSnooze));
        entry.snoozeAtMs = atMs;
        entry.armedSnooze = atMs;
        plan.arm.add(new Handle(alarmId, KIND_SNOOZE, atMs));
        log(nowMs, alarmId, "snoozed", "");
        return plan;
    }

    /** True while an alarm that was allowed to fire may keep ringing. */
    boolean mayRing(String alarmId, String revision) {
        Entry entry = entries.get(alarmId);
        return entry != null && entry.active && entry.revision.equals(revision);
    }

    /** Register what is still ahead after a boot, update, clock or time zone change. Missed alarms are not replayed. */
    Plan rearm(boolean zoneChanged, boolean registrationsLost, TimeZone zone, long nowMs) {
        Plan plan = new Plan();
        for (Entry entry : entries.values()) {
            if (!entry.active) continue;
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
        if (entry != null && entry.active) armNext(entry, nowMs, plan);
        return plan;
    }

    long nextAtMs(Entry entry, long nowMs) {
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
        plan.stop.add(entry.alarmId);
        if (changed) {
            entry.reason = reason;
            entry.changedAtMs = nowMs;
            log(nowMs, entry.alarmId, "cancelled", reason);
        }
    }

    private void cancelHandles(Entry entry, Plan plan) {
        for (Long atMs : entry.armedMain) plan.cancel.add(new Handle(entry.alarmId, KIND_MAIN, atMs));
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

    static long wallClockToEpoch(String local, TimeZone zone) {
        if (local == null || !local.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}")) return -1;
        Calendar calendar = new GregorianCalendar(zone);
        calendar.clear();
        calendar.set(Integer.parseInt(local.substring(0, 4)), Integer.parseInt(local.substring(5, 7)) - 1,
                Integer.parseInt(local.substring(8, 10)), Integer.parseInt(local.substring(11, 13)),
                Integer.parseInt(local.substring(14, 16)), 0);
        return calendar.getTimeInMillis();
    }

    // Storage. One checksummed file written to a temporary name first.

    static PlanadayAlarmLedger read(File file) {
        PlanadayAlarmLedger ledger = new PlanadayAlarmLedger();
        File source = file.exists() ? file : new File(file.getPath() + ".tmp");
        if (!source.exists()) return ledger;
        try {
            byte[] bytes = readAll(source);
            DataInputStream header = new DataInputStream(new ByteArrayInputStream(bytes));
            if (header.readInt() != MAGIC || header.readInt() != FORMAT) throw new IOException("format");
            long checksum = header.readLong();
            int length = header.readInt();
            if (length < 0 || length != header.available()) throw new IOException("length");
            byte[] body = new byte[length];
            header.readFully(body);
            CRC32 crc = new CRC32();
            crc.update(body);
            if (crc.getValue() != checksum) throw new IOException("checksum");
            ledger.readBody(new DataInputStream(new ByteArrayInputStream(body)));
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
        out.flush();
    }

    private void readBody(DataInputStream in) throws IOException {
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
