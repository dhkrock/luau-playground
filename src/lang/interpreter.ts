import type { Block, Expr, FunctionBody, Stat } from "./ast";
import { LuauError, LuauThrow } from "./errors";
import { Scope } from "./scope";
import {
  LuaFunction, LuaTable, NativeFunction, formatNumber, isTruthy, rawToString, strToNumber, typeOf,
} from "./values";

type Signal =
  | undefined
  | { type: "break" }
  | { type: "continue" }
  | { type: "return"; values: unknown[] };

const BREAK: Signal = { type: "break" };
const CONTINUE: Signal = { type: "continue" };

const ARITH_EVENTS: Record<string, string> = {
  "+": "__add", "-": "__sub", "*": "__mul", "/": "__div", "//": "__idiv",
  "%": "__mod", "^": "__pow",
};

export interface InterpreterOptions {
  /** Called for every print(). */
  stdout?: (line: string) => void;
  /** Abort after this many statements (guards against infinite loops). */
  maxSteps?: number;
  maxCallDepth?: number;
  /** Called every 65,536 steps, so a host can do housekeeping during a long run. */
  onTick?: () => void;
}

export class Interpreter {
  readonly globals = new LuaTable();
  /** Library table that strings index into, e.g. ("hi"):upper(). */
  stringLib: LuaTable | null = null;
  steps = 0;
  /** Line of the Lua call expression that invoked the running native function, if any. */
  nativeCallLine: number | undefined;
  private pendingCallLine: number | undefined;
  private depth = 0;
  private line = 0;
  private stdout: (line: string) => void;
  private onTick?: () => void;
  private maxSteps: number;
  private maxDepth: number;

  constructor(opts: InterpreterOptions = {}) {
    this.stdout = opts.stdout ?? ((l) => console.log(l));
    this.onTick = opts.onTick;
    this.maxSteps = opts.maxSteps ?? 5_000_000;
    this.maxDepth = opts.maxCallDepth ?? 180;
  }

  print(line: string) {
    this.stdout(line);
  }

  run(block: Block): unknown[] {
    const scope = new Scope(null);
    const sig = this.execBlock(block, scope);
    return sig?.type === "return" ? sig.values : [];
  }

  // ---------- errors ----------
  error(msg: string, line = this.line): never {
    throw new LuauThrow(`[line ${line}] ${msg}`, line);
  }

  /**
   * An error raised by a built-in. It gets the position of the Lua line that
   * called the built-in, or none if another built-in called it (pcall(f, ...)).
   */
  fail(msg: string): never {
    const line = this.nativeCallLine;
    throw new LuauThrow(line === undefined ? msg : `[line ${line}] ${msg}`, line);
  }

  // ---------- statements ----------
  private execBlock(block: Block, scope: Scope): Signal {
    for (const stat of block) {
      const sig = this.exec(stat, scope);
      if (sig) return sig;
    }
    return undefined;
  }

  /** Counts work done; every statement and every loop iteration is one step. */
  private tick(line: number) {
    if (++this.steps > this.maxSteps) {
      throw new LuauError(`script exceeded ${this.maxSteps.toLocaleString()} steps (infinite loop?)`, line);
    }
    if ((this.steps & 0xffff) === 0) this.onTick?.();
  }

  private exec(s: Stat, scope: Scope): Signal {
    this.line = s.line;
    this.tick(s.line);

    switch (s.kind) {
      case "Local": {
        const values = this.evalList(s.values, scope);
        s.names.forEach((n, i) => scope.declare(n, values[i]));
        return;
      }
      case "LocalFunction": {
        // Declare first so the function can call itself recursively.
        scope.declare(s.name, undefined);
        scope.set(s.name, new LuaFunction(s.func, scope));
        return;
      }
      case "Assign": {
        // Evaluate all targets' objects/keys and all values before assigning (Lua semantics).
        const refs = s.targets.map((t) =>
          t.kind === "Index"
            ? { obj: this.eval(t.object, scope), key: this.eval(t.key, scope), t }
            : { obj: null, key: null, t },
        );
        const values = this.evalList(s.values, scope);
        refs.forEach((r, i) => {
          if (r.t.kind === "Name") this.assignName(r.t.name, values[i], scope);
          else this.setIndex(r.obj, r.key, values[i], r.t.line);
        });
        return;
      }
      case "CompoundAssign": {
        const t = s.target;
        if (t.kind === "Name") {
          const cur = this.lookupName(t.name, scope);
          this.assignName(t.name, this.binary(s.op, cur, this.eval(s.value, scope)), scope);
        } else if (t.kind === "Index") {
          const obj = this.eval(t.object, scope);
          const key = this.eval(t.key, scope);
          const cur = this.index(obj, key, t.line);
          this.setIndex(obj, key, this.binary(s.op, cur, this.eval(s.value, scope)), t.line);
        }
        return;
      }
      case "CallStat":
        this.evalMulti(s.call, scope);
        return;
      case "Do":
        return this.execBlock(s.body, new Scope(scope));
      case "While": {
        while (isTruthy(this.eval(s.cond, scope))) {
          this.tick(s.line);
          const sig = this.execBlock(s.body, new Scope(scope));
          if (sig === BREAK) break;
          if (sig && sig !== CONTINUE) return sig;
        }
        return;
      }
      case "Repeat": {
        for (;;) {
          this.tick(s.line);
          // The `until` condition can see locals declared in the body.
          const inner = new Scope(scope);
          const sig = this.execBlock(s.body, inner);
          if (sig === BREAK) break;
          if (sig && sig !== CONTINUE) return sig;
          if (isTruthy(this.eval(s.cond, inner))) break;
        }
        return;
      }
      case "If": {
        for (const c of s.clauses) {
          if (isTruthy(this.eval(c.cond, scope))) return this.execBlock(c.body, new Scope(scope));
        }
        if (s.else) return this.execBlock(s.else, new Scope(scope));
        return;
      }
      case "NumericFor": {
        const start = this.toNumber(this.eval(s.start, scope), "'for' initial value must be a number");
        const limit = this.toNumber(this.eval(s.limit, scope), "'for' limit must be a number");
        const step = s.step ? this.toNumber(this.eval(s.step, scope), "'for' step must be a number") : 1;
        if (step === 0) this.error("'for' step is zero", s.line);
        for (let i = start; step > 0 ? i <= limit : i >= limit; i += step) {
          this.tick(s.line);
          const inner = new Scope(scope);
          inner.declare(s.var, i);
          const sig = this.execBlock(s.body, inner);
          if (sig === BREAK) break;
          if (sig && sig !== CONTINUE) return sig;
        }
        return;
      }
      case "GenericFor": {
        let [iter, state, control] = this.evalList(s.exprs, scope);
        // Luau generalized iteration: `for k, v in t do`
        if (iter instanceof LuaTable && !this.getMetamethod(iter, "__call")) {
          const mm = this.getMetamethod(iter, "__iter");
          if (mm) [iter, state, control] = this.call(mm, [iter]);
          else [iter, state, control] = this.pairs(iter);
        }
        for (;;) {
          this.tick(s.line);
          const results = this.call(iter, [state, control], s.line);
          if (results[0] === undefined) break;
          control = results[0];
          const inner = new Scope(scope);
          s.names.forEach((n, i) => inner.declare(n, results[i]));
          const sig = this.execBlock(s.body, inner);
          if (sig === BREAK) break;
          if (sig && sig !== CONTINUE) return sig;
        }
        return;
      }
      case "Function": {
        const fn = new LuaFunction(s.func, scope);
        const t = s.target;
        if (t.kind === "Name") this.assignName(t.name, fn, scope);
        else if (t.kind === "Index") this.setIndex(this.eval(t.object, scope), this.eval(t.key, scope), fn, t.line);
        return;
      }
      case "Return":
        if (s.values.length === 1 && (s.values[0].kind === "Call" || s.values[0].kind === "MethodCall")) {
          return { type: "return", values: this.evalMulti(s.values[0], scope) };
        }
        return { type: "return", values: this.evalList(s.values, scope) };
      case "Break":
        return BREAK;
      case "Continue":
        return CONTINUE;
    }
  }

  /** Default iteration for `for k, v in t` and pairs(t): a snapshot of the table's keys. */
  pairs(t: LuaTable): [NativeFunction, LuaTable, undefined] {
    const keys: unknown[] = [];
    for (let i = 0; i < t.arr.length; i++) keys.push(i + 1);
    for (const k of t.hash.keys()) keys.push(k);
    let i = 0;
    const iter = new NativeFunction("next", () => {
      while (i < keys.length) {
        const k = keys[i++];
        const v = t.get(k);
        if (v !== undefined) return [k, v];
      }
      return [undefined];
    });
    return [iter, t, undefined];
  }

  // ---------- variables ----------
  private lookupName(name: string, scope: Scope): unknown {
    const owner = scope.lookup(name);
    return owner ? owner.get(name) : this.globals.get(name);
  }

  private assignName(name: string, value: unknown, scope: Scope) {
    const owner = scope.lookup(name);
    if (owner) owner.set(name, value);
    else this.globals.set(name, value);
  }

  // ---------- expressions ----------
  /** Evaluate an expression list, expanding the last call or `...` to all of its values. */
  evalList(exprs: Expr[], scope: Scope): unknown[] {
    const out: unknown[] = [];
    exprs.forEach((e, i) => {
      if (i === exprs.length - 1) out.push(...this.evalMulti(e, scope));
      else out.push(this.eval(e, scope));
    });
    return out;
  }

  /** Evaluate an expression that may produce several values (calls and `...`). */
  private evalMulti(e: Expr, scope: Scope): unknown[] {
    switch (e.kind) {
      case "Call": {
        const fn = this.eval(e.callee, scope);
        const args = this.evalList(e.args, scope);
        this.line = e.line;
        if (!this.isCallable(fn)) this.error(`attempt to call a ${typeOf(fn)} value${this.describe(e.callee)}${fn === undefined ? missingHint(e.callee) : ""}`, e.line);
        this.pendingCallLine = e.line;
        return this.call(fn, args, e.line);
      }
      case "MethodCall": {
        const obj = this.eval(e.object, scope);
        if (obj === undefined) {
          const what = e.object.kind === "Name" ? ` '${e.object.name}'` : "";
          this.error(`attempt to index nil${what} with '${e.method}'${missingHint(e.object)}`, e.line);
        }
        const fn = this.index(obj, e.method, e.line);
        const args = this.evalList(e.args, scope);
        this.line = e.line;
        if (!this.isCallable(fn)) this.error(`attempt to call missing method '${e.method}' of ${typeOf(obj)}`, e.line);
        this.pendingCallLine = e.line;
        return this.call(fn, [obj, ...args], e.line);
      }
      case "Vararg": {
        const owner = scope.lookup("...");
        if (!owner) this.error("cannot use '...' outside a vararg function", e.line);
        return owner.get("...") as unknown[];
      }
      default:
        return [this.eval(e, scope)];
    }
  }

  private describe(e: Expr): string {
    if (e.kind === "Name") return ` (global '${e.name}')`;
    if (e.kind === "Index" && e.key.kind === "String") return ` (field '${e.key.value}')`;
    return "";
  }

  eval(e: Expr, scope: Scope): unknown {
    switch (e.kind) {
      case "Nil": return undefined;
      case "True": return true;
      case "False": return false;
      case "Number": return e.value;
      case "String": return e.value;
      case "Interp": {
        let out = e.text[0];
        e.exprs.forEach((x, i) => {
          out += this.tostring(this.eval(x, scope)) + e.text[i + 1];
        });
        return out;
      }
      case "Vararg":
      case "Call":
      case "MethodCall":
        return this.evalMulti(e, scope)[0];
      case "Name": return this.lookupName(e.name, scope);
      case "Paren": return this.eval(e.expr, scope);
      case "Index": {
        const obj = this.eval(e.object, scope);
        const key = this.eval(e.key, scope);
        if (obj === undefined) {
          const what = e.object.kind === "Name" ? ` '${e.object.name}'` : "";
          const k = typeof key === "string" ? ` with '${key}'` : "";
          this.error(`attempt to index nil${what}${k}${missingHint(e.object)}`, e.line);
        }
        return this.index(obj, key, e.line);
      }
      case "Function": return new LuaFunction(e.func, scope);
      case "Table": {
        const t = new LuaTable();
        let n = 1;
        e.fields.forEach((f, i) => {
          if (f.kind === "Positional") {
            if (i === e.fields.length - 1) {
              for (const v of this.evalMulti(f.value, scope)) t.set(n++, v);
            } else {
              t.set(n++, this.eval(f.value, scope));
            }
          } else if (f.kind === "Named") {
            t.set(f.key, this.eval(f.value, scope));
          } else {
            const key = this.eval(f.key, scope);
            if (key === undefined) this.error("table index is nil", e.line);
            if (typeof key === "number" && Number.isNaN(key)) this.error("table index is NaN", e.line);
            t.set(key, this.eval(f.value, scope));
          }
        });
        return t;
      }
      case "IfExpr": {
        if (isTruthy(this.eval(e.cond, scope))) return this.eval(e.then, scope);
        for (const ei of e.elseifs) if (isTruthy(this.eval(ei.cond, scope))) return this.eval(ei.then, scope);
        return this.eval(e.else, scope);
      }
      case "Unary": {
        const v = this.eval(e.operand, scope);
        this.line = e.line;
        switch (e.op) {
          case "not": return !isTruthy(v);
          case "-": {
            if (typeof v === "number") return -v;
            const n = typeof v === "string" ? strToNumber(v) : undefined;
            if (n !== undefined) return -n;
            const mm = this.getMetamethod(v, "__unm");
            if (mm) return this.call(mm, [v, v])[0];
            return this.error(`attempt to perform arithmetic (unm) on ${typeOf(v)}`, e.line);
          }
          case "#": return this.len(v, e.line);
        }
        return undefined;
      }
      case "Binary": {
        if (e.op === "and") {
          const l = this.eval(e.left, scope);
          return isTruthy(l) ? this.eval(e.right, scope) : l;
        }
        if (e.op === "or") {
          const l = this.eval(e.left, scope);
          return isTruthy(l) ? l : this.eval(e.right, scope);
        }
        const l = this.eval(e.left, scope);
        const r = this.eval(e.right, scope);
        this.line = e.line;
        return this.binary(e.op, l, r);
      }
    }
  }

  // ---------- operators ----------
  binary(op: string, l: unknown, r: unknown): unknown {
    switch (op) {
      case "+": case "-": case "*": case "/": case "//": case "%": case "^":
        return this.arith(op, l, r);
      case "..": {
        if ((typeof l === "string" || typeof l === "number") && (typeof r === "string" || typeof r === "number")) {
          return (typeof l === "number" ? formatNumber(l) : l) + (typeof r === "number" ? formatNumber(r) : r);
        }
        const mm = this.getMetamethod(l, "__concat") ?? this.getMetamethod(r, "__concat");
        if (mm) return this.call(mm, [l, r])[0];
        return this.error(`attempt to concatenate ${typeOf(l)} with ${typeOf(r)}`);
      }
      case "==": return this.equals(l, r);
      case "~=": return !this.equals(l, r);
      case "<": return this.lessThan(l, r);
      case ">": return this.lessThan(r, l);
      case "<=": return this.lessEqual(l, r);
      case ">=": return this.lessEqual(r, l);
    }
    return this.error(`unknown operator ${op}`);
  }

  private arith(op: string, l: unknown, r: unknown): unknown {
    const a = typeof l === "number" ? l : typeof l === "string" ? strToNumber(l) : undefined;
    const b = typeof r === "number" ? r : typeof r === "string" ? strToNumber(r) : undefined;
    if (a !== undefined && b !== undefined) {
      switch (op) {
        case "+": return a + b;
        case "-": return a - b;
        case "*": return a * b;
        case "/": return a / b;
        case "//": return Math.floor(a / b);
        case "%": return a - Math.floor(a / b) * b;
        case "^": return Math.pow(a, b);
      }
    }
    const event = ARITH_EVENTS[op];
    const mm = this.getMetamethod(l, event) ?? this.getMetamethod(r, event);
    if (mm) return this.call(mm, [l, r])[0];
    return this.error(`attempt to perform arithmetic (${event.slice(2)}) on ${typeOf(l)} and ${typeOf(r)}`);
  }

  equals(l: unknown, r: unknown): boolean {
    if (l === r) return true;
    if (l instanceof LuaTable && r instanceof LuaTable) {
      const mm = this.getMetamethod(l, "__eq") ?? this.getMetamethod(r, "__eq");
      if (mm) return isTruthy(this.call(mm, [l, r])[0]);
    }
    return false;
  }

  private lessThan(l: unknown, r: unknown): boolean {
    if (typeof l === "number" && typeof r === "number") return l < r;
    if (typeof l === "string" && typeof r === "string") return l < r;
    const mm = this.getMetamethod(l, "__lt") ?? this.getMetamethod(r, "__lt");
    if (mm) return isTruthy(this.call(mm, [l, r])[0]);
    return this.error(`attempt to compare ${typeOf(l)} < ${typeOf(r)}`);
  }

  private lessEqual(l: unknown, r: unknown): boolean {
    if (typeof l === "number" && typeof r === "number") return l <= r;
    if (typeof l === "string" && typeof r === "string") return l <= r;
    const mm = this.getMetamethod(l, "__le") ?? this.getMetamethod(r, "__le");
    if (mm) return isTruthy(this.call(mm, [l, r])[0]);
    return this.error(`attempt to compare ${typeOf(l)} <= ${typeOf(r)}`);
  }

  len(v: unknown, line = this.line): number {
    if (typeof v === "string") return v.length; // strings are stored one byte per char
    const mm = this.getMetamethod(v, "__len");
    if (mm) return this.call(mm, [v])[0] as number;
    if (v instanceof LuaTable) return v.length();
    return this.error(`attempt to get length of a ${typeOf(v)} value`, line);
  }

  // ---------- indexing ----------
  getMetamethod(v: unknown, event: string): unknown {
    if (v instanceof LuaTable && v.metatable) return v.metatable.get(event);
    if (typeof v === "string" && event === "__index") return this.stringLib;
    return undefined;
  }

  index(obj: unknown, key: unknown, line = this.line): unknown {
    for (let loop = 0; loop < 100; loop++) {
      if (obj instanceof LuaTable) {
        const v = obj.get(key);
        if (v !== undefined) return v;
        const h = this.getMetamethod(obj, "__index");
        if (h === undefined) return undefined;
        if (this.isCallable(h)) return this.call(h, [obj, key])[0];
        obj = h;
        continue;
      }
      const h = this.getMetamethod(obj, "__index");
      if (h === undefined) {
        const k = typeof key === "string" ? ` with '${key}'` : "";
        return this.error(`attempt to index ${typeOf(obj)}${k}`, line);
      }
      if (this.isCallable(h)) return this.call(h, [obj, key])[0];
      obj = h;
    }
    return this.error("'__index' chain too long; possible loop", line);
  }

  setIndex(obj: unknown, key: unknown, value: unknown, line = this.line): void {
    for (let loop = 0; loop < 100; loop++) {
      if (obj instanceof LuaTable) {
        if (obj.get(key) !== undefined || !obj.metatable) {
          if (key === undefined) this.error("table index is nil", line);
          if (typeof key === "number" && Number.isNaN(key)) this.error("table index is NaN", line);
          obj.set(key, value);
          return;
        }
        const h = obj.metatable.get("__newindex");
        if (h === undefined) {
          if (key === undefined) this.error("table index is nil", line);
          obj.set(key, value);
          return;
        }
        if (this.isCallable(h)) { this.call(h, [obj, key, value]); return; }
        obj = h;
        continue;
      }
      const k = typeof key === "string" ? ` with '${key}'` : "";
      this.error(`attempt to index ${typeOf(obj)}${k}`, line);
    }
    this.error("'__newindex' chain too long; possible loop", line);
  }

  // ---------- calls ----------
  isCallable(v: unknown): boolean {
    return v instanceof LuaFunction || v instanceof NativeFunction ||
      (v instanceof LuaTable && this.getMetamethod(v, "__call") !== undefined);
  }

  call(fn: unknown, args: unknown[], line = this.line): unknown[] {
    // Natives called straight from Lua code know their call site (error()
    // uses it for the position prefix); natives called by other natives,
    // like pcall(error, "x"), don't.
    const site = this.pendingCallLine;
    this.pendingCallLine = undefined;
    if (fn instanceof NativeFunction) {
      const saved = this.nativeCallLine;
      this.nativeCallLine = site;
      try {
        return fn.fn(args) ?? [];
      } finally {
        this.nativeCallLine = saved;
      }
    }
    if (fn instanceof LuaFunction) return this.callLua(fn, args, line);
    if (fn instanceof LuaTable) {
      const mm = this.getMetamethod(fn, "__call");
      if (mm) return this.call(mm, [fn, ...args], line);
    }
    return this.error(`attempt to call a ${typeOf(fn)} value`, line);
  }

  private callLua(fn: LuaFunction, args: unknown[], line: number): unknown[] {
    if (++this.depth > this.maxDepth) {
      this.depth--;
      throw new LuauError("stack overflow (too many nested calls)", line);
    }
    const body: FunctionBody = fn.body;
    const scope = new Scope(fn.closure);
    body.params.forEach((p, i) => scope.declare(p, args[i]));
    if (body.isVararg) scope.declare("...", args.slice(body.params.length));
    const savedLine = this.line;
    try {
      const sig = this.execBlock(body.body, scope);
      if (sig?.type === "return") return sig.values;
      return [];
    } finally {
      this.depth--;
      this.line = savedLine;
    }
  }

  // ---------- conversions ----------
  toNumber(v: unknown, msg: string): number {
    if (typeof v === "number") return v;
    if (typeof v === "string") {
      const n = strToNumber(v);
      if (n !== undefined) return n;
    }
    return this.error(msg);
  }

  tostring(v: unknown): string {
    const mm = this.getMetamethod(v, "__tostring");
    if (mm && v instanceof LuaTable) {
      const s = this.call(mm, [v])[0];
      if (typeof s !== "string") this.error("'__tostring' must return a string");
      return s;
    }
    if (v instanceof LuaTable && v.metatable) {
      const name = v.metatable.get("__name");
      if (typeof name === "string") return `${name}: ${rawToString(v).split(": ")[1]}`;
    }
    return rawToString(v);
  }
}

// Names people reach for that this interpreter doesn't have: say so, instead of a bare "nil".
const NOT_HERE: Record<string, string> = {
  coroutine: "coroutines aren't supported in this playground yet",
  bit32: "the bit32 library isn't in this playground yet",
  buffer: "the buffer library isn't in this playground yet",
  debug: "the debug library isn't in this playground",
  vector: "the vector library isn't in this playground yet",
};
for (const name of ["game", "workspace", "script", "Instance", "Vector3", "Vector2", "CFrame", "Color3", "UDim2", "Enum", "task", "wait", "spawn", "delay", "tick", "warn"]) {
  NOT_HERE[name] = `'${name}' is part of Roblox; this playground runs plain Luau`;
}

function missingHint(e: Expr): string {
  return e.kind === "Name" && Object.hasOwn(NOT_HERE, e.name) ? ` (${NOT_HERE[e.name]})` : "";
}
