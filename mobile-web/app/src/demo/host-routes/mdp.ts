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
/** `noId`: an event the daemon sends without an `id:` (`agent`, `agents`), so the stream's last event id stays the turn's. */
const streams = new Set<(type: string, data: unknown, noId?: boolean) => void>();

// ---- Agents (viewer protocol 1.5): two for every demo session, a foreground Explore that is still running and a finished background
// audit with two runs. They have no tool calls (the demo's turns have none either), so a run is a task and a report.
interface DemoAgent {
  id: string; call: string; type: string; description: string; model: string; background: boolean; turn: number; startedAt: number;
  endedAt?: number; durationMs?: number; runs: { prompt: string; md: string }[]; edits?: number;
}
const START = Date.now();
const AGENTS: DemoAgent[] = [
  {
    id: "a-demo-audit", call: "toolu_demo_audit", type: "general-purpose", description: "audit the routes for missing limits", model: "claude-sonnet-5-5", background: true, turn: 1,
    startedAt: START - 400_000, endedAt: START - 150_000, durationMs: 250_000, edits: 2,
    runs: [
      { prompt: "List every route that has no rate limit, and say which ones should have one.", md: "Three routes have no limit: `/users/:id/export`, `/billing/webhook` and `/health`. The first two should have one; `/health` should not." },
      { prompt: "Check `/billing/webhook` again: does it verify the signature before it counts?", md: "It counts first. Moving the check ahead of the counter means a forged request never spends a token's budget." },
    ],
  },
  {
    id: "a-demo-explore", call: "toolu_demo_explore", type: "Explore", description: "find every use of the old limiter", model: "claude-haiku-5-5", background: false, turn: 2,
    startedAt: START - 75_000,
    runs: [{ prompt: "Find every file that still imports the old `limiter.ts`, and say how each one calls it.", md: "Found 14 usages in 6 files. Most call `limiter(60)` with a number; `billing.ts` passes an options object." }],
  },
];
/** Agents stopped by the person this run. */
const stoppedAgents = new Set<string>();
const agentById = (id: string): DemoAgent | undefined => AGENTS.find((a) => a.id === id);
const demoRunning = (a: DemoAgent): boolean => a.endedAt === undefined && !stoppedAgents.has(a.id);
const demoStatus = (a: DemoAgent): string => (stoppedAgents.has(a.id) ? "stopped" : a.endedAt !== undefined ? "completed" : "running");
function agentSummary(a: DemoAgent) {
  const ended = !demoRunning(a);
  const status = demoStatus(a);
  return {
    id: a.id, call: a.call, turn: a.turn, type: a.type, description: a.description, model: a.model, background: a.background, kind: "subagent", status,
    startedAt: a.startedAt, ...(ended ? { endedAt: a.endedAt ?? START, durationMs: a.durationMs ?? 12_000 } : {}),
    runs: a.runs.length, rev: ended ? 5 : 3, sealed: ended, ...(ended ? {} : { live: { k: a.runs.length, rev: 3 } }), ...(a.edits ? { edits: a.edits } : {}),
  };
}
const agentCounts = () => ({ total: AGENTS.length, running: AGENTS.filter(demoRunning).length });
const runOf = (a: DemoAgent, k: number) => {
  const r = a.runs[k - 1];
  if (!r) return undefined;
  const sealed = k < a.runs.length || !demoRunning(a);
  return { n: k, rev: sealed ? 5 : 3, sealed, prompt: r.prompt, failed: false, items: [{ kind: "text", md: r.md }] };
};
const demoCache = (sealed: boolean, rev: string | null): Record<string, string> =>
  sealed ? { "cache-control": rev ? "public, max-age=31536000, immutable" : "no-cache" } : { "cache-control": "no-store" };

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
        options: {}, turnCount: PROMPTS.length, files: [], agents: agentCounts(),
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
    // The agents (subagent-view): the list, one agent with its runs, a run, and Stop. The ids are the demo's own; anything else is a 404.
    if (req.method === "GET" && path === "agents") return reply(200, { agents: AGENTS.map(agentSummary) }, { "cache-control": "no-cache" });
    const ag = req.method === "GET" ? /^a\/([^/]+)(?:\/r\/(\d+)(?:\.\d+)?)?$/.exec(path) : null;
    if (ag) {
      const a = agentById(decodeURIComponent(ag[1]!));
      if (!a) return reply(404, { error: "not found" });
      const s = agentSummary(a);
      if (ag[2] === undefined) {
        return reply(200, { ...s, runList: a.runs.map((r, i) => ({ n: i + 1, rev: s.sealed || i + 1 < a.runs.length ? 5 : 3, sealed: s.sealed || i + 1 < a.runs.length, prompt: r.prompt, failed: false, counts: { code: 0, diagrams: 0 }, items: 1 })) },
          demoCache(s.sealed, req.url.searchParams.get("rev")));
      }
      const run = runOf(a, Number(ag[2]));
      return run ? reply(200, run, demoCache(run.sealed, req.url.searchParams.get("rev"))) : reply(404, { error: "not found" });
    }
    const stop = req.method === "POST" ? /^agents\/([^/]+)\/stop$/.exec(path) : null;
    if (stop) {
      const a = agentById(decodeURIComponent(stop[1]!));
      if (!a) return reply(404, { error: "not_found", message: "this agent is not known to the session" });
      if (!demoRunning(a)) return reply(200, { result: "not-running" });
      stoppedAgents.add(a.id);
      for (const s of streams) s("agent", agentSummary(a), true);
      return reply(200, { result: "stopped" });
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
          const send = (type: string, data: unknown, noId = false) => { try { ctl.enqueue(enc.encode(`${noId ? "" : `id: ${++seq}\n`}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { /* closed */ } };
          streams.add(send);
          off = () => streams.delete(send);
          ctl.enqueue(enc.encode("retry: 2000\n\n"));
          // every connect gets the agents first, with no id (as the daemon sends them)
          send("agents", { agents: AGENTS.map(agentSummary) }, true);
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
