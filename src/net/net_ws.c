/*
 * net_ws.c — WebSocket signalling: the server side (net_ws.h: a native host's endpoint and the relay of
 * `sgpu-player --signal`) and the client side (net_wsc.h: native peers reaching a signalling server). RFC 6455, text
 * frames, no extensions; JSON through cJSON; non-blocking sockets polled from the game thread. TLS (server side)
 * through Mbed TLS when SGPU_HAVE_MBEDTLS is defined: a connection that starts with a ClientHello is https / wss.
 */
#include "net_ws.h"
#include "net_wsc.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#if !defined(SGPU_WEB)

#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  include <windows.h>
typedef SOCKET ws_socket;
#  define WS_BAD INVALID_SOCKET
#  define ws_closesocket closesocket
#  define ws_wouldblock() (WSAGetLastError() == WSAEWOULDBLOCK)
#  define ws_inprogress() (WSAGetLastError() == WSAEWOULDBLOCK || WSAGetLastError() == WSAEINPROGRESS)
#else
#  include <sys/types.h>
#  include <sys/socket.h>
#  include <netinet/in.h>
#  include <netinet/tcp.h>
#  include <arpa/inet.h>
#  include <netdb.h>
#  include <fcntl.h>
#  include <unistd.h>
#  include <errno.h>
typedef int ws_socket;
#  define WS_BAD (-1)
#  define ws_closesocket close
#  define ws_wouldblock() (errno == EWOULDBLOCK || errno == EAGAIN)
#  define ws_inprogress() (errno == EINPROGRESS || errno == EWOULDBLOCK || errno == EAGAIN)
#endif
#ifndef MSG_NOSIGNAL
#  define MSG_NOSIGNAL 0
#endif

#if defined(SGPU_HAVE_MBEDTLS)
#  include <mbedtls/ssl.h>
#  include <mbedtls/x509_crt.h>
#  include <mbedtls/pk.h>
#  include <mbedtls/ecp.h>
#  include <mbedtls/entropy.h>
#  include <mbedtls/ctr_drbg.h>
#  include <mbedtls/sha256.h>
#  include <mbedtls/error.h>
#  include <psa/crypto.h>
#endif

#include "cJSON.h"
#include "net_udp.h"     /* sg_net_sock_startup */

#define WS_CONNS   64
#define WS_ROOMS   64
#define WS_ROUTES  128
#define WS_MAX_IN  (256 * 1024)

/* ------------------------------------------------------------------ SHA-1 + base64 (the handshake only) */

typedef struct { uint32_t h[5]; uint64_t len; uint8_t buf[64]; uint32_t n; } sha1_ctx;
#define ROL(v, s) (((v) << (s)) | ((v) >> (32 - (s))))
static void sha1_block(sha1_ctx* c, const uint8_t* p)
{
    uint32_t w[80];
    for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[4 * i] << 24 | (uint32_t)p[4 * i + 1] << 16 | (uint32_t)p[4 * i + 2] << 8 | p[4 * i + 3];
    for (int i = 16; i < 80; i++) w[i] = ROL(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    uint32_t a = c->h[0], b = c->h[1], cc = c->h[2], d = c->h[3], e = c->h[4];
    for (int i = 0; i < 80; i++) {
        uint32_t f, k;
        if (i < 20) { f = (b & cc) | (~b & d); k = 0x5A827999; }
        else if (i < 40) { f = b ^ cc ^ d; k = 0x6ED9EBA1; }
        else if (i < 60) { f = (b & cc) | (b & d) | (cc & d); k = 0x8F1BBCDC; }
        else { f = b ^ cc ^ d; k = 0xCA62C1D6; }
        uint32_t t = ROL(a, 5) + f + e + k + w[i];
        e = d; d = cc; cc = ROL(b, 30); b = a; a = t;
    }
    c->h[0] += a; c->h[1] += b; c->h[2] += cc; c->h[3] += d; c->h[4] += e;
}
static void sha1(const uint8_t* data, size_t n, uint8_t out[20])
{
    sha1_ctx c = { { 0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0 }, 0, { 0 }, 0 };
    c.len = (uint64_t)n * 8;
    for (size_t i = 0; i < n; i++) { c.buf[c.n++] = data[i]; if (c.n == 64) { sha1_block(&c, c.buf); c.n = 0; } }
    c.buf[c.n++] = 0x80;
    if (c.n > 56) { while (c.n < 64) c.buf[c.n++] = 0; sha1_block(&c, c.buf); c.n = 0; }
    while (c.n < 56) c.buf[c.n++] = 0;
    for (int i = 7; i >= 0; i--) c.buf[c.n++] = (uint8_t)(c.len >> (8 * i));
    sha1_block(&c, c.buf);
    for (int i = 0; i < 5; i++) { out[4 * i] = (uint8_t)(c.h[i] >> 24); out[4 * i + 1] = (uint8_t)(c.h[i] >> 16); out[4 * i + 2] = (uint8_t)(c.h[i] >> 8); out[4 * i + 3] = (uint8_t)c.h[i]; }
}
static void base64(const uint8_t* d, size_t n, char* out)
{
    static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t o = 0;
    for (size_t i = 0; i < n; i += 3) {
        uint32_t v = (uint32_t)d[i] << 16 | (i + 1 < n ? (uint32_t)d[i + 1] << 8 : 0) | (i + 2 < n ? d[i + 2] : 0);
        out[o++] = T[v >> 18 & 63]; out[o++] = T[v >> 12 & 63];
        out[o++] = i + 1 < n ? T[v >> 6 & 63] : '=';
        out[o++] = i + 2 < n ? T[v & 63] : '=';
    }
    out[o] = 0;
}
static void ws_accept_key(const char* key, char out[32])
{
    char cat[256];
    snprintf(cat, sizeof cat, "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", key);
    uint8_t dig[20];
    sha1((const uint8_t*)cat, strlen(cat), dig);
    base64(dig, 20, out);
}

static int nonblock(ws_socket s)
{
#if defined(_WIN32)
    u_long on = 1;
    return ioctlsocket(s, FIONBIO, &on) == 0;
#else
    int fl = fcntl(s, F_GETFL, 0);
#  ifdef SO_NOSIGPIPE
    int one = 1;
    setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#  endif
    return fl >= 0 && fcntl(s, F_SETFL, fl | O_NONBLOCK) == 0;
#endif
}

/* ------------------------------------------------------------------ byte buffers + frames */

typedef struct bytes { uint8_t* p; uint32_t len, cap; } bytes;
static int bytes_put(bytes* b, const void* d, uint32_t n)
{
    if (b->len + n + 1 > b->cap) {
        uint32_t nc = b->cap ? b->cap : 4096;
        while (nc < b->len + n + 1) nc *= 2;
        uint8_t* np = (uint8_t*)realloc(b->p, nc);
        if (!np) return 0;
        b->p = np; b->cap = nc;
    }
    memcpy(b->p + b->len, d, n);
    b->len += n;
    return 1;
}
static void bytes_drop(bytes* b, uint32_t n) { memmove(b->p, b->p + n, b->len - n); b->len -= n; }

/* a text frame; client frames are masked (RFC 6455 5.3) */
static void frame_text(bytes* out, const char* text, int mask)
{
    size_t n = strlen(text);
    uint8_t h[14];
    uint32_t hl = 0;
    h[hl++] = 0x81;
    uint8_t m = mask ? 0x80 : 0;
    if (n < 126) h[hl++] = (uint8_t)(m | n);
    else if (n < 65536) { h[hl++] = m | 126; h[hl++] = (uint8_t)(n >> 8); h[hl++] = (uint8_t)n; }
    else { h[hl++] = m | 127; for (int i = 7; i >= 0; i--) h[hl++] = (uint8_t)((uint64_t)n >> (8 * i)); }
    uint8_t key[4] = { 0x5a, 0x17, 0xc3, 0x9e };
    if (mask) { key[0] ^= (uint8_t)rand(); key[2] ^= (uint8_t)rand(); memcpy(h + hl, key, 4); hl += 4; }
    bytes_put(out, h, hl);
    uint32_t at = out->len;
    bytes_put(out, text, (uint32_t)n);
    if (mask) for (size_t i = 0; i < n; i++) out->p[at + i] ^= key[i & 3];
}

/* one complete frame at in → payload (NUL-terminated, in place); returns the frame length, 0 = incomplete, -1 = bad */
static int frame_parse(bytes* in, char** text, int* opcode)
{
    if (in->len < 2) return 0;
    uint8_t* p = in->p;
    int op = p[0] & 15, masked = p[1] >> 7;
    uint64_t len = p[1] & 127;
    uint32_t h = 2;
    if (len == 126) { if (in->len < 4) return 0; len = (uint64_t)p[2] << 8 | p[3]; h = 4; }
    else if (len == 127) { if (in->len < 10) return 0; len = 0; for (int i = 0; i < 8; i++) len = len << 8 | p[2 + i]; h = 10; }
    if (len > WS_MAX_IN) return -1;
    uint32_t mh = masked ? 4 : 0;
    if (in->len < h + mh + len) return 0;
    uint8_t* d = p + h + mh;
    if (masked) { uint8_t* mask = p + h; for (uint64_t i = 0; i < len; i++) d[i] ^= mask[i & 3]; }
    memmove(p + h, d, (size_t)len);   /* over the mask: room for the NUL inside the frame */
    p[h + len] = 0;
    *text = (char*)(p + h);
    *opcode = op;
    return (int)(h + mh + len);
}

static const char* header(const char* req, const char* name, char* out, size_t cap)
{
    size_t nl = strlen(name);
    for (const char* p = req; (p = strchr(p, '\n')) != NULL; ) {
        p++;
        size_t i = 0;
        while (i < nl && p[i] && (p[i] | 32) == (name[i] | 32)) i++;
        if (i < nl || p[i] != ':') continue;
        p += nl + 1;
        while (*p == ' ') p++;
        size_t k = 0;
        while (p[k] && p[k] != '\r' && p[k] != '\n' && k + 1 < cap) { out[k] = p[k]; k++; }
        out[k] = 0;
        return out;
    }
    return NULL;
}

/* ================================================================== server */

typedef struct ws_conn {
    ws_socket sock;
    int       tls;              /* 0 not known yet, 1 plain, 2 TLS */
    int       hs_done;
    int       upgraded;
    int       close_after_send;
    int       room;             /* relay: index of the room this connection hosts, -1 */
    bytes     in, out;
#if defined(SGPU_HAVE_MBEDTLS)
    mbedtls_ssl_context ssl;
#endif
} ws_conn;

typedef struct ws_room { int used, conn; char code[8], name[32], game[40]; uint32_t platform; } ws_room;
typedef struct ws_route { int used; char id[64]; int conn; } ws_route;   /* relay: offer id → the joiner's connection */

struct sg_net_ws {
    ws_socket listen4, listen6;
    uint16_t  port;
    ws_conn   conns[WS_CONNS];
    char*     info;
    int       relay;
    ws_room   rooms[WS_ROOMS];
    ws_route  routes[WS_ROUTES];
    char      fingerprint[100];
#if defined(SGPU_HAVE_MBEDTLS)
    int       tls_on;
    mbedtls_ssl_config conf;
    mbedtls_x509_crt   crt;
    mbedtls_pk_context key;
    mbedtls_entropy_context  entropy;
    mbedtls_ctr_drbg_context drbg;
#endif
};

static ws_socket listen_on(int family, uint16_t port)
{
    ws_socket s = socket(family, SOCK_STREAM, IPPROTO_TCP);
    if (s == WS_BAD) return WS_BAD;
    int on = 1;
#if !defined(_WIN32)
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, (const char*)&on, sizeof on);
#endif
    int ok;
    if (family == AF_INET6) {
        setsockopt(s, IPPROTO_IPV6, IPV6_V6ONLY, (const char*)&on, sizeof on);
        struct sockaddr_in6 a;
        memset(&a, 0, sizeof a);
        a.sin6_family = AF_INET6;
        a.sin6_port = htons(port);
        ok = bind(s, (struct sockaddr*)&a, sizeof a) == 0;
    } else {
        struct sockaddr_in a;
        memset(&a, 0, sizeof a);
        a.sin_family = AF_INET;
        a.sin_port = htons(port);
        a.sin_addr.s_addr = htonl(INADDR_ANY);
        ok = bind(s, (struct sockaddr*)&a, sizeof a) == 0;
    }
    if (!ok || listen(s, 32) != 0 || !nonblock(s)) { ws_closesocket(s); return WS_BAD; }
    return s;
}

sg_net_ws* sg_net_ws_listen(uint16_t port)
{
    if (!sg_net_sock_startup()) return NULL;
    sg_net_ws* w = (sg_net_ws*)calloc(1, sizeof *w);
    if (!w) { sg_net_sock_cleanup(); return NULL; }
    for (int i = 0; i < WS_CONNS; i++) { w->conns[i].sock = WS_BAD; w->conns[i].room = -1; }
    w->listen4 = listen_on(AF_INET, port);
    w->listen6 = listen_on(AF_INET6, port);
    if (w->listen4 == WS_BAD && w->listen6 == WS_BAD) { free(w); sg_net_sock_cleanup(); return NULL; }
    w->port = port;
    return w;
}

static void room_close(sg_net_ws* w, int r)
{
    if (r < 0 || r >= WS_ROOMS) return;
    w->rooms[r].used = 0;
}

static void conn_close(sg_net_ws* w, ws_conn* c)
{
    if (c->room >= 0) room_close(w, c->room);
    int idx = (int)(c - w->conns);
    for (int i = 0; i < WS_ROUTES; i++) if (w->routes[i].used && w->routes[i].conn == idx) w->routes[i].used = 0;
#if defined(SGPU_HAVE_MBEDTLS)
    if (c->tls == 2) mbedtls_ssl_free(&c->ssl);
#endif
    if (c->sock != WS_BAD) ws_closesocket(c->sock);
    free(c->in.p);
    free(c->out.p);
    memset(c, 0, sizeof *c);
    c->sock = WS_BAD;
    c->room = -1;
}

void sg_net_ws_close(sg_net_ws* w)
{
    if (!w) return;
    for (int i = 0; i < WS_CONNS; i++) conn_close(w, &w->conns[i]);
    if (w->listen4 != WS_BAD) ws_closesocket(w->listen4);
    if (w->listen6 != WS_BAD) ws_closesocket(w->listen6);
#if defined(SGPU_HAVE_MBEDTLS)
    if (w->tls_on) {
        mbedtls_ssl_config_free(&w->conf);
        mbedtls_x509_crt_free(&w->crt);
        mbedtls_pk_free(&w->key);
        mbedtls_ctr_drbg_free(&w->drbg);
        mbedtls_entropy_free(&w->entropy);
    }
#endif
    free(w->info);
    free(w);
    sg_net_sock_cleanup();
}

uint16_t sg_net_ws_port(const sg_net_ws* w) { return w ? w->port : 0; }
void sg_net_ws_set_relay(sg_net_ws* w, int on) { if (w) w->relay = on; }
const char* sg_net_ws_tls_fingerprint(const sg_net_ws* w) { return w ? w->fingerprint : ""; }

int sg_net_ws_has_room(const sg_net_ws* w, const char* code)
{
    for (int i = 0; w && code && i < WS_ROOMS; i++) if (w->rooms[i].used && !strncmp(w->rooms[i].code, code, 6)) return 1;
    return 0;
}

uint32_t sg_net_ws_rooms(const sg_net_ws* w)
{
    uint32_t n = 0;
    for (int i = 0; w && i < WS_ROOMS; i++) n += w->rooms[i].used;
    return n;
}

void sg_net_ws_set_info(sg_net_ws* w, const char* json)
{
    if (!w) return;
    free(w->info);
    w->info = NULL;
    if (json) { size_t n = strlen(json) + 1; w->info = (char*)malloc(n); if (w->info) memcpy(w->info, json, n); }
}

/* ------------------------------------------------------------------ TLS */

#if defined(SGPU_HAVE_MBEDTLS)
#ifndef MBEDTLS_ERR_NET_SEND_FAILED
#  define MBEDTLS_ERR_NET_SEND_FAILED -0x004E
#  define MBEDTLS_ERR_NET_RECV_FAILED -0x004C
#  define MBEDTLS_ERR_NET_CONN_RESET  -0x0050
#endif
static int bio_send(void* ctx, const unsigned char* buf, size_t len)
{
    ws_conn* c = (ws_conn*)ctx;
    int k = (int)send(c->sock, (const char*)buf, (int)len, MSG_NOSIGNAL);
    if (k < 0) return ws_wouldblock() ? MBEDTLS_ERR_SSL_WANT_WRITE : MBEDTLS_ERR_NET_SEND_FAILED;
    return k;
}
static int bio_recv(void* ctx, unsigned char* buf, size_t len)
{
    ws_conn* c = (ws_conn*)ctx;
    int k = (int)recv(c->sock, (char*)buf, (int)len, 0);
    if (k < 0) return ws_wouldblock() ? MBEDTLS_ERR_SSL_WANT_READ : MBEDTLS_ERR_NET_RECV_FAILED;
    if (k == 0) return MBEDTLS_ERR_NET_CONN_RESET;
    return k;
}

/* a self-signed ECDSA P-256 certificate for this host, valid 10 years */
static int make_self_signed(sg_net_ws* w)
{
    if (mbedtls_pk_setup(&w->key, mbedtls_pk_info_from_type(MBEDTLS_PK_ECKEY)) != 0) return 0;
    if (mbedtls_ecp_gen_key(MBEDTLS_ECP_DP_SECP256R1, mbedtls_pk_ec(w->key), mbedtls_ctr_drbg_random, &w->drbg) != 0) return 0;
    mbedtls_x509write_cert c;
    mbedtls_x509write_crt_init(&c);
    mbedtls_x509write_crt_set_version(&c, MBEDTLS_X509_CRT_VERSION_3);
    mbedtls_x509write_crt_set_md_alg(&c, MBEDTLS_MD_SHA256);
    mbedtls_x509write_crt_set_subject_key(&c, &w->key);
    mbedtls_x509write_crt_set_issuer_key(&c, &w->key);
    int ok = mbedtls_x509write_crt_set_subject_name(&c, "CN=A&GPU host,O=A&GPU") == 0 &&
             mbedtls_x509write_crt_set_issuer_name(&c, "CN=A&GPU host,O=A&GPU") == 0;
    unsigned char serial[8];
    mbedtls_ctr_drbg_random(&w->drbg, serial, sizeof serial);
    serial[0] &= 0x7f;
    ok = ok && mbedtls_x509write_crt_set_serial_raw(&c, serial, sizeof serial) == 0;
    ok = ok && mbedtls_x509write_crt_set_validity(&c, "20250101000000", "20350101000000") == 0;
    ok = ok && mbedtls_x509write_crt_set_basic_constraints(&c, 0, -1) == 0;
    unsigned char der[2048];
    int n = ok ? mbedtls_x509write_crt_der(&c, der, sizeof der, mbedtls_ctr_drbg_random, &w->drbg) : -1;
    mbedtls_x509write_crt_free(&c);
    if (n <= 0) return 0;
    return mbedtls_x509_crt_parse_der(&w->crt, der + sizeof der - n, (size_t)n) == 0;
}
#endif

int sg_net_ws_tls(sg_net_ws* w, const char* cert_pem, const char* key_pem)
{
#if defined(SGPU_HAVE_MBEDTLS)
    if (!w || w->tls_on) return w && w->tls_on;
    psa_crypto_init();
    mbedtls_ssl_config_init(&w->conf);
    mbedtls_x509_crt_init(&w->crt);
    mbedtls_pk_init(&w->key);
    mbedtls_entropy_init(&w->entropy);
    mbedtls_ctr_drbg_init(&w->drbg);
    int ok = mbedtls_ctr_drbg_seed(&w->drbg, mbedtls_entropy_func, &w->entropy, (const unsigned char*)"sgpu-ws", 7) == 0;
    if (ok && cert_pem && key_pem)
        ok = mbedtls_x509_crt_parse_file(&w->crt, cert_pem) == 0 &&
             mbedtls_pk_parse_keyfile(&w->key, key_pem, NULL, mbedtls_ctr_drbg_random, &w->drbg) == 0;
    else if (ok) ok = make_self_signed(w);
    ok = ok && mbedtls_ssl_config_defaults(&w->conf, MBEDTLS_SSL_IS_SERVER, MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT) == 0;
    if (ok) {
        mbedtls_ssl_conf_rng(&w->conf, mbedtls_ctr_drbg_random, &w->drbg);
        ok = mbedtls_ssl_conf_own_cert(&w->conf, &w->crt, &w->key) == 0;
    }
    if (ok) {
        unsigned char h[32];
        mbedtls_sha256(w->crt.raw.p, w->crt.raw.len, h, 0);
        for (int i = 0; i < 32; i++) snprintf(w->fingerprint + 3 * i, 4, i < 31 ? "%02X:" : "%02X", h[i]);
    } else {
        mbedtls_ssl_config_free(&w->conf);
        mbedtls_x509_crt_free(&w->crt);
        mbedtls_pk_free(&w->key);
        mbedtls_ctr_drbg_free(&w->drbg);
        mbedtls_entropy_free(&w->entropy);
        return 0;
    }
    w->tls_on = 1;
    return 1;
#else
    (void)w; (void)cert_pem; (void)key_pem;
    return 0;
#endif
}

/* ------------------------------------------------------------------ connection I/O (plain or TLS) */

/* > 0 bytes, 0 closed, -1 nothing now */
static int conn_read(sg_net_ws* w, ws_conn* c, uint8_t* buf, int cap)
{
    (void)w;
#if defined(SGPU_HAVE_MBEDTLS)
    if (c->tls == 2) {
        int k = mbedtls_ssl_read(&c->ssl, buf, (size_t)cap);
        if (k > 0) return k;
        if (k == MBEDTLS_ERR_SSL_WANT_READ || k == MBEDTLS_ERR_SSL_WANT_WRITE) return -1;
#ifdef MBEDTLS_ERR_SSL_RECEIVED_NEW_SESSION_TICKET
        if (k == MBEDTLS_ERR_SSL_RECEIVED_NEW_SESSION_TICKET) return -1;
#endif
        return 0;
    }
#endif
    int k = (int)recv(c->sock, (char*)buf, cap, 0);
    if (k > 0) return k;
    if (k == 0) return 0;
    return ws_wouldblock() ? -1 : 0;
}

static void conn_flush(sg_net_ws* w, ws_conn* c)
{
    while (c->out.len) {
        int k;
#if defined(SGPU_HAVE_MBEDTLS)
        if (c->tls == 2) {
            k = mbedtls_ssl_write(&c->ssl, c->out.p, c->out.len);
            if (k == MBEDTLS_ERR_SSL_WANT_READ || k == MBEDTLS_ERR_SSL_WANT_WRITE) return;
            if (k <= 0) { conn_close(w, c); return; }
        } else
#endif
        {
            k = (int)send(c->sock, (const char*)c->out.p, (int)c->out.len, MSG_NOSIGNAL);
            if (k <= 0) { if (k < 0 && ws_wouldblock()) return; conn_close(w, c); return; }
        }
        bytes_drop(&c->out, (uint32_t)k);
    }
    if (c->close_after_send) conn_close(w, c);
}

static void send_json(sg_net_ws* w, int idx, cJSON* j)
{
    if (!w || idx < 0 || idx >= WS_CONNS || w->conns[idx].sock == WS_BAD) { cJSON_Delete(j); return; }
    char* t = cJSON_PrintUnformatted(j);
    cJSON_Delete(j);
    if (!t) return;
    frame_text(&w->conns[idx].out, t, 0);
    free(t);
    conn_flush(w, &w->conns[idx]);
}

/* an HTTP request is complete: upgrade, or answer a plain GET */
static void http_request(sg_net_ws* w, ws_conn* c, uint32_t end)
{
    char req[4096];
    uint32_t n = end < sizeof req - 1 ? end : (uint32_t)sizeof req - 1;
    memcpy(req, c->in.p, n);
    req[n] = 0;
    bytes_drop(&c->in, end);
    char key[128], upgrade[64];
    if (header(req, "Upgrade", upgrade, sizeof upgrade) && header(req, "Sec-WebSocket-Key", key, sizeof key)) {
        char acc[32];
        ws_accept_key(key, acc);
        char resp[256];
        snprintf(resp, sizeof resp, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", acc);
        bytes_put(&c->out, resp, (uint32_t)strlen(resp));
        c->upgraded = 1;
        return;
    }
    char body[256];
    const char* b = NULL;
    if (strncmp(req, "GET /sgpu.json", 14) == 0) {
        if (w->info) b = w->info;
        else { snprintf(body, sizeof body, "{\"server\":\"sgpu-signal\",\"rooms\":%u}", sg_net_ws_rooms(w)); b = body; }
    } else if (strncmp(req, "GET / ", 6) == 0) {
        /* a person opening https://<host>:<port>/ to accept the certificate lands here */
        b = "<!doctype html><title>A&GPU</title><p>This A&GPU host is reachable. Go back to the game and join.</p>";
    }
    char head[256];
    if (b) {
        snprintf(head, sizeof head, "HTTP/1.1 200 OK\r\nContent-Type: %s\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: %u\r\nConnection: close\r\n\r\n",
                 b[0] == '<' ? "text/html" : "application/json", (unsigned)strlen(b));
        bytes_put(&c->out, head, (uint32_t)strlen(head));
        bytes_put(&c->out, b, (uint32_t)strlen(b));
    } else {
        const char* nf = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        bytes_put(&c->out, nf, (uint32_t)strlen(nf));
    }
    c->close_after_send = 1;
}

static void room_code(char out[8])
{
    static const char A[] = SG_NET_CODE_ALPHABET;
    static int seeded;
    if (!seeded) { seeded = 1; srand((unsigned)time(NULL) ^ (unsigned)(uintptr_t)out); }
    for (int i = 0; i < 6; i++) out[i] = A[rand() & 31];
    out[6] = 0;
}

static int room_find(sg_net_ws* w, const char* code)
{
    for (int i = 0; i < WS_ROOMS; i++) if (w->rooms[i].used && !strcmp(w->rooms[i].code, code)) return i;
    return -1;
}

/* one JSON message from connection idx; returns 1 when it is an offer for this host (filled into *offer) */
static int on_message(sg_net_ws* w, int idx, const char* text, sg_net_ws_offer* offer)
{
    cJSON* j = cJSON_Parse(text);
    const cJSON* type = cJSON_GetObjectItemCaseSensitive(j, "type");
    const char* t = cJSON_IsString(type) ? type->valuestring : "";
    const cJSON* jid = cJSON_GetObjectItemCaseSensitive(j, "id");
    const char* id = cJSON_IsString(jid) ? jid->valuestring : "";
    const cJSON* jroom = cJSON_GetObjectItemCaseSensitive(j, "room");
    const char* room = cJSON_IsString(jroom) ? jroom->valuestring : "";
    int got = 0;
    if (!strcmp(t, "host") && w->relay) {
        ws_conn* c = &w->conns[idx];
        if (c->room >= 0) room_close(w, c->room);
        int r = -1;
        for (int i = 0; i < WS_ROOMS && r < 0; i++) if (!w->rooms[i].used) r = i;
        if (r < 0) {
            cJSON* e = cJSON_CreateObject(); cJSON_AddStringToObject(e, "type", "error"); cJSON_AddStringToObject(e, "reason", "server full");
            send_json(w, idx, e);
        } else {
            ws_room* R = &w->rooms[r];
            memset(R, 0, sizeof *R);
            char code[8];
            if (strlen(room) == 6 && room_find(w, room) < 0 && strspn(room, SG_NET_CODE_ALPHABET) == 6) snprintf(code, sizeof code, "%s", room);
            else do room_code(code); while (room_find(w, code) >= 0);
            R->used = 1; R->conn = idx;
            snprintf(R->code, sizeof R->code, "%s", code);
            const cJSON* nm = cJSON_GetObjectItemCaseSensitive(j, "name");
            const cJSON* gm = cJSON_GetObjectItemCaseSensitive(j, "game");
            const cJSON* pf = cJSON_GetObjectItemCaseSensitive(j, "platform");
            if (cJSON_IsString(nm)) snprintf(R->name, sizeof R->name, "%s", nm->valuestring);
            if (cJSON_IsString(gm)) snprintf(R->game, sizeof R->game, "%s", gm->valuestring);
            R->platform = cJSON_IsNumber(pf) ? (uint32_t)pf->valuedouble : 0;
            c->room = r;
            cJSON* a = cJSON_CreateObject(); cJSON_AddStringToObject(a, "type", "room"); cJSON_AddStringToObject(a, "room", code);
            send_json(w, idx, a);
        }
    } else if (!strcmp(t, "offer")) {
        const cJSON* sdp = cJSON_GetObjectItemCaseSensitive(j, "sdp");
        if (room[0] && w->relay) {                           /* forward to the room's host */
            char up[8];
            snprintf(up, sizeof up, "%s", room);
            for (char* p = up; *p; p++) if (*p >= 'a' && *p <= 'z') *p = (char)(*p - 32);
            int r = room_find(w, up);
            if (r < 0 || !cJSON_IsString(sdp)) {
                cJSON* e = cJSON_CreateObject(); cJSON_AddStringToObject(e, "type", "error"); cJSON_AddStringToObject(e, "id", id); cJSON_AddStringToObject(e, "reason", "no such room");
                send_json(w, idx, e);
            } else {
                int slot = -1;
                for (int i = 0; i < WS_ROUTES && slot < 0; i++) if (!w->routes[i].used) slot = i;
                if (slot < 0) slot = rand() % WS_ROUTES;
                w->routes[slot].used = 1;
                w->routes[slot].conn = idx;
                snprintf(w->routes[slot].id, sizeof w->routes[slot].id, "%s", id);
                cJSON* fwd = cJSON_Duplicate(j, 1);
                cJSON_DeleteItemFromObjectCaseSensitive(fwd, "room");
                send_json(w, w->rooms[r].conn, fwd);
            }
        } else if (cJSON_IsString(sdp)) {                    /* an offer for this host */
            memset(offer, 0, sizeof *offer);
            offer->conn = idx;
            snprintf(offer->id, sizeof offer->id, "%s", id);
            const cJSON* name = cJSON_GetObjectItemCaseSensitive(j, "name");
            const cJSON* plat = cJSON_GetObjectItemCaseSensitive(j, "platform");
            if (cJSON_IsString(name)) snprintf(offer->name, sizeof offer->name, "%s", name->valuestring);
            offer->platform = cJSON_IsNumber(plat) ? (uint32_t)plat->valuedouble : SG_NET_PLATFORM_WEB;
            size_t n = strlen(sdp->valuestring) + 1;
            offer->sdp = (char*)malloc(n);
            if (offer->sdp) { memcpy(offer->sdp, sdp->valuestring, n); got = 1; }
        }
    } else if ((!strcmp(t, "answer") || !strcmp(t, "error")) && w->relay && id[0]) {   /* a host's reply → its joiner */
        for (int i = 0; i < WS_ROUTES; i++) {
            if (!w->routes[i].used || strcmp(w->routes[i].id, id)) continue;
            send_json(w, w->routes[i].conn, cJSON_Duplicate(j, 1));
            w->routes[i].used = 0;
            break;
        }
    }
    cJSON_Delete(j);
    return got;
}

int sg_net_ws_poll(sg_net_ws* w, sg_net_ws_offer* offer)
{
    if (!w) return 0;
    ws_socket ls[2] = { w->listen4, w->listen6 };
    for (int k = 0; k < 2; k++) {
        if (ls[k] == WS_BAD) continue;
        for (;;) {
            ws_socket s = accept(ls[k], NULL, NULL);
            if (s == WS_BAD) break;
            ws_conn* c = NULL;
            for (int i = 0; i < WS_CONNS; i++) if (w->conns[i].sock == WS_BAD) { c = &w->conns[i]; break; }
            if (!c || !nonblock(s)) { ws_closesocket(s); continue; }
            int on = 1;
            setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (const char*)&on, sizeof on);
            c->sock = s;
            c->room = -1;
        }
    }
    for (int i = 0; i < WS_CONNS; i++) {
        ws_conn* c = &w->conns[i];
        if (c->sock == WS_BAD) continue;
        if (!c->tls) {                                        /* TLS or plain? the first byte tells */
            uint8_t b;
            int k = (int)recv(c->sock, (char*)&b, 1, MSG_PEEK);
            if (k == 0 || (k < 0 && !ws_wouldblock())) { conn_close(w, c); continue; }
            if (k < 0) continue;
#if defined(SGPU_HAVE_MBEDTLS)
            if (b == 0x16 && w->tls_on) {
                mbedtls_ssl_init(&c->ssl);
                if (mbedtls_ssl_setup(&c->ssl, &w->conf) != 0) { mbedtls_ssl_free(&c->ssl); ws_closesocket(c->sock); c->sock = WS_BAD; continue; }
                mbedtls_ssl_set_bio(&c->ssl, c, bio_send, bio_recv, NULL);
                c->tls = 2;
            } else
#endif
            c->tls = 1;
        }
#if defined(SGPU_HAVE_MBEDTLS)
        if (c->tls == 2 && !c->hs_done) {
            int r = mbedtls_ssl_handshake(&c->ssl);
            if (r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE) continue;
            if (r != 0) { conn_close(w, c); continue; }   /* e.g. the browser refused our certificate */
            c->hs_done = 1;
        }
#endif
        conn_flush(w, c);
        if (c->sock == WS_BAD) continue;
        uint8_t buf[16384];
        for (;;) {
            int k = conn_read(w, c, buf, sizeof buf);
            if (k == 0) { conn_close(w, c); break; }
            if (k < 0) break;
            if (c->in.len + (uint32_t)k > WS_MAX_IN + 65536 || !bytes_put(&c->in, buf, (uint32_t)k)) { conn_close(w, c); break; }
        }
        if (c->sock == WS_BAD || !c->in.len) continue;
        if (!c->upgraded) {
            c->in.p[c->in.len] = 0;
            char* e = strstr((char*)c->in.p, "\r\n\r\n");
            if (e) http_request(w, c, (uint32_t)(e + 4 - (char*)c->in.p));
            conn_flush(w, c);
            if (c->sock == WS_BAD || !c->upgraded) continue;
        }
        for (;;) {
            char* text;
            int op;
            int fl = frame_parse(&c->in, &text, &op);
            if (fl < 0 || (fl > 0 && op == 8)) { conn_close(w, c); break; }
            if (fl == 0) break;
            int got = 0;
            if (op == 1) got = on_message(w, i, text, offer);
            else if (op == 9) { uint8_t pong[2] = { 0x8A, 0 }; bytes_put(&c->out, pong, 2); conn_flush(w, c); }
            if (c->sock == WS_BAD) break;
            bytes_drop(&c->in, (uint32_t)fl);
            if (got) return 1;
        }
    }
    return 0;
}

void sg_net_ws_answer(sg_net_ws* w, int conn, const char* id, const char* sdp)
{
    cJSON* j = cJSON_CreateObject();
    cJSON_AddStringToObject(j, "type", "answer");
    cJSON_AddStringToObject(j, "id", id ? id : "");
    cJSON_AddStringToObject(j, "sdp", sdp);
    send_json(w, conn, j);
}

void sg_net_ws_error(sg_net_ws* w, int conn, const char* id, const char* reason)
{
    cJSON* j = cJSON_CreateObject();
    cJSON_AddStringToObject(j, "type", "error");
    cJSON_AddStringToObject(j, "id", id ? id : "");
    cJSON_AddStringToObject(j, "reason", reason);
    send_json(w, conn, j);
}

/* ================================================================== client */

struct sg_net_wsc {
    ws_socket sock;
    int       state;            /* SG_NET_WSC_* */
    int       stage;            /* 0 connecting, 1 request sent, 2 open */
    char      host[256], path[256];
    uint16_t  port;
    char      key[32];
    bytes     in, out;
    bytes     early;            /* frames sent before the handshake finished */
};

static int parse_ws_url(const char* url, char* host, size_t hcap, uint16_t* port, char* path, size_t pcap)
{
    const char* p = url;
    *port = 27100;
    if (!strncmp(p, "ws://", 5)) p += 5;
    else if (!strncmp(p, "wss://", 6)) return 0;   /* TLS client: not built (native peers use ws:// to the server) */
    const char* slash = strchr(p, '/');
    size_t hl = slash ? (size_t)(slash - p) : strlen(p);
    char hp[300];
    if (hl >= sizeof hp) return 0;
    memcpy(hp, p, hl); hp[hl] = 0;
    char* colon = strrchr(hp, ':');
    if (colon && hp[0] != '[') { *colon = 0; *port = (uint16_t)atoi(colon + 1); }
    snprintf(host, hcap, "%s", hp);
    snprintf(path, pcap, "%s", slash ? slash : "/sgpu");
    return host[0] != 0;
}

sg_net_wsc* sg_net_wsc_open(const char* url)
{
    if (!url || !sg_net_sock_startup()) return NULL;
    sg_net_wsc* c = (sg_net_wsc*)calloc(1, sizeof *c);
    if (!c) { sg_net_sock_cleanup(); return NULL; }
    c->sock = WS_BAD;
    if (!parse_ws_url(url, c->host, sizeof c->host, &c->port, c->path, sizeof c->path)) { free(c); sg_net_sock_cleanup(); return NULL; }
    struct addrinfo hints, *res = NULL;
    memset(&hints, 0, sizeof hints);
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    char ps[8];
    snprintf(ps, sizeof ps, "%u", c->port);
    if (getaddrinfo(c->host, ps, &hints, &res) != 0 || !res) { free(c); sg_net_sock_cleanup(); return NULL; }
    c->sock = socket(res->ai_family, SOCK_STREAM, IPPROTO_TCP);
    int ok = c->sock != WS_BAD && nonblock(c->sock);
    if (ok) {
        int on = 1;
        setsockopt(c->sock, IPPROTO_TCP, TCP_NODELAY, (const char*)&on, sizeof on);
        int r = connect(c->sock, res->ai_addr, (int)res->ai_addrlen);
        ok = r == 0 || ws_inprogress();
    }
    freeaddrinfo(res);
    if (!ok) { if (c->sock != WS_BAD) ws_closesocket(c->sock); free(c); sg_net_sock_cleanup(); return NULL; }
    uint8_t k[16];
    for (int i = 0; i < 16; i++) k[i] = (uint8_t)rand();
    base64(k, 16, c->key);
    c->state = SG_NET_WSC_CONNECTING;
    return c;
}

void sg_net_wsc_close(sg_net_wsc* c)
{
    if (!c) return;
    if (c->sock != WS_BAD) ws_closesocket(c->sock);
    free(c->in.p);
    free(c->out.p);
    free(c->early.p);
    free(c);
    sg_net_sock_cleanup();
}

static void wsc_fail(sg_net_wsc* c)
{
    c->state = SG_NET_WSC_FAILED;
    if (c->sock != WS_BAD) ws_closesocket(c->sock);
    c->sock = WS_BAD;
}

static void wsc_flush(sg_net_wsc* c)
{
    while (c->out.len && c->sock != WS_BAD) {
        int k = (int)send(c->sock, (const char*)c->out.p, (int)c->out.len, MSG_NOSIGNAL);
        if (k <= 0) { if (k < 0 && ws_wouldblock()) return; wsc_fail(c); return; }
        bytes_drop(&c->out, (uint32_t)k);
    }
}

int sg_net_wsc_poll(sg_net_wsc* c)
{
    if (!c || c->state == SG_NET_WSC_FAILED) return SG_NET_WSC_FAILED;
    if (c->stage == 0) {
        /* connected yet? writable without an error */
        fd_set wf;
        FD_ZERO(&wf);
        FD_SET(c->sock, &wf);
        struct timeval tv = { 0, 0 };
        int r = select((int)c->sock + 1, NULL, &wf, NULL, &tv);
        if (r < 0) { wsc_fail(c); return c->state; }
        if (r == 0) return c->state;
        int err = 0;
        socklen_t el = sizeof err;
        getsockopt(c->sock, SOL_SOCKET, SO_ERROR, (char*)&err, &el);
        if (err) { wsc_fail(c); return c->state; }
        char req[768];
        snprintf(req, sizeof req, "GET %s HTTP/1.1\r\nHost: %s:%u\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
                 c->path, c->host, c->port, c->key);
        bytes_put(&c->out, req, (uint32_t)strlen(req));
        c->stage = 1;
    }
    wsc_flush(c);
    if (c->sock == WS_BAD) return c->state;
    uint8_t buf[16384];
    for (;;) {
        int k = (int)recv(c->sock, (char*)buf, sizeof buf, 0);
        if (k == 0 || (k < 0 && !ws_wouldblock())) { wsc_fail(c); return c->state; }
        if (k < 0) break;
        if (!bytes_put(&c->in, buf, (uint32_t)k)) { wsc_fail(c); return c->state; }
    }
    if (c->stage == 1 && c->in.len) {
        c->in.p[c->in.len] = 0;
        char* e = strstr((char*)c->in.p, "\r\n\r\n");
        if (e) {
            char acc[32], got[64];
            ws_accept_key(c->key, acc);
            if (strncmp((char*)c->in.p, "HTTP/1.1 101", 12) || !header((char*)c->in.p, "Sec-WebSocket-Accept", got, sizeof got) || strcmp(got, acc)) { wsc_fail(c); return c->state; }
            bytes_drop(&c->in, (uint32_t)(e + 4 - (char*)c->in.p));
            c->stage = 2;
            c->state = SG_NET_WSC_OPEN;
            if (c->early.len) { bytes_put(&c->out, c->early.p, c->early.len); c->early.len = 0; wsc_flush(c); }
        }
    }
    return c->state;
}

int sg_net_wsc_send(sg_net_wsc* c, const char* text)
{
    if (!c || c->state == SG_NET_WSC_FAILED || !text) return 0;
    if (c->stage == 2) { frame_text(&c->out, text, 1); wsc_flush(c); }
    else frame_text(&c->early, text, 1);   /* after the upgrade request, once open */
    return 1;
}

char* sg_net_wsc_recv(sg_net_wsc* c)
{
    if (!c || c->stage != 2) return NULL;
    for (;;) {
        char* text;
        int op;
        int fl = frame_parse(&c->in, &text, &op);
        if (fl < 0) { wsc_fail(c); return NULL; }
        if (fl == 0) return NULL;
        char* copy = NULL;
        if (op == 1) { size_t n = strlen(text) + 1; copy = (char*)malloc(n); if (copy) memcpy(copy, text, n); }
        else if (op == 8) { bytes_drop(&c->in, (uint32_t)fl); wsc_fail(c); return NULL; }
        else if (op == 9) { uint8_t pong[6] = { 0x8A, 0x80, 0, 0, 0, 0 }; bytes_put(&c->out, pong, 6); wsc_flush(c); }
        bytes_drop(&c->in, (uint32_t)fl);
        if (copy) return copy;
    }
}

#else   /* the web: a page can't listen; its client is the browser's WebSocket (web/js/net.js) */

sg_net_ws* sg_net_ws_listen(uint16_t port) { (void)port; return NULL; }
void sg_net_ws_close(sg_net_ws* w) { (void)w; }
uint16_t sg_net_ws_port(const sg_net_ws* w) { (void)w; return 0; }
void sg_net_ws_set_info(sg_net_ws* w, const char* json) { (void)w; (void)json; }
void sg_net_ws_set_relay(sg_net_ws* w, int on) { (void)w; (void)on; }
int sg_net_ws_tls(sg_net_ws* w, const char* c, const char* k) { (void)w; (void)c; (void)k; return 0; }
const char* sg_net_ws_tls_fingerprint(const sg_net_ws* w) { (void)w; return ""; }
int sg_net_ws_poll(sg_net_ws* w, sg_net_ws_offer* offer) { (void)w; (void)offer; return 0; }
void sg_net_ws_answer(sg_net_ws* w, int conn, const char* id, const char* sdp) { (void)w; (void)conn; (void)id; (void)sdp; }
void sg_net_ws_error(sg_net_ws* w, int conn, const char* id, const char* reason) { (void)w; (void)conn; (void)id; (void)reason; }
uint32_t sg_net_ws_rooms(const sg_net_ws* w) { (void)w; return 0; }
int sg_net_ws_has_room(const sg_net_ws* w, const char* code) { (void)w; (void)code; return 0; }
sg_net_wsc* sg_net_wsc_open(const char* url) { (void)url; return NULL; }
void sg_net_wsc_close(sg_net_wsc* c) { (void)c; }
int sg_net_wsc_poll(sg_net_wsc* c) { (void)c; return SG_NET_WSC_FAILED; }
int sg_net_wsc_send(sg_net_wsc* c, const char* text) { (void)c; (void)text; return 0; }
char* sg_net_wsc_recv(sg_net_wsc* c) { (void)c; return NULL; }

#endif
