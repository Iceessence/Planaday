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

        // Prompt 2.4-F1: Format 2 (5.1.5) -> Format 3 upgrade compatibility
        File v2File = new File(dir, "ledger-v2.bin");
        java.io.ByteArrayOutputStream v2Body = new java.io.ByteArrayOutputStream();
        java.io.DataOutputStream v2Out = new java.io.DataOutputStream(v2Body);
        v2Out.writeBoolean(true); // initialized
        v2Out.writeInt(1); // 1 entry
        v2Out.writeUTF("legacy_v2_alarm");
        v2Out.writeUTF("account");
        v2Out.writeUTF("r2");
        v2Out.writeLong(11L);
        v2Out.writeBoolean(true);
        v2Out.writeUTF("");
        v2Out.writeLong(NOW);
        v2Out.writeLong(0L);
        v2Out.writeBoolean(true);
        v2Out.writeUTF("");
        v2Out.writeUTF("setAlarmClock"); // scheduleApi
        v2Out.writeLong(NOW); // scheduledAtWallMs
        v2Out.writeLong(1000L); // scheduledAtElapsedMs
        v2Out.writeUTF("UTC"); // timeZoneId
        v2Out.writeUTF("alarm"); // entryType
        v2Out.writeLong(0L); // timerRemainingMs
        v2Out.writeLong(0L); // timerAnchoredElapsedMs
        v2Out.writeLong(0L); // timerTargetWallMs
        v2Out.writeInt(1);
        v2Out.writeLong(NOW + HOUR);
        v2Out.writeUTF("2027-01-15T07:00");
        v2Out.writeInt(0); // due
        v2Out.writeInt(0); // fired
        v2Out.writeInt(1); // armedMain
        v2Out.writeLong(NOW + HOUR);
        v2Out.writeLong(0L); // armedSnooze
        v2Out.writeInt(0); // params
        v2Out.writeInt(0); // events
        v2Out.writeInt(0); // timingSamples
        v2Out.flush();
        byte[] v2Bytes = v2Body.toByteArray();
        java.util.zip.CRC32 v2Crc = new java.util.zip.CRC32();
        v2Crc.update(v2Bytes);
        try (FileOutputStream fos = new FileOutputStream(v2File)) {
            java.io.DataOutputStream hdr = new java.io.DataOutputStream(fos);
            hdr.writeInt(0x504C4131); // PLA1
            hdr.writeInt(2); // FORMAT_V2
            hdr.writeLong(v2Crc.getValue());
            hdr.writeInt(v2Bytes.length);
            hdr.write(v2Bytes);
        }
        PlanadayAlarmLedger upgradedV2 = PlanadayAlarmLedger.read(v2File);
        check("5.1.5 Format 2 ledger upgrades cleanly to Format 3 defaults",
                upgradedV2.initialized && !upgradedV2.corrupt
                        && upgradedV2.entry("legacy_v2_alarm") != null
                        && upgradedV2.upcomingConfig.windowHours == 12
                        && upgradedV2.upcomingConfig.advanceMin == 15
                        && upgradedV2.pendingSkips().isEmpty());

        // Prompt 2.4-F1: Per-occurrence Skip this one, undo, pendingSkips survival, advance reminders, and upcoming window
        PlanadayAlarmLedger f1 = new PlanadayAlarmLedger();
        f1.upcomingConfig.enabled = true;
        f1.upcomingConfig.windowHours = 12;
        f1.upcomingConfig.advanceEnabled = true;
        f1.upcomingConfig.advanceMin = 15;
        List<PlanadayAlarmLedger.Occurrence> recOccs = Arrays.asList(
                new PlanadayAlarmLedger.Occurrence(NOW + HOUR, "2027-01-15T08:00"),
                new PlanadayAlarmLedger.Occurrence(NOW + 25 * HOUR, "2027-01-16T08:00")
        );
        List<PlanadayAlarmLedger.Occurrence> secondOccs = Collections.singletonList(
                new PlanadayAlarmLedger.Occurrence(NOW + 4 * HOUR, "2027-01-15T11:00")
        );
        java.util.Map<String, String> p1 = new java.util.LinkedHashMap<>();
        p1.put("plainTitle", "Morning");
        p1.put("repeatSummary", "Every day");
        java.util.Map<String, String> p2 = new java.util.LinkedHashMap<>();
        p2.put("plainTitle", "Midday");
        p2.put("repeatSummary", "Once");
        PlanadayAlarmLedger.Plan initPlan = f1.apply("account", 1, Arrays.asList(
                new PlanadayAlarmLedger.Request("rec_1", "revA", false, recOccs, p1),
                new PlanadayAlarmLedger.Request("once_2", "revB", false, secondOccs, p2)
        ), NOW);
        check("advance reminder is armed 15 minutes before occurrence",
                initPlan.arm.stream().anyMatch(h -> "rec_1".equals(h.alarmId)
                        && PlanadayAlarmLedger.KIND_ADVANCE.equals(h.kind)
                        && h.atMs == NOW + HOUR
                        && h.fireAtMs == NOW + HOUR - 15L * 60_000L));
        check("12-hour upcoming window lists both alarms in chronological order",
                f1.computeUpcomingInWindow(NOW, 12L * HOUR).size() == 2
                        && "rec_1".equals(f1.computeUpcomingInWindow(NOW, 12L * HOUR).get(0).alarmId)
                        && "once_2".equals(f1.computeUpcomingInWindow(NOW, 12L * HOUR).get(1).alarmId));
        check("next upcoming transition equals earliest leaving occurrence",
                f1.nextUpcomingTransitionMs(NOW, 12L * HOUR) == NOW + HOUR);

        // Skip the SECOND (later) alarm while FIRST alarm is actively ringing — must NOT stop rec_1!
        PlanadayAlarmLedger.SkipOutcome skipSecond = f1.skipOccurrence("once_2", "2027-01-15T11:00", NOW + 4 * HOUR, "revB", "rec_1", NOW + HOUR, NOW + 1000L);
        check("skipping later alarm succeeds without stopping a different ringing alarm",
                skipSecond.ok && !skipSecond.alreadySkipped && skipSecond.plan.stop.isEmpty()
                        && f1.nextAtMs(f1.entry("once_2"), NOW + 1000L) == 0L
                        && f1.nextAtMs(f1.entry("rec_1"), NOW + 1000L) == NOW + HOUR);
        check("skipping same occurrence currently ringing is refused",
                !f1.skipOccurrence("rec_1", "2027-01-15T08:00", NOW + HOUR, "revA", "rec_1", NOW + HOUR, NOW + 1000L).ok);
        check("duplicate skip is idempotent",
                f1.skipOccurrence("once_2", "2027-01-15T11:00", NOW + 4 * HOUR, "revB", null, 0L, NOW + 2000L).alreadySkipped);
        check("skipped occurrence cannot fire or deliver advance reminder",
                !f1.decide("once_2", "revB", PlanadayAlarmLedger.KIND_MAIN, NOW + 4 * HOUR, NOW + 4 * HOUR).fire
                        && !f1.decide("once_2", "revB", PlanadayAlarmLedger.KIND_ADVANCE, NOW + 4 * HOUR, NOW + 4 * HOUR - 60_000L).fire);

        // Skip recurring alarm's first occurrence: arms following occurrence automatically & records pendingSkip!
        PlanadayAlarmLedger.SkipOutcome skipRec = f1.skipOccurrence("rec_1", "2027-01-15T08:00", NOW + HOUR, "revA", null, 0L, NOW + 3000L);
        check("skipping recurring occurrence keeps alarm active and arms tomorrow",
                skipRec.ok && f1.entry("rec_1").active
                        && f1.nextAtMs(f1.entry("rec_1"), NOW + 3000L) == NOW + 25 * HOUR
                        && f1.pendingSkips().size() == 2);

        // Format 3 write/read round-trip preserves pendingSkips, skippedLocals, and upcomingConfig across process kill/reboot
        File v3File = new File(dir, "ledger-v3.bin");
        f1.write(v3File);
        PlanadayAlarmLedger f1Reloaded = PlanadayAlarmLedger.read(v3File);
        check("Format 3 preserves upcomingConfig, skippedLocals and pendingSkips after restart",
                !f1Reloaded.corrupt && f1Reloaded.upcomingConfig.enabled
                        && f1Reloaded.upcomingConfig.advanceEnabled
                        && f1Reloaded.pendingSkips().size() == 2
                        && f1Reloaded.nextAtMs(f1Reloaded.entry("rec_1"), NOW + 4000L) == NOW + 25 * HOUR);

        // Stale WebView reconcile lacking the closed-app skip must NOT resurrect it!
        f1Reloaded.apply("account", 2, Arrays.asList(
                new PlanadayAlarmLedger.Request("rec_1", "revA", false, recOccs, p1),
                new PlanadayAlarmLedger.Request("once_2", "revB", false, secondOccs, p2)
        ), NOW + 5000L);
        check("unacknowledged WebView reconcile never resurrects closed-app native skip",
                f1Reloaded.nextAtMs(f1Reloaded.entry("rec_1"), NOW + 5000L) == NOW + 25 * HOUR
                        && f1Reloaded.pendingSkips().size() == 2);

        // Acknowledged WebView reconcile clears pendingSkip while keeping occurrence skipped
        java.util.Map<String, Long> ackRec = Collections.singletonMap("2027-01-15T08:00", NOW + 3000L);
        java.util.Map<String, Long> undoOnce = Collections.singletonMap("2027-01-15T11:00", NOW + 6000L);
        f1Reloaded.apply("account", 3, Arrays.asList(
                new PlanadayAlarmLedger.Request("rec_1", "revA", false, recOccs, p1, ackRec, null),
                new PlanadayAlarmLedger.Request("once_2", "revB", false, secondOccs, p2, null, undoOnce)
        ), NOW + 6000L);
        check("acknowledged skip clears pendingSkip and newer undo restores once_2",
                f1Reloaded.pendingSkips().isEmpty()
                        && f1Reloaded.nextAtMs(f1Reloaded.entry("rec_1"), NOW + 6000L) == NOW + 25 * HOUR
                        && f1Reloaded.nextAtMs(f1Reloaded.entry("once_2"), NOW + 6000L) == NOW + 4 * HOUR);

        // Expired undo is refused cleanly; future undo succeeds
        check("undo skip refuses expired occurrence",
                !f1Reloaded.undoSkipOccurrence("rec_1", "2027-01-15T08:00", NOW + HOUR, NOW + 2 * HOUR).ok);
        check("undo skip restores future occurrence",
                f1Reloaded.undoSkipOccurrence("rec_1", "2027-01-15T08:00", NOW + HOUR, NOW + 7000L).ok
                        && f1Reloaded.nextAtMs(f1Reloaded.entry("rec_1"), NOW + 7000L) == NOW + HOUR);

        // Advance reminder refused once occurrence already fired
        check("advance reminder fires before alarm",
                f1Reloaded.decide("rec_1", "revA", PlanadayAlarmLedger.KIND_ADVANCE, NOW + HOUR, NOW + HOUR - 15L * 60_000L).fire);
        check("main alarm fires",
                f1Reloaded.decide("rec_1", "revA", PlanadayAlarmLedger.KIND_MAIN, NOW + HOUR, NOW + HOUR).fire);
        check("late advance reminder after alarm fired is suppressed",
                !f1Reloaded.decide("rec_1", "revA", PlanadayAlarmLedger.KIND_ADVANCE, NOW + HOUR, NOW + HOUR + 5_000L).fire);

        // Timezone shift preserves wall-clock skip key
        f1Reloaded.skipOccurrence("once_2", "2027-01-15T11:00", NOW + 4 * HOUR, "revB", null, 0L, NOW + 8000L);
        f1Reloaded.rearm(true, false, TimeZone.getTimeZone("America/Los_Angeles"), NOW + 8000L, 1000L);
        check("wall-clock skip survives timezone change",
                f1Reloaded.nextAtMs(f1Reloaded.entry("once_2"), NOW + 8000L) == 0L);

        // Prompt 2.4.1A1 (OWNER-FIX-05): notification pins follow the alarm definition and never bring anything back
        List<PlanadayAlarmLedger.Occurrence> pinOccs = Arrays.asList(
                new PlanadayAlarmLedger.Occurrence(NOW + HOUR, "2027-01-15T08:00"),
                new PlanadayAlarmLedger.Occurrence(NOW + 25 * HOUR, "2027-01-16T08:00"),
                new PlanadayAlarmLedger.Occurrence(NOW + 49 * HOUR, "2027-01-17T08:00"));
        PlanadayAlarmLedger pins = new PlanadayAlarmLedger();
        pins.upcomingConfig.enabled = true;
        pins.upcomingConfig.windowHours = 2;
        pins.apply("account", 1, Arrays.asList(
                new PlanadayAlarmLedger.Request("rec_1", "revA", false, pinOccs, p1),
                new PlanadayAlarmLedger.Request("once_2", "revB", false, secondOccs, p2)), NOW);
        check("nothing pinned shows nothing", pins.computePinned(NOW).isEmpty());
        pins.setPinned(Arrays.asList(new PlanadayAlarmLedger.Pin("once_2", NOW - 10), new PlanadayAlarmLedger.Pin("rec_1", NOW - 10)));
        List<PlanadayAlarmLedger.UpcomingItem> shownPins = pins.computePinned(NOW);
        check("pinned alarms are listed in the order they ring",
                shownPins.size() == 2 && "rec_1".equals(shownPins.get(0).alarmId) && shownPins.get(0).atMs == NOW + HOUR
                        && "2027-01-15T08:00".equals(shownPins.get(0).localKey) && "Morning".equals(shownPins.get(0).title)
                        && "once_2".equals(shownPins.get(1).alarmId));
        check("a pinned alarm outside the upcoming window is still shown",
                pins.computeUpcomingInWindow(NOW, 2 * HOUR).size() == 1 && shownPins.get(1).atMs == NOW + 4 * HOUR);
        check("the live countdown starts 24 hours ahead and the ring itself is a transition",
                pins.nextPinnedTransitionMs(NOW) == NOW + HOUR);
        pins.skipOccurrence("rec_1", "2027-01-15T08:00", NOW + HOUR, "revA", null, 0L, NOW + 1000L);
        check("skipping moves a pinned repeating alarm to its next ring and keeps it on",
                pins.entry("rec_1").active && pins.computePinned(NOW + 1000L).get(1).atMs == NOW + 25 * HOUR
                        && "2027-01-16T08:00".equals(pins.computePinned(NOW + 1000L).get(1).localKey));
        pins.undoSkipOccurrence("rec_1", "2027-01-15T08:00", NOW + HOUR, NOW + 2000L);
        check("undoing the skip shows the restored ring again",
                "rec_1".equals(pins.computePinned(NOW + 2000L).get(0).alarmId) && pins.computePinned(NOW + 2000L).get(0).atMs == NOW + HOUR);
        check("the ring fires", pins.decide("rec_1", "revA", PlanadayAlarmLedger.KIND_MAIN, NOW + HOUR, NOW + HOUR).fire);
        check("after a ring the pin shows the following ring", pins.computePinned(NOW + HOUR + 1000L).stream()
                .anyMatch(item -> "rec_1".equals(item.alarmId) && item.atMs == NOW + 25 * HOUR));
        pins.skipOccurrence("once_2", "2027-01-15T11:00", NOW + 4 * HOUR, "revB", null, 0L, NOW + HOUR + 2000L);
        check("a skipped one-time alarm has no ring ahead and is hidden, but stays pinned",
                pins.computePinned(NOW + HOUR + 3000L).stream().noneMatch(item -> "once_2".equals(item.alarmId)) && pins.isPinned("once_2"));
        check("unpin records the tap", pins.unpin("rec_1", NOW + HOUR + 4000L) && !pins.unpin("rec_1", NOW + HOUR + 4100L));
        check("unpin hides only the pinned notification; the alarm keeps its schedule",
                pins.computePinned(NOW + HOUR + 5000L).isEmpty() && pins.entry("rec_1").active
                        && pins.nextAtMs(pins.entry("rec_1"), NOW + HOUR + 5000L) == NOW + 25 * HOUR
                        && pins.pendingUnpins().containsKey("rec_1"));
        pins.setPinned(Arrays.asList(new PlanadayAlarmLedger.Pin("rec_1", NOW - 10), new PlanadayAlarmLedger.Pin("once_2", NOW - 10)));
        check("a planner request from before the unpin cannot restore it",
                !pins.isPinned("rec_1") && pins.computePinned(NOW + HOUR + 6000L).isEmpty());
        pins.setPinned(Collections.singletonList(new PlanadayAlarmLedger.Pin("once_2", NOW - 10)));
        check("the planner acknowledging the unpin clears it", pins.pendingUnpins().isEmpty() && !pins.isPinned("rec_1"));
        pins.setPinned(Arrays.asList(new PlanadayAlarmLedger.Pin("rec_1", NOW + HOUR + 7000L), new PlanadayAlarmLedger.Pin("once_2", NOW - 10)));
        check("pinning again shows it again", pins.isPinned("rec_1") && pins.computePinned(NOW + HOUR + 7000L).size() == 1);
        pins.unpin("rec_1", NOW + HOUR + 8000L);
        pins.setPinned(Arrays.asList(new PlanadayAlarmLedger.Pin("rec_1", NOW + HOUR + 9000L), new PlanadayAlarmLedger.Pin("once_2", NOW - 10)));
        check("a pin switched on in the planner after the tap wins", pins.isPinned("rec_1") && pins.pendingUnpins().isEmpty());
        check("swiping the notification away hides that ring only", pins.dismissPin("rec_1", NOW + 25 * HOUR)
                && pins.computePinned(NOW + HOUR + 10_000L).isEmpty() && pins.isPinned("rec_1"));
        check("the following ring", pins.decide("rec_1", "revA", PlanadayAlarmLedger.KIND_MAIN, NOW + 25 * HOUR, NOW + 25 * HOUR).fire);
        check("a swiped-away pin returns for the following ring", pins.computePinned(NOW + 25 * HOUR + 1000L).stream()
                .anyMatch(item -> "rec_1".equals(item.alarmId) && item.atMs == NOW + 49 * HOUR));
        File v4File = new File(dir, "ledger-v4.bin");
        pins.dismissPin("rec_1", NOW + 49 * HOUR);
        pins.unpin("once_2", NOW + 25 * HOUR + 2000L);
        pins.write(v4File);
        PlanadayAlarmLedger pinsReloaded = PlanadayAlarmLedger.read(v4File);
        check("Format 4 keeps pins, unacknowledged unpins and dismissals across a restart or reboot",
                !pinsReloaded.corrupt && pinsReloaded.isPinned("rec_1") && !pinsReloaded.isPinned("once_2")
                        && pinsReloaded.pendingUnpins().get("once_2") == NOW + 25 * HOUR + 2000L
                        && pinsReloaded.computePinned(NOW + 25 * HOUR + 3000L).isEmpty());
        pinsReloaded.invalidate("rec_1", 50, "deleted", NOW + 25 * HOUR + 4000L);
        pinsReloaded.dismissPin("rec_1", 1L);
        pinsReloaded.rearm(false, true, TimeZone.getTimeZone("UTC"), NOW + 25 * HOUR + 5000L);
        check("a deleted alarm is never shown as pinned, even after a reboot",
                pinsReloaded.computePinned(NOW + 25 * HOUR + 5000L).isEmpty() && pinsReloaded.nextPinnedTransitionMs(NOW + 25 * HOUR + 5000L) == 0L);

        // A Format 3 file from 5.1.7 is the Format 4 body without the pin tail (three empty lists)
        PlanadayAlarmLedger beforePins = new PlanadayAlarmLedger();
        beforePins.upcomingConfig.enabled = true;
        beforePins.apply("account", 1, Collections.singletonList(new PlanadayAlarmLedger.Request("rec_1", "revA", false, pinOccs, p1)), NOW);
        File v4Plain = new File(dir, "ledger-v4-plain.bin");
        beforePins.write(v4Plain);
        byte[] v4Bytes = Files.readAllBytes(v4Plain.toPath());
        byte[] v3Body = Arrays.copyOfRange(v4Bytes, 20, v4Bytes.length - 12);
        java.util.zip.CRC32 v3Crc = new java.util.zip.CRC32();
        v3Crc.update(v3Body);
        File v3Only = new File(dir, "ledger-v3-only.bin");
        try (FileOutputStream fos = new FileOutputStream(v3Only)) {
            java.io.DataOutputStream hdr = new java.io.DataOutputStream(fos);
            hdr.writeInt(0x504C4131); // PLA1
            hdr.writeInt(3); // FORMAT_V3
            hdr.writeLong(v3Crc.getValue());
            hdr.writeInt(v3Body.length);
            hdr.write(v3Body);
        }
        PlanadayAlarmLedger upgradedV3 = PlanadayAlarmLedger.read(v3Only);
        check("5.1.7 Format 3 ledger upgrades cleanly with nothing pinned",
                !upgradedV3.corrupt && upgradedV3.initialized && upgradedV3.upcomingConfig.enabled
                        && upgradedV3.nextAtMs(upgradedV3.entry("rec_1"), NOW) == NOW + HOUR
                        && upgradedV3.computePinned(NOW).isEmpty() && upgradedV3.pendingUnpins().isEmpty());

        byte[] bytes = Files.readAllBytes(file.toPath());
        bytes[bytes.length - 3] ^= 0x55;
        try (FileOutputStream out = new FileOutputStream(file)) { out.write(bytes); }
        loaded = PlanadayAlarmLedger.read(file);
        check("damaged file fails closed", loaded.corrupt && !loaded.initialized && !fires(loaded, "b", "r1", NOW + HOUR, NOW + HOUR));
        check("damaged file can be rebuilt", loaded.apply("account", 40, Collections.singletonList(request("b", "r1", NOW + HOUR)), NOW).arm.size() == 1 && !loaded.corrupt);

        String timeRevision = "recurring|08:00|0123456|";
        ledger = new PlanadayAlarmLedger();
        ledger.apply("account", 1, Collections.singletonList(request("limit", timeRevision, NOW + HOUR, NOW + 25 * HOUR)), NOW);
        check("a callback outside the grace window stays silent", !fires(ledger, "limit", timeRevision, NOW + HOUR, NOW + HOUR + 300_001));
        check("late callback creates a missed outcome", ledger.events().stream().anyMatch(event ->
                PlanadayAlarmLedger.MISSED_OVERDUE.equals(event.kind) && event.alarmId.equals("limit") && event.atMs == NOW + HOUR));
        check("late occurrence does not cancel tomorrow", has(ledger.armFollowing("limit", NOW + HOUR + 300_001).arm, "limit", "main", NOW + 25 * HOUR));
        check("scheduled second day still rings", fires(ledger, "limit", timeRevision, NOW + 25 * HOUR, NOW + 25 * HOUR));
        check("expiry is independently journaled", ledger.recordMissed(ledger.entry("limit"), PlanadayAlarmLedger.KIND_MAIN,
                NOW + 25 * HOUR, PlanadayAlarmLedger.MISSED_DURATION));
        check("duplicate expiry does not change the missed outcome", !ledger.recordMissed(ledger.entry("limit"), PlanadayAlarmLedger.KIND_MAIN,
                NOW + 25 * HOUR, PlanadayAlarmLedger.MISSED_DURATION));
        ledger.write(file);
        check("format 4 retains both missed outcomes across reopen", PlanadayAlarmLedger.read(file).events().stream()
                .filter(event -> PlanadayAlarmLedger.isMissedEvent(event.kind)).count() == 2);

        ledger = new PlanadayAlarmLedger();
        ledger.apply("account", 1, Collections.singletonList(request("interrupted", timeRevision, NOW + HOUR)), NOW);
        check("the bounded fixture rings", fires(ledger, "interrupted", timeRevision, NOW + HOUR, NOW + HOUR));
        String deliveryKey = PlanadayAlarmLedger.deliveryKey(ledger.entry("interrupted"), PlanadayAlarmLedger.KIND_MAIN, NOW + HOUR);
        ledger.startDelivery(ledger.entry("interrupted"), NOW + HOUR, deliveryKey, true);
        ledger.recoverInterrupted("interrupted", NOW + HOUR);
        check("an owned bounded ring is not interrupted", ledger.events().stream().noneMatch(event -> PlanadayAlarmLedger.isMissedEvent(event.kind)));
        ledger.write(file);
        PlanadayAlarmLedger interrupted = PlanadayAlarmLedger.read(file);
        interrupted.recoverInterrupted(null, 0L);
        interrupted.recoverInterrupted(null, 0L);
        check("a killed service becomes one interrupted occurrence", interrupted.events().stream()
                .filter(event -> PlanadayAlarmLedger.MISSED_INTERRUPTED.equals(event.kind)).count() == 1);
        check("the interrupted delivery does not replay", !fires(interrupted, "interrupted", timeRevision, NOW + HOUR, NOW + HOUR + 60_000));

        ledger = new PlanadayAlarmLedger();
        ledger.apply("account", 1, Collections.singletonList(request("pending_boot", timeRevision, NOW + HOUR)), NOW);
        check("the pending boot fixture receives its callback", fires(ledger, "pending_boot", timeRevision, NOW + HOUR, NOW + HOUR));
        ledger.write(file);
        PlanadayAlarmLedger rebooted = PlanadayAlarmLedger.read(file);
        rebooted.rearm(false, true, TimeZone.getDefault(), NOW + HOUR + 1_000);
        rebooted.rearm(false, true, TimeZone.getDefault(), NOW + HOUR + 1_000);
        check("reboot settles a claimed delivery even inside the grace window", rebooted.events().stream()
                .filter(event -> PlanadayAlarmLedger.MISSED_OVERDUE.equals(event.kind) && "pending_boot".equals(event.alarmId)).count() == 1);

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
