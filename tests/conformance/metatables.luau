local V = {} V.__index = V
function V.new(x, y) return setmetatable({x = x, y = y}, V) end
V.__add = function(a, b) return V.new(a.x + b.x, a.y + b.y) end
V.__sub = function(a, b) return V.new(a.x - b.x, a.y - b.y) end
V.__mul = function(a, k) return V.new(a.x * k, a.y * k) end
V.__unm = function(a) return V.new(-a.x, -a.y) end
V.__eq = function(a, b) return a.x == b.x and a.y == b.y end
V.__lt = function(a, b) return a.x < b.x end
V.__le = function(a, b) return a.x <= b.x end
V.__len = function(a) return 99 end
V.__concat = function(a, b) return "V..V" end
V.__tostring = function(v) return "(" .. v.x .. "," .. v.y .. ")" end
V.__call = function(self, k) return self.x * k end
function V:mag() return math.sqrt(self.x ^ 2 + self.y ^ 2) end
local a, b = V.new(1, 2), V.new(3, 4)
print(tostring(a + b), tostring(b - a), tostring(a * 3), tostring(-a), a == V.new(1, 2), a ~= b, a < b, a <= b, b > a, #a, a .. b, a(10), b:mag())
