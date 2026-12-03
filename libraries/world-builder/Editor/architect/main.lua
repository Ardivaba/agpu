-- The architect: reads Town.rules (a small language, its grammar written in LPeg) and designs a house for every lot.
local agpu = require("agpu")
local lpeg = require("lpeg")
local P, R, S, C, Ct, Cg, V = lpeg.P, lpeg.R, lpeg.S, lpeg.C, lpeg.Ct, lpeg.Cg, lpeg.V

local space = (S(" \t\r\n") + P("#") * (1 - P("\n")) ^ 0) ^ 0
local function token(p) return p * space end
local word = token(C(R("az") * (R("az") + "-") ^ 0))
local number = token(R("09") ^ 1 * (P(".") * #R("09") * R("09") ^ 1) ^ -1 / tonumber)
local range = Ct(Cg(number, "from") * token(P("..")) * Cg(number, "to"))
local value = range + number + Ct(word * (token(P("|")) * word) ^ 0)
local setting = Ct(Cg(word - P("}"), "name") * token(P(":")) * Cg(value, "value"))
local house = Ct(token(P("house")) * Cg(word, "name") * token(P("{")) * Cg(Ct(setting ^ 0), "settings") * token(P("}")))
local grammar = space * Ct(house ^ 0) * (P(-1) + lpeg.Cp() / function(at) return { stopped = at } end)

local function read(text)
  local houses, stop = grammar:match(text)
  if stop then
    local _, line = text:sub(1, stop.stopped):gsub("\n", "")
    error("Town.rules, line " .. (line + 1) .. ": this is not a rule", 0)
  end
  if #houses == 0 then error("Town.rules has no houses in it", 0) end
  for _, h in ipairs(houses) do for _, s in ipairs(h.settings) do h[s.name] = s.value end end
  return houses
end

local function generator(seed)
  local s = seed % 2147483647
  if s <= 0 then s = s + 2147483646 end
  return function() s = s * 48271 % 2147483647; return s / 2147483647 end
end

local function within(r, v) return r == nil or (v >= r.from and v <= r.to) end
local function pick(v, next, default)
  if v == nil then return default end
  if type(v) ~= "table" then return v end
  if v.from then return v.from + (v.to - v.from) * next() end
  return v[1 + math.floor(next() * #v)]
end

local plugin = agpu.plugin()
plugin.service("architect", {
  -- lots: { { area, center (0 at the edge of town .. 1 in the middle) } }
  design = function(params)
    local houses, out = read(params.rules), {}
    for i, lot in ipairs(params.lots) do
      local next = generator(params.seed * 7919 + i * 104729)
      next(); next()
      local fits, total = {}, 0
      for _, h in ipairs(houses) do
        if within(h.center, lot.center) and within(h.area, lot.area) then
          fits[#fits + 1] = h
          total = total + (h.chance or 1)
        end
      end
      if #fits == 0 then fits, total = { houses[1] }, houses[1].chance or 1 end
      local roll, chosen = next() * total, fits[#fits]
      for _, h in ipairs(fits) do
        roll = roll - (h.chance or 1)
        if roll <= 0 then chosen = h; break end
      end
      local floors = pick(chosen.floors, next, 2)
      out[i] = {
        house = chosen.name, floors = math.max(1, math.floor(floors + 0.5)), walls = pick(chosen.walls, next, "cream"),
        roof = pick(chosen.roof, next, "hip"), tiles = pick(chosen.tiles, next, "red"), pitch = pick(chosen.pitch, next, 35),
        ground = pick(chosen.ground, next, "door"), windows = pick(chosen.windows, next, "plain"),
        bay = pick(chosen.bay, next, 2.8), height = pick(chosen.height, next, 3), chimney = next() < pick(chosen.chimneys, next, 0),
      }
    end
    return { houses = agpu.array(out) }
  end,
})
