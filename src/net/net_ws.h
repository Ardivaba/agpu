/*
 * net_ws.h — WebRTC signalling over WebSocket (internal; net_ws.c). One protocol, three places:
 *   - a native host serves it on its game port (TCP) for browser joiners: offers without a "room" are its own;
 *   - the self-hostable signalling server (relay mode): `sgpu-player --signal [PORT]` here, tools/net/signal-server.mjs
 *     in Node; rooms for hosts that can't listen (browsers) and for pages that need a trusted certificate;
 *   - native peers reach such a server with the client in net_wsc.c.
 * Messages (JSON text frames on ws(s)://<host>:<port>/sgpu):
 *   {"type":"host","room"?,"name"?,"platform"?,"game"?}  →  {"type":"room","room":"K7QPXA"}       (relay mode)
 *   {"type":"offer","room"?,"id","sdp","name"?,"platform"?}  →  the host: {"type":"answer","id","sdp"}
 *   {"type":"error","id"?,"reason"}
 *   GET /sgpu.json: the host's info (a native host) or {"server":"sgpu-signal","rooms":N}.
 * TLS: with Mbed TLS linked (SGPU_HAVE_MBEDTLS), every connection whose first byte is a TLS ClientHello is served as
 * https / wss, with the certificate given to sg_net_ws_tls or a self-signed one made at start (see docs/multiplayer.md
 * for which browsers accept that). Plain ws:// keeps working on the same port.
 * Not built on the web (a page can't listen).
 */
#ifndef SGPU_NET_WS_H
#define SGPU_NET_WS_H

#include <stdint.h>
#include "sgpu.h"

typedef struct sg_net_ws sg_net_ws;

/* one offer for this host; answer with sg_net_ws_answer(conn, id) */
typedef struct sg_net_ws_offer { int conn; char id[64]; char* sdp; char name[32]; uint32_t platform; } sg_net_ws_offer;

sg_net_ws* sg_net_ws_listen(uint16_t port);                 /* NULL if the port can't be bound (or on the web) */
void       sg_net_ws_close(sg_net_ws* w);
uint16_t   sg_net_ws_port(const sg_net_ws* w);
void       sg_net_ws_set_info(sg_net_ws* w, const char* json); /* the body of GET /sgpu.json */
/* relay mode: also a signalling server (rooms, forwarding) */
void       sg_net_ws_set_relay(sg_net_ws* w, int on);
/* TLS on the same port: PEM files, or NULL/NULL for a self-signed certificate. 0 when TLS isn't built in. */
int        sg_net_ws_tls(sg_net_ws* w, const char* cert_pem, const char* key_pem);
/* the SHA-256 fingerprint of the TLS certificate ("AB:CD:..."), "" without TLS */
const char* sg_net_ws_tls_fingerprint(const sg_net_ws* w);
/* accepts, reads, handshakes, routes; returns 1 and fills *offer (free offer->sdp) when an offer for us is ready */
int        sg_net_ws_poll(sg_net_ws* w, sg_net_ws_offer* offer);
void       sg_net_ws_answer(sg_net_ws* w, int conn, const char* id, const char* sdp);
void       sg_net_ws_error(sg_net_ws* w, int conn, const char* id, const char* reason);
uint32_t   sg_net_ws_rooms(const sg_net_ws* w);             /* relay mode: open rooms */
int        sg_net_ws_has_room(const sg_net_ws* w, const char* code);

#endif
