--- Builders for the editor's UI tree (bus protocol v0 vocabulary). Every builder returns a plain table.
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

--- Mark a table as a JSON array (an empty Lua table is otherwise sent as {}).
function ui.array(t) return setmetatable(t or {}, ARRAY) end

local EVENTS = { on_click = "click", on_change = "change", on_select = "select", on_submit = "submit" }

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

--- ui.list(id, items, selected) with a 0-based index as on the wire, or ui.list(id, items, { selected =, on_select = })
function ui.list(id, items, selected)
  local props = { id = id, items = strings(items) }
  if type(selected) == "table" then with(props, selected) else props.selected = selected end
  return make("list", props)
end

function ui.separator() return make("separator", {}) end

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
