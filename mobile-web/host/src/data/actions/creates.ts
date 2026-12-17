/**
 * Create completion (design D5 "New space", spec host-actions "A created worktree gets its space when ready").
 *
 * A branch create the host started (`new-space.ts`) is recorded in `data-creates.json` with the space id
 * minted at once. When EzJobs reports the job done, the host starts the chosen tile's terminal in `madePath`
 * (the job's `path`), labeled as a NEW space (fresh `herdr.space`, `herdr.fresh=phone`, `herdr.seen=0`; names and
 * `parent` only when the person gave them) and publishes the create as `ready` with the terminal. A failed job
 * is published as `failed` with ez's last error line. Never `doc.set`, `herdr.placed` or focus.
 *
 * Pending creates survive a restart and are dropped after 24 h. The hub fact `create` (snapshot `creates`, event
 * `create`) carries `{id, branch, repo, space, state: "creating"|"ready"|"failed", name, terminal?, error?}`; finished ones stay
 * in it for 10 minutes.
 */
import type { Host } from "../../host.ts";
import { adoptionLabels, newAdoptionId } from "../conventions.ts";
import { ezJobsOf, type JobDone, type JobFailed } from "../ez-jobs.ts";
import type { DataContext, DataFeature } from "../features.ts";
import { SEEN_LABEL, actionsOf } from "./common.ts";

export const CREATE_TTL_MS = 24 * 3600 * 1000;
export const FINISHED_KEEP_MS = 10 * 60 * 1000;

export interface CreateRecord {
  /** The ez job id when ez answered with one, else a minted id. */
  id: string;
  jobId: string | null;
  repoPath: string;
  branch: string;
  tile: string;
  /** The command the tile runs (already wrapped for the login shell). */
  argv: string[];
  task?: string;
  name?: string;
  tab?: string;
  parent?: string;
  /** The `herdr.space` id the ready terminal will carry. */
  space: string;
  device: string | null;
  at: number;
}

export interface CreateFact {
  id: string;
  branch: string;
  /** The repo folder the worktree is made from. */
  repo: string;
  state: "creating" | "ready" | "failed";
  space: string;
  name: string;
  terminal?: string;
  error?: string;
  log?: string;
}

interface Saved { creates: CreateRecord[] }

const trim = (p: string | null | undefined): string => String(p ?? "").replace(/\/+$/, "");

export class Creates {
  private file;
  private known = new Map<string, CreateRecord>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(private ctx: DataContext, private now: () => number = Date.now) {
    this.file = ctx.host.state.file<Saved>("data-creates.json", {
      default: () => ({ creates: [] }),
      validate: (raw) => {
        const list = (raw as any)?.creates;
        if (!Array.isArray(list)) throw new Error("expected {creates}");
        return { creates: list.filter((r: any) => r && typeof r.id === "string" && typeof r.space === "string" && Array.isArray(r.argv) && typeof r.at === "number") };
      },
    });
  }

  /** Reads the saved creates (24 h expiry), publishes the pending ones and listens for the jobs. */
  start(): void {
    let saved: CreateRecord[] = [];
    try { saved = this.file.load().creates; } catch (e) { this.ctx.host.log(`data: data-creates.json unreadable (${(e as Error).message}); starting empty`); }
    for (const r of saved) {
      if (this.now() - r.at >= CREATE_TTL_MS) continue;
      this.known.set(r.id, r);
      this.publish(r, "creating");
    }
    if (saved.length !== this.known.size) this.persist();
    const jobs = ezJobsOf(this.ctx.host);
    if (jobs) {
      const offDone = jobs.onJobDone((j) => void this.done(j));
      const offFailed = jobs.onJobFailed((j) => this.failed(j));
      this.ctx.host.onStopping(() => { offDone(); offFailed(); });
    }
    const sweep = setInterval(() => this.expire(), 60 * 60 * 1000);
    sweep.unref?.();
    this.ctx.host.onStopping(() => { this.stopped = true; clearInterval(sweep); for (const t of this.timers) clearTimeout(t); this.timers.clear(); });
  }

  /** Records a create the host just started (saved before the answer goes out). */
  add(r: CreateRecord): void {
    this.known.set(r.id, r);
    this.persist();
    this.publish(r, "creating");
  }

  /** The record a job belongs to: by job id, else by repo and branch for a create whose job id ez did not report. */
  find(job: { id: string; name: string | null; repoPath: string | null }): CreateRecord | undefined {
    const all = [...this.known.values()];
    return all.find((r) => r.jobId === job.id) ?? all.find((r) => !r.jobId && !!job.name && r.branch === job.name && trim(r.repoPath) === trim(job.repoPath));
  }

  /** The records still waiting for their job. */
  pending(): CreateRecord[] { return this.saved(); }

  private saved(): CreateRecord[] { return [...this.known.values()].filter((r) => this.state.get(r.id) === undefined); }
  private state = new Map<string, "ready" | "failed">();

  private persist(): void {
    try { this.file.save({ creates: this.saved() }); } catch (e) { this.ctx.host.log(`data: data-creates.json not saved: ${(e as Error).message}`); }
  }

  private publish(r: CreateRecord, state: CreateFact["state"], extra: Partial<CreateFact> = {}): void {
    const fact: CreateFact = { id: r.id, branch: r.branch, repo: r.repoPath, state, space: r.space, name: r.name || r.branch, ...extra };
    this.ctx.hub.publish("create", r.id, fact);
  }

  private finish(r: CreateRecord, state: "ready" | "failed", extra: Partial<CreateFact>): void {
    this.state.set(r.id, state);
    this.persist(); // finished: no longer pending
    this.publish(r, state, extra);
    const t = setTimeout(() => {
      this.timers.delete(t);
      this.known.delete(r.id); this.state.delete(r.id);
      this.ctx.hub.publish("create", r.id, undefined);
    }, FINISHED_KEEP_MS);
    t.unref?.();
    this.timers.add(t);
  }

  private expire(): void {
    let changed = false;
    for (const r of [...this.known.values()]) {
      if (this.state.has(r.id) || this.now() - r.at < CREATE_TTL_MS) continue;
      this.known.delete(r.id);
      this.ctx.hub.publish("create", r.id, undefined);
      changed = true;
    }
    if (changed) this.persist();
  }

  private async done(job: JobDone): Promise<void> {
    const r = this.find(job);
    if (!r || this.state.has(r.id)) return;
    if (this.now() - r.at >= CREATE_TTL_MS) { this.expire(); return; }
    this.state.set(r.id, "ready"); // claimed: a second report would not start a second terminal
    const actions = actionsOf(this.ctx);
    const tab = newAdoptionId();
    const labels = {
      ...adoptionLabels({
        space: r.space, tab: tab === r.space ? newAdoptionId() : tab,
        ...(r.name ? { spaceName: r.name } : {}), ...(r.tab ? { tabName: r.tab } : {}), ...(r.parent ? { parent: r.parent } : {}),
        fresh: "phone",
      }),
      [SEEN_LABEL]: "0",
    };
    try {
      const terminal = await actions.runTerminal({ argv: r.argv, cwd: job.path, labels });
      this.finish(r, "ready", { terminal });
    } catch (e) {
      this.finish(r, "failed", { error: (e as Error).message });
    }
  }

  private failed(job: JobFailed): void {
    const r = this.find(job);
    if (!r || this.state.has(r.id)) return;
    this.finish(r, "failed", { error: job.error || "The ez job failed.", ...(job.log ? { log: job.log } : {}) });
  }
}

const handles = new WeakMap<Host, Creates>();

/** The one `Creates` of a host (new-space records into it; created and started on first use). */
export function createsOf(ctx: DataContext, now?: () => number): Creates {
  let c = handles.get(ctx.host);
  if (!c) { c = new Creates(ctx, now); handles.set(ctx.host, c); c.start(); }
  return c;
}

/** The create records of a host, for pushes (`undefined` before the feature ran). */
export const createsFor = (host: Host): Creates | undefined => handles.get(host);

export const createsFeature: DataFeature = (ctx) => { createsOf(ctx); };
