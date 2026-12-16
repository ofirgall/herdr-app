import { afterEach, describe, expect, it, vi } from "vitest";
import { Core, CoreMismatchError, MissingCoreError, RpcError, UnreachableError, errorKind, type Stream } from "../../src/core/core";
import { AUTOMATIC_INPUT, CLOSE, CREDIT, DATA, FACTS, FOCUS, FrameDecoder, RESIZE, encodeFrame } from "../../src/core/frames";
import { CORE_MIN_VERSION } from "../../src/core/core-version";
import { GENERATION, USES, checkHello, connectError, semverLess } from "../../src/core/hello";
import { readFileSync, existsSync } from "node:fs";
import { FakePeer, FakeTransport, concat, goodHello, helloLine, pair } from "./helpers";

const enc = new TextEncoder();
const dec = new TextDecoder();

afterEach(() => vi.useRealTimers());

describe("frames", () => {
  const frames = [
    encodeFrame(0, DATA, enc.encode('{"id":1}')),
    encodeFrame(7, DATA, new Uint8Array([1, 2, 3])),
    encodeFrame(7, CLOSE),
    encodeFrame(0xfffffffe, FOCUS, Uint8Array.of(1)),
  ];
  const stream = concat(...frames);
  const summary = (fs: { channel: number; kind: number; payload: Uint8Array }[]) =>
    fs.map((f) => [f.channel, f.kind, [...f.payload]]);
  const expected = summary(new FrameDecoder().push(stream));

  it("encodes the 9-byte header little-endian", () => {
    const f = encodeFrame(0x01020304, RESIZE, Uint8Array.of(9, 8));
    expect([...f]).toEqual([4, 3, 2, 1, 3, 2, 0, 0, 0, 9, 8]);
  });

  it("decodes many frames in one chunk", () => {
    expect(expected.length).toBe(4);
    expect(expected[3][0]).toBe(0xfffffffe);
  });

  it("decodes frames split at every byte boundary", () => {
    for (let at = 0; at <= stream.length; at++) {
      const d = new FrameDecoder();
      const got = [...d.push(stream.slice(0, at)), ...d.push(stream.slice(at))];
      expect(summary(got)).toEqual(expected);
    }
  });

  it("decodes one byte at a time and in every chunk size", () => {
    for (let size = 1; size <= stream.length; size++) {
      const d = new FrameDecoder();
      const got = [];
      for (let i = 0; i < stream.length; i += size) got.push(...d.push(stream.slice(i, i + size)));
      expect(summary(got)).toEqual(expected);
    }
  });

  it("decodes a large payload", () => {
    const big = new Uint8Array(100000).fill(7);
    const got = new FrameDecoder().push(encodeFrame(3, DATA, big));
    expect(got[0].payload.length).toBe(100000);
  });
});

describe("the hello check", () => {
  const hello = (generation: number, version: string, methods: readonly string[]) => ({ generation, version, methods });

  it("serves the app by generation, version and methods", () => {
    expect(checkHello(hello(1, "9.9.9", USES))).toBeNull();
    expect(checkHello(hello(1, "0.0.1", USES))).toEqual({ kind: "too-old", have: "0.0.1", need: CORE_MIN_VERSION });
    expect(checkHello(hello(2, "9.9.9", USES))).toEqual({ kind: "newer", generation: 2 });
    expect(checkHello(hello(1, "9.9.9", ["terminal.run"]))).toEqual({ kind: "missing", methods: USES.slice(1) });
    expect(checkHello(hello(0, "9.9.9", USES))).toMatchObject({ kind: "too-old" });
    expect(checkHello(null)).toMatchObject({ kind: "too-old" });
  });

  it("compares versions as numbers, not text", () => {
    expect(semverLess("0.9.3", "0.10.0")).toBe(true);
    expect(semverLess("0.10.0", "0.9.3")).toBe(false);
  });

  it("accepts the oldest supported version and refuses the one before", () => {
    expect(checkHello(hello(GENERATION, CORE_MIN_VERSION, USES))).toBeNull();
    expect(checkHello(hello(GENERATION, "0.1.10", USES))).toMatchObject({ kind: "too-old" });
  });

  it("keeps the version in step with distribution/core-version", () => {
    const file = new URL("../../../../distribution/core-version", import.meta.url);
    if (existsSync(file)) expect(readFileSync(file, "utf8").trim()).toBe(CORE_MIN_VERSION);
  });

  it("startup errors keep the core's message and recovery hint", () => {
    const stderr = JSON.stringify({ error: { kind: "unavailable", message: "the core pipe cannot be accessed", hint: "stop it with hc server stop" } });
    expect(connectError(stderr)).toBe("the core pipe cannot be accessed\n\nstop it with hc server stop");
    expect(connectError(JSON.stringify({ error: { message: "x", hint: "" } }))).toBe("x");
    expect(connectError("not JSON")).toBeNull();
  });
});

describe("connecting", () => {
  it("writes the hello line first", async () => {
    const { transport } = pair();
    await Core.connect(transport);
    expect(dec.decode(transport.written[0])).toBe('{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n');
  });

  it("reads the hello however the bytes arrive, then switches to frames", async () => {
    const reply = concat(helloLine(goodHello()), encodeFrame(0, DATA, enc.encode(JSON.stringify({ id: 1, result: { ok: true } }))));
    for (let at = 1; at < reply.length; at++) {
      const t = new FakeTransport();
      const p = Core.connect(t);
      t.emit(reply.slice(0, at));
      t.emit(reply.slice(at));
      const core = await p;
      expect(core.hello.version).toBe("0.1.11");
      // The frame that rode in with the hello is already handled: the next call's reply is id 1.
    }
    const t = new FakeTransport();
    const p = Core.connect(t);
    for (let i = 0; i < reply.length; i++) t.emit(reply.slice(i, i + 1));
    expect((await p).hello.generation).toBe(1);
  });

  it("rejects with the core's own message and hint when it hangs up before the hello", async () => {
    const t = new FakeTransport();
    const p = Core.connect(t);
    t.emitStderr(JSON.stringify({ error: { message: "the core pipe cannot be accessed", hint: "stop it with hc server stop" } }));
    t.drop("exit 1");
    await expect(p).rejects.toThrow("the core pipe cannot be accessed\n\nstop it with hc server stop");
  });

  it("tells a missing hc from an unreachable machine", async () => {
    let t = new FakeTransport();
    let p = Core.connect(t);
    t.emitStderr("bash: hc: command not found\n");
    t.drop("exit 127");
    await expect(p).rejects.toBeInstanceOf(MissingCoreError);
    t = new FakeTransport();
    p = Core.connect(t);
    t.drop("socket closed");
    await expect(p).rejects.toBeInstanceOf(UnreachableError);
  });

  it("rejects a refused or garbled hello", async () => {
    let t = new FakeTransport();
    let p = Core.connect(t);
    t.emit(enc.encode('{"id":0,"error":{"message":"no"}}\n'));
    await expect(p).rejects.toThrow("core refused hello");
    t = new FakeTransport();
    p = Core.connect(t);
    t.emit(enc.encode("garbage\n"));
    await expect(p).rejects.toThrow("bad hello reply");
    expect(t.closed).toBe(true);
  });

  it("times out when no hello comes", async () => {
    vi.useFakeTimers();
    const p = Core.connect(new FakeTransport(), { helloTimeoutMs: 5000 });
    const caught = p.catch((e) => e);
    await vi.advanceTimersByTimeAsync(5001);
    expect((await caught).message).toBe("no hello from core");
  });

  it("refuses a core it can't serve, and hangs up", async () => {
    for (const [hello, kind] of [
      [goodHello({ generation: 2 }), "newer"],
      [goodHello({ version: "0.0.1" }), "too-old"],
      [goodHello({ methods: ["terminal.run"] }), "missing"],
    ] as const) {
      const { transport } = pair(hello);
      const err = await Core.connect(transport).catch((e) => e);
      expect(err).toBeInstanceOf(CoreMismatchError);
      expect(err.mismatch.kind).toBe(kind);
      expect(transport.closed).toBe(true);
    }
    const { transport } = pair(goodHello({ version: "0.0.1" }));
    await expect(Core.connect(transport, { skipCheck: true })).resolves.toBeInstanceOf(Core);
  });
});

describe("calls", () => {
  it("matches replies to calls by id, in any order", async () => {
    const { peer, transport } = pair();
    const held: number[] = [];
    peer.on("slow", () => { throw new Error("unused"); });
    const core = await Core.connect(transport);
    // Hold the first reply, answer the second first.
    peer.handlers.set("a", () => "A");
    const origReply = peer.reply.bind(peer);
    peer.reply = (id, result, error) => { held.push(id); if (id === 1) return; origReply(id, result, error); };
    const a = core.call("a");
    const b = core.call("a");
    origReply(1, "first");
    expect(await b).toBe("A");
    expect(await a).toBe("first");
    expect(held).toEqual([1, 2]);
  });

  it("carries the core's error kind", async () => {
    const { peer, transport } = pair();
    peer.on("doc.set", () => { throw { rpc: { message: "stale", data: { kind: "conflict", hint: "read again" } } }; });
    const core = await Core.connect(transport);
    const err = await core.call("doc.set", {}).catch((e) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect(errorKind(err)).toBe("conflict");
    expect(err.message).toBe("doc.set: stale (read again)");
    expect(err.transient).toBe(false);
  });

  it("times out without a reply", async () => {
    vi.useFakeTimers();
    const { transport, peer } = pair();
    const p = Core.connect(transport);
    await vi.advanceTimersByTimeAsync(0);
    const core = await p;
    peer.handlers.set("never", () => { throw new Error("x"); });
    peer.reply = () => {};
    const caught = core.call("never", {}, 1000).catch((e) => e);
    await vi.advanceTimersByTimeAsync(1001);
    const err = await caught;
    expect(err.message).toBe("never: no reply from core");
    expect(err.transient).toBe(true);
  });

  it("fails at once after the connection is lost, without waiting for a reply", async () => {
    const { transport, peer } = pair();
    const core = await Core.connect(transport);
    transport.drop();
    const writes = transport.written.length;
    const start = Date.now();
    await expect(core.call("doc.get", { name: "herdr-app" })).rejects.toThrow("lost the core");
    expect(Date.now() - start).toBeLessThan(1000);
    expect(transport.written.length).toBe(writes);
    expect(peer.calls).toEqual([]);
    expect(core.lost).toBe(true);
  });

  it("fails calls that were waiting when the connection dropped", async () => {
    const { transport, peer } = pair();
    const core = await Core.connect(transport);
    peer.reply = () => {};
    peer.on("x", () => 1);
    const waiting = core.call("x");
    transport.drop();
    await expect(waiting).rejects.toThrow("x: lost the core");
  });

  it("run sends the size, display and terminal identity together", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "t1" }));
    const core = await Core.connect(transport);
    const display = { fg: "#25272c", bg: "#ffffff", cursor: "#25272c", cell: [9, 18] };
    const address = await core.run({ argv: ["sh"], size: { cols: 80, rows: 24 }, display, env: { A: "1", TERM: "dumb" }, labels: { "herdr.seen": "0" } });
    expect(address).toBe("t1");
    expect(peer.calls.at(-1)).toEqual({
      method: "terminal.run",
      params: {
        argv: ["sh"], cwd: null, labels: { "herdr.seen": "0" }, on: null, keep: true, display, size: { cols: 80, rows: 24 },
        env: { A: "1", TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "herdr" },
      },
    });
  });

  it("run leaves the size out when none is given", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "t2" }));
    const core = await Core.connect(transport);
    await core.run({ argv: [] });
    expect("size" in peer.calls.at(-1)!.params).toBe(false);
  });
});

describe("channels", () => {
  const collect = () => {
    const items: Stream[] = [];
    return { items, handler: (s: Stream) => items.push(s), text: () => items.filter((i) => i.kind === "data").map((i: any) => dec.decode(i.bytes)).join("") };
  };

  it("subscribes, then grants 1 MiB of credit", async () => {
    const { transport, peer } = pair();
    const core = await Core.connect(transport);
    const { channel, snapshot } = await core.subscribe(() => {});
    expect(channel).toBe(1);
    expect(snapshot.seq).toBe(0);
    const credit = peer.sent(1, CREDIT)[0];
    expect(new DataView(credit.payload.buffer, credit.payload.byteOffset).getUint32(0, true)).toBe(1024 * 1024);
  });

  it("keeps frames that arrive before the reply is handled, in order", async () => {
    const { transport, peer } = pair();
    // The data and the close land on the channel before the attach reply does.
    peer.on("terminal.attach", (_p, pe) => {
      pe.data(9, "early one ");
      pe.data(9, "early two");
      pe.close(9, { reason: "exited", exit_code: 1 });
      return { channel: 9, terminal: { address: "t1" }, automatic_input: true };
    });
    const core = await Core.connect(transport);
    const c = collect();
    const attached = await core.attach("t1", { cols: 80, rows: 24 }, c.handler);
    expect(c.text()).toBe("early one early two");
    expect(c.items.at(-1)).toEqual({ kind: "closed", payload: { reason: "exited", exit_code: 1 } });
    expect(attached.channel).toBe(9);
    // It closed already: nothing is registered, and input is plain.
    core.automaticInput(9, enc.encode("x"));
    expect(peer.sent(9).at(-1)!.kind).toBe(DATA);
  });

  it("keeps frames that arrive between the reply and the handler", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.attach", () => ({ channel: 4, terminal: {} }));
    const core = await Core.connect(transport);
    const c = collect();
    const pending = core.attach("t1", { cols: 1, rows: 1 }, c.handler);
    peer.data(4, "between"); // the reply is in, its continuation has not run yet
    await pending;
    expect(c.text()).toBe("between");
    peer.data(4, " later");
    expect(c.text()).toBe("between later");
  });

  it("attaches with history 2000 and the display", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.attach", () => ({ channel: 3, terminal: { address: "t5" } }));
    const core = await Core.connect(transport);
    const display = { cell: [9, 18] };
    const a = await core.attach("t5", { cols: 100, rows: 30, display }, () => {});
    expect(peer.calls.at(-1)).toEqual({ method: "terminal.attach", params: { terminal: "t5", cols: 100, rows: 30, history: 2000, display } });
    expect(a.terminal).toEqual({ address: "t5" });
  });

  it("tags terminal-engine replies only on capable attach channels", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.attach", ({ terminal }) => ({ channel: Number(terminal.slice(1)), terminal: {}, automatic_input: terminal !== "t8" }));
    const core = await Core.connect(transport);
    expect((await core.attach("t7", { cols: 80, rows: 24 }, () => {})).automaticInput).toBe(true);
    expect((await core.attach("t8", { cols: 80, rows: 24 }, () => {})).automaticInput).toBe(false);
    core.automaticInput(7, enc.encode("\x1b"));
    core.automaticInput(7, enc.encode("[48;24;80t"));
    core.input(7, enc.encode("x"));
    core.automaticInput(8, enc.encode("old core reply"));
    core.automaticInput(7, new Uint8Array(0));
    const sent = peer.frames.filter((f) => f.channel === 7 || f.channel === 8).map((f) => [f.channel, f.kind, dec.decode(f.payload)]);
    expect(sent).toEqual([[7, AUTOMATIC_INPUT, "\x1b"], [7, AUTOMATIC_INPUT, "[48;24;80t"], [7, DATA, "x"], [8, DATA, "old core reply"]]);
  });

  it("uses plain input when the core lacks the automatic_input feature", async () => {
    const { transport, peer } = pair(goodHello({ features: [] }));
    peer.on("terminal.attach", () => ({ channel: 2, terminal: {}, automatic_input: true }));
    const core = await Core.connect(transport);
    expect((await core.attach("t2", { cols: 80, rows: 24 }, () => {})).automaticInput).toBe(false);
    core.automaticInput(2, enc.encode("r"));
    expect(peer.sent(2).at(-1)!.kind).toBe(DATA);
  });

  it("sends credit, resize, focus, facts and detach frames", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.attach", () => ({ channel: 6, terminal: {} }));
    const core = await Core.connect(transport);
    await core.attach("t6", { cols: 80, rows: 24 }, () => {});
    core.credit(6, 4096);
    core.resize(6, 120, 40);
    core.focus(6, true);
    core.focus(6, false);
    core.facts(6, { fg: "#fff" });
    core.detach(6);
    const sent = peer.sent(6).map((f) => [f.kind, [...f.payload]]);
    expect(sent).toEqual([
      [CREDIT, [0, 16, 0, 0]],
      [RESIZE, [120, 0, 40, 0]],
      [FOCUS, [1]],
      [FOCUS, [0]],
      [FACTS, [...enc.encode('{"fg":"#fff"}')]],
      [CLOSE, []],
    ]);
  });

  it("stops delivering after detach", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.attach", () => ({ channel: 6, terminal: {} }));
    const core = await Core.connect(transport);
    const c = collect();
    await core.attach("t6", { cols: 80, rows: 24 }, c.handler);
    peer.data(6, "a");
    core.detach(6);
    peer.data(6, "b");
    expect(c.text()).toBe("a");
  });

  it("tells every stream the connection was lost", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.attach", () => ({ channel: 6, terminal: {} }));
    const core = await Core.connect(transport);
    const c = collect();
    const lost = vi.fn();
    core.onLost(lost);
    await core.attach("t6", { cols: 80, rows: 24 }, c.handler);
    const sub = collect();
    await core.subscribe(sub.handler);
    transport.drop();
    expect(c.items.at(-1)).toEqual({ kind: "lost" });
    expect(sub.items.at(-1)).toEqual({ kind: "lost" });
    expect(lost).toHaveBeenCalledOnce();
    const late = vi.fn();
    core.onLost(late);
    expect(late).toHaveBeenCalledOnce();
  });

  it("ignores frames for the core's other kinds, and bad JSON on channel 0", async () => {
    const { transport, peer } = pair();
    const core = await Core.connect(transport);
    peer.send(0, DATA, enc.encode("not json"));
    peer.send(5, CREDIT, Uint8Array.of(1, 0, 0, 0));
    peer.send(0, DATA, enc.encode('{"method":"notification"}'));
    await expect(core.call("doc.get")).resolves.toEqual({ value: null, version: 0 });
  });
});
