package com.dayplana.planner;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.TimeZone;

/** Rules for alarm eligibility, run on the JVM by tests/nativeAlarmLedger.test.ts. Fixture IDs and times only. */
public final class AlarmLedgerTest {
    private static final long NOW = 1_800_000_000_000L;
    private static final long HOUR = 3_600_000L;
    private static int passed;

    private static void check(String what, boolean ok) {
        if (!ok) throw new AssertionError(what);
        passed++;
    }

    private static PlanadayAlarmLedger.Request request(String id, String revision, long... times) {
        return request(id, revision, false, times);
    }

    private static PlanadayAlarmLedger.Request request(String id, String revision, boolean retain, long... times) {
        List<PlanadayAlarmLedger.Occurrence> list = new ArrayList<>();
        for (long time : times) list.add(new PlanadayAlarmLedger.Occurrence(time, ""));
        return new PlanadayAlarmLedger.Request(id, revision, retain, list, Collections.singletonMap("title", id));
    }

    private static boolean fires(PlanadayAlarmLedger ledger, String id, String revision, long at, long now) {
        return ledger.decide(id, revision, PlanadayAlarmLedger.KIND_MAIN, at, now).fire;
    }

    private static boolean has(List<PlanadayAlarmLedger.Handle> handles, String id, String kind, long at) {
        for (PlanadayAlarmLedger.Handle handle : handles)
            if (handle.alarmId.equals(id) && handle.kind.equals(kind) && handle.atMs == at) return true;
        return false;
    }

    private static PlanadayAlarmLedger started() {
        PlanadayAlarmLedger ledger = new PlanadayAlarmLedger();
        ledger.apply("account", 10, Arrays.asList(request("a", "r1", NOW + HOUR, NOW + 25 * HOUR), request("b", "r1", NOW + HOUR)), NOW);
        return ledger;
    }

    public static void main(String[] args) throws Exception {
        PlanadayAlarmLedger ledger = started();
        check("positive control rings", fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR));
        check("same callback is delivered once", !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR + 5));
        check("recurring alarm registers its next occurrence",
                has(ledger.armFollowing("a", NOW + HOUR).arm, "a", "main", NOW + 25 * HOUR));

        ledger = started();
        PlanadayAlarmLedger.Plan plan = ledger.invalidate("a", 20, "deleted", NOW + 10);
        check("delete cancels the exact handle", has(plan.cancel, "a", "main", NOW + HOUR));
        check("delete leaves the other alarm alone", !has(plan.cancel, "b", "main", NOW + HOUR) && !plan.stop.contains("b"));
        check("deleted alarm is stopped if ringing", plan.stop.contains("a"));
        check("late callback of a deleted alarm is silent", !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR));
        check("unrelated alarm still rings", fires(ledger, "b", "r1", NOW + HOUR, NOW + HOUR));
        check("second delete is harmless", ledger.invalidate("a", 21, "deleted", NOW + 20).cancel.isEmpty());
        check("boot does not restore a deleted alarm", ledger.rearm(false, true, TimeZone.getTimeZone("UTC"), NOW + 30).arm.isEmpty()
                || !has(ledger.rearm(false, true, TimeZone.getTimeZone("UTC"), NOW + 30).arm, "a", "main", NOW + HOUR));

        plan = ledger.apply("account", 15, Collections.singletonList(request("a", "r1", NOW + HOUR)), NOW + 40);
        check("older schedule request cannot revive a deleted alarm", plan.stale.contains("a") && plan.arm.isEmpty());
        check("still silent after the older request", !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR));
        ledger.apply("account", 30, Collections.singletonList(request("a", "r2", NOW + 2 * HOUR)), NOW + 50);
        check("explicit enable gets a fresh schedule", fires(ledger, "a", "r2", NOW + 2 * HOUR, NOW + 2 * HOUR));
        check("callback from before the delete stays silent", !fires(ledger, "a", "r1", NOW + HOUR, NOW + 2 * HOUR));

        ledger = started();
        plan = ledger.apply("account", 11, Collections.singletonList(request("b", "r1", NOW + HOUR)), NOW + 5);
        check("alarm left out of the set is cancelled", has(plan.cancel, "a", "main", NOW + HOUR) && plan.stop.contains("a"));
        check("unknown alarm is silent", !fires(ledger, "never-registered", "r1", NOW + HOUR, NOW + HOUR));

        ledger = started();
        plan = ledger.apply("account", 12, Arrays.asList(request("a", "r2", NOW + 3 * HOUR), request("b", "r1", NOW + HOUR)), NOW + 5);
        check("edit cancels the old time", has(plan.cancel, "a", "main", NOW + HOUR));
        check("old time never rings", !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR));
        check("new time rings", fires(ledger, "a", "r2", NOW + 3 * HOUR, NOW + 3 * HOUR));

        ledger = started();
        check("snooze needs an active alarm", ledger.snooze("missing", NOW + HOUR, NOW) == null);
        ledger.snooze("a", NOW + 9 * 60_000, NOW);
        check("snooze rings", ledger.decide("a", "r1", "snooze", NOW + 9 * 60_000, NOW + 9 * 60_000).fire);
        ledger.snooze("a", NOW + 20 * 60_000, NOW + 10 * 60_000);
        plan = ledger.invalidate("a", 20, "deleted", NOW + 11 * 60_000);
        check("delete cancels the snooze", has(plan.cancel, "a", "snooze", NOW + 20 * 60_000));
        check("cancelled snooze is silent", !ledger.decide("a", "r1", "snooze", NOW + 20 * 60_000, NOW + 20 * 60_000).fire);
        check("a deleted alarm cannot be snoozed again", ledger.snooze("a", NOW + HOUR, NOW + 12 * 60_000) == null);

        ledger = started();
        ledger.apply("account", 12, Arrays.asList(request("a", "r1", NOW + 25 * HOUR), request("b", "r1", NOW + HOUR)), NOW + HOUR + 60_000);
        check("a late callback survives a reschedule of the same alarm", fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR + 180_000));
        ledger = started();
        ledger.apply("account", 12, Collections.singletonList(request("a", "r1")), NOW + HOUR + 1000);
        check("completed one-time alarm still delivers what is due", fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR + 2000));

        ledger = started();
        check("app may claim an occurrence first", ledger.claim("a", NOW + HOUR, NOW + HOUR));
        check("Android callback is then a duplicate", !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR + 10));
        check("second claim loses", !ledger.claim("a", NOW + HOUR, NOW + HOUR + 20));
        ledger = started();
        fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR);
        check("app cannot ring after Android did", !ledger.claim("a", NOW + HOUR, NOW + HOUR + 30));

        ledger = started();
        plan = ledger.apply("account", 12, Arrays.asList(request("a", "r1", true, NOW + HOUR), request("b", "r1", NOW + HOUR)), NOW + 5);
        check("hidden alarm stays registered", fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR));
        ledger.apply("account", 13, Collections.singletonList(request("hidden", "r1", true, NOW + HOUR)), NOW + 5);
        check("hidden alarm is not newly registered", !fires(ledger, "hidden", "r1", NOW + HOUR, NOW + HOUR));
        ledger = started();
        ledger.apply("other", 14, Collections.<PlanadayAlarmLedger.Request>emptyList(), NOW + 5);
        check("another account does not ring these alarms", !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR));
        check("reason names the account change", "other_account".equals(ledger.entry("a").reason));

        ledger = started();
        plan = ledger.rearm(false, true, TimeZone.getTimeZone("UTC"), NOW + 2 * HOUR);
        check("boot skips missed and registers the next", !has(plan.arm, "a", "main", NOW + HOUR) && has(plan.arm, "a", "main", NOW + 25 * HOUR));
        check("missed one-time is not replayed", !has(plan.arm, "b", "main", NOW + HOUR));

        long utc = PlanadayAlarmLedger.wallClockToEpoch("2026-12-02T07:00", TimeZone.getTimeZone("UTC"));
        ledger = new PlanadayAlarmLedger();
        ledger.apply("account", 1, Collections.singletonList(new PlanadayAlarmLedger.Request("z", "r", false,
                Collections.singletonList(new PlanadayAlarmLedger.Occurrence(utc, "2026-12-02T07:00")), Collections.<String, String>emptyMap())), utc - HOUR * 20);
        plan = ledger.rearm(true, false, TimeZone.getTimeZone("America/Los_Angeles"), utc - HOUR * 20);
        check("time zone change keeps the wall-clock time", has(plan.arm, "z", "main", utc + 8 * HOUR) && has(plan.cancel, "z", "main", utc));
        check("invalid local time is rejected", PlanadayAlarmLedger.wallClockToEpoch("tomorrow", TimeZone.getDefault()) == -1);

        File dir = Files.createTempDirectory("planaday-ledger").toFile();
        File file = new File(dir, "ledger.bin");
        check("missing file is not initialized", !PlanadayAlarmLedger.read(file).initialized);
        ledger = started();
        ledger.snooze("b", NOW + 5000, NOW);
        ledger.invalidate("a", 20, "deleted", NOW);
        ledger.write(file);
        ledger.write(file);
        PlanadayAlarmLedger loaded = PlanadayAlarmLedger.read(file);
        check("state survives a restart", loaded.initialized && !loaded.entry("a").active && loaded.entry("b").snoozeAtMs == NOW + 5000);
        check("deleted stays silent after a restart", !fires(loaded, "a", "r1", NOW + HOUR, NOW + HOUR));
        check("valid still rings after a restart", fires(loaded, "b", "r1", NOW + HOUR, NOW + HOUR));
        byte[] bytes = Files.readAllBytes(file.toPath());
        bytes[bytes.length - 3] ^= 0x55;
        try (FileOutputStream out = new FileOutputStream(file)) { out.write(bytes); }
        loaded = PlanadayAlarmLedger.read(file);
        check("damaged file fails closed", loaded.corrupt && !loaded.initialized && !fires(loaded, "b", "r1", NOW + HOUR, NOW + HOUR));
        check("damaged file can be rebuilt", loaded.apply("account", 40, Collections.singletonList(request("b", "r1", NOW + HOUR)), NOW).arm.size() == 1 && !loaded.corrupt);

        ledger = new PlanadayAlarmLedger();
        List<PlanadayAlarmLedger.Request> many = new ArrayList<>();
        for (int i = 0; i < 500; i++) many.add(request("id" + i, "r", NOW + HOUR));
        long start = System.nanoTime();
        check("identifiers never collide", ledger.apply("account", 1, many, NOW).arm.size() == 500);
        ledger.write(file);
        PlanadayAlarmLedger.read(file);
        System.out.println("500 alarms applied, written and read in " + (System.nanoTime() - start) / 1_000_000 + " ms");
        for (File child : dir.listFiles()) child.delete();
        dir.delete();
        System.out.println("PASSED " + passed);
    }
}
