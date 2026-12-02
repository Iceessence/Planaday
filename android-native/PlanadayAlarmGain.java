package com.dayplana.planner;

final class PlanadayAlarmGain {
    static final int MAX_RAMP_SECONDS = 3600;

    static float normalize(float value, float fallback) {
        return Float.isFinite(value) ? Math.max(0f, Math.min(1f, value)) : fallback;
    }

    static float at(float target, long elapsedMs, long durationMs) {
        if (durationMs <= 0 || elapsedMs >= durationMs) return target;
        if (elapsedMs <= 0) return 0f;
        return target * (elapsedMs / (float) durationMs);
    }
}
