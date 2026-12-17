import { test, expect } from "bun:test";
import { parseModes, plan, runningTerminal, sessionsFile } from "../resume.js";

const cswap = (id) => ({ id, agent: "claude", directory: "/w/app", account: "me@x.io", resume_command: ["cswap", "run", "me@x.io", "--", "--resume", id] });

test("a running session is focused, not opened again", () => {
  const terminals = [{ address: "t9", labels: { "claude.transcript": "/p/-w-app/abc.jsonl" } }];
  expect(plan(cswap("abc"), { terminals })).toEqual({ focus: "t9" });
});

test("sidekick and unrecorded Claude sessions reopen under kv, bare ones as fr runs them", () => {
  const modes = parseModes("abc\tsidekick\nbare1\tbare\nbare1\tsidekick\n");
  expect(plan(cswap("abc"), { modes })).toEqual({ folder: "/w/app", argv: ["kv", "--ai", "--", "cswap", "me@x.io", "--resume", "abc"] });
  expect(plan(cswap("new"), { modes }).argv.slice(0, 3)).toEqual(["kv", "--ai", "--"]);
  expect(plan(cswap("bare1"), { modes }).argv).toEqual(cswap("bare1").resume_command);
  const env = { id: "e", directory: "/w", resume_command: ["env", "-u", "CLAUDE_CONFIG_DIR", "claude", "--resume", "e"] };
  expect(plan(env).argv).toEqual(["kv", "--ai", "--", "claude", "--resume", "e"]);
  const plain = { id: "p", directory: "/w", resume_command: ["claude", "--dangerously-skip-permissions", "--resume", "p"] };
  expect(plan(plain).argv).toEqual(["kv", "--ai", "--", "claude", "--dangerously-skip-permissions", "--resume", "p"]);
});

test("other agents keep fr's command; a missing folder opens in home", () => {
  const codex = { id: "c", agent: "codex", directory: "/gone", resume_command: ["codex", "resume", "c"] };
  expect(plan(codex, { folderExists: () => false, home: "/h" })).toEqual({ folder: "/h", argv: ["codex", "resume", "c"] });
  expect(plan({ resume_command: [] })).toBeNull();
});


test("parseModes: first row wins, blank lines and bare ids are skipped", () => {
  expect(parseModes("a\tsidekick\nb\tbare\n\n")).toEqual(new Map([["a", "sidekick"], ["b", "bare"]]));
  expect(parseModes("x\tbare\nx\tsidekick\nlone\n")).toEqual(new Map([["x", "bare"]]));
  expect(parseModes(null)).toEqual(new Map());
});

test("a machine's session modes file", () => {
  expect(sessionsFile("/home/me/.local/state")).toBe("/home/me/.local/state/herdr-app/claude-sessions.tsv");
  expect(sessionsFile("/s/")).toBe("/s/herdr-app/claude-sessions.tsv");
});

test("a running session on another machine is not this machine's", () => {
  const label = { "claude.transcript": "/p/-w-app/abc.jsonl" };
  const terminals = [{ address: "vps/t1", machine: "vps", labels: label }, { address: "t9", labels: label }];
  expect(runningTerminal("abc", terminals)).toBe("t9");
  expect(runningTerminal("abc", terminals, { machine: "vps" })).toBe("vps/t1");
  expect(runningTerminal("abc", [terminals[0]])).toBeNull();
  expect(runningTerminal("abc", [terminals[1]], { machine: "vps" })).toBeNull();
  expect(plan(cswap("abc"), { terminals: [terminals[0]] }).focus).toBeUndefined();
  expect(plan(cswap("abc"), { terminals, machine: "vps" })).toEqual({ focus: "vps/t1" });
  expect(plan(cswap("abc"), { terminals: [terminals[1]], machine: "vps" }).argv[0]).toBe("kv");
});

// --- the matching open space (tab vs space) ---
import { spaceFor, parseRefs, branchRefsArgs, worktreePlan, worktreeArgs } from "../resume.js";
import { goneWorktree } from "../worktrees.js";

const app = { id: "id1", agent: "claude", directory: "/w/app", resume_command: ["claude", "--resume", "id1"] };
const spaces = [
  { id: "s1", folder: "/w/other" },
  { id: "s2", folder: "/w/app/" },
  { id: "s3", folder: "/w/app", machine: "box" },
];

test("scenario: space open - the resume goes to a tab in the space whose folder is the session's", () => {
  const p = plan(app, { spaces });
  expect(p.space).toBe("s2");
  expect(p.folder).toBe("/w/app");
  expect(p.argv.slice(0, 3)).toEqual(["kv", "--ai", "--"]);
});

test("the space must be on the session's machine", () => {
  expect(plan(app, { spaces, machine: "box" }).space).toBe("s3");
  expect(plan(app, { spaces: [spaces[2]] }).space).toBeNull();
});

test("scenario: no space - none matches, so a new space is made", () => {
  expect(plan(app, { spaces: [spaces[0]] }).space).toBeNull();
  expect(plan(app, { spaces: [] })).toMatchObject({ folder: "/w/app", space: null });
});

test("a gone folder never matches a space (it opens in home), and the plan still names space: null", () => {
  const p = plan(app, { spaces, folderExists: () => false, home: "/h" });
  expect(p).toMatchObject({ folder: "/h", space: null });
});

test("without spaces there is no space key; other agents and bare modes are placed too", () => {
  expect("space" in plan(app)).toBe(false);
  const codex = { id: "c", agent: "codex", directory: "/w/app", resume_command: ["codex", "resume", "c"] };
  expect(plan(codex, { spaces })).toEqual({ folder: "/w/app", argv: ["codex", "resume", "c"], space: "s2" });
  expect(plan(app, { spaces, modes: new Map([["id1", "bare"]]) })).toMatchObject({ space: "s2" });
});

test("a running terminal is found by its public session id; focus wins over spaces", () => {
  const terminals = [{ address: "t3", session: { agent: "codex", id: "c" } }];
  const codex = { id: "c", agent: "codex", directory: "/w/app", resume_command: ["codex", "resume", "c"] };
  expect(plan(codex, { terminals, spaces })).toEqual({ focus: "t3" });
  expect(plan(codex, { terminals, machine: "box", spaces })).not.toHaveProperty("focus");
});

test("spaceFor", () => {
  expect(spaceFor("/w/app", spaces)).toBe("s2");
  expect(spaceFor(null, spaces)).toBeNull();
  expect(spaceFor("/w/app", undefined)).toBeNull();
});

// --- recreating a deleted worktree ---
const refs = (...l) => l.join("\n");
const gone = "/Users/me/workspace/personal/.ez/herdr-app/sqlite-store";

test("goneWorktree reads ez's and Claude's layouts", () => {
  expect(goneWorktree(gone)).toEqual({ repo: "/Users/me/workspace/personal/herdr-app", name: "sqlite-store", root: gone, layout: "ez" });
  expect(goneWorktree(`${gone}/src/x`)).toMatchObject({ root: gone });
  expect(goneWorktree("/w/drift/.claude/worktrees/x")).toEqual({ repo: "/w/drift", name: "x", root: "/w/drift/.claude/worktrees/x", layout: "claude" });
  expect(goneWorktree("/w/drift")).toBeNull();
  expect(goneWorktree("")).toBeNull();
});

test("parseRefs: locals, remotes (origin first), no HEAD", () => {
  const r = parseRefs(refs("refs/heads/master", "refs/heads/sqlite-store", "refs/remotes/zed/sqlite-store", "refs/remotes/origin/sqlite-store", "refs/remotes/origin/HEAD", "refs/remotes/origin/master", "", "refs/tags/v1"));
  expect([...r.local]).toEqual(["master", "sqlite-store"]);
  expect(r.remote.get("sqlite-store")).toEqual(["origin", "zed"]);
  expect(r.remote.has("HEAD")).toBe(false);
  expect(parseRefs(undefined).local.size).toBe(0);
  expect(branchRefsArgs()).toEqual(["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]);
});

test("scenario: local branch still exists - all four choices, and each builds its command", () => {
  const p = worktreePlan({ folder: gone, refs: refs("refs/heads/master", "refs/heads/sqlite-store", "refs/remotes/origin/sqlite-store", "refs/remotes/origin/master") });
  expect(p.choices.map((c) => c.label)).toEqual(["Local branch sqlite-store", "origin/sqlite-store", "New branch from master", "Another ref…"]);
  expect(p.repo).toBe("/Users/me/workspace/personal/herdr-app");
  expect(worktreeArgs(p, "local")).toEqual({ cmd: "git", args: ["worktree", "add", gone, "sqlite-store"], cwd: p.repo });
  // the local branch exists: the remote one is checked out detached, never resetting the local branch
  expect(worktreeArgs(p, "remote").args).toEqual(["worktree", "add", "--detach", gone, "origin/sqlite-store"]);
  // the name is taken: the new branch gets another
  expect(worktreeArgs(p, "new").args).toEqual(["worktree", "add", "-b", "sqlite-store-2", gone, "master"]);
  expect(worktreeArgs(p, "ref", " v1.2 ").args).toEqual(["worktree", "add", gone, "v1.2"]);
});

test("pushed only: the remote branch is tracked as a new local one", () => {
  const p = worktreePlan({ folder: gone, refs: refs("refs/heads/main", "refs/remotes/origin/sqlite-store") });
  expect(p.choices.map((c) => c.id)).toEqual(["remote", "new", "ref"]);
  expect(worktreeArgs(p, "remote").args).toEqual(["worktree", "add", "--track", "-b", "sqlite-store", gone, "origin/sqlite-store"]);
  expect(worktreeArgs(p, "new").args).toEqual(["worktree", "add", "-b", "sqlite-store-2", gone, "main"]);
});

test("no branch at all: a new one from the default, or only a typed ref", () => {
  const p = worktreePlan({ folder: gone, refs: refs("refs/heads/master") });
  expect(p.choices.map((c) => c.id)).toEqual(["new", "ref"]);
  expect(worktreeArgs(p, "new").args).toEqual(["worktree", "add", "-b", "sqlite-store", gone, "master"]);
  const bare = worktreePlan({ folder: gone, refs: "" });
  expect(bare.choices.map((c) => c.id)).toEqual(["ref"]);
  expect(worktreePlan({ folder: gone, refs: refs("refs/heads/dev"), defaultBranch: "dev" }).choices[0].label).toBe("New branch from dev");
  // a default that only exists on the remote is branched from there
  expect(worktreeArgs(worktreePlan({ folder: gone, refs: refs("refs/remotes/origin/main") }), "new").args.slice(-1)).toEqual(["origin/main"]);
});

test("ez makes its own layout's new branch; it is told about the repo first when it does not know it", () => {
  const p = worktreePlan({ folder: gone, refs: refs("refs/heads/master"), ez: true, registered: false });
  const c = worktreeArgs(p, "new");
  expect(c.cmd).toBe("ez");
  expect(c.args).toEqual(["--on-create", "none", "session", "new", "sqlite-store", "-r", p.repo, "--json"]);
  expect(c.before).toEqual({ cmd: "ez", args: ["add", p.repo, "--json"], cwd: p.repo });
  expect(worktreeArgs(worktreePlan({ folder: gone, refs: refs("refs/heads/master"), ez: true }), "new").before).toBeUndefined();
  // a renamed branch cannot be made by ez at this path: git does it
  const taken = worktreePlan({ folder: gone, refs: refs("refs/heads/master", "refs/heads/sqlite-store"), ez: true });
  expect(worktreeArgs(taken, "new").cmd).toBe("git");
  // Claude's layout is never ez's
  expect(worktreeArgs(worktreePlan({ folder: "/w/d/.claude/worktrees/x", refs: refs("refs/heads/master"), ez: true }), "new").cmd).toBe("git");
});

test("scenario: not a worktree - no plan; unusable refs and unknown choices are errors", () => {
  expect(worktreePlan({ folder: "/w/scratch/thing", refs: "" })).toBeNull();
  const p = worktreePlan({ folder: gone, refs: "" });
  for (const bad of ["", "  ", "-x", "a b"]) expect(worktreeArgs(p, "ref", bad)).toHaveProperty("error");
  expect(worktreeArgs(p, "local")).toHaveProperty("error");
});

test("scenario: cancel - nothing is built until a choice is passed to worktreeArgs", () => {
  const p = worktreePlan({ folder: gone, refs: refs("refs/heads/master") });
  expect(Object.keys(p)).not.toContain("command");
  expect(p.choices.every((c) => !("args" in c))).toBe(true);
});
