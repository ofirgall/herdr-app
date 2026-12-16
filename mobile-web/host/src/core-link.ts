import { Backoff, Core, EventLines, type Pushed } from "../../app/src/core";
import type { TransportFactory } from "./spawn-transport.ts";

export type CoreLinkState = "connecting" | "connected" | "disconnected" | "stopped";

export type CoreEvent =
  /** A fresh connection and its snapshot: `lines` is a new EventLines. */
  | { type: "snapshot"; lines: EventLines }
  /** Events were applied to `lines` (the same object as in the last snapshot). */
  | { type: "changes"; lines: EventLines; pushed: Pushed };

export interface CoreLinkOptions {
  /** Makes one connection to the local core (real: `hc connect`; tests: a FakeCore's `connect`). */
  transport: TransportFactory;
  /** Retry timing. Default 1 s doubling to 30 s. */
  backoff?: Backoff;
  helloTimeoutMs?: number;
  log?: (line: string) => void;
}

/**
 * The host's own connection to the local herdr-core: connects, subscribes to
 * events, and reconnects with backoff for as long as it is started.
 */
export class CoreLink {
  private _state: CoreLinkState = "stopped";
  private _hello: any = null;
  private _lines: EventLines | null = null;
  private _error: string | null = null;
  private core: Core | null = null;
  private eventListeners = new Set<(e: CoreEvent) => void>();
  private stateListeners = new Set<(s: CoreLinkState) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private backoff: Backoff;
  private generation = 0;

  constructor(private opts: CoreLinkOptions) {
    this.backoff = opts.backoff ?? new Backoff();
  }

  get state(): CoreLinkState { return this._state; }
  /** The core's hello (version, methods) of the current connection; kept after a drop. */
  get hello(): any { return this._hello; }
  get version(): string | null { return typeof this._hello?.version === "string" ? this._hello.version : null; }
  /** The terminals as of the last event; null before the first snapshot. */
  get lines(): EventLines | null { return this._lines; }
  /** Why the last attempt or connection failed; null while connected. */
  get lastError(): string | null { return this._error; }

  start(): void {
    if (this._state !== "stopped") return;
    this.attempt();
  }

  stop(): void {
    this.generation++;
    clearTimeout(this.timer);
    this.core?.close();
    this.core = null;
    this.setState("stopped");
  }

  /** A JSON-RPC call on the live connection. Rejects at once when there is none. */
  call<T = any>(method: string, params: unknown = {}, timeoutMs?: number): Promise<T> {
    if (!this.core || this._state !== "connected") return Promise.reject(new Error("herdr-core is not connected"));
    return this.core.call<T>(method, params, timeoutMs);
  }

  /** Waits until connected (resolves false on timeout). */
  whenConnected(timeoutMs: number): Promise<boolean> {
    if (this._state === "connected") return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => { off(); resolve(false); }, timeoutMs);
      const off = this.onState((s) => {
        if (s === "connected") { clearTimeout(t); off(); resolve(true); }
      });
    });
  }

  /** `listener` gets every snapshot and every batch of changes. Returns an unsubscribe. */
  onEvents(listener: (e: CoreEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onState(listener: (s: CoreLinkState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  private setState(s: CoreLinkState): void {
    if (this._state === s) return;
    this._state = s;
    for (const l of [...this.stateListeners]) { try { l(s); } catch (e) { this.opts.log?.(`core-link listener: ${e}`); } }
  }

  private emit(e: CoreEvent): void {
    for (const l of [...this.eventListeners]) { try { l(e); } catch (err) { this.opts.log?.(`core-link listener: ${err}`); } }
  }

  private retry(error: unknown): void {
    this._error = (error as Error)?.message ?? String(error);
    this.core = null;
    if (this._state === "stopped") return;
    this.setState("disconnected");
    const wait = this.backoff.next();
    this.opts.log?.(`herdr-core: ${this._error}; retrying in ${wait} ms`);
    this.timer = setTimeout(() => this.attempt(), wait);
  }

  private async attempt(): Promise<void> {
    const gen = ++this.generation;
    this.setState("connecting");
    let core: Core;
    try {
      core = await Core.connect(this.opts.transport(), { helloTimeoutMs: this.opts.helloTimeoutMs ?? 20000 });
    } catch (e) {
      if (gen === this.generation) this.retry(e);
      return;
    }
    if (gen !== this.generation) return void core.close();
    try {
      let lines: EventLines | null = null;
      const early: Uint8Array[] = [];
      let channel = -1;
      const feed = (bytes: Uint8Array) => {
        if (!lines) return void early.push(bytes);
        const pushed = lines.push(bytes);
        if (channel >= 0) core.credit(channel, bytes.length); // the core stops sending after the initial 1 MiB otherwise
        if (pushed.docs || pushed.terminals) this.emit({ type: "changes", lines, pushed });
      };
      const sub = await core.subscribe((item) => { if (item.kind === "data") feed(item.bytes); });
      if (gen !== this.generation) return void core.close();
      channel = sub.channel;
      lines = new EventLines(sub.snapshot);
      this.core = core;
      this._hello = core.hello;
      this._lines = lines;
      this._error = null;
      this.backoff.reset();
      core.onLost(() => {
        if (gen === this.generation && this.core === core) this.retry(new Error("lost the connection to herdr-core"));
      });
      this.setState("connected");
      this.emit({ type: "snapshot", lines });
      for (const b of early.splice(0)) feed(b);
    } catch (e) {
      core.close();
      if (gen === this.generation) this.retry(e);
    }
  }
}
