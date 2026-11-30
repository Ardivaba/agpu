/*
 * sgpu_net.glsl — GPU#'s Network API (tools/gsharp/GSharp.Api/Network.cs, docs/multiplayer.md) over two engine blocks:
 *
 *   sg_players (sgpu.glsl, rollback): each seat's tick input words and slot flags, the rollback state. Deterministic:
 *     the same on every machine for a tick, re-simulations included.
 *   the UI buffer's net region (sgpu_net_ui.glsl, only in programs that use the session members) (sgpu_ui.glsl sg_ui, src/ui/ui_module.c + src/net/net_api.c): this machine's view of the
 *     session for screens: state, room code, share link, names, platforms, round trips, the LAN list, and 8 words
 *     GPU code sets for the next Capture() (Network.SetInputWord). Display data: never feed it into the simulation.
 *
 * Net region (words from sg_ui[SG_UI_OFF_NET]; CPU-written each frame except the pending words):
 *   0 state  1 reason  2 role  3 local slot  4 max players  5 player rows  6 code lo  7 code hi  8 flags (1 LAN only,
 *   2 web joiners)  9 LAN rows  10 player rows offset  11 LAN rows offset  12 link length  13 room state
 *   14 viewer rows offset (GPU-written: x, y, z, 1 per slot: Network.SetViewer, read by the host's relevancy)  15 -
 *   16..47 the share link (128 bytes)  48..55 -  56..63 pending input words (GPU-written, read back for Capture())
 *   player row (16): connected, platform, rtt ms, loss x10000, generation, transport path, name length, -, name (32 bytes)
 *   LAN row (16): players, max players, platform, code lo, code hi, room state, name length, same game, name (32 bytes)
 */
#ifndef SGPU_NET_GLSL
#define SGPU_NET_GLSL 1

// ---- input words: bit-packed [NetInput] fields, LSB first across words (NetInput.cs packs the same way)
uint sgNetBits(int slot, uint off, uint count)
{
    uint w = off >> 5u, b = off & 31u;
    uint v = sgNetInputWord(slot, int(w)) >> b;
    if (b + count > 32u) v |= sgNetInputWord(slot, int(w) + 1) << (32u - b);
    return count >= 32u ? v : v & ((1u << count) - 1u);
}
bool sgNetConnected(int slot)   { return slot >= 0 && slot < sgPlayerCount() && (sgNetSlotFlags(slot) & SG_NET_CONNECTED) != 0u; }
bool sgNetIsPredicted(int slot) { return slot >= 0 && slot < sgPlayerCount() && (sgNetSlotFlags(slot) & SG_NET_PREDICTED) != 0u; }
int  sgNetMaxPlayers()          { return sgPlayerCount(); }
int  sgNetPlayerCount()         { int n = 0; for (int s = 0; s < sgPlayerCount(); s++) if (sgNetConnected(s)) n++; return n; }

#endif
