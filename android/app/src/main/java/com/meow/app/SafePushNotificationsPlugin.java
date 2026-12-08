package com.meow.app;

import android.Manifest;
import android.content.Context;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.lang.reflect.Method;
import java.util.List;

/**
 * Crash-safe wrapper around Capacitor's PushNotificationsPlugin.
 *
 * Capacitor's Bridge rethrows any uncaught plugin RuntimeException on its background
 * HandlerThread, crashing the entire Android app process. Without google-services.json,
 * FirebaseApp is never initialized and PushNotificationsPlugin.register()/unregister()
 * call FirebaseMessaging.getInstance(), throwing an uncaught IllegalStateException.
 *
 * This wrapper keeps full FCM behavior when google-services.json is configured and
 * rejects/no-ops cleanly in JS when FirebaseApp is not initialized.
 */
@CapacitorPlugin(
    name = "PushNotifications",
    permissions = @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "receive")
)
public class SafePushNotificationsPlugin extends PushNotificationsPlugin {

    private static final String LOG_TAG = "MeowSafePush";

    public static boolean isFirebaseMessagingConfigured(Context context) {
        if (context == null) {
            return false;
        }
        try {
            String packageName = context.getPackageName();
            int appIdRes = context.getResources().getIdentifier("google_app_id", "string", packageName);
            int senderIdRes = context.getResources().getIdentifier("gcm_defaultSenderId", "string", packageName);
            if (appIdRes == 0 || senderIdRes == 0) {
                return false;
            }
            String appId = context.getString(appIdRes);
            String senderId = context.getString(senderIdRes);
            if (appId == null || appId.trim().isEmpty() || senderId == null || senderId.trim().isEmpty()) {
                return false;
            }

            Class<?> firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp");
            Method getAppsMethod = firebaseAppClass.getMethod("getApps", Context.class);
            Object appsObj = getAppsMethod.invoke(null, context.getApplicationContext());
            return (appsObj instanceof List<?>) && !((List<?>) appsObj).isEmpty();
        } catch (Throwable err) {
            Logger.warn(LOG_TAG, "FirebaseApp readiness check returned false: " + err.getMessage());
            return false;
        }
    }

    @Override
    public void load() {
        try {
            super.load();
        } catch (Throwable err) {
            Logger.warn(LOG_TAG, "Safe push load fallback: " + err.getMessage());
        }
    }

    @PluginMethod
    public void isConfigured(PluginCall call) {
        boolean configured = isFirebaseMessagingConfigured(getContext());
        JSObject result = new JSObject();
        result.put("configured", configured);
        call.resolve(result);
    }

    @PluginMethod
    @Override
    public void register(PluginCall call) {
        if (!isFirebaseMessagingConfigured(getContext())) {
            Logger.warn(LOG_TAG, "Skipping FCM register(): google-services.json / FirebaseApp not configured.");
            call.reject("Firebase Cloud Messaging is not configured yet (missing google-services.json).", "fcm_unconfigured");
            return;
        }
        try {
            super.register(call);
        } catch (Throwable err) {
            Logger.warn(LOG_TAG, "FCM register() prevented native crash: " + err.getMessage());
            call.reject("Firebase Cloud Messaging registration unavailable.", "fcm_register_failed");
        }
    }

    @PluginMethod
    @Override
    public void unregister(PluginCall call) {
        if (!isFirebaseMessagingConfigured(getContext())) {
            call.resolve();
            return;
        }
        try {
            super.unregister(call);
        } catch (Throwable err) {
            Logger.warn(LOG_TAG, "FCM unregister() prevented native crash: " + err.getMessage());
            call.resolve();
        }
    }
}
