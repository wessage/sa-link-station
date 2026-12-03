// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
package com.wessage.salinkstation;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Installs a new version of SA LINK STATION from inside the app (www/js/offline.js): it downloads the APK
 * straight into Android's package installer and hands it over. Android asks once for permission to install
 * from SA LINK STATION, and may ask to confirm an update; from Android 12 on, later updates can install
 * without asking. The app closes while Android replaces it.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static final String TAG = "SALINK-update";
    private static final String ACTION = "com.wessage.salinkstation.UPDATE_STATUS";
    private volatile boolean busy;
    private BroadcastReceiver receiver;

    private boolean allowed() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", allowed());
        call.resolve(r);
    }

    /** Opens Android's "Install unknown apps" switch for SA LINK STATION. */
    @PluginMethod
    public void allowInstalls(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn’t open the setting");
        }
    }

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        if (url == null) { call.reject("No download address"); return; }
        if (!allowed()) { call.reject("Allow installing first", "permission"); return; }
        if (busy) { call.reject("An update is already downloading"); return; }
        busy = true;
        call.setKeepAlive(true);
        new Thread(() -> run(call, url), "salink-update").start();
    }

    private void progress(long done, long total) {
        JSObject p = new JSObject();
        p.put("bytes", done);
        p.put("total", total);
        notifyListeners("progress", p);
    }

    private void run(PluginCall call, String url) {
        PackageInstaller pi = getContext().getPackageManager().getPackageInstaller();
        PackageInstaller.Session session = null;
        int id = -1;
        try {
            for (PackageInstaller.SessionInfo s : pi.getMySessions()) { // a download that never finished
                try { pi.abandonSession(s.getSessionId()); } catch (Exception e) { /* already gone */ }
            }
            HttpURLConnection c = null;
            String at = url;
            for (int hops = 0; hops < 6; hops++) { // GitHub sends the download to its file servers
                c = (HttpURLConnection) new URL(at).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(20000);
                c.setReadTimeout(30000);
                c.setRequestProperty("User-Agent", "SA-LINK-STATION");
                int code = c.getResponseCode();
                if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                    at = new URL(new URL(at), c.getHeaderField("Location")).toString();
                    c.disconnect();
                    continue;
                }
                if (code != 200) throw new Exception("The download server answered " + code);
                break;
            }
            long total = c.getContentLengthLong();

            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(getContext().getPackageName());
            if (total > 0) params.setSize(total);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            id = pi.createSession(params);
            session = pi.openSession(id);

            long done = 0, last = 0;
            byte[] buf = new byte[1 << 16];
            try (InputStream in = c.getInputStream(); OutputStream out = session.openWrite("base.apk", 0, total > 0 ? total : -1)) {
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    done += n;
                    if (done - last > 1 << 20) { last = done; progress(done, total); }
                }
                session.fsync(out);
            }
            progress(done, total);
            if (total > 0 && done != total) throw new Exception("The download stopped early");

            JSObject r = new JSObject();
            r.put("status", "installing");
            notifyListeners("status", r);
            listen(call);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            Intent back = new Intent(ACTION).setPackage(getContext().getPackageName());
            PendingIntent pend = PendingIntent.getBroadcast(getContext(), id, back, flags);
            session.commit(pend.getIntentSender());
            session.close();
            // Android now installs it; SA LINK STATION closes when the new version replaces it
        } catch (Exception e) {
            Log.e(TAG, "update", e);
            if (session != null) { try { session.abandon(); } catch (Exception x) { /* gone */ } }
            busy = false;
            call.setKeepAlive(false);
            call.reject(e.getMessage() != null ? e.getMessage() : "The update couldn’t download");
        }
    }

    /** Android reports back: it needs the person to confirm, or the install failed. */
    private void listen(PluginCall call) {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirm != null) {
                        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        try { ctx.startActivity(confirm); } catch (Exception e) { Log.e(TAG, "confirm", e); }
                    }
                    JSObject r = new JSObject();
                    r.put("status", "confirm");
                    notifyListeners("status", r);
                    return;
                }
                busy = false;
                JSObject r = new JSObject();
                if (status == PackageInstaller.STATUS_SUCCESS) {
                    r.put("status", "done");
                    notifyListeners("status", r);
                    call.setKeepAlive(false);
                    call.resolve(r);
                } else {
                    String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    r.put("status", status == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelled" : "failed");
                    r.put("message", msg == null ? "" : msg);
                    notifyListeners("status", r);
                    call.setKeepAlive(false);
                    call.resolve(r);
                }
            }
        };
        IntentFilter f = new IntentFilter(ACTION);
        if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
        else getContext().registerReceiver(receiver, f);
    }
}
