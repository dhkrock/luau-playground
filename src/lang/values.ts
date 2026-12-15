import type { FunctionBody } from "./ast";
import type { Scope } from "./scope";

let nextId = 1;

/**
 * A Lua table with an array part (keys 1..n, dense) and a hash part.
 * Keeping the array part separate makes `#t` and `t[#t + 1] = v` O(1) amortised.
 */
export class LuaTable {
  readonly id = nextId++;
  arr: unknown[] = []; // arr[0] holds key 1
  hash = new Map<unknown, unknown>();
  metatable: LuaTable | null = null;

  get(key: unknown): unknown {
    if (typeof key === "number") {
      if (Number.isInteger(key) && key >= 1 && key <= this.arr.length) return this.arr[key - 1];
      if (Number.isNaN(key)) return undefined;
    }
    return this.hash.get(key);
  }

  set(key: unknown, value: unknown): void {
    if (typeof key === "number" && Number.isInteger(key) && key >= 1) {
      const n = this.arr.length;
      if (key <= n) {
        if (value === undefined && key === n) {
          this.arr.pop();
          // Trailing nils shrink the array part.
          while (this.arr.length > 0 && this.arr[this.arr.length - 1] === undefined) this.arr.pop();
        } else {
          this.arr[key - 1] = value;
        }
        return;
      }
      if (key === n + 1) {
        if (value === undefined) { this.hash.delete(key); return; }
        this.arr.push(value);
        this.hash.delete(key);
        // Pull any following keys out of the hash part into the array part.
        let k = key + 1;
        while (this.hash.has(k)) {
          this.arr.push(this.hash.get(k));
          this.hash.delete(k);
          k++;
        }
        return;
      }
    }
    if (value === undefined) this.hash.delete(key);
    else this.hash.set(key, value);
  }

  length(): number {
    return this.arr.length;
  }

  /** Iteration order: array part, then hash part in insertion order. */
  next(key: unknown): [unknown, unknown] | undefined {
    let i = 0;
    if (key !== undefined) {
      if (typeof key === "number" && Number.isInteger(key) && key >= 1 && key <= this.arr.length) {
        i = key;
      } else {
        // Find position in hash part.
        const keys = [...this.hash.keys()];
        const idx = keys.indexOf(key);
        if (idx < 0) return undefined;
        for (let j = idx + 1; j < keys.length; j++) {
          const v = this.hash.get(keys[j]);
          if (v !== undefined) return [keys[j], v];
        }
        return undefined;
      }
    }
    for (; i < this.arr.length; i++) {
      if (this.arr[i] !== undefined) return [i + 1, this.arr[i]];
    }
    for (const [k, v] of this.hash) if (v !== undefined) return [k, v];
    return undefined;
  }

  static fromArray(values: unknown[]): LuaTable {
    const t = new LuaTable();
    values.forEach((v, i) => t.set(i + 1, v));
    return t;
  }
}

/** A function defined in Lua source: body + captured scope. */
export class LuaFunction {
  readonly id = nextId++;
  constructor(public body: FunctionBody, public closure: Scope) {}
}

export type NativeFn = (args: unknown[]) => unknown[] | void;

/** A built-in function implemented in TypeScript. */
export class NativeFunction {
  readonly id = nextId++;
  constructor(public name: string, public fn: NativeFn) {}
}

export type LuaValue =
  | undefined
  | boolean
  | number
  | string
  | LuaTable
  | LuaFunction
  | NativeFunction;

export function typeOf(v: unknown): string {
  if (v === undefined || v === null) return "nil";
  switch (typeof v) {
    case "boolean": return "boolean";
    case "number": return "number";
    case "string": return "string";
  }
  if (v instanceof LuaTable) return "table";
  if (v instanceof LuaFunction || v instanceof NativeFunction) return "function";
  return "userdata";
}

export function isTruthy(v: unknown): boolean {
  return v !== undefined && v !== false && v !== null;
}

export function formatNumber(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (n === Infinity) return "inf";
  if (n === -Infinity) return "-inf";
  if (Object.is(n, -0)) return "-0";
  // Luau prints the shortest string that round-trips, same as JS, but with
  // at least two exponent digits: 1e-07 rather than 1e-7.
  return String(n).replace(/e([+-])(\d)$/, "e$10$2");
}

const hex = (id: number) => "0x" + id.toString(16).padStart(8, "0");

export function rawToString(v: unknown): string {
  if (v === undefined || v === null) return "nil";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return formatNumber(v);
  if (typeof v === "string") return v;
  if (v instanceof LuaTable) return `table: ${hex(v.id)}`;
  if (v instanceof LuaFunction || v instanceof NativeFunction) return `function: ${hex(v.id)}`;
  return String(v);
}

/** Lua's string -> number coercion (tonumber without a base). */
export function strToNumber(s: string): number | undefined {
  const t = s.trim();
  if (t === "") return undefined;
  if (/^-?0[xX][0-9a-fA-F]+$/.test(t)) {
    const neg = t.startsWith("-");
    const n = parseInt(t.replace(/^-/, "").slice(2), 16);
    return neg ? -n : n;
  }
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return Number(t);
  if (/^[+-]?(inf|nan)$/i.test(t)) return undefined;
  return undefined;
}
