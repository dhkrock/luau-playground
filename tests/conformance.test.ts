// Each tests/conformance/*.luau program was run through the real Luau CLI
// (luau-lang/luau release) and its output saved next to it as .expected.
// This checks the playground prints exactly the same thing.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runSource } from "../src/lang";
import { describe, expect, it } from "./harness";

const dir = join(process.cwd(), "tests", "conformance");

describe("matches real Luau output", () => {
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".luau")).sort()) {
    it(file.replace(".luau", ""), () => {
      const src = readFileSync(join(dir, file), "utf8");
      const expected = readFileSync(join(dir, file.replace(".luau", ".expected")), "utf8");
      const r = runSource(src);
      expect(r.error).toBe(null);
      expect(r.output.map((l) => l + "\n").join("")).toBe(expected);
    });
  }
});
