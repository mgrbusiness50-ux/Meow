package com.meow.app;
import android.os.Bundle;
import android.util.Log;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginManager;
import java.util.ArrayList;
import java.util.List;
public class MainActivity extends BridgeActivity {
    private MeowWebChromeClient meowWebChromeClient;
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        MeowPermissionsPlugin.ensureNotificationChannels(this);
        if (getBridge() != null && getBridge().getWebView() != null) {
            meowWebChromeClient = new MeowWebChromeClient(getBridge());
            getBridge().getWebView().setWebChromeClient(meowWebChromeClient);
        }
    }
    @Override
    protected void load() {
        List<Class<? extends Plugin>> filteredPlugins = new ArrayList<>();
        try {
            PluginManager loader = new PluginManager(getAssets());
            for (Class<? extends Plugin> pluginClass : loader.loadPluginClasses()) {
                if (
                    !PushNotificationsPlugin.class.equals(pluginClass) &&
                    !GoogleAuthPlugin.class.equals(pluginClass) &&
                    !MeowPermissionsPlugin.class.equals(pluginClass) &&
                    !MeowMediaPlugin.class.equals(pluginClass) &&
                    !SafePushNotificationsPlugin.class.equals(pluginClass) &&
                    !filteredPlugins.contains(pluginClass)
                ) {
                    filteredPlugins.add(pluginClass);
                }
            }
        } catch (Exception ex) {
            Log.e("Meow", "Could not load Capacitor plugin list from assets; continuing with core Meow plugins", ex);
        }
        filteredPlugins.add(GoogleAuthPlugin.class);
        filteredPlugins.add(MeowPermissionsPlugin.class);
        filteredPlugins.add(MeowMediaPlugin.class);
        filteredPlugins.add(SafePushNotificationsPlugin.class);
        bridgeBuilder.setPlugins(filteredPlugins);
        super.load();
    }
    @Override
    public void onDestroy() {
        if (meowWebChromeClient != null) {
            meowWebChromeClient.destroy();
            meowWebChromeClient = null;
        }
        super.onDestroy();
    }
}
