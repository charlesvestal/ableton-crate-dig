/**
 * Serves the dialog page outside Live, and checks it in headless Chrome if there is one.
 *
 *   npx tsx scripts/preview-page.ts [--check-only] [--screenshots <prefix>]
 *
 * The page gets default settings (Records, every source on), an empty history and
 * ytDlpFound: true. Keys come from the environment if set: CRATE_DIG_TOKEN (Discogs),
 * CRATE_DIG_EUROPEANA_KEY and CRATE_DIG_FREESOUND_KEY. A stub for Live's message handler
 * posts close_and_send to /__close, and this script prints what arrives.
 *
 * The check runs at 640×540. It digs about ten Records records and checks that they come
 * from several sources, that each fits (record card with its bookmark, player bar, the
 * History strip), the setup note for sources without keys, dig ahead, how Decade 1950s and
 * Genre Jazz map onto each source's search (it records every URL the page fetches), that
 * Genre Radio digs only Old-time radio, the mode switch and Sounds (digs reach Archive sound
 * effects and, with a Europeana key, Europeana sounds; public domain only and Length leave
 * out the providers that can't keep to them), the source switches in Settings, the copy
 * chips and toast, Use This, and a made-up Discogs record's YouTube bar. With made-up
 * records it checks Saved (the bookmark and S, notes on the card and in the list, the
 * filter, Copy list, ×, a gone record, the fit with long notes and 30 records), My Crate
 * (M, Escape, the tabs and their counts, 1 and 2, Up, Down, Enter and Space, row preview,
 * opening a row and Back to the same tab and scroll, empty states, Settings and My Crate
 * never together, no button under the scroll bar), Used (the list, filter, Copy list, Clear
 * with its ask), the History strip (Clear with its ask, its scroll bar), the digging toast
 * (the provider, moving on to another, archive.org can be slow, the no-match message, none
 * for a record dug ahead, Dig! busy), and the Windows and Mac setup steps.
 * It also checks the first open ("Digging up your first record…"), the setup panel's short
 * lines, the folded steps and the one Europeana key field in Settings, Clear in Used with
 * This project ("Clear this project", "Clear 10?"), the dimmed "Last record" card and the
 * next step after a dig that finds nothing, the offline message, and keys and focus with a
 * real mouse (a click on a row's ▶ icon previews; after M and Escape, or a click on Back,
 * Space digs; Tab still shows a focus ring).
 * Last, with Freesound's token endpoint, /me/ and search stubbed in the page, it checks the
 * Freesound login: the login link and its chip, Escape, a refused code, a good code, Bearer
 * search, a refresh before an expiring login's dig, closing while a refresh runs (the new
 * tokens are sent), a refused refresh, and Log out.
 * CRATE_DIG_CHECK=crate runs only the checks with made-up records and the toast;
 * CRATE_DIG_CHECK=freesound only the Freesound login checks.
 * It saves <prefix>-freesound-login.png, <prefix>-freesound-loggedin.png, <prefix>-records.png, <prefix>-sounds.png, <prefix>-sounds-new.png,
 * <prefix>-setup.png, <prefix>-settings-top.png, <prefix>-settings-freesound.png,
 * <prefix>-settings-sources.png, <prefix>-dig-view.png, <prefix>-first-open.png, <prefix>-mycrate-saved.png,
 * <prefix>-mycrate-used.png, <prefix>-used-clear-this-project.png, <prefix>-no-match.png, <prefix>-offline.png
 * and <prefix>-digging-toast.png (the prefix defaults to crate-dig in the temp folder).
 *
 * Chrome is looked for in CHROME_PATH, then the usual install places. With
 * --check-only the script exits after the check (exit code 1 if it fails); otherwise it
 * keeps serving until Ctrl-C.
 */

import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { defaultSettings, type DialogResult, type DialogState, type DigRecord, type SavedRecord, type UsedRecord } from "../src/model.js";
import { filterUsed, inProject, usedListText, usedRowMeta } from "../src/page/logic.js";
import { parseDialogResult } from "../src/protocol.js";
import { startPageServer } from "../src/server.js";
import { buildPageHtml } from "./page-html.js";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check-only");
const screenshotArg = args.indexOf("--screenshots");
const prefixArg = path.resolve(
  screenshotArg >= 0 && args[screenshotArg + 1] ? args[screenshotArg + 1] : path.join(os.tmpdir(), "crate-dig"),
);
/** "<prefix>-" before each screenshot's name; a prefix that ends in "-" or "_" gets no second one. */
const screenshotPrefix = /[-_]$/.test(prefixArg) ? prefixArg : `${prefixArg}-`;
const WIDTH = 640;
const HEIGHT = 540;

/** Stands in for Live's message handler: posts the message to /__close. */
const STUB = `<script>
window.webkit = { messageHandlers: { live: { postMessage(message) {
  fetch("/__close", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message) });
} } } };
</script>`;

// --- Servers ---

const results: unknown[] = [];
/** When set, /state returns this instead of `state` (for the Discogs bar check). */
let stateOverride: DialogState | null = null;
let stateRequests = 0;
const waiters: (() => void)[] = [];

const html = (await buildPageHtml(false)).replace("<head>", () => `<head>\n${STUB}`);
const state: DialogState = {
  settings: {
    ...defaultSettings(),
    discogsToken: process.env.CRATE_DIG_TOKEN?.trim() ?? "",
    europeanaKey: process.env.CRATE_DIG_EUROPEANA_KEY?.trim() ?? "",
    freesoundKey: process.env.CRATE_DIG_FREESOUND_KEY?.trim() ?? "",
  },
  history: [],
  saved: [],
  used: [],
  ytDlpFound: true,
  platform: "mac",
};
const inner = await startPageServer(html, state);
const innerPort = Number(new URL(inner.url).port);

/** Adds POST /__close and passes everything else to the real page server. */
const wrapper = createServer((req: IncomingMessage, res: ServerResponse) => {
  const route = (req.url ?? "").split("?")[0];
  if (req.method === "POST" && route === "/__close") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.writeHead(204).end();
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        message = body;
      }
      results.push(message);
      console.log("close_and_send:", summarize(message));
      waiters.splice(0).forEach((w) => w());
    });
    return;
  }
  if (route === "/__test.wav") {
    res.writeHead(200, { "Content-Type": "audio/wav", "Cache-Control": "no-store" }).end(silentWav(1));
    return;
  }
  // Audio that takes 3 s to start arriving, for the buffering check.
  if (route === "/__slow.wav") {
    setTimeout(() => res.writeHead(200, { "Content-Type": "audio/wav", "Cache-Control": "no-store" }).end(silentWav(6)), 3000);
    return;
  }
  // A cover that fails, as archive.org's __ia_thumb.jpg sometimes does.
  // Audio the server can't send just now (503), and audio that is gone (404).
  if (route === "/__down.mp3" || route === "/__gone.mp3") {
    res.writeHead(route === "/__down.mp3" ? 503 : 404).end();
    return;
  }
  if (route === "/__cover500.jpg") {
    res.writeHead(500, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("Internal Server Error");
    return;
  }
  if (route === "/state") stateRequests++;
  if (route === "/state" && stateOverride) {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(stateOverride));
    return;
  }
  const upstream = request(
    {
      host: "127.0.0.1",
      port: innerPort,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `localhost:${innerPort}` },
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => res.writeHead(502).end());
  req.pipe(upstream);
});
await new Promise<void>((resolve) => wrapper.listen(0, "127.0.0.1", resolve));
const url = `http://localhost:${(wrapper.address() as AddressInfo).port}/`;
console.log(`Crate Dig page: ${url}`);

/** `seconds` of 8 kHz, 8-bit mono silence as a WAV file, for records whose audio must load. */
function silentWav(seconds: number): Buffer {
  const data = Buffer.alloc(8000 * seconds, 128);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** The close_and_send message without the token and keys. */
function summarize(message: unknown): string {
  const m = message as { method?: unknown; params?: unknown[] };
  const value = Array.isArray(m?.params) && typeof m.params[0] === "string" ? m.params[0] : "";
  if (!value) return JSON.stringify(message);
  try {
    const parsed = JSON.parse(value) as { settings?: Record<string, unknown> };
    for (const key of ["discogsToken", "europeanaKey", "freesoundKey"]) {
      if (parsed.settings?.[key]) parsed.settings[key] = "(set)";
    }
    if (parsed.settings?.freesoundAuth) parsed.settings.freesoundAuth = "(logged in)";
    return `${String(m.method)} ${JSON.stringify(parsed, null, 2)}`;
  } catch {
    return `${String(m.method)} ${value}`;
  }
}

async function shutdown(code: number): Promise<never> {
  wrapper.closeAllConnections();
  await new Promise<void>((resolve) => wrapper.close(() => resolve()));
  await inner.close();
  process.exit(code);
}

// --- Headless check ---

function findChrome(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ];
  return candidates.find((c): c is string => Boolean(c) && fs.existsSync(c!)) ?? null;
}

/** A minimal Chrome DevTools Protocol session on one page. */
class Cdp {
  private nextId = 1;
  private pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  private constructor(private ws: WebSocket) {
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      const p = msg.id !== undefined ? this.pending.get(msg.id) : undefined;
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
  }

  static async connect(wsUrl: string): Promise<Cdp> {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    return new Cdp(ws);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  async eval<T>(expression: string): Promise<T> {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  }

  /** Polls `expression` until it is truthy. */
  async waitFor<T>(expression: string, timeoutMs: number, what: string): Promise<T> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const value = await this.eval<T>(expression);
      if (value) return value;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
      await sleep(250);
    }
  }

  close(): void {
    this.ws.close();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function launchChrome(chrome: string): Promise<{ proc: ChildProcess; port: number; dir: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crate-dig-chrome-"));
  const proc = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${dir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
      `--window-size=${WIDTH},${HEIGHT}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const portFile = path.join(dir, "DevToolsActivePort");
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) throw new Error("Chrome did not start");
  const port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
  return { proc, port, dir };
}

const AUDIO_SRC = `document.getElementById("audio").getAttribute("src") || ""`;

/** Sends one key press to the focused element. */
async function key(cdp: Cdp, key: string, code = key, vk = 0): Promise<void> {
  const text = key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  await sleep(150);
}

/** No dig is running (while one runs, Dig! reads Stop, stays enabled and is aria-busy). */
const DIG_IDLE = `document.getElementById("shuffle").getAttribute("aria-busy") === "false" && !document.getElementById("shuffle").disabled`;
const DIG_DONE = `${DIG_IDLE} && document.getElementById("status").textContent !== "Digging…"`;

interface Shown {
  title: string;
  artist: string;
  details: string;
  detail: string;
  via: string;
  src: string;
  youtube: boolean;
  status: string;
  error: boolean;
  disc: boolean;
  tile: boolean;
  video: boolean;
}

/** The record on show, the audio source and the status. */
function shownRecord(cdp: Cdp): Promise<Shown> {
  return cdp.eval(`({
    title: document.getElementById("title").textContent,
    artist: document.getElementById("artist").textContent,
    details: document.getElementById("details").textContent,
    detail: document.getElementById("detail-line").textContent,
    via: document.getElementById("via").textContent,
    src: ${AUDIO_SRC},
    youtube: !document.getElementById("yt-bar").classList.contains("hidden"),
    status: document.getElementById("status").textContent,
    error: document.getElementById("status").classList.contains("error"),
    disc: !document.getElementById("disc").classList.contains("hidden"),
    tile: !document.getElementById("tile").classList.contains("hidden"),
    video: !document.getElementById("yt-box").classList.contains("hidden"),
  })`);
}

/** Clicks Dig! and waits for the dig to finish. */
async function digOnce(cdp: Cdp, what: string): Promise<Shown> {
  // A press while a dig runs would stop it: wait until none runs.
  await cdp.waitFor(DIG_IDLE, 90000, `Dig! before ${what}`);
  await cdp.eval(`document.getElementById("shuffle").click()`);
  await cdp.waitFor(DIG_DONE, 90000, what);
  return shownRecord(cdp);
}

/** Waits until no dig ahead is running, so the requests that follow are the next dig's own. */
async function settle(cdp: Cdp): Promise<void> {
  await sleep(700); // a filter change starts a dig ahead after 500 ms
  await cdp.waitFor(`document.getElementById("shuffle").dataset.ahead !== "digging"`, 60000, "the dig ahead to finish");
}

/** Picks a mode with the switch in the header. */
function setMode(cdp: Cdp, mode: "records" | "sounds"): Promise<unknown> {
  return cdp.eval(`document.getElementById("mode-${mode}").click()`);
}

/** Sets a filter menu as the user would. */
function setSelectValue(cdp: Cdp, id: string, value: string): Promise<unknown> {
  return cdp.eval(`(() => { const s = document.getElementById("${id}"); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change")); })()`);
}

/** Types into a text field as the user would. */
function setText(cdp: Cdp, id: string, value: string): Promise<unknown> {
  return cdp.eval(`(() => { const i = document.getElementById("${id}"); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event("input")); })()`);
}

/** Turns a source switch in Settings on or off by clicking it. */
function setSwitch(cdp: Cdp, source: string, on: boolean): Promise<unknown> {
  return cdp.eval(`(() => { const b = document.getElementById("source-${source}"); if (b.checked !== ${on}) b.click(); })()`);
}

/**
 * What doesn't fit at the window size: the header (with My Crate), the filter row and Dig!,
 * the record card over the player bar, the bookmark in the card's corner, the bar over the
 * History strip, the panel and the footer. [] when all fit.
 */
function layoutProblems(cdp: Cdp): Promise<string[]> {
  return cdp.eval(`(() => {
    const W = innerWidth, H = innerHeight, problems = [];
    const box = (el) => el.getBoundingClientRect();
    const byId = (id) => document.getElementById(id);
    const shown = (id) => !byId(id).classList.contains("hidden");
    const r = (n) => Math.round(n);
    const brand = box(document.querySelector(".brand")), modes = box(byId("mode-switch")), crate = box(byId("crate-button")), gear = box(byId("settings-button"));
    if (modes.left < brand.right || modes.right > crate.left || crate.right > gear.left || gear.right > W) problems.push("header: brand " + r(brand.right) + ", switch " + r(modes.left) + "–" + r(modes.right) + ", My Crate " + r(crate.left) + "–" + r(crate.right) + ", gear " + r(gear.left) + "–" + r(gear.right));
    const dig = box(byId("shuffle"));
    if (dig.left < 0 || dig.right > W || dig.bottom > H) problems.push("Dig! at " + r(dig.left) + "–" + r(dig.right));
    for (const f of document.querySelectorAll(".filter-set:not(.hidden) .field")) {
      const input = box(f.querySelector("select, input"));
      if (input.width < 60 || input.right > dig.left) problems.push(f.querySelector(".field-label").textContent + " field " + r(input.width) + " wide, ends at " + r(input.right));
      const label = f.querySelector(".field-label");
      if (label.scrollWidth > label.clientWidth + 1) problems.push(label.textContent + " label cut off");
    }
    const hist = box(document.querySelector(".history")), panel = box(document.querySelector(".panel"));
    if (shown("record")) {
      const top = box(byId("record-top"));
      const bar = shown("player") ? box(byId("player")) : shown("yt-bar") ? box(byId("yt-bar")) : null;
      if (bar && top.bottom > bar.top + 0.5) problems.push("card bottom " + r(top.bottom) + " over the player bar at " + r(bar.top));
      if (bar && bar.bottom > hist.top + 0.5) problems.push("player bar bottom " + r(bar.bottom) + " over History at " + r(hist.top));
      const via = box(byId("via"));
      if (via.right > top.right + 0.5 || via.width === 0) problems.push("via badge " + r(via.left) + "–" + r(via.right));
      // The bookmark: in the card's top-right corner, inside the panel, over neither the cover nor the title.
      const save = box(byId("save")), rec = box(byId("record"));
      const meets = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
      if (save.width === 0 || save.right > rec.right + 0.5 || save.top < rec.top - 0.5 || save.right > panel.right) problems.push("bookmark at " + r(save.left) + "–" + r(save.right) + ", " + r(save.top));
      for (const id of ["disc", "yt-box", "tile", "title", "artist", "details", "url", "note"]) {
        if (shown(id) && meets(save, box(byId(id)))) problems.push("the bookmark covers #" + id);
      }
    }
    if (hist.bottom > panel.bottom + 0.5) problems.push("history " + r(hist.bottom) + " past the panel " + r(panel.bottom));
    // The strip's head row (History, Clear, Back): inside the panel, nothing overlapping.
    const inner = panel.right - 16;
    let left = panel.left;
    for (const el of document.querySelector(".history-head").children) {
      const b = box(el);
      if (b.width === 0) continue;
      if (b.left < left - 0.5) problems.push((el.id || el.className) + " overlaps the one before it in the strip's head");
      if (b.right > inner + 0.5) problems.push((el.id || el.className) + " ends at " + r(b.right) + ", past the panel at " + r(inner));
      left = b.right;
    }
    const headLabel = box(document.querySelector(".history-head > .field-label"));
    if (headLabel.height > 16) problems.push("the History label wraps (" + r(headLabel.height) + " px tall)");
    if (shown("record")) {
      // The record's link row (via, link, note) stays inside the card, and the note field is usable.
      const top = box(byId("record-top"));
      for (const el of document.querySelector(".link-row").children) {
        const b = box(el);
        if (b.width > 0 && b.right > top.right + 0.5) problems.push((el.id || el.className) + " ends at " + r(b.right) + ", past the card at " + r(top.right));
      }
      if (shown("note") && box(byId("note")).width < 80) problems.push("note field only " + r(box(byId("note")).width) + " wide");
    }
    const use = box(byId("use"));
    if (use.bottom > H || use.right > W) problems.push("Use This at " + r(use.right) + "," + r(use.bottom));
    return problems;
  })()`);
}

/**
 * What doesn't fit in the My Crate view: the view inside the window, its head (title, tabs,
 * Done) and tools (filter, Copy list, Clear) in one row each without overlap, each row 48–56 px
 * tall with its text clear of its buttons, and no button under the list's scroll bar (at
 * least 8 px between the buttons and the list's right edge, room for an overlay scroll bar).
 * [] when all fit.
 */
function crateProblems(cdp: Cdp): Promise<string[]> {
  return cdp.eval(`(() => {
    const W = innerWidth, H = innerHeight, problems = [];
    const box = (el) => el.getBoundingClientRect();
    const r = (n) => Math.round(n);
    const view = document.getElementById("mycrate");
    if (view.classList.contains("hidden")) return ["My Crate is hidden"];
    const v = box(view);
    if (v.left < 0 || v.right > W || v.bottom > H || v.top < box(document.querySelector(".header")).bottom - 0.5) problems.push("the view at " + r(v.left) + "," + r(v.top) + "–" + r(v.right) + "," + r(v.bottom));
    for (const sel of [".crate-head", ".crate-tools"]) {
      let left = v.left, top = null;
      for (const el of document.querySelector(sel).children) {
        const b = box(el);
        if (b.width === 0) continue;
        if (b.left < left - 0.5) problems.push((el.id || el.className || el.tagName) + " overlaps the one before it in " + sel);
        if (b.right > v.right - 8) problems.push((el.id || el.className || el.tagName) + " ends at " + r(b.right) + ", past the view at " + r(v.right));
        if (top !== null && Math.abs(b.top + b.height / 2 - top) > 2) problems.push((el.id || el.className || el.tagName) + " isn't on the row of " + sel);
        top = b.top + b.height / 2;
        left = b.right;
      }
    }
    const list = document.getElementById("crate-list"), lb = box(list);
    if (lb.bottom > v.bottom + 0.5 || lb.height < 150) problems.push("the list " + r(lb.top) + "–" + r(lb.bottom) + ", " + r(lb.height) + " px tall");
    const rightEdge = lb.left + list.clientLeft + list.clientWidth;
    for (const row of list.querySelectorAll(".row")) {
      const b = box(row);
      if (b.bottom < lb.top || b.top > lb.bottom) continue;
      const name = row.querySelector(".row-title").textContent;
      if (b.height < 48 || b.height > 56) problems.push(name + ": row " + r(b.height) + " px tall");
      const actions = box(row.querySelector(".row-actions")), text = box(row.querySelector(".row-text"));
      if (text.right > actions.left + 0.5) problems.push(name + ": text runs under the buttons");
      if (actions.right > rightEdge - 0.5) problems.push(name + ": buttons under the scroll bar (" + r(actions.right) + " > " + r(rightEdge) + ")");
      if (lb.right - actions.right < 8) problems.push(name + ": buttons only " + r(lb.right - actions.right) + " px from the list's edge");
      const title = row.querySelector(".row-title");
      if (title.scrollHeight > title.clientHeight + 1) problems.push(name + ": title wraps");
    }
    return problems;
  })()`);
}

async function click(cdp: Cdp, x: number, y: number): Promise<void> {
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
  await sleep(200);
}

async function screenshot(cdp: Cdp, file: string): Promise<void> {
  const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  console.log(`Screenshot: ${file}`);
}

/** Types `value` into a Settings key field, as the user would. */
async function setKey(cdp: Cdp, id: string, value: string): Promise<void> {
  await setText(cdp, id, value);
}

/** The setup panel's lead and text ("" if hidden) and whether Dig! and Use This are disabled. */
function setupState(cdp: Cdp): Promise<{ lead: string; text: string; shuffle: boolean; use: boolean }> {
  return cdp.eval(`({
    lead: document.getElementById("setup").classList.contains("hidden") ? "" : document.getElementById("setup-lead").textContent,
    text: document.getElementById("setup").classList.contains("hidden") ? "" : document.getElementById("setup-steps").textContent,
    shuffle: document.getElementById("shuffle").disabled,
    use: document.getElementById("use").disabled,
  })`);
}

interface CopyResult {
  /** The text written to the clipboard, or "" if none. */
  copied: string;
  toast: string;
  /** The toast is fully shown, inside the window, and stacked above the Settings panel. */
  toastShown: boolean;
  /** The selected text (when copying fails, the chip's address). */
  selected: string;
}

/** Clicks the copy chip `selector` finds (the first, or the one at `index`), and reports what it copied and the toast. */
function clickToCopy(cdp: Cdp, selector: string, index = 0): Promise<CopyResult> {
  return cdp.eval(`(async () => {
    const chip = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    const count = window.__copied.length;
    chip.click();
    await new Promise((r) => setTimeout(r, 300));
    const toast = document.getElementById("toast");
    const box = toast.getBoundingClientRect();
    const z = (el) => Number(getComputedStyle(el).zIndex) || 0;
    return {
      copied: window.__copied.length > count ? window.__copied.at(-1) : "",
      toast: document.getElementById("toast-text").textContent,
      toastShown:
        getComputedStyle(toast).opacity === "1" &&
        box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth &&
        z(toast) > z(document.getElementById("settings")),
      selected: String(window.getSelection()),
    };
  })()`);
}

const VIA = /^via (Archive 78s|Netlabels|Europeana sounds|Europeana|Discogs|Wikimedia Commons|Old-time radio|Freesound|Archive sound effects) · [\d,]+ match(es)?( · .+)?$/;

/** The source a status names: "via Discogs · 12 matches" -> "Discogs". */
function viaOf(status: string): string {
  return VIA.exec(status)?.[1] ?? "";
}

/** How a source's search URL should look for Decade 1950s and Genre Jazz; null for a URL of no source. */
function jazz1950sMapped(url: string): { source: string; ok: boolean } | null {
  const u = decodeURIComponent(url);
  if (u.includes("archive.org/advancedsearch")) {
    const crate = /collection:(\w+)/.exec(u)?.[1] ?? "";
    const year = u.includes("year:[1950 TO 1959]");
    if (crate === "georgeblood") return { source: "Archive 78s", ok: year && u.includes('subject:"jazz"') && u.includes('subject:"dixieland"') };
    return { source: crate, ok: year && u.includes('"jazz"') && crate === "netlabels" };
  }
  if (u.includes("api.europeana.eu")) return { source: "Europeana", ok: u.includes("YEAR:[1950 TO 1959]") && u.includes("theme=music") && u.includes('query="jazz"') };
  if (u.includes("api.discogs.com/database")) return { source: "Discogs", ok: u.includes("genre=Jazz") && u.includes("year=1950-1959") };
  if (u.includes("commons.wikimedia.org")) {
    return { source: "Wikimedia Commons", ok: u.includes('deepcategory:"Audio files of jazz music"') && u.includes('deepcategory:"Audio files of the 1950s"') };
  }
  return null;
}

type Check = (name: string, ok: boolean, detail?: string) => void;

/** A made-up archive.org record whose audio is a second of silence served here. */
function fakeRecord(i: number, over: Partial<DigRecord> = {}): DigRecord {
  return {
    source: "archive",
    id: `crate-dig-test-${i}`,
    artist: `Artist ${i}`,
    title: `Title ${i}`,
    year: "1931",
    label: "Victor",
    pageUrl: `https://archive.org/details/crate-dig-test-${i}`,
    audioUrl: `${url}__test.wav`,
    collection: "georgeblood",
    ...over,
  };
}

const FAKE_DISCOGS: DigRecord = {
  source: "discogs",
  id: "1",
  artist: "Test Artist",
  title: "A Test Record With a Long Enough Title to Wrap",
  year: "1977",
  label: "Test Label",
  country: "US",
  detail: "Electronic · Test",
  pageUrl: "https://www.discogs.com/master/1",
  youtubeId: "jNQXAC9IVRw",
};

function crateState(history: DigRecord[], saved: SavedRecord[], used: UsedRecord[] = [], currentProjectPath = "", thisProject = false): DialogState {
  return { settings: { ...defaultSettings(), autoplay: false, usedThisProject: thisProject }, history, saved, used, ytDlpFound: true, platform: "mac", currentProjectPath };
}

/** This project's chip in Used. */
function chipState(cdp: Cdp): Promise<{ shown: boolean; disabled: boolean; pressed: string | null; title: string; rows: number }> {
  return cdp.eval(`(() => {
    const c = document.getElementById("this-project");
    return { shown: !c.classList.contains("hidden"), disabled: c.disabled, pressed: c.getAttribute("aria-pressed"), title: c.title, rows: document.querySelectorAll("#crate-rows .row").length };
  })()`);
}

/** Loads the page again with `s` as its /state, and waits for its record. */
async function reloadWith(cdp: Cdp, s: DialogState, what: string): Promise<void> {
  stateOverride = s;
  // Marks the old page, so the wait below can't see it.
  await cdp.eval(`window.__old = true`);
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor(
    `!window.__old && document.readyState === "complete" && document.getElementById("status").textContent !== "Loading…" && !document.getElementById("record").classList.contains("hidden")`,
    10000,
    what,
  );
}

/** The center of the element `selector` finds (the one at `index`), in page pixels. */
function centerOf(cdp: Cdp, selector: string, index = 0): Promise<{ x: number; y: number }> {
  return cdp.eval(`(() => {
    const b = document.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
}

/**
 * Keys and focus with the mouse, as a user would: ▶ on a My Crate row previews even when
 * the click lands on its icon; after M and Escape, or a click on Back, Space digs instead
 * of pressing the button again; Tab still shows a focus ring.
 */
async function checkFocusKeys(cdp: Cdp, record: Check): Promise<void> {
  const history = [fakeRecord(901), fakeRecord(902), fakeRecord(903)];
  const savedRows = Array.from({ length: 12 }, (_, i) => ({ record: fakeRecord(910 + i), savedAt: 1 }));
  await reloadWith(cdp, crateState(history, savedRows), "the focus and keys check");
  const view = () =>
    cdp.eval<{ crate: boolean; title: string; firstChip: string; busy: boolean; rowAudio: boolean; focus: string }>(`({
      crate: !document.getElementById("mycrate").classList.contains("hidden"),
      title: document.getElementById("title").textContent,
      firstChip: document.querySelector("#history .chip")?.textContent ?? "",
      busy: document.getElementById("shuffle").getAttribute("aria-busy") === "true",
      rowAudio: !document.getElementById("row-audio").paused,
      focus: document.activeElement === document.body ? "body" : document.activeElement.id || document.activeElement.className,
    })`);

  // ▶ on a row, clicked in the middle of its icon (the SVG), previews and keeps My Crate open.
  const crateButton = await centerOf(cdp, "#crate-button");
  await click(cdp, crateButton.x, crateButton.y);
  const icon = await centerOf(cdp, "#crate-rows .row-play .icon-play", 2);
  const titleBefore = (await view()).title;
  await click(cdp, icon.x, icon.y);
  await cdp.waitFor(`!document.getElementById("row-audio").paused`, 3000, "the row preview").catch(() => null);
  const afterIcon = await view();
  const pressed = await cdp.eval<string | null>(`document.querySelectorAll("#crate-rows .row-play")[2].getAttribute("aria-pressed")`);
  record(
    "▶ on a My Crate row previews it when the click lands on the icon, and doesn't open the record",
    afterIcon.crate && afterIcon.rowAudio && pressed === "true" && afterIcon.title === titleBefore,
    `My Crate open ${afterIcon.crate}; preview playing ${afterIcon.rowAudio}; pressed ${pressed}; card "${afterIcon.title}"`,
  );
  // A second click on the icon (now the pause icon) pauses it.
  await click(cdp, icon.x, icon.y);
  const paused = await view();
  record("a second click on the row's icon pauses the preview, and My Crate stays open", paused.crate && !paused.rowAudio, `open ${paused.crate}; playing ${paused.rowAudio}`);
  await key(cdp, "Escape", "Escape", 27);

  // M, then Escape, then Space: Space digs (it used to press the focused My Crate button and open My Crate again).
  await key(cdp, "m", "KeyM", 77);
  const opened = await view();
  await key(cdp, "Escape", "Escape", 27);
  const closed = await view();
  await key(cdp, " ", "Space", 32);
  await sleep(300);
  const spaced = await view();
  record(
    "after M and Escape, focus is back on the page, and Space digs instead of opening My Crate again",
    opened.crate && !closed.crate && closed.focus === "body" && !spaced.crate && (spaced.busy || spaced.firstChip !== closed.firstChip),
    `M opened ${opened.crate}; after Escape focus ${closed.focus}; after Space My Crate open ${spaced.crate}, digging ${spaced.busy}, first chip "${closed.firstChip}" → "${spaced.firstChip}"`,
  );
  await cdp.waitFor(DIG_DONE, 60000, "the dig after M, Escape, Space");
  await settle(cdp);

  // A mouse click on Back, then Space: Space digs; it doesn't press Back again.
  // No dig runs by now (Space during one would stop it), so Space starts a new dig.
  await cdp.waitFor(DIG_DONE, 60000, "no dig before Back");
  const back = await centerOf(cdp, "#back");
  const beforeBack = await view();
  await click(cdp, back.x, back.y);
  const afterBack = await view();
  await key(cdp, " ", "Space", 32);
  await sleep(300);
  await cdp.waitFor(DIG_DONE, 60000, "the dig after Back, Space");
  const spacedAfterBack = await view();
  const statusAfterBack = await cdp.eval<string>(`document.getElementById("status").textContent`);
  record(
    "after a click on Back, focus leaves the button, and Space digs instead of going back again",
    afterBack.focus === "body" && afterBack.title !== beforeBack.title && spacedAfterBack.firstChip !== afterBack.firstChip &&
      spacedAfterBack.title !== afterBack.title && statusAfterBack !== "Stopped.",
    `card "${beforeBack.title}" → Back "${afterBack.title}" (focus ${afterBack.focus}) → Space "${spacedAfterBack.title}"; first chip "${afterBack.firstChip}" → "${spacedAfterBack.firstChip}"; status "${statusAfterBack}"`,
  );
  await settle(cdp);

  // Keyboard users still see where focus is: Tab gives the focused element a focus ring.
  await key(cdp, "Tab", "Tab", 9);
  const ring = await cdp.eval<{ focus: string; visible: boolean; outline: string }>(`({
    focus: document.activeElement.id || document.activeElement.tagName,
    visible: document.activeElement.matches(":focus-visible"),
    outline: getComputedStyle(document.activeElement).outlineStyle,
  })`);
  record("Tab still shows a focus ring", ring.visible && ring.outline !== "none", `#${ring.focus}: focus-visible ${ring.visible}, outline ${ring.outline}`);
}

/** Clicks Cancel and returns the DialogResult the page sends, or null. */
async function cancelResult(cdp: Cdp): Promise<DialogResult | null> {
  return closeResult(cdp, () => cdp.eval(`document.getElementById("cancel").click()`));
}

/** Runs `trigger` (which should close the dialog) and returns the DialogResult the page sends, or null. */
async function closeResult(cdp: Cdp, trigger: () => Promise<unknown>): Promise<DialogResult | null> {
  const before = results.length;
  const arrived = new Promise<void>((resolve) => waiters.push(resolve));
  await trigger();
  await Promise.race([arrived, sleep(5000)]);
  const message = results[before] as { params?: unknown[] } | undefined;
  if (!message) return null;
  return parseDialogResult(typeof message.params?.[0] === "string" ? (message.params[0] as string) : "", defaultSettings());
}

interface RowInfo {
  title: string;
  meta: string;
  note: string;
  gone: boolean;
  saved: boolean;
  play: string;
}

/** The rows My Crate shows. */
function crateRowsNow(cdp: Cdp): Promise<RowInfo[]> {
  return cdp.eval(`[...document.querySelectorAll("#crate-rows .row")].map((row) => ({
    title: row.querySelector(".row-title").textContent,
    meta: row.querySelector(".meta").textContent,
    note: row.querySelector(".row-note")?.textContent ?? "",
    gone: row.classList.contains("gone"),
    saved: row.querySelector(".row-save").getAttribute("aria-pressed") === "true",
    play: row.querySelector(".row-play").getAttribute("aria-label"),
  }))`);
}

interface CrateView {
  open: boolean;
  tab: string;
  tabs: string[];
  expanded: string | null;
  inert: boolean;
  empty: string;
  scrollTop: number;
  settings: boolean;
}

function crateView(cdp: Cdp): Promise<CrateView> {
  return cdp.eval(`(() => {
    const empty = document.getElementById("crate-empty");
    return {
      open: !document.getElementById("mycrate").classList.contains("hidden"),
      tab: document.querySelector("#mycrate [role=tab][aria-selected=true]")?.dataset.tab ?? "",
      tabs: [...document.querySelectorAll("#mycrate [role=tab]")].map((t) => t.textContent.replace(/\\s+/g, " ").trim()),
      expanded: document.getElementById("crate-button").getAttribute("aria-expanded"),
      inert: document.getElementById("mode-switch").inert,
      empty: empty.classList.contains("hidden") ? "" : empty.textContent,
      scrollTop: Math.round(document.getElementById("crate-list").scrollTop),
      settings: !document.getElementById("settings").classList.contains("hidden"),
    };
  })()`);
}

/** Saved and Used in My Crate, the bookmark, and the History strip. */
async function checkCrate(cdp: Cdp, record: Check): Promise<void> {
  const ACCENT = "rgb(232, 162, 58)";
  type SaveState = { pressed: string | null; label: string | null; fill: string; note: boolean; marks: number; badge: string };
  const saveState = () =>
    cdp.eval<SaveState>(`({
      pressed: document.getElementById("save").getAttribute("aria-pressed"),
      label: document.getElementById("save").getAttribute("aria-label"),
      fill: getComputedStyle(document.querySelector("#save .bm")).fill,
      note: !document.getElementById("note").classList.contains("hidden"),
      marks: document.querySelectorAll("#history .saved-mark").length,
      badge: document.getElementById("crate-badge").classList.contains("hidden") ? "" : document.getElementById("crate-badge").textContent,
    })`);
  const openCrate = async () => {
    await cdp.eval(`document.getElementById("crate-button").click()`);
    await sleep(150);
  };

  // The bookmark in the card's corner saves the record.
  await reloadWith(cdp, crateState([fakeRecord(1, { label: "Columbia" }), fakeRecord(2), fakeRecord(3)], []), "the Saved records");
  const unsaved = await saveState();
  await cdp.eval(`document.getElementById("save").click()`);
  const byButton = await saveState();
  const fit = await layoutProblems(cdp);
  record(
    "the bookmark in the card's top-right corner saves the record: it fills in the accent colour, its label turns to Remove from Saved, the note field shows, the History item gets a bookmark and My Crate a count",
    unsaved.pressed === "false" && unsaved.label === "Save" && unsaved.fill === "none" && !unsaved.note && unsaved.badge === "" &&
      byButton.pressed === "true" && byButton.label === "Remove from Saved" && byButton.fill === ACCENT && byButton.note && byButton.marks === 1 && byButton.badge === "1" &&
      fit.length === 0,
    `before: "${unsaved.label}", fill ${unsaved.fill}; after: "${byButton.label}", fill ${byButton.fill}, ${byButton.marks} mark(s) in History, badge "${byButton.badge}"${fit.length ? `; ${fit.join("; ")}` : ""}`,
  );
  await cdp.eval(`document.querySelectorAll("#history .chip")[1].click(); document.activeElement.blur()`);
  await sleep(200);
  await key(cdp, "s", "KeyS", 83);
  const byKey = await saveState();
  await cdp.eval(`document.getElementById("note").focus()`);
  await key(cdp, "s", "KeyS", 83);
  const typedS = await saveState();
  await cdp.eval(`document.getElementById("note").value = ""`);
  record(
    "S saves the record on show, but not while typing in a field",
    byKey.pressed === "true" && byKey.marks === 2 && byKey.badge === "2" && typedS.pressed === "true" && typedS.badge === "2",
    `after S: ${byKey.marks} marks in History, badge "${byKey.badge}"; after S in the note field: badge "${typedS.badge}"`,
  );

  // A note typed on the card shows in My Crate's Saved list, newest first.
  const sentBeforeNote = results.length;
  await cdp.eval(`document.getElementById("note").focus()`);
  await cdp.send("Input.insertText", { text: "snare at 1:15" });
  await key(cdp, "Enter", "Enter", 13);
  await openCrate();
  const afterNote = await crateRowsNow(cdp);
  const view = await crateView(cdp);
  record(
    "a note saves on Enter (which neither digs nor uses the record) and shows in My Crate's Saved list, newest first",
    view.open && view.tab === "saved" && afterNote.length === 2 && afterNote[0].title === "Artist 2 – Title 2" && afterNote[0].note === "snare at 1:15" &&
      afterNote[1].title === "Artist 1 – Title 1" && afterNote[1].note === "Add note" && afterNote[0].meta === "1931 · via Archive 78s" && results.length === sentBeforeNote,
    afterNote.map((r) => `${r.title} / ${r.meta} / ${r.note}`).join("; "),
  );

  // A note edited in the list: click "Add note", type, Enter. Escape puts it back without closing My Crate.
  await cdp.eval(`document.querySelectorAll("#crate-rows .row-note")[1].click()`);
  await sleep(100);
  await cdp.send("Input.insertText", { text: "breaks" });
  await key(cdp, "Enter", "Enter", 13);
  const edited = await crateRowsNow(cdp);
  await cdp.eval(`document.querySelectorAll("#crate-rows .row-note")[1].click()`);
  await sleep(100);
  await cdp.send("Input.insertText", { text: " and more" });
  await key(cdp, "Escape", "Escape", 27);
  const reverted = await crateRowsNow(cdp);
  const stillOpen = (await crateView(cdp)).open;
  record(
    "a Saved row's note is edited in the list: Enter saves it, Escape puts it back and leaves My Crate open",
    edited[1]?.note === "breaks" && reverted[1]?.note === "breaks" && stillOpen && results.length === sentBeforeNote,
    `after Enter "${edited[1]?.note}"; after Escape "${reverted[1]?.note}", My Crate open ${stillOpen}`,
  );

  // The filter matches artist, title, label and note.
  const filtered: Record<string, number> = {};
  for (const text of ["snare", "title", "columbia", "victor", "breaks", "nothing like this"]) {
    await setText(cdp, "crate-filter", text);
    filtered[text] = (await crateRowsNow(cdp)).length;
  }
  const noMatch = (await crateView(cdp)).empty;
  await setText(cdp, "crate-filter", "");
  record(
    "the Saved filter matches artist, title, label and note, and says when nothing matches",
    filtered.snare === 1 && filtered.title === 2 && filtered.columbia === 1 && filtered.victor === 1 && filtered.breaks === 1 && filtered["nothing like this"] === 0 &&
      noMatch === "No saved records match the filter.",
    `${Object.entries(filtered).map(([k, n]) => `"${k}" ${n}`).join(", ")}; "${noMatch}"`,
  );

  // Copy list: every saved record as a line, and a toast.
  const copied = await clickToCopy(cdp, "#copy-list");
  const expectedList = [
    `Artist 2 – Title 2 (1931) · via Archive 78s · snare at 1:15 · https://archive.org/details/crate-dig-test-2`,
    `Artist 1 – Title 1 (1931) · via Archive 78s · breaks · https://archive.org/details/crate-dig-test-1`,
  ].join("\n");
  record("Copy list copies one line per saved record and says so", copied.copied === expectedList && copied.toast === "Copied 2 records" && copied.toastShown, JSON.stringify(copied.copied));
  await sleep(2000);

  // A row's copy button copies its link.
  const rowLink = await clickToCopy(cdp, "#crate-rows .row .copy-chip", 1);
  record("a row's copy button copies the record's link", rowLink.copied === "https://archive.org/details/crate-dig-test-1" && rowLink.toast === "Link copied", `copied "${rowLink.copied}"`);
  await sleep(2000);

  // The bookmark removes a record from Saved; Undo puts it back with its note.
  const removeLabel = await cdp.eval<string>(`document.querySelectorAll("#crate-rows .row-save")[1].getAttribute("aria-label")`);
  const remove = () => cdp.eval(`document.querySelectorAll("#crate-rows .row-save")[1].click()`);
  await remove();
  const gone1 = await crateRowsNow(cdp);
  await cdp.eval(`document.getElementById("toast-undo").click()`);
  const undone = await crateRowsNow(cdp);
  record(
    "the bookmark removes a record from Saved, and Undo puts it back in place with its note",
    gone1.length === 1 && undone.length === 2 && undone[1].title === "Artist 1 – Title 1" && undone[1].note === "breaks",
    `${gone1.length} left; after Undo ${undone.map((r) => `${r.title} (${r.note})`).join(", ")}`,
  );
  await remove();
  const afterRemove = await crateRowsNow(cdp);
  const tabsAfterRemove = (await crateView(cdp)).tabs;
  record(
    "the tab's count follows a removal, and Saved rows have one remove button, not two",
    afterRemove.length === 1 && afterRemove[0].title === "Artist 2 – Title 2" && tabsAfterRemove[0] === "Saved 1" && removeLabel === "Remove Artist 1 – Title 1 from Saved" &&
      (await cdp.eval<number>(`document.querySelectorAll("#crate-rows .row-remove").length`)) === 0,
    `${afterRemove.length} left; labelled "${removeLabel}"; tabs ${tabsAfterRemove.join(" · ")}`,
  );

  // The History strip's Clear asks first, empties History and keeps Saved; the dialog sends Saved with its note.
  await cdp.eval(`document.getElementById("crate-done").click()`);
  await sleep(100);
  await cdp.eval(`document.getElementById("clear-history").click()`);
  const asked = await cdp.eval<{ text: string; chips: number }>(`({ text: document.getElementById("clear-history").textContent, chips: document.querySelectorAll("#history .chip").length })`);
  await cdp.eval(`document.getElementById("clear-history").click()`);
  const afterClear = await cdp.eval<{ history: number; badge: string; empty: string }>(`({
    history: document.querySelectorAll("#history .chip").length,
    badge: document.getElementById("crate-badge").textContent,
    empty: document.getElementById("history").textContent,
  })`);
  const cancelled = await cancelResult(cdp);
  record(
    "History's Clear asks (Clear?), then empties History and keeps Saved; the dialog sends Saved with the note when it closes",
    asked.text === "Clear?" && asked.chips === 3 && afterClear.history === 0 && afterClear.badge === "1" && afterClear.empty === "Records you dig up show here." &&
      cancelled?.history.length === 0 && cancelled.saved?.length === 1 && cancelled.saved[0].note === "snare at 1:15" && cancelled.saved[0].record.id === "crate-dig-test-2",
    `first click "${asked.text}" (${asked.chips} left); then History ${afterClear.history}, badge ${afterClear.badge}; sent ${cancelled?.saved?.length ?? "no"} saved record(s)`,
  );

  // Fit: a long note on the card, 30 saved records in the list (it scrolls), and a saved Discogs record's video card.
  const longNote = "Breaks at 0:12 and 1:40, snare at 1:15, a clean bar of the horn line at 2:05; the bass drops out at the very end of the side.".padEnd(140, ".");
  const thirty: SavedRecord[] = Array.from({ length: 30 }, (_, i) => ({
    record: fakeRecord(100 + i, { title: `A Fairly Long Saved Title Number ${i}`, ...(i % 4 === 1 ? { collection: "netlabels", license: "http://creativecommons.org/licenses/by-nc/3.0/", year: "2012" } : {}) }),
    savedAt: 1000 - i,
    ...(i % 3 === 0 ? { note: "breaks" } : {}),
  }));
  thirty[0] = { ...thirty[0], note: longNote };
  thirty[2] = { ...thirty[2], record: { ...thirty[2].record, source: "freesound", id: "999", collection: undefined, cover: `${url}__missing-wave.png` } };
  thirty[29] = { record: FAKE_DISCOGS, savedAt: 1, note: longNote };
  await reloadWith(cdp, crateState([thirty[0].record, fakeRecord(4), fakeRecord(5)], thirty), "30 saved records");
  const cardFit = await layoutProblems(cdp);
  const noteShown = await cdp.eval<{ value: string; width: number }>(`({ value: document.getElementById("note").value, width: document.getElementById("note").getBoundingClientRect().width })`);
  await openCrate();
  await sleep(300);
  const savedTop = await crateProblems(cdp);
  const list = await cdp.eval<{ rows: number; scrolls: boolean; thumbs: string[] }>(`(() => {
    const l = document.getElementById("crate-list");
    return {
      rows: l.querySelectorAll(".row").length,
      scrolls: l.scrollHeight > l.clientHeight,
      thumbs: [...l.querySelectorAll(".row .thumb")].map((t) => t.className.replace("thumb ", "")),
    };
  })()`);
  await sleep(800);
  await screenshot(cdp, `${screenshotPrefix}mycrate-saved.png`);
  await cdp.eval(`document.getElementById("crate-list").scrollTop = 1e6`);
  await sleep(200);
  const savedEnd = await crateProblems(cdp);
  record(
    `My Crate fits at ${WIDTH}×${HEIGHT} with 30 saved records and long notes: one-row compact cards, a list that scrolls up and down, and no button under the scroll bar at either end`,
    cardFit.length === 0 && noteShown.value === longNote && noteShown.width >= 80 && savedTop.length === 0 && savedEnd.length === 0 && list.rows === 30 && list.scrolls,
    [`card ${cardFit.join("; ") || "fits"}`, `list top ${savedTop.join("; ") || "fits"}`, `list end ${savedEnd.join("; ") || "fits"}`, `${list.rows} rows, scrolls ${list.scrolls}`].join("; "),
  );
  record(
    "each row's thumbnail keeps its source's look: the drawn record, the waveform tile, the YouTube video",
    list.thumbs[0] === "disc" && list.thumbs[2] === "tile" && list.thumbs[29] === "video",
    `${list.thumbs[0]}, ${list.thumbs[2]}, ${list.thumbs[29]}`,
  );

  // ▶ on a Discogs row (a YouTube video) opens the record; the card fits, and Back returns to My Crate.
  await cdp.eval(`[...document.querySelectorAll("#crate-rows .row-play")].at(-1).click()`);
  await cdp.waitFor(`!document.getElementById("yt-box").classList.contains("hidden")`, 10000, "the saved Discogs record");
  await sleep(500);
  const videoFit = await layoutProblems(cdp);
  const opened = await crateView(cdp);
  const backText = await cdp.eval<string>(`document.getElementById("back").textContent.trim()`);
  record(
    "▶ on a Discogs row opens its record in the card (YouTube plays there); the video card fits with the bookmark, and Back says My Crate",
    !opened.open && videoFit.length === 0 && backText === "My Crate",
    `My Crate open ${opened.open}; Back "${backText}"; ${videoFit.join("; ") || "fits"}`,
  );
  await cdp.eval(`document.getElementById("back").click()`);
  await sleep(200);
  // Its bookmark in the list removes a record from Saved.
  await cdp.eval(`document.getElementById("crate-list").scrollTop = 0`);
  await cdp.eval(`document.querySelector("#crate-rows .row-save").click()`);
  const afterUnsave = await cdp.eval<{ rows: number; badge: string; first: string }>(`({
    rows: document.querySelectorAll("#crate-rows .row").length,
    badge: document.getElementById("crate-badge").textContent,
    first: document.querySelector("#crate-rows .row-title").textContent,
  })`);
  record(
    "a Saved row's bookmark removes it from Saved",
    afterUnsave.rows === 29 && afterUnsave.badge === "29" && afterUnsave.first === "Artist 101 – A Fairly Long Saved Title Number 1",
    `${afterUnsave.rows} rows; badge ${afterUnsave.badge}; first "${afterUnsave.first}"`,
  );

  // A saved record whose audio is gone: "Not available any more", Use This off, muted in the list.
  const gone = fakeRecord(9, { title: "Gone Record", audioUrl: `${url}__missing.mp3` });
  await reloadWith(cdp, crateState([fakeRecord(1)], [{ record: gone, savedAt: 5 }]), "the gone record");
  await openCrate();
  await cdp.eval(`document.querySelector("#crate-rows .row-title").click()`);
  const goneState = await cdp
    .waitFor<{ detail: string; use: boolean }>(
      `document.getElementById("detail-line").textContent === "Not available any more" && ({ detail: document.getElementById("detail-line").textContent, use: document.getElementById("use").disabled })`,
      10000,
      "the gone record's error",
    )
    .catch(() => null);
  await cdp.eval(`document.getElementById("back").click()`);
  await sleep(200);
  const goneRow = (await crateRowsNow(cdp))[0];
  record(
    "a saved record whose audio fails says Not available any more, turns Use This off, and shows muted in the list with that label",
    goneState !== null && goneState.use && goneRow?.gone === true && goneRow.meta === "Not available any more",
    goneState ? `"${goneState.detail}"; Use This disabled ${goneState.use}; row gone ${goneRow?.gone}, "${goneRow?.meta}"` : "no error shown",
  );

  // Empty states.
  await reloadWith(cdp, crateState([fakeRecord(1)], []), "an empty My Crate");
  await cdp.eval(`document.activeElement && document.activeElement.blur()`);
  await key(cdp, "m", "KeyM", 77);
  const emptySaved = await crateView(cdp);
  const emptyTools = await cdp.eval<{ copy: boolean; clearShown: boolean }>(`({ copy: document.getElementById("copy-list").disabled, clearShown: !document.getElementById("clear-used").classList.contains("hidden") })`);
  await key(cdp, "2", "Digit2", 50);
  const emptyUsed = await crateView(cdp);
  const emptyClear = await cdp.eval<boolean>(`document.getElementById("clear-used").disabled`);
  const emptyFit = await crateProblems(cdp);
  record(
    "each tab says what goes in it when it is empty, and its Copy list and Clear are off",
    emptySaved.open && emptySaved.empty === "Nothing saved yet. Press the bookmark or S on a record to save it." && emptyTools.copy && !emptyTools.clearShown &&
      emptyUsed.tab === "used" && emptyUsed.empty === "Nothing used yet. Records you bring into the Set with “Use This” show here." && emptyClear &&
      isDeepStrictEqual(emptySaved.tabs, ["Saved", "Used"]) && emptyFit.length === 0,
    `Saved "${emptySaved.empty}"; Used "${emptyUsed.empty}"; tabs ${emptySaved.tabs.join(" · ")}${emptyFit.length ? `; ${emptyFit.join("; ")}` : ""}`,
  );

  // --- Used ---
  const PROJECTS = ["My Song Project", "Unsaved Set", "Beat Sketches Project"];
  const TARGETS = ["Clip in 1-Audio, scene 3", "New track 4, scene 3", "Simpler on 2-Drums", "Pad D1 in Drum Rack on 3-Kit", "Arrangement 2-Audio at bar 5"];
  const now = Date.now();
  const PROJECT_PATHS: Record<string, string> = {
    "My Song Project": "/Users/me/Music/My Song Project",
    "Unsaved Set": "/Users/me/Music/Ableton/Live Recordings/2026-12-21 115800 Temp Project",
    "Beat Sketches Project": "/Users/me/Music/Beat Sketches Project",
  };
  const HERE = PROJECT_PATHS["My Song Project"];
  const usedList: UsedRecord[] = Array.from({ length: 30 }, (_, i) => ({
    record: fakeRecord(200 + (i % 25), { title: `A Fairly Long Used Title ${i % 25}`, ...(i % 4 === 1 ? { collection: "netlabels", license: "http://creativecommons.org/licenses/by/3.0/" } : {}) }),
    usedAt: now - i * 3_600_000,
    target: TARGETS[i % TARGETS.length],
    project: PROJECTS[i % PROJECTS.length],
    // One entry saved before project paths were kept.
    projectPath: i === 29 ? "" : PROJECT_PATHS[PROJECTS[i % PROJECTS.length]],
  }));
  // The same record used twice shows twice.
  usedList[1] = { ...usedList[1], record: usedList[0].record };
  await reloadWith(cdp, crateState([fakeRecord(1), fakeRecord(2)], thirty, usedList, HERE), "the Used records");

  // M opens My Crate; 1 and 2 pick the tabs; Escape closes it without closing the dialog.
  const sentBeforeKeys = results.length;
  await cdp.eval(`document.activeElement && document.activeElement.blur()`);
  await key(cdp, "m", "KeyM", 77);
  const byM = await crateView(cdp);
  await key(cdp, "2", "Digit2", 50);
  const by2 = await crateView(cdp);
  await key(cdp, "1", "Digit1", 49);
  const by1 = await crateView(cdp);
  await key(cdp, "Escape", "Escape", 27);
  const byEscape = await crateView(cdp);
  const roles = await cdp.eval<{ tablist: number; tabs: number; panel: string | null; list: string | null; item: string | null; labelled: boolean }>(`({
    tablist: document.querySelectorAll("#mycrate [role=tablist]").length,
    tabs: document.querySelectorAll("#mycrate [role=tab]").length,
    panel: document.getElementById("crate-list").getAttribute("role"),
    list: document.getElementById("crate-rows").getAttribute("role"),
    item: document.querySelector("#crate-rows .row").getAttribute("role"),
    labelled: [...document.querySelectorAll("#crate-rows button")].every((b) => (b.getAttribute("aria-label") || b.textContent).trim().length > 0),
  })`);
  record(
    "M opens My Crate (the button says so, the mode switch is off), 1 and 2 switch tabs, Escape closes it and keeps the dialog open",
    byM.open && byM.expanded === "true" && byM.inert && byM.tab === "saved" && by2.tab === "used" && by1.tab === "saved" && !byEscape.open && byEscape.expanded === "false" && !byEscape.inert &&
      results.length === sentBeforeKeys,
    `M: open ${byM.open}, inert ${byM.inert}; 2: ${by2.tab}; 1: ${by1.tab}; Escape: open ${byEscape.open}; ${results.length - sentBeforeKeys} result(s)`,
  );
  record(
    "My Crate's tabs are a tablist with tabs and a tabpanel; the rows a list of listitems; every button has a label; the tabs show counts",
    roles.tablist === 1 && roles.tabs === 2 && roles.panel === "tabpanel" && roles.list === "list" && roles.item === "listitem" && roles.labelled && isDeepStrictEqual(byM.tabs, ["Saved 30", "Used 30"]),
    `${JSON.stringify(roles)}; tabs ${byM.tabs.join(" · ")}`,
  );

  // Settings and My Crate never show together.
  await openCrate();
  await cdp.eval(`document.getElementById("settings-button").click()`);
  const toSettings = await crateView(cdp);
  await cdp.eval(`document.getElementById("crate-button").click()`);
  await sleep(150);
  const toCrate = await crateView(cdp);
  record(
    "Settings and My Crate never show together",
    !toSettings.open && toSettings.settings && toCrate.open && !toCrate.settings && toCrate.inert,
    `gear: My Crate ${toSettings.open}, Settings ${toSettings.settings}; My Crate: My Crate ${toCrate.open}, Settings ${toCrate.settings}`,
  );

  // Used: the list, newest first, with year, provider, licence, project, target and time.
  await cdp.eval(`document.getElementById("tab-used").click()`);
  await sleep(200);
  const items = await crateRowsNow(cdp);
  const usedFit = await crateProblems(cdp);
  record(
    "Used lists every used record newest first, duplicates included, with where it went, when and the project",
    items.length === 30 && items[0].title === "Artist 200 – A Fairly Long Used Title 0" && items[1].title === items[0].title && items[0].meta === usedRowMeta(usedList[0], now) &&
      items[1].meta.startsWith("New track 4, scene 3 · ") && items[1].meta.endsWith(" · Unsaved Set"),
    `${items.length} rows; first "${items[0]?.title}" / "${items[0]?.meta}"; second "${items[1]?.meta}"`,
  );
  await sleep(800);
  await screenshot(cdp, `${screenshotPrefix}mycrate-used.png`);

  // Row preview: ▶ plays in the list, one at a time; ▶ again pauses.
  const previewState = () =>
    cdp.eval<{ src: string; paused: boolean; pressed: (string | null)[]; open: boolean }>(`({
      src: document.getElementById("row-audio").getAttribute("src") || "",
      paused: document.getElementById("row-audio").paused,
      pressed: [...document.querySelectorAll("#crate-rows .row-play")].slice(0, 3).map((b) => b.getAttribute("aria-pressed")),
      open: !document.getElementById("mycrate").classList.contains("hidden"),
    })`);
  await cdp.eval(`document.querySelectorAll("#crate-rows .row-play")[0].click()`);
  await cdp.waitFor(`!document.getElementById("row-audio").paused`, 5000, "the row preview").catch(() => null);
  const playing0 = await previewState();
  const label0 = (await crateRowsNow(cdp))[0].play;
  await cdp.eval(`document.querySelectorAll("#crate-rows .row-play")[2].click()`);
  await cdp.waitFor(`!document.getElementById("row-audio").paused`, 5000, "the second row preview").catch(() => null);
  const playing2 = await previewState();
  await cdp.eval(`document.querySelectorAll("#crate-rows .row-play")[2].click()`);
  await sleep(150);
  const pausedState = await previewState();
  record(
    "▶ on a row previews it in the list, one at a time (its button turns to Pause), and ▶ again pauses; the list stays open",
    playing0.src.endsWith("__test.wav") && !playing0.paused && playing0.pressed[0] === "true" && label0.startsWith("Pause ") &&
      !playing2.paused && isDeepStrictEqual(playing2.pressed, ["false", "false", "true"]) && pausedState.paused && pausedState.pressed[2] === "false" && pausedState.open,
    `first: ${playing0.paused ? "paused" : "playing"}, "${label0}"; then ${JSON.stringify(playing2.pressed)}; after ▶ again paused ${pausedState.paused}`,
  );

  // Opening a row: the card shows it; Back returns to My Crate on the same tab and scroll position.
  await cdp.eval(`document.getElementById("crate-list").scrollTop = 400`);
  await sleep(100);
  const scrolledTo = (await crateView(cdp)).scrollTop;
  await cdp.eval(`document.querySelectorAll("#crate-rows .row-title")[10].click()`);
  await sleep(300);
  const openedRow = await shownRecord(cdp);
  const openedView = await crateView(cdp);
  const useOn = await cdp.eval<boolean>(`!document.getElementById("use").disabled`);
  await cdp.eval(`document.getElementById("back").click()`);
  await sleep(300);
  const backView = await crateView(cdp);
  record(
    "clicking a row opens its record in the card with Use This on, and Back returns to My Crate on the same tab and scroll position",
    openedRow.title === usedList[10].record.title && !openedView.open && useOn && backView.open && backView.tab === "used" && Math.abs(backView.scrollTop - scrolledTo) <= 2 && scrolledTo > 0,
    `card "${openedRow.title}"; Use This on ${useOn}; back on ${backView.tab} at ${backView.scrollTop} px (was ${scrolledTo})`,
  );

  // Keys in the list: Up and Down move, Enter opens, Space previews.
  await key(cdp, "1", "Digit1", 49);
  await key(cdp, "ArrowDown", "ArrowDown", 40);
  await key(cdp, "ArrowDown", "ArrowDown", 40);
  await key(cdp, "ArrowDown", "ArrowDown", 40);
  await key(cdp, "ArrowUp", "ArrowUp", 38);
  const active = await cdp.eval<{ index: string | undefined; focused: boolean }>(`({
    index: document.querySelector("#crate-rows .row.active")?.dataset.index,
    focused: document.activeElement === document.querySelector("#crate-rows .row.active"),
  })`);
  await key(cdp, " ", "Space", 32);
  await cdp.waitFor(`!document.getElementById("row-audio").paused`, 5000, "Space's preview").catch(() => null);
  const spaced = await previewState();
  await key(cdp, "Enter", "Enter", 13);
  await sleep(300);
  const entered = await shownRecord(cdp);
  const enteredView = await crateView(cdp);
  record(
    "in My Crate, Down and Up move through the rows, Space previews the active row, and Enter opens it",
    active.index === "1" && active.focused && spaced.src.endsWith("__test.wav") && !spaced.paused && entered.title === thirty[1].record.title && !enteredView.open,
    `active row ${active.index}, focused ${active.focused}; Space ${spaced.paused ? "paused" : "playing"}; Enter opened "${entered.title}"`,
  );
  await cdp.eval(`document.getElementById("back").click()`);
  await sleep(200);
  await cdp.eval(`document.getElementById("tab-used").click()`);
  await sleep(100);

  // A Used row's bookmark saves its record.
  await cdp.eval(`document.querySelectorAll("#crate-rows .row-save")[0].click()`);
  const savedFromUsed = await cdp.eval<{ pressed: string | null; badge: string; tabs: string[] }>(`({
    pressed: document.querySelectorAll("#crate-rows .row-save")[0].getAttribute("aria-pressed"),
    badge: document.getElementById("crate-badge").textContent,
    tabs: [...document.querySelectorAll("#mycrate [role=tab]")].map((t) => t.textContent.replace(/\\s+/g, " ").trim()),
  })`);
  record(
    "a Used row's bookmark saves its record (the duplicate row shows it saved too)",
    savedFromUsed.pressed === "true" && savedFromUsed.badge === "31" && savedFromUsed.tabs[0] === "Saved 31" && (await crateRowsNow(cdp))[1].saved,
    `pressed ${savedFromUsed.pressed}; badge ${savedFromUsed.badge}; tabs ${savedFromUsed.tabs.join(" · ")}`,
  );

  // The filter matches artist, title, label, provider, project and target.
  const usedFiltered: Record<string, number> = {};
  for (const text of ["simpler", "unsaved set", "netlabels", "title 3", "beat sketches arrangement", "nothing like this"]) {
    await setText(cdp, "crate-filter", text);
    usedFiltered[text] = (await crateRowsNow(cdp)).length;
  }
  const usedNoMatch = (await crateView(cdp)).empty;
  await setText(cdp, "crate-filter", "");
  record(
    "the Used filter matches artist, title, label, provider, project and target",
    Object.entries(usedFiltered).every(([t, n]) => n === filterUsed(usedList, t).length) && usedFiltered.simpler === 6 && usedFiltered["nothing like this"] === 0 &&
      usedNoMatch === "No used records match the filter.",
    Object.entries(usedFiltered).map(([k, n]) => `"${k}" ${n}`).join(", "),
  );

  // This project: shows only the records used in the Set's project folder; Copy list copies what shows.
  const chipOff = await chipState(cdp);
  await cdp.eval(`document.getElementById("this-project").click()`);
  const chipOn = await chipState(cdp);
  const hereRows = await crateRowsNow(cdp);
  const hereCopy = await clickToCopy(cdp, "#copy-list");
  await sleep(2000);
  await setText(cdp, "crate-filter", "simpler");
  const hereFiltered = (await crateRowsNow(cdp)).length;
  await setText(cdp, "crate-filter", "");
  const chipFit = await crateProblems(cdp);
  await cdp.eval(`document.getElementById("this-project").click()`);
  const chipAgain = await chipState(cdp);
  const expectedHere = inProject(usedList, HERE);
  record(
    "This project in Used shows only the records used in this Set's project folder, works with the filter, Copy list copies what shows, and a second click shows them all",
    chipOff.shown && !chipOff.disabled && chipOff.pressed === "false" && chipOff.rows === 30 &&
      chipOn.pressed === "true" && chipOn.rows === expectedHere.length && expectedHere.length === 10 && hereRows.every((r) => r.meta.includes("My Song Project")) &&
      hereCopy.copied === usedListText(expectedHere) && hereCopy.toast === "Copied 10 records" &&
      hereFiltered === filterUsed(expectedHere, "simpler").length && chipAgain.pressed === "false" && chipAgain.rows === 30 && chipFit.length === 0,
    `off ${chipOff.rows} rows; on ${chipOn.rows} (expected ${expectedHere.length}), copied ${hereCopy.toast}; with "simpler" ${hereFiltered}; off again ${chipAgain.rows}${chipFit.length ? `; ${chipFit.join("; ")}` : ""}`,
  );

  // Copy list copies one line per used record, with the date, project and target.
  const usedCopied = await clickToCopy(cdp, "#copy-list");
  const firstLine = usedCopied.copied.split("\n")[0];
  record(
    "Copy list in Used copies one line per used record, with the date, project and target",
    usedCopied.copied === usedListText(usedList) && usedCopied.toast === "Copied 30 records" && /· \d{4}-\d\d-\d\d \d\d:\d\d · My Song Project · Clip in 1-Audio, scene 3 · https:/.test(firstLine),
    JSON.stringify(firstLine),
  );
  await sleep(2000);

  // × on a Used row removes that one entry.
  const removedLabel = await cdp.eval<string>(`document.querySelector("#crate-rows .row .row-remove").getAttribute("aria-label")`);
  await cdp.eval(`document.querySelector("#crate-rows .row .row-remove").click()`);
  const afterUsedRemove = await cdp.eval<{ rows: number; tab: string }>(`({ rows: document.querySelectorAll("#crate-rows .row").length, tab: document.getElementById("tab-used").textContent })`);
  record(
    "× on a Used row removes just that entry",
    afterUsedRemove.rows === 29 && /^Remove .+ from Used$/.test(removedLabel),
    `${removedLabel}; ${afterUsedRemove.rows} rows left; tab "${afterUsedRemove.tab}"`,
  );

  // Clear asks first, with the count ("Clear 29?"), forgets the ask when the tab changes, and a second click clears Used only.
  await cdp.eval(`document.getElementById("clear-used").click()`);
  const armed = await cdp.eval<{ text: string; rows: number; label: string | null }>(`({ text: document.getElementById("clear-used").textContent, rows: document.querySelectorAll("#crate-rows .row").length, label: document.getElementById("clear-used").getAttribute("aria-label") })`);
  const armedFit = await crateProblems(cdp);
  await cdp.eval(`document.getElementById("tab-saved").click(); document.getElementById("tab-used").click()`);
  const disarmed = await cdp.eval<string>(`document.getElementById("clear-used").textContent`);
  await cdp.eval(`document.getElementById("clear-used").click()`);
  await cdp.eval(`document.getElementById("clear-used").click()`);
  const cleared = await cdp.eval<{ rows: number; disabled: boolean; badge: string }>(`({
    rows: document.querySelectorAll("#crate-rows .row").length,
    disabled: document.getElementById("clear-used").disabled,
    badge: document.getElementById("crate-badge").textContent,
  })`);
  const clearedView = await crateView(cdp);
  await cdp.eval(`document.getElementById("crate-done").click()`);
  const usedResult = await cancelResult(cdp);
  record(
    "Used's Clear asks first with the count (Clear 29?), forgets the ask when the tab changes, then clears only Used, which the dialog sends when it closes",
    armed.text === "Clear 29?" && armed.rows === 29 && disarmed === "Clear" && cleared.rows === 0 && cleared.disabled && cleared.badge === "31" &&
      clearedView.empty === "Nothing used yet. Records you bring into the Set with “Use This” show here." && isDeepStrictEqual(usedResult?.used, []) && usedResult?.saved?.length === 31,
    `first click "${armed.text}" (${armed.label}), ${armed.rows} left; after a tab change "${disarmed}"; after two clicks ${cleared.rows} left, Saved ${cleared.badge}; sent used ${JSON.stringify(usedResult?.used)}`,
  );
  record(
    `My Crate's Used tab fits at ${WIDTH}×${HEIGHT} with 30 records, and with Clear? showing`,
    usedFit.length === 0 && armedFit.length === 0,
    [`Used ${usedFit.join("; ") || "fits"}`, `Clear? ${armedFit.join("; ") || "fits"}`].join("; "),
  );

  // This project is remembered: it opens on, and the dialog sends it in the settings. Without Clear, the dialog doesn't send Used.
  await reloadWith(cdp, crateState([fakeRecord(1)], [], usedList, HERE, true), "Used again");
  await openCrate();
  await cdp.eval(`document.getElementById("tab-used").click()`);
  const remembered = await chipState(cdp);
  await screenshot(cdp, `${screenshotPrefix}mycrate-used-this-project.png`);
  await cdp.eval(`document.getElementById("crate-done").click()`);
  const keep = await cancelResult(cdp);
  record(
    "This project is remembered in the settings, and opens on",
    remembered.pressed === "true" && remembered.rows === 10 && keep?.settings.usedThisProject === true,
    `pressed ${remembered.pressed}, ${remembered.rows} rows; sent usedThisProject ${keep?.settings.usedThisProject}`,
  );
  record("without Clear, the dialog leaves Used out of its result", keep !== null && keep.used === undefined, keep ? "used not sent" : "nothing arrived");

  // With This project on, Clear says "Clear this project", asks with the count, and clears only this project's records.
  await reloadWith(cdp, crateState([fakeRecord(1)], [], usedList, HERE, true), "Used, This project on");
  await openCrate();
  await cdp.eval(`document.getElementById("tab-used").click()`);
  const projectLabel = await cdp.eval<string>(`document.getElementById("clear-used").textContent`);
  await cdp.eval(`document.getElementById("clear-used").click()`);
  const projectAsk = await cdp.eval<string>(`document.getElementById("clear-used").textContent`);
  await screenshot(cdp, `${screenshotPrefix}used-clear-this-project.png`);
  await cdp.eval(`document.getElementById("clear-used").click()`);
  const projectCleared = await cdp.eval<{ rows: number; tab: string }>(`({ rows: document.querySelectorAll("#crate-rows .row").length, tab: document.getElementById("count-used").textContent })`);
  await cdp.eval(`document.getElementById("crate-done").click()`);
  const projectResult = await cancelResult(cdp);
  const otherProjects = usedList.filter((u) => !inProject([u], HERE).length);
  record(
    "with This project on, Clear says Clear this project, asks Clear 10?, and clears only this project's records; the others are sent back",
    projectLabel === "Clear this project" && projectAsk === "Clear 10?" && projectCleared.rows === 0 &&
      projectResult?.used?.length === otherProjects.length && projectResult.used.length === 20 && projectResult.used.every((u) => !inProject([u], HERE).length),
    `"${projectLabel}" → "${projectAsk}"; ${projectCleared.rows} rows left, Used count ${projectCleared.tab}; sent ${projectResult?.used?.length} of ${usedList.length}`,
  );

  // Not known: with no project path, This project is off and says why, even when it was left on.
  await reloadWith(cdp, crateState([fakeRecord(1)], [], usedList, "", true), "Used without a project");
  await openCrate();
  await cdp.eval(`document.getElementById("tab-used").click()`);
  const unknown = await chipState(cdp);
  await cdp.eval(`document.getElementById("this-project").click()`);
  const unknownClicked = await chipState(cdp);
  await cdp.eval(`document.getElementById("tab-saved").click()`);
  const onSaved = await chipState(cdp);
  record(
    "with no current project, This project is disabled with a tooltip that says why, and Used shows every record; Saved has no chip",
    unknown.shown && unknown.disabled && unknown.pressed === "false" && unknown.title === "Not known until this Set uses a sample from its project folder." && unknown.rows === 30 &&
      unknownClicked.rows === 30 && !onSaved.shown,
    `disabled ${unknown.disabled}, pressed ${unknown.pressed}, "${unknown.title}", ${unknown.rows} rows; Saved tab chip shown ${onSaved.shown}`,
  );

  // The History strip's scroll bar: under the strip, covering no item at either end; dragging it scrolls.
  const fifty = Array.from({ length: 40 }, (_, i) => fakeRecord(300 + i, { title: `History Title ${i}` }));
  await reloadWith(cdp, crateState(fifty, [{ record: fifty[0], savedAt: 1 }, { record: fifty[39], savedAt: 2 }]), "a long History");
  const bar = await cdp.eval<{ problems: string[]; scrolls: boolean; thumb: number }>(`(async () => {
    const strip = document.getElementById("history");
    const bar = document.getElementById("strip-bar"), thumb = document.getElementById("strip-thumb");
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const problems = [];
    const r = (n) => Math.round(n);
    const native = strip.offsetHeight - strip.clientHeight;
    if (native > 0) problems.push("a native scroll bar takes " + native + " px of the strip");
    const visibleAt = (el, where) => {
      const b = el.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      if (!hit || !(el === hit || el.contains(hit))) problems.push(where + ": " + (el.className || el.tagName) + " is covered by " + (hit ? hit.id || hit.className || hit.tagName : "nothing"));
    };
    const look = (where) => {
      const s = strip.getBoundingClientRect(), t = thumb.getBoundingClientRect();
      for (const el of strip.children) {
        const b = el.getBoundingClientRect();
        if (b.right <= s.left || b.left >= s.right) continue;
        if (b.bottom > s.bottom + 0.5) problems.push(where + ": an item ends at " + r(b.bottom) + ", below the strip at " + r(s.bottom));
        if (t.width > 0 && t.top < b.bottom - 0.5 && t.right > b.left && t.left < b.right) problems.push(where + ": the scroll bar is over an item");
      }
    };
    strip.scrollLeft = 0;
    await frame();
    look("start");
    const first = strip.firstElementChild;
    if (first.getBoundingClientRect().left < strip.getBoundingClientRect().left - 0.5) problems.push("start: the first item is cut off");
    visibleAt(first.querySelector(".dot-ring"), "start");
    const startLeft = thumb.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    strip.scrollLeft = strip.scrollWidth;
    await frame();
    look("end");
    const last = strip.lastElementChild;
    const s = strip.getBoundingClientRect(), lb = last.getBoundingClientRect();
    if (lb.right > s.right + 0.5) problems.push("end: the last item ends at " + r(lb.right) + ", past the strip at " + r(s.right));
    visibleAt(last.querySelector(".dot-ring"), "end");
    const endGap = bar.getBoundingClientRect().right - thumb.getBoundingClientRect().right;
    const scrolls = strip.scrollWidth > strip.clientWidth;
    if (scrolls && (Math.abs(startLeft) > 1 || Math.abs(endGap) > 1)) problems.push("the thumb doesn't reach the ends: " + r(startLeft) + " / " + r(endGap));
    if (!first.querySelector(".saved-mark") || !last.querySelector(".saved-mark")) problems.push("a saved item has no bookmark");
    strip.scrollLeft = 0;
    await frame();
    return { problems, scrolls, thumb: r(thumb.getBoundingClientRect().width) };
  })()`);
  const thumbBox = await cdp.eval<{ x: number; y: number }>(`(() => { const b = document.getElementById("strip-thumb").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: thumbBox.x, y: thumbBox.y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: thumbBox.x + 120, y: thumbBox.y, button: "left", buttons: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: thumbBox.x + 120, y: thumbBox.y, button: "left", clickCount: 1 });
  await sleep(200);
  const dragged = await cdp.eval<number>(`document.getElementById("history").scrollLeft`);
  await cdp.eval(`document.getElementById("history").scrollLeft = 0`);
  const stripFit = await layoutProblems(cdp);
  record(
    "the History strip's scroll bar sits under it and covers no item at either end, saved items show a bookmark, dragging the bar scrolls, and the dig view fits",
    bar.problems.length === 0 && bar.scrolls && dragged > 0 && stripFit.length === 0,
    `${bar.scrolls ? `scrolls, thumb ${bar.thumb} px` : "doesn't scroll"}${bar.problems.length ? ` (${bar.problems.join("; ")})` : ""}; drag scrolled ${Math.round(dragged)} px${stripFit.length ? `; ${stripFit.join("; ")}` : ""}`,
  );
  await sleep(600);
  await screenshot(cdp, `${screenshotPrefix}dig-view.png`);
}

/**
 * The digging toast: it shows while a dig runs, names the provider, says when it moves on to
 * another, says archive.org can be slow, turns into the no-match message, and stays away
 * when a record dug ahead shows at once.
 */
async function checkDigToast(cdp: Cdp, record: Check): Promise<void> {
  stateOverride = { ...state, settings: { ...state.settings, autoplay: false }, history: [], saved: [], used: [] };
  // The first open: History is empty, so the dialog digs at once. Its requests are held back
  // 3 s, so the empty panel can be seen while it digs.
  await cdp.eval(`window.__old = true; localStorage.setItem("crate-dig-slow", "^https?://(?!localhost)")`);
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor(`!window.__old && document.readyState === "complete" && document.getElementById("status").textContent !== "Loading…"`, 10000, "the page for the toast");
  await cdp.eval(`localStorage.removeItem("crate-dig-slow"); window.__slowMs = 3000`);
  await sleep(300);
  const opening = await cdp.eval<{ busy: boolean; empty: boolean; title: string; hint: boolean }>(`({
    busy: document.getElementById("shuffle").getAttribute("aria-busy") === "true",
    empty: !document.getElementById("empty").classList.contains("hidden"),
    title: document.getElementById("empty-title").textContent,
    hint: !document.getElementById("empty-hint").classList.contains("hidden"),
  })`);
  await screenshot(cdp, `${screenshotPrefix}first-open.png`);
  record(
    "on the first open, the empty panel says Digging up your first record… while that dig runs",
    opening.busy && opening.empty && opening.title === "Digging up your first record…" && !opening.hint,
    `digging ${opening.busy}; empty panel ${opening.empty}: "${opening.title}"`,
  );
  await cdp.eval(`window.__slow = null`);
  await cdp.waitFor(DIG_DONE + ` && !document.getElementById("record").classList.contains("hidden")`, 90000, "the first dig");
  // Records every text and state the digging toast takes.
  await cdp.eval(`(() => {
    window.__toast = [];
    const toast = document.getElementById("dig-toast"), text = document.getElementById("dig-toast-text");
    const note = () => window.__toast.push({ text: text.textContent, shown: toast.classList.contains("shown"), error: toast.classList.contains("error"), spinner: !document.getElementById("dig-spinner").classList.contains("hidden") });
    new MutationObserver(note).observe(toast, { attributes: true, childList: true, subtree: true, characterData: true });
  })()`);
  const toastLog = () => cdp.eval<{ text: string; shown: boolean; error: boolean; spinner: boolean }[]>(`window.__toast.splice(0)`);
  const toastNow = () =>
    cdp.eval<{ text: string; shown: boolean; error: boolean; role: string | null; live: string | null }>(`(() => {
      const t = document.getElementById("dig-toast");
      return { text: document.getElementById("dig-toast-text").textContent, shown: t.classList.contains("shown"), error: t.classList.contains("error"), role: t.getAttribute("role"), live: t.getAttribute("aria-live") };
    })()`);

  // A dig with nothing dug ahead: a filter change drops the dig ahead, and Dig! right away digs now.
  await settle(cdp);
  await toastLog();
  const historyBefore = await cdp.eval<number>(`document.querySelectorAll("#history .chip").length`);
  await setText(cdp, "records-terms", "waltz");
  await cdp.eval(`document.getElementById("shuffle").click()`);
  const during = await toastNow();
  await cdp.waitFor(DIG_DONE, 90000, "the dig with the toast");
  await sleep(400);
  const log = await toastLog();
  const after = await toastNow();
  const historyAfter = await cdp.eval<number>(`document.querySelectorAll("#history .chip").length`);
  const named = log.filter((e) => e.shown && e.spinner && /^Digging in .+…$/.test(e.text));
  record(
    "while a dig runs, a toast with a spinner says Digging…, then the provider it digs in, and fades when the record shows",
    // A fast provider (Europeana answers in about 200 ms) can land before "during" is read: the log saw the toast then.
    (during.shown || named.length > 0) && during.role === "status" && during.live === "polite" && named.length > 0 && !after.shown && !after.error,
    `during: "${during.text}" (shown ${during.shown}); seen ${[...new Set(log.filter((e) => e.shown).map((e) => e.text))].map((t) => `"${t}"`).join(", ")}; with the spinner ${named.length}; after: shown ${after.shown}, error ${after.error}`,
  );
  record("the dig adds one record to History", historyAfter === historyBefore + 1, `History ${historyBefore} → ${historyAfter}`);

  // A record dug ahead shows at once, without the toast.
  await settle(cdp);
  const ready = await cdp.eval<string | undefined>(`document.getElementById("shuffle").dataset.ahead`);
  await toastLog();
  await cdp.eval(`document.getElementById("shuffle").click()`);
  await cdp.waitFor(DIG_DONE, 30000, "the dug-ahead record");
  const instantLog = await toastLog();
  record("a record dug ahead shows at once, with no toast", ready === "ready" && !instantLog.some((e) => e.shown), `dig ahead ${ready}; toast states ${instantLog.length}`);

  // Digging while the dig ahead still runs: the toast shows until it lands.
  await setText(cdp, "records-terms", "piano");
  await cdp.waitFor(`document.getElementById("shuffle").dataset.ahead === "digging"`, 5000, "the dig ahead to start").catch(() => null);
  const aheadState = await cdp.eval<string | undefined>(`document.getElementById("shuffle").dataset.ahead`);
  await cdp.eval(`document.getElementById("shuffle").click()`);
  const whileAhead = await toastNow();
  await cdp.waitFor(DIG_DONE, 90000, "the dig ahead to land");
  await sleep(300);
  const landed = await toastNow();
  record(
    "digging while the dig ahead still runs shows the toast until it lands",
    aheadState !== "digging" || (whileAhead.shown && /^Digging/.test(whileAhead.text) && !landed.shown),
    `dig ahead ${aheadState}; toast "${whileAhead.text}" shown ${whileAhead.shown}; after: shown ${landed.shown}`,
  );

  // No match anywhere: the toast says which provider it moves on to, then turns into the no-match message, like the status line.
  // The record on show is playing when the dig starts.
  const playingBefore = await cdp.eval<boolean>(`(async () => {
    const a = document.getElementById("audio");
    if (!a.getAttribute("src")) return false;
    await a.play().catch(() => {});
    await new Promise((r) => setTimeout(r, 200));
    return !a.paused;
  })()`);
  await setText(cdp, "records-terms", "qzxqv wvxqz");
  await toastLog();
  await cdp.eval(`document.getElementById("shuffle").click()`);
  await cdp.waitFor(DIG_DONE, 120000, "the no-match dig");
  await sleep(200);
  const noMatchLog = await toastLog();
  const noMatch = await toastNow();
  const status = await cdp.eval<string>(`document.getElementById("status").textContent`);
  const stale = await cdp.eval<{ dimmed: boolean; label: string; labelShown: boolean; paused: boolean; overlap: boolean; opacity: string }>(`(() => {
    const t = document.getElementById("dig-toast").getBoundingClientRect();
    const overlap = [...document.querySelectorAll("#history .chip, .history-head button")].some((c) => {
      const b = c.getBoundingClientRect();
      return b.width > 0 && t.left < b.right && t.right > b.left && t.top < b.bottom && t.bottom > b.top;
    });
    const label = document.getElementById("stale-label");
    return {
      dimmed: document.getElementById("stage").classList.contains("stale"),
      label: label.textContent,
      labelShown: !label.classList.contains("hidden") && label.offsetParent !== null,
      paused: document.getElementById("audio").paused,
      overlap,
      opacity: getComputedStyle(document.getElementById("record-top")).opacity,
    };
  })()`);
  await screenshot(cdp, `${screenshotPrefix}no-match.png`);
  record(
    "after a dig that finds nothing, the record before stays, stopped, dimmed and labelled Last record",
    stale.dimmed && Number(stale.opacity) < 0.6 && stale.labelShown && stale.label === "Last record" && stale.paused,
    `dimmed ${stale.dimmed} (opacity ${stale.opacity}); label "${stale.label}" shown ${stale.labelShown}; was playing ${playingBefore}, paused now ${stale.paused}`,
  );
  record(
    "the no-match message ends with what to try, and its toast doesn't cover the History strip",
    /Try different filters(, or enable additional sources in Settings)?\.$/.test(noMatch.text) && !/after the 1950s/.test(noMatch.text) && !stale.overlap,
    `"${noMatch.text}"; covers History ${stale.overlap}`,
  );
  const fallback = noMatchLog.filter((e) => /^(Nothing in .+|.+ didn't answer), trying .+…/.test(e.text)).map((e) => e.text);
  record(
    "when a provider finds nothing, the toast says so and names the next one (Nothing in Netlabels, trying Europeana…)",
    fallback.length > 0,
    [...new Set(fallback)].slice(0, 4).map((t) => `"${t}"`).join(", "),
  );
  record(
    "when nothing matches, the toast turns into the no-match message, matching the status line",
    noMatch.shown && noMatch.error && /^No records match "qzxqv wvxqz"\. Searched \d of \d providers/.test(noMatch.text) && status.startsWith(noMatch.text),
    `toast "${noMatch.text}"; status "${status}"`,
  );
  await sleep(6500);
  const gone = await toastNow();
  record("the no-match message goes after about 6 s", !gone.shown, `shown ${gone.shown}`);

  // Offline: every provider fails to connect, and the message says to check the connection.
  await setText(cdp, "records-terms", "offline test");
  await cdp.eval(`window.__mock = (url) => url.startsWith(location.origin) ? null : Promise.reject(new TypeError("Failed to fetch"))`);
  await cdp.eval(`document.getElementById("shuffle").click()`);
  await cdp.waitFor(DIG_DONE, 30000, "the offline dig");
  await sleep(200);
  const offline = await toastNow();
  const offlineStatus = await cdp.eval<string>(`document.getElementById("status").textContent`);
  await screenshot(cdp, `${screenshotPrefix}offline.png`);
  await cdp.eval(`window.__mock = null`);
  record(
    "when no provider can be reached, the message says to check the connection, naming no server",
    offline.text === "Can't reach the internet. Check your connection and press “Dig!” again." && offlineStatus.startsWith(offline.text),
    `toast "${offline.text}"; status "${offlineStatus}"`,
  );

  // The next dig that finds a record puts the card back.
  await setText(cdp, "records-terms", "");
  await cdp.eval(`document.getElementById("shuffle").click()`);
  await cdp.waitFor(DIG_DONE, 90000, "a dig after the offline one");
  const unstale = await cdp.eval<{ dimmed: boolean; label: boolean }>(`({ dimmed: document.getElementById("stage").classList.contains("stale"), label: !document.getElementById("stale-label").classList.contains("hidden") })`);
  record("a dig that finds a record shows it undimmed, without the Last record label", !unstale.dimmed && !unstale.label, JSON.stringify(unstale));

  // A slow archive.org dig: after 4 s the toast adds that archive.org can be slow.
  await setText(cdp, "records-terms", "");
  await cdp.eval(`document.getElementById("settings-button").click()`);
  for (const source of ["netlabels", "europeana", "discogs", "wikimedia", "radio"]) await setSwitch(cdp, source, false);
  await cdp.eval(`document.getElementById("settings-done").click()`);
  await cdp.eval(`window.__slow = /archive\\.org/; window.__slowMs = 5000`);
  await cdp.eval(`document.getElementById("shuffle").click()`);
  await sleep(4500);
  const slow = await toastNow();
  await screenshot(cdp, `${screenshotPrefix}digging-toast.png`);
  await cdp.eval(`window.__slow = null`);
  await cdp.waitFor(DIG_DONE, 120000, "the slow dig");
  record(
    "a dig on archive.org that takes over 4 s says archive.org can be slow",
    slow.shown && slow.text === "Digging in Archive 78s… archive.org can be slow",
    `"${slow.text}"`,
  );
  await cdp.eval(`document.getElementById("settings-button").click()`);
  for (const source of ["netlabels", "europeana", "discogs", "wikimedia", "radio"]) await setSwitch(cdp, source, true);
  await cdp.eval(`document.getElementById("settings-done").click()`);
}

/**
 * A window.__mock for the Stop checks: a request to another host made with a signal (a dig
 * the user started) hangs until that signal aborts; one without (a dig ahead) fails at once.
 * window.__hung counts the requests that hung, window.__aborted those of them that aborted.
 */
const HANG_MOCK = `(() => {
  window.__hung = 0;
  window.__aborted = 0;
  window.__mock = (url, init) => {
    if (url.startsWith(location.origin)) return null;
    const signal = init && init.signal;
    if (!signal) return Promise.reject(new TypeError("Failed to fetch"));
    if (signal.aborted) return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
    window.__hung++;
    return new Promise((_, reject) => signal.addEventListener("abort", () => {
      window.__aborted++;
      reject(new DOMException("The operation was aborted.", "AbortError"));
    }, { once: true }));
  };
})()`;

interface DigButton {
  label: string;
  stop: boolean;
  disabled: boolean;
  busy: string | null;
  status: string;
  toast: boolean;
  history: number;
  title: string;
}

/** Dig! (or Stop), the status, the digging toast and History. */
function digButton(cdp: Cdp): Promise<DigButton> {
  return cdp.eval(`(() => {
    const b = document.getElementById("shuffle");
    return {
      label: document.getElementById("shuffle-label").textContent,
      stop: b.classList.contains("stop"),
      disabled: b.disabled,
      busy: b.getAttribute("aria-busy"),
      status: document.getElementById("status").textContent,
      toast: document.getElementById("dig-toast").classList.contains("shown"),
      history: document.querySelectorAll("#history .chip").length,
      title: document.getElementById("title").textContent,
    };
  })()`);
}

/**
 * Stop: while a dig runs Dig! reads Stop and stays enabled; a click, Space or Escape stops
 * the dig (its requests abort, a late result is dropped, the toast goes, the status says
 * Stopped.); a dig after a stop works; Escape with no dig running still closes the dialog.
 * Also checks that the digging toast sits clear of the History strip and takes the clicks
 * that land on it.
 */
async function checkStop(cdp: Cdp, record: Check): Promise<void> {
  /** Starts a dig with new terms (so nothing dug ahead fits) while `mock` answers the requests. */
  const startDig = async (terms: string, mock: string) => {
    await cdp.waitFor(DIG_DONE, 90000, `no dig before "${terms}"`);
    await cdp.eval(mock);
    await setText(cdp, "records-terms", terms);
    await cdp.eval(`document.activeElement && document.activeElement.blur()`);
    await cdp.eval(`document.getElementById("shuffle").click()`);
  };

  // A click on Stop.
  const before = await digButton(cdp);
  await startDig("stop test one", HANG_MOCK);
  await cdp.waitFor(`window.__hung > 0`, 10000, "a request to hang").catch(() => null);
  const during = await digButton(cdp);
  const toast = await cdp.eval<{ shown: boolean; overlap: boolean; hit: boolean; at: string; pointer: string }>(`(() => {
    const t = document.getElementById("dig-toast");
    const r = t.getBoundingClientRect();
    const h = document.querySelector(".history").getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      shown: t.classList.contains("shown"),
      overlap: r.left < h.right && r.right > h.left && r.top < h.bottom && r.bottom > h.top,
      hit: at !== null && t.contains(at),
      at: at ? at.id || at.className || at.tagName : "nothing",
      pointer: getComputedStyle(t).pointerEvents,
    };
  })()`);
  await sleep(250); // the toast fades in
  await screenshot(cdp, `${screenshotPrefix}stop.png`);
  record(
    "while a dig runs, Dig! reads Stop and stays enabled (aria-busy)",
    during.label === "Stop" && during.stop && !during.disabled && during.busy === "true",
    `label "${during.label}", class stop ${during.stop}, disabled ${during.disabled}, aria-busy ${during.busy}`,
  );
  record(
    "the digging toast sits clear of the History strip, and a click on it lands on the toast, not what is under it",
    toast.shown && !toast.overlap && toast.hit && toast.pointer === "auto",
    `shown ${toast.shown}; overlaps History ${toast.overlap}; element at its centre ${toast.at} (in the toast ${toast.hit}); pointer-events ${toast.pointer}`,
  );
  const stopButton = await centerOf(cdp, "#shuffle");
  await click(cdp, stopButton.x, stopButton.y);
  await sleep(300);
  const clicked = await digButton(cdp);
  const aborted = await cdp.eval<{ hung: number; aborted: number }>(`({ hung: window.__hung, aborted: window.__aborted })`);
  await sleep(1500);
  const later = await digButton(cdp);
  record(
    "a click on Stop stops the dig: its requests abort, History doesn't grow, the toast goes, and the status says Stopped.",
    aborted.hung > 0 && aborted.aborted === aborted.hung && clicked.busy === "false" && clicked.label === "Dig!" && !clicked.stop &&
      clicked.status === "Stopped." && !clicked.toast && clicked.history === before.history && later.history === before.history && later.status === "Stopped.",
    `${aborted.aborted} of ${aborted.hung} request(s) aborted; label "${clicked.label}", aria-busy ${clicked.busy}; status "${clicked.status}"; toast ${clicked.toast}; History ${before.history} → ${clicked.history} → ${later.history}`,
  );

  // Space, with requests that answer 2.5 s late and ignore the abort: the late result is dropped.
  await startDig("stop test two", `window.__mock = (url) => url.startsWith(location.origin) ? null : new Promise((r) => setTimeout(() => r(window.__realFetch(url)), 2500))`);
  await sleep(500);
  const spaceDuring = await digButton(cdp);
  await key(cdp, " ", "Space", 32);
  const spaced = await digButton(cdp);
  await sleep(8000);
  const spaceLater = await digButton(cdp);
  record(
    "Space stops a running dig, and its late result is dropped",
    spaceDuring.busy === "true" && spaced.busy === "false" && spaced.status === "Stopped." && !spaced.toast &&
      spaceLater.history === before.history && spaceLater.title === before.title && spaceLater.status === "Stopped.",
    `aria-busy ${spaceDuring.busy} → ${spaced.busy}; status "${spaced.status}"; 8 s later: History ${before.history} → ${spaceLater.history}, card "${before.title}" → "${spaceLater.title}", status "${spaceLater.status}"`,
  );

  // Escape: stops the dig and doesn't close the dialog.
  const sentBefore = results.length;
  await startDig("stop test three", HANG_MOCK);
  await cdp.waitFor(`window.__hung > 0`, 10000, "a request to hang").catch(() => null);
  const escDuring = await digButton(cdp);
  await key(cdp, "Escape", "Escape", 27);
  await sleep(300);
  const escaped = await digButton(cdp);
  const escAborted = await cdp.eval<{ hung: number; aborted: number }>(`({ hung: window.__hung, aborted: window.__aborted })`);
  record(
    "Escape stops a running dig, and the dialog stays open",
    escDuring.busy === "true" && escaped.busy === "false" && escaped.status === "Stopped." && !escaped.toast &&
      escAborted.hung > 0 && escAborted.aborted === escAborted.hung && escaped.history === before.history && results.length === sentBefore,
    `aria-busy ${escDuring.busy} → ${escaped.busy}; status "${escaped.status}"; ${escAborted.aborted} of ${escAborted.hung} request(s) aborted; sent ${results.length - sentBefore} result(s)`,
  );

  // A dig after a stop works as usual.
  await cdp.eval(`window.__mock = null`);
  await setText(cdp, "records-terms", "");
  await settle(cdp);
  const fresh = await digOnce(cdp, "a dig after a stop");
  const freshButton = await digButton(cdp);
  record(
    "a dig after a stop works: a new record, in History, and Dig! reads Dig! again",
    VIA.test(fresh.status) && freshButton.history === before.history + 1 && fresh.title !== before.title && freshButton.label === "Dig!" && freshButton.busy === "false",
    `"${fresh.title}"; status "${fresh.status}"; History ${before.history} → ${freshButton.history}; label "${freshButton.label}"`,
  );

  // Escape with no dig running still closes the dialog.
  await settle(cdp);
  await cdp.waitFor(DIG_DONE, 60000, "no dig before Escape");
  const escClosed = await closeResult(cdp, () => key(cdp, "Escape", "Escape", 27));
  record("Escape with no dig running closes the dialog (Cancel)", escClosed?.action === "cancel", `sent ${escClosed ? escClosed.action : "nothing"}`);
}

/**
 * Buffering: audio asked to play that hasn't arrived yet shows a spinner on Play, "Loading…"
 * for the time and a pulsing track; once it plays, the time counts.
 */
async function checkBuffering(cdp: Cdp, record: Check): Promise<void> {
  const slow = fakeRecord(950, { audioUrl: `${url}__slow.wav` });
  await reloadWith(cdp, { ...crateState([fakeRecord(951), slow], []), settings: { ...defaultSettings(), autoplay: true } }, "the buffering check");
  const player = () =>
    cdp.eval<{ spinner: boolean; pause: boolean; play: boolean; elapsed: string; buffering: boolean; label: string; paused: boolean; time: number; src: string }>(`(() => {
      const a = document.getElementById("audio");
      return {
        spinner: !document.getElementById("play-spinner").classList.contains("hidden"),
        pause: !document.getElementById("icon-pause").classList.contains("hidden"),
        play: !document.getElementById("icon-play").classList.contains("hidden"),
        elapsed: document.getElementById("elapsed").textContent,
        buffering: document.getElementById("track").classList.contains("buffering"),
        label: document.getElementById("play").getAttribute("aria-label"),
        paused: a.paused,
        time: a.currentTime,
        src: a.getAttribute("src") || "",
      };
    })()`);
  // Autoplay on: a click on its History chip plays the slow record.
  const chip = await centerOf(cdp, "#history .chip", 1);
  await click(cdp, chip.x, chip.y);
  await sleep(600);
  const waiting = await player();
  await screenshot(cdp, `${screenshotPrefix}buffering.png`);
  record(
    "while the audio hasn't arrived, Play shows a spinner, the time reads Loading… and the track pulses",
    waiting.src.endsWith("__slow.wav") && !waiting.paused && waiting.spinner && !waiting.pause && !waiting.play &&
      waiting.elapsed === "Loading…" && waiting.buffering && waiting.label === "Loading audio. Pause",
    `src ${waiting.src.split("/").pop()}; spinner ${waiting.spinner}; elapsed "${waiting.elapsed}"; track.buffering ${waiting.buffering}; label "${waiting.label}"`,
  );
  await cdp.waitFor(`document.getElementById("audio").currentTime >= 1.2`, 15000, "the slow audio to play").catch(() => null);
  const played = await player();
  record(
    "once the audio plays, the spinner goes and the time counts",
    !played.paused && played.time >= 1.2 && !played.spinner && played.pause && !played.buffering && /^0:0[1-9]$/.test(played.elapsed) && played.label === "Pause",
    `time ${played.time.toFixed(1)} s; elapsed "${played.elapsed}"; spinner ${played.spinner}; track.buffering ${played.buffering}; label "${played.label}"`,
  );
  await cdp.eval(`document.getElementById("audio").pause()`);
}

/** Changing the mode during a dig, failed audio, the volume, and what Settings covers. */
async function checkControls(cdp: Cdp, record: Check): Promise<void> {
  // Changing the mode while a dig runs starts it over in the new mode.
  const sources = { ...defaultSettings().sources, freesound: false, europeana: false, europeanasounds: false };
  await reloadWith(cdp, { ...crateState([fakeRecord(965)], []), settings: { ...defaultSettings(), autoplay: false, sources } }, "the mode change check");
  await settle(cdp);
  await cdp.eval(`window.__slow = /./; window.__slowMs = 3000; (() => { const t = document.getElementById("records-terms"); t.value = "waltz"; t.dispatchEvent(new Event("input")); })(); document.getElementById("shuffle").click()`);
  await sleep(300);
  const busy = await cdp.eval<string | null>(`document.getElementById("shuffle").getAttribute("aria-busy")`);
  await cdp.eval(`window.__slow = null; document.getElementById("mode-sounds").click()`);
  await sleep(100);
  await cdp.waitFor(DIG_DONE, 90000, "the dig after the mode change");
  const via = await cdp.eval<string>(`document.getElementById("via").textContent`);
  record("changing to Sounds during a Records dig digs a sound instead", busy === "true" && via === "via Archive sound effects", `busy ${busy}; card "${via}"`);

  // A server error doesn't make a saved record gone; a missing file does.
  for (const [file, gone] of [["__down.mp3", false], ["__gone.mp3", true]] as const) {
    const saved = fakeRecord(970, { audioUrl: `${url}${file}` });
    await reloadWith(cdp, { ...crateState([saved], [{ record: saved, savedAt: 1 }]), settings: { ...defaultSettings(), autoplay: false } }, `the ${file} check`);
    await cdp.eval(`document.getElementById("play").click()`);
    await sleep(900);
    const state = await cdp.eval<{ use: boolean; status: string }>(`({ use: document.getElementById("use").disabled, status: document.getElementById("status").textContent })`);
    record(
      gone ? "a saved record whose file is missing is marked gone" : "a server error doesn't mark a saved record gone: it says to try again",
      state.use === gone && state.status.startsWith(gone ? "Not available any more." : "Couldn't load this record's audio. Press play to try again."),
      `Use This off ${state.use}; status "${state.status}"`,
    );
  }

  // The volume applies to the player and is saved.
  await cdp.eval(`(() => { const v = document.querySelector("#player .volume-slider"); v.value = "40"; v.dispatchEvent(new Event("input")); })()`);
  const volumes = await cdp.eval<number[]>(`[document.getElementById("audio").volume, document.getElementById("row-audio").volume, Number(document.querySelector("#yt-bar .volume-slider").value)]`);

  // Settings and My Crate cover the footer's buttons.
  const covers: string[] = [];
  for (const [button, panel] of [["settings-button", "settings"], ["crate-button", "mycrate"]]) {
    await cdp.eval(`document.getElementById("${button}").click()`);
    const box = await cdp.eval<{ panel: number; use: number }>(`({ panel: document.getElementById("${panel}").getBoundingClientRect().bottom, use: document.getElementById("use").getBoundingClientRect().bottom })`);
    const seen = await cdp.eval<string>(`getComputedStyle(document.getElementById("use")).visibility`);
    if (seen !== "hidden") covers.push(`${panel} ends at ${box.panel}, Use This at ${box.use} shows`);
    await cdp.eval(`document.getElementById("${button}").click()`);
  }
  record("Settings and My Crate cover the footer's buttons", covers.length === 0, covers.join("; ") || "covered");
  const closed = await cancelResult(cdp);
  record("the volume applies to every player and is saved", volumes[0] === 0.4 && volumes[1] === 0.4 && volumes[2] === 40 && closed?.settings.volume === 0.4, `${volumes.join(", ")}; saved ${closed?.settings.volume}`);
}

/** A cover that fails to load: the card falls back to the drawn label, and a tile hides its image. */
async function checkCoverFallback(cdp: Cdp, record: Check): Promise<void> {
  const cover = `${url}__cover500.jpg`;
  const disc = fakeRecord(960, { cover });
  const tile = fakeRecord(961, { source: "freesound", cover });
  await reloadWith(cdp, crateState([disc, tile], []), "the cover fallback check");
  await cdp.waitFor(`document.getElementById("disc-img").classList.contains("hidden")`, 5000, "the cover to fail").catch(() => null);
  const card = await cdp.eval<{ img: boolean; src: string | null; name: boolean; nameText: string; title: boolean; broken: boolean }>(`(() => {
    const img = document.getElementById("disc-img");
    const shown = (id) => { const e = document.getElementById(id); return !e.classList.contains("hidden") && e.offsetParent !== null; };
    return {
      img: shown("disc-img"),
      src: img.getAttribute("src"),
      name: shown("disc-name"),
      nameText: document.getElementById("disc-name").textContent,
      title: shown("disc-title"),
      broken: [...document.querySelectorAll("#record img")].some((i) => !i.classList.contains("hidden") && i.offsetParent !== null && i.getAttribute("src") && i.complete && i.naturalWidth === 0),
    };
  })()`);
  await screenshot(cdp, `${screenshotPrefix}cover-fallback.png`);
  record(
    "a cover that fails to load falls back to the drawn label with name and title, with no broken image",
    !card.img && card.src === null && card.name && card.nameText.length > 0 && card.title && !card.broken,
    `label photo shown ${card.img} (src ${card.src}); name "${card.nameText}" shown ${card.name}; title shown ${card.title}; broken image ${card.broken}`,
  );
  const chip = await centerOf(cdp, "#history .chip", 1);
  await click(cdp, chip.x, chip.y);
  await cdp.waitFor(`document.getElementById("tile-img").classList.contains("hidden")`, 5000, "the tile's cover to fail").catch(() => null);
  const tileState = await cdp.eval<{ tile: boolean; img: boolean; src: string | null }>(`({
    tile: !document.getElementById("tile").classList.contains("hidden"),
    img: !document.getElementById("tile-img").classList.contains("hidden"),
    src: document.getElementById("tile-img").getAttribute("src"),
  })`);
  record(
    "a tile whose cover fails to load hides the image",
    tileState.tile && !tileState.img && tileState.src === null,
    `tile shown ${tileState.tile}; image shown ${tileState.img} (src ${tileState.src})`,
  );
}

async function check(chrome: string): Promise<boolean> {
  const { proc, port, dir } = await launchChrome(chrome);
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const record = (name: string, ok: boolean, detail = "") => {
    checks.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
  };
  let cdp: Cdp | null = null;
  try {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new`, { method: "PUT" })).json();
    cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: Number(process.env.CRATE_DIG_SCALE ?? 2), mobile: false });
    // The stubs go in before the page's own script runs, so the first dig's requests are recorded too.
    await cdp.send("Page.enable");
    // Some audio hosts (xeno-canto, for Europeana sounds) refuse "HeadlessChrome"; Live's web view doesn't say it.
    const { userAgent } = await cdp.send("Browser.getVersion");
    await cdp.send("Emulation.setUserAgentOverride", { userAgent: String(userAgent).replace("HeadlessChrome", "Chrome") });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(${stubClipboardSource})();`,
    });
    await cdp.send("Page.navigate", { url });

    // 1. The page loads and its script runs.
    const title = await cdp.waitFor<string>(
      `document.readyState === "complete" && document.getElementById("records-genre").options.length > 1 && document.title`,
      10000,
      "the page",
    );
    record("page loads", title === "Crate Dig", `title "${title}"`);

    // 2. /state is applied: Records, every source switched on, yt-dlp found.
    await cdp.waitFor(`document.getElementById("status").textContent !== "Loading…"`, 10000, "/state");
    const applied = await cdp.eval<{ records: string | null; sounds: string | null; switches: boolean[]; ytdlp: string; recordsShown: boolean }>(`({
      records: document.getElementById("mode-records").getAttribute("aria-checked"),
      sounds: document.getElementById("mode-sounds").getAttribute("aria-checked"),
      switches: [...document.querySelectorAll("#settings .source-switch > .check input[type=checkbox]")].map((b) => b.checked),
      ytdlp: document.getElementById("ytdlp-status").textContent,
      recordsShown: !document.getElementById("records-filters").classList.contains("hidden"),
    })`);
    record(
      "/state applied: Records on, every source switched on",
      stateRequests > 0 && applied.records === "true" && applied.sounds === "false" && applied.recordsShown &&
        applied.switches.length === 9 && applied.switches.every(Boolean) && applied.ytdlp === "yt-dlp found",
      `${stateRequests} request(s); Records ${applied.records}, Sounds ${applied.sounds}; ${applied.switches.filter(Boolean).length}/${applied.switches.length} switches on; "${applied.ytdlp}"`,
    );

    // CRATE_DIG_CHECK=freesound runs only the Freesound login checks.
    if (process.env.CRATE_DIG_CHECK === "freesound") {
      await checkFreesoundLogin(cdp, record);
      stateOverride = null;
      return checks.every((c) => c.ok);
    }

    // CRATE_DIG_CHECK=crate runs only the My Crate, History strip and toast checks (quicker while working on them).
    if (process.env.CRATE_DIG_CHECK === "crate") {
      await checkCrate(cdp, record);
      stateOverride = null;
      await checkDigToast(cdp, record);
      await checkStop(cdp, record);
      stateOverride = null;
      await checkBuffering(cdp, record);
      await checkCoverFallback(cdp, record);
      await checkControls(cdp, record);
      stateOverride = null;
      await checkFocusKeys(cdp, record);
      stateOverride = null;
      return checks.every((c) => c.ok);
    }

    // 3. The first dig happens on its own (the empty panel says so: checked with the
    // digging toast). Without a Discogs token, its status says to enable additional sources, once.
    await cdp.waitFor(DIG_DONE + ` && !document.getElementById("record").classList.contains("hidden")`, 90000, "the first dig");
    const first = await shownRecord(cdp);
    const missing = [!state.settings.europeanaKey ? "Europeana" : "", !state.settings.discogsToken ? "Discogs" : ""].filter(Boolean);
    const expectedNote = missing.length ? "Enable additional sources in Settings." : "";
    // The longest status a first dig can show: one line, and everything still fits.
    const longest = `via Wikimedia Commons · 16,313 matches · Enable additional sources in Settings.`;
    const statusFits = await cdp.eval<{ fits: boolean; lines: number }>(`(() => {
      const s = document.getElementById("status");
      const before = s.textContent;
      s.textContent = ${JSON.stringify(longest)};
      const fits = s.scrollWidth <= s.clientWidth + 1 && s.scrollHeight <= s.clientHeight + 1;
      const lines = Math.round(s.getBoundingClientRect().height / parseFloat(getComputedStyle(s).lineHeight));
      window.__statusBefore = before;
      return { fits, lines };
    })()`);
    const longFit = await layoutProblems(cdp);
    await cdp.eval(`document.getElementById("status").textContent = window.__statusBefore`);
    record(
      "the longest status with the setup note fits on one line, and the dialog still fits",
      statusFits.fits && statusFits.lines === 1 && longFit.length === 0,
      `"${longest}": ${statusFits.lines} line(s)${longFit.length ? `; ${longFit.join("; ")}` : ""}`,
    );
    record(
      "the first dig says where the record came from and how many matched, and to enable additional sources when some aren't set up, naming none",
      VIA.test(first.status) && (expectedNote ? first.status.endsWith(` · ${expectedNote}`) : !/Enable additional/.test(first.status)) &&
        !/Discogs|Europeana(?! sounds)|Freesound/.test(first.status.replace(/^via [^·]+·/, "")) && first.via.startsWith(`via ${viaOf(first.status)}`),
      `status "${first.status}"; card "${first.via}"`,
    );

    // Dig ahead: the next record is dug in the background, so Dig! shows it at once.
    const aheadStart = Date.now();
    const aheadState = await cdp
      .waitFor<string>(`document.getElementById("shuffle").dataset.ahead === "ready" && "ready"`, 30000, "the dig ahead")
      .catch(async () => (await cdp!.eval<string | undefined>(`document.getElementById("shuffle").dataset.ahead`)) ?? "none");
    const aheadMs = Date.now() - aheadStart;
    const instant = await cdp.eval<{ ms: number; changed: boolean; status: string }>(`new Promise((resolve) => {
      const title = () => document.getElementById("title").textContent + "|" + ${AUDIO_SRC};
      const before = title();
      const t0 = performance.now();
      document.getElementById("shuffle").click();
      const poll = () => {
        const ms = performance.now() - t0;
        if (title() !== before || ms > 3000) {
          resolve({ ms, changed: title() !== before, status: document.getElementById("status").textContent });
        } else requestAnimationFrame(poll);
      };
      poll();
    })`);
    record(
      "dig ahead: Dig! shows the next record within 500 ms, and the setup note isn't repeated",
      aheadState === "ready" && instant.changed && instant.ms <= 500 && VIA.test(instant.status) && !/Enable additional/.test(instant.status),
      `dig ahead ${aheadState} after ${(aheadMs / 1000).toFixed(1)} s; shown ${instant.ms.toFixed(0)} ms after Dig!; status "${instant.status}"`,
    );
    await cdp.waitFor(DIG_DONE, 60000, "Dig! after the dig ahead");

    // 4. Records digs come from several sources. Every record shown must fit at 640×540.
    const digs: Shown[] = [first, await shownRecord(cdp)];
    const overlaps: string[] = [];
    const checkFit = async (label: string) => {
      const problems = await layoutProblems(cdp!);
      if (problems.length) overlaps.push(`${label}: ${problems.join("; ")}`);
    };
    await checkFit(first.via);
    for (let i = 0; i < 6; i++) {
      const got = await digOnce(cdp, `Records dig ${i + 1}`);
      digs.push(got);
      await sleep(300);
      await checkFit(`${got.via} "${got.title}"${got.detail ? " (with a detail line)" : ""}`);
    }
    const spread = new Map<string, number>();
    for (const d of digs) {
      const source = viaOf(d.status) || `error: ${d.status}`;
      spread.set(source, (spread.get(source) ?? 0) + 1);
    }
    record(
      `Records digs come from several sources (${digs.length} digs)`,
      [...spread.keys()].filter((k) => !k.startsWith("error")).length >= 3 && digs.every((d) => VIA.test(d.status) && !d.error),
      [...spread.entries()].map(([k, n]) => `${k} ×${n}`).join(", "),
    );
    for (const d of digs) console.log(`  ${d.via}: "${d.artist} – ${d.title}" (${d.details}${d.detail ? `; ${d.detail}` : ""})`);
    record(
      "each source keeps its cover look: the drawn 78 for archive.org, Europeana and Commons",
      digs.every((d) => (/Discogs/.test(d.via) ? d.video : /Freesound/.test(d.via) ? d.tile : d.disc)),
      digs.map((d) => `${viaOf(d.status)} ${d.disc ? "disc" : d.video ? "video" : d.tile ? "tile" : "?"}`).join(", "),
    );
    const detailShown = digs.some((d) => d.detail);
    record(
      `every record fits at ${WIDTH}×${HEIGHT}, including ones with a detail line (no overlap of the player bar and "In the crate")`,
      overlaps.length === 0 && detailShown,
      overlaps.length ? overlaps.join(" | ") : `${digs.length} records checked, ${digs.filter((d) => d.detail).length} with a detail line`,
    );

    // The player bar: the audio loads, and a click on the track seeks. Dig until an audio record is shown.
    for (let i = 0; i < 4 && !(await cdp.eval<string>(AUDIO_SRC)); i++) await digOnce(cdp, "an audio record");
    const seek = await cdp
      .waitFor<{ duration: number; x: number; y: number }>(
        `(() => {
          const a = document.getElementById("audio");
          if (!(a.duration > 0) || !Number.isFinite(a.duration)) return null;
          const box = document.getElementById("track").getBoundingClientRect();
          return { duration: a.duration, x: box.left + box.width / 2, y: box.top + box.height / 2 };
        })()`,
        20000,
        "the audio to load",
      )
      .catch(() => null);
    if (seek) {
      await click(cdp, seek.x, seek.y);
      const at = await cdp.eval<{ time: number; elapsed: string }>(
        `({ time: document.getElementById("audio").currentTime, elapsed: document.getElementById("elapsed").textContent })`,
      );
      const half = seek.duration / 2;
      record(
        "a click on the track seeks",
        Math.abs(at.time - half) < Math.max(3, seek.duration * 0.05),
        `${at.time.toFixed(1)} s of ${seek.duration.toFixed(1)} s, shows ${at.elapsed}`,
      );
      await cdp.eval(`document.getElementById("restart").click()`);
      await sleep(300);
      const restarted = await cdp.eval<{ time: number; paused: boolean }>(`({
        time: document.getElementById("audio").currentTime,
        paused: document.getElementById("audio").paused,
      })`);
      record("Restart jumps to the start and plays", restarted.time < 1.5 && !restarted.paused, `${restarted.time.toFixed(2)} s, ${restarted.paused ? "paused" : "playing"}`);
    } else {
      record("a click on the track seeks", false, `the audio never loaded: "${(await shownRecord(cdp)).status}"`);
    }
    const shown = await cdp.eval<{ src: string; page: string; title: string }>(`({ src: ${AUDIO_SRC}, page: document.getElementById("url").dataset.url, title: document.getElementById("title").textContent })`);

    await sleep(1200); // let the cover and fonts load
    await screenshot(cdp, `${screenshotPrefix}records.png`);

    // 5. Filters map onto each source: Decade 1950s and Genre Jazz.
    await setSelectValue(cdp, "records-decade", "1950s");
    await setSelectValue(cdp, "records-genre", "Jazz");
    const mapping: string[] = [];
    let mappingOk = true;
    const jazzVia = new Set<string>();
    for (let i = 0; i < 3; i++) {
      await settle(cdp);
      await cdp.eval(`window.__urls.length = 0`);
      // Dig ahead was dropped when the filters changed; this dig searches with the new ones.
      const got = await digOnce(cdp, `a Jazz 1950s dig ${i + 1}`);
      jazzVia.add(viaOf(got.status) || got.status);
      const urls = await cdp.eval<string[]>(`window.__urls.slice()`);
      for (const u of urls) {
        const m = jazz1950sMapped(u);
        if (!m) continue;
        mapping.push(`${m.source} ${m.ok ? "ok" : `WRONG ${u}`}`);
        if (!m.ok) mappingOk = false;
      }
      if (!VIA.test(got.status)) mappingOk = false;
    }
    record(
      "Decade 1950s and Genre Jazz map onto each source's search (exact filters where there are some, a word otherwise)",
      mappingOk && mapping.length > 0,
      `${[...new Set(mapping)].join(", ")}; records via ${[...jazzVia].join(", ")}`,
    );

    // Genre Radio digs only Old-time radio; other genres never do.
    await setSelectValue(cdp, "records-decade", "");
    await setSelectValue(cdp, "records-genre", "Radio");
    await settle(cdp);
    await cdp.eval(`window.__urls.length = 0`);
    const radio = await digOnce(cdp, "a Radio dig");
    const radioUrls = await cdp.eval<string[]>(`window.__urls.slice()`);
    record(
      "Genre Radio digs only Old-time radio",
      viaOf(radio.status) === "Old-time radio" && radioUrls.every((u) => u.includes("archive.org")) && radioUrls.some((u) => decodeURIComponent(u).includes("collection:oldtimeradio")),
      `"${radio.title}"; status "${radio.status}"; ${radioUrls.length} request(s)`,
    );
    await setSelectValue(cdp, "records-genre", "");
    record(
      "no other dig came from Old-time radio",
      ![...digs.map((d) => d.status), ...jazzVia].some((s) => /Old-time radio/.test(s)),
      [...jazzVia].join(", "),
    );

    // Additional terms: typed in the field, Enter digs (and doesn't use the record).
    const sentBefore = results.length;
    await settle(cdp);
    await cdp.eval(`document.getElementById("records-terms").focus()`);
    await setText(cdp, "records-terms", "waltz");
    await cdp.eval(`window.__urls.length = 0`);
    await key(cdp, "Enter", "Enter", 13);
    await cdp.waitFor(DIG_DONE, 90000, "the Enter dig");
    const termsUrls = await cdp.eval<string[]>(`window.__urls.map((u) => decodeURIComponent(u))`);
    const termsShown = await shownRecord(cdp);
    record(
      "Enter in Additional terms digs with the words in the source's search, and doesn't use the record",
      results.length === sentBefore && termsUrls.length > 0 && termsUrls.filter((u) => !u.includes("/metadata/") && !u.includes("/masters/")).every((u) => /waltz/.test(u)),
      `status "${termsShown.status}"; ${termsUrls.length} request(s)`,
    );
    await setText(cdp, "records-terms", "");
    await cdp.eval(`document.activeElement.blur()`);

    // 6. The mode switch: Sounds shows its own filters, and digs reach the new providers.
    await setMode(cdp, "sounds");
    await sleep(300);
    const sounds = await cdp.eval<{ checked: string | null; labels: string[]; recordsHidden: boolean }>(`({
      checked: document.getElementById("mode-sounds").getAttribute("aria-checked"),
      labels: [...document.querySelectorAll("#sounds-filters .field-label")].map((l) => l.textContent),
      recordsHidden: document.getElementById("records-filters").classList.contains("hidden"),
    })`);
    const soundsFit = await layoutProblems(cdp);
    record(
      "the mode switch shows Sounds with Additional terms, Length and Licence",
      sounds.checked === "true" && sounds.recordsHidden && isDeepStrictEqual(sounds.labels, ["Additional terms", "Length", "Licence"]) && soundsFit.length === 0,
      `${sounds.labels.join(", ")}${soundsFit.length ? `; ${soundsFit.join("; ")}` : ""}`,
    );

    // Sounds digs come from Archive sound effects, Europeana sounds (with a Europeana key) and Freesound (with a key).
    const expectedSounds = ["Archive sound effects", ...(state.settings.europeanaKey ? ["Europeana sounds"] : []), ...(state.settings.freesoundKey ? ["Freesound"] : [])];
    const soundDigs: Shown[] = [];
    const soundUrls: string[] = [];
    const soundOverlaps: string[] = [];
    let newShot = false;
    await settle(cdp);
    await cdp.eval(`window.__urls.length = 0`);
    for (let i = 0; i < 14; i++) {
      const got = await digOnce(cdp, `Sounds dig ${i + 1}`);
      soundDigs.push(got);
      await sleep(300);
      const problems = await layoutProblems(cdp);
      if (problems.length) soundOverlaps.push(`${got.via} "${got.title}": ${problems.join("; ")}`);
      const via = viaOf(got.status);
      if (!newShot && via === (state.settings.europeanaKey ? "Europeana sounds" : "Archive sound effects")) {
        await sleep(1200); // the cover
        await screenshot(cdp, `${screenshotPrefix}sounds-new.png`);
        newShot = true;
      }
      const seen = new Set(soundDigs.map((d) => viaOf(d.status)));
      if (i >= 5 && expectedSounds.every((s) => seen.has(s))) break;
    }
    soundUrls.push(...(await cdp.eval<string[]>(`window.__urls.map((u) => decodeURIComponent(u))`)));
    // The card's via badge names the provider even when the status shows a preview error instead.
    const PREVIEW_ERROR = "Couldn't play this record's audio. Dig again.";
    const soundSpread = new Map<string, number>();
    for (const d of soundDigs) {
      const source = d.status === PREVIEW_ERROR ? d.via.replace(/^via /, "") : viaOf(d.status) || `error: ${d.status}`;
      soundSpread.set(source, (soundSpread.get(source) ?? 0) + 1);
    }
    for (const d of soundDigs) console.log(`  ${d.via}: "${d.artist} – ${d.title}" (${d.details}${d.detail ? `; ${d.detail}` : ""})${d.status === PREVIEW_ERROR ? ` PREVIEW FAILED ${d.src}` : ""}`);
    const previewFailed = soundDigs.filter((d) => d.status === PREVIEW_ERROR);
    record(
      `Sounds digs reach ${expectedSounds.join(", ")} (${soundDigs.length} digs)`,
      expectedSounds.every((s) => soundSpread.has(s)) && soundDigs.every((d) => d.status === PREVIEW_ERROR || (VIA.test(d.status) && !d.error)) && newShot,
      [...soundSpread.entries()].map(([k, n]) => `${k} ×${n}`).join(", ") +
        (previewFailed.length ? `; preview failed for ${previewFailed.map((d) => `${d.via} "${d.title}"`).join(", ")}` : ""),
    );
    const sfxSearches = soundUrls.filter((u) => u.includes("archive.org/advancedsearch"));
    const euSearches = soundUrls.filter((u) => u.includes("api.europeana.eu"));
    record(
      "Archive sound effects searches the sound effects and field recordings; Europeana sounds keeps to its nature and soundscape providers",
      sfxSearches.length > 0 && sfxSearches.every((u) => u.includes('subject:"field recording"') && u.includes("-collection:frameworkradio")) &&
        (!state.settings.europeanaKey ||
          (euSearches.length > 0 && euSearches.every((u) => u.includes('DATA_PROVIDER:"Naturalis Biodiversity Center"') && !u.includes("theme=music")))),
      `${sfxSearches.length} archive.org and ${euSearches.length} Europeana search(es)` +
        [...sfxSearches.filter((u) => !u.includes('subject:"field recording"') || !u.includes("-collection:frameworkradio")),
          ...euSearches.filter((u) => !u.includes('DATA_PROVIDER:"Naturalis Biodiversity Center"') || u.includes("theme=music"))]
          .slice(0, 3).map((u) => `; off: ${u.replace(/wskey=[^&]+/, "wskey=…")}`).join(""),
    );
    record(
      `every Sounds record fits at ${WIDTH}×${HEIGHT}, and the new providers show the drawn record`,
      soundOverlaps.length === 0 && soundDigs.filter((d) => /Archive sound effects|Europeana sounds/.test(d.via)).every((d) => d.disc),
      soundOverlaps.length ? soundOverlaps.join(" | ") : `${soundDigs.length} records checked`,
    );

    // Public domain & CC0 only: Archive sound effects keeps to it with its licence filter; Europeana sounds sits out.
    await setSelectValue(cdp, "sounds-license", "pd");
    await settle(cdp);
    await cdp.eval(`window.__urls.length = 0`);
    const pdDigs: Shown[] = [];
    for (let i = 0; i < 4; i++) pdDigs.push(await digOnce(cdp, `a public domain Sounds dig ${i + 1}`));
    const pdUrls = await cdp.eval<string[]>(`window.__urls.map((u) => decodeURIComponent(u))`);
    record(
      "with Public domain & CC0 only, Europeana sounds sits out and Archive sound effects keeps to CC0 and the Public Domain Mark",
      pdDigs.every((d) => /^via (Archive sound effects|Freesound) /.test(d.status) && (!/Archive sound effects/.test(d.via) || /CC0|Public Domain Mark/.test(d.detail))) &&
        !pdUrls.some((u) => u.includes("api.europeana.eu")) &&
        pdUrls.filter((u) => u.includes("advancedsearch")).every((u) => u.includes("licenseurl:(*publicdomain\\/zero* OR *publicdomain\\/mark*)")),
      pdDigs.map((d) => `${viaOf(d.status) || d.status} (${d.detail})`).join(", "),
    );

    // Length up to 30 s: only Freesound can keep to it.
    await setSelectValue(cdp, "sounds-license", "");
    await setSelectValue(cdp, "sounds-length", "30");
    await settle(cdp);
    await cdp.eval(`window.__urls.length = 0`);
    const short = await digOnce(cdp, "a short Sounds dig");
    const shortUrls = await cdp.eval<string[]>(`window.__urls.slice()`);
    record(
      "with Length up to 30 s, Archive sound effects and Europeana sounds sit out",
      state.settings.freesoundKey
        ? viaOf(short.status) === "Freesound" && shortUrls.every((u) => u.includes("freesound.org"))
        : short.error && short.status === "No Sounds provider can dig with these filters. Try removing one." && shortUrls.length === 0,
      `status "${short.status}"; ${shortUrls.length} request(s)`,
    );
    await setSelectValue(cdp, "sounds-length", "");
    await settle(cdp);

    if (!state.settings.freesoundKey) {
      // Freesound alone, without a key: its setup steps.
      await cdp.eval(`document.getElementById("settings-button").click()`);
      await setSwitch(cdp, "archivesfx", false);
      await setSwitch(cdp, "europeanasounds", false);
      await cdp.eval(`document.getElementById("settings-done").click()`);
      const setup = await setupState(cdp);
      const setupLayout = await cdp.eval<{ buttonBeside: boolean; lines: string[] }>(`(() => {
        const lead = document.getElementById("setup-lead").getBoundingClientRect();
        const button = document.getElementById("setup-settings").getBoundingClientRect();
        return {
          buttonBeside: Math.abs((button.top + button.bottom) / 2 - (lead.top + lead.bottom) / 2) < 8 && button.left > lead.left,
          lines: [...document.querySelectorAll("#setup-steps li")].map((li) => li.textContent),
        };
      })()`);
      record(
        "Sounds with only Freesound on and no Freesound login or key: Open Settings next to the heading, and one short line for Freesound",
        setup.lead === "To dig in Sounds, set up a provider" && isDeepStrictEqual(setupLayout.lines, ["Freesound: log in or add a key"]) &&
          setupLayout.buttonBeside && setup.shuffle && setup.use,
        `"${setup.lead}"; lines ${JSON.stringify(setupLayout.lines)}; Open Settings beside the heading ${setupLayout.buttonBeside}`,
      );
      await screenshot(cdp, `${screenshotPrefix}sounds.png`);
      await screenshot(cdp, `${screenshotPrefix}setup.png`);
      // Open Settings opens Settings at Freesound's login.
      await cdp.eval(`document.getElementById("setup-settings").click()`);
      await sleep(200);
      const fsSettings = await cdp.eval<{ open: boolean; focus: string; hint: string; guideOpen: boolean }>(`({
        open: !document.getElementById("settings").classList.contains("hidden"),
        focus: document.activeElement.id,
        hint: document.querySelector("#fs-loggedout .hint").textContent,
        guideOpen: document.getElementById("guide-freesound-key").open,
      })`);
      record(
        "Open Settings goes to Freesound's login, which says why to log in; the key steps stay folded",
        fsSettings.open && fsSettings.focus === "fs-login" && fsSettings.hint === "Needed for Freesound. Logged in, you also get the original files." && !fsSettings.guideOpen,
        `focus #${fsSettings.focus}; hint "${fsSettings.hint}"; steps open ${fsSettings.guideOpen}`,
      );
      await cdp.eval(`document.getElementById("source-freesound").closest(".source-switch").scrollIntoView({ block: "start" })`);
      await sleep(200);
      await screenshot(cdp, `${screenshotPrefix}settings-freesound.png`);
      // The folded steps open, and their copy chip copies the address and shows the toast above Settings.
      await cdp.eval(`document.querySelector("#guide-freesound-key summary").click()`);
      const stepsCopy = await clickToCopy(cdp, "#guide-freesound-key .copy-chip");
      record(
        "How to get a key › opens the steps, and their chip copies its address and shows the toast",
        stepsCopy.copied === "https://freesound.org/" && stepsCopy.toast === "Link copied" && stepsCopy.toastShown,
        `copied "${stepsCopy.copied}"; toast "${stepsCopy.toast}", shown ${stepsCopy.toastShown}`,
      );
      await sleep(2000);
      await cdp.eval(`window.__copyFails = true`);
      const failed = await clickToCopy(cdp, "#guide-freesound-key .copy-chip");
      await cdp.eval(`window.__copyFails = false; window.getSelection().removeAllRanges(); document.getElementById("guide-freesound-key").open = false`);
      record(
        "a chip that can't copy selects its address and the toast says press ⌘C",
        failed.copied === "" && failed.selected === "freesound.org" && failed.toast === "Couldn't copy: press ⌘C" && failed.toastShown,
        `selected "${failed.selected}"; toast "${failed.toast}"`,
      );
      await sleep(2000);
      await setSwitch(cdp, "archivesfx", true);
      await setSwitch(cdp, "europeanasounds", true);
      await cdp.eval(`document.getElementById("settings-done").click()`);
    } else {
      await screenshot(cdp, `${screenshotPrefix}sounds.png`);
    }
    await setMode(cdp, "records");
    await sleep(300);
    const backToRecords = await cdp.eval<boolean>(`!document.getElementById("record").classList.contains("hidden") && document.getElementById("setup").classList.contains("hidden")`);
    record("switching back to Records shows the record again", backToRecords);

    // 7. Settings: the source switches, with setup steps under sources that need them.
    await cdp.eval(`document.getElementById("settings-button").click()`);
    await sleep(200);
    const panel = await cdp.eval<{ records: string[]; sounds: string[]; discogsSteps: boolean; europeanaSteps: boolean; freesoundSteps: boolean; inert: boolean; wide: boolean; headings: string[] }>(`(() => {
      const names = (id) => [...document.querySelectorAll("#" + id + " .source-switch > .check")].map((l) => l.textContent.replace(/\\s+/g, " ").trim());
      const visible = (id) => { const el = document.getElementById(id); return !el.classList.contains("hidden") && el.offsetParent !== null; };
      const s = document.getElementById("settings");
      return {
        records: names("sources-records"),
        sounds: names("sources-sounds"),
        discogsSteps: visible("guide-discogs-token"),
        europeanaSteps: visible("guide-europeana-key"),
        freesoundSteps: visible("guide-freesound-key"),
        inert: document.getElementById("mode-switch").inert,
        wide: s.scrollWidth > s.clientWidth,
        headings: [document.querySelector("#settings .settings-section").textContent, ...[...document.querySelectorAll("#settings .settings-group > .field-label")].map((l) => l.textContent)],
      };
    })()`);
    record(
      "Settings lists the provider switches under Providers, in Records and Sounds",
      panel.records.length === 6 && panel.records[0].startsWith("Archive 78s") && panel.records[5] === "Old-time radio (only with Genre: Radio)" &&
        panel.sounds.length === 3 && panel.sounds[0].startsWith("Freesound") && panel.sounds[1].startsWith("Archive sound effects") &&
        panel.sounds[2].startsWith("Europeana sounds") && panel.inert && !panel.wide &&
        isDeepStrictEqual(panel.headings, ["Providers", "Records", "Sounds"]),
      `${panel.headings.join(" › ")}. Records: ${panel.records.join("; ")}. Sounds: ${panel.sounds.join("; ")}`,
    );
    record(
      "a source that isn't set up shows its setup steps under its switch",
      panel.discogsSteps === !state.settings.discogsToken && panel.europeanaSteps === !state.settings.europeanaKey && panel.freesoundSteps === !state.settings.freesoundKey,
      `Discogs steps ${panel.discogsSteps}, Europeana ${panel.europeanaSteps}, Freesound ${panel.freesoundSteps}`,
    );
    // One Europeana key field, for both Europeana switches: it shows when either is on.
    const europeanaKey = async () =>
      cdp!.eval<{ fields: number; shown: boolean; note: boolean }>(`({
        fields: document.querySelectorAll("#settings input[id^='europeana-key']").length,
        shown: document.getElementById("europeana-key").offsetParent !== null,
        note: document.getElementById("europeana-key-note").offsetParent !== null,
      })`);
    const bothOn = await europeanaKey();
    await setSwitch(cdp, "europeana", false);
    const soundsOnly = await europeanaKey();
    await setSwitch(cdp, "europeanasounds", false);
    const neither = await europeanaKey();
    await setSwitch(cdp, "europeana", true);
    await setSwitch(cdp, "europeanasounds", true);
    record(
      "Settings has one Europeana key field, shown while either Europeana switch is on",
      bothOn.fields === 1 && bothOn.shown && bothOn.note && soundsOnly.shown && !neither.shown,
      `${bothOn.fields} field(s); both on ${bothOn.shown}, Europeana sounds only ${soundsOnly.shown}, neither ${neither.shown}`,
    );
    // Every step list is folded behind its "How to …" disclosure, closed.
    const folded = await cdp.eval<{ guides: number; closed: boolean; summaries: string[] }>(`(() => {
      const guides = [...document.querySelectorAll("#settings .guide")];
      return { guides: guides.length, closed: guides.every((g) => g.tagName === "DETAILS" && !g.open), summaries: guides.map((g) => g.querySelector("summary").textContent) };
    })()`);
    record(
      "each provider's steps are folded behind a closed How to … disclosure under its field",
      folded.guides === 4 && folded.closed && folded.summaries.every((t) => /^How to (get a key|get a token|install yt-dlp) ›$/.test(t)),
      folded.summaries.join("; "),
    );
    // A chip inside Settings shows the toast above the panel.
    if (!state.settings.discogsToken) {
      const index = await cdp.eval<number>(`[...document.querySelectorAll("#settings .copy-chip")].findIndex((a) => a.dataset.url === "https://www.discogs.com/settings/developers")`);
      const inSettings = await clickToCopy(cdp, "#settings .copy-chip", index);
      record(
        "a chip in Settings copies its address and shows the toast above the panel",
        inSettings.copied === "https://www.discogs.com/settings/developers" && inSettings.toast === "Link copied" && inSettings.toastShown,
        `copied "${inSettings.copied}"; toast shown above Settings ${inSettings.toastShown}`,
      );
      await sleep(2000);
    }
    await cdp.eval(`document.querySelector("#settings .settings-section").scrollIntoView({ block: "start" })`);
    await sleep(300);
    await screenshot(cdp, `${screenshotPrefix}settings-sources.png`);
    await cdp.eval(`document.getElementById("settings").scrollTop = 0`);
    await sleep(200);
    await screenshot(cdp, `${screenshotPrefix}settings-top.png`);

    // Switches decide which sources dig: only Wikimedia Commons on gives only Commons records.
    for (const source of ["archive78", "netlabels", "europeana", "discogs", "radio"]) await setSwitch(cdp, source, false);
    await cdp.eval(`document.getElementById("settings-done").click()`);
    const onlyCommons: string[] = [];
    for (let i = 0; i < 2; i++) onlyCommons.push(viaOf((await digOnce(cdp, `a Commons-only dig ${i + 1}`)).status) || "error");
    record("with only Wikimedia Commons switched on, digs come only from it", onlyCommons.every((v) => v === "Wikimedia Commons"), onlyCommons.join(", "));
    // Every Records source off: the setup panel says so and Dig! is off.
    await cdp.eval(`document.getElementById("settings-button").click()`);
    await setSwitch(cdp, "wikimedia", false);
    await cdp.eval(`document.getElementById("settings-done").click()`);
    const allOff = await setupState(cdp);
    record(
      "with every Records source off, the panel says so and Dig! is off",
      allOff.lead === "Every Records provider is off" && allOff.text.includes("Turn one on in Settings") && allOff.shuffle,
      `"${allOff.lead}: ${allOff.text}"`,
    );
    await cdp.eval(`document.getElementById("settings-button").click()`);
    for (const source of ["archive78", "netlabels", "europeana", "discogs", "wikimedia", "radio"]) await setSwitch(cdp, source, true);
    // Escape closes Settings first, without closing the dialog.
    await key(cdp, "Escape", "Escape", 27);
    const closedSettings = await cdp.eval<boolean>(`document.getElementById("settings").classList.contains("hidden")`);
    record("Escape closes Settings first", closedSettings && results.length === 0, `closed ${closedSettings}, ${results.length} result(s)`);

    // Auto-play off: a new record loads paused at 0; P plays and pauses.
    await cdp.eval(`document.getElementById("settings-button").click(); document.getElementById("autoplay").click(); document.getElementById("settings-done").click()`);
    let quiet = await digOnce(cdp, "a dig with auto-play off");
    for (let i = 0; i < 4 && !quiet.src; i++) quiet = await digOnce(cdp, "an audio dig with auto-play off");
    await sleep(800);
    const paused = await cdp.eval<{ paused: boolean; time: number }>(`({ paused: document.getElementById("audio").paused, time: document.getElementById("audio").currentTime })`);
    record("with auto-play off, a new record stays paused at 0", Boolean(quiet.src) && paused.paused && paused.time === 0, `${quiet.via}; ${paused.paused ? "paused" : "playing"} at ${paused.time}`);
    await cdp.eval(`document.activeElement && document.activeElement.blur()`);
    await key(cdp, "p", "KeyP", 80);
    await sleep(300);
    const afterP = await cdp.eval<boolean>(`!document.getElementById("audio").paused`);
    await key(cdp, "p", "KeyP", 80);
    const afterPP = await cdp.eval<boolean>(`document.getElementById("audio").paused`);
    record("P plays and pauses", afterP && afterPP, `playing after P: ${afterP}; paused after P again: ${afterPP}`);

    // Back to the record shown before the filters were tried.
    for (let i = 0; i < 60; i++) {
      const now = await cdp.eval<string>(`document.getElementById("title").textContent + "|" + ${AUDIO_SRC}`);
      if (now === `${shown.title}|${shown.src}`) break;
      await cdp.eval(`document.getElementById("back").click()`);
      await sleep(150);
    }
    const recordLink = await clickToCopy(cdp, "#url");
    record(
      "Back returns to an earlier record; its address chip copies its page link",
      recordLink.copied === shown.page && recordLink.toast === "Link copied",
      `copied "${recordLink.copied}"`,
    );

    // Use This posts a valid DialogResult with the new settings.
    const before = results.length;
    const arrived = new Promise<void>((resolve) => waiters.push(resolve));
    await cdp.eval(`document.getElementById("use").click()`);
    await Promise.race([arrived, sleep(5000)]);
    const message = results[before] as { method?: string; params?: unknown[] } | undefined;
    const value = typeof message?.params?.[0] === "string" ? (message.params[0] as string) : "";
    const parsed: DialogResult = parseDialogResult(value, defaultSettings());
    const raw = value ? JSON.parse(value) : null;
    record(
      "Use This posts a valid DialogResult with the mode, filters and source switches",
      message?.method === "close_and_send" && parsed.action === "use" && isDeepStrictEqual(parsed, raw) &&
        parsed.settings.mode === "records" && parsed.settings.autoplay === false && Object.values(parsed.settings.sources).every(Boolean),
      message ? `${message.method}, action ${parsed.action}, mode ${parsed.settings.mode}, ${parsed.history.length} in history` : "nothing arrived",
    );

    // The History strip scrolls sideways, and Clear empties it after asking (Clear?).
    const strip = await cdp.eval<{ chips: number; scrolls: boolean; asked: string; afterOne: number; afterClear: number }>(`(() => {
      const strip = document.getElementById("history");
      const chips = strip.querySelectorAll(".chip").length;
      strip.style.width = "120px";
      const scrolls = strip.scrollWidth > strip.clientWidth;
      strip.style.width = "";
      document.getElementById("clear-history").click();
      const asked = document.getElementById("clear-history").textContent;
      const afterOne = strip.querySelectorAll(".chip").length;
      document.getElementById("clear-history").click();
      return { chips, scrolls, asked, afterOne, afterClear: strip.querySelectorAll(".chip").length };
    })()`);
    record(
      "the History strip scrolls, and Clear asks (Clear?) before it empties it",
      strip.chips > 0 && strip.scrolls && strip.asked === "Clear?" && strip.afterOne === strip.chips && strip.afterClear === 0,
      `${strip.chips} chips; first click "${strip.asked}", ${strip.afterOne} left; after the second ${strip.afterClear}`,
    );

    // 8. A Discogs record (made up; no token needed): the YouTube bar under the video, "via Discogs", and it fits.
    const fake = {
      source: "discogs" as const,
      id: "1",
      artist: "Test Artist",
      title: "A Test Record With a Long Enough Title to Wrap",
      year: "1977",
      label: "Test Label",
      country: "US",
      detail: "Electronic · Test",
      pageUrl: "https://www.discogs.com/master/1",
      youtubeId: "jNQXAC9IVRw",
    };
    stateOverride = { settings: { ...defaultSettings(), discogsToken: "placeholder" }, history: [fake], saved: [], used: [], ytDlpFound: true, platform: "mac" };
    await cdp.send("Page.reload", { ignoreCache: true });
    await cdp.waitFor(`document.readyState === "complete" && !document.getElementById("record").classList.contains("hidden") && document.getElementById("title").textContent`, 10000, "the Discogs record");
    const bar = await cdp.eval<{ shown: boolean; via: string; buttons: string[]; overlap: boolean }>(`(() => ({
      shown: !document.getElementById("yt-bar").classList.contains("hidden"),
      via: document.getElementById("via").textContent,
      buttons: ["yt-play", "yt-restart"].map((id) => document.getElementById(id).getAttribute("aria-label")),
      overlap: !document.getElementById("player").classList.contains("hidden"),
    }))()`);
    const discogsFit = await layoutProblems(cdp);
    record(
      "a Discogs record shows play and restart under the video, says via Discogs · YouTube, and fits",
      bar.shown && !bar.overlap && bar.via === "via Discogs · YouTube" && isDeepStrictEqual(bar.buttons, ["Play", "Restart"]) && discogsFit.length === 0,
      `${bar.via}; buttons ${bar.buttons.join(", ")}${discogsFit.length ? `; ${discogsFit.join("; ")}` : ""}`,
    );

    // 9 and 10. Saved and Used, in My Crate; the History strip; the digging toast.
    await checkCrate(cdp, record);
    stateOverride = null;
    await checkDigToast(cdp, record);
    await checkStop(cdp, record);
    stateOverride = null;
    await checkBuffering(cdp, record);
    await checkCoverFallback(cdp, record);
    stateOverride = null;
    await checkFocusKeys(cdp, record);
    stateOverride = null;

    // 11. Windows, without yt-dlp or ffmpeg, Discogs the only Records source on: the steps say winget, not Homebrew.
    for (const platform of ["windows", "mac"] as const) {
      const only = Object.fromEntries(Object.keys(defaultSettings().sources).map((s) => [s, s === "discogs"]));
      stateOverride = {
        settings: { ...defaultSettings(), sources: only as never, discogsToken: "placeholder" },
        history: [],
        saved: [],
        used: [],
        ytDlpFound: false,
        ffmpegFound: false,
        platform,
      };
      await cdp.send("Page.reload", { ignoreCache: true });
      await cdp.waitFor(
        `document.readyState === "complete" && document.getElementById("status").textContent !== "Loading…" && !document.getElementById("setup").classList.contains("hidden")`,
        10000,
        `the ${platform} setup steps`,
      );
      const steps = await setupState(cdp);
      const more = await cdp.eval<{ guide: string; wav: string }>(`({
        guide: document.querySelector("#guide-ytdlp ol").textContent,
        wav: document.getElementById("wav-hint").textContent,
      })`);
      const all = `${steps.text} ${more.guide} ${more.wav}`;
      const ok =
        platform === "windows"
          ? more.guide.includes("winget install yt-dlp.yt-dlp") && more.guide.includes("restart Live") && more.wav.includes("winget install Gyan.FFmpeg") && !/brew/i.test(all)
          : more.guide.includes("brew install yt-dlp") && more.wav.includes("brew install ffmpeg") && !/winget/.test(all);
      record(
        `with only Discogs on and no yt-dlp, the setup panel says so in one line, and Settings names the ${platform === "windows" ? "winget" : "Homebrew"} commands on ${platform}`,
        ok && steps.lead === "To dig in Records, set up a provider" && steps.text === "Discogs: install yt-dlp" && steps.shuffle && steps.use,
        `"${steps.lead}": "${steps.text}"; Settings: "${more.guide.slice(0, 90)}…"`,
      );
    }
    stateOverride = null;

    // 12. Logging in with Freesound, against a stubbed token endpoint and /me/.
    await checkFreesoundLogin(cdp, record);
    stateOverride = null;
  } catch (error) {
    record("headless check", false, error instanceof Error ? error.message : String(error));
  } finally {
    cdp?.close();
    proc.kill();
    await sleep(300);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return checks.every((c) => c.ok);
}

/** Settings for Sounds with only Freesound on, and no key. */
function freesoundOnlyState(extra: Partial<DialogState["settings"]> = {}): DialogState {
  const sources = Object.fromEntries(Object.keys(defaultSettings().sources).map((s) => [s, s === "freesound"]));
  return {
    settings: { ...defaultSettings(), mode: "sounds", sources: sources as never, ...extra },
    history: [],
    saved: [],
    used: [],
    ytDlpFound: true,
    ffmpegFound: true,
    platform: "mac",
  };
}

/**
 * Answers Freesound's token endpoint, /me/ and search in the page: code GOOD gives tokens,
 * any other code 400; refresh token TESTREFRESH gives new tokens; search gives one sound
 * whose preview is the test WAV. Requests are in window.__requests.
 */
const FREESOUND_MOCK = `(() => {
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  window.__mock = (url, init) => {
    if (url.startsWith("https://freesound.org/apiv2/oauth2/access_token/")) {
      const form = new URLSearchParams(init?.body ?? "");
      if (form.get("grant_type") === "authorization_code" && form.get("code") === "GOOD") {
        return json(200, { access_token: "TESTACCESS", refresh_token: "TESTREFRESH", expires_in: 86400, scope: "read" });
      }
      if (form.get("grant_type") === "refresh_token" && form.get("refresh_token") === "TESTREFRESH") {
        return json(200, { access_token: "TESTACCESS2", refresh_token: "TESTREFRESH2", expires_in: 86400, scope: "read" });
      }
      // A slow refresh, still running when the dialog closes.
      if (form.get("grant_type") === "refresh_token" && form.get("refresh_token") === "SLOWREFRESH") {
        return new Promise((resolve) => setTimeout(() => resolve(json(200, { access_token: "TESTACCESS3", refresh_token: "TESTREFRESH3", expires_in: 86400, scope: "read" })), 1200));
      }
      return json(400, { error: "invalid_grant" });
    }
    if (url.startsWith("https://freesound.org/apiv2/me/")) {
      return (init?.headers?.Authorization ?? "").startsWith("Bearer ") ? json(200, { username: "crate_tester" }) : json(401, {});
    }
    if (url.startsWith("https://freesound.org/apiv2/search/text/")) {
      return json(200, { count: 1, results: [{ id: 4242, name: "Test kick.wav", username: "crate_tester", license: "http://creativecommons.org/publicdomain/zero/1.0/",
        duration: 1, type: "wav", filesize: 1000, url: "https://freesound.org/people/crate_tester/sounds/4242/", tags: [],
        previews: { "preview-hq-mp3": location.origin + "/__test.wav" }, images: {} }] });
    }
    return null;
  };
})()`;

/**
 * Freesound's login: the login link (S256, Freesound's redirect page) and its copy chip,
 * Escape back to the button, a refused code, a good code against a stubbed token endpoint
 * and /me/ ("Logged in as"), Bearer instead of token= for search, a refresh when the login
 * is about to expire, Log out, and the fit at 640×540.
 */
async function checkFreesoundLogin(cdp: Cdp, record: Check): Promise<void> {
  // The mock goes in before the page's script, since a dig starts as soon as the page loads.
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FREESOUND_MOCK });
  stateOverride = freesoundOnlyState();
  await cdp.eval(`window.__old = true`);
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor(`!window.__old && document.readyState === "complete" && document.getElementById("status").textContent !== "Loading…"`, 10000, "the Freesound-only page");

  const setup = await setupState(cdp);
  record(
    "with only Freesound on and no login or key, the setup panel says to log in or add a key",
    setup.text === "Freesound: log in or add a key" && setup.shuffle,
    `"${setup.text}"`,
  );

  await cdp.eval(`document.getElementById("setup-settings").click()`);
  await sleep(200);
  const shown = (id: string) => `(!document.getElementById("${id}").classList.contains("hidden") && document.getElementById("${id}").offsetParent !== null)`;
  const before = await cdp.eval<{ button: boolean; steps: boolean; key: boolean; loggedIn: boolean; focused: string }>(`({
    button: ${shown("fs-login")}, steps: ${shown("fs-login-steps")}, key: ${shown("fs-key-block")}, loggedIn: ${shown("fs-loggedin")},
    focused: document.activeElement?.id ?? "",
  })`);
  record(
    "Settings shows Log in with Freesound, then Or use an API key, and focuses the login button",
    before.button && !before.steps && before.key && !before.loggedIn && before.focused === "fs-login",
    JSON.stringify(before),
  );

  await cdp.eval(`document.getElementById("fs-login").click()`);
  await cdp.waitFor(`document.querySelector("#fs-login-link .copy-chip")`, 5000, "the login link");
  const link = await cdp.eval<{ url: string; steps: string; button: boolean; focused: string }>(`({
    url: document.querySelector("#fs-login-link .copy-chip").dataset.url,
    steps: document.querySelector("#fs-login-steps ol").textContent.replace(/\\s+/g, " ").trim(),
    button: ${shown("fs-login")},
    focused: document.activeElement?.id ?? "",
  })`);
  const u = new URL(link.url);
  const q = Object.fromEntries(u.searchParams);
  record(
    "Log in with Freesound shows the two steps with a login link: S256, the client ID and Freesound's redirect page",
    u.origin === "https://freesound.org" && u.pathname === "/apiv2/oauth2/authorize/" && q.response_type === "code" && q.client_id === "xW6yVvbN9l4WM2bAqWG6" &&
      q.redirect_uri === "https://www.freesound.org/home/app_permissions/permission_granted/" && q.code_challenge_method === "S256" &&
      /^[A-Za-z0-9_-]{43}$/.test(q.code_challenge) && Boolean(q.state) && q.scope === "read" &&
      link.steps.startsWith("Copy this login link and open it in your browser:") && link.steps.includes("Log in, choose “Authorize”, then paste the code Freesound shows") &&
      !link.button && link.focused === "fs-code",
    `${link.url.slice(0, 90)}…; steps "${link.steps.slice(0, 60)}…"; focus ${link.focused}`,
  );
  const copy = await clickToCopy(cdp, "#fs-login-link .copy-chip");
  record("the login link's chip copies the whole link and shows the toast", copy.copied === link.url && copy.toast === "Link copied" && copy.toastShown, `toast "${copy.toast}"`);
  await sleep(2000);

  const fit = await cdp.eval<string[]>(`(() => {
    const problems = [];
    const s = document.getElementById("settings");
    if (s.scrollWidth > s.clientWidth) problems.push("Settings scrolls sideways");
    const panel = s.getBoundingClientRect();
    for (const sel of ["#fs-login-steps", "#fs-login-link .copy-chip", "#fs-code", "#fs-code-submit", "#fs-login-cancel", "#fs-key-block"]) {
      const b = document.querySelector(sel).getBoundingClientRect();
      if (b.right > panel.right - 1 || b.left < panel.left) problems.push(sel + " sticks out");
    }
    return problems;
  })()`);
  record("the login steps fit Settings at 640×540", fit.length === 0, fit.join("; ") || `${WIDTH}×${HEIGHT}`);
  await cdp.eval(`document.getElementById("fs-loggedout").scrollIntoView({ block: "start" })`);
  await sleep(200);
  await screenshot(cdp, `${screenshotPrefix}freesound-login.png`);

  // Escape goes back to the button without closing Settings or the dialog.
  const resultsBefore = results.length;
  await cdp.eval(`document.getElementById("fs-code").focus()`);
  await key(cdp, "Escape", "Escape", 27);
  const escaped = await cdp.eval<{ settings: boolean; steps: boolean; button: boolean }>(`({
    settings: !document.getElementById("settings").classList.contains("hidden"), steps: ${shown("fs-login-steps")}, button: ${shown("fs-login")},
  })`);
  record("Escape in the login steps goes back to the button and keeps Settings open", escaped.settings && !escaped.steps && escaped.button && results.length === resultsBefore, JSON.stringify(escaped));

  // A refused code: the message, and a new link.
  await cdp.eval(`document.getElementById("fs-login").click()`);
  await cdp.waitFor(`document.querySelector("#fs-login-link .copy-chip")`, 5000, "the login link again");
  const firstUrl = await cdp.eval<string>(`document.querySelector("#fs-login-link .copy-chip").dataset.url`);
  await setText(cdp, "fs-code", "BAD");
  await cdp.eval(`document.getElementById("fs-code-submit").click()`);
  await cdp.waitFor(`document.getElementById("fs-login-message").textContent.includes("didn't accept")`, 5000, "the refused-code message");
  const refused = await cdp.eval<{ message: string; url: string; bad: boolean }>(`({
    message: document.getElementById("fs-login-message").textContent, url: document.querySelector("#fs-login-link .copy-chip").dataset.url,
    bad: document.getElementById("fs-login-message").classList.contains("bad"),
  })`);
  record(
    "a refused code says so plainly and makes a new login link",
    refused.message === "Freesound didn't accept that code. Copy a new login link and try again." && refused.bad && refused.url !== firstUrl,
    `"${refused.message}"`,
  );

  // A good code (pasted as the whole address): tokens, then /me/, then "Logged in as".
  const challenge = new URL(refused.url).searchParams.get("code_challenge");
  await cdp.eval(`window.__requests = []`);
  await setText(cdp, "fs-code", "https://www.freesound.org/home/app_permissions/permission_granted/?code=GOOD");
  await key(cdp, "Enter", "Enter", 13);
  await cdp.waitFor(shown("fs-loggedin"), 5000, "Logged in as");
  const loggedIn = await cdp.eval<{ user: string; key: boolean; originals: boolean; token: { body: string; type: string }; me: string; verifierOk: boolean }>(`(async () => {
    const token = window.__requests.find((r) => r.url.includes("/oauth2/access_token/"));
    const me = window.__requests.find((r) => r.url.includes("/apiv2/me/"));
    const verifier = new URLSearchParams(token.body).get("code_verifier");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const b64 = btoa(String.fromCharCode(...digest)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
    return {
      user: document.getElementById("fs-user").textContent, key: ${shown("fs-key-block")}, originals: document.getElementById("fs-originals").checked,
      token: { body: token.body, type: token.headers["Content-Type"] }, me: me.headers.Authorization ?? "",
      verifierOk: b64 === ${JSON.stringify(challenge)},
    };
  })()`);
  const form = Object.fromEntries(new URLSearchParams(loggedIn.token.body));
  record(
    "a good code logs in: the token request has the code, verifier and redirect, /me/ gets the Bearer token, and Settings says Logged in as",
    loggedIn.user === "Logged in as crate_tester" && !loggedIn.key && loggedIn.originals && loggedIn.verifierOk && loggedIn.me === "Bearer TESTACCESS" &&
      loggedIn.token.type === "application/x-www-form-urlencoded" && form.grant_type === "authorization_code" && form.code === "GOOD" &&
      form.client_id === "xW6yVvbN9l4WM2bAqWG6" && form.redirect_uri === "https://www.freesound.org/home/app_permissions/permission_granted/" && !("client_secret" in form),
    `"${loggedIn.user}"; key field shown ${loggedIn.key}; verifier matches challenge ${loggedIn.verifierOk}; /me/ "${loggedIn.me}"`,
  );
  await cdp.eval(`document.getElementById("fs-loggedin").scrollIntoView({ block: "start" })`);
  await sleep(200);
  await screenshot(cdp, `${screenshotPrefix}freesound-loggedin.png`);

  // Search uses the Bearer header, not token=.
  await cdp.eval(`document.getElementById("settings-done").click()`);
  await cdp.eval(`window.__requests = []`);
  const dug = await digOnce(cdp, "a Freesound dig while logged in");
  const searches = await cdp.eval<{ url: string; auth: string }[]>(`window.__requests.filter((r) => r.url.includes("/apiv2/search/text/")).map((r) => ({ url: r.url, auth: r.headers.Authorization ?? "" }))`);
  record(
    "after login, Freesound search sends the Bearer token and no token= parameter",
    searches.length > 0 && searches.every((r) => r.auth === "Bearer TESTACCESS" && !/[?&]token=/.test(r.url)) && dug.title === "Test kick",
    `${searches.length} search(es); "${dug.title}" ${dug.status}`,
  );

  // The login travels in the result, and Log out clears it.
  await cdp.eval(`document.getElementById("settings-button").click()`);
  await sleep(200);
  await cdp.eval(`document.getElementById("fs-logout").click()`);
  const out = await cdp.eval<{ button: boolean; key: boolean; loggedIn: boolean; setup: boolean }>(`({
    button: ${shown("fs-login")}, key: ${shown("fs-key-block")}, loggedIn: ${shown("fs-loggedin")}, setup: !document.getElementById("setup").classList.contains("hidden"),
  })`);
  await cdp.eval(`document.getElementById("settings-done").click()`);
  const afterLogout = await cancelResult(cdp);
  record(
    "Log out shows the login button and the key again, and the result has no login",
    out.button && out.key && !out.loggedIn && out.setup && afterLogout !== null && afterLogout.settings.freesoundAuth === undefined,
    JSON.stringify(out),
  );

  // A login that expires within a minute is refreshed before the dig, and the new tokens go back to the extension.
  stateOverride = freesoundOnlyState({ freesoundAuth: { accessToken: "OLDACCESS", refreshToken: "TESTREFRESH", expiresAt: Date.now() + 30_000, username: "crate_tester" } });
  await cdp.eval(`window.__old = true`);
  await cdp.send("Page.reload", { ignoreCache: true });
  // The first dig starts on load and refreshes the login first; the dig ahead after it uses the new token too.
  await cdp.waitFor(`!window.__old && document.readyState === "complete" && document.getElementById("status").textContent.includes("via Freesound")`, 15000, "the first dig with an expiring login");
  await settle(cdp);
  const refreshed = await cdp.eval<{ refresh: number; searches: string[] }>(`({
    refresh: window.__requests.filter((r) => r.url.includes("/oauth2/access_token/") && new URLSearchParams(r.body).get("grant_type") === "refresh_token").length,
    searches: window.__requests.filter((r) => r.url.includes("/apiv2/search/text/")).map((r) => r.headers.Authorization ?? ""),
  })`);
  const refreshResult = await cancelResult(cdp);
  const auth = refreshResult?.settings.freesoundAuth;
  record(
    "a login about to expire is refreshed once before the search, and the dialog result carries the new tokens",
    refreshed.refresh === 1 && refreshed.searches.length > 0 && refreshed.searches.every((a) => a === "Bearer TESTACCESS2") && auth?.accessToken === "TESTACCESS2" && auth.refreshToken === "TESTREFRESH2" && auth.expiresAt > Date.now() + 3_600_000,
    `${refreshed.refresh} refresh(es); searches ${refreshed.searches.join(", ")}; saved ${auth ? "new tokens" : "nothing"}`,
  );

  // A refresh still running when the dialog closes: closing waits for it (up to 3 s), so the new tokens are sent.
  stateOverride = freesoundOnlyState({ freesoundAuth: { accessToken: "OLDACCESS", refreshToken: "SLOWREFRESH", expiresAt: Date.now() + 30_000, username: "crate_tester" } });
  await cdp.eval(`window.__old = true`);
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor(
    `!window.__old && window.__requests.some((r) => new URLSearchParams(r.body).get("refresh_token") === "SLOWREFRESH")`,
    10000,
    "the slow refresh",
  );
  const closeStart = Date.now();
  const slowResult = await cancelResult(cdp);
  const closeMs = Date.now() - closeStart;
  record(
    "Cancel while the login is being refreshed waits for it, briefly, and the result carries the new tokens",
    slowResult?.settings.freesoundAuth?.accessToken === "TESTACCESS3" && slowResult.settings.freesoundAuth.refreshToken === "TESTREFRESH3" && closeMs < 3500,
    `${slowResult?.settings.freesoundAuth?.accessToken ?? "no login"} after ${closeMs} ms`,
  );

  // A refresh Freesound refuses logs out; without a key, the dig says to log in again.
  stateOverride = freesoundOnlyState({ freesoundAuth: { accessToken: "OLDACCESS", refreshToken: "REVOKED", expiresAt: Date.now() - 1000, username: "crate_tester" } });
  await cdp.eval(`window.__old = true`);
  await cdp.send("Page.reload", { ignoreCache: true });
  // The first dig starts on load: the refresh is refused, and the dig says to log in again.
  await cdp.waitFor(`!window.__old && document.readyState === "complete"`, 10000, "the page with a revoked login");
  await cdp.waitFor(`document.getElementById("status").textContent.includes("Log in to Freesound again")`, 10000, "the logged-out note");
  const revoked = await cdp.eval<{ status: string; setup: boolean }>(`({ status: document.getElementById("status").textContent, setup: !document.getElementById("setup").classList.contains("hidden") })`);
  const revokedResult = await cancelResult(cdp);
  record(
    "a refresh Freesound refuses clears the login; without a key the dialog says to log in again",
    revoked.status.includes("Log in to Freesound again in Settings.") && revoked.setup && revokedResult?.settings.freesoundAuth === undefined,
    `"${revoked.status}"`,
  );
}

/**
 * Runs in the page before its script: replaces navigator.clipboard.writeText with a stub
 * that records each text in window.__copied, and fails if window.__copyFails is set
 * (headless Chrome's real clipboard needs focus and permissions). Also records each URL the
 * page fetches in window.__urls, to check how the filters map onto each source.
 */
const stubClipboardSource = `() => {
  window.__copied = [];
  window.__copyFails = false;
  const writeText = async (text) => {
    if (window.__copyFails) throw new Error("denied");
    window.__copied.push(text);
  };
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  window.__urls = [];
  const realFetch = window.fetch;
  // window.__slow (a RegExp) holds back the requests it matches by window.__slowMs, for the slow-dig check.
  // localStorage "crate-dig-slow" (a pattern) does the same from the moment the page loads, for the first dig.
  window.__slow = localStorage.getItem("crate-dig-slow") ? new RegExp(localStorage.getItem("crate-dig-slow")) : null;
  // window.__mock(url, init), when set, may answer a request itself (with a Response), for the Freesound login check.
  window.__mock = null;
  // The real fetch, for mocks that answer late.
  window.__realFetch = realFetch;
  window.__requests = [];
  window.fetch = async (url, init) => {
    window.__urls.push(String(url));
    window.__requests.push({ url: String(url), method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body ?? "" });
    const mocked = window.__mock && window.__mock(String(url), init);
    if (mocked) return mocked;
    if (window.__slow && window.__slow.test(String(url))) await new Promise((r) => setTimeout(r, window.__slowMs || 4500));
    return realFetch(url, init);
  };
}`;

// --- Main ---

const chrome = findChrome();
let ok = true;
if (chrome) {
  ok = await check(chrome);
} else {
  console.log("No Chrome found (set CHROME_PATH). Checking the served page only.");
  const page = await (await fetch(url)).text();
  ok = page.includes("<script>") && page.includes("close_and_send") && !page.includes("<!--SCRIPT-->");
  console.log(`${ok ? "PASS" : "FAIL"} page served with its script`);
}

if (checkOnly) await shutdown(ok ? 0 : 1);
console.log("Serving. Open the URL in a browser; Ctrl-C to stop.");
process.on("SIGINT", () => void shutdown(0));
