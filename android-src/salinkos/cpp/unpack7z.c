// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
/*
 * SA LINK OS — unpacks .7z games so any emulator can read them. Uses the 7-Zip C decoder (lzma/, public
 * domain, by Igor Pavlov). Big games are decoded straight to files as they stream in (LZMA, LZMA2 and
 * stored data), so a 2 GB disc image never has to fit in memory; other methods decode in memory.
 */
#include <jni.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include "lzma/7z.h"
#include "lzma/7zAlloc.h"
#include "lzma/7zCrc.h"
#include "lzma/7zFile.h"
#include "lzma/Alloc.h"
#include "lzma/Lzma2Dec.h"
#include "lzma/LzmaDec.h"

#define K_COPY 0
#define K_LZMA2 0x21
#define K_LZMA 0x30101

static volatile long long un_done, un_total;
static char un_err[400];

static void mkdirs(const char *path) { /* every folder in path, not the last part */
   char tmp[2048]; snprintf(tmp, sizeof tmp, "%s", path);
   for (char *p = tmp + 1; *p; p++) if (*p == '/') { *p = 0; mkdir(tmp, 0755); *p = '/'; }
}
/* the file's name inside the archive, as UTF-8, with "/" separators; NULL if it tries to leave the folder */
static char *entry_name(const CSzArEx *db, UInt32 i) {
   size_t len = SzArEx_GetFileNameUtf16(db, i, NULL);
   UInt16 *w = malloc(len * sizeof(UInt16));
   SzArEx_GetFileNameUtf16(db, i, w);
   char *out = malloc(len * 4 + 1), *o = out;
   for (size_t k = 0; k < len && w[k]; k++) {
      unsigned c = w[k];
      if (c >= 0xd800 && c < 0xdc00 && k + 1 < len && w[k + 1] >= 0xdc00 && w[k + 1] < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (w[k + 1] - 0xdc00); k++; }
      if (c == '\\') c = '/';
      if (c < 0x80) *o++ = (char)c;
      else if (c < 0x800) { *o++ = (char)(0xc0 | (c >> 6)); *o++ = (char)(0x80 | (c & 0x3f)); }
      else if (c < 0x10000) { *o++ = (char)(0xe0 | (c >> 12)); *o++ = (char)(0x80 | ((c >> 6) & 0x3f)); *o++ = (char)(0x80 | (c & 0x3f)); }
      else { *o++ = (char)(0xf0 | (c >> 18)); *o++ = (char)(0x80 | ((c >> 12) & 0x3f)); *o++ = (char)(0x80 | ((c >> 6) & 0x3f)); *o++ = (char)(0x80 | (c & 0x3f)); }
   }
   *o = 0;
   free(w);
   char *s = out;
   while (*s == '/') s++;
   if (!*s || strstr(s, "../") || !strcmp(s, "..") || (strlen(s) >= 3 && !strcmp(s + strlen(s) - 3, "/.."))) { free(out); return NULL; }
   memmove(out, s, strlen(s) + 1);
   return out;
}

typedef struct { const char *dir; FILE *f; UInt32 file, end; UInt64 left; const CSzArEx *db; char *list; size_t list_len, list_cap; } writer_t;
static void list_add(writer_t *w, const char *name) {
   size_t n = strlen(name) + 1;
   if (w->list_len + n + 1 > w->list_cap) { w->list_cap = (w->list_len + n + 1) * 2; w->list = realloc(w->list, w->list_cap); }
   memcpy(w->list + w->list_len, name, n - 1); w->list_len += n; w->list[w->list_len - 1] = '\n'; w->list[w->list_len] = 0;
}
/* opens the next file of the folder that has bytes in it (directories and empty files are made up front) */
static int next_file(writer_t *w) {
   if (w->f) { fclose(w->f); w->f = NULL; }
   while (w->file < w->end) {
      UInt32 i = w->file++;
      if (SzArEx_IsDir(w->db, i)) continue;
      UInt64 size = SzArEx_GetFileSize(w->db, i);
      char *name = entry_name(w->db, i);
      if (!name) continue;
      char path[2048]; snprintf(path, sizeof path, "%s/%s", w->dir, name);
      mkdirs(path);
      w->f = fopen(path, "wb");
      if (!w->f) { snprintf(un_err, sizeof un_err, "Couldn't write %s (%s)", name, strerror(errno)); free(name); return -1; }
      if (size) list_add(w, name); /* empty ones were listed up front */
      free(name);
      w->left = size;
      if (size) return 0;
      fclose(w->f); w->f = NULL;
   }
   return 0;
}
static int write_out(writer_t *w, const Byte *p, size_t n) {
   while (n) {
      if (!w->f || !w->left) { if (next_file(w)) return -1; if (!w->f) return 0; /* trailing bytes: nothing left to write */ }
      size_t k = n < w->left ? n : (size_t)w->left;
      if (fwrite(p, 1, k, w->f) != k) { snprintf(un_err, sizeof un_err, "Couldn't write the game: %s. Is the phone's storage full?", strerror(errno)); return -1; }
      p += k; n -= k; w->left -= k; un_done += (long long)k;
   }
   return 0;
}

/* one solid block decoded as it streams; returns 0, -1 for an error, 1 if this method needs the in-memory way */
static int stream_folder(const char *archive, const CSzArEx *db, UInt32 fi, writer_t *w) {
   CSzData sd;
   sd.Data = db->db.CodersData + db->db.FoCodersOffsets[fi];
   sd.Size = db->db.FoCodersOffsets[fi + 1] - db->db.FoCodersOffsets[fi];
   CSzFolder folder;
   if (SzGetNextFolderItem(&folder, &sd) != SZ_OK) return 1;
   if (folder.NumCoders != 1 || folder.NumPackStreams != 1) return 1;
   UInt32 method = folder.Coders[0].MethodID;
   if (method != K_COPY && method != K_LZMA && method != K_LZMA2) return 1;
   const Byte *props = db->db.CodersData + db->db.FoCodersOffsets[fi] + folder.Coders[0].PropsOffset;
   UInt32 ps = db->db.FoStartPackStreamIndex[fi];
   UInt64 packPos = db->dataPos + db->db.PackPositions[ps], packLeft = db->db.PackPositions[ps + 1] - db->db.PackPositions[ps];
   UInt64 outLeft = SzAr_GetFolderUnpackSize(&db->db, fi);

   FILE *in = fopen(archive, "rb");
   if (!in || fseeko(in, (off_t)packPos, SEEK_SET)) { if (in) fclose(in); snprintf(un_err, sizeof un_err, "Couldn't read the archive"); return -1; }
   CLzmaDec lz; CLzma2Dec lz2;
   LzmaDec_CONSTRUCT(&lz); Lzma2Dec_CONSTRUCT(&lz2);
   if (method == K_LZMA) { if (folder.Coders[0].PropsSize < LZMA_PROPS_SIZE || LzmaDec_Allocate(&lz, props, LZMA_PROPS_SIZE, &g_Alloc) != SZ_OK) { fclose(in); return 1; } LzmaDec_Init(&lz); }
   if (method == K_LZMA2) { if (folder.Coders[0].PropsSize < 1 || Lzma2Dec_Allocate(&lz2, props[0], &g_Alloc) != SZ_OK) { fclose(in); return 1; } Lzma2Dec_Init(&lz2); }
   const size_t IN = 1 << 18, OUT = 1 << 20;
   Byte *inBuf = malloc(IN), *outBuf = malloc(OUT);
   size_t inPos = 0, inSize = 0;
   int rc = 0;
   while (outLeft > 0) {
      if (inPos == inSize && packLeft > 0) {
         inSize = fread(inBuf, 1, packLeft < IN ? (size_t)packLeft : IN, in);
         if (!inSize) { snprintf(un_err, sizeof un_err, "The archive ends early: it may be damaged or not fully downloaded"); rc = -1; break; }
         packLeft -= inSize; inPos = 0;
      }
      if (method == K_COPY) {
         size_t n = inSize - inPos; if (n > outLeft) n = (size_t)outLeft;
         if (!n) { snprintf(un_err, sizeof un_err, "The archive ends early"); rc = -1; break; }
         if (write_out(w, inBuf + inPos, n)) { rc = -1; break; }
         inPos += n; outLeft -= n;
         continue;
      }
      SizeT outN = outLeft < OUT ? (SizeT)outLeft : OUT, inN = inSize - inPos;
      ELzmaStatus st;
      SRes res = method == K_LZMA ? LzmaDec_DecodeToBuf(&lz, outBuf, &outN, inBuf + inPos, &inN, LZMA_FINISH_ANY, &st)
                                  : Lzma2Dec_DecodeToBuf(&lz2, outBuf, &outN, inBuf + inPos, &inN, LZMA_FINISH_ANY, &st);
      inPos += inN; outLeft -= outN;
      if (outN && write_out(w, outBuf, outN)) { rc = -1; break; }
      if (res != SZ_OK) { snprintf(un_err, sizeof un_err, "The archive is damaged (error %d)", res); rc = -1; break; }
      if (!outN && !inN && (inPos == inSize && packLeft == 0)) { if (outLeft) { snprintf(un_err, sizeof un_err, "The archive ends early"); rc = -1; } break; }
   }
   if (!rc) { if (next_file(w)) rc = -1; } /* empty files at the end of the folder */
   if (w->f) { fclose(w->f); w->f = NULL; }
   free(inBuf); free(outBuf);
   if (method == K_LZMA) LzmaDec_Free(&lz, &g_Alloc);
   if (method == K_LZMA2) Lzma2Dec_Free(&lz2, &g_Alloc);
   fclose(in);
   return rc;
}

/* Unpacks arc into dir. On success *list holds the unpacked files' names, one per line, and NULL is returned;
 * otherwise a message for the player. */
const char *salinkos_unpack7z(const char *arc, const char *dir, char **list) {
   un_done = 0; un_total = 0; un_err[0] = 0;
   CFileInStream archiveStream;
   CLookToRead2 look;
   CSzArEx db;
   ISzAlloc alloc = g_Alloc, allocTemp = g_Alloc;
   writer_t w; memset(&w, 0, sizeof w);
   w.dir = dir; w.db = &db;
   w.list = malloc(256); w.list_cap = 256; w.list[0] = 0;
   int opened = 0, ok = 0;
   Byte *buf = NULL;

   if (InFile_Open(&archiveStream.file, arc)) { snprintf(un_err, sizeof un_err, "Couldn't open the archive"); goto done; }
   FileInStream_CreateVTable(&archiveStream);
   archiveStream.wres = 0;
   LookToRead2_CreateVTable(&look, False);
   look.buf = (Byte *)ISzAlloc_Alloc(&alloc, 1 << 18);
   look.bufSize = 1 << 18;
   look.realStream = &archiveStream.vt;
   LookToRead2_INIT(&look)
   CrcGenerateTable();
   SzArEx_Init(&db);
   if (SzArEx_Open(&db, &look.vt, &alloc, &allocTemp) != SZ_OK) {
      snprintf(un_err, sizeof un_err, "This .7z file can't be read: it may be damaged, not fully downloaded, or password-protected");
      File_Close(&archiveStream.file); ISzAlloc_Free(&alloc, look.buf); goto done;
   }
   opened = 1;
   un_total = (long long)db.UnpackPositions[db.NumFiles];
   mkdir(dir, 0755);
   /* folders and empty files first */
   for (UInt32 i = 0; i < db.NumFiles; i++) {
      if (db.FileToFolder[i] != (UInt32)-1 && !SzArEx_IsDir(&db, i)) continue;
      char *name = entry_name(&db, i);
      if (!name) continue;
      char path[2048]; snprintf(path, sizeof path, "%s/%s", dir, name);
      mkdirs(path);
      if (SzArEx_IsDir(&db, i)) mkdir(path, 0755);
      else { FILE *f = fopen(path, "wb"); if (f) fclose(f); list_add(&w, name); }
      free(name);
   }
   UInt32 blockIndex = (UInt32)-1;
   size_t bufSize = 0;
   for (UInt32 fi = 0; fi < db.db.NumFolders; fi++) {
      w.file = db.FolderToFile[fi]; w.end = db.FolderToFile[fi + 1];
      int r = stream_folder(arc, &db, fi, &w);
      if (r < 0) goto close;
      if (r == 0) continue;
      /* other methods (filters, PPMd...): decoded in memory, one solid block at a time */
      if (SzAr_GetFolderUnpackSize(&db.db, fi) > ((UInt64)1 << 31)) { snprintf(un_err, sizeof un_err, "This .7z uses a packing method that's too big to unpack on the phone. Unpack it on a computer, or repack it with standard 7z settings"); goto close; }
      for (UInt32 i = w.file; i < w.end; i++) {
         if (SzArEx_IsDir(&db, i)) continue;
         size_t offset = 0, got = 0;
         if (SzArEx_Extract(&db, &look.vt, i, &blockIndex, &buf, &bufSize, &offset, &got, &alloc, &allocTemp) != SZ_OK) {
            snprintf(un_err, sizeof un_err, "This .7z file can't be unpacked: it may be damaged or use an unsupported method"); goto close;
         }
         char *name = entry_name(&db, i);
         if (!name) continue;
         char path[2048]; snprintf(path, sizeof path, "%s/%s", dir, name);
         mkdirs(path);
         FILE *f = fopen(path, "wb");
         if (!f || fwrite(buf + offset, 1, got, f) != got) { if (f) fclose(f); snprintf(un_err, sizeof un_err, "Couldn't write %s. Is the phone's storage full?", name); free(name); goto close; }
         fclose(f);
         list_add(&w, name);
         free(name);
         un_done += (long long)got;
      }
   }
   ok = 1;
close:
   if (w.f) fclose(w.f);
   ISzAlloc_Free(&alloc, buf);
   SzArEx_Free(&db, &alloc);
   ISzAlloc_Free(&alloc, look.buf);
   File_Close(&archiveStream.file);
done:
   (void)opened;
   if (ok) { *list = w.list; return NULL; }
   free(w.list);
   *list = NULL;
   return un_err[0] ? un_err : "Couldn't unpack the archive";
}

#ifndef UNPACK_TEST
/* Java strings in and out go through UTF-16, because JNI's own "UTF-8" spells emoji differently */
static char *from_java(JNIEnv *env, jstring js) {
   jsize n = (*env)->GetStringLength(env, js);
   const jchar *w = (*env)->GetStringChars(env, js, NULL);
   char *out = malloc((size_t)n * 3 + 1), *o = out;
   for (jsize i = 0; i < n; i++) {
      unsigned c = w[i];
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < n && w[i + 1] >= 0xdc00 && w[i + 1] < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (w[i + 1] - 0xdc00); i++; }
      if (c < 0x80) *o++ = (char)c;
      else if (c < 0x800) { *o++ = (char)(0xc0 | (c >> 6)); *o++ = (char)(0x80 | (c & 0x3f)); }
      else if (c < 0x10000) { *o++ = (char)(0xe0 | (c >> 12)); *o++ = (char)(0x80 | ((c >> 6) & 0x3f)); *o++ = (char)(0x80 | (c & 0x3f)); }
      else { *o++ = (char)(0xf0 | (c >> 18)); *o++ = (char)(0x80 | ((c >> 12) & 0x3f)); *o++ = (char)(0x80 | ((c >> 6) & 0x3f)); *o++ = (char)(0x80 | (c & 0x3f)); }
   }
   *o = 0;
   (*env)->ReleaseStringChars(env, js, w);
   return out;
}
static jstring to_java(JNIEnv *env, const char *s) {
   size_t len = strlen(s), n = 0;
   jchar *w = malloc((len + 1) * sizeof(jchar));
   for (size_t i = 0; i < len;) {
      unsigned char b = (unsigned char)s[i++];
      unsigned c, k;
      if (b < 0x80) { c = b; k = 0; } else if (b >= 0xf0) { c = b & 7; k = 3; } else if (b >= 0xe0) { c = b & 15; k = 2; } else { c = b & 31; k = 1; }
      while (k-- && i < len) c = (c << 6) | ((unsigned char)s[i++] & 0x3f);
      if (c >= 0x10000) { c -= 0x10000; w[n++] = (jchar)(0xd800 | (c >> 10)); w[n++] = (jchar)(0xdc00 | (c & 0x3ff)); }
      else w[n++] = (jchar)c;
   }
   jstring out = (*env)->NewString(env, w, (jsize)n);
   free(w);
   return out;
}

/* Unpacks archive into dir. Returns the unpacked files' names, one per line, or "!" and a message. */
JNIEXPORT jstring JNICALL Java_com_wessage_salinkstation_SaLinkOsNative_nativeUnpack7z(JNIEnv *env, jclass cls, jstring jarc, jstring jdir) {
   (void)cls;
   char *arc = from_java(env, jarc), *dir = from_java(env, jdir), *list = NULL;
   const char *err = salinkos_unpack7z(arc, dir, &list);
   free(arc); free(dir);
   jstring out;
   if (!err) out = to_java(env, list);
   else { char m[420]; snprintf(m, sizeof m, "!%s", err); out = to_java(env, m); }
   free(list);
   return out;
}
#endif
#ifndef UNPACK_TEST
/* how far the unpacking is, in thousandths */
JNIEXPORT jint JNICALL Java_com_wessage_salinkstation_SaLinkOsNative_nativeUnpackProgress(JNIEnv *env, jclass cls) {
   (void)env; (void)cls;
   return un_total > 0 ? (jint)(un_done * 1000 / un_total) : 0;
}
#endif
