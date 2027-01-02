// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/cache_storage.h"

#include <algorithm>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/barrier_closure.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/ref_counted.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "base/uuid.h"
#include "base/values.h"
#include "mojo/public/cpp/base/big_buffer.h"
#include "mojo/public/cpp/bindings/generic_pending_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_associated_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/mojom/cache_storage/cache_storage.mojom-blink.h"
#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/file_system.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/storage/blink_storage_key.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;
using blink::String;

using Code = mojom::CacheStorageError;
using RequestPtr = mojom::FetchAPIRequestPtr;
using ResponsePtr = mojom::FetchAPIResponsePtr;

// Whose caches, as the host keeps them: next to the files that a site's
// scripts can see, and where these never lead.
struct Place {
  std::string origin;
  std::string partition;
  auto operator<=>(const Place&) const = default;
};

template <typename Map>
base::DictValue FromHeaders(const Map& headers) {
  base::DictValue dict;
  for (const auto& header : headers) {
    // Not Set() by path: a name may hold a dot.
    dict.Set(header.key.Utf8(), header.value.Utf8());
  }
  return dict;
}
template <typename Map>
void ToHeaders(const base::DictValue* dict, Map& headers) {
  if (!dict) {
    return;
  }
  for (const auto [name, value] : *dict) {
    if (value.is_string()) {
      headers.Set(String::FromUtf8(name), String::FromUtf8(value.GetString()));
    }
  }
}

// A request that was kept, and its response, without the body.
struct Entry {
  RequestPtr request;
  ResponsePtr response;
  std::string body;  // The host's name for it, or empty.
  std::string body_type;
};

RequestPtr Copy(const RequestPtr& from) {
  auto to = mojom::FetchAPIRequest::New();
  to->url = from->url;
  to->method = from->method;
  to->headers = from->headers;
  to->mode = from->mode;
  to->credentials_mode = from->credentials_mode;
  to->cache_mode = from->cache_mode;
  to->redirect_mode = from->redirect_mode;
  to->integrity = from->integrity;
  to->destination = from->destination;
  if (from->referrer) {
    to->referrer = from->referrer.Clone();
  }
  return to;
}
ResponsePtr Copy(const ResponsePtr& from) {
  auto to = mojom::FetchAPIResponse::New();
  to->url_list = from->url_list;
  to->status_code = from->status_code;
  to->status_text = from->status_text;
  to->response_type = from->response_type;
  to->padding = from->padding;
  to->response_source =
      network::mojom::blink::FetchResponseSource::kCacheStorage;
  to->headers = from->headers;
  to->mime_type = from->mime_type;
  to->request_method = from->request_method;
  to->response_time = from->response_time;
  to->cors_exposed_header_names = from->cors_exposed_header_names;
  to->request_include_credentials = from->request_include_credentials;
  return to;
}

base::DictValue ToValue(const Entry& entry) {
  base::DictValue request;
  request.Set("url", entry.request->url.GetString().Utf8());
  request.Set("method", entry.request->method.Utf8());
  request.Set("headers", FromHeaders(entry.request->headers));
  request.Set("mode", static_cast<int>(entry.request->mode));
  request.Set("credentials",
              static_cast<int>(entry.request->credentials_mode));
  base::DictValue response;
  base::ListValue urls, exposed;
  for (const blink::KURL& url : entry.response->url_list) {
    urls.Append(url.GetString().Utf8());
  }
  for (const String& name : entry.response->cors_exposed_header_names) {
    exposed.Append(name.Utf8());
  }
  response.Set("urls", std::move(urls));
  response.Set("exposed", std::move(exposed));
  response.Set("status", entry.response->status_code);
  response.Set("text", entry.response->status_text.Utf8());
  response.Set("type", static_cast<int>(entry.response->response_type));
  response.Set("padding", static_cast<double>(entry.response->padding));
  response.Set("headers", FromHeaders(entry.response->headers));
  response.Set("mime", entry.response->mime_type.Utf8());
  response.Set("method", entry.response->request_method.Utf8());
  response.Set("time",
               entry.response->response_time.InMillisecondsFSinceUnixEpoch());
  response.Set("credentials", entry.response->request_include_credentials);
  base::DictValue value;
  value.Set("request", std::move(request));
  value.Set("response", std::move(response));
  value.Set("body", entry.body);
  value.Set("type", entry.body_type);
  return value;
}

String Text(const base::DictValue& dict, const char* name) {
  const std::string* text = dict.FindString(name);
  return text ? String::FromUtf8(*text) : blink::g_empty_string;
}

std::optional<Entry> FromValue(const base::Value& value) {
  const base::DictValue* dict = value.GetIfDict();
  const base::DictValue* kept_request = dict ? dict->FindDict("request") : nullptr;
  const base::DictValue* kept = dict ? dict->FindDict("response") : nullptr;
  if (!kept_request || !kept) {
    return std::nullopt;
  }
  Entry entry{mojom::FetchAPIRequest::New(), mojom::FetchAPIResponse::New()};
  entry.request->url = blink::KURL(Text(*kept_request, "url"));
  entry.request->method = Text(*kept_request, "method");
  ToHeaders(kept_request->FindDict("headers"), entry.request->headers);
  entry.request->mode = static_cast<network::mojom::blink::RequestMode>(
      kept_request->FindInt("mode").value_or(0));
  entry.request->credentials_mode =
      static_cast<network::mojom::blink::CredentialsMode>(
          kept_request->FindInt("credentials").value_or(0));
  if (const base::ListValue* urls = kept->FindList("urls")) {
    for (const base::Value& url : *urls) {
      entry.response->url_list.push_back(
          blink::KURL(String::FromUtf8(url.GetString())));
    }
  }
  if (const base::ListValue* names = kept->FindList("exposed")) {
    for (const base::Value& name : *names) {
      entry.response->cors_exposed_header_names.push_back(
          String::FromUtf8(name.GetString()));
    }
  }
  entry.response->status_code =
      static_cast<uint16_t>(kept->FindInt("status").value_or(0));
  entry.response->status_text = Text(*kept, "text");
  entry.response->response_type =
      static_cast<network::mojom::blink::FetchResponseType>(
          kept->FindInt("type").value_or(0));
  entry.response->padding =
      static_cast<int64_t>(kept->FindDouble("padding").value_or(0));
  ToHeaders(kept->FindDict("headers"), entry.response->headers);
  entry.response->mime_type = Text(*kept, "mime");
  entry.response->request_method = Text(*kept, "method");
  entry.response->response_time = base::Time::FromMillisecondsSinceUnixEpoch(
      kept->FindDouble("time").value_or(0));
  entry.response->request_include_credentials =
      kept->FindBool("credentials").value_or(true);
  entry.response->response_source =
      network::mojom::blink::FetchResponseSource::kCacheStorage;
  entry.body = Text(*dict, "body").Utf8();
  entry.body_type = Text(*dict, "type").Utf8();
  return entry;
}

// Whether `entry` is an answer to `request`. https://w3c.github.io/ServiceWorker/
// #request-matches-cached-item-algorithm
bool Matches(const Entry& entry,
             const RequestPtr& request,
             const mojom::CacheQueryOptionsPtr& options) {
  const bool any_method = options && options->ignore_method;
  if (!any_method && request->method != "GET") {
    return false;
  }
  blink::KURL wanted = request->url, kept = entry.request->url;
  wanted.RemoveFragmentIdentifier();
  kept.RemoveFragmentIdentifier();
  if (options && options->ignore_search) {
    wanted.SetQuery(String());
    kept.SetQuery(String());
  }
  if (wanted != kept) {
    return false;
  }
  if (options && options->ignore_vary) {
    return true;
  }
  for (const auto& header : entry.response->headers) {
    if (!base::EqualsCaseInsensitiveASCII(header.key.Utf8(), "vary")) {
      continue;
    }
    for (const std::string& name : base::SplitString(
             header.value.Utf8(), ",", base::TRIM_WHITESPACE,
             base::SPLIT_WANT_NONEMPTY)) {
      const String key = String::FromUtf8(name);
      const auto a = request->headers.find(key);
      const auto b = entry.request->headers.find(key);
      const bool has_a = a != request->headers.end();
      const bool has_b = b != entry.request->headers.end();
      if (name == "*" || has_a != has_b || (has_a && a->value != b->value)) {
        return false;
      }
    }
  }
  return true;
}

// One cache. Its entries are here; their bodies are with the host, as a copy of
// the entries is.
class Cache final : public base::RefCounted<Cache> {
 public:
  Cache(Place place, std::string name) : place_(std::move(place)),
                                         name_(std::move(name)) {}

  // Runs `task` once the entries are here.
  void Then(base::OnceClosure task) {
    if (loaded_) {
      std::move(task).Run();
      return;
    }
    waiting_.push_back(std::move(task));
    if (waiting_.size() > 1) {
      return;
    }
    HostFile(place_.origin, place_.partition, "read", name_, {},
             base::BindOnce(&Cache::Loaded, this));
  }

  std::vector<Entry>& entries() { return entries_; }

  void Save(base::OnceCallback<void(bool)> done) {
    if (deleted_) {
      std::move(done).Run(true);
      return;
    }
    base::ListValue list;
    for (const Entry& entry : entries_) {
      list.Append(ToValue(entry));
    }
    const std::string json = base::WriteJson(list).value_or("[]");
    HostFile(place_.origin, place_.partition, "write", name_,
             base::as_byte_span(json),
             base::BindOnce([](base::OnceCallback<void(bool)> done, bool ok,
                               std::vector<uint8_t>) {
               std::move(done).Run(ok);
             }, std::move(done)));
  }

  // Its name leads elsewhere from now on, but who has it can go on.
  void Delete() {
    deleted_ = true;
    Remove(name_);
  }

  void Remove(const std::string& file) {
    if (!file.empty()) {
      HostFile(place_.origin, place_.partition, "remove", file, {},
               base::DoNothing());
    }
  }

  const Place& place() const { return place_; }

 private:
  friend class base::RefCounted<Cache>;
  ~Cache() {
    if (deleted_) {
      for (const Entry& entry : entries_) {
        Remove(entry.body);
      }
    }
  }

  void Loaded(bool ok, std::vector<uint8_t> bytes) {
    if (ok) {
      const std::optional<base::Value> value = base::JSONReader::Read(
          base::as_string_view(base::span(bytes)), base::JSON_PARSE_RFC);
      if (value && value->is_list()) {
        for (const base::Value& one : value->GetList()) {
          if (std::optional<Entry> entry = FromValue(one)) {
            entries_.push_back(std::move(*entry));
          }
        }
      }
    }
    loaded_ = true;
    std::vector<base::OnceClosure> waiting = std::move(waiting_);
    for (base::OnceClosure& task : waiting) {
      std::move(task).Run();
    }
  }

  const Place place_;
  const std::string name_;
  bool loaded_ = false;
  bool deleted_ = false;
  std::vector<Entry> entries_;
  std::vector<base::OnceClosure> waiting_;
};

// Gives `entry`'s response with its body.
void Give(const scoped_refptr<Cache>& cache,
          const Entry& entry,
          base::OnceCallback<void(ResponsePtr)> callback) {
  ResponsePtr response = Copy(entry.response);
  if (entry.body.empty()) {
    std::move(callback).Run(std::move(response));
    return;
  }
  HostFile(cache->place().origin, cache->place().partition, "read", entry.body,
           {},
           base::BindOnce(
               [](ResponsePtr response, std::string type,
                  base::OnceCallback<void(ResponsePtr)> callback, bool ok,
                  std::vector<uint8_t> bytes) {
                 if (!ok) {
                   std::move(callback).Run(nullptr);
                   return;
                 }
                 response->blob = CreateBlob(type, std::move(bytes));
                 std::move(callback).Run(std::move(response));
               },
               std::move(response), entry.body_type, std::move(callback)));
}

// Gives those of the entries that `chosen` names, in this order.
void GiveAll(const scoped_refptr<Cache>& cache,
             const std::vector<size_t>& chosen,
             base::OnceCallback<void(std::vector<ResponsePtr>)> callback) {
  auto all = std::make_unique<std::vector<ResponsePtr>>(chosen.size());
  std::vector<ResponsePtr>* places = all.get();
  const base::RepeatingClosure arrived = base::BarrierClosure(
      static_cast<int>(chosen.size()),
      base::BindOnce(
          [](std::unique_ptr<std::vector<ResponsePtr>> all,
             base::OnceCallback<void(std::vector<ResponsePtr>)> callback) {
            std::move(callback).Run(std::move(*all));
          },
          std::move(all), std::move(callback)));
  for (size_t i = 0; i < chosen.size(); ++i) {
    Give(cache, cache->entries()[chosen[i]],
         base::BindOnce(
             [](std::vector<ResponsePtr>* places, size_t i,
                base::RepeatingClosure arrived, ResponsePtr response) {
               (*places)[i] = std::move(response);
               arrived.Run();
             },
             base::Unretained(places), i, arrived));
  }
}

std::vector<size_t> Find(Cache& cache,
                         const RequestPtr& request,
                         const mojom::CacheQueryOptionsPtr& options) {
  std::vector<size_t> found;
  for (size_t i = 0; i < cache.entries().size(); ++i) {
    if (!request || Matches(cache.entries()[i], request, options)) {
      found.push_back(i);
    }
  }
  return found;
}

// What a script has of a cache.
class CacheHandle final : public mojom::CacheStorageCache {
 public:
  explicit CacheHandle(scoped_refptr<Cache> cache) : cache_(std::move(cache)) {}

  void Match(RequestPtr request,
             mojom::CacheQueryOptionsPtr options,
             bool,
             bool,
             int64_t,
             MatchCallback callback) override {
    cache_->Then(base::BindOnce(
        [](scoped_refptr<Cache> cache, RequestPtr request,
           mojom::CacheQueryOptionsPtr options, MatchCallback callback) {
          const std::vector<size_t> found = Find(*cache, request, options);
          if (found.empty()) {
            std::move(callback).Run(base::unexpected(Code::kErrorNotFound));
            return;
          }
          Give(cache, cache->entries()[found[0]],
               base::BindOnce(
                   [](MatchCallback callback, ResponsePtr response) {
                     if (!response) {
                       std::move(callback).Run(
                           base::unexpected(Code::kErrorStorage));
                       return;
                     }
                     std::move(callback).Run(mojom::MatchResponse::NewResponse(
                         std::move(response)));
                   },
                   std::move(callback)));
        },
        cache_, std::move(request), std::move(options), std::move(callback)));
  }

  void MatchAll(RequestPtr request,
                mojom::CacheQueryOptionsPtr options,
                int64_t,
                MatchAllCallback callback) override {
    cache_->Then(base::BindOnce(
        [](scoped_refptr<Cache> cache, RequestPtr request,
           mojom::CacheQueryOptionsPtr options, MatchAllCallback callback) {
          GiveAll(cache, Find(*cache, request, options),
                  base::BindOnce(
                      [](MatchAllCallback callback,
                         std::vector<ResponsePtr> responses) {
                        blink::Vector<ResponsePtr> all;
                        for (ResponsePtr& one : responses) {
                          if (one) {
                            all.push_back(std::move(one));
                          }
                        }
                        std::move(callback).Run(std::move(all));
                      },
                      std::move(callback)));
        },
        cache_, std::move(request), std::move(options), std::move(callback)));
  }

  void GetAllMatchedEntries(RequestPtr request,
                            mojom::CacheQueryOptionsPtr options,
                            int64_t,
                            GetAllMatchedEntriesCallback callback) override {
    cache_->Then(base::BindOnce(
        [](scoped_refptr<Cache> cache, RequestPtr request,
           mojom::CacheQueryOptionsPtr options,
           GetAllMatchedEntriesCallback callback) {
          const std::vector<size_t> found = Find(*cache, request, options);
          std::vector<RequestPtr> requests;
          for (const size_t i : found) {
            requests.push_back(Copy(cache->entries()[i].request));
          }
          GiveAll(cache, found,
                  base::BindOnce(
                      [](std::vector<RequestPtr> requests,
                         GetAllMatchedEntriesCallback callback,
                         std::vector<ResponsePtr> responses) {
                        blink::Vector<mojom::CacheEntryPtr> all;
                        for (size_t i = 0; i < responses.size(); ++i) {
                          if (responses[i]) {
                            all.push_back(mojom::CacheEntry::New(
                                std::move(requests[i]),
                                std::move(responses[i])));
                          }
                        }
                        std::move(callback).Run(std::move(all));
                      },
                      std::move(requests), std::move(callback)));
        },
        cache_, std::move(request), std::move(options), std::move(callback)));
  }

  void Keys(RequestPtr request,
            mojom::CacheQueryOptionsPtr options,
            int64_t,
            KeysCallback callback) override {
    cache_->Then(base::BindOnce(
        [](scoped_refptr<Cache> cache, RequestPtr request,
           mojom::CacheQueryOptionsPtr options, KeysCallback callback) {
          blink::Vector<RequestPtr> keys;
          for (const size_t i : Find(*cache, request, options)) {
            keys.push_back(Copy(cache->entries()[i].request));
          }
          std::move(callback).Run(std::move(keys));
        },
        cache_, std::move(request), std::move(options), std::move(callback)));
  }

  // All bodies go to the host first. Then the entries change at one moment.
  void Batch(blink::Vector<mojom::BatchOperationPtr> operations,
             int64_t,
             BatchCallback callback) override {
    auto work = std::make_unique<Work>();
    work->cache = cache_;
    work->callback = std::move(callback);
    for (mojom::BatchOperationPtr& operation : operations) {
      work->operations.push_back(std::move(operation));
    }
    work->bodies.resize(work->operations.size());
    work->types.resize(work->operations.size());
    cache_->Then(base::BindOnce(&CacheHandle::KeepBody, std::move(work), 0));
  }

  void WriteSideData(const blink::KURL&,
                     base::Time,
                     mojo_base::BigBuffer,
                     int64_t,
                     WriteSideDataCallback callback) override {
    // Compiled scripts, which are not kept here.
    std::move(callback).Run(Code::kSuccess);
  }

 private:
  struct Work {
    scoped_refptr<Cache> cache;
    std::vector<mojom::BatchOperationPtr> operations;
    std::vector<std::string> bodies, types;
    BatchCallback callback;

    void Answer(Code code) {
      std::move(callback).Run(
          mojom::CacheStorageVerboseError::New(code, String()));
    }
    void GiveUp(Code code) {
      for (const std::string& body : bodies) {
        cache->Remove(body);
      }
      Answer(code);
    }
  };

  static void KeepBody(std::unique_ptr<Work> work, size_t at) {
    while (at < work->operations.size() &&
           !(work->operations[at]->response &&
             work->operations[at]->response->blob)) {
      ++at;
    }
    if (at == work->operations.size()) {
      Apply(std::move(work));
      return;
    }
    const std::string uuid =
        work->operations[at]->response->blob->Uuid().Utf8();
    ReadBlobByUuid(
        uuid,
        base::BindOnce(
            [](std::unique_ptr<Work> work, size_t at,
               std::optional<BlobContents> contents) {
              if (!contents) {
                work->GiveUp(Code::kErrorStorage);
                return;
              }
              work->types[at] = contents->type;
              const std::string name =
                  "body-" + base::Uuid::GenerateRandomV4().AsLowercaseString();
              work->bodies[at] = name;
              const Place place = work->cache->place();
              const SharedBytes bytes = contents->bytes;
              HostFile(place.origin, place.partition, "write", name,
                       bytes->data,
                       base::BindOnce(
                           [](std::unique_ptr<Work> work, size_t at, bool ok,
                              std::vector<uint8_t>) {
                             if (!ok) {
                               work->GiveUp(Code::kErrorQuotaExceeded);
                               return;
                             }
                             KeepBody(std::move(work), at + 1);
                           },
                           std::move(work), at));
            },
            std::move(work), at));
  }

  static void Apply(std::unique_ptr<Work> work) {
    std::vector<Entry>& entries = work->cache->entries();
    std::vector<std::string> dropped;
    bool found = false;
    for (size_t i = 0; i < work->operations.size(); ++i) {
      mojom::BatchOperationPtr& operation = work->operations[i];
      const mojom::CacheQueryOptionsPtr& options = operation->match_options;
      std::erase_if(entries, [&](const Entry& entry) {
        if (!Matches(entry, operation->request, options)) {
          return false;
        }
        found = true;
        dropped.push_back(entry.body);
        return true;
      });
      if (operation->operation_type == mojom::OperationType::kPut &&
          operation->response) {
        entries.push_back({Copy(operation->request), Copy(operation->response),
                           work->bodies[i], work->types[i]});
      }
    }
    const bool only_deletes = std::ranges::all_of(
        work->operations, [](const mojom::BatchOperationPtr& one) {
          return one->operation_type == mojom::OperationType::kDelete;
        });
    if (only_deletes && !found) {
      work->Answer(Code::kErrorNotFound);
      return;
    }
    Cache* cache = work->cache.get();
    cache->Save(base::BindOnce(
        [](std::unique_ptr<Work> work, std::vector<std::string> dropped,
           bool ok) {
          for (const std::string& body : dropped) {
            work->cache->Remove(body);
          }
          work->Answer(ok ? Code::kSuccess : Code::kErrorQuotaExceeded);
        },
        std::move(work), std::move(dropped)));
  }

  const scoped_refptr<Cache> cache_;
};

// A site's caches by name, in the order of their making.
class Store {
 public:
  explicit Store(Place place) : place_(std::move(place)) {}

  static Store& Of(const Place& place) {
    static base::NoDestructor<std::map<Place, std::unique_ptr<Store>>> all;
    std::unique_ptr<Store>& store = (*all)[place];
    if (!store) {
      store = std::make_unique<Store>(place);
    }
    return *store;
  }

  void Then(base::OnceClosure task) {
    if (loaded_) {
      std::move(task).Run();
      return;
    }
    waiting_.push_back(std::move(task));
    if (waiting_.size() == 1) {
      HostFile(place_.origin, place_.partition, "read", kList, {},
               base::BindOnce(&Store::Loaded, base::Unretained(this)));
    }
  }

  struct Named {
    String name;
    std::string file;
    scoped_refptr<Cache> cache;
  };
  std::vector<Named>& caches() { return caches_; }
  Named* Find(const String& name) {
    const auto it = std::ranges::find(caches_, name, &Named::name);
    return it == caches_.end() ? nullptr : &*it;
  }

  void Make(const String& name) {
    const std::string file =
        "cache-" + base::Uuid::GenerateRandomV4().AsLowercaseString();
    caches_.push_back({name, file, base::MakeRefCounted<Cache>(place_, file)});
  }
  void Save(base::OnceCallback<void(bool)> done) {
    base::ListValue list;
    for (const Named& one : caches_) {
      base::DictValue value;
      value.Set("name", one.name.Utf8());
      value.Set("file", one.file);
      list.Append(std::move(value));
    }
    const std::string json = base::WriteJson(list).value_or("[]");
    HostFile(place_.origin, place_.partition, "write", kList,
             base::as_byte_span(json),
             base::BindOnce([](base::OnceCallback<void(bool)> done, bool ok,
                               std::vector<uint8_t>) {
               std::move(done).Run(ok);
             }, std::move(done)));
  }

 private:
  static constexpr char kList[] = "list";

  void Loaded(bool ok, std::vector<uint8_t> bytes) {
    if (ok) {
      const std::optional<base::Value> value = base::JSONReader::Read(
          base::as_string_view(base::span(bytes)), base::JSON_PARSE_RFC);
      if (value && value->is_list()) {
        for (const base::Value& one : value->GetList()) {
          const base::DictValue* dict = one.GetIfDict();
          const std::string* file = dict ? dict->FindString("file") : nullptr;
          if (file) {
            caches_.push_back({Text(*dict, "name"), *file,
                               base::MakeRefCounted<Cache>(place_, *file)});
          }
        }
      }
    }
    loaded_ = true;
    std::vector<base::OnceClosure> waiting = std::move(waiting_);
    for (base::OnceClosure& task : waiting) {
      std::move(task).Run();
    }
  }

  const Place place_;
  bool loaded_ = false;
  std::vector<Named> caches_;
  std::vector<base::OnceClosure> waiting_;
};

class Caches final : public mojom::CacheStorage {
 public:
  explicit Caches(Store& store) : store_(store) {}

  void Has(const String& name, int64_t, HasCallback callback) override {
    store_->Then(base::BindOnce(
        [](Store* store, String name, HasCallback callback) {
          std::move(callback).Run(store->Find(name) ? Code::kSuccess
                                                    : Code::kErrorNotFound);
        },
        &*store_, name, std::move(callback)));
  }

  void Delete(const String& name, int64_t, DeleteCallback callback) override {
    store_->Then(base::BindOnce(
        [](Store* store, String name, DeleteCallback callback) {
          Store::Named* named = store->Find(name);
          if (!named) {
            std::move(callback).Run(Code::kErrorNotFound);
            return;
          }
          const scoped_refptr<Cache> cache = named->cache;
          std::erase_if(store->caches(), [&](const Store::Named& one) {
            return one.name == name;
          });
          store->Save(base::BindOnce(
              [](scoped_refptr<Cache> cache, DeleteCallback callback, bool) {
                // With its entries, whose bodies go too.
                Cache* raw = cache.get();
                raw->Then(base::BindOnce(&Cache::Delete, std::move(cache)));
                std::move(callback).Run(Code::kSuccess);
              },
              cache, std::move(callback)));
        },
        &*store_, name, std::move(callback)));
  }

  void Keys(int64_t, KeysCallback callback) override {
    store_->Then(base::BindOnce(
        [](Store* store, KeysCallback callback) {
          blink::Vector<String> names;
          for (const Store::Named& one : store->caches()) {
            names.push_back(one.name);
          }
          std::move(callback).Run(names);
        },
        &*store_, std::move(callback)));
  }

  void Match(RequestPtr request,
             mojom::MultiCacheQueryOptionsPtr options,
             bool,
             bool,
             int64_t,
             MatchCallback callback) override {
    store_->Then(base::BindOnce(
        [](Store* store, RequestPtr request,
           mojom::MultiCacheQueryOptionsPtr options, MatchCallback callback) {
          std::vector<scoped_refptr<Cache>> caches;
          for (const Store::Named& one : store->caches()) {
            if (options->cache_name.IsNull() || options->cache_name == one.name) {
              caches.push_back(one.cache);
            }
          }
          MatchIn(std::move(caches), 0, std::move(request),
                  std::move(options->query_options), std::move(callback));
        },
        &*store_, std::move(request), std::move(options),
        std::move(callback)));
  }

  void Open(const String& name, int64_t, OpenCallback callback) override {
    store_->Then(base::BindOnce(
        [](Store* store, String name, OpenCallback callback) {
          auto give = [](scoped_refptr<Cache> cache, OpenCallback callback,
                         bool ok) {
            if (!ok) {
              std::move(callback).Run(
                  base::unexpected(Code::kErrorQuotaExceeded));
              return;
            }
            mojo::PendingAssociatedRemote<mojom::CacheStorageCache> remote;
            mojo::MakeSelfOwnedAssociatedReceiver(
                std::make_unique<CacheHandle>(std::move(cache)),
                remote.InitWithNewEndpointAndPassReceiver());
            std::move(callback).Run(std::move(remote));
          };
          if (Store::Named* named = store->Find(name)) {
            give(named->cache, std::move(callback), true);
            return;
          }
          store->Make(name);
          store->Save(base::BindOnce(give, store->Find(name)->cache,
                                     std::move(callback)));
        },
        &*store_, name, std::move(callback)));
  }

 private:
  // In one cache after the other, until one has it.
  static void MatchIn(std::vector<scoped_refptr<Cache>> caches,
                      size_t at,
                      RequestPtr request,
                      mojom::CacheQueryOptionsPtr options,
                      MatchCallback callback) {
    if (at == caches.size()) {
      std::move(callback).Run(base::unexpected(Code::kErrorNotFound));
      return;
    }
    Cache* cache = caches[at].get();
    cache->Then(base::BindOnce(
        [](std::vector<scoped_refptr<Cache>> caches, size_t at,
           RequestPtr request, mojom::CacheQueryOptionsPtr options,
           MatchCallback callback) {
          const scoped_refptr<Cache> cache = caches[at];
          const std::vector<size_t> found =
              manganese::Find(*cache, request, options);
          if (found.empty()) {
            MatchIn(std::move(caches), at + 1, std::move(request),
                    std::move(options), std::move(callback));
            return;
          }
          Give(cache, cache->entries()[found[0]],
               base::BindOnce(
                   [](MatchCallback callback, ResponsePtr response) {
                     if (!response) {
                       std::move(callback).Run(
                           base::unexpected(Code::kErrorStorage));
                       return;
                     }
                     std::move(callback).Run(mojom::MatchResponse::NewResponse(
                         std::move(response)));
                   },
                   std::move(callback)));
        },
        std::move(caches), at, std::move(request), std::move(options),
        std::move(callback)));
  }

  const raw_ref<Store> store_;  // For ever.
};

}  // namespace

InterfaceBinder CacheStorageBinderFor(blink::ExecutionContext* context) {
  const blink::SecurityOrigin* origin = context->GetSecurityOrigin();
  // The engine's own knowledge of the document: nothing that a page says can
  // change whose caches it sees.
  Place place{origin->IsOpaque() ? std::string() : origin->ToString().Utf8(),
              "caches"};
  if (auto* window = blink::DynamicTo<blink::LocalDOMWindow>(context)) {
    const blink::BlinkStorageKey& key = window->GetStorageKey();
    if (key.IsThirdPartyContext()) {
      place.partition += " " + key.ToDebugString().Utf8();
    }
  }
  return base::BindRepeating(
      [](const Place& place, mojo::GenericPendingReceiver& receiver) {
        auto caches = receiver.As<mojom::CacheStorage>();
        if (!caches) {
          return false;
        }
        if (!place.origin.empty()) {
          mojo::MakeSelfOwnedReceiver(
              std::make_unique<Caches>(Store::Of(place)), std::move(caches));
        }
        return true;
      },
      std::move(place));
}

}  // namespace manganese
