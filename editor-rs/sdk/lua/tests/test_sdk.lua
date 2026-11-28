-- The Lua SDK's tests (a port of sdk/python/tests/test_sdk.py): builders, the editor wrappers' wire shapes, the
-- asset source and importer helper (jobs, cancel, errors), and every ```lua block of README.md (run, with the check
-- in the <!-- test: ... --> comment after it), so they cannot rot. No host: a recording transport plays the editor.
--
--   lua sdk/lua/tests/test_sdk.lua          (from editor-rs/; Lua 5.4 or newer)
local HERE = (arg and arg[0] or "test_sdk.lua"):match("^(.*)/[^/]*$") or "."
local SDK = HERE .. "/.."
local LUA = _VERSION:match("(%d+%.%d+)")
package.path = SDK .. "/?.lua;" .. SDK .. "/?/init.lua;" .. HERE .. "/../../../hosts/lua/?.lua;"
  .. HERE .. "/../../../hosts/lua/demo/lua_modules/share/lua/" .. LUA .. "/?.lua;" .. package.path   -- the README's rock (inspect)

local agpu = require("agpu")
local core = require("agpu.plugin")
local assets = agpu.assets
local ui = agpu.ui
local json = require("json")       -- the host's JSON: the wire form of what the SDK builds

-- ---- helpers ----

--- The wire form of a value, compared as JSON (member order does not matter: both sides decode the same).
local function same(got, want, what)
  local a, b = json.decode(json.encode(got)), json.decode(type(want) == "string" and want or json.encode(want))
  local function eq(x, y)
    if type(x) ~= type(y) then return false end
    if type(x) ~= "table" then return x == y end
    for k, v in pairs(x) do if not eq(v, y[k]) then return false end end
    for k in pairs(y) do if x[k] == nil then return false end end
    return true
  end
  if not eq(a, b) then error(("%s:\n        expected %s\n        got      %s"):format(what, json.encode(b), json.encode(a)), 2) end
end

local function check(ok, what) if not ok then error(what, 2) end end

local function code(fn, ...)
  local ok, problem = pcall(fn, ...)
  if ok then return "no error" end
  return agpu.is_bus_error(problem) and problem.code or ("not a BusError: " .. tostring(problem))
end

--- A transport that records every message and answers from a table (method -> value or function).
local function recorder(answers)
  local wire = { sent = {}, answers = answers or {} }
  function wire.request(method, params)
    wire.sent[#wire.sent + 1] = { method, params }
    local answer = wire.answers[method]
    if type(answer) == "function" then return answer(params) end
    if type(answer) == "string" then return json.decode(answer) end
    return answer or {}
  end
  function wire.notify(method, params) wire.sent[#wire.sent + 1] = { method, params } end
  function wire.last(method)
    for i = #wire.sent, 1, -1 do if wire.sent[i][1] == method then return wire.sent[i][2] end end
  end
  return wire
end

local function connected(id, answers, manifest, project)
  local wire = recorder(answers)
  local plugin = core.new(id or "t", manifest or {}, "", project)
  plugin._bind(wire)
  return plugin, wire
end

local function temp()
  local path = os.tmpname()
  os.remove(path)
  os.execute("mkdir -p '" .. path .. "'")
  return path
end

local function write(path, text)
  assets.mkdirs(path:match("^(.*)/[^/]*$"))
  local file = assert(io.open(path, "wb"))
  file:write(text)
  file:close()
end

local function read(path)
  local file = io.open(path, "rb")
  if not file then return nil end
  local text = file:read("a")
  file:close()
  return text
end

local function remove_tree(path) os.execute("rm -rf '" .. path .. "'") end

local tests = {}
local function test(name, fn) tests[#tests + 1] = { name, fn } end

-- ---- builders ----

test("v0.1 nodes and the extended v0 nodes", function()
  local section = ui.section("s", "Spinner", {
    open = false,
    header = { ui.badge("GPU", "green"), ui.toggle("s.enabled", "", true) },
    ui.vector("v", { 1, 2, 3 }, { label = "Axis", labels = { "A", "B", "C" }, step = 0.1, min = -1, max = 1, mixed = { false, true, false } }),
    ui.color("c", { 1, 0.5, 0 }, { label = "Tint" }),
    ui.picker("p", "Add", { ui.option("Spinner", "Spinner", { detail = "Motion", badge = "GPU", color = "green" }), "Bouncer" },
      { label = "Type", search = false, placeholder = "Find", wide = true }),
    ui.value("Entity", "Cube", { style = "live", badge = "GPU", color = "green" }),
    ui.spacer(),
    ui.node("meter", { value = 0.5 }),
  })
  same(section, [[{"t":"section","id":"s","title":"Spinner","open":false,
    "header":[{"t":"badge","text":"GPU","color":"green"},{"t":"toggle","id":"s.enabled","text":"","value":true}],
    "children":[
      {"t":"vector","id":"v","value":[1,2,3],"label":"Axis","labels":["A","B","C"],"step":0.1,"min":-1,"max":1,"mixed":[false,true,false]},
      {"t":"color","id":"c","value":[1,0.5,0],"label":"Tint"},
      {"t":"picker","id":"p","text":"Add","options":[{"value":"Spinner","text":"Spinner","detail":"Motion","badge":"GPU","color":"green"},"Bouncer"],
       "label":"Type","search":false,"placeholder":"Find","wide":true},
      {"t":"value","label":"Entity","text":"Cube","style":"live","badge":"GPU","color":"green"},
      {"t":"spacer"},{"t":"meter","value":0.5}]}]], "section with every v0.1 node")
  same(ui.column {
    ui.number("n", 2, { slider = true, integer = true, mixed = true }),
    ui.slider("w", 0.5, 0, 1, { width = 120 }),
    ui.toggle("t", "On", false, { mixed = true }),
    ui.field("f", "", { placeholder = "type here" }),
    ui.button("g", "Ghost", { style = "ghost" }), ui.button("d", "Delete", { style = "danger" }),
    ui.list("l", { ui.item("Cube", { detail = "box", badge = "GPU", color = "green", badges = { ui.badge("2", "blue") } }), "Sun" }, { selected = { 0, 1 }, multi = true }),
  }.children, [=[[{"t":"number","id":"n","value":2,"slider":true,"integer":true,"mixed":true},
    {"t":"slider","id":"w","value":0.5,"min":0,"max":1,"width":120},
    {"t":"toggle","id":"t","text":"On","value":false,"mixed":true},
    {"t":"field","id":"f","value":"","placeholder":"type here"},
    {"t":"button","id":"g","text":"Ghost","style":"ghost"},{"t":"button","id":"d","text":"Delete","style":"danger"},
    {"t":"list","id":"l","items":[{"text":"Cube","detail":"box","badge":"GPU","color":"green","badges":[{"text":"2","color":"blue"}]},"Sun"],"selected":[0,1],"multi":true}]]=],
    "the v0.1 props of the v0 nodes")
  local index, field = ui.indexed("c3.Speed", "c")
  check(index == 3 and field == "Speed" and select(2, ui.indexed("c3", "c")) == "" and ui.indexed("count", "c") == nil, "indexed")
end)

test("handlers in a section's header, and the toggle event", function()
  local plugin = connected()
  local seen = {}
  plugin.view("main", function()
    return ui.column {
      ui.section("s", "S", { on_toggle = function(open) seen[#seen + 1] = "open=" .. tostring(open) end,
        header = { ui.toggle("h", "", true, function(on) seen[#seen + 1] = "h=" .. tostring(on) end) },
        ui.number("n", 1, { on_change = function(v) seen[#seen + 1] = "n=" .. v end }) }),
    }
  end)
  plugin._handle("plugin.render", { view = "main" })
  plugin._handle("plugin.event", { view = "main", id = "h", kind = "change", value = false })
  plugin._handle("plugin.event", { view = "main", id = "s", kind = "toggle", value = true })
  plugin._handle("plugin.event", { view = "main", id = "n", kind = "change", value = 3 })
  check(table.concat(seen, " ") == "h=false open=true n=3", "what the handlers saw: " .. table.concat(seen, " "))
end)

-- ---- editor wrappers ----

test("scene wrappers: the wire shapes", function()
  local plugin, wire = connected("t", {
    ["scene.addComponent"] = { index = 1 }, ["scene.createEntity"] = { id = 7 }, ["scene.duplicateEntity"] = { id = 8 },
    ["scene.save"] = { saved = true, path = "/p/scene.json" }, ["scene.isDirty"] = { dirty = true, unsavedEdits = 2, readOnly = false },
    ["scene.components"] = [[{"entity":2,"components":[{"index":0,"type":"Spinner","ordinal":0,"enabled":true,"title":"Spinner","runs":"GPU","values":{"Speed":120}}]}]],
    ["scene.componentTypes"] = [[{"types":[{"type":"Spinner","title":"Spinner","category":"Motion","runs":"GPU","fields":[]}]}]],
  })
  local s = plugin.editor.scene
  s.set_component(3, "Spinner", "Speed", 480)
  same(wire.last("scene.setComponent"), { plugin = "t", entity = 3, type = "Spinner", field = "Speed", value = 480 }, "setComponent by type")
  s.set_component(3, "Spinner", { Speed = 1, enabled = false }, nil, 1)
  same(wire.last("scene.setComponent"), { plugin = "t", entity = 3, type = "Spinner", ordinal = 1, values = { Speed = 1, enabled = false } }, "setComponent values")
  s.set_component(3, 0, "enabled", false)
  same(wire.last("scene.setComponent"), { plugin = "t", entity = 3, index = 0, field = "enabled", value = false }, "setComponent by index")
  s.remove_component(3, 2)
  same(wire.last("scene.removeComponent"), { plugin = "t", entity = 3, index = 2 }, "removeComponent")
  check(s.add_component(3, "Bouncer", { Height = 2 }, 1) == 1, "addComponent's index")
  same(wire.last("scene.addComponent"), { plugin = "t", entity = 3, type = "Bouncer", values = { Height = 2 }, index = 1 }, "addComponent")
  s.move_component(3, 0, 2)
  same(wire.last("scene.moveComponent"), { plugin = "t", entity = 3, index = 0, to = 2 }, "moveComponent")
  check(s.create_entity { name = "Crate", mesh = "box", position = { 0, 1, 0 }, components = { { type = "Spinner", Speed = 90 } } } == 7, "createEntity's id")
  same(wire.last("scene.createEntity"), [[{"plugin":"t","name":"Crate","mesh":"box","position":[0,1,0],"components":[{"type":"Spinner","Speed":90}]}]], "createEntity")
  s.delete_entity(4)
  same(wire.last("scene.deleteEntity"), { plugin = "t", entity = 4 }, "deleteEntity one")
  s.delete_entity({ 4, 5 })
  same(wire.last("scene.deleteEntity"), [[{"plugin":"t","entities":[4,5]}]], "deleteEntity several")
  check(s.duplicate_entity(4) == 8, "duplicateEntity's id")
  check(s.save().saved and s.is_dirty().unsavedEdits == 2, "save and isDirty")
  check(s.components(2)[1].runs == "GPU" and s.component_types()[1].category == "Motion", "components and types")
end)

test("assets, commands, topics, errors", function()
  local plugin, wire = connected("t", {
    ["assets.list"] = [[{"assets":[{"path":"Assets/a.png","name":"a","type":"texture","size":12,"modified":1.5,"usedBy":2}],"total":40}]],
    ["commands.run"] = function() error(agpu.BusError("not-found", "no command"), 0) end,
  })
  local e = plugin.editor
  check(e.assets.list({ type = "texture", limit = 10 }).total == 40, "assets.list")
  same(wire.last("assets.list"), { plugin = "t", type = "texture", limit = 10 }, "assets.list params")
  e.assets.get("Assets/a.png")
  same(wire.last("assets.get"), { plugin = "t", path = "Assets/a.png" }, "assets.get")
  check(code(e.commands.run, "component.set", 2, "Spinner", "Speed", 480, true, 0.5) == "not-found", "an editor error is a BusError")
  same(wire.last("commands.run"), { plugin = "t", command = "component.set 2 Spinner Speed 480 true 0.5" }, "commands.run joins the arguments")
  check(agpu.SCENE_CHANGED == "scene.changed" and agpu.SELECTION_CHANGED == "selection.changed" and agpu.SCENE_SAVED == "scene.saved"
    and agpu.ASSETS_CHANGED == "assets.changed" and agpu.ASSETS_PROGRESS == "assets/progress", "topics")
  check(agpu.VERSION == "0.2.0", "version")
end)

test("library, project and cache folder of a plugin whose id has a slash", function()
  local project = temp()
  local plugin = connected("hello-library/hello notes", {}, {}, project)
  check(plugin.library == "hello-library" and plugin.local_id == "hello notes", "library / local id")
  check(plugin.cache_dir() == project .. "/.sgpu/plugins/hello-library/hello_notes" and assets.is_dir(plugin.cache_dir()), "cache folder " .. plugin.cache_dir())
  check(plugin.project_path("Assets", "a.png") == project .. "/Assets/a.png" and plugin.project_path("/abs") == "/abs", "project path")
  local own = connected("mine", {}, {}, project)
  check(own.library == nil and own.local_id == "mine" and own.project == project, "a project's own plugin")
  remove_tree(project)
end)

test("call_job polls, passes progress on and forwards a cancel", function()
  local polls = 0
  local plugin, wire = connected("t", { ["bus.call"] = function(p)
    if p.method == "fetch" then return { pending = true, job = "j1" } end
    if p.method == "poll" then
      polls = polls + 1
      if polls < 2 then return { done = false, progress = { done = 1, total = 2 } } end
      return { done = true, result = { files = {} } }
    end
    return {}
  end })
  local job = assets.new_job()
  same(plugin.editor.call_job("source-x", "fetch", {}, job), { files = {} }, "polled to the result")
  check(polls == 2 and job._progress.done == 1, "its progress is ours")
  job._stop = true
  wire.answers["bus.call"] = function(p) if p.method == "fetch" then return { pending = true, job = "j2" } end return { done = false } end
  check(code(plugin.editor.call_job, "source-x", "fetch", {}, job) == "cancelled", "our cancel")
  check(wire.last("bus.call").method == "cancel" and wire.last("bus.call").params.job == "j2", "is forwarded")
end)

-- ---- the asset helper ----

test("helpers: item, formats, types, licence, browse, page", function()
  check(assets.format_of("a/B.PNG") == "png" and assets.format_of("Makefile") == "bin" and assets.format_of(".txt") == "bin", "format_of")
  check(assets.type_of("png") == "texture" and assets.type_of("unity.mat") == "material" and assets.type_of("xyz") == "other", "type_of")
  same(assets.item("models/crate.glb"), { id = "models/crate.glb", name = "crate", path = "models", type = "model", format = "glb" }, "item defaults")
  same(assets.item("a.txt", { depends_on = { "b" }, size = 5, thumbnail = false }), [[{"id":"a.txt","name":"a","path":"","type":"text","format":"txt","dependsOn":["b"],"size":5,"thumbnail":false}]], "item members")
  same(assets.license("CC-BY-4.0", { attribution = "me" }), { id = "CC-BY-4.0", redistributable = true, attribution = "me" }, "licence")
  local items = { assets.item("a.txt"), assets.item("t/wood.png"), assets.item("t/old/wood dark.png"), assets.item("s/hit.wav") }
  local here, folders = assets.browse(items, "")
  check(#here == 1 and here[1].id == "a.txt", "browse the root")
  same(folders, [[[{"path":"s","name":"s","count":1},{"path":"t","name":"t","count":2}] ]], "folders")
  local found, none = assets.browse(items, "t", "WOOD")
  check(#found == 2 and #none == 0, "a query at any depth")
  check(#assets.browse(items, "t", nil, { "sound" }) == 0, "types")
  local page, next = assets.page(items, "1", 2)
  check(#page == 2 and next == "3", "a page")
  check(select(2, assets.page(items, 2, 2)) == nil, "the last page")
  check(code(assets.page, items, -1, 2) == "bad-params", "a negative cursor")
end)

--- A pack on disk as a source; slow makes each fetch pause n times (for jobs and cancel).
local function pack_plugin(slow)
  local plugin = connected("t")
  plugin.source {
    kind = "pack",
    conformance = { location = "fixture" },
    open = function(session)
      if not assets.is_dir(session.location) then error(session.location .. ": No such file or directory", 0) end
      session.license = assets.license("CC-BY-4.0", { attribution = "the test" })
    end,
    items = function(session)
      local out = {}
      for _, id in ipairs({ "crate.obj", "readme.txt", "textures/wood.png", "textures/old/wood dark.png", "sounds/hit.wav" }) do
        out[#out + 1] = assets.item(id, { thumbnail = id:find("%.txt$") and false or nil })
      end
      return out
    end,
    describe = function(session, item) item.metadata = { from = "the test" }; return item end,
    fetch_item = function(session, item, into, job)
      local target = job.wrote(into .. "/" .. item.id)
      write(target, read(session.location .. "/" .. item.id))
      for _ = 1, slow or 0 do
        local until_ = os.clock() + 0.02
        while os.clock() < until_ do end
        job.pause()
      end
      return target
    end,
  }
  plugin.importer {
    id = "shout", formats = { "txt" }, produces = "text",
    import = function(job)
      job.write(".txt", read(job.file):upper() .. "!", nil, true)
      local dep = job.dep(nil, nil, "texture")
      job.write(".deps.txt", (dep and dep.asset() or "") .. " " .. job.target_path("x.png"))
      if job.option("loud", false) then job.warn("loud") end
    end,
  }
  plugin.importer { id = "nothing", formats = { "txt" }, probe = function() error("unreadable") end, import = function() end }
  assets.quick(plugin, 0.1)
  return plugin
end

local function fixture(slow)
  local root = temp()
  for id, text in pairs({ ["crate.obj"] = "o crate", ["readme.txt"] = "hello", ["textures/wood.png"] = "\x89PNG",
                          ["textures/old/wood dark.png"] = "\x89PNG", ["sounds/hit.wav"] = "RIFF" }) do
    write(root .. "/pack/" .. id, text)
  end
  assets.mkdirs(root .. "/cache")
  assets.mkdirs(root .. "/into")
  local plugin = pack_plugin(slow)
  local function call(service, method, params)
    return plugin._handle("plugin.call", { service = service, method = method, params = params })
  end
  local handle = call("source-pack", "open", { kind = "pack", location = root .. "/pack", options = {}, cache = root .. "/cache" }).handle
  return root, plugin, call, handle
end

local function ids(listing)
  local out = {}
  for i, item in ipairs(listing.items) do out[i] = item.id end
  return table.concat(out, ",")
end

test("declarations and what plugin.json lacks", function()
  local plugin = pack_plugin()
  local wanted = assets.declarations(plugin)
  same(wanted.provides, [[[{"service":"source-pack","methods":["open","list","describe","thumbnail","fetch","close","poll","cancel"]},
    {"service":"import-shout","methods":["probe","import","poll","cancel"]},{"service":"import-nothing","methods":["probe","import","poll","cancel"]}] ]], "provides")
  same(wanted.assetSources, [[[{"kind":"pack","title":"pack","service":"source-pack","locations":["folder"],"conformance":{"location":"fixture"}}] ]], "assetSources")
  check(#assets.missing(plugin, { id = "t" }) == 6, "lacking: " .. table.concat(assets.missing(plugin, { id = "t" }), "; "))
  check(#assets.missing(plugin, json.decode(json.encode(wanted))) == 0, "the declarations satisfy themselves: " .. table.concat(assets.missing(plugin, json.decode(json.encode(wanted))), "; "))
end)

test("source: open, list (folders, query, types, paging), describe, thumbnail, fetch", function()
  local root, _, call, handle = fixture()
  local listing = call("source-pack", "list", { handle = handle, path = "" })
  same(listing.folders, [[[{"path":"sounds","name":"sounds","count":1},{"path":"textures","name":"textures","count":2}] ]], "folders with counts")
  check(ids(listing) == "crate.obj,readme.txt", "the root's items " .. ids(listing))
  local query = call("source-pack", "list", { handle = handle, path = "", query = "WOOD" })
  check(#query.items == 2 and #query.folders == 0, "query: any depth, no folders")
  check(#call("source-pack", "list", { handle = handle, path = "textures", types = { "sound" } }).items == 0, "types")
  local first = call("source-pack", "list", { handle = handle, path = "", limit = 1 })
  local second = call("source-pack", "list", { handle = handle, path = "", limit = 1, cursor = first.next })
  check(ids(first) == "crate.obj" and ids(second) == "readme.txt" and second.next == nil, "paging")
  local described = call("source-pack", "describe", { handle = handle, id = "readme.txt" })
  check(#described.dependsOn == 0 and described.metadata.from == "the test", "describe")
  same(call("source-pack", "thumbnail", { handle = handle, id = "readme.txt", size = 64, into = root .. "/into" }), [[{"path":null}]], "thumbnail: none")
  same(call("source-pack", "fetch", { handle = handle, ids = { "textures/wood.png" }, into = root .. "/into" }),
    [[{"files":[{"id":"textures/wood.png","path":"textures/wood.png","format":"png","role":"main"}]}]], "fetch")
  check(assets.is_file(root .. "/into/textures/wood.png"), "the fetched file")
  same(call("source-pack", "close", { handle = handle }), {}, "close")
  remove_tree(root)
end)

test("source: errors", function()
  local root, _, call, handle = fixture()
  local cache, into = root .. "/cache", root .. "/into"
  for _, c in ipairs({
    { "not-found", "list", { handle = "nope", path = "" } },
    { "not-found", "describe", { handle = handle, id = "nope" } },
    { "not-found", "fetch", { handle = handle, ids = { "readme.txt", "nope" }, into = into } },
    { "not-found", "poll", { job = "nope" } },
    { "bad-params", "list", {} },
    { "bad-params", "open", { kind = "pack", options = {}, cache = cache } },
    { "bad-params", "open", { kind = "pack", location = "x", options = {}, cache = "/no/such/folder" } },
    { "bad-params", "open", { kind = "other", location = "x", options = {}, cache = cache } },
    { "unavailable", "open", { kind = "pack", location = root .. "/gone", options = {}, cache = cache } },
  }) do
    local got = code(call, "source-pack", c[2], c[3])
    check(got == c[1], c[2] .. ": " .. got .. ", want " .. c[1])
  end
  check(not assets.is_file(into .. "/readme.txt"), "an unknown id fails before anything is written")
  remove_tree(root)
end)

test("source: a fetch outside into is refused", function()
  local root = temp()
  assets.mkdirs(root .. "/into")
  local plugin = connected("t")
  plugin.source { kind = "escaping", items = function() return { assets.item("a.txt") } end,
    fetch_item = function(_, _, into) write(into .. "/../escaped.txt", "x"); return into .. "/../escaped.txt" end }
  local call = function(method, params) return plugin._handle("plugin.call", { service = "source-escaping", method = method, params = params }) end
  local handle = call("open", { kind = "escaping", location = root, options = {}, cache = root }).handle
  check(code(call, "fetch", { handle = handle, ids = { "a.txt" }, into = root .. "/into" }) == "plugin-error", "a fetch outside into")
  remove_tree(root)
end)

test("source: a long fetch is a job; cancel removes its files", function()
  local root, _, call, handle = fixture(40)
  local pending = call("source-pack", "fetch", { handle = handle, ids = { "crate.obj", "readme.txt" }, into = root .. "/into" })
  check(pending.pending == true, "a slow fetch answers pending")
  local polled = call("source-pack", "poll", { job = pending.job })
  check(polled.done == false and polled.progress.total == 2, "progress while it runs")
  check(assets.is_file(root .. "/into/crate.obj"), "it has written something")
  same(call("source-pack", "cancel", { job = pending.job }), {}, "cancel")
  check(code(call, "source-pack", "poll", { job = pending.job }) == "cancelled", "the next poll")
  check(not assets.is_file(root .. "/into/crate.obj") and not assets.is_file(root .. "/into/readme.txt"), "what it wrote is removed")
  -- and one left alone finishes over the polls
  pending = call("source-pack", "fetch", { handle = handle, ids = { "crate.obj" }, into = root .. "/into" })
  local done
  for _ = 1, 100 do
    done = call("source-pack", "poll", { job = pending.job })
    if done.done then break end
  end
  check(done.done and done.result.files[1].id == "crate.obj", "polled to the end")
  remove_tree(root)
end)

test("importer: probe, import, the job's helpers, errors", function()
  local root, _, call = fixture()
  local raw, into = root .. "/pack/readme.txt", root .. "/into"
  same(call("import-shout", "probe", { importer = "shout", file = raw, format = "txt" }), { ok = true, type = "text" }, "probe")
  check(call("import-shout", "probe", { importer = "shout", file = raw .. ".gone" }).ok == false, "probe of a missing file")
  local params = json.decode([[{"importer":"shout","format":"txt","target":"Assets/pack",
    "options":{"loud":true},"item":{"id":"readme.txt","name":"readme","path":"","type":"text"},"source":{"id":"pack","kind":"pack"},"siblings":[],
    "deps":[{"id":"textures/wood.png","name":"wood","type":"texture","assets":[{"path":"Assets/pack/textures/wood.png","type":"texture"}],"raw":[]}]}]])
  params.file, params.into = raw, into
  local result = call("import-shout", "import", params)
  same(result, [[{"assets":[{"path":"readme.txt","type":"text","main":true},{"path":"readme.deps.txt","type":"text"}],"warnings":["loud"]}]], "import's answer")
  check(read(into .. "/readme.txt") == "HELLO!", "the produced file")
  check(read(into .. "/readme.deps.txt") == "Assets/pack/textures/wood.png Assets/pack/x.png", "dep and target_path")
  check(code(call, "import-shout", "import", { importer = "shout", file = raw .. ".gone", into = into }) == "not-found", "a missing raw file")
  check(code(call, "import-shout", "import", { importer = "nope", file = raw, into = into }) == "bad-params", "an unknown importer")
  check(code(call, "import-nothing", "import", { importer = "nothing", file = raw, into = into, item = { name = "r" } }) == "plugin-error", "an import that produced nothing")
  check(call("import-nothing", "probe", { importer = "nothing", file = raw }).ok == false, "a probe that throws is a no")
  remove_tree(root)
end)

-- ---- README ----

test("README: every lua block runs, with its check", function()
  local file = assert(io.open(SDK .. "/README.md"))
  local text = file:read("a")
  file:close()
  local count = 0
  for block, after in text:gmatch("```lua\n(.-)```\n?([^\n]*)") do
    count = count + 1
    local folder = temp()
    local wire = recorder({
      ["scene.entities"] = [[{"entities":[{"id":1,"name":"A","components":[]}]}]],
      ["selection.get"] = [[{"entities":[1]}]],
      ["scene.get"] = [[{"id":1,"name":"A","position":[0,0,0],"components":{}}]],
      ["scene.isDirty"] = [[{"dirty":false,"unsavedEdits":0,"readOnly":false}]],
      ["scene.components"] = [[{"entity":1,"components":[{"index":0,"type":"Spinner","ordinal":0,"enabled":true,"title":"Spinner","runs":"GPU","values":{"Speed":2,"Axis":[0,1,0]}}]}]],
      ["scene.componentTypes"] = [[{"types":[{"type":"Spinner","title":"Spinner","category":"Motion","runs":"GPU"}]}]],
      ["scene.addComponent"] = { index = 1 },
    })
    agpu._loading = { id = "readme-" .. count, manifest = {}, dir = folder, project = folder, transport = wire }
    agpu._created = nil
    local chunk = assert(load(block, "README block " .. count, "t", setmetatable({ require = require }, { __index = _G })))
    local returned = chunk()
    agpu._loading = nil
    local plugin = agpu._created or returned
    if type(plugin) == "table" and plugin._handle then
      plugin._bind(wire)
      for _, view in ipairs({ "main", "components" }) do pcall(plugin._handle, "plugin.render", { view = view }) end
      local check_code = after:match("^<!%-%- test: (.*) %-%->$")
      if check_code then
        local fn = assert(load(check_code, "README check " .. count, "t", setmetatable({ plugin = plugin, wire = wire, folder = folder,
          assets = assets, json = json, check = check, same = same, write = write, read = read }, { __index = _G })))
        local ok, problem = pcall(fn)
        if not ok then error("README block " .. count .. ": " .. tostring(problem), 0) end
      end
    end
    remove_tree(folder)
  end
  check(count >= 4, "only " .. count .. " lua blocks")
end)

-- ---- run ----

local passed = 0
for _, t in ipairs(tests) do
  local ok, problem = xpcall(t[2], debug.traceback)
  if ok then passed = passed + 1; print("ok    " .. t[1]) else print("FAIL  " .. t[1] .. "\n      " .. tostring(problem)) end
end
print(("\n%d/%d tests passed"):format(passed, #tests))
os.exit(passed == #tests and 0 or 1)
