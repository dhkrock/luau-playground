for i = 1, 3 do io_ = (io_ or "") .. i end print(io_)
for i = 3, 1, -1 do io2 = (io2 or "") .. i end print(io2)
for i = 1, 0 do print("never") end
for i = 1, 2, 0.5 do io3 = (io3 or "") .. i .. " " end print(io3)
local i = 10 for i = 1, 2 do end print(i)
local n = 0 while n < 5 do n += 1 if n == 3 then break end end print(n)
local r = 0 repeat local x = r r += 1 until x >= 2 print(r)
for i = 1, 5 do if i % 2 == 0 then continue end io4 = (io4 or "") .. i end print(io4)
local k = 0 while true do k += 1 if k < 3 then continue end break end print(k)
