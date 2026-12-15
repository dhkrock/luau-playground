local calls = 0 local memo = {} local function slow(n) calls += 1 return n * 2 end
local function fast(n) if memo[n] == nil then memo[n] = slow(n) end return memo[n] end
for i = 1, 10 do fast(i % 3) end print(calls)
