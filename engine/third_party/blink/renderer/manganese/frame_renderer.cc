// Copyright 2027 The Manganese Authors
// Copyright 2012 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/frame_renderer.h"

#include <algorithm>
#include <optional>
#include <utility>

#include "cc/base/math_util.h"
#include "cc/paint/paint_filter.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/render_surface_filters.h"
#include "components/viz/common/quads/solid_color_draw_quad.h"
#include "components/viz/common/quads/texture_draw_quad.h"
#include "components/viz/common/quads/tile_draw_quad.h"
#include "components/viz/common/quads/video_hole_draw_quad.h"
#include "components/viz/common/resources/transferable_resource.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/video_layer.h"
#include "third_party/skia/include/core/SkColorFilter.h"
#include "third_party/skia/include/core/SkImageFilter.h"
#include "third_party/skia/include/core/SkMaskFilter.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/core/SkRRect.h"
#include "third_party/skia/include/core/SkShader.h"
#include "third_party/skia/include/core/SkSurface.h"
#include "third_party/skia/include/effects/SkImageFilters.h"
#include "third_party/skia/include/effects/SkShaderMaskFilter.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/gfx/geometry/rrect_f.h"
#include "ui/gfx/geometry/skia_conversions.h"

namespace manganese {

namespace {

// The filter that Skia runs, or null. PaintFilter gives it only to its friends.
sk_sp<SkImageFilter> BuildFilter(const cc::FilterOperations& operations,
                                 std::optional<gfx::Rect> bounds,
                                 const SkMatrix& local) {
  cc::PaintFlags flags;
  flags.setImageFilter(
      bounds ? cc::RenderSurfaceFilters::BuildImageFilter(operations, *bounds)
             : cc::RenderSurfaceFilters::BuildImageFilter(operations));
  const sk_sp<SkImageFilter> filter = flags.ToSkPaint().refImageFilter();
  return filter ? filter->makeWithLocalMatrix(local) : nullptr;
}

// Filters count in the element's own pixels, before the page's scale.
SkMatrix FilterMatrix(const viz::CompositorRenderPassDrawQuad& quad) {
  SkMatrix matrix =
      SkMatrix::Translate(quad.filters_origin.x(), quad.filters_origin.y());
  matrix.postScale(quad.filters_scale.x(), quad.filters_scale.y());
  return matrix;
}

// The part of `source`, which fills the quad, that its visible part shows.
SkRect VisibleSource(const viz::DrawQuad& quad, const gfx::RectF& source) {
  return gfx::RectFToSkRect(cc::MathUtil::ScaleRectProportional(
      source, gfx::RectF(quad.rect), gfx::RectF(quad.visible_rect)));
}

}  // namespace

FrameRenderer::FrameRenderer(ImageLookup images) : images_(std::move(images)) {}

FrameRenderer::~FrameRenderer() = default;

FrameRenderer::Result FrameRenderer::Draw(const viz::CompositorFrame& frame) {
  for (const viz::TransferableResource& resource : frame.resource_list) {
    mailboxes_[resource.id] = resource.mailbox();
  }
  for (const auto& pass : frame.render_pass_list) {
    passes_[pass->id] = pass.get();
  }
  std::erase_if(surfaces_, [this](const auto& entry) {
    return !passes_.contains(entry.first);
  });

  // The last one goes to the screen. The host's texture is asked for only then.
  const viz::CompositorRenderPass* root = frame.render_pass_list.back().get();
  for (const auto& pass : frame.render_pass_list) {
    if (pass.get() == root || pass->output_rect.IsEmpty()) {
      continue;
    }
    sk_sp<SkSurface>& surface = surfaces_[pass->id];
    const gfx::Size size = pass->output_rect.size();
    if (!surface || surface->width() != size.width() ||
        surface->height() != size.height()) {
      surface = MakeGpuSurface(size.width(), size.height());
    }
    if (surface) {
      surface->getCanvas()->clear(SK_ColorTRANSPARENT);
      DrawPass(*pass, surface->getCanvas());
      FinishGpuSurface(surface.get());
    }
  }
  // Not the page's newest size, which may have changed after this was laid out.
  const gfx::Size size = root->output_rect.size();
  SkCanvas* canvas = BeginGpuFrame(size.width(), size.height());
  Result result = Result::kNoCanvas;
  if (canvas) {
    canvas->clear(SK_ColorWHITE);
    DrawPass(*root, canvas);
    result = EndGpuFrame() ? Result::kDrawn : Result::kFailed;
  }
  mailboxes_.clear();
  passes_.clear();
  return result;
}

void FrameRenderer::DrawPass(const viz::CompositorRenderPass& pass,
                             SkCanvas* canvas) {
  SkAutoCanvasRestore restore(canvas, /*doSave=*/true);
  canvas->translate(-pass.output_rect.x(), -pass.output_rect.y());
  std::vector<const viz::DrawQuad*> quads;
  for (auto it = pass.quad_list.BackToFrontBegin();
       it != pass.quad_list.BackToFrontEnd(); ++it) {
    quads.push_back(*it);
  }
  for (size_t i = 0; i < quads.size(); ++i) {
    if (BackdropPass(*quads[i]) && !backdrops_.contains(quads[i])) {
      TakeBackdrops(quads, i, pass.output_rect.OffsetFromOrigin(), canvas);
    }
    DrawQuad(*quads[i], canvas);
  }
  backdrops_.clear();
}

const viz::CompositorRenderPass* FrameRenderer::BackdropPass(
    const viz::DrawQuad& quad) const {
  if (quad.material != viz::DrawQuad::Material::kCompositorRenderPass ||
      quad.visible_rect.IsEmpty() || quad.shared_quad_state->opacity <= 0) {
    return nullptr;
  }
  const auto pass = passes_.find(
      viz::CompositorRenderPassDrawQuad::MaterialCast(&quad)->render_pass_id);
  return pass != passes_.end() && !pass->second->backdrop_filters.IsEmpty()
             ? pass->second
             : nullptr;
}

// To read what has been drawn, the GPU has to store the whole screen, and load it
// again to go on: as much as to draw it. So that is done once for many.
void FrameRenderer::TakeBackdrops(
    const std::vector<const viz::DrawQuad*>& quads,
    size_t index,
    const gfx::Vector2d& offset,
    SkCanvas* canvas) {
  SkSurface* surface = canvas->getSurface();
  if (!surface) {
    return;
  }
  const gfx::Rect all(surface->width(), surface->height());
  std::vector<gfx::Rect> drawn;  // By those from `index` on.
  for (size_t i = index; i < quads.size(); ++i) {
    const viz::DrawQuad& quad = *quads[i];
    const viz::SharedQuadState& state = *quad.shared_quad_state;
    gfx::Rect rect = cc::MathUtil::MapEnclosingClippedRect(
        state.quad_to_target_transform, quad.visible_rect);
    if (state.clip_rect) {
      rect.Intersect(*state.clip_rect);
    }
    rect.Offset(-offset);
    rect.Intersect(all);
    const viz::CompositorRenderPass* pass = BackdropPass(quad);
    // Turned ones are rare, and drawn without this.
    if (pass && !rect.IsEmpty() &&
        state.quad_to_target_transform.IsPositiveScaleOrTranslation() &&
        std::ranges::none_of(drawn, [&](const gfx::Rect& other) {
          return other.Intersects(rect);
        })) {
      const SkIRect part = gfx::RectToSkIRect(rect);
      if (sk_sp<SkImage> image = surface->makeImageSnapshot(part)) {
        backdrops_[&quad] = {std::move(image), rect};
      }
    }
    if (quad.material == viz::DrawQuad::Material::kCompositorRenderPass) {
      const auto own = passes_.find(
          viz::CompositorRenderPassDrawQuad::MaterialCast(&quad)
              ->render_pass_id);
      if (own != passes_.end() && own->second->filters.HasFilterThatMovesPixels()) {
        rect = all;  // A shadow, for instance.
      }
    }
    drawn.push_back(rect);
  }
}

void FrameRenderer::DrawQuad(const viz::DrawQuad& quad, SkCanvas* canvas) {
  const viz::SharedQuadState& state = *quad.shared_quad_state;
  if (quad.visible_rect.IsEmpty() || state.opacity <= 0) {
    return;
  }
  SkAutoCanvasRestore restore(canvas, /*doSave=*/true);
  if (state.clip_rect) {
    canvas->clipRect(gfx::RectToSkRect(*state.clip_rect));
  }
  if (state.mask_filter_info.HasRoundedCorners()) {
    canvas->clipRRect(
        SkRRect(state.mask_filter_info.rounded_corner_bounds()),
        /*doAntiAlias=*/true);
  }
  gfx::Transform transform = state.quad_to_target_transform;
  transform.Flatten();
  canvas->concat(gfx::TransformToSkM44(transform));

  SkPaint paint;
  // Only outer edges: between two tiles, smoothing would leave a seam.
  paint.setAntiAlias(!transform.IsIdentityOrIntegerTranslation() &&
                     quad.IsTopEdge() && quad.IsLeftEdge() &&
                     quad.IsBottomEdge() && quad.IsRightEdge());
  if (quad.ShouldDrawWithBlending() ||
      state.blend_mode != SkBlendMode::kSrcOver) {
    paint.setAlphaf(state.opacity);
    paint.setBlendMode(state.blend_mode);
  } else if (!paint.isAntiAlias()) {
    // Smoothed edges would have to be mixed with what is there, for which the GPU
    // stores and loads the whole screen. Opaque, it looks the same by kSrcOver.
    paint.setBlendMode(SkBlendMode::kSrc);
  }

  switch (quad.material) {
    case viz::DrawQuad::Material::kSolidColor: {
      SkColor4f color = viz::SolidColorDrawQuad::MaterialCast(&quad)->color;
      color.fA *= state.opacity;
      paint.setColor4f(color);
      canvas->drawRect(gfx::RectToSkRect(quad.visible_rect), paint);
      break;
    }
    case viz::DrawQuad::Material::kTiledContent: {
      const auto& tile = *viz::TileDrawQuad::MaterialCast(&quad);
      DrawImageQuad(quad, ImageOf(tile.resource_id),
                    VisibleSource(quad, tile.tex_coord_rect),
                    tile.nearest_neighbor, paint, canvas);
      break;
    }
    case viz::DrawQuad::Material::kTextureContent: {
      const auto& texture = *viz::TextureDrawQuad::MaterialCast(&quad);
      sk_sp<SkImage> image = ImageOf(texture.resource_id);
      if (!image) {
        break;
      }
      if (texture.background_color != SkColors::kTransparent) {
        SkPaint background = paint;
        SkColor4f color = texture.background_color;
        color.fA *= state.opacity;
        background.setColor4f(color);
        canvas->drawRect(gfx::RectToSkRect(quad.visible_rect), background);
        paint.setBlendMode(SkBlendMode::kSrcOver);
      }
      const gfx::RectF source = texture.GetUnnormalizedTexCoords(
          gfx::Size(image->width(), image->height()));
      DrawImageQuad(quad, std::move(image), VisibleSource(quad, source),
                    texture.nearest_neighbor, paint, canvas);
      break;
    }
    case viz::DrawQuad::Material::kVideoHole: {
      sk_sp<SkImage> image = FindVideoPicture(
          viz::VideoHoleDrawQuad::MaterialCast(&quad)->overlay_plane_id);
      if (!image) {
        break;
      }
      const gfx::RectF whole(image->width(), image->height());
      DrawImageQuad(quad, std::move(image), VisibleSource(quad, whole),
                    /*nearest=*/false, paint, canvas);
      break;
    }
    case viz::DrawQuad::Material::kCompositorRenderPass:
      DrawPassQuad(*viz::CompositorRenderPassDrawQuad::MaterialCast(&quad),
                   paint, canvas);
      break;
    default:
      // Borders are a debugging aid, and the rest is other processes'.
      break;
  }
}

void FrameRenderer::DrawImageQuad(const viz::DrawQuad& quad,
                                  sk_sp<SkImage> image,
                                  const SkRect& source,
                                  bool nearest,
                                  const SkPaint& paint,
                                  SkCanvas* canvas) {
  // Without an image the tile was not drawn in time: what is below shows.
  if (!image) {
    return;
  }
  canvas->drawImageRect(
      image, source, gfx::RectToSkRect(quad.visible_rect),
      SkSamplingOptions(nearest ? SkFilterMode::kNearest
                                : SkFilterMode::kLinear),
      &paint, SkCanvas::kStrict_SrcRectConstraint);
}

void FrameRenderer::DrawPassQuad(
    const viz::CompositorRenderPassDrawQuad& quad,
    const SkPaint& base_paint,
    SkCanvas* canvas) {
  const auto pass = passes_.find(quad.render_pass_id);
  if (pass == passes_.end()) {
    return;
  }
  if (!pass->second->backdrop_filters.IsEmpty()) {
    DrawBackdrop(quad, *pass->second, canvas);
  }
  const auto surface = surfaces_.find(quad.render_pass_id);
  if (surface == surfaces_.end() || !surface->second) {
    return;
  }
  sk_sp<SkImage> image = ImageOfGpuSurface(surface->second);
  if (!image) {
    return;
  }

  SkPaint paint = base_paint;
  // It may be transparent in places, whatever the quad says.
  if (paint.getBlendMode_or(SkBlendMode::kSrcOver) == SkBlendMode::kSrc) {
    paint.setBlendMode(SkBlendMode::kSrcOver);
  }
  if (sk_sp<SkImage> mask = ImageOf(quad.mask_resource_id())) {
    const SkRect mask_source = gfx::RectFToSkRect(
        gfx::ScaleRect(quad.mask_uv_rect, quad.mask_texture_size.width(),
                       quad.mask_texture_size.height()));
    const SkMatrix matrix = SkMatrix::RectToRectOrIdentity(
        mask_source, gfx::RectToSkRect(quad.rect));
    paint.setMaskFilter(SkShaderMaskFilter::Make(
        mask->makeShader(SkSamplingOptions(SkFilterMode::kLinear), matrix)));
  }

  if (!pass->second->filters.IsEmpty()) {
    sk_sp<SkImageFilter> filter = BuildFilter(
        pass->second->filters, std::nullopt, FilterMatrix(quad));
    if (filter) {
      paint.setImageFilter(std::move(filter));
      canvas->drawImage(image, quad.rect.x(), quad.rect.y(),
                        SkSamplingOptions(SkFilterMode::kLinear), &paint);
      return;
    }
  }
  DrawImageQuad(
      quad, image,
      VisibleSource(quad, gfx::RectF(image->width(), image->height())),
      /*nearest=*/false, paint, canvas);
}

// Draws what is already there again, filtered, within the element's bounds.
void FrameRenderer::DrawBackdrop(
    const viz::CompositorRenderPassDrawQuad& quad,
    const viz::CompositorRenderPass& pass,
    SkCanvas* canvas) {
  const SkMatrix local = FilterMatrix(quad);
  SkAutoCanvasRestore restore(canvas, /*doSave=*/true);
  gfx::Rect bounds = quad.visible_rect;
  if (pass.backdrop_filter_bounds) {
    const SkPath path = pass.backdrop_filter_bounds->makeTransform(local);
    canvas->clipPath(path, /*doAntiAlias=*/true);
    bounds = gfx::SkIRectToRect(path.getBounds().roundOut());
  }
  const sk_sp<SkImageFilter> filter =
      BuildFilter(pass.backdrop_filters, bounds, local);
  if (!filter) {
    return;
  }
  SkPaint paint;
  paint.setAlphaf(quad.shared_quad_state->opacity);
  if (const auto taken = backdrops_.find(&quad); taken != backdrops_.end()) {
    paint.setImageFilter(filter);
    // From the canvas's pixels to those of the quad.
    SkMatrix back;
    if (canvas->getTotalMatrix().invert(&back)) {
      canvas->drawImageRect(
          taken->second.image,
          back.mapRect(gfx::RectToSkRect(taken->second.rect)),
          SkSamplingOptions(SkFilterMode::kLinear), &paint);
      return;
    }
    paint.setImageFilter(nullptr);
  }
  const SkRect layer = gfx::RectToSkRect(bounds);
  canvas->saveLayer(SkCanvas::SaveLayerRec(&layer, &paint, filter.get(), 0));
  canvas->restore();
}

sk_sp<SkImage> FrameRenderer::ImageOf(viz::ResourceId id) const {
  const auto mailbox = mailboxes_.find(id);
  return mailbox == mailboxes_.end() ? nullptr : images_.Run(mailbox->second);
}

}  // namespace manganese
