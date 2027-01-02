// Copyright 2026 The Manganese Authors
// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The order of what follows, and the single-thread pool it relies on, come
// from shotium's shot_runtime.cc, which runs the same Blink without scripts.

#include "third_party/blink/renderer/manganese/runtime.h"

#include <stdint.h>

#include <list>
#include <memory>
#include <optional>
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
#include "base/synchronization/lock.h"
#include "base/task/single_thread_task_runner.h"
#include "base/thread_annotations.h"
#include "base/task/thread_pool.h"
#include "mojo/core/embedder/embedder.h"
#include "mojo/public/cpp/bindings/binder_map.h"
#include "skia/ext/font_utils.h"
#include "skia/ext/legacy_display_globals.h"
#include "third_party/blink/public/platform/web_graphics_context_3d_provider.h"
#include "third_party/blink/public/platform/platform.h"
#include "third_party/blink/public/platform/web_runtime_features.h"
#include "third_party/blink/public/web/blink.h"
#include "third_party/blink/renderer/manganese/host_audio_device.h"
#include "third_party/blink/renderer/manganese/host_fonts.h"
#include "third_party/blink/renderer/manganese/resources.h"
#include "third_party/blink/public/platform/web_audio_device.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/compositor_thread.h"
#include "third_party/blink/renderer/manganese/engine_crypto.h"
#include "third_party/blink/renderer/manganese/webgl.h"
#include "third_party/blink/renderer/manganese/memory_pressure.h"
#include "third_party/blink/renderer/manganese/workers.h"
#include "third_party/blink/public/platform/web_dedicated_worker_host_factory_client.h"
#include "third_party/skia/include/core/SkGraphics.h"
#include "third_party/icu/source/common/unicode/unistr.h"
#include "third_party/icu/source/i18n/unicode/timezone.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/base/resource/resource_bundle.h"
#include "ui/base/resource/resource_scale_factor.h"
#include "ui/base/ui_base_paths.h"
#include "v8/include/v8-initialization.h"

namespace manganese {

namespace {

// Discardable memory out of the C heap. Nothing says when memory runs short, so
// what is not in use is kept up to a limit, and the oldest of it goes first.
// Decoded images are in it, of which the compositor would keep a thousand.
class HeapDiscardableMemory;

class HeapDiscardableMemoryAllocator final
    : public base::DiscardableMemoryAllocator {
 public:
  std::unique_ptr<base::DiscardableMemory> AllocateLockedDiscardableMemory(
      size_t size) override;
  size_t GetBytesAllocated() const override {
    base::AutoLock hold(lock_);
    return allocated_;
  }
  void ReleaseFreeMemory() override {
    base::AutoLock hold(lock_);
    DiscardDownTo(0);
  }

 private:
  friend class HeapDiscardableMemory;
  // Another thread decodes them again if need be.
  static constexpr size_t kUnusedLimit = 24 * 1024 * 1024;

  void DiscardDownTo(size_t limit) EXCLUSIVE_LOCKS_REQUIRED(lock_);

  mutable base::Lock lock_;
  size_t allocated_ GUARDED_BY(lock_) = 0;
  size_t unused_bytes_ GUARDED_BY(lock_) = 0;
  // Oldest first.
  std::list<HeapDiscardableMemory*> unused_ GUARDED_BY(lock_);
};

class HeapDiscardableMemory final : public base::DiscardableMemory {
 public:
  HeapDiscardableMemory(size_t size, HeapDiscardableMemoryAllocator* allocator)
      : data_(std::make_unique_for_overwrite<uint8_t[]>(size)),
        size_(size),
        allocator_(allocator) {}
  ~HeapDiscardableMemory() override {
    base::AutoLock hold(allocator_->lock_);
    TakeIntoUse();
    Discard();
  }

  // False if the contents are gone, which is for good.
  bool Lock() override {
    base::AutoLock hold(allocator_->lock_);
    TakeIntoUse();
    return !!data_;
  }
  void Unlock() override {
    base::AutoLock hold(allocator_->lock_);
    if (!data_ || place_) {
      return;
    }
    place_ = allocator_->unused_.insert(allocator_->unused_.end(), this);
    allocator_->unused_bytes_ += size_;
    allocator_->DiscardDownTo(HeapDiscardableMemoryAllocator::kUnusedLimit);
  }
  void* data() const override { return data_.get(); }
  void DiscardForTesting() override {}
  base::trace_event::MemoryAllocatorDump* CreateMemoryAllocatorDump(
      const char* name,
      base::trace_event::ProcessMemoryDump* pmd) const override {
    return nullptr;
  }

 private:
  friend class HeapDiscardableMemoryAllocator;

  // Both with the allocator's lock held.
  void TakeIntoUse() NO_THREAD_SAFETY_ANALYSIS {
    if (place_) {
      allocator_->unused_.erase(*place_);
      allocator_->unused_bytes_ -= size_;
      place_.reset();
    }
  }
  void Discard() NO_THREAD_SAFETY_ANALYSIS {
    if (data_) {
      data_.reset();
      allocator_->allocated_ -= size_;
    }
  }

  std::unique_ptr<uint8_t[]> data_;
  const size_t size_;
  const raw_ptr<HeapDiscardableMemoryAllocator> allocator_;
  // Where it is among the unused, if it is.
  std::optional<std::list<HeapDiscardableMemory*>::iterator> place_;
};

std::unique_ptr<base::DiscardableMemory>
HeapDiscardableMemoryAllocator::AllocateLockedDiscardableMemory(size_t size) {
  base::AutoLock hold(lock_);
  allocated_ += size;
  return std::make_unique<HeapDiscardableMemory>(size, this);
}

void HeapDiscardableMemoryAllocator::DiscardDownTo(size_t limit) {
  while (unused_bytes_ > limit) {
    HeapDiscardableMemory* oldest = unused_.front();
    oldest->TakeIntoUse();
    oldest->Discard();
  }
}

// With this browser's own name, as others made of Chromium have theirs. Google's
// sign-in refuses what says that it is Chrome and is not.
std::string& OwnUserAgent() {
  static base::NoDestructor<std::string> user_agent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like "
      "Gecko) Chrome/155.0.0.0 Safari/537.36 Manganese/2027.01.01");
  return *user_agent;
}
// The user's own says something else than what is told of this browser besides.
bool g_user_agent_changed = false;

class EnginePlatform final : public blink::Platform {
 public:
  std::unique_ptr<blink::WebGraphicsContext3DProvider>
  CreateWebGLGraphicsContextProvider(bool,
                                     bool,
                                     WebGLContextType type,
                                     const blink::WebURL&,
                                     WebGLContextInfo* info) override {
    return CreateWebGlProvider(type, info);
  }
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
  // Whether CSS animations may run in the compositor, without the main thread.
  bool IsThreadedAnimationEnabled() override {
    return !!CompositorThreadRunner();
  }
  std::unique_ptr<blink::WebDedicatedWorkerHostFactoryClient>
  CreateDedicatedWorkerHostFactoryClient(
      blink::WebDedicatedWorker* worker,
      const blink::BrowserInterfaceBrokerProxy&) override {
    return CreateWorkerHostFactoryClient(worker);
  }
  // As it is: with the name of this browser, and not that of Google's.
  blink::UserAgentMetadata UserAgentMetadata() override {
    blink::UserAgentMetadata metadata;
    if (g_user_agent_changed) {
      return metadata;
    }
    metadata.brand_version_list = {
        {"Chromium", "155"}, {"Manganese", "2027"}, {"Not/A)Brand", "8"}};
    metadata.brand_full_version_list = {{"Chromium", "155.0.8048.0"},
                                        {"Manganese", "2027.1.1.0"},
                                        {"Not/A)Brand", "8.0.0.0"}};
    metadata.full_version = "155.0.8048.0";
    metadata.platform = "Linux";
    metadata.architecture = "x86";
    metadata.bitness = "64";
    metadata.form_factors = {blink::kDesktopFormFactor};
    return metadata;
  }
  blink::WebString UserAgent() override {
    return blink::WebString::FromUtf8(OwnUserAgent());
  }

 private:
  // This thread's own: there is no other.
  const scoped_refptr<base::SingleThreadTaskRunner> io_task_runner_ =
      base::SingleThreadTaskRunner::GetCurrentDefault();
  EngineCrypto crypto_;
};

std::string& ScriptFlags() {
  static base::NoDestructor<std::string> flags;
  return *flags;
}

}  // namespace

void SetScriptFlags(const char* flags) {
  ScriptFlags() = flags;
}

void SetTimeZone(std::string_view name) {
  std::unique_ptr<icu::TimeZone> zone(
      icu::TimeZone::createTimeZone(icu::UnicodeString::fromUTF8(name)));
  if (zone && *zone != icu::TimeZone::getUnknown()) {
    icu::TimeZone::adoptDefault(zone.release());
  }
}

void SetUserAgent(std::string_view user_agent) {
  std::string& own = OwnUserAgent();
  own.clear();
  g_user_agent_changed = true;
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
  // The second looks at every link of a page, after each layout, for a browser
  // process to guess where the user will go.
  base::FeatureList::InitInstance("DelayAsyncScriptExecution",
                                  "NavigationPredictor");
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
  // TurboFan compiles for long, on this thread, what then runs in the simulator:
  // it gains nothing. See "JavaScript engine design.md" for when it might.
  resources.AddDataPackFromBuffer(DataPak(), ui::kScaleFactorNone);
  l10n_util::GetApplicationLocale(std::string());

  skia::OverrideDefaultSkFontMgr(HostFontManager());

  mojo::core::Init();

  // One thread: no background work to hand a collection or a compile to.
  // Marking that begins in one task cannot finish in another whose stack
  // cannot be scanned; see Heap::CollectGarbage.
  v8::V8::SetFlagsFromString(
      "--single-threaded --no-incremental-marking --no-idle-gc-on-context-"
      "disposal --no-memory-reducer --stack-size=900 --no-turbofan "
      "--max-semi-space-size=4");
  if (!ScriptFlags().empty()) {
    v8::V8::SetFlagsFromString(ScriptFlags().c_str());
  }

  blink::Platform::InitializeBlink();
  static base::NoDestructor<
      std::unique_ptr<blink::scheduler::WebThreadScheduler>>
      scheduler(blink::scheduler::WebThreadScheduler::CreateMainThreadScheduler(
          CreateMainMessagePump()));
  base::ThreadPool::SetSingleThreadRunner(
      base::SingleThreadTaskRunner::GetCurrentDefault());

  ListenForMemoryConsumers();
  static base::NoDestructor<HeapDiscardableMemoryAllocator> discardable;
  base::DiscardableMemoryAllocator::SetInstance(discardable.get());

  skia::LegacyDisplayGlobals::SetCachedParams(
      kUnknown_SkPixelGeometry, SK_GAMMA_CONTRAST, SK_GAMMA_EXPONENT);
  skia::InitializeFontRendering();
  SkGraphics::SetResourceCacheTotalByteLimit(32 * 1024 * 1024);

  // Without a compositor nothing supplies live scroll offsets at raster time.
  blink::WebRuntimeFeatures::EnableFeatureFromString("RasterInducingScroll",
                                                     false);
  // fetchLater() leaves its requests to a browser process, which sends them after
  // the page has gone.
  blink::WebRuntimeFeatures::EnableFeatureFromString("FetchLaterAPI", false);
  // What has nobody to ask: a browser's own dialogs for signing in, passkeys,
  // codes from text messages, the system's fonts. Sites have other ways
  // for where these are missing, but not for one that never answers.
  for (const char* feature :
       {"FedCm", "FedCmMultipleIdentityProviders", "FedCmMultipleRequests",
        "WebAuth", "WebOTP", "FontAccess",
        // Buttons whose text and whose dialog a browser brings with it.
        "GeolocationElement", "InstallElement", "LoginElement",
        "UserMediaElement", "UserMediaElementLegacy",
        // Would have to go on when all of a site's pages are gone.
        "SharedWorkerExtendedLifetime"}) {
    blink::WebRuntimeFeatures::EnableFeatureFromString(feature, false);
  }

  static base::NoDestructor<EnginePlatform> platform;
  static base::NoDestructor<mojo::BinderMap> binders;
  blink::Initialize(platform.get(), binders.get(), scheduler->get());
  InitializeBrowserInterfaces();
  return scheduler->get();
}

}  // namespace manganese
