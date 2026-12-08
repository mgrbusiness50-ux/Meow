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
        try {
            PluginManager loader = new PluginManager(getAssets());
            List<Class<? extends Plugin>> filteredPlugins = new ArrayList<>();
            for (Class<? extends Plugin> pluginClass : loader.loadPluginClasses()) {
                if (!PushNotificationsPlugin.class.equals(pluginClass)) {
                    filteredPlugins.add(pluginClass);
                }
            }
            filteredPlugins.add(GoogleAuthPlugin.class);
            filteredPlugins.add(MeowPermissionsPlugin.class);
            filteredPlugins.add(SafePushNotificationsPlugin.class);
            bridgeBuilder.setPlugins(filteredPlugins);
        } catch (Exception ex) {
            Log.e("Meow", "Could not safely configure native plugins", ex);
            throw new RuntimeException("Could not safely initialize Meow plugins", ex);
        }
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
