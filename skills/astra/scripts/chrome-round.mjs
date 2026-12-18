#!/usr/bin/env node
// dastra's Chrome mode: the same small browser API that dastra.mjs uses with Ego Lite (task spaces, pages,
// evaluate, keyboard), built on the Chrome DevTools Protocol over a Chrome, Edge, Brave or Chromium that dastra
// starts with a profile of its own. Like `ego-browser nodejs`, it reads one script on stdin and runs it.
//
//   node chrome-round.mjs nodejs < script.js     run one round
//   node chrome-round.mjs find                   print the browser it would use, as JSON
//   node chrome-round.mjs open <url>             start the browser if needed and show <url> to the user
//
// The profile lives in ~/.config/dastra/chrome-profile (DASTRA_CHROME_PROFILE overrides it), so the user's own
// browser, tabs and sign-ins are never touched. Needs Node.js 22 or newer (built-in WebSocket).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = os.homedir();
const PROFILE = process.env.DASTRA_CHROME_PROFILE || path.join(HOME, ".config", "dastra", "chrome-profile");
const STATE = path.join(PROFILE, "dastra-spaces.json");
const PORT_FILE = path.join(PROFILE, "DevToolsActivePort");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- finding and starting the browser ----------

function candidates() {
  if (process.env.DASTRA_CHROME) return [process.env.DASTRA_CHROME];
  if (process.platform === "darwin") {
    const apps = [
      ["Google Chrome", "Google Chrome"],
      ["Microsoft Edge", "Microsoft Edge"],
      ["Brave Browser", "Brave Browser"],
      ["Chromium", "Chromium"],
      ["Google Chrome Canary", "Google Chrome Canary"],
    ];
    return apps.flatMap(([app, bin]) => [`/Applications/${app}.app/Contents/MacOS/${bin}`, path.join(HOME, "Applications", `${app}.app`, "Contents", "MacOS", bin)]);
  }
  if (process.platform === "win32") {
    const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean);
    const rel = [
      ["Google", "Chrome", "Application", "chrome.exe"],
      ["Microsoft", "Edge", "Application", "msedge.exe"],
      ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
      ["Chromium", "Application", "chrome.exe"],
    ];
    return roots.flatMap((r) => rel.map((p) => path.join(r, ...p)));
  }
  const names = ["google-chrome", "google-chrome-stable", "microsoft-edge", "brave-browser", "chromium", "chromium-browser"];
  return (process.env.PATH || "").split(path.delimiter).filter(Boolean).flatMap((d) => names.map((n) => path.join(d, n)));
}

export function findBrowser() {
  for (const file of candidates()) {
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // not this one
    }
  }
  return null;
}

async function endpoint() {
  let text;
  try {
    text = fs.readFileSync(PORT_FILE, "utf8");
  } catch {
    return null;
  }
  const [port, wsPath] = text.split(/\r?\n/);
  if (!port || !wsPath) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return null;
    const info = await res.json();
    return info.webSocketDebuggerUrl || `ws://127.0.0.1:${port}${wsPath}`;
  } catch {
    return null;
  }
}

async function ensureBrowser(firstUrl = "about:blank") {
  const ws = await endpoint();
  if (ws) return ws;
  const bin = findBrowser();
  if (!bin) throw new Error("no Chrome, Edge, Brave or Chromium found. Install Google Chrome (https://www.google.com/chrome/) or set DASTRA_CHROME to a browser file.");
  fs.mkdirSync(PROFILE, { recursive: true, mode: 0o700 });
  fs.rmSync(PORT_FILE, { force: true });
  fs.rmSync(STATE, { force: true });
  const args = [
    `--user-data-dir=${PROFILE}`,
    "--remote-debugging-port=0",
    "--remote-allow-origins=http://127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    // A dot reply renders only in a page the browser keeps awake, so background tabs and covered windows stay live.
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    firstUrl,
  ];
  const child = spawn(bin, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const found = await endpoint();
    if (found) return found;
  }
  throw new Error(`the browser did not start (${bin}). If it is already open with the dastra profile, close that window and try again.`);
}

// ---------- the DevTools connection ----------

class Cdp {
  constructor(url) {
    this.url = url;
    this.next = 1;
    this.waiting = new Map();
  }
  async open() {
    if (typeof WebSocket !== "function") throw new Error(`dastra's Chrome mode needs Node.js 22 or newer; this is ${process.versions.node}.`);
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out connecting to the browser at ${this.url}`)), 10000);
      this.ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      this.ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error(`could not reach the browser at ${this.url}`));
      };
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.id || !this.waiting.has(msg.id)) return;
      const { resolve, reject } = this.waiting.get(msg.id);
      this.waiting.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message}${msg.error.data ? `: ${msg.error.data}` : ""}`));
      else resolve(msg.result);
    };
    this.ws.onclose = () => {
      for (const { reject } of this.waiting.values()) reject(new Error("the browser connection closed"));
      this.waiting.clear();
    };
    return this;
  }
  send(method, params = {}, sessionId) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }
  close() {
    try {
      this.ws.close();
    } catch {
      // already closed
    }
  }
}

// ---------- spaces: named groups of tabs, kept across rounds in a small file ----------

function readSpaces() {
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8"));
  } catch {
    return {};
  }
}

function writeSpaces(spaces) {
  fs.mkdirSync(PROFILE, { recursive: true, mode: 0o700 });
  const tmp = `${STATE}.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(spaces), { mode: 0o600 });
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, STATE);
      return;
    } catch (error) {
      if (i < 5 && ["EPERM", "EBUSY", "EACCES"].includes(error.code)) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
        continue;
      }
      fs.rmSync(tmp, { force: true });
      throw error;
    }
  }
}

async function liveTargets(cdp) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  return targetInfos.filter((t) => t.type === "page");
}

// Drop the tabs the user closed by hand, and the spaces that have none left.
// Only write when something changed so read-only polling rounds do not race with sends.
async function prunedSpaces(cdp) {
  const live = new Set((await liveTargets(cdp)).map((t) => t.targetId));
  const spaces = readSpaces();
  let changed = false;
  for (const [name, ids] of Object.entries(spaces)) {
    const next = ids.filter((id) => live.has(id));
    if (next.length !== ids.length) changed = true;
    if (next.length) spaces[name] = next;
    else {
      delete spaces[name];
      changed = true;
    }
  }
  if (changed) writeSpaces(spaces);
  return spaces;
}

const KEYS = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  a: { key: "a", code: "KeyA", windowsVirtualKeyCode: 65 },
  A: { key: "a", code: "KeyA", windowsVirtualKeyCode: 65 },
};

function makePage(cdp, targetId, space) {
  let session = null;
  const attach = async () => {
    if (session) return session;
    ({ sessionId: session } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }));
    await cdp.send("Runtime.enable", {}, session).catch(() => {});
    await cdp.send("Page.enable", {}, session).catch(() => {});
    // The page should act as if it had focus, so editors and chat lists behave as they do for a person.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, session).catch(() => {});
    return session;
  };
  const call = async (method, params) => cdp.send(method, params, await attach());
  const evaluate = async (fn, arg) => {
    const expression = typeof fn === "function" ? `(${fn.toString()})(${arg === undefined ? "" : JSON.stringify(arg)})` : String(fn);
    const res = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error(`page script failed: ${d.exception?.description || d.text}`);
    }
    return res.result.value;
  };
  const press = async (combo) => {
    const parts = combo.split("+");
    const name = parts.pop();
    const mac = process.platform === "darwin";
    let modifiers = 0;
    for (const m of parts) {
      if (m === "Alt") modifiers |= 1;
      if (m === "Control" || (m === "ControlOrMeta" && !mac)) modifiers |= 2;
      if (m === "Meta" || (m === "ControlOrMeta" && mac)) modifiers |= 4;
      if (m === "Shift") modifiers |= 8;
    }
    const k = KEYS[name] || { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, text: name.length === 1 ? name : undefined };
    const selectAll = (name === "a" || name === "A") && modifiers & 6;
    const down = { type: k.text && !modifiers ? "keyDown" : "rawKeyDown", modifiers, ...k };
    if (modifiers) delete down.text;
    if (selectAll && mac) down.commands = ["selectAll"];
    await call("Input.dispatchKeyEvent", down);
    await call("Input.dispatchKeyEvent", { type: "keyUp", modifiers, key: k.key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode });
  };
  const waitFor = async (test, timeout = 30000, what = "condition") => {
    const until = Date.now() + timeout;
    for (;;) {
      try {
        if (await test()) return true;
      } catch {
        // the page may be between documents
      }
      if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
      await sleep(250);
    }
  };
  const page = {
    label: targetId,
    evaluate,
    async goto(url) {
      await call("Page.navigate", { url });
      await sleep(300);
      await waitFor(() => evaluate(() => document.readyState === "complete"), 45000, "the page to load").catch(() => {});
    },
    async waitForSelector(sel, opts = {}) {
      return waitFor(() => evaluate((s) => !!document.querySelector(s), sel), opts.timeout, sel);
    },
    async waitForFunction(fn, arg, opts = {}) {
      return waitFor(async () => !!(await evaluate(fn, arg)), opts.timeout, "a page condition");
    },
    async click(sel) {
      const box = await evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 };
      }, sel);
      if (!box) throw new Error(`no element ${sel}`);
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await call("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
      }
      await evaluate((s) => document.querySelector(s)?.focus(), sel);
    },
    async fill(sel, value) {
      await evaluate((s) => {
        const el = document.querySelector(s);
        el.focus();
        if (typeof el.select === "function") el.select();
      }, sel);
      if (value) await call("Input.insertText", { text: value });
      else await press("Backspace");
    },
    keyboard: {
      insertText: async (text) => call("Input.insertText", { text }),
      press,
    },
    async close() {
      await cdp.send("Target.closeTarget", { targetId });
      const spaces = readSpaces();
      if (space && spaces[space]) {
        spaces[space] = spaces[space].filter((id) => id !== targetId);
        if (!spaces[space].length) delete spaces[space];
        writeSpaces(spaces);
      }
    },
  };
  return page;
}

async function newTab(cdp, url = "about:blank", foreground = false) {
  const { targetId } = await cdp.send("Target.createTarget", { url, background: !foreground });
  return targetId;
}

function makeTask(cdp, name) {
  const ids = async () => (await prunedSpaces(cdp))[name] || [];
  const add = (id) => {
    const spaces = readSpaces();
    spaces[name] = [...(spaces[name] || []), id];
    writeSpaces(spaces);
  };
  return {
    name,
    // A label is the tab's target id. "p1" stands for the space's first tab, as in Ego Lite.
    page(label) {
      if (label !== "p1") return makePage(cdp, label, name);
      const lazy = { label: null };
      let real = null;
      const get = async () => {
        if (real) return real;
        const list = await ids();
        let id = list[0];
        if (!id) {
          id = await newTab(cdp);
          add(id);
        }
        real = makePage(cdp, id, name);
        lazy.label = id;
        return real;
      };
      for (const m of ["evaluate", "goto", "waitForSelector", "waitForFunction", "click", "fill", "close"]) lazy[m] = async (...a) => (await get())[m](...a);
      lazy.keyboard = { insertText: async (t) => (await get()).keyboard.insertText(t), press: async (k) => (await get()).keyboard.press(k) };
      return lazy;
    },
    async tabs() {
      const list = await ids();
      const live = await liveTargets(cdp);
      return list.map((id) => live.find((t) => t.targetId === id)).filter(Boolean).map((t) => ({ label: t.targetId, targetId: t.targetId, url: t.url, title: t.title }));
    },
    async newPage() {
      const id = await newTab(cdp);
      add(id);
      return makePage(cdp, id, name);
    },
    async finish({ keep = [] } = {}) {
      const list = await ids();
      const spaces = readSpaces();
      const live = await liveTargets(cdp);
      // Never close the browser's last tab: that would quit it on Windows and Linux. Leave a blank one instead.
      const closing = list.filter((id) => !keep.includes(id));
      if (closing.length && live.length - closing.length < 1) await newTab(cdp);
      for (const id of closing) await cdp.send("Target.closeTarget", { targetId: id }).catch(() => {});
      const left = list.filter((id) => keep.includes(id));
      if (left.length) spaces[name] = left;
      else delete spaces[name];
      writeSpaces(spaces);
    },
    async handOff() {
      const list = await ids();
      if (list[0]) await cdp.send("Target.activateTarget", { targetId: list[0] }).catch(() => {});
      const spaces = readSpaces();
      delete spaces[name];
      writeSpaces(spaces);
    },
  };
}

async function runRound(script) {
  const cdp = await new Cdp(await ensureBrowser()).open();
  const globals = {
    profiles: async () => [{ id: "chrome", name: "dastra Chrome profile", isDefault: true }],
    listTaskSpaces: async () => Object.keys(await prunedSpaces(cdp)).map((name) => ({ name, ownership: "agent" })),
    createTaskSpace: async (name) => {
      const task = makeTask(cdp, name);
      const id = await newTab(cdp);
      const spaces = await prunedSpaces(cdp);
      spaces[name] = [id];
      writeSpaces(spaces);
      return task;
    },
    claimTaskSpace: async (name) => makeTask(cdp, name),
    takeOverTaskSpace: async (name) => makeTask(cdp, name),
    useTaskSpace: async (name) => makeTask(cdp, name),
  };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  try {
    await new AsyncFunction(...Object.keys(globals), script)(...Object.values(globals));
  } finally {
    cdp.close();
  }
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "find") {
    console.log(JSON.stringify({ browser: findBrowser(), profile: PROFILE, running: !!(await endpoint()), node: process.versions.node, websocket: typeof WebSocket === "function" }));
    return;
  }
  if (cmd === "open") {
    const ws = await endpoint();
    if (!ws) await ensureBrowser(arg || "about:blank");
    else {
      const cdp = await new Cdp(ws).open();
      const id = await newTab(cdp, arg || "about:blank", true);
      await cdp.send("Target.activateTarget", { targetId: id }).catch(() => {});
      cdp.close();
    }
    return;
  }
  if (cmd === "nodejs") {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    await runRound(Buffer.concat(chunks).toString("utf8"));
    return;
  }
  console.error("usage: chrome-round.mjs nodejs < script | find | open <url>");
  process.exit(2);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(`chrome mode: ${error.message}`);
    process.exit(1);
  },
);
