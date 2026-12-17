import { describe, expect, test } from "bun:test";
import { jobListArgs, newDone, newFailures, parseBranches, parseError, parseJobs, parseRepos, parseWorkspace, running, sessionNewArgs } from "../ez.js";

const job = (id, over = {}) => ({
  id, kind: "create", status: "failed", session_name: `s-${id}`, error: "boom", log: `/j/${id}.log`,
  repo_path: "/r", path: null, stage: null, ...over,
});

describe("job filters", () => {
  test("newFailures: failed creates not seen yet", () => {
    const jobs = [job("a"), job("b", { status: "running" }), job("c", { kind: "delete" }), job("d"), job("e", { status: "done" })];
    expect(newFailures(jobs, new Set(["d"])).map((j) => j.id)).toEqual(["a"]);
    expect(newFailures(undefined, new Set())).toEqual([]);
  });
  test("newDone: finished creates with a checkout, not seen yet", () => {
    const jobs = [job("a", { status: "done", path: "/w/a" }), job("b", { status: "done" }), job("c", { status: "done", path: "/w/c" })];
    expect(newDone(jobs, new Set(["c"])).map((j) => j.id)).toEqual(["a"]);
  });
  test("running: creates in progress with their repo", () => {
    const jobs = [job("a", { status: "running", stage: "git-worktree" }), job("b", { status: "running", repo_path: null }), job("c", { status: "running", kind: "delete" })];
    expect(running(jobs)).toEqual([{ id: "a", name: "s-a", repoPath: "/r", stage: "git-worktree" }]);
  });
});


describe("sessionNewArgs onCreate", () => {
  test("the default output is unchanged", () => {
    expect(sessionNewArgs("b", "/r")).toEqual(["session", "new", "b", "-r", "/r", "--json"]);
    expect(sessionNewArgs("b", "/r", { background: true })).toEqual(["--on-create", "herdr", "session", "new", "b", "-r", "/r", "--json", "--background"]);
  });
  test("none writes --on-create none, with or without background", () => {
    expect(sessionNewArgs("b", "/r", { onCreate: "none" })).toEqual(["--on-create", "none", "session", "new", "b", "-r", "/r", "--json"]);
    expect(sessionNewArgs("b", "/r", { background: true, onCreate: "none" })).toEqual(["--on-create", "none", "session", "new", "b", "-r", "/r", "--json", "--background"]);
  });
});

describe("parsers never throw", () => {
  const garbage = ["", "error: nope", "ez: [plugin:x] boom", "{", "null", "42", '"s"', undefined, null];
  test("unreadable output is an empty result with the reason", () => {
    for (const parse of [parseRepos, parseWorkspace, parseBranches]) {
      for (const g of garbage) {
        const r = parse(g);
        expect(r).toEqual([]);
        expect(parseError(r)).toBeTruthy();
      }
    }
    for (const g of garbage) {
      const r = parseJobs(g);
      expect(r.dir).toBeNull();
      expect(r.jobs).toEqual([]);
      expect(parseError(r)).toBeTruthy();
    }
  });
  test("a read list has no error", () => {
    expect(parseError(parseRepos("[]"))).toBeNull();
    expect(parseError(parseJobs('{"dir":"/j","jobs":[]}'))).toBeNull();
  });
  test("unknown fields are ignored and odd entries dropped", () => {
    const r = parseRepos(JSON.stringify([{ id: "a", path: "/a/", brand_new: { x: 1 } }, null, 3, { name: "no path" }]));
    expect(r).toEqual([{ id: "a", name: "a", path: "/a", is_git: true, default_branch: null, branch: null, last_accessed: null, sessions: null }]);
    expect(parseBranches(JSON.stringify([{ name: "x", future: 1 }, "x"]))).toEqual([{ name: "x", committed_at: null, is_default: false, current: false, remote_only: false, checkout: null, session: null }]);
    expect(parseWorkspace(JSON.stringify([{ path: "/w/p", extra: true }]))).toEqual([{ path: "/w/p", name: "p", is_git: true, repo_id: null }]);
  });
  test("lines that are not JSON before the JSON are skipped", () => {
    const out = `[plugin:herdr] warming up\nwarning: something\n${JSON.stringify([{ path: "/a" }])}\n`;
    expect(parseRepos(out).map((r) => r.path)).toEqual(["/a"]);
    expect(parseError(parseRepos(out))).toBeNull();
  });
  test("a list where ez answers an object (and the reverse) is an error", () => {
    expect(parseError(parseRepos('{"repos":[]}'))).toMatch(/expected a list/);
    expect(parseError(parseJobs("[]"))).toMatch(/expected/);
  });
});

describe("parseJobs", () => {
  test("reads dir and jobs, keeps unknown job fields", () => {
    expect(jobListArgs()).toEqual(["job", "list", "--json"]);
    const r = parseJobs(JSON.stringify({ dir: "/jobs", jobs: [job("a", { status: "running", future: 1 }), null, "x"], more: 1 }));
    expect(r.dir).toBe("/jobs");
    expect(r.jobs.length).toBe(1);
    expect(r.jobs[0].future).toBe(1);
  });
  test("an ez without a jobs field gives no jobs", () => {
    expect(parseJobs('{"dir":"/jobs"}')).toEqual({ dir: "/jobs", jobs: [] });
  });
});
