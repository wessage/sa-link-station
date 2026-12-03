/* Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
 * SA LINK OS: Vulkan for the emulators that can draw with it (see vk.c). */
#ifndef SALINKOS_VK_H
#define SALINKOS_VK_H
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <jni.h>
#include "libretro_min.h"

#define RETRO_ENVIRONMENT_GET_HW_RENDER_INTERFACE (41 | RETRO_ENVIRONMENT_EXPERIMENTAL)
#define RETRO_ENVIRONMENT_SET_HW_RENDER_CONTEXT_NEGOTIATION_INTERFACE (43 | RETRO_ENVIRONMENT_EXPERIMENTAL)
#define RETRO_ENVIRONMENT_GET_HW_RENDER_CONTEXT_NEGOTIATION_INTERFACE_SUPPORT (73 | RETRO_ENVIRONMENT_EXPERIMENTAL)

/* the player picked Vulkan for this game: the window Vulkan checks the screen against (not drawn to) */
void vk_want(JNIEnv *env, jobject surface);
bool vk_wanted(void);
/* libvulkan.so is there and has the basics */
bool vk_available(void);
/* the environment calls for Vulkan; true when handled */
bool vk_environment(unsigned cmd, void *data, bool *ret);
/* after the game loads: instance, device, and the interface the emulator draws through */
bool vk_create(char *err, size_t errlen);
/* the emulator finished a picture (video_refresh with a GPU frame): copy it out */
void vk_capture(unsigned w, unsigned h);
/* the newest picture, for the screen: calls show(pixels, w, h, bgra) with it locked; false when nothing new */
bool vk_take(void (*show)(const void *px, unsigned w, unsigned h, bool bgra));
/* before the process ends */
void vk_destroy(void);
/* the GPU, for the log */
const char *vk_gpu_name(void);

#endif
