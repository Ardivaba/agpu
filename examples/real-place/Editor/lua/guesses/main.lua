-- The map knows where a building stands, seldom how it looks. Place.rules (a small language, its grammar in LPeg) says
-- what to assume; whatever the map does say always wins, and how tall the known neighbours are counts for more than a rule.
local agpu = require("agpu")
local lpeg = require("lpeg")
local P, R, S, C, Ct, Cg = lpeg.P, lpeg.R, lpeg.S, lpeg.C, lpeg.Ct, lpeg.Cg

local space = (S(" \t\r\n") + P("#") * (1 - P("\n")) ^ 0) ^ 0
local function token(p) return p * space end
local word = token(C(R("az") * (R("az", "09") + S("-_")) ^ 0))
local number = token(R("09") ^ 1 * (P(".") * #R("09") * R("09") ^ 1) ^ -1 / tonumber)
local range = Ct(Cg(number, "from") * token(P("..")) * Cg(number, "to"))
local value = range + number + Ct(word * (token(P("|")) * word) ^ 0)
local setting = Ct(Cg(word, "name") * token(P(":")) * Cg(value, "value"))
local rule = Ct(token(P("when")) * Cg(word, "name") * token(P("{")) * Cg(Ct(setting ^ 0), "settings") * token(P("}")))
local grammar = space * Ct(rule ^ 0) * (P(-1) + lpeg.Cp() / function(at) return { stopped = at } end)

local function read(text)
  local rules, stop = grammar:match(text)
  if stop then
    local _, line = text:sub(1, stop.stopped):gsub("\n", "")
    error("Place.rules, line " .. (line + 1) .. ": this is not a rule", 0)
  end
  for _, r in ipairs(rules) do for _, s in ipairs(r.settings) do r[s.name] = s.value end end
  return rules
end

local function has(list, w)
  if list == nil then return true end
  for _, v in ipairs(list) do if v == w then return true end end
  return false
end
local function within(r, v) return r == nil or (v >= r.from and v <= r.to) end

local plugin = agpu.plugin()
plugin.service("guesses", {
  -- buildings: { { kind, area, dense (0..1: how built-up it is around), near (floors the known neighbours have, or nil), key } }
  fill = function(params)
    local rules, out = read(params.rules), {}
    for i, b in ipairs(params.buildings) do
      local seed = (b.key * 48271 + 11) % 2147483647
      local function next() seed = seed * 48271 % 2147483647; return seed / 2147483647 end
      next(); next()
      local made = {}
      for _, r in ipairs(rules) do                    -- later rules speak over earlier ones
        if has(r.kind, b.kind) and within(r.area, b.area) and within(r.dense, b.dense) then
          for _, s in ipairs(r.settings) do
            if s.name ~= "kind" and s.name ~= "area" and s.name ~= "dense" then
              local v = s.value
              if type(v) == "table" then
                if v.from then made[s.name] = v.from + (v.to - v.from) * next() else made[s.name] = v[1 + math.floor(next() * #v)] end
              else made[s.name] = v end
            end
          end
        end
      end
      local floors = made.floors or 2
      if type(b.near) == "number" and b.near > 0 and not made.alone then floors = b.near + (floors - b.near) * 0.35 end
      made.floors = math.max(1, math.floor(floors + 0.5))
      out[i] = made
    end
    return { buildings = agpu.array(out) }
  end,
})
