/**
 * Demo mode: what the stand-in host's data routes serve: `/api/data/snapshot` and a scripted
 * `/api/data/events` stream (subagents and shells ticking, an ez create that fails, one that
 * finishes). Machine names are the demo's stored machines (`vps`, `mac`).
 */
import { onDemoEvent, resetDemoSeq } from "./host-routes/jobs";
import type { AgentSummary, DataEvent, HostCreate, MachineTool, Place, Snapshot, SubagentOrShell } from "../host/api";

const REPO = "acme/app";
const place = (machine: string, folder: string, branch: string, ahead = 0, behind = 0, linked = false): Place => ({
  machine, folder, repo: REPO, top: folder, branch, ahead, behind, linked,
});
const unit = (id: string, kind: string, description: string, state: string, startedAt: number, endedAt: number | null = null): SubagentOrShell => ({ id, kind, description, state, startedAt, endedAt });

function summary(o: Partial<AgentSummary> & { folder: string; branch: string }, now: number): AgentSummary {
  const subagents = o.subagents ?? [];
  const shells = o.shells ?? [];
  return {
    session: "demo", title: null, model: "claude-opus", modelName: "Opus", context: 0.42, contextText: "42% context", ...o,
    subagents, shells,
    running: { subagents: subagents.filter((s) => s.state === "running").length, shells: shells.filter((s) => s.state === "running").length },
    lineage: o.lineage ?? { parent: 0, forks: 0 },
    ...(now ? {} : {}),
  };
}

const create = (o: Partial<HostCreate> & { id: string; branch: string; repo: string }): HostCreate => ({ space: "", state: "creating", name: o.branch, ...o });

export function demoSnapshot(now = Date.now()): Snapshot {
  const ago = (s: number) => now - s * 1000;
  const fr = (ok: boolean, machine: string): MachineTool["fr"] => ok
    ? { ok: true, state: "available", version: "0.4.2" }
    : { ok: false, state: "missing", reason: `fr is not installed on ${machine}` };
  return {
    seq: 1,
    machine: "studio",
    actions: ["new-space", "agent", "fork", "resume", "watch"],
    tools: {
      ez: { ok: true, state: "available", version: "1.8.0" },
      fr: { ok: true, state: "available", version: "0.4.2" },
      gh: { ok: true, state: "available", version: "2.60.0" },
      git: { ok: true, state: "available", version: "2.46.0" },
    },
    machineTools: { studio: { reachable: true, fr: fr(true, "studio") }, vps: { reachable: true, fr: fr(true, "vps") }, mac: { reachable: true, fr: fr(false, "mac") } },
    agents: {
      // t1 has an open permission ask with its own choices (the Inbox row offers them); t9 has no Claude session yet (its terminal opens).
      "vps/t1": summary({ folder: "/home/me/code/api", branch: "mobile-tree", title: "Edit src/middleware/limit.ts?",
        conversation: { available: true },
        asks: [{ id: "ask1", kind: "permission", summary: "Edit src/middleware/limit.ts", answerable: true, choices: [{ id: "allow_once", label: "Allow once" }, { id: "deny", label: "Deny and interrupt" }] }],
        subagents: [unit("sa1", "general-purpose", "Find where limits are read", "running", ago(80)), unit("sa2", "Explore", "List the users routes", "done", ago(200), ago(60))],
        shells: [unit("sh1", "shell", "npm run dev", "running", ago(300))] }, now),
      "vps/t7": summary({ folder: "/home/me/code/web-wt/checkout-v2", branch: "checkout-v2", conversation: { available: true },
        subagents: [unit("sa3", "general-purpose", "Port the cart totals", "running", ago(40)), unit("sa4", "general-purpose", "Update the cart tests", "running", ago(20))],
        shells: [unit("sh2", "monitor", "tail -f test.log", "running", ago(100))] }, now),
      "vps/t9": summary({ folder: "/home/me/code/web-wt/checkout-v2-fix-2", branch: "checkout-v2-fix-2", conversation: { available: false, reason: "no-session" } }, now),
      "vps/t11": summary({ folder: "/home/me/code/api-fix", branch: "fix-login", conversation: { available: true }, shells: [unit("sh3", "shell", "npm test", "running", ago(30))] }, now),
      "vps/t12": summary({ folder: "/home/me/code/api", branch: "mobile-tree", conversation: { available: true } }, now),
    },
    places: {
      "vps|/home/me/code/api": place("vps", "/home/me/code/api", "mobile-tree", 2, 0),
      "vps|/home/me/code/web": place("vps", "/home/me/code/web", "retry-wip", 0, 3),
      "vps|/home/me/code/web-wt/checkout-v2": place("vps", "/home/me/code/web-wt/checkout-v2", "checkout-v2", 5, 0, true),
      "vps|/home/me/code/web-wt/checkout-v2-fix": place("vps", "/home/me/code/web-wt/checkout-v2-fix", "checkout-v2-fix", 1, 0, true),
      "vps|/home/me/code/web-wt/checkout-v2-fix-2": place("vps", "/home/me/code/web-wt/checkout-v2-fix-2", "checkout-v2-fix-2", 0, 0, true),
      "vps|/home/me/code/api-fix": place("vps", "/home/me/code/api-fix", "fix-login", 1, 0, true),
    },
    jobs: [],
    creates: [create({ id: "cr1", branch: "cart-rewrite", repo: "/home/me/code/web" })],
    watches: ["vps/t11"],
    prPoller: { holder: "studio", state: "idle", text: "Polled 2 min ago" },
  };
}

/** The scripted events after the snapshot, as `[ms after connect, event]` (seq follows the snapshot's 1). */
export function demoScript(now = Date.now()): [number, DataEvent][] {
  const base = demoSnapshot(now);
  const t1 = base.agents["vps/t1"]!;
  const t7 = base.agents["vps/t7"]!;
  const upd = (s: AgentSummary, subagents: SubagentOrShell[], shells: SubagentOrShell[]): AgentSummary => ({
    ...s, subagents, shells,
    running: { subagents: subagents.filter((x) => x.state === "running").length, shells: shells.filter((x) => x.state === "running").length },
  });
  const cr2 = create({ id: "cr2", branch: "dark-mode", repo: "/home/me/code/api" });
  return [
    [2500, { type: "agent", seq: 2, key: "vps/t1", value: upd(t1, [...t1.subagents, unit("sa5", "general-purpose", "Check the rate-limit tests", "running", now + 2500)], t1.shells) }],
    [4500, { type: "create", seq: 3, key: "cr2", value: cr2 }],
    [7000, { type: "agent", seq: 4, key: "vps/t7", value: upd(t7, t7.subagents.map((s) => (s.id === "sa4" ? { ...s, state: "done", endedAt: now + 7000 } : s)), t7.shells) }],
    [9000, { type: "create", seq: 5, key: "cr2", value: { ...cr2, state: "failed", error: "ez: branch dark-mode already exists", log: "/home/me/.local/state/ez/jobs/dark-mode.log" } }],
    [13000, { type: "create", seq: 6, key: "cr1", value: create({ id: "cr1", branch: "cart-rewrite", repo: "/home/me/code/web", state: "ready", space: "s-cart", terminal: "t20" }) }],
    [16000, { type: "create", seq: 7, key: "cr2", gone: true }],
  ];
}

/** `GET /api/data/events` as a stream: the snapshot, the script, then a heartbeat every 25 s. */
export function demoEventStream(): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let beat: ReturnType<typeof setInterval> | undefined;
  let off: (() => void) | undefined;
  return new ReadableStream<Uint8Array>({
    start(ctl) {
      const send = (e: DataEvent) => { const { type, ...rest } = e; try { ctl.enqueue(enc.encode(`event: ${type}\ndata: ${JSON.stringify(rest)}\n\n`)); } catch { /* closed */ } };
      const now = Date.now();
      send({ type: "snapshot", ...demoSnapshot(now) });
      resetDemoSeq();
      off = onDemoEvent(send);
      for (const [ms, e] of demoScript(now)) timers.push(setTimeout(() => send(e), ms));
      beat = setInterval(() => { try { ctl.enqueue(enc.encode(": ping\n\n")); } catch { /* closed */ } }, 25_000);
    },
    cancel() { for (const t of timers) clearTimeout(t); clearInterval(beat); off?.(); },
  });
}
