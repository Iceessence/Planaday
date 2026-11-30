package com.dayplana.planner;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Android file-storage offline music downloader for Planaday.
 * Stores verified audio files in app-private storage (separate from Planaday IndexedDB and backups),
 * supports HTTP Range resume, Wi-Fi-only gating, atomic .part verification, per-user profile isolation,
 * and returns file:// URIs playable by Media3 ExoPlayer in airplane mode.
 */
@CapacitorPlugin(name = "PlanadayOfflineMusic")
public class PlanadayOfflineMusicPlugin extends Plugin {
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final Map<String, AtomicBoolean> cancelFlags = new ConcurrentHashMap<>();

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
