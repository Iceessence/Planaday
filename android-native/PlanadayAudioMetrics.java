package com.dayplana.planner;

import android.media.AudioFormat;
import android.os.SystemClock;

import androidx.media3.common.Player;

import com.getcapacitor.JSObject;

import java.util.ArrayDeque;
import java.util.Arrays;

/** Session measurements use the elapsed realtime clock and contain no track identities or URLs. */
final class PlanadayAudioMetrics {
    private static final int WINDOW = 80;
    /** An AudioTrack created this close to an automatic transition means the output was reconfigured there. */
    private static final long TRANSITION_WINDOW_MS = 1500;
    private final ArrayDeque<Long> recent = new ArrayDeque<>();
    private final ArrayDeque<Long> transitions = new ArrayDeque<>();
    private long requestedAt = -1;
    private long requestedWallAt = -1;
    private long awaitingOutputAt = -1;
    private long bufferingAt = -1;
    private long totalBufferingMs;
    private long lastStartupMs = -1;
    private long lastTransitionMs = -1;
    private long lastSeekMs = -1;
    private long lastResumeMs = -1;
    private long firstOutputMs = -1;
    private long lastRecoveryMs = -1;
    private int errors;
    private int underruns;
    private String operation = "";
    private String decoder = "";
    private long decoderInitMs = -1;
    private volatile long throughputBps;

    // Stages of the latest request, measured from the moment the main thread handled it.
    private volatile long stageStart = -1;
    private String stageKind = "";
    private long appMs = -1;
    private long bridgeMs = -1;
    private long mainThreadMs = -1;
    private volatile long stageSourceMs = -1;
    private long stageDecoderMs = -1;
    private long stageAudioTrackMs = -1;
    private long stageReadyMs = -1;
    private long stageFirstAudioMs = -1;
    private long stagePlayoutStartMs = -1;
    private volatile long sourceOpenMs = -1;
    private volatile String sourceKind = "";

    // Output configuration and gapless evidence.
    private int audioTrackInits;
    private int outputSampleRate;
    private int outputChannels;
    private String outputEncoding = "";
    private long outputBufferMs = -1;
    private long outputStartThresholdMs = -1;
    private boolean outputOffload;
    private long lastTrackInitAt = -1;
    private long pendingAutoAt = -1;
    private long lastAutoAt = -1;
    private int autoTransitions;
    private int reconfiguredTransitions;
    private int transitionUnderruns;

    void request(String kind) {
        operation = kind;
        requestedAt = SystemClock.elapsedRealtime();
        requestedWallAt = System.currentTimeMillis();
        awaitingOutputAt = requestedAt;
        firstOutputMs = -1;
        stageStart = requestedAt;
        stageKind = kind;
        appMs = bridgeMs = mainThreadMs = -1;
        stageSourceMs = stageDecoderMs = stageAudioTrackMs = stageReadyMs = stageFirstAudioMs = stagePlayoutStartMs = -1;
        sourceOpenMs = -1;
        sourceKind = "";
    }

    /**
     * The app's own share of a request: its processing before the native call, the bridge crossing, and the wait for
     * the player thread. Wall-clock values come from the same device, and implausible values are discarded.
     */
    void client(long sentWallMs, long receivedWallMs, long clientProcessingMs) {
        if (stageStart < 0) return;
        long now = System.currentTimeMillis();
        if (sentWallMs > 0 && receivedWallMs >= sentWallMs && receivedWallMs - sentWallMs < 60_000) bridgeMs = receivedWallMs - sentWallMs;
        if (receivedWallMs > 0 && now >= receivedWallMs && now - receivedWallMs < 60_000) mainThreadMs = now - receivedWallMs;
        if (clientProcessingMs >= 0 && clientProcessingMs < 120_000) appMs = clientProcessingMs;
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

    /** Startup, switching, seek and recovery times end when the audio clock first advances. */
    void advancing(long playoutStartSystemTimeMs) {
        if (awaitingOutputAt < 0) return;
        long now = SystemClock.elapsedRealtime();
        long wallNow = System.currentTimeMillis();
        firstOutputMs = now - awaitingOutputAt;
        awaitingOutputAt = -1;
        if (stageStart >= 0 && stageFirstAudioMs < 0) {
            stageFirstAudioMs = now - stageStart;
            if (playoutStartSystemTimeMs > 0 && requestedWallAt > 0
                    && playoutStartSystemTimeMs <= wallNow + 5
                    && playoutStartSystemTimeMs >= requestedWallAt) {
                stagePlayoutStartMs = Math.min(stageFirstAudioMs, playoutStartSystemTimeMs - requestedWallAt);
            }
        }
        if (requestedAt >= 0 && !"resume".equals(operation)) completed(now - requestedAt);
    }

    /**
     * Player readiness. Media3 does not report a new audio clock advance after every resume, so a resume is timed to
     * the playing state and kept apart from startup.
     */
    void playing() {
        long now = SystemClock.elapsedRealtime();
        if (stageStart >= 0 && stageReadyMs < 0) stageReadyMs = now - stageStart;
        if (requestedAt >= 0 && "resume".equals(operation)) completed(now - requestedAt);
    }

    private void completed(long ms) {
        if ("seek".equals(operation)) lastSeekMs = ms;
        else if ("transition".equals(operation)) {
            lastTransitionMs = ms;
            add(transitions, ms);
        } else if ("recovery".equals(operation)) lastRecoveryMs = ms;
        else if ("resume".equals(operation)) lastResumeMs = ms;
        else {
            lastStartupMs = ms;
            add(recent, ms);
        }
        requestedAt = -1;
    }

    private static void add(ArrayDeque<Long> window, long value) {
        if (window.size() >= WINDOW) window.removeFirst();
        window.addLast(value);
    }

    void decoder(String name, long durationMs) {
        decoder = name != null && name.matches("[A-Za-z0-9._-]{1,110}") ? name : "";
        decoderInitMs = durationMs;
        if (stageStart >= 0 && stageDecoderMs < 0) stageDecoderMs = SystemClock.elapsedRealtime() - stageStart;
    }

    /** Time spent opening the stream, cache or file the player asked for, measured on the loading thread. */
    void sourceOpened(long durationMs, String kind) {
        long start = stageStart;
        if (start < 0 || stageSourceMs >= 0) return;
        stageSourceMs = SystemClock.elapsedRealtime() - start;
        sourceOpenMs = durationMs;
        sourceKind = kind;
    }

    void audioTrackStartThreshold(int frames, int sampleRate) {
        outputStartThresholdMs = frames > 0 && sampleRate > 0 ? Math.round(1000.0 * frames / sampleRate) : -1;
    }

    void audioTrack(int sampleRate, int channelConfig, int encoding, int bufferBytes, boolean offload) {
        long now = SystemClock.elapsedRealtime();
        audioTrackInits++;
        lastTrackInitAt = now;
        outputSampleRate = sampleRate;
        outputChannels = Integer.bitCount(channelConfig);
        outputEncoding = encodingName(encoding);
        outputOffload = offload;
        int frameBytes = bytesPerSample(encoding) * Math.max(1, outputChannels);
        outputBufferMs = sampleRate > 0 && frameBytes > 0 && bufferBytes > 0 ? 1000L * bufferBytes / ((long) frameBytes * sampleRate) : -1;
        if (stageStart >= 0 && stageAudioTrackMs < 0) stageAudioTrackMs = now - stageStart;
        if (pendingAutoAt >= 0 && now - pendingAutoAt <= TRANSITION_WINDOW_MS) {
            reconfiguredTransitions++;
            pendingAutoAt = -1;
        }
    }

    /** An automatic transition with no new AudioTrack around it continued on the same output without a reset. */
    void autoTransition() {
        long now = SystemClock.elapsedRealtime();
        autoTransitions++;
        lastAutoAt = now;
        if (lastTrackInitAt >= 0 && now - lastTrackInitAt <= TRANSITION_WINDOW_MS) {
            reconfiguredTransitions++;
            pendingAutoAt = -1;
        } else {
            pendingAutoAt = now;
        }
    }

    void bandwidth(long bitsPerSecond) { throughputBps = Math.max(0, bitsPerSecond); }
    long throughputBps() { return throughputBps; }
    void underrun() {
        underruns++;
        if (lastAutoAt >= 0 && SystemClock.elapsedRealtime() - lastAutoAt <= 3000) transitionUnderruns++;
    }
    void error() { errors++; cancelRequest(); }

    private static String encodingName(int encoding) {
        switch (encoding) {
            case AudioFormat.ENCODING_PCM_16BIT: return "PCM 16-bit";
            case AudioFormat.ENCODING_PCM_8BIT: return "PCM 8-bit";
            case AudioFormat.ENCODING_PCM_FLOAT: return "PCM float";
            case AudioFormat.ENCODING_PCM_24BIT_PACKED: return "PCM 24-bit";
            case AudioFormat.ENCODING_PCM_32BIT: return "PCM 32-bit";
            default: return encoding <= 0 ? "" : "Compressed or passthrough";
        }
    }

    private static int bytesPerSample(int encoding) {
        switch (encoding) {
            case AudioFormat.ENCODING_PCM_8BIT: return 1;
            case AudioFormat.ENCODING_PCM_16BIT: return 2;
            case AudioFormat.ENCODING_PCM_24BIT_PACKED: return 3;
            case AudioFormat.ENCODING_PCM_FLOAT:
            case AudioFormat.ENCODING_PCM_32BIT: return 4;
            default: return 0;
        }
    }

    private static void stats(JSObject value, String prefix, ArrayDeque<Long> window) {
        long[] sorted = new long[window.size()];
        int index = 0;
        long sum = 0;
        for (long observation : window) { sorted[index++] = observation; sum += observation; }
        value.put(prefix + "SampleCount", sorted.length);
        if (sorted.length == 0) return;
        Arrays.sort(sorted);
        value.put("mean" + capital(prefix) + "Ms", sum / sorted.length);
        value.put("median" + capital(prefix) + "Ms", (sorted[(sorted.length - 1) / 2] + sorted[sorted.length / 2]) / 2);
        value.put("p95" + capital(prefix) + "Ms", sorted[Math.max(0, (int) Math.ceil(sorted.length * .95) - 1)]);
    }

    private static String capital(String text) { return Character.toUpperCase(text.charAt(0)) + text.substring(1); }

    JSObject snapshot(long bufferedMs, PlanadayStreamCache cache) {
        JSObject value = new JSObject();
        value.put("lastStartupMs", lastStartupMs);
        value.put("firstOutputMs", firstOutputMs);
        value.put("lastTransitionMs", lastTransitionMs);
        value.put("lastSeekMs", lastSeekMs);
        value.put("lastResumeMs", lastResumeMs);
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
        value.put("cacheLimitBytes", cache.settings().unlimited ? -1 : cache.settings().cacheBytes);
        value.put("memoryBytes", Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory());
        stats(value, "startup", recent);
        stats(value, "transition", transitions);
        // Earlier builds reported startup statistics under these names.
        value.put("sampleCount", recent.size());
        JSObject stages = new JSObject();
        stages.put("kind", stageKind);
        stages.put("appMs", appMs);
        stages.put("bridgeMs", bridgeMs);
        stages.put("mainThreadMs", mainThreadMs);
        stages.put("sourceOpenMs", sourceOpenMs);
        stages.put("sourceKind", sourceKind);
        stages.put("sourceReadyMs", stageSourceMs);
        stages.put("decoderReadyMs", stageDecoderMs);
        stages.put("audioTrackMs", stageAudioTrackMs);
        stages.put("readyMs", stageReadyMs);
        stages.put("firstAudioMs", stageFirstAudioMs);
        stages.put("playoutStartMs", stagePlayoutStartMs);
        value.put("stages", stages);
        value.put("output", output());
        return value;
    }

    JSObject output() {
        JSObject output = new JSObject();
        output.put("audioTrackInits", audioTrackInits);
        output.put("sampleRate", outputSampleRate);
        output.put("channels", outputChannels);
        output.put("encoding", outputEncoding);
        output.put("bufferMs", outputBufferMs);
        output.put("startThresholdMs", outputStartThresholdMs);
        output.put("offload", outputOffload);
        output.put("autoTransitions", autoTransitions);
        output.put("reconfiguredTransitions", reconfiguredTransitions);
        output.put("transitionUnderruns", transitionUnderruns);
        return output;
    }
}
