package com.dayplana.planner;

import android.os.SystemClock;

import androidx.media3.common.Player;

import com.getcapacitor.JSObject;

import java.util.ArrayDeque;
import java.util.Arrays;

/** Session measurements use the elapsed realtime clock and contain no track identities or URLs. */
final class PlanadayAudioMetrics {
    private static final int WINDOW = 80;
    private final ArrayDeque<Long> recent = new ArrayDeque<>();
    private long requestedAt = -1;
    private long awaitingOutputAt = -1;
    private long bufferingAt = -1;
    private long totalBufferingMs;
    private long lastStartupMs = -1;
    private long lastTransitionMs = -1;
    private long lastSeekMs = -1;
    private long firstOutputMs = -1;
    private long lastRecoveryMs = -1;
    private int errors;
    private int underruns;
    private String operation = "";
    private String decoder = "";
    private long decoderInitMs = -1;
    private volatile long throughputBps;

    void request(String kind) {
        operation = kind;
        requestedAt = SystemClock.elapsedRealtime();
        awaitingOutputAt = requestedAt;
        firstOutputMs = -1;
    }

    void cancelRequest() { requestedAt = -1; awaitingOutputAt = -1; }

    void state(int state, boolean shouldPlay) {
        long now = SystemClock.elapsedRealtime();
        if (state == Player.STATE_BUFFERING && shouldPlay) {
            if (bufferingAt < 0) bufferingAt = now;
        } else if (bufferingAt >= 0) {
            totalBufferingMs += now - bufferingAt;
            bufferingAt = -1;
        }
    }

    void advancing() {
        if (awaitingOutputAt < 0) return;
        firstOutputMs = SystemClock.elapsedRealtime() - awaitingOutputAt;
        awaitingOutputAt = -1;
        if (requestedAt >= 0) completed(firstOutputMs);
    }

    void playing() {
        if (requestedAt >= 0) completed(SystemClock.elapsedRealtime() - requestedAt);
    }

    private void completed(long ms) {
        if ("seek".equals(operation)) lastSeekMs = ms;
        else if ("transition".equals(operation)) lastTransitionMs = ms;
        else if ("recovery".equals(operation)) lastRecoveryMs = ms;
        else {
            lastStartupMs = ms;
            if (recent.size() >= WINDOW) recent.removeFirst();
            recent.addLast(ms);
        }
        requestedAt = -1;
    }

    void decoder(String name, long durationMs) {
        decoder = name != null && name.matches("[A-Za-z0-9._-]{1,110}") ? name : "";
        decoderInitMs = durationMs;
    }

    void bandwidth(long bitsPerSecond) { throughputBps = Math.max(0, bitsPerSecond); }
    long throughputBps() { return throughputBps; }
    void underrun() { underruns++; }
    void error() { errors++; cancelRequest(); }

    JSObject snapshot(long bufferedMs, PlanadayStreamCache cache) {
        JSObject value = new JSObject();
        value.put("lastStartupMs", lastStartupMs);
        value.put("firstOutputMs", firstOutputMs);
        value.put("lastTransitionMs", lastTransitionMs);
        value.put("lastSeekMs", lastSeekMs);
        value.put("lastRecoveryMs", lastRecoveryMs);
        value.put("bufferMs", bufferedMs);
        value.put("underruns", underruns);
        value.put("errors", errors);
        value.put("decoder", decoder);
        value.put("decoderInitMs", decoderInitMs);
        value.put("throughputBps", throughputBps);
        value.put("bufferingMs", totalBufferingMs + (bufferingAt < 0 ? 0 : SystemClock.elapsedRealtime() - bufferingAt));
        value.put("cacheBytes", cache.storedBytes());
        value.put("availableBytes", cache.freeBytes());
        value.put("networkBytes", cache.networkBytes());
        value.put("reusedBytes", cache.reusedBytes());
        value.put("preloadCount", cache.preloadCount());
        value.put("completedPreloads", cache.completedPreloads());
        value.put("memoryBytes", Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory());
        long[] sorted = new long[recent.size()];
        int index = 0;
        long sum = 0;
        for (long observation : recent) { sorted[index++] = observation; sum += observation; }
        value.put("sampleCount", sorted.length);
        if (sorted.length > 0) {
            Arrays.sort(sorted);
            value.put("meanStartupMs", sum / sorted.length);
            value.put("medianStartupMs", (sorted[(sorted.length - 1) / 2] + sorted[sorted.length / 2]) / 2);
            value.put("p95StartupMs", sorted[Math.max(0, (int) Math.ceil(sorted.length * .95) - 1)]);
        }
        return value;
    }
}
