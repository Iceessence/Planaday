package com.dayplana.planner;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioTrack;
import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.BatteryManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.RequiresApi;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.util.Util;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.LoadControl;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.audio.AudioRendererEventListener;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider;
import androidx.media3.exoplayer.audio.DefaultAudioTrackProvider;
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.metadata.MetadataOutput;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.text.TextOutput;
import androidx.media3.exoplayer.upstream.DefaultAllocator;
import androidx.media3.exoplayer.video.VideoRendererEventListener;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionResult;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;

/**
 * Native Android Jetpack Media3 / ExoPlayer MediaSessionService for Planaday Music.
 * Provides true background playback across app switches, screen off, lock screen,
 * Bluetooth AVRCP, wired/wireless headphone buttons, audio focus, gapless queues,
 * local offline file:// playback in airplane mode, native Equalizer, custom lock-screen
 * Favorite & Half-Star / Quick-Rating commands, background listening telemetry persistence,
 * and coordinated pause/duck/fade/resume behavior with PlanadayAlarmAudioService.
 */
@UnstableApi
public class PlanadayMediaService extends MediaSessionService {
    public static final String CMD_FAVORITE = "com.dayplana.planner.MEDIA_TOGGLE_FAVORITE";
    public static final String CMD_RATE_DOWN = "com.dayplana.planner.MEDIA_RATE_DOWN";
    public static final String CMD_RATE_UP = "com.dayplana.planner.MEDIA_RATE_UP";
    public static final String CMD_QUICK_RATE = "com.dayplana.planner.MEDIA_QUICK_RATE";

    private static volatile PlanadayMediaService instance = null;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());

    private ExoPlayer player;
    private PlanadayStreamCache streamCache;
    private DataSource.Factory preloadUpstream;
    private final PlanadayAudioMetrics performance = new PlanadayAudioMetrics();
    private volatile int activeSourceKbps = 1000;
    private volatile boolean activeLocal;
    private MediaSession mediaSession;
    private Equalizer equalizer;
    private float userVolume = 1.0f;
    private float replayGainScale = 1.0f;
    // Prompt 1.10B: optional processing chain. The web layer sends the settings; the service applies them per track, so
    // background transitions use the right loudness gain even while the WebView is suspended. Order: loudness gain,
    // preamp and headroom (DynamicsProcessing input gain), ten-band pre-EQ, compressor, limiter. Pure Audio disables
    // the whole effect and ignores loudness gain. Android 8.1 and earlier fall back to the device Equalizer and can only
    // attenuate.
    static final float[] EQ10_HZ = {31f, 62f, 125f, 250f, 500f, 1000f, 2000f, 4000f, 8000f, 16000f};
    private DynamicsProcessing dynamics;
    private int dynamicsSessionId = 0;
    private boolean dynamicsEnabled = false;
    private boolean dynamicsFailed = false;
    private boolean processingConfigured = false;
    private boolean pureAudio = false;
    private boolean eqEnabled = false;
    private final float[] eqBandsDb = new float[10];
    private float preampDb = 0f;
    private float headroomDb = 0f;
    private boolean compressorEnabled = false;
    private float compThresholdDb = -24f;
    private float compRatio = 3f;
    private float compKneeDb = 6f;
    private float compAttackMs = 10f;
    private float compReleaseMs = 250f;
    private boolean limiterEnabled = false;
    private String replayGainMode = "track";
    private boolean normalizeLoudness = false;
    private float normalizationTargetLufs = -18f;
    private float trackLoudnessDb = 0f;
    private boolean alertActive = false;
    private boolean wasPlayingBeforeAlert = false;
    private String activeAlertPolicy = "duck";
    private Runnable fadeRunnable = null;
    private volatile String lastTransitionReason = "";
    private boolean updatingArtworkInPlace = false;
    private boolean replacingCurrentSource = false;
    private int queueRevision = -1;
    private final Map<String, Integer> queueOrder = new HashMap<>();
    private final Set<String> loadedEntries = new HashSet<>();

    // Custom notification/lock-screen action state
    private boolean currentTrackStarred = false;
    private int currentTrackHalfStars = 0;
    private List<String> enabledActions = new ArrayList<>();

    // Background-safe native listening telemetry (survives WebView eviction while screen is off)
    private String activeSessionId = null;
    private MediaItem activeTrack = null;
    private long activeTrackStartedAtMs = 0L;
    private long anchorWallMs = -1;
    private long anchorPositionMs;
    private float playbackSpeed = 1.0f;
    private boolean activeRepeat;
    private double activeListenedSec = 0.0;
    private final List<long[]> coverage = new ArrayList<>();
    private final Runnable playbackCheckpoint = new Runnable() {
        @Override public void run() {
            if (player != null && player.isPlaying()) {
                capturePlayback(player.getCurrentPosition());
                writePlaybackEvent(false, false, false);
                checkpointCursor();
            }
            prepareUpcomingAudio();
            mainHandler.postDelayed(this, 5000);
        }
    };

    static Bundle identity(@Nullable MediaItem item) {
        Bundle extras = item == null ? null : item.mediaMetadata.extras;
        return extras == null ? Bundle.EMPTY : extras;
    }

    public static PlanadayMediaService getInstance() {
        return instance;
    }

    private static OkHttpDataSource.Factory audioHttpFactory(OkHttpClient client) {
        return new OkHttpDataSource.Factory(client).setContentTypePredicate(type -> {
            String lower = type.toLowerCase(java.util.Locale.ROOT);
            return !lower.contains("json") && !lower.contains("xml") && !lower.startsWith("text/");
        });
    }

    private final class AudioLoadControl extends DefaultLoadControl {
        private static final int BYTE_LIMIT = 32 * 1024 * 1024;
        AudioLoadControl() {
            // Media3 now takes separate network and local thresholds. Preserve the existing policy for both.
            super(new DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE), 8000, 8000, 32000, 32000,
                    250, 250, 650, 650, BYTE_LIMIT, false, false, 6000, false);
        }
        @Override public boolean shouldStartPlayback(LoadControl.Parameters parameters) {
            int startup = streamCache.settings().startupMs;
            if (activeLocal) startup = Math.min(startup, 100);
            else if (parameters.rebuffering) startup = Math.max(650, startup);
            return parameters.bufferedDurationUs >= startup * 1000L * Math.max(1.0f, parameters.playbackSpeed);
        }
        @Override public boolean shouldContinueLoading(LoadControl.Parameters parameters) {
            PlanadayStreamCache.Settings config = streamCache.settings();
            long estimate = performance.throughputBps();
            int min = config.minBufferMs;
            if (!activeLocal && estimate > 0 && estimate < activeSourceKbps * 1600L) {
                min = Math.min(config.maxBufferMs, min + 6000);
            }
            if (parameters.bufferedDurationUs >= config.maxBufferMs * 1000L
                    || getAllocator(parameters.playerId).getTotalBytesAllocated() >= BYTE_LIMIT) return false;
            if (parameters.bufferedDurationUs < min * 1000L) return true;
            return super.shouldContinueLoading(parameters);
        }
    }

    /**
     * Audio-only renderers factory tuned for Media3 1.11.1 music playback:
     * 1. Skips unused video, text, metadata, camera-motion and image renderers.
     * 2. Restores adaptive 4x minBufferSize PCM buffering (250-750 ms) instead of Media3 1.11.1's fixed 500 ms target.
     * 3. On Android 12+ (API 31+), lowers AudioTrack startThresholdInFrames for non-offloaded PCM so audio starts
     *    promptly while preserving the full ring buffer for background/screen-off underrun resilience and effects.
     * 4. Restores immediate audio-only codec readiness (MediaCodecRenderer.isReadyForDecoding) so AudioTrack.play()
     *    does not stall behind an extra render cycle waiting for audioSink.hasPendingData().
     */
    private static final int DEFAULT_AUDIO_START_THRESHOLD_MS = 100;
    private volatile int audioStartThresholdMs = DEFAULT_AUDIO_START_THRESHOLD_MS;

    private final class AudioOnlyRenderersFactory extends DefaultRenderersFactory {
        AudioOnlyRenderersFactory(Context context) {
            super(context);
        }

        @Override
        protected void buildVideoRenderers(Context context, int extensionRendererMode,
                MediaCodecSelector mediaCodecSelector, boolean enableDecoderFallback, Handler eventHandler,
                VideoRendererEventListener eventListener, long allowedVideoJoiningTimeMs, ArrayList<Renderer> out) {}

        @Override
        protected void buildTextRenderers(Context context, TextOutput output, Looper outputLooper,
                int extensionRendererMode, ArrayList<Renderer> out) {}

        @Override
        protected void buildMetadataRenderers(Context context, MetadataOutput output, Looper outputLooper,
                int extensionRendererMode, ArrayList<Renderer> out) {}

        @Override
        protected void buildCameraMotionRenderers(Context context, int extensionRendererMode, ArrayList<Renderer> out) {}

        @Override
        protected void buildImageRenderers(ArrayList<Renderer> out) {}

        @Override
        protected void buildImageRenderers(Context context, ArrayList<Renderer> out) {}

        @Override
        protected void buildAudioRenderers(Context context, int extensionRendererMode,
                MediaCodecSelector mediaCodecSelector, boolean enableDecoderFallback, AudioSink audioSink,
                Handler eventHandler, AudioRendererEventListener eventListener, ArrayList<Renderer> out) {
            out.add(new MediaCodecAudioRenderer(context, getCodecAdapterFactory(), mediaCodecSelector,
                    enableDecoderFallback, eventHandler, eventListener, audioSink) {
                @Override
                public boolean isReady() {
                    return super.isReady() || isReadyForDecoding();
                }
            });
        }

        @Override
        protected AudioSink buildAudioSink(Context context, boolean enableFloatOutput,
                boolean enableAudioOutputPlaybackParameters) {
            DefaultAudioTrackBufferSizeProvider bufferSizeProvider = new DefaultAudioTrackBufferSizeProvider.Builder()
                    .setPcmBufferMultiplicationFactor(4)
                    .build();
            DefaultAudioTrackProvider defaultTrackProvider = new DefaultAudioTrackProvider();
            DefaultAudioSink.AudioTrackProvider trackProvider = (config, attrs, sessionId, deviceContext) -> {
                AudioTrack track = defaultTrackProvider.getAudioTrack(config, attrs, sessionId, deviceContext);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                        && !config.offload
                        && !config.tunneling
                        && Util.isEncodingLinearPcm(config.encoding)
                        && config.sampleRate > 0) {
                    int targetMs = audioStartThresholdMs;
                    int bufferFrames = track.getBufferSizeInFrames();
                    if (targetMs > 0 && bufferFrames > 0) {
                        int targetFrames = (int) Math.max(1L, ((long) config.sampleRate * targetMs) / 1000L);
                        int applied = track.setStartThresholdInFrames(Math.max(1, Math.min(bufferFrames, targetFrames)));
                        performance.audioTrackStartThreshold(applied > 0 ? applied : track.getStartThresholdInFrames(),
                                config.sampleRate);
                    } else {
                        performance.audioTrackStartThreshold(track.getStartThresholdInFrames(), config.sampleRate);
                    }
                } else {
                    performance.audioTrackStartThreshold(-1, 0);
                }
                return track;
            };
            return new DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParameters)
                    .setAudioTrackBufferSizeProvider(bufferSizeProvider)
                    .setAudioTrackProvider(trackProvider)
                    .build();
        }
    }

    private void stopPredictivePreparation() {
        streamCache.cancelPreload();
    }

    private void prepareUpcomingAudio() {
        if (player == null || !player.isPlaying() || player.getPlaybackState() != Player.STATE_READY) return;
        PlanadayStreamCache.Settings settings = streamCache.settings();
        int current = player.getCurrentMediaItemIndex();
        int next = player.getNextMediaItemIndex();
        if (settings.nextTracks + settings.previousTracks == 0 || settings.cacheBytes == 0) return;
        if (!activeLocal && player.isLoading() && player.getTotalBufferedDuration() < settings.minBufferMs + 1500) return;
        long estimate = performance.throughputBps();
        if (!activeLocal && estimate > 0 && estimate < activeSourceKbps * 1800L) return;
        ConnectivityManager network = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        NetworkCapabilities caps = network == null ? null : network.getNetworkCapabilities(network.getActiveNetwork());
        if (caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return;
        if (!settings.cellular && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) return;
        if (settings.chargingOnly) {
            BatteryManager battery = (BatteryManager) getSystemService(BATTERY_SERVICE);
            if (battery == null || !battery.isCharging()) return;
        }
        List<MediaItem> items = new ArrayList<>();
        if (player.getRepeatMode() != Player.REPEAT_MODE_ONE) {
            if (next != C.INDEX_UNSET && next != current) {
                for (int forward = next; forward < player.getMediaItemCount() && forward < next + settings.nextTracks; forward++) {
                    if (forward != current) items.add(player.getMediaItemAt(forward));
                }
            }
        }
        for (int prior = current - 1; prior >= Math.max(0, current - settings.previousTracks); prior--) {
            items.add(player.getMediaItemAt(prior));
        }
        if (!settings.tailscale) items.removeIf(item -> identity(item).getBoolean("remoteRoute"));
        streamCache.prefetch(items, preloadUpstream);
    }

    void configurePerformance(JSONObject config) {
        streamCache.configure(config);
        if (config != null && config.has("outputStartMs")) {
            int requested = config.optInt("outputStartMs", DEFAULT_AUDIO_START_THRESHOLD_MS);
            audioStartThresholdMs = requested <= 0 ? 0 : Math.min(250, Math.max(20, requested));
        }
    }
    void markPlaybackRequest(String kind) { performance.request(kind); }
    void recordClientTiming(long sentWallMs, long receivedWallMs, long appMs) { performance.client(sentWallMs, receivedWallMs, appMs); }
    JSObject outputConfiguration() { return performance.output(); }
    void cancelAudioPreload() { stopPredictivePreparation(); }
    JSObject performanceSnapshot() {
        return performance.snapshot(player == null ? 0 : player.getTotalBufferedDuration(), streamCache);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        PlanadayPlaybackJournal.get(this).recoverInterruptedPlayback();
        enabledActions.add("favorite");
        enabledActions.add("rate_down");
        enabledActions.add("rate_up");
        enabledActions.add("quick_rate");

        AudioAttributes mediaAttrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();

        OkHttpClient streamClient = new OkHttpClient.Builder()
                .followRedirects(false)
                .followSslRedirects(false)
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(9, TimeUnit.SECONDS)
                .build();
        streamCache = PlanadayStreamCache.get(this);
        streamCache.setOpenListener(performance::sourceOpened);
        DataSource.Factory upstream = new DefaultDataSource.Factory(this, audioHttpFactory(streamClient));
        preloadUpstream = audioHttpFactory(streamClient.newBuilder()
                .readTimeout(3, TimeUnit.SECONDS).callTimeout(8, TimeUnit.SECONDS).build());
        ExtractorsFactory extractors = new ExtractorsFactory() {
            private final DefaultExtractorsFactory fallback = new DefaultExtractorsFactory();
            @Override public Extractor[] createExtractors() { return prependAiff(fallback.createExtractors()); }
            @Override public Extractor[] createExtractors(Uri uri, Map<String, List<String>> responseHeaders) {
                return prependAiff(fallback.createExtractors(uri, responseHeaders));
            }
            private Extractor[] prependAiff(Extractor[] defaults) {
                Extractor[] all = Arrays.copyOf(defaults, defaults.length + 1);
                System.arraycopy(all, 0, all, 1, defaults.length);
                all[0] = new PlanadayAiffExtractor();
                return all;
            }
        };
        player = new ExoPlayer.Builder(this, new AudioOnlyRenderersFactory(this))
                .setMediaSourceFactory(new DefaultMediaSourceFactory(streamCache.route(upstream), extractors))
                .setLoadControl(new AudioLoadControl())
                .setAudioAttributes(mediaAttrs, /* handleAudioFocus= */ true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();
        player.addAnalyticsListener(new AnalyticsListener() {
            @Override public void onBandwidthEstimate(EventTime time, int elapsedMs, long bytes, long estimate) {
                performance.bandwidth(estimate);
            }
            @Override public void onAudioDecoderInitialized(EventTime time, String decoder, long initializedAt, long elapsedMs) {
                performance.decoder(decoder, elapsedMs);
            }
            @Override public void onAudioTrackInitialized(EventTime time, AudioSink.AudioTrackConfig config) {
                performance.audioTrack(config.sampleRate, config.channelConfig, config.encoding, config.bufferSize, config.offload);
            }
            @Override public void onAudioPositionAdvancing(EventTime time, long playoutStartSystemTimeMs) {
                if (player != null && player.getPlayWhenReady()) performance.advancing(playoutStartSystemTimeMs);
            }
            @Override public void onAudioUnderrun(EventTime time, int bufferSize, long bufferSizeMs, long elapsedSinceLastFeedMs) {
                performance.underrun();
                stopPredictivePreparation();
            }
        });

        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying) {
                    performance.playing();
                    mainHandler.postDelayed(PlanadayMediaService.this::prepareUpcomingAudio, 750);
                    if (activeTrack == null) beginNativeTelemetryForCurrent(false);
                    anchorPlayback(player.getCurrentPosition());
                } else {
                    stopPredictivePreparation();
                    capturePlayback(player.getCurrentPosition());
                    anchorWallMs = -1;
                    writePlaybackEvent(false, false, false);
                    checkpointCursor();
                }
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                performance.state(player.getPlaybackState(), playWhenReady);
                if (!playWhenReady) stopPredictivePreparation();
                lastTransportReason = reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS ? "audio_focus"
                        : reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY ? "output_disconnected" : "";
                if (!lastTransportReason.isEmpty()) cancelAlertResume();
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onPositionDiscontinuity(@NonNull Player.PositionInfo oldPosition,
                    @NonNull Player.PositionInfo newPosition, int reason) {
                if (sameQueueItem(activeTrack, oldPosition.mediaItem)) capturePlayback(oldPosition.positionMs);
                anchorWallMs = -1;
                if (reason != Player.DISCONTINUITY_REASON_AUTO_TRANSITION && sameQueueItem(activeTrack, newPosition.mediaItem)) {
                    anchorPlayback(newPosition.positionMs);
                }
                writePlaybackEvent(false, false, false);
                checkpointCursor();
            }

            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                if (processingConfigured) mainHandler.post(() -> applyAudioProcessingNow());
            }

            @Override
            public void onPlaybackParametersChanged(@NonNull PlaybackParameters parameters) {
                capturePlayback(player.getCurrentPosition());
                playbackSpeed = parameters.speed;
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                performance.state(playbackState, player.getPlayWhenReady());
                if (playbackState == Player.STATE_BUFFERING) stopPredictivePreparation();
                if (playbackState == Player.STATE_ENDED) {
                    capturePlayback(player.getCurrentPosition());
                    finalizeNativeTelemetry(true, false);
                }
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
                if ((updatingArtworkInPlace || replacingCurrentSource)
                        && reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED
                        && mediaItem != null
                        && sameQueueItem(mediaItem, activeTrack)) {
                    activeTrack = mediaItem;
                    PlanadayMediaPlugin.emitStateSnapshot();
                    return;
                }
                stopPredictivePreparation();
                activeLocal = !PlanadayStreamCache.remote(mediaItem);
                activeSourceKbps = Math.max(64, identity(mediaItem).getInt("bitRateKbps", 1000));
                boolean autoEnded = (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT);
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) performance.autoTransition();
                boolean manualSeek = (reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK);
                lastTransitionReason = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO ? "auto"
                        : reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT ? "repeat"
                        : reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK ? "seek"
                        : "playlist_changed";
                finalizeNativeTelemetry(autoEnded, manualSeek);
                if (mediaItem != null) beginNativeTelemetryForCurrent(reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT);
                if (player.isPlaying()) anchorPlayback(player.getCurrentPosition());
                if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT) {
                    Bundle meta = identity(mediaItem);
                    replayGainScale = meta.getFloat("gainScale", 1f);
                    trackLoudnessDb = resolveLoudnessDb(meta);
                    if (processingConfigured) applyAudioProcessingNow();
                    else applyEffectiveVolume();
                    currentTrackStarred = meta.getBoolean("starred");
                    currentTrackHalfStars = meta.getInt("ratingHalfStars");
                    refreshCustomLayout();
                }
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                performance.error();
                stopPredictivePreparation();
                MediaItem failed = player.getCurrentMediaItem();
                if (failed != null && failed.localConfiguration != null && error.getErrorCodeName().startsWith("ERROR_CODE_PARSING_")) {
                    streamCache.invalidate(failed.localConfiguration.customCacheKey);
                }
                capturePlayback(player.getCurrentPosition());
                anchorWallMs = -1;
                writePlaybackEvent(false, false, false);
                PlanadayMediaPlugin.emitError(error);
            }
        });
        mainHandler.postDelayed(playbackCheckpoint, 5000);

        Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launchIntent == null) {
            launchIntent = new Intent(this, MainActivity.class);
        }
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        launchIntent.putExtra("planaday_action", "open_music_notification");
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent sessionActivityPi = PendingIntent.getActivity(this, 950001, launchIntent, piFlags);

        MediaSession.Callback sessionCallback = new MediaSession.Callback() {
            @NonNull
            @Override
            public MediaSession.ConnectionResult onConnect(
                    @NonNull MediaSession session,
                    @NonNull MediaSession.ControllerInfo controller
            ) {
                SessionCommands commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS
                        .buildUpon()
                        .add(new SessionCommand(CMD_FAVORITE, Bundle.EMPTY))
                        .add(new SessionCommand(CMD_RATE_DOWN, Bundle.EMPTY))
                        .add(new SessionCommand(CMD_RATE_UP, Bundle.EMPTY))
                        .add(new SessionCommand(CMD_QUICK_RATE, Bundle.EMPTY))
                        .build();
                return new MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                        .setAvailableSessionCommands(commands)
                        .build();
            }

            @NonNull
            @Override
            public ListenableFuture<SessionResult> onCustomCommand(
                    @NonNull MediaSession session,
                    @NonNull MediaSession.ControllerInfo controller,
                    @NonNull SessionCommand customCommand,
                    @NonNull Bundle args
            ) {
                String act = customCommand.customAction;
                boolean saved = false;
                if (CMD_FAVORITE.equals(act)) {
                    saved = saveCommand("favorite", !currentTrackStarred);
                    if (saved) currentTrackStarred = !currentTrackStarred;
                } else if (CMD_RATE_DOWN.equals(act) || CMD_RATE_UP.equals(act)) {
                    int target = Math.max(0, Math.min(20, currentTrackHalfStars + (CMD_RATE_UP.equals(act) ? 1 : -1)));
                    saved = saveCommand("rating", target);
                    if (saved) currentTrackHalfStars = target;
                } else if (CMD_QUICK_RATE.equals(act)) {
                    saved = saveCommand("quick_rate", null);
                    if (saved) launchQuickRateUi();
                }
                if (saved) {
                    refreshCustomLayout();
                    PlanadayMediaPlugin.emitCustomAction("journal");
                }
                return Futures.immediateFuture(new SessionResult(saved ? SessionResult.RESULT_SUCCESS : SessionResult.RESULT_ERROR_UNKNOWN));
            }
        };

        mediaSession = new MediaSession.Builder(this, player)
                .setSessionActivity(sessionActivityPi)
                .setCallback(sessionCallback)
                .build();

        refreshCustomLayout();
    }

    private void launchQuickRateUi() {
        try {
            Intent rateIntent = new Intent(this, MainActivity.class);
            rateIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            rateIntent.putExtra("planaday_action", "quick_rate_music");
            startActivity(rateIntent);
        } catch (Exception ignored) {}
    }

    private void refreshCustomLayout() {
        if (mediaSession == null) return;
        List<CommandButton> buttons = new ArrayList<>();
        for (String action : enabledActions) {
            if ("favorite".equals(action)) {
                buttons.add(new CommandButton.Builder()
                        .setDisplayName(currentTrackStarred ? "Unfavorite" : "Favorite")
                        .setIconResId(currentTrackStarred ? android.R.drawable.btn_star_big_on : android.R.drawable.btn_star_big_off)
                        .setSessionCommand(new SessionCommand(CMD_FAVORITE, Bundle.EMPTY))
                        .build());
            } else if ("rate_down".equals(action)) {
                buttons.add(new CommandButton.Builder()
                        .setDisplayName("-0.5★")
                        .setIconResId(android.R.drawable.ic_media_rew)
                        .setSessionCommand(new SessionCommand(CMD_RATE_DOWN, Bundle.EMPTY))
                        .build());
            } else if ("rate_up".equals(action)) {
                String lbl = currentTrackHalfStars > 0 ? String.format("%.1f★ +0.5", currentTrackHalfStars / 2.0f) : "+0.5★";
                buttons.add(new CommandButton.Builder()
                        .setDisplayName(lbl)
                        .setIconResId(android.R.drawable.ic_media_ff)
                        .setSessionCommand(new SessionCommand(CMD_RATE_UP, Bundle.EMPTY))
                        .build());
            } else if ("quick_rate".equals(action)) {
                buttons.add(new CommandButton.Builder()
                        .setDisplayName("Rate Song")
                        .setIconResId(android.R.drawable.btn_star)
                        .setSessionCommand(new SessionCommand(CMD_QUICK_RATE, Bundle.EMPTY))
                        .build());
            }
        }
        try {
            mediaSession.setCustomLayout(buttons);
        } catch (Exception ignored) {}
    }

    public void updateTrackActions(String scope, String serverId, String trackId, boolean starred,
            int ratingHalfStars, @Nullable List<String> actions) {
        mainHandler.post(() -> {
            if (player == null) return;
            MediaItem item = player.getCurrentMediaItem();
            Bundle meta = identity(item);
            if (item == null || !item.mediaId.equals(trackId) || !scope.equals(meta.getString("profileScope"))
                    || !serverId.equals(meta.getString("serverId"))) return;
            currentTrackStarred = starred;
            currentTrackHalfStars = Math.max(0, Math.min(20, ratingHalfStars));
            if (actions != null && !actions.isEmpty()) {
                enabledActions = new ArrayList<>(actions);
            }
            refreshCustomLayout();
        });
    }

    private boolean saveCommand(String kind, @Nullable Object value) {
        MediaItem item = player != null ? player.getCurrentMediaItem() : null;
        Bundle meta = identity(item);
        String scope = meta.getString("profileScope", "");
        String serverId = meta.getString("serverId", "");
        if (item == null || scope.isEmpty() || serverId.isEmpty()) return false;
        try {
            String id = "m3_action_" + UUID.randomUUID();
            JSONObject action = new JSONObject();
            action.put("id", id);
            action.put("kind", kind);
            action.put("trackId", item.mediaId);
            action.put("serverId", serverId);
            action.put("title", item.mediaMetadata.title);
            action.put("artist", item.mediaMetadata.artist);
            action.put("album", item.mediaMetadata.albumTitle);
            action.put("durationSec", meta.getDouble("durationSec", 0.0));
            if ("favorite".equals(kind)) action.put("starred", value);
            if ("rating".equals(kind)) action.put("halfStars", value);
            PlanadayPlaybackJournal.get(this).put(id, scope, true, action);
            return true;
        } catch (Exception error) {
            Log.e("PlanadayMedia", "Couldn't save playback command", error);
            return false;
        }
    }

    private void beginNativeTelemetryForCurrent(boolean repeat) {
        MediaItem item = player.getCurrentMediaItem();
        if (identity(item).getString("profileScope", "").isEmpty()) return;
        activeTrack = item;
        activeSessionId = "m3_" + UUID.randomUUID();
        activeRepeat = repeat;
        activeTrackStartedAtMs = System.currentTimeMillis();
    }

    private static boolean sameQueueItem(@Nullable MediaItem a, @Nullable MediaItem b) {
        if (a == null || b == null) return false;
        String entry = queueEntryId(a);
        return a == b || a.equals(b) || (!entry.isEmpty() && entry.equals(queueEntryId(b)));
    }

    private static String queueEntryId(MediaItem item) {
        return identity(item).getString("queueEntryId", "");
    }

    private String lastTransportReason = "";
    public String getLastTransportReason() { return lastTransportReason; }

    static SharedPreferences playbackCursor(Context context) {
        return context.getSharedPreferences("planaday_media_cursor", MODE_PRIVATE);
    }

    private void checkpointCursor() {
        if (player == null || replacingCurrentSource) return;
        MediaItem item = player.getCurrentMediaItem();
        String entryId = queueEntryId(item);
        String scope = identity(item).getString("profileScope", "");
        if (scope.isEmpty() || entryId.isEmpty()) return;
        playbackCursor(this).edit()
                .putString("scope", scope)
                .putString("entryId", entryId)
                .putLong("positionMs", Math.max(0, player.getCurrentPosition()))
                .putLong("savedAtMs", System.currentTimeMillis())
                .apply();
    }

    public void clearAccountCursor() {
        playbackCursor(this).edit().clear().apply();
    }

    private void anchorPlayback(long positionMs) {
        if (activeTrack == null || !player.isPlaying()) return;
        anchorPositionMs = Math.max(0L, positionMs);
        anchorWallMs = SystemClock.elapsedRealtime();
    }

    private void capturePlayback(long positionMs) {
        if (activeTrack == null || anchorWallMs < 0 || positionMs < 0) return;
        long now = SystemClock.elapsedRealtime();
        long from = anchorPositionMs;
        long elapsedMs = now - anchorWallMs;
        anchorPositionMs = positionMs;
        anchorWallMs = now;
        if (positionMs <= from || elapsedMs <= 0) return;

        // Position snapshots must never count an unreported discontinuity as audible coverage.
        if (positionMs - from > elapsedMs * playbackSpeed + 500) return;

        // Segment boundaries come from the player clock. Repeated coverage is merged separately
        // from listening effort, which continues to accumulate when the same passage plays again.
        activeListenedSec += Math.min(elapsedMs, (positionMs - from) / playbackSpeed) / 1000.0;
        long start = from;
        long end = positionMs;
        int index = 0;
        while (index < coverage.size() && coverage.get(index)[1] < start) index++;
        while (index < coverage.size() && coverage.get(index)[0] <= end) {
            long[] overlap = coverage.remove(index);
            start = Math.min(start, overlap[0]);
            end = Math.max(end, overlap[1]);
        }
        coverage.add(index, new long[]{start, end});
    }

    private void writePlaybackEvent(boolean ready, boolean completed, boolean manualSkip) {
        if (activeTrack == null || activeListenedSec <= 0 || coverage.isEmpty()) return;
        Bundle meta = identity(activeTrack);
        try {
            JSONArray segments = new JSONArray();
            for (long[] range : coverage) {
                segments.put(new JSONArray().put(range[0] / 1000.0).put(range[1] / 1000.0));
            }
            JSONObject row = new JSONObject();
            row.put("kind", "listening");
            row.put("id", activeSessionId);
            row.put("providerScrobbleReceipt", true);
            row.put("trackId", activeTrack.mediaId);
            row.put("serverId", meta.getString("serverId"));
            row.put("title", activeTrack.mediaMetadata.title);
            row.put("artist", activeTrack.mediaMetadata.artist);
            row.put("album", activeTrack.mediaMetadata.albumTitle);
            row.put("albumArtist", meta.getString("albumArtist"));
            row.put("albumId", meta.getString("albumId"));
            row.put("artistId", meta.getString("artistId"));
            row.put("artistCreditPayload", meta.getString("artistCreditPayload"));
            row.put("artistCreditDisplay", meta.getString("artistCreditDisplay"));
            row.put("genre", meta.getString("genre"));
            row.put("year", meta.getInt("year", 0));
            row.put("playlistId", meta.getString("playlistId"));
            row.put("playlistName", meta.getString("playlistName"));
            row.put("queueSource", meta.getString("queueSource"));
            row.put("offline", meta.getBoolean("offline"));
            row.put("durationSec", meta.getDouble("durationSec", 0.0));
            row.put("listenedSec", activeListenedSec);
            row.put("segments", segments);
            row.put("completed", completed);
            row.put("manualSkip", manualSkip);
            row.put("isRepeat", activeRepeat);
            row.put("startedAtMs", activeTrackStartedAtMs);
            row.put("endedAtMs", System.currentTimeMillis());
            PlanadayPlaybackJournal.get(this).put(activeSessionId, meta.getString("profileScope"), ready, row);
        } catch (Exception error) {
            Log.e("PlanadayMedia", "Couldn't write listening checkpoint", error);
        }
    }

    private void finalizeNativeTelemetry(boolean completed, boolean manualSkip) {
        writePlaybackEvent(true, completed, manualSkip);
        if (activeListenedSec > 0) PlanadayMediaPlugin.emitCustomAction("journal");
        activeTrack = null;
        activeSessionId = null;
        anchorWallMs = -1;
        activeListenedSec = 0.0;
        coverage.clear();
    }

    public String getPlaybackSessionId() {
        return activeSessionId;
    }

    public double getPlaybackListenedSec() {
        return activeListenedSec;
    }
    public String getLastTransitionReason() {
        return lastTransitionReason;
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) {
            if (player != null) capturePlayback(player.getCurrentPosition());
            finalizeNativeTelemetry(false, false);
            stopSelf();
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_RUNNING_LOW && level != TRIM_MEMORY_UI_HIDDEN && streamCache != null) {
            stopPredictivePreparation();
        }
    }

    @Override
    public void onDestroy() {
        if (streamCache != null) {
            streamCache.cancelPreload();
            streamCache.setOpenListener(null);
        }
        mainHandler.removeCallbacks(playbackCheckpoint);
        if (player != null) capturePlayback(player.getCurrentPosition());
        finalizeNativeTelemetry(false, false);
        releaseEqualizer();
        releaseDynamics();
        if (fadeRunnable != null) {
            mainHandler.removeCallbacks(fadeRunnable);
            fadeRunnable = null;
        }
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        if (player != null) {
            player.release();
            player = null;
        }
        if (instance == this) instance = null;
        super.onDestroy();
    }

    public ExoPlayer getPlayer() {
        return player;
    }

    public void setQueueItems(List<MediaItem> items, int startIndex, long startPositionMs, boolean autoPlay,
            float volume, float speed, String repeat, int revision, @Nullable List<String> order) {
        if (player == null || items.isEmpty()) return;
        int index = Math.max(0, Math.min(startIndex, items.size() - 1));
        stopPredictivePreparation();
        activeLocal = !PlanadayStreamCache.remote(items.get(index));
        activeSourceKbps = Math.max(64, identity(items.get(index)).getInt("bitRateKbps", 1000));
        if (autoPlay) markPlaybackRequest("startup");
        queueRevision = revision;
        updateQueueOrder(order);
        loadedEntries.clear();
        for (MediaItem item : items) loadedEntries.add(queueEntryId(item));
        cancelAlertResume();
        if (!autoPlay) player.pause();
        userVolume = Math.max(0f, Math.min(1f, volume));
        replayGainScale = identity(items.get(index)).getFloat("gainScale", 1f);
        trackLoudnessDb = resolveLoudnessDb(identity(items.get(index)));
        player.setShuffleModeEnabled(false);
        player.setRepeatMode("one".equals(repeat) ? Player.REPEAT_MODE_ONE
                : "all".equals(repeat) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF);
        player.setPlaybackParameters(new PlaybackParameters(Math.max(0.5f, Math.min(2f, speed))));
        applyEffectiveVolume();
        player.setMediaItems(items, index, Math.max(0L, startPositionMs));
        player.prepare();
        if (processingConfigured) applyAudioProcessingNow();
        player.setPlayWhenReady(autoPlay);
        checkpointCursor();
        PlanadayMediaPlugin.emitStateSnapshot();
    }

    public void cancelAlertResume() {
        wasPlayingBeforeAlert = false;
        if (fadeRunnable != null) {
            mainHandler.removeCallbacks(fadeRunnable);
            fadeRunnable = null;
        }
    }

    private int findQueueEntry(String entryId) {
        if (player == null || entryId.isEmpty()) return -1;
        for (int i = 0; i < player.getMediaItemCount(); i++) {
            if (entryId.equals(queueEntryId(player.getMediaItemAt(i)))) return i;
        }
        return -1;
    }

    public boolean seekToQueueEntry(String entryId) {
        int index = findQueueEntry(entryId);
        if (index < 0) return false;
        streamCache.cancelPreload();
        if (player.getPlayWhenReady()) markPlaybackRequest("transition");
        player.seekTo(index, 0);
        if (player.getPlaybackState() == Player.STATE_IDLE) player.prepare();
        return true;
    }

    public void removeQueueEntry(int revision, String entryId) {
        if (revision != queueRevision) return;
        int index = findQueueEntry(entryId);
        queueOrder.remove(entryId);
        loadedEntries.remove(entryId);
        if (index >= 0) player.removeMediaItem(index);
    }

    private void updateQueueOrder(@Nullable List<String> order) {
        queueOrder.clear();
        if (order != null) for (int i = 0; i < order.size(); i++) queueOrder.put(order.get(i), i);
    }

    public void appendQueueEntries(int revision, List<MediaItem> items) {
        if (player == null || revision != queueRevision) return;
        List<MediaItem> additions = new ArrayList<>();
        for (MediaItem item : items) {
            String id = queueEntryId(item);
            if (queueOrder.containsKey(id) && loadedEntries.add(id)) additions.add(item);
        }
        additions.sort((a, b) -> Integer.compare(queueOrder.get(queueEntryId(a)), queueOrder.get(queueEntryId(b))));
        int cursor = 0;
        while (cursor < additions.size()) {
            int low = 0;
            int high = player.getMediaItemCount();
            int rank = queueOrder.get(queueEntryId(additions.get(cursor)));
            while (low < high) {
                int middle = (low + high) / 2;
                String id = queueEntryId(player.getMediaItemAt(middle));
                if (queueOrder.getOrDefault(id, Integer.MAX_VALUE) < rank) low = middle + 1;
                else high = middle;
            }
            int bound = low == player.getMediaItemCount() ? Integer.MAX_VALUE
                    : queueOrder.getOrDefault(queueEntryId(player.getMediaItemAt(low)), Integer.MAX_VALUE);
            int end = cursor + 1;
            while (end < additions.size() && queueOrder.get(queueEntryId(additions.get(end))) < bound) end++;
            player.addMediaItems(low, additions.subList(cursor, end));
            cursor = end;
        }
    }

    public void applyQueueOrder(int revision, List<String> order, @Nullable List<MediaItem> additions) {
        if (player == null || revision != queueRevision) return;
        updateQueueOrder(order);
        Set<String> present = new HashSet<>();
        for (int i = 0; i < player.getMediaItemCount(); i++) present.add(queueEntryId(player.getMediaItemAt(i)));
        Map<String, MediaItem> pending = new HashMap<>();
        if (additions != null) {
            for (MediaItem item : additions) {
                String id = queueEntryId(item);
                if (!present.contains(id)) pending.put(id, item);
            }
        }
        int target = 0;
        List<MediaItem> consecutive = new ArrayList<>();
        for (String id : order) {
            MediaItem incoming = pending.remove(id);
            if (incoming != null) {
                consecutive.add(incoming);
                continue;
            }
            if (!present.contains(id)) continue;
            if (!consecutive.isEmpty()) {
                player.addMediaItems(target, consecutive);
                target += consecutive.size();
                consecutive = new ArrayList<>();
            }
            if (!id.equals(queueEntryId(player.getMediaItemAt(target)))) {
                int source = findQueueEntry(id);
                if (source >= 0) player.moveMediaItem(source, target);
            }
            target++;
        }
        if (!consecutive.isEmpty()) player.addMediaItems(target, consecutive);
        PlanadayMediaPlugin.emitStateSnapshot();
    }

    public boolean retainQueueWindow(int revision, List<String> order, List<MediaItem> additions, String currentEntryId) {
        if (player == null || revision != queueRevision ||
                !currentEntryId.equals(queueEntryId(player.getCurrentMediaItem()))) return false;
        Set<String> wanted = new HashSet<>(order);
        if (!wanted.contains(currentEntryId)) return false;
        for (int index = player.getMediaItemCount() - 1; index >= 0; index--) {
            String id = queueEntryId(player.getMediaItemAt(index));
            if (!wanted.contains(id)) {
                player.removeMediaItem(index);
                loadedEntries.remove(id);
            }
        }
        applyQueueOrder(revision, order, additions);
        loadedEntries.clear();
        for (int index = 0; index < player.getMediaItemCount(); index++) {
            loadedEntries.add(queueEntryId(player.getMediaItemAt(index)));
        }
        return true;
    }

    public boolean replaceCurrentSource(String entryId, String uri, boolean offline, long positionMs, boolean play) {
        if (player == null || uri.isEmpty() || !entryId.equals(queueEntryId(player.getCurrentMediaItem()))) return false;
        MediaItem current = player.getCurrentMediaItem();
        if (current == null) return false;
        stopPredictivePreparation();
        if (play) markPlaybackRequest("recovery");
        Bundle extras = new Bundle(identity(current));
        extras.putBoolean("offline", offline);
        MediaItem.Builder replacementBuilder = current.buildUpon().setUri(uri);
        if (offline || (player.getPlayerError() != null &&
                player.getPlayerError().getErrorCodeName().startsWith("ERROR_CODE_PARSING_"))) {
            replacementBuilder.setCustomCacheKey(null);
        }
        MediaItem replacement = replacementBuilder
                .setMediaMetadata(current.mediaMetadata.buildUpon().setExtras(extras).build()).build();
        int index = player.getCurrentMediaItemIndex();
        player.pause();
        replacingCurrentSource = true;
        try {
            if (sameQueueItem(activeTrack, current)) activeTrack = replacement;
            player.replaceMediaItem(index, replacement);
            player.seekTo(index, Math.max(0L, positionMs));
        } finally {
            replacingCurrentSource = false;
        }
        player.prepare();
        player.setPlayWhenReady(play);
        return true;
    }

    public void appendQueueItems(List<MediaItem> items, int insertAt) {
        mainHandler.post(() -> {
            if (player == null || items == null || items.isEmpty()) return;
            if (insertAt >= 0 && insertAt <= player.getMediaItemCount()) {
                player.addMediaItems(insertAt, items);
            } else {
                player.addMediaItems(items);
            }
            PlanadayMediaPlugin.emitStateSnapshot();
        });
    }

    public void moveQueueItem(int fromIndex, int toIndex) {
        mainHandler.post(() -> {
            if (player == null) return;
            int count = player.getMediaItemCount();
            if (fromIndex >= 0 && fromIndex < count && toIndex >= 0 && toIndex < count && fromIndex != toIndex) {
                player.moveMediaItem(fromIndex, toIndex);
                PlanadayMediaPlugin.emitStateSnapshot();
            }
        });
    }

    public void removeQueueItem(int index) {
        mainHandler.post(() -> {
            if (player == null) return;
            if (index >= 0 && index < player.getMediaItemCount()) {
                player.removeMediaItem(index);
                PlanadayMediaPlugin.emitStateSnapshot();
            }
        });
    }

    public void setUserVolume(float volume, float gainScale) {
        mainHandler.post(() -> {
            userVolume = Math.max(0.0f, Math.min(1.0f, volume));
            replayGainScale = Math.max(0.25f, Math.min(1.5f, gainScale));
            applyEffectiveVolume();
        });
    }

    private void applyEffectiveVolume() {
        if (player == null || alertActive) return;
        float eff = Math.max(0.0f, Math.min(1.0f, userVolume * playerVolumeScale()));
        player.setVolume(eff);
    }

    /** The share of loudness and preamp gain applied through the player volume, which can only attenuate. */
    float playerVolumeScale() {
        if (!processingConfigured) return replayGainScale;
        if (dynamicsEnabled) return 1f;
        float db = pureAudio ? 0f : trackLoudnessDb + (eqEnabled ? preampDb + headroomDb : 0f);
        return (float) Math.min(1.0, Math.pow(10.0, db / 20.0));
    }

    /**
     * Mirrors resolveLoudnessGain in src/core/musicAudioProcessing.ts: ReplayGain Track falls back to album values and
     * Album to track values; normalization moves the -18 LUFS reference to the target; missing data means 0 dB; gain
     * never lifts the stored peak above 0.98 of full scale, and without peak data it is never positive.
     */
    float resolveLoudnessDb(Bundle meta) {
        return resolveLoudnessDb(meta, pureAudio, replayGainMode, normalizeLoudness, normalizationTargetLufs);
    }

    static float resolveLoudnessDb(Bundle meta, boolean pure, String rgMode, boolean normalize, float targetLufs) {
        if (pure || meta == null) return 0f;
        if (!normalize && "off".equals(rgMode)) return 0f;
        boolean hasTrack = meta.containsKey("rgTrackDb");
        boolean hasAlbum = meta.containsKey("rgAlbumDb");
        if (!hasTrack && !hasAlbum) return 0f;
        boolean useAlbum = "album".equals(rgMode) ? hasAlbum : !hasTrack;
        float gain = meta.getFloat(useAlbum ? "rgAlbumDb" : "rgTrackDb", 0f);
        float offset = normalize ? targetLufs + 18f : 0f;
        float db = Math.max(-24f, Math.min(12f, gain + offset));
        String first = useAlbum ? "rgAlbumPeak" : "rgTrackPeak";
        String second = useAlbum ? "rgTrackPeak" : "rgAlbumPeak";
        float peak = meta.containsKey(first) ? meta.getFloat(first, 1f) : meta.containsKey(second) ? meta.getFloat(second, 1f) : 1f;
        float ceiling = (float) (20.0 * Math.log10(0.98 / Math.max(peak, 1e-6)));
        if (db > ceiling) db = ceiling;
        return Math.round(db * 100f) / 100f;
    }

    public void setAudioProcessing(boolean pure, boolean eqOn, float[] bands, float preamp, float headroom,
                                   boolean compOn, float compThreshold, float compRatioValue, float compKnee,
                                   float compAttack, float compRelease, boolean limiterOn,
                                   String rgMode, boolean normalize, float targetLufs) {
        mainHandler.post(() -> {
            processingConfigured = true;
            pureAudio = pure;
            eqEnabled = eqOn && !pure;
            for (int i = 0; i < eqBandsDb.length; i++) {
                eqBandsDb[i] = bands != null && i < bands.length ? Math.max(-12f, Math.min(12f, bands[i])) : 0f;
            }
            preampDb = Math.max(-12f, Math.min(6f, preamp));
            headroomDb = Math.max(-30f, Math.min(0f, headroom));
            compressorEnabled = compOn && !pure;
            compThresholdDb = compThreshold;
            compRatio = Math.max(1f, compRatioValue);
            compKneeDb = Math.max(0f, compKnee);
            compAttackMs = Math.max(0.1f, compAttack);
            compReleaseMs = Math.max(1f, compRelease);
            limiterEnabled = limiterOn && !pure;
            replayGainMode = rgMode == null ? "track" : rgMode;
            normalizeLoudness = normalize;
            normalizationTargetLufs = targetLufs;
            if (player != null) trackLoudnessDb = resolveLoudnessDb(identity(player.getCurrentMediaItem()));
            applyAudioProcessingNow();
        });
    }

    private void applyAudioProcessingNow() {
        if (player == null) return;
        int sessionId = player.getAudioSessionId();
        boolean needed = !pureAudio && (eqEnabled || compressorEnabled || limiterEnabled || trackLoudnessDb != 0f);
        boolean validSession = sessionId != C.AUDIO_SESSION_ID_UNSET && sessionId != 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && !dynamicsFailed) {
            releaseEqualizer();
            if (!needed || !validSession) {
                if (dynamics != null) {
                    try { dynamics.setEnabled(false); } catch (Exception ignored) {}
                }
                dynamicsEnabled = false;
            } else {
                try {
                    if (dynamics == null || dynamicsSessionId != sessionId) {
                        releaseDynamics();
                        dynamics = DynamicsChain.create(sessionId);
                        dynamicsSessionId = sessionId;
                    }
                    DynamicsChain.update(dynamics, trackLoudnessDb + (eqEnabled ? preampDb + headroomDb : 0f), eqEnabled, eqBandsDb,
                            compressorEnabled, compThresholdDb, compRatio, compKneeDb, compAttackMs, compReleaseMs, limiterEnabled);
                    dynamics.setEnabled(true);
                    dynamicsEnabled = true;
                } catch (Throwable error) {
                    Log.w("PlanadayMedia", "DynamicsProcessing unavailable; using the device equalizer", error);
                    releaseDynamics();
                    dynamicsFailed = true;
                }
            }
        }
        if (!dynamicsEnabled) applyDeviceEqualizer(sessionId, validSession && !pureAudio && eqEnabled);
        applyEffectiveVolume();
    }

    /** Fallback for Android 8.1 and earlier: the ten-band curve sampled at the device equalizer's own bands. */
    private void applyDeviceEqualizer(int sessionId, boolean enabled) {
        try {
            if (!enabled) {
                if (equalizer != null) equalizer.setEnabled(false);
                return;
            }
            if (equalizer == null) equalizer = new Equalizer(0, sessionId);
            short numBands = equalizer.getNumberOfBands();
            short[] range = equalizer.getBandLevelRange();
            for (short i = 0; i < numBands; i++) {
                float hz = equalizer.getCenterFreq(i) / 1000f;
                short mb = (short) Math.max(range[0], Math.min(range[1], Math.round(interpolateEq(hz) * 100f)));
                equalizer.setBandLevel(i, mb);
            }
            equalizer.setEnabled(true);
        } catch (Exception ignored) {
            // The device equalizer is optional.
        }
    }

    private float interpolateEq(float hz) {
        if (hz <= EQ10_HZ[0]) return eqBandsDb[0];
        for (int i = 0; i < EQ10_HZ.length - 1; i++) {
            if (hz <= EQ10_HZ[i + 1]) {
                double t = (Math.log(hz) - Math.log(EQ10_HZ[i])) / (Math.log(EQ10_HZ[i + 1]) - Math.log(EQ10_HZ[i]));
                return (float) (eqBandsDb[i] + t * (eqBandsDb[i + 1] - eqBandsDb[i]));
            }
        }
        return eqBandsDb[EQ10_HZ.length - 1];
    }

    private void releaseDynamics() {
        if (dynamics != null) {
            try { dynamics.release(); } catch (Exception ignored) {}
            dynamics = null;
        }
        dynamicsSessionId = 0;
        dynamicsEnabled = false;
    }

    boolean isDynamicsEnabled() { return dynamicsEnabled; }
    boolean isDynamicsSupported() { return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && !dynamicsFailed; }
    int deviceEqualizerBands() {
        try { return equalizer != null ? equalizer.getNumberOfBands() : 0; } catch (Exception e) { return 0; }
    }
    float currentLoudnessDb() { return trackLoudnessDb; }
    boolean isPureAudio() { return pureAudio; }

    @RequiresApi(Build.VERSION_CODES.P)
    private static final class DynamicsChain {
        static DynamicsProcessing create(int sessionId) {
            DynamicsProcessing.Config config = new DynamicsProcessing.Config.Builder(
                    DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION, 2,
                    true, EQ10_HZ.length,
                    true, 1,
                    false, 0,
                    true)
                    .setPreferredFrameDuration(10f)
                    .build();
            return new DynamicsProcessing(0, sessionId, config);
        }

        static void update(DynamicsProcessing dp, float inputGainDb, boolean eqOn, float[] bands, boolean compOn,
                           float threshold, float ratio, float knee, float attackMs, float releaseMs, boolean limiterOn) {
            dp.setInputGainAllChannelsTo(Math.max(-40f, Math.min(20f, inputGainDb)));
            DynamicsProcessing.Eq eq = new DynamicsProcessing.Eq(true, eqOn, EQ10_HZ.length);
            for (int i = 0; i < EQ10_HZ.length; i++) {
                float cutoff = i == EQ10_HZ.length - 1 ? 20000f : (float) (EQ10_HZ[i] * Math.sqrt(2.0));
                eq.setBand(i, new DynamicsProcessing.EqBand(eqOn, cutoff, eqOn ? bands[i] : 0f));
            }
            dp.setPreEqAllChannelsTo(eq);
            DynamicsProcessing.Mbc mbc = new DynamicsProcessing.Mbc(true, compOn, 1);
            mbc.setBand(0, new DynamicsProcessing.MbcBand(compOn, 20000f, attackMs, releaseMs, ratio, threshold, knee,
                    -90f, 1f, 0f, 0f));
            dp.setMbcAllChannelsTo(mbc);
            dp.setLimiterAllChannelsTo(new DynamicsProcessing.Limiter(true, limiterOn, 0, 1f, 60f, 10f, -1f, 0f));
        }
    }

    public void setSpeed(float speed) {
        mainHandler.post(() -> {
            if (player == null) return;
            float clamped = Math.max(0.5f, Math.min(2.5f, speed));
            player.setPlaybackParameters(new PlaybackParameters(clamped));
        });
    }

    public void setEqualizerBands(boolean enabled, float[] bandsDb) {
        mainHandler.post(() -> {
            // Prompt 1.10B: once the processing chain is configured it owns the equalizer, so this never adds a second one.
            if (player == null || processingConfigured) return;
            int sessionId = player.getAudioSessionId();
            if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return;
            try {
                if (!enabled) {
                    if (equalizer != null) equalizer.setEnabled(false);
                    return;
                }
                if (equalizer == null) {
                    equalizer = new Equalizer(0, sessionId);
                }
                equalizer.setEnabled(true);
                short numBands = equalizer.getNumberOfBands();
                short[] range = equalizer.getBandLevelRange();
                short minMb = range[0];
                short maxMb = range[1];
                for (short i = 0; i < numBands && i < bandsDb.length; i++) {
                    short mb = (short) Math.max(minMb, Math.min(maxMb, Math.round(bandsDb[i] * 100f)));
                    equalizer.setBandLevel(i, mb);
                }
            } catch (Exception ignored) {
                // Device EQ hardware effect optional
            }
        });
    }

    private void releaseEqualizer() {
        if (equalizer != null) {
            try {
                equalizer.release();
            } catch (Exception ignored) {}
            equalizer = null;
        }
    }

    public String describeAudioFormat() {
        if (player == null) return "";
        Format fmt = player.getAudioFormat();
        if (fmt == null) return "";
        StringBuilder sb = new StringBuilder();
        if (fmt.sampleMimeType != null) sb.append(fmt.sampleMimeType);
        if (fmt.bitrate > 0) sb.append(" · ").append(fmt.bitrate / 1000).append(" kbps");
        if (fmt.sampleRate > 0) sb.append(" · ").append(fmt.sampleRate).append(" Hz");
        if (fmt.channelCount > 0) sb.append(" · ").append(fmt.channelCount).append("ch");
        return sb.toString();
    }

    public static void onAlertStart(String policy, float duckLevel) {
        PlanadayMediaService svc = instance;
        if (svc == null) return;
        mainHandler.post(() -> {
            if (svc.player == null) return;
            if (!svc.alertActive) {
                svc.wasPlayingBeforeAlert = svc.player.isPlaying();
            }
            svc.alertActive = true;
            svc.activeAlertPolicy = policy == null ? "duck" : policy;
            if (svc.fadeRunnable != null) {
                mainHandler.removeCallbacks(svc.fadeRunnable);
                svc.fadeRunnable = null;
            }
            if (!svc.wasPlayingBeforeAlert) return;

            if ("pause".equals(svc.activeAlertPolicy)) {
                svc.player.pause();
            } else if ("duck".equals(svc.activeAlertPolicy)) {
                float base = Math.max(0.0f, Math.min(1.0f, svc.userVolume * svc.playerVolumeScale()));
                svc.player.setVolume(Math.max(0.05f, base * duckLevel));
            } else if ("fade_out".equals(svc.activeAlertPolicy)) {
                final float startVol = svc.player.getVolume();
                final long startMs = System.currentTimeMillis();
                svc.fadeRunnable = new Runnable() {
                    @Override
                    public void run() {
                        if (svc.player == null || !svc.alertActive) return;
                        float p = Math.min(1.0f, (System.currentTimeMillis() - startMs) / 1500f);
                        float v = startVol * (1.0f - p);
                        svc.player.setVolume(Math.max(0f, v));
                        if (p < 1.0f) {
                            mainHandler.postDelayed(this, 80);
                        } else {
                            svc.player.pause();
                        }
                    }
                };
                mainHandler.post(svc.fadeRunnable);
            }
        });
    }

    public static void onAlertStop(boolean autoResume) {
        PlanadayMediaService svc = instance;
        if (svc == null) return;
        mainHandler.post(() -> {
            if (svc.player == null) return;
            if (svc.fadeRunnable != null) {
                mainHandler.removeCallbacks(svc.fadeRunnable);
                svc.fadeRunnable = null;
            }
            boolean shouldResume = svc.alertActive && svc.wasPlayingBeforeAlert && autoResume;
            svc.alertActive = false;
            svc.wasPlayingBeforeAlert = false;
            svc.applyEffectiveVolume();
            if (shouldResume && ("pause".equals(svc.activeAlertPolicy) || "fade_out".equals(svc.activeAlertPolicy))) {
                svc.player.play();
            }
            PlanadayMediaPlugin.emitStateSnapshot();
        });
    }

    private static final int MAX_LOCAL_ARTWORK_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB on disk
    private static final int MAX_DIRECT_BINDER_ARTWORK_BYTES = 384 * 1024; // 384 KiB direct IPC cap
    private static final int MAX_SESSION_ARTWORK_DIM = 768; // Safe crisp cover for lock-screen / Bluetooth / notification

    @Nullable
    public static byte[] loadVerifiedLocalArtworkBytes(@Nullable Context ctx, @Nullable String artworkFileUri) {
        if (ctx == null || artworkFileUri == null) return null;
        String trimmed = artworkFileUri.trim();
        if (trimmed.isEmpty() || trimmed.startsWith("blob:") || !trimmed.startsWith("file://")) return null;
        try {
            String path = Uri.parse(trimmed).getPath();
            if (path == null || path.isEmpty()) return null;
            File artworkRoot = new File(ctx.getFilesDir(), "planaday_artwork").getCanonicalFile();
            File target = new File(path).getCanonicalFile();
            if (!target.getPath().startsWith(artworkRoot.getPath() + File.separator)) return null;
            if (!target.isFile()) return null;
            long len = target.length();
            if (len < 12 || len > MAX_LOCAL_ARTWORK_FILE_BYTES) return null;

            byte[] raw = new byte[(int) len];
            try (FileInputStream in = new FileInputStream(target)) {
                int off = 0;
                while (off < raw.length) {
                    int r = in.read(raw, off, raw.length - off);
                    if (r <= 0) break;
                    off += r;
                }
                if (off != raw.length) return null;
            }

            // Magic-byte validation: JPEG, PNG, or WebP only
            boolean isJpeg = (raw[0] & 0xFF) == 0xFF && (raw[1] & 0xFF) == 0xD8 && (raw[2] & 0xFF) == 0xFF;
            boolean isPng = (raw[0] & 0xFF) == 0x89 && raw[1] == 0x50 && raw[2] == 0x4E && raw[3] == 0x47
                    && raw[4] == 0x0D && raw[5] == 0x0A && raw[6] == 0x1A && raw[7] == 0x0A;
            boolean isWebp = raw[0] == 'R' && raw[1] == 'I' && raw[2] == 'F' && raw[3] == 'F'
                    && raw[8] == 'W' && raw[9] == 'E' && raw[10] == 'B' && raw[11] == 'P';
            if (!isJpeg && !isPng && !isWebp) return null;

            // Validate image bounds and safely downscale oversized images for Binder/Notification IPC stability
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

            if (raw.length <= MAX_DIRECT_BINDER_ARTWORK_BYTES
                    && bounds.outWidth <= MAX_SESSION_ARTWORK_DIM
                    && bounds.outHeight <= MAX_SESSION_ARTWORK_DIM) {
                return raw;
            }

            int sample = 1;
            while ((bounds.outWidth / sample) > MAX_SESSION_ARTWORK_DIM * 2
                    || (bounds.outHeight / sample) > MAX_SESSION_ARTWORK_DIM * 2) {
                sample *= 2;
            }
            BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
            decodeOpts.inSampleSize = sample;
            Bitmap decoded = BitmapFactory.decodeByteArray(raw, 0, raw.length, decodeOpts);
            if (decoded == null) return null;
            try {
                Bitmap targetBmp = decoded;
                int w = decoded.getWidth();
                int h = decoded.getHeight();
                if (w > MAX_SESSION_ARTWORK_DIM || h > MAX_SESSION_ARTWORK_DIM) {
                    float scale = Math.min((float) MAX_SESSION_ARTWORK_DIM / w, (float) MAX_SESSION_ARTWORK_DIM / h);
                    int nw = Math.max(1, Math.round(w * scale));
                    int nh = Math.max(1, Math.round(h * scale));
                    targetBmp = Bitmap.createScaledBitmap(decoded, nw, nh, true);
                }
                try {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    targetBmp.compress(Bitmap.CompressFormat.JPEG, 86, baos);
                    byte[] compressed = baos.toByteArray();
                    return compressed.length >= 12 ? compressed : null;
                } finally {
                    if (targetBmp != decoded) {
                        targetBmp.recycle();
                    }
                }
            } finally {
                decoded.recycle();
            }
        } catch (Exception e) {
            Log.w("PlanadayMedia", "Rejected local artwork file for MediaMetadata", e);
            return null;
        }
    }

    public boolean updateTrackArtworkInPlace(
            String profileScope,
            String serverId,
            String trackId,
            @Nullable String albumId,
            @Nullable byte[] localBytes
    ) {
        if (player == null) return false;
        int count = player.getMediaItemCount();
        if (count <= 0) return false;

        boolean anyUpdated = false;

        for (int i = 0; i < count; i++) {
            MediaItem existing = player.getMediaItemAt(i);
            Bundle extras = new Bundle(identity(existing));
            if (profileScope != null && !profileScope.isEmpty() && !profileScope.equals(extras.getString("profileScope", ""))) {
                continue;
            }
            if (serverId != null && !serverId.isEmpty() && !serverId.equals(extras.getString("serverId", ""))) {
                continue;
            }
            boolean trackMatches = trackId != null && !trackId.isEmpty() && trackId.equals(existing.mediaId);
            boolean albumMatches = (trackId == null || trackId.isEmpty())
                    && albumId != null && !albumId.isEmpty()
                    && albumId.equals(extras.getString("albumId", ""));
            if (!trackMatches && !albumMatches) continue;

            MediaMetadata.Builder meta = existing.mediaMetadata.buildUpon();
            // Always clear previous artwork fields before applying new verified artwork
            meta.setArtworkData(null, null);
            meta.setArtworkUri(null);
            if (localBytes != null) {
                meta.setArtworkData(localBytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
                extras.putString("artworkSourceType", "bytes");
                extras.putBoolean("hasArtwork", true);
                extras.putInt("artworkByteCount", localBytes.length);
            } else {
                extras.putString("artworkFileUri", "");
                extras.putString("artworkSourceType", "none");
                extras.putBoolean("hasArtwork", false);
                extras.putInt("artworkByteCount", 0);
            }
            meta.setExtras(extras);

            // Preserves localConfiguration/URI identically so Media3 updates metadata in place without restarting audio!
            MediaItem updated = existing.buildUpon().setMediaMetadata(meta.build()).build();
            updatingArtworkInPlace = true;
            try {
                player.replaceMediaItem(i, updated);
            } finally {
                updatingArtworkInPlace = false;
            }
            if (sameQueueItem(activeTrack, existing)) {
                activeTrack = updated;
            }
            anyUpdated = true;
        }
        if (anyUpdated) {
            PlanadayMediaPlugin.emitStateSnapshot();
        }
        return anyUpdated;
    }

    public static MediaItem buildMediaItem(
            @Nullable Context ctx,
            String id,
            String uriStr,
            String title,
            String artist,
            String album,
            @Nullable String artworkUrl,
            @Nullable String artworkFileUri,
            Bundle identity
    ) {
        Bundle extras = identity != null ? new Bundle(identity) : new Bundle();
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(title != null ? title : "Unknown Track")
                .setArtist(artist != null ? artist : "")
                .setAlbumTitle(album != null ? album : "");

        byte[] localBytes = loadVerifiedLocalArtworkBytes(ctx, artworkFileUri);
        if (localBytes != null) {
            meta.setArtworkData(localBytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
            extras.putString("artworkSourceType", "bytes");
            extras.putBoolean("hasArtwork", true);
            extras.putInt("artworkByteCount", localBytes.length);
        } else {
            extras.putString("artworkFileUri", "");
            extras.putString("artworkSourceType", "none");
            extras.putBoolean("hasArtwork", false);
            extras.putInt("artworkByteCount", 0);
        }

        meta.setExtras(extras);
        MediaItem.Builder item = new MediaItem.Builder()
                .setMediaId(id != null ? id : "")
                .setUri(Uri.parse(uriStr))
                .setMediaMetadata(meta.build());
        String cacheKey = extras.getString("cacheKey");
        if (!extras.getBoolean("offline") && PlanadayStreamCache.validKey(cacheKey)) item.setCustomCacheKey(cacheKey);
        return item.build();
    }
}
