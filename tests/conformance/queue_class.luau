local Queue = {} Queue.__index = Queue
function Queue.new() return setmetatable({first = 1, last = 0, items = {}}, Queue) end
function Queue:push(v) self.last += 1 self.items[self.last] = v end
function Queue:pop() if self.first > self.last then return nil end local v = self.items[self.first] self.items[self.first] = nil self.first += 1 return v end
local q = Queue.new() for i = 1, 5 do q:push(i * 10) end print(q:pop(), q:pop(), q.last - q.first + 1)
