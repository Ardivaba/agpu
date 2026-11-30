/*
 * net_code.c — join codes: a host's IPv4 address + port in a 32-letter alphabet (sgpu.h SG_NET_CODE_ALPHABET), so a
 * code needs no server to resolve. The value is written most significant letter first.
 *   4 letters (20 bits):  k << 16 | x << 8 | y        → 192.168.x.y, port 27015 + k (k < 16)
 *   7 letters (35 bits):  k << 32 | ip                → ip, port 27015 + k (k < 8)
 *  10 letters (50 bits):  port << 32 | ip             → any IPv4 address and port
 * The same scheme is in web/js/net.js (joinCode / parseJoinCode).
 */
#include "sgpu.h"

#include <stdio.h>
#include <string.h>

#define CODE_BASE_PORT 27015u

static const char ALPHA[] = SG_NET_CODE_ALPHABET;

static int letter(char c)
{
    if (c >= 'a' && c <= 'z') c = (char)(c - 32);
    const char* p = c ? strchr(ALPHA, c) : NULL;
    return p ? (int)(p - ALPHA) : -1;
}

static uint32_t put_code(uint64_t v, uint32_t len, char* out)
{
    for (uint32_t i = 0; i < len; i++) out[i] = ALPHA[(v >> (5 * (len - 1 - i))) & 31];
    out[len] = 0;
    return len;
}

static int parse_ipv4(const char* s, uint32_t* ip)
{
    unsigned a, b, c, d;
    char tail;
    if (sscanf(s, "%u.%u.%u.%u%c", &a, &b, &c, &d, &tail) != 4 || a > 255 || b > 255 || c > 255 || d > 255) return 0;
    *ip = a << 24 | b << 16 | c << 8 | d;
    return 1;
}

SG_API uint32_t sg_net_code_encode(const char* address, uint16_t port, char* out)
{
    if (!out) return 0;
    out[0] = 0;
    if (!address) return 0;
    char host[64];
    snprintf(host, sizeof host, "%s", address);
    char* colon = strchr(host, ':');
    if (colon) {
        if (strchr(colon + 1, ':')) return 0;               /* IPv6: no code */
        *colon = 0;
        int p = 0;
        if (sscanf(colon + 1, "%d", &p) == 1 && p > 0 && p < 65536) port = (uint16_t)p;
    }
    uint32_t ip;
    if (!parse_ipv4(host, &ip)) return 0;
    if (!port) port = (uint16_t)CODE_BASE_PORT;
    uint32_t k = port >= CODE_BASE_PORT ? port - CODE_BASE_PORT : 0xFFFFu;
    if ((ip >> 16) == 0xC0A8u && k < 16) return put_code((uint64_t)k << 16 | (ip & 0xFFFFu), 4, out);
    if (k < 8) return put_code((uint64_t)k << 32 | ip, 7, out);
    return put_code((uint64_t)port << 32 | ip, 10, out);
}

/* the code inside a link ("agpu://join/K7QP", "https://x/?join=K7QP") or the text itself; normalized (upper case, no
   spaces / dashes). 1 if it is a code. */
static int extract(const char* text, char* code, size_t cap)
{
    const char* s = text;
    const char* j = strstr(text, "join=");
    if (j) s = j + 5;
    else if (strstr(text, "://")) { const char* slash = strrchr(text, '/'); s = slash ? slash + 1 : text; }
    size_t n = 0;
    for (; *s && *s != '&' && *s != '#'; s++) {
        if (*s == ' ' || *s == '-' || *s == '\t') continue;
        if (letter(*s) < 0) return 0;
        if (n + 1 >= cap) return 0;
        char c = *s;
        if (c >= 'a' && c <= 'z') c = (char)(c - 32);
        code[n++] = c;
    }
    code[n] = 0;
    return n == 4 || n == 7 || n == 10;
}

SG_API int32_t sg_net_code_decode(const char* text, char* out, uint16_t* port)
{
    char code[16];
    if (!text || !extract(text, code, sizeof code)) return 0;
    uint32_t len = (uint32_t)strlen(code);
    uint64_t v = 0;
    for (uint32_t i = 0; i < len; i++) v = v << 5 | (uint64_t)letter(code[i]);
    uint32_t ip;
    uint32_t p;
    if (len == 4) { ip = 0xC0A80000u | (uint32_t)(v & 0xFFFF); p = CODE_BASE_PORT + (uint32_t)(v >> 16); }
    else if (len == 7) { ip = (uint32_t)v; p = CODE_BASE_PORT + (uint32_t)(v >> 32); }
    else { ip = (uint32_t)v; p = (uint32_t)(v >> 32) & 0xFFFF; if (!p) return 0; }
    if (out) snprintf(out, 16, "%u.%u.%u.%u", ip >> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255);
    if (port) *port = (uint16_t)p;
    return 1;
}

SG_API int32_t sg_net_code_pack(const char* text, uint32_t out[2])
{
    char code[16];
    out[0] = out[1] = 0;
    if (!text || !extract(text, code, sizeof code)) return 0;
    uint32_t len = (uint32_t)strlen(code);
    for (uint32_t i = 0; i < len; i++) {
        uint32_t v = (uint32_t)letter(code[i]);
        if (i < 6) out[0] |= v << (5 * i);
        else out[1] |= v << (5 * (i - 6));
    }
    out[1] |= len << 28;
    return 1;
}

SG_API uint32_t sg_net_code_unpack(const uint32_t in[2], char* out)
{
    uint32_t len = in[1] >> 28;
    if (len > 10) len = 0;
    for (uint32_t i = 0; i < len; i++) out[i] = ALPHA[(i < 6 ? in[0] >> (5 * i) : in[1] >> (5 * (i - 6))) & 31];
    out[len] = 0;
    return len;
}
