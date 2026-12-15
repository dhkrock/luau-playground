# luau-playground

A Luau interpreter I wrote from scratch in TypeScript, plus a small editor that runs it in the browser.

**Try it:** https://dhkrock.github.io/luau-playground/

![The playground running the loot table example](docs/screenshot.png)

I write a lot of Luau for Roblox (see [Magnet Toss](https://github.com/dhkrock/magnet-toss)) and wanted to know
what actually happens between typing `local x = 1` and the value showing up. So this is the whole pipeline,
written by hand with no Lua VM underneath:

```
source ──► lexer ──► tokens ──► parser ──► syntax tree ──► interpreter ──► output
           lexer.ts             parser.ts                  interpreter.ts + stdlib.ts
```

The playground has tabs that show the token stream and the syntax tree for whatever is in the editor,
which turned out to be the most fun part to poke at.

## What works

- `local`, globals, closures, recursion, varargs (`...`, `select`), multiple returns
- `if`/`elseif`/`else`, `while`, `repeat … until`, numeric and generic `for`, `break`
- Luau extras: `continue`, compound assignment (`+=`, `..=` …), `if … then … else` expressions,
  string interpolation (`` `hi {name}` ``), generalized iteration (`for k, v in t do`)
- Luau type annotations (`local x: number`, generics, `type`/`export type`, `::` casts) are
  parsed and discarded, which is what the runtime does when you don't run the type checker
- Tables with a separate array part, so `#t` and `t[#t + 1] = v` are O(1)
- Metatables: `__index`, `__newindex`, `__call`, `__tostring`, `__eq`, `__lt`, `__le`, `__len`,
  `__concat`, `__unm` and the arithmetic operators
- Lua patterns, ported from the reference C implementation: classes, sets, `* + - ?`,
  captures, position captures, `%b`, `%f`, back-references
- Most of `string` (`format`, `find`, `match`, `gmatch`, `gsub`, `split` …), `table`, `math`, `utf8`,
  plus `pcall`, `xpcall`, `error`, `assert`, `setmetatable`, `tostring`/`tonumber`
- Strings are byte strings like in real Luau, so `#"é"` is 2 and `string.byte` sees UTF-8 bytes
- Error messages with line numbers, written to read like Luau's own:
  `[line 2] attempt to index nil with 'y'`

Not done yet: coroutines, `goto`, `bit32` and the type checker. Roblox's API (`game`, `Instance`,
`task`, `wait`…) isn't part of Luau itself, so it isn't here; using it gets an error that says so.

## How it's built

**Lexer** (`src/lang/lexer.ts`). Hand-written scanner. Handles long brackets (`[==[ … ]==]`),
all of Lua's escape sequences, hex/binary/underscore number literals, and interpolated
strings, which it splits into literal pieces and embedded expression source.

**Parser** (`src/lang/parser.ts`). Recursive descent for statements and precedence climbing for
binary operators, using the same priority table as the reference Lua parser (so `-2 ^ 2` is `-4`
and `..` and `^` are right-associative). Type annotations are skipped by a small type parser
rather than with regexes, so things like `(number, string) -> {[string]: boolean}?` don't confuse it.

**Interpreter** (`src/lang/interpreter.ts`). A tree-walking evaluator. Control flow
(`break`, `continue`, `return`) is passed back up as signal values instead of using exceptions,
which kept it simple and fast enough. Lexical scopes are a chain of maps that closures capture.

**Safety.** Programs run in a Web Worker, so an infinite loop never freezes the page. There is
also a step budget (each statement and loop iteration costs one step) and a call-depth limit
that turns runaway recursion into a normal `stack overflow` error.

## Running it locally

```sh
npm install
npm run dev     # playground at http://localhost:5173
npm test        # interpreter test suite
npm run build   # static site in dist/
```

There are two kinds of tests, both run with Node's built-in test runner:

- `tests/interpreter.test.ts` runs each feature end to end, from source text to printed output.
- `tests/conformance/` holds 59 small programs together with the output the official Luau
  CLI printed for them. The test suite runs each one through this interpreter and checks the
  output matches character for character. Building that comparison turned up a dozen
  differences I'd have never noticed by hand, like Luau printing `0.1 + 0.2` as
  `0.30000000000000004`, `string.rep` having no separator argument, `%.0f` rounding 2.5
  down to 2, and `gsub` following Lua 5.1's rules for empty matches.

I also fuzzed the lexer, parser and interpreter with about a million randomly mangled
programs to make sure bad input always produces a normal error message and never crashes
or hangs the page.

## Layout

```
src/lang/      the language: lexer, parser, AST types, interpreter, stdlib, Lua patterns
src/ui/        the playground: editor, highlighting, worker, examples
tests/         interpreter tests
```

MIT licensed.
