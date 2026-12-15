local t = {z = 1, a = 2, m = 3, [1] = "one", [2] = "two"}
local keys = {} for k in pairs(t) do keys[#keys + 1] = tostring(k) end table.sort(keys) print(table.concat(keys, ","))
local n = 0 for _ in t do n += 1 end print(n)
local ks = {} for k, v in next, {x = 1, y = 2} do ks[#ks + 1] = k .. v end table.sort(ks) print(table.concat(ks, ","))
