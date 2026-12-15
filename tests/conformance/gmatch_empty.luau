local t = {} for m in ("abc"):gmatch("a*") do t[#t+1] = "[" .. m .. "]" end print(table.concat(t))
local u = {} for a, b in ("k1=v1;k2=v2"):gmatch("(%w+)=(%w+)") do u[#u+1] = a .. b end print(table.concat(u, ","))
local p = {} for pos in ("abc"):gmatch("()") do p[#p+1] = pos end print(table.concat(p, ","))
