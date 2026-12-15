// Runs programs off the main thread so a runaway loop can't freeze the page.
import { runSource } from "../lang";

self.onmessage = (e: MessageEvent<{ code: string }>) => {
  let buffer: string[] = [];
  let last = performance.now();
  const flush = () => {
    if (buffer.length) {
      self.postMessage({ type: "print", lines: buffer });
      buffer = [];
    }
    last = performance.now();
  };
  const result = runSource(e.data.code, {
    maxSteps: 50_000_000,
    onPrint: (line) => {
      buffer.push(line);
      if (buffer.length > 200 || performance.now() - last > 50) flush();
    },
  });
  flush();
  self.postMessage({ type: "done", error: result.error, errorLine: result.errorLine, steps: result.steps, ms: result.ms });
};
