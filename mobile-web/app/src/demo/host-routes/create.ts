/**
 * Demo host routes for GET /api/projects, /api/projects/branches, /api/worktrees, /api/new-space/options
 * and POST /api/actions/new-space and /agent. A plain space is made at once (the fake core adopts it,
 * marked new); a branch goes creating → ready after a few seconds, and a branch named "fail…" fails.
 */
import type { HostCreate } from "../../host/api";
import { emitDemoEvent } from "./jobs";
import { reply, type DemoHandler } from "./index";

/** `machine`: the phone's name for the machine whose core makes the space (default: the paired computer). */
export interface DemoSpawn { (o: { folder: string; name?: string; terminal?: boolean; space?: string; machine?: string }): { address: string; space: string } }
let spawn: DemoSpawn | undefined;
/** The demo's fake core makes the space (set by `demo/index.ts`). */
export const setDemoSpawn = (fn: DemoSpawn): void => { spawn = fn; };
/** Resume makes its space through the same spawner. */
export const demoSpawn: DemoSpawn = (o) => (spawn ? spawn(o) : { address: "t1", space: o.space ?? "s-site" });

const REPOS = [
  { path: "/Users/me/code/site", name: "site", branch: "main", repo: "r-site", is_git: true, default_branch: "main", tags: ["open"] },
  { path: "/Users/me/code/api", name: "api", branch: "mobile-tree", repo: "r-api", is_git: true, default_branch: "main", tags: [] },
  { path: "/Users/me/code/ios", name: "ios", branch: "main", repo: "r-ios", is_git: true, default_branch: "main", tags: [] },
  { path: "/Users/me/notes", name: "notes", branch: null, repo: null, is_git: false, default_branch: null, tags: [] },
];
const WORKSPACES = [{ path: "/Users/me/code/scratch", name: "scratch", repo_id: null, is_git: true }];
const TILES = [
  { key: "claude", name: "Claude Code", tag: "default", takesTask: true, tip: "Starts Claude Code (`claude`), the first agent installed" },
  { key: "terminal", name: "Terminal", tag: null, takesTask: false, tip: "A plain shell, nothing else started" },
  { key: "codex", name: "Codex", tag: null, takesTask: true, tip: "Starts Codex (`codex --no-daemon`)" },
];
const BRANCHES = [
  { name: "mobile-tree", open: true, checkout: "/Users/me/code/api", origin: false, current: true, isDefault: false, committedAt: "2026-12-16T10:00:00Z" },
  { name: "fix-login", open: false, checkout: "/Users/me/code/api-fix", origin: false, committedAt: "2026-12-15T10:00:00Z" },
  { name: "dark-mode", open: false, checkout: null, origin: true, committedAt: "2026-12-10T10:00:00Z" },
  { name: "main", open: false, checkout: null, origin: false, isDefault: true, committedAt: "2026-12-01T10:00:00Z" },
];

let n = 0;
const known = new Map<string, unknown>();

export const routes: DemoHandler[] = [
  ({ method, path, url }) => {
    if (method === "GET" && path === "/api/new-space/options") {
      const remote = !!url.searchParams.get("machine");
      return reply(200, { tiles: TILES, cards: remote ? REPOS.slice(0, 2).map((c) => ({ ...c, repo: null })) : REPOS, suggestedBranch: "wip-1217", ez: !remote });
    }
    if (method === "GET" && path === "/api/projects") return reply(200, { repos: REPOS, workspaces: WORKSPACES });
    if (method === "GET" && path === "/api/projects/branches") return reply(200, { branches: BRANCHES });
    if (method === "GET" && path === "/api/worktrees") {
      const folder = url.searchParams.get("folder") ?? "";
      return reply(200, {
        repo: { main: folder, top: folder },
        worktrees: [
          { path: folder, branch: "main", main: true, locked: false, lastCommitAt: Date.now() - 3600_000, space: null },
          { path: `${folder}-fix`, branch: "fix-login", main: false, locked: false, lastCommitAt: Date.now() - 86400_000 * 2, space: null },
        ],
        more: 0,
      });
    }
    return undefined;
  },
  ({ method, path, body }) => {
    if (method !== "POST" || (path !== "/api/actions/new-space" && path !== "/api/actions/agent")) return undefined;
    const id = String(body.requestId ?? "");
    if (id && known.has(id)) return reply(200, known.get(id));
    const answer = (a: unknown) => { if (id) known.set(id, a); return reply(200, a); };
    if (path === "/api/actions/agent") {
      const made = spawn?.({ folder: "/Users/me/code/site" });
      return answer({ terminal: made?.address ?? "t1", space: made?.space ?? "s-site" });
    }
    const folder = String(body.folder ?? "");
    if (!folder.startsWith("/") && !folder.startsWith("~")) return reply(400, { error: "Choose a folder: a full path that starts with / or ~." });
    const branch = String(body.branch ?? "").trim();
    if (!branch) {
      const made = spawn?.({ folder, ...(body.name ? { name: String(body.name) } : {}), terminal: body.tile === "terminal" });
      return answer({ terminal: made?.address ?? "t1", space: made?.space ?? "s-site" });
    }
    if (branch === "mobile-tree") return answer({ focus: "s-site", space: "s-site" });
    const cid = `dc${++n}`;
    const space = `s-new-${n}`;
    const fact: HostCreate = { id: cid, branch, repo: folder, space, state: "creating", name: String(body.name || branch) };
    emitDemoEvent({ type: "create", key: cid, value: fact });
    if (/^fail/.test(branch)) {
      setTimeout(() => emitDemoEvent({ type: "create", key: cid, value: { ...fact, state: "failed", error: `ez: could not make ${branch}`, log: "/home/me/.local/state/ez/jobs/demo-failure.log" } }), 4000);
      setTimeout(() => emitDemoEvent({ type: "create", key: cid, gone: true }), 16000);
    } else {
      setTimeout(() => {
        const made = spawn?.({ folder: `${folder}-${branch}`, name: fact.name, space, terminal: body.tile === "terminal" });
        emitDemoEvent({ type: "create", key: cid, value: { ...fact, state: "ready", ...(made ? { terminal: made.address } : {}) } });
      }, 5000);
    }
    return answer({ creating: cid, space });
  },
];
