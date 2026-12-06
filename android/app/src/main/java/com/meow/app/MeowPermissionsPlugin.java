package com.meow.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "MeowPermissions",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class MeowPermissionsPlugin extends Plugin {

    private static final String ASKED_PREFS_NAME = "meow_native_permissions_asked";
    private static final String CAPACITOR_PERM_PREFS_NAME = "PluginPermStates";
    private static final String KEY_ASKED_MICROPHONE = "asked_record_audio";
    private static final String KEY_ASKED_NOTIFICATIONS = "asked_post_notifications";

    private boolean hasAskedBefore(Context context, String key) {
        SharedPreferences prefs = context.getSharedPreferences(ASKED_PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(key, false);
    }

    private void markAsked(Context context, String key) {
        SharedPreferences prefs = context.getSharedPreferences(ASKED_PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(key, true).apply();
    }

    private void clearCapacitorDeniedCacheIfGranted(Context context, String androidPermission) {
        SharedPreferences capPrefs = context.getSharedPreferences(CAPACITOR_PERM_PREFS_NAME, Context.MODE_PRIVATE);
        if (capPrefs.contains(androidPermission)) {
            capPrefs.edit().remove(androidPermission).apply();
        }
    }

    private String resolveMicrophoneState() {
        Context context = getContext();
        Activity activity = getActivity();
        if (context == null) {
            return PermissionState.PROMPT.toString();
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            clearCapacitorDeniedCacheIfGranted(context, Manifest.permission.RECORD_AUDIO);
            return PermissionState.GRANTED.toString();
        }
        if (activity != null && ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.RECORD_AUDIO)) {
            return PermissionState.PROMPT_WITH_RATIONALE.toString();
        }
        if (hasAskedBefore(context, KEY_ASKED_MICROPHONE)) {
            PermissionState cached = getPermissionState("microphone");
            if (cached == PermissionState.PROMPT_WITH_RATIONALE) {
                return PermissionState.PROMPT_WITH_RATIONALE.toString();
            }
            return "permanently-denied";
        }
        return PermissionState.PROMPT.toString();
    }

    private String resolveNotificationsState() {
        Context context = getContext();
        Activity activity = getActivity();
        if (context == null) {
            return PermissionState.PROMPT.toString();
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            boolean enabled = NotificationManagerCompat.from(context).areNotificationsEnabled();
            return enabled ? PermissionState.GRANTED.toString() : "permanently-denied";
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            clearCapacitorDeniedCacheIfGranted(context, Manifest.permission.POST_NOTIFICATIONS);
            return PermissionState.GRANTED.toString();
        }
        if (activity != null && ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.POST_NOTIFICATIONS)) {
            return PermissionState.PROMPT_WITH_RATIONALE.toString();
        }
        if (hasAskedBefore(context, KEY_ASKED_NOTIFICATIONS)) {
            PermissionState cached = getPermissionState("notifications");
            if (cached == PermissionState.PROMPT_WITH_RATIONALE) {
                return PermissionState.PROMPT_WITH_RATIONALE.toString();
            }
            return "permanently-denied";
        }
        return PermissionState.PROMPT.toString();
    }

    private JSObject buildStatusResult() {
        String micState = resolveMicrophoneState();
        String notifState = resolveNotificationsState();
        JSObject result = new JSObject();
        result.put("microphone", micState);
        result.put("notifications", notifState);
        result.put("androidApiLevel", Build.VERSION.SDK_INT);
        return result;
    }

    private JSObject buildSinglePermissionResult(String permissionName, String state) {
        boolean granted = PermissionState.GRANTED.toString().equals(state);
        boolean canRequestAgain =
            PermissionState.PROMPT.toString().equals(state) ||
            PermissionState.PROMPT_WITH_RATIONALE.toString().equals(state);
        JSObject result = new JSObject();
        result.put("permission", permissionName);
        result.put("state", state);
        result.put("granted", granted);
        result.put("canRequestAgain", canRequestAgain);
        result.put("permanentlyDenied", "permanently-denied".equals(state));
        result.put("androidApiLevel", Build.VERSION.SDK_INT);
        return result;
    }

    @PluginMethod
    @Override
    public void checkPermissions(PluginCall call) {
        call.resolve(buildStatusResult());
    }

    @PluginMethod
    public void requestMicrophonePermission(PluginCall call) {
        Context context = getContext();
        if (context == null || getActivity() == null) {
            call.reject("Android Activity unavailable.", "activity_unavailable");
            return;
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildSinglePermissionResult("microphone", PermissionState.GRANTED.toString()));
            return;
        }
        String currentState = resolveMicrophoneState();
        if ("permanently-denied".equals(currentState)) {
            call.resolve(buildSinglePermissionResult("microphone", "permanently-denied"));
            return;
        }
        markAsked(context, KEY_ASKED_MICROPHONE);
        requestPermissionForAlias("microphone", call, "handleMicrophonePermissionResult");
    }

    @PermissionCallback
    private void handleMicrophonePermissionResult(PluginCall call) {
        String state = resolveMicrophoneState();
        call.resolve(buildSinglePermissionResult("microphone", state));
    }

    @PluginMethod
    public void requestNotificationsPermission(PluginCall call) {
        Context context = getContext();
        if (context == null || getActivity() == null) {
            call.reject("Android Activity unavailable.", "activity_unavailable");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            boolean enabled = NotificationManagerCompat.from(context).areNotificationsEnabled();
            String state = enabled ? PermissionState.GRANTED.toString() : "permanently-denied";
            call.resolve(buildSinglePermissionResult("notifications", state));
            return;
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildSinglePermissionResult("notifications", PermissionState.GRANTED.toString()));
            return;
        }
        String currentState = resolveNotificationsState();
        if ("permanently-denied".equals(currentState)) {
            call.resolve(buildSinglePermissionResult("notifications", "permanently-denied"));
            return;
        }
        markAsked(context, KEY_ASKED_NOTIFICATIONS);
        requestPermissionForAlias("notifications", call, "handleNotificationsPermissionResult");
    }

    @PermissionCallback
    private void handleNotificationsPermissionResult(PluginCall call) {
        String state = resolveNotificationsState();
        call.resolve(buildSinglePermissionResult("notifications", state));
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(new JSObject().put("opened", false));
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            Uri uri = Uri.fromParts("package", activity.getPackageName(), null);
            intent.setData(uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception ex) {
            call.resolve(new JSObject().put("opened", false));
        }
    }
}
