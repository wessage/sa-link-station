// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
/*
 * SA LINK OS — the native emulation engine inside SA LINK STATION for Android.
 *
 * A small libretro frontend: it loads an emulator core (a .so built into the app, such as Dolphin for
 * GameCube and Wii), feeds it the game, and gives it what it needs to run:
 *   video  — cores that draw with the GPU render into an OpenGL ES framebuffer we own; software cores
 *            hand us pixels that we upload to a texture. Either way the picture is drawn into the screen
 *            area the controller overlay leaves free, keeping the game's shape.
 *   audio  — samples go into a ring buffer that a Java thread plays through AudioTrack.
 *   input  — the touch controller and physical controllers set RetroPad button and stick values.
 *   saves  — save states and the game's own save memory are written straight to files.
 *   pacing — the core runs at its own frame rate (60 or 50 per second) whatever the screen's refresh
 *            rate is (many phones run at 90, 120 or 144 Hz).
 * Everything that touches the core runs on the GLSurfaceView render thread (SaLinkOsActivity).
 */
#define _GNU_SOURCE /* dladdr, register names */
#include <jni.h>
#include <dlfcn.h>
#include <android/log.h>
#include <EGL/egl.h>
#include <GLES3/gl3.h>
#include <pthread.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>
#include <signal.h>
#include <unistd.h>
#include <ucontext.h>
#include "libretro_min.h"
#include "vk.h"
#include "ai.h"

#define TAG "SALINKOS"
/* Everything is logged to logcat and to a file the overlay can show, so a problem on a phone can be read
 * without a computer. */
static FILE *logf;
static pthread_mutex_t log_mx = PTHREAD_MUTEX_INITIALIZER;
static void vlog(int prio, const char *tag, const char *fmt, va_list ap) {
   va_list ap2; va_copy(ap2, ap);
   __android_log_vprint(prio, tag, fmt, ap);
   pthread_mutex_lock(&log_mx);
   if (logf) {
      fputs(prio >= ANDROID_LOG_ERROR ? "E " : prio == ANDROID_LOG_WARN ? "W " : "I ", logf);
      vfprintf(logf, fmt, ap2);
      size_t n = strlen(fmt);
      if (!n || fmt[n - 1] != '\n') fputc('\n', logf);
      fflush(logf);
   }
   pthread_mutex_unlock(&log_mx);
   va_end(ap2);
}
static void logp(int prio, const char *fmt, ...) { va_list ap; va_start(ap, fmt); vlog(prio, TAG, fmt, ap); va_end(ap); }
void salinkos_log(int prio, const char *fmt, ...) { va_list ap; va_start(ap, fmt); vlog(prio, TAG, fmt, ap); va_end(ap); }
#define LOGI(...) logp(ANDROID_LOG_INFO, __VA_ARGS__)

/* If the emulator (or anything else in this process) crashes, write where it happened to the log before
 * Android ends the process, so the next start can say what went wrong. Installed before the emulator is
 * loaded: emulators that catch their own faults (Dolphin does, for speed) still get them first. */
static int log_fd = -1;
static struct sigaction old_sa[32];
static void put(const char *s) { if (log_fd >= 0) { ssize_t r = write(log_fd, s, strlen(s)); (void)r; } }
static void describe(const char *what, uintptr_t addr) {
   char line[400];
   Dl_info di;
   if (addr && dladdr((void *)addr, &di) && di.dli_fname) {
      const char *lib = strrchr(di.dli_fname, '/'); lib = lib ? lib + 1 : di.dli_fname;
      snprintf(line, sizeof line, "E   %s: %s + 0x%lx%s%s\n", what, lib, (unsigned long)(addr - (uintptr_t)di.dli_fbase),
               di.dli_sname ? " in " : "", di.dli_sname ? di.dli_sname : "");
   } else snprintf(line, sizeof line, "E   %s: 0x%lx\n", what, (unsigned long)addr);
   put(line);
}
static void crash_handler(int sig, siginfo_t *info, void *ucv) {
   ucontext_t *uc = ucv;
   uintptr_t pc = 0, lr = 0;
#if defined(__aarch64__)
   pc = uc->uc_mcontext.pc; lr = uc->uc_mcontext.regs[30];
#elif defined(__arm__)
   pc = uc->uc_mcontext.arm_pc; lr = uc->uc_mcontext.arm_lr;
#elif defined(__x86_64__)
   pc = (uintptr_t)uc->uc_mcontext.gregs[REG_RIP];
#endif
   const char *name = sig == SIGSEGV ? "memory access" : sig == SIGBUS ? "bus error" : sig == SIGILL ? "illegal instruction"
                    : sig == SIGFPE ? "arithmetic" : sig == SIGABRT ? "abort" : "signal";
   char line[200];
   snprintf(line, sizeof line, "E CRASH: %s (signal %d) at address %p\n", name, sig, info ? info->si_addr : NULL);
   put(line);
   describe("in", pc);
   describe("called from", lr);
   /* hand it on: the earlier handler (or Android's) finishes the crash report */
   sigaction(sig, &old_sa[sig], NULL);
   if (sig == SIGABRT) raise(sig);
}
static void install_crash_handler(void) {
   static bool done;
   if (done) return;
   done = true;
   int sigs[] = { SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGABRT };
   for (size_t i = 0; i < sizeof sigs / sizeof sigs[0]; i++) {
      struct sigaction sa;
      memset(&sa, 0, sizeof sa);
      sa.sa_sigaction = crash_handler;
      sa.sa_flags = SA_SIGINFO | SA_ONSTACK;
      sigemptyset(&sa.sa_mask);
      sigaction(sigs[i], &sa, &old_sa[sigs[i]]);
   }
}
#define LOGE(...) logp(ANDROID_LOG_ERROR, __VA_ARGS__)

/* ---------- the core's entry points ---------- */
static struct {
   void *handle;
   void (*init)(void);
   void (*deinit)(void);
   void (*get_system_info)(struct retro_system_info *);
   void (*get_system_av_info)(struct retro_system_av_info *);
   void (*set_environment)(retro_environment_t);
   void (*set_video_refresh)(retro_video_refresh_t);
   void (*set_audio_sample)(retro_audio_sample_t);
   void (*set_audio_sample_batch)(retro_audio_sample_batch_t);
   void (*set_input_poll)(retro_input_poll_t);
   void (*set_input_state)(retro_input_state_t);
   void (*set_controller_port_device)(unsigned, unsigned);
   void (*reset)(void);
   void (*run)(void);
   size_t (*serialize_size)(void);
   bool (*serialize)(void *, size_t);
   bool (*unserialize)(const void *, size_t);
   bool (*load_game)(const struct retro_game_info *);
   void (*unload_game)(void);
   void *(*get_memory_data)(unsigned);
   size_t (*get_memory_size)(unsigned);
} core;

static char core_path[1024], sys_dir[1024], save_dir[1024], sram_path[1024], game_path[1024];
static void *game_data;
static bool loaded, shutdown_requested;
static struct retro_system_av_info av;
static enum retro_pixel_format pixfmt = RETRO_PIXEL_FORMAT_0RGB1555;
static char message[512];

/* ---------- core options ---------- */
#define MAX_OPTS 512
#define MAX_VALS 128
typedef struct { char *key, *desc, *value, *def; int n; char *vals[MAX_VALS], *labels[MAX_VALS]; } opt_t;
static opt_t opts[MAX_OPTS];
static int n_opts;
static bool opts_dirty;
static char *over_key[MAX_OPTS], *over_val[MAX_OPTS];
static int n_over;

static int find_opt(const char *key) { for (int i = 0; i < n_opts; i++) if (!strcmp(opts[i].key, key)) return i; return -1; }
static const char *find_over(const char *key) { for (int i = 0; i < n_over; i++) if (!strcmp(over_key[i], key)) return over_val[i]; return NULL; }
static int value_index(const opt_t *o, const char *v) { for (int j = 0; j < o->n; j++) if (!strcmp(o->vals[j], v)) return j; return -1; }
static opt_t *begin_opt(const char *key, const char *desc) {
   int i = find_opt(key);
   char *keep = NULL;
   if (i < 0) { if (n_opts >= MAX_OPTS) return NULL; i = n_opts++; memset(&opts[i], 0, sizeof opts[i]); }
   else { /* registered again (some cores do it when a game loads): keep the value chosen so far */
      keep = opts[i].value; opts[i].value = NULL;
      free(opts[i].key); free(opts[i].desc); free(opts[i].def);
      for (int j = 0; j < opts[i].n; j++) { free(opts[i].vals[j]); free(opts[i].labels[j]); }
      opts[i].n = 0;
   }
   opts[i].key = strdup(key);
   opts[i].desc = strdup(desc && *desc ? desc : key);
   opts[i].value = keep;
   return &opts[i];
}
static void end_opt(opt_t *o, const char *def) {
   if (!o) return;
   if (!o->n) { o->vals[0] = strdup(""); o->labels[0] = NULL; o->n = 1; }
   o->def = strdup(def && value_index(o, def) >= 0 ? def : o->vals[0]);
   const char *ov = find_over(o->key);
   const char *pick = ov && value_index(o, ov) >= 0 ? ov : o->value && value_index(o, o->value) >= 0 ? o->value : o->def;
   char *v = strdup(pick);
   free(o->value); o->value = v;
}
/* legacy option list: { key, "Description; first|second|third" } — the first value is the default */
static void set_variables(const struct retro_variable *v) {
   for (; v && v->key; v++) {
      const char *semi = v->value ? strstr(v->value, "; ") : NULL;
      char *desc = semi ? strndup(v->value, (size_t)(semi - v->value)) : strdup(v->key);
      opt_t *o = begin_opt(v->key, desc);
      free(desc);
      if (!o) continue;
      const char *p = semi ? semi + 2 : (v->value ? v->value : "");
      while (p && *p && o->n < MAX_VALS) {
         const char *bar = strchr(p, '|');
         o->vals[o->n] = bar ? strndup(p, (size_t)(bar - p)) : strdup(p);
         o->labels[o->n] = NULL;
         o->n++;
         p = bar ? bar + 1 : NULL;
      }
      end_opt(o, o->n ? o->vals[0] : "");
   }
}
/* option list version 1: values with readable labels */
static void set_core_options(const struct retro_core_option_definition *d) {
   for (; d && d->key; d++) {
      opt_t *o = begin_opt(d->key, d->desc);
      if (!o) continue;
      for (int j = 0; j < RETRO_NUM_CORE_OPTION_VALUES_MAX && d->values[j].value && o->n < MAX_VALS; j++) {
         o->vals[o->n] = strdup(d->values[j].value);
         o->labels[o->n] = d->values[j].label ? strdup(d->values[j].label) : NULL;
         o->n++;
      }
      end_opt(o, d->default_value);
   }
}
static void set_opt(opt_t *o, const char *v) {
   if (!o || !v || value_index(o, v) < 0 || !strcmp(o->value, v)) return;
   LOGI("setting %s = %s", o->key, v);
   free(o->value); o->value = strdup(v); opts_dirty = true;
}

/* ---------- graphics levels: 0 smooth (fastest), 1 balanced, 2 sharp ----------
 * Works from what each emulator calls its settings, so it fits Dolphin, PPSSPP and Flycast alike:
 * internal resolution at 1x, 2x or 3x the emulator's default, and for Dolphin the way it builds shaders. */
static double first_number(const char *v) {
   for (const char *p = v; p && *p; p++) if (*p >= '0' && *p <= '9') return strtod(p, NULL);
   return -1;
}
static bool has(const char *s, const char *part) { return s && strstr(s, part) != NULL; }
static bool is_resolution(const opt_t *o) {
   return (has(o->key, "efb_scale") || has(o->key, "internal_resolution") || (has(o->key, "resolution") && !has(o->key, "texture") && !has(o->key, "output")));
}
static const char *pick_resolution(const opt_t *o, int level) {
   double base = first_number(o->def);
   if (base <= 0) return NULL;
   double want = base * (level + 1), best = 1e18;
   const char *pick = NULL;
   for (int j = 0; j < o->n; j++) {
      double n = first_number(o->vals[j]);
      if (n <= 0) continue;
      double d = n > want ? (n - want) * 1.01 : want - n; /* on a tie, the smaller one */
      if (d < best) { best = d; pick = o->vals[j]; }
   }
   return pick;
}
static const char *pick_by_label(const opt_t *o, const char *part, const char *fallback) {
   for (int j = 0; j < o->n; j++) if (has(o->labels[j], part) || has(o->vals[j], part)) return o->vals[j];
   return fallback && value_index(o, fallback) >= 0 ? fallback : NULL;
}
static int graphics_level = -1;
static void apply_graphics(int level) {
   if (level < 0) return;
   graphics_level = level > 2 ? 2 : level;
   for (int i = 0; i < n_opts; i++) {
      opt_t *o = &opts[i];
      if (find_over(o->key)) continue; /* chosen by hand in the emulator settings */
      const char *v = NULL;
      if (is_resolution(o)) v = pick_resolution(o, graphics_level);
      else if (has(o->key, "shader_compilation")) /* no stutter while shaders build */
         v = graphics_level == 0 ? pick_by_label(o, "Skip", "3") : pick_by_label(o, "Async (Uber", "2");
      if (v) set_opt(o, v);
   }
   LOGI("graphics level %d", graphics_level);
}

/* ---------- video ---------- */
static struct retro_hw_render_callback hw;
static bool use_hw, fbo_resize_pending, want_shared;
static bool use_vk;            /* the emulator draws with Vulkan (vk.c); its pictures come here as pixels */
static bool frame_vk, vk_bgra;
static GLuint vk_tex;
static int vk_w, vk_h;

/* A core that asks for a shared context (Dolphin does) keeps its OpenGL state from one frame to the next:
 * which buffers, shaders and textures are bound. Drawing the screen here changes that state, so such a core
 * gets an OpenGL context of its own that shares textures with ours, and it is made current only while the
 * core runs. Without this, Dolphin drew with our leftover settings and crashed in the graphics driver. */
static EGLDisplay egl_dpy = EGL_NO_DISPLAY;
static EGLContext main_ctx = EGL_NO_CONTEXT, core_ctx = EGL_NO_CONTEXT;
static EGLSurface cur_draw = EGL_NO_SURFACE, cur_read = EGL_NO_SURFACE;
static void make_core_context(void) {
   if (!want_shared || !use_hw) return;
   egl_dpy = eglGetCurrentDisplay();
   main_ctx = eglGetCurrentContext();
   if (egl_dpy == EGL_NO_DISPLAY || main_ctx == EGL_NO_CONTEXT) return;
   EGLint id = 0, n = 0, ver = 3;
   EGLConfig cfg = NULL;
   eglQueryContext(egl_dpy, main_ctx, EGL_CONFIG_ID, &id);
   eglQueryContext(egl_dpy, main_ctx, EGL_CONTEXT_CLIENT_VERSION, &ver);
   EGLint want[] = { EGL_CONFIG_ID, id, EGL_NONE };
   if (!eglChooseConfig(egl_dpy, want, &cfg, 1, &n) || n < 1) cfg = NULL;
   EGLint attrs[] = { EGL_CONTEXT_CLIENT_VERSION, ver >= 3 ? 3 : ver, EGL_NONE };
   core_ctx = eglCreateContext(egl_dpy, cfg, main_ctx, attrs);
   if (core_ctx == EGL_NO_CONTEXT) LOGE("couldn't give the emulator its own OpenGL context (0x%x)", eglGetError());
   else LOGI("the emulator has its own OpenGL context");
}
static void core_enter(void) {
   if (core_ctx == EGL_NO_CONTEXT) return;
   cur_draw = eglGetCurrentSurface(EGL_DRAW);
   cur_read = eglGetCurrentSurface(EGL_READ);
   if (!eglMakeCurrent(egl_dpy, cur_draw, cur_read, core_ctx)) LOGE("switching to the emulator's context failed (0x%x)", eglGetError());
}
static void core_leave(void) {
   if (core_ctx == EGL_NO_CONTEXT) return;
   GLsync done = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0); /* its picture is finished before ours samples it */
   glFlush();
   eglMakeCurrent(egl_dpy, cur_draw, cur_read, main_ctx);
   if (done) { glWaitSync(done, 0, GL_TIMEOUT_IGNORED); glDeleteSync(done); }
}
static void drop_core_context(void) {
   if (core_ctx == EGL_NO_CONTEXT) return;
   eglDestroyContext(egl_dpy, core_ctx);
   core_ctx = EGL_NO_CONTEXT;
}
static GLuint fbo, fbo_tex, fbo_rb, sw_tex, prog;
static GLint u_tex = -1, u_swap = -1, a_pos = -1, a_uv = -1;
static int fbo_w, fbo_h, sw_w, sw_h;
static unsigned frame_w, frame_h;
static bool frame_hw, have_frame;
static int surf_w, surf_h;
static float rect[4]; /* game area in pixels, OpenGL coordinates (y from the bottom) */
static int vp[4];      /* where the last frame was drawn */
static void *gles_lib;
static uint16_t *conv_buf;
static size_t conv_cap;

static uintptr_t get_current_framebuffer(void) { return fbo; }
static retro_proc_address_t get_proc_address(const char *sym) {
   void *p = (void *)eglGetProcAddress(sym);
   if (!p && gles_lib) p = dlsym(gles_lib, sym);
   return (retro_proc_address_t)p;
}

static GLuint compile(GLenum type, const char *src) {
   GLuint s = glCreateShader(type);
   glShaderSource(s, 1, &src, NULL);
   glCompileShader(s);
   GLint ok = 0; glGetShaderiv(s, GL_COMPILE_STATUS, &ok);
   if (!ok) { char log[512]; glGetShaderInfoLog(s, sizeof log, NULL, log); LOGE("shader: %s", log); }
   return s;
}
static void gl_setup(void) {
   static const char *vs = "attribute vec2 a_pos; attribute vec2 a_uv; varying vec2 v_uv;"
                           "void main(){ v_uv = a_uv; gl_Position = vec4(a_pos, 0.0, 1.0); }";
   static const char *fs = "precision mediump float; varying vec2 v_uv; uniform sampler2D u_tex; uniform float u_swap;"
                           "void main(){ vec4 c = texture2D(u_tex, v_uv); gl_FragColor = vec4(mix(c.rgb, c.bgr, u_swap), 1.0); }";
   prog = glCreateProgram();
   glAttachShader(prog, compile(GL_VERTEX_SHADER, vs));
   glAttachShader(prog, compile(GL_FRAGMENT_SHADER, fs));
   glLinkProgram(prog);
   u_tex = glGetUniformLocation(prog, "u_tex");
   u_swap = glGetUniformLocation(prog, "u_swap");
   a_pos = glGetAttribLocation(prog, "a_pos");
   a_uv = glGetAttribLocation(prog, "a_uv");
   sw_tex = 0; sw_w = sw_h = 0;
   vk_tex = 0; vk_w = vk_h = 0;
}

static void make_fbo(void) {
   if (fbo) { glDeleteFramebuffers(1, &fbo); fbo = 0; }
   if (fbo_tex) { glDeleteTextures(1, &fbo_tex); fbo_tex = 0; }
   if (fbo_rb) { glDeleteRenderbuffers(1, &fbo_rb); fbo_rb = 0; }
   int w = (int)av.geometry.max_width, h = (int)av.geometry.max_height;
   if (w < (int)av.geometry.base_width) w = (int)av.geometry.base_width;
   if (h < (int)av.geometry.base_height) h = (int)av.geometry.base_height;
   if (w < 640) w = 640;
   if (h < 528) h = 528;
   if (w > 4096) w = 4096;
   if (h > 4096) h = 4096;
   fbo_w = w; fbo_h = h;
   glGenTextures(1, &fbo_tex);
   glBindTexture(GL_TEXTURE_2D, fbo_tex);
   glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
   glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
   glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
   glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
   glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
   glGenFramebuffers(1, &fbo);
   glBindFramebuffer(GL_FRAMEBUFFER, fbo);
   glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, fbo_tex, 0);
   if (hw.depth || hw.stencil) {
      glGenRenderbuffers(1, &fbo_rb);
      glBindRenderbuffer(GL_RENDERBUFFER, fbo_rb);
      glRenderbufferStorage(GL_RENDERBUFFER, hw.stencil ? GL_DEPTH24_STENCIL8 : GL_DEPTH_COMPONENT24, w, h);
      glFramebufferRenderbuffer(GL_FRAMEBUFFER, hw.stencil ? GL_DEPTH_STENCIL_ATTACHMENT : GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, fbo_rb);
   }
   GLenum st = glCheckFramebufferStatus(GL_FRAMEBUFFER);
   if (st != GL_FRAMEBUFFER_COMPLETE) LOGE("framebuffer incomplete: 0x%x", st);
   glClearColor(0, 0, 0, 1);
   glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT | GL_STENCIL_BUFFER_BIT);
   glBindFramebuffer(GL_FRAMEBUFFER, 0);
   LOGI("framebuffer %dx%d depth=%d stencil=%d", w, h, hw.depth, hw.stencil);
}

static void upload_sw(const void *data, unsigned w, unsigned h, size_t pitch) {
   if (!sw_tex) {
      glGenTextures(1, &sw_tex);
      glBindTexture(GL_TEXTURE_2D, sw_tex);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
   }
   glBindTexture(GL_TEXTURE_2D, sw_tex);
   glBindBuffer(GL_PIXEL_UNPACK_BUFFER, 0);
   glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
   GLenum fmt = GL_RGB, type = GL_UNSIGNED_SHORT_5_6_5;
   GLint ifmt = GL_RGB;
   const void *src = data;
   if (pixfmt == RETRO_PIXEL_FORMAT_XRGB8888) {
      fmt = GL_RGBA; ifmt = GL_RGBA; type = GL_UNSIGNED_BYTE;
      glPixelStorei(GL_UNPACK_ROW_LENGTH, (GLint)(pitch / 4));
   } else if (pixfmt == RETRO_PIXEL_FORMAT_RGB565) {
      glPixelStorei(GL_UNPACK_ROW_LENGTH, (GLint)(pitch / 2));
   } else { /* 0RGB1555 → RGB565 */
      size_t need = (size_t)w * h;
      if (conv_cap < need) { free(conv_buf); conv_buf = malloc(need * 2); conv_cap = need; }
      for (unsigned y = 0; y < h; y++) {
         const uint16_t *row = (const uint16_t *)((const uint8_t *)data + y * pitch);
         for (unsigned x = 0; x < w; x++) { uint16_t c = row[x]; conv_buf[y * w + x] = (uint16_t)(((c & 0x7c00) << 1) | ((c & 0x03e0) << 1) | (c & 0x1f)); }
      }
      src = conv_buf;
      glPixelStorei(GL_UNPACK_ROW_LENGTH, 0);
   }
   if ((int)w != sw_w || (int)h != sw_h) { glTexImage2D(GL_TEXTURE_2D, 0, ifmt, (GLsizei)w, (GLsizei)h, 0, fmt, type, src); sw_w = (int)w; sw_h = (int)h; }
   else glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, (GLsizei)w, (GLsizei)h, fmt, type, src);
   glPixelStorei(GL_UNPACK_ROW_LENGTH, 0);
}

/* a picture the emulator drew with Vulkan, copied out by vk.c: onto a texture of its own (smooth scaling, like
 * the OpenGL pictures) */
static void show_vk(const void *px, unsigned w, unsigned h, bool bgra) {
   if (!vk_tex) {
      glGenTextures(1, &vk_tex);
      glBindTexture(GL_TEXTURE_2D, vk_tex);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
   }
   glBindTexture(GL_TEXTURE_2D, vk_tex);
   glBindBuffer(GL_PIXEL_UNPACK_BUFFER, 0);
   glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
   glPixelStorei(GL_UNPACK_ROW_LENGTH, 0);
   if ((int)w != vk_w || (int)h != vk_h) { glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, (GLsizei)w, (GLsizei)h, 0, GL_RGBA, GL_UNSIGNED_BYTE, px); vk_w = (int)w; vk_h = (int)h; }
   else glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, (GLsizei)w, (GLsizei)h, GL_RGBA, GL_UNSIGNED_BYTE, px);
   vk_bgra = bgra;
   frame_vk = true;
}

static void video_refresh(const void *data, unsigned w, unsigned h, size_t pitch) {
   if (!data || !w || !h) return; /* repeat the last frame */
   frame_w = w; frame_h = h; have_frame = true;
   if (data == RETRO_HW_FRAME_BUFFER_VALID) {
      if (use_vk) { vk_capture(w, h); return; } /* may come from the emulator's own GPU thread: no OpenGL here */
      frame_hw = true; return;
   }
   frame_hw = false;
   frame_vk = false;
   upload_sw(data, w, h, pitch);
}

static float aspect(void) {
   if (av.geometry.aspect_ratio > 0.1f) return av.geometry.aspect_ratio;
   if (frame_w && frame_h) return (float)frame_w / (float)frame_h;
   if (av.geometry.base_height) return (float)av.geometry.base_width / (float)av.geometry.base_height;
   return 4.0f / 3.0f;
}

static void present(void) {
   glBindFramebuffer(GL_FRAMEBUFFER, 0);
   glBindVertexArray(0);
   glBindBuffer(GL_ARRAY_BUFFER, 0);
   glUseProgram(prog);
   glDisable(GL_DEPTH_TEST); glDisable(GL_STENCIL_TEST); glDisable(GL_BLEND); glDisable(GL_SCISSOR_TEST); glDisable(GL_CULL_FACE);
   glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
   glViewport(0, 0, surf_w, surf_h);
   glClearColor(0, 0, 0, 1);
   glClear(GL_COLOR_BUFFER_BIT);
   if (!have_frame) return;
   float rx = rect[0], ry = rect[1], rw = rect[2], rh = rect[3];
   if (rw < 2 || rh < 2) { rx = 0; ry = 0; rw = (float)surf_w; rh = (float)surf_h; }
   float a = aspect(), vw = rw, vh = rw / a;
   if (vh > rh) { vh = rh; vw = rh * a; }
   vp[0] = (int)(rx + (rw - vw) / 2); vp[1] = (int)(ry + (rh - vh) / 2); vp[2] = (int)vw; vp[3] = (int)vh;
   glViewport(vp[0], vp[1], vp[2], vp[3]);
   glActiveTexture(GL_TEXTURE0);
   glBindSampler(0, 0);
   bool hwf = frame_hw && !frame_vk;
   glBindTexture(GL_TEXTURE_2D, frame_vk ? vk_tex : hwf ? fbo_tex : sw_tex);
   float u = hwf ? (float)frame_w / (float)fbo_w : 1.0f, v = hwf ? (float)frame_h / (float)fbo_h : 1.0f;
   bool flip = hwf ? !hw.bottom_left_origin : true;
   static const float pos[8] = { -1, -1, 1, -1, -1, 1, 1, 1 };
   float uv[8];
   if (!flip) { float t[8] = { 0, 0, u, 0, 0, v, u, v }; memcpy(uv, t, sizeof uv); }
   else { float t[8] = { 0, v, u, v, 0, 0, u, 0 }; memcpy(uv, t, sizeof uv); }
   glUniform1i(u_tex, 0);
   glUniform1f(u_swap, frame_vk ? (vk_bgra ? 1.0f : 0.0f) : (!frame_hw && pixfmt == RETRO_PIXEL_FORMAT_XRGB8888) ? 1.0f : 0.0f);
   glEnableVertexAttribArray((GLuint)a_pos);
   glVertexAttribPointer((GLuint)a_pos, 2, GL_FLOAT, GL_FALSE, 0, pos);
   glEnableVertexAttribArray((GLuint)a_uv);
   glVertexAttribPointer((GLuint)a_uv, 2, GL_FLOAT, GL_FALSE, 0, uv);
   glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
   glDisableVertexAttribArray((GLuint)a_pos);
   glDisableVertexAttribArray((GLuint)a_uv);
}

/* ---------- audio ---------- */
static int16_t *ring;
static size_t ring_cap, ring_r, ring_w, ring_n;
static pthread_mutex_t ring_mx = PTHREAD_MUTEX_INITIALIZER;
static void audio_push(const int16_t *d, size_t samples) {
   pthread_mutex_lock(&ring_mx);
   if (ring) {
      for (size_t i = 0; i < samples; i++) {
         if (ring_n == ring_cap) { ring_r = (ring_r + 2) % ring_cap; ring_n -= 2; } /* drop the oldest frame */
         ring[ring_w] = d[i]; ring_w = (ring_w + 1) % ring_cap; ring_n++;
      }
   }
   pthread_mutex_unlock(&ring_mx);
}
static void audio_sample(int16_t l, int16_t r) { int16_t s[2] = { l, r }; audio_push(s, 2); }
static size_t audio_batch(const int16_t *data, size_t frames) { audio_push(data, frames * 2); return frames; }

/* ---------- input ---------- */
/* Four controllers (players). RetroPad ids 0–15 are buttons; 16–19 left stick right/left/down/up,
 * 20–23 the right stick (0..32767 each); 32–47 are buttons 0–15 with turbo: held, they press and let
 * go by themselves, ten times a second (games that fire once per press fire as fast as they allow). */
#define PORTS 4
#define TURBO 32
static volatile int16_t pad[PORTS][48];
/* buttons pressed since the game last ran, so a tap that's down and up again between two frames still
 * counts: each frame sees them pressed at least once (latch_now) */
static uint32_t latch[PORTS], latch_now[PORTS];
static volatile bool paused;
static volatile int fast;
static unsigned frame_no;
/* the buddy (ai.c) plays one port; asked for from the UI thread, set up on the game's own thread */
static int ai_port = -1;
static uint16_t ai_buttons;
static volatile int ai_want_port = -1, ai_want_jump = 8, ai_want_fire = 0;
static volatile bool ai_change, ai_join_req, ai_reset_req;
static void input_poll(void) {}
static bool held(unsigned port, unsigned id) {
   if (id >= 16 || port >= PORTS) return false;
   if ((int)port == ai_port) return (ai_buttons >> id) & 1;
   return pad[port][id] || ((latch_now[port] >> id) & 1) || (pad[port][TURBO + id] && frame_no % 6 < 3);
}
static uint16_t buttons_of(unsigned port) {
   uint16_t m = 0;
   for (unsigned i = 0; i < 16; i++) if (held(port, i)) m |= (uint16_t)(1u << i);
   return m;
}
static int16_t axis(int port, int pos, int neg) {
   if (port == ai_port) return 0;
   int v = (int)pad[port][pos] - (int)pad[port][neg];
   return (int16_t)(v > 32767 ? 32767 : v < -32768 ? -32768 : v);
}
static int16_t input_state(unsigned port, unsigned device, unsigned index, unsigned id) {
   if (port >= PORTS) return 0;
   device &= RETRO_DEVICE_MASK;
   if (device == RETRO_DEVICE_JOYPAD) {
      if (id == RETRO_DEVICE_ID_JOYPAD_MASK) return (int16_t)buttons_of(port);
      return held(port, id) ? 1 : 0;
   }
   if (device == RETRO_DEVICE_ANALOG) {
      if (index == RETRO_DEVICE_INDEX_ANALOG_BUTTON) return held(port, id) ? 0x7fff : 0;
      int b = index == RETRO_DEVICE_INDEX_ANALOG_RIGHT ? 20 : 16;
      if (id == RETRO_DEVICE_ID_ANALOG_X) return axis((int)port, b, b + 1);
      if (id == RETRO_DEVICE_ID_ANALOG_Y) return axis((int)port, b + 2, b + 3);
   }
   return 0;
}
/* once a frame, before the game runs: turbo's clock, and the buddy's buttons */
static void before_frame(void) {
   frame_no++;
   for (int p = 0; p < PORTS; p++) latch_now[p] = __atomic_exchange_n(&latch[p], 0u, __ATOMIC_ACQ_REL);
   if (ai_change) {
      ai_change = false;
      ai_port = ai_want_port;
      if (ai_port > 0) { ai_config(ai_want_jump, ai_want_fire); ai_enable(1); } else { ai_enable(0); ai_port = -1; }
   }
   if (ai_port < 0) { ai_buttons = 0; return; }
   if (ai_reset_req) { ai_reset_req = false; ai_reset(); }
   if (ai_join_req) { ai_join_req = false; ai_join(); }
   const uint8_t *ram = core.get_memory_data ? core.get_memory_data(RETRO_MEMORY_SYSTEM_RAM) : NULL;
   size_t size = ram && core.get_memory_size ? core.get_memory_size(RETRO_MEMORY_SYSTEM_RAM) : 0;
   ai_buttons = ai_step(buttons_of(0), ram, size);
}

/* ---------- what the core may ask for ---------- */
/* the core's last complaint, shown to the player if the game doesn't start */
static char core_err[256];
static int core_err_level;
static void core_log(enum retro_log_level level, const char *fmt, ...) {
   va_list ap; va_start(ap, fmt);
   if (level == RETRO_LOG_DEBUG) { va_end(ap); return; }
   if (level >= RETRO_LOG_WARN) {
      char line[256];
      va_list aq; va_copy(aq, ap);
      vsnprintf(line, sizeof line, fmt, aq);
      va_end(aq);
      /* a message box the emulator wanted to show says the most; then errors; then warnings */
      int rank = strstr(line, "popup") ? 9 : (int)level;
      if (rank >= core_err_level) {
         snprintf(core_err, sizeof core_err, "%s", line);
         size_t n = strlen(core_err);
         while (n && (core_err[n - 1] == '\n' || core_err[n - 1] == '\r' || core_err[n - 1] == ' ')) core_err[--n] = 0;
         core_err_level = rank;
      }
   }
   int prio = level >= RETRO_LOG_ERROR ? ANDROID_LOG_ERROR : level == RETRO_LOG_WARN ? ANDROID_LOG_WARN : ANDROID_LOG_INFO;
   vlog(prio, "SALINKOS-core", fmt, ap);
   va_end(ap);
}
static bool set_rumble(unsigned port, enum retro_rumble_effect e, uint16_t s) { (void)port; (void)e; (void)s; return true; }
static retro_time_t perf_usec(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (retro_time_t)t.tv_sec * 1000000 + t.tv_nsec / 1000; }
static uint64_t perf_features(void) { return 0; }
static retro_perf_tick_t perf_ticks(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (retro_perf_tick_t)t.tv_sec * 1000000000 + t.tv_nsec; }
static void perf_register(struct retro_perf_counter *c) { if (c) c->registered = true; }
static void perf_start(struct retro_perf_counter *c) { if (c) { c->call_cnt++; c->start = perf_ticks(); } }
static void perf_stop(struct retro_perf_counter *c) { if (c) c->total += perf_ticks() - c->start; }
static void perf_log(void) {}

static bool environment(unsigned cmd, void *data) {
   bool vk_ret;
   if (vk_environment(cmd, data, &vk_ret)) return vk_ret;
   switch (cmd) {
   case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)data = true; return true;
   case RETRO_ENVIRONMENT_GET_OVERSCAN: *(bool *)data = false; return true;
   case RETRO_ENVIRONMENT_SET_MESSAGE: {
      const struct retro_message *m = data;
      if (m && m->msg) { snprintf(message, sizeof message, "%s", m->msg); LOGI("message: %s", m->msg); }
      return true;
   }
   case RETRO_ENVIRONMENT_SET_MESSAGE_EXT: {
      const char *const *m = data; /* the message text is the first field */
      if (m && *m) { snprintf(message, sizeof message, "%s", *m); LOGI("message: %s", *m); }
      return true;
   }
   case RETRO_ENVIRONMENT_SHUTDOWN: shutdown_requested = true; return true;
   case RETRO_ENVIRONMENT_SET_PERFORMANCE_LEVEL: return true;
   case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: *(const char **)data = sys_dir; return true;
   case RETRO_ENVIRONMENT_GET_CORE_ASSETS_DIRECTORY: *(const char **)data = sys_dir; return true;
   case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)data = save_dir; return true;
   case RETRO_ENVIRONMENT_GET_LIBRETRO_PATH: *(const char **)data = core_path; return true;
   case RETRO_ENVIRONMENT_GET_USERNAME: *(const char **)data = "SA LINK"; return true;
   case RETRO_ENVIRONMENT_GET_LANGUAGE: *(unsigned *)data = 0; return true;
   case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
      enum retro_pixel_format f = *(const enum retro_pixel_format *)data;
      if (f > RETRO_PIXEL_FORMAT_RGB565) return false;
      pixfmt = f; return true;
   }
   case RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS: return true;
   case RETRO_ENVIRONMENT_SET_SUPPORT_NO_GAME: return true;
   case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS: return true;
   case RETRO_ENVIRONMENT_GET_INPUT_MAX_USERS: *(unsigned *)data = 2; return true;
   case RETRO_ENVIRONMENT_GET_INPUT_DEVICE_CAPABILITIES:
      *(uint64_t *)data = (1 << RETRO_DEVICE_JOYPAD) | (1 << RETRO_DEVICE_ANALOG); return true;
   case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback *)data)->log = core_log; return true;
   case RETRO_ENVIRONMENT_GET_PERF_INTERFACE: {
      struct retro_perf_callback *p = data;
      p->get_time_usec = perf_usec; p->get_cpu_features = perf_features; p->get_perf_counter = perf_ticks;
      p->perf_register = perf_register; p->perf_start = perf_start; p->perf_stop = perf_stop; p->perf_log = perf_log;
      return true;
   }
   case RETRO_ENVIRONMENT_GET_RUMBLE_INTERFACE: ((struct retro_rumble_interface *)data)->set_rumble_state = set_rumble; return true;
   case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION: *(unsigned *)data = 1; return true; /* options with readable labels */
   case RETRO_ENVIRONMENT_SET_CORE_OPTIONS: set_core_options((const struct retro_core_option_definition *)data); return true;
   case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_INTL: set_core_options(((const struct retro_core_options_intl *)data)->us); return true;
   case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_DISPLAY: return true;
   case RETRO_ENVIRONMENT_SET_VARIABLES: set_variables((const struct retro_variable *)data); return true;
   case RETRO_ENVIRONMENT_GET_VARIABLE: {
      struct retro_variable *v = data;
      if (!v || !v->key) return false;
      int i = find_opt(v->key);
      if (i >= 0) { v->value = opts[i].value; return true; }
      const char *ov = find_over(v->key);
      v->value = ov;
      return ov != NULL;
   }
   case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE: *(bool *)data = opts_dirty; opts_dirty = false; return true;
   case RETRO_ENVIRONMENT_GET_PREFERRED_HW_RENDER:
      *(unsigned *)data = vk_wanted() && vk_available() ? RETRO_HW_CONTEXT_VULKAN : RETRO_HW_CONTEXT_OPENGLES3;
      return true;
   case RETRO_ENVIRONMENT_SET_HW_SHARED_CONTEXT: want_shared = true; return true;
   case RETRO_ENVIRONMENT_SET_HW_RENDER: {
      struct retro_hw_render_callback *cb = data;
      bool gles = cb->context_type == RETRO_HW_CONTEXT_OPENGLES2 || cb->context_type == RETRO_HW_CONTEXT_OPENGLES3 ||
                  (cb->context_type == RETRO_HW_CONTEXT_OPENGLES_VERSION && cb->version_major <= 3);
      if (cb->context_type == RETRO_HW_CONTEXT_VULKAN) { /* only for a game set to Vulkan */
         bool ok = vk_wanted() && vk_available();
         LOGI("core asks for Vulkan: %s", ok ? "yes" : "no");
         if (!ok) return false;
         hw = *cb; use_vk = true;
         return true;
      }
      LOGI("core asks for GPU context type %d (%u.%u): %s", cb->context_type, cb->version_major, cb->version_minor, gles ? "yes" : "no");
      if (!gles) return false;
      cb->get_current_framebuffer = get_current_framebuffer;
      cb->get_proc_address = get_proc_address;
      hw = *cb; use_hw = true;
      return true;
   }
   case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO: {
      const struct retro_system_av_info *n = data;
      bool grow = n->geometry.max_width > av.geometry.max_width || n->geometry.max_height > av.geometry.max_height;
      av = *n;
      if (use_hw && loaded && grow && ((int)av.geometry.max_width > fbo_w || (int)av.geometry.max_height > fbo_h)) fbo_resize_pending = true;
      return true;
   }
   case RETRO_ENVIRONMENT_SET_GEOMETRY: {
      const struct retro_game_geometry *g = data;
      av.geometry.base_width = g->base_width; av.geometry.base_height = g->base_height; av.geometry.aspect_ratio = g->aspect_ratio;
      return true;
   }
   case RETRO_ENVIRONMENT_GET_AUDIO_VIDEO_ENABLE: *(int *)data = 3; return true;
   case RETRO_ENVIRONMENT_GET_FASTFORWARDING: *(bool *)data = fast > 0; return true;
   case RETRO_ENVIRONMENT_GET_TARGET_REFRESH_RATE: *(float *)data = 60.0f; return true;
   default: return false;
   }
}

/* ---------- save memory and states ---------- */
static void sram_io(bool write) {
   if (!sram_path[0] || !core.get_memory_data) return;
   void *mem = core.get_memory_data(RETRO_MEMORY_SAVE_RAM);
   size_t size = core.get_memory_size ? core.get_memory_size(RETRO_MEMORY_SAVE_RAM) : 0;
   if (!mem || !size) return;
   FILE *f = fopen(sram_path, write ? "wb" : "rb");
   if (!f) return;
   if (write) fwrite(mem, 1, size, f); else fread(mem, 1, size, f);
   fclose(f);
}

/* ---------- JNI ---------- */
#define JNI(name) Java_com_wessage_salinkstation_SaLinkOsNative_##name

static void copy_str(JNIEnv *env, jstring s, char *out, size_t cap) {
   out[0] = 0;
   if (!s) return;
   const char *c = (*env)->GetStringUTFChars(env, s, NULL);
   snprintf(out, cap, "%s", c);
   (*env)->ReleaseStringUTFChars(env, s, c);
}

/* text from cores goes to Java as modified UTF-8: anything that isn't a 1–3 byte UTF-8 sequence becomes '?' */
static jstring jstr(JNIEnv *env, const char *in) {
   size_t n = strlen(in);
   char *out = malloc(n + 1), *o = out;
   const unsigned char *p = (const unsigned char *)in;
   while (*p) {
      int len = *p < 0x80 ? 1 : (*p & 0xe0) == 0xc0 ? 2 : (*p & 0xf0) == 0xe0 ? 3 : 0;
      bool ok = len > 0;
      for (int i = 1; ok && i < len; i++) ok = (p[i] & 0xc0) == 0x80;
      if (!ok) { *o++ = '?'; p++; continue; }
      for (int i = 0; i < len; i++) *o++ = (char)p[i];
      p += len;
   }
   *o = 0;
   jstring s = (*env)->NewStringUTF(env, out);
   free(out);
   return s;
}

#define SYM(field, name) do { *(void **)&core.field = dlsym(core.handle, name); if (!core.field) { snprintf(err, sizeof err, "The emulator is missing %s", name); goto fail; } } while (0)

/* Loads the core and the game. Runs on the render thread with the GL context current.
 * Returns NULL when the game is running, otherwise a message for the player. */
JNIEXPORT jstring JNICALL JNI(nativeLoad)(JNIEnv *env, jclass cls, jstring jcore, jstring jgame, jstring jsys,
                                          jstring jsave, jstring jsram, jobjectArray joverrides, jint level) {
   (void)cls;
   static char err[512];
   copy_str(env, jcore, core_path, sizeof core_path);
   copy_str(env, jgame, game_path, sizeof game_path);
   copy_str(env, jsys, sys_dir, sizeof sys_dir);
   copy_str(env, jsave, save_dir, sizeof save_dir);
   copy_str(env, jsram, sram_path, sizeof sram_path);
   n_over = 0;
   if (joverrides) {
      jsize n = (*env)->GetArrayLength(env, joverrides);
      for (jsize i = 0; i < n && n_over < MAX_OPTS; i++) {
         jstring s = (jstring)(*env)->GetObjectArrayElement(env, joverrides, i);
         char kv[512]; copy_str(env, s, kv, sizeof kv);
         char *eq = strchr(kv, '=');
         if (eq) { *eq = 0; over_key[n_over] = strdup(kv); over_val[n_over] = strdup(eq + 1); n_over++; }
      }
   }
   gles_lib = dlopen("libGLESv3.so", RTLD_NOW | RTLD_GLOBAL);
   if (!gles_lib) gles_lib = dlopen("libGLESv2.so", RTLD_NOW | RTLD_GLOBAL);
   gl_setup();

   core.handle = dlopen(core_path, RTLD_NOW | RTLD_LOCAL);
   if (!core.handle) { snprintf(err, sizeof err, "Couldn't load the emulator: %s", dlerror()); goto fail; }
   SYM(init, "retro_init"); SYM(deinit, "retro_deinit");
   SYM(get_system_info, "retro_get_system_info"); SYM(get_system_av_info, "retro_get_system_av_info");
   SYM(set_environment, "retro_set_environment"); SYM(set_video_refresh, "retro_set_video_refresh");
   SYM(set_audio_sample, "retro_set_audio_sample"); SYM(set_audio_sample_batch, "retro_set_audio_sample_batch");
   SYM(set_input_poll, "retro_set_input_poll"); SYM(set_input_state, "retro_set_input_state");
   SYM(set_controller_port_device, "retro_set_controller_port_device");
   SYM(reset, "retro_reset"); SYM(run, "retro_run");
   SYM(serialize_size, "retro_serialize_size"); SYM(serialize, "retro_serialize"); SYM(unserialize, "retro_unserialize");
   SYM(load_game, "retro_load_game"); SYM(unload_game, "retro_unload_game");
   SYM(get_memory_data, "retro_get_memory_data"); SYM(get_memory_size, "retro_get_memory_size");

   core.set_environment(environment);
   core.init();
   core.set_video_refresh(video_refresh);
   core.set_audio_sample(audio_sample);
   core.set_audio_sample_batch(audio_batch);
   core.set_input_poll(input_poll);
   core.set_input_state(input_state);

   struct retro_system_info si; memset(&si, 0, sizeof si);
   core.get_system_info(&si);
   LOGI("core %s %s, full path: %d", si.library_name ? si.library_name : "?", si.library_version ? si.library_version : "", si.need_fullpath);
   { /* a file the emulator doesn't list: say so, rather than let it start on something it can't run */
      const char *dot = strrchr(game_path, '.'), *slash = strrchr(game_path, '/');
      const char *exts = si.valid_extensions;
      if (dot && (!slash || dot > slash) && exts && *exts) {
         char ext[32]; snprintf(ext, sizeof ext, "%s", dot + 1);
         for (char *c = ext; *c; c++) if (*c >= 'A' && *c <= 'Z') *c = (char)(*c + 32);
         bool ok = false;
         for (const char *p = exts; p && *p && !ok;) {
            const char *bar = strchr(p, '|');
            size_t len = bar ? (size_t)(bar - p) : strlen(p);
            ok = len == strlen(ext) && !strncasecmp(p, ext, len);
            p = bar ? bar + 1 : NULL;
         }
         if (!ok) {
            char list[256]; snprintf(list, sizeof list, "%s", exts);
            for (char *c = list; *c; c++) if (*c == '|') *c = ' ';
            snprintf(err, sizeof err, "This emulator can't open .%s files. It opens: %s.", ext, list);
            goto fail;
         }
      }
   }
   struct retro_game_info gi; memset(&gi, 0, sizeof gi);
   gi.path = game_path;
   if (!si.need_fullpath) { /* small games are handed over in memory */
      FILE *f = fopen(game_path, "rb");
      if (!f) { snprintf(err, sizeof err, "Couldn't open the game file"); goto fail; }
      fseek(f, 0, SEEK_END); long size = ftell(f); fseek(f, 0, SEEK_SET);
      game_data = malloc(size > 0 ? (size_t)size : 1);
      gi.size = fread(game_data, 1, (size_t)(size > 0 ? size : 0), f);
      gi.data = game_data;
      fclose(f);
   }
   apply_graphics(level);
   opts_dirty = false;
   core_err[0] = 0; core_err_level = 0;
   if (!core.load_game(&gi)) {
      if (message[0]) snprintf(err, sizeof err, "%s", message);
      else if (core_err[0]) snprintf(err, sizeof err, "The emulator couldn't open this game. It said: %s", core_err);
      else snprintf(err, sizeof err, "The emulator couldn't open this game. Check that the file isn't damaged and that any BIOS it needs is added under Setup.");
      goto fail;
   }
   core.set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
   core.set_controller_port_device(1, RETRO_DEVICE_JOYPAD); /* a second player: a friend's controller, or the buddy */
   memset((void *)pad, 0, sizeof pad); memset(latch, 0, sizeof latch); memset(latch_now, 0, sizeof latch_now);
   ai_reset_req = true;
   memset(&av, 0, sizeof av);
   core.get_system_av_info(&av);
   LOGI("game loaded: %ux%u (max %ux%u) %.3f fps, %.0f Hz audio, GPU: %s",
        av.geometry.base_width, av.geometry.base_height, av.geometry.max_width, av.geometry.max_height, av.timing.fps, av.timing.sample_rate,
        use_vk ? "Vulkan" : use_hw ? "OpenGL" : "none");

   size_t cap = (size_t)((av.timing.sample_rate > 0 ? av.timing.sample_rate : 48000) * 0.5) * 2;
   pthread_mutex_lock(&ring_mx);
   ring = calloc(cap, sizeof *ring); ring_cap = cap; ring_r = ring_w = ring_n = 0;
   pthread_mutex_unlock(&ring_mx);

   if (use_vk) {
      if (!vk_create(err, sizeof err)) goto fail;
      if (hw.context_reset) hw.context_reset();
   } else if (use_hw) { make_core_context(); core_enter(); make_fbo(); if (hw.context_reset) hw.context_reset(); core_leave(); }
   sram_io(false);
   loaded = true;
   return NULL;
fail:
   LOGE("%s", err);
   return jstr(env, err);
}

/* the GL context was lost and recreated (for example after the app went to the background) */
JNIEXPORT void JNICALL JNI(nativeContextReset)(JNIEnv *env, jclass cls) {
   (void)env; (void)cls;
   gl_setup();
   if (loaded && use_hw) {
      core_ctx = EGL_NO_CONTEXT; /* went with the old context */
      fbo = fbo_tex = fbo_rb = 0;
      make_core_context(); core_enter(); make_fbo(); if (hw.context_reset) hw.context_reset(); core_leave();
   }
}

JNIEXPORT void JNICALL JNI(nativeLogFile)(JNIEnv *env, jclass cls, jstring jpath) {
   (void)cls;
   char path[1024]; copy_str(env, jpath, path, sizeof path);
   pthread_mutex_lock(&log_mx);
   if (logf) fclose(logf);
   logf = fopen(path, "a"); /* the Java side starts the file */
   log_fd = logf ? fileno(logf) : -1;
   pthread_mutex_unlock(&log_mx);
   install_crash_handler();
}
JNIEXPORT void JNICALL JNI(nativeLog)(JNIEnv *env, jclass cls, jstring jline) {
   (void)cls;
   char line[1024]; copy_str(env, jline, line, sizeof line);
   LOGI("%s", line);
}
/* x, y, width, height of the last drawn frame, for the Continue playing picture */
JNIEXPORT jboolean JNICALL JNI(nativeViewport)(JNIEnv *env, jclass cls, jintArray out) {
   (void)cls;
   if (!have_frame || vp[2] < 2 || vp[3] < 2) return JNI_FALSE;
   jint v[4] = { vp[0], vp[1], vp[2], vp[3] };
   (*env)->SetIntArrayRegion(env, out, 0, 4, v);
   return JNI_TRUE;
}
JNIEXPORT jstring JNICALL JNI(nativeMessage)(JNIEnv *env, jclass cls) {
   (void)cls;
   jstring s = jstr(env, message);
   message[0] = 0;
   return s;
}

/* the player set this game to Vulkan: the window Vulkan checks the screen with (before nativeLoad) */
JNIEXPORT jboolean JNICALL JNI(nativeVulkan)(JNIEnv *env, jclass cls, jobject surface) {
   (void)cls;
   if (!vk_available()) { LOGE("Vulkan: libvulkan.so isn't usable on this phone"); return JNI_FALSE; }
   vk_want(env, surface);
   return JNI_TRUE;
}
JNIEXPORT jstring JNICALL JNI(nativeVulkanGpu)(JNIEnv *env, jclass cls) { (void)cls; return jstr(env, use_vk ? vk_gpu_name() : ""); }

JNIEXPORT void JNICALL JNI(nativeSurface)(JNIEnv *env, jclass cls, jint w, jint h) { (void)env; (void)cls; surf_w = w; surf_h = h; }
JNIEXPORT void JNICALL JNI(nativeRect)(JNIEnv *env, jclass cls, jfloat x, jfloat y, jfloat w, jfloat h) {
   (void)env; (void)cls; rect[0] = x; rect[1] = y; rect[2] = w; rect[3] = h;
}

static int64_t last_ns;
static volatile unsigned runs_total; /* frames the emulator has run, for the speed check */
static double acc;
/* one display refresh: run the core as many times as its own frame rate calls for, then draw */
JNIEXPORT void JNICALL JNI(nativeFrame)(JNIEnv *env, jclass cls, jlong now) {
   (void)env; (void)cls;
   if (loaded && !paused) {
      if (!last_ns) last_ns = now;
      double dt = (double)(now - last_ns) / 1e9;
      if (dt > 0.25) dt = 0.25;
      if (dt < 0) dt = 0;
      double ft = 1.0 / (av.timing.fps > 1 ? av.timing.fps : 60.0);
      acc += dt * (fast ? 3.0 : 1.0);
      int runs = 0, most = fast ? 4 : 2;
      if (acc >= ft || fbo_resize_pending) {
         core_enter();
         while (acc >= ft && runs < most) { before_frame(); core.run(); runs++; acc -= ft; }
         if (fbo_resize_pending) { fbo_resize_pending = false; make_fbo(); }
         core_leave();
      }
      runs_total += (unsigned)runs;
      if (acc > ft * 4) acc = 0;
   }
   last_ns = now;
   if (use_vk) vk_take(show_vk);
   present();
}

JNIEXPORT void JNICALL JNI(nativeInput)(JNIEnv *env, jclass cls, jint port, jint id, jint value) {
   (void)env; (void)cls;
   if (port < 0 || port >= PORTS || id < 0 || id >= 48) return;
   pad[port][id] = (int16_t)(value > 32767 ? 32767 : value < 0 ? 0 : value);
   if (id < 16 && value > 0) __atomic_fetch_or(&latch[port], 1u << id, __ATOMIC_ACQ_REL);
}
/* the buddy plays port (1–3) with these jump and fire buttons; port 0 turns it off */
JNIEXPORT void JNICALL JNI(nativeAi)(JNIEnv *env, jclass cls, jint port, jint jump, jint fire) {
   (void)env; (void)cls;
   ai_want_port = port > 0 && port < PORTS ? port : -1; ai_want_jump = jump; ai_want_fire = fire; ai_change = true;
}
JNIEXPORT void JNICALL JNI(nativeAiJoin)(JNIEnv *env, jclass cls) { (void)env; (void)cls; ai_join_req = true; }
JNIEXPORT void JNICALL JNI(nativePause)(JNIEnv *env, jclass cls, jboolean p) { (void)env; (void)cls; paused = p; last_ns = 0; acc = 0; }
JNIEXPORT void JNICALL JNI(nativeFast)(JNIEnv *env, jclass cls, jboolean f) { (void)env; (void)cls; fast = f ? 1 : 0; }
JNIEXPORT void JNICALL JNI(nativeReset)(JNIEnv *env, jclass cls) { (void)env; (void)cls; if (loaded) { core_enter(); core.reset(); core_leave(); ai_reset_req = true; } }
JNIEXPORT jdouble JNICALL JNI(nativeSampleRate)(JNIEnv *env, jclass cls) { (void)env; (void)cls; return av.timing.sample_rate; }
JNIEXPORT jint JNICALL JNI(nativeRuns)(JNIEnv *env, jclass cls) { (void)env; (void)cls; return (jint)runs_total; }
JNIEXPORT jdouble JNICALL JNI(nativeFps)(JNIEnv *env, jclass cls) { (void)env; (void)cls; return av.timing.fps; }
JNIEXPORT jfloat JNICALL JNI(nativeAspect)(JNIEnv *env, jclass cls) { (void)env; (void)cls; return aspect(); }
JNIEXPORT jboolean JNICALL JNI(nativeShutdown)(JNIEnv *env, jclass cls) { (void)env; (void)cls; return shutdown_requested; }

JNIEXPORT jint JNICALL JNI(nativeAudio)(JNIEnv *env, jclass cls, jshortArray out) {
   (void)cls;
   jsize cap = (*env)->GetArrayLength(env, out);
   jshort *buf = (*env)->GetShortArrayElements(env, out, NULL);
   size_t n = 0;
   pthread_mutex_lock(&ring_mx);
   if (ring) {
      size_t keep = ring_cap / 5; /* about 0.1 s */
      if (ring_n > ring_cap / 2) { size_t drop = (ring_n - keep) & ~(size_t)1; ring_r = (ring_r + drop) % ring_cap; ring_n -= drop; }
      n = ring_n < (size_t)cap ? ring_n : (size_t)cap;
      n &= ~(size_t)1;
      for (size_t i = 0; i < n; i++) { buf[i] = ring[ring_r]; ring_r = (ring_r + 1) % ring_cap; }
      ring_n -= n;
   }
   pthread_mutex_unlock(&ring_mx);
   (*env)->ReleaseShortArrayElements(env, out, buf, 0);
   return (jint)n;
}

static bool state_io(JNIEnv *env, jstring jpath, bool write) {
   if (!loaded) return false;
   char path[1024]; copy_str(env, jpath, path, sizeof path);
   bool ok = false;
   if (write) {
      core_enter(); /* measuring and saving can both touch the emulator's graphics */
      size_t size = core.serialize_size();
      void *buf = size ? malloc(size) : NULL;
      bool got = buf && core.serialize(buf, size);
      core_leave();
      if (got) {
         FILE *f = fopen(path, "wb");
         if (f) { ok = fwrite(buf, 1, size, f) == size; fclose(f); }
      }
      free(buf);
   } else {
      FILE *f = fopen(path, "rb");
      if (f) {
         fseek(f, 0, SEEK_END); long size = ftell(f); fseek(f, 0, SEEK_SET);
         void *buf = size > 0 ? malloc((size_t)size) : NULL;
         if (buf && fread(buf, 1, (size_t)size, f) == (size_t)size) { core_enter(); ok = core.unserialize(buf, (size_t)size); core_leave(); ai_reset_req = true; }
         free(buf); fclose(f);
      }
   }
   LOGI("%s state %s: %s", write ? "save" : "load", path, ok ? "ok" : "failed");
   return ok;
}
JNIEXPORT jboolean JNICALL JNI(nativeSaveState)(JNIEnv *env, jclass cls, jstring path) { (void)cls; return state_io(env, path, true); }
JNIEXPORT jboolean JNICALL JNI(nativeLoadState)(JNIEnv *env, jclass cls, jstring path) { (void)cls; return state_io(env, path, false); }

/* One line per setting: key, description, current value, then each value with its label (value \x1f label),
 * separated by tabs. For the menu over the game. */
JNIEXPORT jstring JNICALL JNI(nativeOptions)(JNIEnv *env, jclass cls) {
   (void)cls;
   size_t cap = 4096, len = 0;
   char *out = malloc(cap); out[0] = 0;
   for (int i = 0; i < n_opts; i++) {
      opt_t *o = &opts[i];
      size_t need = strlen(o->key) + strlen(o->desc) + strlen(o->value) + 8;
      for (int j = 0; j < o->n; j++) need += strlen(o->vals[j]) + (o->labels[j] ? strlen(o->labels[j]) : 0) + 3;
      if (len + need >= cap) { cap = (len + need) * 2; out = realloc(out, cap); }
      len += (size_t)snprintf(out + len, cap - len, "%s\t%s\t%s", o->key, o->desc, o->value);
      for (int j = 0; j < o->n; j++) len += (size_t)snprintf(out + len, cap - len, "\t%s\x1f%s", o->vals[j], o->labels[j] ? o->labels[j] : o->vals[j]);
      out[len++] = '\n'; out[len] = 0;
   }
   jstring s = jstr(env, out);
   free(out);
   return s;
}
JNIEXPORT void JNICALL JNI(nativeSetOption)(JNIEnv *env, jclass cls, jstring jkey, jstring jval) {
   (void)cls;
   char key[256], val[256]; copy_str(env, jkey, key, sizeof key); copy_str(env, jval, val, sizeof val);
   int i = find_opt(key);
   if (i >= 0) set_opt(&opts[i], val);
}
/* graphics level while playing (the automatic tuning, or the menu) */
JNIEXPORT void JNICALL JNI(nativeGraphics)(JNIEnv *env, jclass cls, jint level) { (void)env; (void)cls; apply_graphics(level); }
JNIEXPORT jint JNICALL JNI(nativeGraphicsLevel)(JNIEnv *env, jclass cls) { (void)env; (void)cls; return graphics_level; }

/* saves the game's own save memory and shuts the core down; the process exits right after */
JNIEXPORT void JNICALL JNI(nativeUnload)(JNIEnv *env, jclass cls) {
   (void)env; (void)cls;
   if (!loaded) return;
   sram_io(true);
   core_enter();
   if ((use_hw || use_vk) && hw.context_destroy) hw.context_destroy();
   core.unload_game();
   core.deinit();
   core_leave();
   drop_core_context();
   if (use_vk) vk_destroy();
   loaded = false;
}
