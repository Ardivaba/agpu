-- JSON for the Lua host: small, pure Lua (5.4+), no dependencies.
--
-- Lua has one table type and JSON has two. The rule here (the convention of dkjson, so tables made for it work):
--   * a table whose metatable has __jsontype = "array" is an array, "object" an object;
--   * otherwise a table with t[1] ~= nil is an array (1..#t), anything else, the empty table included, is an object.
-- decode marks every array it reads, so what came in as [] goes out as []. JSON null becomes json.null inside
-- arrays (to keep positions) and is dropped from objects (the member is simply nil).
local json = {}

json.null = setmetatable({}, { __tostring = function() return "null" end, __jsontype = "null" })
local ARRAY = { __jsontype = "array" }
local OBJECT = { __jsontype = "object" }

function json.array(t) return setmetatable(t or {}, ARRAY) end
function json.object(t) return setmetatable(t or {}, OBJECT) end

local escapes = { ['"'] = '\\"', ["\\"] = "\\\\", ["\b"] = "\\b", ["\f"] = "\\f", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t" }
local function escape(c) return escapes[c] or string.format("\\u%04x", c:byte()) end

local encode_value

local function encode_string(s)
  return '"' .. s:gsub('[%c"\\\127]', escape) .. '"'
end

local function is_array(t)
  local meta = getmetatable(t)
  local kind = meta and meta.__jsontype
  if kind == "array" then return true end
  if kind == "object" then return false end
  return t[1] ~= nil
end

function encode_value(v, out, seen)
  local kind = type(v)
  if v == nil or v == json.null or (kind == "table" and (getmetatable(v) or {}).__jsontype == "null") then
    out[#out + 1] = "null"                            -- also the SDK's agpu.null: any table marked __jsontype = "null"
  elseif kind == "boolean" then
    out[#out + 1] = v and "true" or "false"
  elseif kind == "number" then
    if math.type(v) == "integer" then
      out[#out + 1] = string.format("%d", v)
    elseif v ~= v or v == math.huge or v == -math.huge then
      out[#out + 1] = "null"
    elseif v == math.floor(v) and math.abs(v) < 2 ^ 53 then
      out[#out + 1] = string.format("%d", v)
    else
      local text = string.format("%.15g", v)          -- the shortest of 15, 16, 17 digits that reads back the same
      if tonumber(text) ~= v then text = string.format("%.16g", v) end
      if tonumber(text) ~= v then text = string.format("%.17g", v) end
      out[#out + 1] = text
    end
  elseif kind == "string" then
    out[#out + 1] = encode_string(v)
  elseif kind == "table" then
    if seen[v] then error("cannot encode a table that contains itself", 0) end
    seen[v] = true
    if is_array(v) then
      out[#out + 1] = "["
      for i = 1, #v do
        if i > 1 then out[#out + 1] = "," end
        encode_value(v[i], out, seen)
      end
      out[#out + 1] = "]"
    else
      out[#out + 1] = "{"
      local keys = {}
      for key in next, v do
        if type(key) == "string" then keys[#keys + 1] = key end
      end
      table.sort(keys)
      for i, key in ipairs(keys) do
        if i > 1 then out[#out + 1] = "," end
        out[#out + 1] = encode_string(key)
        out[#out + 1] = ":"
        encode_value(rawget(v, key), out, seen)
      end
      out[#out + 1] = "}"
    end
    seen[v] = nil
  else
    error("cannot encode a " .. kind .. " as JSON", 0)
  end
end

--- One line of JSON (no newlines) for any value made of tables, strings, numbers, booleans and json.null.
function json.encode(value)
  local out = {}
  encode_value(value, out, {})
  return table.concat(out)
end

local decode_value

local function fail(text, at, what)
  error(string.format("bad JSON at byte %d: %s", at, what), 0)
end

local function skip(text, at)
  return text:find("[^ \t\r\n]", at) or #text + 1
end

local unescapes = { ['"'] = '"', ["\\"] = "\\", ["/"] = "/", b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }

local function decode_string(text, at)
  local parts, from = {}, at + 1
  while true do
    local stop = text:find('["\\]', from)
    if not stop then fail(text, at, "unterminated string") end
    parts[#parts + 1] = text:sub(from, stop - 1)
    if text:sub(stop, stop) == '"' then return table.concat(parts), stop + 1 end
    local c = text:sub(stop + 1, stop + 1)
    if c == "u" then
      local code = tonumber(text:sub(stop + 2, stop + 5), 16)
      if not code then fail(text, stop, "bad \\u escape") end
      from = stop + 6
      if code >= 0xD800 and code < 0xDC00 and text:sub(from, from + 1) == "\\u" then
        local low = tonumber(text:sub(from + 2, from + 5), 16)
        if low and low >= 0xDC00 and low < 0xE000 then
          code = 0x10000 + (code - 0xD800) * 0x400 + (low - 0xDC00)
          from = from + 6
        end
      end
      parts[#parts + 1] = utf8.char(code)
    else
      local plain = unescapes[c]
      if not plain then fail(text, stop, "bad escape") end
      parts[#parts + 1] = plain
      from = stop + 2
    end
  end
end

function decode_value(text, at)
  at = skip(text, at)
  local c = text:sub(at, at)
  if c == "{" then
    local object = {}
    at = skip(text, at + 1)
    if text:sub(at, at) == "}" then return object, at + 1 end
    while true do
      if text:sub(at, at) ~= '"' then fail(text, at, "expected a member name") end
      local key, value
      key, at = decode_string(text, at)
      at = skip(text, at)
      if text:sub(at, at) ~= ":" then fail(text, at, "expected ':'") end
      value, at = decode_value(text, at + 1)
      if value ~= json.null then object[key] = value end
      at = skip(text, at)
      local sep = text:sub(at, at)
      if sep == "}" then return object, at + 1 end
      if sep ~= "," then fail(text, at, "expected ',' or '}'") end
      at = skip(text, at + 1)
    end
  elseif c == "[" then
    local array, n = setmetatable({}, ARRAY), 0
    at = skip(text, at + 1)
    if text:sub(at, at) == "]" then return array, at + 1 end
    while true do
      n = n + 1
      array[n], at = decode_value(text, at)
      at = skip(text, at)
      local sep = text:sub(at, at)
      if sep == "]" then return array, at + 1 end
      if sep ~= "," then fail(text, at, "expected ',' or ']'") end
      at = at + 1
    end
  elseif c == '"' then
    return decode_string(text, at)
  elseif text:sub(at, at + 3) == "true" then
    return true, at + 4
  elseif text:sub(at, at + 4) == "false" then
    return false, at + 5
  elseif text:sub(at, at + 3) == "null" then
    return json.null, at + 4
  else
    local number = text:match("^-?%d+%.?%d*[eE]?[+-]?%d*", at)
    local value = number and (math.tointeger(tonumber(number)) or tonumber(number))
    if not value then fail(text, at, "unexpected character") end
    return value, at + #number
  end
end

--- The value of one JSON text. A top-level null decodes to nil.
function json.decode(text)
  local value, at = decode_value(text, 1)
  if skip(text, at) <= #text then fail(text, at, "text after the value") end
  if value == json.null then return nil end
  return value
end

return json
