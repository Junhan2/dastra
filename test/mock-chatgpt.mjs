// A stand-in for the parts of ChatGPT that dastra touches: the dot chat, the dot's custom instructions and the
// sign-in page. It answers dastra's requests the way the dot is asked to, so the whole round trip can be tested
// in a real browser without an account. Start it with startMock(); flags change its behaviour per test.
import http from "node:http";

const DOT = "abcdef0123456789";
const UNSUPPORTED = "The 'GPT-6.2 Astra' model is not supported when using Codex with a ChatGPT account.";

export function startMock() {
  const state = {
    signedOut: false,
    noDot: false,
    block62: false, // GPT-6.2 Astra is closed to the account
    blockSol: false, // GPT-6.2 Sol is closed to the account
    askApproval: false, // the dot asks for approval instead of answering
    hideInstructions: false, // the custom-instructions page has no field
    replyDelayMs: 1500,
    instructions: "Answer in English.",
    messages: [],
    seq: 0,
  };
  const add = (dot, text) => state.messages.push({ id: `m${++state.seq}`, dot, text });

  function answer(text) {
    const id = (text.match(/^\[ASTRA (r[0-9a-z]+)\]/) || [])[1];
    if (!id || !text.includes(`[END OF REQUEST ${id}]`)) return;
    const model = (text.match(/Summon one (GPT-6\.\d (?:Astra|Sol))/) || [])[1] || "?";
    const body = text.split("\n").slice(6, -2).join("\n").trim();
    let reply;
    if (state.askApproval) reply = `I need your approval before I read that folder.\nASTRA_FAIL_${id} approval`;
    else if (state.block62 && model === "GPT-6.2 Astra") reply = `${UNSUPPORTED}\nASTRA_FAIL_${id} model`;
    else if (state.blockSol && model === "GPT-6.2 Sol") reply = `The 'GPT-6.2 Sol' model is not supported when using Codex with a ChatGPT account.\nASTRA_FAIL_${id} model`;
    else if (/SKILL\.md/.test(body) && /Connection test/.test(body)) reply = "name: astra";
    else reply = `Answer to: ${body.split("\n")[0]}\nfindings: none`;
    // Long answers come in more than one message, as the real dot sometimes does.
    setTimeout(() => add(true, `ASTRA_BEGIN_${id}\n${reply}`), state.replyDelayMs);
    setTimeout(() => add(true, `Model: ${model} / effort: ultra\nASTRA_DONE_${id}`), state.replyDelayMs + 400);
  }

  const chatPage = `<!doctype html><html><head><meta charset="utf-8"><title>Dot</title>
<style>body{font:14px sans-serif;margin:0}main{padding:12px 12px 120px}.row{margin:6px 0;padding:6px;border:1px solid #ddd;white-space:pre-wrap}
form{position:fixed;bottom:0;left:0;right:0;padding:12px;background:#fff;display:flex;gap:8px}[contenteditable]{flex:1;border:1px solid #888;min-height:40px;padding:6px;white-space:pre-wrap}</style></head>
<body><main id="list"></main><form id="f"><div contenteditable="true" id="box"></div><button type="button" id="attach">+</button><button type="submit" id="send" disabled>Send</button></form>
<script>
const box = document.getElementById("box"), send = document.getElementById("send"), list = document.getElementById("list");
let shown = 0;
const update = () => { send.disabled = !box.innerText.trim(); };
box.addEventListener("input", update);
const submit = async () => {
  const text = box.innerText.replace(/\\n$/, "");
  if (!text.trim()) return;
  box.innerText = ""; update();
  await fetch("/api/send", { method: "POST", body: text });
  poll();
};
box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } });
document.getElementById("f").addEventListener("submit", (e) => { e.preventDefault(); submit(); });
async function poll() {
  const msgs = await (await fetch("/api/messages")).json();
  for (const m of msgs.slice(shown)) {
    const row = document.createElement("div");
    row.className = "row"; row.setAttribute("data-message-id", m.id);
    if (m.dot) row.setAttribute("data-dot-message", "");
    const surface = document.createElement("div");
    surface.className = "message-surface"; surface.innerText = m.text;
    const meta = document.createElement("small"); meta.innerText = m.dot ? "Dot \\u00b7 now" : "You \\u00b7 now";
    row.append(meta, surface); list.append(row);
  }
  shown = msgs.length;
}
setInterval(poll, 500); poll();
</script></body></html>`;

  const settingsPage = () => `<!doctype html><html><head><meta charset="utf-8"><title>Personalization</title></head><body>
<label>Custom instructions<textarea id="t" rows="12" cols="80"></textarea></label><button id="cancel" disabled>Cancel</button><button id="save" disabled>Save</button>
<script>
const t = document.getElementById("t"), save = document.getElementById("save");
fetch("/api/instructions").then((r) => r.text()).then((v) => { t.value = v; t.dataset.orig = v; });
t.addEventListener("input", () => { save.disabled = t.value === t.dataset.orig; });
save.addEventListener("click", () => { save.disabled = true; setTimeout(() => fetch("/api/instructions", { method: "POST", body: t.value }), 1200); });
</script></body></html>`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const body = await new Promise((r) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => r(b));
    });
    const html = (s) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(s);
    const go = (to) => res.writeHead(302, { location: to }).end();
    const p = url.pathname;
    if (p === "/api/flags" && req.method === "POST") {
      Object.assign(state, JSON.parse(body));
      return res.end("ok");
    }
    if (p === "/api/state") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(state));
    if (p === "/api/messages") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(state.messages));
    if (p === "/api/send" && req.method === "POST") {
      add(false, body);
      answer(body);
      return res.end("ok");
    }
    if (p === "/api/instructions") {
      if (req.method === "POST") state.instructions = body;
      return res.end(state.instructions);
    }
    if (p.startsWith("/auth/")) return html(`<!doctype html><title>Log in</title><button data-testid="login-button">Log in</button>`);
    if (state.signedOut) return go("/auth/login");
    if (p === "/dots") return go(state.noDot ? "/" : "/dots/home");
    if (p === "/dots/home") return go(`/dots/${DOT}`);
    if (p === `/dots/${DOT}`) return html(chatPage);
    if (p === "/settings/personalization") return html(state.hideInstructions ? "<!doctype html><title>Personalization</title><main>unavailable</main>" : settingsPage());
    if (p === "/") return html("<!doctype html><title>ChatGPT</title><main>Home</main>");
    res.writeHead(404).end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const origin = `http://127.0.0.1:${server.address().port}`;
      resolve({
        origin,
        state,
        flags: (f) => Object.assign(state, f),
        close: () => new Promise((resolve) => {
          const timer = setTimeout(() => {
            server.closeAllConnections();
            resolve();
          }, 2000);
          server.close(() => {
            clearTimeout(timer);
            resolve();
          });
        }),
      });
    });
  });
}
