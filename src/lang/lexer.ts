import { LuauError } from "./errors";

export type TokenType =
  | "name"
  | "number"
  | "string"
  | "interp" // interpolated string: `hello {name}`
  | "keyword"
  | "op"
  | "eof";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  col: number;
  /** For interpolated strings: alternating literal text and expression source. */
  parts?: { text: string[]; exprs: { src: string; line: number; col: number }[] };
}

export const KEYWORDS = new Set([
  "and", "break", "continue", "do", "else", "elseif", "end", "false", "for",
  "function", "if", "in", "local", "nil", "not", "or", "repeat", "return",
  "then", "true", "until", "while", "type", "export",
]);

// "continue", "type" and "export" are contextual in Luau; the parser decides.
const SOFT_KEYWORDS = new Set(["continue", "type", "export"]);

// Longest first so that greedy matching works.
const OPERATORS = [
  "...", "..=", "//=",
  "==", "~=", "<=", ">=", "..", "::", "->", "+=", "-=", "*=", "/=", "%=", "^=", "//",
  "+", "-", "*", "/", "%", "^", "#", "<", ">", "=", "(", ")", "{", "}", "[", "]",
  ";", ":", ",", ".", "?", "|", "&",
];

/**
 * Lua strings are byte strings. We store them as JS strings where every char
 * is one byte (0-255), so # and string.sub/byte count bytes like real Luau.
 * Source text is UTF-16, so non-ASCII characters in literals are encoded here.
 */
export function utf8Bytes(text: string): string {
  if (!/[^\x00-\x7f]/.test(text)) return text;
  let out = "";
  for (const b of new TextEncoder().encode(text)) out += String.fromCharCode(b);
  return out;
}

/** The reverse of utf8Bytes, for showing strings to people. Invalid UTF-8 becomes U+FFFD. */
export function bytesToText(bytes: string): string {
  if (!/[^\x00-\x7f]/.test(bytes)) return bytes;
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i) & 0xff;
  return new TextDecoder().decode(arr);
}

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;

  const col = () => i - lineStart + 1;
  const err = (msg: string, l = line, c = col()): never => {
    throw new LuauError(msg, l, c);
  };
  const newline = () => {
    line++;
    lineStart = i + 1;
  };

  // Reads a [[ ... ]] / [==[ ... ]==] block, with i at the first '['. Returns null if not a long bracket.
  const readLongBracket = (): string | null => {
    let j = i + 1;
    let level = 0;
    while (src[j] === "=") { level++; j++; }
    if (src[j] !== "[") return null;
    const close = "]" + "=".repeat(level) + "]";
    const startLine = line, startCol = col();
    i = j + 1;
    if (src[i] === "\n") { newline(); i++; }
    const end = src.indexOf(close, i);
    if (end < 0) err("unfinished long string or comment", startLine, startCol);
    const body = utf8Bytes(src.slice(i, end));
    for (let k = i; k < end; k++) if (src[k] === "\n") { i = k; newline(); }
    i = end + close.length;
    return body;
  };

  const readEscape = (): string => {
    // i is at the char after backslash
    const c = src[i];
    i++;
    switch (c) {
      case "n": return "\n";
      case "t": return "\t";
      case "r": return "\r";
      case "a": return "\x07";
      case "b": return "\b";
      case "f": return "\f";
      case "v": return "\v";
      case "\\": return "\\";
      case '"': return '"';
      case "'": return "'";
      case "`": return "`";
      case "{": return "{";
      case "}": return "}";
      case "\n": newline(); return "\n";
      case "u": {
        const m = /^\{([0-9a-fA-F]{1,8})\}/.exec(src.slice(i));
        if (!m) err("invalid unicode escape (expected \\u{XXXX})");
        const cp = parseInt(m![1], 16);
        if (cp > 0x10ffff) err("unicode escape out of range");
        i += m![0].length;
        return utf8Bytes(String.fromCodePoint(cp));
      }
      case "x": {
        const hex = src.slice(i, i + 2);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) err("invalid hex escape");
        i += 2;
        return String.fromCharCode(parseInt(hex, 16));
      }
      case "z": {
        while (i < src.length && /\s/.test(src[i])) { if (src[i] === "\n") newline(); i++; }
        return "";
      }
      default: {
        if (c !== undefined && /[0-9]/.test(c)) {
          let digits = c;
          while (digits.length < 3 && /[0-9]/.test(src[i])) digits += src[i++];
          return String.fromCharCode(parseInt(digits, 10));
        }
        return err(`invalid escape sequence '\\${c}'`);
      }
    }
  };

  while (i < src.length) {
    const c = src[i];

    if (c === "\n") { newline(); i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }

    // comments
    if (c === "-" && src[i + 1] === "-") {
      i += 2;
      if (src[i] === "[") {
        const save = i;
        if (readLongBracket() !== null) continue;
        i = save;
      }
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }

    const tLine = line, tCol = col();

    // names / keywords
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      const word = src.slice(i, j);
      i = j;
      const isKw = KEYWORDS.has(word) && !SOFT_KEYWORDS.has(word);
      tokens.push({ type: isKw ? "keyword" : "name", value: word, line: tLine, col: tCol });
      continue;
    }

    // numbers
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      let j = i;
      let text: string;
      if (c === "0" && /[xX]/.test(src[i + 1])) {
        j += 2;
        while (/[0-9a-fA-F_]/.test(src[j] ?? "")) j++;
      } else if (c === "0" && /[bB]/.test(src[i + 1])) {
        j += 2;
        while (/[01_]/.test(src[j] ?? "")) j++;
      } else {
        while (/[0-9_]/.test(src[j] ?? "")) j++;
        if (src[j] === "." && src[j + 1] !== ".") { j++; while (/[0-9_]/.test(src[j] ?? "")) j++; }
        if (/[eE]/.test(src[j] ?? "")) {
          j++;
          if (/[+-]/.test(src[j] ?? "")) j++;
          while (/[0-9]/.test(src[j] ?? "")) j++;
        }
      }
      text = src.slice(i, j).replace(/_/g, "");
      i = j;
      if (/[A-Za-z_]/.test(src[i] ?? "")) err(`malformed number near '${text}${src[i]}'`, tLine, tCol);
      tokens.push({ type: "number", value: text, line: tLine, col: tCol });
      continue;
    }

    // quoted strings
    if (c === '"' || c === "'") {
      i++;
      let out = "";
      while (src[i] !== c) {
        if (i >= src.length || src[i] === "\n") err("unfinished string", tLine, tCol);
        if (src[i] === "\\") { i++; out += readEscape(); continue; }
        const cp = src.codePointAt(i)!;
        const ch = String.fromCodePoint(cp);
        out += cp < 0x80 ? ch : utf8Bytes(ch);
        i += ch.length;
      }
      i++;
      tokens.push({ type: "string", value: out, line: tLine, col: tCol });
      continue;
    }

    // Luau interpolated strings
    if (c === "`") {
      i++;
      const text: string[] = [];
      const exprs: { src: string; line: number; col: number }[] = [];
      let cur = "";
      while (src[i] !== "`") {
        if (i >= src.length) err("unfinished interpolated string", tLine, tCol);
        if (src[i] === "\\") { i++; cur += readEscape(); continue; }
        if (src[i] === "{") {
          if (src[i + 1] === "{") err("double braces are not permitted within interpolated strings; did you mean '\\{'?");
          text.push(cur);
          cur = "";
          i++;
          const eLine = line, eCol = col();
          let depth = 1;
          const start = i;
          while (depth > 0) {
            if (i >= src.length) err("unfinished interpolated expression", eLine, eCol);
            if (src[i] === "{") depth++;
            else if (src[i] === "}") depth--;
            else if (src[i] === "\n") newline();
            if (depth > 0) i++;
          }
          exprs.push({ src: src.slice(start, i), line: eLine, col: eCol });
          i++;
          continue;
        }
        if (src[i] === "\n") newline();
        const cp = src.codePointAt(i)!;
        const ch = String.fromCodePoint(cp);
        cur += cp < 0x80 ? ch : utf8Bytes(ch);
        i += ch.length;
      }
      i++;
      text.push(cur);
      tokens.push({ type: "interp", value: "`", line: tLine, col: tCol, parts: { text, exprs } });
      continue;
    }

    // long strings
    if (c === "[" && (src[i + 1] === "[" || src[i + 1] === "=")) {
      const save = i;
      const body = readLongBracket();
      if (body !== null) {
        tokens.push({ type: "string", value: body, line: tLine, col: tCol });
        continue;
      }
      i = save;
    }

    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (op) {
      i += op.length;
      tokens.push({ type: "op", value: op, line: tLine, col: tCol });
      continue;
    }

    err(`unexpected symbol '${c}'`);
  }

  tokens.push({ type: "eof", value: "<eof>", line, col: col() });
  return tokens;
}
