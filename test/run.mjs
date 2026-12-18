#!/usr/bin/env node
// End-to-end tests: dastra.mjs against the stand-in ChatGPT (mock-chatgpt.mjs) in a real browser.
//   node test/run.mjs                 Chrome mode (needs Chrome, Edge, Brave or Chromium and Node.js 22+)
//   node test/run.mjs --browser ego   Ego Lite mode
// Settings, the lock and Chrome's profile go to a temporary folder, so a real dastra setup is never touched.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startMock } from "./mock-chatgpt.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCRIPT = path.join(ROOT, "skills", "astra", "scripts", "dastra.mjs");
const browser = process.argv.includes("--browser") ? process.argv[process.argv.indexOf("--browser") + 1] : "chrome";
const keep = process.argv.includes("--keep");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dastra-test-"));
const mock = await startMock();
const env = {
  ...process.env,
  DASTRA_CHATGPT_ORIGIN: mock.origin,
  DASTRA_CONFIG_DIR: path.join(tmp, "config"),
  DASTRA_CHROME_PROFILE: path.join(tmp, "chrome-profile"),
  DASTRA_HOME: path.join(tmp, "home"),
  DASTRA_LANG: "en",
};

function run(args, input) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { env, cwd: ROOT });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

const results = [];
async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL ${name}: ${error.message}`);
  }
}
function expect(cond, message, r) {
  if (!cond) throw new Error(`${message}${r ? `\n  exit ${r.code}\n  stdout: ${r.out.trim().slice(-400)}\n  stderr: ${r.err.trim().slice(-600)}` : ""}`);
}
const config = () => JSON.parse(fs.readFileSync(path.join(env.DASTRA_CONFIG_DIR, "astra.json"), "utf8"));
const B = ["--browser", browser];

console.log(`dastra end-to-end, ${browser} mode, stand-in ChatGPT at ${mock.origin}`);

await test("help prints commands and exits 0", async () => {
  const r = await run(["--help"]);
  expect(r.code === 0 && r.out.includes("setup") && r.out.includes("doctor") && r.out.includes("uninstall"), "expected help output", r);
});

await test("link writes a marked skill and leaves user-authored skills alone", async () => {
  const customDir = path.join(env.DASTRA_HOME, ".codex", "skills", "astra");
  fs.mkdirSync(customDir, { recursive: true });
  fs.writeFileSync(path.join(customDir, "SKILL.md"), "my custom skill\n");
  const extraDir = path.join(env.DASTRA_HOME, ".agents", "skills", "astra");
  fs.mkdirSync(extraDir, { recursive: true });
  fs.writeFileSync(path.join(extraDir, "notes.txt"), "keep me\n");
  const r = await run(["link"]);
  const linked = path.join(extraDir, "SKILL.md");
  expect(r.code === 0 && fs.existsSync(linked), "agents skill not linked", r);
  const body = fs.readFileSync(linked, "utf8");
  expect(body.includes("<!-- dastra:linked -->") && !body.includes("${CLAUDE_SKILL_DIR}") && !/^allowed-tools:/m.test(body), "linked skill format wrong");
  expect(fs.readFileSync(path.join(customDir, "SKILL.md"), "utf8") === "my custom skill\n", "user skill was overwritten");
});

await test("ask before setup says to run setup", async () => {
  const r = await run(["ask", "hello"]);
  expect(r.code === 2 && /not set up/.test(r.err), "expected exit 2", r);
});

await test("signed out: setup opens the sign-in page and exits 11", async () => {
  mock.flags({ signedOut: true });
  const r = await run(["setup", ...B]);
  mock.flags({ signedOut: false });
  expect(r.code === 11 && /sign/i.test(r.err), "expected exit 11", r);
});

await test("no dot on the account: exit 12", async () => {
  mock.flags({ noDot: true });
  const r = await run(["setup", ...B]);
  mock.flags({ noDot: false });
  expect(r.code === 12, "expected exit 12", r);
});

await test("setup without the block stops with exit 13 and prints it", async () => {
  const r = await run(["setup", ...B]);
  expect(r.code === 13 && r.out.includes("dastra:standing-approval BEGIN v4") && r.out.includes("GPT-6.2 Astra or GPT-6.2 Sol") && !r.out.includes("GPT-6.3"), "expected exit 13 with the v4 block", r);
  expect(mock.state.instructions === "Answer in English.", "instructions must be untouched");
});

await test("setup --add-block saves the block, keeps the old text and passes the test", async () => {
  const r = await run(["setup", "--add-block", ...B]);
  expect(r.code === 0 && /ready/.test(r.out), "expected ready", r);
  expect(mock.state.instructions.startsWith("Answer in English.") && mock.state.instructions.includes("dastra:standing-approval END"), "block not saved");
  expect(config().browser === browser, "browser not saved in settings");
  expect(fs.readdirSync(env.DASTRA_CONFIG_DIR).some((f) => f.startsWith("instructions-before-")), "no backup of the earlier instructions");
});

await test("setup --no-test says the block was not checked when the instructions page will not open", async () => {
  mock.flags({ hideInstructions: true });
  const r = await run(["setup", "--no-test", ...B]);
  mock.flags({ hideInstructions: false });
  expect(r.code === 0 && /standing-approval block was not checked/.test(r.out), "expected the unchecked wording", r);
});

await test("setup --add-block asks for the block by hand when the instructions page will not open", async () => {
  const before = mock.state.instructions;
  mock.flags({ hideInstructions: true });
  const r = await run(["setup", "--add-block", ...B]);
  mock.flags({ hideInstructions: false });
  expect(r.code === 1 && /add the block above to them by hand/.test(r.err), "expected the hand-add stop", r);
  expect(mock.state.instructions === before, "instructions changed");
});

await test("approval during the test, with the instructions page closed, says to add the block by hand", async () => {
  mock.flags({ hideInstructions: true, askApproval: true });
  const r = await run(["setup", ...B]);
  mock.flags({ hideInstructions: false, askApproval: false });
  expect(r.code === 13 && /add the block by hand/.test(r.err), "expected the hand-add approval stop", r);
});

let lastId = null;
await test("ask with the request as words", async () => {
  const r = await run(["ask", "--project", ROOT, "why", "is", "the", "sky", "blue?"]);
  expect(r.code === 0 && r.out.includes("Answer to: why is the sky blue?"), "expected the answer", r);
  lastId = (r.err.match(/sent (r[0-9a-z]+)/) || [])[1];
});

await test("ask with --file and on stdin", async () => {
  const file = path.join(tmp, "req.txt");
  fs.writeFileSync(file, "review the last commit");
  const a = await run(["ask", "--project", ROOT, "--file", file]);
  expect(a.code === 0 && a.out.includes("Answer to: review the last commit"), "--file failed", a);
  const b = await run(["ask", "--project", ROOT], "from stdin");
  expect(b.code === 0 && b.out.includes("Answer to: from stdin"), "stdin failed", b);
});

await test("read <id> brings back an earlier answer without sending again", async () => {
  expect(lastId, "no id from the earlier ask");
  const before = mock.state.messages.length;
  const r = await run(["read", lastId]);
  expect(r.code === 0 && r.out.includes("Answer to: why is the sky blue?"), "read failed", r);
  expect(mock.state.messages.length === before, "read sent something");
});

await test("two asks at once each get their own answer", async () => {
  const [a, b] = await Promise.all([run(["ask", "--project", ROOT, "first question"]), run(["ask", "--project", ROOT, "second question"])]);
  expect(a.code === 0 && a.out.includes("Answer to: first question") && !a.out.includes("second question"), "first mixed up", a);
  expect(b.code === 0 && b.out.includes("Answer to: second question") && !b.out.includes("first question"), "second mixed up", b);
});

await test("check opens the dot chat", async () => {
  const r = await run(["check"]);
  expect(r.code === 0 && /ok/.test(r.out), "check failed", r);
});

await test("doctor reports every link", async () => {
  const r = await run(["doctor", "--json"]);
  const report = JSON.parse(r.out);
  expect(report.items.find((i) => i.id === "dot")?.ok, "doctor did not open the dot", r);
  expect(report.items.find((i) => i.id === "agents")?.label.includes("agents"), "doctor did not list linked agent", r);
});

await test("approval asked instead of an answer: exit 13", async () => {
  mock.flags({ askApproval: true });
  const r = await run(["ask", "--project", ROOT, "anything"]);
  mock.flags({ askApproval: false });
  expect(r.code === 13, "expected exit 13", r);
});

await test("an unknown model name is rejected before anything is sent", async () => {
  const before = mock.state.messages.length;
  const r = await run(["ask", "--model", "nope", "hi"]);
  expect(r.code === 2 && /--model/.test(r.err), "expected exit 2", r);
  expect(mock.state.messages.length === before, "a rejected model was sent");
});

await test("GPT-6.3 Astra is rejected", async () => {
  const before = mock.state.messages.length;
  const r = await run(["ask", "--model", "6.3", "hi"]);
  expect(r.code === 2 && /GPT-6\.3 Astra is not used/.test(r.err), "expected 6.3 to be refused", r);
  expect(mock.state.messages.length === before, "a rejected model was sent");
});

await test("ask --model sol summons GPT-6.2 Sol and leaves Astra saved", async () => {
  const r = await run(["ask", "--model", "sol", "--project", ROOT, "sol question"]);
  const sent = mock.state.messages.filter((m) => !m.dot).at(-1)?.text || "";
  expect(r.code === 0 && r.out.includes("Model: GPT-6.2 Sol") && r.out.includes("Answer to: sol question"), "expected a Sol answer", r);
  expect(sent.includes("Summon one GPT-6.2 Sol"), "the request did not name Sol");
  expect(config().model === "GPT-6.2 Astra", "ask --model changed the saved model");
});

await test("Sol closed: that request fails and Astra stays the saved model", async () => {
  mock.flags({ blockSol: true });
  const r = await run(["ask", "--model", "sol", "--project", ROOT, "blocked sol"]);
  mock.flags({ blockSol: false });
  expect(r.code === 15 && /GPT-6\.2 Sol is not open/.test(r.err) && !/6\.3/.test(r.err), "expected exit 15 for Sol", r);
  expect(config().model === "GPT-6.2 Astra", "a failed Sol request changed the saved model");
});

await test("GPT-6.2 Astra closed: setup switches to GPT-6.2 Sol", async () => {
  mock.flags({ block62: true });
  const r = await run(["setup", ...B]);
  mock.flags({ block62: false });
  expect(r.code === 0 && config().model === "GPT-6.2 Sol", "expected the switch to Sol", r);
  expect(!/6\.3/.test(r.out + r.err), "setup mentioned 6.3", r);
});

await test("ask after the switch uses GPT-6.2 Sol", async () => {
  const r = await run(["ask", "--project", ROOT, "after switch"]);
  expect(r.code === 0 && r.out.includes("Model: GPT-6.2 Sol"), "expected GPT-6.2 Sol", r);
});

await test("an ask falls back to Sol when saved Astra is closed", async () => {
  const saved = config();
  saved.model = "GPT-6.2 Astra";
  fs.writeFileSync(path.join(env.DASTRA_CONFIG_DIR, "astra.json"), `${JSON.stringify(saved, null, 2)}\n`);
  mock.flags({ block62: true });
  const r = await run(["ask", "--project", ROOT, "fallback please"]);
  mock.flags({ block62: false });
  expect(r.code === 0 && r.out.includes("Model: GPT-6.2 Sol") && r.out.includes("Answer to: fallback please"), "expected Sol fallback", r);
  expect(config().model === "GPT-6.2 Sol", "fallback did not save Sol");
});

await test("Astra and Sol both closed: setup exits 15 and does not use 6.3", async () => {
  const saved = config();
  saved.model = "GPT-6.2 Astra";
  fs.writeFileSync(path.join(env.DASTRA_CONFIG_DIR, "astra.json"), `${JSON.stringify(saved, null, 2)}\n`);
  mock.flags({ block62: true, blockSol: true });
  const r = await run(["setup", ...B]);
  mock.flags({ block62: false, blockSol: false });
  expect(r.code === 15 && /neither/.test(r.err) && !/6\.3/.test(r.err), "expected exit 15 with no 6.3", r);
});

await test("setup --model sol saves GPT-6.2 Sol as the default", async () => {
  const r = await run(["setup", "--model", "sol", ...B]);
  expect(r.code === 0 && config().model === "GPT-6.2 Sol", "expected Sol to be saved", r);
});

const OLD_BLOCK = `<!-- dastra:standing-approval BEGIN v1 -->
Standing approval. Allowed: summoning the Astra subagent it names (GPT-6.2 Astra or GPT-6.3 Astra).
<!-- dastra:standing-approval END -->`;

await test("an older approval block stays until the user says yes", async () => {
  mock.flags({ instructions: `Answer in English.\n\n${OLD_BLOCK}` });
  const r = await run(["setup", ...B]);
  expect(r.code === 13 && /older dastra block/.test(r.err) && r.out.includes("GPT-6.2 Sol"), "expected exit 13 about the old block", r);
  expect(mock.state.instructions.includes("BEGIN v1"), "the old block changed without a yes");
});

await test("setup --add-block replaces the older block and keeps the earlier text", async () => {
  const r = await run(["setup", "--add-block", ...B]);
  expect(r.code === 0, "replace failed", r);
  const text = mock.state.instructions;
  expect(text.startsWith("Answer in English."), "earlier text lost");
  expect(text.includes("BEGIN v4") && text.includes("GPT-6.2 Astra or GPT-6.2 Sol") && !text.includes("GPT-6.3") && !text.includes("BEGIN v1"), "v4 block missing");
  expect((text.match(/standing-approval BEGIN/g) || []).length === 1, "more than one block");
});

await test("uninstall takes the block out, removes linked skills and deletes the settings", async () => {
  const r = await run(["uninstall"]);
  expect(r.code === 0, "uninstall failed", r);
  expect(mock.state.instructions.trim() === "Answer in English.", `block still there: ${mock.state.instructions}`);
  expect(!fs.existsSync(path.join(env.DASTRA_CONFIG_DIR, "astra.json")), "settings still there");
  expect(!fs.existsSync(path.join(env.DASTRA_HOME, ".agents", "skills", "astra", "SKILL.md")), "linked skill still there");
  expect(fs.readFileSync(path.join(env.DASTRA_HOME, ".agents", "skills", "astra", "notes.txt"), "utf8") === "keep me\n", "unrelated sibling file was removed");
  expect(fs.readFileSync(path.join(env.DASTRA_HOME, ".codex", "skills", "astra", "SKILL.md"), "utf8") === "my custom skill\n", "user skill was removed");
});

if (browser === "chrome") {
  // Close the test browser before the stand-in server. Chrome keeps a connection open, and the
  // server would wait for that connection forever. Bound every wait: a debug port that accepts
  // the connection and then never answers used to keep the run open.
  try {
    const [port] = fs.readFileSync(path.join(env.DASTRA_CHROME_PROFILE, "DevToolsActivePort"), "utf8").split(/\r?\n/);
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) })).json();
    const ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 3000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error("socket"));
      };
    });
    ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    await new Promise((r) => setTimeout(r, 1000));
    ws.close();
  } catch {
    // already closed
  }
}
await mock.close();
if (!keep) fs.rmSync(tmp, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
