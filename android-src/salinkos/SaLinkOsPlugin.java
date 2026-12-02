package com.wessage.salinkstation;

import android.content.Intent;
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
        call.resolve(r);
    }

    @PluginMethod
    public void play(PluginCall call) {
        String uri = call.getString("uri");
        String core = call.getString("core");
        if (uri == null || core == null) { call.reject("A game and an emulator are needed"); return; }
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

        // system files (BIOS) from Setup go where the emulator looks for them
        File sysDir = new File(new File(getContext().getFilesDir(), "os"), "system");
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
        i.putExtra("uri", uri);
        i.putExtra("core", lib);
        i.putExtra("name", call.getString("name", ""));
        i.putExtra("console", call.getString("console", ""));
        i.putExtra("title", call.getString("title", "Game"));
        i.putExtra("gameId", call.getString("gameId", "game"));
        i.putExtra("engine", call.getString("engine", "SA LINK OS"));
        i.putExtra("prefs", call.getString("prefs", "{}"));
        i.putExtra("resume", Boolean.TRUE.equals(call.getBoolean("resume", false)));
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
        }
        call.resolve(r);
    }

    /** Removes a game's saved states, for when the game is removed. */
    @PluginMethod
    public void forget(PluginCall call) {
        String id = call.getString("gameId", "");
        String safe = id.replaceAll("[^A-Za-z0-9_-]", "_");
        File dir = new File(new File(getContext().getFilesDir(), "os"), "states");
        File[] list = dir.listFiles();
        if (list != null) for (File f : list) if (f.getName().startsWith(safe + ".")) f.delete();
        call.resolve();
    }
}
