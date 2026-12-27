package com.meow.app;

import android.Manifest;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.google.firebase.messaging.RemoteMessage;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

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

    private volatile boolean fgNotificationsEnabled = true;
    private volatile String activeForegroundConversationId = null;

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
    public void setForegroundContext(PluginCall call) {
        Boolean enabled = call.getBoolean("notificationsEnabled", true);
        String convId = call.getString("activeConversationId");
        fgNotificationsEnabled = enabled == null || enabled;
        activeForegroundConversationId = (convId != null && !convId.trim().isEmpty()) ? convId.trim() : null;
        call.resolve();
    }

    @PluginMethod
    @Override
    public void checkPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            Context context = getContext();
            boolean enabled = context != null && NotificationManagerCompat.from(context).areNotificationsEnabled();
            JSObject result = new JSObject();
            result.put("receive", enabled ? "granted" : "denied");
            call.resolve(result);
            return;
        }
        super.checkPermissions(call);
    }

    @PluginMethod
    @Override
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            Context context = getContext();
            boolean enabled = context != null && NotificationManagerCompat.from(context).areNotificationsEnabled();
            JSObject result = new JSObject();
            result.put("receive", enabled ? "granted" : "denied");
            call.resolve(result);
            return;
        }
        super.requestPermissions(call);
    }

    @Override
    public void fireNotification(RemoteMessage remoteMessage) {
        if (remoteMessage == null) {
            return;
        }
        try {
            Map<String, String> payloadData = remoteMessage.getData();
            String msgType = payloadData != null ? payloadData.get("type") : null;
            String convId = payloadData != null ? payloadData.get("targetConversationId") : null;
            if ((convId == null || convId.trim().isEmpty()) && payloadData != null) {
                convId = payloadData.get("target_conversation_id");
            }

            String activeConv = activeForegroundConversationId;
            boolean sameOpenConversation =
                "new_message".equals(msgType) &&
                activeConv != null &&
                convId != null &&
                activeConv.equals(convId.trim());

            if (!fgNotificationsEnabled || sameOpenConversation) {
                // Deliver JS foreground event so chat syncs immediately, while suppressing native heads-up banner.
                JSObject remoteMessageData = new JSObject();
                JSObject data = new JSObject();
                remoteMessageData.put("id", remoteMessage.getMessageId());
                if (payloadData != null) {
                    for (Map.Entry<String, String> entry : payloadData.entrySet()) {
                        data.put(entry.getKey(), entry.getValue());
                    }
                }
                remoteMessageData.put("data", data);

                RemoteMessage.Notification notification = remoteMessage.getNotification();
                if (notification != null) {
                    remoteMessageData.put("title", notification.getTitle());
                    remoteMessageData.put("body", notification.getBody());
                    remoteMessageData.put("click_action", notification.getClickAction());
                    Uri link = notification.getLink();
                    if (link != null) {
                        remoteMessageData.put("link", link.toString());
                    }
                }

                notifyListeners("pushNotificationReceived", remoteMessageData, true);
                return;
            }
        } catch (Throwable err) {
            Logger.warn(LOG_TAG, "Foreground push check fallback: " + err.getMessage());
        }

        super.fireNotification(remoteMessage);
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
