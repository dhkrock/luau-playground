import type { Block } from "./ast";
import { LuauError, LuauThrow } from "./errors";
import { Interpreter } from "./interpreter";
import { bytesToText, tokenize, type Token } from "./lexer";
import { parse } from "./parser";
import { installStdlib } from "./stdlib";

export { tokenize, parse, Interpreter, LuauError, bytesToText };
export type { Token, Block };

export interface RunResult {
  output: string[];
  error: string | null;
  errorLine: number | null;
  steps: number;
  ms: number;
}

/**
 * JavaScript throws RangeError both when its own stack runs out and when a string or
 * array gets too big for it. Luau calls the second "not enough memory".
 */
export function rangeErrorMessage(e: RangeError): string {
  return /call stack/i.test(e.message) ? "stack overflow (too much recursion)" : "not enough memory";
}

/** Parse and run a program, collecting printed output. Never throws. */
export function runSource(src: string, opts: { maxSteps?: number; onPrint?: (line: string) => void; onTick?: () => void } = {}): RunResult {
  const output: string[] = [];
  const interp = new Interpreter({
    // strings are bytes inside the interpreter; decode UTF-8 for display
    stdout: (l) => { const t = bytesToText(l); output.push(t); opts.onPrint?.(t); },
    maxSteps: opts.maxSteps,
    onTick: opts.onTick,
  });
  installStdlib(interp);
  const t0 = performance.now();
  let error: string | null = null;
  let errorLine: number | null = null;
  try {
    // a byte order mark pasted in from a file isn't part of the program
    interp.run(parse(src.charCodeAt(0) === 0xfeff ? src.slice(1) : src));
  } catch (e) {
    if (e instanceof LuauError) {
      error = e.formatted;
      errorLine = e.line ?? null;
    } else if (e instanceof LuauThrow) {
      error = typeof e.value === "string" ? e.value : `error object: ${interp.tostring(e.value)}`;
      errorLine = e.line ?? null;
    } else if (e instanceof RangeError) {
      errorLine = interp["line"] ?? null;
      error = (errorLine ? `[line ${errorLine}] ` : "") + rangeErrorMessage(e);
    } else {
      error = `internal error: ${(e as Error).message}`;
    }
  }
  if (error !== null) error = bytesToText(error);
  return { output, error, errorLine, steps: interp.steps, ms: performance.now() - t0 };
}
