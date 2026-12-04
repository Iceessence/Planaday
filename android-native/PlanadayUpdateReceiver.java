package com.dayplana.planner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/**
 * Receives PackageInstaller results for Planaday's own update sessions (Prompt 1.10C). Not exported: only the
 * PendingIntent Planaday created can reach it. When Android needs the user's confirmation it starts the system
 * confirmation activity; every other result is recorded for the WebView, including after process recreation.
 */
public class PlanadayUpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !PlanadayUpdatePlugin.ACTION_INSTALL_STATUS.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        String version = intent.getStringExtra("planaday_version");
        switch (status) {
            case PackageInstaller.STATUS_PENDING_USER_ACTION: {
                Intent confirm = Build.VERSION.SDK_INT >= 33
                        ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                        : legacyConfirmIntent(intent);
                if (confirm != null) {
                    confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        context.startActivity(confirm);
                        PlanadayUpdatePlugin.onInstallStatus(context, "pending_user", null, null, version);
                    } catch (Exception e) {
                        PlanadayUpdatePlugin.onInstallStatus(context, "failure", "install_failed", "Android could not show the installation confirmation.", version);
                    }
                }
                break;
            }
            case PackageInstaller.STATUS_SUCCESS:
                PlanadayUpdatePlugin.onInstallStatus(context, "success", null, null, version);
                break;
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                PlanadayUpdatePlugin.onInstallStatus(context, "aborted", "cancelled", "Installation cancelled. The verified download is kept.", version);
                break;
            case PackageInstaller.STATUS_FAILURE_STORAGE:
                PlanadayUpdatePlugin.onInstallStatus(context, "failure", "insufficient_storage", "Android needs more free storage to install the update.", version);
                break;
            case PackageInstaller.STATUS_FAILURE_CONFLICT:
                PlanadayUpdatePlugin.onInstallStatus(context, "failure", "certificate_mismatch", "Android refused the update because it conflicts with the installed app.", version);
                break;
            case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
                PlanadayUpdatePlugin.onInstallStatus(context, "failure", "incompatible_sdk", "The update is not compatible with this device.", version);
                break;
            case PackageInstaller.STATUS_FAILURE_INVALID:
                PlanadayUpdatePlugin.onInstallStatus(context, "failure", "checksum", "Android reported the update package as invalid.", version);
                break;
            case PackageInstaller.STATUS_FAILURE_BLOCKED:
                PlanadayUpdatePlugin.onInstallStatus(context, "failure", "permission_denied", "Android or a device policy blocked the installation.", version);
                break;
            default:
                PlanadayUpdatePlugin.onInstallStatus(context, "failure", "install_failed",
                        message == null ? "Android could not install the update." : message, version);
                break;
        }
    }

    @SuppressWarnings("deprecation")
    private static Intent legacyConfirmIntent(Intent intent) {
        return intent.getParcelableExtra(Intent.EXTRA_INTENT);
    }
}
