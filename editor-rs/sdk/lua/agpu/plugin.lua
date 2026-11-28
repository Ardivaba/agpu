--- The plugin object, its state and the editor client. No I/O here: the host binds a transport to each plugin.
local ui = require("agpu.ui")

local M = { VERSION = "0.2.0" }

-- The editor's own topics (plugin.subscribe); plugin topics are anything containing a "/".
M.SCENE_CHANGED = "scene.changed"           -- { entity, plugin, what }
M.SELECTION_CHANGED = "selection.changed"   -- { entities }
M.SCENE_SAVED = "scene.saved"               -- { path, plugin? }
M.ASSETS_CHANGED = "assets.changed"         -- { changes = { { path, kind } }, total }
M.ASSETS_PROGRESS = "assets/progress"       -- { op, source, item?, stage, done, total, message? } (the registry's)

local BusError = {}
BusError.__index = BusError
BusError.__tostring = function(e) return e.message ~= "" and (e.code .. ": " .. e.message) or e.code end

--- An error answer from the editor or from another plugin: a table with `code` (one of the protocol's error codes:
-- unknown-method, bad-params, not-found, denied, plugin-error, timeout, unavailable, cancelled) and `message`.
-- Raise one with error(agpu.BusError("not-found", "...")); catch with pcall and look at err.code.
function M.BusError(code, message)
  return setmetatable({ code = code, message = message or "" }, BusError)
end

function M.is_bus_error(value) return getmetatable(value) == BusError end

local function new_state(defaults)
  local data = {}
  for key, value in pairs(defaults or {}) do data[key] = value end
  local meta = { data = data, dirty = false }
  meta.__index = data
  meta.__newindex = function(_, key, value) data[key] = value; meta.dirty = true end
  return setmetatable({}, meta), meta
end

local function join(...)
  local parts = {}
  for i = 1, select("#", ...) do parts[i] = tostring((select(i, ...))) end
  return table.concat(parts, " ")
end

local function argument(value)
  if type(value) == "boolean" then return value and "true" or "false" end
  if type(value) == "number" and math.type(value) == "float" and value == math.floor(value) and value == value
    and math.abs(value) < 2^53 then return tostring(math.tointeger(value)) end
  return tostring(value)
end

--- A component of an entity: its index in the entity's list (a number) or its type (a string) with `ordinal`
-- (which instance of that type, 0 = the first).
local function component_params(params, component, ordinal)
  if math.type(component) == "integer" or (type(component) == "number" and component == math.floor(component)) then
    params.index = math.tointeger(component)
  elseif type(component) == "string" then
    params.type = component
    if ordinal and ordinal ~= 0 then params.ordinal = ordinal end
  else
    error(M.BusError("bad-params", "component: an index (number) or a type name (string), got " .. tostring(component)), 0)
  end
  return params
end

--- Create a plugin. Plugin code does not call this: `agpu.plugin()` does, with what the host knows.
function M.new(id, manifest, dir, project)
  local plugin = { id = id, manifest = manifest or {}, dir = dir, project = project or os.getenv("AGPU_PROJECT") }
  if plugin.project == "" then plugin.project = nil end
  --- The library this plugin came with (its id on the bus is <library>/<local id>), or nil for the project's own.
  plugin.library = id:match("^(.*)/[^/]*$")
  --- The id as plugin.json says it, without the library.
  plugin.local_id = id:match("([^/]*)$")
  local transport
  local views, view_order, inline, handlers, commands, services, subscriptions = {}, {}, {}, {}, {}, {}, {}
  local state_meta, save, restore

  -- ---- the editor: plugin.editor ----

  local editor = {}
  plugin.editor = editor

  local function stamped(params)
    local sent = {}
    for key, value in pairs(params or {}) do sent[key] = value end
    sent.plugin = plugin.id
    return sent
  end

  --- Any editor method by name (for methods newer than this SDK). Waits for the answer; raises a BusError.
  function editor.request(method, params)
    if not transport then error(M.BusError("unavailable", "the plugin is not connected to an editor"), 0) end
    return transport.request(method, stamped(params))
  end

  function editor.notify(method, params)
    if transport then transport.notify(method, stamped(params)) end
  end

  editor.log = {
    info = function(...) editor.notify("log.write", { level = "info", text = join(...) }) end,
    warn = function(...) editor.notify("log.write", { level = "warn", text = join(...) }) end,
    error = function(...) editor.notify("log.write", { level = "error", text = join(...) }) end,
  }

  --- Needs the `scene.read` capability (`scene.write` for `set`) in plugin.json.
  editor.scene = {
    --- { { id =, name =, components = { "Spinner", ... } }, ... }
    entities = function() return editor.request("scene.entities").entities end,
    --- { id =, name =, position = { x, y, z }, components = { Spinner = { Speed = 120 } } }
    get = function(entity) return editor.request("scene.get", { entity = entity }) end,
    --- One undoable step: editor.scene.set(id, { name = "Cube" }) or { position = {0, 1, 0} } or
    -- { component = "Spinner", field = "Speed", value = 90 }
    set = function(entity, change)
      local params = { entity = entity }
      for key, value in pairs(change or {}) do params[key] = value end
      if params.position then params.position = ui.array(params.position) end
      editor.request("scene.set", params)
    end,

    -- ---- v0.1: every write is one undo step, applies to the running game and stays unsaved until save() ----

    --- Every component of an entity, in order:
    -- { { index, type, ordinal, enabled, title, runs = "GPU" | "CPU" | "Mixed" | "?", values = { ... } }, ... }
    components = function(entity) return editor.request("scene.components", { entity = entity }).components end,
    --- Every component type of the project: { { type, title, category, runs, description, file, events, fields }, ... }
    component_types = function() return editor.request("scene.componentTypes").types end,
    --- Returns the new component's index. values and index are optional.
    add_component = function(entity, type_name, values, index)
      local params = { entity = entity, type = type_name }
      if values and next(values) then params.values = values end
      if index then params.index = index end
      return editor.request("scene.addComponent", params).index
    end,
    --- component: the index (a number), or the type (a string) with ordinal.
    remove_component = function(entity, component, ordinal)
      editor.request("scene.removeComponent", component_params({ entity = entity }, component, ordinal))
    end,
    --- set_component(3, "Spinner", "Speed", 480), or several at once: set_component(3, 0, { Speed = 1, enabled = false }).
    -- The field "enabled" turns the component on / off. The ordinal of a type is the 5th argument.
    set_component = function(entity, component, field, value, ordinal)
      local params = component_params({ entity = entity }, component, ordinal)
      if type(field) == "table" then params.values = field else params.field, params.value = field, value end
      editor.request("scene.setComponent", params)
    end,
    move_component = function(entity, index, to)
      editor.request("scene.moveComponent", { entity = entity, index = index, to = to })
    end,
    --- Returns the new entity's id. entity: { name, mesh, material, position, rotation, scale, components }
    create_entity = function(entity)
      local params = {}
      for key, value in pairs(entity or {}) do params[key] = value end
      for _, key in ipairs({ "position", "rotation", "scale", "components" }) do
        if params[key] then params[key] = ui.array(params[key]) end
      end
      return editor.request("scene.createEntity", params).id
    end,
    --- One entity id, or a list of them.
    delete_entity = function(entity)
      if type(entity) == "table" then
        editor.request("scene.deleteEntity", { entities = ui.array(entity) })
      else
        editor.request("scene.deleteEntity", { entity = entity })
      end
    end,
    --- Returns the copy's id.
    duplicate_entity = function(entity) return editor.request("scene.duplicateEntity", { entity = entity }).id end,
    --- Writes the scene file: { saved = bool, path = ... }
    save = function() return editor.request("scene.save") end,
    --- { dirty = bool, unsavedEdits = n, readOnly = bool }
    is_dirty = function() return editor.request("scene.isDirty") end,
  }

  --- The project's files as the asset browser sees them (capability assets.read).
  editor.assets = {
    --- query: { type, folder, query, limit, hidden }; returns { assets = { { path, name, type, size, modified, usedBy } }, total }
    list = function(query) return editor.request("assets.list", query or {}) end,
    --- One asset by its project-relative path; not-found otherwise.
    get = function(path) return editor.request("assets.get", { path = path }) end,
  }

  editor.selection = {
    get = function() return editor.request("selection.get").entities end,
    set = function(entities) editor.request("selection.set", { entities = ui.array(entities) }) end,
  }

  editor.commands = {
    --- A plugin's command, or one of the editor's own with its arguments after the id:
    -- run("component.set", 2, "Spinner", "Speed", 480) is run("component.set 2 Spinner Speed 480").
    run = function(command, ...)
      local parts = { command }
      for i = 1, select("#", ...) do parts[#parts + 1] = argument((select(i, ...))) end
      editor.request("commands.run", { command = table.concat(parts, " ") })
    end,
  }

  --- Call a service of another plugin, in any language (it must be listed in `uses` in plugin.json):
  -- editor.call("echo-dotnet", "shout", { text = "hi" }).text
  function editor.call(service, method, params)
    return editor.request("bus.call", { service = service, method = method, params = params or {} })
  end

  --- Call a method of another plugin that may answer { pending = true, job } (an asset source's fetch, an importer's
  -- import) and wait for its result as the registry does: poll until it is done. With `job` (the job this code runs
  -- in) the other side's progress is passed on and a cancel is forwarded. Lua has no timer in the host's loop: the
  -- polls follow each other as the editor answers them (at most `timeout` seconds, default 600).
  function editor.call_job(service, method, params, job, timeout)
    local answer = editor.call(service, method, params)
    if type(answer) ~= "table" or answer.pending ~= true then return answer end
    local theirs, started = answer.job, os.time()
    while true do
      local stop
      if job and job.cancelled() then stop = M.BusError("cancelled", "the job was cancelled")
      elseif os.time() - started > (timeout or 600) then stop = M.BusError("timeout", service .. "." .. method .. " did not finish in time") end
      if stop then
        pcall(editor.call, service, "cancel", { job = theirs })
        error(stop, 0)
      end
      local polled = editor.call(service, "poll", { job = theirs })
      if polled.done then return polled.result end
      if job and type(polled.progress) == "table" then
        job._report(polled.progress.done or 0, polled.progress.total or 0, polled.progress.message)
      end
    end
  end

  function editor.publish(topic, data)
    editor.notify("bus.publish", { topic = topic, data = data })
  end

  function editor.subscribe(topic, handler)
    plugin.subscribe(topic, handler)
    editor.request("bus.subscribe", { topic = topic })
  end

  --- Ask the editor to render a view again (all of the plugin's views without an argument).
  function editor.invalidate(view)
    if view then
      editor.notify("ui.invalidate", { view = view })
    else
      for _, id in ipairs(view_order) do editor.notify("ui.invalidate", { view = id }) end
    end
  end

  -- ---- what a plugin author registers ----

  --- local state = plugin.state { count = 0 }: saved before a hot reload and restored after it, automatically.
  -- Assigning a member marks the plugin's views for a re-render.
  function plugin.state(defaults)
    local state
    state, state_meta = new_state(defaults)
    return state
  end

  --- A view listed in plugin.json: a function that returns the view's tree.
  function plugin.view(id, render)
    if not views[id] then view_order[#view_order + 1] = id end
    views[id] = render
  end

  --- Handle the events of the node with that id (any kind, or only `kind`). The handler gets the event's value.
  function plugin.on(node_id, handler, kind)
    handlers[node_id .. "\n" .. (kind or "")] = handler
  end

  --- A command listed in plugin.json.
  function plugin.command(id, run) commands[id] = run end

  --- Provide a service to every plugin on the bus (list it in `provides` in plugin.json):
  -- plugin.service("echo", { shout = function(params) return { text = params.text:upper() } end })
  function plugin.service(name, methods)
    services[name] = services[name] or {}
    for key, fn in pairs(methods) do services[name][key] = fn end
  end

  --- Listen to a topic: "scene.changed", "selection.changed", or a plugin's own ("my-plugin/something").
  function plugin.subscribe(topic, handler)
    subscriptions[topic] = subscriptions[topic] or {}
    table.insert(subscriptions[topic], handler)
  end

  -- ---- where the plugin lives ----

  --- A project-relative path made absolute (an absolute one is returned as it is).
  function plugin.project_path(...)
    local path = table.concat({ ... }, "/")
    if path:sub(1, 1) == "/" or not plugin.project then return path end
    return plugin.project .. "/" .. path
  end

  --- A folder of this plugin's own inside the project, <project>/.sgpu/plugins/<plugin id>/ (made on first use,
  -- ignored by version control, safe to delete): for files too big for a message, downloads, indexes.
  function plugin.cache_dir()
    local base = plugin.project or ((os.getenv("HOME") or ".") .. "/.cache/agpu/detached")
    local path = base .. "/.sgpu/plugins"
    for part in (plugin.id .. "/"):gmatch("([^/]*)/") do
      local safe = part:gsub("[^%w%._%-]", "_")
      path = path .. "/" .. (safe ~= "" and safe or "_")
    end
    os.execute("mkdir -p '" .. path:gsub("'", "'\\''") .. "'")
    return path
  end

  --- Offer an asset source kind: a table with `kind` and the hooks (see agpu.assets).
  function plugin.source(source) return require("agpu.assets")._register_source(plugin, source) end

  --- Offer an importer: a table with `id`, `formats` and `import` (see agpu.assets).
  function plugin.importer(importer) return require("agpu.assets")._register_importer(plugin, importer) end

  --- Return any JSON value to keep across a hot reload (instead of plugin.state).
  function plugin.save_state(fn) save = fn end
  --- Receives what save_state returned.
  function plugin.restore_state(fn) restore = fn end

  -- ---- what the host calls ----

  function plugin._bind(to) transport = to end

  --- The host calls this once the plugin's code has loaded: what plugin.json lacks goes to the log.
  function plugin._loaded()
    if plugin._assets then require("agpu.assets").report(plugin) end
  end

  function plugin._topics()
    local topics = {}
    for topic in pairs(subscriptions) do topics[#topics + 1] = topic end
    table.sort(topics)
    return topics
  end

  local function collect(tree, into)
    local meta = getmetatable(tree)
    local found = meta and meta[ui._HANDLERS]
    if found and tree.id then
      for kind, fn in pairs(found) do into[tree.id .. "\n" .. kind] = fn end
    end
    for _, key in ipairs({ "header", "children" }) do            -- a section's header holds nodes too
      for _, child in ipairs(tree[key] or {}) do
        if type(child) == "table" then collect(child, into) end
      end
    end
  end

  local function render(view)
    local fn = views[view]
    if not fn then error(M.BusError("not-found", ("plugin %s has no view %q"):format(plugin.id, tostring(view))), 0) end
    local tree = fn(editor)
    if type(tree) ~= "table" or type(tree.t) ~= "string" then
      error(("view %q must return a ui node"):format(view), 0)
    end
    inline[view] = {}
    collect(tree, inline[view])
    return tree
  end

  local function clean()
    if state_meta then state_meta.dirty = false end
  end

  --- The protocol's `plugin.*` methods.
  function plugin._handle(method, params)
    if method == "plugin.render" then
      return { tree = render(params.view) }
    elseif method == "plugin.saveState" then
      if save then return { state = save() } end
      if not state_meta then return {} end
      local copy = {}
      for key, value in pairs(state_meta.data) do copy[key] = value end
      return { state = copy }
    elseif method == "plugin.restoreState" then
      if restore then
        restore(params.state)
      elseif state_meta and type(params.state) == "table" then
        for key, value in pairs(params.state) do state_meta.data[key] = value end
      end
      clean()
      return {}
    end
    clean()
    local result, skip = {}, nil
    if method == "plugin.event" then
      skip = params.view
      if views[params.view] and not inline[params.view] then render(params.view) end   -- fresh code: learn its inline handlers
      local key = tostring(params.id) .. "\n"
      local handler = (inline[params.view] or {})[key .. tostring(params.kind)] or handlers[key .. tostring(params.kind)] or handlers[key]
      if handler then handler(params.value) end
    elseif method == "plugin.command" then
      local run = commands[params.command]
      if not run then error(M.BusError("not-found", ("plugin %s has no command %q"):format(plugin.id, tostring(params.command))), 0) end
      run()
    elseif method == "plugin.call" then
      local service = services[params.service]
      if not service then error(M.BusError("not-found", ("plugin %s does not provide %q"):format(plugin.id, tostring(params.service))), 0) end
      local fn = service[params.method]
      if not fn then error(M.BusError("unknown-method", ("%s has no method %q"):format(params.service, tostring(params.method))), 0) end
      result = fn(params.params or {})
    elseif method == "plugin.notify" then
      for _, fn in ipairs(subscriptions[params.topic] or {}) do fn(params.data) end
      result = nil
    else
      error(M.BusError("unknown-method", method), 0)
    end
    if state_meta and state_meta.dirty then    -- the state changed: draw the views again
      clean()
      for _, view in ipairs(view_order) do
        if view ~= skip then editor.notify("ui.invalidate", { view = view }) end   -- the editor redraws the event's own view itself
      end
    end
    return result
  end

  return plugin
end

return M
