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

/** Parse and run a program, collecting printed output. Never throws. */
export function runSource(src: string, opts: { maxSteps?: number; onPrint?: (line: string) => void } = {}): RunResult {
  const output: string[] = [];
  const interp = new Interpreter({
    // strings are bytes inside the interpreter; decode UTF-8 for display
    stdout: (l) => { const t = bytesToText(l); output.push(t); opts.onPrint?.(t); },
    maxSteps: opts.maxSteps,
  });
  installStdlib(interp);
  const t0 = performance.now();
  let error: string | null = null;
  let errorLine: number | null = null;
  try {
    interp.run(parse(src));
  } catch (e) {
    if (e instanceof LuauError) {
      error = e.formatted;
      errorLine = e.line ?? null;
    } else if (e instanceof LuauThrow) {
      error = typeof e.value === "string" ? e.value : `error object: ${interp.tostring(e.value)}`;
      errorLine = e.line ?? null;
    } else if (e instanceof RangeError) {
      error = "stack overflow (too much recursion)";
    } else {
      error = `internal error: ${(e as Error).message}`;
    }
  }
  if (error !== null) error = bytesToText(error);
  return { output, error, errorLine, steps: interp.steps, ms: performance.now() - t0 };
}
