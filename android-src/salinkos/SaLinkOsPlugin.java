// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
package com.wessage.salinkstation;

import android.app.Activity;
import android.content.Intent;
import android.view.Display;
import android.view.Window;
import android.view.WindowManager;
import android.os.Build;
import android.os.Process;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * SA LINK OS from the app's pages (www/js/salinkos.js): which emulators are built in, and playing a game
 * on one of them (SaLinkOsActivity). The emulators come from assets/os/cores.json, written by the build.
 */
@CapacitorPlugin(name = "SaLinkOs")
public class SaLinkOsPlugin extends Plugin {

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        boolean is64 = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? Process.is64Bit() : false;
        r.put("abi64", is64);
        r.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        JSArray cores = new JSArray();
        try (InputStream in = getContext().getAssets().open("os/cores.json")) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            JSONArray list = new JSONArray(b.toString("UTF-8"));
            for (int i = 0; i < list.length(); i++) cores.put(list.getJSONObject(i));
        } catch (Exception e) {
            // built without SA LINK OS emulators
        }
        r.put("cores", cores);
        r.put("unpack", true);      // the game screen unpacks .zip, .7z and .rar games itself
        r.put("systemFiles", true); // system files go in with systemNeeds/systemChunk, not inside play()
        // Vulkan 1.0.3 or later: emulators may draw with it (Android 7+)
        boolean vk = false;
        try { vk = android.os.Build.VERSION.SDK_INT >= 24 && getContext().getPackageManager().hasSystemFeature("android.hardware.vulkan.version", 0x400003); } catch (Exception e) { /* no */ }
        r.put("vulkan", vk);
        call.resolve(r);
    }

    @PluginMethod
    public void play(PluginCall call) {
        String uri = call.getString("uri");
        String path = call.getString("path");
        String core = call.getString("core");
        if ((uri == null && path == null) || core == null) { call.reject("A game and an emulator are needed"); return; }
        String lib = null;
        JSONArray sys = new JSONArray();
        try (InputStream in = getContext().getAssets().open("os/cores.json")) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            JSONArray list = new JSONArray(b.toString("UTF-8"));
            for (int i = 0; i < list.length(); i++) {
                JSONObject c = list.getJSONObject(i);
                if (core.equals(c.optString("core"))) { lib = c.optString("lib"); sys = c.optJSONArray("sys") != null ? c.optJSONArray("sys") : sys; }
            }
        } catch (Exception e) { /* handled below */ }
        if (lib == null) { call.reject("This emulator isn’t built into this version of the app"); return; }

        // system files (BIOS) from Setup go where the emulator looks for them. The app sends them beforehand
        // with systemChunk; older pages sent them here, which only works for small files, because Android
        // keeps a copy of this call while the game plays and can't hold a large one.
        File sysDir = sysDir();
        try {
            String top = sysDir.getCanonicalPath() + File.separator;
            JSArray bios = call.getArray("bios", new JSArray());
            for (int i = 0; i < bios.length(); i++) {
                JSONObject f = bios.getJSONObject(i);
                File out = new File(sysDir, f.getString("path"));
                if (!out.getCanonicalPath().startsWith(top)) continue;
                out.getParentFile().mkdirs();
                try (FileOutputStream os = new FileOutputStream(out)) { os.write(Base64.decode(f.getString("data"), Base64.DEFAULT)); }
            }
        } catch (Exception e) {
            call.reject("Couldn’t copy the system files: " + e.getMessage());
            return;
        }

        Intent i = new Intent(getContext(), SaLinkOsActivity.class);
        if (uri != null) i.putExtra("uri", uri);
        if (path != null) i.putExtra("path", path);
        i.putExtra("core", lib);
        i.putExtra("name", call.getString("name", ""));
        i.putExtra("console", call.getString("console", ""));
        i.putExtra("title", call.getString("title", "Game"));
        i.putExtra("gameId", call.getString("gameId", "game"));
        i.putExtra("engine", call.getString("engine", "SA LINK OS"));
        i.putExtra("prefs", call.getString("prefs", "{}"));
        i.putExtra("resume", Boolean.TRUE.equals(call.getBoolean("resume", false)));
        i.putExtra("graphics", call.getString("graphics", "auto"));
        i.putExtra("unzip", Boolean.TRUE.equals(call.getBoolean("unzip", false)));
        i.putExtra("vulkan", Boolean.TRUE.equals(call.getBoolean("vulkan", false)));
        try {
            JSArray ex = call.getArray("exts", new JSArray());
            String[] e = new String[ex.length()];
            for (int n = 0; n < e.length; n++) e[n] = ex.getString(n);
            i.putExtra("exts", e);
        } catch (Exception e) { /* any file */ }
        String[] zips = new String[sys.length()];
        for (int n = 0; n < zips.length; n++) zips[n] = sys.optString(n);
        i.putExtra("sys", zips);
        try {
            JSArray opts = call.getArray("options", new JSArray());
            String[] o = new String[opts.length()];
            for (int n = 0; n < o.length; n++) o[n] = opts.getString(n);
            i.putExtra("options", o);
        } catch (Exception e) { /* no options */ }
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, i, "played");
    }

    @ActivityCallback
    private void played(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        Intent d = result.getData();
        r.put("done", result.getResultCode() == android.app.Activity.RESULT_OK);
        if (d != null) {
            r.put("playedMs", d.getLongExtra("playedMs", 0));
            r.put("saved", d.getBooleanExtra("saved", false));
            if (d.hasExtra("thumb")) r.put("thumb", d.getStringExtra("thumb"));
            if (d.hasExtra("error")) r.put("error", d.getStringExtra("error"));
            if (d.hasExtra("graphics")) r.put("graphics", d.getStringExtra("graphics"));
        }
        call.resolve(r);
    }

    /**
     * Games run at 60 (or 50) frames a second. On a 120 or 144 Hz screen everything is drawn more than twice
     * as often as the game changes, which only makes the phone warm, so while a game plays the screen is
     * asked to run at the game's own rate. 0 hands the choice back to Android.
     */
    static void preferRefreshRate(Activity a, float hz) {
        if (a == null) return;
        a.runOnUiThread(() -> {
            try {
                Window w = a.getWindow();
                WindowManager.LayoutParams lp = w.getAttributes();
                if (hz <= 0) {
                    lp.preferredDisplayModeId = 0;
                    lp.preferredRefreshRate = 0;
                } else {
                    Display d = Build.VERSION.SDK_INT >= 30 ? a.getDisplay() : a.getWindowManager().getDefaultDisplay();
                    Display.Mode cur = d.getMode(), best = null;
                    float bestScore = Float.MAX_VALUE;
                    for (Display.Mode m : d.getSupportedModes()) {
                        if (m.getPhysicalWidth() != cur.getPhysicalWidth() || m.getPhysicalHeight() != cur.getPhysicalHeight()) continue;
                        float r = m.getRefreshRate();
                        if (r + 1f < hz) continue; // slower than the game
                        float k = Math.round(r / hz), off = Math.abs(r - k * hz);
                        float score = r + (off > 1f ? 1000f : 0f); // the lowest rate that's a whole multiple of the game's
                        if (score < bestScore) { bestScore = score; best = m; }
                    }
                    if (best == null) return;
                    lp.preferredDisplayModeId = best.getModeId();
                    lp.preferredRefreshRate = best.getRefreshRate();
                }
                w.setAttributes(lp);
                // touching the screen would otherwise push it back up to its fastest rate (Android 15)
                if (Build.VERSION.SDK_INT >= 35) w.setFrameRateBoostOnTouchEnabled(hz <= 0);
            } catch (Throwable t) {
                // keep the screen as it is
            }
        });
    }

    @PluginMethod
    public void frameRate(PluginCall call) {
        preferRefreshRate(getActivity(), call.getFloat("hz", 0f));
        call.resolve();
    }

    /** A game to start again: Android restarts the app when All files access is switched on for it. */
    @PluginMethod
    public void pending(PluginCall call) {
        android.content.SharedPreferences p = getContext().getSharedPreferences("salinkos", android.content.Context.MODE_PRIVATE);
        String id = p.getString("retry", null);
        long at = p.getLong("retryAt", 0);
        p.edit().remove("retry").remove("retryAt").apply();
        JSObject r = new JSObject();
        boolean files = Build.VERSION.SDK_INT < 30 || android.os.Environment.isExternalStorageManager();
        if (id != null && System.currentTimeMillis() - at < 20 * 60000L && files) r.put("gameId", id);
        call.resolve(r);
    }

    /** Did the last game end without closing properly (Android ended it)? Then its log says why. */
    @PluginMethod
    public void lastSession(PluginCall call) {
        File os = new File(getContext().getFilesDir(), "os");
        File marker = new File(os, "session.txt");
        JSObject r = new JSObject();
        File appCrash = new File(getContext().getFilesDir(), "app-crash.txt");
        if (appCrash.exists()) { // the app itself closed last time
            try {
                r.put("crashed", true);
                r.put("engine", "SA LINK STATION");
                r.put("title", "The app");
                r.put("log", new String(readAll(appCrash), "UTF-8"));
            } catch (Exception e) { /* nothing to show */ }
            appCrash.delete();
            if (!marker.exists()) { call.resolve(r); return; }
        }
        if (marker.exists()) {
            try {
                String[] lines = new String(readAll(marker), "UTF-8").split("\n");
                r.put("crashed", true);
                r.put("title", lines.length > 0 ? lines[0] : "");
                r.put("console", lines.length > 1 ? lines[1] : "");
                r.put("engine", lines.length > 2 ? lines[2] : "SA LINK OS");
                r.put("gameId", lines.length > 3 ? lines[3] : "");
                File log = new File(os, "last.log");
                if (log.exists()) {
                    byte[] all = readAll(log);
                    int from = Math.max(0, all.length - 6000);
                    r.put("log", new String(all, from, all.length - from, "UTF-8"));
                }
            } catch (Exception e) { /* marker only */ }
            marker.delete();
        }
        call.resolve(r);
    }

    private static byte[] readAll(File f) throws java.io.IOException {
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            return b.toByteArray();
        }
    }

    // ---------- system files (BIOS) from Setup, copied into the emulators' system folder ----------
    private File sysDir() { return new File(new File(getContext().getFilesDir(), "os"), "system"); }
    private File sysFile(String path) throws java.io.IOException {
        File dir = sysDir(), f = new File(dir, path == null ? "" : path);
        if (path == null || path.isEmpty() || !f.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) throw new java.io.IOException("Bad file name");
        return f;
    }
    private android.content.SharedPreferences sysStamps() {
        return getContext().getSharedPreferences("salinkos-system", android.content.Context.MODE_PRIVATE);
    }
    /** Which of these files aren't in the system folder yet: { files: [{ path, stamp }] } → { need: [path] } */
    @PluginMethod
    public void systemNeeds(PluginCall call) {
        JSArray need = new JSArray();
        try {
            JSArray files = call.getArray("files", new JSArray());
            android.content.SharedPreferences st = sysStamps();
            for (int i = 0; i < files.length(); i++) {
                JSONObject f = files.getJSONObject(i);
                String path = f.optString("path"), stamp = f.optString("stamp");
                File out = sysFile(path);
                if (!out.isFile() || stamp.isEmpty() || !stamp.equals(st.getString(path, null))) need.put(path);
            }
        } catch (Exception e) {
            call.reject("Couldn’t check the system files: " + e.getMessage());
            return;
        }
        JSObject r = new JSObject();
        r.put("need", need);
        call.resolve(r);
    }
    /** One piece of a system file: { path, stamp, offset, data (base64), last }. It's put in place after the last piece. */
    @PluginMethod
    public void systemChunk(PluginCall call) {
        try {
            String path = call.getString("path");
            File out = sysFile(path), part = new File(out.getPath() + ".part");
            long offset = call.getLong("offset", 0L);
            if (offset == 0) out.getParentFile().mkdirs();
            try (java.io.RandomAccessFile f = new java.io.RandomAccessFile(part, "rw")) {
                if (offset == 0) f.setLength(0);
                f.seek(offset);
                f.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            if (Boolean.TRUE.equals(call.getBoolean("last", false))) {
                out.delete();
                if (!part.renameTo(out)) throw new java.io.IOException("rename");
                sysStamps().edit().putString(path, call.getString("stamp", "")).apply();
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn’t copy the system files: " + e.getMessage());
        }
    }

    // ---------- games the app keeps itself: copied once into SA LINK OS's games folder, unpacked ----------
    private File gameDir(String id) {
        return new File(new File(new File(getContext().getFilesDir(), "os"), "games"), (id == null ? "game" : id).replaceAll("[^A-Za-z0-9_-]", "_"));
    }
    /** The game's file if it was copied before: { path } */
    @PluginMethod
    public void staged(PluginCall call) {
        File dir = gameDir(call.getString("gameId"));
        File done = new File(dir, ".main");
        JSObject r = new JSObject();
        try {
            if (done.exists()) {
                File main = new File(dir, new String(readAll(done), "UTF-8").trim());
                if (main.isFile()) r.put("path", main.getPath());
            }
        } catch (Exception e) { /* copy again */ }
        call.resolve(r);
    }
    /** One piece of one file: { gameId, name, offset, data (base64) }. Offset 0 starts the file over. */
    @PluginMethod
    public void stageChunk(PluginCall call) {
        try {
            File dir = gameDir(call.getString("gameId"));
            String name = call.getString("name", "game.bin");
            File out = new File(dir, name);
            if (!out.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) { call.reject("Bad file name"); return; }
            long offset = call.getLong("offset", 0L);
            if (offset == 0) { new File(dir, ".main").delete(); out.getParentFile().mkdirs(); }
            try (java.io.RandomAccessFile f = new java.io.RandomAccessFile(out, "rw")) {
                if (offset == 0) f.setLength(0);
                f.seek(offset);
                f.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn’t copy the game: " + e.getMessage());
        }
    }
    /** All files are in: { gameId, main } → { path } */
    @PluginMethod
    public void stageDone(PluginCall call) {
        try {
            File dir = gameDir(call.getString("gameId"));
            String main = call.getString("main", "");
            File f = new File(dir, main);
            if (!f.isFile()) { call.reject("The game file is missing"); return; }
            try (FileOutputStream o = new FileOutputStream(new File(dir, ".main"))) { o.write(main.getBytes("UTF-8")); }
            JSObject r = new JSObject();
            r.put("path", f.getPath());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Couldn’t finish copying the game: " + e.getMessage());
        }
    }
    /** Deletes a folder of the app's own. A link (an unpacked archive can hold one) is removed, never followed:
     *  following it could delete the player's own files outside the app. */
    private static void deleteTree(File f) {
        if (!isLink(f)) {
            File[] list = f.listFiles();
            if (list != null) for (File c : list) deleteTree(c);
        }
        f.delete();
    }
    private static boolean isLink(File f) {
        try { return android.system.OsConstants.S_ISLNK(android.system.Os.lstat(f.getPath()).st_mode); } catch (Exception e) { return false; }
    }

    /**
     * The game screen runs in its own process with its own web storage, so page updates the app downloads
     * (kept by its service worker) don't reach it. The app hands the updated pages, scripts and styles over
     * here; SaLinkOsActivity serves them instead of its built-in copies, as long as they're newer than the
     * app itself. { version, files: { "js/os.js": "...", ... } }; no files clears them.
     */
    @PluginMethod
    public void webFiles(PluginCall call) {
        int version = call.getInt("version", 0);
        JSObject files = call.getObject("files", new JSObject());
        File os = new File(getContext().getFilesDir(), "os"), dir = new File(os, "web"), tmp = new File(os, "web.new");
        try {
            deleteTree(tmp);
            if (version > 0 && files.length() > 0) {
                tmp.mkdirs();
                java.util.Iterator<String> keys = files.keys();
                while (keys.hasNext()) {
                    String path = keys.next();
                    if (path.contains("..") || path.startsWith("/")) continue;
                    File f = new File(tmp, path);
                    f.getParentFile().mkdirs();
                    try (FileOutputStream out = new FileOutputStream(f)) { out.write(files.getString(path, "").getBytes("UTF-8")); }
                }
                try (FileOutputStream out = new FileOutputStream(new File(tmp, ".version"))) { out.write(String.valueOf(version).getBytes("UTF-8")); }
            }
            deleteTree(dir);
            if (tmp.exists() && !tmp.renameTo(dir)) throw new Exception("couldn't move the files into place");
            call.resolve();
        } catch (Exception e) {
            deleteTree(tmp);
            call.reject("Couldn’t pass the update to the game screen: " + e.getMessage());
        }
    }

    /** Removes a game's saved states, for when the game is removed. */
    @PluginMethod
    public void forget(PluginCall call) {
        String id = call.getString("gameId", "");
        String safe = id.replaceAll("[^A-Za-z0-9_-]", "_");
        File dir = new File(new File(getContext().getFilesDir(), "os"), "states");
        File[] list = dir.listFiles();
        if (list != null) for (File f : list) if (f.getName().startsWith(safe + ".")) f.delete();
        deleteTree(gameDir(id)); // and its copy in the games folder
        call.resolve();
    }
}
