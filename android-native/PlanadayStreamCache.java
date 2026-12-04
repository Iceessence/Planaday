package com.dayplana.planner;

import android.content.Context;
import android.net.Uri;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;
import androidx.media3.datasource.cache.Cache;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.CacheEvictor;
import androidx.media3.datasource.cache.CacheSpan;
import androidx.media3.datasource.cache.CacheWriter;
import androidx.media3.datasource.cache.ContentMetadata;
import androidx.media3.datasource.cache.SimpleCache;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

/** Application-private, disposable original-stream spans. Explicit downloads use a different store. */
@UnstableApi
final class PlanadayStreamCache {
    static final long MB = 1024L * 1024L;
    private static final long FREE_RESERVE = 128 * MB;
    /** Unlimited stops filling the cache while less than this much device storage remains free. */
    private static final long UNLIMITED_RESERVE = 1024 * MB;

    interface OpenListener { void opened(long durationMs, String kind); }
    private static final Pattern KEY = Pattern.compile("planaday-audio-v1:[0-9a-f]{64}");
    private static PlanadayStreamCache instance;

    static synchronized PlanadayStreamCache get(Context context) {
        if (instance == null) instance = new PlanadayStreamCache(context.getApplicationContext());
        return instance;
    }

    static boolean validKey(String key) { return key != null && KEY.matcher(key).matches(); }

    static final class Settings {
        final int nextTracks, previousTracks, preloadSeconds, startupMs, minBufferMs, maxBufferMs;
        final boolean cellular, tailscale, chargingOnly, fullTrack, unlimited;
        final long cacheBytes, preloadBytes;

        Settings(JSONObject config) {
            nextTracks = bounded(config, "nextTracks", 2, 0, 5);
            previousTracks = bounded(config, "previousTracks", 1, 0, 4);
            preloadSeconds = bounded(config, "preloadSeconds", 18, 0, 60);
            startupMs = bounded(config, "startupMs", 250, 100, 2500);
            minBufferMs = bounded(config, "minBufferMs", 8000, 3000, 30000);
            maxBufferMs = bounded(config, "maxBufferMs", 32000, minBufferMs, 90000);
            unlimited = config.optBoolean("cacheUnlimited");
            cacheBytes = unlimited ? Long.MAX_VALUE / 4 : bounded(config, "cacheMb", 512, 0, 25600) * MB;
            preloadBytes = bounded(config, "preloadBudgetMb", 12, 1, 64) * MB;
            cellular = config.optBoolean("preloadOnCellular");
            tailscale = config.optBoolean("preloadOnTailscale");
            chargingOnly = config.optBoolean("preloadWhenCharging");
            fullTrack = config.optBoolean("fullTrackCache");
        }

        long reserve() { return unlimited ? UNLIMITED_RESERVE : FREE_RESERVE; }

        private static int bounded(JSONObject config, String name, int fallback, int min, int max) {
            return Math.min(max, Math.max(min, config.optInt(name, fallback)));
        }
    }

    private final File directory;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicLong reused = new AtomicLong();
    private final AtomicLong network = new AtomicLong();
    private final AtomicLong completedPreloads = new AtomicLong();
    private final BudgetEvictor evictor = new BudgetEvictor();
    private volatile SimpleCache cache;
    private volatile Settings settings = new Settings(new JSONObject());
    private volatile int preloadCount;
    private volatile OpenListener openListener;
    private int generation;
    private boolean workerBusy;
    private CacheWriter writer;

    private PlanadayStreamCache(Context context) {
        directory = new File(context.getCacheDir(), "planaday-stream-audio-v1");
        worker.execute(() -> {
            SimpleCache opened = null;
            try {
                opened = new SimpleCache(directory, evictor, new StandaloneDatabaseProvider(context));
                opened.checkInitialization();
                cache = opened;
            } catch (IOException | RuntimeException unavailable) {
                if (opened != null) opened.release();
            }
        });
    }

    Settings settings() { return settings; }
    void setOpenListener(OpenListener listener) { openListener = listener; }
    long storedBytes() { return cache == null ? 0 : cache.getCacheSpace(); }
    long freeBytes() { return directory.getUsableSpace(); }
    long reusedBytes() { return reused.get(); }
    long networkBytes() { return network.get(); }
    int preloadCount() { return preloadCount; }
    long completedPreloads() { return completedPreloads.get(); }

    void configure(JSONObject config) {
        Settings next = new Settings(config);
        Settings old = settings;
        settings = next;
        cancelPreload();
        if (old.cacheBytes != next.cacheBytes) worker.execute(() -> {
            SimpleCache ready = cache;
            if (ready != null) evictor.trimOutsideCallback(ready);
        });
    }

    DataSource.Factory route(DataSource.Factory upstream) {
        return () -> new RoutedSource(upstream);
    }

    private CacheDataSource.Factory cachedFactory(SimpleCache ready, DataSource.Factory upstream, boolean reportReads) {
        CacheDataSource.Factory factory = new CacheDataSource.Factory()
                .setCache(ready)
                .setUpstreamDataSourceFactory(upstream)
                .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
        if (reportReads) {
            factory.setEventListener(new CacheDataSource.EventListener() {
                @Override public void onCachedBytesRead(long cacheSizeBytes, long cachedBytesRead) {
                    reused.addAndGet(cachedBytesRead);
                }
                @Override public void onCacheIgnored(int reason) {}
            });
        }
        return factory;
    }

    private final TransferListener bytesListener = new TransferListener() {
        @Override public void onTransferInitializing(DataSource source, DataSpec spec, boolean isNetwork) {}
        @Override public void onTransferStart(DataSource source, DataSpec spec, boolean isNetwork) {}
        @Override public void onTransferEnd(DataSource source, DataSpec spec, boolean isNetwork) {}
        @Override public void onBytesTransferred(DataSource source, DataSpec spec, boolean isNetwork, int bytes) {
            if (isNetwork) network.addAndGet(bytes);
        }
    };

    private final class RoutedSource implements DataSource {
        private final DataSource.Factory upstream;
        private final ArrayList<TransferListener> listeners = new ArrayList<>();
        private DataSource active;

        RoutedSource(DataSource.Factory upstream) { this.upstream = upstream; }
        @Override public void addTransferListener(TransferListener listener) { listeners.add(listener); }
        @Override public long open(DataSpec spec) throws IOException {
            SimpleCache ready = cache;
            long started = android.os.SystemClock.elapsedRealtime();
            boolean http = isHttp(spec.uri);
            boolean useCache = ready != null && settings.cacheBytes > 0 && validKey(spec.key) && http
                    && freeBytes() >= settings.reserve();
            boolean cached = useCache && ready.isCached(spec.key, spec.position, 1);
            active = useCache ? cachedFactory(ready, upstream, true).createDataSource() : upstream.createDataSource();
            active.addTransferListener(bytesListener);
            for (TransferListener listener : listeners) active.addTransferListener(listener);
            long length = active.open(spec);
            OpenListener listener = openListener;
            if (listener != null) {
                listener.opened(android.os.SystemClock.elapsedRealtime() - started,
                        !http ? "file" : cached ? "cache" : useCache ? "network, cached for reuse" : "network");
            }
            return length;
        }
        @Override public int read(byte[] buffer, int offset, int length) throws IOException { return active.read(buffer, offset, length); }
        @Override public Uri getUri() { return active == null ? null : active.getUri(); }
        @Override public java.util.Map<String, List<String>> getResponseHeaders() {
            return active == null ? java.util.Collections.emptyMap() : active.getResponseHeaders();
        }
        @Override public void close() throws IOException {
            if (active != null) {
                DataSource closing = active;
                active = null;
                closing.close();
            }
        }
    }

    static boolean remote(MediaItem item) {
        MediaItem.LocalConfiguration local = item == null ? null : item.localConfiguration;
        return local != null && isHttp(local.uri);
    }

    private static boolean isHttp(Uri uri) {
        return "https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme());
    }

    synchronized void prefetch(List<MediaItem> nearby, DataSource.Factory upstream) {
        SimpleCache ready = cache;
        Settings selected = settings;
        if (ready == null || workerBusy || selected.cacheBytes == 0 || nearby.isEmpty() || freeBytes() < selected.reserve()) return;
        workerBusy = true;
        int request = generation;
        worker.execute(() -> {
            try {
                long allowance = Math.min(selected.preloadBytes, selected.cacheBytes / 8);
                for (MediaItem item : nearby) {
                    if (allowance < 64 * 1024 || !current(request) || freeBytes() < selected.reserve()) break;
                    MediaItem.LocalConfiguration local = item.localConfiguration;
                    if (local == null || !validKey(local.customCacheKey) || !isHttp(local.uri)) continue;
                    long declared = PlanadayMediaService.identity(item).getLong("sourceBytes");
                    long known = ContentMetadata.getContentLength(ready.getContentMetadata(local.customCacheKey));
                    long size = known == C.LENGTH_UNSET ? declared : known;
                    int rate = PlanadayMediaService.identity(item).getInt("bitRateKbps", 1000);
                    long target = selected.fullTrack && size > 0 ? size
                            : 125L * Math.max(64, rate) * selected.preloadSeconds;
                    long bytes = Math.min(allowance, Math.min(target, size > 0 ? size : Long.MAX_VALUE));
                    if (bytes <= 0 || ready.isCached(local.customCacheKey, 0, bytes)) continue;
                    DataSpec spec = new DataSpec.Builder().setUri(local.uri).setKey(local.customCacheKey).setLength(bytes).build();
                    CacheDataSource source = cachedFactory(ready, upstream, false).createDataSource();
                    source.addTransferListener(bytesListener);
                    CacheWriter task = new CacheWriter(source, spec, null, null);
                    synchronized (this) {
                        if (!current(request)) break;
                        writer = task;
                        preloadCount = 1;
                    }
                    try {
                        task.cache();
                        if (ready.isCached(local.customCacheKey, 0, bytes)) completedPreloads.incrementAndGet();
                    } catch (IOException | RuntimeException failed) {
                        break;
                    } finally {
                        synchronized (this) { writer = null; preloadCount = 0; }
                    }
                    allowance -= bytes;
                }
            } finally {
                synchronized (this) { workerBusy = false; }
            }
        });
    }

    private synchronized boolean current(int request) { return generation == request; }

    synchronized void cancelPreload() {
        generation++;
        if (writer != null) writer.cancel();
    }

    void invalidate(String key) {
        if (!validKey(key)) return;
        cancelPreload();
        worker.execute(() -> { if (cache != null) cache.removeResource(key); });
    }

    void clear(Runnable done) {
        cancelPreload();
        worker.execute(() -> {
            SimpleCache ready = cache;
            if (ready != null) for (String key : ready.getKeys()) ready.removeResource(key);
            reused.set(0);
            network.set(0);
            done.run();
        });
    }

    private final class BudgetEvictor implements CacheEvictor {
        private final TreeSet<CacheSpan> oldest = new TreeSet<>(Comparator
                .comparingLong((CacheSpan span) -> span.lastTouchTimestamp).thenComparing(Comparator.naturalOrder()));
        private long size;

        @Override public boolean requiresCacheSpanTouches() { return true; }
        @Override public void onCacheInitialized() {}
        @Override public void onStartFile(Cache cache, String key, long position, long length) {
            trim(cache, length == C.LENGTH_UNSET ? 0 : length);
        }
        @Override public void onSpanAdded(Cache cache, CacheSpan span) {
            oldest.add(span);
            size += span.length;
            trim(cache, 0);
        }
        @Override public void onSpanRemoved(Cache cache, CacheSpan span) {
            if (oldest.remove(span)) size -= span.length;
        }
        @Override public void onSpanTouched(Cache cache, CacheSpan oldSpan, CacheSpan newSpan) {
            oldest.remove(oldSpan);
            oldest.add(newSpan);
        }
        void trimOutsideCallback(SimpleCache cache) {
            // SimpleCache invokes eviction callbacks under its monitor.
            synchronized (cache) { trim(cache, 0); }
        }
        private void trim(Cache cache, long incoming) {
            Settings current = settings;
            long allowed = Math.min(current.cacheBytes, size + Math.max(0, freeBytes() - current.reserve()));
            while (size + incoming > allowed && !oldest.isEmpty()) {
                cache.removeSpan(oldest.first());
            }
        }
    }
}
