/**
 * The PR fallback poller (design D6): keeps the shared `herdr.pull-requests` doc fresh while no
 * desktop window is polling GitHub. It runs the shared model's poller cycle, never copies it.
 *
 * - `me` is `host-<machine>`; `spaces` is `[]` and `props.repos` the doc's own repos, so it never
 *   discovers repos; the other props are the desktop poller's defaults (a `settings` object in
 *   the doc, when a later change adds one, is read).
 * - Deferral: a cycle is attempted only when the lease is free, mine, or expired for one more
 *   ttl. After a non-polling cycle the deferral is checked again before the next attempt.
 * - No lease while gh is missing or not logged in.
 */
import { DOCS, prPoller } from "./conventions.ts";
import type { DataFeature } from "./features.ts";
import type { DataHub } from "./hub.ts";
import type { ExecSeam } from "./exec.ts";
import type { DataTools } from "./tools.ts";

export const GH_CHECK_MS = 15 * 60_000;
export const STARTUP_MS = 5_000;
const IDLE_MS = 60_000;
const ERROR_MS = 30_000;
const MAX_DEFER_MS = 5 * 60_000;

export type PrPollerState = "idle" | "polling" | "deferring" | "no-repos" | "no-gh" | "error";
export interface PrPollerFact { holder: string | null; state: PrPollerState; text: string; polledAt?: number }

interface DocLike { call<T = any>(method: string, params?: unknown, timeoutMs?: number): Promise<T> }

/** Compare-and-set over the core's `doc.get` / `doc.set`, in the shape the shared poller wants. */
export function coreDoc(core: DocLike) {
  const get = async (name: string) => {
    const r = await core.call<{ value?: unknown; version?: number }>("doc.get", { name }, 8000);
    return { value: r?.value === undefined ? null : r.value, version: r?.version ?? 0 };
  };
  const set = async (name: string, value: unknown, version: number) => {
    try {
      const r = await core.call<{ version: number }>("doc.set", { name, value, version }, 8000);
      return { version: r.version };
    } catch (e) {
      const kind = (e as { kind?: string }).kind ?? (e as any)?.rpc?.data?.kind;
      if (kind === "conflict") throw Object.assign(new Error("conflict"), { kind: "conflict" });
      throw e;
    }
  };
  const update = async (name: string, fn: (v: any) => any, tries = 3) => {
    let last: unknown;
    for (let i = 0; i < tries; i++) {
      const cur = await get(name);
      const next = await fn(cur.value);
      if (next === undefined) return cur.value;
      try { await set(name, next, cur.version); return next; } catch (e) {
        if ((e as { kind?: string }).kind === "conflict") { last = e; continue; }
        throw e;
      }
    }
    throw last ?? new Error("update gave up");
  };
  return { get, set, update };
}

export interface PrPollerDeps {
  core: DocLike;
  exec: ExecSeam;
  tools: DataTools;
  hub: DataHub;
  machineName: string;
  now?: () => number;
  log?: (line: string) => void;
}

const asObject = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});

export class PrPoller {
  readonly me: string;
  private now: () => number;
  private poller: ReturnType<typeof prPoller.makePoller>;
  private doc: ReturnType<typeof coreDoc>;
  private fact: PrPollerFact = { holder: null, state: "idle", text: "idle" };

  constructor(private d: PrPollerDeps) {
    this.me = `host-${d.machineName}`;
    this.now = d.now ?? Date.now;
    this.doc = coreDoc(d.core);
    this.poller = prPoller.makePoller({
      doc: this.doc,
      now: this.now,
      exec: (cmd: string, args: string[], o: { on?: string; timeout?: number } = {}) =>
        d.exec.modExec(cmd, args, { ...(o.on ? { on: o.on } : {}), ...(o.timeout ? { timeoutMs: o.timeout } : {}) }),
    });
  }

  /** The text `status` shows as `prPoller`. */
  get text(): string { return this.fact.text; }
  get current(): PrPollerFact { return this.fact; }

  private set(state: PrPollerState, text: string, holder: string | null, extra: Partial<PrPollerFact> = {}): void {
    this.fact = { holder, state, text, ...extra };
    this.d.hub.publish("pr-poller", null, this.fact);
  }

  /** One attempt. Resolves the delay before the next. */
  async step(): Promise<number> {
    const gh = (await this.d.tools.local()).gh;
    if (!gh.ok) {
      const why = gh.state === "broken" && /not logged in/.test(gh.reason ?? "") ? "gh is not logged in" : (gh.reason ?? "gh is not available");
      this.set("no-gh", why, null);
      return GH_CHECK_MS;
    }
    let cur: { value: unknown; version: number };
    try { cur = await this.doc.get(DOCS.pullRequests.name); } catch (e) {
      this.set("error", (e as Error).message, null);
      return ERROR_MS;
    }
    const value = asObject(cur.value);
    const repos = Object.keys(asObject(value.repos));
    if (!repos.length) { this.set("no-repos", "no repos yet", null); return IDLE_MS; }

    const props: Record<string, any> = { ...asObject(value.settings), repos };
    const interval = prPoller.pollIntervalMs(props);
    const ttl = Number(props.lease_ms) > 0 ? Number(props.lease_ms) : 3 * interval;
    const t = this.now();
    const lease = value.lease as { owner?: string; expires?: number } | undefined;
    if (lease?.owner && lease.owner !== this.me && Number.isFinite(lease.expires) && t <= lease.expires! + ttl) {
      this.set("deferring", `${lease.owner} polls`, lease.owner);
      return Math.min(MAX_DEFER_MS, Math.max(30_000, lease.expires! + ttl - t + 1000));
    }

    try {
      const r = await this.poller.cycle({ me: this.me, spaces: [], props });
      const after = await this.holder();
      if (r.polled) this.set("polling", "polling", this.me, { polledAt: this.now() });
      else this.set("deferring", after ? `${after} polls` : (r.error ?? "waiting"), after);
      if (r.error) this.d.log?.(`pr-poller: ${r.error}`);
      return r.delayMs;
    } catch (e) {
      this.set("error", (e as Error).message, null);
      return ERROR_MS;
    }
  }

  private async holder(): Promise<string | null> {
    try {
      const l = asObject(asObject((await this.doc.get(DOCS.pullRequests.name)).value).lease);
      return typeof l.owner === "string" ? l.owner : null;
    } catch { return null; }
  }
}

export interface PrPollerFeatureOptions {
  /** Delay before the first attempt (default 5 s). */
  startMs?: number;
  now?: () => number;
  /** false: no timer, the test calls `step()` (the poller is given to `onReady`). */
  auto?: boolean;
  onReady?: (p: PrPoller) => void;
}

export const makePrPollerFeature = (o: PrPollerFeatureOptions = {}): DataFeature => (ctx) => {
  const machineName = ctx.exec.thisMachine;
  const p = new PrPoller({
    core: ctx.host.core, exec: ctx.exec, tools: ctx.tools, hub: ctx.hub, machineName,
    ...(o.now ? { now: o.now } : {}), log: ctx.host.log,
  });
  ctx.hub.publish("pr-poller", null, p.current);
  ctx.host.status.add("prPoller", () => ({ prPoller: p.text }));
  o.onReady?.(p);
  if (o.auto === false) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const loop = async () => {
    let delay = IDLE_MS;
    try { delay = await p.step(); } catch (e) { ctx.host.log(`pr-poller: ${(e as Error).message}`); delay = ERROR_MS; }
    if (!stopped) { timer = setTimeout(() => void loop(), delay); timer.unref?.(); }
  };
  timer = setTimeout(() => void loop(), o.startMs ?? STARTUP_MS);
  timer.unref?.();
  ctx.host.onStopping(() => { stopped = true; clearTimeout(timer); });
};

export const prPollerFeature = makePrPollerFeature();
