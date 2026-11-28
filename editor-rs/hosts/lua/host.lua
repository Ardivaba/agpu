-- The Lua extension host of the A&GPU editor: one process for every Lua plugin of a project.
--
--   lua host.lua            (started by the editor; bus protocol v0 on stdin/stdout, logs on stderr)
--
-- Lua 5.4 or newer. How it works:
--
-- * Every request of the editor runs in its own coroutine. A plugin that calls the editor yields there until the
--   answer arrives; the main loop goes on reading meanwhile, so the answer may well involve a call back into this
--   host (plugin A calling a service of plugin B in the same process).
-- * `host.ping` is answered by the reader itself, and plugin code is time-sliced: with the small C module beside
--   this file (native/, built with `luarocks make`, see README.md) a coroutine that has computed for 20 ms is made to
--   yield from a count hook, the host reads and serves what has arrived (pings, the other plugins) and then lets it
--   continue. Each plugin still runs one piece of its code at a time: while one of its handlers is cut off in the
--   middle, the plugin's other calls wait. Without the module the host works the same, minus the slicing: a ping and
--   the other plugins wait for the running plugin code to return or to call the editor.
-- * A plugin is the file named by `entry` in its plugin.json, run in a fresh environment on load and on
--   `plugin.reload`; `require` of the plugin's own modules is fresh with it. If the new chunk fails to compile or
--   raises, the old plugin object stays and keeps answering.
-- * Rocks come from a local tree: `<plugin>/lua_modules` and `<folder holding the plugins>/lua_modules` (that is
--   `<project>/Editor/lua/lua_modules`), made with `luarocks --tree lua_modules ...`.

local version = tonumber(_VERSION:match("(%d+%.%d+)")) or 0
if version < 5.4 then
  io.stderr:write("agpu lua host: Lua 5.4 or newer is needed, this is " .. _VERSION .. "\n")
  os.exit(1)
end

local HERE = (arg and arg[0] or "host.lua"):match("^(.*)[/\\][^/\\]*$") or "."
local VERSION = _VERSION:match("(%d+%.%d+)")
local SDK = os.getenv("AGPU_LUA_SDK") or (HERE .. "/../../sdk/lua")
local PROTOCOL = 0
local PROJECT = nil                 -- the open project's folder: host.init's project, else AGPU_PROJECT

local function add_tree(tree, seen)
  if seen[tree] then return end
  seen[tree] = true
  package.path = tree .. "/share/lua/" .. VERSION .. "/?.lua;" .. tree .. "/share/lua/" .. VERSION .. "/?/init.lua;" .. package.path
  package.cpath = tree .. "/lib/lua/" .. VERSION .. "/?.so;" .. package.cpath
end
local trees = {}

package.path = HERE .. "/?.lua;" .. SDK .. "/?.lua;" .. SDK .. "/?/init.lua;" .. package.path
add_tree(HERE .. "/lua_modules", trees)

local json = require("json")
local found, agpu = pcall(require, "agpu")
if not found then
  io.stderr:write("agpu lua host: cannot load the agpu SDK (expected in sdk/lua beside hosts/, or set AGPU_LUA_SDK): " .. tostring(agpu) .. "\n")
  os.exit(1)
end
local core = require("agpu.plugin")
local BusError, is_bus_error = core.BusError, core.is_bus_error
local has_native, native = pcall(require, "agpu_host_native")
if not has_native or os.getenv("AGPU_LUA_NO_NATIVE") then native = nil end

-- ---- framing: the only functions that know how messages travel (v0: one JSON object per line) ----

local wire = io.stdout
io.output(io.stderr)                -- io.write of a plugin goes to the log, never to the wire

local function log(text)
  io.stderr:write("[lua host] " .. tostring(text) .. "\n")
  io.stderr:flush()
end

function print(...)                 -- so does print
  local parts = {}
  for i = 1, select("#", ...) do parts[i] = tostring((select(i, ...))) end
  io.stderr:write(table.concat(parts, "\t") .. "\n")
  io.stderr:flush()
end

local function write_message(message)
  wire:write(json.encode(message), "\n")
  wire:flush()
end

local inbox, buffer, ended = {}, "", false

-- One complete line from the editor. Pings (and shutdown) are answered right here, wherever the reader runs.
local function accept(line)
  local ok, message = pcall(json.decode, line)
  if not ok or type(message) ~= "table" then
    log("dropped a malformed message: " .. tostring(message))
  elseif message.method == "host.ping" then
    write_message({ id = message.id, result = json.object() })
  elseif message.method == "host.shutdown" then
    write_message({ id = message.id, result = json.object() })
    io.stderr:flush()
    os.exit(0)
  else
    inbox[#inbox + 1] = message
  end
end

-- Read what has arrived (native module): wait up to `timeout` ms, -1 for as long as it takes.
local function pump(timeout)
  local chunk = native.read(timeout)
  if chunk == nil then return end
  if chunk == false then ended = true return end
  buffer = buffer .. chunk
  while true do
    local newline = buffer:find("\n", 1, true)
    if not newline then break end
    local line = buffer:sub(1, newline - 1)
    buffer = buffer:sub(newline + 1)
    if line:find("%S") then accept(line) end
  end
end

--- The next message from the editor, or nil when the editor is gone.
local function read_message()
  while true do
    if #inbox > 0 then return table.remove(inbox, 1) end
    if ended then return nil end
    if native then
      pump(-1)
    else
      local line = io.stdin:read("L")
      if not line then ended = true elseif line:find("%S") then accept(line) end
    end
  end
end

-- Where a time-sliced coroutine cannot yield (it is inside table.sort, string.gsub, ...), the native hook calls
-- this instead, so pings are answered there too.
if native then
  native.configure(tonumber(os.getenv("AGPU_LUA_SLICE_MS")) or 20, function()
    if not ended then pump(0) end
  end)
end

-- ---- requests to the editor ----

local last_id, pending = 0, {}
local serving = setmetatable({}, { __mode = "k" })      -- the coroutines this host started -> their plugin's record (or true)
local WAITING = {}                                      -- what a coroutine yields while it waits for the editor

local function next_id()
  if native then return native.next_id() end           -- one call: a time slice cannot end inside it
  last_id = last_id + 1
  return last_id
end

local transport = {}

function transport.request(method, params)
  local co = coroutine.running()
  if not serving[co] then
    error(BusError("unavailable", "the editor can only be called from a handler the host started, not from a coroutine of the plugin's own"), 0)
  end
  local id = next_id()
  pending[id] = co
  write_message({ id = id, method = method, params = params })
  local answer = coroutine.yield(WAITING)
  if answer.error then
    local e = type(answer.error) == "table" and answer.error or { message = tostring(answer.error) }
    error(BusError(tostring(e.code or "plugin-error"), tostring(e.message or "")), 0)
  end
  return answer.result
end

function transport.notify(method, params)
  write_message({ method = method, params = params })
end

-- ---- plugins ----

local plugins = {}                  -- id -> { id, dir, manifest, plugin, subscribed, held, queue }

--- Compile a file of a plugin under a short name ("hello-lua/main.lua"), so errors read well in the editor.
local function compile(record, path, env)
  local file, problem = io.open(path, "rb")
  if not file then return nil, problem end
  local source = file:read("a")
  file:close()
  local name = path
  if path:sub(1, #record.dir + 1) == record.dir .. "/" then name = record.id .. "/" .. path:sub(#record.dir + 2) end
  return load(source, "@" .. name, "t", env)
end

local plugin_io = setmetatable({ stdout = io.stderr }, { __index = io })

--- Run the plugin's entry file in a fresh environment. Returns the plugin object, or nil and the error text.
local function load_plugin(record)
  local entry = record.dir .. "/" .. (record.manifest.entry or "main.lua")
  local created
  local env = setmetatable({}, { __index = _G })
  local loaded = {}
  local facade = setmetatable({
    plugin = function(id)
      created = core.new(id or record.id, record.manifest, record.dir, PROJECT)
      created._bind(transport)
      return created
    end,
  }, { __index = agpu })
  env._G = env
  env.io = plugin_io
  env.require = function(name)
    if name == "agpu" then return facade end
    if loaded[name] ~= nil then return loaded[name] end
    local path = package.searchpath(name, record.dir .. "/?.lua;" .. record.dir .. "/?/init.lua")
    if not path then return require(name) end       -- a rock, or the standard library
    local chunk, problem = compile(record, path, env)   -- one of the plugin's own modules: fresh with every load
    if not chunk then error(problem, 0) end
    local value = chunk(name, path)
    if value == nil then value = true end
    loaded[name] = value
    return value
  end
  local chunk, problem = compile(record, entry, env)
  if not chunk then return nil, problem end
  local trace
  local ok, returned = xpcall(chunk, function(e)
    trace = debug.traceback(tostring(e), 2)
    return e
  end)
  if not ok then return nil, tostring(returned), trace end
  if type(returned) == "table" and type(returned._handle) == "function" then created = returned end
  if not created then
    return nil, (record.manifest.entry or "main.lua") .. " does not create a plugin: start it with `local plugin = require(\"agpu\").plugin()`"
  end
  return created
end

--- Load the record's code and put it in service. Returns nil or the error text; on an error the record is as before.
local function install(record)
  local parent = record.dir:match("^(.*)/[^/]+/?$")
  add_tree(record.dir .. "/lua_modules", trees)
  if parent then add_tree(parent .. "/lua_modules", trees) end
  local plugin, problem, trace = load_plugin(record)
  if not plugin then
    log("plugin " .. record.id .. " failed to load:\n" .. (trace or problem))
    return problem
  end
  record.plugin = plugin
  if plugin._loaded then plugin._loaded() end      -- what plugin.json lacks for the sources and importers goes to the log
  return nil
end

local function subscribe(record)
  for _, topic in ipairs(record.plugin._topics()) do
    if not record.subscribed[topic] then
      local ok, problem = pcall(transport.request, "bus.subscribe", { plugin = record.id, topic = topic })
      if ok then record.subscribed[topic] = true
      else log("plugin " .. record.id .. " could not subscribe to " .. topic .. ": " .. tostring(problem)) end
    end
  end
end

-- ---- the editor's requests ----

local function host_init(params)
  if (params.protocol or PROTOCOL) ~= PROTOCOL then
    error(BusError("bad-params", "this host speaks bus protocol " .. PROTOCOL .. ", the editor asked for " .. tostring(params.protocol)), 0)
  end
  local project = type(params.project) == "string" and params.project ~= "" and params.project or os.getenv("AGPU_PROJECT")
  PROJECT = project
  if project then add_tree(project .. "/Editor/lua/lua_modules", trees) end
  local report = json.array()
  for _, listed in ipairs(params.plugins or {}) do
    local record = { id = listed.id, dir = (listed.dir:gsub("/+$", "")), manifest = listed.manifest or {}, subscribed = {}, queue = {} }
    plugins[record.id] = record
    local problem = install(record)
    report[#report + 1] = problem and { id = record.id, ok = false, error = problem } or { id = record.id, ok = true }
  end
  return { runtime = "lua " .. (_VERSION:match("[%d%.]+") or "?"), sdk = agpu.VERSION, plugins = report }
end

local function handle(method, params)
  if method == "host.init" then return host_init(params) end
  if type(method) ~= "string" or not method:find("^plugin%.") then error(BusError("unknown-method", tostring(method)), 0) end
  local record = plugins[params.plugin]
  if not record then error(BusError("not-found", ("no plugin %q in the lua host"):format(tostring(params.plugin))), 0) end
  if method == "plugin.reload" then
    local problem = install(record)
    if problem then return { ok = false, error = problem } end
    return { ok = true }
  end
  if not record.plugin then error(BusError("unavailable", "plugin " .. record.id .. " did not load"), 0) end
  return record.plugin._handle(method, params)
end

--- One request or notification of the editor, in its own coroutine.
local function serve(message)
  local id, method, params = message.id, message.method, message.params
  if type(params) ~= "table" then params = {} end
  local trace
  local ok, result = xpcall(handle, function(e)
    if not is_bus_error(e) then trace = debug.traceback(tostring(e), 2) end
    return e
  end, method, params)
  local answer
  if ok then
    if result == nil then result = json.null end
    answer = { id = id, result = result }
    local encodes, problem = pcall(json.encode, answer)     -- a function or a loop in what the plugin returned
    if not encodes then
      ok, result = false, tostring(problem)
    end
  end
  if not ok then
    if is_bus_error(result) then
      answer = { id = id, error = { code = result.code, message = result.message } }
      if id == nil then log(tostring(method) .. ": " .. tostring(result)) end
    else                              -- the plugin raised: its problem, never the host's
      local text = tostring(result)
      log("plugin " .. tostring(params.plugin or "?") .. " raised in " .. tostring(method) .. ":\n" .. (trace or text))
      answer = { id = id, error = { code = "plugin-error", message = text } }
    end
  end
  if id ~= nil then write_message(answer) end
  if ok and method == "host.init" then
    for _, record in pairs(plugins) do
      if record.plugin then subscribe(record) end
    end
  elseif ok and method == "plugin.reload" and result.ok then
    subscribe(plugins[params.plugin])
  end
end

-- ---- scheduling ----

local runnable = {}                 -- coroutines whose time slice ended, in the order they were cut off

--- Resume a coroutine of the host and see how it stopped: done, waiting for the editor, or cut off by its slice.
local run

local function drain(record)
  while not record.held and #record.queue > 0 do
    local item = table.remove(record.queue, 1)
    run(item.co, item.arg)
  end
end

function run(co, arg)
  local record = serving[co]
  if record == true then record = nil end
  if native then native.begin() end
  local ok, how = coroutine.resume(co, arg)
  if not ok then log("internal error: " .. debug.traceback(co, tostring(how))) end
  if ok and coroutine.status(co) == "suspended" and how ~= WAITING then
    if record then record.held = co end     -- cut off in the middle: its plugin runs nothing else until it is through
    runnable[#runnable + 1] = co
  elseif record and record.held == co then
    record.held = nil
    drain(record)
  end
end

--- Run now, or after the coroutine that holds the plugin (one piece of a plugin's code at a time).
local function schedule(co, arg)
  local record = serving[co]
  if record ~= true and record.held and record.held ~= co then
    record.queue[#record.queue + 1] = { co = co, arg = arg }
  else
    run(co, arg)
  end
end

local function dispatch(message)
  if message.method == nil then             -- an answer to one of our requests
    local co = pending[message.id]
    if co then
      pending[message.id] = nil
      schedule(co, message)
    else
      log("an answer nobody waits for: id " .. tostring(message.id))
    end
  else
    local co = coroutine.create(serve)
    local params = message.params
    serving[co] = type(params) == "table" and plugins[params.plugin] or true
    if native then native.watch(co, 1000) end
    schedule(co, message)
  end
end

if not native then
  log("note: the native module is not built (see hosts/lua/README.md): pings and other plugins wait while plugin code computes")
end

while true do
  if #runnable > 0 then                     -- somebody was cut off: serve what has arrived, then let it continue
    pump(0)
    while #inbox > 0 do dispatch(table.remove(inbox, 1)) end
    run(table.remove(runnable, 1))
  else
    local message = read_message()
    if not message then os.exit(0) end      -- the editor is gone
    dispatch(message)
  end
end
