// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS — unpacks .rar games so any emulator can read them, with the UnRAR library (unrar/, by
// Alexander Roshal). It is built as a library of its own (libsalinkrar.so) because of UnRAR's license:
//   UnRAR source code may be used in any software to handle RAR archives without limitations free of
//   charge, but cannot be used to develop RAR (WinRAR) compatible archiver and to re-create RAR
//   compression algorithm, which is proprietary. Distribution of modified UnRAR source code in separate
//   form or as a part of other software is permitted, provided that full text of this paragraph, starting
//   from "UnRAR source code" words, is included in license, or in documentation if license is not
//   available, and in source code comments of resulting package.
// The UnRAR source in unrar/ is unmodified; its full license is unrar/license.txt.
#ifndef UNRAR_TEST
#include <jni.h>
#endif
#include <string>
#include "unrar/rar.hpp"

static volatile long long rar_done, rar_total;

static int CALLBACK progress(UINT msg, LPARAM, LPARAM p1, LPARAM p2) {
  switch (msg) {
    case UCM_PROCESSDATA: rar_done += (long long)p2; return 1;
    case UCM_NEEDPASSWORD: case UCM_NEEDPASSWORDW: return -1;          // no password to give
    case UCM_CHANGEVOLUME: case UCM_CHANGEVOLUMEW: return p2 == RAR_VOL_ASK ? -1 : 1; // a missing part stops it
    case UCM_LARGEDICT: return 1;
    default: return 1;
  }
}

static void utf8(std::string &out, const wchar_t *w) {
  for (; w && *w; w++) {
    unsigned c = (unsigned)*w;
    if (c < 0x80) out += (char)c;
    else if (c < 0x800) { out += (char)(0xc0 | (c >> 6)); out += (char)(0x80 | (c & 0x3f)); }
    else if (c < 0x10000) { out += (char)(0xe0 | (c >> 12)); out += (char)(0x80 | ((c >> 6) & 0x3f)); out += (char)(0x80 | (c & 0x3f)); }
    else { out += (char)(0xf0 | (c >> 18)); out += (char)(0x80 | ((c >> 12) & 0x3f)); out += (char)(0x80 | ((c >> 6) & 0x3f)); out += (char)(0x80 | (c & 0x3f)); }
  }
}

static const char *why(int code) {
  switch (code) {
    case ERAR_MISSING_PASSWORD: case ERAR_BAD_PASSWORD: return "This .rar file is password-protected";
    case ERAR_EOPEN: return "A part of this .rar game is missing. Keep all its parts (.part1.rar, .part2.rar...) in the same folder";
    case ERAR_ECREATE: case ERAR_EWRITE: return "Couldn't write the game. Is the phone's storage full?";
    case ERAR_BAD_DATA: case ERAR_BAD_ARCHIVE: case ERAR_UNKNOWN_FORMAT: return "This .rar file is damaged or not fully downloaded";
    case ERAR_NO_MEMORY: case ERAR_LARGE_DICT: return "This .rar file needs more memory to unpack than the phone allows. Unpack it on a computer";
    default: return "Couldn't unpack the .rar file";
  }
}

// Unpacks arc into dir. Returns an empty string and fills list (one name per line) when it worked,
// otherwise the reason it didn't.
std::string salinkos_unrar(const char *arc, const char *dir, std::string &list) {
  std::string err;
  rar_done = 0; rar_total = 0;

  // first pass: the total size, for progress
  RAROpenArchiveDataEx od = {};
  od.ArcName = const_cast<char *>(arc);
  od.OpenMode = RAR_OM_LIST;
  HANDLE h = RAROpenArchiveEx(&od);
  static RARHeaderDataEx hd;
  if (h && !od.OpenResult) {
    memset(&hd, 0, sizeof hd);
    while (RARReadHeaderEx(h, &hd) == ERAR_SUCCESS) {
      if (!(hd.Flags & RHDF_DIRECTORY)) rar_total += ((long long)hd.UnpSizeHigh << 32) | hd.UnpSize;
      if (RARProcessFile(h, RAR_SKIP, nullptr, nullptr) != ERAR_SUCCESS) break;
    }
    RARCloseArchive(h);
  }

  od = {};
  od.ArcName = const_cast<char *>(arc);
  od.OpenMode = RAR_OM_EXTRACT;
  od.Callback = progress;
  h = RAROpenArchiveEx(&od);
  if (!h || od.OpenResult) {
    int code = od.OpenResult ? (int)od.OpenResult : ERAR_EOPEN;
    err = code == ERAR_EOPEN ? "Couldn't open the .rar file" : why(code);
    if (h) RARCloseArchive(h);
    return err;
  }
  memset(&hd, 0, sizeof hd);
  int r;
  while ((r = RARReadHeaderEx(h, &hd)) == ERAR_SUCCESS) {
    int p = RARProcessFile(h, RAR_EXTRACT, const_cast<char *>(dir), nullptr);
    if (p != ERAR_SUCCESS) { err = why(p); break; }
    if (!(hd.Flags & RHDF_DIRECTORY)) { // UnRAR keeps every file inside dir; the list is only a report
      std::string name;
      utf8(name, hd.FileNameW);
      for (char &c : name) if (c == '\\') c = '/';
      list += name; list += '\n';
    }
  }
  if (err.empty() && r != ERAR_END_ARCHIVE) err = why(r);
  RARCloseArchive(h);
  return err;
}

#ifndef UNRAR_TEST
// Java strings in and out go through UTF-16, because JNI's own "UTF-8" spells emoji differently
static std::string from_java(JNIEnv *env, jstring js) {
  std::string out;
  jsize n = env->GetStringLength(js);
  const jchar *w = env->GetStringChars(js, nullptr);
  std::wstring wide;
  for (jsize i = 0; i < n; i++) {
    unsigned c = w[i];
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < n && w[i + 1] >= 0xdc00 && w[i + 1] < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (w[i + 1] - 0xdc00); i++; }
    wide += (wchar_t)c;
  }
  env->ReleaseStringChars(js, w);
  utf8(out, wide.c_str());
  return out;
}
static jstring to_java(JNIEnv *env, const std::string &s) {
  std::u16string w;
  for (size_t i = 0; i < s.size();) {
    unsigned char b = (unsigned char)s[i];
    unsigned c, k;
    if (b < 0x80) { c = b; k = 0; } else if (b >= 0xf0) { c = b & 7; k = 3; } else if (b >= 0xe0) { c = b & 15; k = 2; } else { c = b & 31; k = 1; }
    i++;
    while (k-- && i < s.size()) c = (c << 6) | ((unsigned char)s[i++] & 0x3f);
    if (c >= 0x10000) { c -= 0x10000; w += (char16_t)(0xd800 | (c >> 10)); w += (char16_t)(0xdc00 | (c & 0x3ff)); }
    else w += (char16_t)c;
  }
  return env->NewString(reinterpret_cast<const jchar *>(w.data()), (jsize)w.size());
}

extern "C" JNIEXPORT jstring JNICALL Java_com_wessage_salinkstation_SaLinkRar_nativeUnrar(JNIEnv *env, jclass, jstring jarc, jstring jdir) {
  std::string arc = from_java(env, jarc), dir = from_java(env, jdir), list;
  std::string err = salinkos_unrar(arc.c_str(), dir.c_str(), list);
  return to_java(env, err.empty() ? list : "!" + err);
}

// how far the unpacking is, in thousandths
extern "C" JNIEXPORT jint JNICALL Java_com_wessage_salinkstation_SaLinkRar_nativeRarProgress(JNIEnv *, jclass) {
  return rar_total > 0 ? (jint)(rar_done * 1000 / rar_total) : 0;
}
#endif
