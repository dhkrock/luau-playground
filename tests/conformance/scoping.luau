local x = 1 do local x = 2 print(x) end print(x)
local function shadow(x) x = x + 1 return x end print(shadow(1), x)
g_global = 5 local function readg() return g_global end print(readg())
local y = 1 if true then local y = 2 end print(y)
