// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_RENDERER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_RENDERER_H_

#include <map>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/functional/callback.h"
#include "components/viz/common/quads/compositor_frame.h"
#include "components/viz/common/quads/compositor_render_pass.h"
#include "components/viz/common/quads/compositor_render_pass_draw_quad.h"
#include "components/viz/common/quads/draw_quad.h"
#include "components/viz/common/resources/resource_id.h"
#include "gpu/command_buffer/common/mailbox.h"
#include "third_party/skia/include/core/SkCanvas.h"
#include "third_party/skia/include/core/SkImage.h"
#include "third_party/skia/include/core/SkPaint.h"
#include "third_party/skia/include/core/SkRefCnt.h"
#include "third_party/skia/include/core/SkSurface.h"
#include "ui/gfx/geometry/size.h"

namespace manganese {

// Draws the compositor's frames: a stand-in for viz's display compositor, which
// needs a GPU process. Modelled on viz::SoftwareRenderer, but with Graphite.
//
// Layers that share a 3D space are drawn in order and do not intersect.
class FrameRenderer {
 public:
  using ImageLookup = base::RepeatingCallback<sk_sp<SkImage>(
      const gpu::Mailbox& mailbox)>;

  explicit FrameRenderer(ImageLookup images);
  FrameRenderer(const FrameRenderer&) = delete;
  FrameRenderer& operator=(const FrameRenderer&) = delete;
  ~FrameRenderer();

  enum class Result {
    kDrawn,
    kNoCanvas,
    kFailed,  // And what the tiles were to get is lost too.
  };
  // Draws `frame` on the host's canvas.
  Result Draw(const viz::CompositorFrame& frame);

 private:
  void DrawPass(const viz::CompositorRenderPass& pass, SkCanvas* canvas);
  void DrawQuad(const viz::DrawQuad& quad, SkCanvas* canvas);
  void DrawImageQuad(const viz::DrawQuad& quad,
                     sk_sp<SkImage> image,
                     const SkRect& source,
                     bool nearest,
                     const SkPaint& paint,
                     SkCanvas* canvas);
  void DrawPassQuad(const viz::CompositorRenderPassDrawQuad& quad,
                    const SkPaint& paint,
                    SkCanvas* canvas);
  void DrawBackdrop(const viz::CompositorRenderPassDrawQuad& quad,
                    const viz::CompositorRenderPass& pass,
                    SkCanvas* canvas);
  // The pass that `quad` draws, if what is below it is to be filtered.
  const viz::CompositorRenderPass* BackdropPass(
      const viz::DrawQuad& quad) const;
  // Takes what backdrops filter, for the one at `index` of `quads` and for all
  // later ones that nothing between them is drawn into.
  void TakeBackdrops(const std::vector<const viz::DrawQuad*>& quads,
                     size_t index,
                     const gfx::Vector2d& offset,
                     SkCanvas* canvas);
  sk_sp<SkImage> ImageOf(viz::ResourceId id) const;

  const ImageLookup images_;
  // Of the frame being drawn.
  base::flat_map<viz::ResourceId, gpu::Mailbox> mailboxes_;
  base::flat_map<viz::CompositorRenderPassId,
                 const viz::CompositorRenderPass*>
      passes_;
  // Of the pass being drawn: a part of what is there already, by the quad that
  // filters it, and where it is from.
  struct Backdrop {
    sk_sp<SkImage> image;
    gfx::Rect rect;  // On the canvas.
  };
  std::map<const viz::DrawQuad*, Backdrop> backdrops_;
  // What passes other than the last are drawn into, kept between frames.
  std::map<viz::CompositorRenderPassId, sk_sp<SkSurface>> surfaces_;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_RENDERER_H_
