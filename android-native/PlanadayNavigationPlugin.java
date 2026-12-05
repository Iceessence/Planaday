package com.dayplana.planner;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Prompt 2.1 (NAV-02): Android system Back through the activity's OnBackPressedDispatcher, which is what predictive
 * Back (Android 13+, on by default for apps targeting Android 16 and later) delivers to.
 *
 * The callback is enabled only while the web app reports that it has something to go back from (an open dialog,
 * sheet or menu, an editor, a nested screen or module history). Then a Back press is sent to the web app as
 * "backPressed", which takes exactly one step. While it is disabled, the system performs its normal root behavior
 * with the predictive back-to-home animation. No edge-swipe detection of our own is involved.
 */
@CapacitorPlugin(name = "PlanadayNavigation")
public class PlanadayNavigationPlugin extends Plugin {
    private OnBackPressedCallback callback;

    @Override
    public void load() {
        AppCompatActivity activity = getActivity();
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            callback = new OnBackPressedCallback(false) {
                @Override
                public void handleOnBackPressed() {
                    JSObject event = new JSObject();
                    event.put("at", System.currentTimeMillis());
                    notifyListeners("backPressed", event);
                }
            };
            activity.getOnBackPressedDispatcher().addCallback(activity, callback);
        });
    }

    @PluginMethod
    public void setBackHandling(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject("No activity");
            return;
        }
        activity.runOnUiThread(() -> {
            if (callback != null) callback.setEnabled(enabled);
            JSObject result = new JSObject();
            result.put("enabled", callback != null && callback.isEnabled());
            call.resolve(result);
        });
    }

    /** Hands a Back press to the system's default behavior after the web app found nothing to go back from. */
    @PluginMethod
    public void performSystemBack(PluginCall call) {
        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject("No activity");
            return;
        }
        activity.runOnUiThread(() -> {
            if (callback != null) callback.setEnabled(false);
            activity.getOnBackPressedDispatcher().onBackPressed();
            call.resolve();
        });
    }
}
