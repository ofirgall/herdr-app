import type { Transport } from "../../src/transport";
import { CLOSE, DATA, FrameDecoder, encodeFrame, type Frame } from "../../src/core/frames";
import { USES } from "../../src/core/hello";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A Transport whose far end the test drives. */
export class FakeTransport implements Transport {
  written: Uint8Array[] = [];
  closed = false;
  private dataCb?: (b: Uint8Array) => void;
  private stderrCb?: (b: Uint8Array) => void;
  private closeCb?: (reason: string) => void;
  /** Called after each client write. */
  onWrite?: (bytes: Uint8Array) => void;
  write(bytes: Uint8Array) { this.written.push(bytes); this.onWrite?.(bytes); }
  onData(cb: (b: Uint8Array) => void) { this.dataCb = cb; }
  onStderr(cb: (b: Uint8Array) => void) { this.stderrCb = cb; }
  onClose(cb: (reason: string) => void) { this.closeCb = cb; }
  close() { this.drop("closed"); }
  // far end
  emit(bytes: Uint8Array) { this.dataCb?.(bytes); }
  emitStderr(text: string) { this.stderrCb?.(enc.encode(text)); }
  drop(reason = "connection lost") {
    if (this.closed) return;
    this.closed = true;
    this.closeCb?.(reason);
  }
}

export const goodHello = (over: Record<string, unknown> = {}) => ({
  generation: 1, version: "0.1.11", methods: [...USES], features: ["automatic_input"], ...over,
});

export const helloLine = (result: unknown) => enc.encode(JSON.stringify({ jsonrpc: "2.0", id: 0, result }) + "\n");

export const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

export type Handler = (params: any, peer: FakePeer) => unknown;

/** A scripted herdr-core on the other end of a FakeTransport. */
export class FakePeer {
  /** Frames received after the hello. */
  frames: Frame[] = [];
  calls: { method: string; params: any }[] = [];
  helloSeen = false;
  handlers = new Map<string, Handler>();
  private decoder = new FrameDecoder();
  private pending = new Uint8Array(0);

  constructor(readonly transport: FakeTransport, readonly hello: unknown = goodHello()) {
    this.handlers.set("events.subscribe", () => ({ channel: 1, seq: 0, terminals: [] }));
    this.handlers.set("doc.get", () => ({ value: null, version: 0 }));
    transport.onWrite = (bytes) => this.receive(bytes);
  }

  on(method: string, h: Handler): this { this.handlers.set(method, h); return this; }

  /** Frames written by the client on `channel`, of `kind`. */
  sent(channel: number, kind?: number) {
    return this.frames.filter((f) => f.channel === channel && (kind === undefined || f.kind === kind));
  }

  methods(): string[] { return this.calls.map((c) => c.method); }

  private receive(bytes: Uint8Array) {
    if (!this.helloSeen) {
      this.pending = concat(this.pending, bytes);
      const nl = this.pending.indexOf(10);
      if (nl < 0) return;
      this.helloSeen = true;
      const rest = this.pending.slice(nl + 1);
      this.transport.emit(helloLine(this.hello));
      bytes = rest;
    }
    for (const f of this.decoder.push(bytes)) {
      this.frames.push(f);
      if (f.channel !== 0 || f.kind !== DATA) continue;
      const req = JSON.parse(dec.decode(f.payload));
      this.calls.push({ method: req.method, params: req.params });
      const handler = this.handlers.get(req.method);
      if (!handler) { this.reply(req.id, undefined, { message: `unknown method ${req.method}`, data: { kind: "unknown_method" } }); continue; }
      try {
        this.reply(req.id, handler(req.params, this));
      } catch (e: any) {
        this.reply(req.id, undefined, e.rpc ?? { message: String(e.message ?? e) });
      }
    }
  }

  reply(id: number, result?: unknown, error?: unknown) {
    const body = error !== undefined ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result: result ?? null };
    this.send(0, DATA, enc.encode(JSON.stringify(body)));
  }

  send(channel: number, kind: number, payload: Uint8Array = new Uint8Array(0)) {
    this.transport.emit(encodeFrame(channel, kind, payload));
  }
  data(channel: number, text: string) { this.send(channel, DATA, enc.encode(text)); }
  close(channel: number, payload: unknown = null) { this.send(channel, CLOSE, enc.encode(JSON.stringify(payload))); }
  /** One event line for a subscription channel. */
  event(channel: number, seq: number, type: string, terminal: string, data: unknown = {}) {
    this.data(channel, JSON.stringify({ method: "event", params: { seq, type, terminal, data } }) + "\n");
  }
}

/** A connected pair, with an already-saying-hello core. */
export function pair(hello: unknown = goodHello()) {
  const transport = new FakeTransport();
  const peer = new FakePeer(transport, hello);
  return { transport, peer };
}

export const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/** A document as the desktop writes it (serde shapes of src/mirror.rs and src/layout.rs), with fields this app doesn't know. */
export const documentFixture = {
  spaces: [
    {
      id: "s-api", name: "api", folder: "/home/me/code/api", color: "#44aa99", future_field: { x: 1 },
      tabs: [
        {
          id: "c1", name: "work", focused: "p2", zoomed: "p2", future: true,
          root: {
            id: "r", type: "row", gap: 4, background: { gradient: ["#000", "#111"], angle: 10 },
            children: [
              { id: "p1", type: "block", size: { fr: 2 }, content: { terminal: "t1" }, border: { width: 1, color: "#fff" } },
              {
                id: "col", type: "column",
                children: [
                  { id: "p2", type: "block", content: { terminal: "t2" }, title: "dev" },
                  { id: "m", type: "block", content: { mod: "clock", props: { tz: "utc" } } },
                  { id: "st", type: "stack", active: "p3", children: [
                    { id: "p3", type: "block", content: { terminal: "t3" } },
                    { id: "p4", type: "block", content: { agent: "focused" } },
                  ] },
                ],
                floating: [{ id: "f1", content: { terminal: "t4" }, edge: "right" }],
              },
            ],
          },
        },
        { id: "c2", root: { id: "r2", type: "block", content: { terminal: "t5" }, title: "logs" } },
      ],
    },
    { id: "s-web", name: "web", folder: "/home/me/code/web", tabs: [{ id: "c3", name: "", root: { id: "e", type: "row", children: [] } }] },
  ],
};

