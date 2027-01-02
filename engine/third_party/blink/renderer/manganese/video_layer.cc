// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/video_layer.h"

#include <cstdint>
#include <map>
#include <memory>
#include <set>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "base/synchronization/lock.h"
#include "base/task/single_thread_task_runner.h"
#include "cc/layers/append_quads_data.h"
#include "cc/layers/layer.h"
#include "cc/layers/layer_impl.h"
#include "cc/trees/layer_tree_impl.h"
#include "cc/trees/occlusion.h"
#include "components/viz/common/quads/compositor_render_pass.h"
#include "components/viz/common/quads/video_hole_draw_quad.h"
#include "third_party/blink/renderer/manganese/compositor_thread.h"
#include "third_party/blink/renderer/manganese/sent_video.h"
#include "third_party/skia/include/core/SkImage.h"

namespace manganese {

namespace {

struct Picture {
  sk_sp<SkImage> image;
  base::RepeatingClosure drawn;
  scoped_refptr<base::SingleThreadTaskRunner> runner;
  bool is_new = false;
};

base::Lock& PicturesLock() {
  static base::NoDestructor<base::Lock> lock;
  return *lock;
}
std::map<base::UnguessableToken, Picture>& Pictures() {
  static base::NoDestructor<std::map<base::UnguessableToken, Picture>> pictures;
  return *pictures;
}

// Names the picture in a quad that Chromecast has for videos, which are drawn
// below everything there. frame_renderer.cc draws the picture.
class VideoLayerImpl final : public cc::LayerImpl {
 public:
  VideoLayerImpl(cc::LayerTreeImpl* tree, int id, base::UnguessableToken picture)
      : cc::LayerImpl(tree, id), picture_(picture) {
    if (tree->IsActiveTree()) {
      Drawn().insert(this);
    }
  }
  ~VideoLayerImpl() override { Drawn().erase(this); }

  // Those of active trees, which are on one thread.
  static std::set<VideoLayerImpl*>& Drawn() {
    static base::NoDestructor<std::set<VideoLayerImpl*>> layers;
    return *layers;
  }

  const base::UnguessableToken& picture() const { return picture_; }
  void Redraw() {
    UnionUpdateRect(gfx::Rect(bounds()));
    layer_tree_impl()->SetNeedsRedraw();
  }

  // cc::LayerImpl:
  std::unique_ptr<cc::LayerImpl> CreateLayerImpl(
      cc::LayerTreeImpl* tree) const override {
    return std::make_unique<VideoLayerImpl>(tree, id(), picture_);
  }
  void AppendQuads(const cc::AppendQuadsContext&,
                   viz::CompositorRenderPass* render_pass,
                   cc::AppendQuadsData*) override {
    const gfx::Rect visible =
        draw_properties().occlusion_in_content_space.GetUnoccludedContentRect(
            visible_layer_rect());
    if (visible.IsEmpty()) {
      return;
    }
    viz::SharedQuadState* state = render_pass->CreateAndAppendSharedQuadState();
    PopulateSharedQuadState(state, contents_opaque());
    render_pass->CreateAndAppendDrawQuad<viz::VideoHoleDrawQuad>()->SetNew(
        state, gfx::Rect(bounds()), visible, picture_);
    base::AutoLock hold(PicturesLock());
    const auto found = Pictures().find(picture_);
    if (found != Pictures().end() &&
        std::exchange(found->second.is_new, false)) {
      found->second.runner->PostTask(FROM_HERE, found->second.drawn);
    }
  }

 private:
  const base::UnguessableToken picture_;
};

class VideoLayer final : public cc::Layer {
 public:
  explicit VideoLayer(base::UnguessableToken picture) : picture_(picture) {
    SetIsDrawable(true);
    SetContentsOpaque(true);
  }

  // cc::Layer:
  std::unique_ptr<cc::LayerImpl> CreateLayerImpl(
      cc::LayerTreeImpl* tree) const override {
    return std::make_unique<VideoLayerImpl>(tree, id(), picture_);
  }

 private:
  ~VideoLayer() override = default;

  const base::UnguessableToken picture_;
};

}  // namespace

VideoPicture::VideoPicture(base::RepeatingClosure drawn)
    : id_(base::UnguessableToken::Create()) {
  base::AutoLock hold(PicturesLock());
  Picture& picture = Pictures()[id_];
  picture.drawn = std::move(drawn);
  picture.runner = base::SingleThreadTaskRunner::GetCurrentDefault();
}

VideoPicture::~VideoPicture() {
  base::AutoLock hold(PicturesLock());
  Pictures().erase(id_);
}

void VideoPicture::Show(sk_sp<SkImage> image) {
  const SkImage* shown = image.get();
  {
    base::AutoLock hold(PicturesLock());
    Picture& picture = Pictures()[id_];
    picture.image = std::move(image);
    picture.is_new = true;
  }
  // On the other thread it is redrawn once the frame is there: sent_video.cc.
  if (!CompositorThreadRunner()) {
    RedrawVideo(shown);
  }
}

scoped_refptr<cc::Layer> VideoPicture::CreateLayer() const {
  return base::MakeRefCounted<VideoLayer>(id_);
}

sk_sp<SkImage> FindVideoPicture(const base::UnguessableToken& id) {
  sk_sp<SkImage> image;
  {
    base::AutoLock hold(PicturesLock());
    const auto found = Pictures().find(id);
    if (found == Pictures().end()) {
      return nullptr;
    }
    image = found->second.image;
  }
  return image && CompositorThreadRunner() ? FindSentTexture(image.get())
                                           : image;
}

void RedrawVideo(const SkImage* image) {
  for (VideoLayerImpl* layer : VideoLayerImpl::Drawn()) {
    bool shows;
    {
      base::AutoLock hold(PicturesLock());
      const auto found = Pictures().find(layer->picture());
      shows = found != Pictures().end() && found->second.image.get() == image;
    }
    if (shows) {
      layer->Redraw();
    }
  }
}

}  // namespace manganese
