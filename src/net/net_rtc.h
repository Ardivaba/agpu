/*
 * net_rtc.h — the WebRTC data-channel transport (internal; net_rtc.c, libdatachannel). Used wherever a browser is one
 * end: one unordered, unreliable ("maxRetransmits: 0") data channel labelled "sgpu" per peer, the same channel
 * web/js/net.js opens, so net.c's datagrams cross unchanged. Non-trickle ICE: an SDP is handed over once its
 * candidates are gathered, as the web side does.
 *
 * Peers appear to net.c under virtual addresses 'R' · u32 peer id. libdatachannel calls back on its own threads;
 * everything net.c sees goes through a locked queue drained by recv on the game thread.
 * Built when SGPU_HAVE_DATACHANNEL is defined (build.mjs, when .toolchain/datachannel/<target> exists); otherwise
 * sg_net_rtc_create returns NULL and hosts accept native peers only.
 */
#ifndef SGPU_NET_RTC_H
#define SGPU_NET_RTC_H

#include <stdint.h>
#include "sgpu.h"

typedef struct sg_net_rtc sg_net_rtc;

enum { SG_NET_RTC_PENDING = 0, SG_NET_RTC_OPEN = 1, SG_NET_RTC_FAILED = -1 };

/* ice: RTCIceServer URLs ("stun:host:port", "turn:user:pass@host:port"); none = host candidates only (LAN). */
sg_net_rtc* sg_net_rtc_create(const char* const* ice, int ice_count);
int         sg_net_rtc_available(void);
void        sg_net_rtc_destroy(sg_net_rtc* r);
void        sg_net_rtc_transport(sg_net_rtc* r, sg_net_transport* out);
/* answering side (a host): a remote offer → peer id (>= 0), or -1 */
int         sg_net_rtc_accept(sg_net_rtc* r, const char* offer_sdp);
/* offering side (a joiner): → peer id; the local SDP is the offer */
int         sg_net_rtc_offer(sg_net_rtc* r);
int         sg_net_rtc_set_answer(sg_net_rtc* r, int peer, const char* answer_sdp);
/* the complete local SDP (candidates included) once gathered, else NULL. Valid until the next call on r. */
const char* sg_net_rtc_local_sdp(sg_net_rtc* r, int peer);
int         sg_net_rtc_state(sg_net_rtc* r, int peer);             /* SG_NET_RTC_* */
void        sg_net_rtc_addr(int peer, sg_net_addr* out);
void        sg_net_rtc_close(sg_net_rtc* r, int peer);
/* closes peers that failed or were idle (no datagram) for idle_ms; returns how many are open */
int         sg_net_rtc_poll(sg_net_rtc* r, double idle_ms);

#endif
