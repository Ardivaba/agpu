/* The Lua host's native part: what the host needs and Lua's standard library cannot do. POSIX only.
 * Build: `luarocks --tree lua_modules make agpu-host-native-0.1-1.rockspec` in hosts/lua (see README.md).
 *
 *   local native = require("agpu_host_native")
 *
 *   native.read(timeout_ms) -> string   what has arrived on stdin (at most 64 KiB), after waiting up to timeout_ms
 *                                       (-1: for as long as it takes)
 *                           -> nil      nothing arrived in that time
 *                           -> false    the other end closed the pipe
 *
 *   native.watch(co, count)             time-slice the coroutine: every `count` VM instructions, if the slice that
 *                                       began with native.begin() is used up, the coroutine yields (with no values)
 *                                       back to whoever resumed it. Where it cannot yield (inside a C function such
 *                                       as table.sort or string.gsub calling back into Lua) the fallback function
 *                                       given to native.configure is called instead.
 *   native.begin()                      a slice starts now (call right before coroutine.resume)
 *   native.configure(slice_ms, fn)      the length of a slice and the fallback function
 *   native.next_id() -> integer         1, 2, 3, ...: a counter that a time-sliced coroutine cannot be cut in half in
 *
 * Lua's io library can only block on a read, and a Lua hook cannot yield; this file is those two things.
 */
#include <errno.h>
#include <poll.h>
#include <time.h>
#include <unistd.h>

#include "lua.h"
#include "lauxlib.h"

static double slice_start = 0;
static double slice_seconds = 0.02;
static int fallback = LUA_NOREF;
static lua_Integer last_id = 0;

static double now(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (double)t.tv_sec + (double)t.tv_nsec * 1e-9;
}

static int native_read(lua_State *L) {
  int timeout = (int)luaL_optinteger(L, 1, -1);
  struct pollfd waiting = { 0, POLLIN, 0 };
  int ready = poll(&waiting, 1, timeout);
  if (ready == 0 || (ready < 0 && errno == EINTR)) {
    lua_pushnil(L);
    return 1;
  }
  if (ready < 0) {
    lua_pushboolean(L, 0);
    return 1;
  }
  static char buffer[65536];
  ssize_t count = read(0, buffer, sizeof buffer);
  if (count > 0) {
    lua_pushlstring(L, buffer, (size_t)count);
  } else if (count < 0 && (errno == EINTR || errno == EAGAIN)) {
    lua_pushnil(L);
  } else {
    lua_pushboolean(L, 0);
  }
  return 1;
}

static void slice_hook(lua_State *L, lua_Debug *ar) {
  (void)ar;
  if (now() - slice_start < slice_seconds) return;
  if (lua_isyieldable(L)) {
    lua_yield(L, 0);            /* allowed from a count hook, with no values: the coroutine resumes where it was */
    return;
  }
  slice_start = now();
  if (fallback != LUA_NOREF) {
    lua_rawgeti(L, LUA_REGISTRYINDEX, fallback);
    if (lua_pcall(L, 0, 0, 0) != LUA_OK) lua_pop(L, 1);
  }
}

static int native_watch(lua_State *L) {
  lua_State *co = lua_tothread(L, 1);
  luaL_argcheck(L, co != NULL, 1, "coroutine expected");
  lua_sethook(co, slice_hook, LUA_MASKCOUNT, (int)luaL_optinteger(L, 2, 1000));
  return 0;
}

static int native_begin(lua_State *L) {
  (void)L;
  slice_start = now();
  return 0;
}

static int native_configure(lua_State *L) {
  slice_seconds = (double)luaL_checknumber(L, 1) / 1000.0;
  if (!lua_isnoneornil(L, 2)) {
    luaL_checktype(L, 2, LUA_TFUNCTION);
    if (fallback != LUA_NOREF) luaL_unref(L, LUA_REGISTRYINDEX, fallback);
    lua_pushvalue(L, 2);
    fallback = luaL_ref(L, LUA_REGISTRYINDEX);
  }
  return 0;
}

static int native_next_id(lua_State *L) {
  lua_pushinteger(L, ++last_id);
  return 1;
}

static const luaL_Reg functions[] = {
  { "read", native_read },
  { "watch", native_watch },
  { "begin", native_begin },
  { "configure", native_configure },
  { "next_id", native_next_id },
  { NULL, NULL },
};

int luaopen_agpu_host_native(lua_State *L) {
  luaL_newlib(L, functions);
  return 1;
}
