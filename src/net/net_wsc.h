/* net_wsc.h — WebSocket client for native peers reaching a signalling server (internal; implemented in net_ws.c).
   ws:// only: native code has no mixed-content rule, so it talks plain WebSocket to the server's plain port. */
#ifndef SGPU_NET_WSC_H
#define SGPU_NET_WSC_H

typedef struct sg_net_wsc sg_net_wsc;

enum { SG_NET_WSC_CONNECTING = 0, SG_NET_WSC_OPEN = 1, SG_NET_WSC_FAILED = -1 };

sg_net_wsc* sg_net_wsc_open(const char* url);        /* "ws://host:port/path" ("ws://" optional); resolves synchronously */
void        sg_net_wsc_close(sg_net_wsc* c);
int         sg_net_wsc_poll(sg_net_wsc* c);          /* drives connect / handshake / I/O; returns SG_NET_WSC_* */
int         sg_net_wsc_send(sg_net_wsc* c, const char* text);   /* queued until open */
char*       sg_net_wsc_recv(sg_net_wsc* c);          /* one text message (free it), or NULL */

#endif
