/**
 * AgentTracker (spec agent-insight, design D4). While someone looks (the trackers' activation),
 * every live LOCAL agent with a `claude.transcript` label keeps a summary current in the hub:
 * title, model, context, branch, folder, subagents, background shells, counts. Never prompt,
 * reply or recap text (those are the peek's, on demand).
 *
 * Per agent: an incremental `makeReader` (offset kept; a shrunk file is read again from the top),
 * a `ShellLog`, the subagent metas of `<transcript stem>/subagents`. A refresh runs on a turn,
 * status or label change, every `pollMs` (5 s) while the agent is working, and when the subagents
 * folder changes; at most one per `throttleMs` (1 s) per agent. Files are only read, never written.
 */
import { watch, type FSWatcher } from "node:fs";
import * as nodeFs from "node:fs/promises";
import { join } from "node:path";
import { statusWord, type TerminalRecord } from "../../../app/src/core";
import { forksFile, reader as readerModel, shells as shellsModel, subagents as subModel } from "./conventions.ts";
import type { DataContext } from "./features.ts";
import { makeLineage, type Lineage } from "./lineage.ts";
import { factsOf } from "../mdp/facts.ts";
import { LABEL, makePeeker, registerPeek, transcriptPath, type FsLike, type Peeker } from "./peek.ts";

export interface AgentsOptions {
  pollMs?: number;
  throttleMs?: number;
  now?: () => number;
  fs?: FsLike;
  /** Watch the subagents folders with `fs.watch` (default true). */
  watch?: boolean;
  /** `<state>` folder of this computer; default `$XDG_STATE_HOME`, else `<home>/.local/state`. */
  stateDir?: string;
}

export interface Summary {
  session: string;
  title: string | null;
  model: string | null;
  modelName: string | null;
  context: number | null;
  contextText: string | null;
  branch: string | null;
  folder: string | null;
  /** `parent` is the parent subagent's id; absent for top-level (and for an orphan whose parent is gone). */
  subagents: { id: string; kind: string; description: string; state: string; startedAt: number | null; endedAt: number | null; parent?: string }[];
  shells: { id: string; kind: string; description: string; state: string; startedAt: number | null; endedAt: number | null }[];
  running: { subagents: number; shells: number };
  lineage: { parent: number; forks: number };
}

interface Tracked {
  key: string;
  address: string;
  path: string;
  signature: string;
  working: boolean;
  readerState: { offset: number; size: number } | null;
  shellLog: InstanceType<typeof shellsModel.ShellLog>;
  shells: any[];
  subagents: any[];
  lastRun: number;
  busy: boolean;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  watcher: FSWatcher | undefined;
  watchedDir: string | undefined;
}

/** Answers the reader's `sh -c 'wc -c; tail | head'` with `fs`: no shell, same bytes. */
function fsExec(fs: FsLike) {
  return async (cmd: string, args: string[]) => {
    if (cmd !== "sh" || !String(args[1] ?? "").includes("wc -c")) return { code: 127, stdout: "", stderr: "" };
    const [path, from, max] = [args[3]!, Number(args[4]) - 1, Number(args[5])];
    try {
      const h = await fs.open(path, "r");
      try {
        const size = (await h.stat()).size;
        const n = Math.max(0, Math.min(max, size - from));
        const buf = Buffer.alloc(n);
        const { bytesRead } = n ? await h.read(buf, 0, n, from) : { bytesRead: 0 };
        return { code: 0, stdout: `${size}\n${buf.subarray(0, bytesRead).toString("utf8")}`, stderr: "" };
      } finally {
        await h.close();
      }
    } catch (e) {
      return { code: 1, stdout: "", stderr: String((e as Error).message) };
    }
  };
}

const idOf = (path: string) => path.slice(path.lastIndexOf("/") + 1, -".jsonl".length);

export class AgentTracker {
  private tracked = new Map<string, Tracked>();
  private off: (() => void) | undefined;
  private poll: ReturnType<typeof setInterval> | undefined;
  private active = false;
  private reader;
  private fs: FsLike;
  private now: () => number;

  constructor(private ctx: DataContext, private peeker: Peeker, private lineage: Lineage, private o: AgentsOptions = {}) {
    this.fs = o.fs ?? nodeFs;
    this.now = o.now ?? Date.now;
    this.reader = readerModel.makeReader({
      exec: fsExec(this.fs),
      readFile: (p: string, enc: BufferEncoding) => this.fs.readFile(p, enc),
      platform: process.platform,
      onNotice: (m: string) => ctx.host.log(`data: ${m}`),
    });
  }

  start(): void {
    this.active = true;
    this.off = this.ctx.host.core.onEvents((e) => this.sync(e.lines.live()));
    const lines = this.ctx.host.core.lines;
    if (lines) this.sync(lines.live());
    this.poll = setInterval(() => {
      for (const t of this.tracked.values()) if (t.working) this.request(t);
    }, this.o.pollMs ?? 5000);
    this.poll.unref?.();
  }

  stop(): void {
    this.active = false;
    this.off?.();
    this.off = undefined;
    clearInterval(this.poll);
    this.poll = undefined;
    for (const t of [...this.tracked.values()]) this.drop(t);
  }

  private machine(): string { return this.ctx.exec.thisMachine; }

  private sync(live: readonly TerminalRecord[]): void {
    if (!this.active) return;
    const seen = new Set<string>();
    for (const rec of live) {
      if (rec.address.includes("/")) continue; // a remote machine's terminal: insight is local
      const path = transcriptPath(rec.labels?.[LABEL]);
      if (!path) continue;
      seen.add(rec.address);
      const word = statusWord(rec.status);
      const signature = `${path}|${word}|${rec.turn ?? 0}`;
      let t = this.tracked.get(rec.address);
      if (!t) {
        t = { key: `${this.machine()}/${rec.address}`, address: rec.address, path, signature: "", working: false, readerState: null, shellLog: new shellsModel.ShellLog(), shells: [], subagents: [], lastRun: 0, busy: false, dirty: false, timer: undefined, watcher: undefined, watchedDir: undefined };
        this.tracked.set(rec.address, t);
      } else if (t.path !== path) {
        t.path = path; t.readerState = null; t.shellLog = new shellsModel.ShellLog(); t.shells = []; t.subagents = [];
      }
      t.working = word === "working";
      if (t.signature !== signature) { t.signature = signature; this.request(t); }
    }
    for (const t of [...this.tracked.values()]) if (!seen.has(t.address)) this.drop(t);
  }

  private drop(t: Tracked): void {
    clearTimeout(t.timer);
    t.watcher?.close();
    this.tracked.delete(t.address);
    factsOf(this.ctx.host, this.ctx.hub).setBase(t.key, undefined);
  }

  /** Refresh `t` now, or once the throttle allows; requests during a run fold into one more run. */
  private request(t: Tracked): void {
    if (t.busy) { t.dirty = true; return; }
    if (t.timer) return;
    const wait = (this.o.throttleMs ?? 1000) - (this.now() - t.lastRun);
    if (wait > 0) { t.timer = setTimeout(() => { t.timer = undefined; this.request(t); }, wait); t.timer.unref?.(); return; }
    t.busy = true;
    t.lastRun = this.now();
    void this.refresh(t)
      .catch((e) => this.ctx.host.log(`data: agent ${t.key}: ${(e as Error).message}`))
      .finally(() => {
        t.busy = false;
        if (t.dirty && this.tracked.get(t.address) === t) { t.dirty = false; this.request(t); }
      });
  }

  private async refresh(t: Tracked): Promise<void> {
    const labeled = t.path;
    const path = (await this.peeker.resolve(labeled)) ?? labeled;
    const now = this.now();
    // Incremental read: a shrunk file resets the shell log and is read from the top.
    const sink = { reset: () => { t.shellLog.reset(); }, lines: (lines: string[]) => { t.shellLog.feedLines(lines); } };
    const r = await this.reader.read(path, t.readerState ?? { offset: 0, size: 0 }, sink);
    t.readerState = r.state;
    if (!this.tracked.has(t.address) || this.tracked.get(t.address) !== t) return;

    t.shells = shellsModel.pruneDoneShells(
      shellsModel.reconcileShells({ previous: t.shells, records: t.shellLog.records(), parentLive: true, now }),
      now,
    );
    const dir = subModel.subagentDir(path) as string | null;
    const records = dir ? await this.metas(dir) : [];
    t.subagents = subModel.prune(
      subModel.reconcile({ previous: t.subagents, records, parentLive: true, sessionObservedAt: null, parents: await this.parents(dir, records), now }),
      now,
    );
    this.watchDir(t, dir);

    const facts = await this.peeker.facts(path);
    const session = idOf(path);
    const counts = await this.lineage.counts(session);
    const summary: Summary = {
      session,
      title: facts?.title ?? null,
      model: facts?.model ?? null,
      modelName: facts?.modelName ?? null,
      context: facts?.context ?? null,
      contextText: facts?.contextText ?? null,
      branch: facts?.branch ?? null,
      folder: facts?.cwd ?? null,
      subagents: t.subagents.map((s) => ({ id: s.id, kind: s.kind, description: s.description, state: s.state, startedAt: s.startedAt ?? null, endedAt: s.endedAt ?? null, ...(s.parent ? { parent: s.parent as string } : {}) })),
      shells: t.shells.map((s) => ({ id: s.id, kind: s.kind, description: s.description || s.command || "", state: s.state, startedAt: s.startedAt ?? null, endedAt: s.endedAt ?? null })),
      running: { subagents: t.subagents.filter((s) => s.state === "running").length, shells: t.shells.filter((s) => s.state === "running").length },
      lineage: counts,
    };
    if (this.tracked.get(t.address) === t) factsOf(this.ctx.host, this.ctx.hub).setBase(t.key, summary);
  }

  /**
   * Parent of each nested record (spawnDepth > 1): the sibling transcript that mentions its
   * tool-use id, found with `fs` like the shared model's grep, then `parentsFromGrep`.
   */
  private async parents(dir: string | null, records: any[]): Promise<Map<string, string | null>> {
    const need = records.filter((r) => subModel.needsAttribution(r));
    if (!dir || need.length === 0) return new Map();
    let names: string[];
    try { names = (await this.fs.readdir(dir)) as string[]; } catch { return new Map(); }
    const ids = [...new Set(need.map((r) => r.toolUseId as string))];
    let out = "";
    for (const name of names.sort()) {
      if (!/^agent-.+\.jsonl$/.test(name)) continue;
      let text: string;
      try { text = await this.fs.readFile(join(dir, name), "utf8"); } catch { continue; }
      for (const id of ids) if (text.includes(id)) out += `${name}:${id}\n`;
    }
    return subModel.parentsFromGrep(out, records) as Map<string, string | null>;
  }

  /** Every parseable `agent-<id>.meta.json` of `dir`, with times from the files' stats. */
  private async metas(dir: string): Promise<any[]> {
    let names: string[];
    try { names = (await this.fs.readdir(dir)) as string[]; } catch { return []; }
    const stat = async (p: string) => {
      try {
        const s = await this.fs.stat(p);
        const mtime = s.mtimeMs;
        return { birth: s.birthtimeMs > 0 ? s.birthtimeMs : mtime, mtime };
      } catch { return undefined; }
    };
    const out: any[] = [];
    for (const name of names.sort()) {
      const id = subModel.metaId(name) as string | null;
      if (!id) continue;
      let text: string;
      try { text = await this.fs.readFile(join(dir, name), "utf8"); } catch { continue; }
      const probe = subModel.parseMeta(id, text, null);
      if (!probe) continue;
      const times = subModel.recordTimes(await stat(join(dir, name)), await stat(join(dir, `agent-${id}.jsonl`)), probe.finished);
      const rec = subModel.parseMeta(id, text, times);
      if (rec) out.push(rec);
    }
    return out;
  }

  private watchDir(t: Tracked, dir: string | null): void {
    if (this.o.watch === false || !dir || t.watchedDir === dir) return;
    t.watcher?.close();
    t.watcher = undefined;
    t.watchedDir = undefined;
    try {
      t.watcher = watch(dir, () => this.request(t));
      t.watcher.on("error", () => { t.watcher?.close(); t.watcher = undefined; t.watchedDir = undefined; });
      t.watchedDir = dir;
    } catch { /* the folder does not exist yet: the poll finds it */ }
  }
}

export function createAgents(ctx: DataContext, o: AgentsOptions = {}): AgentTracker {
  const fs = o.fs ?? nodeFs;
  const env = ctx.host.env;
  const home = env.HOME ?? "";
  const stateDir = o.stateDir ?? (env.XDG_STATE_HOME?.startsWith("/") ? env.XDG_STATE_HOME : `${home}/.local/state`);
  const peeker = makePeeker({ fs });
  const lineage = makeLineage({
    file: () => forksFile(stateDir),
    terminals: () => ctx.host.core.lines?.live() ?? [],
    peek: async (transcript) => {
      const p = transcriptPath(transcript);
      const file = p ? await peeker.resolve(p) : null;
      return file ? peeker.facts(file) : null;
    },
    fs,
  });
  registerPeek(ctx, peeker, lineage, o.now);
  const tracker = new AgentTracker(ctx, peeker, lineage, o);
  ctx.onActivate(() => tracker.start());
  ctx.onDeactivate(() => tracker.stop());
  return tracker;
}

export const agentsFeature = (ctx: DataContext): void => { createAgents(ctx); };
