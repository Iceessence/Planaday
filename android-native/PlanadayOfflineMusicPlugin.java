package com.dayplana.planner;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * Native Android file-storage offline music downloader for Planaday.
 * Stores verified audio files in app-private storage (separate from Planaday IndexedDB and backups),
 * supports HTTP Range resume, Wi-Fi-only gating, atomic .part verification, per-user profile isolation,
 * and returns file:// URIs playable by Media3 ExoPlayer in airplane mode.
 */
@CapacitorPlugin(name = "PlanadayOfflineMusic")
public class PlanadayOfflineMusicPlugin extends Plugin {
    private static final Pattern SHA256_PATTERN = Pattern.compile("^[0-9a-f]{64}$");
    private static final int MAX_ARTWORK_BYTES = 10 * 1024 * 1024; // 10 MiB

    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final Map<String, AtomicBoolean> cancelFlags = new ConcurrentHashMap<>();

    private File getArtworkRootDir() {
        File base = new File(getContext().getFilesDir(), "planaday_artwork");
        if (!base.exists()) {
            //noinspection ResultOfMethodCallIgnored
            base.mkdirs();
        }
        return base;
    }

    private File getArtworkTierDir(boolean pinned) {
        File dir = new File(getArtworkRootDir(), pinned ? "pinned" : "cache");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private static boolean isValidSha256(String hash) {
        return hash != null && SHA256_PATTERN.matcher(hash).matches();
    }

    private static String normalizeArtworkExt(String ext) {
        if (ext == null) return null;
        String lower = ext.trim().toLowerCase(Locale.US);
        if ("jpeg".equals(lower)) return "jpg";
        if ("jpg".equals(lower) || "png".equals(lower) || "webp".equals(lower)) return lower;
        return null;
    }

    private static String detectImageMagicMime(byte[] bytes) {
        if (bytes == null || bytes.length < 12) return null;
        if ((bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        if ((bytes[0] & 0xFF) == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
                && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A) {
            return "image/png";
        }
        if (bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') {
            return "image/webp";
        }
        return null;
    }

    private static boolean hasValidImageHeader(File f) {
        if (f == null || !f.isFile() || f.length() < 12 || f.length() > MAX_ARTWORK_BYTES) return false;
        byte[] header = new byte[12];
        try (FileInputStream in = new FileInputStream(f)) {
            int r = in.read(header);
            return r == 12 && detectImageMagicMime(header) != null;
        } catch (Exception e) {
            return false;
        }
    }

    private static String computeSha256Bytes(byte[] bytes) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(bytes);
            StringBuilder sb = new StringBuilder(64);
            for (byte b : dig) sb.append(String.format(Locale.US, "%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private File findArtworkFile(String hash, Boolean pinnedHint) {
        String[] exts = new String[]{"jpg", "png", "webp"};
        boolean[] tiers = pinnedHint == null
                ? new boolean[]{true, false}
                : (pinnedHint ? new boolean[]{true, false} : new boolean[]{false, true});
        for (boolean p : tiers) {
            File dir = getArtworkTierDir(p);
            for (String ext : exts) {
                File candidate = new File(dir, hash + "." + ext);
                if (candidate.isFile() && candidate.length() > 0) {
                    return candidate;
                }
            }
        }
        return null;
    }

    @Override
    protected void handleOnDestroy() {
        for (AtomicBoolean flag : cancelFlags.values()) flag.set(true);
        cancelFlags.clear();
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    private File getProfileDir(String profileScope) {
        Context ctx = getContext();
        File base = ctx.getExternalFilesDir("planaday_music");
        if (base == null) base = new File(ctx.getFilesDir(), "planaday_music");
        String safeScope = (profileScope == null || profileScope.trim().isEmpty())
                ? "default"
                : profileScope.trim().replaceAll("[^a-zA-Z0-9_-]", "_");
        File dir = new File(base, safeScope);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private boolean isWifiOrUnmetered() {
        Context ctx = getContext();
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return false;
            return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                    || caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
        }
        return true;
    }

    @PluginMethod
    public void downloadTrack(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String urlStr = call.getString("url", "");
        String ext = call.getString("ext", "mp3");
        String profileScope = call.getString("profileScope", "default");
        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", false));
        long maxBytes = call.getData().optLong("maxStorageBytes", 0L);

        if (trackId == null || trackId.trim().isEmpty() || urlStr == null || urlStr.trim().isEmpty()) {
            call.reject("Missing trackId or download URL.");
            return;
        }
        if (wifiOnly && !isWifiOrUnmetered()) {
            call.reject("WIFI_REQUIRED: Wi-Fi-only downloads are enabled.");
            return;
        }

        String safeId = trackId.trim().replaceAll("[^a-zA-Z0-9_.-]", "_");
        String safeExt = (ext != null && ext.matches("[a-zA-Z0-9]{1,6}")) ? ext.toLowerCase() : "mp3";
        File dir = getProfileDir(profileScope);
        File finalFile = new File(dir, safeId + "." + safeExt);
        File partFile = new File(dir, safeId + "." + safeExt + ".part");

        if (finalFile.exists() && finalFile.length() > 0) {
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("alreadyExists", true);
            out.put("fileUri", Uri.fromFile(finalFile).toString());
            out.put("sizeBytes", finalFile.length());
            call.resolve(out);
            return;
        }

        if (maxBytes > 0 && computeDirSize(dir) >= maxBytes) {
            call.reject("STORAGE_LIMIT: Offline music storage limit reached.");
            return;
        }

        AtomicBoolean cancelled = new AtomicBoolean(false);
        cancelFlags.put(trackId, cancelled);

        executor.submit(() -> {
            HttpURLConnection conn = null;
            try {
                long existingLen = partFile.exists() ? partFile.length() : 0L;
                URL u = new URL(urlStr);
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                if (existingLen > 0) {
                    conn.setRequestProperty("Range", "bytes=" + existingLen + "-");
                }
                int code = conn.getResponseCode();
                boolean append = (code == HttpURLConnection.HTTP_PARTIAL && existingLen > 0);
                if (code != HttpURLConnection.HTTP_OK && code != HttpURLConnection.HTTP_PARTIAL) {
                    throw new Exception("HTTP " + code);
                }

                long contentLen = conn.getContentLengthLong();
                long totalExpected = contentLen > 0 ? (append ? existingLen + contentLen : contentLen) : -1L;
                long downloaded = append ? existingLen : 0L;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(partFile, append)) {
                    byte[] buf = new byte[16384];
                    int read;
                    long lastEmit = 0L;
                    while ((read = in.read(buf)) != -1) {
                        if (cancelled.get()) {
                            throw new InterruptedException("CANCELLED");
                        }
                        fos.write(buf, 0, read);
                        downloaded += read;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 250) {
                            lastEmit = now;
                            JSObject prog = new JSObject();
                            prog.put("trackId", trackId);
                            prog.put("downloadedBytes", downloaded);
                            prog.put("totalBytes", totalExpected);
                            prog.put("percent", totalExpected > 0 ? Math.min(100, (int) ((downloaded * 100L) / totalExpected)) : -1);
                            notifyListeners("downloadProgress", prog, false);
                        }
                    }
                    fos.flush();
                }

                if (downloaded <= 0 || (totalExpected > 0 && downloaded < totalExpected)) {
                    throw new Exception("Incomplete download verification failed (" + downloaded + "/" + totalExpected + " bytes).");
                }

                String sha256 = computeSha256(partFile);
                if (finalFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    finalFile.delete();
                }
                if (!partFile.renameTo(finalFile)) {
                    throw new Exception("Failed to commit verified offline track file.");
                }

                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("fileUri", Uri.fromFile(finalFile).toString());
                out.put("sizeBytes", finalFile.length());
                out.put("sha256", sha256);
                call.resolve(out);
            } catch (InterruptedException ie) {
                call.reject("CANCELLED");
            } catch (Exception e) {
                call.reject("Download failed: " + e.getMessage());
            } finally {
                cancelFlags.remove(trackId);
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        String trackId = call.getString("trackId", "");
        boolean deletePartial = Boolean.TRUE.equals(call.getBoolean("deletePartial", false));
        String profileScope = call.getString("profileScope", "default");
        AtomicBoolean flag = cancelFlags.get(trackId);
        if (flag != null) flag.set(true);
        if (deletePartial && trackId != null && !trackId.isEmpty()) {
            File dir = getProfileDir(profileScope);
            String safeId = trackId.trim().replaceAll("[^a-zA-Z0-9_.-]", "_");
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.getName().startsWith(safeId + ".") && f.getName().endsWith(".part")) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void removeDownload(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String profileScope = call.getString("profileScope", "default");
        boolean removed = false;
        if (trackId != null && !trackId.isEmpty()) {
            File dir = getProfileDir(profileScope);
            String safeId = trackId.trim().replaceAll("[^a-zA-Z0-9_.-]", "_");
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.getName().startsWith(safeId + ".")) {
                        if (f.delete()) removed = true;
                    }
                }
            }
        }
        call.resolve(new JSObject().put("ok", true).put("removed", removed));
    }

    @PluginMethod
    public void clearProfileDownloads(PluginCall call) {
        String profileScope = call.getString("profileScope", "default");
        File dir = getProfileDir(profileScope);
        int count = 0;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.delete()) count++;
            }
        }
        call.resolve(new JSObject().put("ok", true).put("removedCount", count));
    }

    @PluginMethod
    public void listDownloads(PluginCall call) {
        String profileScope = call.getString("profileScope", "default");
        File dir = getProfileDir(profileScope);
        JSArray arr = new JSArray();
        long total = 0L;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (!f.isFile() || f.getName().endsWith(".part")) continue;
                total += f.length();
                JSObject item = new JSObject();
                item.put("fileName", f.getName());
                item.put("fileUri", Uri.fromFile(f).toString());
                item.put("sizeBytes", f.length());
                arr.put(item);
            }
        }
        call.resolve(new JSObject().put("files", arr).put("totalBytes", total));
    }

    @PluginMethod
    public void saveArtwork(PluginCall call) {
        String rawHash = call.getString("hash", "");
        String hash = rawHash != null ? rawHash.trim().toLowerCase(Locale.US) : "";
        String base64 = call.getString("base64", "");
        String ext = normalizeArtworkExt(call.getString("ext", ""));
        boolean pinned = Boolean.TRUE.equals(call.getBoolean("pinned", false));

        if (!isValidSha256(hash) || ext == null || base64 == null || base64.isEmpty()) {
            call.resolve(new JSObject().put("ok", false).put("error", "Invalid artwork hash, extension, or payload."));
            return;
        }

        executor.submit(() -> {
            File tmpFile = null;
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes == null || bytes.length < 12 || bytes.length > MAX_ARTWORK_BYTES) {
                    call.resolve(new JSObject().put("ok", false).put("error", "Artwork payload is empty or exceeds size limit."));
                    return;
                }
                if (detectImageMagicMime(bytes) == null) {
                    call.resolve(new JSObject().put("ok", false).put("error", "Unsupported or corrupted artwork image format."));
                    return;
                }
                String computed = computeSha256Bytes(bytes);
                if (!hash.equals(computed)) {
                    call.resolve(new JSObject().put("ok", false).put("error", "Artwork SHA-256 verification failed."));
                    return;
                }

                File dir = getArtworkTierDir(pinned);
                File finalFile = new File(dir, hash + "." + ext);
                if (finalFile.isFile() && finalFile.length() == bytes.length && hasValidImageHeader(finalFile)) {
                    JSObject out = new JSObject();
                    out.put("ok", true);
                    out.put("fileUri", Uri.fromFile(finalFile).toString());
                    out.put("sizeBytes", finalFile.length());
                    out.put("sha256", hash);
                    call.resolve(out);
                    return;
                }

                tmpFile = new File(dir, hash + "." + ext + ".tmp." + System.nanoTime());
                try (FileOutputStream fos = new FileOutputStream(tmpFile)) {
                    fos.write(bytes);
                    fos.flush();
                    try {
                        fos.getFD().sync();
                    } catch (Exception ignored) {}
                }

                if (finalFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    finalFile.delete();
                }
                if (!tmpFile.renameTo(finalFile)) {
                    throw new Exception("Atomic artwork commit failed.");
                }
                tmpFile = null;

                // When promoting to pinned, remove redundant copy in unpinned cache
                if (pinned) {
                    File cacheDup = new File(getArtworkTierDir(false), hash + "." + ext);
                    if (cacheDup.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        cacheDup.delete();
                    }
                }

                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("fileUri", Uri.fromFile(finalFile).toString());
                out.put("sizeBytes", finalFile.length());
                out.put("sha256", hash);
                call.resolve(out);
            } catch (Exception e) {
                if (tmpFile != null && tmpFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpFile.delete();
                }
                call.resolve(new JSObject().put("ok", false).put("error", "Artwork save failed: " + e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void verifyArtwork(PluginCall call) {
        String rawHash = call.getString("hash", "");
        String hash = rawHash != null ? rawHash.trim().toLowerCase(Locale.US) : "";
        String fileUri = call.getString("fileUri", "");
        Boolean pinned = call.getData().has("pinned") ? call.getBoolean("pinned") : null;
        boolean checkSha256 = Boolean.TRUE.equals(call.getBoolean("checkSha256", false));

        if (!isValidSha256(hash)) {
            call.resolve(new JSObject().put("ok", true).put("exists", false));
            return;
        }

        executor.submit(() -> {
            try {
                File target = null;
                File artworkRoot = getArtworkRootDir().getCanonicalFile();
                if (fileUri != null && fileUri.startsWith("file://")) {
                    String p = Uri.parse(fileUri).getPath();
                    if (p != null) {
                        File candidate = new File(p).getCanonicalFile();
                        if (candidate.getPath().startsWith(artworkRoot.getPath() + File.separator)
                                && candidate.isFile() && candidate.getName().startsWith(hash + ".")) {
                            target = candidate;
                        }
                    }
                }
                if (target == null) {
                    target = findArtworkFile(hash, pinned);
                }
                if (target == null || !hasValidImageHeader(target)) {
                    call.resolve(new JSObject().put("ok", true).put("exists", false));
                    return;
                }
                String sha = hash;
                if (checkSha256) {
                    sha = computeSha256(target);
                    if (!hash.equals(sha)) {
                        call.resolve(new JSObject().put("ok", true).put("exists", false));
                        return;
                    }
                }
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("exists", true);
                out.put("fileUri", Uri.fromFile(target).toString());
                out.put("sizeBytes", target.length());
                out.put("sha256", sha);
                call.resolve(out);
            } catch (Exception e) {
                call.resolve(new JSObject().put("ok", false).put("exists", false));
            }
        });
    }

    @PluginMethod
    public void deleteArtwork(PluginCall call) {
        String rawHash = call.getString("hash", "");
        String hash = rawHash != null ? rawHash.trim().toLowerCase(Locale.US) : "";
        Boolean pinned = call.getData().has("pinned") ? call.getBoolean("pinned") : null;
        if (!isValidSha256(hash)) {
            call.resolve(new JSObject().put("ok", true).put("removed", false));
            return;
        }
        boolean removed = false;
        boolean[] tiers = pinned == null ? new boolean[]{true, false} : new boolean[]{pinned};
        String[] exts = new String[]{"jpg", "png", "webp"};
        for (boolean p : tiers) {
            File dir = getArtworkTierDir(p);
            for (String ext : exts) {
                File f = new File(dir, hash + "." + ext);
                if (f.exists() && f.delete()) removed = true;
            }
        }
        call.resolve(new JSObject().put("ok", true).put("removed", removed));
    }

    @PluginMethod
    public void listArtwork(PluginCall call) {
        JSArray arr = new JSArray();
        long pinnedBytes = 0L;
        long cacheBytes = 0L;
        for (boolean p : new boolean[]{true, false}) {
            File dir = getArtworkTierDir(p);
            File[] files = dir.listFiles();
            if (files == null) continue;
            for (File f : files) {
                if (!f.isFile()) continue;
                String name = f.getName();
                int dot = name.indexOf('.');
                if (dot != 64) continue;
                String hash = name.substring(0, 64);
                if (!isValidSha256(hash)) continue;
                String ext = name.substring(65).toLowerCase(Locale.US);
                if (!("jpg".equals(ext) || "png".equals(ext) || "webp".equals(ext))) continue;
                long len = f.length();
                if (p) pinnedBytes += len; else cacheBytes += len;
                JSObject item = new JSObject();
                item.put("hash", hash);
                item.put("pinned", p);
                item.put("fileUri", Uri.fromFile(f).toString());
                item.put("sizeBytes", len);
                arr.put(item);
            }
        }
        call.resolve(new JSObject().put("files", arr).put("pinnedBytes", pinnedBytes).put("cacheBytes", cacheBytes));
    }

    /**
     * Read-only extraction of embedded cover artwork from a downloaded Planaday audio file.
     * Enforces strict directory containment inside planaday_music and NEVER modifies audio bytes.
     */
    @PluginMethod
    public void extractEmbeddedArtwork(PluginCall call) {
        String fileUri = call.getString("fileUri", "");
        if (fileUri == null || !fileUri.startsWith("file://")) {
            call.resolve(new JSObject().put("ok", true).put("found", false));
            return;
        }
        executor.submit(() -> {
            MediaMetadataRetriever retriever = null;
            try {
                String path = Uri.parse(fileUri).getPath();
                if (path == null || path.isEmpty()) {
                    call.resolve(new JSObject().put("ok", true).put("found", false));
                    return;
                }
                File target = new File(path).getCanonicalFile();
                Context ctx = getContext();
                File extRoot = ctx.getExternalFilesDir("planaday_music");
                File intRoot = new File(ctx.getFilesDir(), "planaday_music");
                boolean allowed = false;
                if (extRoot != null) {
                    String pExt = extRoot.getCanonicalPath() + File.separator;
                    if (target.getPath().startsWith(pExt)) allowed = true;
                }
                if (!allowed) {
                    String pInt = intRoot.getCanonicalPath() + File.separator;
                    if (target.getPath().startsWith(pInt)) allowed = true;
                }
                if (!allowed || !target.isFile() || target.length() <= 0) {
                    call.resolve(new JSObject().put("ok", true).put("found", false));
                    return;
                }

                retriever = new MediaMetadataRetriever();
                retriever.setDataSource(target.getAbsolutePath());
                byte[] picture = retriever.getEmbeddedPicture();
                if (picture == null || picture.length < 12 || picture.length > MAX_ARTWORK_BYTES) {
                    call.resolve(new JSObject().put("ok", true).put("found", false));
                    return;
                }
                String mime = detectImageMagicMime(picture);
                if (mime == null) {
                    call.resolve(new JSObject().put("ok", true).put("found", false));
                    return;
                }
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("found", true);
                out.put("mimeType", mime);
                out.put("base64", Base64.encodeToString(picture, Base64.NO_WRAP));
                call.resolve(out);
            } catch (Exception e) {
                call.resolve(new JSObject().put("ok", true).put("found", false));
            } finally {
                if (retriever != null) {
                    try {
                        retriever.release();
                    } catch (Exception ignored) {}
                }
            }
        });
    }

    private long computeDirSize(File dir) {
        long sum = 0L;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile()) sum += f.length();
            }
        }
        return sum;
    }

    private String computeSha256(File f) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new java.io.FileInputStream(f)) {
                byte[] buf = new byte[16384];
                int r;
                while ((r = in.read(buf)) != -1) md.update(buf, 0, r);
            }
            byte[] dig = md.digest();
            StringBuilder sb = new StringBuilder();
            for (byte b : dig) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }
}
