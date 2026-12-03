// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: the libretro side, so SA LINK OS (or any libretro frontend) can run it.
#include <stdio.h>
#include <string.h>
#include <stddef.h>
#include "nes.h"
#include "../libretro_min.h"

#define EXPORT __attribute__((visibility("default")))
#define RETRO_MEMORY_SYSTEM_RAM 2
#define STATE_MAGIC 0x53454e53u /* "SNES" backwards: SA LINK NES State */
#define STATE_VERSION 2

static retro_environment_t env_cb;
static retro_video_refresh_t video_cb;
static retro_audio_sample_batch_t audio_batch_cb;
static retro_input_poll_t poll_cb;
static retro_input_state_t input_cb;
static retro_log_printf_t log_cb;

static int opt_region = -1, opt_crop = 1, opt_square = 0;
static char game_path[1024];
static char errbuf[300];

static void logf_(enum retro_log_level l, const char *msg) { if (log_cb) log_cb(l, "%s\n", msg); }

EXPORT void retro_set_environment(retro_environment_t cb) {
  env_cb = cb;
  static const struct retro_variable vars[] = {
    { "salinknes_region", "Region; Auto|NTSC|PAL" },
    { "salinknes_overscan", "Hide the edges TVs cut off (games update the picture there); Top and bottom|All sides|Off" },
    { "salinknes_aspect", "Picture shape; 4:3|Square pixels" },
    { "salinknes_sprite_limit", "8 sprites per line, like the console (some flicker); On|Off" },
    { NULL, NULL },
  };
  cb(RETRO_ENVIRONMENT_SET_VARIABLES, (void *)vars);
  struct retro_log_callback log;
  if (cb(RETRO_ENVIRONMENT_GET_LOG_INTERFACE, &log)) log_cb = log.log;
}
EXPORT void retro_set_video_refresh(retro_video_refresh_t cb) { video_cb = cb; }
EXPORT void retro_set_audio_sample(retro_audio_sample_t cb) { (void)cb; }
EXPORT void retro_set_audio_sample_batch(retro_audio_sample_batch_t cb) { audio_batch_cb = cb; }
EXPORT void retro_set_input_poll(retro_input_poll_t cb) { poll_cb = cb; }
EXPORT void retro_set_input_state(retro_input_state_t cb) { input_cb = cb; }
EXPORT unsigned retro_api_version(void) { return RETRO_API_VERSION; }
EXPORT void retro_init(void) {}
EXPORT void retro_deinit(void) {}

EXPORT void retro_get_system_info(struct retro_system_info *info) {
  memset(info, 0, sizeof *info);
  info->library_name = "SA LINK OS NES";
  info->library_version = "1.0";
  info->valid_extensions = "nes";
  info->need_fullpath = false;
  info->block_extract = false;
}

static double fps(void) { return N.region == REGION_PAL ? 50.0069789 : 60.0988139; }
/* TVs hid about 8 lines at the top and bottom, where games update the picture (opt_crop 1, the default).
 * They often hid a little at the sides too, but many games draw their status text right up to the left
 * edge (Castlevania III's SCORE), so the sides (opt_crop 2: Super Mario Bros. 3's stray colours at the
 * right) are a choice */
static int width(void) { return opt_crop == 2 ? 240 : 256; }
static int height(void) { return opt_crop ? 224 : 240; }
static float aspect(void) { return opt_square ? (float)width() / height() : 4.0f / 3.0f; }

EXPORT void retro_get_system_av_info(struct retro_system_av_info *info) {
  memset(info, 0, sizeof *info);
  info->geometry.base_width = width();
  info->geometry.base_height = height();
  info->geometry.max_width = 256;
  info->geometry.max_height = 240;
  info->geometry.aspect_ratio = aspect();
  info->timing.fps = fps();
  info->timing.sample_rate = 48000;
}

static const char *var(const char *key) {
  struct retro_variable v = { key, NULL };
  return env_cb && env_cb(RETRO_ENVIRONMENT_GET_VARIABLE, &v) ? v.value : NULL;
}
static void read_options(int first) {
  const char *v;
  int crop = opt_crop, square = opt_square;
  if ((v = var("salinknes_region"))) opt_region = !strcmp(v, "NTSC") ? REGION_NTSC : !strcmp(v, "PAL") ? REGION_PAL : -1;
  if ((v = var("salinknes_overscan"))) crop = !strcmp(v, "Off") ? 0 : !strcmp(v, "All sides") ? 2 : 1; // "On" from older builds: the default
  if ((v = var("salinknes_aspect"))) square = !strcmp(v, "Square pixels");
  if ((v = var("salinknes_sprite_limit"))) R.sprite_limit = strcmp(v, "Off") != 0;
  else R.sprite_limit = 1;
  if (!first && (crop != opt_crop || square != opt_square)) {
    opt_crop = crop; opt_square = square;
    struct retro_system_av_info av;
    retro_get_system_av_info(&av);
    env_cb(RETRO_ENVIRONMENT_SET_GEOMETRY, &av.geometry);
  }
  opt_crop = crop; opt_square = square;
}

static int region_of_game(const uint8_t *h) {
  if (opt_region >= 0) return opt_region;
  if ((h[7] & 0x0c) == 0x08) { int t = h[12] & 3; if (t == 1 || t == 3) return REGION_PAL; if (t == 0) return REGION_NTSC; }
  static const char *pal[] = { "(E)", "(Europe", "(PAL", "(EU)", "(Australia", "(Germany", "(France", "(Spain", "(Italy",
                               "(Sweden", "(Netherlands", "(UK)", "(Scandinavia", NULL };
  for (int i = 0; pal[i]; i++) if (strstr(game_path, pal[i])) return REGION_PAL;
  return REGION_NTSC;
}

static void power(void) {
  N.magic = STATE_MAGIC;
  N.version = STATE_VERSION;
  R.cpu_rate = N.region == REGION_PAL ? 1662607.0 : 1789773.0;
  R.sample_rate = 48000;
  R.phase = R.acc = 0;
  R.acc_n = 0;
  R.audio_n = 0;
  palette_make(N.region == REGION_PAL);
  ppu_power();
  apu_power();
  cart_reset();
  memset(N.cpu.ram, 0, sizeof N.cpu.ram);
  cpu_power();
}

EXPORT bool retro_load_game(const struct retro_game_info *info) {
  if (!info || !info->data) { logf_(RETRO_LOG_ERROR, "SA LINK OS NES needs the game in memory"); return false; }
  enum retro_pixel_format fmt = RETRO_PIXEL_FORMAT_RGB565;
  if (!env_cb(RETRO_ENVIRONMENT_SET_PIXEL_FORMAT, &fmt)) { logf_(RETRO_LOG_ERROR, "RGB565 is needed"); return false; }
  snprintf(game_path, sizeof game_path, "%s", info->path ? info->path : "");
  memset(&N, 0, sizeof N);
  read_options(1);
  const char *err;
  if (!cart_load(info->data, info->size, &err, errbuf, sizeof errbuf)) {
    logf_(RETRO_LOG_ERROR, err);
    struct retro_message m = { err, 600 };
    env_cb(RETRO_ENVIRONMENT_SET_MESSAGE, &m);
    return false;
  }
  N.region = (uint8_t)region_of_game(info->data);
  power();
  char line[160];
  snprintf(line, sizeof line, "SA LINK OS NES: mapper %d, PRG %u KB, CHR %s %u KB, %s, %s", R.mapper, R.prg_size / 1024,
           R.chr_rom ? "ROM" : "RAM", (R.chr_rom ? R.chr_size : R.chr_ram_size) / 1024, R.battery ? "battery" : "no battery",
           N.region == REGION_PAL ? "PAL" : "NTSC");
  logf_(RETRO_LOG_INFO, line);
  return true;
}

EXPORT bool retro_load_game_special(unsigned type, const struct retro_game_info *info, size_t num) { (void)type; (void)info; (void)num; return false; }
EXPORT void retro_unload_game(void) { cart_unload(); }
EXPORT unsigned retro_get_region(void) { return N.region == REGION_PAL ? 1 : 0; }
EXPORT void retro_set_controller_port_device(unsigned port, unsigned device) { (void)port; (void)device; }

EXPORT void retro_reset(void) {
  // the console's reset button: the CPU restarts, the boards keep their state
  N.ppu.ctrl = N.ppu.mask = 0;
  N.ppu.w = 0;
  apu_reset();
  cpu_reset();
}

static uint32_t read_pad(int port) {
  // libretro buttons → the NES pad's order: A, B, Select, Start, Up, Down, Left, Right
  static const int MAP[8] = { 8, 0, 2, 3, 4, 5, 6, 7 };
  uint32_t b = 0;
  for (int i = 0; i < 8; i++) if (input_cb(port, RETRO_DEVICE_JOYPAD, 0, MAP[i])) b |= 1u << i;
  // turbo A / B on X / Y
  if ((N.ppu.frame & 2) == 0) {
    if (input_cb(port, RETRO_DEVICE_JOYPAD, 0, 9)) b |= 1;
    if (input_cb(port, RETRO_DEVICE_JOYPAD, 0, 1)) b |= 2;
  }
  // a pad can't press opposite directions at once; some games break if it does
  if ((b & 0x30) == 0x30) b &= ~0x30u;
  if ((b & 0xc0) == 0xc0) b &= ~0xc0u;
  return b;
}

EXPORT void retro_run(void) {
  bool changed = false;
  if (env_cb(RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE, &changed) && changed) read_options(0);
  poll_cb();
  R.input[0] = read_pad(0);
  R.input[1] = read_pad(1);
  N.ppu.frame_done = 0;
  // a frame: until the picture chip reaches vblank (bounded, in case of a stuck game)
  for (uint64_t start = N.cpu.cycle; !N.ppu.frame_done && N.cpu.cycle - start < 60000;) cpu_step();
  int top = opt_crop ? 8 : 0, left = opt_crop == 2 ? 8 : 0;
  video_cb(R.fb + top * 256 + left, width(), height(), 256 * sizeof(uint16_t));
  if (R.audio_n) { audio_batch_cb(R.audio, R.audio_n); R.audio_n = 0; }
}

EXPORT size_t retro_serialize_size(void) { return sizeof N; }
EXPORT bool retro_serialize(void *data, size_t size) {
  if (size < sizeof N) return false;
  memcpy(data, &N, sizeof N);
  return true;
}
EXPORT bool retro_unserialize(const void *data, size_t size) {
  size_t base = offsetof(nes_t, ext); // states saved before N.ext existed stop there
  if (size < base) return false;
  const nes_t *s = data;
  if (s->magic != STATE_MAGIC || s->version != STATE_VERSION || s->region != N.region) return false;
  if (size >= sizeof N) memcpy(&N, data, sizeof N);
  else { memcpy(&N, data, base); memset(&N.ext, 0, sizeof N.ext); }
  cart_sync();
  return true;
}

EXPORT void retro_cheat_reset(void) {}
EXPORT void retro_cheat_set(unsigned index, bool enabled, const char *code) { (void)index; (void)enabled; (void)code; }

EXPORT void *retro_get_memory_data(unsigned id) {
  if (id == RETRO_MEMORY_SAVE_RAM) return R.battery ? N.cart.prg_ram : NULL;
  if (id == RETRO_MEMORY_SYSTEM_RAM) return N.cpu.ram;
  return NULL;
}
EXPORT size_t retro_get_memory_size(unsigned id) {
  if (id == RETRO_MEMORY_SAVE_RAM) return R.battery ? (R.save_size ? R.save_size : R.prg_ram_size) : 0;
  if (id == RETRO_MEMORY_SYSTEM_RAM) return sizeof N.cpu.ram;
  return 0;
}
