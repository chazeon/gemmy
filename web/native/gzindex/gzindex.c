/* gzindex.c: seekable gzip for the viewer's read worker.
 *
 * Adapted from zran.c, the random-access example in zlib's examples/ (Mark Adler: "Version 1.4, 13 Apr 2023",
 * Copyright (C) 2005, 2012, 2018, 2023 Mark Adler). zran.c's method is kept: inflate with Z_BLOCK, which returns at every
 * deflate block boundary; at a boundary, record an access point (where the next compressed bit is, how many plain bytes
 * came before it, and the 32 KB of plain output a restart needs as its dictionary); to read from a point, start a raw
 * inflate at its bit with inflatePrime and inflateSetDictionary. What differs: the plain output is handed to the caller
 * (the index pass is also the one pass that reads the file), the input comes in chunks, a gzip file may hold several
 * members (each starts with an empty window), and there is no C stdio; the caller owns the buffers in wasm memory.
 *
 * Copyright notice of zlib, which this file is derived from and under which it is distributed:
 *
 *   This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held
 *   liable for any damages arising from the use of this software.
 *
 *   Permission is granted to anyone to use this software for any purpose, including commercial applications, and to
 *   alter it and redistribute it freely, subject to the following restrictions:
 *
 *   1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software.
 *      If you use this software in a product, an acknowledgment in the product documentation would be appreciated but
 *      is not required.
 *   2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original
 *      software.
 *   3. This notice may not be removed or altered from any source distribution.
 *
 * The contract, for the TypeScript wrapper (web/src/read/gzip):
 *
 * Index pass. gz_open, then per chunk of compressed bytes: write them at gz_in(h, n), gz_set_input(h, n), and call
 * gz_run(h) until it returns GZ_NEED_INPUT. Each call leaves plain bytes at gz_out(h) [0, gz_out_len(h)), valid until
 * the next gz_run. GZ_POINT means an access point is pending: read it with gz_point_value and gz_point_window, and
 * call gz_run again. At the end of the file, gz_finish says whether the stream ended at a member boundary.
 *
 * Restart. Write the point's dictionary to gz_window and call gz_restart. Feed compressed chunks from the point's
 * offset with gz_set_input. gz_restart_run works through one fixed-size output buffer per call and leaves its bytes
 * at gz_out, as in the index pass. It returns GZ_RANGE_MORE, GZ_RANGE_OUT or GZ_RANGE_DONE.
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <zlib.h>

#include <emscripten.h>

#define WINSIZE 32768
#define RAW_BITS (-15)
#define GZIP_BITS 31 /* 16 + 15: the zlib header is the gzip header */
#define MIN_OUT WINSIZE

/* Index and restart results */
#define GZ_NEED_INPUT 0
#define GZ_OUT_FULL 1
#define GZ_POINT 2
#define GZ_RANGE_DONE 0
#define GZ_RANGE_MORE 1
#define GZ_RANGE_OUT 2
#define GZ_DATA_ERROR (-1)
#define GZ_MEMORY_ERROR (-2)
#define GZ_TRUNCATED (-3) /* gz_finish: the stream stops inside a member */

typedef struct {
  z_stream strm;
  int live; /* strm is initialized */
  int member_done; /* the last member's trailer is read; a new member starts with the next input byte */
  uint8_t *in;
  size_t in_cap;
  uint8_t *out;
  size_t out_cap;
  size_t out_len;
  size_t member_out_start; /* where the current member's plain bytes begin in out */
  uint8_t *tail; /* the member's last plain bytes before out (up to WINSIZE) */
  uint8_t *tail_next;
  size_t tail_len;
  uint64_t in_base; /* the compressed offset of in[0] */
  uint64_t in_len;
  uint64_t plain_total;
  uint64_t member_plain;
  uint64_t span;
  uint64_t last_point_plain;
  int have_point;
  double point[4]; /* in_offset, bits, plain_offset, window_length */
  uint8_t point_window[WINSIZE];
  uint8_t window[WINSIZE]; /* a restart's dictionary, written by the caller */
  uint64_t range_skip;
  uint64_t range_remaining;
  int range_prime;
  int range_raw;
  uInt range_trailer;
} gz;

EMSCRIPTEN_KEEPALIVE const char *gz_zlib_version(void) { return zlibVersion(); }

EMSCRIPTEN_KEEPALIVE gz *gz_open(double span) {
  gz *g = calloc(1, sizeof(gz));
  if (g == NULL) return NULL;
  g->tail = malloc(WINSIZE);
  g->tail_next = malloc(WINSIZE);
  g->out_cap = MIN_OUT;
  g->out = malloc(g->out_cap);
  if (g->tail == NULL || g->tail_next == NULL || g->out == NULL) return NULL;
  g->span = (uint64_t)span;
  if (inflateInit2(&g->strm, GZIP_BITS) != Z_OK) return NULL;
  g->live = 1;
  return g;
}

EMSCRIPTEN_KEEPALIVE void gz_close(gz *g) {
  if (g->live) inflateEnd(&g->strm);
  free(g->in);
  free(g->out);
  free(g->tail);
  free(g->tail_next);
  free(g);
}

/* The buffers grow, never shrink; a grown buffer may move, so the caller asks for the pointer again. */
EMSCRIPTEN_KEEPALIVE uint8_t *gz_in(gz *g, size_t cap) {
  if (cap > g->in_cap) {
    uint8_t *grown = realloc(g->in, cap);
    if (grown == NULL) return NULL;
    g->in = grown;
    g->in_cap = cap;
  }
  return g->in;
}

EMSCRIPTEN_KEEPALIVE uint8_t *gz_out(gz *g, size_t cap) {
  if (cap > g->out_cap) {
    uint8_t *grown = realloc(g->out, cap);
    if (grown == NULL) return NULL;
    g->out = grown;
    g->out_cap = cap;
  }
  return g->out;
}

EMSCRIPTEN_KEEPALIVE size_t gz_out_len(gz *g) { return g->out_len; }
EMSCRIPTEN_KEEPALIVE uint8_t *gz_window(gz *g) { return g->window; }
EMSCRIPTEN_KEEPALIVE uint8_t *gz_point_window(gz *g) { return g->point_window; }
EMSCRIPTEN_KEEPALIVE double gz_point_value(gz *g, int which) { return g->point[which]; }
EMSCRIPTEN_KEEPALIVE double gz_plain_total(gz *g) { return (double)g->plain_total; }

/* The member's last min(WINSIZE, plain so far) bytes: the tail and what out holds of this member. */
static size_t snapshot_window(gz *g, uint8_t *dst) {
  size_t current = g->out_len - g->member_out_start;
  if (current >= WINSIZE) {
    memcpy(dst, g->out + g->out_len - WINSIZE, WINSIZE);
    return WINSIZE;
  }
  size_t from_tail = WINSIZE - current;
  if (from_tail > g->tail_len) from_tail = g->tail_len;
  memcpy(dst, g->tail + g->tail_len - from_tail, from_tail);
  memcpy(dst + from_tail, g->out + g->member_out_start, current);
  return from_tail + current;
}

/* The caller has read out; the next run writes from its start, and what the window needs moves into the tail. */
static void roll_out(gz *g) {
  if (g->out_len == 0) return;
  g->tail_len = snapshot_window(g, g->tail_next);
  uint8_t *swap = g->tail;
  g->tail = g->tail_next;
  g->tail_next = swap;
  g->out_len = 0;
  g->member_out_start = 0;
}

EMSCRIPTEN_KEEPALIVE void gz_set_input(gz *g, size_t n) {
  g->in_base += g->in_len;
  g->in_len = n;
  g->strm.next_in = g->in;
  g->strm.avail_in = (uInt)n;
}

EMSCRIPTEN_KEEPALIVE int gz_run(gz *g) {
  roll_out(g);
  for (;;) {
    if (g->member_done) {
      if (g->strm.avail_in == 0) return GZ_NEED_INPUT;
      inflateReset(&g->strm);
      g->member_done = 0;
      g->member_plain = 0;
      g->tail_len = 0;
      g->member_out_start = g->out_len;
    }
    if (g->out_len == g->out_cap) return GZ_OUT_FULL;
    uInt room = (uInt)(g->out_cap - g->out_len);
    g->strm.next_out = g->out + g->out_len;
    g->strm.avail_out = room;
    int ret = inflate(&g->strm, Z_BLOCK);
    uint64_t produced = room - g->strm.avail_out;
    g->out_len += produced;
    g->member_plain += produced;
    g->plain_total += produced;
    if (ret == Z_BUF_ERROR) return GZ_NEED_INPUT; /* room was left, so the input is what ran out */
    if (ret == Z_MEM_ERROR) return GZ_MEMORY_ERROR;
    if (ret != Z_OK && ret != Z_STREAM_END) return GZ_DATA_ERROR; /* Z_DATA_ERROR, Z_NEED_DICT */
    if (ret == Z_STREAM_END) {
      g->member_done = 1;
      continue;
    }
    /* data_type: bit 7 at a block boundary (also after the header), bit 6 in the last block, bits 0-2 the unused bits */
    int type = g->strm.data_type;
    if ((type & 128) && !(type & 64) && (!g->have_point || g->plain_total - g->last_point_plain >= g->span)) {
      int bits = type & 7;
      uint64_t next = g->in_base + (g->in_len - g->strm.avail_in);
      g->point[0] = (double)(next - (bits ? 1 : 0));
      g->point[1] = bits;
      g->point[2] = (double)g->plain_total;
      g->point[3] = (double)snapshot_window(g, g->point_window);
      g->have_point = 1;
      g->last_point_plain = g->plain_total;
      return GZ_POINT;
    }
  }
}

/* 0 when the stream ended at a member's end, GZ_TRUNCATED when it stops inside one (or holds nothing). */
EMSCRIPTEN_KEEPALIVE int gz_finish(gz *g) { return g->member_done ? 0 : GZ_TRUNCATED; }

/* Start a range at a deflate access point. A partial first byte primes the inflater when input arrives. */
EMSCRIPTEN_KEEPALIVE int gz_restart(gz *g, int bits, size_t window_length, double skip, double count) {
  z_stream *s = &g->strm;
  if (inflateReset2(s, RAW_BITS) != Z_OK) return GZ_DATA_ERROR;
  s->avail_in = 0;
  g->range_skip = (uint64_t)skip;
  g->range_remaining = (uint64_t)count;
  g->range_prime = bits;
  g->range_raw = 1;
  g->range_trailer = 0;
  g->member_done = 0;
  if (window_length > 0 && inflateSetDictionary(s, g->window, (uInt)window_length) != Z_OK) return GZ_DATA_ERROR;
  return 0;
}

static int restart_member(gz *g) {
  z_stream *s = &g->strm;
  uInt trailer = g->range_trailer < s->avail_in ? g->range_trailer : s->avail_in;
  if (trailer > 0) s->next_in += trailer;
  s->avail_in -= trailer;
  g->range_trailer -= trailer;
  if (s->avail_in == 0) return GZ_RANGE_MORE;
  if (inflateReset2(s, GZIP_BITS) != Z_OK) return GZ_DATA_ERROR;
  g->range_raw = 0;
  g->member_done = 0;
  return GZ_RANGE_OUT;
}

/* One output turn. Skipped bytes use the same buffer, but are not exposed to the caller. */
EMSCRIPTEN_KEEPALIVE int gz_restart_run(gz *g) {
  z_stream *s = &g->strm;
  g->out_len = 0;
  if (g->range_remaining == 0) return GZ_RANGE_DONE;
  if (g->range_prime > 0) {
    if (s->avail_in == 0) return GZ_RANGE_MORE;
    int bits = g->range_prime;
    int first = *s->next_in++;
    s->avail_in--;
    g->range_prime = 0;
    if (inflatePrime(s, bits, first >> (8 - bits)) != Z_OK) return GZ_DATA_ERROR;
  }
  if (g->member_done) {
    int status = restart_member(g);
    if (status != GZ_RANGE_OUT) return status;
  }
  uint64_t remaining = g->range_skip > 0 ? g->range_skip : g->range_remaining;
  uInt room = (uInt)(remaining < g->out_cap ? remaining : g->out_cap);
  s->next_out = g->out;
  s->avail_out = room;
  int ret = inflate(s, Z_NO_FLUSH);
  uint64_t produced = room - s->avail_out;
  if (g->range_skip > 0) g->range_skip -= produced;
  else {
    g->out_len = produced;
    g->range_remaining -= produced;
  }
  if (ret == Z_STREAM_END) {
    g->member_done = 1;
    g->range_trailer = g->range_raw ? 8 : 0;
  } else if (ret == Z_BUF_ERROR) return GZ_RANGE_MORE;
  else if (ret == Z_MEM_ERROR) return GZ_MEMORY_ERROR;
  else if (ret != Z_OK) return GZ_DATA_ERROR;
  return g->range_remaining == 0 ? GZ_RANGE_DONE : GZ_RANGE_OUT;
}
