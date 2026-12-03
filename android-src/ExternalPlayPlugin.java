// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
package com.wessage.salinkstation;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

// Hands games to emulator apps installed on the phone (Citron for Switch, Dolphin for GameCube and Wii).
// Games are picked with Android's file picker and stay where they are; only a link to the file is kept,
// and that link is passed to the emulator with read access when the game is played.
@CapacitorPlugin(name = "ExternalPlay")
public class ExternalPlayPlugin extends Plugin {

    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray files = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int n = 0; n < clip.getItemCount(); n++) add(files, clip.getItemAt(n).getUri());
            } else if (data.getData() != null) {
                add(files, data.getData());
            }
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        call.resolve(ret);
    }

    private void add(JSArray files, Uri uri) {
        // keep read access after the phone restarts
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception e) {
            // some file providers don't offer lasting access; the link still works until restart
        }
        String name = uri.getLastPathSegment();
        long size = -1;
        try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int si = c.getColumnIndex(OpenableColumns.SIZE);
                if (ni >= 0) name = c.getString(ni);
                if (si >= 0 && !c.isNull(si)) size = c.getLong(si);
            }
        } catch (Exception e) {
            // name and size are only for display
        }
        JSObject f = new JSObject();
        f.put("uri", uri.toString());
        f.put("name", name);
        f.put("size", size);
        files.put(f);
    }

    @PluginMethod
    public void installed(PluginCall call) {
        JSArray pkgs = call.getArray("packages");
        JSArray found = new JSArray();
        PackageManager pm = getContext().getPackageManager();
        if (pkgs != null) {
            for (int n = 0; n < pkgs.length(); n++) {
                String p = pkgs.optString(n, null);
                if (p == null) continue;
                try {
                    pm.getPackageInfo(p, 0);
                    found.put(p);
                } catch (PackageManager.NameNotFoundException e) {
                    // not installed
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("packages", found);
        call.resolve(ret);
    }

    // targets: [{ package, activity?, action?, category?, extra?, type? }], tried in order until one starts
    @PluginMethod
    public void launch(PluginCall call) {
        String uri = call.getString("uri");
        JSArray targets = call.getArray("targets");
        if (targets == null) { call.reject("no targets"); return; }
        for (int n = 0; n < targets.length(); n++) {
            JSONObject t = targets.optJSONObject(n);
            if (t == null) continue;
            String pkg = t.optString("package", "");
            if (pkg.isEmpty()) continue;
            Intent i = new Intent(t.optString("action", Intent.ACTION_VIEW));
            if (t.has("activity")) i.setComponent(new ComponentName(pkg, t.optString("activity")));
            else i.setPackage(pkg);
            if (t.has("category")) i.addCategory(t.optString("category"));
            if (uri != null) {
                Uri u = Uri.parse(uri);
                if (t.has("extra")) i.putExtra(t.optString("extra"), uri);
                else i.setDataAndType(u, t.optString("type", "application/octet-stream"));
                i.setClipData(ClipData.newRawUri("game", u));
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            try {
                getActivity().startActivity(i);
                JSObject ret = new JSObject();
                ret.put("package", pkg);
                call.resolve(ret);
                return;
            } catch (ActivityNotFoundException | SecurityException e) {
                // not installed, or this version takes games another way: try the next target
            }
        }
        call.reject("not installed");
    }

    @PluginMethod
    public void open(PluginCall call) {
        String pkg = call.getString("package");
        Intent i = pkg == null ? null : getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) { call.reject("not installed"); return; }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getActivity().startActivity(i);
        call.resolve();
    }
}
