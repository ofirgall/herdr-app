import { describe, expect, it } from "vitest";
import { startGit, placeKey, type GitTracker } from "../../src/data/git.ts";
import { plain } from "../../../app/src/demo/fake-core";
import { emptyMachine } from "../helpers.ts";
import { dataHost, execScript, waitFor } from "./helpers.ts";
import { gitReads, scriptedRunner, TOOLS } from "./project-helpers.ts";

const withSpaces = (...folders: string[]) => ({
  ...emptyMachine(),
  spaces: folders.map((f, i) => ({ id: `s${i + 1}`, name: f.split("/").pop()!, folder: f, tabs: [] as never[] })),
});

describe("git places: GET /api/places", () => {
  it("is device-authenticated and needs a folder", async () => {
    const h = await dataHost({ runner: scriptedRunner(TOOLS), features: [(ctx) => { startGit(ctx); }] });
    expect((await h.get("/api/places?folder=/x", null)).status).toBe(401);
    expect((await h.get("/api/places")).status).toBe(400);
  });

  it("a linked worktree: branch, ahead/behind, linked, the main repository as repo", async () => {
    const runner = scriptedRunner({ ...TOOLS, ...gitReads("/w/app-x", { common: "/w/app/.git", head: "refs/heads/mobile-tree", counts: "2\t1" }) });
    const h = await dataHost({ runner, features: [(ctx) => { startGit(ctx); }] });
    const { status, json } = await h.get("/api/places?folder=/w/app-x");
    expect(status).toBe(200);
    expect(json).toEqual({ machine: "testbox", folder: "/w/app-x", repo: "/w/app", top: "/w/app-x", branch: "mobile-tree", ahead: 2, behind: 1, linked: true });
  });

  it("a main checkout is not linked; only ref reads are used", async () => {
    const runner = scriptedRunner({ ...TOOLS, ...gitReads("/w/app", { common: "/w/app/.git" }) });
    const h = await dataHost({ runner, features: [(ctx) => { startGit(ctx); }] });
    expect((await h.get("/api/places?folder=/w/app")).json).toMatchObject({ linked: false, branch: "main", ahead: 0, behind: 0 });
    const git = runner.calls.filter((c) => c.startsWith("git -C"));
    expect(git).toHaveLength(4);
    expect(git.join("\n")).not.toMatch(/status|fetch/);
  });

  it("a detached head is (detached)", async () => {
    const runner = scriptedRunner({ ...TOOLS, ...gitReads("/w/d", { common: "/w/d/.git", head: null, counts: null }) });
    const h = await dataHost({ runner, features: [(ctx) => { startGit(ctx); }] });
    expect((await h.get("/api/places?folder=/w/d")).json).toMatchObject({ branch: "(detached)", ahead: 0, behind: 0 });
  });

  it("not a git repository gives git: null", async () => {
    const runner = scriptedRunner({
      ...TOOLS,
      "git -C /tmp/x rev-parse --path-format=absolute --show-toplevel": { code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git" },
      "git -C /tmp/x rev-parse --path-format=absolute --git-common-dir": { code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git" },
    });
    const h = await dataHost({ runner, features: [(ctx) => { startGit(ctx); }] });
    expect((await h.get("/api/places?folder=/tmp/x")).json).toEqual({ machine: "testbox", folder: "/tmp/x", git: null });
  });

  it("any other failure is unsure: 503, not git: null", async () => {
    const runner = scriptedRunner({ ...TOOLS, "git -C /w/t rev-parse --path-format=absolute --show-toplevel": { code: null, error: "timeout" } });
    const h = await dataHost({ runner, features: [(ctx) => { startGit(ctx); }] });
    const r = await h.get("/api/places?folder=/w/t");
    expect(r.status).toBe(503);
    expect(r.json).toMatchObject({ unavailable: "git" });
  });

  it("a remote place is read through machine.exec with the machine named", async () => {
    const remote = Object.fromEntries(Object.entries(gitReads("/home/dev/app", { common: "/home/dev/app/.git", head: "refs/heads/dev", counts: "0\t3" })).map(([k, v]) => [`on:devbox ${k}`, v]));
    const h = await dataHost({
      machine: { ...emptyMachine(), remotes: [{ name: "devbox", state: "connected", installed: [], spaces: [] }] },
      runner: scriptedRunner(TOOLS), scripts: { "machine.exec": execScript(remote) },
      features: [(ctx) => { startGit(ctx); }],
    });
    const r = await h.get("/api/places?machine=devbox&folder=/home/dev/app");
    expect(r.json).toEqual({ machine: "devbox", folder: "/home/dev/app", repo: "/home/dev/app", top: "/home/dev/app", branch: "dev", ahead: 0, behind: 3, linked: false });
    const exec = h.core.callsOf("machine.exec").filter((c) => c.argv[0] === "git");
    expect(exec).toHaveLength(4);
    expect(exec.every((c) => c.on === "devbox" && c.argv[1] === "-C")).toBe(true);
    expect((await h.get("/api/places?machine=nope&folder=/x")).status).toBe(404);
  });
});

describe("git places: the tracker", () => {
  const FAST = { refreshMs: 60, debounceMs: 20, syncMs: 20 };

  async function tracked(machine = withSpaces("/w/app-x"), table = gitReads("/w/app-x", { common: "/w/app/.git", head: "refs/heads/a", counts: "1\t0" }), fast: object = FAST) {
    const runner = scriptedRunner({ ...TOOLS, ...table });
    let tracker!: GitTracker;
    const watchers: { dir: string; cb: (e: string, f: string | null) => void; closed: boolean }[] = [];
    const h = await dataHost({
      machine, runner,
      features: [(ctx) => { tracker = startGit(ctx, { ...fast, watch: (dir, _o, cb) => { const w = { dir, cb, closed: false }; watchers.push(w); return { close: () => { w.closed = true; } }; } }); }],
    });
    return { h, runner, tracker, watchers };
  }
  const key = placeKey("testbox", "/w/app-x");

  it("does nothing until a stream is open, then streams a place for each layout space folder", async () => {
    const { h, runner } = await tracked();
    await new Promise((r) => setTimeout(r, 120));
    expect(runner.calls.filter((c) => c.startsWith("git -C"))).toEqual([]);
    const s = await h.stream("/api/data/events");
    await waitFor(() => h.data.hub.get("place", key));
    expect(h.data.hub.get("place", key)).toMatchObject({ branch: "a", ahead: 1, linked: true, repo: "/w/app" });
    expect(s.events.map((e) => e.event)).toContain("snapshot");
    await waitFor(() => s.events.some((e) => e.event === "place"));
    expect(s.events.find((e) => e.event === "place")!.data).toMatchObject({ key, value: { branch: "a" } });
  });

  it("also tracks the cwd of a live terminal", async () => {
    const m = { ...withSpaces(), terminals: [plain("t1", "shell", "/w/term", "", "")] };
    const { h } = await tracked(m, gitReads("/w/term", { common: "/w/term/.git" }));
    await h.stream("/api/data/events");
    await waitFor(() => h.data.hub.get("place", placeKey("testbox", "/w/term")));
  });

  it("a read that fails keeps the last facts (the timeout rule)", async () => {
    const { h, runner } = await tracked();
    await h.stream("/api/data/events");
    await waitFor(() => h.data.hub.get("place", key));
    const before = h.data.hub.get("place", key);
    runner.table["git -C /w/app-x rev-parse --path-format=absolute --show-toplevel"] = { code: null, error: "timeout" };
    const calls = runner.calls.length;
    await waitFor(() => runner.calls.length > calls + 4, 1500); // a few refresh cycles ran
    expect(h.data.hub.get("place", key)).toEqual(before);
    // the on-demand read answers the last facts too
    expect((await h.get("/api/places?folder=/w/app-x")).json).toEqual(before);
  });

  it("a change in the local git folder refreshes within the debounce; object writes do not", async () => {
    const { h, runner, watchers } = await tracked(undefined, undefined, { ...FAST, refreshMs: 60_000 });
    await h.stream("/api/data/events");
    await waitFor(() => watchers.length > 0);
    expect(watchers[0]!.dir).toBe("/w/app/.git");
    runner.table["git -C /w/app-x rev-list --left-right --count HEAD...@{upstream}"] = "3\t0\n";
    watchers[0]!.cb("change", "objects/ab/cdef");
    await new Promise((r) => setTimeout(r, 100));
    expect((h.data.hub.get("place", key) as any).ahead).toBe(1); // an object write refreshed nothing
    watchers[0]!.cb("change", "logs/HEAD");
    await waitFor(() => (h.data.hub.get("place", key) as any).ahead === 3, 1000);
  });

  it("drops a place no space or terminal uses any more, and stops its watch", async () => {
    const { h, watchers } = await tracked();
    const s = await h.stream("/api/data/events");
    await waitFor(() => h.data.hub.get("place", key) && watchers.length);
    h.fake.m.spaces.length = 0;
    await waitFor(() => s.events.some((e) => e.event === "place" && e.data.gone === true), 1500);
    expect(h.data.hub.get("place", key)).toBeUndefined();
    expect(watchers[0]!.closed).toBe(true);
  });

  it("a remote place of a remote layout goes through machine.exec", async () => {
    const remote = Object.fromEntries(Object.entries(gitReads("/home/dev/app", { common: "/home/dev/app/.git" })).map(([k, v]) => [`on:devbox ${k}`, v]));
    const h = await dataHost({
      machine: { ...emptyMachine(), remotes: [{ name: "devbox", state: "connected", installed: [], spaces: [{ id: "s7", name: "app", folder: "/home/dev/app", tabs: [] }] }] },
      runner: scriptedRunner(TOOLS), scripts: { "machine.exec": execScript(remote) },
      features: [(ctx) => { startGit(ctx, FAST); }],
    });
    await h.stream("/api/data/events");
    await waitFor(() => h.data.hub.get("place", placeKey("devbox", "/home/dev/app")));
    expect(h.data.hub.get("place", placeKey("devbox", "/home/dev/app"))).toMatchObject({ machine: "devbox", branch: "main" });
  });
});
