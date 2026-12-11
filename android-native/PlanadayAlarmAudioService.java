package com.dayplana.planner;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.net.Uri;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.TimeZone;

/**
 * Native Android foreground audio service for Planaday Alarms, Timers, and Alert previews.
 * Routes audio explicitly through AudioAttributes.USAGE_ALARM (or USAGE_NOTIFICATION / USAGE_MEDIA)
 * so alarms obey the system Alarm Volume independently of Media Volume and never silently mutate
 * hardware volume sliders.
 *
 * Holds a bounded PARTIAL_WAKE_LOCK while active so Doze cannot stall playback startup, attaches a
 * full-screen intent to PlanadayAlarmActivity when permitted by Android, plays locally cached custom
 * alarm sounds offline, and records receiver/notification/audio onset timing separately from fade-in.
 */
public class PlanadayAlarmAudioService extends Service {
    public static final String ALARM_CHANNEL_ID = "planaday_alarm_stream";
    private static final String VISUAL_ALARM_CHANNEL_ID = "planaday_alarm_controls";
    public static final String REMINDER_CHANNEL_ID = "planaday_reminder_stream";
    public static final int FOREGROUND_NOTIF_ID = 930001;
    /** Notification group used only by the sounding alert, so Android never auto-groups it with other notifications. */
    static final String ACTIVE_ALERT_GROUP = "com.dayplana.planner.ACTIVE_ALERT";

    public static final String ACTION_START = "com.dayplana.planner.ALARM_SVC_START";
    public static final String ACTION_STOP = "com.dayplana.planner.ALARM_SVC_STOP";

    public static final String EXTRA_ALERT_ID = "alert_id";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_USAGE = "usage"; // "alarm" | "notification" | "media"
    public static final String EXTRA_SOUND_ID = "sound_id";
    public static final String EXTRA_CUSTOM_B64 = "custom_b64";
    public static final String EXTRA_CUSTOM_EXT = "custom_ext";
    public static final String EXTRA_VOLUME = "volume";
    public static final String EXTRA_CONFIGURED_VOLUME = "configured_volume";
    public static final String EXTRA_RAMP_SEC = "ramp_sec";
    public static final String EXTRA_LOOP = "loop";
    public static final String EXTRA_VIBRATE = "vibrate";
    public static final String EXTRA_MUSIC_POLICY = "music_policy"; // pause | duck | continue | fade_out
    public static final String EXTRA_DUCK_LEVEL = "duck_level";
    public static final String EXTRA_AUTO_RESUME = "auto_resume";
    /** Present only for alarms and timers managed by the ledger. */
    public static final String EXTRA_REVISION = "revision";
    public static final String EXTRA_KIND = "kind";
    public static final String EXTRA_OCCURRENCE = "occurrence";
    public static final String EXTRA_LOCAL_KEY = "local_key";
    public static final String EXTRA_SNOOZE_MIN = "snooze_min";
    public static final String EXTRA_MAX_RING_MS = "max_ring_ms";
    public static final String EXTRA_AUTO_SNOOZE_ON_EXPIRY = "auto_snooze_on_expiry";
    public static final String EXTRA_PLANNER_REVISION = "planner_revision";

    /** Timing telemetry extras carried from PlanadayAlarmReceiver. */
    public static final String EXTRA_SCHEDULE_API = "schedule_api";
    public static final String EXTRA_RECEIVER_WALL_MS = "receiver_wall_ms";
    public static final String EXTRA_RECEIVER_ELAPSED_MS = "receiver_elapsed_ms";
    public static final String EXTRA_EXACT_PERMITTED = "exact_permitted";
    public static final String EXTRA_FULLSCREEN_ALLOWED = "fullscreen_allowed";
    public static final String EXTRA_DOZE_MODE = "doze_mode";
    public static final String EXTRA_BATTERY_SAVER = "battery_saver";
    public static final String EXTRA_SCREEN_INTERACTIVE = "screen_interactive";
    public static final String EXTRA_KEYGUARD_LOCKED = "keyguard_locked";
    public static final String EXTRA_IGNORING_BATTERY_OPT = "ignoring_battery_opt";
    public static final String EXTRA_APP_ATTACHED = "app_attached";
    public static final String EXTRA_TIMEZONE_ID = "timezone_id";

    private static volatile String activeAlertId = null;
    private static volatile long activeOccurrenceMs = 0L;
    private static PlanadayAlertPlayer activePlayer;

    private String activeKind;
    private long activeOccurrence;
    private boolean activeScheduled;
    private Vibrator vibrator = null;
    private AudioManager audioManager = null;
    private AudioFocusRequest focusRequest = null;
    private PowerManager.WakeLock cpuWakeLock = null;
    private boolean coordinatedWithMusic = false;
    private boolean autoResumeMusic = true;
    private Notification activeNotification = null;
    private final Handler deadlineHandler = new Handler(Looper.getMainLooper());
    private Runnable deadlineTask;

    public static String getActiveAlertId() {
        return activeAlertId;
    }

    public static long getActiveOccurrenceMs() {
        return activeOccurrenceMs;
    }

    static JSONObject audioSnapshot(Context context) {
        return activePlayer != null ? activePlayer.snapshot() : PlanadayAlertPlayer.lastSnapshot(context, "alert");
    }

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        if (nm.getNotificationChannel(ALARM_CHANNEL_ID) == null) {
            NotificationChannel alarmCh = new NotificationChannel(
                    ALARM_CHANNEL_ID,
                    "Planaday Alarms & Timer Completions",
                    NotificationManager.IMPORTANCE_HIGH
            );
            alarmCh.setDescription("High-priority alarms and timer completion controls routed via system Alarm volume.");
            alarmCh.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            alarmCh.enableVibration(false);
            alarmCh.setSound(null, null); // Audio is driven directly by MediaPlayer with USAGE_ALARM to prevent duplicate sound!
            nm.createNotificationChannel(alarmCh);
        }

        if (nm.getNotificationChannel(REMINDER_CHANNEL_ID) == null) {
            NotificationChannel remCh = new NotificationChannel(
                    REMINDER_CHANNEL_ID,
                    "Planaday Reminders & Chimes",
                    NotificationManager.IMPORTANCE_HIGH
            );
            remCh.setDescription("Ordinary reminders, chores, and Pomodoro chimes using Notification volume.");
            remCh.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            remCh.enableVibration(true);
            nm.createNotificationChannel(remCh);
        }
    }

    public static File resolveCachedCustomSound(Context ctx, @Nullable String soundId) {
        if (soundId == null || !soundId.startsWith("blob:")) return null;
        String safeHash = soundId.substring(5).replaceAll("[^a-zA-Z0-9_-]", "");
        if (safeHash.isEmpty()) return null;
        File dir = new File(ctx.getNoBackupFilesDir(), "alarm_sounds");
        if (!dir.isDirectory()) return null;
        File[] files = dir.listFiles();
        if (files == null) return null;
        String prefix = safeHash + ".";
        for (File candidate : files) {
            if (candidate.isFile() && candidate.getName().startsWith(prefix) && candidate.length() > 0) {
                return candidate;
            }
        }
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            // A stop for one alarm leaves a different ringing alarm alone.
            String stopId = intent == null ? null : intent.getStringExtra(EXTRA_ALERT_ID);
            long stopAt = intent == null ? 0L : intent.getLongExtra(EXTRA_OCCURRENCE, 0L);
            if ((stopId == null || stopId.isEmpty() || activeAlertId == null || activeAlertId.equals(stopId))
                    && (intent == null || !intent.hasExtra(EXTRA_OCCURRENCE) || stopAt == activeOccurrence)) {
                if (activeAlertId != null) PlanadayAlarmScheduler.settleDelivery(this, activeAlertId, activeOccurrence);
                stopPlaybackAndSelf();
            }
            return START_NOT_STICKY;
        }

        acquireCpuWakeLock();
        PlanadayAlarmReceiver.releaseHandoffWakeLock();

        String alertId = intent.getStringExtra(EXTRA_ALERT_ID);
        if (alertId == null || alertId.isEmpty()) alertId = "alarm_" + System.currentTimeMillis();
        String title = intent.getStringExtra(EXTRA_TITLE);
        if (title == null || title.isEmpty()) title = "Planaday Alarm";
        String body = intent.getStringExtra(EXTRA_BODY);
        if (body == null) body = "Tap Dismiss or Snooze";
        String usageKey = intent.getStringExtra(EXTRA_USAGE);
        if (usageKey == null || usageKey.isEmpty()) usageKey = "alarm";
        String soundId = intent.getStringExtra(EXTRA_SOUND_ID);
        if (soundId == null || soundId.isEmpty()) soundId = "sunrise_harp";
        String customB64 = intent.getStringExtra(EXTRA_CUSTOM_B64);
        String customExt = intent.getStringExtra(EXTRA_CUSTOM_EXT);
        float targetVolume = PlanadayAlarmGain.normalize(intent.getFloatExtra(EXTRA_VOLUME, 0.85f), 0.85f);
        float configuredVolume = intent.getFloatExtra(EXTRA_CONFIGURED_VOLUME, targetVolume);
        int rampSec = Math.max(0, Math.min(PlanadayAlarmGain.MAX_RAMP_SECONDS, intent.getIntExtra(EXTRA_RAMP_SEC, 15)));
        boolean loop = intent.getBooleanExtra(EXTRA_LOOP, true);
        boolean vibrate = intent.getBooleanExtra(EXTRA_VIBRATE, true);
        String musicPolicy = intent.getStringExtra(EXTRA_MUSIC_POLICY);
        if (musicPolicy == null || musicPolicy.isEmpty()) musicPolicy = "duck";
        float duckLevel = Math.max(0.05f, Math.min(0.8f, intent.getFloatExtra(EXTRA_DUCK_LEVEL, 0.25f)));
        boolean autoResume = intent.getBooleanExtra(EXTRA_AUTO_RESUME, true);
        String snoozeMin = intent.getStringExtra(EXTRA_SNOOZE_MIN);
        String kind = intent.getStringExtra(EXTRA_KIND);
        if (kind == null || kind.isEmpty()) kind = PlanadayAlarmLedger.KIND_MAIN;
        boolean showSnooze = loop && !PlanadayAlarmLedger.KIND_TIMER.equals(kind);

        long occurrence = intent.getLongExtra(EXTRA_OCCURRENCE, 0L);
        long receiverWallMs = intent.getLongExtra(EXTRA_RECEIVER_WALL_MS, 0L);
        long receiverElapsedMs = intent.getLongExtra(EXTRA_RECEIVER_ELAPSED_MS, 0L);

        // The alarm can be deleted between Android's callback and this start. Check again before any sound.
        String revision = intent.getStringExtra(EXTRA_REVISION);
        if (revision != null && !PlanadayAlarmScheduler.mayRing(this, alertId, revision)) {
            // Android requires a foreground notification for every foreground start, including this refused one.
            startForeground(FOREGROUND_NOTIF_ID, activeNotification != null ? activeNotification
                    : buildForegroundNotification(alertId, "Planaday", "Alarm cancelled", false, snoozeMin, kind, usageKey, 0L, false));
            if (activeAlertId == null) stopPlaybackAndSelf();
            return START_NOT_STICKY;
        }

        if (activeAlertId != null && ((activeScheduled && revision == null)
                || (activeAlertId.equals(alertId) && kind.equals(activeKind) && occurrence == activeOccurrence))) {
            startForeground(FOREGROUND_NOTIF_ID, activeNotification);
            if (activePlayer != null) activePlayer.markDuplicateSuppressed();
            return START_NOT_STICKY;
        }

        PlanadayAlarmAudioPlugin.stopNativePreview();
        boolean preempting = deadlineTask != null;
        stopCurrentMediaOnly();
        String replacedAlertId = activeAlertId;
        activeAlertId = alertId;
        activeOccurrenceMs = occurrence;
        activeKind = kind;
        activeOccurrence = occurrence;
        activeScheduled = revision != null;
        autoResumeMusic = autoResume;
        if (preempting) PlanadayAlarmScheduler.recordPreemption(this);
        if (!PlanadayAlarmLedger.KIND_TIMER.equals(kind)) {
            PlanadayUpcomingAlarmNotifier.cancelForOccurrence(this, alertId, occurrence);
        }

        boolean attachFullScreen = "alarm".equals(usageKey) || PlanadayAlarmLedger.KIND_TIMER.equals(kind);
        Notification notif = buildForegroundNotification(alertId, title, body, showSnooze, snoozeMin, kind, usageKey, receiverElapsedMs, attachFullScreen);
        activeNotification = notif;
        startForeground(FOREGROUND_NOTIF_ID, notif);
        long notifElapsedMs = SystemClock.elapsedRealtime();

        // Do NOT wake the screen via a screen WakeLock here: doing so races with Android SystemUI's
        // full-screen intent evaluation (which requires the screen to be off or locked). PlanadayAlarmActivity
        // declares turnScreenOn=true and showWhenLocked=true so Android wakes the display as it launches.

        if (targetVolume > 0) {
            coordinatedWithMusic = true;
            PlanadayMediaService.onAlertStart(musicPolicy, duckLevel);
            requestTransientAudioFocus(usageKey, musicPolicy);
        } else if (coordinatedWithMusic) {
            coordinatedWithMusic = false;
            abandonAudioFocus();
            PlanadayMediaService.onAlertStop(autoResumeMusic);
        }

        if (vibrate) {
            startVibration(loop);
        }

        activePlayer = new PlanadayAlertPlayer(this, "alert", usageKey, soundId, configuredVolume,
                targetVolume, rampSec, loop, () -> { if (!loop) stopPlaybackAndSelf(); });
        String soundSource = activePlayer.start(customB64, customExt);
        long audioStartWallMs = System.currentTimeMillis();
        long audioStartElapsedMs = SystemClock.elapsedRealtime();
        long maxRingMs = intent.getLongExtra(EXTRA_MAX_RING_MS, 0L);
        String deliveryRevision = revision != null ? revision : intent.getStringExtra(EXTRA_PLANNER_REVISION);
        String localKey = intent.getStringExtra(EXTRA_LOCAL_KEY);
        boolean bounded = maxRingMs > 0L && maxRingMs <= 3_600_000L && !PlanadayAlarmLedger.KIND_TIMER.equals(kind);
        if (deliveryRevision != null && occurrence > 0L && !"unavailable".equals(soundSource)) {
            PlanadayAlarmScheduler.confirmDelivery(this, alertId, deliveryRevision, occurrence, localKey, bounded);
        }
        if (deliveryRevision != null && bounded) {
            keepAwakeUntilDeadline(maxRingMs);
            scheduleRingingDeadline(alertId, deliveryRevision, kind, occurrence, localKey, audioStartElapsedMs + maxRingMs,
                    intent.getBooleanExtra(EXTRA_AUTO_SNOOZE_ON_EXPIRY, false));
        }

        if (receiverWallMs > 0L && receiverElapsedMs > 0L && occurrence > 0L) {
            PlanadayAlarmLedger.TimingSample sample = new PlanadayAlarmLedger.TimingSample();
            sample.alarmId = alertId;
            sample.kind = kind;
            sample.scheduleApi = nonNull(intent.getStringExtra(EXTRA_SCHEDULE_API));
            sample.scheduledWallMs = occurrence;
            sample.receiverWallMs = receiverWallMs;
            sample.receiverLatencyMs = receiverWallMs - occurrence;
            sample.notifDelayMs = Math.max(0L, notifElapsedMs - receiverElapsedMs);
            boolean played = !"silent".equals(soundSource) && !"unavailable".equals(soundSource);
            sample.audioDelayMs = played ? Math.max(0L, audioStartElapsedMs - receiverElapsedMs) : -1L;
            sample.totalOnsetLatencyMs = played ? audioStartWallMs - occurrence : Long.MIN_VALUE;
            sample.exactPermitted = intent.getBooleanExtra(EXTRA_EXACT_PERMITTED, false);
            sample.fullScreenAllowed = intent.getBooleanExtra(EXTRA_FULLSCREEN_ALLOWED, false);
            sample.fullScreenAttached = attachFullScreen;
            sample.dozeMode = intent.getBooleanExtra(EXTRA_DOZE_MODE, false);
            sample.batterySaver = intent.getBooleanExtra(EXTRA_BATTERY_SAVER, false);
            sample.screenInteractive = intent.getBooleanExtra(EXTRA_SCREEN_INTERACTIVE, false);
            sample.keyguardLocked = intent.getBooleanExtra(EXTRA_KEYGUARD_LOCKED, false);
            sample.ignoringBatteryOpt = intent.getBooleanExtra(EXTRA_IGNORING_BATTERY_OPT, false);
            sample.appAttached = intent.getBooleanExtra(EXTRA_APP_ATTACHED, false);
            sample.soundSource = soundSource;
            sample.rampSec = rampSec;
            sample.timeZoneId = nonNull(intent.getStringExtra(EXTRA_TIMEZONE_ID));
            if (sample.timeZoneId.isEmpty()) sample.timeZoneId = TimeZone.getDefault().getID();
            PlanadayAlarmScheduler.recordDeliveryTiming(this, sample);
        }

        if (replacedAlertId != null) {
            // An in-place takeover can report its screen delay synchronously. Store this delivery before switching.
            boolean switched = attachFullScreen && PlanadayAlarmActivity.takeOver(replacedAlertId,
                    buildAlertScreenIntent(alertId, title, body, showSnooze, snoozeMin, kind, usageKey, receiverElapsedMs));
            if (!switched) PlanadayAlarmActivity.finishIfMatching(replacedAlertId);
        }

        return START_NOT_STICKY;
    }

    private void keepAwakeUntilDeadline(long durationMs) {
        if (cpuWakeLock == null) return;
        try { cpuWakeLock.acquire(durationMs + 2_000L); } catch (RuntimeException ignored) { /* bounded fallback */ }
    }

    private void scheduleRingingDeadline(String alarmId, String revision, String kind, long atMs, String localKey, long deadlineMs, boolean autoSnooze) {
        deadlineTask = new Runnable() {
            @Override public void run() {
                if (this != deadlineTask || !alarmId.equals(activeAlertId) || atMs != activeOccurrence) return;
                long remaining = deadlineMs - SystemClock.elapsedRealtime();
                if (remaining > 0) {
                    deadlineHandler.postDelayed(this, remaining);
                    return;
                }
                stopPlaybackAndSelf();
                PlanadayAlarmScheduler.missed(PlanadayAlarmAudioService.this, alarmId, revision, kind, atMs, localKey, true, autoSnooze);
            }
        };
        deadlineHandler.postDelayed(deadlineTask, Math.max(0L, deadlineMs - SystemClock.elapsedRealtime()));
    }

    private static String nonNull(@Nullable String value) {
        return value == null ? "" : value;
    }

    private void acquireCpuWakeLock() {
        try {
            if (cpuWakeLock != null && cpuWakeLock.isHeld()) return;
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Planaday:AlarmAudio");
            cpuWakeLock.setReferenceCounted(false);
            cpuWakeLock.acquire(10L * 60_000L); // Bounded to 10 minutes
        } catch (RuntimeException ignored) {}
    }

    private void releaseCpuWakeLock() {
        if (cpuWakeLock != null) {
            try {
                if (cpuWakeLock.isHeld()) cpuWakeLock.release();
            } catch (RuntimeException ignored) {}
            cpuWakeLock = null;
        }
    }

    private Notification buildForegroundNotification(
            String alertId,
            String title,
            String body,
            boolean showSnooze,
            @Nullable String snoozeMin,
            String kind,
            String usage,
            long receiverElapsedMs,
            boolean attachFullScreen
    ) {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (openIntent == null) openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(this, FOREGROUND_NOTIF_ID, openIntent, piFlags);

        Intent dismissIntent = new Intent(this, PlanadayAlarmReceiver.class);
        dismissIntent.setAction(PlanadayAlarmReceiver.ACTION_DISMISS);
        dismissIntent.putExtra(EXTRA_ALERT_ID, alertId);
        dismissIntent.putExtra(EXTRA_OCCURRENCE, activeOccurrence);
        dismissIntent.setData(actionIdentity(alertId, "dismiss", activeOccurrence));
        PendingIntent dismissPi = PendingIntent.getBroadcast(this, FOREGROUND_NOTIF_ID + 1, dismissIntent, piFlags);

        int iconRes = getApplicationInfo().icon;
        if (iconRes == 0) iconRes = android.R.drawable.ic_lock_idle_alarm;

        NotificationChannel controls = alarmControlsChannel();
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, controls == null ? ALARM_CHANNEL_ID : controls.getId())
                .setSmallIcon(iconRes)
                .setContentTitle(title)
                .setContentText(body)
                .setContentIntent(contentPi)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setColor(0xFFA97434)
                // Android folds an app's ungrouped notifications into one automatic group once several are
                // showing, and then skips the full-screen launch. The sounding alert keeps a group of its own.
                .setGroup(ACTIVE_ALERT_GROUP)
                .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_ALL)
                .addAction(0, "Dismiss", dismissPi);
        if (controls != null && (controls.getSound() != null || controls.shouldVibrate())) {
            // Channel sound can be customized in Android. A silent notification may then be heads-up only.
            b.setSilent(true);
        }

        if (showSnooze) {
            Intent snoozeIntent = new Intent(this, PlanadayAlarmReceiver.class);
            snoozeIntent.setAction(PlanadayAlarmReceiver.ACTION_SNOOZE);
            snoozeIntent.putExtra(EXTRA_ALERT_ID, alertId);
            snoozeIntent.putExtra(EXTRA_OCCURRENCE, activeOccurrence);
            snoozeIntent.setData(actionIdentity(alertId, "snooze", activeOccurrence));
            PendingIntent snoozePi = PendingIntent.getBroadcast(this, FOREGROUND_NOTIF_ID + 2, snoozeIntent, piFlags);
            b.addAction(0, "Snooze " + (snoozeMin == null ? "9" : snoozeMin) + "m", snoozePi);
        }

        if (attachFullScreen) {
            Intent fsIntent = buildAlertScreenIntent(alertId, title, body, showSnooze, snoozeMin, kind, usage, receiverElapsedMs);
            PendingIntent fsPi = PendingIntent.getActivity(this, FOREGROUND_NOTIF_ID + 3, fsIntent, piFlags);
            // Android honors USE_FULL_SCREEN_INTENT permission and automatically falls back to a heads-up notification
            // if full-screen intents are restricted on API 34+ or the screen is already interactive.
            b.setFullScreenIntent(fsPi, true);
        }

        return b.build();
    }

    private static Uri actionIdentity(String alarmId, String action, long atMs) {
        return new Uri.Builder().scheme("planaday-alarm").authority(action).appendPath(alarmId).appendPath(Long.toString(atMs)).build();
    }

    private NotificationChannel alarmControlsChannel() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return null;
        NotificationChannel channel = manager.getNotificationChannel(ALARM_CHANNEL_ID);
        if (channel == null || channel.getImportance() == NotificationManager.IMPORTANCE_NONE
                || (channel.getSound() == null && !channel.shouldVibrate())) return channel;
        NotificationChannel controls = manager.getNotificationChannel(VISUAL_ALARM_CHANNEL_ID);
        if (controls != null) return controls;
        controls = new NotificationChannel(VISUAL_ALARM_CHANNEL_ID, "Planaday Alarm Controls", channel.getImportance());
        controls.setSound(null, null);
        controls.enableVibration(false);
        controls.setLockscreenVisibility(channel.getLockscreenVisibility());
        manager.createNotificationChannel(controls);
        return controls;
    }

    /** The full-screen alert screen for one alert, used by the notification and by an in-place takeover. */
    private Intent buildAlertScreenIntent(String alertId, String title, String body, boolean showSnooze,
                                          @Nullable String snoozeMin, String kind, String usage, long receiverElapsedMs) {
        Intent fsIntent = new Intent(this, PlanadayAlarmActivity.class);
        fsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        fsIntent.putExtra(EXTRA_ALERT_ID, alertId);
        fsIntent.putExtra(EXTRA_OCCURRENCE, activeOccurrence);
        fsIntent.setData(actionIdentity(alertId, "ringing", activeOccurrence));
        fsIntent.putExtra(EXTRA_TITLE, title);
        fsIntent.putExtra(EXTRA_BODY, body);
        fsIntent.putExtra(EXTRA_LOOP, showSnooze);
        fsIntent.putExtra(EXTRA_SNOOZE_MIN, snoozeMin == null ? "9" : snoozeMin);
        fsIntent.putExtra(EXTRA_KIND, kind);
        fsIntent.putExtra(EXTRA_USAGE, usage);
        fsIntent.putExtra(EXTRA_RECEIVER_ELAPSED_MS, receiverElapsedMs);
        return fsIntent;
    }

    public static AudioAttributes buildAudioAttributes(String usageKey) {
        int usage = AudioAttributes.USAGE_ALARM;
        int content = AudioAttributes.CONTENT_TYPE_SONIFICATION;
        if ("notification".equals(usageKey)) {
            usage = AudioAttributes.USAGE_NOTIFICATION;
            content = AudioAttributes.CONTENT_TYPE_SONIFICATION;
        } else if ("media".equals(usageKey)) {
            usage = AudioAttributes.USAGE_MEDIA;
            content = AudioAttributes.CONTENT_TYPE_MUSIC;
        }
        return new AudioAttributes.Builder()
                .setUsage(usage)
                .setContentType(content)
                .build();
    }

    private void requestTransientAudioFocus(String usageKey, String musicPolicy) {
        if (audioManager == null || "continue".equals(musicPolicy)) return;
        int gainType = ("duck".equals(musicPolicy))
                ? AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                : AudioManager.AUDIOFOCUS_GAIN_TRANSIENT;
        AudioAttributes attrs = buildAudioAttributes(usageKey);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest = new AudioFocusRequest.Builder(gainType)
                    .setAudioAttributes(attrs)
                    .setWillPauseWhenDucked(false)
                    .build();
            audioManager.requestAudioFocus(focusRequest);
        } else {
            int stream = "notification".equals(usageKey)
                    ? AudioManager.STREAM_NOTIFICATION
                    : ("media".equals(usageKey) ? AudioManager.STREAM_MUSIC : AudioManager.STREAM_ALARM);
            //noinspection deprecation
            audioManager.requestAudioFocus(null, stream, gainType);
        }
    }

    private void abandonAudioFocus() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
            focusRequest = null;
        }
    }

    @Nullable
    private void startVibration(boolean loop) {
        if (vibrator == null || !vibrator.hasVibrator()) return;
        long[] pattern = loop ? new long[]{0, 450, 250, 450, 600} : new long[]{0, 220, 100, 220};
        int repeatIdx = loop ? 0 : -1;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, repeatIdx));
            } else {
                //noinspection deprecation
                vibrator.vibrate(pattern, repeatIdx);
            }
        } catch (Exception ignored) {}
    }

    private void stopCurrentMediaOnly() {
        if (deadlineTask != null) deadlineHandler.removeCallbacks(deadlineTask);
        deadlineTask = null;
        if (activePlayer != null) {
            activePlayer.stop();
            activePlayer = null;
        }
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {}
        }
    }

    private void stopPlaybackAndSelf() {
        String stoppingId = activeAlertId;
        stopCurrentMediaOnly();
        abandonAudioFocus();
        releaseCpuWakeLock();
        PlanadayAlarmReceiver.releaseHandoffWakeLock();
        if (coordinatedWithMusic) {
            coordinatedWithMusic = false;
            PlanadayMediaService.onAlertStop(autoResumeMusic);
        }
        activeAlertId = null;
        activeOccurrenceMs = 0L;
        activeNotification = null;
        PlanadayAlarmActivity.finishIfMatching(stoppingId);
        if (stoppingId != null && !stoppingId.isEmpty()) {
            PlanadayUpcomingAlarmNotifier.cancelForAlarm(this, stoppingId);
        }
        PlanadayAlarmScheduler.refreshUpcoming(this);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                //noinspection deprecation
                stopForeground(true);
            }
        } catch (Exception ignored) {}
        stopSelf();
    }

    @Override
    public void onDestroy() {
        String stoppingId = activeAlertId;
        stopCurrentMediaOnly();
        abandonAudioFocus();
        releaseCpuWakeLock();
        PlanadayAlarmReceiver.releaseHandoffWakeLock();
        if (coordinatedWithMusic) {
            coordinatedWithMusic = false;
            PlanadayMediaService.onAlertStop(autoResumeMusic);
        }
        activeAlertId = null;
        activeOccurrenceMs = 0L;
        PlanadayAlarmActivity.finishIfMatching(stoppingId);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /**
     * Synthesizes a clean 16-bit mono 22050Hz PCM WAV file in cache for any Planaday built-in ringtone/chime
     * so native MediaPlayer plays with genuine Android AudioAttributes (USAGE_ALARM / USAGE_NOTIFICATION / USAGE_MEDIA)
     * with zero WebView dependency!
     */
    public static File ensureSynthWavFile(Context ctx, String soundId) throws IOException {
        String key = (soundId == null || soundId.trim().isEmpty()) ? "sunrise_harp" : soundId.trim().replaceAll("[^a-zA-Z0-9_]", "");
        if (key.isEmpty()) key = "sunrise_harp";
        File wav = new File(ctx.getCacheDir(), "planaday_tone_v2_" + key + ".wav");
        if (wav.exists() && wav.length() > 100) return wav;

        double[][] notes = notesForSound(key);
        int sampleRate = 22050;
        double totalDur = 0.0;
        for (double[] n : notes) {
            totalDur = Math.max(totalDur, n[1] + n[2]);
        }
        totalDur += 0.35; // gentle tail before loop repeat
        int numSamples = Math.max(sampleRate / 2, (int) (totalDur * sampleRate));
        double[] mix = new double[numSamples];

        for (double[] n : notes) {
            double freq = n[0];
            int startSample = (int) (n[1] * sampleRate);
            int durSamples = (int) (n[2] * sampleRate);
            int waveType = (int) n[3]; // 0=sine, 1=triangle, 2=square
            double amp = n[4];
            for (int i = 0; i < durSamples && (startSample + i) < numSamples; i++) {
                double t = i / (double) sampleRate;
                double env = Math.min(1.0, i / (0.015 * sampleRate)) * Math.pow(1.0 - (i / (double) durSamples), 1.4);
                double phase = 2.0 * Math.PI * freq * t;
                double s;
                if (waveType == 1) {
                    s = (2.0 / Math.PI) * Math.asin(Math.sin(phase));
                } else if (waveType == 2) {
                    s = Math.sin(phase) >= 0 ? 0.65 : -0.65;
                } else {
                    s = Math.sin(phase);
                }
                mix[startSample + i] += s * env * amp;
            }
        }

        double peak = 0;
        for (double sample : mix) peak = Math.max(peak, Math.abs(sample));
        double attenuation = peak > 0.82 ? 0.82 / peak : 1.0;
        byte[] pcm = new byte[numSamples * 2];
        for (int i = 0; i < numSamples; i++) {
            double v = mix[i] * attenuation;
            short sample = (short) (v * 32767.0);
            pcm[i * 2] = (byte) (sample & 0xFF);
            pcm[i * 2 + 1] = (byte) ((sample >> 8) & 0xFF);
        }

        try (FileOutputStream fos = new FileOutputStream(wav)) {
            writeWavHeader(fos, pcm.length, sampleRate);
            fos.write(pcm);
        }
        return wav;
    }

    private static double[][] notesForSound(String key) {
        switch (key) {
            case "classic_bell":
                return new double[][]{
                        {1180, 0.00, 0.12, 1, 0.65}, {1480, 0.10, 0.12, 1, 0.65},
                        {1180, 0.20, 0.12, 1, 0.65}, {1480, 0.30, 0.15, 1, 0.65},
                        {1180, 0.75, 0.12, 1, 0.65}, {1480, 0.85, 0.15, 1, 0.65}
                };
            case "radar_pulse":
                return new double[][]{
                        {880, 0.00, 0.14, 2, 0.50}, {1318.5, 0.16, 0.14, 2, 0.50},
                        {880, 0.32, 0.14, 2, 0.50}, {1318.5, 0.48, 0.18, 2, 0.50},
                        {880, 0.85, 0.14, 2, 0.50}, {1318.5, 1.01, 0.22, 2, 0.50}
                };
            case "morning_chimes":
                return new double[][]{
                        {523.25, 0.00, 0.65, 0, 0.60}, {659.25, 0.22, 0.65, 0, 0.60},
                        {783.99, 0.44, 0.70, 0, 0.60}, {1046.5, 0.70, 0.85, 0, 0.60}
                };
            case "retro_digital":
            case "classic_alarm":
                return new double[][]{
                        {1040, 0.00, 0.10, 2, 0.48}, {1040, 0.15, 0.10, 2, 0.48},
                        {1040, 0.30, 0.10, 2, 0.48}, {1040, 0.45, 0.10, 2, 0.48},
                        {1040, 0.90, 0.10, 2, 0.48}, {1040, 1.05, 0.10, 2, 0.48}
                };
            case "bright_marimba":
            case "marimba":
                return new double[][]{
                        {523.25, 0.00, 0.22, 1, 0.68}, {659.25, 0.15, 0.22, 1, 0.68},
                        {783.99, 0.30, 0.22, 1, 0.68}, {1046.5, 0.48, 0.45, 1, 0.68}
                };
            case "zen_bowl":
                return new double[][]{
                        {261.63, 0.00, 2.00, 0, 0.75}, {523.25, 0.02, 1.65, 0, 0.38}
                };
            case "urgent_siren":
                return new double[][]{
                        {960, 0.00, 0.20, 2, 0.55}, {1280, 0.22, 0.20, 2, 0.55},
                        {960, 0.44, 0.20, 2, 0.55}, {1440, 0.66, 0.30, 2, 0.55}
                };
            case "woodblock":
                return new double[][]{
                        {760, 0.00, 0.10, 1, 0.70}, {1020, 0.13, 0.12, 1, 0.70}
                };
            case "soft":
                return new double[][]{
                        {587.33, 0.00, 0.50, 0, 0.65}
                };
            case "bell":
                return new double[][]{
                        {880, 0.00, 0.45, 0, 0.65}, {659.25, 0.14, 0.55, 0, 0.65}
                };
            case "complete":
            case "bright":
                return new double[][]{
                        {523.25, 0.00, 0.30, 0, 0.65}, {659.25, 0.12, 0.30, 0, 0.65}, {783.99, 0.24, 0.55, 0, 0.65}
                };
            case "sunrise_harp":
            default:
                return new double[][]{
                        {392.00, 0.00, 0.50, 0, 0.62}, {493.88, 0.16, 0.50, 0, 0.62},
                        {587.33, 0.32, 0.55, 0, 0.62}, {783.99, 0.50, 0.85, 1, 0.65}
                };
        }
    }

    private static void writeWavHeader(FileOutputStream out, int pcmLength, int sampleRate) throws IOException {
        int totalDataLen = pcmLength + 36;
        int byteRate = sampleRate * 2;
        byte[] header = new byte[44];
        header[0] = 'R'; header[1] = 'I'; header[2] = 'F'; header[3] = 'F';
        header[4] = (byte) (totalDataLen & 0xff);
        header[5] = (byte) ((totalDataLen >> 8) & 0xff);
        header[6] = (byte) ((totalDataLen >> 16) & 0xff);
        header[7] = (byte) ((totalDataLen >> 24) & 0xff);
        header[8] = 'W'; header[9] = 'A'; header[10] = 'V'; header[11] = 'E';
        header[12] = 'f'; header[13] = 'm'; header[14] = 't'; header[15] = ' ';
        header[16] = 16; header[17] = 0; header[18] = 0; header[19] = 0;
        header[20] = 1; header[21] = 0; // PCM
        header[22] = 1; header[23] = 0; // Mono
        header[24] = (byte) (sampleRate & 0xff);
        header[25] = (byte) ((sampleRate >> 8) & 0xff);
        header[26] = (byte) ((sampleRate >> 16) & 0xff);
        header[27] = (byte) ((sampleRate >> 24) & 0xff);
        header[28] = (byte) (byteRate & 0xff);
        header[29] = (byte) ((byteRate >> 8) & 0xff);
        header[30] = (byte) ((byteRate >> 16) & 0xff);
        header[31] = (byte) ((byteRate >> 24) & 0xff);
        header[32] = 2; header[33] = 0; // block align
        header[34] = 16; header[35] = 0; // bits per sample
        header[36] = 'd'; header[37] = 'a'; header[38] = 't'; header[39] = 'a';
        header[40] = (byte) (pcmLength & 0xff);
        header[41] = (byte) ((pcmLength >> 8) & 0xff);
        header[42] = (byte) ((pcmLength >> 16) & 0xff);
        header[43] = (byte) ((pcmLength >> 24) & 0xff);
        out.write(header, 0, 44);
    }
}
