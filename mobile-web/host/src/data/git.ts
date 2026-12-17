/**
 * Git facts per place (design D4 GitTracker, spec project-data "Git facts per place" / "follow changes").
 *
 * A place is a folder on a machine: a space folder of that machine's `herdr-app` layout, or the cwd of a live
 * terminal. For each one the host keeps a `place` fact in the hub:
 *   `{machine, folder, repo, top, branch, ahead, behind, linked}`   or   `{machine, folder, git: null}`
 * `repo` is the main repository's folder (the common git dir without its `.git`), `top` this checkout's folder,
 * `linked` is true for a linked worktree. Only ref reads are used (rev-parse x2, symbolic-ref, rev-list): no
 * status scan, no fetch. Reads go through the exec seam, so a remote place runs through `machine.exec`; every
 * command names its folder with `git -C <folder>`, which works the same here and there.
 *
 * Unsure rule: only git's own "not a git repository" is a `git: null`. Anything else (timeout, machine away,
 * git missing) keeps the last facts, and a place with no facts yet stays unpublished until a read works.
 *
 * Runs while a stream is open (+ the linger): local repos refresh 1 s after a change in their git folder, every
 * place every 60 s, new places when the layout or the terminals change. Places nobody uses are dropped.
 * Also here: `GET /api/places?machine=&folder=` (on demand) and `makeLayouts`, the layout reader the other
 * project-data files share.
 */
import { watch as fsWatch } from "node:fs";
import { cwdOf, parseLayout, type SpaceInfo } from "../../../app/src/core";
import { HttpError, reply } from "../router.ts";
import { worktrees } from "./conventions.ts";
import type { DataContext } from "./features.ts";
import type { ExecResult } from "./exec.ts";

export interface GitPlace {
  machine: string;
  folder: string;
  repo: string;
  top: string;
  branch: string;
  ahead: number;
  behind: number;
  linked: boolean;
}
export interface NoGitPlace { machine: string; folder: string; git: null }
export type Place = GitPlace | NoGitPlace;

export const placeKey = (machine: string, folder: string): string => `${machine}|${folder}`;

// ---------------------------------------------------------------------------------------------
// The layout of a machine, as the other project-data files need it.

export interface LayoutView {
  /** The machine's own spaces (ids as that machine's document has them); `machine` is set for a remote one. */
  spaces: (SpaceInfo & { machine?: string })[];
  /** `{tab, cwd}` of every terminal the layout shows, for `worktrees.spaceOf` / `worktrees.place`. */
  panes: { tab: string; cwd: string }[];
}

export interface Layouts {
  /** `machine`: undefined for this computer. Throws when the core cannot be asked. */
  read(machine: string | undefined): Promise<LayoutView>;
  /** The live terminals' folders, by machine (this computer's name for a local one). */
  terminalFolders(): { machine: string; folder: string }[];
}

export function makeLayouts(ctx: DataContext): Layouts {
  const here = ctx.exec.thisMachine;
  const records = () => ctx.host.core.lines?.live() ?? [];
  return {
    async read(machine) {
      const r: any = await ctx.host.core.call("doc.get", { name: "herdr-app", on: machine ?? null }, 8000);
      const layout = parseLayout(r?.value, typeof r?.version === "number" ? r.version : 0);
      const cwds = new Map<string, string>();
      for (const t of records()) {
        const slash = t.address.indexOf("/");
        const owner = slash < 0 ? undefined : t.address.slice(0, slash);
        if (owner !== machine) continue;
        const cwd = cwdOf(t);
        if (cwd) cwds.set(slash < 0 ? t.address : t.address.slice(slash + 1), cwd);
      }
      const panes: LayoutView["panes"] = [];
      for (const s of layout.spaces) for (const tab of s.tabs) for (const a of tab.terminals) {
        const cwd = cwds.get(a);
        if (cwd) panes.push({ tab: tab.id, cwd });
      }
      return { spaces: layout.spaces.map((s) => (machine ? { ...s, machine } : s)), panes };
    },
    terminalFolders() {
      const out: { machine: string; folder: string }[] = [];
      for (const t of records()) {
        const slash = t.address.indexOf("/");
        const cwd = cwdOf(t);
        if (cwd) out.push({ machine: slash < 0 ? here : t.address.slice(0, slash), folder: cwd });
      }
      return out;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Reading one place.

/** `gitDir`: the common git dir, for a local watch. */
export type PlaceRead = { place: Place; gitDir?: string } | { unsure: string };

const NOT_GIT = /not a git repository|cannot change to|no such file or directory|must be run in a work tree/i;
const READ_TIMEOUT_MS = 8000;

export async function readPlace(ctx: DataContext, machine: string | undefined, folder: string): Promise<PlaceRead> {
  const name = machine ?? ctx.exec.thisMachine;
  const git = (args: string[]): Promise<ExecResult> => ctx.exec.exec(["git", "-C", folder, ...args], { ...(machine ? { machine } : {}), timeoutMs: READ_TIMEOUT_MS });
  // Two reads: a folder name may itself contain a newline.
  const [top, common] = await Promise.all([
    git(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
    git(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  ]);
  for (const r of [top, common]) {
    if (r.code === 0) continue;
    if (r.code !== null && !r.error && NOT_GIT.test(r.stderr)) return { place: { machine: name, folder, git: null } };
    return { unsure: r.error || r.stderr.trim().split("\n")[0] || `git exited ${r.code}` };
  }
  const topDir = top.stdout.replace(/\n$/, "");
  const gitDir = common.stdout.replace(/\n$/, "");
  const [head, counts] = await Promise.all([git(["symbolic-ref", "-q", "HEAD"]), git(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"])]);
  // symbolic-ref -q exits 1 (silently) on a detached head; any other failure to run is "unsure".
  if (head.code === null || head.error) return { unsure: head.error ?? "git did not answer" };
  const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
  return {
    place: {
      machine: name, folder,
      repo: gitDir.replace(/\/\.git$/, ""),
      top: topDir,
      branch: head.code === 0 ? head.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)",
      ahead: Number.isFinite(ahead) ? ahead : 0,
      behind: Number.isFinite(behind) ? behind : 0,
      linked: gitDir !== `${topDir}/.git`,
    },
    gitDir,
  };
}

// ---------------------------------------------------------------------------------------------
// The tracker.

export interface GitOptions {
  /** Debounce of a git-folder change (default 1000 ms). */
  debounceMs?: number;
  /** Every place is read again this often while active (default 60 s). */
  refreshMs?: number;
  /** Debounce of layout/terminal changes (default 1000 ms). */
  syncMs?: number;
  /** `fs.watch` (tests inject one). */
  watch?: (path: string, opts: { recursive: boolean }, cb: (event: string, file: string | null) => void) => { close(): void };
}

interface Target { machine: string | undefined; folder: string }
interface Watched { close: () => void; timer?: ReturnType<typeof setTimeout> }

export class GitTracker {
  private tracked = new Map<string, Target>();
  /** key -> the local common git dir it was last seen in. */
  private gitDirOf = new Map<string, string>();
  private watched = new Map<string, Watched>();
  private layouts: Layouts;
  private timer: ReturnType<typeof setInterval> | undefined;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private off: (() => void) | undefined;
  private running = false;
  private again: "all" | "new" | null = null;
  private active = false;
  /** Places of a machine whose layout could not be read: kept as they were. */
  private lastSet = new Map<string, Map<string, Target>>();

  constructor(private ctx: DataContext, private opts: GitOptions = {}) {
    this.layouts = makeLayouts(ctx);
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    void this.sync("all");
    this.timer = setInterval(() => void this.sync("all"), this.opts.refreshMs ?? 60_000);
    this.timer.unref?.();
    this.off = this.ctx.host.core.onEvents((e) => {
      if (e.type === "snapshot" || e.pushed.docs || e.pushed.terminals) this.scheduleSync();
    });
  }

  stop(): void {
    this.active = false;
    clearInterval(this.timer); this.timer = undefined;
    clearTimeout(this.syncTimer); this.syncTimer = undefined;
    this.off?.(); this.off = undefined;
    for (const w of this.watched.values()) { clearTimeout(w.timer); w.close(); }
    this.watched.clear();
    this.tracked.clear();
    this.gitDirOf.clear();
    this.lastSet.clear();
  }

  private scheduleSync(): void {
    if (this.syncTimer) return;
    this.syncTimer = setTimeout(() => { this.syncTimer = undefined; void this.sync("new"); }, this.opts.syncMs ?? 1000);
    this.syncTimer.unref?.();
  }

  /** The places in use now, per machine. A machine whose layout cannot be read keeps its previous places. */
  private async collect(): Promise<Map<string, Target>> {
    const here = this.ctx.exec.thisMachine;
    const out = new Map<string, Target>();
    const add = (t: Target, into: Map<string, Target>) => { if (t.folder) into.set(placeKey(t.machine ?? here, t.folder), t); };
    const machines: (string | undefined)[] = [undefined];
    for (const m of await this.ctx.exec.machines()) if (m.name !== here && m.state === "connected") machines.push(m.name);
    const known = new Set(machines.map((m) => m ?? here));
    await Promise.all(machines.map(async (m) => {
      const name = m ?? here;
      const mine = new Map<string, Target>();
      try {
        const view = await this.layouts.read(m);
        for (const s of view.spaces) {
          add({ machine: m, folder: s.folder }, mine);
          const at = worktrees.place(s as never, view.panes);
          if (at) add({ machine: m, folder: at }, mine);
        }
        this.lastSet.set(name, mine);
      } catch {
        for (const [k, t] of this.lastSet.get(name) ?? []) mine.set(k, t);
      }
      for (const [k, t] of mine) out.set(k, t);
    }));
    for (const t of this.layouts.terminalFolders()) if (known.has(t.machine)) add({ machine: t.machine === here ? undefined : t.machine, folder: t.folder }, out);
    return out;
  }

  /** "all": read every place; "new": only places not read yet (a layout or terminal change). */
  async sync(mode: "all" | "new"): Promise<void> {
    if (!this.active) return;
    if (this.running) { this.again = this.again === "all" || mode === "all" ? "all" : "new"; return; }
    this.running = true;
    try {
      const now = await this.collect();
      if (!this.active) return;
      for (const key of [...this.tracked.keys()]) {
        if (now.has(key)) continue;
        this.tracked.delete(key);
        this.dropWatch(key);
        this.ctx.hub.publish("place", key, undefined);
      }
      const todo: [string, Target][] = [];
      for (const [key, t] of now) {
        const isNew = !this.tracked.has(key);
        this.tracked.set(key, t);
        if (mode === "all" || isNew) todo.push([key, t]);
      }
      await pool(todo, 4, ([key, t]) => this.refresh(key, t));
    } catch (e) {
      this.ctx.host.log(`data: git: ${(e as Error).message}`);
    } finally {
      this.running = false;
      const next = this.again; this.again = null;
      if (next && this.active) void this.sync(next);
    }
  }

  /** Reads one place and publishes it (or keeps the last facts when unsure). */
  async refresh(key: string, t: Target): Promise<void> {
    const r = await readPlace(this.ctx, t.machine, t.folder);
    if (!this.active || !this.tracked.has(key)) return;
    if ("unsure" in r) return; // keep the last facts, try again at the next cycle
    this.ctx.hub.publish("place", key, r.place);
    if (!t.machine && "repo" in r.place && r.gitDir) this.watchGitDir(key, r.gitDir);
    else if (!("repo" in r.place)) this.dropWatch(key);
  }

  private watchGitDir(key: string, dir: string): void {
    if (this.gitDirOf.get(key) === dir) return;
    this.dropWatch(key);
    this.gitDirOf.set(key, dir);
    let w = this.watched.get(dir);
    if (!w) {
      const onChange = (_event: string, file: string | null) => {
        if (file && /^objects([\\/]|$)/.test(file)) return; // object writes are noise; refs, HEAD and logs move
        const cur = this.watched.get(dir);
        if (!cur || cur.timer) return;
        cur.timer = setTimeout(() => { cur.timer = undefined; void this.refreshDir(dir); }, this.opts.debounceMs ?? 1000);
        cur.timer.unref?.();
      };
      try {
        const open = this.opts.watch ?? ((p, o, cb) => fsWatch(p, o, cb as never));
        let handle: { close(): void };
        try { handle = open(dir, { recursive: true }, onChange); } catch { handle = open(dir, { recursive: false }, onChange); }
        (handle as { on?: (e: string, f: () => void) => void }).on?.("error", () => {});
        w = { close: () => handle.close() };
        this.watched.set(dir, w);
      } catch { return; } // no watch: the 60 s refresh still covers it
    }
  }

  private dropWatch(key: string): void {
    const dir = this.gitDirOf.get(key);
    this.gitDirOf.delete(key);
    if (!dir || [...this.gitDirOf.values()].includes(dir)) return;
    const w = this.watched.get(dir);
    if (w) { clearTimeout(w.timer); w.close(); this.watched.delete(dir); }
  }

  private async refreshDir(dir: string): Promise<void> {
    const keys = [...this.gitDirOf].filter(([, d]) => d === dir).map(([k]) => k);
    await Promise.all(keys.flatMap((k) => { const t = this.tracked.get(k); return t ? [this.refresh(k, t)] : []; }));
  }
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]!; try { await fn(item); } catch { /* one place failing never stops the others */ } }
  }));
}

// ---------------------------------------------------------------------------------------------

export function startGit(ctx: DataContext, opts: GitOptions = {}): GitTracker {
  const tracker = new GitTracker(ctx, opts);
  ctx.onActivate(() => tracker.start());
  ctx.onDeactivate(() => tracker.stop());

  ctx.addRoute("GET", "/api/places", async (req) => {
    const folder = req.query.get("folder") ?? "";
    if (!folder || folder.includes("\0")) throw new HttpError(400, "expected ?folder=<path>");
    const machine = await ctx.exec.resolve(req.query.get("machine"));
    const key = placeKey(machine ?? ctx.exec.thisMachine, folder);
    const r = await readPlace(ctx, machine, folder);
    if ("unsure" in r) {
      const last = ctx.hub.get("place", key);
      if (last) return last;
      return reply(503, machine
        ? { error: `${machine} did not answer: ${r.unsure}`, unavailable: "machine", machine }
        : { error: `git did not answer: ${r.unsure}`, unavailable: "git" });
    }
    if (ctx.hub.get("place", key) !== undefined) ctx.hub.publish("place", key, r.place);
    return r.place;
  });
  return tracker;
}

export const gitFeature = (ctx: DataContext): void => { startGit(ctx); };
