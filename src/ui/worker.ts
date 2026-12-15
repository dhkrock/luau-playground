// Runs programs off the main thread so a runaway loop can't freeze the page.
import { runSource } from "../lang";

const MAX_LINE = 10_000; // characters of one line that get shown
const KEEP = 5_000; // the page shows this many lines at most, so there's no point sending more

self.onmessage = (e: MessageEvent<{ code: string }>) => {
  let buffer: string[] = [];
  let dropped = 0;
  let last = -Infinity;
  // Output goes to the page at most every 50 ms. A program that prints in a tight
  // loop would otherwise send thousands of messages a second and stall the page.
  const flush = () => {
    if (buffer.length || dropped) {
      self.postMessage({ type: "print", lines: buffer, dropped });
      buffer = [];
      dropped = 0;
    }
    last = performance.now();
  };
  const result = runSource(e.data.code, {
    maxSteps: 50_000_000,
    onPrint: (line) => {
      // one enormous line (print(string.rep("x", 1e7))) would freeze the page; show the start of it
      if (line.length > MAX_LINE) line = `${line.slice(0, MAX_LINE)} … (${(line.length - MAX_LINE).toLocaleString()} more characters)`;
      buffer.push(line);
      if (buffer.length >= 2 * KEEP) {
        buffer.splice(0, KEEP);
        dropped += KEEP;
      }
      if (performance.now() - last > 50) flush();
    },
    // lines printed just before a long stretch of work still show up while it runs
    onTick: () => { if (performance.now() - last > 50) flush(); },
  });
  flush();
  self.postMessage({ type: "done", error: result.error, errorLine: result.errorLine, steps: result.steps, ms: result.ms });
};
