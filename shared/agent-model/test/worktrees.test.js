import { describe, expect, test } from "bun:test";
import { checkouts, lastCommitArgs, parseLastCommit, parseWorktrees, place, spaceOf, worktreeListArgs } from "../worktrees.js";

const PORCELAIN = `worktree /r
HEAD 1111111111111111111111111111111111111111
branch refs/heads/master

worktree /wt/feat-a
HEAD 2222222222222222222222222222222222222222
branch refs/heads/feat/a

worktree /wt/detached
HEAD 3333333333333333333333333333333333333333
detached

worktree /wt/locked
HEAD 4444444444444444444444444444444444444444
branch refs/heads/locked-one
locked reviewing

worktree /wt/gone
HEAD 5555555555555555555555555555555555555555
branch refs/heads/gone
prunable gitdir file points to non-existent location
`;

describe("git commands", () => {
  test("arguments", () => {
    expect(worktreeListArgs()).toEqual(["worktree", "list", "--porcelain"]);
    expect(lastCommitArgs()).toEqual(["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"]);
  });
});

describe("parseWorktrees", () => {
  test("main checkout first, detached head, locked, prunable left out", () => {
    expect(parseWorktrees(PORCELAIN)).toEqual([
      { path: "/r", branch: "master", main: true, locked: false },
      { path: "/wt/feat-a", branch: "feat/a", main: false, locked: false },
      { path: "/wt/detached", branch: null, main: false, locked: false },
      { path: "/wt/locked", branch: "locked-one", main: false, locked: true },
    ]);
  });
  test("a bare lock line and a bare repo", () => {
    expect(parseWorktrees("worktree /r.git\nbare\n\nworktree /wt/x\nHEAD 1\nbranch refs/heads/x\nlocked\n")).toEqual([{ path: "/wt/x", branch: "x", main: true, locked: true }]);
  });
  test("unreadable text gives none", () => {
    expect(parseWorktrees("")).toEqual([]);
    expect(parseWorktrees("fatal: not a git repository")).toEqual([]);
    expect(parseWorktrees(undefined)).toEqual([]);
  });
  test("CRLF output", () => {
    expect(parseWorktrees("worktree C:/r\r\nbranch refs/heads/m\r\n")[0]).toEqual({ path: "C:/r", branch: "m", main: true, locked: false });
  });
});

describe("last commit", () => {
  test("parseLastCommit maps branch to unix seconds", () => {
    expect([...parseLastCommit("master\t300\nfeat/a\t200\nbad\tx\n\n")]).toEqual([["master", 300], ["feat/a", 200], ["bad", 0]]);
  });
  test("checkouts: main first, then the newest commit", () => {
    const list = checkouts(PORCELAIN, "master\t100\nfeat/a\t200\nlocked-one\t300\n");
    expect(list.map((c) => [c.path, c.at])).toEqual([["/r", 100], ["/wt/locked", 300], ["/wt/feat-a", 200], ["/wt/detached", 0]]);
  });
});

describe("place and spaceOf", () => {
  const panes = [{ tab: "t1", cwd: "/wt/feat-a/src" }, { tab: "t2", cwd: null }, { tab: "t3", cwd: "/r/sub" }, { tab: "t4", cwd: "/r" }];
  const A = { id: "A", machine: null, tabs: [{ id: "t1" }], folder: "/elsewhere" };
  const B = { id: "B", tabs: [{ id: "t2" }], folder: "/wt/detached" };
  const C = { id: "C", machine: "vps", tabs: [{ id: "t4" }], folder: "/r" };
  const D = { id: "D", machine: null, tabs: [{ id: "t3" }], folder: "/x" };
  const list = [{ path: "/r" }, { path: "/wt/feat-a" }, { path: "/wt/detached" }];

  test("place: first terminal's live folder, else the space's own", () => {
    expect(place(A, panes)).toBe("/wt/feat-a/src");
    expect(place(B, panes)).toBe("/wt/detached");
    expect(place({ id: "n", tabs: [] }, panes)).toBeNull();
    expect(place(null, panes)).toBeNull();
  });
  test("spaceOf by the first terminal's folder", () => {
    expect(spaceOf("/wt/feat-a", list, null, [A, B], panes)).toBe(A);
  });
  test("spaceOf by the space's own folder when no terminal has one", () => {
    expect(spaceOf("/wt/detached", list, null, [A, B], panes)).toBe(B);
  });
  test("a space is matched on its machine only", () => {
    expect(spaceOf("/r", list, "vps", [A, B, C, D], panes)).toBe(C);
    expect(spaceOf("/r", list, null, [C], panes)).toBeNull();
  });
  test("the deepest checkout wins and no space gives null", () => {
    const nested = [{ path: "/r" }, { path: "/r/sub" }];
    expect(spaceOf("/r", nested, null, [D], panes)).toBeNull();
    expect(spaceOf("/r/sub", nested, null, [D], panes)).toBe(D);
    expect(spaceOf("/nowhere", list, null, [A, B], panes)).toBeNull();
  });
});
