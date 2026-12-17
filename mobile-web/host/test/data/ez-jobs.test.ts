import { describe, expect, it } from "vitest";
import { EzJobs, ezJobsOf, startEzJobs, type JobDone, type JobFailed } from "../../src/data/ez-jobs.ts";
import type { DataContext } from "../../src/data/features.ts";
import { dataHost, waitFor } from "./helpers.ts";
import { scriptedRunner, TOOLS } from "./project-helpers.ts";

const KEY = "ez --no-color job list --json";
const job = (o: Record<string, unknown>) => ({ kind: "create", repo_path: "/w/app", ...o });
const list = (...jobs: object[]) => JSON.stringify({ dir: "/jobs", jobs });

async function setup(initial: string) {
  const runner = scriptedRunner({ ...TOOLS, [KEY]: initial });
  let ctx!: DataContext;
  const watchers: { cb: () => void; closed: boolean }[] = [];
  const h = await dataHost({ runner, features: [(c) => { ctx = c; }] });
  const opts = { startDelayMs: 0, pollMs: 60_000, debounceMs: 10, watch: (_p: string, cb: () => void) => { const w = { cb, closed: false }; watchers.push(w); return { close: () => { w.closed = true; } }; } };
  const make = () => {
    const jobs = new EzJobs(ctx, opts);
    const done: JobDone[] = [], failed: JobFailed[] = [];
    jobs.onJobDone((j) => done.push(j)); jobs.onJobFailed((j) => failed.push(j));
    return { jobs, done, failed };
  };
  return { h, runner, ctx, make, watchers, opts };
}

describe("ez jobs", () => {
  it("a first run with old finished jobs reports nothing, but still shows a running create", async () => {
    const t = await setup(list(
      job({ id: "a", status: "done", session_name: "old", path: "/w/app-wt/old" }),
      job({ id: "b", status: "failed", session_name: "bad", error: "boom" }),
      job({ id: "c", status: "running", session_name: "new", stage: "checkout" }),
    ));
    const s = await t.h.stream("/api/data/events");
    const { jobs, done, failed } = t.make();
    await jobs.refresh();
    expect(done).toEqual([]);
    expect(failed).toEqual([]);
    expect(t.h.data.hub.get("jobs")).toEqual([{ id: "c", name: "new", repoPath: "/w/app", stage: "checkout" }]);
    expect(s.events.some((e) => e.event === "job-done" || e.event === "job-failed")).toBe(false);
  });

  it("a running create with its stage, then done: one job-done (event and subscription)", async () => {
    const t = await setup(list());
    const s = await t.h.stream("/api/data/events");
    const { jobs, done } = t.make();
    await jobs.refresh(); // seeds
    t.runner.table[KEY] = list(job({ id: "j1", status: "running", session_name: "feat", stage: "fetching" }));
    await jobs.refresh();
    expect(t.h.data.hub.get("jobs")).toEqual([{ id: "j1", name: "feat", repoPath: "/w/app", stage: "fetching" }]);
    t.runner.table[KEY] = list(job({ id: "j1", status: "running", session_name: "feat", stage: "worktree" }));
    await jobs.refresh();
    expect((t.h.data.hub.get("jobs") as any)[0].stage).toBe("worktree");
    t.runner.table[KEY] = list(job({ id: "j1", status: "done", session_name: "feat", path: "/w/app-wt/feat" }));
    await jobs.refresh();
    await jobs.refresh(); // reading again reports nothing more
    expect(t.h.data.hub.get("jobs")).toEqual([]);
    expect(done).toEqual([{ id: "j1", name: "feat", repoPath: "/w/app", path: "/w/app-wt/feat" }]);
    await waitFor(() => s.events.some((e) => e.event === "job-done"));
    expect(s.events.filter((e) => e.event === "job-done").map((e) => e.data)).toMatchObject([{ id: "j1", name: "feat", path: "/w/app-wt/feat" }]);
  });

  it("a failed job carries its error and log, once", async () => {
    const t = await setup(list());
    const s = await t.h.stream("/api/data/events");
    const { jobs, failed } = t.make();
    await jobs.refresh();
    t.runner.table[KEY] = list(job({ id: "j2", status: "failed", session_name: "x", error: "branch exists", log: "/jobs/j2.log" }), job({ id: "j3", status: "failed", session_name: "y" }));
    await jobs.refresh();
    await jobs.refresh();
    expect(failed).toEqual([
      { id: "j2", name: "x", repoPath: "/w/app", error: "branch exists", log: "/jobs/j2.log" },
      { id: "j3", name: "y", repoPath: "/w/app", error: null, log: null },
    ]);
    await waitFor(() => s.events.filter((e) => e.event === "job-failed").length >= 2);
    expect(s.events.filter((e) => e.event === "job-failed")).toHaveLength(2);
  });

  it("a host restart does not report a job again", async () => {
    const t = await setup(list());
    const first = t.make();
    await first.jobs.refresh();
    t.runner.table[KEY] = list(job({ id: "j1", status: "done", session_name: "feat", path: "/w/app-wt/feat" }));
    await first.jobs.refresh();
    expect(first.done).toHaveLength(1);
    // a new process: the same state folder
    const second = t.make();
    await second.jobs.refresh();
    expect(second.done).toEqual([]);
    // and a job that finished while the host was down is still reported once
    t.runner.table[KEY] = list(job({ id: "j1", status: "done", path: "/w/app-wt/feat" }), job({ id: "j9", status: "done", session_name: "late", path: "/w/app-wt/late" }));
    await second.jobs.refresh();
    expect(second.done.map((j) => j.id)).toEqual(["j9"]);
  });

  it("watches the jobs folder (refresh after a change) and polls", async () => {
    const t = await setup(list());
    const { jobs, done } = t.make();
    await jobs.refresh();
    expect(t.watchers).toHaveLength(1);
    t.runner.table[KEY] = list(job({ id: "w1", status: "done", session_name: "w", path: "/w/app-wt/w" }));
    t.watchers[0]!.cb();
    await waitFor(() => done.length === 1);
    jobs.stop();
    expect(t.watchers[0]!.closed).toBe(true);
  });

  it("keeps what it knows when ez does not answer, and shows no jobs without ez", async () => {
    const t = await setup(list(job({ id: "c", status: "running", session_name: "n", stage: "s" })));
    const { jobs } = t.make();
    await jobs.refresh();
    t.runner.table[KEY] = { code: null, error: "timeout" };
    await jobs.refresh();
    expect(jobs.jobs()).toHaveLength(1);
    expect(t.h.data.hub.get("jobs")).toHaveLength(1);
  });

  it("the module's own watcher starts on its own, reads once after the delay and is found with ezJobsOf", async () => {
    const runner = scriptedRunner({ ...TOOLS, [KEY]: list(job({ id: "c", status: "running", session_name: "n", stage: "s" })) });
    const h = await dataHost({ runner, features: [(ctx) => { startEzJobs(ctx, { startDelayMs: 0, watch: () => ({ close() {} }) }); }] });
    await waitFor(() => (h.data.hub.get("jobs") as unknown[] | undefined)?.length === 1);
    expect(typeof ezJobsOf(h.host)!.onJobDone).toBe("function");
    expect(typeof ezJobsOf(h.host)!.onJobFailed).toBe("function");
  });
});
