import type { Transport } from "../transport";
import { AUTOMATIC_INPUT, CLOSE, CREDIT, DATA, FACTS, FOCUS, FrameDecoder, RESIZE, encodeFrame } from "./frames";
import { CoreMismatchError, MissingCoreError, RpcError, UnreachableError } from "./errors";
import { HELLO_LINE, checkHello, connectError } from "./hello";

export { CoreMismatchError, MissingCoreError, RpcError, UnreachableError, errorKind } from "./errors";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** What a channel delivers (`hc::Stream`). */
export type Stream =
  | { kind: "data"; bytes: Uint8Array }
  /** The core ended the stream; the payload says why (e.g. the program exited). */
  | { kind: "closed"; payload: any }
  /** The connection dropped. The program most likely still runs: reattach later. */
  | { kind: "lost" };
export type StreamHandler = (item: Stream) => void;

/** Colors and cell size of the viewer, so the core can answer the program's queries. */
export type Display = Record<string, unknown>;

export interface ConnectOptions {
  /** How long to wait for the hello line. Default 20 s. */
  helloTimeoutMs?: number;
  /** Don't check generation/version/methods (tests of the framing only). */
  skipCheck?: boolean;
}

export interface RunOptions {
  argv: string[];
  cwd?: string | null;
  labels?: Record<string, string>;
  /** Variables asked for; TERM, COLORTERM, TERM_PROGRAM always win. */
  env?: Record<string, string>;
  /** A machine's name, to start there. */
  on?: string | null;
  size?: { cols: number; rows: number };
  display?: Display;
}

export interface Attached {
  channel: number;
  /** The core's record of the terminal, as in `terminal.list`. */
  terminal: any;
  /** Replies of the terminal engine go through `automaticInput` (tagged on the wire). */
  automaticInput: boolean;
}

const CREDIT_ON_SUBSCRIBE = 1024 * 1024;

/** One framed connection to herdr-core: JSON-RPC on channel 0, byte streams on their own channels. */
export class Core {
  /** What the core said when we connected (generation, version, methods, features). */
  readonly hello: any;
  private decoder = new FrameDecoder();
  private replies = new Map<number, { resolve(v: any): void; reject(e: unknown): void; timer: ReturnType<typeof setTimeout> }>();
  private streams = new Map<number, StreamHandler>();
  /** Frames for a channel whose attach/subscribe reply hasn't been handled yet. */
  private early = new Map<number, Stream[]>();
  private automatic = new Set<number>();
  private nextId = 1;
  private lostListeners = new Set<() => void>();
  private _lost = false;

  private constructor(private transport: Transport, hello: any) {
    this.hello = hello;
  }

  /**
   * Writes the hello, reads the one JSON line back, then switches to frames.
   * Rejects with the core's own message (and hint) when it printed a JSON
   * error and hung up, and with `CoreMismatchError` when it can't serve this app.
   */
  static connect(transport: Transport, options: ConnectOptions = {}): Promise<Core> {
    return new Promise<Core>((resolve, reject) => {
      let stderr = "";
      let line = new Uint8Array(0);
      let done = false;
      let core: Core | undefined;
      const timer = setTimeout(() => fail(new Error("no hello from core")), options.helloTimeoutMs ?? 20000);
      const fail = (e: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        transport.close();
        reject(e);
      };
      transport.onStderr((bytes) => {
        if (stderr.length < 65536) stderr += dec.decode(bytes, { stream: true });
      });
      transport.onData((bytes) => {
        if (core) return core.onBytes(bytes);
        if (done) return;
        const joined = new Uint8Array(line.length + bytes.length);
        joined.set(line, 0);
        joined.set(bytes, line.length);
        line = joined;
        const nl = line.indexOf(10);
        if (nl < 0) return;
        const rest = line.slice(nl + 1);
        let reply: any;
        try { reply = JSON.parse(dec.decode(line.slice(0, nl))); } catch { return fail(new Error("bad hello reply from core")); }
        if (reply === null || typeof reply !== "object") return fail(new Error("bad hello reply from core"));
        if (reply.error) return fail(new Error(`core refused hello: ${JSON.stringify(reply.error)}`));
        const hello = reply.result ?? null;
        const mismatch = options.skipCheck ? null : checkHello(hello);
        if (mismatch) return fail(new CoreMismatchError(mismatch, hello));
        done = true;
        clearTimeout(timer);
        core = new Core(transport, hello);
        resolve(core);
        if (rest.length) core.onBytes(rest);
      });
      transport.onClose((reason) => {
        if (core) return core.markLost();
        const own = connectError(stderr);
        if (own) return fail(new Error(own));
        const said = stderr.trim();
        if (/not found|no such file|not recognized|cannot run/i.test(said)) return fail(new MissingCoreError(said));
        fail(new UnreachableError(said || `connection closed before the core's hello (${reason})`));
      });
      transport.write(enc.encode(HELLO_LINE));
    });
  }

  /** True once the connection is gone: calls fail at once. */
  get lost(): boolean { return this._lost; }

  /** `cb` runs once when the connection drops (at once if it already has). Returns an unsubscribe. */
  onLost(cb: () => void): () => void {
    if (this._lost) { cb(); return () => {}; }
    this.lostListeners.add(cb);
    return () => this.lostListeners.delete(cb);
  }

  close(): void {
    this.transport.close();
    this.markLost();
  }

  /** A JSON-RPC call on channel 0. Rejects with `RpcError` (see `kind`) or when the core is lost / silent. */
  call<T = any>(method: string, params: unknown = {}, timeoutMs = 10000): Promise<T> {
    if (this._lost) return Promise.reject(new RpcError(method, { message: "lost the core" }, `${method}: lost the core`, true));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.replies.delete(id);
        reject(new RpcError(method, { message: "no reply from core" }, `${method}: no reply from core`, true));
      }, timeoutMs);
      this.replies.set(id, {
        resolve,
        reject: (e: any) => reject(e instanceof RpcError || !(e && typeof e === "object") ? e : new RpcError(method, e, undefined, e.message === "lost the core" && !e.data)),
        timer,
      });
      this.send(0, DATA, enc.encode(JSON.stringify({ jsonrpc: "2.0", id, method, params })));
    });
  }

  /** Starts a program in a new core terminal and returns its address (`tN`); as `Core::run`. */
  async run(o: RunOptions): Promise<string> {
    const env: Record<string, string> = { ...(o.env ?? {}) };
    for (const [k, v] of [["TERM", "xterm-256color"], ["COLORTERM", "truecolor"], ["TERM_PROGRAM", "herdr"]]) env[k] = v;
    const params: Record<string, unknown> = {
      argv: o.argv, cwd: o.cwd ?? null, env, labels: o.labels ?? {}, on: o.on ?? null, keep: true, display: o.display ?? {},
    };
    if (o.size) params.size = { cols: o.size.cols, rows: o.size.rows };
    const r = await this.call("terminal.run", params);
    if (typeof r?.address !== "string") throw new Error(`terminal.run returned no address: ${JSON.stringify(r)}`);
    return r.address;
  }

  /**
   * `events.subscribe`, then 1 MiB of credit. `handler` receives the DATA frames
   * (feed them to `EventLines.push`), starting with any that already arrived.
   * `snapshot` is the reply: `seq` and `terminals`.
   */
  async subscribe(handler: StreamHandler, params: unknown = {}): Promise<{ channel: number; snapshot: any }> {
    const snapshot = await this.call("events.subscribe", params);
    const channel = snapshot?.channel;
    if (typeof channel !== "number") throw new Error("subscription returned no channel");
    this.register(channel, handler);
    this.credit(channel, CREDIT_ON_SUBSCRIBE);
    return { channel, snapshot };
  }

  /** `terminal.attach` with 2000 lines of history. Grant credit as you consume `data` items. */
  async attach(terminal: string, size: { cols: number; rows: number; display?: Display }, handler: StreamHandler): Promise<Attached> {
    const result = await this.call("terminal.attach", {
      terminal, cols: size.cols, rows: size.rows, history: 2000, display: size.display ?? {},
    });
    const channel = result?.channel;
    if (typeof channel !== "number") throw new Error("attach returned no channel");
    const done = this.register(channel, handler);
    const features: unknown[] = Array.isArray(this.hello?.features) ? this.hello.features : [];
    const automaticInput = features.includes("automatic_input") && result.automatic_input === true;
    if (automaticInput && !done) this.automatic.add(channel);
    return { channel, terminal: result.terminal, automaticInput };
  }

  /** Typing. */
  input(channel: number, bytes: Uint8Array): void {
    if (bytes.length) this.send(channel, DATA, bytes);
  }

  /** Terminal-engine replies are not typing: tagged where the core supports it, plain DATA otherwise. */
  automaticInput(channel: number, bytes: Uint8Array): void {
    if (bytes.length) this.send(channel, this.automatic.has(channel) ? AUTOMATIC_INPUT : DATA, bytes);
  }

  credit(channel: number, n: number): void {
    const p = new Uint8Array(4);
    new DataView(p.buffer).setUint32(0, n, true);
    this.send(channel, CREDIT, p);
  }

  resize(channel: number, cols: number, rows: number): void {
    const p = new Uint8Array(4);
    const v = new DataView(p.buffer);
    v.setUint16(0, cols, true);
    v.setUint16(2, rows, true);
    this.send(channel, RESIZE, p);
  }

  /** This viewer's display facts changed (colors, cell size). */
  facts(channel: number, display: Display): void {
    this.send(channel, FACTS, enc.encode(JSON.stringify(display)));
  }

  focus(channel: number, focused: boolean): void {
    this.send(channel, FOCUS, Uint8Array.of(focused ? 1 : 0));
  }

  /** Stops delivery and tells the core (CLOSE). The terminal keeps running. */
  detach(channel: number): void {
    this.streams.delete(channel);
    this.early.delete(channel);
    this.automatic.delete(channel);
    this.send(channel, CLOSE, new Uint8Array(0));
  }

  private send(channel: number, kind: number, payload: Uint8Array): void {
    if (this._lost) return;
    try { this.transport.write(encodeFrame(channel, kind, payload)); } catch { /* a dead transport reports through onClose */ }
  }

  /** Hands the channel its early frames, then everything after. Returns true if it already closed. */
  private register(channel: number, handler: StreamHandler): boolean {
    let closed = false;
    for (const item of this.early.get(channel) ?? []) {
      deliver(handler, item);
      if (item.kind === "closed") closed = true;
    }
    this.early.delete(channel);
    if (this._lost) deliver(handler, { kind: "lost" });
    else if (!closed) this.streams.set(channel, handler);
    return closed;
  }

  private onBytes(bytes: Uint8Array): void {
    for (const { channel, kind, payload } of this.decoder.push(bytes)) {
      if (channel === 0) {
        let msg: any;
        try { msg = JSON.parse(dec.decode(payload)); } catch { continue; }
        const id = msg?.id;
        if (typeof id !== "number") continue;
        const waiting = this.replies.get(id);
        if (!waiting) continue;
        this.replies.delete(id);
        clearTimeout(waiting.timer);
        if (msg.error !== undefined && msg.error !== null) waiting.reject(msg.error);
        else waiting.resolve(msg.result ?? null);
        continue;
      }
      let item: Stream;
      if (kind === DATA) item = { kind: "data", bytes: payload };
      else if (kind === CLOSE) {
        let p: any = null;
        try { p = JSON.parse(dec.decode(payload)); } catch { /* no reason given */ }
        item = { kind: "closed", payload: p };
      } else continue;
      const handler = this.streams.get(channel);
      if (handler) deliver(handler, item);
      else {
        const list = this.early.get(channel) ?? [];
        list.push(item);
        this.early.set(channel, list);
      }
      if (item.kind === "closed") {
        this.automatic.delete(channel);
        this.streams.delete(channel);
      }
    }
  }

  private markLost(): void {
    if (this._lost) return;
    this._lost = true;
    this.automatic.clear();
    this.early.clear();
    const streams = [...this.streams.values()];
    this.streams.clear();
    for (const h of streams) deliver(h, { kind: "lost" });
    const replies = [...this.replies.values()];
    this.replies.clear();
    for (const r of replies) {
      clearTimeout(r.timer);
      r.reject({ message: "lost the core" });
    }
    for (const cb of [...this.lostListeners]) cb();
    this.lostListeners.clear();
  }
}

function deliver(handler: StreamHandler, item: Stream): void {
  try { handler(item); } catch (e) { console.error("stream handler failed", e); }
}
