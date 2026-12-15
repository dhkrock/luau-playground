local log = {}
local proxy = setmetatable({}, {__index = function(t, k) return k .. "!" end, __newindex = function(t, k, v) rawset(t, k, v * 2) end})
print(proxy.foo) proxy.x = 5 print(proxy.x, rawget(proxy, "x"), rawget(proxy, "nope"))
local base = {greet = function() return "hi" end} local derived = setmetatable({}, {__index = base}) print(derived.greet())
local chain = setmetatable({}, {__index = setmetatable({}, {__index = {deep = "yes"}})}) print(chain.deep)
local ro = setmetatable({}, {__newindex = function() error("readonly") end}) print(pcall(function() ro.x = 1 end) == false)
