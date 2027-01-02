// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// TLS client connections for the page, from BoringSSL. Nothing here touches a
// socket: JavaScript carries the encrypted bytes, and the relay that forwards
// them cannot read them. Certificates are checked against Chromium's roots,
// without its extra rules (revocation, transparency, limits on single roots).

#include <emscripten/emscripten.h>

#include <string.h>

#include <string>

#include <openssl/bio.h>
#include <openssl/err.h>
#include <openssl/pem.h>
#include <openssl/ssl.h>
#include <openssl/x509.h>

namespace {

SSL_CTX* Context() {
  static SSL_CTX* context = [] {
    SSL_CTX* made = SSL_CTX_new(TLS_client_method());
    SSL_CTX_set_min_proto_version(made, TLS1_2_VERSION);
    SSL_CTX_set_verify(made, SSL_VERIFY_PEER, nullptr);
    SSL_CTX_set_grease_enabled(made, 1);
    return made;
  }();
  return context;
}

// What a call on a connection came to, where it is not a byte count.
enum Result { kNeedsInput = 0, kClosed = -1, kFailed = -2 };

struct Connection {
  ~Connection() { SSL_free(ssl); }

  int ToResult(int value) {
    if (value > 0) {
      return value;
    }
    switch (SSL_get_error(ssl, value)) {
      case SSL_ERROR_WANT_READ:
      case SSL_ERROR_WANT_WRITE:
        return kNeedsInput;
      case SSL_ERROR_ZERO_RETURN:
        return kClosed;
    }
    const long verified = SSL_get_verify_result(ssl);
    if (verified != X509_V_OK) {
      error = std::string("certificate not trusted: ") +
              X509_verify_cert_error_string(verified);
    } else {
      const char* reason = ERR_reason_error_string(ERR_peek_last_error());
      error = std::string("TLS: ") + (reason ? reason : "unknown error");
    }
    return kFailed;
  }

  SSL* ssl = nullptr;
  BIO* input = nullptr;   // Encrypted bytes from the server.
  BIO* output = nullptr;  // Encrypted bytes for it.
  std::string error;
};

}  // namespace

extern "C" {

// Adds every certificate in `pem` to those trusted; returns how many.
EMSCRIPTEN_KEEPALIVE int tls_add_roots(const char* pem, int length) {
  BIO* bio = BIO_new_mem_buf(pem, length);
  X509_STORE* store = SSL_CTX_get_cert_store(Context());
  int count = 0;
  while (X509* root = PEM_read_bio_X509(bio, nullptr, nullptr, nullptr)) {
    count += X509_STORE_add_cert(store, root);
    X509_free(root);
  }
  ERR_clear_error();  // The one that ended the loop.
  BIO_free(bio);
  return count;
}

// `http2`: offers that besides HTTP/1.1.
EMSCRIPTEN_KEEPALIVE Connection* tls_open(const char* host,
                                          int is_address,
                                          int http2) {
  auto* connection = new Connection;
  SSL* ssl = connection->ssl = SSL_new(Context());
  connection->input = BIO_new(BIO_s_mem());
  connection->output = BIO_new(BIO_s_mem());
  BIO_set_mem_eof_return(connection->input, -1);
  BIO_set_mem_eof_return(connection->output, -1);
  SSL_set_bio(ssl, connection->input, connection->output);
  X509_VERIFY_PARAM* check = SSL_get0_param(ssl);
  X509_VERIFY_PARAM_set_hostflags(check,
                                  X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS);
  const int named =
      is_address ? X509_VERIFY_PARAM_set1_ip_asc(check, host)
                 : X509_VERIFY_PARAM_set1_host(check, host, strlen(host)) &&
                       SSL_set_tlsext_host_name(ssl, host);
  if (!named) {
    delete connection;
    return nullptr;
  }
  static constexpr uint8_t kProtocols[] = {2,   'h', '2', 8,   'h', 't',
                                           't', 'p', '/', '1', '.', '1'};
  const size_t skip = http2 ? 0 : 3;
  SSL_set_alpn_protos(ssl, kProtocols + skip, sizeof(kProtocols) - skip);
  SSL_set_connect_state(ssl);
  return connection;
}

EMSCRIPTEN_KEEPALIVE void tls_close(Connection* connection) {
  delete connection;
}

// Takes bytes that came from the server.
EMSCRIPTEN_KEEPALIVE void tls_receive(Connection* connection,
                                      const uint8_t* data,
                                      int length) {
  BIO_write(connection->input, data, length);
}

// Gives bytes to send to the server; returns how many.
EMSCRIPTEN_KEEPALIVE int tls_send(Connection* connection,
                                  uint8_t* data,
                                  int capacity) {
  const int count = BIO_read(connection->output, data, capacity);
  return count > 0 ? count : 0;
}

// Positive once the handshake is done.
EMSCRIPTEN_KEEPALIVE int tls_handshake(Connection* connection) {
  ERR_clear_error();
  return connection->ToResult(SSL_do_handshake(connection->ssl));
}

// Whether HTTP/2 is what the server chose.
EMSCRIPTEN_KEEPALIVE int tls_is_http2(Connection* connection) {
  const uint8_t* name;
  unsigned length;
  SSL_get0_alpn_selected(connection->ssl, &name, &length);
  return length == 2 && name[0] == 'h' && name[1] == '2';
}

EMSCRIPTEN_KEEPALIVE int tls_read(Connection* connection,
                                  uint8_t* data,
                                  int capacity) {
  ERR_clear_error();
  return connection->ToResult(SSL_read(connection->ssl, data, capacity));
}

EMSCRIPTEN_KEEPALIVE int tls_write(Connection* connection,
                                   const uint8_t* data,
                                   int length) {
  ERR_clear_error();
  return connection->ToResult(SSL_write(connection->ssl, data, length));
}

EMSCRIPTEN_KEEPALIVE const char* tls_error(Connection* connection) {
  return connection->error.c_str();
}

}  // extern "C"
