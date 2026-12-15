type Point = {x: number, y: number}
export type Callback<T> = (T) -> ()
local function dist(a: Point, b: Point): number return math.sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2) end
local p: Point = {x = 0, y = 0}
local q = {x = 3, y = 4} :: Point
local arr: {number} = {1, 2, 3}
local m: {[string]: boolean} = {a = true}
local opt: string? = nil
local u: number | string = "u"
local function id<T>(v: T): T return v end
local function multi(): (number, string) return 1, "s" end
local fnt: (a: number, b: number) -> number = function(a, b) return a + b end
print(dist(p, q), #arr, m.a, opt, u, id(5), multi(), fnt(1, 2))
