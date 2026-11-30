package com.dayplana.planner;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.CommandButton;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionResult;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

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
    private static final String PREFS_TELEMETRY = "planaday_media_bg_telemetry";
    private static final String KEY_EVENTS_JSON = "events_json";

    private static volatile PlanadayMediaService instance = null;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());

    private ExoPlayer player;
    private MediaSession mediaSession;
    private Equalizer equalizer;
    private float userVolume = 1.0f;
    private float replayGainScale = 1.0f;
    private boolean alertActive = false;
    private boolean wasPlayingBeforeAlert = false;
    private String activeAlertPolicy = "duck";
    private Runnable fadeRunnable = null;
    private volatile String lastTransitionReason = "";

    // Custom notification/lock-screen action state
    private boolean currentTrackStarred = false;
    private int currentTrackHalfStars = 0;
    private List<String> enabledActions = new ArrayList<>();

    // Background-safe native listening telemetry (survives WebView eviction while screen is off)
    private String activeSessionId = null;
    private String activeTrackId = null;
    private long activeTrackStartedAtMs = 0L;
    private long lastPlayingWallMs = 0L;
    private double activeListenedSec = 0.0;
    private double activeMaxPosSec = 0.0;

    public static PlanadayMediaService getInstance() {
        return instance;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        enabledActions.add("favorite");
        enabledActions.add("rate_down");
        enabledActions.add("rate_up");
        enabledActions.add("quick_rate");

        AudioAttributes mediaAttrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();

        player = new ExoPlayer.Builder(this)
                .setAudioAttributes(mediaAttrs, /* handleAudioFocus= */ true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                long now = System.currentTimeMillis();
                if (isPlaying) {
                    if (activeTrackId == null && player.getCurrentMediaItem() != null) {
                        beginNativeTelemetryForCurrent(now);
                    }
                    lastPlayingWallMs = now;
                } else {
                    flushActiveWallDelta(now);
                    lastPlayingWallMs = 0L;
                }
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED) {
                    finalizeNativeTelemetry(true, false, System.currentTimeMillis());
                } else if (playbackState == Player.STATE_BUFFERING) {
                    flushActiveWallDelta(System.currentTimeMillis());
                    lastPlayingWallMs = 0L;
                }
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
                long now = System.currentTimeMillis();
                boolean autoEnded = (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT);
                boolean manualSeek = (reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK);
                lastTransitionReason = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO ? "auto"
                        : reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT ? "repeat"
                        : reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK ? "seek"
                        : "playlist_changed";
                if (activeTrackId != null) {
                    finalizeNativeTelemetry(autoEnded, manualSeek, now);
                }
                if (mediaItem != null) {
                    beginNativeTelemetryForCurrent(now);
                }
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                flushActiveWallDelta(System.currentTimeMillis());
                lastPlayingWallMs = 0L;
                PlanadayMediaPlugin.emitError(error.getMessage() != null ? error.getMessage() : "Playback error");
            }
        });

        Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launchIntent == null) {
            launchIntent = new Intent(this, MainActivity.class);
        }
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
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
                if (CMD_FAVORITE.equals(act)) {
                    currentTrackStarred = !currentTrackStarred;
                    refreshCustomLayout();
                    PlanadayMediaPlugin.emitCustomAction("toggle_favorite");
                } else if (CMD_RATE_DOWN.equals(act)) {
                    PlanadayMediaPlugin.emitCustomAction("rate_down");
                } else if (CMD_RATE_UP.equals(act)) {
                    PlanadayMediaPlugin.emitCustomAction("rate_up");
                } else if (CMD_QUICK_RATE.equals(act)) {
                    PlanadayMediaPlugin.emitCustomAction("open_quick_rate");
                    launchQuickRateUi();
                }
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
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

    public void updateTrackActions(boolean starred, int ratingHalfStars, @Nullable List<String> actions) {
        mainHandler.post(() -> {
            currentTrackStarred = starred;
            currentTrackHalfStars = Math.max(0, Math.min(20, ratingHalfStars));
            if (actions != null && !actions.isEmpty()) {
                enabledActions = new ArrayList<>(actions);
            }
            refreshCustomLayout();
        });
    }

    private void beginNativeTelemetryForCurrent(long nowMs) {
        if (player == null) return;
        MediaItem cur = player.getCurrentMediaItem();
        if (cur == null || cur.mediaId == null || cur.mediaId.isEmpty()) return;
        activeTrackId = cur.mediaId;
        activeSessionId = "bg_m3_" + cur.mediaId + "_" + nowMs;
        activeTrackStartedAtMs = nowMs;
        activeListenedSec = 0.0;
        activeMaxPosSec = Math.max(0.0, player.getCurrentPosition() / 1000.0);
        lastPlayingWallMs = player.isPlaying() ? nowMs : 0L;
    }

    private void flushActiveWallDelta(long nowMs) {
        if (activeTrackId == null || lastPlayingWallMs <= 0L) return;
        double deltaSec = Math.max(0.0, (nowMs - lastPlayingWallMs) / 1000.0);
        if (deltaSec > 0.0 && deltaSec < 3600.0) {
            activeListenedSec += deltaSec;
        }
        if (player != null) {
            activeMaxPosSec = Math.max(activeMaxPosSec, Math.max(0.0, player.getCurrentPosition() / 1000.0));
        }
        lastPlayingWallMs = nowMs;
    }

    private void finalizeNativeTelemetry(boolean completed, boolean manualSkip, long nowMs) {
        flushActiveWallDelta(nowMs);
        lastPlayingWallMs = 0L;
        // Only persist native background telemetry when WebView plugin isn't actively receiving live JS events
        if (activeTrackId != null && activeListenedSec >= 3.0 && !PlanadayMediaPlugin.isBridgeActive()) {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_TELEMETRY, MODE_PRIVATE);
                JSONArray arr = new JSONArray(prefs.getString(KEY_EVENTS_JSON, "[]"));
                JSONObject obj = new JSONObject();
                obj.put("sessionId", activeSessionId);
                obj.put("trackId", activeTrackId);
                obj.put("listenedSec", Math.round(activeListenedSec * 10.0) / 10.0);
                obj.put("uniqueCoveredSec", Math.round(Math.min(activeListenedSec, activeMaxPosSec) * 10.0) / 10.0);
                obj.put("completed", completed);
                obj.put("manualSkip", manualSkip);
                obj.put("startedAtMs", activeTrackStartedAtMs);
                obj.put("endedAtMs", nowMs);
                arr.put(obj);
                // Bound stored background events cleanly
                JSONArray trimmed = new JSONArray();
                int start = Math.max(0, arr.length() - 200);
                for (int i = start; i < arr.length(); i++) trimmed.put(arr.get(i));
                prefs.edit().putString(KEY_EVENTS_JSON, trimmed.toString()).apply();
            } catch (Exception ignored) {}
        }
        activeTrackId = null;
        activeSessionId = null;
        activeListenedSec = 0.0;
        activeMaxPosSec = 0.0;
    }

    public JSONArray consumeBackgroundTelemetryEvents() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_TELEMETRY, MODE_PRIVATE);
            String raw = prefs.getString(KEY_EVENTS_JSON, "[]");
            prefs.edit().remove(KEY_EVENTS_JSON).apply();
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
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
            finalizeNativeTelemetry(false, false, System.currentTimeMillis());
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        finalizeNativeTelemetry(false, false, System.currentTimeMillis());
        releaseEqualizer();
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

    public void setQueueItems(List<MediaItem> items, int startIndex, long startPositionMs, boolean autoPlay) {
        mainHandler.post(() -> {
            if (player == null) return;
            player.setMediaItems(items, Math.max(0, Math.min(startIndex, Math.max(0, items.size() - 1))), Math.max(0L, startPositionMs));
            player.prepare();
            player.setPlayWhenReady(autoPlay);
            applyEffectiveVolume();
            PlanadayMediaPlugin.emitStateSnapshot();
        });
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
        float eff = Math.max(0.0f, Math.min(1.0f, userVolume * replayGainScale));
        player.setVolume(eff);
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
            if (player == null) return;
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
                float base = Math.max(0.0f, Math.min(1.0f, svc.userVolume * svc.replayGainScale));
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

    public static MediaItem buildMediaItem(
            String id,
            String uriStr,
            String title,
            String artist,
            String album,
            @Nullable String artworkUrl
    ) {
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(title != null ? title : "Unknown Track")
                .setArtist(artist != null ? artist : "")
                .setAlbumTitle(album != null ? album : "");
        if (artworkUrl != null && !artworkUrl.trim().isEmpty()) {
            try {
                meta.setArtworkUri(Uri.parse(artworkUrl.trim()));
            } catch (Exception ignored) {}
        }
        return new MediaItem.Builder()
                .setMediaId(id != null ? id : uriStr)
                .setUri(Uri.parse(uriStr))
                .setMediaMetadata(meta.build())
                .build();
    }
}
