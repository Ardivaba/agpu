/*
 * net_codec.c — small LZ77 codec + 64-bit hash for snapshot deltas.
 *
 * Stream = sequence of records:  varint L, L literal bytes, varint M  [, varint D if M > 0]
 * M = 0 terminates the stream. Otherwise copy M bytes from D bytes back (D >= 1, may overlap, so a zero
 * run of any length costs a few bytes once one zero byte has been emitted). Varints are LEB128.
 * The decoder knows the raw length up front and bounds-checks everything (safe on hostile input).
 */
#include "net.h"
#include <string.h>
#include <stdlib.h>

#define LZ_HASH_BITS 16
#define LZ_MIN_MATCH 4

static inline uint32_t rd32(const uint8_t* p) { uint32_t v; memcpy(&v, p, 4); return v; }
static inline uint64_t rd64(const uint8_t* p) { uint64_t v; memcpy(&v, p, 8); return v; }
static inline uint32_t lz_hash(uint32_t v) { return (v * 2654435761u) >> (32 - LZ_HASH_BITS); }
static inline uint32_t varint_size(uint64_t v) { uint32_t n = 1; while (v >= 0x80) { v >>= 7; n++; } return n; }

static inline int put_varint(uint8_t* dst, size_t cap, size_t* o, uint64_t v)
{
    while (v >= 0x80) {
        if (*o >= cap) return 0;
        dst[(*o)++] = (uint8_t)(v | 0x80);
        v >>= 7;
    }
    if (*o >= cap) return 0;
    dst[(*o)++] = (uint8_t)v;
    return 1;
}

static inline int get_varint(const uint8_t* src, size_t n, size_t* i, uint64_t* out)
{
    uint64_t v = 0;
    for (int shift = 0; shift < 64; shift += 7) {
        if (*i >= n) return 0;
        uint8_t b = src[(*i)++];
        v |= (uint64_t)(b & 0x7f) << shift;
        if (!(b & 0x80)) { *out = v; return 1; }
    }
    return 0;
}

static int emit(uint8_t* dst, size_t cap, size_t* o, const uint8_t* lit, size_t lit_len, size_t mlen, size_t off)
{
    if (!put_varint(dst, cap, o, lit_len)) return 0;
    if (lit_len) {
        if (cap - *o < lit_len) return 0;
        memcpy(dst + *o, lit, lit_len);
        *o += lit_len;
    }
    if (!put_varint(dst, cap, o, mlen)) return 0;
    if (mlen && !put_varint(dst, cap, o, off)) return 0;
    return 1;
}

size_t sg_netc_lz_compress(const uint8_t* src, size_t n, uint8_t* dst, size_t cap)
{
    uint32_t* table = (uint32_t*)malloc(sizeof(uint32_t) << LZ_HASH_BITS);
    if (!table) return 0;
    memset(table, 0xff, sizeof(uint32_t) << LZ_HASH_BITS);
    size_t o = 0, ip = 0, anchor = 0;
    uint32_t misses = 0;
    while (n >= LZ_MIN_MATCH && ip + LZ_MIN_MATCH <= n) {
        uint32_t cur = rd32(src + ip);
        uint32_t h = lz_hash(cur);
        uint32_t ref = table[h];
        table[h] = (uint32_t)ip;
        if (ref != 0xffffffffu && rd32(src + ref) == cur) {
            size_t len = LZ_MIN_MATCH;
            while (ip + len + 8 <= n) {
                uint64_t x = rd64(src + ref + len) ^ rd64(src + ip + len);
                if (x) { len += (size_t)(__builtin_ctzll(x) >> 3); goto matched; }
                len += 8;
            }
            while (ip + len < n && src[ref + len] == src[ip + len]) len++;
        matched:;
            size_t off = ip - ref;
            /* only worth it when the match beats its own encoding cost */
            if (len >= 3 + varint_size(off)) {
                if (!emit(dst, cap, &o, src + anchor, ip - anchor, len, off)) { free(table); return 0; }
                ip += len;
                anchor = ip;
                if (ip >= 2 && ip + 2 <= n && ip - 2 + 4 <= n) table[lz_hash(rd32(src + ip - 2))] = (uint32_t)(ip - 2);
                misses = 0;
                continue;
            }
        }
        misses++;
        ip += 1 + (misses >> 6);   /* skip faster through incompressible data */
    }
    if (!emit(dst, cap, &o, src + anchor, n - anchor, 0, 0)) { free(table); return 0; }
    free(table);
    return o;
}

int sg_netc_lz_decompress(const uint8_t* src, size_t n, uint8_t* dst, size_t raw_len)
{
    size_t i = 0, o = 0;
    for (;;) {
        uint64_t lit, mlen, off;
        if (!get_varint(src, n, &i, &lit)) return -1;
        if (lit > raw_len - o || lit > n - i) return -1;
        memcpy(dst + o, src + i, (size_t)lit);
        i += (size_t)lit;
        o += (size_t)lit;
        if (!get_varint(src, n, &i, &mlen)) return -1;
        if (mlen == 0) break;
        if (!get_varint(src, n, &i, &off)) return -1;
        if (off == 0 || off > o || mlen > raw_len - o) return -1;
        uint8_t* d = dst + o;
        const uint8_t* s = d - off;
        if (off >= mlen) memcpy(d, s, (size_t)mlen);
        else if (off >= 8) { for (size_t k = 0; k < mlen; k += 8) { size_t c = mlen - k < 8 ? (size_t)(mlen - k) : 8; memcpy(d + k, s + k, c); } }
        else if (off == 1) memset(d, s[0], (size_t)mlen);
        else for (size_t k = 0; k < mlen; k++) d[k] = s[k];
        o += (size_t)mlen;
    }
    return (o == raw_len && i == n) ? 0 : -1;
}

/* 4-lane multiply/rotate hash (xxh64-like structure, not bit compatible). */
static inline uint64_t rotl64(uint64_t x, int r) { return (x << r) | (x >> (64 - r)); }
#define HP1 0x9E3779B185EBCA87ull
#define HP2 0xC2B2AE3D27D4EB4Full
#define HP3 0x165667B19E3779F9ull
#define HP4 0x85EBCA77C2B2AE63ull
static inline uint64_t hround(uint64_t acc, uint64_t in) { acc += in * HP2; acc = rotl64(acc, 31); return acc * HP1; }

uint64_t sg_netc_hash64(const void* data, size_t n)
{
    const uint8_t* p = (const uint8_t*)data;
    const uint8_t* end = p + n;
    uint64_t h;
    if (n >= 32) {
        uint64_t v1 = HP1 + HP2, v2 = HP2, v3 = 0, v4 = 0 - HP1;
        const uint8_t* lim = end - 32;
        do {
            v1 = hround(v1, rd64(p)); v2 = hround(v2, rd64(p + 8));
            v3 = hround(v3, rd64(p + 16)); v4 = hround(v4, rd64(p + 24));
            p += 32;
        } while (p <= lim);
        h = rotl64(v1, 1) + rotl64(v2, 7) + rotl64(v3, 12) + rotl64(v4, 18);
        h = (h ^ hround(0, v1)) * HP1 + HP4;
        h = (h ^ hround(0, v2)) * HP1 + HP4;
        h = (h ^ hround(0, v3)) * HP1 + HP4;
        h = (h ^ hround(0, v4)) * HP1 + HP4;
    } else {
        h = HP3 + 0x27D4EB2F165667C5ull;
    }
    h += (uint64_t)n;
    while (p + 8 <= end) { h ^= hround(0, rd64(p)); h = rotl64(h, 27) * HP1 + HP4; p += 8; }
    while (p < end) { h ^= (*p++) * 0x27D4EB2F165667C5ull; h = rotl64(h, 11) * HP1; }
    h ^= h >> 33; h *= HP2; h ^= h >> 29; h *= HP3; h ^= h >> 32;
    return h;
}
