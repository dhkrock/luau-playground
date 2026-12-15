export interface Example {
  name: string;
  code: string;
}

export const EXAMPLES: Example[] = [
  {
    name: "hello",
    code: `-- Ctrl+Enter (or Cmd+Enter) runs the program.
local name = "world"
print(\`hello, {name}!\`)

local total = 0
for i = 1, 10 do
  total += i
end
print("1 + 2 + ... + 10 =", total)
`,
  },
  {
    name: "closures",
    code: `-- Each counter keeps its own private n.
local function makeCounter(step: number)
  local n = 0
  return function()
    n += step
    return n
  end
end

local byOne, byTen = makeCounter(1), makeCounter(10)
byOne(); byOne()
byTen()
print(byOne(), byTen())  --> 3  20
`,
  },
  {
    name: "classes",
    code: `-- Inheritance with metatables, the usual Roblox pattern.
local Animal = {}
Animal.__index = Animal

function Animal.new(name: string, sound: string)
  local self = setmetatable({}, Animal)
  self.name = name
  self.sound = sound
  return self
end

function Animal:speak()
  return \`{self.name} says {self.sound}\`
end

local Dog = setmetatable({}, { __index = Animal })
Dog.__index = Dog

function Dog.new(name: string)
  local self = Animal.new(name, "woof")
  return setmetatable(self, Dog)
end

function Dog:fetch(thing: string)
  return \`{self.name} brings back the {thing}\`
end

local rex = Dog.new("Rex")
print(rex:speak())
print(rex:fetch("stick"))
print(getmetatable(rex) == Dog)
`,
  },
  {
    name: "loot table",
    code: `-- Weighted random drops, like the treasure rolls in Magnet Toss.
local LOOT = {
  { item = "Rusty Can",     weight = 50 },
  { item = "Old Boot",      weight = 30 },
  { item = "Silver Coin",   weight = 15 },
  { item = "Golden Anchor", weight = 4  },
  { item = "Kraken Pearl",  weight = 1  },
}

local totalWeight = 0
for _, entry in LOOT do
  totalWeight += entry.weight
end

local function roll()
  local r = math.random() * totalWeight
  for _, entry in LOOT do
    r -= entry.weight
    if r <= 0 then
      return entry.item
    end
  end
  return LOOT[#LOOT].item
end

math.randomseed(7)
local counts = {}
local ROLLS = 10000
for _ = 1, ROLLS do
  local item = roll()
  counts[item] = (counts[item] or 0) + 1
end

for _, entry in LOOT do
  local n = counts[entry.item] or 0
  local bar = string.rep("#", math.round(n / ROLLS * 60))
  print(string.format("%-14s %5d  %s", entry.item, n, bar))
end
`,
  },
  {
    name: "word count",
    code: `-- Lua patterns: gmatch, gsub, and friends.
local text = [[
It was the best of times, it was the worst of times,
it was the age of wisdom, it was the age of foolishness
]]

local counts = {}
for word in text:lower():gmatch("%a+") do
  counts[word] = (counts[word] or 0) + 1
end

local words = {}
for word in counts do
  table.insert(words, word)
end
table.sort(words, function(a, b)
  if counts[a] ~= counts[b] then
    return counts[a] > counts[b]
  end
  return a < b
end)

for i = 1, 5 do
  print(words[i], counts[words[i]])
end

print(("2026-12-14"):gsub("(%d+)-(%d+)-(%d+)", "%2/%3/%1"))
`,
  },
  {
    name: "quicksort",
    code: `local function quicksort(t, lo, hi)
  lo = lo or 1
  hi = hi or #t
  if lo >= hi then return t end

  local pivot = t[hi]
  local i = lo - 1
  for j = lo, hi - 1 do
    if t[j] <= pivot then
      i += 1
      t[i], t[j] = t[j], t[i]
    end
  end
  t[i + 1], t[hi] = t[hi], t[i + 1]

  quicksort(t, lo, i)
  quicksort(t, i + 2, hi)
  return t
end

local nums = {}
for i = 1, 20 do
  nums[i] = math.random(1, 99)
end
print("before:", table.concat(nums, " "))
print("after: ", table.concat(quicksort(nums), " "))
`,
  },
  {
    name: "life",
    code: `-- Conway's Game of Life on a small wrapping grid.
local W, H = 24, 10
local grid = {}
for y = 1, H do
  grid[y] = {}
  for x = 1, W do grid[y][x] = false end
end

-- a glider and a blinker
for _, p in { {2,1}, {3,2}, {1,3}, {2,3}, {3,3}, {15,5}, {16,5}, {17,5} } do
  grid[p[2]][p[1]] = true
end

local function neighbours(x, y)
  local n = 0
  for dy = -1, 1 do
    for dx = -1, 1 do
      if dx ~= 0 or dy ~= 0 then
        local nx = (x + dx - 1) % W + 1
        local ny = (y + dy - 1) % H + 1
        if grid[ny][nx] then n += 1 end
      end
    end
  end
  return n
end

local function step()
  local nextGrid = {}
  for y = 1, H do
    nextGrid[y] = {}
    for x = 1, W do
      local n = neighbours(x, y)
      nextGrid[y][x] = n == 3 or (grid[y][x] and n == 2)
    end
  end
  grid = nextGrid
end

for gen = 0, 3 do
  print(\`generation {gen}\`)
  for y = 1, H do
    local row = {}
    for x = 1, W do row[x] = if grid[y][x] then "o" else "." end
    print(table.concat(row))
  end
  step()
end
`,
  },
  {
    name: "errors",
    code: `-- Runtime errors point at the line that caused them.
local ok, err = pcall(function()
  local player = { stats = nil }
  return player.stats.coins
end)
print("caught:", err)

-- error() can throw any value, not just strings
local ok2, payload = pcall(error, { code = 404 })
print("payload code:", payload.code)

-- This one is not caught, so the run stops here:
local inventory = {}
print(inventory.sword.damage)
`,
  },
];
