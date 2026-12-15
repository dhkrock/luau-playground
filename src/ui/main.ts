import "./style.css";
import { LuauError, bytesToText, parse, tokenize } from "../lang";
import { EXAMPLES } from "./examples";
import { highlight } from "./highlight";
import Worker from "./worker?worker";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const editor = $<HTMLTextAreaElement>("#code");
const painted = $<HTMLElement>("#painted");
const gutter = $<HTMLElement>("#gutter");
const outputEl = $<HTMLElement>("#output");
const statusEl = $<HTMLElement>("#status");
const runBtn = $<HTMLButtonElement>("#run");
const stopBtn = $<HTMLButtonElement>("#stop");
const shareBtn = $<HTMLButtonElement>("#share");
const exampleList = $<HTMLElement>("#examples");
const tabs = document.querySelectorAll<HTMLButtonElement>("[data-tab]");

type Tab = "output" | "tokens" | "tree";
let tab: Tab = "output";
let errorLine: number | null = null;
let worker: Worker | null = null;
const MAX_LINES = 5000; // keep the page fast when a program prints a lot
let lastRun: { lines: string[]; dropped: number; error: string | null; footer: string } = { lines: [], dropped: 0, error: null, footer: "" };

// ---------- editor ----------
let gutterFor = ""; // line count and marked line the gutter was last drawn for
function paint() {
  painted.innerHTML = highlight(editor.value);
  let lines = 1;
  for (let i = editor.value.indexOf("\n"); i >= 0; i = editor.value.indexOf("\n", i + 1)) lines++;
  // typing inside a line doesn't change the numbers, and redrawing them costs as much as the code itself
  if (gutterFor !== `${lines}:${errorLine}`) {
    gutterFor = `${lines}:${errorLine}`;
    let g = "";
    for (let i = 1; i <= lines; i++) g += i === errorLine ? `<b>${i}</b>\n` : `${i}\n`;
    gutter.innerHTML = g;
  }
  syncScroll();
}

function syncScroll() {
  painted.scrollTop = editor.scrollTop;
  painted.scrollLeft = editor.scrollLeft;
  gutter.scrollTop = editor.scrollTop;
}

editor.addEventListener("input", () => {
  errorLine = null;
  paint();
  if (tab !== "output") renderTab();
  saveScratch();
});
editor.addEventListener("scroll", syncScroll);
let tabLeaves = false; // after Escape, Tab moves on instead of indenting, so the keyboard isn't trapped here
editor.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { tabLeaves = true; return; }
  if (e.key === "Tab" && tabLeaves) { tabLeaves = false; return; }
  tabLeaves = false;
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    run();
    return;
  }
  if (e.key === "Tab" && !e.shiftKey) {
    e.preventDefault();
    document.execCommand("insertText", false, "  ");
    return;
  }
  if (e.key === "Enter") {
    // keep the current line's indentation
    const before = editor.value.slice(0, editor.selectionStart);
    const indent = before.slice(before.lastIndexOf("\n") + 1).match(/^\s*/)![0];
    if (indent) {
      e.preventDefault();
      document.execCommand("insertText", false, "\n" + indent);
    }
  }
});

function setCode(code: string) {
  editor.value = code;
  errorLine = null;
  paint();
  editor.scrollTop = 0;
}

// ---------- running ----------
function run() {
  worker?.terminate();
  worker = new Worker();
  errorLine = null;
  paint();
  lastRun = { lines: [], dropped: 0, error: null, footer: "" };
  pending = [];
  shownChars = 0;
  redraw = false;
  selectTab("output");
  statusEl.textContent = "running…";
  runBtn.disabled = true;
  stopBtn.hidden = false;

  const started = performance.now();
  const slow = setTimeout(() => (statusEl.textContent = "still running… (Stop to cancel)"), 1500);

  worker.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === "print") {
      if (msg.dropped) {
        // the worker skipped lines to keep up, so everything shown so far is older than those
        lastRun.dropped += lastRun.lines.length + msg.dropped;
        lastRun.lines = [];
        pending = [];
        redraw = true;
      }
      lastRun.lines.push(...msg.lines);
      if (lastRun.lines.length > MAX_LINES) {
        const extra = lastRun.lines.length - MAX_LINES;
        lastRun.lines.splice(0, extra);
        lastRun.dropped += extra;
      }
      // Append instead of re-rendering everything, at most once per frame,
      // so long outputs stay quick.
      if (!redraw) pending.push(...msg.lines);
      if (!pendingFrame) pendingFrame = requestAnimationFrame(flushPending);
      return;
    }
    clearTimeout(slow);
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
    pending = [];
    lastRun.error = msg.error;
    errorLine = msg.errorLine;
    const wall = performance.now() - started;
    lastRun.footer = `${msg.steps.toLocaleString()} steps · ${wall < 10 ? wall.toFixed(1) : Math.round(wall)} ms`;
    statusEl.textContent = msg.error ? "stopped with an error" : "done";
    finish();
    paint();
    renderOutput();
  };
  worker.postMessage({ code: editor.value });
}

let pending: string[] = [];
let pendingFrame = 0;
let shownChars = 0;
let redraw = false;
function flushPending() {
  pendingFrame = 0;
  if (redraw) { redraw = false; pending = []; return renderOutput(); }
  if (tab !== "output" || !pending.length) { pending = []; return; }
  if (shownChars === 0) outputEl.textContent = "";
  const text = (shownChars ? "\n" : "") + pending.join("\n");
  pending = [];
  shownChars += text.length;
  if (shownChars > 1_000_000) return renderOutput(); // trims to the last MAX_LINES
  outputEl.insertAdjacentText("beforeend", text);
  outputEl.scrollTop = outputEl.scrollHeight;
}

function finish() {
  runBtn.disabled = false;
  stopBtn.hidden = true;
  worker?.terminate();
  worker = null;
}

stopBtn.addEventListener("click", () => {
  finish();
  statusEl.textContent = "stopped";
  lastRun.footer = "stopped by you";
  renderOutput();
});
runBtn.addEventListener("click", run);

// ---------- output tabs ----------
function selectTab(t: Tab) {
  tab = t;
  tabs.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
  renderTab();
}
tabs.forEach((b) => b.addEventListener("click", () => selectTab(b.dataset.tab as Tab)));

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function renderOutput() {
  if (tab !== "output") return;
  let html = lastRun.lines.map(escapeHtml).join("\n");
  if (lastRun.dropped) html = `<span class="dim">(${lastRun.dropped.toLocaleString()} earlier lines not shown)</span>\n` + html;
  if (lastRun.error) html += (html ? "\n" : "") + `<span class="err">${escapeHtml(lastRun.error)}</span>`;
  if (!html && !lastRun.footer) html = `<span class="dim">Nothing yet. Press Run.</span>`;
  if (lastRun.footer) html += `\n\n<span class="dim">— ${lastRun.footer}</span>`;
  outputEl.innerHTML = html;
  shownChars = lastRun.lines.length ? outputEl.textContent!.length : 0;
  outputEl.scrollTop = outputEl.scrollHeight;
}

function renderTab() {
  if (tab === "output") return renderOutput();
  try {
    if (tab === "tokens") {
      const toks = tokenize(editor.value);
      outputEl.innerHTML = toks
        .map((t) => `<span class="dim">${String(t.line).padStart(3)}:${String(t.col).padEnd(3)}</span> ${t.type.padEnd(8)} ${escapeHtml(JSON.stringify(bytesToText(t.value)))}`)
        .join("\n");
    } else {
      outputEl.innerHTML = escapeHtml(dumpTree(parse(editor.value)));
    }
  } catch (e) {
    const msg = e instanceof LuauError ? e.formatted : String(e);
    outputEl.innerHTML = `<span class="err">${escapeHtml(msg)}</span>`;
  }
}

/** Prints the AST as an indented outline, leaving out position fields. */
function dumpTree(node: unknown, indent = "", label = ""): string {
  const pad = indent + (label ? `${label}: ` : "");
  if (Array.isArray(node)) {
    if (node.length === 0) return `${pad}[]\n`;
    return `${pad}[${node.length}]\n` + node.map((n) => dumpTree(n, indent + "  ")).join("");
  }
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    const head = (obj.kind as string) ?? "";
    let simple = "";
    let rest = "";
    for (const [k, v] of Object.entries(obj)) {
      if (k === "kind" || k === "line" || k === "col") continue;
      if (v === null || typeof v !== "object") simple += ` ${k}=${JSON.stringify(v)}`;
      else if (Array.isArray(v) && v.every((x) => typeof x !== "object")) simple += ` ${k}=${JSON.stringify(v)}`;
      else rest += dumpTree(v, indent + "  ", k);
    }
    return `${pad}${head}${simple}\n${rest}`;
  }
  return `${pad}${JSON.stringify(node)}\n`;
}

// ---------- your own code, kept between visits ----------
const SCRATCH = "luau-playground:scratch";
function readScratch() {
  try { return localStorage.getItem(SCRATCH); } catch { return null; } // storage can be off (private mode, settings)
}
let saveTimer = 0;
function saveScratch() {
  markCurrent(scratchLink);
  scratchLink.parentElement!.hidden = false;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try { localStorage.setItem(SCRATCH, editor.value); } catch { /* full or off: nothing to do */ }
  }, 300);
}
function markCurrent(a: HTMLAnchorElement | null) {
  exampleList.querySelectorAll("a").forEach((x) => x.removeAttribute("aria-current"));
  a?.setAttribute("aria-current", "true");
}
const scratchLink = document.createElement("a");
scratchLink.href = "#";
scratchLink.textContent = "your code";
scratchLink.addEventListener("click", (e) => {
  e.preventDefault();
  history.replaceState(null, "", " ");
  markCurrent(scratchLink);
  setCode(readScratch() ?? "");
  lastRun = { lines: [], dropped: 0, error: null, footer: "" };
  selectTab("output");
});
{
  const li = document.createElement("li");
  li.className = "scratch";
  li.hidden = readScratch() === null;
  li.append(scratchLink);
  exampleList.append(li);
}

// ---------- examples & sharing ----------
EXAMPLES.forEach((ex) => {
  const a = document.createElement("a");
  a.href = `#ex=${encodeURIComponent(ex.name)}`;
  a.textContent = ex.name;
  a.addEventListener("click", (e) => {
    e.preventDefault();
    history.replaceState(null, "", " ");
    markCurrent(a);
    setCode(ex.code);
    lastRun = { lines: [], dropped: 0, error: null, footer: "" };
    selectTab("output");
  });
  const li = document.createElement("li");
  li.append(a);
  exampleList.append(li);
});

function encode(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  // in slices: spreading a whole long program into fromCharCode overflows the stack
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const decode = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

shareBtn.addEventListener("click", async () => {
  const url = `${location.origin}${location.pathname}#code=${encodeURIComponent(encode(editor.value))}`;
  history.replaceState(null, "", url);
  try {
    await navigator.clipboard.writeText(url);
    statusEl.textContent = "link copied";
  } catch {
    statusEl.textContent = "link is in the address bar";
  }
});

function load() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const code = hash.get("code");
  if (code) {
    try {
      setCode(decode(code));
      markCurrent(null);
      return;
    } catch {
      statusEl.textContent = "couldn't read the code in that link";
    }
  }
  const scratch = readScratch();
  if (!hash.has("ex") && scratch !== null) {
    markCurrent(scratchLink);
    setCode(scratch);
    return;
  }
  const ex = EXAMPLES.find((x) => x.name === hash.get("ex")) ?? EXAMPLES[0];
  exampleList.querySelectorAll("a").forEach((a) => {
    if (a.textContent === ex.name) markCurrent(a);
  });
  setCode(ex.code);
}

load();
renderOutput();
// pasting another share link into the address bar only changes the hash
window.addEventListener("hashchange", () => {
  load();
  lastRun = { lines: [], dropped: 0, error: null, footer: "" };
  selectTab("output");
});
if (new URLSearchParams(location.hash.slice(1)).has("run")) run();
