package com.dayplana.planner;

public final class AlarmGainTest {
    public static void main(String[] args) {
        int checks = 0;
        for (int percent : new int[] {0, 1, 2, 3, 5, 10, 15, 25, 50, 75, 100}) {
            float target = percent / 100f;
            require(PlanadayAlarmGain.normalize(target, 0.85f) == target);
            require(PlanadayAlarmGain.at(target, 0, 0) == target);
            checks += 2;
            for (long duration : new long[] {5000L, 300_000L, 3_600_000L}) {
                float previous = PlanadayAlarmGain.at(target, -1L, duration);
                require(previous == 0);
                for (int step = 0; step <= 100; step++) {
                    float next = PlanadayAlarmGain.at(target, duration * step / 100, duration);
                    require(next >= previous && next <= target);
                    previous = next;
                }
                require(previous == target && PlanadayAlarmGain.at(target, duration + 1, duration) == target);
                checks += 103;
            }
        }
        require(PlanadayAlarmGain.normalize(-0.01f, 0.85f) == 0);
        require(PlanadayAlarmGain.normalize(2f, 0.85f) == 1);
        require(PlanadayAlarmGain.normalize(Float.NaN, 0.85f) == 0.85f);
        require(PlanadayAlarmGain.normalize(Float.POSITIVE_INFINITY, 0.85f) == 0.85f);
        System.out.println("AlarmGainTest passed " + (checks + 4) + " checks");
    }

    private static void require(boolean condition) {
        if (!condition) throw new AssertionError("Unexpected playback gain");
    }
}
