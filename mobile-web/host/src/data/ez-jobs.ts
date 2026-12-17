/**
 * ez create jobs (design D4 EzJobs; spec project-data "ez create jobs are streamed").
 *
 * Runs `ez job list --json`, watches the folder it names, and polls every 60 s. It always runs (it feeds
 * pushes and creates), not only while a stream is open. Publishes:
 *   hub `jobs`   -> [{id, name, repoPath, stage}]   running creates (`ez.running`)
 *   event `job-done`   {id, name, repoPath, path}          a create finished after the host first looked
 *   event `job-failed` {id, name, repoPath, error, log}    a create failed; `error` is ez's text, `log` its log path or null
 * `data-jobs.json` (state folder) holds the reported job ids. The first run only seeds it, so jobs that ended
 * before the host looked are never reported; a restart does not report a job again. The ids are saved BEFORE
 * the event goes out.
 *
 * Subscriptions for other host code (pushes, the new-space action), same payloads as the events:
 *   `onJobDone(cb: (job: JobDone) => void): () => void`
 *   `onJobFailed(cb: (job: JobFailed) => void): () => void`
 *     JobDone   = { id: string; name: string | null; repoPath: string | null; path: string }   // path = the checkout ez made
 *     JobFailed = { id: string; name: string | null; repoPath: string | null; error: string | null; log: string | null }
 *   Both are also on the handle `ezJobsOf(host)`, with `refresh()` (read now) and `jobs()` (the running list).
 *   A callback that throws is logged and does not stop the others. Register the feature before the ones that use it.
 */
import { watch as fsWatch } from "node:fs";
import type { Host } from "../host.ts";
import { ez } from "./conventions.ts";
import type { DataContext } from "./features.ts";
import { EzUnavailable, runEz } from "./ez.ts";

export interface JobDone { id: string; name: string | null; repoPath: string | null; path: string }
export interface JobFailed { id: string; name: string | null; repoPath: string | null; error: string | null; log: string | null }
export interface RunningJob { id: string; name: string; repoPath: string; stage: string | null }

export interface EzJobsOptions {
  /** The first read waits this long after the host starts (default 2 s: startup stays quiet). */
  startDelayMs?: number;
  /** Poll interval (default 60 s). */
  pollMs?: number;
  /** Debounce of a change in ez's jobs folder (default 500 ms). */
  debounceMs?: number;
  watch?: (path: string, cb: () => void) => { close(): void };
}

interface Reported { seeded: boolean; ids: string[] }
const MAX_REPORTED = 1000;

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export class EzJobs {
  private file;
  private done = new Set<(j: JobDone) => void>();
  private failed = new Set<(j: JobFailed) => void>();
  private current: RunningJob[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private watching: { dir: string; close(): void } | undefined;
  private first: ReturnType<typeof setTimeout> | undefined;
  private reading: Promise<void> | null = null;
  private stopped = false;
  private warned = false;

  constructor(private ctx: DataContext, private opts: EzJobsOptions = {}) {
    this.file = ctx.host.state.file<Reported>("data-jobs.json", {
      default: () => ({ seeded: false, ids: [] }),
      validate: (raw) => {
        const r = raw as any;
        if (!r || typeof r !== "object") throw new Error("expected {seeded, ids}");
        return { seeded: r.seeded === true, ids: Array.isArray(r.ids) ? r.ids.filter((x: unknown): x is string => typeof x === "string") : [] };
      },
    });
  }

  onJobDone(cb: (job: JobDone) => void): () => void { this.done.add(cb); return () => { this.done.delete(cb); }; }
  onJobFailed(cb: (job: JobFailed) => void): () => void { this.failed.add(cb); return () => { this.failed.delete(cb); }; }
  /** The running creates as last read. */
  jobs(): RunningJob[] { return this.current; }

  start(): void {
    this.stopped = false;
    this.first = setTimeout(() => void this.refresh(), this.opts.startDelayMs ?? 2000);
    this.first.unref?.();
    this.timer = setInterval(() => void this.refresh(), this.opts.pollMs ?? 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer); this.timer = undefined;
    clearTimeout(this.first); this.first = undefined;
    clearTimeout(this.debounce); this.debounce = undefined;
    this.watching?.close(); this.watching = undefined;
  }

  /** Reads the jobs now (concurrent calls share one read). */
  refresh(): Promise<void> {
    this.reading ??= this.read().catch((e) => this.ctx.host.log(`data: ez jobs: ${(e as Error).message}`)).finally(() => { this.reading = null; });
    return this.reading;
  }

  private async read(): Promise<void> {
    let r;
    try {
      r = await runEz(this.ctx, ez.jobListArgs());
    } catch (e) {
      if (!(e instanceof EzUnavailable)) throw e;
      this.publish([]); // no ez: nothing is creating
      return;
    }
    if (this.stopped) return;
    // Unsure: ez did not answer. Keep what is known.
    if (r.code === null) return;
    const parsed = ez.parseJobs(r.stdout);
    const bad = ez.parseError(parsed);
    if (r.code !== 0 || bad) {
      if (!this.warned) { this.warned = true; this.ctx.host.log(`data: ez job list: ${bad ?? ez.ezError(r.stderr, "ez job list")}`); }
      return; // an ez that cannot list jobs (old, or failing): keep what is known
    }
    this.warned = false;
    this.watchDir(parsed.dir);
    const jobs = parsed.jobs.filter((j) => typeof j.id === "string" && j.id);
    this.publish(ez.running(jobs) as RunningJob[]);

    const state = this.file.load();
    const seen = new Set(state.ids);
    if (!state.seeded) {
      // First look: everything that already ended counts as reported.
      for (const j of jobs) if (j.status !== "running") seen.add(j.id as string);
      this.file.save({ seeded: true, ids: [...seen].slice(-MAX_REPORTED) });
      return;
    }
    const done = ez.newDone(jobs, seen);
    const failed = ez.newFailures(jobs, seen);
    if (!done.length && !failed.length) return;
    for (const j of [...done, ...failed]) seen.add(j.id as string);
    this.file.save({ seeded: true, ids: [...seen].slice(-MAX_REPORTED) }); // saved before anything is announced
    for (const j of done) {
      const e: JobDone = { id: j.id as string, name: str(j.session_name), repoPath: str(j.repo_path), path: j.path as string };
      this.ctx.hub.emit("job-done", { ...e });
      this.call(this.done, e);
    }
    for (const j of failed) {
      const e: JobFailed = { id: j.id as string, name: str(j.session_name), repoPath: str(j.repo_path), error: str(j.error), log: str(j.log) };
      this.ctx.hub.emit("job-failed", { ...e });
      this.call(this.failed, e);
    }
  }

  private publish(list: RunningJob[]): void {
    this.current = list;
    this.ctx.hub.publish("jobs", null, list);
  }

  private call<T>(set: Set<(j: T) => void>, e: T): void {
    for (const cb of [...set]) { try { cb(e); } catch (err) { this.ctx.host.log(`data: ez job listener: ${(err as Error).message}`); } }
  }

  private watchDir(dir: string | null): void {
    if (!dir || this.watching?.dir === dir) return;
    this.watching?.close(); this.watching = undefined;
    const onChange = () => {
      if (this.debounce || this.stopped) return;
      this.debounce = setTimeout(() => { this.debounce = undefined; void this.refresh(); }, this.opts.debounceMs ?? 500);
      this.debounce.unref?.();
    };
    try {
      const h = (this.opts.watch ?? ((p, cb) => fsWatch(p, () => cb())))(dir, onChange);
      (h as { on?: (e: string, f: () => void) => void }).on?.("error", () => {});
      this.watching = { dir, close: () => h.close() };
    } catch { /* the folder is not there (yet): the poll covers it */ }
  }
}

const handles = new WeakMap<Host, EzJobs>();
/** The running ez-jobs watcher of a host (`onJobDone`, `onJobFailed`, `refresh`, `jobs`). */
export const ezJobsOf = (host: Host): EzJobs | undefined => handles.get(host);

export function startEzJobs(ctx: DataContext, opts: EzJobsOptions = {}): EzJobs {
  const jobs = new EzJobs(ctx, opts);
  handles.set(ctx.host, jobs);
  jobs.start();
  ctx.host.onStopping(() => jobs.stop());
  return jobs;
}

export const ezJobsFeature = (ctx: DataContext): void => { startEzJobs(ctx); };
