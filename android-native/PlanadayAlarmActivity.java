package com.dayplana.planner;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Lightweight native full-screen alarm and timer-completion activity shown over the lock screen
 * when Android permits USE_FULL_SCREEN_INTENT. Launches directly without waiting for the WebView,
 * wakes the screen, and exposes large Dismiss and Snooze controls.
 */
public class PlanadayAlarmActivity extends Activity {
    /** Matches the audio service's CPU wake lock. After this the screen may turn off; the alert keeps sounding. */
    static final long KEEP_SCREEN_ON_MS = 10L * 60_000L;

    private static volatile PlanadayAlarmActivity activeInstance = null;
    private static volatile String activeAlertId = null;

    private final Handler clockHandler = new Handler(Looper.getMainLooper());
    private String alertId = "";
    private long occurrenceAtMs;
    private String kind = PlanadayAlarmLedger.KIND_MAIN;
    private TextView clockView;
    private TextView titleView;
    private TextView bodyView;
    private TextView badgeView;
    private Button snoozeBtn;

    private final Runnable releaseScreen = () ->
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

    private final Runnable clockTicker = new Runnable() {
        @Override
        public void run() {
            updateClockText();
            clockHandler.postDelayed(this, 1000L);
        }
    };

    public static void finishIfMatching(String alertId) {
        PlanadayAlarmActivity inst = activeInstance;
        if (inst == null) return;
        if (alertId == null || alertId.isEmpty() || alertId.equals(activeAlertId)) {
            inst.runOnUiThread(() -> {
                // Check again on the UI thread: the screen may have switched to another alert in between.
                boolean matches = alertId == null || alertId.isEmpty() || alertId.equals(inst.alertId);
                if (matches && !inst.isFinishing() && !inst.isDestroyed()) {
                    inst.finish();
                }
            });
        }
    }

    /**
     * A new alert replaced the one this screen shows. Show the new alert on the same screen. While the display is on,
     * Android turns the new alert's full-screen intent into a heads-up notification, so closing this screen would
     * leave the new alert without one. Returns false when no screen shows {@code replacedAlertId}.
     */
    public static boolean takeOver(String replacedAlertId, Intent next) {
        PlanadayAlarmActivity inst = activeInstance;
        if (inst == null || next == null || replacedAlertId == null || !replacedAlertId.equals(activeAlertId)) return false;
        inst.runOnUiThread(() -> {
            if (inst.isFinishing() || inst.isDestroyed()) return;
            inst.setIntent(next);
            inst.applyIntent(next);
            inst.holdScreen();
        });
        return true;
    }

    /** True while the audio service is sounding this alert. A late or repeated launch must not cover the screen. */
    private static boolean stillRinging(String alertId) {
        return alertId != null && !alertId.isEmpty() && alertId.equals(PlanadayAlarmAudioService.getActiveAlertId());
    }

    private static boolean stillRinging(Intent intent) {
        return stillRinging(alertIdOf(intent)) && (!intent.hasExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE) ||
                intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L) == PlanadayAlarmAudioService.getActiveOccurrenceMs());
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (!stillRinging(getIntent())) {
            finish(); // Dismissed, snoozed or stopped before Android showed this screen.
            return;
        }
        applyLockScreenFlags();
        buildUi();
        applyIntent(getIntent());
        activeInstance = this;
        clockHandler.post(clockTicker);
        clockHandler.postDelayed(releaseScreen, KEEP_SCREEN_ON_MS);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!stillRinging(intent)) return; // Keep showing the alert that is still sounding.
        setIntent(intent);
        applyIntent(intent);
        holdScreen();
    }

    /** Keep the display on for a fresh {@link #KEEP_SCREEN_ON_MS} for the alert now shown. */
    private void holdScreen() {
        clockHandler.removeCallbacks(releaseScreen);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        clockHandler.postDelayed(releaseScreen, KEEP_SCREEN_ON_MS);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!stillRinging(getIntent())) finish(); // The alert stopped while this screen was in the background.
    }

    private static String alertIdOf(Intent intent) {
        String id = intent == null ? null : intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID);
        return id == null ? "" : id;
    }

    @Override
    protected void onDestroy() {
        clockHandler.removeCallbacks(clockTicker);
        clockHandler.removeCallbacks(releaseScreen);
        if (activeInstance == this) {
            activeInstance = null;
            activeAlertId = null;
        }
        super.onDestroy();
    }

    private void applyLockScreenFlags() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_ALLOW_LOCK_WHILE_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                        | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        );
    }

    private void buildUi() {
        int dp16 = dp(16);
        int dp24 = dp(24);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(Color.parseColor("#14110D"));
        root.setPadding(dp24, dp(56), dp24, dp(40));

        badgeView = new TextView(this);
        badgeView.setTextColor(Color.parseColor("#F5C37C"));
        badgeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        badgeView.setTypeface(Typeface.DEFAULT_BOLD);
        badgeView.setLetterSpacing(0.14f);
        badgeView.setGravity(Gravity.CENTER);
        root.addView(badgeView);

        clockView = new TextView(this);
        clockView.setTextColor(Color.parseColor("#FAF6EE"));
        clockView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 64);
        clockView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        clockView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams clockLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        clockLp.topMargin = dp(20);
        root.addView(clockView, clockLp);

        titleView = new TextView(this);
        titleView.setTextColor(Color.parseColor("#FAF6EE"));
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        titleLp.topMargin = dp(16);
        root.addView(titleView, titleLp);

        bodyView = new TextView(this);
        bodyView.setTextColor(Color.parseColor("#CFC4B4"));
        bodyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        bodyView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams bodyLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        bodyLp.topMargin = dp(8);
        root.addView(bodyView, bodyLp);

        View spacer = new View(this);
        LinearLayout.LayoutParams spacerLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1.0f);
        root.addView(spacer, spacerLp);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.VERTICAL);
        actions.setGravity(Gravity.CENTER_HORIZONTAL);
        LinearLayout.LayoutParams actionsLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);

        Button dismissBtn = makeButton("Dismiss", "#C98532", "#14110D");
        dismissBtn.setOnClickListener(v -> sendAlarmAction(PlanadayAlarmReceiver.ACTION_DISMISS));
        actions.addView(dismissBtn, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(60)));

        snoozeBtn = makeButton("Snooze", "#2A231B", "#FAF6EE");
        snoozeBtn.setOnClickListener(v -> sendAlarmAction(PlanadayAlarmReceiver.ACTION_SNOOZE));
        LinearLayout.LayoutParams snoozeLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(56));
        snoozeLp.topMargin = dp(14);
        actions.addView(snoozeBtn, snoozeLp);

        Button openBtn = makeButton("Open Planaday", "#1D1812", "#D9CCB8");
        openBtn.setOnClickListener(v -> openPlanner());
        LinearLayout.LayoutParams openLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
        openLp.topMargin = dp16;
        actions.addView(openBtn, openLp);

        root.addView(actions, actionsLp);
        setContentView(root);
    }

    private Button makeButton(String label, String bgHex, String textHex) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextColor(Color.parseColor(textHex));
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(bgHex));
        bg.setCornerRadius(dp(16));
        btn.setBackground(bg);
        return btn;
    }

    private void applyIntent(Intent intent) {
        if (intent == null) return;
        alertId = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID);
        occurrenceAtMs = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, 0L);
        if (alertId == null) alertId = "";
        activeAlertId = alertId;
        kind = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_KIND);
        if (kind == null || kind.isEmpty()) kind = PlanadayAlarmLedger.KIND_MAIN;
        String usage = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_USAGE);
        setVolumeControlStream("notification".equals(usage) ? AudioManager.STREAM_NOTIFICATION
                : "media".equals(usage) ? AudioManager.STREAM_MUSIC : AudioManager.STREAM_ALARM);

        String title = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_TITLE);
        String body = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_BODY);
        boolean showSnooze = intent.getBooleanExtra(PlanadayAlarmAudioService.EXTRA_LOOP, true)
                && !PlanadayAlarmLedger.KIND_TIMER.equals(kind);
        String snoozeMin = intent.getStringExtra(PlanadayAlarmAudioService.EXTRA_SNOOZE_MIN);
        if (snoozeMin == null || snoozeMin.isEmpty()) snoozeMin = "9";

        badgeView.setText(PlanadayAlarmLedger.KIND_TIMER.equals(kind)
                ? "PLANADAY TIMER"
                : (PlanadayAlarmLedger.KIND_SNOOZE.equals(kind) ? "PLANADAY SNOOZED ALARM" : "PLANADAY ALARM"));
        titleView.setText(title == null || title.isEmpty() ? "Planaday Alarm" : title);
        bodyView.setText(body == null || body.isEmpty() ? "Tap Dismiss to stop" : body);
        snoozeBtn.setText("Snooze " + snoozeMin + " min");
        snoozeBtn.setVisibility(showSnooze ? View.VISIBLE : View.GONE);
        updateClockText();

        long receiverElapsed = intent.getLongExtra(PlanadayAlarmAudioService.EXTRA_RECEIVER_ELAPSED_MS, 0L);
        if (!alertId.isEmpty() && receiverElapsed > 0L) {
            long fsDelayMs = Math.max(0L, SystemClock.elapsedRealtime() - receiverElapsed);
            PlanadayAlarmScheduler.recordFullScreenShown(this, alertId, fsDelayMs);
        }
    }

    private void updateClockText() {
        if (clockView == null) return;
        clockView.setText(new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date()));
    }

    private void sendAlarmAction(String action) {
        Intent broadcast = new Intent(this, PlanadayAlarmReceiver.class);
        broadcast.setAction(action);
        broadcast.putExtra(PlanadayAlarmAudioService.EXTRA_ALERT_ID, alertId);
        broadcast.putExtra(PlanadayAlarmAudioService.EXTRA_OCCURRENCE, occurrenceAtMs);
        sendBroadcast(broadcast);
        finish();
    }

    private void openPlanner() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch == null) launch = new Intent(this, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            KeyguardManager km = getSystemService(KeyguardManager.class);
            if (km != null && km.isKeyguardLocked()) {
                Intent finalLaunch = launch;
                km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                    @Override
                    public void onDismissSucceeded() {
                        startActivity(finalLaunch);
                        finish();
                    }
                });
                return;
            }
        }
        startActivity(launch);
        finish();
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }
}
