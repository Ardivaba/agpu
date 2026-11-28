-- swatches: an asset source for colour palettes (GIMP .gpl, which Krita, Inkscape and Aseprite read and write too).
-- Mount a palette and every colour is a texture item: a small PNG of that colour, made when it is fetched; the
-- palette's "# group" lines are its folders. The whole source, written with the Lua SDK's helper (plugin.source):
-- the SDK serves open list describe thumbnail fetch close poll cancel from it. Plain Lua, no rock needed.
local agpu = require("agpu")
local assets = agpu.assets

local plugin = agpu.plugin()

-- ---- a PNG of one colour, in plain Lua: zlib's stored blocks need no compressor ----

local CRC = {}
for n = 0, 255 do
  local c = n
  for _ = 1, 8 do c = (c & 1) == 1 and (0xEDB88320 ~ (c >> 1)) or (c >> 1) end
  CRC[n] = c
end

local function crc32(text)
  local c = 0xFFFFFFFF
  for i = 1, #text do c = CRC[(c ~ text:byte(i)) & 0xFF] ~ (c >> 8) end
  return c ~ 0xFFFFFFFF
end

local function chunk(kind, data) return string.pack(">I4", #data) .. kind .. data .. string.pack(">I4", crc32(kind .. data)) end

local function png(r, g, b, size)
  local raw = string.rep("\0" .. string.rep(string.char(r, g, b), size), size)
  local a, s = 1, 0
  for i = 1, #raw do
    a = (a + raw:byte(i)) % 65521
    s = (s + a) % 65521
  end
  local zlib = "\x78\x01\x01" .. string.pack("<I2<I2", #raw, (~#raw) & 0xFFFF) .. raw .. string.pack(">I4", (s << 16) | a)
  return "\x89PNG\r\n\x1a\n" .. chunk("IHDR", string.pack(">I4>I4BBBBB", size, size, 8, 2, 0, 0, 0)) .. chunk("IDAT", zlib) .. chunk("IEND", "")
end

-- ---- the palette ----

local function slug(name)
  local made = name:lower():gsub("[^%w]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
  return made ~= "" and made or "colour"
end

--- { name =, colours = { { id, name, folder, r, g, b } } }, or an error
local function read_palette(path)
  local file = io.open(path, "r")
  if not file then error(agpu.BusError("unavailable", path .. " cannot be read"), 0) end
  local text = file:read("a")
  file:close()
  if not text:find("^GIMP Palette") then error(agpu.BusError("unavailable", path .. " is not a GIMP palette"), 0) end
  local palette, folder, seen = { name = path:match("([^/]*)%.gpl$") or path, colours = {} }, "", {}
  for line in text:gmatch("[^\r\n]+") do
    local name = line:match("^Name:%s*(.-)%s*$")
    local group = line:match("^#%s*(%S.-)%s*$")
    local r, g, b, label = line:match("^%s*(%d+)%s+(%d+)%s+(%d+)%s*(.-)%s*$")
    if name then
      palette.name = name
    elseif group then
      folder = slug(group)
    elseif r then
      local id = (folder ~= "" and (folder .. "/") or "") .. slug(label ~= "" and label or ("%02x%02x%02x"):format(r, g, b))
      if seen[id] then id = id .. "-" .. (#palette.colours + 1) end
      seen[id] = true
      palette.colours[#palette.colours + 1] = { id = id .. ".png", name = label ~= "" and label or id, folder = folder,
                                                r = tonumber(r), g = tonumber(g), b = tonumber(b) }
    end
  end
  return palette
end

local function write_png(session, item, target)
  local c = session.by_id[item.id]
  local size = math.max(1, math.min(256, math.floor(tonumber(session.option("size", 16)) or 16)))
  assets.mkdirs(target:match("^(.*)/[^/]*$"))
  local file = assert(io.open(target, "wb"))
  file:write(png(c.r, c.g, c.b, size))
  file:close()
  return target
end

plugin.source {
  kind = "swatches",
  title = "Palette swatches (GIMP .gpl)",
  locations = { "file:.gpl" },
  options = { { name = "size", type = "number", default = 16, title = "Swatch size in pixels" } },
  conformance = { location = "fixture/frontier.gpl" },

  --- Read the palette once per session; its name is the title.
  open = function(session)
    local palette = read_palette(session.location)
    session.title = palette.name
    session.palette, session.by_id = palette, {}
    local revision = {}
    for _, c in ipairs(palette.colours) do
      session.by_id[c.id] = c
      revision[#revision + 1] = ("%02x%02x%02x"):format(c.r, c.g, c.b)
    end
    session.revision = #palette.colours .. "-" .. table.concat(revision):sub(1, 32)
  end,

  --- Every colour: a texture named after it, in the folder of its group.
  items = function(session)
    local items = {}
    for i, c in ipairs(session.palette.colours) do
      items[i] = assets.item(c.id, { name = c.name, revision = ("%02x%02x%02x"):format(c.r, c.g, c.b),
                                     metadata = { colour = ("#%02x%02x%02x"):format(c.r, c.g, c.b) } })
    end
    return items
  end,

  --- The swatch is its own thumbnail.
  thumbnail = function(session, item, size, into)
    return write_png(session, item, into .. "/thumbnail.png")
  end,

  fetch_item = function(session, item, into, job)
    return write_png(session, item, job.wrote(into .. "/" .. item.id))
  end,
}

return plugin
