print(string.char(97, 98, 99), ("abc"):byte(-1), ("%5s|%-5s|"):format("a", "b"), ("x"):rep(3, ""))
print(tostring(123), tostring(-0.5), tostring("s"), tonumber("abc"), tonumber("12abc"), tonumber(" 0x1F "), tonumber("1e3"), tonumber(".5"), tonumber("5."))
print(tonumber("z", 36), tonumber("777", 8), tonumber("102", 2))
local parts = ("a,b,,c"):split(",") print(#parts, parts[3] == "", parts[4])
