import { describe, expect, it } from "vitest";
import { worktreesFeature } from "../../src/data/worktrees.ts";
import { plain } from "../../../app/src/demo/fake-core";
import { emptyMachine } from "../helpers.ts";
import { dataHost, execScript } from "./helpers.ts";
import { scriptedRunner, TOOLS } from "./project-helpers.ts";

const LIST = (...blocks: string[]) => blocks.join("\n\n") + "\n";
const wt = (path: string, extra: string) => `worktree ${path}\nHEAD 0123456789abcdef\n${extra}`;
const FMT = "--format=%(refname:short)%09%(committerdate:unix) refs/heads";
const reads = (folder: string, list: string, commits: string) => ({
  [`git -C ${folder} worktree list --porcelain`]: list,
  [`git -C ${folder} for-each-ref ${FMT}`]: commits,
});

const MAIN = wt("/w/app", "branch refs/heads/main");
const FIXA = wt("/w/app-wt/fix-a", "branch refs/heads/fix-a");
const FIXB = wt("/w/app-wt/fix-b", "branch refs/heads/fix-b");

describe("GET /api/worktrees", () => {
  it("needs a token and a folder", async () => {
    const h = await dataHost({ runner: scriptedRunner(TOOLS), features: [worktreesFeature] });
    expect((await h.get("/api/worktrees?folder=/w/app", null)).status).toBe(401);
    expect((await h.get("/api/worktrees")).status).toBe(400);
  });

  it("main checkout first, a checkout shown by a space, the others with space null, each with its last commit", async () => {
    const runner = scriptedRunner({ ...TOOLS, ...reads("/w/app", LIST(MAIN, FIXA, FIXB), "main\t1700000000\nfix-a\t1700001000\nfix-b\t1700005000\n") });
    const h = await dataHost({
      runner, features: [worktreesFeature],
      machine: { ...emptyMachine(), spaces: [{ id: "s7", name: "fix-a", folder: "/w/app-wt/fix-a", tabs: [] }] },
    });
    const { status, json } = await h.get("/api/worktrees?folder=/w/app");
    expect(status).toBe(200);
    expect(json.repo).toEqual({ main: "/w/app", top: "/w/app" });
    expect(json.more).toBe(0);
    expect(json.worktrees).toEqual([
      { path: "/w/app", branch: "main", main: true, locked: false, lastCommitAt: 1700000000_000, space: null },
      { path: "/w/app-wt/fix-b", branch: "fix-b", main: false, locked: false, lastCommitAt: 1700005000_000, space: null },
      { path: "/w/app-wt/fix-a", branch: "fix-a", main: false, locked: false, lastCommitAt: 1700001000_000, space: "s7" },
    ]);
  });

  it("a detached and a locked checkout; top is the checkout holding the folder", async () => {
    const list = LIST(MAIN, wt("/w/app-wt/det", "detached"), wt("/w/app-wt/lk", "branch refs/heads/lk\nlocked in use"));
    const runner = scriptedRunner({ ...TOOLS, ...reads("/w/app-wt/lk/src", list, "main\t10\nlk\t20\n") });
    const h = await dataHost({ runner, features: [worktreesFeature] });
    const { json } = await h.get("/api/worktrees?folder=/w/app-wt/lk/src");
    expect(json.repo).toEqual({ main: "/w/app", top: "/w/app-wt/lk" });
    const det = json.worktrees.find((w: any) => w.path === "/w/app-wt/det");
    const lk = json.worktrees.find((w: any) => w.path === "/w/app-wt/lk");
    expect(det).toMatchObject({ branch: null, locked: false, lastCommitAt: null });
    expect(lk).toMatchObject({ branch: "lk", locked: true });
    expect(json.worktrees[0].main).toBe(true);
  });

  it("a space whose terminal is in a checkout shows it", async () => {
    const runner = scriptedRunner({ ...TOOLS, ...reads("/w/app", LIST(MAIN, FIXA), "main\t1\nfix-a\t2\n") });
    const term = plain("t1", "shell", "/w/app-wt/fix-a/src", "", "");
    const h = await dataHost({
      runner, features: [worktreesFeature],
      machine: { ...emptyMachine(), terminals: [term], spaces: [{ id: "s2", name: "x", folder: "/w/app", tabs: [{ id: "c1", name: "sh", root: { id: "p1", type: "block", content: { terminal: "t1" } } }] }] },
    });
    const { json } = await h.get("/api/worktrees?folder=/w/app");
    expect(json.worktrees.find((w: any) => w.path === "/w/app-wt/fix-a").space).toBe("s2");
    expect(json.worktrees.find((w: any) => w.path === "/w/app").space).toBeNull();
  });

  it("a remote machine goes through machine.exec, with its own layout's space ids", async () => {
    const remote = {
      "on:devbox git -C /home/dev/app worktree list --porcelain": LIST(wt("/home/dev/app", "branch refs/heads/main"), wt("/home/dev/app-wt/x", "branch refs/heads/x")),
      [`on:devbox git -C /home/dev/app for-each-ref ${FMT}`]: "main\t5\nx\t9\n",
    };
    const runner = scriptedRunner(TOOLS);
    const h = await dataHost({
      runner, features: [worktreesFeature], scripts: { "machine.exec": execScript(remote) },
      machine: { ...emptyMachine(), remotes: [{ name: "devbox", state: "connected", installed: [], spaces: [{ id: "s3", name: "x", folder: "/home/dev/app-wt/x", tabs: [] }] }] },
    });
    const { status, json } = await h.get("/api/worktrees?machine=devbox&folder=/home/dev/app");
    expect(status).toBe(200);
    expect(json.worktrees.map((w: any) => [w.path, w.space])).toEqual([["/home/dev/app", null], ["/home/dev/app-wt/x", "s3"]]);
    const calls = h.core.callsOf("machine.exec").filter((c) => c.argv[0] === "git");
    expect(calls.map((c) => c.on)).toEqual(["devbox", "devbox"]);
    expect(runner.calls.some((c) => c.startsWith("git -C /home/dev"))).toBe(false);
    expect((await h.get("/api/worktrees?machine=nope&folder=/x")).status).toBe(404);
  });

  it("a folder outside git: repo null, no worktrees", async () => {
    const runner = scriptedRunner({
      ...TOOLS,
      "git -C /tmp/x worktree list --porcelain": { code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git" },
      [`git -C /tmp/x for-each-ref ${FMT}`]: { code: 128, stderr: "fatal: not a git repository" },
    });
    const h = await dataHost({ runner, features: [worktreesFeature] });
    expect((await h.get("/api/worktrees?folder=/tmp/x")).json).toEqual({ repo: null, worktrees: [], more: 0 });
  });

  it("lists at most 50 and counts the rest in `more`", async () => {
    const blocks = [MAIN, ...Array.from({ length: 59 }, (_, i) => wt(`/w/app-wt/b${i}`, `branch refs/heads/b${i}`))];
    const runner = scriptedRunner({ ...TOOLS, ...reads("/w/app", LIST(...blocks), "") });
    const h = await dataHost({ runner, features: [worktreesFeature] });
    const { json } = await h.get("/api/worktrees?folder=/w/app");
    expect(json.worktrees).toHaveLength(50);
    expect(json.more).toBe(10);
    expect(json.worktrees[0].main).toBe(true);
  });

  it("git that cannot run answers 503", async () => {
    const h = await dataHost({ runner: scriptedRunner(TOOLS), features: [worktreesFeature] });
    const r = await h.get("/api/worktrees?folder=/w/app");
    expect(r.status).toBe(503);
    expect(r.json).toMatchObject({ unavailable: "git" });
  });
});
