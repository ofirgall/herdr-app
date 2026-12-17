/**
 * The host data store (design D5): one per paired host. It follows `GET /api/data/events` through
 * `HostApi.openEvents` (snapshot first, then events in `seq` order; every reconnect begins with a new
 * snapshot) and keeps the facts in signals. The stream is closed while the page is hidden and
 * reopened when it shows again. When the host stops answering, the last facts stay (the UI dims them)
 * for `STALE_MS`, then are dropped; a host that answers 404/401 is `unsupported`.
 */
import { batch, signal, type Signal } from "@preact/signals";
import { documentVisibility, type VisibilitySource } from "../core/reconnect";
import type {
  ActionName, AgentSummary, DataEvent, EventStreamOptions, HostApi, HostCreate, JobDone, JobFailed, MachineTool,
  Place, PrPollerFact, RunningJob, Snapshot, StreamState, Tools,
} from "./api";

export type HostState = "unpaired" | "connecting" | "live" | "down" | "unsupported";

/** How long the last facts stay (dimmed) after the host stops answering (design D11). */
export const STALE_MS = 60_000;
/** A failed create stays in the tree this long. */
export const FAILED_MS = 10_000;

export interface CreateFact extends HostCreate {
  /** When this phone first saw it failed (ms), for the 10 s the failed row stays. */
  failedAt?: number;
}

export interface HostDataOptions {
  api: HostApi;
  /** The device token; null when not paired (the store then stays `unpaired`). */
  token: () => string | null;
  visibility?: VisibilitySource;
  now?: () => number;
  /** Passed to `openEvents` (tests set `sleep`, `baseMs`, `idleMs`). */
  stream?: Pick<EventStreamOptions, "baseMs" | "maxMs" | "idleMs" | "sleep">;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

const NO_TOOLS = undefined;

export class HostData {
  readonly state: Signal<HostState> = signal("unpaired");
  /** Facts are from before the host stopped answering (dim them). */
  readonly stale: Signal<boolean> = signal(false);
  readonly seq = signal(0);
  readonly machine = signal<string | null>(null);
  readonly agents = signal<Readonly<Record<string, AgentSummary>>>({});
  readonly places = signal<Readonly<Record<string, Place>>>({});
  readonly jobs = signal<readonly RunningJob[]>([]);
  readonly creates = signal<readonly CreateFact[]>([]);
  readonly watches = signal<readonly string[]>([]);
  readonly tools = signal<Tools | undefined>(NO_TOOLS);
  readonly machineTools = signal<Readonly<Record<string, MachineTool>>>({});
  readonly actions = signal<readonly ActionName[]>([]);
  readonly prPoller = signal<PrPollerFact | undefined>(undefined);
  /** The last `job-done` / `job-failed`, for a toast or Inbox row (batch later). */
  readonly lastJob = signal<({ type: "job-done" } & JobDone) | ({ type: "job-failed" } & JobFailed) | undefined>(undefined);
  /** Whether a snapshot has been applied (facts exist). */
  readonly loaded = signal(false);

  private conn: { close(): void } | undefined;
  private offVisible: (() => void) | undefined;
  private visibility: VisibilitySource;
  private now: () => number;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (t: unknown) => void;
  private staleTimer: unknown;
  private failTimers = new Set<unknown>();
  private disposed = false;

  constructor(private o: HostDataOptions) {
    this.visibility = o.visibility ?? documentVisibility();
    this.now = o.now ?? Date.now;
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clear = o.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.clearTimer = (t) => { if (t !== undefined) clear(t); };
  }

  /** Starts following the host (and the page's visibility). */
  start(): void {
    if (this.disposed || this.offVisible) return;
    this.offVisible = this.visibility.subscribe((visible) => (visible ? this.open() : this.close()));
    if (this.visibility.visible()) this.open();
  }

  /** Stops for good. */
  dispose(): void {
    this.disposed = true;
    this.offVisible?.();
    this.offVisible = undefined;
    this.close();
    this.clearTimer(this.staleTimer);
    for (const t of this.failTimers) this.clearTimer(t);
    this.failTimers.clear();
  }

  private open(): void {
    if (this.conn || this.disposed) return;
    const token = this.o.token();
    if (!token) { this.state.value = "unpaired"; return; }
    if (!this.loaded.value) this.state.value = "connecting";
    this.conn = this.o.api.openEvents(token, {
      ...this.o.stream,
      onEvent: (e) => this.apply(e),
      onState: (s, why) => this.onStream(s, why),
    });
  }

  private close(): void {
    this.conn?.close();
    this.conn = undefined;
  }

  private onStream(s: StreamState, _why?: string): void {
    if (this.disposed) return;
    switch (s) {
      case "connecting": if (!this.loaded.value) this.state.value = "connecting"; break;
      case "open": break;
      case "reconnecting": this.down(); break;
      case "unavailable": this.clearTimer(this.staleTimer); this.state.value = "unsupported"; this.drop(); break;
      case "closed": break;
    }
  }

  private down(): void {
    if (this.state.value === "down") return;
    this.state.value = "down";
    if (!this.loaded.value) return;
    this.stale.value = true;
    this.clearTimer(this.staleTimer);
    this.staleTimer = this.setTimer(() => this.drop(), STALE_MS);
  }

  /** Forgets the facts. */
  private drop(): void {
    batch(() => {
      this.loaded.value = false;
      this.stale.value = false;
      this.seq.value = 0;
      this.agents.value = {};
      this.places.value = {};
      this.jobs.value = [];
      this.creates.value = [];
      this.watches.value = [];
      this.tools.value = NO_TOOLS;
      this.machineTools.value = {};
      this.actions.value = [];
      this.prPoller.value = undefined;
    });
  }

  /** Applies one event: a snapshot replaces everything; others only when newer than what is held. */
  apply(e: DataEvent): void {
    if (e.type === "snapshot") { this.applySnapshot(e); return; }
    if (!this.loaded.value || e.seq <= this.seq.value) return;
    batch(() => {
      this.seq.value = e.seq;
      switch (e.type) {
        case "agent": this.agents.value = { ...this.agents.value, [e.key]: e.value }; break;
        case "agent-gone": { const { [e.key]: _, ...rest } = this.agents.value; this.agents.value = rest; break; }
        case "place": this.places.value = { ...this.places.value, [e.key]: e.value }; break;
        case "jobs": this.jobs.value = e.value; break;
        case "job-done": this.lastJob.value = e; break;
        case "job-failed": this.lastJob.value = e; break;
        case "create": this.applyCreate(e.key, e.gone ? undefined : e.value); break;
        case "watches": this.watches.value = e.value; break;
        case "tools": this.tools.value = e.tools; this.machineTools.value = e.machineTools; break;
        case "pr-poller": this.prPoller.value = e.value; break;
      }
    });
  }

  private applySnapshot(s: Snapshot): void {
    this.clearTimer(this.staleTimer);
    const old = new Map(this.creates.value.map((c) => [c.id, c]));
    batch(() => {
      this.seq.value = s.seq;
      this.machine.value = s.machine;
      this.actions.value = s.actions ?? [];
      this.tools.value = s.tools;
      this.machineTools.value = s.machineTools ?? {};
      this.agents.value = s.agents ?? {};
      this.places.value = s.places ?? {};
      this.jobs.value = s.jobs ?? [];
      this.watches.value = s.watches ?? [];
      this.prPoller.value = s.prPoller;
      this.creates.value = (s.creates ?? []).map((c) => this.stamp(c, old.get(c.id)));
      this.loaded.value = true;
      this.stale.value = false;
      this.state.value = "live";
    });
  }

  /** Marks the moment a create was first seen failed, and wakes the tree when its 10 s end. */
  private stamp(c: HostCreate, prev: CreateFact | undefined): CreateFact {
    if (c.state !== "failed") return c;
    const failedAt = prev?.failedAt ?? this.now();
    const wait = failedAt + FAILED_MS - this.now();
    if (wait > 0) {
      const t = this.setTimer(() => { this.failTimers.delete(t); this.creates.value = [...this.creates.value]; }, wait);
      this.failTimers.add(t);
    }
    return { ...c, failedAt };
  }

  private applyCreate(key: string, v: HostCreate | undefined): void {
    const id = v?.id ?? key;
    const prev = this.creates.value.find((c) => c.id === id || c.id === key);
    const rest = this.creates.value.filter((c) => c !== prev);
    this.creates.value = v ? [...rest, this.stamp(v, prev)] : rest;
  }
}

/** The key of an agent in `agents`: `<machine>/<address>`, address as the machine itself names it. */
export const agentKey = (machine: string, address: string): string => `${machine}/${address}`;
/** The key of a checkout in `places`. */
export const placeKey = (machine: string, folder: string): string => `${machine}|${folder}`;
