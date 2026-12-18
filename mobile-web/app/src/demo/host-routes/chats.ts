/**
 * Demo host routes for GET /api/chats, GET /api/chats/:machine/:id and POST /api/actions/resume.
 * 3 agents (claude, codex, pi), 2 accounts, and three machines the way the host answers them:
 * studio (this computer) at once, vps after 2 s, mac without fr (503 `fr`). Only machines in the demo snapshot's
 * `machineTools` are asked by the app.
 */
import { inScope } from "@herdr/agent-model/fr.js";
import type { ChatPreview, ChatRow } from "../../host/api";
import type { DemoHandler } from "./index";
import { reply } from "./index";
import { demoSpawn } from "./create";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How long each machine takes to answer (ms). */
export const DEMO_CHAT_DELAY: Record<string, number> = { studio: 0, vps: 2000 };

interface Seed { id: string; agent: string; account: string; title: string | null; dir: string; ageMin: number; messages: number; running?: string; turns: [string, string][] }

const SEEDS: Record<string, Seed[]> = {
  studio: [
    { id: "c-pair-1", agent: "claude", account: "me", title: "fix pairing race", dir: "/home/me/code/api", ageMin: 25, messages: 18, turns: [["user", "the pairing request can race with the poll, can you look?"], ["agent", "Found it: the poll reads the state before the confirm lands. I'll serialize them."], ["user", "ok, add a test for the pairing path too"]] },
    { id: "c-pair-2", agent: "codex", account: "work", title: "pairing codes expire too early", dir: "/home/me/code/web", ageMin: 60 * 5, messages: 9, turns: [["user", "pairing codes expire after 30 s, why?"], ["agent", "The expiry is counted from creation, not from the first wrong guess."]] },
    { id: "c-notes-1", agent: "pi", account: "me", title: null, dir: "/home/me/notes", ageMin: 60 * 30, messages: 4, turns: [["user", "summarise yesterday's notes"], ["agent", "Three threads: the billing bug, the relay deploy, and the Q1 plan."]] },
    { id: "c-open-1", agent: "claude", account: "me", title: "add the tree endpoint", dir: "/home/me/code/api", ageMin: 50, messages: 31, running: "t12", turns: [["user", "add the tree endpoint"], ["agent", "Wrote src/tree.ts and a route for it."]] },
  ],
  vps: [
    { id: "v-pair-1", agent: "claude", account: "work", title: "pairing on the vps relay", dir: "/home/me/code/relay", ageMin: 60 * 2, messages: 22, turns: [["user", "pairing through the relay drops the token"], ["agent", "The relay trims the Authorization header on upgrade; I'll pass it in the query."]] },
    { id: "v-pi-1", agent: "pi", account: "me", title: "notes on pairing", dir: "/home/me/notes", ageMin: 60 * 48, messages: 6, turns: [["user", "jot down what we decided about pairing"], ["agent", "Codes are single use, 10 minutes, and locked after 3 wrong tries."]] },
    { id: "v-deploy-1", agent: "codex", account: "work", title: "deploy script for the relay", dir: "/home/me/code/relay", ageMin: 60 * 26, messages: 12, turns: [["user", "write the deploy script"], ["agent", "Added scripts/deploy.sh with a health check at the end."]] },
    // The running agents of the demo's vps (their terminals carry these session ids), a fork and an old chat.
    { id: "c-limit", agent: "claude", account: "me", title: "rate-limit the users endpoint", dir: "/home/me/code/api", ageMin: 2, messages: 14, running: "t1", turns: [["user", "rate-limit the users endpoint, make the limit configurable"], ["agent", "I'd like to edit src/middleware/limit.ts to read the limit from the environment."]] },
    { id: "x-flaky", agent: "codex", account: "work", title: "fix the flaky checkout test", dir: "/home/me/code/web", ageMin: 6, messages: 8, running: "t2", turns: [["user", "fix the flaky checkout test"], ["agent", "Looking at test/checkout.spec.ts…"]] },
    { id: "c-audit", agent: "claude", account: "me", title: "audit table migration", dir: "/home/me/code/api", ageMin: 14, messages: 26, running: "t3", turns: [["user", "write the migration for the audit table"], ["agent", "The audit table is in. Run it on staging next?"]] },
    { id: "p-notes", agent: "pi", account: "me", title: "summarise yesterday's notes", dir: "/home/me/notes", ageMin: 95, messages: 4, running: "t4", turns: [["user", "summarise yesterday's notes"], ["agent", "Three threads: the billing bug, the relay deploy, and the Q1 plan."]] },
    { id: "c-cart", agent: "claude", account: "me", title: "port the cart to the new api", dir: "/home/me/code/web-wt/checkout-v2", ageMin: 4, messages: 9, running: "t7", turns: [["user", "port the cart to the new api"], ["agent", "Reading src/cart.ts first."]] },
    { id: "x-cart-fix", agent: "codex", account: "work", title: "cart totals", dir: "/home/me/code/web-wt/checkout-v2-fix", ageMin: 9, messages: 5, running: "t8", turns: [["user", "fix the cart totals"], ["agent", "Rounding happens before the discount."]] },
    { id: "c-login", agent: "claude", account: "me", title: "fix the login redirect", dir: "/home/me/code/api-fix", ageMin: 12, messages: 11, running: "t11", turns: [["user", "fix the login redirect"], ["agent", "Redirect fixed, tests pass."]] },
    { id: "c-open-1", agent: "claude", account: "me", title: "add the tree endpoint", dir: "/home/me/code/api", ageMin: 50, messages: 31, running: "t12", turns: [["user", "add the tree endpoint"], ["agent", "Wrote src/tree.ts and a route for it."]] },
    { id: "c-limit-fork", agent: "claude", account: "me", title: "limits per account instead", dir: "/home/me/code/api", ageMin: 60 * 5, messages: 6, turns: [["user", "what if the limit is per account?"], ["agent", "Then the key is the account id; the middleware gets one more lookup."]] },
    { id: "c-gone-wt", agent: "claude", account: "me", title: "sqlite store spike", dir: "/home/me/code/.ez/api/sqlite-store", ageMin: 60 * 30, messages: 17, turns: [["user", "try a sqlite store for the tree cache"], ["agent", "Prototype works; the migration is the hard part."]] },
    { id: "c-ancient", agent: "claude", account: "me", title: "old spike on the relay", dir: "/home/me/code/relay", ageMin: 60 * 24 * 20, messages: 3, turns: [["user", "spike on the relay"], ["agent", "Done."]] },
  ],
};

const iso = (ageMin: number) => new Date(Date.now() - ageMin * 60_000).toISOString();

function rows(machine: string, q: string, agent: string, account: string): ChatRow[] {
  const words = q.split(/\s+/).filter((w) => w && !/^-?(agent|dir|date|account):/i.test(w)).map((w) => w.toLowerCase());
  return (SEEDS[machine] ?? [])
    .filter((s) => !agent || s.agent === agent)
    .filter((s) => !account || s.account === account)
    .filter((s) => words.every((w) => `${s.title ?? ""} ${s.dir} ${s.turns.map((t) => t[1]).join(" ")}`.toLowerCase().includes(w)))
    .map((s): ChatRow => {
      const snippet = words.length ? s.turns.map(([role, text]) => (role === "user" ? `» ${text}` : `  ${text}`)).join("\n\n") : undefined;
      return {
        id: s.id, machine, terminal: s.running ?? null, account: s.account, at: iso(s.ageMin), timestamp: iso(s.ageMin),
        title: s.title, agent: s.agent, directory: s.dir, message_count: s.messages,
        resume_command: [s.agent, "--resume", s.id],
        ...(snippet ? { snippet } : {}),
      };
    });
}

/** The demo's `git --git-common-dir` of each folder that exists (worktrees share their repo's); a gone worktree has none. */
const REPOS: Record<string, string> = {
  "/home/me/code/api": "/home/me/code/api/.git", "/home/me/code/api-fix": "/home/me/code/api/.git",
  "/home/me/code/web": "/home/me/code/web/.git", "/home/me/code/web-wt/checkout-v2": "/home/me/code/web/.git", "/home/me/code/web-wt/checkout-v2-fix": "/home/me/code/web/.git",
  "/home/me/code/relay": "/home/me/code/relay/.git",
};
/** `claude-forks.tsv`: c-limit-fork was forked from c-limit. */
const LINEAGE = "c-limit-fork\tc-limit\t1700000000000\t\t\n";

const unknown = (machine: string) => !(machine in SEEDS) && machine !== "mac";

export const routes: DemoHandler[] = [
  (req) => {
    if (req.method !== "GET" || req.path !== "/api/chats") return undefined;
    const machine = req.url.searchParams.get("machine") ?? "studio";
    return (async () => {
      await sleep(DEMO_CHAT_DELAY[machine] ?? 0);
      if (machine === "mac") return reply(503, { unavailable: "fr", machine, error: "fr is not installed on mac" });
      if (unknown(machine)) return reply(404, { error: `unknown machine ${machine}` });
      const q = req.url.searchParams.get("q") ?? "";
      // A card's search: the `repo` keys (and `name`s) limit the rows to those repos, worktrees included, as the host does.
      const repos = req.url.searchParams.getAll("repo");
      const scope = repos.length ? { repos } : null;
      const all = rows(machine, q, req.url.searchParams.get("agent") ?? "", req.url.searchParams.get("account") ?? "")
        .filter((r) => inScope({ directory: String(r.directory) }, scope, (f: string) => (machine === "vps" ? REPOS[f] : undefined)));
      const offset = Number(req.url.searchParams.get("offset") ?? 0) || 0;
      const sessions = all.slice(offset);
      const agents = [...new Set(sessions.map((s) => s.agent))];
      const accounts = [...new Set(sessions.map((s) => s.account))];
      return reply(200, { machine, sessions, total: all.length, facets: { agents, accounts } });
    })();
  },
  // The Chats tab's feed: every session of the window, with the lineage and the repo of each folder that exists.
  (req) => {
    if (req.method !== "GET" || req.path !== "/api/chats/recent") return undefined;
    const machine = req.url.searchParams.get("machine") ?? "studio";
    const days = Number(req.url.searchParams.get("days") ?? 14) || 14;
    return (async () => {
      await sleep(DEMO_CHAT_DELAY[machine] ?? 0);
      if (machine === "mac") return reply(503, { unavailable: "fr", machine, error: "fr is not installed on mac" });
      if (unknown(machine)) return reply(404, { error: `unknown machine ${machine}` });
      const sessions = (SEEDS[machine] ?? []).filter((s) => s.ageMin <= days * 24 * 60).map((s) => rows(machine, "", "", "").find((r) => r.id === s.id)!);
      const repos = Object.fromEntries([...new Set(sessions.map((s) => String(s.directory)))].filter((d) => REPOS[d] && machine === "vps").map((d) => [d, REPOS[d]!]));
      const gone = machine === "vps" ? [...new Set(sessions.map((s) => String(s.directory)))].filter((d) => d.includes("/.ez/")) : [];
      return reply(200, { machine, days, sessions, total: sessions.length, lineage: machine === "vps" ? LINEAGE : "", repos, gone, at: Date.now() });
    })();
  },
  // Where a deleted worktree's branch can point (the shared worktreePlan's choices).
  (req) => {
    if (req.method !== "GET" || req.path !== "/api/chats/worktree") return undefined;
    const machine = req.url.searchParams.get("machine") ?? "studio";
    const id = req.url.searchParams.get("id") ?? "";
    const seed = (SEEDS[machine] ?? []).find((s) => s.id === id);
    if (!seed) return reply(404, { error: "that chat is not in the recent results; search again" });
    if (!seed.dir.includes("/.ez/")) return reply(200, { machine, id, folder: seed.dir, gone: false, plan: null });
    const [, root, repoName, name] = /^(.*)\/\.ez\/([^/]+)\/([^/]+)$/.exec(seed.dir)!;
    return reply(200, { machine, id, folder: seed.dir, gone: true, plan: { root: seed.dir, repo: `${root}/${repoName}`, name, layout: "ez", ez: true, registered: true, choices: [
      { id: "local", label: `Local branch ${name}`, ref: name, branch: name },
      { id: "remote", label: `origin/${name}`, ref: `origin/${name}`, branch: name },
      { id: "new", label: "New branch from master", ref: "master", branch: `${name}-2` },
      { id: "ref", label: "Another ref…", needsRef: true },
    ] } });
  },
  (req) => {
    const m = /^\/api\/chats\/([^/]+)\/([^/]+)$/.exec(req.path);
    if (!m || req.method !== "GET") return undefined;
    const machine = decodeURIComponent(m[1]!);
    const id = decodeURIComponent(m[2]!);
    const seed = (SEEDS[machine] ?? []).find((s) => s.id === id);
    if (!seed) return reply(404, { error: "that chat is not in the recent results; search again" });
    const preview: ChatPreview = {
      machine, id, title: seed.title, agent: seed.agent, account: seed.account, directory: seed.dir, at: iso(seed.ageMin),
      turns: [{ role: "other", text: "..." }, ...seed.turns.map(([role, text]) => ({ role, text }))], truncated: false,
    };
    return reply(200, preview);
  },
  (req) => {
    if (req.method !== "POST" || req.path !== "/api/actions/resume") return undefined;
    const { machine = "studio", id, requestId } = req.body ?? {};
    if (!requestId || !id) return reply(400, { error: "requestId and id are required" });
    const seed = (SEEDS[machine] ?? []).find((s) => s.id === id);
    if (!seed) return reply(404, { error: "that chat is not in the recent results; search again" });
    if (seed.agent === "pi") return reply(409, { error: "fr has no resume command for pi" });
    if (seed.running) return reply(200, { machine, focus: seed.running });
    // A new terminal in a new space the desktop marks `herdr.fresh=phone`, one per requestId (a retry gets the same).
    // The terminal is made in that machine's fake core, so the pending space has a terminal to become.
    const key = `${machine}:${requestId}`;
    let made = resumed.get(key);
    if (!made) {
      made = demoSpawn({ machine, folder: seed.dir, ...(seed.title ? { name: seed.title } : {}), space: `s-resume-${String(requestId).slice(0, 6)}` });
      resumed.set(key, made);
    }
    return reply(200, { machine, terminal: made.address, space: made.space });
  },
];

const resumed = new Map<string, { address: string; space: string }>();
