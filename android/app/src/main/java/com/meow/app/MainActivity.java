package com.meow.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private MeowWebChromeClient meowWebChromeClient;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GoogleAuthPlugin.class);
        registerPlugin(MeowPermissionsPlugin.class);
        super.onCreate(savedInstanceState);
        MeowPermissionsPlugin.ensureNotificationChannels(this);
        if (getBridge() != null && getBridge().getWebView() != null) {
            meowWebChromeClient = new MeowWebChromeClient(getBridge());
            getBridge().getWebView().setWebChromeClient(meowWebChromeClient);
        }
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
