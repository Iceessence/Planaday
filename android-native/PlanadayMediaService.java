package com.dayplana.planner;

import android.app.PendingIntent;
import android.content.Intent;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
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
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import java.util.List;

/**
 * Native Android Jetpack Media3 / ExoPlayer MediaSessionService for Planaday Music.
 * Provides true background playback across app switches, screen off, lock screen,
 * Bluetooth AVRCP, wired/wireless headphone buttons, audio focus, gapless queues,
 * local offline file:// playback in airplane mode, native Equalizer, and coordinated
 * pause/duck/fade/resume behavior with PlanadayAlarmAudioService.
 */
public class PlanadayMediaService extends MediaSessionService {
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

    public static PlanadayMediaService getInstance() {
        return instance;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;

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
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
                PlanadayMediaPlugin.emitStateSnapshot();
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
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

        mediaSession = new MediaSession.Builder(this, player)
                .setSessionActivity(sessionActivityPi)
                .build();
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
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
            player.setMediaItems(items, Math.max(0, startIndex), Math.max(0L, startPositionMs));
            player.prepare();
            player.setPlayWhenReady(autoPlay);
            applyEffectiveVolume();
            PlanadayMediaPlugin.emitStateSnapshot();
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

    @UnstableApi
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

    @UnstableApi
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

    /**
     * Coordinated alarm/timer alert start hook called directly by PlanadayAlarmAudioService.
     * Strictly records whether music was ACTUALLY playing before the alert so paused music
     * is never unexpectedly resumed when the user dismisses the alarm.
     */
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

    /**
     * Restores volume or resumes music ONLY if music was genuinely playing before the alert
     * and the user enabled auto-resume.
     */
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
