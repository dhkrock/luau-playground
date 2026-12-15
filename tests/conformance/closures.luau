local fns = {} for i = 1, 3 do fns[i] = function() return i end end print(fns[1](), fns[2](), fns[3]())
local function counter() local c = 0 return function() c += 1 return c end end
local a, b = counter(), counter() a() a() print(a(), b())
local x = 1 local function f() return x end x = 2 print(f())
local function outer() local v = 0 local function inc() v += 1 end local function get() return v end return inc, get end
local inc, get = outer() inc() inc() print(get())
