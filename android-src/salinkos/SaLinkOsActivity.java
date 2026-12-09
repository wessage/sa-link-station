// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
package com.wessage.salinkstation;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Matrix;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.net.Uri;
import android.opengl.GLES30;
import android.opengl.GLSurfaceView;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.Settings;
import android.system.Os;
import android.util.Base64;
import android.util.Log;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * SA LINK OS — plays a game on the emulation engine built into SA LINK STATION (salinkos.c).
 *
 * Runs in its own process (":os" in the manifest) so the emulator gets the whole process to itself and
 * starts fresh every time; the process ends when the player leaves. The game draws into a GLSurfaceView
 * and the touch controller and menu are a see-through web page (www/os.html) laid over it.
 * The game file stays in the phone's storage: it's opened through the link SA LINK STATION keeps to it.
 */
public class SaLinkOsActivity extends Activity {
    static final String TAG = "SALINKOS";
    static final String HOST = "https://wessage.github.io/";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private WebView web;
    private GLSurfaceView gl;
    private ParcelFileDescriptor pfd;
    private File osDir, sysDir, saveDir, stateDir, gameLink;
    private volatile String gamePath;
    private String pathExtra; // a game the app keeps itself, already copied into SA LINK OS's games folder
    private volatile boolean awaitingFiles, askedFiles;
    // graphics: "auto" lets SA LINK OS pick a level for this device and lower it if the game runs slow
    private String graphicsMode = "auto";
    private volatile int graphicsLevel = 1;
    private SharedPreferences learned;
    private String gpu = "";
    private String consoleId, title, gameId, engine, coreLib, uriText, fileName, prefsJson, sramPath;
    private String[] sysZips, defaultOptions;
    private boolean resume;
    private boolean vulkan;                       // the player set this game to draw with Vulkan
    private android.media.ImageReader vkWindow;   // the window Vulkan checks the screen with (never shown)
    private SharedPreferences optStore;

    private volatile boolean loaded, failed, exiting, finished, pageReady;
    private volatile String status = "Starting", error = null, optionsText = "";
    private boolean firstSurface = true, resumePending, savedOnExit;
    private int frames;
    private long runStart, runAcc;
    private int surfW, surfH;
    private final float[] rect = new float[4];
    private boolean touchPaused, menuPaused, bgPaused;
    private volatile boolean fastOn;
    private String thumbOnExit;

    private AudioTrack track;
    private Thread audioThread;
    private volatile boolean audioOn;

    @Override
    protected void onCreate(Bundle saved) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try { WebView.setDataDirectorySuffix("os"); } catch (Exception e) { Log.w(TAG, "web data folder", e); }
        }
        super.onCreate(saved);
        watchPads();
        Intent it = getIntent();
        consoleId = it.getStringExtra("console");
        title = it.getStringExtra("title");
        gameId = it.getStringExtra("gameId");
        engine = it.getStringExtra("engine");
        coreLib = it.getStringExtra("core");
        uriText = it.getStringExtra("uri");
        pathExtra = it.getStringExtra("path");
        fileName = it.getStringExtra("name");
        prefsJson = it.getStringExtra("prefs");
        sysZips = it.getStringArrayExtra("sys");
        defaultOptions = it.getStringArrayExtra("options");
        resume = it.getBooleanExtra("resume", false);
        vulkan = it.getBooleanExtra("vulkan", false);
        optStore = getSharedPreferences("salinkos-options-" + consoleId, MODE_PRIVATE);
        learned = getSharedPreferences("salinkos-graphics", MODE_PRIVATE);
        String gm = it.getStringExtra("graphics");
        graphicsMode = gm == null || gm.isEmpty() ? "auto" : gm;

        osDir = new File(getFilesDir(), "os");
        sysDir = new File(osDir, "system");
        saveDir = new File(osDir, "saves");
        stateDir = new File(osDir, "states");
        sysDir.mkdirs(); saveDir.mkdirs(); stateDir.mkdirs();
        sramPath = new File(saveDir, safe(gameId) + ".srm").getPath();
        // The log starts in Java, before the engine is loaded, so even a failure to load it is recorded;
        // the engine then adds to the same file.
        logFile = new File(osDir, "last.log");
        try (FileOutputStream f = new FileOutputStream(logFile)) { f.write(("I starting " + engine + " for " + title + "\n").getBytes("UTF-8")); } catch (Exception e) { /* no log */ }
        // while this file exists a game is starting or running; a clean exit removes it (see SaLinkOsPlugin.lastSession)
        try (FileOutputStream f = new FileOutputStream(new File(osDir, "session.txt"))) {
            f.write((title + "\n" + consoleId + "\n" + engine + "\n" + gameId).getBytes("UTF-8"));
        } catch (Exception e) { /* no marker */ }
        // a Java error in this process is written to the log too, before Android ends it
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            java.io.StringWriter sw = new java.io.StringWriter();
            e.printStackTrace(new java.io.PrintWriter(sw));
            String trace = sw.toString();
            javaLog("E CRASH (Java) in " + t.getName() + ": " + (trace.length() > 2000 ? trace.substring(0, 2000) : trace));
            if (prev != null) prev.uncaughtException(t, e);
        });
        SaLinkOsNative.nativeLogFile(logFile.getPath());
        android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
        try { ((android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE)).getMemoryInfo(mi); } catch (Exception e) { /* unknown */ }
        note("device: " + Build.MANUFACTURER + " " + Build.MODEL + ", Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + "), "
            + (mi.totalMem >> 20) + " MB memory" + (Build.VERSION.SDK_INT >= 31 ? ", chip " + Build.SOC_MODEL : "") + ", " + engine + ", " + title);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        SaLinkOsPlugin.preferRefreshRate(this, 60f); // the screen runs at the game's rate, not 120 or 144 Hz
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);
        immersive();

        makeOverlay();
        new Thread(this::prepare, "salinkos-prepare").start();
    }

    /** The see-through page with the controller and menu. */
    private void makeOverlay() {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serve(req.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) { return true; }
            // Android can end the page's drawing process when memory runs low. Without this the whole game
            // would close with it; instead the page is simply made again and the game keeps going.
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                note("W the controller page stopped (" + (Build.VERSION.SDK_INT >= 26 && detail.didCrash() ? "crashed" : "closed by Android to free memory") + "); making it again");
                pageReady = false;
                ui.post(() -> {
                    try { root.removeView(view); view.destroy(); } catch (Exception e) { /* already gone */ }
                    if (!isFinishing()) makeOverlay();
                });
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "SaLinkOs");
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(HOST + "os.html");
    }

    // ---------- getting ready: system files, the game file ----------
    private void prepare() {
        try {
            int version = 0;
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                version = pi.versionCode;
            } catch (Exception e) { /* keep 0 */ }
            if (sysZips != null) for (String zip : sysZips) {
                File mark = new File(sysDir, "." + zip + "." + version);
                if (mark.exists()) continue;
                setStatus("Setting up " + engine + " (first time only)");
                unzip(getAssets(), "os/" + zip, sysDir);
                mark.createNewFile();
            }
            setStatus("Opening " + title);
            if (pathExtra != null && !pathExtra.isEmpty()) {
                if (!new File(pathExtra).isFile()) { fail("Couldn’t find " + title + " in SA LINK OS’s games folder. Go back and tap Play again."); return; }
                gamePath = pathExtra;
            } else if (!openUri()) {
                return;
            }
            note("game path: " + gamePath);
            // a game packed in a .zip, .7z or .rar is unpacked first, so every emulator can open it. Zips only
            // when the page says so: some emulators (arcade) read their games as zips.
            String kind = archiveKind(gamePath);
            boolean unzip = getIntent().getBooleanExtra("unzip", false);
            if (kind != null && (unzip || !kind.equals("zip"))) gamePath = unpacked(gamePath, kind, unzip);
        } catch (SecurityException e) {
            fail("SA LINK STATION lost permission to read this game. Go back, remove it and add it again.");
            return;
        } catch (Exception e) {
            Log.e(TAG, "prepare", e);
            fail(error != null ? error : "Couldn’t open " + title + ". It may have been moved or deleted from your phone’s storage. Go back, remove it and add it again.");
            return;
        }
        ui.post(this::startGl);
    }

    /** Opens the game the player picked (a content:// address) by a path the emulator can read. False: not now. */
    private boolean openUri() throws Exception {
        if (pfd != null) { try { pfd.close(); } catch (Exception e) { /* reopening */ } }
        pfd = getContentResolver().openFileDescriptor(Uri.parse(uriText), "r");
        if (pfd == null) throw new Exception("open");
        String fd = "/proc/self/fd/" + pfd.getFd();
        String real = null;
        try { real = storagePath(Os.readlink(fd)); } catch (Exception e) { /* not a plain file */ }
        note("game: " + fileName + " -> " + real + (Build.VERSION.SDK_INT >= 30 ? ", all files access " + Environment.isExternalStorageManager() : ""));
        if (real != null && readable(real)) {
            // the game's own path: emulators can also open the files next to it (.gdi and .cue tracks)
            gamePath = real;
        } else {
            String ext = "bin";
            if (fileName != null && fileName.lastIndexOf('.') > 0) ext = fileName.substring(fileName.lastIndexOf('.') + 1).toLowerCase();
            gameLink = new File(getCacheDir(), "game." + ext);
            gameLink.delete();
            // emulators pick how to read a game from its file name, so it gets a name with the right ending
            // that points at the already-open file
            Os.symlink(fd, gameLink.getPath());
            if (readable(gameLink.getPath())) gamePath = gameLink.getPath();
        }
        if (gamePath == null) {
            if (real == null) {
                fail(title + " is in cloud storage or an app SA LINK OS can’t read from. Download it to your phone’s storage, then remove it here and add it again from there.");
                return false;
            }
            // Android only lets an app read a game by its path with "All files access"
            note("game file can't be read by path: asking for All files access");
            awaitingFiles = true;
            event("{\"type\":\"files\"}");
            return false;
        }
        return true;
    }

    // ---------- packed games: .zip, .7z and .rar ----------
    /** "zip", "7z" or "rar" for a game packed in one of those (by its first bytes, else its name), or null. */
    private static String archiveKind(String path) {
        String l = path.toLowerCase();
        boolean named = l.endsWith(".zip") || l.endsWith(".7z") || l.endsWith(".rar");
        byte[] b = new byte[8];
        int n = 0;
        try (FileInputStream in = new FileInputStream(path)) { n = in.read(b); } catch (Exception e) { /* by name */ }
        if (n >= 4 && b[0] == 'P' && b[1] == 'K' && (b[2] == 3 || b[2] == 5 || b[2] == 7) && named) return "zip";
        if (n >= 6 && (b[0] & 0xff) == 0x37 && (b[1] & 0xff) == 0x7a && (b[2] & 0xff) == 0xbc && (b[3] & 0xff) == 0xaf && b[4] == 0x27 && b[5] == 0x1c) return "7z";
        if (n >= 6 && b[0] == 'R' && b[1] == 'a' && b[2] == 'r' && b[3] == '!' && b[4] == 0x1a && b[5] == 0x07) return "rar";
        if (!named) return null;
        return l.endsWith(".zip") ? "zip" : l.endsWith(".7z") ? "7z" : "rar";
    }

    private volatile long zipDone, zipTotal;
    private volatile boolean unpacking;

    /**
     * A packed game, unpacked once into SA LINK OS's games folder (again only if the packed file changes).
     * Returns the file the emulator opens: a disc sheet (.cue, .gdi, .m3u), else a file of the console's own
     * kind, else the biggest.
     */
    private String unpacked(String archive, String kind, boolean unzip) throws Exception {
        File src = new File(archive);
        File gameDir = new File(new File(osDir, "games"), safe(gameId)), dir = new File(gameDir, "unpacked");
        String top = gameDir.getCanonicalPath() + File.separator;
        boolean staged = src.getCanonicalPath().startsWith(top); // copied in by the app
        // the picked file's address stays the same between plays; a path through /proc/self/fd doesn't
        String from = staged || uriText == null ? src.getCanonicalPath() : uriText;
        String stamp = from + "\n" + src.length() + "/" + src.lastModified();
        File mark = new File(dir, ".from"), main = new File(dir, ".main");
        if (mark.isFile() && main.isFile()) {
            File f = new File(dir, text(main).trim());
            if (text(mark).equals(stamp) && f.isFile()) { note("using unpacked copy " + f.getPath()); return f.getPath(); }
        }
        // build 31 unzipped games straight into the game's folder
        File old = new File(gameDir, ".from");
        if (old.exists()) {
            if (staged) old.delete();
            else deleteTree(gameDir);
        }
        deleteTree(dir);
        if (!dir.mkdirs()) throw new Exception("mkdirs " + dir);
        if (dir.getUsableSpace() < src.length()) {
            error = "There isn’t enough free space on your phone to unpack " + title + ". Free up at least "
                + (src.length() >> 20) * 2 + " MB, or unpack it with a file manager app and add the game file instead.";
            throw new Exception("no space");
        }

        String err = unpackInto(src, kind, dir);
        String pick = err == null ? pickMain(dir) : null;
        if (err == null && pick == null) err = "There’s nothing inside it.";
        // a game packed twice (a .zip inside a .7z): unpack the inner one too
        String inner = pick == null ? null : archiveKind(new File(dir, pick).getPath());
        if (err == null && inner != null && (unzip || !inner.equals("zip"))) {
            File in = new File(dir, pick), innerDir = new File(dir, ".inner");
            innerDir.mkdirs();
            err = unpackInto(in, inner, innerDir);
            in.delete();
            String p2 = err == null ? pickMain(innerDir) : null;
            if (err == null && p2 == null) err = "There’s nothing inside it.";
            pick = ".inner/" + p2;
        }
        if (err != null) {
            deleteTree(dir);
            error = "Couldn’t unpack " + title + ". " + err;
            throw new Exception("unpack: " + err);
        }
        try (FileOutputStream f = new FileOutputStream(main)) { f.write(pick.getBytes("UTF-8")); }
        try (FileOutputStream f = new FileOutputStream(mark)) { f.write(stamp.getBytes("UTF-8")); }
        File game = new File(dir, pick);
        if (staged) {
            // the app's own copy of the packed file isn't needed any more: it plays from the unpacked game
            File stagedMain = new File(gameDir, ".main");
            try (FileOutputStream f = new FileOutputStream(stagedMain)) { f.write(("unpacked/" + pick).getBytes("UTF-8")); }
            src.delete();
        }
        setStatus("Opening " + title);
        note("unpacked " + kind + " to " + game.getPath());
        return game.getPath();
    }

    /** Unpacks src into dir, showing how far it got. Returns null when it worked, else why it didn't. */
    private String unpackInto(File src, String kind, File dir) {
        unpacking = true;
        final String what = "Unpacking " + title + " (first time only)";
        setStatus(what);
        Thread shown = new Thread(() -> {
            int last = -1;
            while (unpacking) {
                int k;
                try {
                    k = kind.equals("7z") ? SaLinkOsNative.nativeUnpackProgress() / 10
                        : kind.equals("rar") ? SaLinkRar.nativeRarProgress() / 10
                        : (int) (zipTotal > 0 ? zipDone * 100 / zipTotal : 0);
                } catch (Throwable t) { k = 0; }
                k = Math.max(0, Math.min(99, k));
                if (k != last) { last = k; setStatus(what + ": " + k + "%"); }
                try { Thread.sleep(400); } catch (InterruptedException e) { return; }
            }
        }, "salinkos-unpack-progress");
        shown.start();
        try {
            String list;
            if (kind.equals("7z")) list = SaLinkOsNative.nativeUnpack7z(src.getPath(), dir.getPath());
            else if (kind.equals("rar")) {
                try { list = SaLinkRar.nativeUnrar(src.getPath(), dir.getPath()); }
                catch (Throwable t) { Log.e(TAG, "unrar", t); return "This version of the app can’t open .rar files. Unpack it with a file manager app and add the game file."; }
            } else list = unzipInto(src, dir);
            if (list != null && list.startsWith("!")) return list.substring(1) + ".";
            note("unpacked: " + (list == null ? "" : list.replace('\n', ',')));
            return null;
        } catch (Exception e) {
            Log.e(TAG, "unpack", e);
            return e.getMessage() != null && e.getMessage().startsWith("!") ? e.getMessage().substring(1) : "The file may be damaged or not fully downloaded.";
        } finally {
            unpacking = false;
            shown.interrupt();
        }
    }

    private String unzipInto(File src, File dir) throws Exception {
        String top = dir.getCanonicalPath() + File.separator;
        StringBuilder list = new StringBuilder();
        byte[] buf = new byte[1 << 16];
        try (java.util.zip.ZipFile z = new java.util.zip.ZipFile(src)) {
            long total = 0;
            for (java.util.Enumeration<? extends ZipEntry> en = z.entries(); en.hasMoreElements();) total += Math.max(0, en.nextElement().getSize());
            zipTotal = Math.max(1, total);
            zipDone = 0;
            for (java.util.Enumeration<? extends ZipEntry> en = z.entries(); en.hasMoreElements();) {
                ZipEntry e = en.nextElement();
                File out = new File(dir, e.getName());
                if (e.isDirectory() || !out.getCanonicalPath().startsWith(top)) continue;
                out.getParentFile().mkdirs();
                try (InputStream in = z.getInputStream(e); OutputStream os = new FileOutputStream(out)) {
                    int n;
                    while ((n = in.read(buf)) > 0) { os.write(buf, 0, n); zipDone += n; }
                } catch (java.io.IOException io) {
                    if (dir.getUsableSpace() < (1 << 20)) throw new Exception("!Couldn’t write the game. Is the phone’s storage full?");
                    throw io;
                }
                list.append(e.getName()).append('\n');
            }
        } catch (java.util.zip.ZipException e) {
            throw new Exception("!This .zip file is damaged or packed in a way SA LINK OS can’t open (" + e.getMessage() + "). Unpack it with a file manager app and add the game file");
        }
        return list.toString();
    }

    /** The file the emulator opens, relative to dir: a playlist or disc sheet, else the console's own kind of file, else the biggest. */
    private String pickMain(File dir) {
        java.util.List<String> all = new java.util.ArrayList<>();
        java.util.ArrayDeque<String> todo = new java.util.ArrayDeque<>();
        todo.add("");
        while (!todo.isEmpty()) {
            String rel = todo.poll();
            File[] list = new File(dir, rel).listFiles();
            if (list == null) continue;
            java.util.Arrays.sort(list);
            for (File f : list) {
                String name = f.getName(), r = rel.isEmpty() ? name : rel + "/" + name;
                if (rel.isEmpty() && (name.equals(".from") || name.equals(".main") || name.equals(".inner"))) continue;
                if (isLink(f)) continue; // only files the archive really holds
                if (f.isDirectory()) todo.add(r); else all.add(r);
            }
        }
        String[] kinds = getIntent().getStringArrayExtra("exts");
        String playlist = null, sheet = null, own = null, big = null;
        long ownSize = -1, bigSize = -1;
        for (String r : all) {
            String l = r.toLowerCase();
            long size = new File(dir, r).length();
            if (l.endsWith(".m3u") && playlist == null) playlist = r;
            if (l.matches(".*\\.(cue|gdi|ccd|toc)$") && sheet == null) sheet = r;
            if (kinds != null) for (String k : kinds) if (l.endsWith("." + k.toLowerCase()) && size > ownSize) { own = r; ownSize = size; }
            if (size > bigSize) { big = r; bigSize = size; }
        }
        return playlist != null ? playlist : sheet != null ? sheet : own != null ? own : big;
    }

    private static String text(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            return b.toString("UTF-8");
        }
    }
    private static void deleteTree(File f) {
        File[] list = f.listFiles();
        if (list != null) for (File c : list) { if (c.isDirectory() && !isLink(c)) deleteTree(c); else c.delete(); }
        f.delete();
    }
    private static boolean isLink(File f) {
        try { return android.system.OsConstants.S_ISLNK(Os.lstat(f.getPath()).st_mode); } catch (Exception e) { return false; }
    }

    /** The path apps use for a file in shared storage, from the path its open file descriptor shows. */
    private static String storagePath(String p) {
        if (p == null || !p.startsWith("/")) return null;
        int at = p.indexOf("/emulated/");
        if (at >= 0 && !p.startsWith("/storage/")) {
            String rest = p.substring(at + "/emulated/".length()); // 0/Download/...
            return "/storage/emulated/" + rest;
        }
        if (p.startsWith("/data/media/")) return "/storage/emulated/" + p.substring("/data/media/".length());
        if (p.startsWith("/mnt/media_rw/")) return "/storage/" + p.substring("/mnt/media_rw/".length());
        if (p.startsWith("/storage/") || p.startsWith("/sdcard/")) return p;
        return new File(p).isFile() ? p : null;
    }
    private static boolean readable(String path) {
        try (FileInputStream in = new FileInputStream(path)) { return in.read() >= 0; } catch (Exception e) { return false; }
    }
    private File logFile;
    private void note(String s) { Log.i(TAG, s); try { SaLinkOsNative.nativeLog(s); } catch (Throwable t) { javaLog("I " + s); } }
    /** Adds a line to the log without the engine (it may be what failed). */
    private void javaLog(String line) {
        Log.e(TAG, line);
        if (logFile == null) return;
        try (FileOutputStream f = new FileOutputStream(logFile, true)) { f.write((line + "\n").getBytes("UTF-8")); } catch (Exception e) { /* no log */ }
    }

    private void askForFiles() {
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName()));
                try { startActivity(i); } catch (Exception e) { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
            } else {
                requestPermissions(new String[] { android.Manifest.permission.READ_EXTERNAL_STORAGE }, 7);
            }
        } catch (Exception e) {
            Log.e(TAG, "files permission", e);
        }
    }
    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == 7 && awaitingFiles) { awaitingFiles = false; new Thread(this::prepare, "salinkos-prepare").start(); }
    }

    private static void unzip(AssetManager am, String asset, File dest) throws Exception {
        String top = dest.getCanonicalPath() + File.separator;
        byte[] buf = new byte[65536];
        try (InputStream in = am.open(asset); ZipInputStream zin = new ZipInputStream(in)) {
            ZipEntry e;
            while ((e = zin.getNextEntry()) != null) {
                File out = new File(dest, e.getName());
                if (!out.getCanonicalPath().startsWith(top)) continue; // stays inside the system folder
                if (e.isDirectory()) { out.mkdirs(); continue; }
                out.getParentFile().mkdirs();
                try (OutputStream os = new FileOutputStream(out)) {
                    int n;
                    while ((n = zin.read(buf)) > 0) os.write(buf, 0, n);
                }
            }
        }
    }

    // ---------- the game ----------
    private void startGl() {
        if (isFinishing() || gl != null) return;
        gl = new GLSurfaceView(this);
        gl.setEGLContextClientVersion(3);
        gl.setPreserveEGLContextOnPause(true);
        gl.setRenderer(new Renderer());
        gl.getHolder().addCallback(new android.view.SurfaceHolder.Callback() {
            @Override public void surfaceCreated(android.view.SurfaceHolder h) { surfaceRate(); }
            @Override public void surfaceChanged(android.view.SurfaceHolder h, int f, int w, int hh) { surfaceRate(); }
            @Override public void surfaceDestroyed(android.view.SurfaceHolder h) { }
        });
        gl.setRenderMode(GLSurfaceView.RENDERMODE_CONTINUOUSLY);
        root.addView(gl, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** The game's own frame rate, told to the display for this surface too (Android 11+). */
    private volatile float targetHz = 60f;
    private void surfaceRate() {
        if (Build.VERSION.SDK_INT < 30 || gl == null) return;
        try {
            android.view.Surface sf = gl.getHolder().getSurface();
            if (sf != null && sf.isValid()) sf.setFrameRate(targetHz, android.view.Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE);
        } catch (Throwable t) { /* keep the screen's rate */ }
    }

    private String[] options() {
        Map<String, String> m = new HashMap<>();
        if (defaultOptions != null) for (String kv : defaultOptions) { int eq = kv.indexOf('='); if (eq > 0) m.put(kv.substring(0, eq), kv.substring(eq + 1)); }
        for (Map.Entry<String, ?> e : optStore.getAll().entrySet()) m.put(e.getKey(), String.valueOf(e.getValue()));
        String[] out = new String[m.size()];
        int i = 0;
        for (Map.Entry<String, String> e : m.entrySet()) out[i++] = e.getKey() + "=" + e.getValue();
        return out;
    }

    private File stateFile(String slot) { return new File(stateDir, safe(gameId) + "." + slot + ".state"); }
    private static String safe(String s) { return s == null ? "game" : s.replaceAll("[^A-Za-z0-9_-]", "_"); }

    private class Renderer implements GLSurfaceView.Renderer {
        private int warmup;
        @Override
        public void onSurfaceCreated(GL10 unused, EGLConfig config) {
            if (!firstSurface) { if (loaded) SaLinkOsNative.nativeContextReset(); return; }
            firstSurface = false;
            warmup = 3; // loading takes a while: draw a couple of frames first so the screen never waits on it
        }
        private void load() {
            setStatus("Starting " + engine);
            try { gpu = String.valueOf(GLES30.glGetString(GLES30.GL_RENDERER)) + " / " + GLES30.glGetString(GLES30.GL_VERSION); } catch (Exception e) { gpu = ""; }
            graphicsLevel = startLevel();
            note("gpu: " + gpu + ", graphics " + graphicsMode + " -> level " + graphicsLevel);
            if (vulkan) {
                try {
                    vkWindow = android.media.ImageReader.newInstance(1280, 720, android.graphics.PixelFormat.RGBA_8888, 3);
                    if (!SaLinkOsNative.nativeVulkan(vkWindow.getSurface())) note("Vulkan isn't usable here: OpenGL instead");
                } catch (Throwable t) { note("Vulkan window: " + t + ": OpenGL instead"); }
            }
            String wrong = wrongDisc(coreLib, gamePath);
            if (wrong != null) { note("not loaded: " + wrong); fail(wrong); return; }
            String err;
            try {
                err = SaLinkOsNative.nativeLoad(coreLib, gamePath, sysDir.getPath(), saveDir.getPath(), sramPath, options(), graphicsLevel);
            } catch (Throwable t) {
                Log.e(TAG, "load", t);
                err = "The emulator couldn’t start: " + t;
            }
            if (err != null) { fail(err); return; }
            synchronized (padLock) { for (int[] row : sent) java.util.Arrays.fill(row, 0); } // the engine starts with nothing pressed
            loaded = true;
            if (vulkan) { String vg = SaLinkOsNative.nativeVulkanGpu(); note(vg.isEmpty() ? "renderer: OpenGL (this emulator chose it)" : "renderer: Vulkan, " + vg); }
            double fps = SaLinkOsNative.nativeFps();
            note("frame rate " + fps);
            if (fps > 20 && fps < 200) {
                targetHz = (float) fps;
                SaLinkOsPlugin.preferRefreshRate(SaLinkOsActivity.this, (float) fps);
                ui.post(SaLinkOsActivity.this::surfaceRate);
            }
            optionsText = SaLinkOsNative.nativeOptions();
            resumePending = resume && stateFile("auto").exists();
            startAudio();
            clockOn();
            ui.post(SaLinkOsActivity.this::renderWhenNeeded);
            setStatus(null);
            event("{\"type\":\"ready\",\"aspect\":" + SaLinkOsNative.nativeAspect() + "}");
        }
        @Override
        public void onSurfaceChanged(GL10 unused, int w, int h) {
            surfW = w; surfH = h;
            SaLinkOsNative.nativeSurface(w, h);
            applyRect();
        }
        @Override
        public void onDrawFrame(GL10 unused) {
            if (!loaded) {
                GLES30.glClearColor(0, 0, 0, 1); GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT);
                if (warmup > 0 && --warmup == 0 && !failed && !exiting) load();
                return;
            }
            SaLinkOsNative.nativeFrame(System.nanoTime());
            frames++;
            if (resumePending && frames > 30) { // the emulator settles for a moment before a saved state goes back in
                resumePending = false;
                boolean ok = SaLinkOsNative.nativeLoadState(stateFile("auto").getPath());
                toast(ok ? "Picked up where you left off" : "Couldn’t load your saved progress, so the game started fresh");
            }
            speedCheck();
            if (frames % 30 == 0) {
                String m = SaLinkOsNative.nativeMessage();
                if (m != null && !m.isEmpty()) toast(m);
                if (SaLinkOsNative.nativeShutdown()) ui.post(() -> quit(false));
            }
        }
    }

    // ---------- graphics: a level that suits this device, lowered if the game can't keep up ----------
    /** How strong this device's graphics chip is: 2 high end, 1 mid range, 0 entry level. */
    private int deviceTier() {
        String g = gpu.toLowerCase();
        long mem = 0;
        try {
            android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
            ((android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE)).getMemoryInfo(mi);
            mem = mi.totalMem >> 30;
        } catch (Exception e) { /* unknown */ }
        int tier = 1;
        java.util.regex.Matcher a = java.util.regex.Pattern.compile("adreno[^0-9]*([0-9]{3})").matcher(g);
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("mali-g([0-9]{2,3})").matcher(g);
        if (a.find()) {
            int n = Integer.parseInt(a.group(1));
            tier = n >= 730 || (n >= 650 && n < 700) ? 2 : n >= 640 || n >= 710 ? 1 : 0;
        } else if (m.find()) {
            int n = Integer.parseInt(m.group(1));
            tier = n >= 715 || (n >= 710 && g.contains("immortalis")) ? 2 : n >= 76 && n < 100 || n >= 610 ? 1 : 0;
            if (g.contains("immortalis")) tier = 2;
        } else if (g.contains("xclipse")) tier = 2;
        else if (g.contains("powervr")) tier = 0;
        if (mem > 0 && mem < 4) tier = 0;
        return tier;
    }
    /** The level a game starts at: the player's choice, or for "auto" this device's level and what worked before. */
    private int startLevel() {
        if (!"auto".equals(graphicsMode)) {
            try { return Math.max(0, Math.min(2, Integer.parseInt(graphicsMode))); } catch (Exception e) { return 1; }
        }
        int tier = deviceTier();
        boolean heavy = "gamecube".equals(consoleId) || "wii".equals(consoleId); // the most demanding consoles here
        int level = heavy ? (tier >= 2 ? 1 : 0) : tier;
        int seen = learned.getInt(gameId, -1);
        return seen >= 0 ? Math.min(level, seen) : level;
    }
    private long lastCheckNs, loadNs, lastChangeNs;
    private int lastRuns, slowCount;
    /** Every 2 seconds: is the game running at full speed? On "auto", three slow checks in a row lower the level. */
    private void speedCheck() {
        long now = System.nanoTime();
        if (loadNs == 0) { loadNs = now; lastCheckNs = now; lastRuns = SaLinkOsNative.nativeRuns(); return; }
        if (now - lastCheckNs < 2_000_000_000L) return;
        int runs = SaLinkOsNative.nativeRuns();
        double secs = (now - lastCheckNs) / 1e9, fps = SaLinkOsNative.nativeFps();
        double speed = fps > 1 ? (runs - lastRuns) / (secs * fps) : 1;
        lastCheckNs = now; lastRuns = runs;
        boolean busy = touchPaused || menuPaused || bgPaused || fastOn || exiting;
        if (busy || now - loadNs < 20_000_000_000L) { slowCount = 0; return; } // starting up builds shaders: not a fair test
        if (speed < 0.88) slowCount++; else if (speed > 0.95) slowCount = 0;
        if (slowCount >= 3 && "auto".equals(graphicsMode) && graphicsLevel > 0 && now - lastChangeNs > 12_000_000_000L) {
            graphicsLevel--;
            slowCount = 0; lastChangeNs = now;
            SaLinkOsNative.nativeGraphics(graphicsLevel);
            learned.edit().putInt(gameId, graphicsLevel).apply();
            optionsText = SaLinkOsNative.nativeOptions();
            note("running at " + Math.round(speed * 100) + "% speed: graphics lowered to level " + graphicsLevel);
            toast(title + " was running slow, so SA LINK OS lowered the graphics to keep it smooth");
        }
    }

    private void applyRect() {
        if (surfH == 0) return;
        // the page measures from the top; OpenGL from the bottom
        SaLinkOsNative.nativeRect(rect[0], surfH - rect[1] - rect[3], rect[2], rect[3]);
    }

    // ---------- sound ----------
    private void startAudio() {
        int rate = (int) Math.round(SaLinkOsNative.nativeSampleRate());
        if (rate < 8000 || rate > 192000) rate = 48000;
        int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        try {
            AudioTrack.Builder b = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setBufferSizeInBytes(Math.max(min * 2, rate / 15 * 4))
                .setTransferMode(AudioTrack.MODE_STREAM);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY);
            track = b.build();
            track.play();
        } catch (Exception e) {
            Log.e(TAG, "audio", e);
            return;
        }
        audioOn = true;
        audioThread = new Thread(() -> {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
            short[] buf = new short[4096];
            while (audioOn) {
                int n = SaLinkOsNative.nativeAudio(buf);
                if (n > 0) track.write(buf, 0, n);
                else SystemClock.sleep(3);
            }
        }, "salinkos-audio");
        audioThread.start();
    }
    private void stopAudio() {
        audioOn = false;
        try { if (audioThread != null) audioThread.join(500); } catch (InterruptedException e) { /* leaving */ }
        try { if (track != null) { track.stop(); track.release(); } } catch (Exception e) { /* leaving */ }
        track = null;
    }

    // ---------- pause, play time ----------
    private void clockOn() { if (runStart == 0 && loaded) runStart = SystemClock.elapsedRealtime(); }
    private void clockOff() { if (runStart != 0) { runAcc += SystemClock.elapsedRealtime() - runStart; runStart = 0; } }
    /** Draws continuously only while a game is running; otherwise only when something changes. */
    private void renderWhenNeeded() {
        if (gl == null) return;
        boolean run = !failed && !exiting && !(loaded && (touchPaused || menuPaused || bgPaused));
        gl.setRenderMode(run ? GLSurfaceView.RENDERMODE_CONTINUOUSLY : GLSurfaceView.RENDERMODE_WHEN_DIRTY);
        if (!run) gl.requestRender();
    }
    private void updatePause() {
        renderWhenNeeded();
        boolean p = touchPaused || menuPaused || bgPaused;
        SaLinkOsNative.nativePause(p);
        if (p) clockOff(); else clockOn();
        try { if (track != null) { if (p) track.pause(); else track.play(); } } catch (Exception e) { /* ignore */ }
    }

    @Override
    protected void onPause() {
        super.onPause();
        bgPaused = true;
        if (loaded) updatePause();
        if (gl != null) gl.onPause();
    }
    @Override
    protected void onResume() {
        super.onResume();
        immersive();
        if (gl != null) gl.onResume();
        bgPaused = false;
        if (awaitingFiles && askedFiles) { // back from the All files access screen: try again
            awaitingFiles = false; askedFiles = false;
            new Thread(this::prepare, "salinkos-prepare").start();
        }
        if (loaded) updatePause();
    }
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }
    @SuppressWarnings("deprecation")
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    // ---------- leaving ----------
    @Override
    public void onBackPressed() {
        if (!loaded || failed) { quit(false); return; }
        if (pageReady) event("{\"type\":\"back\"}"); else quit(true);
    }

    private void quit(boolean save) {
        if (exiting) return;
        exiting = true;
        clockOff();
        if (loaded && gl != null) {
            setStatus(save ? "Saving your progress" : "Closing");
            gl.queueEvent(() -> {
                try {
                    if (save) {
                        SaLinkOsNative.nativePause(true);
                        savedOnExit = SaLinkOsNative.nativeSaveState(stateFile("auto").getPath());
                        SaLinkOsNative.nativeFrame(System.nanoTime()); // draws the last picture again for the snapshot
                        thumbOnExit = snapshot();
                    }
                    SaLinkOsNative.nativeUnload();
                } catch (Throwable t) { Log.e(TAG, "quit", t); }
                ui.post(this::finishWithResult);
            });
            ui.postDelayed(this::finishWithResult, 8000); // the emulator didn't close in time: leave anyway
        } else finishWithResult();
    }

    private void finishWithResult() {
        if (finished) return;
        finished = true;
        Intent data = new Intent();
        data.putExtra("playedMs", runAcc);
        data.putExtra("graphics", graphicsMode);
        new File(osDir, "session.txt").delete(); // a clean exit
        data.putExtra("saved", savedOnExit);
        if (thumbOnExit != null) data.putExtra("thumb", thumbOnExit);
        if (error != null) data.putExtra("error", error);
        setResult(RESULT_OK, data);
        finish();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        unwatchPads();
        stopAudio();
        try { if (pfd != null) pfd.close(); } catch (Exception e) { /* leaving */ }
        if (gameLink != null) gameLink.delete();
        // a fresh process every time: emulators don't expect to be started twice
        if (isFinishing()) Process.killProcess(Process.myPid());
    }

    /** A small picture of the game for Continue playing. Runs on the GL thread. */
    private String snapshot() {
        try {
            int[] v = new int[4];
            if (!SaLinkOsNative.nativeViewport(v)) return null;
            int w = v[2], h = v[3];
            ByteBuffer px = ByteBuffer.allocateDirect(w * h * 4).order(ByteOrder.nativeOrder());
            GLES30.glReadPixels(v[0], v[1], w, h, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, px);
            Bitmap full = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            px.rewind();
            full.copyPixelsFromBuffer(px);
            float s = 360f / Math.max(w, h);
            Matrix m = new Matrix();
            m.postScale(s, -s); // OpenGL rows are upside down
            Bitmap small = Bitmap.createBitmap(full, 0, 0, w, h, m, true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            small.compress(Bitmap.CompressFormat.JPEG, 72, out);
            full.recycle(); small.recycle();
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable t) {
            Log.e(TAG, "snapshot", t);
            return null;
        }
    }

    // ---------- physical controllers ----------
    /*
     * Every controller, wired or Bluetooth, is its own player: the first one pressed is player 1, the next
     * player 2, and so on (the touch controls are player 1 too). One controller never drives two players.
     * A controller that disconnects lets go of its buttons and frees its place.
     * A key is first read as the spot it sits in (the bottom face button, the right one...), named by the
     * RetroPad button in that spot, then turned into the console's button: by the console's table from the
     * page (on NES-style pads the bottom button jumps), or by a set-up the player made for that model.
     */
    private static final int PLAYERS = 4; // ids 32-47 are buttons 0-15 with turbo (salinkos.c)
    private static final Map<Integer, Integer> KEYS = new HashMap<>();
    /** Sony pads on phones without their key layout (some Samsung updates) arrive in Android's generic layout */
    private static final Map<Integer, Integer> SONY_GENERIC = new HashMap<>();
    static {
        // by position, the way RetroArch maps them: the bottom face button is RetroPad B
        KEYS.put(KeyEvent.KEYCODE_BUTTON_A, 0); KEYS.put(KeyEvent.KEYCODE_BUTTON_B, 8);
        KEYS.put(KeyEvent.KEYCODE_BUTTON_X, 1); KEYS.put(KeyEvent.KEYCODE_BUTTON_Y, 9);
        KEYS.put(KeyEvent.KEYCODE_BUTTON_L1, 10); KEYS.put(KeyEvent.KEYCODE_BUTTON_R1, 11);
        KEYS.put(KeyEvent.KEYCODE_BUTTON_L2, 12); KEYS.put(KeyEvent.KEYCODE_BUTTON_R2, 13);
        KEYS.put(KeyEvent.KEYCODE_BUTTON_THUMBL, 14); KEYS.put(KeyEvent.KEYCODE_BUTTON_THUMBR, 15);
        KEYS.put(KeyEvent.KEYCODE_BUTTON_SELECT, 2); KEYS.put(KeyEvent.KEYCODE_BUTTON_START, 3);
        KEYS.put(KeyEvent.KEYCODE_DPAD_UP, 4); KEYS.put(KeyEvent.KEYCODE_DPAD_DOWN, 5);
        KEYS.put(KeyEvent.KEYCODE_DPAD_LEFT, 6); KEYS.put(KeyEvent.KEYCODE_DPAD_RIGHT, 7);
        SONY_GENERIC.putAll(KEYS);
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_A, 1);  // square
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_B, 0);  // cross
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_C, 8);  // circle
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_X, 9);  // triangle
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_Y, 10); SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_Z, 11);    // L1, R1
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_L1, 12); SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_R1, 13);  // L2, R2
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_L2, 2); SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_R2, 3);    // share, options
        SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_SELECT, 14); SONY_GENERIC.put(KeyEvent.KEYCODE_BUTTON_START, 15); // L3, R3
    }
    private static final class Pad {
        int port; String name, model; boolean sonyGeneric;
        final int[] held = new int[48];      // how many keys hold each console button
        final int[] analog = new int[24];    // sticks, 16-23
        final Map<Integer, Integer> keyTarget = new HashMap<>(); // what each held key pressed, to let go of the same
        final boolean[] axisOn = new boolean[10]; final int[] axisTarget = new int[10]; // d-pad hat, triggers, stick as d-pad
    }
    private final Object padLock = new Object();
    private final Map<Integer, Pad> pads = new HashMap<>();
    private final int[] touchHeld = new int[48];
    private final int[][] sent = new int[PLAYERS][48];
    /** the console's button for each spot, from the page; -1 nothing */
    private final int[] roles = new int[16];
    { for (int i = 0; i < 16; i++) roles[i] = i; }
    private boolean stickDpad = true;
    private final Map<String, Map<Integer, Integer>> learnedMaps = new HashMap<>();
    private volatile boolean padLearn;
    private int aiPort = -1;
    private boolean padSeen;
    private void padUsed() { if (!padSeen) { padSeen = true; event("{\"type\":\"pad\"}"); } }
    private static boolean fromPad(int source) {
        return (source & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD || (source & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK
            || (source & InputDevice.SOURCE_DPAD) == InputDevice.SOURCE_DPAD;
    }
    /** a game controller plugged in or paired (not the phone's own buttons, not a virtual device) */
    private static boolean isController(InputDevice d) {
        if (d == null || d.isVirtual()) return false;
        if (Build.VERSION.SDK_INT >= 29 && !d.isExternal()) return false;
        int s = d.getSources();
        return (s & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD || (s & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
    }
    private static int controllersConnected() {
        int n = 0;
        for (int id : InputDevice.getDeviceIds()) if (isController(InputDevice.getDevice(id))) n++;
        return n;
    }
    private static String modelOf(InputDevice d) {
        int v = d.getVendorId(), p = d.getProductId();
        return v != 0 || p != 0 ? String.format(java.util.Locale.ROOT, "%04x:%04x", v, p) : String.valueOf(d.getName());
    }

    /** the controller's state, giving it a player the first time it's used */
    private Pad padFor(InputDevice d) {
        Pad p = pads.get(d.getId());
        if (p != null) return p;
        p = new Pad();
        p.name = d.getName(); p.model = modelOf(d);
        boolean[] has = d.hasKeys(KeyEvent.KEYCODE_BUTTON_C);
        p.sonyGeneric = d.getVendorId() == 0x054c && has.length > 0 && has[0];
        boolean[] used = new boolean[PLAYERS];
        for (Pad o : pads.values()) used[o.port] = true;
        p.port = 0;
        for (int i = 0; i < PLAYERS; i++) if (!used[i]) { p.port = i; break; }
        pads.put(d.getId(), p);
        if (p.port == aiPort) aiOff("joined");
        padsEvent("joined", p);
        return p;
    }
    private void padsEvent(String what, Pad who) {
        try {
            JSONObject o = new JSONObject().put("type", "pads");
            JSONArray list = new JSONArray();
            for (Pad p : pads.values()) list.put(new JSONObject().put("name", p.name).put("player", p.port + 1).put("model", p.model));
            o.put("list", list);
            if (who != null) o.put(what, new JSONObject().put("name", who.name).put("player", who.port + 1));
            event(o.toString());
        } catch (Exception e) { /* only a message */ }
    }
    private int valueOf(int port, int id) {
        int v = 0;
        for (Pad p : pads.values()) if (p.port == port) v = Math.max(v, id >= 16 && id < 24 ? p.analog[id - 16] : p.held[id] > 0 ? 1 : 0);
        if (port == 0) v = Math.max(v, touchHeld[id]);
        return v;
    }
    /** tell the game about one button of one player, if it changed */
    private void push(int port, int id) {
        if (port < 0 || port >= PLAYERS || id < 0 || id >= 48) return;
        int v = valueOf(port, id);
        if (sent[port][id] != v) { sent[port][id] = v; if (loaded) SaLinkOsNative.nativeInput(port, id, v); }
    }
    private void pushAll(int port) { for (int i = 0; i < 48; i++) push(port, i); }
    private int targetOf(Pad p, int code) {
        Map<Integer, Integer> m = learnedMaps.get(p.model);
        if (m != null && m.containsKey(code)) return m.get(code);
        Integer spot = (p.sonyGeneric ? SONY_GENERIC : KEYS).get(code);
        if (spot == null) return -1;
        return roles[spot];
    }
    private void press(Pad p, int target, boolean down) {
        if (target < 0 || target >= 48) return;
        p.held[target] = Math.max(0, p.held[target] + (down ? 1 : -1));
        push(p.port, target);
    }
    /** a press made by an axis (d-pad hat, analog trigger, stick used as a d-pad), in slot 0-9 */
    private void axisPress(Pad p, int slot, boolean on, int spot) {
        if (p.axisOn[slot] == on) return;
        p.axisOn[slot] = on;
        if (on) { p.axisTarget[slot] = roles[spot]; press(p, roles[spot], true); }
        else press(p, p.axisTarget[slot], false);
    }
    private void releasePad(Pad p) {
        java.util.Arrays.fill(p.held, 0); java.util.Arrays.fill(p.analog, 0); p.keyTarget.clear(); java.util.Arrays.fill(p.axisOn, false);
        pushAll(p.port);
    }
    private android.hardware.input.InputManager.InputDeviceListener padListener;
    private void watchPads() {
        android.hardware.input.InputManager im = (android.hardware.input.InputManager) getSystemService(INPUT_SERVICE);
        if (im == null) return;
        padListener = new android.hardware.input.InputManager.InputDeviceListener() {
            @Override public void onInputDeviceAdded(int id) {
                // a controller connected: the page hides the touch controls now, before its first button press
                InputDevice d = InputDevice.getDevice(id);
                if (isController(d)) event("{\"type\":\"padconnected\",\"name\":" + JSONObject.quote(String.valueOf(d.getName())) + "}");
            }
            @Override public void onInputDeviceChanged(int id) { }
            @Override public void onInputDeviceRemoved(int id) {
                synchronized (padLock) {
                    Pad p = pads.remove(id);
                    if (p != null) { releasePad(p); padsEvent("left", p); }
                }
            }
        };
        im.registerInputDeviceListener(padListener, ui);
    }
    private void unwatchPads() {
        android.hardware.input.InputManager im = (android.hardware.input.InputManager) getSystemService(INPUT_SERVICE);
        if (im != null && padListener != null) im.unregisterInputDeviceListener(padListener);
        padListener = null;
    }
    private void aiOff(String why) {
        if (aiPort < 0) return;
        aiPort = -1;
        SaLinkOsNative.nativeAi(0, 0, 0);
        event("{\"type\":\"ai\",\"on\":false,\"why\":" + JSONObject.quote(why) + "}");
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int code = e.getKeyCode();
        InputDevice dev = e.getDevice();
        boolean padKey = code != KeyEvent.KEYCODE_BUTTON_MODE && (KEYS.containsKey(code) || KeyEvent.isGamepadButton(code));
        if (padKey && dev != null && fromPad(e.getSource()) && loaded) {
            boolean down = e.getAction() == KeyEvent.ACTION_DOWN, first = down && e.getRepeatCount() == 0;
            if (padLearn) { // setting up buttons: tell the page which key it was, the game gets nothing
                if (first) event("{\"type\":\"padkey\",\"code\":" + code + ",\"model\":" + JSONObject.quote(modelOf(dev)) + ",\"name\":" + JSONObject.quote(String.valueOf(dev.getName())) + "}");
                return true;
            }
            synchronized (padLock) {
                Pad p = padFor(dev);
                if (first) { int t = targetOf(p, code); p.keyTarget.put(code, t); press(p, t, true); }
                else if (e.getAction() == KeyEvent.ACTION_UP) { Integer t = p.keyTarget.remove(code); if (t != null) press(p, t, false); }
            }
            if (first) padUsed();
            return true;
        }
        if (code == KeyEvent.KEYCODE_BUTTON_MODE && e.getAction() == KeyEvent.ACTION_UP && pageReady) { event("{\"type\":\"back\"}"); return true; }
        return super.dispatchKeyEvent(e);
    }

    private static void stick(Pad p, int base, float x, float y) {
        float dz = 0.15f;
        float ax = Math.abs(x) < dz ? 0 : x, ay = Math.abs(y) < dz ? 0 : y;
        p.analog[base - 16] = ax > 0 ? (int) (ax * 32767) : 0; p.analog[base - 15] = ax < 0 ? (int) (-ax * 32767) : 0;
        p.analog[base - 14] = ay > 0 ? (int) (ay * 32767) : 0; p.analog[base - 13] = ay < 0 ? (int) (-ay * 32767) : 0;
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent e) {
        if ((e.getSource() & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK && e.getAction() == MotionEvent.ACTION_MOVE && loaded) {
            InputDevice dev = e.getDevice();
            if (dev == null || padLearn) return true;
            float x = e.getAxisValue(MotionEvent.AXIS_X), y = e.getAxisValue(MotionEvent.AXIS_Y);
            float hx = e.getAxisValue(MotionEvent.AXIS_HAT_X), hy = e.getAxisValue(MotionEvent.AXIS_HAT_Y);
            float lt = Math.max(e.getAxisValue(MotionEvent.AXIS_LTRIGGER), e.getAxisValue(MotionEvent.AXIS_BRAKE));
            float rt = Math.max(e.getAxisValue(MotionEvent.AXIS_RTRIGGER), e.getAxisValue(MotionEvent.AXIS_GAS));
            boolean active = Math.abs(x) > 0.5f || Math.abs(y) > 0.5f || Math.abs(hx) > 0.5f || Math.abs(hy) > 0.5f || lt > 0.4f || rt > 0.4f;
            synchronized (padLock) {
                Pad p = pads.get(dev.getId());
                if (p == null && !active) return true; // resting sticks don't claim a player
                if (p == null) p = padFor(dev);
                stick(p, 16, x, y); stick(p, 20, e.getAxisValue(MotionEvent.AXIS_Z), e.getAxisValue(MotionEvent.AXIS_RZ));
                for (int i = 16; i < 24; i++) push(p.port, i);
                axisPress(p, 0, hy < -0.5f, 4); axisPress(p, 1, hy > 0.5f, 5); axisPress(p, 2, hx < -0.5f, 6); axisPress(p, 3, hx > 0.5f, 7);
                axisPress(p, 4, lt > 0.4f, 12); axisPress(p, 5, rt > 0.4f, 13);
                // consoles without a stick: the left stick works the d-pad too
                axisPress(p, 6, stickDpad && y < -0.5f, 4); axisPress(p, 7, stickDpad && y > 0.5f, 5);
                axisPress(p, 8, stickDpad && x < -0.5f, 6); axisPress(p, 9, stickDpad && x > 0.5f, 7);
            }
            if (active) padUsed();
            return true;
        }
        return super.dispatchGenericMotionEvent(e);
    }

    /** the page's settings for controllers: {"roles":[16 console buttons by spot], "stickDpad":bool, "maps":{model:{key code:button}}} */
    private void setPadSettings(String json) {
        try {
            JSONObject o = new JSONObject(json);
            synchronized (padLock) {
                JSONArray r = o.optJSONArray("roles");
                if (r != null && r.length() == 16) for (int i = 0; i < 16; i++) roles[i] = r.optInt(i, i);
                stickDpad = o.optBoolean("stickDpad", stickDpad);
                JSONObject maps = o.optJSONObject("maps");
                if (maps != null) {
                    learnedMaps.clear();
                    for (java.util.Iterator<String> it = maps.keys(); it.hasNext(); ) {
                        String model = it.next(); JSONObject m = maps.optJSONObject(model);
                        if (m == null) continue;
                        Map<Integer, Integer> mm = new HashMap<>();
                        for (java.util.Iterator<String> k = m.keys(); k.hasNext(); ) { String code = k.next(); mm.put(Integer.parseInt(code), m.optInt(code, -1)); }
                        learnedMaps.put(model, mm);
                    }
                }
            }
        } catch (Exception e) { Log.w(TAG, "pad settings", e); }
    }

    // ---------- the overlay page ----------
    private void setStatus(String s) {
        status = s;
        event("{\"type\":\"status\",\"text\":" + (s == null ? "null" : JSONObject.quote(s)) + "}");
    }
    /**
     * A disc image made for another console, caught before the emulator trips over it: the PSP emulator
     * crashes on a PlayStation 2 disc instead of saying no. Reads the disc's own label (ISO 9660): PSP
     * discs say "PSP GAME", PlayStation ones "PLAYSTATION", and their SYSTEM.CNF says BOOT2 on a PS2.
     */
    private String wrongDisc(String lib, String path) {
        if (lib == null || !lib.contains("ppsspp") || path == null) return null;
        try (java.io.RandomAccessFile f = new java.io.RandomAccessFile(path, "r")) {
            if (f.length() < 18 * 2048) return null;
            byte[] pvd = new byte[2048];
            f.seek(16 * 2048); f.readFully(pvd);
            if (pvd[0] != 1 || !"CD001".equals(new String(pvd, 1, 5, "US-ASCII"))) return null; // not a plain disc image (.cso, .pbp)
            if (!new String(pvd, 8, 32, "US-ASCII").trim().startsWith("PLAYSTATION")) return null;
            boolean ps2 = f.length() > 900L * 1024 * 1024; // a DVD, if SYSTEM.CNF doesn't say
            int lba = le32(pvd, 158), len = Math.min(le32(pvd, 166), 64 * 1024);
            if (lba > 0 && len > 0 && (long) lba * 2048 + len <= f.length()) {
                byte[] dir = new byte[len];
                f.seek((long) lba * 2048); f.readFully(dir);
                for (int i = 0; i + 33 < dir.length; ) {
                    int n = dir[i] & 0xff;
                    if (n == 0) { i = (i / 2048 + 1) * 2048; continue; }
                    int nl = dir[i + 32] & 0xff;
                    if (i + 33 + nl > dir.length) break;
                    if (new String(dir, i + 33, nl, "US-ASCII").toUpperCase().startsWith("SYSTEM.CNF")) {
                        long at = (long) le32(dir, i + 2) * 2048; int sz = Math.min(le32(dir, i + 10), 2048);
                        if (sz > 0 && at + sz <= f.length()) {
                            byte[] cnf = new byte[sz]; f.seek(at); f.readFully(cnf);
                            ps2 = new String(cnf, "US-ASCII").contains("BOOT2");
                        }
                        break;
                    }
                    i += n;
                }
            }
            String t = title == null || title.isEmpty() ? "This game" : title;
            return ps2 ? t + " is a PlayStation 2 game, not a PSP game, so the PSP emulator can’t run it. PlayStation 2 games don’t play in SA LINK STATION yet."
                       : t + " is a PlayStation (PS1) game, not a PSP game. Add it under PlayStation to play it.";
        } catch (Exception e) {
            return null; // couldn't read it here: let the emulator try
        }
    }
    private static int le32(byte[] b, int o) { return (b[o] & 0xff) | (b[o + 1] & 0xff) << 8 | (b[o + 2] & 0xff) << 16 | (b[o + 3] & 0xff) << 24; }

    private void fail(String msg) {
        failed = true;
        ui.post(this::renderWhenNeeded);
        error = msg;
        Log.e(TAG, "failed: " + msg);
        event("{\"type\":\"error\",\"text\":" + JSONObject.quote(msg) + "}");
    }
    private void toast(String s) { event("{\"type\":\"toast\",\"text\":" + JSONObject.quote(s) + "}"); }
    private void event(String json) {
        ui.post(() -> {
            if (web != null) web.evaluateJavascript("window.osEvent&&osEvent(" + json + ")", null);
        });
    }

    // page updates the app passed over (SaLinkOsPlugin.webFiles), used while they're newer than the app
    private int webVersion = -1;
    private static String readText(InputStream in) throws java.io.IOException {
        try (InputStream i = in) {
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
            while ((n = i.read(buf)) > 0) b.write(buf, 0, n);
            return b.toString("UTF-8");
        }
    }
    private File webDir() {
        if (webVersion < 0) {
            webVersion = 0;
            try {
                File dir = new File(new File(getFilesDir(), "os"), "web");
                int over = Integer.parseInt(readText(new java.io.FileInputStream(new File(dir, ".version"))).trim());
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"version\"\\s*:\\s*(\\d+)").matcher(readText(getAssets().open("public/app-update.json")));
                int mine = m.find() ? Integer.parseInt(m.group(1)) : 0;
                if (over > mine) webVersion = over;
                note("page update for the game screen: " + over + " (app " + mine + ")" + (over > mine ? ", using it" : ", the app is newer"));
            } catch (Exception e) { /* none */ }
        }
        return webVersion > 0 ? new File(new File(getFilesDir(), "os"), "web") : null;
    }

    private WebResourceResponse serve(Uri u) {
        if (u == null || !"wessage.github.io".equals(u.getHost())) return null;
        String p = u.getPath() == null ? "/" : u.getPath();
        if (p.startsWith("/sa-link-station/")) p = p.substring("/sa-link-station".length());
        if (p.endsWith("/")) p += "index.html";
        if (p.contains("..")) return notFound();
        try {
            File web = webDir(), f = web == null ? null : new File(web, p.substring(1));
            InputStream in = f != null && f.isFile() ? new java.io.FileInputStream(f) : getAssets().open("public" + p);
            WebResourceResponse r = new WebResourceResponse(mime(p), mime(p).startsWith("text/") || p.endsWith(".js") ? "UTF-8" : null, in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            h.put("Access-Control-Allow-Origin", "*");
            r.setResponseHeaders(h);
            return r;
        } catch (Exception e) {
            return notFound();
        }
    }
    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", new HashMap<>(), new java.io.ByteArrayInputStream(new byte[0]));
    }
    private static String mime(String p) {
        String l = p.toLowerCase();
        if (l.endsWith(".html")) return "text/html";
        if (l.endsWith(".js") || l.endsWith(".mjs")) return "text/javascript";
        if (l.endsWith(".css")) return "text/css";
        if (l.endsWith(".json") || l.endsWith(".webmanifest")) return "application/json";
        if (l.endsWith(".svg")) return "image/svg+xml";
        if (l.endsWith(".png")) return "image/png";
        if (l.endsWith(".jpg") || l.endsWith(".jpeg")) return "image/jpeg";
        if (l.endsWith(".woff2")) return "font/woff2";
        if (l.endsWith(".woff")) return "font/woff";
        if (l.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private static String tail(File f, int max) {
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            long len = r.length(), from = Math.max(0, len - max);
            byte[] b = new byte[(int) (len - from)];
            r.seek(from);
            r.readFully(b);
            return new String(b, "UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    /** What the overlay page (www/js/os.js) can call. Runs on a WebView thread. */
    private class Bridge {
        @JavascriptInterface
        public String info() {
            try {
                JSONObject o = new JSONObject();
                o.put("console", consoleId); o.put("title", title); o.put("gameId", gameId); o.put("engine", engine);
                o.put("loaded", loaded); o.put("failed", failed); o.put("status", status); o.put("error", error);
                o.put("aspect", loaded ? SaLinkOsNative.nativeAspect() : 0);
                o.put("hasAuto", stateFile("auto").exists());
                o.put("needsFiles", awaitingFiles);
                o.put("controllers", controllersConnected());
                o.put("graphics", graphicsMode);
                o.put("level", graphicsLevel);
                o.put("gpu", gpu);
                JSONArray slots = new JSONArray();
                for (int n = 1; n <= 4; n++) { File f = stateFile(String.valueOf(n)); slots.put(f.exists() ? f.lastModified() : 0); }
                o.put("slots", slots);
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }
        @JavascriptInterface public String prefs() { return prefsJson == null ? "{}" : prefsJson; }
        @JavascriptInterface public void ready() { pageReady = true; }
        @JavascriptInterface
        public void input(int id, int value) {
            if (!loaded || exiting || id < 0 || id >= 48) return;
            synchronized (padLock) { touchHeld[id] = Math.max(0, value); push(0, id); }
        }
        /** controllers: see setPadSettings */
        @JavascriptInterface public void padSettings(String json) { setPadSettings(json); }
        /** setting up buttons: keys go to the page ("padkey" events) instead of the game */
        @JavascriptInterface
        public void padLearn(boolean on) {
            padLearn = on;
            if (on) synchronized (padLock) { for (Pad p : pads.values()) releasePad(p); }
        }
        @JavascriptInterface public void pads() { synchronized (padLock) { padsEvent("now", null); } }
        /** player 1 and player 2 trade controllers */
        @JavascriptInterface
        public void swapPads() {
            synchronized (padLock) {
                for (Pad p : pads.values()) { releasePad(p); if (p.port == 0) p.port = 1; else if (p.port == 1) p.port = 0; }
                for (Pad p : pads.values()) if (p.port == aiPort) aiOff("joined");
                pushAll(0); pushAll(1);
                padsEvent("swapped", null);
            }
        }
        /** the buddy plays player `port` (2-4 as 1-3) with these jump and fire buttons; 0 turns it off. False: a controller has that player */
        @JavascriptInterface
        public boolean ai(int port, int jump, int fire) {
            synchronized (padLock) {
                if (port <= 0) { aiPort = -1; SaLinkOsNative.nativeAi(0, 0, 0); return true; }
                if (port >= PLAYERS) return false;
                for (Pad p : pads.values()) if (p.port == port) return false;
                aiPort = port;
                for (int i = 0; i < 48; i++) sent[port][i] = 0;
                SaLinkOsNative.nativeAi(port, jump, fire);
                return true;
            }
        }
        @JavascriptInterface public void aiJoin() { SaLinkOsNative.nativeAiJoin(); }
        @JavascriptInterface
        public void rect(float x, float y, float w, float h) {
            rect[0] = x; rect[1] = y; rect[2] = w; rect[3] = h;
            applyRect();
        }
        @JavascriptInterface public String options() { return optionsText; }
        @JavascriptInterface
        public void setOption(String key, String value) {
            if (!loaded || gl == null) return;
            optStore.edit().putString(key, value).apply();
            gl.queueEvent(() -> { SaLinkOsNative.nativeSetOption(key, value); optionsText = SaLinkOsNative.nativeOptions(); });
        }
        @JavascriptInterface public String log() { return tail(new File(osDir, "last.log"), 24000); }
        @JavascriptInterface
        public void action(String a) {
            ui.post(() -> act(a));
        }
    }

    private void act(String a) {
        if (a == null) return;
        switch (a) {
            case "quit": quit(true); return;
            case "quit-nosave": quit(false); return;
            case "allow-files":
                askedFiles = true;
                // Android restarts SA LINK STATION when All files access is switched on: start this game again then
                getSharedPreferences("salinkos", MODE_PRIVATE).edit().putString("retry", gameId).putLong("retryAt", System.currentTimeMillis()).commit();
                new File(osDir, "session.txt").delete();
                askForFiles();
                return;
            case "menu-open": menuPaused = true; if (loaded) updatePause(); return;
            case "menu-close": menuPaused = false; if (loaded) updatePause(); return;
            case "pause": touchPaused = true; if (loaded) updatePause(); return;
            case "resume": touchPaused = false; if (loaded) updatePause(); return;
            case "fast": fastOn = true; SaLinkOsNative.nativeFast(true); return;
            case "normal": fastOn = false; SaLinkOsNative.nativeFast(false); return;
            default: break;
        }
        if (!loaded || gl == null || exiting) return;
        if (a.equals("reset")) { gl.queueEvent(SaLinkOsNative::nativeReset); toast("Restarted"); return; }
        if (a.startsWith("graphics:")) { // chosen in the menu: kept for this game
            graphicsMode = a.substring(9);
            if (!"auto".equals(graphicsMode)) learned.edit().remove(gameId).apply();
            final int use = startLevel();
            graphicsLevel = use;
            gl.queueEvent(() -> { SaLinkOsNative.nativeGraphics(use); optionsText = SaLinkOsNative.nativeOptions(); });
            return;
        }
        if (a.startsWith("save:") || a.startsWith("load:")) {
            String slot = a.substring(5);
            boolean save = a.startsWith("save:");
            File f = stateFile(slot);
            gl.queueEvent(() -> {
                boolean ok = save ? SaLinkOsNative.nativeSaveState(f.getPath()) : f.exists() && SaLinkOsNative.nativeLoadState(f.getPath());
                String what = slot.equals("auto") ? "your progress" : "slot " + slot;
                toast(ok ? (save ? "Saved to " + what : "Loaded " + what) : (save ? "Couldn’t save to " + what : "Couldn’t load " + what));
                event("{\"type\":\"slots\"}");
            });
        }
    }
}
