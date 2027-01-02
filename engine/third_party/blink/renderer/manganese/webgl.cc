// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/webgl.h"

#include <GLES3/gl3.h>
#include <emscripten/em_js.h>
#include <emscripten/html5_webgl.h>
#include <stdlib.h>

#include <algorithm>
#include <map>
#include <string>
#include <utility>

#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/timer/timer.h"
#include "gpu/GLES2/gl2extchromium.h"
#include "gpu/command_buffer/client/client_shared_image.h"
#include "gpu/command_buffer/client/context_support.h"
#include "gpu/command_buffer/client/gles2_interface_stub.h"
#include "gpu/command_buffer/client/shared_image_interface.h"
#include "gpu/command_buffer/common/capabilities.h"
#include "gpu/config/gpu_feature_info.h"
#include "third_party/blink/public/platform/web_graphics_context_3d_provider.h"
#include "third_party/blink/renderer/manganese/compositor.h"
#include "third_party/blink/renderer/manganese/webgl_calls.h"

EM_JS_DEPS(manganese_webgl, "$GL,emscripten_webgl_make_context_current");

// Returns Emscripten's handle, or 0. The canvas is never shown: pages draw into
// framebuffers, as they do in Chromium.
EM_JS(int, manganese_js_create_webgl, (int version), {
  try {
    const canvas = new OffscreenCanvas(1, 1);
    const handle = GL.createContext(canvas, {
      majorVersion : version,
      minorVersion : 0,
      alpha : false,
      depth : false,
      stencil : false,
      antialias : false,
      preserveDrawingBuffer : false,
      powerPreference : "high-performance",
      enableExtensionsByDefault : 1,
    });
    if (!handle) return 0;
    const gl = GL.contexts[handle].GLctx;
    for (const name of gl.getSupportedExtensions() ?? []) gl.getExtension(name);
    return handle;
  } catch (error) {
    console.warn("WebGL: " + error.message);
    return 0;
  }
});
// The names of its extensions, each after a space, in malloc()ed memory.
EM_JS(char*, manganese_js_webgl_extensions, (int handle), {
  const gl = GL.contexts[handle].GLctx;
  const text = (gl.getSupportedExtensions() ?? []).join(" ");
  const size = lengthBytesUTF8(text) + 1;
  const pointer = _malloc(size);
  stringToUTF8(text, pointer, size);
  return pointer;
});
EM_JS(void, manganese_js_delete_webgl, (int handle), {
  const context = GL.contexts[handle];
  if (!context) return;
  // Browsers allow few of them, and would take one from another page else.
  context.GLctx.getExtension("WEBGL_lose_context")?.loseContext();
  GL.deleteContext(handle);
});
EM_JS(int, manganese_js_most_webgl, (), {
  return "chrome" in globalThis || /Chrome|Firefox/.test(navigator.userAgent) ? 16 : 4;
});
EM_JS(int, manganese_js_webgl_lost, (int handle), {
  return GL.contexts[handle]?.GLctx.isContextLost() === false ? 0 : 1;
});
// Of a buffer's contents, for a page that reads them.
EM_JS(void, manganese_js_webgl_read_buffer,
      (int handle, int target, int offset, void* to, int size), {
  // Not into shared memory, which not every browser takes here.
  const bytes = new Uint8Array(size);
  GL.contexts[handle].GLctx.getBufferSubData(target, offset, bytes);
  HEAPU8.set(bytes, to);
});

namespace manganese {

namespace {

constinit thread_local int g_current = 0;

// What Chromium calls an extension of WebGL.
struct ExtensionName {
  const char* host;
  const char* ours;
};
constexpr ExtensionName kExtensionNames[] = {
    {"WEBGL_draw_buffers", "GL_EXT_draw_buffers"},
    {"WEBGL_depth_texture", "GL_CHROMIUM_depth_texture GL_OES_depth_texture"},
    {"WEBGL_color_buffer_float",
     "GL_CHROMIUM_color_buffer_float_rgba GL_CHROMIUM_color_buffer_float_rgb"},
    {"WEBGL_compressed_texture_s3tc",
     "GL_EXT_texture_compression_s3tc GL_EXT_texture_compression_dxt1 "
     "GL_ANGLE_texture_compression_dxt3 GL_ANGLE_texture_compression_dxt5"},
    {"WEBGL_compressed_texture_s3tc_srgb",
     "GL_EXT_texture_compression_s3tc_srgb"},
    {"WEBGL_compressed_texture_astc", "GL_KHR_texture_compression_astc_ldr"},
    {"WEBGL_compressed_texture_etc", "GL_ANGLE_compressed_texture_etc"},
    {"WEBGL_compressed_texture_etc1", "GL_OES_compressed_ETC1_RGB8_texture"},
    {"WEBGL_compressed_texture_pvrtc", "GL_IMG_texture_compression_pvrtc"},
};
// Those of the host that need more than calls that are handed on.
constexpr const char* kLeftOut[] = {
    "EXT_disjoint_timer_query", "EXT_disjoint_timer_query_webgl2",
    "KHR_parallel_shader_compile", "OVR_multiview2", "WEBGL_lose_context",
    "WEBGL_debug_shaders"};

class WebGl final : public WebGlCalls {
 public:
  WebGl(int handle, int version, scoped_refptr<gpu::SharedImageInterface> images)
      : handle_(handle), version_(version), images_(std::move(images)) {
    extensions_ =
        "GL_OES_packed_depth_stencil GL_OES_rgb8_rgba8 GL_EXT_debug_marker";
    char* names = manganese_js_webgl_extensions(handle_);
    std::string all = std::string(names) + " ";
    free(names);
    for (size_t at = 0, end; (end = all.find(' ', at)) != std::string::npos;
         at = end + 1) {
      const std::string name = all.substr(at, end - at);
      if (name.empty() || std::ranges::find(kLeftOut, name) != std::end(kLeftOut)) {
        continue;
      }
      const auto* known = std::ranges::find(kExtensionNames, name,
                                            [](const ExtensionName& one) {
                                              return std::string(one.host);
                                            });
      if (known != std::end(kExtensionNames)) {
        extensions_ += std::string(" ") + known->ours;
      } else if (!name.starts_with("WEBGL_")) {
        extensions_ += " GL_" + name;
      }
    }
  }
  ~WebGl() override {
    if (g_current == handle_) {
      g_current = 0;
    }
    manganese_js_delete_webgl(handle_);
  }

  bool IsLost() const { return manganese_js_webgl_lost(handle_) != 0; }

  const GLubyte* GetString(GLenum name) override {
    Use();
    if (name == GL_EXTENSIONS) {
      return reinterpret_cast<const GLubyte*>(extensions_.c_str());
    }
    return emscripten_glGetString(name);
  }
  const GLchar* GetRequestableExtensionsCHROMIUM() override { return ""; }
  GLenum GetError() override {
    Use();
    return emscripten_glGetError();
  }
  GLenum GetGraphicsResetStatusKHR() override {
    return IsLost() ? GL_UNKNOWN_CONTEXT_RESET_KHR : GL_NO_ERROR;
  }
  void GetIntegerv(GLenum name, GLint* values) override {
    Use();
    if (name == GL_MAX_SAMPLES_ANGLE && version_ == 1) {
      *values = 0;  // It cannot resolve one framebuffer into another.
      return;
    }
    emscripten_glGetIntegerv(name, values);
  }
  void GetProgramiv(GLuint program, GLenum name, GLint* values) override {
    Use();
    if (name == GL_COMPLETION_STATUS_KHR) {
      *values = GL_TRUE;
      return;
    }
    emscripten_glGetProgramiv(program, name, values);
  }
  void RenderbufferStorage(GLenum target,
                           GLenum format,
                           GLsizei width,
                           GLsizei height) override {
    Use();
    if (version_ == 1 && format == GL_DEPTH24_STENCIL8_OES) {
      format = GL_DEPTH_STENCIL;
    }
    emscripten_glRenderbufferStorage(target, format, width, height);
  }

  // Chromium's fences are queries of kinds that only it has. Here each has a real
  // fence.
  void BeginQueryEXT(GLenum target, GLuint id) override {
    if (target != GL_READBACK_SHADOW_COPIES_UPDATED_CHROMIUM) {
      WebGlCalls::BeginQueryEXT(target, id);
      return;
    }
    Use();
    fences_[id] = emscripten_glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
  }
  void EndQueryEXT(GLenum target) override {
    if (target != GL_READBACK_SHADOW_COPIES_UPDATED_CHROMIUM) {
      WebGlCalls::EndQueryEXT(target);
    }
  }
  void GetQueryObjectuivEXT(GLuint id, GLenum name, GLuint* value) override {
    const auto fence = fences_.find(id);
    if (fence == fences_.end()) {
      WebGlCalls::GetQueryObjectuivEXT(id, name, value);
      return;
    }
    Use();
    GLint status = GL_SIGNALED;
    emscripten_glGetSynciv(fence->second, GL_SYNC_STATUS, 1, nullptr, &status);
    *value = status == GL_SIGNALED;
  }
  void DeleteQueriesEXT(GLsizei count, const GLuint* ids) override {
    WebGlCalls::DeleteQueriesEXT(count, ids);
    for (GLsizei i = 0; i < count; ++i) {
      if (const auto fence = fences_.find(ids[i]); fence != fences_.end()) {
        emscripten_glDeleteSync(fence->second);
        fences_.erase(fence);
      }
    }
  }

  // What a page draws into. In Chromium other processes have it too; here it is a
  // texture as any other.
  GLuint CreateAndTexStorage2DSharedImageCHROMIUM(const GLbyte* name) override;
  void BeginSharedImageAccessDirectCHROMIUM(GLuint, GLenum) override {}
  void EndSharedImageAccessDirectCHROMIUM(GLuint) override {}

  void GetBufferSubDataCHROMIUM(GLenum target,
                                GLintptr offset,
                                GLsizeiptr size,
                                void* data) override {
    Use();
    manganese_js_webgl_read_buffer(handle_, static_cast<int>(target),
                                   static_cast<int>(offset), data,
                                   static_cast<int>(size));
  }

 protected:
  void Use() override {
    if (g_current != handle_) {
      emscripten_webgl_make_context_current(handle_);
      g_current = handle_;
    }
  }

 private:
  const int handle_;
  const int version_;
  const scoped_refptr<gpu::SharedImageInterface> images_;
  std::string extensions_;
  std::map<GLuint, GLsync> fences_;
};

// By the names of the images, which is all that the call above is told.
std::map<std::string, std::pair<gfx::Size, viz::SharedImageFormat>>& Sizes() {
  static thread_local std::map<std::string,
                               std::pair<gfx::Size, viz::SharedImageFormat>>
      sizes;
  return sizes;
}

GLuint WebGl::CreateAndTexStorage2DSharedImageCHROMIUM(const GLbyte* name) {
  const auto it = Sizes().find(
      std::string(reinterpret_cast<const char*>(name), sizeof(gpu::Mailbox::Name)));
  if (it == Sizes().end()) {
    return 0;
  }
  const auto& [size, format] = it->second;
  const bool half_float = format == viz::SinglePlaneFormat::kRGBA_F16;
  GLint before = 0;
  GLuint texture = 0;
  Use();
  emscripten_glGetIntegerv(GL_TEXTURE_BINDING_2D, &before);
  emscripten_glGenTextures(1, &texture);
  emscripten_glBindTexture(GL_TEXTURE_2D, texture);
  GLint unpack = 0;
  if (version_ == 2) {
    emscripten_glGetIntegerv(GL_PIXEL_UNPACK_BUFFER_BINDING, &unpack);
    emscripten_glBindBuffer(GL_PIXEL_UNPACK_BUFFER, 0);
    emscripten_glTexStorage2D(GL_TEXTURE_2D, 1,
                              half_float ? GL_RGBA16F : GL_RGBA8, size.width(),
                              size.height());
    emscripten_glBindBuffer(GL_PIXEL_UNPACK_BUFFER, static_cast<GLuint>(unpack));
  } else {
    emscripten_glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, size.width(),
                            size.height(), 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
  }
  emscripten_glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  emscripten_glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  emscripten_glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  emscripten_glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  emscripten_glBindTexture(GL_TEXTURE_2D, static_cast<GLuint>(before));
  return texture;
}

class Support final : public gpu::ContextSupport {
 public:
  void FlushPendingWork() override {}
  void SignalSyncToken(const gpu::SyncToken&, base::OnceClosure done) override {
    std::move(done).Run();
  }
  bool IsSyncTokenSignaled(const gpu::SyncToken&) override { return true; }
  void SignalQuery(uint32_t, base::OnceClosure done) override {
    std::move(done).Run();
  }
  void GetGpuFence(
      uint32_t,
      base::OnceCallback<void(std::unique_ptr<gfx::GpuFence>)>) override {}
  void SetAggressivelyFreeResources(bool) override {}
  void SetErrorMessageCallback(
      base::RepeatingCallback<void(const char*, int32_t)>) override {}
  base::span<uint8_t> MapTransferCacheEntry(uint32_t) override { return {}; }
  void UnmapAndCreateTransferCacheEntry(uint32_t, uint32_t) override {}
  bool ThreadsafeLockTransferCacheEntry(uint32_t, uint32_t) override {
    return false;
  }
  void UnlockTransferCacheEntries(
      const std::vector<std::pair<uint32_t, uint32_t>>&) override {}
  void DeleteTransferCacheEntry(uint32_t, uint32_t) override {}
  unsigned int GetTransferBufferFreeSize() const override { return 0; }
};

class Provider final : public blink::WebGraphicsContext3DProvider {
 public:
  explicit Provider(int version)
      : version_(version),
        images_(CreateSharedImages(base::BindRepeating(
            [](const gpu::Mailbox& mailbox, const gfx::Size& size,
               const viz::SharedImageFormat& format) {
              Sizes()[std::string(reinterpret_cast<const char*>(mailbox.name),
                                  sizeof(mailbox.name))] = {size, format};
            }))) {
    preferences_.anti_aliasing_mode =
        version == 2 ? blink::kAntialiasingModeMSAAExplicitResolve
                     : blink::kAntialiasingModeNone;
    // Safari allows four in a Worker, and takes the oldest away for the next.
    const auto most = static_cast<uint32_t>(manganese_js_most_webgl());
    preferences_.max_active_webgl_contexts = most;
    preferences_.max_active_webgl_contexts_on_worker = most;
  }

  // blink::WebGraphicsContext3DProvider:
  // On the thread that will use it, and the first call.
  bool BindToCurrentSequence() override {
    if (!gl_) {
      if (const int handle = manganese_js_create_webgl(version_)) {
        gl_ = std::make_unique<WebGl>(handle, version_, images_);
        // The host says so between two tasks, when it may be too early to tell
        // the page: an iPad takes it from pages that are not seen.
        watch_.Start(FROM_HERE, base::Seconds(1),
                     base::BindRepeating(&Provider::Watch, base::Unretained(this)));
      }
    }
    return !!gl_;
  }
  gpu::InterfaceBase* InterfaceBase() override { return gl_.get(); }
  gpu::gles2::GLES2Interface* ContextGL() override { return gl_.get(); }
  gpu::raster::RasterInterface* RasterInterface() override { return nullptr; }
  gpu::webgpu::WebGPUInterface* WebGPUInterface() override { return nullptr; }
  gpu::ContextSupport* ContextSupport() override { return &support_; }
  bool IsContextLost() override { return !gl_ || gl_->IsLost(); }
  const gpu::Capabilities& GetCapabilities() const override {
    return capabilities_;
  }
  const gpu::GpuFeatureInfo& GetGpuFeatureInfo() const override {
    return features_;
  }
  const blink::WebglPreferences& GetWebglPreferences() const override {
    return preferences_;
  }
  void SetLostContextCallback(base::RepeatingClosure lost) override {
    lost_ = std::move(lost);
  }
  void SetErrorMessageCallback(
      base::RepeatingCallback<void(const char*, int32_t)>) override {}
  cc::ImageDecodeCache* ImageDecodeCache(SkColorType) override {
    return nullptr;
  }
  gpu::SharedImageInterface* SharedImageInterface() override {
    return images_.get();
  }
  viz::RasterContextProvider* RasterContextProvider() const override {
    return nullptr;
  }

 private:
  void Watch() {
    if (gl_->IsLost()) {
      watch_.Stop();
      if (lost_) {
        lost_.Run();  // May delete this.
      }
    }
  }

  const int version_;
  const scoped_refptr<gpu::SharedImageInterface> images_;
  std::unique_ptr<WebGl> gl_;
  base::RepeatingClosure lost_;
  base::RepeatingTimer watch_;
  Support support_;
  gpu::Capabilities capabilities_;
  gpu::GpuFeatureInfo features_;
  blink::WebglPreferences preferences_;
};

}  // namespace

std::unique_ptr<blink::WebGraphicsContext3DProvider> CreateWebGlProvider(
    blink::Platform::WebGLContextType type,
    blink::Platform::WebGLContextInfo* info) {
  info->using_gpu_compositing = false;
  return std::make_unique<Provider>(
      type == blink::Platform::kWebGL2ContextType ? 2 : 1);
}

}  // namespace manganese
