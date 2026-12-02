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
        check("the retained late occurrence delivers only once", !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR + 180_001));
        ledger = started();
        ledger.apply("account", 12, Collections.singletonList(request("a", "r1", NOW + 25 * HOUR)),
                NOW + HOUR + PlanadayAlarmLedger.DUE_RETENTION_MS + 1);
        check("reconciliation drops elapsed handles outside the retention window", !fires(ledger, "a", "r1", NOW + HOUR, NOW + 4 * HOUR));

        ledger = started();
        check("clock-change fixture delivers its first occurrence", fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR + 25));
        plan = ledger.rearm(false, false, TimeZone.getTimeZone("UTC"), NOW + HOUR - 8000);
        check("setting the clock back does not rearm the delivered occurrence", !has(plan.arm, "a", "main", NOW + HOUR));
        check("the recorded occurrence cannot ring or be claimed again",
                !fires(ledger, "a", "r1", NOW + HOUR, NOW + HOUR + 5) && !ledger.claim("a", NOW + HOUR, NOW + HOUR + 10));
        check("a distinct upcoming occurrence still fires", fires(ledger, "a", "r1", NOW + 25 * HOUR, NOW + 25 * HOUR + 25));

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

        // Prompt 1.2: DST spring-forward gap (never early) and fall-back overlap (deterministic first occurrence)
        TimeZone la = TimeZone.getTimeZone("America/Los_Angeles");
        long springGap = PlanadayAlarmLedger.wallClockToEpoch("2026-03-08T02:30", la);
        long springAfter = PlanadayAlarmLedger.wallClockToEpoch("2026-03-08T03:30", la);
        check("DST spring-forward gap shifts forward, never early", springGap == springAfter);
        long fallOverlap = PlanadayAlarmLedger.wallClockToEpoch("2026-11-01T01:30", la);
        long fallBefore = PlanadayAlarmLedger.wallClockToEpoch("2026-11-01T00:30", la);
        check("DST fall-back overlap selects first occurrence (1h after 00:30 PDT)", fallOverlap - fallBefore == HOUR);

        // Prompt 1.2: Signed latency (early vs late) and TimingSample persistence
        ledger = started();
        PlanadayAlarmLedger.Decision earlyDec = ledger.decide("a", "r1", PlanadayAlarmLedger.KIND_MAIN, NOW + HOUR, NOW + HOUR - 150);
        check("early callback records negative signed latency", earlyDec.fire && earlyDec.latencyMs == -150);
        check("early event is logged as early", ledger.events().get(ledger.events().size() - 1).detail.contains("early 150 ms"));
        PlanadayAlarmLedger.Decision lateDec = ledger.decide("b", "r1", PlanadayAlarmLedger.KIND_MAIN, NOW + HOUR, NOW + HOUR + 420);
        check("late callback records positive signed latency", lateDec.fire && lateDec.latencyMs == 420);

        PlanadayAlarmLedger.TimingSample sample = new PlanadayAlarmLedger.TimingSample();
        sample.alarmId = "b";
        sample.kind = PlanadayAlarmLedger.KIND_MAIN;
        sample.scheduleApi = "setAlarmClock";
        sample.scheduledWallMs = NOW + HOUR;
        sample.receiverWallMs = NOW + HOUR + 420;
        sample.receiverLatencyMs = 420;
        sample.notifDelayMs = 18;
        sample.audioDelayMs = 64;
        sample.totalOnsetLatencyMs = 484;
        sample.exactPermitted = true;
        sample.fullScreenAllowed = true;
        sample.fullScreenAttached = true;
        sample.soundSource = "custom";
        sample.rampSec = 15;
        sample.timeZoneId = "America/Los_Angeles";
        ledger.recordTiming(sample);
        ledger.attachFullScreenDelay("b", 95);
        check("full-screen delay attaches to timing sample", ledger.timingSamples().get(0).fullScreenDelayMs == 95);
        // An earlier delivery whose screen never showed, then a newer one that did.
        PlanadayAlarmLedger.TimingSample unseen = new PlanadayAlarmLedger.TimingSample();
        unseen.alarmId = "b";
        ledger.recordTiming(unseen);
        PlanadayAlarmLedger.TimingSample later = new PlanadayAlarmLedger.TimingSample();
        later.alarmId = "b";
        ledger.recordTiming(later);
        ledger.attachFullScreenDelay("b", 40);
        ledger.attachFullScreenDelay("b", 70); // A repeated launch of the same screen.
        check("full-screen delay goes only to the newest delivery, once",
                later.fullScreenDelayMs == 40 && unseen.fullScreenDelayMs == -1L);

        // Prompt 1.2: Monotonic countdown timers + wall-clock immunity + reboot reconstruction
        long bootElapsed = 500_000L;
        PlanadayAlarmLedger.Plan timerPlan = ledger.scheduleTimer("tmr_1", 50, 90_000L, NOW + 90_000L, NOW, bootElapsed,
                Collections.singletonMap("title", "Tea"));
        check("timer schedules monotonic ELAPSED_REALTIME_WAKEUP handle",
                timerPlan.arm.size() == 1 && PlanadayAlarmLedger.KIND_TIMER.equals(timerPlan.arm.get(0).kind)
                        && timerPlan.arm.get(0).triggerElapsedMs == bootElapsed + 90_000L);
        // Wall-clock change (not reboot) keeps remaining monotonic duration intact
        PlanadayAlarmLedger.Plan wallShift = ledger.rearm(false, false, la, NOW + 3_600_000L, bootElapsed + 30_000L);
        check("wall-clock jump does not corrupt monotonic timer remaining duration",
                wallShift.arm.stream().anyMatch(h -> "tmr_1".equals(h.alarmId) && h.triggerElapsedMs == bootElapsed + 90_000L));
        // Reboot resets monotonic clock; reconstructs remaining duration from persisted targetWallMs
        PlanadayAlarmLedger.Plan afterReboot = ledger.rearm(false, true, la, NOW + 40_000L, 12_000L);
        check("reboot reconstructs remaining timer duration from wall target",
                afterReboot.arm.stream().anyMatch(h -> "tmr_1".equals(h.alarmId) && h.triggerElapsedMs == 12_000L + 50_000L));
        check("timer fires once and deactivates",
                ledger.decide("tmr_1", ledger.entry("tmr_1").revision, PlanadayAlarmLedger.KIND_TIMER, NOW + 90_000L, NOW + 90_050L).fire
                        && !ledger.entry("tmr_1").active);
        check("timer duplicate callback is suppressed",
                !ledger.decide("tmr_1", ledger.entry("tmr_1").revision, PlanadayAlarmLedger.KIND_TIMER, NOW + 90_000L, NOW + 90_100L).fire);
        // Prompt 1.2 audit: the open planner must not ring a deadline Android already delivered.
        check("planner claim after Android delivered a timer is refused",
                !ledger.claim("tmr_1", NOW + 90_000L, NOW + 92_000L));
        ledger.scheduleTimer("tmr_first", 51, 60_000L, NOW + 60_000L, NOW, bootElapsed, Collections.singletonMap("title", "Rice"));
        check("planner claim before Android delivery wins once", ledger.claim("tmr_first", NOW + 60_000L, NOW + 60_100L)
                && !ledger.claim("tmr_first", NOW + 60_000L, NOW + 60_200L));
        check("Android callback after the planner rang is suppressed",
                !ledger.decide("tmr_first", ledger.entry("tmr_first").revision, PlanadayAlarmLedger.KIND_TIMER, NOW + 60_000L, NOW + 60_300L).fire);
        // Prompt 1.2 audit: reconciliation stops timers the planner no longer runs.
        ledger.scheduleTimer("tmr_gone", 60, 600_000L, NOW + 600_000L, NOW, bootElapsed, Collections.singletonMap("title", "Tea"));
        ledger.scheduleTimer("tmr_kept", 61, 600_000L, NOW + 600_000L, NOW, bootElapsed, Collections.singletonMap("title", "Pasta"));
        ledger.scheduleTimer("tmr_newer", 90, 600_000L, NOW + 600_000L, NOW, bootElapsed, Collections.singletonMap("title", "Oven"));
        ledger.apply("account", 70, Collections.emptyList(), NOW + 1000L, null);
        check("reconcile without a timer list (older planner) keeps every timer armed",
                ledger.entry("tmr_gone").active && ledger.entry("tmr_kept").active);
        PlanadayAlarmLedger.Plan sweep = ledger.apply("account", 80, Collections.emptyList(), NOW + 1000L,
                Collections.singleton("tmr_kept"));
        check("reconcile stops a timer the planner no longer runs",
                !ledger.entry("tmr_gone").active && sweep.stop.contains("tmr_gone")
                        && sweep.cancel.stream().anyMatch(h -> "tmr_gone".equals(h.alarmId)));
        check("stopped timer callback stays silent",
                !ledger.decide("tmr_gone", ledger.entry("tmr_gone").revision, PlanadayAlarmLedger.KIND_TIMER, NOW + 600_000L, NOW + 600_000L).fire);
        check("reconcile keeps a running timer", ledger.entry("tmr_kept").active && !sweep.stop.contains("tmr_kept"));
        check("an older reconcile never stops a newer timer", ledger.entry("tmr_newer").active);

        File dir = Files.createTempDirectory("planaday-ledger").toFile();
        File file = new File(dir, "ledger.bin");
        check("missing file is not initialized", !PlanadayAlarmLedger.read(file).initialized);
        ledger = started();
        ledger.snooze("b", NOW + 5000, NOW);
        ledger.invalidate("a", 20, "deleted", NOW);
        ledger.recordTiming(sample);
        ledger.write(file);
        ledger.write(file);
        PlanadayAlarmLedger loaded = PlanadayAlarmLedger.read(file);
        check("state survives a restart", loaded.initialized && !loaded.entry("a").active && loaded.entry("b").snoozeAtMs == NOW + 5000);
        check("timing samples survive a restart", loaded.timingSamples().size() == 1 && "setAlarmClock".equals(loaded.timingSamples().get(0).scheduleApi) && loaded.timingSamples().get(0).fullScreenDelayMs == 95);
        check("deleted stays silent after a restart", !fires(loaded, "a", "r1", NOW + HOUR, NOW + HOUR));
        check("valid still rings after a restart", fires(loaded, "b", "r1", NOW + HOUR, NOW + HOUR));

        // Prompt 1.2: Backward compatibility with Format 1 ledger written by Planaday 5.0.4
        File v1File = new File(dir, "ledger-v1.bin");
        java.io.ByteArrayOutputStream v1Body = new java.io.ByteArrayOutputStream();
        java.io.DataOutputStream v1Out = new java.io.DataOutputStream(v1Body);
        v1Out.writeBoolean(true); // initialized
        v1Out.writeInt(1); // 1 entry
        v1Out.writeUTF("legacy_v1_alarm");
        v1Out.writeUTF("account");
        v1Out.writeUTF("r1");
        v1Out.writeLong(10L);
        v1Out.writeBoolean(true);
        v1Out.writeUTF("");
        v1Out.writeLong(NOW);
        v1Out.writeLong(0L);
        v1Out.writeBoolean(true);
        v1Out.writeUTF("");
        v1Out.writeInt(1);
        v1Out.writeLong(NOW + HOUR);
        v1Out.writeUTF("2027-01-15T07:00");
        v1Out.writeInt(0); // due
        v1Out.writeInt(0); // fired
        v1Out.writeInt(1); // armedMain
        v1Out.writeLong(NOW + HOUR);
        v1Out.writeLong(0L); // armedSnooze
        v1Out.writeInt(0); // params
        v1Out.writeInt(0); // events
        v1Out.flush();
        byte[] v1Bytes = v1Body.toByteArray();
        java.util.zip.CRC32 v1Crc = new java.util.zip.CRC32();
        v1Crc.update(v1Bytes);
        try (FileOutputStream fos = new FileOutputStream(v1File)) {
            java.io.DataOutputStream hdr = new java.io.DataOutputStream(fos);
            hdr.writeInt(0x504C4131); // PLA1
            hdr.writeInt(1); // FORMAT_V1
            hdr.writeLong(v1Crc.getValue());
            hdr.writeInt(v1Bytes.length);
            hdr.write(v1Bytes);
        }
        PlanadayAlarmLedger upgraded = PlanadayAlarmLedger.read(v1File);
        check("5.0.4 Format 1 ledger upgrades cleanly without corruption",
                upgraded.initialized && !upgraded.corrupt && upgraded.entry("legacy_v1_alarm") != null && upgraded.entry("legacy_v1_alarm").active);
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
