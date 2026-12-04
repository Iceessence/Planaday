package com.dayplana.planner;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.StatFs;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Planaday in-app updater for the directly distributed APK (Prompt 1.10C).
 *
 * The WebView verifies the signed release channel first. This plugin then independently refuses anything that is not
 * an upgrade of this exact app: it downloads only from Planaday's GitHub release downloads (HTTPS, redirects limited to
 * GitHub release storage, no credentials), checks the size and SHA-256 from the signed metadata, and checks the
 * archive's package name, version code, minimum SDK and signing certificate against the installed app before handing
 * it to PackageInstaller. Android always shows its own confirmation; nothing is installed silently.
 *
 * The APK stays in no-backup app-private storage, so other apps cannot read or replace it.
 */
@CapacitorPlugin(name = "PlanadayUpdate")
public class PlanadayUpdatePlugin extends Plugin {
    static final String ACTION_INSTALL_STATUS = "com.dayplana.planner.UPDATE_INSTALL_STATUS";
    private static final String PREFS = "planaday_update_state_v1";
    private static final String RELEASE_PREFIX = "https://github.com/Iceessence/Planaday/releases/download/";
    private static final String RELEASE_PAGE_PREFIX = "https://github.com/Iceessence/Planaday/";
    private static final Set<String> RELEASE_HOSTS = new HashSet<>(Arrays.asList(
            "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"));
    private static final Set<String> TEST_HOSTS = new HashSet<>(Arrays.asList("127.0.0.1", "localhost", "10.0.2.2"));
    private static final long MAX_APK_BYTES = 600L * 1024 * 1024;
    private static final long STORAGE_RESERVE = 200L * 1024 * 1024;
    private static final int MAX_REDIRECTS = 5;

    private static volatile PlanadayUpdatePlugin activeInstance = null;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) activeInstance = null;
        cancelRequested.set(true);
        super.handleOnDestroy();
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Identity

    private static String sha256Hex(byte[] bytes) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        return hex(digest.digest(bytes));
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) out.append(String.format(Locale.ROOT, "%02x", b));
        return out.toString();
    }

    private static String isoNow() {
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT);
        format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return format.format(new java.util.Date());
    }

    private static long versionCodeOf(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    /**
     * A whole, non-negative JSON number from the call, or -1. Capacitor's getLong() returns its default for every number
     * that JSON parsing stored as an Integer (any size or version code below 2^31), so it cannot be used here.
     */
    static long wholeNumber(PluginCall call, String name) {
        Object value = call.getData().opt(name);
        if (value instanceof Integer || value instanceof Long) {
            long n = ((Number) value).longValue();
            return n >= 0 ? n : -1L;
        }
        if (value instanceof Double) {
            double d = (Double) value;
            if (d >= 0 && d <= 9007199254740991d && d == Math.rint(d)) return (long) d;
        }
        return -1L;
    }

    @SuppressWarnings("deprecation")
    private static int signatureFlags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    /** Current signing certificates (SHA-256 of the DER certificate, lowercase hex). */
    @SuppressWarnings("deprecation")
    private static List<String> currentSigners(PackageInfo info) throws Exception {
        List<String> out = new ArrayList<>();
        Signature[] signatures;
        if (Build.VERSION.SDK_INT >= 28) {
            SigningInfo signing = info.signingInfo;
            if (signing == null) return out;
            signatures = signing.hasMultipleSigners() ? signing.getApkContentsSigners() : signing.getSigningCertificateHistory();
            if (!signing.hasMultipleSigners() && signatures != null && signatures.length > 0) {
                // The last entry of the history is the current signer; earlier entries are the authorized lineage.
                signatures = new Signature[] { signatures[signatures.length - 1] };
            }
        } else {
            signatures = info.signatures;
        }
        if (signatures == null) return out;
        for (Signature s : signatures) out.add(sha256Hex(s.toByteArray()));
        return out;
    }

    /** Every certificate in the archive's authorized signing lineage (Android 9+ key rotation). */
    @SuppressWarnings("deprecation")
    private static Set<String> signerLineage(PackageInfo info) throws Exception {
        Set<String> out = new HashSet<>(currentSigners(info));
        if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null && !info.signingInfo.hasMultipleSigners()) {
            Signature[] history = info.signingInfo.getSigningCertificateHistory();
            if (history != null) for (Signature s : history) out.add(sha256Hex(s.toByteArray()));
        }
        return out;
    }

    private PackageInfo installedInfo() throws Exception {
        Context ctx = getContext();
        return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), signatureFlags() | PackageManager.GET_PERMISSIONS);
    }

    private String distribution() {
        try {
            Context ctx = getContext();
            ApplicationInfo app = ctx.getPackageManager().getApplicationInfo(ctx.getPackageName(), PackageManager.GET_META_DATA);
            Bundle meta = app.metaData;
            String value = meta == null ? null : meta.getString("com.dayplana.planner.DISTRIBUTION");
            return "play".equals(value) ? "play" : "direct";
        } catch (Exception e) {
            return "direct";
        }
    }

    private boolean installerDeclared(PackageInfo info) {
        if (info.requestedPermissions == null) return false;
        for (String p : info.requestedPermissions) if ("android.permission.REQUEST_INSTALL_PACKAGES".equals(p)) return true;
        return false;
    }

    private boolean selfUpdateAllowed(PackageInfo info) {
        return "direct".equals(distribution()) && installerDeclared(info);
    }

    private boolean debuggable() {
        return (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    private boolean canRequestInstalls() {
        if (Build.VERSION.SDK_INT < 26) return true;
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void getInstalledInfo(PluginCall call) {
        try {
            PackageInfo info = installedInfo();
            JSObject ret = new JSObject();
            ret.put("packageName", info.packageName);
            ret.put("versionName", info.versionName);
            ret.put("versionCode", versionCodeOf(info));
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            ret.put("abis", new JSArray(Arrays.asList(Build.SUPPORTED_ABIS)));
            ret.put("signerSha256", new JSArray(currentSigners(info)));
            ret.put("distribution", distribution());
            ret.put("installerSupported", selfUpdateAllowed(info));
            ret.put("canRequestPackageInstalls", canRequestInstalls());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read the installed app.", "unknown");
        }
    }

    @PluginMethod
    public void getEnvironment(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        try {
            ret.put("freeBytes", new StatFs(ctx.getNoBackupFilesDir().getPath()).getAvailableBytes());
        } catch (Exception e) {
            ret.put("freeBytes", -1);
        }
        String network = "unknown";
        boolean metered = false;
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            Network active = cm == null ? null : cm.getActiveNetwork();
            NetworkCapabilities caps = active == null ? null : cm.getNetworkCapabilities(active);
            if (caps == null) network = "none";
            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) network = "wifi";
            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) network = "ethernet";
            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) network = "cellular";
            metered = cm != null && cm.isActiveNetworkMetered();
        } catch (Exception ignored) { }
        ret.put("network", network);
        ret.put("metered", metered);
        try {
            BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
            ret.put("batteryPercent", bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
            ret.put("charging", bm != null && bm.isCharging());
        } catch (Exception e) {
            ret.put("batteryPercent", -1);
            ret.put("charging", false);
        }
        call.resolve(ret);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Files

    private File updateDir() {
        File dir = new File(getContext().getNoBackupFilesDir(), "planaday_updates");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }
    private File partFile() { return new File(updateDir(), "download.part"); }
    private File partMeta() { return new File(updateDir(), "download.json"); }
    private File apkFile() { return new File(updateDir(), "update.apk"); }
    private File stagedMeta() { return new File(updateDir(), "staged.json"); }

    private static String readText(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[(int) Math.min(file.length(), 65536)];
            int n = 0;
            while (n < buf.length) {
                int r = in.read(buf, n, buf.length - n);
                if (r < 0) break;
                n += r;
            }
            return new String(buf, 0, n, StandardCharsets.UTF_8);
        }
    }

    private static void writeText(File file, String text) throws IOException {
        File tmp = new File(file.getParentFile(), file.getName() + ".tmp");
        try (OutputStream out = new FileOutputStream(tmp)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            ((FileOutputStream) out).getFD().sync();
        }
        if (!tmp.renameTo(file)) throw new IOException("rename failed");
    }

    private void deleteAll() {
        partFile().delete();
        partMeta().delete();
        apkFile().delete();
        stagedMeta().delete();
    }

    private static String fileSha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[64 * 1024];
        try (InputStream in = new FileInputStream(file)) {
            int r;
            while ((r = in.read(buf)) > 0) digest.update(buf, 0, r);
        }
        return hex(digest.digest());
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Verification of a downloaded archive against the installed app

    private static class Refusal extends Exception {
        final String code;
        Refusal(String code, String message) { super(message); this.code = code; }
    }

    private PackageInfo verifyArchive(File apk, long expectedCode, String expectedCert) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getPath(), signatureFlags());
        if (archive == null) throw new Refusal("checksum", "The downloaded file is not a valid Android package.");
        PackageInfo installed = installedInfo();
        if (!installed.packageName.equals(archive.packageName)) {
            throw new Refusal("unsupported_package", "The package is " + archive.packageName + ", not Planaday.");
        }
        long code = versionCodeOf(archive);
        if (code != expectedCode) throw new Refusal("version_mismatch", "The package build number does not match the signed release information.");
        if (code <= versionCodeOf(installed)) throw new Refusal("downgrade", "The package is not newer than the installed build.");
        if (Build.VERSION.SDK_INT >= 24 && archive.applicationInfo != null && archive.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT) {
            throw new Refusal("incompatible_sdk", "This Android version is too old for the update.");
        }
        List<String> installedSigners = currentSigners(installed);
        List<String> archiveSigners = currentSigners(archive);
        Set<String> lineage = signerLineage(archive);
        if (archiveSigners.isEmpty() || !archiveSigners.contains(expectedCert)) {
            throw new Refusal("certificate_mismatch", "The package is not signed with the published Planaday certificate.");
        }
        boolean sameSigner = new HashSet<>(archiveSigners).equals(new HashSet<>(installedSigners));
        if (!sameSigner && !lineage.containsAll(installedSigners)) {
            throw new Refusal("certificate_mismatch", "The package is signed with a different certificate than this app.");
        }
        return archive;
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Download

    private boolean allowedUrl(URL url, boolean firstHop) {
        String protocol = url.getProtocol();
        String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.ROOT);
        if (url.getUserInfo() != null) return false;
        if ("https".equals(protocol) && RELEASE_HOSTS.contains(host)) {
            return !firstHop || url.toString().startsWith(RELEASE_PREFIX);
        }
        // Loopback test channels exist only for debuggable test builds; release builds never accept them.
        return debuggable() && ("http".equals(protocol) || "https".equals(protocol)) && TEST_HOSTS.contains(host);
    }

    private void emitProgress(long received, long total) {
        JSObject ev = new JSObject();
        ev.put("receivedBytes", received);
        ev.put("totalBytes", total);
        notifyListeners("downloadProgress", ev);
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url", "");
        final String sha256 = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        final long size = wholeNumber(call, "size");
        final long versionCode = wholeNumber(call, "versionCode");
        final String packageId = call.getString("packageId", "");
        final String cert = call.getString("certificateSha256", "").toLowerCase(Locale.ROOT);
        final String version = call.getString("version", "");
        final String tag = call.getString("tag", "");
        try {
            PackageInfo installed = installedInfo();
            if (!selfUpdateAllowed(installed)) { call.reject("This edition cannot install updates itself.", "unsupported"); return; }
            if (!sha256.matches("[0-9a-f]{64}") || !cert.matches("[0-9a-f]{64}") || size <= 0 || size > MAX_APK_BYTES
                    || !version.matches("\\d+\\.\\d+\\.\\d+") || !tag.matches("v\\d+\\.\\d+\\.\\d+(?:-rc\\.\\d+)?")) {
                call.reject("The release information is invalid.", "invalid_metadata");
                return;
            }
            if (!installed.packageName.equals(packageId)) { call.reject("The release is for a different app.", "unsupported_package"); return; }
            if (versionCode <= versionCodeOf(installed)) { call.reject("The release is not newer than this build.", "downgrade"); return; }
            if (!currentSigners(installed).contains(cert)) { call.reject("The release names a different signing certificate.", "certificate_mismatch"); return; }
            if (!allowedUrl(new URL(url), true)) { call.reject("The download address is not a Planaday release download.", "invalid_metadata"); return; }
        } catch (Exception e) {
            call.reject("The release information is invalid.", "invalid_metadata");
            return;
        }
        if (!downloading.compareAndSet(false, true)) { call.reject("A download is already running.", "busy"); return; }
        cancelRequested.set(false);
        worker.execute(() -> {
            try {
                long free = new StatFs(getContext().getNoBackupFilesDir().getPath()).getAvailableBytes();
                if (free < size * 2 + STORAGE_RESERVE) throw new Refusal("insufficient_storage", "Not enough free storage for the update.");
                apkFile().delete();
                stagedMeta().delete();
                File part = partFile();
                String identity = url + "|" + sha256 + "|" + size;
                long offset = 0;
                try {
                    if (part.exists() && partMeta().exists() && identity.equals(readText(partMeta())) && part.length() < size) offset = part.length();
                } catch (IOException ignored) { offset = 0; }
                if (offset == 0) { part.delete(); writeText(partMeta(), identity); }
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                if (offset > 0) {
                    byte[] buf = new byte[64 * 1024];
                    try (InputStream in = new FileInputStream(part)) {
                        int r;
                        while ((r = in.read(buf)) > 0) digest.update(buf, 0, r);
                    }
                }
                HttpURLConnection conn = open(url, offset);
                int status = conn.getResponseCode();
                if (offset > 0 && status == 200) {
                    // The server ignored the range; start again from the beginning.
                    offset = 0;
                    digest.reset();
                } else if (offset > 0 && status != 206) {
                    conn.disconnect();
                    throw new Refusal("network", "The download could not be resumed.");
                }
                if (status != 200 && status != 206) {
                    conn.disconnect();
                    throw new Refusal(status == 429 || status == 403 ? "rate_limited" : "network", "GitHub answered with status " + status + ".");
                }
                long received = offset;
                long lastEmit = 0;
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part, offset > 0)) {
                    byte[] buf = new byte[64 * 1024];
                    int r;
                    while ((r = in.read(buf)) > 0) {
                        if (cancelRequested.get()) throw new Refusal("cancelled", "The download was cancelled.");
                        received += r;
                        if (received > size) throw new Refusal("size_mismatch", "The download is larger than the signed size.");
                        out.write(buf, 0, r);
                        digest.update(buf, 0, r);
                        long now = System.currentTimeMillis();
                        if (now - lastEmit > 250) { lastEmit = now; emitProgress(received, size); }
                    }
                    out.getFD().sync();
                } finally {
                    conn.disconnect();
                }
                emitProgress(received, size);
                if (received != size) throw new Refusal("size_mismatch", "The download is incomplete. Retry to resume it.");
                String actual = hex(digest.digest());
                if (!actual.equals(sha256)) {
                    part.delete();
                    partMeta().delete();
                    throw new Refusal("checksum", "The download does not match the signed SHA-256 checksum and was deleted.");
                }
                File apk = apkFile();
                if (!part.renameTo(apk)) throw new Refusal("unknown", "The verified download could not be stored.");
                partMeta().delete();
                try {
                    verifyArchive(apk, versionCode, cert);
                } catch (Exception e) {
                    apk.delete();
                    throw e;
                }
                JSONObject staged = new JSONObject();
                staged.put("version", version);
                staged.put("versionCode", versionCode);
                staged.put("tag", tag);
                staged.put("sha256", sha256);
                staged.put("size", size);
                staged.put("certificateSha256", cert);
                staged.put("verifiedAt", isoNow());
                writeText(stagedMeta(), staged.toString());
                JSObject ret = new JSObject();
                ret.put("version", version);
                ret.put("versionCode", versionCode);
                ret.put("tag", tag);
                ret.put("sha256", sha256);
                ret.put("size", size);
                ret.put("verifiedAt", staged.getString("verifiedAt"));
                call.resolve(ret);
            } catch (Refusal r) {
                if ("cancelled".equals(r.code)) { partFile().delete(); partMeta().delete(); }
                call.reject(r.getMessage(), r.code);
            } catch (java.net.SocketTimeoutException e) {
                call.reject("The download timed out. Retry to resume it.", "timeout");
            } catch (javax.net.ssl.SSLException e) {
                call.reject("The secure connection to GitHub failed.", "network");
            } catch (IOException e) {
                call.reject("The download was interrupted. Retry to resume it.", "network");
            } catch (Exception e) {
                call.reject("The download failed.", "unknown");
            } finally {
                downloading.set(false);
            }
        });
    }

    /** Opens the URL, following at most five redirects, each to an allowed host. No credentials or cookies are sent. */
    private HttpURLConnection open(String start, long offset) throws Exception {
        URL url = new URL(start);
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!allowedUrl(url, hop == 0)) throw new Refusal("invalid_metadata", "A download redirect left GitHub release storage.");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "Planaday-Updater");
            conn.setRequestProperty("Accept", "application/octet-stream");
            if (offset > 0) conn.setRequestProperty("Range", "bytes=" + offset + "-");
            int status = conn.getResponseCode();
            if (status >= 300 && status < 400 && status != 304) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null) throw new Refusal("network", "GitHub sent an empty redirect.");
                url = new URL(url, location);
                continue;
            }
            return conn;
        }
        throw new Refusal("network", "Too many redirects.");
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        call.resolve();
    }

    private JSObject readStaged() {
        try {
            File meta = stagedMeta();
            File apk = apkFile();
            if (!meta.exists() || !apk.exists()) return null;
            JSONObject json = new JSONObject(readText(meta));
            if (apk.length() != json.getLong("size") || json.getLong("versionCode") <= versionCodeOf(installedInfo())) {
                deleteAll();
                return null;
            }
            JSObject staged = new JSObject();
            staged.put("version", json.getString("version"));
            staged.put("versionCode", json.getLong("versionCode"));
            staged.put("tag", json.getString("tag"));
            staged.put("sha256", json.getString("sha256"));
            staged.put("size", json.getLong("size"));
            staged.put("verifiedAt", json.getString("verifiedAt"));
            return staged;
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void getStagedUpdate(PluginCall call) {
        JSObject ret = new JSObject();
        JSObject staged = readStaged();
        ret.put("staged", staged == null ? JSONObject.NULL : staged);
        call.resolve(ret);
    }

    @PluginMethod
    public void discardStagedUpdate(PluginCall call) {
        if (downloading.get()) cancelRequested.set(true);
        deleteAll();
        call.resolve();
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Installation

    @PluginMethod
    public void install(PluginCall call) {
        worker.execute(() -> {
            try {
                PackageInfo installed = installedInfo();
                if (!selfUpdateAllowed(installed)) throw new Refusal("unsupported", "This edition cannot install updates itself.");
                File meta = stagedMeta();
                File apk = apkFile();
                if (!meta.exists() || !apk.exists()) throw new Refusal("unsupported", "Download and verify the update first.");
                JSONObject json = new JSONObject(readText(meta));
                // Re-check integrity and identity right before installing.
                if (!fileSha256(apk).equals(json.getString("sha256"))) {
                    deleteAll();
                    throw new Refusal("checksum", "The stored update changed and was deleted. Download it again.");
                }
                verifyArchive(apk, json.getLong("versionCode"), json.getString("certificateSha256"));
                if (!canRequestInstalls()) {
                    JSObject ret = new JSObject();
                    ret.put("status", "permission_required");
                    call.resolve(ret);
                    return;
                }
                Context ctx = getContext();
                PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(ctx.getPackageName());
                params.setSize(apk.length());
                int sessionId = installer.createSession(params);
                try (PackageInstaller.Session session = installer.openSession(sessionId)) {
                    try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("planaday-update.apk", 0, apk.length())) {
                        byte[] buf = new byte[64 * 1024];
                        int r;
                        while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
                        session.fsync(out);
                    }
                    Intent status = new Intent(ACTION_INSTALL_STATUS);
                    status.setComponent(new ComponentName(ctx, PlanadayUpdateReceiver.class));
                    status.setPackage(ctx.getPackageName());
                    status.putExtra("planaday_version", json.getString("version"));
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    PendingIntent pending = PendingIntent.getBroadcast(ctx, sessionId, status, flags);
                    prefs(ctx).edit().putString("pendingVersion", json.getString("version")).putInt("sessionId", sessionId).apply();
                    session.commit(pending.getIntentSender());
                }
                JSObject ret = new JSObject();
                ret.put("status", "confirmation_shown");
                call.resolve(ret);
            } catch (Refusal r) {
                call.reject(r.getMessage(), r.code);
            } catch (Exception e) {
                call.reject("Android could not start the installation.", "install_failed");
            }
        });
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            Intent intent = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()))
                    : new Intent(Settings.ACTION_SECURITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("The Android setting could not be opened.", "unsupported");
        }
    }

    @PluginMethod
    public void openReleasePage(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith(RELEASE_PAGE_PREFIX) || url.contains("@")) {
            call.reject("Only Planaday release pages can be opened.", "invalid_metadata");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("No browser is available.", "unsupported");
        }
    }

    @PluginMethod
    public void takeLastInstallResult(PluginCall call) {
        SharedPreferences prefs = prefs(getContext());
        String status = prefs.getString("lastStatus", null);
        JSObject ret = new JSObject();
        if (status == null) {
            ret.put("result", JSONObject.NULL);
        } else {
            JSObject result = new JSObject();
            result.put("status", status);
            result.put("version", prefs.getString("lastVersion", null));
            result.put("message", prefs.getString("lastMessage", null));
            ret.put("result", result);
            prefs.edit().remove("lastStatus").remove("lastVersion").remove("lastMessage").apply();
        }
        call.resolve(ret);
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Called by PlanadayUpdateReceiver. Records the outcome for a recreated process and tells a live WebView. */
    static void onInstallStatus(Context ctx, String status, String kind, String message, String version) {
        if (!"pending_user".equals(status)) {
            prefs(ctx).edit()
                    .putString("lastStatus", "aborted".equals(status) ? "aborted" : "success".equals(status) ? "success" : "failed")
                    .putString("lastVersion", version)
                    .putString("lastMessage", message)
                    .remove("pendingVersion")
                    .apply();
        }
        PlanadayUpdatePlugin inst = activeInstance;
        if (inst == null) return;
        JSObject ev = new JSObject();
        ev.put("status", status);
        if (kind != null) ev.put("kind", kind);
        if (message != null) ev.put("message", message);
        inst.notifyListeners("installStatus", ev, true);
    }
}
