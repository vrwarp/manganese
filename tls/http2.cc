// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The client's side of HTTP/2 (RFC 9113), by nghttp2: bytes in and out, and what
// they mean for each request. shell/http2.js is its other half.

#include <emscripten.h>
#include <nghttp2/nghttp2.h>
#include <string.h>

#include <map>
#include <memory>
#include <string>
#include <vector>

// Each has the session first. Pointers are good for the call only.
EM_JS(void, http2_js_head, (void* session, int id, const char* lines), {
  Module["http2"]["head"](session, id, UTF8ToString(lines));
});
EM_JS(void, http2_js_data, (void* session, int id, const uint8_t* data, int length), {
  Module["http2"]["data"](session, id, HEAPU8.slice(data, data + length));
});
EM_JS(void, http2_js_close, (void* session, int id, int error), {
  Module["http2"]["close"](session, id, error);
});
// The server takes no more requests. Those after `last` it has not looked at.
EM_JS(void, http2_js_leaving, (void* session, int last), {
  Module["http2"]["leaving"](session, last);
});

namespace {

// What may be on its way for each request, and for all of them. Through a relay an
// answer to the server takes long, and it must not have to wait for that.
constexpr int kStreamWindow = 6 * 1024 * 1024;
constexpr int kSessionWindow = 32 * 1024 * 1024;

struct Stream {
  std::string head;
  std::vector<uint8_t> body;
  size_t sent = 0;
};

struct Session {
  ~Session() { nghttp2_session_del(session); }
  nghttp2_session* session = nullptr;
  std::map<int, Stream> streams;
};

int OnHeader(nghttp2_session*,
             const nghttp2_frame* frame,
             const uint8_t* name,
             size_t name_length,
             const uint8_t* value,
             size_t value_length,
             uint8_t,
             void* user) {
  auto& streams = static_cast<Session*>(user)->streams;
  auto it = streams.find(frame->hd.stream_id);
  if (it == streams.end() || frame->hd.type != NGHTTP2_HEADERS ||
      frame->headers.cat == NGHTTP2_HCAT_PUSH_RESPONSE) {
    return 0;
  }
  std::string& head = it->second.head;
  head.append(reinterpret_cast<const char*>(name), name_length);
  head += '\n';
  // Bytes, each as a character of its own, as HTTP/1.1's are taken.
  for (size_t i = 0; i < value_length; ++i) {
    const uint8_t c = value[i];
    if (c < 0x80) {
      head += static_cast<char>(c);
    } else {
      head += static_cast<char>(0xC0 | c >> 6);
      head += static_cast<char>(0x80 | (c & 0x3F));
    }
  }
  head += '\n';
  return 0;
}

int OnFrame(nghttp2_session* session, const nghttp2_frame* frame, void* user) {
  auto* self = static_cast<Session*>(user);
  if (frame->hd.type == NGHTTP2_GOAWAY) {
    http2_js_leaving(self, frame->goaway.last_stream_id);
  } else if (frame->hd.type == NGHTTP2_HEADERS) {
    auto it = self->streams.find(frame->hd.stream_id);
    // One for "103 Early Hints" and the like may come first, and trailers last.
    if (it != self->streams.end() && !it->second.head.empty()) {
      const std::string head = std::move(it->second.head);
      it->second.head.clear();
      http2_js_head(self, frame->hd.stream_id, head.c_str());
    }
  }
  return 0;
}

int OnData(nghttp2_session* session,
           uint8_t,
           int32_t id,
           const uint8_t* data,
           size_t length,
           void* user) {
  // For all of them: a page that is slow to read one must not hold up the others.
  nghttp2_session_consume_connection(session, length);
  http2_js_data(user, id, data, static_cast<int>(length));
  return 0;
}

int OnClose(nghttp2_session*, int32_t id, uint32_t error, void* user) {
  auto* self = static_cast<Session*>(user);
  self->streams.erase(id);
  http2_js_close(self, id, static_cast<int>(error));
  return 0;
}

nghttp2_ssize ReadBody(nghttp2_session*,
                       int32_t id,
                       uint8_t* buffer,
                       size_t room,
                       uint32_t* flags,
                       nghttp2_data_source* source,
                       void*) {
  auto* stream = static_cast<Stream*>(source->ptr);
  const size_t count = std::min(room, stream->body.size() - stream->sent);
  memcpy(buffer, stream->body.data() + stream->sent, count);
  stream->sent += count;
  if (stream->sent == stream->body.size()) {
    *flags |= NGHTTP2_DATA_FLAG_EOF;
  }
  return static_cast<nghttp2_ssize>(count);
}

}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE Session* http2_open() {
  auto self = std::make_unique<Session>();
  nghttp2_session_callbacks* callbacks;
  nghttp2_session_callbacks_new(&callbacks);
  nghttp2_session_callbacks_set_on_header_callback(callbacks, OnHeader);
  nghttp2_session_callbacks_set_on_frame_recv_callback(callbacks, OnFrame);
  nghttp2_session_callbacks_set_on_data_chunk_recv_callback(callbacks, OnData);
  nghttp2_session_callbacks_set_on_stream_close_callback(callbacks, OnClose);
  nghttp2_option* option;
  nghttp2_option_new(&option);
  nghttp2_option_set_no_auto_window_update(option, 1);
  nghttp2_session_client_new2(&self->session, callbacks, self.get(), option);
  nghttp2_option_del(option);
  nghttp2_session_callbacks_del(callbacks);
  const nghttp2_settings_entry settings[] = {
      {NGHTTP2_SETTINGS_ENABLE_PUSH, 0},
      {NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE, kStreamWindow},
      {NGHTTP2_SETTINGS_HEADER_TABLE_SIZE, 65536},
  };
  nghttp2_submit_settings(self->session, NGHTTP2_FLAG_NONE, settings, 3);
  nghttp2_session_set_local_window_size(self->session, NGHTTP2_FLAG_NONE, 0,
                                        kSessionWindow);
  return self.release();
}

EMSCRIPTEN_KEEPALIVE void http2_close(Session* self) {
  delete self;
}

// `lines` has a name and a value in turn, each ended by a zero byte, the pseudo
// headers first. Returns the request's number, or less than zero.
EMSCRIPTEN_KEEPALIVE int http2_request(Session* self,
                                       const char* lines,
                                       int length,
                                       const uint8_t* body,
                                       int body_length) {
  std::vector<nghttp2_nv> headers;
  for (const char* at = lines; at < lines + length;) {
    nghttp2_nv header = {};
    header.name = reinterpret_cast<uint8_t*>(const_cast<char*>(at));
    header.namelen = strlen(at);
    at += header.namelen + 1;
    header.value = reinterpret_cast<uint8_t*>(const_cast<char*>(at));
    header.valuelen = strlen(at);
    at += header.valuelen + 1;
    headers.push_back(header);
  }
  const int id = nghttp2_session_get_next_stream_id(self->session);
  Stream& stream = self->streams[id];
  nghttp2_data_provider2 provider = {};
  if (body_length) {
    stream.body.assign(body, body + body_length);
    provider.source.ptr = &stream;
    provider.read_callback = ReadBody;
  }
  const int got = nghttp2_submit_request2(
      self->session, nullptr, headers.data(), headers.size(),
      body_length ? &provider : nullptr, nullptr);
  if (got != id) {
    self->streams.erase(id);
  }
  return got;
}

// The page has taken this much of the answer, so that as much again may come.
EMSCRIPTEN_KEEPALIVE void http2_consumed(Session* self, int id, int length) {
  nghttp2_session_consume_stream(self->session, id, static_cast<size_t>(length));
}

EMSCRIPTEN_KEEPALIVE void http2_cancel(Session* self, int id) {
  nghttp2_submit_rst_stream(self->session, NGHTTP2_FLAG_NONE, id, NGHTTP2_CANCEL);
}

// Takes what came from the server. Less than zero if it makes no sense.
EMSCRIPTEN_KEEPALIVE int http2_receive(Session* self,
                                       const uint8_t* data,
                                       int length) {
  return static_cast<int>(nghttp2_session_mem_recv2(
      self->session, data, static_cast<size_t>(length)));
}

// Gives what is to go to it, one frame or so at a time. `*data` is good until the
// next call.
EMSCRIPTEN_KEEPALIVE int http2_send(Session* self, const uint8_t** data) {
  return static_cast<int>(nghttp2_session_mem_send2(self->session, data));
}

}  // extern "C"
