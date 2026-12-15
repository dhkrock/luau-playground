local s = "Hello, World"
print(#s, s:len(), s:upper(), s:lower(), s:sub(1, 5), s:sub(-5), s:sub(-100, 2), s:sub(5, 3), s:sub(0), s:sub(3, -3))
print(s:rep(2), ("ab"):rep(3, ","), s:reverse(), s:byte(1, 3), s:byte(-1))
print(("%d items"):format(3), ("x"):rep(0), ("abc"):sub(2, 100))
