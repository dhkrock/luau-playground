import { describe, expect, it } from "./harness";
import { runSource } from "../src/lang";

function out(src: string): string {
  const r = runSource(src);
  if (r.error) throw new Error(r.error);
  return r.output.join("\n");
}
function err(src: string): string {
  const r = runSource(src);
  expect(r.error).not.toBeNull();
  return r.error!;
}

describe("basics", () => {
  it("prints values with Lua formatting", () => {
    expect(out(`print(1, 2.5, "hi", true, nil, 10/2, 1/0, -1/0)`)).toBe("1\t2.5\thi\ttrue\tnil\t5\tinf\t-inf");
    expect(out(`print(0.1 + 0.2)`)).toBe("0.30000000000000004");
    expect(out(`print(2^53)`)).toBe("9007199254740992");
    expect(out(`print(1e300 * 10)`)).toBe("1e+301");
  });

  it("handles arithmetic and precedence", () => {
    expect(out(`print(2 + 3 * 4 ^ 2 / 8)`)).toBe("8");
    expect(out(`print(-2 ^ 2)`)).toBe("-4");
    expect(out(`print(2 ^ 3 ^ 2)`)).toBe("512");
    expect(out(`print(7 // 2, -7 // 2, 7 % 3, -7 % 3, 7 % -3)`)).toBe("3\t-4\t1\t2\t-2");
    expect(out(`print("10" + 5, "3" * "4")`)).toBe("15\t12");
  });

  it("concatenates", () => {
    expect(out(`print("a" .. "b" .. 1 .. 2)`)).toBe("ab12");
    expect(out(`print(1 .. "")`)).toBe("1");
  });

  it("short-circuits logic", () => {
    expect(out(`print(nil or "x", false and error("no"), 1 and 2, nil and 1)`)).toBe("x\tfalse\t2\tnil");
    expect(out(`print(not nil, not 0)`)).toBe("true\tfalse");
  });

  it("supports long strings, escapes and comments", () => {
    expect(out(`--[[ block\ncomment ]] print([[line1\nline2]]) -- trailing`)).toBe("line1\nline2");
    expect(out(`print("tab\\there", "\\65\\x42", 'q\\'s')`)).toBe("tab\there\tAB\tq's");
    expect(out(`print(0xff, 1_000_000, 0b101)`)).toBe("255\t1000000\t5");
  });
});

describe("control flow", () => {
  it("runs loops", () => {
    expect(out(`local s = 0 for i = 1, 10 do s += i end print(s)`)).toBe("55");
    expect(out(`for i = 10, 1, -3 do io = (io or "") .. i .. " " end print(io)`)).toBe("10 7 4 1 ");
    expect(out(`local i = 0 while true do i += 1 if i > 4 then break end end print(i)`)).toBe("5");
    expect(out(`local i = 0 repeat local j = i i += 1 until j >= 3 print(i)`)).toBe("4");
  });

  it("supports continue", () => {
    expect(out(`local t = {} for i = 1, 6 do if i % 2 == 0 then continue end table.insert(t, i) end print(table.concat(t, ","))`)).toBe("1,3,5");
  });

  it("handles if/elseif/else and if-expressions", () => {
    const src = `
      local function grade(n)
        if n >= 90 then return "A" elseif n >= 80 then return "B" else return "C" end
      end
      print(grade(95), grade(85), grade(10))
      local x = if 5 > 3 then "yes" else "no"
      print(x)`;
    expect(out(src)).toBe("A\tB\tC\nyes");
  });

  it("guards against infinite loops", () => {
    const r = runSource(`while true do end`, { maxSteps: 10_000 });
    expect(r.error).toMatch(/exceeded/);
  });
});

describe("functions", () => {
  it("supports closures", () => {
    const src = `
      local function counter()
        local n = 0
        return function() n += 1 return n end
      end
      local a, b = counter(), counter()
      a() a()
      print(a(), b())`;
    expect(out(src)).toBe("3\t1");
  });

  it("supports recursion", () => {
    expect(out(`local function fib(n) if n < 2 then return n end return fib(n-1) + fib(n-2) end print(fib(20))`)).toBe("6765");
  });

  it("handles multiple returns and varargs", () => {
    const src = `
      local function f(...) return select("#", ...), ... end
      print(f(1, nil, 3))
      local function g() return 1, 2, 3 end
      local t = {g(), g()}
      print(#t, (g()))
      print(select(-1, "a", "b"))`;
    expect(out(src)).toBe("3\t1\tnil\t3\n4\t1\nb");
  });

  it("reports a stack overflow instead of crashing", () => {
    expect(err(`local function f() return 1 + f() end f()`)).toMatch(/stack overflow/);
  });
});

describe("tables & metatables", () => {
  it("handles array and hash parts", () => {
    const src = `
      local t = {10, 20, 30, x = 1, ["y z"] = 2}
      t[#t + 1] = 40
      print(#t, t[4], t.x, t["y z"])
      t[4] = nil
      print(#t)`;
    expect(out(src)).toBe("4\t40\t1\t2\n3");
  });

  it("iterates with pairs, ipairs and generalized iteration", () => {
    const src = `
      local t = {"a", "b", "c"}
      for i, v in ipairs(t) do io = (io or "") .. i .. v end
      print(io)
      local n = 0
      for k, v in pairs({a=1, b=2, c=3}) do n += v end
      print(n)
      local s = ""
      for _, v in {5, 6} do s ..= v end
      print(s)`;
    expect(out(src)).toBe("1a2b3c\n6\n56");
  });

  it("supports OOP with __index and methods", () => {
    const src = `
      local Animal = {}
      Animal.__index = Animal
      function Animal.new(name, sound)
        return setmetatable({name = name, sound = sound}, Animal)
      end
      function Animal:speak() return self.name .. " says " .. self.sound end
      local Dog = setmetatable({}, {__index = Animal})
      Dog.__index = Dog
      function Dog.new(name) local d = Animal.new(name, "woof") return setmetatable(d, Dog) end
      function Dog:fetch() return self.name .. " fetches!" end
      local d = Dog.new("Rex")
      print(d:speak())
      print(d:fetch())`;
    expect(out(src)).toBe("Rex says woof\nRex fetches!");
  });

  it("supports operator metamethods", () => {
    const src = `
      local V = {}
      V.__index = V
      V.__add = function(a, b) return V.new(a.x + b.x, a.y + b.y) end
      V.__eq = function(a, b) return a.x == b.x and a.y == b.y end
      V.__tostring = function(v) return "(" .. v.x .. ", " .. v.y .. ")" end
      V.__len = function(v) return math.sqrt(v.x^2 + v.y^2) end
      V.__call = function(v, k) return v.x * k end
      function V.new(x, y) return setmetatable({x = x, y = y}, V) end
      local a = V.new(1, 2) + V.new(2, 2)
      print(tostring(a), a == V.new(3, 4), #a, a(10))`;
    expect(out(src)).toBe("(3, 4)\ttrue\t5\t30");
  });
});

describe("strings", () => {
  it("has string methods", () => {
    expect(out(`local s = "Hello" print(s:upper(), s:len(), #s, s:sub(2, -2), s:rep(2), s:byte(1))`))
      .toBe("HELLO\t5\t5\tell\tHelloHello\t72");
  });

  it("formats strings", () => {
    expect(out(`print(string.format("%d|%5.2f|%-4s|%x|%q|%03d", 42, 3.14159, "ab", 255, 'say "hi"', 7))`))
      .toBe(`42| 3.14|ab  |ff|"say \\"hi\\""|007`);
  });

  it("supports Lua patterns", () => {
    expect(out(`print(string.find("hello world", "o w"))`)).toBe("5\t7");
    expect(out(`print(string.match("key = value", "(%w+)%s*=%s*(%w+)"))`)).toBe("key\tvalue");
    expect(out(`print(("2024-06-01"):match("^(%d+)-(%d+)-(%d+)$"))`)).toBe("2024\t06\t01");
    expect(out(`local w = {} for word in ("one two  three"):gmatch("%a+") do table.insert(w, word) end print(#w, w[3])`)).toBe("3\tthree");
    expect(out(`print(("hello world"):gsub("o", "0"))`)).toBe("hell0 w0rld\t2");
    expect(out(`print(("abc"):gsub("%w", "%0%0"))`)).toBe("aabbcc\t3");
    expect(out(`print(("$name is $age"):gsub("%$(%w+)", {name = "Ana", age = 21}))`)).toBe("Ana is 21\t2");
    expect(out(`print(("f(a(b)c)d"):match("%b()"))`)).toBe("(a(b)c)");
    expect(out(`print(("THE (quick) fox"):find("%f[%a]%a+", 5))`)).toBe("6\t10");
    expect(out(`print(string.gsub("abc", "", "-"))`)).toBe("-a-b-c-\t4");
  });

  it("supports interpolated strings", () => {
    expect(out("local name, n = \"Ana\", 3 print(`hi {name}, {n * 2} items, {{}}` )".replace("{{}}", "\\{x\\}"))).toBe("hi Ana, 6 items, {x}");
  });

  it("splits", () => {
    expect(out(`local p = ("a,b,c"):split(",") print(#p, p[2])`)).toBe("3\tb");
  });
});

describe("stdlib", () => {
  it("sorts with and without comparators", () => {
    expect(out(`local t = {5, 2, 8, 1} table.sort(t) print(table.concat(t, " "))`)).toBe("1 2 5 8");
    expect(out(`local t = {5, 2, 8, 1} table.sort(t, function(a, b) return a > b end) print(table.concat(t, " "))`)).toBe("8 5 2 1");
  });

  it("inserts and removes", () => {
    expect(out(`local t = {1, 2, 3} table.insert(t, 1, 0) print(table.remove(t), table.concat(t, ","))`)).toBe("3\t0,1,2");
  });

  it("has math helpers", () => {
    expect(out(`print(math.floor(3.7), math.max(1, 9, 4), math.clamp(15, 0, 10), math.abs(-2))`)).toBe("3\t9\t10\t2");
    expect(out(`math.randomseed(42) local a = math.random(1, 100) math.randomseed(42) print(a == math.random(1, 100))`)).toBe("true");
  });

  it("pcall catches errors with positions", () => {
    expect(out(`print(pcall(function() error("boom") end))`)).toBe("false\t[line 1] boom");
    expect(out(`print(pcall(error, {code = 1}))`)).toMatch(/^false\ttable: /);
    expect(out(`print(pcall(function() local x = nil; return x.y end))`)).toBe("false\t[line 1] attempt to index nil 'x' with 'y'");
  });

  it("converts numbers", () => {
    expect(out(`print(tonumber("42"), tonumber("0x10"), tonumber("z", 36), tonumber("abc"), tostring(12))`)).toBe("42\t16\t35\tnil\t12");
  });
});

describe("Luau type annotations", () => {
  it("parses and ignores types", () => {
    const src = `
      type Point = { x: number, y: number }
      export type Maybe<T> = T?
      local function add(a: number, b: number): number
        return a + b
      end
      local p: Point = { x = 1, y = 2 }
      local f: (number) -> string = function(n: number): string return tostring(n) end
      local u: string | number = 5
      local function first<T>(list: {T}): T? return list[1] end
      print(add(p.x, p.y), f(7), u, first({9}), (u :: number) + 1)`;
    expect(out(src)).toBe("3\t7\t5\t9\t6");
  });
});

describe("errors", () => {
  it("reports syntax errors with line numbers", () => {
    expect(err(`local x = \nif`)).toMatch(/line 2/);
    expect(err(`for i = 1, 3 do\n print(i)\n`)).toMatch(/expected 'end'.*line 1/);
  });

  it("reports runtime errors helpfully", () => {
    expect(err(`local t = {}\nt.x.y = 1`)).toBe("[line 2] attempt to index nil with 'y'");
    expect(err(`foo()`)).toBe("[line 1] attempt to call a nil value (global 'foo')");
    expect(err(`print(1 < "2")`)).toBe("[line 1] attempt to compare number < string");
    expect(err(`print({} .. "x")`)).toBe("[line 1] attempt to concatenate table with string");
  });

  it("says when a program runs out of memory, not that it recursed", () => {
    expect(err(`local s = "x"\nfor i = 1, 40 do s = s .. s end`)).toBe("[line 2] not enough memory");
    expect(out(`print(pcall(function() local s = "x" for i = 1, 40 do s = s .. s end end))`)).toBe("false\tnot enough memory");
    expect(err(`local function f() return f() + 1 end\nf()`)).toMatch(/stack overflow/);
  });

  it("points out libraries and Roblox names that aren't here", () => {
    expect(err(`coroutine.wrap(print)`)).toMatch(/coroutines aren't supported/);
    expect(err(`wait(1)`)).toMatch(/'wait' is part of Roblox/);
    expect(err(`game:GetService("Players")`)).toMatch(/attempt to index nil 'game' with 'GetService' \('game' is part of Roblox/);
    expect(err(`local game = {}\nprint(game.x.y)`)).toBe("[line 2] attempt to index nil with 'y'");
  });

  it("ignores a byte order mark at the start", () => {
    expect(out(`\uFEFFprint("hi")`)).toBe("hi");
  });
});
