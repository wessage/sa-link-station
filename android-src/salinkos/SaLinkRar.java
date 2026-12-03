// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
package com.wessage.salinkstation;

// Unpacks .rar games (android-src/salinkos/cpp/rarjni.cpp), with UnRAR in a library of its own.
final class SaLinkRar {
    static { System.loadLibrary("salinkrar"); }
    private SaLinkRar() {}

    /** Unpacks a .rar file into dir. Returns the unpacked files' names, one per line, or "!" and a message. */
    static native String nativeUnrar(String archive, String dir);
    /** How far nativeUnrar is, in thousandths. Safe from any thread. */
    static native int nativeRarProgress();
}
