/* Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
 *
 * SA LINK OS: Vulkan, for the emulators that can draw with it (Dolphin, PPSSPP, Flycast). Chosen per game;
 * OpenGL stays the default.
 *
 * The emulator gets a Vulkan device through libretro's Vulkan interface and draws its pictures with it.
 * Each finished picture is copied out of the GPU and shown through the same OpenGL screen as every other
 * game, so the controller overlay, the menu and the Continue playing picture all work the same way.
 * libvulkan.so is opened at run time, so phones without Vulkan just don't offer it.
 *
 * The libretro Vulkan structs below follow libretro_vulkan.h (MIT licence) field for field.
 */
#define VK_NO_PROTOTYPES
#define VK_USE_PLATFORM_ANDROID_KHR
#include <vulkan/vulkan.h>
#include <android/native_window.h>
#include <android/native_window_jni.h>
#include <android/log.h>
#include <dlfcn.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "vk.h"

void salinkos_log(int prio, const char *fmt, ...);
#define LOGI(...) salinkos_log(ANDROID_LOG_INFO, __VA_ARGS__)
#define LOGE(...) salinkos_log(ANDROID_LOG_ERROR, __VA_ARGS__)

/* ---------- libretro's Vulkan interface ---------- */
struct retro_vulkan_image { VkImageView image_view; VkImageLayout image_layout; VkImageViewCreateInfo create_info; };
typedef void (*retro_vulkan_set_image_t)(void *, const struct retro_vulkan_image *, uint32_t, const VkSemaphore *, uint32_t);
typedef uint32_t (*retro_vulkan_get_sync_index_t)(void *);
typedef uint32_t (*retro_vulkan_get_sync_index_mask_t)(void *);
typedef void (*retro_vulkan_set_command_buffers_t)(void *, uint32_t, const VkCommandBuffer *);
typedef void (*retro_vulkan_wait_sync_index_t)(void *);
typedef void (*retro_vulkan_lock_queue_t)(void *);
typedef void (*retro_vulkan_unlock_queue_t)(void *);
typedef void (*retro_vulkan_set_signal_semaphore_t)(void *, VkSemaphore);
typedef const VkApplicationInfo *(*retro_vulkan_get_application_info_t)(void);
struct retro_vulkan_context {
   VkPhysicalDevice gpu;
   VkDevice device;
   VkQueue queue;
   uint32_t queue_family_index;
   VkQueue presentation_queue;
   uint32_t presentation_queue_family_index;
};
typedef bool (*retro_vulkan_create_device_t)(struct retro_vulkan_context *, VkInstance, VkPhysicalDevice, VkSurfaceKHR,
                                             PFN_vkGetInstanceProcAddr, const char **, unsigned, const char **, unsigned,
                                             const VkPhysicalDeviceFeatures *);
typedef void (*retro_vulkan_destroy_device_t)(void);
struct retro_hw_render_context_negotiation_interface_vulkan {
   int interface_type; /* 0: Vulkan */
   unsigned interface_version;
   retro_vulkan_get_application_info_t get_application_info;
   retro_vulkan_create_device_t create_device;
   retro_vulkan_destroy_device_t destroy_device;
   /* version 2 adds fields after these; SA LINK OS answers as version 1, so they are left alone */
};
struct retro_hw_render_context_negotiation_interface { int interface_type; unsigned interface_version; };
struct retro_hw_render_interface_vulkan {
   int interface_type; /* 0: Vulkan */
   unsigned interface_version;
   void *handle;
   VkInstance instance;
   VkPhysicalDevice gpu;
   VkDevice device;
   PFN_vkGetDeviceProcAddr get_device_proc_addr;
   PFN_vkGetInstanceProcAddr get_instance_proc_addr;
   VkQueue queue;
   unsigned queue_index;
   retro_vulkan_set_image_t set_image;
   retro_vulkan_get_sync_index_t get_sync_index;
   retro_vulkan_get_sync_index_mask_t get_sync_index_mask;
   retro_vulkan_set_command_buffers_t set_command_buffers;
   retro_vulkan_wait_sync_index_t wait_sync_index;
   retro_vulkan_lock_queue_t lock_queue;
   retro_vulkan_unlock_queue_t unlock_queue;
   retro_vulkan_set_signal_semaphore_t set_signal_semaphore;
};
#define RETRO_HW_RENDER_INTERFACE_VULKAN_VERSION 5

/* ---------- the Vulkan functions we use, loaded at run time ---------- */
#define VK_GLOBAL(X) X(vkCreateInstance) X(vkEnumerateInstanceExtensionProperties)
#define VK_INSTANCE(X) \
   X(vkDestroyInstance) X(vkEnumeratePhysicalDevices) X(vkGetPhysicalDeviceProperties) X(vkGetPhysicalDeviceQueueFamilyProperties) \
   X(vkGetPhysicalDeviceFeatures) X(vkGetPhysicalDeviceMemoryProperties) X(vkGetPhysicalDeviceFormatProperties) X(vkCreateDevice) \
   X(vkGetDeviceProcAddr) X(vkEnumerateDeviceExtensionProperties) X(vkCreateAndroidSurfaceKHR) X(vkDestroySurfaceKHR) \
   X(vkGetPhysicalDeviceSurfaceSupportKHR)
#define VK_DEVICE(X) \
   X(vkGetDeviceQueue) X(vkDeviceWaitIdle) X(vkCreateCommandPool) X(vkDestroyCommandPool) X(vkAllocateCommandBuffers) \
   X(vkBeginCommandBuffer) X(vkEndCommandBuffer) X(vkResetCommandBuffer) X(vkCmdPipelineBarrier) X(vkCmdBlitImage) \
   X(vkCmdCopyImageToBuffer) X(vkQueueSubmit) X(vkCreateFence) X(vkDestroyFence) X(vkWaitForFences) X(vkResetFences) \
   X(vkCreateImage) X(vkDestroyImage) X(vkGetImageMemoryRequirements) X(vkAllocateMemory) X(vkFreeMemory) \
   X(vkBindImageMemory) X(vkCreateBuffer) X(vkDestroyBuffer) X(vkGetBufferMemoryRequirements) X(vkBindBufferMemory) \
   X(vkMapMemory) X(vkUnmapMemory) X(vkInvalidateMappedMemoryRanges)
#define DECLARE(name) static PFN_##name name;
VK_GLOBAL(DECLARE)
VK_INSTANCE(DECLARE)
VK_DEVICE(DECLARE)
static PFN_vkGetInstanceProcAddr gipa;
static PFN_vkEnumerateInstanceVersion enum_version;

static void *lib;
static bool wanted;
static ANativeWindow *window;

static const struct retro_hw_render_context_negotiation_interface_vulkan *nego;
static bool nego_device; /* the emulator made the device */
static struct retro_hw_render_interface_vulkan iface;
static bool ready;

static VkInstance inst;
static VkSurfaceKHR surface;
static VkPhysicalDevice gpu;
static VkDevice dev;
static VkQueue queue;
static uint32_t qfam;
static VkPhysicalDeviceMemoryProperties memprops;
static char gpu_name[256];
static pthread_mutex_t qlock;

/* what the emulator handed over for this frame */
static pthread_mutex_t img_lock = PTHREAD_MUTEX_INITIALIZER;
static struct retro_vulkan_image img;
static bool have_img;
static uint32_t img_family = VK_QUEUE_FAMILY_IGNORED;
static VkSemaphore waits[16];
static uint32_t n_waits;
static VkCommandBuffer cmds[16];
static uint32_t n_cmds;
static VkSemaphore signal_sem;

/* copying the picture out */
static VkCommandPool pool;
static VkCommandBuffer cmd;
static VkFence fence;
static VkImage stage; /* for formats that need converting: blitted here as RGBA8 first */
static VkDeviceMemory stage_mem;
static uint32_t stage_w, stage_h;
static VkBuffer buf;
static VkDeviceMemory buf_mem;
static void *buf_map;
static VkDeviceSize buf_size;
static bool buf_coherent;

/* the newest picture, for the screen */
static pthread_mutex_t px_lock = PTHREAD_MUTEX_INITIALIZER;
static uint8_t *px;
static size_t px_cap;
static unsigned px_w, px_h;
static bool px_bgra, px_new;

/* ---------- loading ---------- */
bool vk_available(void) {
   if (gipa) return true;
   if (!lib) lib = dlopen("libvulkan.so", RTLD_NOW | RTLD_LOCAL);
   if (!lib) return false;
   gipa = (PFN_vkGetInstanceProcAddr)dlsym(lib, "vkGetInstanceProcAddr");
   if (!gipa) return false;
#define LOAD_GLOBAL(name) name = (PFN_##name)gipa(NULL, #name);
   VK_GLOBAL(LOAD_GLOBAL)
   enum_version = (PFN_vkEnumerateInstanceVersion)gipa(NULL, "vkEnumerateInstanceVersion");
   if (!vkCreateInstance || !vkEnumerateInstanceExtensionProperties) { gipa = NULL; return false; }
   return true;
}

void vk_want(JNIEnv *env, jobject s) {
   wanted = true;
   if (window) { ANativeWindow_release(window); window = NULL; }
   if (s) window = ANativeWindow_fromSurface(env, s);
   pthread_mutexattr_t a;
   pthread_mutexattr_init(&a);
   pthread_mutexattr_settype(&a, PTHREAD_MUTEX_RECURSIVE);
   pthread_mutex_init(&qlock, &a);
   pthread_mutexattr_destroy(&a);
}
bool vk_wanted(void) { return wanted; }
const char *vk_gpu_name(void) { return gpu_name; }

/* ---------- the interface the emulator calls ---------- */
static void set_image(void *h, const struct retro_vulkan_image *image, uint32_t n, const VkSemaphore *sems, uint32_t family) {
   (void)h;
   pthread_mutex_lock(&img_lock);
   if (image) { img = *image; have_img = true; }
   img_family = family;
   n_waits = 0;
   for (uint32_t i = 0; i < n && i < 16; i++) waits[n_waits++] = sems[i];
   pthread_mutex_unlock(&img_lock);
}
/* Each picture is copied out before the emulator gets control back, so one set of frame resources is enough */
static uint32_t get_sync_index(void *h) { (void)h; return 0; }
static uint32_t get_sync_index_mask(void *h) { (void)h; return 1; }
static void wait_sync_index(void *h) { (void)h; }
static void set_command_buffers(void *h, uint32_t n, const VkCommandBuffer *c) {
   (void)h;
   pthread_mutex_lock(&img_lock);
   n_cmds = 0;
   for (uint32_t i = 0; i < n && i < 16; i++) cmds[n_cmds++] = c[i];
   pthread_mutex_unlock(&img_lock);
}
static void lock_queue(void *h) { (void)h; pthread_mutex_lock(&qlock); }
static void unlock_queue(void *h) { (void)h; pthread_mutex_unlock(&qlock); }
static void set_signal_semaphore(void *h, VkSemaphore s) { (void)h; pthread_mutex_lock(&img_lock); signal_sem = s; pthread_mutex_unlock(&img_lock); }

bool vk_environment(unsigned cmd_, void *data, bool *ret) {
   switch (cmd_) {
   case RETRO_ENVIRONMENT_SET_HW_RENDER_CONTEXT_NEGOTIATION_INTERFACE: {
      const struct retro_hw_render_context_negotiation_interface_vulkan *n = data;
      if (!n || n->interface_type != 0) { *ret = false; return true; }
      nego = n;
      LOGI("Vulkan: the emulator negotiates (version %u)%s", n->interface_version, n->create_device ? " and makes its own device" : "");
      *ret = true;
      return true;
   }
   case RETRO_ENVIRONMENT_GET_HW_RENDER_CONTEXT_NEGOTIATION_INTERFACE_SUPPORT: {
      struct retro_hw_render_context_negotiation_interface *n = data;
      if (!n || n->interface_type != 0) { *ret = false; return true; }
      n->interface_version = 1;
      *ret = true;
      return true;
   }
   case RETRO_ENVIRONMENT_GET_HW_RENDER_INTERFACE:
      if (!ready) { *ret = false; return true; }
      *(const struct retro_hw_render_interface_vulkan **)data = &iface;
      *ret = true;
      return true;
   }
   return false;
}

/* ---------- setting up ---------- */
static bool has_ext(const VkExtensionProperties *list, uint32_t n, const char *name) {
   for (uint32_t i = 0; i < n; i++) if (!strcmp(list[i].extensionName, name)) return true;
   return false;
}
static int memory_type(uint32_t bits, VkMemoryPropertyFlags want) {
   for (uint32_t i = 0; i < memprops.memoryTypeCount; i++)
      if ((bits & (1u << i)) && (memprops.memoryTypes[i].propertyFlags & want) == want) return (int)i;
   return -1;
}

/* our own device, when the emulator doesn't make one: a graphics + compute queue and every feature the GPU has */
static bool make_device(char *err, size_t errlen) {
   uint32_t nq = 0;
   vkGetPhysicalDeviceQueueFamilyProperties(gpu, &nq, NULL);
   VkQueueFamilyProperties qp[16];
   if (nq > 16) nq = 16;
   vkGetPhysicalDeviceQueueFamilyProperties(gpu, &nq, qp);
   int fam = -1;
   for (uint32_t i = 0; i < nq && fam < 0; i++)
      if ((qp[i].queueFlags & (VK_QUEUE_GRAPHICS_BIT | VK_QUEUE_COMPUTE_BIT)) == (VK_QUEUE_GRAPHICS_BIT | VK_QUEUE_COMPUTE_BIT)) fam = (int)i;
   if (fam < 0) { snprintf(err, errlen, "The GPU has no Vulkan graphics queue"); return false; }
   float prio = 1.0f;
   VkDeviceQueueCreateInfo q = { VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO, NULL, 0, (uint32_t)fam, 1, &prio };
   VkPhysicalDeviceFeatures feats;
   vkGetPhysicalDeviceFeatures(gpu, &feats);
   feats.robustBufferAccess = VK_FALSE; /* slower, and emulators don't need it */
   uint32_t ne = 0;
   vkEnumerateDeviceExtensionProperties(gpu, NULL, &ne, NULL);
   VkExtensionProperties *ep = calloc(ne ? ne : 1, sizeof *ep);
   vkEnumerateDeviceExtensionProperties(gpu, NULL, &ne, ep);
   const char *want[] = { "VK_KHR_swapchain", "VK_KHR_sampler_mirror_clamp_to_edge", "VK_KHR_maintenance1" };
   const char *use[3];
   uint32_t nu = 0;
   for (unsigned i = 0; i < 3; i++) if (has_ext(ep, ne, want[i])) use[nu++] = want[i];
   free(ep);
   VkDeviceCreateInfo ci = { VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO };
   ci.queueCreateInfoCount = 1;
   ci.pQueueCreateInfos = &q;
   ci.enabledExtensionCount = nu;
   ci.ppEnabledExtensionNames = use;
   ci.pEnabledFeatures = &feats;
   VkResult r = vkCreateDevice(gpu, &ci, NULL, &dev);
   if (r != VK_SUCCESS) { snprintf(err, errlen, "Vulkan couldn't set up the GPU (error %d)", r); return false; }
   qfam = (uint32_t)fam;
   return true;
}

bool vk_create(char *err, size_t errlen) {
   if (!vk_available()) { snprintf(err, errlen, "This phone doesn't have Vulkan."); return false; }

   /* instance: Vulkan 1.1 where the phone has it, and the extensions to check the screen */
   VkApplicationInfo app = { VK_STRUCTURE_TYPE_APPLICATION_INFO, NULL, "SA LINK OS", 1, "SA LINK OS", 1, VK_API_VERSION_1_1 };
   const VkApplicationInfo *core_app = nego && nego->get_application_info ? nego->get_application_info() : NULL;
   if (core_app) app = *core_app;
   uint32_t loader = VK_API_VERSION_1_0;
   if (enum_version) enum_version(&loader);
   if (app.apiVersion < VK_API_VERSION_1_1 && loader >= VK_API_VERSION_1_1) app.apiVersion = VK_API_VERSION_1_1;
   if (app.apiVersion > loader) app.apiVersion = loader;
   uint32_t ne = 0;
   vkEnumerateInstanceExtensionProperties(NULL, &ne, NULL);
   VkExtensionProperties *ep = calloc(ne ? ne : 1, sizeof *ep);
   vkEnumerateInstanceExtensionProperties(NULL, &ne, ep);
   const char *exts[3];
   uint32_t nx = 0;
   bool surf_ok = window && has_ext(ep, ne, "VK_KHR_surface") && has_ext(ep, ne, "VK_KHR_android_surface");
   if (surf_ok) { exts[nx++] = "VK_KHR_surface"; exts[nx++] = "VK_KHR_android_surface"; }
   if (has_ext(ep, ne, "VK_KHR_get_physical_device_properties2")) exts[nx++] = "VK_KHR_get_physical_device_properties2";
   free(ep);
   VkInstanceCreateInfo ici = { VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO };
   ici.pApplicationInfo = &app;
   ici.enabledExtensionCount = nx;
   ici.ppEnabledExtensionNames = exts;
   VkResult r = vkCreateInstance(&ici, NULL, &inst);
   if (r != VK_SUCCESS) { snprintf(err, errlen, "Vulkan didn't start on this phone (error %d).", r); return false; }
#define LOAD_INSTANCE(name) name = (PFN_##name)gipa(inst, #name);
   VK_INSTANCE(LOAD_INSTANCE)
   if (!vkEnumeratePhysicalDevices || !vkCreateDevice || !vkGetDeviceProcAddr) { snprintf(err, errlen, "This phone's Vulkan is missing basic parts"); return false; }

   if (surf_ok && vkCreateAndroidSurfaceKHR) {
      VkAndroidSurfaceCreateInfoKHR sci = { VK_STRUCTURE_TYPE_ANDROID_SURFACE_CREATE_INFO_KHR, NULL, 0, window };
      if (vkCreateAndroidSurfaceKHR(inst, &sci, NULL, &surface) != VK_SUCCESS) { surface = VK_NULL_HANDLE; LOGE("Vulkan: no surface"); }
   }

   uint32_t ng = 1;
   r = vkEnumeratePhysicalDevices(inst, &ng, &gpu);
   if ((r != VK_SUCCESS && r != VK_INCOMPLETE) || !ng) { snprintf(err, errlen, "No Vulkan GPU was found."); return false; }

   /* the device: the emulator's own when it wants to make it (it knows the features it needs), else ours */
   struct retro_vulkan_context ctx;
   memset(&ctx, 0, sizeof ctx);
   if (nego && nego->create_device &&
       nego->create_device(&ctx, inst, gpu, surface, gipa, NULL, 0, NULL, 0, NULL) && ctx.device) {
      nego_device = true;
      gpu = ctx.gpu ? ctx.gpu : gpu;
      dev = ctx.device;
      queue = ctx.queue;
      qfam = ctx.queue_family_index;
   } else {
      if (nego && nego->create_device) LOGE("Vulkan: the emulator couldn't make its device; making one");
      if (!make_device(err, errlen)) return false;
   }
#define LOAD_DEVICE(name) name = (PFN_##name)vkGetDeviceProcAddr(dev, #name);
   VK_DEVICE(LOAD_DEVICE)
   if (!queue) vkGetDeviceQueue(dev, qfam, 0, &queue);

   VkPhysicalDeviceProperties props;
   vkGetPhysicalDeviceProperties(gpu, &props);
   snprintf(gpu_name, sizeof gpu_name, "%s (Vulkan %u.%u.%u)", props.deviceName, VK_VERSION_MAJOR(props.apiVersion),
            VK_VERSION_MINOR(props.apiVersion), VK_VERSION_PATCH(props.apiVersion));
   vkGetPhysicalDeviceMemoryProperties(gpu, &memprops);

   VkCommandPoolCreateInfo pci = { VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, NULL, VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT, qfam };
   if (vkCreateCommandPool(dev, &pci, NULL, &pool) != VK_SUCCESS) { snprintf(err, errlen, "Vulkan: no command pool"); return false; }
   VkCommandBufferAllocateInfo cai = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, NULL, pool, VK_COMMAND_BUFFER_LEVEL_PRIMARY, 1 };
   if (vkAllocateCommandBuffers(dev, &cai, &cmd) != VK_SUCCESS) { snprintf(err, errlen, "Vulkan: no command buffer"); return false; }
   VkFenceCreateInfo fci = { VK_STRUCTURE_TYPE_FENCE_CREATE_INFO };
   if (vkCreateFence(dev, &fci, NULL, &fence) != VK_SUCCESS) { snprintf(err, errlen, "Vulkan: no fence"); return false; }

   memset(&iface, 0, sizeof iface);
   iface.interface_type = 0;
   iface.interface_version = RETRO_HW_RENDER_INTERFACE_VULKAN_VERSION;
   iface.handle = &iface;
   iface.instance = inst;
   iface.gpu = gpu;
   iface.device = dev;
   iface.get_device_proc_addr = vkGetDeviceProcAddr;
   iface.get_instance_proc_addr = gipa;
   iface.queue = queue;
   iface.queue_index = qfam;
   iface.set_image = set_image;
   iface.get_sync_index = get_sync_index;
   iface.get_sync_index_mask = get_sync_index_mask;
   iface.set_command_buffers = set_command_buffers;
   iface.wait_sync_index = wait_sync_index;
   iface.lock_queue = lock_queue;
   iface.unlock_queue = unlock_queue;
   iface.set_signal_semaphore = set_signal_semaphore;
   ready = true;
   LOGI("Vulkan: %s, queue family %u, device made by %s%s", gpu_name, qfam, nego_device ? "the emulator" : "SA LINK OS",
        surface ? "" : ", no surface");
   return true;
}

/* ---------- copying each picture out ---------- */
static bool ensure_buffer(VkDeviceSize size) {
   if (buf && buf_size >= size) return true;
   if (buf_map) { vkUnmapMemory(dev, buf_mem); buf_map = NULL; }
   if (buf) { vkDestroyBuffer(dev, buf, NULL); buf = VK_NULL_HANDLE; }
   if (buf_mem) { vkFreeMemory(dev, buf_mem, NULL); buf_mem = VK_NULL_HANDLE; }
   VkBufferCreateInfo bci = { VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO, NULL, 0, size, VK_BUFFER_USAGE_TRANSFER_DST_BIT, VK_SHARING_MODE_EXCLUSIVE };
   if (vkCreateBuffer(dev, &bci, NULL, &buf) != VK_SUCCESS) return false;
   VkMemoryRequirements req;
   vkGetBufferMemoryRequirements(dev, buf, &req);
   /* cached memory reads back fastest; coherent avoids the invalidate */
   int t = memory_type(req.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_CACHED_BIT);
   if (t < 0) t = memory_type(req.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT);
   if (t < 0) return false;
   buf_coherent = (memprops.memoryTypes[t].propertyFlags & VK_MEMORY_PROPERTY_HOST_COHERENT_BIT) != 0;
   VkMemoryAllocateInfo mai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, NULL, req.size, (uint32_t)t };
   if (vkAllocateMemory(dev, &mai, NULL, &buf_mem) != VK_SUCCESS) return false;
   vkBindBufferMemory(dev, buf, buf_mem, 0);
   if (vkMapMemory(dev, buf_mem, 0, VK_WHOLE_SIZE, 0, &buf_map) != VK_SUCCESS) { buf_map = NULL; return false; }
   buf_size = size;
   return true;
}
static bool ensure_stage(uint32_t w, uint32_t h) {
   if (stage && stage_w >= w && stage_h >= h) return true;
   if (stage) { vkDestroyImage(dev, stage, NULL); stage = VK_NULL_HANDLE; }
   if (stage_mem) { vkFreeMemory(dev, stage_mem, NULL); stage_mem = VK_NULL_HANDLE; }
   VkImageCreateInfo ici = { VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO };
   ici.imageType = VK_IMAGE_TYPE_2D;
   ici.format = VK_FORMAT_R8G8B8A8_UNORM;
   ici.extent.width = w; ici.extent.height = h; ici.extent.depth = 1;
   ici.mipLevels = 1; ici.arrayLayers = 1;
   ici.samples = VK_SAMPLE_COUNT_1_BIT;
   ici.tiling = VK_IMAGE_TILING_OPTIMAL;
   ici.usage = VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
   ici.initialLayout = VK_IMAGE_LAYOUT_UNDEFINED;
   if (vkCreateImage(dev, &ici, NULL, &stage) != VK_SUCCESS) return false;
   VkMemoryRequirements req;
   vkGetImageMemoryRequirements(dev, stage, &req);
   int t = memory_type(req.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT);
   if (t < 0) t = memory_type(req.memoryTypeBits, 0);
   VkMemoryAllocateInfo mai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, NULL, req.size, (uint32_t)t };
   if (t < 0 || vkAllocateMemory(dev, &mai, NULL, &stage_mem) != VK_SUCCESS) return false;
   vkBindImageMemory(dev, stage, stage_mem, 0);
   stage_w = w; stage_h = h;
   return true;
}
static void image_barrier(VkImage image, VkImageSubresourceRange range, VkImageLayout from, VkImageLayout to,
                          VkAccessFlags src_access, VkAccessFlags dst_access, VkPipelineStageFlags src_stage,
                          VkPipelineStageFlags dst_stage, uint32_t src_family, uint32_t dst_family) {
   VkImageMemoryBarrier b = { VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER };
   b.srcAccessMask = src_access; b.dstAccessMask = dst_access;
   b.oldLayout = from; b.newLayout = to;
   b.srcQueueFamilyIndex = src_family; b.dstQueueFamilyIndex = dst_family;
   b.image = image;
   b.subresourceRange = range;
   vkCmdPipelineBarrier(cmd, src_stage, dst_stage, 0, 0, NULL, 0, NULL, 1, &b);
}
static bool is_rgba8(VkFormat f) { return f == VK_FORMAT_R8G8B8A8_UNORM || f == VK_FORMAT_R8G8B8A8_SRGB; }
static bool is_bgra8(VkFormat f) { return f == VK_FORMAT_B8G8R8A8_UNORM || f == VK_FORMAT_B8G8R8A8_SRGB; }

void vk_capture(unsigned w, unsigned h) {
   if (!ready || !w || !h) return;
   pthread_mutex_lock(&img_lock);
   if (!have_img) { pthread_mutex_unlock(&img_lock); return; }
   struct retro_vulkan_image im = img;
   VkSemaphore wsem[16]; uint32_t nw = n_waits; memcpy(wsem, waits, sizeof wsem);
   VkCommandBuffer ccmd[16]; uint32_t nc = n_cmds; memcpy(ccmd, cmds, sizeof ccmd);
   VkSemaphore sig = signal_sem;
   uint32_t fam = img_family;
   n_waits = 0; n_cmds = 0; signal_sem = VK_NULL_HANDLE;
   pthread_mutex_unlock(&img_lock);

   VkImage src = im.create_info.image;
   VkFormat fmt = im.create_info.format;
   VkImageLayout layout = im.image_layout;
   if (layout == VK_IMAGE_LAYOUT_UNDEFINED || layout == VK_IMAGE_LAYOUT_PREINITIALIZED) layout = VK_IMAGE_LAYOUT_GENERAL;
   VkImageSubresourceRange range = im.create_info.subresourceRange;
   range.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
   range.levelCount = 1;
   range.layerCount = 1;
   bool direct = is_rgba8(fmt) || is_bgra8(fmt);
   if (!ensure_buffer((VkDeviceSize)w * h * 4)) { LOGE("Vulkan: no readback buffer"); return; }
   if (!direct && !ensure_stage(w, h)) { LOGE("Vulkan: no staging image"); return; }
   /* the picture changes hands between queue families only when the emulator says it comes from another */
   uint32_t from_family = VK_QUEUE_FAMILY_IGNORED, to_family = VK_QUEUE_FAMILY_IGNORED;
   if (fam != VK_QUEUE_FAMILY_IGNORED && fam != qfam) { from_family = fam; to_family = qfam; }

   pthread_mutex_lock(&qlock);
   vkResetFences(dev, 1, &fence);
   vkResetCommandBuffer(cmd, 0);
   VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, NULL };
   vkBeginCommandBuffer(cmd, &bi);
   image_barrier(src, range, layout, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_ACCESS_MEMORY_WRITE_BIT, VK_ACCESS_TRANSFER_READ_BIT,
                 VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, from_family, to_family);
   VkImageSubresourceLayers layers = { VK_IMAGE_ASPECT_COLOR_BIT, range.baseMipLevel, range.baseArrayLayer, 1 };
   VkBufferImageCopy copy;
   memset(&copy, 0, sizeof copy);
   copy.bufferRowLength = w;
   copy.bufferImageHeight = h;
   copy.imageExtent.width = w; copy.imageExtent.height = h; copy.imageExtent.depth = 1;
   if (direct) {
      copy.imageSubresource = layers;
      vkCmdCopyImageToBuffer(cmd, src, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, buf, 1, &copy);
   } else {
      VkImageSubresourceRange srange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
      image_barrier(stage, srange, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 0, VK_ACCESS_TRANSFER_WRITE_BIT,
                    VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_QUEUE_FAMILY_IGNORED, VK_QUEUE_FAMILY_IGNORED);
      VkImageBlit blit;
      memset(&blit, 0, sizeof blit);
      blit.srcSubresource = layers;
      blit.srcOffsets[1].x = (int32_t)w; blit.srcOffsets[1].y = (int32_t)h; blit.srcOffsets[1].z = 1;
      blit.dstSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT; blit.dstSubresource.layerCount = 1;
      blit.dstOffsets[1] = blit.srcOffsets[1];
      vkCmdBlitImage(cmd, src, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, stage, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &blit, VK_FILTER_NEAREST);
      image_barrier(stage, srange, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_ACCESS_TRANSFER_WRITE_BIT,
                    VK_ACCESS_TRANSFER_READ_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_QUEUE_FAMILY_IGNORED, VK_QUEUE_FAMILY_IGNORED);
      copy.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT; copy.imageSubresource.layerCount = 1;
      vkCmdCopyImageToBuffer(cmd, stage, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, buf, 1, &copy);
   }
   /* hand the picture back as the emulator left it */
   image_barrier(src, range, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, layout, VK_ACCESS_TRANSFER_READ_BIT,
                 VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT,
                 VK_QUEUE_FAMILY_IGNORED, VK_QUEUE_FAMILY_IGNORED);
   VkBufferMemoryBarrier hb = { VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER, NULL, VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_HOST_READ_BIT,
                                VK_QUEUE_FAMILY_IGNORED, VK_QUEUE_FAMILY_IGNORED, buf, 0, VK_WHOLE_SIZE };
   vkCmdPipelineBarrier(cmd, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_HOST_BIT, 0, 0, NULL, 1, &hb, 0, NULL);
   vkEndCommandBuffer(cmd);

   VkPipelineStageFlags stages[16];
   for (uint32_t i = 0; i < 16; i++) stages[i] = VK_PIPELINE_STAGE_ALL_COMMANDS_BIT;
   VkSubmitInfo si[2];
   memset(si, 0, sizeof si);
   uint32_t ns = 0;
   if (nc) { /* the emulator's own command buffers go first, after its semaphores */
      si[ns].sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
      si[ns].waitSemaphoreCount = nw; si[ns].pWaitSemaphores = wsem; si[ns].pWaitDstStageMask = stages;
      si[ns].commandBufferCount = nc; si[ns].pCommandBuffers = ccmd;
      ns++;
      nw = 0;
   }
   si[ns].sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
   si[ns].waitSemaphoreCount = nw; si[ns].pWaitSemaphores = wsem; si[ns].pWaitDstStageMask = stages;
   si[ns].commandBufferCount = 1; si[ns].pCommandBuffers = &cmd;
   if (sig) { si[ns].signalSemaphoreCount = 1; si[ns].pSignalSemaphores = &sig; }
   ns++;
   VkResult r = vkQueueSubmit(queue, ns, si, fence);
   pthread_mutex_unlock(&qlock);
   if (r != VK_SUCCESS) { LOGE("Vulkan: submit failed (%d)", r); return; }
   r = vkWaitForFences(dev, 1, &fence, VK_TRUE, 2000000000ull);
   if (r != VK_SUCCESS) { LOGE("Vulkan: the GPU didn't finish the picture (%d)", r); return; }
   if (!buf_coherent) {
      VkMappedMemoryRange mr = { VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, NULL, buf_mem, 0, VK_WHOLE_SIZE };
      vkInvalidateMappedMemoryRanges(dev, 1, &mr);
   }
   size_t bytes = (size_t)w * h * 4;
   pthread_mutex_lock(&px_lock);
   if (px_cap < bytes) { free(px); px = malloc(bytes); px_cap = px ? bytes : 0; }
   if (px) {
      memcpy(px, buf_map, bytes);
      px_w = w; px_h = h;
      px_bgra = direct && is_bgra8(fmt);
      px_new = true;
   }
   pthread_mutex_unlock(&px_lock);
}

bool vk_take(void (*show)(const void *, unsigned, unsigned, bool)) {
   bool got = false;
   pthread_mutex_lock(&px_lock);
   if (px_new && px) { show(px, px_w, px_h, px_bgra); px_new = false; got = true; }
   pthread_mutex_unlock(&px_lock);
   return got;
}

void vk_destroy(void) {
   if (!ready) return;
   ready = false;
   /* our own pieces go; the device and instance go with the process, which ends right after this
    * (tearing them down while the emulator's threads wind down is where drivers tend to crash) */
   vkDeviceWaitIdle(dev);
   if (nego_device && nego && nego->destroy_device) nego->destroy_device();
   if (buf_map) vkUnmapMemory(dev, buf_mem);
   if (buf) vkDestroyBuffer(dev, buf, NULL);
   if (buf_mem) vkFreeMemory(dev, buf_mem, NULL);
   if (stage) vkDestroyImage(dev, stage, NULL);
   if (stage_mem) vkFreeMemory(dev, stage_mem, NULL);
   if (fence) vkDestroyFence(dev, fence, NULL);
   if (pool) vkDestroyCommandPool(dev, pool, NULL);
}
