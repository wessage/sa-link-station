// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
package com.wessage.salinkstation;

import android.os.Build;
import android.os.Bundle;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

// Copied over Capacitor's default MainActivity during the build (see .github/workflows/build.yml).
// Requests made by the service worker (www/sw.js) are answered from the files built into the app,
// the same way the page's own requests are. That lets downloaded updates sit on top of the built-in copy.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ExternalPlayPlugin.class); // hands games to emulator apps on the phone
        registerPlugin(SaLinkOsPlugin.class); // plays games on SA LINK OS, the built-in emulation engine
        registerPlugin(AppUpdatePlugin.class); // installs new versions of the app from inside it
        // an error that would close the app is written down first, and shown the next time it opens
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try (java.io.FileOutputStream f = new java.io.FileOutputStream(new java.io.File(getFilesDir(), "app-crash.txt"))) {
                java.io.StringWriter sw = new java.io.StringWriter();
                e.printStackTrace(new java.io.PrintWriter(sw));
                String trace = sw.toString();
                f.write(("E SA LINK STATION closed: " + (trace.length() > 3000 ? trace.substring(0, 3000) : trace)).getBytes("UTF-8"));
            } catch (Exception x) { /* nothing to add */ }
            if (prev != null) prev.uncaughtException(t, e);
        });
        super.onCreate(savedInstanceState);
        // Android can end the page's drawing process when memory runs low (a big game starting, say). Capacitor
        // would then close the whole app; instead the page is loaded again.
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                runOnUiThread(() -> recreate());
                return true;
            }
        });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                        try {
                            return getBridge().getLocalServer().shouldInterceptRequest(request);
                        } catch (Exception e) {
                            return null;
                        }
                    }
                });
            } catch (Exception e) {
                // No service worker support: the app still runs offline from its built-in files.
            }
        }
    }
}
