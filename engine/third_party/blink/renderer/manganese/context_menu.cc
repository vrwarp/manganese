// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/context_menu.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <optional>
#include <string>
#include <utility>

#include "base/json/json_writer.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "base/values.h"
#include "third_party/blink/public/common/context_menu_data/context_menu_data.h"
#include "third_party/blink/public/common/context_menu_data/edit_flags.h"
#include "third_party/blink/public/common/input/web_coalesced_input_event.h"
#include "third_party/blink/public/common/input/web_gesture_event.h"
#include "third_party/blink/public/mojom/context_menu/context_menu.mojom-shared.h"
#include "third_party/blink/public/web/web_navigation_control.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/element.h"
#include "third_party/blink/renderer/core/editing/commands/editor_command.h"
#include "third_party/blink/renderer/core/editing/editor.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/page/context_menu_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/manganese/popups.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_request.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "ui/base/mojom/menu_source_type.mojom-blink.h"

// Describes a menu to show, as JSON. The host answers with manganese_menu().
EM_JS_DEPS(manganese_menu, "$UTF8ToString");
EM_JS(void, manganese_js_context_menu, (const char* json), {
  const host = Module["host"];
  if (host && host["contextMenu"]) {
    host["contextMenu"](UTF8ToString(json));
  }
});

namespace manganese {

namespace {

// Longer addresses are left out: the menu's actions that need one are too.
constexpr size_t kMaxAddress = 2 * 1024 * 1024;

// The menu now open.
struct Menu {
  int id = 0;
  blink::WeakPersistent<blink::LocalFrame> frame;
  gfx::Point position;  // In the viewport, in Blink's pixels.
  GURL image;
  GURL link;
};

Menu& Current() {
  static base::NoDestructor<Menu> menu;
  return *menu;
}

// Hit testing needs layout; without a compositor nothing else ensures it.
blink::WebViewImpl* LaidOutView() {
  blink::WebViewImpl* view = ActiveView();
  if (view) {
    view->MainFrameImpl()->FrameWidgetImpl()->UpdateLifecycle(
        blink::WebLifecycleUpdate::kLayout,
        blink::DocumentUpdateReason::kInput);
  }
  return view;
}

void Gesture(blink::WebInputEvent::Type type, float x, float y) {
  blink::WebViewImpl* view = LaidOutView();
  if (!view) {
    return;
  }
  blink::WebGestureEvent event(type, blink::WebInputEvent::kNoModifiers,
                               base::TimeTicks::Now(),
                               blink::WebGestureDevice::kTouchscreen);
  event.SetPositionInWidget(gfx::PointF(x, y));
  event.SetPositionInScreen(gfx::PointF(x, y));
  blink::WebFrameWidget* widget = view->MainFrameImpl()->FrameWidgetImpl();
  widget->HandleInputEvent(
      blink::WebCoalescedInputEvent(event, ui::LatencyInfo()));
}

// Saves the image that the menu was opened on, by the download path that
// <a download> takes. A canvas has no address, only its contents.
void SaveImage(blink::LocalFrame& frame) {
  blink::KURL url(Current().image);
  if (url.IsEmpty()) {
    auto* element = blink::DynamicTo<blink::Element>(
        frame.GetPage()->GetContextMenuController().ContextMenuNodeForFrame(
            &frame));
    if (!element) {
      return;
    }
    url = blink::KURL(element->ImageSourceURL());
  }
  if (!url.IsValid()) {
    return;
  }
  blink::ResourceRequest request(url);
  request.SetRequestorOrigin(frame.DomWindow()->GetSecurityOrigin());
  request.SetReferrerString(frame.GetDocument()->Url().GetString());
  if (url.ProtocolIsData()) {
    request.SetSuggestedFilename(blink::String("image.png"));
  }
  frame.DownloadURL(request, network::mojom::blink::RedirectMode::kFollow);
}

// What DevTools is to show for the menu: the element it was opened on, by the id
// that the inspector knows it by. Taken now, as DevTools changes the layout when
// it opens, and the page may too.
int InspectableNode(blink::LocalFrame& frame) {
  blink::Node* node =
      frame.GetPage()->GetContextMenuController().ContextMenuNodeForFrame(
          &frame);
  while (node && (!node->IsElementNode() || node->IsInUserAgentShadowRoot())) {
    node = node->ParentOrShadowHostNode();
  }
  return node ? static_cast<int>(node->GetDomNodeId()) : 0;
}

}  // namespace

void ShowHostContextMenu(blink::WebNavigationControl* web_frame,
                         const blink::ContextMenuData& data) {
  using MediaType = blink::mojom::ContextMenuDataMediaType;
  Menu& menu = Current();
  ++menu.id;
  menu.frame =
      blink::To<blink::WebLocalFrameImpl>(web_frame)->GetFrame();
  menu.position = data.mouse_position;
  menu.image = data.media_type == MediaType::kImage ? data.src_url : GURL();
  menu.link = data.link_url;

  base::DictValue dict;
  dict.Set("id", menu.id);
  dict.Set("x", data.mouse_position.x());
  dict.Set("y", data.mouse_position.y());
  dict.Set("node", InspectableNode(*menu.frame));
  dict.Set("touch",
           data.source_type == ui::mojom::MenuSourceType::kLongPress ||
               data.source_type == ui::mojom::MenuSourceType::kTouch);
  dict.Set("keyboard",
           data.source_type == ui::mojom::MenuSourceType::kKeyboard);
  if (data.link_url.is_valid() && data.link_url.spec().size() < kMaxAddress) {
    dict.Set("link", data.link_url.spec());
  }
  const bool image = data.media_type == MediaType::kImage;
  const bool canvas = data.media_type == MediaType::kCanvas;
  if ((image || canvas) && data.has_image_contents) {
    dict.Set("image", true);
    if (image && data.src_url.spec().size() < kMaxAddress) {
      dict.Set("src", data.src_url.spec());
    }
  }
  dict.Set("selection", !data.selected_text.empty());
  dict.Set("editable", data.is_editable);
  const int flags = data.edit_flags;
  using Flags = blink::ContextMenuDataEditFlags;
  dict.Set("undo", !!(flags & Flags::kCanUndo));
  dict.Set("redo", !!(flags & Flags::kCanRedo));
  dict.Set("cut", !!(flags & Flags::kCanCut));
  dict.Set("copy", !!(flags & Flags::kCanCopy));
  dict.Set("paste", !!(flags & Flags::kCanPaste));
  dict.Set("selectAll", !!(flags & Flags::kCanSelectAll));
  if (std::optional<std::string> json = base::WriteJson(dict)) {
    manganese_js_context_menu(json->c_str());
  }
}

}  // namespace manganese

extern "C" {

// Finger held at a point: 1, and again with 0 when it lifts. As Chromium does
// on a touch screen, this selects the word there and asks for a menu.
EMSCRIPTEN_KEEPALIVE void manganese_long_press(float x, float y, int down) {
  using Type = blink::WebInputEvent::Type;
  if (!down) {
    manganese::Gesture(Type::kGestureTapCancel, x, y);
    return;
  }
  manganese::Gesture(Type::kGestureTapDown, x, y);
  manganese::Gesture(Type::kGestureLongPress, x, y);
}

// What was chosen from menu `id`: an editing command, copyImage, saveImage,
// openLink or openImage (in a new tab), or an empty string when it closed with nothing for the engine to do.
EMSCRIPTEN_KEEPALIVE void manganese_menu(int id, const char* action) {
  manganese::Menu& menu = manganese::Current();
  if (id != menu.id) {
    return;
  }
  blink::LocalFrame* frame = menu.frame.Get();
  if (!frame || !frame->GetPage()) {
    return;
  }
  const std::string_view chosen(action);
  if (!chosen.empty()) {
    blink::LocalFrame::NotifyUserActivation(
        frame, blink::mojom::UserActivationNotificationType::kInteraction);
    if (chosen == "copyImage") {
      frame->CopyImageAtViewportPoint(menu.position);
    } else if (chosen == "openLink" || chosen == "openImage") {
      manganese::OpenLinkInNewTab(
          *frame, chosen == "openLink" ? menu.link : menu.image);
    } else if (chosen == "saveImage") {
      manganese::SaveImage(*frame);
    } else {
      frame->GetEditor()
          .CreateCommand(blink::String::FromUtf8(chosen))
          .Execute();
    }
  }
  // The event may have taken the page away.
  if (blink::Page* page = frame->GetPage()) {
    page->GetContextMenuController().ClearContextMenu();
  }
  menu.frame = nullptr;
}

}  // extern "C"
