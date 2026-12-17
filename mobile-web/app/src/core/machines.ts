import { phoneLayoutFor } from "../layout-overrides/shared";
import type { PhoneLayoutStore } from "../layout-overrides/store";
import type { MachineConfig, Transport } from "../transport";
import { Core, CoreMismatchError, MissingCoreError, RpcError, UnreachableError } from "./core";
import { EventLines, type TerminalRecord } from "./events";
import { EMPTY_LAYOUT, qualifyLayout, readLayout, type Layout } from "./layout";
import { SeenWriter, agentRows, originOf, sortRows, type AgentRow } from "./labels";
import { META_DOCS, PR_DOCS, readPrDoc, readSpaceMeta } from "./meta";
import { Backoff, documentVisibility, type VisibilitySource } from "./reconnect";

// ---------------------------------------------------------------- the store

/** The part of `Storage` that is used (a Map-backed fake works in tests). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const RECENT_FOLDERS = 8;

/**
 * Where an agent can start: a stored machine (its id), or a machine reached through its core
 * (`<id>>mb-air`). Recent folders are kept per target.
 */
export const targetKey = (machineId: string, on?: string | null): string => (on ? `${machineId}>${on}` : machineId);
/** The stored machine a target key belongs to. */
const ownerOf = (key: string): string => { const at = key.indexOf(">"); return at < 0 ? key : key.slice(0, at); };
const STORE_KEY = "herdr.machines.v1";
/** How often a connected core is asked which machines it reaches (they also re-read when terminals change). */
const REMOTES_POLL_MS = 30000;
const REMOTES_SETTLE_MS = 1500;

interface Stored {
  machines: MachineConfig[];
  recent: Record<string, string[]>;
  prefs: Record<string, string>;
}

/** Machines, their recent folders and small preferences, kept on the device. */
export class MachineStore {
  private data: Stored = { machines: [], recent: {}, prefs: {} };
  private listeners = new Set<() => void>();
  /** The phone's changes to the Spaces tree, per machine; forgetting a machine deletes its changes. */
  readonly layout: PhoneLayoutStore;

  constructor(private storage: KeyValueStorage | null = (globalThis as any).localStorage ?? null, private key = STORE_KEY) {
    this.layout = phoneLayoutFor(this.storage);
    try {
      const raw = this.storage?.getItem(this.key);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && Array.isArray(parsed.machines)) {
        this.data = { machines: parsed.machines, recent: parsed.recent ?? {}, prefs: parsed.prefs ?? {} };
      }
    } catch { /* unreadable: start empty */ }
  }

  list(): MachineConfig[] { return this.data.machines.map((m) => ({ ...m })); }
  get(id: string): MachineConfig | undefined {
    const m = this.data.machines.find((x) => x.id === id);
    return m && { ...m };
  }

  /** Adds a machine; `id` is generated when missing. Returns the stored config. */
  add(config: Omit<MachineConfig, "id"> & { id?: string }): MachineConfig {
    const stored = { ...config, id: config.id ?? globalThis.crypto.randomUUID() } as MachineConfig;
    this.data.machines = [...this.data.machines.filter((m) => m.id !== stored.id), stored];
    this.save();
    return { ...stored };
  }

  update(id: string, patch: Partial<Omit<MachineConfig, "id">>): MachineConfig | undefined {
    const at = this.data.machines.findIndex((m) => m.id === id);
    if (at < 0) return undefined;
    this.data.machines = this.data.machines.map((m, i) => (i === at ? { ...m, ...patch } : m));
    this.save();
    return { ...this.data.machines[at] };
  }

  remove(id: string): void {
    this.data.machines = this.data.machines.filter((m) => m.id !== id);
    for (const key of Object.keys(this.data.recent)) if (ownerOf(key) === id) delete this.data.recent[key];
    this.layout.forget(id);
    this.save();
  }

  /** Replaces the whole list in one change (one save, one sync). Recent folders of machines that are gone are dropped. */
  replace(machines: MachineConfig[]): void {
    this.data.machines = machines.map((m) => ({ ...m }));
    const ids = new Set(machines.map((m) => m.id));
    for (const key of Object.keys(this.data.recent)) if (!ids.has(ownerOf(key))) delete this.data.recent[key];
    this.layout.retain(ids);
    this.save();
  }

  /** Folders agents were started in on this machine, most recent first. */
  recentFolders(id: string): string[] { return [...(this.data.recent[id] ?? [])]; }

  /** Remembers a folder (moved to the front; at most `RECENT_FOLDERS` kept). */
  rememberFolder(id: string, folder: string, max = RECENT_FOLDERS): void {
    if (!folder) return;
    this.data.recent[id] = [folder, ...(this.data.recent[id] ?? []).filter((f) => f !== folder)].slice(0, max);
    this.save();
  }

  /** Small device preferences (e.g. the inbox's machine filter). */
  getPref(name: string): string | undefined { return this.data.prefs[name]; }
  setPref(name: string, value: string | undefined): void {
    if (value === undefined) delete this.data.prefs[name];
    else this.data.prefs[name] = value;
    this.save();
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private save(): void {
    try { this.storage?.setItem(this.key, JSON.stringify(this.data)); } catch { /* full or private mode: keep in memory */ }
    for (const cb of [...this.listeners]) cb();
  }
}

// ---------------------------------------------------------------- one machine

export type ConnectionStatus =
  | { kind: "connecting" }
  | { kind: "connected" }
  /** Could not reach it, or the connection dropped. A retry is scheduled. */
  | { kind: "unreachable"; reason: string }
  /** Anything else that went wrong (key rejected, host key changed, the core refused...). */
  | { kind: "error"; message: string }
  | { kind: "too-old"; have: string; need: string }
  /** `hc` is not installed there. */
  | { kind: "missing-core"; message: string };

/** How a failed connection attempt shows on the machine row. */
export function classifyError(e: unknown): ConnectionStatus {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof CoreMismatchError) {
    return e.mismatch.kind === "too-old"
      ? { kind: "too-old", have: e.mismatch.have, need: e.mismatch.need }
      : { kind: "error", message };
  }
  if (e instanceof MissingCoreError) return { kind: "missing-core", message };
  if (e instanceof UnreachableError || (e instanceof RpcError && e.transient)) return { kind: "unreachable", reason: message };
  return { kind: "error", message };
}

/** A machine this core reaches (`machine.list`): agents there are forwarded as `<name>/tN`. */
export interface RemoteMachine {
  name: string;
  /** The core's word: "connected", "needs_login", "needs_update", "unavailable"... */
  state: string;
  connected: boolean;
  /** Why it is not connected (the core's `why`, else made from the state). */
  reason?: string;
}

/** How a remote machine's state reads, short ("unreachable", "needs login"); "" when connected. */
export function remoteStateText(m: Pick<RemoteMachine, "state" | "connected">): string {
  if (m.connected) return "";
  if (m.state === "needs_login") return "needs login";
  if (m.state === "needs_update") return "needs a core update";
  return "unreachable";
}

/** `machine.list`'s answer as remote machines: temporary ones and the core's own name left out, as the desktop does. */
export function parseMachineList(listing: any, self: readonly string[] = []): RemoteMachine[] {
  const out: RemoteMachine[] = [];
  const list = Array.isArray(listing?.machines) ? listing.machines : [];
  for (const m of list) {
    const name = typeof m?.name === "string" ? m.name : "";
    if (!name || m.temporary === true || self.includes(name) || out.some((x) => x.name === name)) continue;
    const state = typeof m.state === "string" && m.state ? m.state : "unavailable";
    const connected = state === "connected";
    const why = typeof m.why === "string" && m.why ? m.why : undefined;
    const reason = connected ? undefined : why ?? (state === "needs_update"
      ? `${name} needs a core update; run hc machine update ${name}`
      : state === "needs_login" ? `${name} needs login; run hc machine login ${name}` : `${name} is ${state}`);
    out.push({ name, state, connected, ...(reason ? { reason } : {}) });
  }
  return out;
}

export interface SessionState {
  status: ConnectionStatus;
  /** The core's version while connected (kept after a drop, for display). */
  version?: string;
  /** Live terminals of the machine's core (last known while not connected). */
  terminals: readonly TerminalRecord[];
  /**
   * The machine's `herdr-app` layout, followed by the layouts of the machines its core reaches
   * (their spaces carry `machine`; last known while not connected).
   */
  layout: Layout;
  /**
   * The `space-meta` document (`herdr.space-meta`, else the legacy `ofir.space-meta`) of this
   * machine (key `""`) and of the machines its core reaches (key: their name). A machine without
   * one has no key. Last known while not connected.
   */
  meta: Readonly<Record<string, unknown>>;
  /** The `pull-requests` document (`herdr.pull-requests`, else `ofir.pull-requests`) of this machine; undefined when it has none. */
  prs: unknown;
  /** Machines this core reaches (`machine.list`; empty for a core without it). */
  remotes: readonly RemoteMachine[];
  /** Agents of this machine, sorted for the inbox (see labels.ts). */
  rows: readonly AgentRow[];
  /** Counts connections made; changes on every (re)connect. */
  epoch: number;
}

export interface SessionOptions {
  config: MachineConfig;
  /** The SSH layer: opens `hc connect` on the machine. Throw `UnreachableError`/`MissingCoreError` where you can tell. */
  connect: () => Promise<Transport>;
  visibility?: VisibilitySource;
  random?: () => number;
  /** A whole attempt (SSH, hello, subscribe, layout) gives up after this long. Default 30 s. */
  attemptTimeoutMs?: number;
  /** When the app comes back while connected, ask the core something to find a socket the OS killed. Default true. */
  probeOnVisible?: boolean;
  now?: () => number;
}

/**
 * One machine's connection, kept alive: connects, checks the hello,
 * subscribes to events, reads the layout, and reconnects with backoff when it
 * drops (and at once when the app returns to the foreground). Read `state`,
 * listen with `subscribe`.
 */
export class MachineSession {
  readonly seen: SeenWriter;
  private opts: Required<Pick<SessionOptions, "attemptTimeoutMs" | "probeOnVisible">> & SessionOptions;
  private _state: SessionState;
  private listeners = new Set<() => void>();
  private reattachListeners = new Set<() => void>();
  private docListeners = new Set<(names: readonly string[], unnamed: boolean) => void>();
  private backoff: Backoff;
  private visibility: VisibilitySource;
  private unwatch?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private core?: Core;
  private token = 0;
  private running = false;
  private connecting = false;
  private reading = false;
  private readAgain = false;
  private everConnected = false;
  /** The core's own document, and the other machines' (qualified), combined into `state.layout`. */
  private ownLayout: Layout = EMPTY_LAYOUT;
  private remoteLayouts = new Map<string, Layout>();
  private ownMeta: unknown;
  private remoteMetas = new Map<string, unknown>();
  private metaPending = { meta: false, prs: false };
  private metaReading = false;
  private remotesBusy = false;
  private remotesDocs = false;
  private remotesAgain = false;
  private remotesTimer?: ReturnType<typeof setTimeout>;
  private remotesPoll?: ReturnType<typeof setInterval>;

  constructor(opts: SessionOptions) {
    this.opts = { attemptTimeoutMs: 30000, probeOnVisible: true, ...opts };
    this.backoff = new Backoff(1000, 30000, opts.random);
    this.visibility = opts.visibility ?? documentVisibility();
    this._state = { status: { kind: "connecting" }, terminals: [], layout: EMPTY_LAYOUT, meta: {}, prs: undefined, remotes: [], rows: [], epoch: 0 };
    this.seen = new SeenWriter(
      (method, params) => this.call(method, params),
      (what, e) => console.warn(what, e),
      () => this.refresh(),
    );
    this.seen.setForeground(this.visibility.visible());
  }

  get config(): MachineConfig { return this.opts.config; }
  get state(): SessionState { return this._state; }

  /** `cb` runs after every change of `state`. Returns an unsubscribe. */
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** `cb` runs after a reconnect (not the first connect): attached terminal views should `attach` again. */
  onReattach(cb: () => void): () => void {
    this.reattachListeners.add(cb);
    return () => this.reattachListeners.delete(cb);
  }

  /** `cb` runs when a shared document changed on this core (the names the events gave; `unnamed`: some change had none, so any may have changed). */
  onDocs(cb: (names: readonly string[], unnamed: boolean) => void): () => void {
    this.docListeners.add(cb);
    return () => this.docListeners.delete(cb);
  }

  /** The connected core, or undefined (use it for `attach`, `call`...). */
  get connectedCore(): Core | undefined {
    return this._state.status.kind === "connected" ? this.core : undefined;
  }

  /** A call on the current core; rejects while not connected. */
  call<T = any>(method: string, params: unknown = {}, timeoutMs?: number): Promise<T> {
    const core = this.connectedCore;
    if (!core) return Promise.reject(new RpcError(method, { message: "lost the core" }, `${method}: not connected`, true));
    return core.call<T>(method, params, timeoutMs);
  }

  /** Starts connecting (and keeps the connection up) until `stop`. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.unwatch = this.visibility.subscribe((visible) => this.onVisibility(visible));
    void this.attempt();
  }

  /** Disconnects and stops reconnecting. */
  stop(): void {
    this.running = false;
    this.token++;
    this.stopRemotes();
    this.unwatch?.();
    this.unwatch = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.connecting = false;
    const core = this.core;
    this.core = undefined;
    core?.close();
  }

  /** The Retry button: try now, restarting the backoff. */
  retry(): void {
    if (!this.running || this.connecting || this._state.status.kind === "connected") return;
    clearTimeout(this.timer);
    this.backoff.reset();
    void this.attempt();
  }

  private onVisibility(visible: boolean): void {
    this.seen.setForeground(visible);
    if (!visible || !this.running) return;
    if (this._state.status.kind !== "connected") {
      if (!this.connecting) this.retry();
      return;
    }
    if (this.opts.probeOnVisible && this.core) {
      const core = this.core;
      core.call("server.status", {}, 5000).catch((e) => {
        // The core answering with an error (unknown method) is still an answer.
        if (!(e instanceof RpcError) || e.transient) core.close();
      });
    }
  }

  private patch(p: Partial<SessionState>): void {
    this._state = { ...this._state, ...p };
    this.refresh();
  }

  /** Re-derives rows (e.g. after our own seen writes) and tells listeners. */
  private refresh(): void {
    const { terminals, layout } = this._state;
    const rows = sortRows(agentRows({ id: this.config.id, name: this.config.name }, terminals, { layout, pendingSeen: this.seen.pendingSeen }));
    this._state = { ...this._state, rows };
    for (const cb of [...this.listeners]) cb();
  }

  private async attempt(): Promise<void> {
    if (!this.running || this.connecting) return;
    this.connecting = true;
    const token = ++this.token;
    const stale = () => token !== this.token || !this.running;
    this.patch({ status: { kind: "connecting" } });
    let core: Core | undefined;
    const attemptState = { token, abandoned: false };
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const established = this.establish(attemptState, (c) => { core = c; });
      const limit = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new UnreachableError("timed out")), this.opts.attemptTimeoutMs);
      });
      const done = await Promise.race([established, limit]);
      clearTimeout(timeout);
      if (stale()) { done.core.close(); return; }
      this.connecting = false;
      this.core = done.core;
      this.backoff.reset();
      const reconnect = this.everConnected;
      this.everConnected = true;
      this.seen.reset();
      this.ownLayout = done.layout;
      this.ownMeta = done.meta;
      this._state = { ...this._state, terminals: done.lines.live(), layout: this.combined(), meta: this.combinedMeta(), prs: done.prs, version: String(done.core.hello?.version ?? ""), epoch: this._state.epoch + 1 };
      this.patch({ status: { kind: "connected" } });
      this.seen.update(this._state.terminals);
      this.refresh();
      this.remotesPoll = setInterval(() => { if (this.visibility.visible()) void this.readRemotes(done.core, false); }, REMOTES_POLL_MS);
      done.core.onLost(() => this.onLost(done.core));
      void this.readRemotes(done.core, true);
      if (reconnect) for (const cb of [...this.reattachListeners]) cb();
    } catch (e) {
      clearTimeout(timeout);
      attemptState.abandoned = true;
      core?.close();
      if (this.core === core) this.core = undefined;
      if (stale()) return;
      this.connecting = false;
      this.patch({ status: classifyError(e) });
      this.schedule();
    }
  }

  private async establish(attempt: { token: number; abandoned: boolean }, got: (c: Core) => void): Promise<{ core: Core; lines: EventLines; layout: Layout; meta: unknown; prs: unknown }> {
    const cancelled = () => attempt.abandoned || attempt.token !== this.token;
    const transport = await this.opts.connect();
    if (cancelled()) { transport.close(); throw new UnreachableError("cancelled"); }
    const core = await Core.connect(transport);
    got(core);
    if (cancelled()) { core.close(); throw new UnreachableError("cancelled"); }
    // Events that arrive before the snapshot is applied wait here (the seq rule drops the old ones).
    let lines: EventLines | undefined;
    const queue: Uint8Array[] = [];
    let channel = -1;
    const pending: number[] = [];
    // The core stops sending after the first 1 MiB unless credit is given back for what was read (src/window.rs does the same).
    const credit = (n: number) => { if (channel >= 0) core.credit(channel, n); else pending.push(n); };
    const sub = await core.subscribe((item) => {
      if (item.kind !== "data") return; // a loss is reported by onLost
      if (lines) this.onEvents(core, lines, item.bytes);
      else queue.push(item.bytes);
      credit(item.bytes.length);
    });
    const { snapshot } = sub;
    channel = sub.channel;
    for (const n of pending.splice(0)) core.credit(channel, n);
    lines = new EventLines(snapshot, { now: this.opts.now });
    this.core = core; // from here on, events apply and doc changes re-read the layout
    // Layout failures don't fail the connection: the inbox works without it.
    const layout = await readLayout(core).catch(() => EMPTY_LAYOUT);
    // The same for the space-meta and pull-requests documents: missing ones only mean fewer fields.
    const [meta, prs] = await Promise.all([readSpaceMeta(core).catch(() => undefined), readPrDoc(core).catch(() => undefined)]);
    if (cancelled()) { core.close(); throw new UnreachableError("cancelled"); }
    for (const bytes of queue) this.onEvents(core, lines, bytes, true);
    return { core, lines, layout, meta, prs };
  }

  private onEvents(core: Core, lines: EventLines, bytes: Uint8Array, quiet = false): void {
    const pushed = lines.push(bytes);
    if (quiet || core !== this.core) return;
    if (pushed.terminals) {
      this._state = { ...this._state, terminals: lines.live() };
      this.seen.update(this._state.terminals);
      this.refresh();
      // As the desktop does: terminals changing is when a remote machine may have come or gone.
      if (!this.remotesTimer) this.remotesTimer = setTimeout(() => { this.remotesTimer = undefined; void this.readRemotes(core, false); }, REMOTES_SETTLE_MS);
    }
    if (pushed.docs) {
      for (const cb of [...this.docListeners]) cb(pushed.docNames, pushed.docsUnnamed);
      void this.rereadLayout(core);
      const unnamed = pushed.docsUnnamed;
      const meta = unnamed || pushed.docNames.some((n) => META_DOCS.includes(n));
      const prs = unnamed || pushed.docNames.some((n) => PR_DOCS.includes(n));
      if (meta || prs) void this.rereadDocs(core, { meta, prs });
      void this.readRemotes(core, true);
    }
  }

  /** `state.layout`: this core's spaces, then each reached machine's, in `remotes` order. */
  private combined(): Layout {
    const spaces = [...this.ownLayout.spaces];
    for (const m of this._state.remotes) spaces.push(...(this.remoteLayouts.get(m.name)?.spaces ?? []));
    return { version: this.ownLayout.version, spaces };
  }

  /** `state.meta`: this core's document under `""`, then each reached machine's under its name. */
  private combinedMeta(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (this.ownMeta !== undefined) out[""] = this.ownMeta;
    for (const m of this._state.remotes) if (this.remoteMetas.get(m.name) !== undefined) out[m.name] = this.remoteMetas.get(m.name);
    return out;
  }

  private selfNames(core: Core): string[] {
    const c = core.hello?.core;
    return [this.config.name, c?.name, c?.id].filter((n): n is string => typeof n === "string" && !!n);
  }

  /**
   * `machine.list`, then the layout documents of the reached machines (`doc.get` with `on`):
   * all of them when `docs`, else only those that just became connected. A core without
   * `machine.list` has no remotes.
   */
  private async readRemotes(core: Core, docs: boolean): Promise<void> {
    if (this.remotesBusy) { this.remotesAgain ||= true; if (docs) this.remotesDocs = true; return; }
    this.remotesBusy = true;
    try {
      let readDocs = docs;
      do {
        this.remotesAgain = false;
        readDocs ||= this.remotesDocs;
        this.remotesDocs = false;
        let remotes: RemoteMachine[];
        try {
          remotes = parseMachineList(await core.call("machine.list", {}), this.selfNames(core));
        } catch (e) {
          if (core !== this.core) return;
          if (e instanceof RpcError && e.kind === "unknown_method") remotes = [];
          else continue; // keep the last known; the next change asks again
        }
        if (core !== this.core) return;
        const before = new Map(this._state.remotes.map((m) => [m.name, m.connected]));
        const read = remotes.filter((m) => m.connected && (readDocs || !before.get(m.name) || !this.remoteLayouts.has(m.name)));
        for (const name of [...this.remoteLayouts.keys()]) if (!remotes.some((m) => m.name === name)) this.remoteLayouts.delete(name);
        const layouts = await Promise.all(read.map((m) => readLayout(core, m.name).then((l) => qualifyLayout(l, m.name), () => undefined)));
        const metas = await Promise.all(read.map((m) => readSpaceMeta(core, m.name).then((v) => ({ v }), () => undefined)));
        if (core !== this.core) return;
        read.forEach((m, i) => {
          const l = layouts[i];
          if (l) this.remoteLayouts.set(m.name, l);
          const x = metas[i]; // a failed read keeps the last known
          if (x) { if (x.v === undefined) this.remoteMetas.delete(m.name); else this.remoteMetas.set(m.name, x.v); }
        });
        for (const name of [...this.remoteMetas.keys()]) if (!remotes.some((m) => m.name === name)) this.remoteMetas.delete(name);
        const changed = JSON.stringify(remotes) !== JSON.stringify(this._state.remotes) || read.length > 0;
        if (changed) {
          this._state = { ...this._state, remotes };
          this.patch({ layout: this.combined(), meta: this.combinedMeta() });
        }
        readDocs = false;
      } while (this.remotesAgain && core === this.core);
    } finally {
      this.remotesBusy = false;
    }
  }

  private stopRemotes(): void {
    clearTimeout(this.remotesTimer);
    this.remotesTimer = undefined;
    clearInterval(this.remotesPoll);
    this.remotesPoll = undefined;
  }

  /** Reads this core's space-meta and/or pull-requests document again, one read at a time; a failed read keeps the last value. */
  private async rereadDocs(core: Core, want: { meta: boolean; prs: boolean }): Promise<void> {
    this.metaPending.meta ||= want.meta;
    this.metaPending.prs ||= want.prs;
    if (this.metaReading) return;
    this.metaReading = true;
    try {
      while ((this.metaPending.meta || this.metaPending.prs) && core === this.core) {
        const { meta, prs } = this.metaPending;
        this.metaPending = { meta: false, prs: false };
        const [m, p] = await Promise.all([
          meta ? readSpaceMeta(core).then((v) => ({ v }), () => undefined) : undefined,
          prs ? readPrDoc(core).then((v) => ({ v }), () => undefined) : undefined,
        ]);
        if (core !== this.core) break;
        const next: Partial<SessionState> = {};
        if (m) { this.ownMeta = m.v; next.meta = this.combinedMeta(); }
        if (p) next.prs = p.v;
        if (m || p) this.patch(next);
      }
    } finally {
      this.metaReading = false;
    }
  }

  private async rereadLayout(core: Core): Promise<void> {
    if (this.reading) { this.readAgain = true; return; }
    this.reading = true;
    try {
      do {
        this.readAgain = false;
        const layout = await readLayout(core);
        if (core === this.core) { this.ownLayout = layout; this.patch({ layout: this.combined() }); }
      } while (this.readAgain && core === this.core);
    } catch { /* keep the last layout; the next doc event reads again */ }
    this.reading = false;
  }

  private onLost(core: Core): void {
    if (core !== this.core) return;
    this.core = undefined;
    this.stopRemotes();
    if (!this.running) return;
    this.patch({ status: { kind: "unreachable", reason: "connection lost" } });
    this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    if (!this.running) return;
    this.timer = setTimeout(() => void this.attempt(), this.backoff.next());
  }
}

// ---------------------------------------------------------------- all machines

export interface ManagerOptions {
  store: MachineStore;
  /** The SSH layer: a transport running `hc connect` on that machine. */
  connect: (config: MachineConfig) => Promise<Transport>;
  visibility?: VisibilitySource;
}

/** One session per stored machine, kept in step with the store. */
export class MachineManager {
  private sessions = new Map<string, { session: MachineSession; config: MachineConfig; off: () => void }>();
  private listeners = new Set<() => void>();
  private offStore: () => void;

  constructor(private opts: ManagerOptions) {
    this.offStore = opts.store.subscribe(() => this.sync());
    this.sync();
  }

  /** The sessions, in the store's order. */
  list(): MachineSession[] {
    return this.opts.store.list().map((m) => this.sessions.get(m.id)?.session).filter((s): s is MachineSession => !!s);
  }

  get(id: string): MachineSession | undefined { return this.sessions.get(id)?.session; }

  /**
   * Every agent on every connected machine (or one machine), sorted for the inbox.
   *
   * A computer's core also forwards the agents of the machines it reaches (`mb-air/t3`): they are
   * rows of their own machine (`origin`), opened through that core. Only when the phone is also
   * connected to that machine directly (a machine named `mb-air` added by hand, connected) is the
   * forwarded copy left out, so the agent shows once.
   */
  inbox(machineId?: string): AgentRow[] {
    const sessions = this.list();
    const direct = new Set(sessions.filter((s) => s.state.status.kind === "connected").map((s) => s.config.name));
    const rows = sessions
      .filter((s) => !machineId || s.config.id === machineId)
      .flatMap((s) => s.state.rows.filter((r) => !(r.origin && r.origin !== s.config.name && direct.has(r.origin))));
    return sortRows(rows);
  }

  /**
   * The session for a machine as a link names it (a push URL's `/#/t/<machine>/<address>`):
   * its id, `host:<name>` (how host machines are stored), or its name; a machine only reached
   * through a stored machine's core (`#/t/mb-air/t3`) opens there as `mb-air/t3`. A forwarded address
   * (`mb-air/t3`) goes to `mb-air` directly with `t3` when that machine is connected; otherwise it
   * stays on the forwarding machine.
   */
  resolve(machine: string, address: string): { session: MachineSession; address: string } | undefined {
    const sessions = this.list();
    const byName = (name: string) => sessions.find((s) => s.config.name === name);
    const session = this.get(machine) ?? this.get(`host:${machine}`) ?? byName(machine);
    if (!session && !originOf(address)) {
      // `#/t/mb-air/t3`: a machine reached through a stored machine's core.
      const through = sessions.find((s) => s.state.remotes.some((m) => m.name === machine));
      if (through) return { session: through, address: `${machine}/${address}` };
    }
    const origin = originOf(address);
    if (origin) {
      const direct = byName(origin);
      if (direct && direct !== session && direct.state.status.kind === "connected") return { session: direct, address: address.slice(origin.length + 1) };
    }
    return session && { session, address };
  }

  /** `cb` runs when any session changes or machines are added/removed. */
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  dispose(): void {
    this.offStore();
    for (const { session, off } of this.sessions.values()) { off(); session.stop(); }
    this.sessions.clear();
  }

  private sync(): void {
    const configs = this.opts.store.list();
    for (const [id, entry] of [...this.sessions]) {
      const now = configs.find((c) => c.id === id);
      // A removed machine, or one whose connection details changed, gets a fresh session.
      if (!now || JSON.stringify(now) !== JSON.stringify(entry.config)) {
        entry.off();
        entry.session.stop();
        this.sessions.delete(id);
      }
    }
    for (const config of configs) {
      if (this.sessions.has(config.id)) continue;
      const session = new MachineSession({ config, connect: () => this.opts.connect(config), visibility: this.opts.visibility });
      const off = session.subscribe(() => this.emit());
      this.sessions.set(config.id, { session, config, off });
      session.start();
    }
    this.emit();
  }

  private emit(): void {
    for (const cb of [...this.listeners]) cb();
  }
}
