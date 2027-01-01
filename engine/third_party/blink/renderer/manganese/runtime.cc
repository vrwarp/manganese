// Copyright 2026 The Manganese Authors
// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The order of what follows, and the single-thread pool it relies on, come
// from shotium's shot_runtime.cc, which runs the same Blink without scripts.

#include "third_party/blink/renderer/manganese/runtime.h"

#include <stdint.h>

#include <memory>
#include <string>
#include <utility>

#include "base/at_exit.h"
#include "base/base_paths.h"
#include "base/command_line.h"
#include "base/feature_list.h"
#include "base/files/file_path.h"
#include "base/i18n/icu_util.h"
#include "base/i18n/rtl.h"
#include "base/memory/discardable_memory.h"
#include "base/memory/discardable_memory_allocator.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/ref_counted_memory.h"
#include "base/memory_coordinator/dummy_memory_consumer_registry.h"
#include "base/memory_coordinator/memory_consumer_registry.h"
#include "base/message_loop/message_pump.h"
#include "base/no_destructor.h"
#include "base/observer_list.h"
#include "base/path_service.h"
#include "base/task/single_thread_task_runner.h"
#include "base/task/thread_pool.h"
#include "mojo/core/embedder/embedder.h"
#include "mojo/public/cpp/bindings/binder_map.h"
#include "skia/ext/font_utils.h"
#include "skia/ext/legacy_display_globals.h"
#include "third_party/blink/public/platform/platform.h"
#include "third_party/blink/public/platform/web_runtime_features.h"
#include "third_party/blink/public/web/blink.h"
#include "third_party/blink/renderer/manganese/host_audio_device.h"
#include "third_party/blink/renderer/manganese/host_fonts.h"
#include "third_party/blink/renderer/manganese/resources.h"
#include "third_party/blink/public/platform/web_audio_device.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/engine_crypto.h"
#include "third_party/skia/include/core/SkGraphics.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/base/resource/resource_bundle.h"
#include "ui/base/resource/resource_scale_factor.h"
#include "ui/base/ui_base_paths.h"
#include "v8/include/v8-initialization.h"

namespace manganese {

namespace {

// Discardable memory that is never discarded: linear memory cannot be handed
// back to anything, so a purge would achieve nothing.
std::string& OwnUserAgent() {
  static base::NoDestructor<std::string> user_agent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like "
      "Gecko) Chrome/155.0.0.0 Safari/537.36");
  return *user_agent;
}

class HeapDiscardableMemory final : public base::DiscardableMemory {
 public:
  HeapDiscardableMemory(size_t size, size_t* allocated)
      : data_(std::make_unique_for_overwrite<uint8_t[]>(size)),
        size_(size),
        allocated_(allocated) {
    *allocated_ += size_;
  }
  ~HeapDiscardableMemory() override { *allocated_ -= size_; }

  bool Lock() override { return true; }
  void Unlock() override {}
  void* data() const override { return data_.get(); }
  void DiscardForTesting() override {}
  base::trace_event::MemoryAllocatorDump* CreateMemoryAllocatorDump(
      const char* name,
      base::trace_event::ProcessMemoryDump* pmd) const override {
    return nullptr;
  }

 private:
  const std::unique_ptr<uint8_t[]> data_;
  const size_t size_;
  const raw_ptr<size_t> allocated_;
};

class HeapDiscardableMemoryAllocator final
    : public base::DiscardableMemoryAllocator {
 public:
  std::unique_ptr<base::DiscardableMemory> AllocateLockedDiscardableMemory(
      size_t size) override {
    return std::make_unique<HeapDiscardableMemory>(size, &allocated_);
  }
  size_t GetBytesAllocated() const override { return allocated_; }
  void ReleaseFreeMemory() override {}

 private:
  size_t allocated_ = 0;
};

class EnginePlatform final : public blink::Platform {
 public:
  bool HasDataResource(int resource_id) const override {
    return ui::ResourceBundle::GetSharedInstance().HasDataResource(resource_id);
  }
  blink::WebData GetDataResource(
      int resource_id,
      ui::ResourceScaleFactor scale_factor) override {
    scoped_refptr<base::RefCountedMemory> bytes =
        ui::ResourceBundle::GetSharedInstance().LoadDataResourceBytesForScale(
            resource_id, scale_factor);
    return bytes ? blink::WebData(base::span(*bytes)) : blink::WebData();
  }
  std::string GetDataResourceString(int resource_id) override {
    return ui::ResourceBundle::GetSharedInstance().LoadDataResourceString(
        resource_id);
  }
  // Labels such as a file input's "Choose File".
  blink::WebString QueryLocalizedString(int resource_id) override {
    return resource_id < 0 ? blink::WebString()
                           : blink::WebString::FromUtf16(
                                 l10n_util::GetStringUTF16(resource_id));
  }
  blink::WebString QueryLocalizedString(
      int resource_id,
      const blink::WebString& value) override {
    return resource_id < 0
               ? blink::WebString()
               : blink::WebString::FromUtf16(
                     l10n_util::GetStringFUTF16(resource_id, value.Utf16()));
  }
  blink::WebString QueryLocalizedString(
      int resource_id,
      const blink::WebString& value1,
      const blink::WebString& value2) override {
    return resource_id < 0
               ? blink::WebString()
               : blink::WebString::FromUtf16(l10n_util::GetStringFUTF16(
                     resource_id, value1.Utf16(), value2.Utf16()));
  }

  scoped_refptr<base::RefCountedMemory> GetDataResourceBytes(
      int resource_id) override {
    return ui::ResourceBundle::GetSharedInstance().LoadDataResourceBytes(
        resource_id);
  }
  blink::WebString DefaultLocale() override {
    return blink::WebString::FromUtf8("en-US");
  }
  double AudioHardwareSampleRate() override {
    return HostAudioDevice::kSampleRate;
  }
  size_t AudioHardwareBufferSize() override {
    return HostAudioDevice::kFramesPerBuffer;
  }
  unsigned AudioHardwareOutputChannels() override {
    return HostAudioDevice::kChannels;
  }
  std::unique_ptr<blink::WebAudioDevice> CreateAudioDevice(
      const blink::WebAudioSinkDescriptor& sink_descriptor,
      unsigned number_of_output_channels,
      const blink::WebAudioLatencyHint& latency_hint,
      std::optional<float> context_sample_rate,
      media::AudioRendererSink::RenderCallback* callback) override {
    return std::make_unique<HostAudioDevice>(number_of_output_channels,
                                             callback);
  }
  scoped_refptr<base::SingleThreadTaskRunner> GetIOTaskRunner() const override {
    return io_task_runner_;
  }
  blink::WebCrypto* Crypto() override { return &crypto_; }
  blink::WebString UserAgent() override {
    return blink::WebString::FromUtf8(OwnUserAgent());
  }

 private:
  // This thread's own: there is no other.
  const scoped_refptr<base::SingleThreadTaskRunner> io_task_runner_ =
      base::SingleThreadTaskRunner::GetCurrentDefault();
  EngineCrypto crypto_;
};

}  // namespace

void SetUserAgent(std::string_view user_agent) {
  std::string& own = OwnUserAgent();
  own.clear();
  for (const char c : user_agent) {
    if (c >= ' ' && c <= '~') {
      own += c;
    }
  }
}

blink::scheduler::WebThreadScheduler* InitializeRuntime() {
  base::CommandLine::Init(0, nullptr);
  // Chromium's older singletons register themselves with one. It is never run:
  // there is no shutdown.
  static base::NoDestructor<base::AtExitManager> at_exit;
  // Async scripts wait for the parser. Scripts run slowly here while the relay
  // is quick, so a large one could otherwise hold up, and run ahead of, the
  // rest of a page whose author only ever saw it arrive last.
  base::FeatureList::InitInstance("DelayAsyncScriptExecution", std::string());
  SkGraphics::Init();

  CHECK(base::i18n::InitializeICU());
  base::i18n::SetICUDefaultLocale("en-US");

  ui::RegisterPathProvider();
  base::PathService::OverrideAndCreateIfNeeded(
      ui::DIR_LOCALES, base::FilePath("/locales"), /*is_absolute=*/true,
      /*create=*/false);
  ui::ResourceBundle::InitSharedInstanceWithBuffer(StringsPak(),
                                                   ui::kScaleFactorNone);
  ui::ResourceBundle& resources = ui::ResourceBundle::GetSharedInstance();
  resources.AddDataPackFromBuffer(StringsPak(),
                                  ui::GetSupportedResourceScaleFactors()[0]);
  resources.AddDataPackFromBuffer(DataPak(), ui::kScaleFactorNone);
  l10n_util::GetApplicationLocale(std::string());

  skia::OverrideDefaultSkFontMgr(HostFontManager());

  mojo::core::Init();

  // One thread: no background work to hand a collection or a compile to.
  // Marking that begins in one task cannot finish in another whose stack
  // cannot be scanned; see Heap::CollectGarbage.
  v8::V8::SetFlagsFromString(
      "--single-threaded --no-incremental-marking --no-idle-gc-on-context-"
      "disposal --no-memory-reducer --stack-size=900");

  blink::Platform::InitializeBlink();
  static base::NoDestructor<
      std::unique_ptr<blink::scheduler::WebThreadScheduler>>
      scheduler(blink::scheduler::WebThreadScheduler::CreateMainThreadScheduler(
          base::MessagePump::Create(base::MessagePumpType::DEFAULT)));
  base::ThreadPool::SetSingleThreadRunner(
      base::SingleThreadTaskRunner::GetCurrentDefault());

  static base::NoDestructor<
      base::ScopedMemoryConsumerRegistry<base::DummyMemoryConsumerRegistry>>
      memory_consumers;
  static base::NoDestructor<HeapDiscardableMemoryAllocator> discardable;
  base::DiscardableMemoryAllocator::SetInstance(discardable.get());

  skia::LegacyDisplayGlobals::SetCachedParams(
      kUnknown_SkPixelGeometry, SK_GAMMA_CONTRAST, SK_GAMMA_EXPONENT);
  skia::InitializeFontRendering();
  SkGraphics::SetResourceCacheTotalByteLimit(32 * 1024 * 1024);

  // Without a compositor nothing supplies live scroll offsets at raster time.
  blink::WebRuntimeFeatures::EnableFeatureFromString("RasterInducingScroll",
                                                     false);

  static base::NoDestructor<EnginePlatform> platform;
  static base::NoDestructor<mojo::BinderMap> binders;
  blink::Initialize(platform.get(), binders.get(), scheduler->get());
  InitializeBrowserInterfaces();
  return scheduler->get();
}

}  // namespace manganese
