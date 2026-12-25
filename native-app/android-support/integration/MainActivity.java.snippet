// Parent's generated android/app/src/main/java/net/blkstone/radio/MainActivity.java
package net.blkstone.radio;

import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import com.getcapacitor.BridgeWebViewClient;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final String FILM_FRAME = "https://www.raiplay.it/iframe/video/2025/02/The-Last-Ride---Original-language---Il-Fattore-Umano---Puntata-del-24022025-38b51381-1883-4f67-8904-e637de519f40.html";
    int interfaceBuild;
    @Override protected void load() {
        interfaceBuild = BlackstoneUpdatePlugin.selectInterface(this, bridgeBuilder);
        super.load();
        // Capacitor normally launches an external intent even for subframe navigations.
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request.isForMainFrame()) return super.shouldOverrideUrlLoading(view, request);
                // Only the approved embed can navigate here. Never send child frames to a browser.
                return !FILM_FRAME.equals(request.getUrl().toString());
            }
        });
    }
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BlackstonePlayerPlugin.class);
        registerPlugin(BlackstoneSessionPlugin.class);
        registerPlugin(BlackstoneSharePlugin.class);
        registerPlugin(BlackstoneUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.rgb(25, 27, 27)));
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
            .setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
