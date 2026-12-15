/**
 * Lua pattern matching (string.find / match / gmatch / gsub), ported from
 * the reference implementation in lstrlib.c. Supports character classes
 * (%a %d %s %w ...), sets ([^...]), quantifiers (* + - ?), anchors,
 * captures (including position captures `()`), %b and %f.
 */

const L_ESC = "%";
const MAX_CAPTURES = 32;
const CAP_UNFINISHED = -1;
const CAP_POSITION = -2;

export class PatternError extends Error {}

interface MatchState {
  src: string;
  pat: string;
  level: number;
  capture: { start: number; len: number }[];
  depth: number;
}

function classEnd(ms: MatchState, p: number): number {
  const pat = ms.pat;
  if (p >= pat.length) throw new PatternError("malformed pattern (ends with '%')");
  const c = pat[p++];
  if (c === L_ESC) {
    if (p >= pat.length) throw new PatternError("malformed pattern (ends with '%')");
    return p + 1;
  }
  if (c === "[") {
    if (pat[p] === "^") p++;
    do {
      if (p >= pat.length) throw new PatternError("malformed pattern (missing ']')");
      const cc = pat[p++];
      if (cc === L_ESC) p++;
    } while (pat[p] !== "]");
    return p + 1;
  }
  return p;
}

function singleClass(c: string, cl: string): boolean {
  const code = c.charCodeAt(0);
  let res: boolean;
  switch (cl.toLowerCase()) {
    case "a": res = /[A-Za-z]/.test(c); break;
    case "c": res = code < 32 || code === 127; break;
    case "d": res = code >= 48 && code <= 57; break;
    case "g": res = code > 32 && code < 127; break;
    case "l": res = code >= 97 && code <= 122; break;
    case "p": res = /[!-\/:-@\[-`{-~]/.test(c); break;
    case "s": res = c === " " || (code >= 9 && code <= 13); break;
    case "u": res = code >= 65 && code <= 90; break;
    case "w": res = /[A-Za-z0-9]/.test(c); break;
    case "x": res = /[0-9A-Fa-f]/.test(c); break;
    default: return cl === c;
  }
  return cl >= "A" && cl <= "Z" ? !res : res;
}

function matchClass(ms: MatchState, c: string, p: number, ep: number): boolean {
  const pat = ms.pat;
  switch (pat[p]) {
    case ".": return true;
    case L_ESC: return singleClass(c, pat[p + 1]);
    case "[": return matchBracketClass(ms, c, p, ep - 1);
    default: return pat[p] === c;
  }
}

function matchBracketClass(ms: MatchState, c: string, p: number, ec: number): boolean {
  const pat = ms.pat;
  let sig = true;
  if (pat[p + 1] === "^") { sig = false; p++; }
  while (++p < ec) {
    if (pat[p] === L_ESC) {
      p++;
      if (singleClass(c, pat[p])) return sig;
    } else if (pat[p + 1] === "-" && p + 2 < ec) {
      if (pat[p] <= c && c <= pat[p + 2]) return sig;
      p += 2;
    } else if (pat[p] === c) {
      return sig;
    }
  }
  return !sig;
}

function singleMatch(ms: MatchState, s: number, p: number, ep: number): boolean {
  if (s >= ms.src.length) return false;
  return matchClass(ms, ms.src[s], p, ep);
}

function doMatch(ms: MatchState, s: number, p: number): number {
  if (++ms.depth > 200) throw new PatternError("pattern too complex");
  try {
    const pat = ms.pat;
    while (true) {
      if (p >= pat.length) return s;
      switch (pat[p]) {
        case "(":
          if (pat[p + 1] === ")") return startCapture(ms, s, p + 2, CAP_POSITION);
          return startCapture(ms, s, p + 1, CAP_UNFINISHED);
        case ")":
          return endCapture(ms, s, p + 1);
        case "$":
          if (p + 1 === pat.length) return s === ms.src.length ? s : -1;
          break;
        case L_ESC:
          if (pat[p + 1] === "b") return matchBalance(ms, s, p + 2);
          if (pat[p + 1] === "f") {
            p += 2;
            if (pat[p] !== "[") throw new PatternError("missing '[' after '%f' in pattern");
            const ep = classEnd(ms, p);
            const prev = s === 0 ? "\0" : ms.src[s - 1];
            const cur = s < ms.src.length ? ms.src[s] : "\0";
            if (!matchBracketClass(ms, prev, p, ep - 1) && matchBracketClass(ms, cur, p, ep - 1)) {
              p = ep;
              continue;
            }
            return -1;
          }
          if (/[0-9]/.test(pat[p + 1] ?? "")) {
            s = matchCapture(ms, s, pat.charCodeAt(p + 1) - 48);
            if (s === -1) return -1;
            p += 2;
            continue;
          }
          break;
      }
      const ep = classEnd(ms, p);
      const epc = pat[ep];
      if (epc === "?") {
        if (singleMatch(ms, s, p, ep)) {
          const res = doMatch(ms, s + 1, ep + 1);
          if (res !== -1) return res;
        }
        p = ep + 1;
        continue;
      }
      if (epc === "+") return singleMatch(ms, s, p, ep) ? maxExpand(ms, s + 1, p, ep) : -1;
      if (epc === "*") return maxExpand(ms, s, p, ep);
      if (epc === "-") return minExpand(ms, s, p, ep);
      if (!singleMatch(ms, s, p, ep)) return -1;
      s++;
      p = ep;
    }
  } finally {
    ms.depth--;
  }
}

function maxExpand(ms: MatchState, s: number, p: number, ep: number): number {
  let i = 0;
  while (singleMatch(ms, s + i, p, ep)) i++;
  while (i >= 0) {
    const res = doMatch(ms, s + i, ep + 1);
    if (res !== -1) return res;
    i--;
  }
  return -1;
}

function minExpand(ms: MatchState, s: number, p: number, ep: number): number {
  for (;;) {
    const res = doMatch(ms, s, ep + 1);
    if (res !== -1) return res;
    if (singleMatch(ms, s, p, ep)) s++;
    else return -1;
  }
}

function startCapture(ms: MatchState, s: number, p: number, what: number): number {
  if (ms.level >= MAX_CAPTURES) throw new PatternError("too many captures");
  ms.capture[ms.level] = { start: s, len: what };
  ms.level++;
  const res = doMatch(ms, s, p);
  if (res === -1) ms.level--;
  return res;
}

function endCapture(ms: MatchState, s: number, p: number): number {
  let l = -1;
  for (let i = ms.level - 1; i >= 0; i--) {
    if (ms.capture[i].len === CAP_UNFINISHED) { l = i; break; }
  }
  if (l < 0) throw new PatternError("invalid pattern capture");
  ms.capture[l].len = s - ms.capture[l].start;
  const res = doMatch(ms, s, p);
  if (res === -1) ms.capture[l].len = CAP_UNFINISHED;
  return res;
}

function matchBalance(ms: MatchState, s: number, p: number): number {
  if (p + 1 >= ms.pat.length) throw new PatternError("missing arguments to '%b'");
  if (ms.src[s] !== ms.pat[p]) return -1;
  const b = ms.pat[p], e = ms.pat[p + 1];
  let cont = 1;
  let i = s + 1;
  while (i < ms.src.length) {
    const c = ms.src[i];
    if (c === e) {
      if (--cont === 0) return doMatch(ms, i + 1, p + 2);
    } else if (c === b) cont++;
    i++;
  }
  return -1;
}

function matchCapture(ms: MatchState, s: number, l: number): number {
  l -= 1;
  if (l < 0 || l >= ms.level || ms.capture[l].len === CAP_UNFINISHED) {
    throw new PatternError(`invalid capture index %${l + 1}`);
  }
  const cap = ms.src.substr(ms.capture[l].start, ms.capture[l].len);
  if (ms.src.startsWith(cap, s)) return s + cap.length;
  return -1;
}

function getCapture(ms: MatchState, i: number, s: number, e: number): string | number {
  if (i >= ms.level) {
    if (i === 0) return ms.src.slice(s, e);
    throw new PatternError("invalid capture index");
  }
  const cap = ms.capture[i];
  if (cap.len === CAP_POSITION) return cap.start + 1;
  return ms.src.substr(cap.start, cap.len);
}

export interface Match {
  start: number; // 0-based inclusive
  end: number; // 0-based exclusive
  captures: (string | number)[]; // whole match if the pattern has no captures
  hasCaptures: boolean;
}

/** Find the first match of `pat` in `src` at or after `init` (0-based). */
export function patternFind(src: string, pat: string, init: number): Match | null {
  const anchor = pat[0] === "^";
  const ms: MatchState = { src, pat, level: 0, capture: [], depth: 0 };
  let s = init;
  let p = anchor ? 1 : 0;
  do {
    ms.level = 0;
    const e = doMatch(ms, s, p);
    if (e !== -1) {
      const n = ms.level === 0 ? 1 : ms.level;
      const captures: (string | number)[] = [];
      for (let i = 0; i < n; i++) captures.push(getCapture(ms, i, s, e));
      return { start: s, end: e, captures, hasCaptures: ms.level > 0 };
    }
    s++;
  } while (s <= src.length && !anchor);
  return null;
}

/** Iterate over all matches, as gmatch/gsub do. */
export function* patternMatchAll(src: string, pat: string): Generator<Match> {
  const anchor = pat[0] === "^";
  const p = anchor ? 1 : 0;
  const ms: MatchState = { src, pat, level: 0, capture: [], depth: 0 };
  let s = 0;
  // Lua 5.1 rules, which Luau keeps: after a match, carry on from where it
  // ended, or one character later if it was empty. ("aaa"):gsub("a*", "-")
  // is "--" with 2 replacements, not Lua 5.4's "-".
  while (s <= src.length) {
    ms.level = 0;
    const e = doMatch(ms, s, p);
    if (e !== -1) {
      const n = ms.level === 0 ? 1 : ms.level;
      const captures: (string | number)[] = [];
      for (let i = 0; i < n; i++) captures.push(getCapture(ms, i, s, e));
      yield { start: s, end: e, captures, hasCaptures: ms.level > 0 };
      s = e > s ? e : s + 1;
    } else {
      s++;
    }
    if (anchor) break;
  }
}

/** True if the pattern has no special characters, so a plain indexOf works. */
export function isPlainPattern(pat: string): boolean {
  return !/[\^$*+?.()[\]%-]/.test(pat);
}
