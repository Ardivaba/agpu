--- Asset sources and importers (CONTRACT.md, "Asset sources and importers (v0.1)"): write only your logic.
--
--   local assets = require("agpu").assets
--   plugin.source {
--     kind = "notes",
--     items = function(session) return { assets.item("a.txt") } end,
--     fetch_item = function(session, item, into, job) ... return path end,
--   }
--
-- The SDK does the rest of the contract: handles (not-found for one it does not know), list with folders derived
-- from the items' paths, the query, the types filter and paging, describe, the shape of fetch's answer, the licence
-- object, params checks (bad-params), a missing location (unavailable), and long work: every call runs as a job, a
-- coroutine of its own. When it is quick it answers in place; when it is not (more than 1.5 s of work, measured
-- between its yields: job.progress / job.pause) it answers { pending, job }, and each poll resumes it for a while.
-- A job cannot call the editor (only the host's own coroutines can); do that before or after.
local core = require("agpu.plugin")
local ui = require("agpu.ui")
local BusError, is_bus_error = core.BusError, core.is_bus_error
local array, null = ui.array, ui.null

local M = {}

M.TYPES = array { "model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other" }
M.SOURCE_METHODS = { "open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel" }
M.IMPORTER_METHODS = { "probe", "import", "poll", "cancel" }
M.PAGE = 200                -- items per list answer when the caller gives no limit
M.QUICK = 1.5               -- seconds of work before a call answers { pending, job }
M.SLICE = 0.2               -- seconds of work a poll resumes a pending job for

local BY_TYPE = {
  model = "glb gltf fbx obj dae blend ply stl 3ds usd usda usdc usdz abc",
  texture = "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds ktx ktx2 svg",
  sound = "wav mp3 ogg flac aiff aif m4a opus",
  material = "mtl mat",
  scene = "prefab unity scene",
  shader = "glsl vert frag comp hlsl wgsl shader",
  component = "gs",
  font = "ttf otf woff woff2",
  text = "txt md json yaml yml xml csv",
}
local TYPE_OF = {}
for kind, extensions in pairs(BY_TYPE) do
  for extension in extensions:gmatch("%S+") do TYPE_OF[extension] = kind end
end

local function last_part(name) return (name:gsub("\\", "/"):match("([^/]*)$")) end
local function has_extension(base) return base:gsub("^%.+", ""):gsub("%.+$", ""):find(".", 1, true) ~= nil end

--- The format token of a file name: its extension in lower case without the dot ("bin" when it has none).
function M.format_of(name)
  local base = last_part(name)
  if not has_extension(base) then return "bin" end
  return base:match("%.([^%.]*)$"):lower()
end

--- The asset type usual for a format (png -> texture), "other" when unknown. The same table in every SDK.
function M.type_of(format)
  format = format:lower()
  return TYPE_OF[format] or TYPE_OF[format:match("([^%.]*)$")] or "other"
end

--- A licence. id: an SPDX id where one exists (CC0-1.0, CC-BY-4.0), else a name of your own. more: redistributable
-- (default true; false: the files may ship inside a built game but must not be passed on), name, url, text,
-- attribution (the line a credits list must show).
function M.license(id, more)
  more = more or {}
  local made = { id = id, redistributable = more.redistributable ~= false }
  for _, key in ipairs({ "name", "url", "text", "attribution" }) do made[key] = more[key] end
  return made
end

M.CC0 = M.license("CC0-1.0", { name = "Creative Commons Zero 1.0", url = "https://creativecommons.org/publicdomain/zero/1.0/" })

--- One item of a source. Only the id is required (stable: a path inside the pack, a GUID; never a counter). Left out
-- of `more`: format = the id's extension, type = the usual one for it, name = the id's last part without its
-- extension, path (the folder it is listed in) = the id's folder. more.depends_on, more.thumbnail = false (do not
-- ask for one), size, revision, license, and any other member (metadata, files).
function M.item(id, more)
  more = more or {}
  id = tostring(id)
  local slashed, last = id:gsub("\\", "/"), last_part(id)
  local format = more.format or M.format_of(last)
  local made = {
    id = id,
    name = more.name or (has_extension(last) and last:match("^(.*)%.[^%.]*$") or last),
    path = more.path or (slashed:find("/", 1, true) and slashed:match("^(.*)/[^/]*$") or ""),
    type = more.type or M.type_of(format),
    format = format,
  }
  for key, value in pairs(more) do
    if key == "depends_on" then made.dependsOn = array(value)
    elseif made[key] == nil then made[key] = value end
  end
  if made.revision ~= nil then made.revision = tostring(made.revision) end
  return made
end

function M.folder(path, name, count)
  return { path = path, name = name or path:match("([^/]*)$"), count = count }
end

-- ---- files (plain Lua has no stat: what io.open says) ----

local function is_dir(path)
  local file = io.open(path, "r")
  if not file then return false end
  local _, _, code = file:read(1)
  file:close()
  return code == 21                                   -- EISDIR
end

local function is_file(path)
  local file = io.open(path, "r")
  if not file then return false end
  local _, _, code = file:read(0)
  file:close()
  return code ~= 21
end

local function exists(path) return is_file(path) or is_dir(path) end

local function quote(path) return "'" .. path:gsub("'", "'\\''") .. "'" end
local function mkdirs(path) if not is_dir(path) then os.execute("mkdir -p " .. quote(path)) end end
local function dirname(path) return path:match("^(.*)/[^/]*$") or "." end
M.is_dir, M.is_file, M.mkdirs = is_dir, is_file, mkdirs

--- `path` with `.` and `..` resolved, as a list of parts; nil when it climbs above its start.
local function parts_of(path)
  local parts = {}
  for part in path:gmatch("[^/]+") do
    if part == ".." then
      if #parts == 0 then return nil end
      parts[#parts] = nil
    elseif part ~= "." then
      parts[#parts + 1] = part
    end
  end
  return parts
end

--- path (absolute, or relative to base) as a "/" path relative to base; one outside it is refused.
local function inside(base, path, what)
  local full = path:sub(1, 1) == "/" and path or (base .. "/" .. path)
  local b, f = parts_of(base), parts_of(full)
  local outside = not b or not f or #f <= #b
  if not outside then
    for i = 1, #b do if b[i] ~= f[i] then outside = true; break end end
  end
  if outside then error(BusError("plugin-error", what .. " wrote outside its folder: " .. path), 0) end
  return table.concat(f, "/", #b + 1)
end

-- ---- long work: { pending, job }, poll, cancel ----

local CANCELLED = {}                                  -- what job.check raises

local function failure(problem, missing)
  if problem == CANCELLED then return BusError("cancelled", "the job was cancelled") end
  if is_bus_error(problem) then return problem end
  if type(problem) == "table" and type(problem.code) == "string" then return BusError(problem.code, tostring(problem.message or "")) end
  local text = tostring(problem)
  if text:find("No such file or directory", 1, true) or text:find("Not a directory", 1, true) then return BusError(missing, text) end
  return BusError("plugin-error", text)
end

--- What long work is given: report with job.progress (which also lets the host breathe and checks for a cancel),
-- look at job.cancelled() (or call job.check() / job.pause()) between steps, and name the files it writes with
-- job.wrote(path) so that a cancel removes them.
local function new_job()
  local job = { id = string.format("%06x%06x", math.random(0, 0xffffff), math.random(0, 0xffffff)), _files = {} }
  function job.cancelled() return job._stop == true end
  function job.check() if job._stop then error(CANCELLED, 0) end end
  --- Give the turn back (a pending job is resumed by the next poll), then check for a cancel.
  function job.pause()
    if job._co and coroutine.running() == job._co then coroutine.yield() end
    job.check()
  end
  function job._report(done, total, message)
    job._progress = { done = done, total = total, message = message ~= "" and message or nil }
  end
  function job.progress(done, total, message)
    job._report(done, total, message)
    job.pause()
  end
  function job.wrote(path) job._files[#job._files + 1] = path; return path end
  return job
end
M.new_job = new_job

--- Runs work as coroutines: run(work) answers the result when the work finishes within `quick` seconds of its own
-- time, else { pending, job }; poll resumes it, cancel stops it at its next check.
function M.jobs(quick)
  local self = { quick = quick or M.QUICK, _jobs = {} }

  local function finish(job, ok, value, missing)
    if ok and job._stop then ok, value = false, CANCELLED end
    if ok then
      job._result = value
    else
      job._error = failure(value, missing)
      if job._error.code == "cancelled" then
        for _, path in ipairs(job._files) do os.remove(path) end   -- remove what was half written
      elseif job._error.code == "plugin-error" and job._trace then
        io.stderr:write(job._trace .. "\n")
      end
    end
    job._done = true
  end

  local function step(job, budget)
    local deadline = os.clock() + budget
    while not job._done do
      local ok, value = coroutine.resume(job._co, job)
      if coroutine.status(job._co) == "dead" then
        finish(job, ok, value, job._missing)
        break
      end
      if os.clock() >= deadline then break end
    end
  end

  local function outcome(job)
    if job._error then error(job._error, 0) end
    return job._result
  end

  function self.run(work, job, missing)
    job = job or new_job()
    job._missing = missing or "not-found"
    job._co = coroutine.create(function(j)
      local ok, value = xpcall(work, function(e)
        if e ~= CANCELLED and not is_bus_error(e) then j._trace = debug.traceback(tostring(e), 2) end
        return e
      end, j)
      if not ok then error(value, 0) end
      return value
    end)
    step(job, self.quick)
    if job._done then return outcome(job) end
    self._jobs[job.id] = job
    return { pending = true, job = job.id }
  end

  local function find(params)
    local id = type(params) == "table" and params.job or params
    local job = self._jobs[id]
    if not job then error(BusError("not-found", "unknown job " .. string.format("%q", tostring(id))), 0) end
    return job
  end

  function self.poll(params)
    local job = find(params)
    if not job._done then step(job, M.SLICE) end
    if not job._done then return { done = false, progress = job._progress } end
    self._jobs[job.id] = nil
    return { done = true, result = outcome(job) }
  end

  function self.cancel(params)
    local job = find(params)
    job._stop = true
    if not job._done then step(job, 0) end            -- resume once: it sees the cancel and removes its files
    return {}
  end

  return self
end

local function need(params, name, kind)
  local value = params[name]
  if value == nil or value == null then error(BusError("bad-params", name .. ": is missing"), 0) end
  if type(value) ~= (kind or "string") or value == "" then error(BusError("bad-params", name .. ": has the wrong type"), 0) end
  return value
end

-- ---- sources ----

--- The contract's list over a whole list of items: items and folders for the folder `path`. Folders come from the
-- items' paths, each with the number of items below it; a query matches every word in the name, at any depth.
function M.browse(items, path, query, types)
  path = (path or ""):gsub("^/+", ""):gsub("/+$", "")
  local prefix = path ~= "" and (path .. "/") or ""
  local wanted
  if types and #types > 0 then
    wanted = {}
    for _, t in ipairs(types) do wanted[t] = true end
  end
  local words = {}
  for word in (query or ""):lower():gmatch("%S+") do words[#words + 1] = word end
  local here, counts = array {}, {}
  for _, item in ipairs(items) do
    local own = item.path or ""
    if own == path or own:sub(1, #prefix) == prefix and prefix ~= "" or path == "" then
      if #words > 0 then
        local name, all = tostring(item.name or ""):lower(), not wanted or wanted[item.type]
        for _, word in ipairs(words) do all = all and name:find(word, 1, true) ~= nil end
        if all then here[#here + 1] = item end
      elseif own == path then
        if not wanted or wanted[item.type] then here[#here + 1] = item end
      else
        local first = own:sub(#prefix + 1):match("^([^/]+)")
        counts[first] = (counts[first] or 0) + 1
      end
    end
  end
  local names = {}
  for name in pairs(counts) do names[#names + 1] = name end
  table.sort(names)
  local folders = array {}
  for _, name in ipairs(names) do folders[#folders + 1] = M.folder(prefix .. name, name, counts[name]) end
  return here, folders
end

--- One page of a stable list: the cursor is the number of items already given; next is nil at the end.
function M.page(items, cursor, limit)
  local start, size = tonumber(cursor or 0), tonumber(limit or M.PAGE)
  if not start or not size then error(BusError("bad-params", "cursor / limit: not a number"), 0) end
  start, size = math.floor(start), math.floor(size)
  if start < 0 or size < 1 then error(BusError("bad-params", "cursor / limit: out of range"), 0) end
  local out = array {}
  for i = start + 1, math.min(start + size, #items) do out[#out + 1] = items[i] end
  return out, (start + size < #items) and tostring(start + size) or nil
end

local function new_session(handle, kind, location, options, cache)
  local session = { handle = handle, kind = kind, location = location, options = options, cache = cache }
  --- An option of the mount, or the default.
  function session.option(name, default)
    local value = session.options[name]
    if value == nil or value == null then return default end
    return value
  end
  --- A path inside this mount's cache folder (it survives sessions); its folders are made.
  function session.cache_file(...)
    local path = table.concat({ session.cache, ... }, "/")
    mkdirs(dirname(path))
    return path
  end
  return session
end

local function service_of_source(source) return source.service or ("source-" .. source.kind) end

local function all_items(source, session)
  if not session._items then
    if not source.items then
      error(BusError("plugin-error", ("source %s: write items(session), or list(session, path, query, types) and item(session, id)"):format(source.kind)), 0)
    end
    local found = {}
    for _, one in ipairs(source.items(session) or {}) do found[#found + 1] = one end
    table.sort(found, function(a, b)
      if (a.path or "") ~= (b.path or "") then return (a.path or "") < (b.path or "") end
      local an, bn = tostring(a.name):lower(), tostring(b.name):lower()
      if an ~= bn then return an < bn end
      return a.id < b.id
    end)
    session._index = {}
    for _, one in ipairs(found) do session._index[one.id] = one end
    session._items = found
  end
  return session._items
end

local function find_item(source, session, id)
  if source.item then return source.item(session, id) end
  all_items(source, session)
  local found = session._index[id]
  if not found then error(BusError("not-found", ("no item %q in this source"):format(tostring(id))), 0) end
  return found
end

local function copy(t)
  local out = {}
  for key, value in pairs(t) do out[key] = value end
  return setmetatable(out, getmetatable(t))
end

local function source_service(name, jobs)
  local service = { name = name, kinds = {}, sessions = {} }

  local function session_of(params)
    local handle = need(params, "handle")
    local found = service.sessions[handle]
    if not found then error(BusError("not-found", ("unknown handle %q"):format(handle)), 0) end
    return found.source, found.session
  end

  local methods = {}

  function methods.open(params, job)
    local source
    if params.kind ~= nil then source = service.kinds[params.kind]
    else
      local count, only = 0, nil
      for _, s in pairs(service.kinds) do count, only = count + 1, s end
      if count == 1 then source = only end
    end
    if not source then
      local kinds = {}
      for kind in pairs(service.kinds) do kinds[#kinds + 1] = kind end
      table.sort(kinds)
      error(BusError("bad-params", ("kind: %s offers %s, not %s"):format(name, table.concat(kinds, ", "), tostring(params.kind))), 0)
    end
    local location = need(params, "location")
    local options = params.options
    if options == nil or options == null then options = {} end
    if type(options) ~= "table" then error(BusError("bad-params", "options: an object is needed"), 0) end
    local cache = need(params, "cache")
    if not is_dir(cache) then error(BusError("bad-params", "cache: must be an existing folder"), 0) end
    local session = new_session(source.kind .. "-" .. new_job().id .. new_job().id:sub(1, 4), source.kind, location, options, cache)
    session.job = job
    local answered
    if source.open then
      answered = source.open(session)
    else
      local url = false
      for _, l in ipairs(source.locations or { "folder" }) do url = url or l == "url" end
      if not url and not exists(location) then error(BusError("unavailable", location .. " does not exist"), 0) end
    end
    session.job = nil
    if type(answered) == "table" then
      for _, key in ipairs({ "title", "revision", "license", "counts" }) do
        if answered[key] ~= nil then session[key] = answered[key] end
      end
    end
    job.check()
    service.sessions[session.handle] = { source = source, session = session }
    local result = { handle = session.handle, title = session.title or last_part((location:gsub("/+$", ""))) }
    if session.revision ~= nil then result.revision = tostring(session.revision) end
    result.license = session.license
    result.counts = session.counts
    if not result.counts and session._items then
      local by_type = {}
      for _, one in ipairs(session._items) do by_type[one.type] = (by_type[one.type] or 0) + 1 end
      result.counts = { items = #session._items, byType = by_type }
    end
    return result
  end

  function methods.list(params)
    local source, session = session_of(params)
    local path, types = params.path or "", params.types
    if type(path) ~= "string" or (types ~= nil and type(types) ~= "table") then
      error(BusError("bad-params", "path: a string, types: an array"), 0)
    end
    local query = params.query
    if query == "" or query == null then query = nil end
    path = path:gsub("^/+", ""):gsub("/+$", "")
    local items, folders
    if source.list then items, folders = source.list(session, path, query, types)
    else items, folders = M.browse(all_items(source, session), path, query, types) end
    local page, following = M.page(items or {}, params.cursor, params.limit)
    return { items = page, folders = array(folders or {}), next = following }
  end

  function methods.describe(params)
    local source, session = session_of(params)
    local found = copy(find_item(source, session, need(params, "id")))
    if source.describe then found = source.describe(session, found) end
    if found.dependsOn == nil then found.dependsOn = array {} end
    return found
  end

  function methods.thumbnail(params)
    local source, session = session_of(params)
    local found = find_item(source, session, need(params, "id"))
    local into = need(params, "into")
    if found.thumbnail == false or not source.thumbnail then return { path = null } end
    local path = source.thumbnail(session, found, tonumber(params.size) or 256, into)
    if not path then return { path = null } end
    if path:sub(1, 1) ~= "/" then path = into .. "/" .. path end
    inside(into, path, "thumbnail")
    return { path = path }
  end

  function methods.fetch(params, job)
    local source, session = session_of(params)
    local ids = need(params, "ids", "table")
    local into = need(params, "into")
    local items = {}
    for i, id in ipairs(ids) do items[i] = find_item(source, session, id) end   -- an unknown id fails before anything is written
    mkdirs(into)
    local written
    if source.fetch then
      written = source.fetch(session, items, into, job)
    elseif source.fetch_item then
      written = {}
      for done, one in ipairs(items) do
        job.progress(done - 1, #items, one.name)
        local produced = source.fetch_item(session, one, into, job)
        if type(produced) == "string" or (type(produced) == "table" and produced.path) then produced = { produced } end
        for position, entry in ipairs(produced or {}) do
          if type(entry) == "string" then entry = { path = entry } else entry = copy(entry) end
          entry.id = entry.id or one.id
          entry.role = entry.role or (position == 1 and "main" or "sidecar")
          written[#written + 1] = entry
        end
      end
    else
      error(BusError("plugin-error", ("source %s: write fetch_item(session, item, into, job)"):format(source.kind)), 0)
    end
    local files = array {}
    for _, entry in ipairs(written or {}) do
      local relative = inside(into, entry.path, "fetch")
      job.wrote(into .. "/" .. relative)
      files[#files + 1] = { id = entry.id, path = relative, format = entry.format or M.format_of(relative), role = entry.role or "main" }
    end
    return { files = files }
  end

  function methods.close(params)
    local found = params.handle and service.sessions[params.handle]
    service.sessions[params.handle or ""] = nil
    if found and found.source.close then found.source.close(found.session) end
    return {}
  end

  service.methods = {
    poll = function(params) return jobs.poll(params) end,
    cancel = function(params) return jobs.cancel(params) end,
  }
  for _, method in ipairs({ "open", "list", "describe", "thumbnail", "fetch", "close" }) do
    service.methods[method] = function(params)
      params = type(params) == "table" and params or {}
      return jobs.run(function(job) return methods[method](params, job) end, nil, method == "open" and "unavailable" or "not-found")
    end
  end
  return service
end

-- ---- importers ----

local function new_dep(data)
  local dep = { data = data, id = data.id, name = data.name, type = data.type, assets = data.assets or {}, raws = data.raw or {} }
  --- The project-relative path of its imported file of this type (nil = any), or nil.
  function dep.asset(type_name)
    for _, one in ipairs(dep.assets) do
      if type_name == nil or one.type == type_name then return one.path end
    end
  end
  --- Its fetched raw file (absolute, in the cache) with this role (default "main"), or nil.
  function dep.raw(role, format)
    for _, one in ipairs(dep.raws) do
      if (one.role or "main") == (role or "main") and (format == nil or one.format == format) then return one.path end
    end
  end
  return dep
end

--- What import is given: the contract's params as members, and helpers that build the answer.
local function new_import_job(params)
  local job = new_job()
  job.params = params
  job.importer = params.importer or ""
  job.file = params.file
  job.format = tostring(params.format or M.format_of(job.file)):lower()
  job.into = params.into
  job.target = tostring(params.target or ""):gsub("^/+", ""):gsub("/+$", "")
  job.options = type(params.options) == "table" and params.options or {}
  job.item = type(params.item) == "table" and params.item or {}
  job.source = type(params.source) == "table" and params.source or {}
  job.siblings = params.siblings or {}
  job.deps = {}
  for i, d in ipairs(params.deps or {}) do job.deps[i] = new_dep(d) end
  job.name = job.item.name or last_part(job.file):gsub("%.[^%.]*$", "")
  job.assets, job.warnings = array {}, array {}

  function job.option(name, default)
    local value = job.options[name]
    if value == nil or value == null then return default end
    return value
  end

  --- Name a produced file (absolute, or relative to into) in the answer.
  function job.asset(path, type_name, main)
    local relative = inside(job.into, path, "import")
    local kept = array {}
    for _, one in ipairs(job.assets) do if one.path ~= relative then kept[#kept + 1] = one end end
    kept[#kept + 1] = { path = relative, type = type_name, main = main and true or nil }
    job.assets = kept
  end

  --- The absolute path of a file to write: job.path(".png") is <into>/<item name>.png, job.path("textures/a.png") a
  -- name of your own. It is removed if the job is cancelled; with a type it is also named in the answer.
  function job.path(name, type_name, main)
    local relative = name:sub(1, 1) == "." and (job.name .. name) or name
    local full = job.into .. "/" .. relative
    inside(job.into, full, "import")
    mkdirs(dirname(full))
    job.wrote(full)
    if type_name then job.asset(relative, type_name, main) end
    return full
  end

  --- Write text (or bytes in a string) as job.path(name); the type defaults to the usual one for the extension.
  function job.write(name, data, type_name, main)
    local full = job.path(name, type_name or M.type_of(M.format_of("x" .. name)), main)
    local file = assert(io.open(full, "wb"))
    file:write(data)
    file:close()
    return full
  end

  function job.warn(text) job.warnings[#job.warnings + 1] = tostring(text) end

  --- How a produced file names another one: project-relative (<target>/wood.png).
  function job.target_path(relative)
    relative = relative:gsub("^/+", "")
    return job.target ~= "" and (job.target .. "/" .. relative) or relative
  end

  function job.sibling(format, role)
    for _, one in ipairs(job.siblings) do
      if (format == nil or one.format == format) and (role == nil or one.role == role) then return one.path end
    end
  end

  --- The dependency with this item id (or name, case-insensitive, or type), or nil.
  function job.dep(id, name, type_name)
    for _, one in ipairs(job.deps) do
      if (id == nil or one.id == id) and (type_name == nil or one.type == type_name)
        and (name == nil or tostring(one.name):lower() == name:lower()) then return one end
    end
  end

  return job
end

local function service_of_importer(importer) return importer.service or ("import-" .. importer.id) end

local function importer_service(name, jobs)
  local service = { name = name, importers = {} }

  local function pick(params)
    local found
    if params.importer ~= nil then found = service.importers[params.importer]
    else
      local count = 0
      for _, one in pairs(service.importers) do count, found = count + 1, one end
      if count ~= 1 then found = nil end
    end
    if not found then
      local ids = {}
      for id in pairs(service.importers) do ids[#ids + 1] = id end
      table.sort(ids)
      error(BusError("bad-params", ("importer: %s offers %s, not %s"):format(name, table.concat(ids, ", "), tostring(params.importer))), 0)
    end
    return found
  end

  local function probe(params)
    local importer = pick(params)
    local file = need(params, "file")
    if not is_file(file) then return { ok = false, reason = "no such file: " .. file } end
    local produces = importer.produces or "other"
    if not importer.probe then return { ok = true, type = produces } end
    local ok, answer, detail = pcall(importer.probe, file, tostring(params.format or M.format_of(file)):lower())
    if not ok then
      if is_bus_error(answer) and answer.code ~= "plugin-error" then error(answer, 0) end
      return { ok = false, reason = is_bus_error(answer) and answer.message or tostring(answer) }   -- a file it cannot read is a "no"
    end
    if type(answer) == "table" then return answer end
    if answer then return { ok = true, type = produces, details = detail } end
    return { ok = false, reason = detail or "not a file this importer reads" }
  end

  local function run(params)
    local importer = pick(params)
    local file, into = need(params, "file"), need(params, "into")
    if not is_file(file) then error(BusError("not-found", "no such file: " .. file), 0) end
    mkdirs(into)
    local job = new_import_job(params)
    return jobs.run(function()
      local answered = importer.import(job)
      if type(answered) == "table" and answered.assets then
        for _, one in ipairs(answered.assets) do job.asset(one.path, one.type, one.main) end
        for _, w in ipairs(answered.warnings or {}) do job.warn(w) end
      end
      if #job.assets == 0 then error(BusError("plugin-error", "importer " .. importer.id .. " produced no asset"), 0) end
      local main = false
      for _, one in ipairs(job.assets) do main = main or one.main == true end
      if not main then job.assets[1].main = true end
      return { assets = job.assets, warnings = job.warnings }
    end, job)
  end

  service.methods = {
    probe = function(params) return probe(type(params) == "table" and params or {}) end,
    import = function(params) return run(type(params) == "table" and params or {}) end,
    poll = function(params) return jobs.poll(params) end,
    cancel = function(params) return jobs.cancel(params) end,
  }
  return service
end

-- ---- registering on a plugin, and plugin.json ----

local function shared(plugin)
  plugin._assets = plugin._assets or { jobs = M.jobs(), sources = {}, source_order = {}, importers = {}, importer_order = {} }
  return plugin._assets
end

function M._register_source(plugin, source)
  if type(source) ~= "table" or type(source.kind) ~= "string" or source.kind == "" then error("plugin.source: a table with `kind` is needed", 2) end
  local state, name = shared(plugin), service_of_source(source)
  local service = state.sources[name]
  if not service then
    service = source_service(name, state.jobs)
    state.sources[name] = service
    state.source_order[#state.source_order + 1] = name
    plugin.service(name, service.methods)
  end
  service.kinds[source.kind] = source
  return source
end

function M._register_importer(plugin, importer)
  if type(importer) ~= "table" or type(importer.id) ~= "string" or type(importer.formats) ~= "table" or type(importer.import) ~= "function" then
    error("plugin.importer: a table with `id`, `formats` and `import` is needed", 2)
  end
  local state, name = shared(plugin), service_of_importer(importer)
  local service = state.importers[name]
  if not service then
    service = importer_service(name, state.jobs)
    state.importers[name] = service
    state.importer_order[#state.importer_order + 1] = name
    plugin.service(name, service.methods)
  end
  service.importers[importer.id] = importer
  return importer
end

--- How long a source's or importer's call may work before it answers { pending, job } (seconds, default 1.5).
function M.quick(plugin, seconds) shared(plugin).jobs.quick = seconds end

local function sorted_keys(t)
  local keys = {}
  for key in pairs(t) do keys[#keys + 1] = key end
  table.sort(keys)
  return keys
end

--- What plugin.json must hold for the sources and importers registered on this plugin: its provides entries
-- (services with their methods), assetSources and importers.
function M.declarations(plugin)
  local state = shared(plugin)
  local provides, sources, importers = array {}, array {}, array {}
  for _, name in ipairs(state.source_order) do
    local service = state.sources[name]
    provides[#provides + 1] = { service = name, methods = array { table.unpack(M.SOURCE_METHODS) } }
    for _, kind in ipairs(sorted_keys(service.kinds)) do
      local s = service.kinds[kind]
      sources[#sources + 1] = { kind = s.kind, title = s.title or s.kind, service = name, locations = array(s.locations or { "folder" }),
                                options = s.options and #s.options > 0 and array(s.options) or nil, conformance = s.conformance }
    end
  end
  for _, name in ipairs(state.importer_order) do
    local service = state.importers[name]
    provides[#provides + 1] = { service = name, methods = array { table.unpack(M.IMPORTER_METHODS) } }
    for _, id in ipairs(sorted_keys(service.importers)) do
      local i = service.importers[id]
      importers[#importers + 1] = { id = i.id, title = i.title or i.id, service = name, version = tostring(i.version or "1"),
                                    formats = array(i.formats), produces = i.produces or "other", priority = i.priority or 0, conformance = i.conformance }
    end
  end
  return { provides = provides, assetSources = sources, importers = importers }
end

local function show(value)
  local ok, json = pcall(require, "json")
  if ok and json.encode then return json.encode(value) end
  return tostring(value)
end

--- What plugin.json lacks or says differently from the code, one line each (empty = it matches).
function M.missing(plugin, manifest)
  manifest = manifest or plugin.manifest or {}
  local wanted, problems = M.declarations(plugin), {}
  local provided = {}
  for _, p in ipairs(manifest.provides or {}) do
    local methods = {}
    for _, m in ipairs(p.methods or {}) do methods[m] = true end
    provided[p.service] = methods
  end
  for _, entry in ipairs(wanted.provides) do
    local have = provided[entry.service]
    if not have then
      problems[#problems + 1] = '"provides" needs ' .. show(entry)
    else
      local lacking = {}
      for _, m in ipairs(entry.methods) do if not have[m] then lacking[#lacking + 1] = m end end
      if #lacking > 0 then problems[#problems + 1] = ('"provides": service %s needs the methods %s'):format(entry.service, table.concat(lacking, ", ")) end
    end
  end
  local declared = {}
  for _, s in ipairs(manifest.assetSources or {}) do declared[s.kind or ""] = s end
  for _, entry in ipairs(wanted.assetSources) do
    local have = declared[entry.kind]
    if not have then problems[#problems + 1] = '"assetSources" needs ' .. show(entry)
    elseif have.service ~= entry.service then problems[#problems + 1] = ('"assetSources": kind %s must name the service %s'):format(entry.kind, entry.service) end
  end
  declared = {}
  for _, i in ipairs(manifest.importers or {}) do declared[i.id or ""] = i end
  for _, entry in ipairs(wanted.importers) do
    local have = declared[entry.id]
    if not have then
      problems[#problems + 1] = '"importers" needs ' .. show(entry)
    else
      for _, key in ipairs({ "service", "version", "formats", "produces" }) do
        local same
        if key == "formats" then
          local a, b = {}, {}
          for _, f in ipairs(have.formats or {}) do a[#a + 1] = f end
          for _, f in ipairs(entry.formats) do b[#b + 1] = f end
          table.sort(a); table.sort(b)
          same = table.concat(a, ",") == table.concat(b, ",")
        elseif key == "version" then
          same = tostring(have.version or "1") == entry.version
        else
          same = have[key] == entry[key]
        end
        if not same then problems[#problems + 1] = ('"importers": %s must say "%s": %s'):format(entry.id, key, show(entry[key])) end
      end
    end
  end
  return problems
end

--- Print what plugin.json lacks for the registered sources and importers (the host calls this after a load).
function M.report(plugin)
  if not plugin.manifest or next(plugin.manifest) == nil then return end
  for _, line in ipairs(M.missing(plugin)) do
    io.stderr:write(("[agpu] plugin %s: plugin.json %s\n"):format(plugin.id, line))
  end
end

return M
