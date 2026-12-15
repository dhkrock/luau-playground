import { LuauError, LuauThrow } from "./errors";
import type { Interpreter } from "./interpreter";
import { PatternError, isPlainPattern, patternFind, patternMatchAll } from "./lpattern";
import {
  LuaTable, NativeFunction, formatNumber, isTruthy, strToNumber, typeOf,
} from "./values";

type Fn = (args: unknown[]) => unknown[] | void;

/**
 * n.toFixed(p), but with C's rounding: printf rounds the exact binary value,
 * so an exact tie like 2.5 goes to even ("2"), where toFixed gives "3".
 */
function toFixedExact(n: number, p: number): string {
  if (!Number.isFinite(n) || p > 70) return n.toFixed(Math.min(p, 100));
  const neg = n < 0 || Object.is(n, -0);
  const long = Math.abs(n).toFixed(Math.min(100, p + 30)); // exact digits per the spec
  const [int, frac] = long.split(".");
  const kept = frac.slice(0, p);
  const rest = frac.slice(p);
  let digits = int + kept;
  const tie = /^50*$/.test(rest);
  const up = rest[0] > "5" || (rest[0] === "5" && !tie) || (tie && Number(digits[digits.length - 1]) % 2 === 1);
  if (up) {
    // add one to the last digit, carrying
    const arr = digits.split("").map(Number);
    let k = arr.length - 1;
    while (k >= 0) { if (arr[k] === 9) { arr[k] = 0; k--; } else { arr[k]++; break; } }
    digits = (k < 0 ? "1" : "") + arr.join("");
  }
  const ip = digits.slice(0, digits.length - p) || "0";
  const out = p > 0 ? `${ip}.${digits.slice(digits.length - p)}` : ip;
  return neg && /[1-9]/.test(out) ? "-" + out : neg ? "-" + out : out;
}

/** C's %g: %e or %f, whichever is shorter for the precision, trailing zeros trimmed. */
function formatG(n: number, precision: number, keepZeros: boolean): string {
  const p = precision === 0 ? 1 : precision;
  if (n === 0) return keepZeros ? (0).toFixed(p - 1) : "0";
  const exp = Number(n.toExponential(p - 1).split("e")[1]);
  let out: string;
  if (exp < -4 || exp >= p) {
    out = n.toExponential(p - 1);
    if (!keepZeros) out = out.replace(/\.?0+e/, "e");
    out = out.replace(/e([+-])(\d)$/, "e$10$2");
  } else {
    out = n.toFixed(Math.max(0, p - 1 - exp));
    if (!keepZeros && out.includes(".")) out = out.replace(/\.?0+$/, "");
  }
  return out;
}

/** Installs the standard library (a practical subset of Luau's) into the interpreter's globals. */
export function installStdlib(I: Interpreter) {
  const G = I.globals;
  const def = (t: LuaTable, name: string, fn: Fn) => t.set(name, new NativeFunction(name, fn));
  const lib = (name: string, fns: Record<string, Fn>, extra: Record<string, unknown> = {}) => {
    const t = new LuaTable();
    for (const [k, f] of Object.entries(fns)) def(t, k, f);
    for (const [k, v] of Object.entries(extra)) t.set(k, v);
    G.set(name, t);
    return t;
  };

  // ---------- argument helpers ----------
  const argError = (fname: string, n: number, msg: string): never =>
    I.fail(`invalid argument #${n} to '${fname}' (${msg})`);
  const checkNum = (fname: string, args: unknown[], n: number, def?: number): number => {
    const v = args[n - 1];
    if (v === undefined && def !== undefined) return def;
    if (n > args.length) return I.fail(`missing argument #${n} to '${fname}' (number expected)`);
    if (typeof v === "number") return v;
    if (typeof v === "string") {
      const x = strToNumber(v);
      if (x !== undefined) return x;
    }
    return argError(fname, n, `number expected, got ${typeOf(v)}`);
  };
  const checkInt = (fname: string, args: unknown[], n: number, def?: number): number => {
    const x = checkNum(fname, args, n, def);
    if (!Number.isFinite(x) || !Number.isInteger(Math.trunc(x))) return argError(fname, n, "number has no integer representation");
    return Math.trunc(x);
  };
  const checkStr = (fname: string, args: unknown[], n: number, def?: string): string => {
    const v = args[n - 1];
    if (v === undefined && def !== undefined) return def;
    if (typeof v === "string") return v;
    if (typeof v === "number") return formatNumber(v);
    return argError(fname, n, `string expected, got ${typeOf(v)}`);
  };
  const checkTable = (fname: string, args: unknown[], n: number): LuaTable => {
    const v = args[n - 1];
    if (v instanceof LuaTable) return v;
    return argError(fname, n, `table expected, got ${typeOf(v)}`);
  };
  const checkFn = (fname: string, args: unknown[], n: number): unknown => {
    const v = args[n - 1];
    if (I.isCallable(v)) return v;
    return argError(fname, n, `function expected, got ${typeOf(v)}`);
  };
  const withPattern = <T>(f: () => T): T => {
    try {
      return f();
    } catch (e) {
      if (e instanceof PatternError) I.fail(e.message);
      throw e;
    }
  };

  // ---------- base ----------
  def(G, "print", (args) => {
    I.print(args.map((a) => I.tostring(a)).join("\t"));
  });
  def(G, "type", (args) => {
    if (args.length === 0) argError("type", 1, "value expected");
    return [typeOf(args[0])];
  });
  def(G, "typeof", (args) => [typeOf(args[0])]);
  def(G, "tostring", (args) => [I.tostring(args[0])]);
  def(G, "tonumber", (args) => {
    const [v, base] = args;
    if (base === undefined) {
      if (typeof v === "number") return [v];
      if (typeof v === "string") return [strToNumber(v)];
      return [undefined];
    }
    const b = checkInt("tonumber", args, 2);
    if (b < 2 || b > 36) argError("tonumber", 2, "base out of range");
    const s = checkStr("tonumber", args, 1).trim().toLowerCase();
    const digits = "0123456789abcdefghijklmnopqrstuvwxyz".slice(0, b);
    const neg = s.startsWith("-");
    const body = neg ? s.slice(1) : s;
    if (body === "" || [...body].some((c) => !digits.includes(c))) return [undefined];
    const n = parseInt(body, b);
    return [neg ? -n : n];
  });
  def(G, "ipairs", (args) => {
    const t = args[0];
    if (!(t instanceof LuaTable)) argError("ipairs", 1, `table expected, got ${typeOf(t)}`);
    const iter = new NativeFunction("ipairs_iter", ([tbl, i]) => {
      const n = (i as number) + 1;
      const v = I.index(tbl, n);
      return v === undefined ? [undefined] : [n, v];
    });
    return [iter, t, 0];
  });
  def(G, "pairs", (args) => {
    const t = checkTable("pairs", args, 1);
    const mm = I.getMetamethod(t, "__pairs");
    if (mm) return I.call(mm, [t]).slice(0, 3);
    return I.pairs(t);
  });
  def(G, "next", (args) => {
    const t = checkTable("next", args, 1);
    return t.next(args[1]) ?? [undefined];
  });
  def(G, "select", (args) => {
    const n = args[0];
    if (n === "#") return [args.length - 1];
    let i = checkInt("select", args, 1);
    if (i < 0) i = args.length + i;
    else if (i === 0) argError("select", 1, "index out of range");
    return args.slice(i);
  });
  def(G, "error", (args) => {
    const [msg, level] = args;
    // Like Luau, prefix the position only when error() was called from Lua code.
    const line = I.nativeCallLine;
    if (typeof msg === "string" && level !== 0 && line !== undefined) throw new LuauThrow(`[line ${line}] ${msg}`, line);
    throw new LuauThrow(msg, line);
  });
  def(G, "assert", (args) => {
    if (!isTruthy(args[0])) {
      if (args.length > 1) throw new LuauThrow(args[1]);
      I.fail("assertion failed!");
    }
    return args;
  });
  const protectedCall = (fn: unknown, fargs: unknown[], handler?: unknown): unknown[] => {
    const savedDepth = I["depth"];
    try {
      return [true, ...I.call(fn, fargs)];
    } catch (e) {
      I["depth"] = savedDepth;
      let value: unknown;
      if (e instanceof LuauThrow) value = e.value;
      else if (e instanceof LuauError) {
        if (e.message.includes("steps")) throw e; // never swallow the infinite-loop guard
        value = e.formatted;
      } else if (e instanceof RangeError) value = /call stack/i.test(e.message) ? "stack overflow" : "not enough memory";
      else throw e;
      if (handler !== undefined) value = I.call(handler, [value])[0];
      return [false, value];
    }
  };
  def(G, "pcall", (args) => {
    if (args.length === 0) argError("pcall", 1, "value expected");
    return protectedCall(args[0], args.slice(1));
  });
  def(G, "xpcall", (args) => protectedCall(args[0], args.slice(2), checkFn("xpcall", args, 2)));
  def(G, "setmetatable", (args) => {
    const t = checkTable("setmetatable", args, 1);
    const mt = args[1];
    if (mt !== undefined && !(mt instanceof LuaTable)) argError("setmetatable", 2, "nil or table expected");
    if (t.metatable?.get("__metatable") !== undefined) I.fail("cannot change a protected metatable");
    t.metatable = (mt as LuaTable) ?? null;
    return [t];
  });
  def(G, "getmetatable", (args) => {
    const v = args[0];
    if (typeof v === "string") return [undefined];
    if (!(v instanceof LuaTable) || !v.metatable) return [undefined];
    const protectedMt = v.metatable.get("__metatable");
    return [protectedMt !== undefined ? protectedMt : v.metatable];
  });
  def(G, "rawget", (args) => [checkTable("rawget", args, 1).get(args[1])]);
  def(G, "rawset", (args) => {
    const t = checkTable("rawset", args, 1);
    t.set(args[1], args[2]);
    return [t];
  });
  def(G, "rawequal", (args) => [args[0] === args[1]]);
  def(G, "rawlen", (args) => {
    const v = args[0];
    if (v instanceof LuaTable) return [v.length()];
    if (typeof v === "string") return [v.length];
    return argError("rawlen", 1, "table or string expected");
  });
  const unpack: Fn = (args) => {
    const t = checkTable("unpack", args, 1);
    const i = checkInt("unpack", args, 2, 1);
    const j = args[2] === undefined ? t.length() : checkInt("unpack", args, 3);
    if (j - i >= 8000) I.fail("too many results to unpack");
    const out: unknown[] = [];
    for (let k = i; k <= j; k++) out.push(t.get(k));
    return out;
  };
  def(G, "unpack", unpack);
  G.set("_G", G);
  G.set("_VERSION", "Luau");

  // ---------- math ----------
  // Seedable PRNG (mulberry32) so math.randomseed gives repeatable results.
  let seed = (Date.now() ^ 0x9e3779b9) >>> 0;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const m1 = (name: string, f: (x: number) => number): Fn => (args) => [f(checkNum(name, args, 1))];
  lib("math", {
    abs: m1("abs", Math.abs),
    ceil: m1("ceil", Math.ceil),
    floor: m1("floor", Math.floor),
    sqrt: m1("sqrt", Math.sqrt),
    sin: m1("sin", Math.sin),
    cos: m1("cos", Math.cos),
    tan: m1("tan", Math.tan),
    asin: m1("asin", Math.asin),
    acos: m1("acos", Math.acos),
    exp: m1("exp", Math.exp),
    sign: m1("sign", (x) => (x > 0 ? 1 : x < 0 ? -1 : 0)),
    round: m1("round", (x) => (x < 0 ? -Math.round(-x) : Math.round(x))),
    rad: m1("rad", (x) => (x * Math.PI) / 180),
    deg: m1("deg", (x) => (x * 180) / Math.PI),
    atan: (args) => {
      const y = checkNum("atan", args, 1);
      return [args[1] === undefined ? Math.atan(y) : Math.atan2(y, checkNum("atan", args, 2))];
    },
    atan2: (args) => [Math.atan2(checkNum("atan2", args, 1), checkNum("atan2", args, 2))],
    log: (args) => {
      const x = checkNum("log", args, 1);
      if (args[1] === undefined) return [Math.log(x)];
      const b = checkNum("log", args, 2);
      return [b === 2 ? Math.log2(x) : b === 10 ? Math.log10(x) : Math.log(x) / Math.log(b)];
    },
    pow: (args) => [Math.pow(checkNum("pow", args, 1), checkNum("pow", args, 2))],
    fmod: (args) => {
      const a = checkNum("fmod", args, 1), b = checkNum("fmod", args, 2);
      return [a % b];
    },
    modf: (args) => {
      const x = checkNum("modf", args, 1);
      const ip = x >= 0 ? Math.floor(x) : Math.ceil(x);
      return [ip, Number.isFinite(x) ? x - ip : 0];
    },
    max: (args) => {
      let m = checkNum("max", args, 1);
      for (let i = 2; i <= args.length; i++) m = Math.max(m, checkNum("max", args, i));
      return [m];
    },
    min: (args) => {
      let m = checkNum("min", args, 1);
      for (let i = 2; i <= args.length; i++) m = Math.min(m, checkNum("min", args, i));
      return [m];
    },
    clamp: (args) => {
      const x = checkNum("clamp", args, 1), lo = checkNum("clamp", args, 2), hi = checkNum("clamp", args, 3);
      if (lo > hi) argError("clamp", 3, "max must be greater than or equal to min");
      return [Math.min(Math.max(x, lo), hi)];
    },
    random: (args) => {
      if (args.length === 0) return [rand()];
      let lo = 1, hi: number;
      if (args.length === 1) hi = checkInt("random", args, 1);
      else { lo = checkInt("random", args, 1); hi = checkInt("random", args, 2); }
      if (lo > hi) argError("random", args.length, "interval is empty");
      return [lo + Math.floor(rand() * (hi - lo + 1))];
    },
    randomseed: (args) => { seed = checkInt("randomseed", args, 1) >>> 0; },
    lerp: (args) => {
      const a = checkNum("lerp", args, 1), b = checkNum("lerp", args, 2), t = checkNum("lerp", args, 3);
      return [a + (b - a) * t];
    },
  }, { pi: Math.PI, huge: Infinity });

  // ---------- string ----------
  const strIndex = (i: number, len: number) => (i < 0 ? Math.max(len + i, 0) : i === 0 ? 0 : i - 1);

  const format = (args: unknown[]): string => {
    const fmt = checkStr("format", args, 1);
    let argi = 1;
    return fmt.replace(/%([-+ #0]*)(\d*)(?:\.(\d+))?([diuoxXeEfgGqsc%])/g, (_m, flags: string, width: string, prec: string | undefined, conv: string) => {
      if (conv === "%") return "%";
      argi++;
      let out: string;
      switch (conv) {
        case "d": case "i": case "u": {
          const n = checkNum("format", args, argi);
          if (!Number.isInteger(n)) argError("format", argi, "number has no integer representation");
          out = Math.abs(n).toString();
          if (prec !== undefined) out = out.padStart(Number(prec), "0");
          out = (n < 0 ? "-" : flags.includes("+") ? "+" : flags.includes(" ") ? " " : "") + out;
          break;
        }
        case "x": case "X": case "o": {
          const n = checkInt("format", args, argi);
          out = (n >>> 0).toString(conv === "o" ? 8 : 16);
          if (conv === "X") out = out.toUpperCase();
          if (flags.includes("#") && n !== 0) out = (conv === "o" ? "0" : conv === "x" ? "0x" : "0X") + out;
          break;
        }
        case "f": case "e": case "E": case "g": case "G": {
          const n = checkNum("format", args, argi);
          const p = prec === undefined ? 6 : Number(prec);
          if (!Number.isFinite(n)) out = Number.isNaN(n) ? "nan" : n > 0 ? "inf" : "-inf";
          else if (conv === "f") out = toFixedExact(n, p);
          else if (conv === "e" || conv === "E") {
            out = n.toExponential(p).replace(/e([+-])(\d)$/, "e$10$2");
            if (conv === "E") out = out.toUpperCase();
          } else {
            out = formatG(n, prec === undefined ? 6 : Number(prec), flags.includes("#"));
            if (conv === "G") out = out.toUpperCase();
          }
          if (n >= 0 && flags.includes("+")) out = "+" + out;
          break;
        }
        case "c":
          out = String.fromCharCode(checkInt("format", args, argi));
          break;
        case "q": {
          const s = checkStr("format", args, argi);
          // Lua style: newlines become a backslash-newline, other control bytes \ddd
          out = '"' + s.replace(/[\\"\n\r\0-\x1f\x7f]/g, (c, idx: number, all: string) => {
            if (c === "\n") return "\\\n";
            if (c === "\r") return "\\r";
            if (c === "\\" || c === '"') return "\\" + c;
            const code = c.charCodeAt(0);
            return "\\" + String(code).padStart(3, "0");
          }) + '"';
          break;
        }
        default: {
          // Luau's %s takes strings and numbers only
          if (argi > args.length) I.fail(`missing argument #${argi} to 'format' (string expected)`);
          out = checkStr("format", args, argi);
          if (prec !== undefined) out = out.slice(0, Number(prec));
        }
      }
      const w = Number(width || 0);
      if (out.length < w) {
        if (flags.includes("-")) out = out.padEnd(w);
        else if (flags.includes("0") && /[diuxXofeEgG]/.test(conv)) {
          const sign = /^[+\- ]/.test(out) ? out[0] : "";
          out = sign + out.slice(sign.length).padStart(w - sign.length, "0");
        } else out = out.padStart(w);
      }
      return out;
    });
  };

  const find = (fname: string, args: unknown[], isFind: boolean): unknown[] => {
    const s = checkStr(fname, args, 1);
    const pat = checkStr(fname, args, 2);
    const init = strIndex(checkInt(fname, args, 3, 1), s.length);
    if (init > s.length) return [undefined];
    if (isFind && (isTruthy(args[3]) || isPlainPattern(pat))) {
      const at = s.indexOf(pat, init);
      return at < 0 ? [undefined] : [at + 1, at + pat.length];
    }
    const m = withPattern(() => patternFind(s, pat, init));
    if (!m) return [undefined];
    if (isFind) return [m.start + 1, m.end, ...(m.hasCaptures ? m.captures : [])];
    return m.captures;
  };

  const stringLib = lib("string", {
    len: (args) => [checkStr("len", args, 1).length], // byte length
    sub: (args) => {
      const s = checkStr("sub", args, 1);
      const len = s.length;
      let i = checkInt("sub", args, 2, 1);
      let j = checkInt("sub", args, 3, -1);
      if (i < 0) i = Math.max(len + i + 1, 1); else if (i === 0) i = 1;
      if (j < 0) j = len + j + 1; else if (j > len) j = len;
      return [i > j ? "" : s.slice(i - 1, j)];
    },
    // ASCII only, like C's toupper in the default locale; bytes >= 128 are left alone
    upper: (args) => [checkStr("upper", args, 1).replace(/[a-z]+/g, (m) => m.toUpperCase())],
    lower: (args) => [checkStr("lower", args, 1).replace(/[A-Z]+/g, (m) => m.toLowerCase())],
    rep: (args) => {
      // Luau's string.rep has no separator argument (that was added in Lua 5.2)
      const s = checkStr("rep", args, 1);
      const n = checkInt("rep", args, 2);
      if (n <= 0) return [""];
      if (s.length * n > 10_000_000) I.fail("resulting string too large");
      return [s.repeat(n)];
    },
    reverse: (args) => [[...checkStr("reverse", args, 1)].reverse().join("")],
    byte: (args) => {
      const s = checkStr("byte", args, 1);
      const i = checkInt("byte", args, 2, 1);
      const j = checkInt("byte", args, 3, i);
      const a = i < 0 ? s.length + i + 1 : i;
      const b = j < 0 ? s.length + j + 1 : j;
      const out: number[] = [];
      for (let k = Math.max(a, 1); k <= Math.min(b, s.length); k++) out.push(s.charCodeAt(k - 1));
      return out;
    },
    char: (args) => [args.map((_, i) => {
      const c = checkInt("char", args, i + 1);
      if (c < 0 || c > 255) argError("char", i + 1, "value out of range");
      return String.fromCharCode(c);
    }).join("")],
    format: (args) => [format(args)],
    find: (args) => find("find", args, true),
    match: (args) => find("match", args, false),
    gmatch: (args) => {
      const s = checkStr("gmatch", args, 1);
      const pat = checkStr("gmatch", args, 2);
      const it = withPattern(() => patternMatchAll(s, pat));
      return [new NativeFunction("gmatch_iter", () => {
        const r = withPattern(() => it.next());
        return r.done ? [undefined] : r.value.captures;
      })];
    },
    gsub: (args) => {
      const s = checkStr("gsub", args, 1);
      const pat = checkStr("gsub", args, 2);
      const repl = args[2];
      const maxN = args[3] === undefined ? Infinity : checkInt("gsub", args, 4);
      if (!(typeof repl === "string" || typeof repl === "number" || repl instanceof LuaTable || I.isCallable(repl))) {
        argError("gsub", 3, `string/function/table expected, got ${typeOf(repl)}`);
      }
      let out = "";
      let last = 0;
      let count = 0;
      for (const m of withPattern(() => [...patternMatchAll(s, pat)])) {
        if (count >= maxN) break;
        count++;
        const whole = s.slice(m.start, m.end);
        let rep: unknown;
        if (typeof repl === "string" || typeof repl === "number") {
          const r = typeof repl === "number" ? formatNumber(repl) : repl;
          rep = r.replace(/%([0-9%])/g, (_x, d: string) => {
            if (d === "%") return "%";
            if (d === "0") return whole;
            const c = m.captures[Number(d) - 1];
            if (c === undefined) I.fail(`invalid capture index %${d} in replacement string`);
            return typeof c === "number" ? String(c) : c;
          });
        } else if (repl instanceof LuaTable && !I.isCallable(repl)) {
          rep = I.index(repl, m.captures[0]);
        } else {
          rep = I.call(repl, m.captures)[0];
        }
        if (rep === undefined || rep === false) rep = whole;
        else if (typeof rep === "number") rep = formatNumber(rep);
        else if (typeof rep !== "string") I.fail(`invalid replacement value (a ${typeOf(rep)})`);
        out += s.slice(last, m.start) + rep;
        last = m.end;
      }
      out += s.slice(last);
      return [out, count];
    },
    split: (args) => {
      const s = checkStr("split", args, 1);
      const sep = checkStr("split", args, 2, ",");
      return [LuaTable.fromArray(sep === "" ? [...s] : s.split(sep))];
    },
  });
  I.stringLib = stringLib;

  // ---------- utf8 ----------
  // Strings are byte strings, so these decode/encode UTF-8 by hand.
  const decodeAt = (s: string, i: number): [number, number] | null => {
    const b0 = s.charCodeAt(i);
    if (b0 < 0x80) return [b0, 1];
    const len = b0 >= 0xf0 ? 4 : b0 >= 0xe0 ? 3 : b0 >= 0xc0 ? 2 : 0;
    if (!len || i + len > s.length) return null;
    let cp = b0 & (0xff >> (len + 1));
    for (let k = 1; k < len; k++) {
      const b = s.charCodeAt(i + k);
      if ((b & 0xc0) !== 0x80) return null;
      cp = (cp << 6) | (b & 0x3f);
    }
    return [cp, len];
  };
  const encodeCp = (cp: number): string => {
    let out = "";
    for (const b of new TextEncoder().encode(String.fromCodePoint(cp))) out += String.fromCharCode(b);
    return out;
  };
  lib("utf8", {
    char: (args) => [args.map((_, i) => {
      const cp = checkInt("char", args, i + 1);
      if (cp < 0 || cp > 0x10ffff) argError("char", i + 1, "value out of range");
      return encodeCp(cp);
    }).join("")],
    len: (args) => {
      const s = checkStr("len", args, 1);
      let n = 0;
      for (let i = 0; i < s.length; n++) {
        const d = decodeAt(s, i);
        if (!d) return [undefined, i + 1];
        i += d[1];
      }
      return [n];
    },
    codepoint: (args) => {
      const s = checkStr("codepoint", args, 1);
      const i = checkInt("codepoint", args, 2, 1);
      const j = checkInt("codepoint", args, 3, i);
      const out: number[] = [];
      for (let k = i - 1; k < j; ) {
        const d = decodeAt(s, k);
        if (!d) I.fail("invalid UTF-8 code");
        out.push(d![0]);
        k += d![1];
      }
      return out;
    },
    codes: (args) => {
      const s = checkStr("codes", args, 1);
      return [new NativeFunction("codes_iter", ([, pos]) => {
        let i = (pos as number) ?? 0;
        if (i > 0) i = i - 1 + (decodeAt(s, i - 1)?.[1] ?? 1);
        if (i >= s.length) return [undefined];
        const d = decodeAt(s, i);
        if (!d) I.fail("invalid UTF-8 code");
        return [i + 1, d![0]];
      }), s, 0];
    },
    offset: (args) => {
      const s = checkStr("offset", args, 1);
      const n = checkInt("offset", args, 2);
      let i = checkInt("offset", args, 3, n >= 0 ? 1 : s.length + 1) - 1;
      const cont = (k: number) => (s.charCodeAt(k) & 0xc0) === 0x80;
      if (n > 0) {
        for (let left = n - 1; left > 0 && i < s.length; left--) { i++; while (cont(i)) i++; }
        return [n === 0 || i <= s.length ? i + 1 : undefined];
      }
      if (n === 0) { while (i > 0 && cont(i)) i--; return [i + 1]; }
      for (let left = -n; left > 0; left--) { if (i <= 0) return [undefined]; i--; while (i > 0 && cont(i)) i--; }
      return [i + 1];
    },
  }, { charpattern: "[\x00-\x7F\xC2-\xF4][\x80-\xBF]*" });

  // ---------- table ----------
  lib("table", {
    insert: (args) => {
      const t = checkTable("insert", args, 1);
      const n = t.length();
      if (args.length === 2) { t.set(n + 1, args[1]); return; }
      if (args.length !== 3) I.fail("wrong number of arguments to 'insert'");
      const pos = checkInt("insert", args, 2);
      if (pos < 1 || pos > n + 1) argError("insert", 2, "position out of bounds");
      for (let i = n; i >= pos; i--) t.set(i + 1, t.get(i));
      t.set(pos, args[2]);
    },
    remove: (args) => {
      const t = checkTable("remove", args, 1);
      const n = t.length();
      if (n === 0 && args[1] === undefined) return [undefined];
      const pos = checkInt("remove", args, 2, n);
      if (n + 1 === pos) { const v = t.get(pos); t.set(pos, undefined); return [v]; }
      if (pos < 1 || pos > n + 1) argError("remove", 2, "position out of bounds");
      const v = t.get(pos);
      for (let i = pos; i < n; i++) t.set(i, t.get(i + 1));
      t.set(n, undefined);
      return [v];
    },
    concat: (args) => {
      const t = checkTable("concat", args, 1);
      const sep = checkStr("concat", args, 2, "");
      const i = checkInt("concat", args, 3, 1);
      const j = args[3] === undefined ? t.length() : checkInt("concat", args, 4);
      const parts: string[] = [];
      for (let k = i; k <= j; k++) {
        const v = t.get(k);
        if (typeof v === "string") parts.push(v);
        else if (typeof v === "number") parts.push(formatNumber(v));
        else I.fail(`invalid value (at index ${k}) in table for 'concat'`);
      }
      return [parts.join(sep)];
    },
    sort: (args) => {
      const t = checkTable("sort", args, 1);
      const cmp = args[1];
      if (cmp !== undefined) checkFn("sort", args, 2);
      const n = t.length();
      const items: unknown[] = [];
      for (let i = 1; i <= n; i++) items.push(t.get(i));
      const less = (a: unknown, b: unknown) =>
        cmp !== undefined ? isTruthy(I.call(cmp, [a, b])[0]) : (I.binary("<", a, b) as boolean);
      items.sort((a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0));
      items.forEach((v, i) => t.set(i + 1, v));
    },
    unpack,
    pack: (args) => {
      const t = LuaTable.fromArray(args);
      t.set("n", args.length);
      return [t];
    },
    find: (args) => {
      const t = checkTable("find", args, 1);
      const init = checkInt("find", args, 3, 1);
      for (let i = init; i <= t.length(); i++) if (I.equals(t.get(i), args[1])) return [i];
      return [undefined];
    },
    clear: (args) => {
      const t = checkTable("clear", args, 1);
      t.arr = [];
      t.hash.clear();
    },
    create: (args) => {
      const n = checkInt("create", args, 1);
      return [LuaTable.fromArray(Array(Math.max(n, 0)).fill(args[1]))];
    },
    clone: (args) => {
      const t = checkTable("clone", args, 1);
      const c = new LuaTable();
      c.arr = [...t.arr];
      c.hash = new Map(t.hash);
      c.metatable = t.metatable;
      return [c];
    },
    freeze: (args) => [checkTable("freeze", args, 1)],
  });

  // ---------- os ----------
  const t0 = performance.now();
  lib("os", {
    clock: () => [(performance.now() - t0) / 1000],
    time: () => [Math.floor(Date.now() / 1000)],
    date: () => [new Date().toString().slice(0, 24)],
  });
}
