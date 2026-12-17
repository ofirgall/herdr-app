import { describe, expect, it, vi } from "vitest";
import { HostApi, type DataEvent, type FetchLike, type Snapshot } from "../../src/host/api";
import { FAILED_MS, HostData, STALE_MS } from "../../src/host/data";
import { FakeVisibility } from "../ui/setup";
import { demoSnapshot } from "../../src/demo/host-data";

const enc = new TextEncoder();
const frame = (e: DataEvent) => { const { type, ...rest } = e; return `event: ${type}\ndata: ${JSON.stringify(rest)}\n\n`; };
const snap = (over: Partial<Snapshot> = {}): DataEvent => ({ type: "snapshot", ...demoSnapshot(1000), ...over });

/** A fetch whose `/api/data/events` is a stream the test pushes frames into; each call gets a fresh one. */
function streamHost() {
  const streams: { push(e: DataEvent): void; end(): void }[] = [];
  const modes: ("stream" | "404" | "401" | "down")[] = [];
  const calls: { auth?: string }[] = [];
  const fetchImpl: FetchLike = async (_path, init) => {
    calls.push({ auth: (init?.headers as any)?.authorization });
    const mode = modes.shift() ?? "stream";
    if (mode === "down") throw new TypeError("Failed to fetch");
    if (mode === "404") return new Response("{}", { status: 404 });
    if (mode === "401") return new Response("{}", { status: 401 });
    let ctl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c; } });
    streams.push({ push: (e) => ctl.enqueue(enc.encode(frame(e))), end: () => ctl.close() });
    return new Response(body, { status: 200 });
  };
  return { fetchImpl, streams, modes, calls };
}

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };

function make(over: { token?: string | null; now?: () => number } = {}) {
  const host = streamHost();
  const visibility = new FakeVisibility();
  const timers: { fn: () => void; ms: number; cleared?: boolean }[] = [];
  const data = new HostData({
    api: new HostApi(host.fetchImpl),
    token: () => (over.token === undefined ? "tok" : over.token),
    visibility, now: over.now,
    stream: { sleep: () => Promise.resolve(), baseMs: 1, idleMs: 0 },
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimer: (t) => { (t as any).cleared = true; },
  });
  return { host, visibility, data, timers };
}

describe("HostData", () => {
  it("applies the snapshot, then events in seq order; stale and duplicate seqs are ignored", async () => {
    const { host, data } = make();
    expect(data.state.value).toBe("unpaired");
    data.start();
    expect(data.state.value).toBe("connecting");
    await flush();
    expect(host.calls[0]!.auth).toBe("Bearer tok");
    host.streams[0]!.push(snap());
    await flush();
    expect(data.state.value).toBe("live");
    expect(data.actions.value).toContain("fork");
    expect(Object.keys(data.agents.value)).toContain("vps/t1");
    expect(data.machineTools.value.mac!.fr!.ok).toBe(false);
    const t12 = data.agents.value["vps/t12"]!;
    host.streams[0]!.push({ type: "agent", seq: 5, key: "vps/t12", value: { ...t12, title: "five" } });
    host.streams[0]!.push({ type: "agent", seq: 4, key: "vps/t12", value: { ...t12, title: "older" } });
    host.streams[0]!.push({ type: "agent-gone", seq: 6, key: "vps/t1" });
    host.streams[0]!.push({ type: "watches", seq: 7, value: [] });
    await flush();
    expect(data.agents.value["vps/t12"]!.title).toBe("five");
    expect(data.agents.value["vps/t1"]).toBeUndefined();
    expect(data.watches.value).toEqual([]);
    expect(data.seq.value).toBe(7);
    data.dispose();
  });

  it("a 404 is unsupported and does not retry; a 401 too", async () => {
    for (const mode of ["404", "401"] as const) {
      const { host, data } = make();
      host.modes.push(mode);
      data.start();
      await flush();
      expect(data.state.value).toBe("unsupported");
      expect(host.calls.length).toBe(1);
      data.dispose();
    }
  });

  it("a network error is down, keeps nothing it never had, and recovers on the next snapshot", async () => {
    const { host, data } = make();
    host.modes.push("down");
    data.start();
    await flush();
    expect(data.state.value).toBe("down");
    expect(data.loaded.value).toBe(false);
    host.streams.at(-1)!.push(snap());
    await flush();
    expect(data.state.value).toBe("live");
    data.dispose();
  });

  it("a dropped stream keeps the facts dimmed for 60 s, then forgets them", async () => {
    const { host, data, timers } = make();
    data.start();
    await flush();
    host.streams[0]!.push(snap());
    await flush();
    host.modes.push("down", "down", "down", "down", "down", "down", "down", "down");
    host.streams[0]!.end();
    await flush();
    expect(data.state.value).toBe("down");
    expect(data.stale.value).toBe(true);
    expect(Object.keys(data.agents.value).length).toBeGreaterThan(0);
    const t = timers.find((x) => x.ms === STALE_MS)!;
    expect(t).toBeTruthy();
    t.fn();
    expect(data.agents.value).toEqual({});
    expect(data.stale.value).toBe(false);
    data.dispose();
  });

  it("closes the stream while hidden and reopens, with a fresh snapshot, when visible", async () => {
    const { host, visibility, data } = make();
    data.start();
    await flush();
    host.streams[0]!.push(snap());
    await flush();
    visibility.set(false);
    await flush();
    expect(host.calls.length).toBe(1);
    visibility.set(true);
    await flush();
    expect(host.calls.length).toBe(2);
    expect(data.state.value).toBe("live");
    host.streams[1]!.push(snap({ seq: 50, watches: ["vps/t9"] }));
    await flush();
    expect(data.watches.value).toEqual(["vps/t9"]);
    data.dispose();
  });

  it("stays unpaired without a token", async () => {
    const { host, data } = make({ token: null });
    data.start();
    await flush();
    expect(data.state.value).toBe("unpaired");
    expect(host.calls.length).toBe(0);
    data.dispose();
  });

  it("creates: a create event adds, gone removes; a failed one is stamped and wakes the tree after 10 s", async () => {
    let now = 5000;
    const { host, data, timers } = make({ now: () => now });
    data.start();
    await flush();
    host.streams[0]!.push(snap({ creates: [] }));
    const c = { id: "c9", branch: "x", repo: "/r", space: "", state: "creating" as const, name: "x" };
    host.streams[0]!.push({ type: "create", seq: 100, key: "c9", value: c });
    await flush();
    expect(data.creates.value.map((x) => x.id)).toEqual(["c9"]);
    host.streams[0]!.push({ type: "create", seq: 101, key: "c9", value: { ...c, state: "failed", error: "boom" } });
    await flush();
    expect(data.creates.value[0]).toMatchObject({ state: "failed", failedAt: 5000 });
    expect(timers.some((t) => t.ms === FAILED_MS)).toBe(true);
    const before = data.creates.value;
    timers.find((t) => t.ms === FAILED_MS)!.fn();
    expect(data.creates.value).not.toBe(before);
    host.streams[0]!.push({ type: "create", seq: 102, key: "c9", gone: true });
    await flush();
    expect(data.creates.value).toEqual([]);
    now += 1;
    data.dispose();
  });
});

void vi;
