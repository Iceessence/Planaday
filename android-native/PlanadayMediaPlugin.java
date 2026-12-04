package com.dayplana.planner;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;

import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Capacitor plugin bridging Planaday's isolated music store with native Android Media3 / ExoPlayer
 * inside PlanadayMediaService. Ensures one authoritative playback session with lock-screen,
 * Bluetooth AVRCP, headphone media controls, custom Favorite/Rating actions, and session recovery.
 */
@UnstableApi
@CapacitorPlugin(name = "PlanadayMedia")
public class PlanadayMediaPlugin extends Plugin {
    private static volatile PlanadayMediaPlugin activeInstance = null;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ListenableFuture<MediaController> controllerFuture = null;
    private long queueRequest = 0;
    private long transportRequest = 0;
    private final AtomicLong artworkRequest = new AtomicLong();
    private final ExecutorService artworkReader = Executors.newSingleThreadExecutor();
    private static boolean pendingNotificationOpen = false;

    public static void openMediaNotification() {
        pendingNotificationOpen = true;
        emitCustomAction("open_notification");
    }

    @PluginMethod
    public void consumeNotificationNavigation(PluginCall call) {
        mainHandler.post(() -> {
            boolean pending = pendingNotificationOpen;
            pendingNotificationOpen = false;
            call.resolve(new JSObject().put("pending", pending));
        });
    }

    public static boolean isBridgeActive() {
        return activeInstance != null;
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        ensureServiceSession();
    }

    @Override
    protected void handleOnDestroy() {
        artworkReader.shutdownNow();
        if (controllerFuture != null) {
            MediaController.releaseFuture(controllerFuture);
            controllerFuture = null;
        }
        if (activeInstance == this) activeInstance = null;
        super.handleOnDestroy();
    }

    private void ensureServiceSession() {
        Context ctx = getContext();
        if (ctx == null) return;
        if (PlanadayMediaService.getInstance() != null || (controllerFuture != null && !controllerFuture.isDone())) return;
        try {
            SessionToken token = new SessionToken(ctx, new ComponentName(ctx, PlanadayMediaService.class));
            controllerFuture = new MediaController.Builder(ctx, token).buildAsync();
            controllerFuture.addListener(PlanadayMediaPlugin::emitStateSnapshot, ContextCompat.getMainExecutor(ctx));
        } catch (Exception ignored) {
            try {
                ctx.startService(new Intent(ctx, PlanadayMediaService.class));
            } catch (Exception ignored2) {}
        }
    }

    public static void emitStateSnapshot() {
        PlanadayMediaPlugin inst = activeInstance;
        PlanadayMediaService svc = PlanadayMediaService.getInstance();
        if (inst == null || svc == null || svc.getPlayer() == null) return;
        mainHandler.post(() -> {
            ExoPlayer p = svc.getPlayer();
            if (p == null) return;
            JSObject ev = buildStateObject(svc, p);
            inst.notifyListeners("mediaState", ev, false);
        });
    }

    public static void emitError(androidx.media3.common.PlaybackException error) {
        PlanadayMediaPlugin inst = activeInstance;
        if (inst == null) return;
        PlanadayMediaService svc = PlanadayMediaService.getInstance();
        JSObject ev = svc != null && svc.getPlayer() != null ? buildStateObject(svc, svc.getPlayer()) : new JSObject();
        addPlaybackError(ev, error);
        android.util.Log.w("PlanadayMedia", "Playback failed: " + error.getErrorCodeName()
                + (ev.has("httpStatus") ? " HTTP " + ev.optInt("httpStatus") : ""));
        inst.notifyListeners("mediaError", ev, false);
    }

    private static void addPlaybackError(JSObject state, androidx.media3.common.PlaybackException error) {
        state.put("code", error.getErrorCodeName());
        state.put("errorCode", error.getErrorCodeName());
        Throwable cause = error.getCause();
        while (cause != null) {
            if (cause instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) {
                state.put("httpStatus", ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) cause).responseCode);
                break;
            }
            cause = cause.getCause();
        }
    }

    public static void emitCustomAction(String action) {
        PlanadayMediaPlugin inst = activeInstance;
        if (inst == null || action == null) return;
        JSObject ev = new JSObject();
        ev.put("action", action);
        inst.notifyListeners("mediaAction", ev, false);
    }

    private static JSObject buildStateObject(PlanadayMediaService svc, ExoPlayer p) {
        JSObject state = new JSObject();
        state.put("playing", p.isPlaying());
        state.put("playWhenReady", p.getPlayWhenReady());
        state.put("buffering", p.getPlaybackState() == Player.STATE_BUFFERING);
        state.put("ended", p.getPlaybackState() == Player.STATE_ENDED);
        state.put("mediaItemCount", p.getMediaItemCount());
        state.put("currentIndex", p.getCurrentMediaItemIndex());
        MediaItem cur = p.getCurrentMediaItem();
        state.put("trackId", cur != null ? cur.mediaId : "");
        Bundle identity = PlanadayMediaService.identity(cur);
        state.put("profileScope", identity.getString("profileScope", ""));
        state.put("serverId", identity.getString("serverId", ""));
        state.put("queueEntryId", identity.getString("queueEntryId", ""));
        state.put("offline", identity.getBoolean("offline"));
        state.put("queueIndex", identity.getInt("queueIndex", -1));
        state.put("sessionId", svc.getPlaybackSessionId());
        state.put("listenedSec", svc.getPlaybackListenedSec());
        state.put("positionMs", Math.max(0L, p.getCurrentPosition()));
        state.put("durationMs", Math.max(0L, p.getDuration()));
        state.put("shuffle", p.getShuffleModeEnabled());
        int rep = p.getRepeatMode();
        state.put("repeatMode", rep == Player.REPEAT_MODE_ONE ? "one" : (rep == Player.REPEAT_MODE_ALL ? "all" : "off"));
        state.put("speed", p.getPlaybackParameters().speed);
        state.put("codecInfo", svc.describeAudioFormat());
        state.put("transitionReason", svc.getLastTransitionReason());
        state.put("transportReason", svc.getLastTransportReason());
        if (p.getPlayerError() != null) addPlaybackError(state, p.getPlayerError());
        byte[] artBytes = cur != null ? cur.mediaMetadata.artworkData : null;
        boolean hasArtBytes = artBytes != null && artBytes.length > 0;
        boolean hasArtUri = cur != null && cur.mediaMetadata.artworkUri != null;
        state.put("hasArtwork", hasArtBytes || hasArtUri);
        state.put("artworkSourceType", hasArtBytes ? "bytes" : (hasArtUri ? "uri" : "none"));
        state.put("artworkByteCount", hasArtBytes ? artBytes.length : 0);
        return state;
    }

    private static List<MediaItem> parseItems(Context ctx, JSArray arr) {
        List<MediaItem> list = new ArrayList<>();
        if (arr == null) return list;
        JSONArray raw = arr;
        for (int i = 0; i < raw.length(); i++) {
            JSONObject obj = raw.optJSONObject(i);
            if (obj == null) continue;
            String uri = obj.optString("uri", "");
            if (uri.isEmpty()) continue;
            Bundle identity = new Bundle();
            for (String key : new String[]{"profileScope", "serverId", "albumArtist", "albumId", "artistId", "genre",
                    "playlistId", "playlistName", "queueSource", "artistCreditPayload", "artistCreditDisplay", "queueEntryId", "cacheKey"}) {
                identity.putString(key, obj.optString(key, ""));
            }
            identity.putInt("queueIndex", obj.optInt("queueIndex", -1));
            identity.putInt("bitRateKbps", obj.optInt("bitRateKbps", 1000));
            identity.putLong("sourceBytes", obj.optLong("sourceBytes", 0));
            identity.putBoolean("remoteRoute", obj.optBoolean("remoteRoute"));
            identity.putInt("year", obj.optInt("year", 0));
            identity.putInt("ratingHalfStars", obj.optInt("ratingHalfStars", 0));
            identity.putDouble("durationSec", obj.optDouble("durationSec", 0.0));
            identity.putFloat("gainScale", (float) obj.optDouble("gainScale", 1.0));
            // Prompt 1.10B: raw ReplayGain values, so the service resolves loudness with the current settings at each transition.
            for (String key : new String[]{"rgTrackDb", "rgAlbumDb", "rgTrackPeak", "rgAlbumPeak"}) {
                if (!obj.has(key) || obj.isNull(key)) continue;
                double value = obj.optDouble(key, Double.NaN);
                if (!Double.isNaN(value) && !Double.isInfinite(value)) identity.putFloat(key, (float) value);
            }
            identity.putBoolean("offline", obj.optBoolean("offline"));
            identity.putBoolean("starred", obj.optBoolean("starred"));
            list.add(PlanadayMediaService.buildMediaItem(
                    ctx,
                    obj.optString("id", ""),
                    uri,
                    obj.optString("title", "Unknown Track"),
                    obj.optString("artist", ""),
                    obj.optString("album", ""),
                    obj.optString("artworkUrl", ""),
                    obj.optString("artworkFileUri", ""),
                    identity
            ));
        }
        return list;
    }

    @PluginMethod
    public void setQueue(PluginCall call) {
        long received = System.currentTimeMillis();
        long sentAt = call.getData().optLong("sentAtMs", 0L);
        long appMs = call.getData().optLong("appMs", -1L);
        List<MediaItem> list = parseItems(getContext(), call.getArray("items"));
        int startIndex = call.getInt("startIndex", 0);
        long startPositionMs = call.getData().optLong("startPositionMs", 0L);
        boolean autoPlay = Boolean.TRUE.equals(call.getBoolean("autoPlay", true));
        int revision = call.getInt("revision", 0);
        float volume = call.getFloat("volume", 1f);
        float speed = call.getFloat("playbackSpeed", 1f);
        String repeat = call.getString("repeatMode", "off");
        JSONObject performance = call.getData().optJSONObject("performance");
        List<String> order = parseOrder(call);
        mainHandler.post(() -> {
            long request = ++queueRequest;
            long transport = transportRequest;
            Runnable apply = () -> {
                PlanadayMediaService svc = PlanadayMediaService.getInstance();
                if (request != queueRequest || svc == null || list.isEmpty()) {
                    call.resolve(new JSObject().put("ok", false));
                    return;
                }
                if (performance != null) svc.configurePerformance(performance);
                boolean starting = autoPlay && transport == transportRequest;
                svc.setQueueItems(list, startIndex, startPositionMs, starting,
                        volume, speed, repeat, revision, order);
                if (starting) svc.recordClientTiming(sentAt, received, appMs);
                call.resolve(new JSObject().put("ok", true).put("count", list.size()));
            };
            ensureServiceSession();
            if (PlanadayMediaService.getInstance() == null && controllerFuture != null) {
                controllerFuture.addListener(apply, ContextCompat.getMainExecutor(getContext()));
            } else {
                apply.run();
            }
        });
    }

    private static List<String> parseOrder(PluginCall call) {
        JSArray array = call.getArray("order");
        if (array == null) return null;
        List<String> entries = new ArrayList<>(array.length());
        for (int i = 0; i < array.length(); i++) entries.add(array.optString(i, ""));
        return entries;
    }

    @PluginMethod
    public void appendQueueItems(PluginCall call) {
        List<MediaItem> list = parseItems(getContext(), call.getArray("items"));
        Integer insertAtObj = call.getInt("insertAt");
        int insertAt = insertAtObj != null ? insertAtObj : -1;
        int revision = call.getInt("revision", 0);
        List<String> order = parseOrder(call);
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null && !list.isEmpty()) {
                if (order == null && revision != 0) svc.appendQueueEntries(revision, list);
                else if (order == null) svc.appendQueueItems(list, insertAt);
                else svc.applyQueueOrder(revision, order, list);
            }
            call.resolve(new JSObject().put("ok", svc != null).put("count", list.size()));
        });
    }

    @PluginMethod
    public void retainQueueWindow(PluginCall call) {
        List<MediaItem> items = parseItems(getContext(), call.getArray("items"));
        List<String> order = parseOrder(call);
        int revision = call.getInt("revision", 0);
        String currentEntryId = call.getString("currentEntryId", "");
        mainHandler.post(() -> {
            PlanadayMediaService service = PlanadayMediaService.getInstance();
            boolean applied = service != null && order != null && !currentEntryId.isEmpty() &&
                    service.retainQueueWindow(revision, order, items, currentEntryId);
            call.resolve(new JSObject().put("ok", applied));
        });
    }

    @PluginMethod
    public void getViewportInsets(PluginCall call) {
        mainHandler.post(() -> {
            View web = getBridge() == null ? null : getBridge().getWebView();
            View decor = getActivity() == null ? null : getActivity().getWindow().getDecorView();
            WindowInsetsCompat insets = decor == null ? null : ViewCompat.getRootWindowInsets(decor);
            if (web == null || insets == null) {
                call.resolve(new JSObject());
                return;
            }
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            int[] windowPosition = new int[2];
            int[] webPosition = new int[2];
            decor.getLocationOnScreen(windowPosition);
            web.getLocationOnScreen(webPosition);
            int left = webPosition[0] - windowPosition[0];
            int top = webPosition[1] - windowPosition[1];
            int right = decor.getWidth() - left - web.getWidth();
            int bottom = decor.getHeight() - top - web.getHeight();
            float density = web.getResources().getDisplayMetrics().density;
            call.resolve(new JSObject()
                    .put("top", (int) Math.ceil(Math.max(0, safe.top - top) / density))
                    .put("right", (int) Math.ceil(Math.max(0, safe.right - right) / density))
                    .put("bottom", (int) Math.ceil(Math.max(0, safe.bottom - bottom) / density))
                    .put("left", (int) Math.ceil(Math.max(0, safe.left - left) / density)));
        });
    }

    @PluginMethod
    public void updateTrackArtwork(PluginCall call) {
        String profileScope = call.getString("profileScope", "");
        String serverId = call.getString("serverId", "");
        String trackId = call.getString("trackId", "");
        String albumId = call.getString("albumId", "");
        String artworkFileUri = call.getString("artworkFileUri", "");
        long request = artworkRequest.incrementAndGet();
        artworkReader.execute(() -> {
            if (request != artworkRequest.get()) {
                call.resolve(new JSObject().put("ok", true).put("updated", false));
                return;
            }
            byte[] bytes = PlanadayMediaService.loadVerifiedLocalArtworkBytes(getContext(), artworkFileUri);
            mainHandler.post(() -> {
                PlanadayMediaService svc = PlanadayMediaService.getInstance();
                boolean updated = request == artworkRequest.get() && svc != null
                        && svc.updateTrackArtworkInPlace(profileScope, serverId, trackId, albumId, bytes);
                call.resolve(new JSObject().put("ok", true).put("updated", updated));
            });
        });
    }

    @PluginMethod
    public void moveQueueItem(PluginCall call) {
        int fromIndex = call.getInt("fromIndex", -1);
        int toIndex = call.getInt("toIndex", -1);
        int revision = call.getInt("revision", 0);
        List<String> order = parseOrder(call);
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null) {
                if (order == null) svc.moveQueueItem(fromIndex, toIndex);
                else svc.applyQueueOrder(revision, order, null);
            }
            call.resolve(new JSObject().put("ok", svc != null));
        });
    }

    @PluginMethod
    public void removeQueueItem(PluginCall call) {
        int index = call.getInt("index", -1);
        int revision = call.getInt("revision", 0);
        String entryId = call.getString("entryId", "");
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null) {
                if (entryId.isEmpty()) svc.removeQueueItem(index);
                else svc.removeQueueEntry(revision, entryId);
            }
            call.resolve(new JSObject().put("ok", svc != null));
        });
    }

    @PluginMethod
    public void updateTrackActions(PluginCall call) {
        boolean starred = Boolean.TRUE.equals(call.getBoolean("starred", false));
        int halfStars = call.getInt("ratingHalfStars", 0);
        JSArray arr = call.getArray("actions");
        List<String> actions = null;
        if (arr != null) {
            actions = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) {
                String v = arr.optString(i, "");
                if (!v.isEmpty()) actions.add(v);
            }
        }
        PlanadayMediaService svc = PlanadayMediaService.getInstance();
        if (svc != null) svc.updateTrackActions(call.getString("profileScope", ""), call.getString("serverId", ""),
                call.getString("trackId", ""), starred, halfStars, actions);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void keepCurrentQueueItem(PluginCall call) {
        mainHandler.post(() -> {
            PlanadayMediaService service = PlanadayMediaService.getInstance();
            ExoPlayer player = service == null ? null : service.getPlayer();
            if (player != null && player.getMediaItemCount() > 1) {
                int current = player.getCurrentMediaItemIndex();
                player.removeMediaItems(current + 1, player.getMediaItemCount());
                player.removeMediaItems(0, current);
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void readPlaybackJournal(PluginCall call) {
        String scope = call.getString("profileScope", "");
        if (scope.isEmpty()) { call.reject("Playback profile is required"); return; }
        try {
            PlanadayPlaybackJournal journal = PlanadayPlaybackJournal.get(getContext());
            if (PlanadayMediaService.getInstance() == null) journal.recoverInterruptedPlayback();
            call.resolve(new JSObject().put("events", journal.read(scope)));
        } catch (Exception error) {
            call.reject("Couldn't read the playback journal", error);
        }
    }

    @PluginMethod
    public void readPlaybackCursor(PluginCall call) {
        String scope = call.getString("profileScope", "");
        SharedPreferences saved = PlanadayMediaService.playbackCursor(getContext());
        if (scope.isEmpty() || !scope.equals(saved.getString("scope", ""))) {
            call.resolve(new JSObject());
            return;
        }
        call.resolve(new JSObject()
                .put("entryId", saved.getString("entryId", ""))
                .put("positionMs", saved.getLong("positionMs", 0))
                .put("savedAtMs", saved.getLong("savedAtMs", 0)));
    }

    @PluginMethod
    public void acknowledgePlaybackJournal(PluginCall call) {
        String scope = call.getString("profileScope", "");
        JSArray ids = call.getArray("ids");
        if (scope.isEmpty() || ids == null || ids.length() > 100) { call.reject("Invalid journal acknowledgement"); return; }
        try {
            PlanadayPlaybackJournal.get(getContext()).acknowledge(scope, ids);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            call.reject("Couldn't acknowledge playback journal", error);
        }
    }

    @PluginMethod
    public void replaceCurrentSource(PluginCall call) {
        String entryId = call.getString("entryId", "");
        String uri = call.getString("uri", "");
        long positionMs = call.getData().optLong("positionMs", 0L);
        boolean offline = Boolean.TRUE.equals(call.getBoolean("offline", false));
        boolean play = Boolean.TRUE.equals(call.getBoolean("play", false));
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            boolean ok = svc != null && svc.replaceCurrentSource(entryId, uri, offline, positionMs, play);
            call.resolve(new JSObject().put("ok", ok));
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        long received = System.currentTimeMillis();
        long sentAt = call.getData().optLong("sentAtMs", 0L);
        long appMs = call.getData().optLong("appMs", -1L);
        ensureServiceSession();
        String entryId = call.getString("entryId", "");
        String scope = call.getString("profileScope", "");
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null && svc.getPlayer() != null) {
                ExoPlayer p = svc.getPlayer();
                int count = p.getMediaItemCount();
                Bundle identity = PlanadayMediaService.identity(p.getCurrentMediaItem());
                boolean sameEntry = entryId.isEmpty() || entryId.equals(identity.getString("queueEntryId"));
                boolean sameScope = scope.isEmpty() || scope.equals(identity.getString("profileScope"));
                if (count > 0 && sameEntry && sameScope && p.getPlayerError() == null) {
                    if (!p.isPlaying()) {
                        svc.markPlaybackRequest("resume");
                        svc.recordClientTiming(sentAt, received, appMs);
                    }
                    if (p.getPlaybackState() == Player.STATE_ENDED) p.seekToDefaultPosition();
                    if (p.getPlaybackState() == Player.STATE_IDLE) p.prepare();
                    p.play();
                    call.resolve(new JSObject().put("ok", true).put("playing", p.isPlaying())
                            .put("playWhenReady", p.getPlayWhenReady()).put("mediaItemCount", count));
                    return;
                }
            }
            call.resolve(new JSObject().put("ok", false).put("playing", false).put("mediaItemCount", 0));
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        mainHandler.post(() -> {
            transportRequest++;
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null && svc.getPlayer() != null) {
                svc.cancelAlertResume();
                svc.cancelAudioPreload();
                svc.getPlayer().pause();
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void configurePerformance(PluginCall call) {
        mainHandler.post(() -> {
            PlanadayMediaService service = PlanadayMediaService.getInstance();
            if (service != null) service.configurePerformance(call.getData());
            call.resolve(new JSObject().put("ok", service != null));
        });
    }

    @PluginMethod
    public void getPerformance(PluginCall call) {
        mainHandler.post(() -> {
            PlanadayMediaService service = PlanadayMediaService.getInstance();
            if (service != null) {
                call.resolve(service.performanceSnapshot());
            } else {
                PlanadayStreamCache cache = PlanadayStreamCache.get(getContext());
                call.resolve(new PlanadayAudioMetrics().snapshot(0, cache));
            }
        });
    }

    @PluginMethod
    public void clearStreamCache(PluginCall call) {
        PlanadayStreamCache.get(getContext()).clear(() -> mainHandler.post(() -> call.resolve(new JSObject().put("ok", true))));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        mainHandler.post(() -> {
            queueRequest++;
            transportRequest++;
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null && svc.getPlayer() != null) {
                svc.cancelAlertResume();
                svc.getPlayer().stop();
                svc.getPlayer().clearMediaItems();
                svc.clearAccountCursor();
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void next(PluginCall call) {
        long received = System.currentTimeMillis();
        long sentAt = call.getData().optLong("sentAtMs", 0L);
        long appMs = call.getData().optLong("appMs", -1L);
        String entryId = call.getString("entryId", "");
        String scope = call.getString("profileScope", "");
        boolean play = Boolean.TRUE.equals(call.getBoolean("play", false));
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (!entryId.isEmpty()) {
                boolean ok = svc != null && (scope.isEmpty() || scope.equals(
                        PlanadayMediaService.identity(svc.getPlayer().getCurrentMediaItem()).getString("profileScope")))
                        && svc.seekToQueueEntry(entryId);
                if (ok && play) {
                    svc.markPlaybackRequest("transition");
                    svc.getPlayer().play();
                }
                if (ok && svc.getPlayer().getPlayWhenReady()) svc.recordClientTiming(sentAt, received, appMs);
                call.resolve(new JSObject().put("ok", ok));
                return;
            }
            if (svc != null && svc.getPlayer() != null && svc.getPlayer().hasNextMediaItem()) {
                svc.getPlayer().seekToNextMediaItem();
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void previous(PluginCall call) {
        String entryId = call.getString("entryId", "");
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (!entryId.isEmpty()) {
                call.resolve(new JSObject().put("ok", svc != null && svc.seekToQueueEntry(entryId)));
                return;
            }
            if (svc != null && svc.getPlayer() != null) {
                ExoPlayer p = svc.getPlayer();
                if (p.getCurrentPosition() > 3500 || !p.hasPreviousMediaItem()) {
                    p.seekTo(0);
                } else {
                    p.seekToPreviousMediaItem();
                }
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        long received = System.currentTimeMillis();
        long posMs = Math.max(0L, call.getData().optLong("positionMs", 0L));
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null && svc.getPlayer() != null) {
                svc.cancelAudioPreload();
                if (svc.getPlayer().getPlayWhenReady()) {
                    svc.markPlaybackRequest("seek");
                    svc.recordClientTiming(call.getData().optLong("sentAtMs", 0L), received, -1L);
                }
                svc.getPlayer().seekTo(posMs);
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        float vol = call.getFloat("volume", 1.0f);
        float gain = call.getFloat("replayGainScale", 1.0f);
        PlanadayMediaService svc = PlanadayMediaService.getInstance();
        if (svc != null) svc.setUserVolume(vol, gain);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setPlaybackSpeed(PluginCall call) {
        float speed = call.getFloat("speed", 1.0f);
        PlanadayMediaService svc = PlanadayMediaService.getInstance();
        if (svc != null) svc.setSpeed(speed);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setRepeatMode(PluginCall call) {
        String mode = call.getString("mode", "off");
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null && svc.getPlayer() != null) {
                int r = "one".equals(mode) ? Player.REPEAT_MODE_ONE : ("all".equals(mode) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF);
                svc.getPlayer().setRepeatMode(r);
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void setShuffle(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc != null && svc.getPlayer() != null) {
                svc.getPlayer().setShuffleModeEnabled(enabled);
            }
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void setEqualizer(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        JSArray arr = call.getArray("bandsDb");
        float[] bands = new float[]{0f, 0f, 0f, 0f, 0f};
        if (arr != null) {
            for (int i = 0; i < Math.min(5, arr.length()); i++) {
                bands[i] = (float) arr.optDouble(i, 0.0);
            }
        }
        PlanadayMediaService svc = PlanadayMediaService.getInstance();
        if (svc != null) svc.setEqualizerBands(enabled, bands);
        call.resolve(new JSObject().put("ok", true));
    }

    /** Prompt 1.10B: Pure or Custom processing settings for the native chain. */
    @PluginMethod
    public void setAudioProcessing(PluginCall call) {
        JSObject data = call.getData();
        JSONArray rawBands = data.optJSONArray("bandsDb");
        float[] bands = new float[10];
        for (int i = 0; i < bands.length; i++) bands[i] = rawBands == null ? 0f : (float) rawBands.optDouble(i, 0.0);
        JSONObject comp = data.optJSONObject("compressor");
        JSONObject loudness = data.optJSONObject("loudness");
        PlanadayMediaService svc = PlanadayMediaService.getInstance();
        if (svc != null) {
            svc.setAudioProcessing(
                    "pure".equals(data.optString("mode", "custom")),
                    data.optBoolean("eqEnabled", false), bands,
                    (float) data.optDouble("preampDb", 0.0), (float) data.optDouble("headroomDb", 0.0),
                    comp != null, comp == null ? -24f : (float) comp.optDouble("thresholdDb", -24.0),
                    comp == null ? 3f : (float) comp.optDouble("ratio", 3.0), comp == null ? 6f : (float) comp.optDouble("kneeDb", 6.0),
                    comp == null ? 10f : (float) (comp.optDouble("attackSec", 0.01) * 1000.0),
                    comp == null ? 250f : (float) (comp.optDouble("releaseSec", 0.25) * 1000.0),
                    data.optBoolean("limiterEnabled", false),
                    loudness == null ? "track" : loudness.optString("replayGainMode", "track"),
                    loudness != null && loudness.optBoolean("normalize", false),
                    loudness == null ? -18f : (float) loudness.optDouble("targetLufs", -18.0));
        }
        mainHandler.post(() -> call.resolve(new JSObject().put("ok", svc != null)));
    }

    /**
     * Prompt 1.10B: what Android reports about the processing chain and output route. Only the device type is shared,
     * never its product name, which can contain a person's name.
     */
    @PluginMethod
    public void getAudioOutputInfo(PluginCall call) {
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            JSObject out = new JSObject();
            out.put("sdk", Build.VERSION.SDK_INT);
            out.put("dynamicsProcessing", svc == null ? Build.VERSION.SDK_INT >= Build.VERSION_CODES.P : svc.isDynamicsSupported());
            out.put("processingActive", svc != null && svc.isDynamicsEnabled());
            out.put("deviceEqualizerBands", svc == null ? 0 : svc.deviceEqualizerBands());
            out.put("loudnessDb", svc == null ? 0.0 : svc.currentLoudnessDb());
            out.put("pureAudio", svc != null && svc.isPureAudio());
            out.put("decoderFormat", svc == null ? "" : svc.describeAudioFormat());
            out.put("outputDevice", describeOutputDevice());
            AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            out.put("mixerSampleRate", mixerProperty(audio, AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE));
            out.put("mixerFramesPerBuffer", mixerProperty(audio, AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER));
            out.put("bitPerfect", bitPerfectStatus(audio));
            if (svc != null) out.put("output", svc.outputConfiguration());
            call.resolve(out);
        });
    }

    private static int mixerProperty(AudioManager audio, String name) {
        try {
            String value = audio == null ? null : audio.getProperty(name);
            return value == null ? 0 : Integer.parseInt(value.trim());
        } catch (RuntimeException unavailable) {
            return 0;
        }
    }

    /**
     * Prompt 1.10E: Android 14 can route media to a USB device without mixing when the device offers a bit-perfect
     * mixer configuration. Planaday reports whether the current route offers or uses one. It does not select it.
     */
    private static String bitPerfectStatus(AudioManager audio) {
        if (Build.VERSION.SDK_INT < 34) return "unsupported_android";
        if (audio == null) return "unknown";
        try {
            android.media.AudioAttributes attrs = new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
            List<AudioDeviceInfo> devices = audio.getAudioDevicesForAttributes(attrs);
            if (devices == null || devices.isEmpty()) return "unknown";
            AudioDeviceInfo device = devices.get(0);
            int type = device.getType();
            if (type != AudioDeviceInfo.TYPE_USB_DEVICE && type != AudioDeviceInfo.TYPE_USB_HEADSET) return "not_usb";
            android.media.AudioMixerAttributes preferred = audio.getPreferredMixerAttributes(attrs, device);
            if (preferred != null && preferred.getMixerBehavior() == android.media.AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT) {
                return "active";
            }
            for (android.media.AudioMixerAttributes option : audio.getSupportedMixerAttributes(device)) {
                if (option.getMixerBehavior() == android.media.AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT) return "available";
            }
            return "unavailable";
        } catch (RuntimeException unavailable) {
            return "unknown";
        }
    }

    private String describeOutputDevice() {
        if (Build.VERSION.SDK_INT < 33) return "";
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            android.media.AudioAttributes attrs = new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
            List<AudioDeviceInfo> devices = am.getAudioDevicesForAttributes(attrs);
            if (devices == null || devices.isEmpty()) return "";
            switch (devices.get(0).getType()) {
                case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return "Phone speaker";
                case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                case AudioDeviceInfo.TYPE_WIRED_HEADSET: return "Wired headphones";
                case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP: return "Bluetooth audio";
                case AudioDeviceInfo.TYPE_BLE_HEADSET:
                case AudioDeviceInfo.TYPE_BLE_SPEAKER: return "Bluetooth LE audio";
                case AudioDeviceInfo.TYPE_USB_DEVICE:
                case AudioDeviceInfo.TYPE_USB_HEADSET: return "USB audio";
                case AudioDeviceInfo.TYPE_HDMI: return "HDMI";
                default: return "Other output";
            }
        } catch (Exception e) {
            return "";
        }
    }

    @PluginMethod
    public void getState(PluginCall call) {
        mainHandler.post(() -> {
            PlanadayMediaService svc = PlanadayMediaService.getInstance();
            if (svc == null || svc.getPlayer() == null) {
                call.resolve(new JSObject().put("playing", false).put("mediaItemCount", 0).put("positionMs", 0).put("durationMs", 0));
                return;
            }
            call.resolve(buildStateObject(svc, svc.getPlayer()));
        });
    }
}
