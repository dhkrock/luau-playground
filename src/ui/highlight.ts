// A forgiving regex highlighter for the editor. It has to cope with half-typed
// code, so it doesn't use the real lexer (which throws on bad input).

const KEYWORDS = new Set([
  "and", "break", "continue", "do", "else", "elseif", "end", "for", "function", "if",
  "in", "local", "not", "or", "repeat", "return", "then", "until", "while", "type", "export",
]);
const CONSTANTS = new Set(["nil", "true", "false", "self"]);
const BUILTINS = new Set([
  "print", "pairs", "ipairs", "type", "typeof", "tostring", "tonumber", "setmetatable",
  "getmetatable", "pcall", "xpcall", "error", "assert", "select", "next", "unpack",
  "rawget", "rawset", "math", "string", "table", "os",
]);

const TOKEN = new RegExp(
  [
    String.raw`(--\[(=*)\[[\s\S]*?(?:\]\2\]|$))`, // 1-2 long comment
    String.raw`(--[^\n]*)`, // 3 line comment
    String.raw`(\[(=*)\[[\s\S]*?(?:\]\5\]|$))`, // 4-5 long string
    String.raw`("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|` + "`(?:[^`\\\\]|\\\\.)*`?)", // 6 strings
    String.raw`(0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+)`, // 7 numbers
    String.raw`([A-Za-z_]\w*)`, // 8 names
  ].join("|"),
  "g",
);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function highlight(src: string): string {
  let out = "";
  let last = 0;
  for (const m of src.matchAll(TOKEN)) {
    const i = m.index!;
    out += esc(src.slice(last, i));
    last = i + m[0].length;
    const text = esc(m[0]);
    let cls = "";
    if (m[1] || m[3]) cls = "c";
    else if (m[4] || m[6]) cls = "s";
    else if (m[7]) cls = "n";
    else if (m[8]) {
      const prev = src[i - 1];
      if (KEYWORDS.has(m[8])) cls = "k";
      else if (CONSTANTS.has(m[8])) cls = "n";
      else if (BUILTINS.has(m[8]) && prev !== "." && prev !== ":") cls = "b";
    }
    out += cls ? `<span class="${cls}">${text}</span>` : text;
  }
  out += esc(src.slice(last));
  // A trailing newline needs content after it or the <pre> collapses it.
  return out + "\n";
}
