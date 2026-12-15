local t = {1, 2, 3, nil, 5}
print(#{1, 2, 3}, #{}, #{n = 1}, t[5], #"")
local a = {} a[1] = "x" a[2] = "y" a[3] = "z" a[2] = nil print(a[1], a[2], a[3])
local b = {} for i = 1, 10 do b[i] = i * i end print(#b, b[10]) b[#b] = nil print(#b)
local c = {10, 20, 30, x = 1, [100] = 2, ["k"] = 3} print(c[1], c.x, c[100], c.k, c["x"])
local d = {[1] = "a", [2] = "b", [3.0] = "c"} print(d[3], #d)
