// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/autofill.h"

#include <algorithm>
#include <utility>
#include <vector>

#include "base/no_destructor.h"
#include "third_party/blink/public/web/web_form_control_element.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/element_traversal.h"
#include "third_party/blink/renderer/core/dom/tree_scope.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/html/forms/html_form_element.h"
#include "third_party/blink/renderer/core/html/forms/html_input_element.h"
#include "third_party/blink/renderer/core/html/forms/html_text_area_element.h"
#include "third_party/blink/renderer/core/html_names.h"
#include "third_party/blink/renderer/core/input_type_names.h"
#include "third_party/blink/renderer/core/layout/layout_object.h"
#include "third_party/blink/renderer/core/style/computed_style.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/wtf/text/string_utf8_adaptor.h"

namespace manganese {

namespace {

using blink::HTMLInputElement;
using blink::String;
using Fields = blink::GCedHeapVector<blink::Member<HTMLInputElement>>;

// The tokens that the host browser has something for. The shell has a field for
// each.
constexpr const char* kTokens[] = {
    "username",       "current-password", "new-password",   "one-time-code",
    "email",          "tel",              "name",           "given-name",
    "family-name",    "organization",     "street-address", "address-line1",
    "address-line2",  "address-level2",   "address-level1", "postal-code",
    "country-name",
};

// The field name of `element`'s autocomplete attribute, which comes last but
// for "webauthn".
String Token(const blink::Element& element) {
  String value = element.FastGetAttribute(blink::html_names::kAutocompleteAttr)
                     .GetString()
                     .ToAsciiLower()
                     .SimplifyWhiteSpace();
  blink::Vector<String> tokens = value.Split(' ');
  while (!tokens.empty() && tokens.back() == "webauthn") {
    tokens.pop_back();
  }
  if (tokens.empty()) {
    return String("");
  }
  return tokens.back() == "tel-national" ? String("tel") : tokens.back();
}

const char* Known(const String& token) {
  for (const char* known : kTokens) {
    if (token == known) {
      return known;
    }
  }
  return nullptr;
}

bool IsPassword(const HTMLInputElement& input) {
  return input.FormControlType() ==
         blink::mojom::blink::FormControlType::kInputPassword;
}

// A field that could be the user name of a password.
bool CanBeUsername(const HTMLInputElement& input) {
  using Type = blink::mojom::blink::FormControlType;
  const Type type = input.FormControlType();
  return type == Type::kInputText || type == Type::kInputEmail ||
         type == Type::kInputTelephone;
}

bool CanBeFilled(const blink::TextControlElement& field) {
  const blink::LayoutObject* layout = field.GetLayoutObject();
  return layout &&
         layout->StyleRef().Visibility() == blink::EVisibility::kVisible &&
         !field.IsDisabledOrReadOnly();
}

// The text fields that go with `field`: those of its form, or else those that
// are in none. Never of another document or shadow tree.
Fields* FieldsWith(const blink::TextControlElement& field) {
  auto* fields = blink::MakeGarbageCollected<Fields>();
  const blink::HTMLFormElement* form = field.Form();
  for (HTMLInputElement& input :
       blink::Traversal<HTMLInputElement>::DescendantsOf(
           field.GetTreeScope().RootNode())) {
    if (input.IsTextField() && input.Form() == form && CanBeFilled(input)) {
      fields->push_back(&input);
    }
  }
  return fields;
}

const char* Kind(blink::TextControlElement& field, const Fields& fields) {
  const String token = Token(field);
  auto* input = blink::DynamicTo<HTMLInputElement>(field);
  if (!input) {  // A <textarea>.
    return field.ShouldAutocomplete() && token == "street-address"
               ? "street-address"
               : "";
  }
  const auto at = std::ranges::find(
      fields, input, [](const auto& member) { return member.Get(); });
  if (IsPassword(*input)) {
    // As in browsers, autocomplete="off" does not turn passwords off.
    if (token == "current-password" || token == "new-password" ||
        token == "one-time-code") {
      return Known(token);
    }
    if (token.starts_with("cc-")) {
      return "password";  // A card's security code and the like.
    }
    // One is to sign in, two choose a new one, and of three the first is the
    // old one.
    int count = 0;
    int before = 0;
    for (auto it = fields.begin(); it != fields.end(); ++it) {
      if (IsPassword(**it)) {
        ++count;
        before += it < at;
      }
    }
    return count == 2 || (count > 2 && before > 0) ? "new-password"
                                                   : "current-password";
  }
  if (!input->ShouldAutocomplete()) {
    return "";
  }
  const bool before_password = CanBeUsername(*input) && at != fields.end() &&
                               at + 1 != fields.end() && IsPassword(**(at + 1));
  if (const char* known = Known(token)) {
    return before_password && token == "email" ? "username" : known;
  }
  // Sites write all sorts of things here. A card's number is no user name.
  if (before_password && !token.starts_with("cc-")) {
    return "username";
  }
  if (!token.empty() && token != "on") {
    return "";
  }
  if (input->type() == blink::input_type_names::kEmail) {
    return "email";
  }
  return input->type() == blink::input_type_names::kTel ? "tel" : "";
}

blink::TextControlElement* FocusedField(blink::LocalFrame* frame) {
  blink::Element* element =
      frame ? frame->GetDocument()->FocusedElement() : nullptr;
  auto* field = blink::DynamicTo<blink::TextControlElement>(element);
  if (auto* input = blink::DynamicTo<HTMLInputElement>(element);
      input && !input->IsTextField()) {
    return nullptr;
  }
  return field && CanBeFilled(*field) ? field : nullptr;
}

std::vector<std::pair<std::string, std::string>>& Pending() {
  static base::NoDestructor<std::vector<std::pair<std::string, std::string>>>
      pending;
  return *pending;
}

}  // namespace

const char* AutofillKind(blink::LocalFrame* frame) {
  blink::TextControlElement* field = FocusedField(frame);
  if (!field) {
    return "";
  }
  // Asked for at every frame: the form is looked through only after a change.
  static base::NoDestructor<
      blink::WeakPersistent<blink::TextControlElement>>
      last;
  static uint64_t version;
  static const char* kind;
  const uint64_t now = field->GetDocument().DomTreeVersion();
  if (last->Get() != field || version != now) {
    kind = Kind(*field, *FieldsWith(*field));
    *last = field;
    version = now;
  }
  return kind;
}

void AddAutofillValue(const std::string& token, const std::string& value) {
  Pending().emplace_back(token, value);
}

void CommitAutofill(blink::LocalFrame* frame) {
  auto values = std::exchange(Pending(), {});
  blink::TextControlElement* anchor = FocusedField(frame);
  if (!anchor) {
    return;
  }
  const Fields& fields = *FieldsWith(*anchor);
  const std::string anchor_kind = Kind(*anchor, fields);
  if (anchor_kind.empty() || anchor_kind == "password") {
    return;
  }

  // Found first, filled after: the page's handlers may change the form.
  std::vector<std::pair<blink::Persistent<blink::TextControlElement>, String>>
      fills;
  const auto first_of = [&](const std::string& token) -> HTMLInputElement* {
    for (HTMLInputElement* input : fields) {
      if (Kind(*input, fields) == token) {
        return input;
      }
    }
    return nullptr;
  };
  for (const auto& [token, utf8] : values) {
    const String value = String::FromUtf8(utf8);
    if (value.empty()) {
      continue;
    }
    const auto fill = [&](blink::TextControlElement* field) {
      if (field) {
        fills.emplace_back(field, value);
      }
    };
    HTMLInputElement* target = nullptr;
    if (token == "username") {
      if (anchor_kind == token) {
        fill(anchor);
        continue;
      }
      target = first_of(token);
      // Else the field before the first password, whatever it says of itself.
      for (auto it = fields.begin(); !target && it != fields.end(); ++it) {
        if (IsPassword(**it)) {
          if (it != fields.begin() && CanBeUsername(**(it - 1))) {
            target = *(it - 1);
          }
          break;
        }
      }
      fill(target);
    } else if (token == "current-password") {
      target = anchor_kind == token ? nullptr : first_of(token);
      // Some sites call the password of a sign-in a new one, to stop autofill.
      // Filling it was the user's choice.
      if (anchor_kind != token && !target &&
          std::ranges::count_if(fields, [](const auto& member) {
            return IsPassword(*member);
          }) == 1) {
        target = *std::ranges::find_if(fields, [](const auto& member) {
          return IsPassword(*member);
        });
      }
      fill(anchor_kind == token ? anchor : target);
    } else if (token == "new-password") {
      // The new password and its confirmation.
      for (HTMLInputElement* input : fields) {
        if (Kind(*input, fields) == token) {
          fill(input);
        }
      }
    } else if (token == "one-time-code") {
      if (anchor_kind != token) {
        continue;
      }
      // A box for each digit.
      auto it = std::ranges::find(
          fields, anchor, [](const auto& member) {
            return static_cast<blink::TextControlElement*>(member.Get());
          });
      if (anchor->maxLength() == 1 && value.length() > 1) {
        for (unsigned i = 0; i < value.length() && it != fields.end() &&
                             (*it)->maxLength() == 1;
             ++i, ++it) {
          fills.emplace_back(it->Get(), value.substr(i, 1));
        }
      } else {
        fill(anchor);
      }
    } else if (anchor_kind == token) {
      // A contact's details go only where the user is: a page could ask for the
      // rest in fields that cannot be seen.
      fill(anchor);
    }
  }

  const blink::Persistent<blink::Document> document = &anchor->GetDocument();
  for (const auto& [field, value] : fills) {
    if (!field->isConnected() || &field->GetDocument() != document.Get() ||
        field->IsDisabledOrReadOnly()) {
      continue;
    }
    // As Chromium's own autofill does: focus and key events around the value,
    // input and change, and :autofill.
    blink::WebFormControlElement(field.Get())
        .SetAutofillValue(blink::WebString(value));
  }
}

}  // namespace manganese
