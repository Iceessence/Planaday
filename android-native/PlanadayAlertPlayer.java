package com.dayplana.planner;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.database.ContentObserver;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.net.Uri;
import android.provider.Settings;
import android.util.Base64;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/** One source and one monotonic gain timeline, shared by the alarm service and the audio bridge. */
final class PlanadayAlertPlayer {
    private static final String PREFS = "planaday_audio_diagnostics";
    private static final int RAMP_UPDATE_MS = 100;
    private final Context context;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final AudioManager audioManager;
    private final String diagnosticsKey;
    private final AudioAttributes attributes;
    private final String usage;
    private final String soundId;
    private final float configured;
    private final float target;
    private final int rampSec;
    private final long rampMs;
    private final boolean loop;
    private final Runnable ended;
    private final int startAlarmIndex;
    private final int startMediaIndex;
    private final int maxAlarmIndex;
    private final Runnable tick = this::advanceRamp;
    private final ContentObserver volumeObserver = new ContentObserver(handler) {
        @Override
        public void onChange(boolean selfChange, Uri uri) {
            String name = uri == null ? null : uri.getLastPathSegment();
            if (name == null || name.startsWith("volume_alarm") || name.startsWith("volume_music")) {
                readStreamIndices();
            }
        }
    };

    private MediaPlayer player;
    private File tempFile;
    private String soundSource = "unavailable";
    private boolean fallback;
    private boolean started;
    private boolean stopped;
    private boolean observing;
    private boolean duplicateSuppressed;
    private boolean observedStreamChange;
    private boolean rampComplete;
    private long startedAt;
    private long appliedElapsedMs;
    private Float initialGain;
    private float appliedGain;
    private float maxGain;
    private int lastAlarmIndex;
    private int lastMediaIndex;

    PlanadayAlertPlayer(Context context, String diagnosticsKey, String usage, String soundId,
                       float configured, float gain, int rampSec, boolean loop, Runnable ended) {
        this.context = context.getApplicationContext();
        this.diagnosticsKey = diagnosticsKey;
        this.usage = "alarm".equals(usage) || "notification".equals(usage) || "media".equals(usage) ? usage : "alarm";
        this.attributes = PlanadayAlarmAudioService.buildAudioAttributes(this.usage);
        this.soundId = soundId;
        this.target = PlanadayAlarmGain.normalize(gain, 0.85f);
        this.configured = PlanadayAlarmGain.normalize(configured, this.target);
        this.rampSec = Math.max(0, Math.min(PlanadayAlarmGain.MAX_RAMP_SECONDS, rampSec));
        this.rampMs = this.rampSec * 1000L;
        this.loop = loop;
        this.ended = ended;
        audioManager = context.getSystemService(AudioManager.class);
        lastAlarmIndex = startAlarmIndex = index(AudioManager.STREAM_ALARM);
        lastMediaIndex = startMediaIndex = index(AudioManager.STREAM_MUSIC);
        maxAlarmIndex = audioManager == null ? -1 : audioManager.getStreamMaxVolume(AudioManager.STREAM_ALARM);
    }

    String start(String customBase64, String customExt) {
        if (target == 0) {
            soundSource = "silent";
            rampComplete = true;
        } else {
            context.getContentResolver().registerContentObserver(Settings.System.CONTENT_URI, true, volumeObserver);
            observing = true;
            try {
                open(false, customBase64, customExt);
            } catch (Exception failed) {
                recover();
            }
        }
        save();
        return soundSource;
    }

    private void open(boolean useFallback, String customBase64, String customExt) throws IOException {
        MediaPlayer next = new MediaPlayer();
        try {
            next.setAudioAttributes(attributes);
            String source = setSource(next, useFallback, customBase64, customExt);
            next.prepare();
            next.setLooping(loop);
            long elapsed = started ? Math.max(0L, SystemClock.elapsedRealtime() - startedAt) : 0L;
            float gain = PlanadayAlarmGain.at(target, elapsed, rampMs);
            next.setVolume(gain, gain);
            next.setOnCompletionListener(current -> {
                if (current == player && !loop) ended.run();
            });
            next.setOnErrorListener((current, what, extra) -> {
                if (current == player && !recover()) ended.run();
                return true;
            });
            next.start();
            player = next;
            soundSource = source;
            if (!started) {
                started = true;
                startedAt = SystemClock.elapsedRealtime();
                initialGain = gain;
            }
            recordGain(gain, elapsed);
            scheduleRamp();
        } finally {
            if (player != next) next.release();
        }
    }

    private String setSource(MediaPlayer next, boolean useFallback, String customBase64, String customExt) throws IOException {
        if (useFallback) {
            next.setDataSource(PlanadayAlarmAudioService.ensureSynthWavFile(context, "sunrise_harp").getAbsolutePath());
            return "synth_fallback";
        }
        if (customBase64 != null && !customBase64.isEmpty()) {
            String safeExt = customExt != null && customExt.matches("[a-zA-Z0-9]{1,5}") ? customExt : "mp3";
            tempFile = File.createTempFile("planaday_alert_", "." + safeExt, context.getCacheDir());
            try (FileOutputStream out = new FileOutputStream(tempFile)) {
                out.write(Base64.decode(customBase64, Base64.DEFAULT));
            }
            next.setDataSource(tempFile.getAbsolutePath());
            return "custom";
        }
        if (soundId.startsWith("blob:")) {
            File cached = PlanadayAlarmAudioService.resolveCachedCustomSound(context, soundId);
            if (cached == null) throw new IOException("Custom sound unavailable");
            next.setDataSource(cached.getAbsolutePath());
            return "custom";
        }
        if (soundId.matches("[a-z0-9_]+")) {
            try (AssetFileDescriptor asset = context.getAssets().openFd("public/alarm-sounds/" + soundId + ".mp3")) {
                next.setDataSource(asset.getFileDescriptor(), asset.getStartOffset(), asset.getLength());
                return "bundled";
            } catch (java.io.FileNotFoundException absent) {
                // The existing ringtones and chimes are synthesized on demand.
            }
        }
        next.setDataSource(PlanadayAlarmAudioService.ensureSynthWavFile(context, soundId).getAbsolutePath());
        return "synth";
    }

    private boolean recover() {
        releaseSource();
        if (!fallback) {
            fallback = true;
            try {
                open(true, null, null);
                save();
                return true;
            } catch (Exception failed) {
                releaseSource();
            }
        }
        soundSource = "unavailable";
        save();
        return false;
    }

    private void advanceRamp() {
        if (player == null) return;
        long elapsed = Math.max(0L, SystemClock.elapsedRealtime() - startedAt);
        float gain = PlanadayAlarmGain.at(target, elapsed, rampMs);
        try {
            player.setVolume(gain, gain);
            recordGain(gain, elapsed);
        } catch (IllegalStateException failed) {
            if (!recover()) ended.run();
            return;
        }
        if (rampComplete) save();
        scheduleRamp();
    }

    private void recordGain(float gain, long elapsed) {
        appliedGain = gain;
        appliedElapsedMs = elapsed;
        maxGain = Math.max(maxGain, gain);
        rampComplete = rampMs <= elapsed;
    }

    private void scheduleRamp() {
        handler.removeCallbacks(tick);
        if (!rampComplete) {
            long remaining = rampMs - (SystemClock.elapsedRealtime() - startedAt);
            handler.postDelayed(tick, Math.max(0L, Math.min(RAMP_UPDATE_MS, remaining)));
        }
    }

    void markDuplicateSuppressed() {
        duplicateSuppressed = true;
        save();
    }

    void stop() {
        releaseSource();
        readStreamIndices();
        if (observing) {
            context.getContentResolver().unregisterContentObserver(volumeObserver);
            observing = false;
        }
        stopped = true;
        save();
    }

    private void releaseSource() {
        handler.removeCallbacks(tick);
        MediaPlayer previous = player;
        player = null;
        if (previous != null) previous.release();
        if (tempFile != null) {
            tempFile.delete();
            tempFile = null;
        }
    }

    private int index(int stream) {
        return audioManager == null ? -1 : audioManager.getStreamVolume(stream);
    }

    JSONObject snapshot() {
        if (!stopped) readStreamIndices();
        JSONObject out = new JSONObject();
        try {
            out.put("configuredVolumePercent", Math.round(configured * 10000d) / 100d);
            out.put("targetGain", target);
            out.put("initialGain", initialGain == null ? JSONObject.NULL : initialGain);
            out.put("maximumAppliedGain", initialGain == null ? JSONObject.NULL : maxGain);
            out.put("lastAppliedGain", initialGain == null ? JSONObject.NULL : appliedGain);
            out.put("rampElapsedMs", appliedElapsedMs);
            out.put("rampSec", rampSec);
            out.put("rampComplete", rampComplete);
            out.put("playing", player != null);
            out.put("playbackStarted", started);
            out.put("intentionallySilent", target == 0);
            out.put("fallbackUsed", fallback);
            out.put("duplicateSuppressed", duplicateSuppressed);
            out.put("soundSource", soundSource);
            out.put("usage", usage);
            out.put("audioAttributesUsage", attributes.getUsage());
            out.put("audioContentType", attributes.getContentType());
            out.put("stream", Build.VERSION.SDK_INT >= 26 ? attributes.getVolumeControlStream()
                    : ("media".equals(usage) ? AudioManager.STREAM_MUSIC
                    : "notification".equals(usage) ? AudioManager.STREAM_NOTIFICATION : AudioManager.STREAM_ALARM));
            out.put("alarmVolumeAtStart", startAlarmIndex);
            out.put("alarmVolume", lastAlarmIndex);
            out.put("alarmMaxVolume", maxAlarmIndex);
            out.put("mediaVolumeAtStart", startMediaIndex);
            out.put("mediaVolume", lastMediaIndex);
            out.put("systemVolumeChangeObserved", observedStreamChange);
        } catch (org.json.JSONException ignored) {}
        return out;
    }

    private void readStreamIndices() {
        lastAlarmIndex = index(AudioManager.STREAM_ALARM);
        lastMediaIndex = index(AudioManager.STREAM_MUSIC);
        observedStreamChange |= lastAlarmIndex != startAlarmIndex || lastMediaIndex != startMediaIndex;
    }

    private void save() {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(diagnosticsKey, snapshot().toString()).apply();
    }

    static JSONObject lastSnapshot(Context context, String key) {
        String saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key, null);
        if (saved == null) return null;
        try {
            JSONObject out = new JSONObject(saved);
            out.put("playing", false);
            return out;
        } catch (org.json.JSONException invalid) {
            return null;
        }
    }
}
