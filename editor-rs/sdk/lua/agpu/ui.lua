--- Builders for the editor's UI tree (bus protocol v0 vocabulary and its v0.1 additions). Every builder returns a
-- plain table.
--
--   ui.column { gap = 8,                      -- one table: named props and, in order, the children
--     ui.text("Hello", "title"),
--     ui.button("inc", "Increment"),
--     visible and ui.text("shown") or false,  -- false is skipped
--   }
--
-- Argument order is the same in every A&GPU SDK: the id first, then the main property. The last argument of an
-- input builder may be a table of options: { label = "Speed", min = 0, on_change = function(value) ... end }.
local ui = {}

local ARRAY = { __jsontype = "array" }          -- how JSON libraries (dkjson and the host's) tell [] from {}
local HANDLERS = {}                             -- inline handlers ride on the node's metatable: never on the wire
ui._HANDLERS = HANDLERS

--- JSON null, for a member that must be there with no value ({ path = ui.null }); a nil member is left out.
ui.null = setmetatable({}, { __jsontype = "null", __tostring = function() return "null" end })

--- Mark a table as a JSON array (an empty Lua table is otherwise sent as {}).
function ui.array(t) return setmetatable(t or {}, ARRAY) end

local EVENTS = { on_click = "click", on_change = "change", on_select = "select", on_submit = "submit", on_toggle = "toggle" }

local function make(t, props)
  local node, handlers = { t = t }, nil
  for key, value in pairs(props) do
    if EVENTS[key] and type(value) == "function" then
      handlers = handlers or {}
      handlers[EVENTS[key]] = value
    else
      node[key] = value
    end
  end
  if handlers then setmetatable(node, { [HANDLERS] = handlers }) end
  return node
end

local function is_node(value) return type(value) == "table" and type(value.t) == "string" end

local function add(children, child)
  if child == nil or child == false or child == "" then return end
  if is_node(child) then
    children[#children + 1] = child
  elseif type(child) == "table" then
    local last = 0
    for key in pairs(child) do
      if math.type(key) == "integer" and key > last then last = key end
    end
    for i = 1, last do add(children, child[i]) end      -- by index, so a nil in the middle does not end the list
  else
    children[#children + 1] = { t = "text", text = tostring(child) }
  end
end

local function container(t, ...)
  local props, children = {}, ui.array {}
  local first = ...
  if select("#", ...) == 1 and type(first) == "table" and not is_node(first) then
    for key, value in pairs(first) do
      if type(key) == "string" then props[key] = value end
    end
    add(children, first)
  else
    for i = 1, select("#", ...) do add(children, (select(i, ...))) end
  end
  props.children = children
  return make(t, props)
end

function ui.column(...) return container("column", ...) end
function ui.row(...) return container("row", ...) end
function ui.scroll(...) return container("scroll", ...) end

local function with(props, options, handler_name)
  if type(options) == "function" then
    props[handler_name] = options
  elseif type(options) == "table" then
    for key, value in pairs(options) do props[key] = value end
  end
  return props
end

--- style: "title", "dim" or "mono"
function ui.text(text, style) return make("text", { text = tostring(text), style = style }) end

--- ui.button(id, text) or ui.button(id, text, function() ... end)
function ui.button(id, text, options)
  return make("button", with({ id = id, text = tostring(text) }, options, "on_click"))
end

function ui.toggle(id, text, value, options)
  return make("toggle", with({ id = id, text = tostring(text), value = value and true or false }, options, "on_change"))
end

--- options: label, on_change, on_submit
function ui.field(id, value, options)
  return make("field", with({ id = id, value = tostring(value or "") }, options, "on_change"))
end

--- options: label, min, max, step, on_change
function ui.number(id, value, options)
  return make("number", with({ id = id, value = value }, options, "on_change"))
end

--- options: label, on_change
function ui.slider(id, value, min, max, options)
  return make("slider", with({ id = id, value = value, min = min, max = max }, options, "on_change"))
end

local function strings(items)
  local out = ui.array {}
  for i = 1, #items do out[i] = tostring(items[i]) end
  return out
end

--- options: label, on_change
function ui.dropdown(id, options, value, more)
  return make("dropdown", with({ id = id, options = strings(options), value = tostring(value) }, more, "on_change"))
end

local function rows(items)
  local out = ui.array {}
  for i = 1, #items do out[i] = type(items[i]) == "table" and items[i] or tostring(items[i]) end
  return out
end

--- ui.list(id, items, selected) with a 0-based index as on the wire, or ui.list(id, items, { selected =, multi =,
-- on_select = }). Items are strings or ui.item(...); `selected` may be a list of indices (v0.1). With multi = true,
-- Cmd-click and Shift-click send select with { index =, mode = "toggle" | "range" } (a plain click the index).
function ui.list(id, items, selected)
  local props = { id = id, items = rows(items) }
  if type(selected) == "table" and selected[1] ~= nil and type(selected[1]) == "number" then
    props.selected = ui.array(selected)
  elseif type(selected) == "table" then
    with(props, selected)
    if type(props.selected) == "table" then props.selected = ui.array(props.selected) end
  else
    props.selected = selected
  end
  return make("list", props)
end

--- A list row with more than its text: ui.item("Cube", { detail =, badge =, color =, badges = { ui.badge(...) } })
function ui.item(text, more)
  local made = { text = tostring(text) }
  for key, value in pairs(more or {}) do
    if key == "badges" then
      made.badges = ui.array {}
      for i, b in ipairs(value) do made.badges[i] = { text = b.text, color = b.color } end
    else
      made[key] = value
    end
  end
  return made
end

function ui.separator() return make("separator", {}) end

-- ---- v0.1 vocabulary (CONTRACT.md, "UI vocabulary v0.1 additions") ----

--- A collapsible section: ui.section(id, title, { open =, header = { nodes }, on_toggle =, children... }).
-- The header's nodes are drawn at the right of the title row (badges, toggles, buttons, a picker); their handlers
-- work as anywhere. `toggle` (bool: now open) is for information: the editor keeps the open state itself.
function ui.section(id, title, body)
  local props, children = { id = id, title = tostring(title) }, ui.array {}
  for key, value in pairs(body or {}) do
    if type(key) == "string" then props[key] = value end
  end
  add(children, body or {})
  if props.header then
    local header = ui.array {}
    add(header, props.header)
    props.header = header
  end
  props.children = children
  return make("section", props)
end

--- color: green, blue, purple, red, yellow, orange, gray or #rrggbb (green = GPU, blue = CPU, purple = Mixed)
function ui.badge(text, color) return make("badge", { text = tostring(text), color = color }) end

local function numbers(value)
  local out = ui.array {}
  for i = 1, #value do out[i] = value[i] end
  return out
end

--- 2 to 4 numbers in a row. options: label, labels, step, min, max, mixed (a list of booleans), on_change (the array)
function ui.vector(id, value, options)
  local props = with({ id = id, value = numbers(value) }, options, "on_change")
  if props.labels then props.labels = ui.array(props.labels) end
  if type(props.mixed) == "table" then props.mixed = ui.array(props.mixed) end
  return make("vector", props)
end

--- A colour swatch: value { r, g, b } or { r, g, b, a }, 0..1. options: label, on_change (an array of the same length)
function ui.color(id, value, options) return make("color", with({ id = id, value = numbers(value) }, options, "on_change")) end

--- A picker option: the value its change event carries, and what the row shows. more: detail, badge, color
function ui.option(value, text, more)
  local made = { value = value, text = text ~= nil and tostring(text) or tostring(value) }
  for key, v in pairs(more or {}) do made[key] = v end
  return made
end

--- A button that opens a searchable list; `text` is its caption. Options are strings or ui.option(...).
-- more: label, search, placeholder, wide, on_change (the option's value)
function ui.picker(id, text, options, more)
  return make("picker", with({ id = id, text = tostring(text), options = rows(options) }, more, "on_change"))
end

--- A read-only labelled value in line with the editable rows. more: style ("live", "warn", "dim"), badge, color
function ui.value(label, text, more)
  return make("value", with({ label = tostring(label), text = tostring(text) }, more))
end

--- Takes the free room of a row.
function ui.spacer() return make("spacer", {}) end

--- Splits an id made at run time: ui.indexed("c3.Speed", "c") is 3, "Speed"; ui.indexed("c3", "c") is 3, "";
-- anything else nil.
function ui.indexed(id, prefix)
  if type(id) ~= "string" or id:sub(1, #prefix) ~= prefix then return nil end
  local number, field = id:sub(#prefix + 1):match("^(%d+)%.?(.*)$")
  if not number then return nil end
  return tonumber(number), field
end

--- A node of any type, for vocabulary newer than this SDK: ui.node("colour", { id = "c", value = "#fff" })
function ui.node(t, props, ...)
  local node = make(t, props or {})
  if select("#", ...) > 0 then
    node.children = ui.array {}
    for i = 1, select("#", ...) do add(node.children, (select(i, ...))) end
  end
  return node
end

return ui
