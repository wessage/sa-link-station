// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
package com.wessage.salinkstation;

// The SA LINK OS engine (android-src/salinkos/cpp/salinkos.c). Everything except input, pause, fast
// forward and audio must be called on the GL render thread.
final class SaLinkOsNative {
    static { System.loadLibrary("salinkos"); }
    private SaLinkOsNative() {}

    static native void nativeLogFile(String path);
    static native void nativeLog(String line);
    /** Loads the emulator and the game. Returns null when it's running, otherwise a message for the player. */
    static native String nativeLoad(String core, String game, String systemDir, String saveDir, String sramPath, String[] options, int graphicsLevel);
    static native void nativeGraphics(int level);
    static native int nativeGraphicsLevel();
    static native int nativeRuns();
    static native void nativeContextReset();
    static native void nativeSurface(int width, int height);
    static native void nativeRect(float x, float y, float width, float height);
    static native void nativeFrame(long nanos);
    /** port 0-3 (players 1-4); id 0-23 buttons and sticks, 32-47 buttons 0-15 with turbo */
    static native void nativeInput(int port, int id, int value);
    /** the computer plays port 1-3 with these jump and fire buttons (RetroPad ids); 0 turns it off */
    static native void nativeAi(int port, int jump, int fire);
    /** the computer player presses Start once, to join in */
    static native void nativeAiJoin();
    static native void nativePause(boolean paused);
    static native void nativeFast(boolean fast);
    static native void nativeReset();
    static native double nativeSampleRate();
    static native double nativeFps();
    static native float nativeAspect();
    static native boolean nativeShutdown();
    static native int nativeAudio(short[] out);
    static native boolean nativeSaveState(String path);
    static native boolean nativeLoadState(String path);
    static native String nativeOptions();
    static native void nativeSetOption(String key, String value);
    static native boolean nativeViewport(int[] out);
    static native String nativeMessage();
    static native void nativeUnload();
    /** This game draws with Vulkan: the window Vulkan checks the screen with. Before nativeLoad. False: no Vulkan here. */
    static native boolean nativeVulkan(android.view.Surface window);
    /** The Vulkan GPU in use, or "" with OpenGL. */
    static native String nativeVulkanGpu();
    /** Unpacks a .7z file into dir. Returns the unpacked files' names, one per line, or "!" and a message. */
    static native String nativeUnpack7z(String archive, String dir);
    /** How far nativeUnpack7z is, in thousandths. Safe from any thread. */
    static native int nativeUnpackProgress();
}
