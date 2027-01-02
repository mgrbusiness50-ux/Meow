package com.meow.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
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
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications"),
        @Permission(strings = { Manifest.permission.ACCESS_COARSE_LOCATION }, alias = "location_coarse"),
        @Permission(strings = { Manifest.permission.ACCESS_FINE_LOCATION }, alias = "location_fine")
    }
)
public class MeowPermissionsPlugin extends Plugin {

    public static final String CHANNEL_GENERAL_ID = "meow_general";
    public static final String CHANNEL_MESSAGES_ID = "meow_messages";
    public static final String CHANNEL_NOTIFICATIONS_ID = "meow_notifications";

    private static final String LOG_TAG = "MeowPermissions";
    private static final String ASKED_PREFS_NAME = "meow_native_permissions_asked";
    private static final String CAPACITOR_PERM_PREFS_NAME = "PluginPermStates";
    private static final String KEY_ASKED_MICROPHONE = "asked_record_audio";
    private static final String KEY_ASKED_NOTIFICATIONS = "asked_post_notifications";
    private static final String KEY_ASKED_LOCATION_COARSE = "asked_location_coarse";
    private static final String KEY_ASKED_LOCATION_FINE = "asked_location_fine";

    @Override
    public void load() {
        super.load();
        ensureNotificationChannels(getContext());
    }

    private static void createChannelSafely(NotificationManager manager, NotificationChannel channel) {
        try {
            manager.createNotificationChannel(channel);
        } catch (Exception err) {
            Log.w(
                LOG_TAG,
                "Failed to create notification channel '" +
                    channel.getId() +
                    "' (API " +
                    Build.VERSION.SDK_INT +
                    "): " +
                    err.getClass().getSimpleName() +
                    ": " +
                    err.getMessage()
            );
        }
    }

    public static void ensureNotificationChannels(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        try {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) {
                Log.w(LOG_TAG, "NotificationManager unavailable (API " + Build.VERSION.SDK_INT + "); channels not created.");
                return;
            }
            NotificationChannel generalChannel = new NotificationChannel(
                CHANNEL_GENERAL_ID,
                "إشعارات Meow العامة",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            generalChannel.setDescription("تنبيهات التزاوج والتبني والنشاط داخل تطبيق Meow");

            NotificationChannel messagesChannel = new NotificationChannel(
                CHANNEL_MESSAGES_ID,
                "الرسائل وطلبات التواصل",
                NotificationManager.IMPORTANCE_HIGH
            );
            messagesChannel.setDescription("إشعارات الرسائل الصوتية والنصية وطلبات التواصل");
            messagesChannel.enableVibration(true);

            NotificationChannel fcmNotificationsChannel = new NotificationChannel(
                CHANNEL_NOTIFICATIONS_ID,
                "تنبيهات Meow الفورية",
                NotificationManager.IMPORTANCE_HIGH
            );
            fcmNotificationsChannel.setDescription("إشعارات الرسائل وطلبات التواصل والموافقات الخارجية عبر FCM");
            fcmNotificationsChannel.enableVibration(true);

            createChannelSafely(manager, generalChannel);
            createChannelSafely(manager, messagesChannel);
            createChannelSafely(manager, fcmNotificationsChannel);
        } catch (Exception err) {
            Log.w(
                LOG_TAG,
                "Failed to initialize notification channels (API " +
                    Build.VERSION.SDK_INT +
                    "): " +
                    err.getClass().getSimpleName() +
                    ": " +
                    err.getMessage()
            );
        }
    }

    private boolean hasAskedBefore(Context context, String key) {
        SharedPreferences prefs = context.getSharedPreferences(ASKED_PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(key, false);
    }

    private void markAsked(Context context, String key) {
        SharedPreferences prefs = context.getSharedPreferences(ASKED_PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(key, true).apply();
    }

    private void clearAsked(Context context, String key) {
        SharedPreferences prefs = context.getSharedPreferences(ASKED_PREFS_NAME, Context.MODE_PRIVATE);
        if (prefs.contains(key)) {
            prefs.edit().remove(key).apply();
        }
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
            // Clear asked flag on grant so Android 11+ "Only this time" expiration won't read as permanently denied
            clearAsked(context, KEY_ASKED_MICROPHONE);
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
            clearAsked(context, KEY_ASKED_NOTIFICATIONS);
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

    private String resolveCoarseLocationState() {
        Context context = getContext();
        Activity activity = getActivity();
        if (context == null) {
            return PermissionState.PROMPT.toString();
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            clearCapacitorDeniedCacheIfGranted(context, Manifest.permission.ACCESS_COARSE_LOCATION);
            clearAsked(context, KEY_ASKED_LOCATION_COARSE);
            return PermissionState.GRANTED.toString();
        }
        if (activity != null && ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.ACCESS_COARSE_LOCATION)) {
            return PermissionState.PROMPT_WITH_RATIONALE.toString();
        }
        // No rationale means "never asked" until our own request history confirms a prior denial.
        return hasAskedBefore(context, KEY_ASKED_LOCATION_COARSE)
            ? "permanently-denied"
            : PermissionState.PROMPT.toString();
    }

    private String resolveFineLocationState() {
        Context context = getContext();
        Activity activity = getActivity();
        if (context == null) {
            return PermissionState.PROMPT.toString();
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            clearCapacitorDeniedCacheIfGranted(context, Manifest.permission.ACCESS_FINE_LOCATION);
            clearAsked(context, KEY_ASKED_LOCATION_FINE);
            return PermissionState.GRANTED.toString();
        }
        if (activity != null && ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.ACCESS_FINE_LOCATION)) {
            return PermissionState.PROMPT_WITH_RATIONALE.toString();
        }
        return hasAskedBefore(context, KEY_ASKED_LOCATION_FINE)
            ? "permanently-denied"
            : PermissionState.PROMPT.toString();
    }

    private JSObject buildStatusResult() {
        Context context = getContext();
        String micState = resolveMicrophoneState();
        String notifState = resolveNotificationsState();
        String coarseState = resolveCoarseLocationState();
        String fineState = resolveFineLocationState();
        JSObject result = new JSObject();
        result.put("microphone", micState);
        result.put("notifications", notifState);
        result.put("locationCoarse", coarseState);
        result.put("locationFine", fineState);
        // Keep backward-compatible "location" field as combined state
        result.put("location", (PermissionState.GRANTED.toString().equals(coarseState) || PermissionState.GRANTED.toString().equals(fineState)) ? PermissionState.GRANTED.toString() : coarseState);
        result.put("askedMicrophone", context != null && hasAskedBefore(context, KEY_ASKED_MICROPHONE));
        result.put("askedNotifications", context != null && hasAskedBefore(context, KEY_ASKED_NOTIFICATIONS));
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

    /**
     * Explicit verification triggered by user after visiting App Settings.
     * Allows Android to display the system dialog if the user switched Settings to "Ask every time",
     * or resolves immediately as permanently-denied if still blocked in Settings.
     */
    @PluginMethod
    public void recheckAfterSettings(PluginCall call) {
        Context context = getContext();
        if (context == null || getActivity() == null) {
            call.reject("Android Activity unavailable.", "activity_unavailable");
            return;
        }
        String permission = call.getString("permission", "microphone");
        if ("notifications".equals(permission)) {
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
            clearCapacitorDeniedCacheIfGranted(context, Manifest.permission.POST_NOTIFICATIONS);
            markAsked(context, KEY_ASKED_NOTIFICATIONS);
            requestPermissionForAlias("notifications", call, "handleNotificationsPermissionResult");
            return;
        }

        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildSinglePermissionResult("microphone", PermissionState.GRANTED.toString()));
            return;
        }
        clearCapacitorDeniedCacheIfGranted(context, Manifest.permission.RECORD_AUDIO);
        markAsked(context, KEY_ASKED_MICROPHONE);
        requestPermissionForAlias("microphone", call, "handleMicrophonePermissionResult");
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(new JSObject().put("opened", false));
            return;
        }
        String permission = call.getString("permission", "");
        if ("notifications".equals(permission) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ensureNotificationChannels(activity);
            try {
                Intent notifIntent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                notifIntent.putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName());
                notifIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(notifIntent);
                call.resolve(new JSObject().put("opened", true).put("screen", "notification_settings"));
                return;
            } catch (Exception ignored) {
                // Fall back to App Details settings below
            }
        }
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            Uri uri = Uri.fromParts("package", activity.getPackageName(), null);
            intent.setData(uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            call.resolve(new JSObject().put("opened", true).put("screen", "app_details"));
        } catch (Exception ex) {
            call.resolve(new JSObject().put("opened", false));
        }
    }

    @PluginMethod
    public void requestCoarseLocationPermission(PluginCall call) {
        Context context = getContext();
        if (context == null || getActivity() == null) {
            call.reject("Android Activity unavailable.", "activity_unavailable");
            return;
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildSinglePermissionResult("location_coarse", PermissionState.GRANTED.toString()));
            return;
        }
        String currentState = resolveCoarseLocationState();
        if ("permanently-denied".equals(currentState)) {
            call.resolve(buildSinglePermissionResult("location_coarse", "permanently-denied"));
            return;
        }
        markAsked(context, KEY_ASKED_LOCATION_COARSE);
        requestPermissionForAlias("location_coarse", call, "handleCoarseLocationPermissionResult");
    }

    @PluginMethod
    public void requestFineLocationPermission(PluginCall call) {
        Context context = getContext();
        if (context == null || getActivity() == null) {
            call.reject("Android Activity unavailable.", "activity_unavailable");
            return;
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildSinglePermissionResult("location_fine", PermissionState.GRANTED.toString()));
            return;
        }
        String currentState = resolveFineLocationState();
        if ("permanently-denied".equals(currentState)) {
            call.resolve(buildSinglePermissionResult("location_fine", "permanently-denied"));
            return;
        }
        markAsked(context, KEY_ASKED_LOCATION_FINE);
        requestPermissionForAlias("location_fine", call, "handleFineLocationPermissionResult");
    }

    @PermissionCallback
    private void handleCoarseLocationPermissionResult(PluginCall call) {
        String state = resolveCoarseLocationState();
        if (PermissionState.GRANTED.toString().equals(state)) {
            clearAsked(getContext(), KEY_ASKED_LOCATION_COARSE);
        }
        call.resolve(buildSinglePermissionResult("location_coarse", state));
    }

    @PermissionCallback
    private void handleFineLocationPermissionResult(PluginCall call) {
        String state = resolveFineLocationState();
        if (PermissionState.GRANTED.toString().equals(state)) {
            clearAsked(getContext(), KEY_ASKED_LOCATION_FINE);
        }
        call.resolve(buildSinglePermissionResult("location_fine", state));
    }
}
