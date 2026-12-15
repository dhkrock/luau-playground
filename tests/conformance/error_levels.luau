print(pcall(error)) print(pcall(error, nil)) print(pcall(error, "x", 0)) print(pcall(pcall, error, "e"))
local ok, e = pcall(function() error("in fn") end) print(ok, (e:gsub("^.-:%d+: ", ""):gsub("^%[line %d+%] ", "")))
