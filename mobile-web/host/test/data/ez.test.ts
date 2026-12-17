import { describe, expect, it } from "vitest";
import { ezFeature } from "../../src/data/ez.ts";
import { dataHost } from "./helpers.ts";
import { scriptedRunner, TOOLS } from "./project-helpers.ts";

const REPOS = JSON.stringify([
  { id: "r2", name: "herdr", path: "/w/herdr", is_git: true, default_branch: "master", branch: "feat/x", last_accessed: "2026-12-10T10:00:00Z", sessions: 3, future_field: 1 },
  { id: "r1", name: "app", path: "/w/app", is_git: true, default_branch: "main", branch: "main", last_accessed: "2026-12-01T10:00:00Z", sessions: 0 },
  { id: "r3", name: "notes", path: "/w/notes", is_git: true, default_branch: "main", branch: null, last_accessed: null, sessions: null },
]);
const WS = JSON.stringify([{ path: "/w/new", name: "new", is_git: true, repo_id: null }, { path: "/w/app", name: "app", is_git: true, repo_id: "r1" }]);
const BRANCHES = JSON.stringify([
  { name: "old", committed_at: "2026-01-01T00:00:00Z", is_default: false, current: false, remote_only: true, checkout: null, session: null },
  { name: "main", committed_at: "2026-12-02T00:00:00Z", is_default: true, current: true, remote_only: false, checkout: "/w/app/", session: null },
  { name: "fix-a", committed_at: "2026-12-05T00:00:00Z", is_default: false, current: false, remote_only: false, checkout: "/w/app-wt/fix-a", session: "fix-a" },
]);

describe("ez projects", () => {
  it("needs a device token", async () => {
    const h = await dataHost({ runner: scriptedRunner(TOOLS), features: [ezFeature] });
    expect((await h.get("/api/projects", null)).status).toBe(401);
    expect((await h.get("/api/projects/branches?repo=r1", null)).status).toBe(401);
  });

  it("lists ez's repos in its order with their fields, and the workspaces", async () => {
    const runner = scriptedRunner({ ...TOOLS, "ez --no-color repo list --json --sort lru": REPOS, "ez --no-color workspace list --json": WS });
    const h = await dataHost({ runner, features: [ezFeature] });
    const { status, json } = await h.get("/api/projects");
    expect(status).toBe(200);
    expect(json.repos.map((r: any) => r.id)).toEqual(["r2", "r1", "r3"]);
    expect(json.repos[0]).toMatchObject({ name: "herdr", path: "/w/herdr", branch: "feat/x", default_branch: "master", sessions: 3 });
    expect(json.repos[2]).toMatchObject({ branch: null, sessions: null });
    expect(json.workspaces).toEqual([{ path: "/w/new", name: "new", is_git: true, repo_id: null }, { path: "/w/app", name: "app", is_git: true, repo_id: "r1" }]);
  });

  it("still lists repos when ez has no `workspace list`", async () => {
    const runner = scriptedRunner({ ...TOOLS, "ez --no-color repo list --json --sort lru": REPOS, "ez --no-color workspace list --json": { code: 2, stderr: "unknown command" } });
    const h = await dataHost({ runner, features: [ezFeature] });
    const { json } = await h.get("/api/projects");
    expect(json.repos).toHaveLength(3);
    expect(json.workspaces).toEqual([]);
  });

  it("branches: open, checkout, origin marks; recent first", async () => {
    const runner = scriptedRunner({ ...TOOLS, "ez --no-color repo branches -r r1 --json": BRANCHES });
    const h = await dataHost({ runner, features: [ezFeature] });
    const { status, json } = await h.get("/api/projects/branches?repo=r1");
    expect(status).toBe(200);
    expect(json.branches.map((b: any) => b.name)).toEqual(["fix-a", "main", "old"]);
    expect(json.branches[0]).toMatchObject({ open: true, checkout: "/w/app-wt/fix-a", origin: false });
    expect(json.branches[1]).toMatchObject({ open: false, checkout: "/w/app", origin: false, current: true, isDefault: true });
    expect(json.branches[2]).toMatchObject({ open: false, checkout: null, origin: true });
  });

  it("branches: caps the list, needs a repo, and passes it as one argument", async () => {
    const many = JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ name: `b${i}`, committed_at: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T00:00:00Z`, is_default: false, current: false, remote_only: false, checkout: null, session: null })));
    const runner = scriptedRunner({ ...TOOLS, "ez --no-color repo branches -r a b;c --json": many });
    const h = await dataHost({ runner, features: [ezFeature] });
    expect((await h.get("/api/projects/branches")).status).toBe(400);
    expect((await h.get("/api/projects/branches?repo=--help")).status).toBe(400);
    const r = await h.get(`/api/projects/branches?repo=${encodeURIComponent("a b;c")}`);
    expect(r.json.branches).toHaveLength(50);
  });

  it("ez missing: both answer 503 unavailable ez with the hint; other routes work", async () => {
    const { "ez --version": _drop, ...noEz } = TOOLS;
    const runner = scriptedRunner(noEz);
    const h = await dataHost({ runner, features: [ezFeature] });
    for (const path of ["/api/projects", "/api/projects/branches?repo=r1"]) {
      const r = await h.get(path);
      expect(r.status).toBe(503);
      expect(r.json).toMatchObject({ unavailable: "ez" });
      expect(r.json.error).toMatch(/ez/);
    }
    expect((await h.get("/api/data/snapshot")).status).toBe(200);
    expect(runner.calls.some((c) => c.startsWith("ez --no-color"))).toBe(false);
  });

  it("unreadable ez output is a 502 with the reason", async () => {
    const runner = scriptedRunner({ ...TOOLS, "ez --no-color repo list --json --sort lru": "not json at all", "ez --no-color workspace list --json": WS });
    const h = await dataHost({ runner, features: [ezFeature] });
    const r = await h.get("/api/projects");
    expect(r.status).toBe(502);
    expect(r.json.error).toMatch(/ez repo list/);
  });
});
