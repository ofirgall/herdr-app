/**
 * Demo host route for `/api/mdp/:machine/:address/*`: a fake viewer session behind the host's proxy, so the
 * conversation screen shows turns (code, a diagram, a table), an open permission ask on vps/t1, a composer
 * that "sends", and an event stream. Answering the ask closes it, as the daemon would.
 */
import { demoSnapshot } from "../host-data";
import { emitDemoEvent } from "./jobs";
import { reply, type DemoHandler } from "./index";

/** 32 hex chars from the name: the demo keeps no bytes, so a read of one is a 404 (the chip shows "no longer available"). */
const demoAttachmentId = (name: string): string => {
  let h = 0x811c9dc5;
  let out = "";
  for (let i = 0; out.length < 32; i++) { h = Math.imul(h ^ (name.charCodeAt(i % Math.max(1, name.length)) + i), 16777619) >>> 0; out += h.toString(16).padStart(8, "0"); }
  return out.slice(0, 32);
};

const MDP = /^\/api\/mdp\/([^/]+)\/([^/]+)\/(.+)$/;

const PROMPTS = [
  "Add a rate limit to the users routes, 60 requests a minute per token.",
  "Make the limit configurable from the environment, and document it.",
  "Draw how a request flows through the middleware now.",
  "Why does limit.test.ts fail?",
];

const para = (k: number) => `The rate limit for turn ${k} keys a sliding window on the bearer token, so two tokens behind one address do not share a budget. ` +
  "A request over the limit gets a `429` with the same body the billing routes use, and the `Retry-After` header says when the window frees up.";
const MERMAID = "```mermaid\nsequenceDiagram\n  participant C as Client\n  participant M as limit.ts\n  participant R as users route\n  C->>M: GET /users\n  M->>M: count the token's window\n  alt under the limit\n    M->>R: next()\n    R-->>C: 200\n  else over the limit\n    M-->>C: 429 + Retry-After\n  end\n```";
const CODE = "```ts\nexport function limit(max = 60, windowMs = 60_000) {\n  const hits = new Map<string, number[]>();\n  return (req, res, next) => {\n    const now = Date.now();\n    const mine = (hits.get(req.token) ?? []).filter((t) => now - t < windowMs);\n    if (mine.length >= max) return res.status(429).json({ error: \"rate_limited\" });\n    hits.set(req.token, [...mine, now]);\n    next();\n  };\n}\n```";
const TABLE = "| Route | Limit | Window |\n| --- | --- | --- |\n| `/users` | 60 | 1 min |\n| `/users/:id` | 120 | 1 min |\n| `/billing` | 30 | 1 min |";

const turnMd = (n: number): string => [para(n), n === 1 ? CODE : n === 3 ? MERMAID : CODE, n === 2 ? TABLE : para(n + 10), "Want me to add the fake clock to `limit.test.ts`?"].join("\n\n");

/** Asks answered by the person this run (by `<address>/<id>`). */
const answered = new Set<string>();
const streams = new Set<(type: string, data: unknown) => void>();

export const routes: DemoHandler[] = [
  (req) => {
    const m = MDP.exec(req.path);
    if (!m) return undefined;
    const machine = decodeURIComponent(m[1]!);
    const address = decodeURIComponent(m[2]!);
    const path = m[3]!;
    const key = `${machine}/${address}`;
    const hasAsk = key === "vps/t1" && !answered.has("ask1");
    if (req.method === "GET" && path === "index") {
      return reply(200, {
        id: `demo-${key}`, seq: 10, title: "Rate limit the users routes",
        meta: { title: "Rate limit the users routes", id: `demo-${key}`, workspace: "/home/me/code/api", branch: "mobile-tree", repoUrl: null, pr: null },
        options: {}, turnCount: PROMPTS.length, files: [],
        turns: PROMPTS.map((prompt, i) => ({ n: i + 1, rev: 1, sealed: true, prompt, failed: false, counts: { code: i === 2 ? 0 : 1, diagrams: i === 2 ? 1 : 0 }, items: 1 })),
        prompt: { reachable: true, ops: { read: "plugin", fill: "plugin", submit: "plugin", steer: null } },
        asks: hasAsk ? [{ id: "ask1", kind: "permission", payload: { tool: "Edit", summary: "src/middleware/limit.ts", input: "add the sliding window", choices: [{ id: "allow_once", label: "Allow once" }, { id: "deny", label: "Deny and interrupt" }] }, answerable: true, openedAt: Date.now() - 60_000, state: "open" }] : [],
        protocol: { major: 1, minor: 0 },
      });
    }
    const t = req.method === "GET" ? /^t\/(\d+)/.exec(path) : null;
    if (t) {
      const n = Number(t[1]);
      return reply(200, { n, rev: 1, sealed: true, prompt: PROMPTS[n - 1] ?? "", failed: false, items: [{ kind: "text", md: turnMd(n) }] });
    }
    if (req.method === "GET" && path === "draft") return reply(200, { text: "", rev: 0 });
    if (req.method === "POST" && path === "draft") return reply(200, { ok: true, rev: 1, text: String(req.body?.text ?? "") });
    if (req.method === "POST" && path === "attachments") {
      const name = req.url.searchParams.get("name") ?? "file";
      return reply(201, { id: demoAttachmentId(name), name, kind: /\.(png|jpe?g|gif|webp)$/i.test(name) ? "image" : "file", mediaType: "application/octet-stream", size: 0 });
    }
    const att = req.method === "GET" ? /^attachments\/([0-9a-f]{32})$/.exec(path) : null;
    if (att) return reply(404, { error: "not_found" });
    if (req.method === "POST" && path === "submit") return reply(200, { ok: true });
    const a = req.method === "POST" ? /^asks\/([^/]+)\/answer$/.exec(path) : null;
    if (a) {
      const id = decodeURIComponent(a[1]!);
      if (key !== "vps/t1" || id !== "ask1") return reply(410, { error: "closed" });
      if (answered.has(id)) return reply(409, { error: "already_answered" });
      answered.add(id);
      for (const s of streams) s("ask-done", { id, by: "phone" });
      // The host's agent summary drops the ask, and the agent is no longer blocked on it.
      emitDemoEvent({ type: "agent", key, value: demoAgentWithoutAsks(key) });
      return reply(200, { ok: true });
    }
    if (req.method === "GET" && path.startsWith("events")) {
      const enc = new TextEncoder();
      let seq = 10;
      let off: (() => void) | undefined;
      let beat: ReturnType<typeof setInterval> | undefined;
      const body = new ReadableStream<Uint8Array>({
        start(ctl) {
          const send = (type: string, data: unknown) => { try { ctl.enqueue(enc.encode(`id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { /* closed */ } };
          streams.add(send);
          off = () => streams.delete(send);
          ctl.enqueue(enc.encode("retry: 2000\n\n"));
          beat = setInterval(() => { try { ctl.enqueue(enc.encode(": ping\n\n")); } catch { /* closed */ } }, 15_000);
        },
        cancel() { off?.(); clearInterval(beat); },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
    }
    return reply(404, { error: "not found" });
  },
];

function demoAgentWithoutAsks(key: string) {
  const { asks: _a, ...rest } = demoSnapshot().agents[key]!;
  return { ...rest, asks: [] };
}
