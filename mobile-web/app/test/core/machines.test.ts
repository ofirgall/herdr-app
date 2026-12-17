import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MachineConfig } from "../../src/transport";
import { MissingCoreError, UnreachableError } from "../../src/core/core";
import { MachineManager, MachineSession, MachineStore, RECENT_FOLDERS, classifyError, type KeyValueStorage } from "../../src/core/machines";
import { Backoff, type VisibilitySource } from "../../src/core/reconnect";
import { CoreMismatchError } from "../../src/core/errors";
import { CREDIT } from "../../src/core/frames";
import { FakePeer, FakeTransport, documentFixture, goodHello } from "./helpers";

const config: MachineConfig = { id: "m1", name: "vps", host: "vps.example", user: "me", port: 22, relayUrl: "wss://relay", relayToken: "tok" };
const agent = (address: string, state: string, turn = 0, seen?: number) => ({
  address, state: "live", title: "", status: { state, app: "claude" }, turn, labels: seen === undefined ? {} : { "herdr.seen": String(seen) },
});

/** The names asked of `doc.get`, in order. */
const docNamesAsked = (peer: FakePeer) => peer.calls.filter((c) => c.method === "doc.get").map((c) => c.params.name);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

class FakeVisibility implements VisibilitySource {
  private cbs = new Set<(v: boolean) => void>();
  state = true;
  visible() { return this.state; }
  subscribe(cb: (v: boolean) => void) { this.cbs.add(cb); return () => this.cbs.delete(cb); }
  set(v: boolean) { this.state = v; for (const cb of [...this.cbs]) cb(v); }
}

/** The SSH layer, scripted: each connect() takes the next step. */
function ssh(...steps: ("fail-unreachable" | "fail-missing" | "fail-other" | "hang" | ((p: FakePeer) => void) | undefined)[]) {
  const peers: FakePeer[] = [];
  let n = 0;
  const connect = vi.fn(async () => {
    const step = steps[Math.min(n++, steps.length - 1)];
    if (step === "fail-unreachable") throw new UnreachableError("no route");
    if (step === "fail-missing") throw new MissingCoreError("hc: command not found");
    if (step === "fail-other") throw new Error("the server rejected the key");
    if (step === "hang") return new Promise<never>(() => {});
    const transport = new FakeTransport();
    const peer = new FakePeer(transport, goodHello({ version: "0.1.12" }));
    peer.on("events.subscribe", () => ({ channel: 1, seq: 0, terminals: [agent("t1", "working", 1, 1)] }));
    peer.on("doc.get", () => ({ value: documentFixture, version: 3 }));
    peer.on("server.status", () => ({}));
    if (typeof step === "function") step(peer);
    peers.push(peer);
    return transport;
  });
  return { connect, peers };
}

const session = (connect: () => Promise<any>, extra: Record<string, unknown> = {}) =>
  new MachineSession({ config, connect, random: () => 0, ...extra });

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("backoff", () => {
  it("grows 1 s, 2 s, 4 s ... and stops at 30 s", () => {
    const b = new Backoff(1000, 30000, () => 0);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(() => b.next())).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    b.reset();
    expect(b.next()).toBe(1000);
  });

  it("jitters downward by at most 20%, never above the cap", () => {
    const hi = new Backoff(1000, 30000, () => 1);
    const lo = new Backoff(1000, 30000, () => 0);
    for (let i = 0; i < 12; i++) {
      const [a, b] = [hi.next(), lo.next()];
      expect(a).toBeLessThanOrEqual(b);
      expect(a).toBeGreaterThanOrEqual(Math.round(b * 0.8));
      expect(b).toBeLessThanOrEqual(30000);
    }
  });
});

describe("machine store", () => {
  it("adds, updates and removes machines, and keeps them across a restart", () => {
    const storage = new MemoryStorage();
    const store = new MachineStore(storage);
    const added = store.add({ ...config, id: undefined } as any);
    expect(added.id).toBeTruthy();
    store.update(added.id, { name: "renamed", port: 2222 });
    expect(new MachineStore(storage).list()).toEqual([{ ...added, name: "renamed", port: 2222 }]);
    store.add(config);
    expect(store.list().map((m) => m.id)).toEqual([added.id, "m1"]);
    store.remove(added.id);
    expect(new MachineStore(storage).list().map((m) => m.id)).toEqual(["m1"]);
    expect(store.update("nope", { name: "x" })).toBeUndefined();
  });

  it("starts empty on unreadable storage and works without any", () => {
    const storage = new MemoryStorage();
    storage.setItem("herdr.machines.v1", "{not json");
    expect(new MachineStore(storage).list()).toEqual([]);
    const bare = new MachineStore(null);
    bare.add(config);
    expect(bare.list().length).toBe(1);
  });

  it("remembers recent folders, most recent first, up to eight, per machine", () => {
    const store = new MachineStore(new MemoryStorage());
    store.add(config);
    store.rememberFolder("m1", "~/code/api");
    store.rememberFolder("m1", "~/code/web");
    expect(store.recentFolders("m1")).toEqual(["~/code/web", "~/code/api"]);
    store.rememberFolder("m1", "~/code/api");
    expect(store.recentFolders("m1")).toEqual(["~/code/api", "~/code/web"]);
    for (let i = 0; i < 12; i++) store.rememberFolder("m1", `/f${i}`);
    expect(store.recentFolders("m1").length).toBe(RECENT_FOLDERS);
    expect(store.recentFolders("m1")[0]).toBe("/f11");
    expect(store.recentFolders("other")).toEqual([]);
    store.remove("m1");
    expect(store.recentFolders("m1")).toEqual([]);
  });

  it("keeps device preferences", () => {
    const storage = new MemoryStorage();
    new MachineStore(storage).setPref("inbox.machine", "m1");
    expect(new MachineStore(storage).getPref("inbox.machine")).toBe("m1");
  });
});

describe("classifying errors", () => {
  it("tells the statuses apart", () => {
    expect(classifyError(new UnreachableError("timed out"))).toEqual({ kind: "unreachable", reason: "timed out" });
    expect(classifyError(new MissingCoreError("not found")).kind).toBe("missing-core");
    expect(classifyError(new CoreMismatchError({ kind: "too-old", have: "0.0.1", need: "0.1.11" }, {}))).toEqual({ kind: "too-old", have: "0.0.1", need: "0.1.11" });
    expect(classifyError(new CoreMismatchError({ kind: "newer", generation: 2 }, {})).kind).toBe("error");
    expect(classifyError(new CoreMismatchError({ kind: "missing", methods: ["doc.get"] }, {})).kind).toBe("error");
    expect(classifyError(new Error("the server rejected the key"))).toEqual({ kind: "error", message: "the server rejected the key" });
  });
});

describe("a machine session", () => {
  it("connects, subscribes, reads the layout and reports the core version", async () => {
    const { connect, peers } = ssh(undefined);
    const s = session(connect);
    const seen: string[] = [];
    s.subscribe(() => seen.push(s.state.status.kind));
    s.start();
    expect(s.state.status.kind).toBe("connecting");
    await settle();
    expect(s.state.status).toEqual({ kind: "connected" });
    expect(s.state.version).toBe("0.1.12");
    expect(s.state.terminals.map((t) => t.address)).toEqual(["t1"]);
    expect(s.state.layout.spaces.map((x) => x.name)).toEqual(["api", "web"]);
    expect(s.state.rows[0]).toMatchObject({ address: "t1", machineName: "vps", place: "api", group: "working" });
    expect(seen).toContain("connecting");
    // the layout, then space-meta and pull-requests (the fake answers version 3, so no legacy read)
    expect(docNamesAsked(peers[0])).toEqual(["herdr-app", "herdr.space-meta", "herdr.pull-requests"]);
    s.stop();
  });

  it("gives back event credit for every byte read, so the stream never stalls", async () => {
    const { connect, peers } = ssh(undefined);
    const s = session(connect);
    s.start();
    await settle();
    const peer = peers[0];
    const line = JSON.stringify({ method: "event", params: { seq: 2, type: "title", terminal: "t1", data: { title: "x" } } }) + "\n";
    peer.data(1, line);
    await settle();
    const credits = peer.sent(1, CREDIT).map((f) => new DataView(f.payload.buffer, f.payload.byteOffset, 4).getUint32(0, true));
    // The first grant opens the stream; after that, one grant per DATA frame read, equal to its size.
    expect(credits.slice(1)).toContain(new TextEncoder().encode(line).length);
    s.stop();
  });

  it("reads space-meta and pull-requests (own, and each reached machine's), and re-reads them on their doc events only", async () => {
    const { connect, peers } = ssh((p) => {
      p.on("machine.list", () => ({ machines: [{ name: "mb-air", state: "connected" }] }));
      p.on("doc.get", (params: any) => {
        const v = { "herdr-app": documentFixture, "herdr.space-meta": { v: 1, tag: params.on ?? "own" }, "herdr.pull-requests": { v: 1, prs: [] } }[params.name as string];
        return { value: v ?? null, version: 1 };
      });
    });
    const s = session(connect);
    s.start();
    await settle();
    expect(s.state.meta).toEqual({ "": { v: 1, tag: "own" }, "mb-air": { v: 1, tag: "mb-air" } });
    expect(s.state.prs).toEqual({ v: 1, prs: [] });
    const peer = peers[0];
    const asked = (name: string) => peer.calls.filter((c) => c.method === "doc.get" && c.params.name === name && !c.params.on).length;
    const before = [asked("herdr.space-meta"), asked("herdr.pull-requests")];
    let changes = 0;
    s.subscribe(() => changes++);
    // A layout doc event leaves meta and prs alone (layout reads are as before)...
    peer.event(1, 2, "doc", "", { name: "herdr-app", version: 4 });
    await settle();
    expect([asked("herdr.space-meta"), asked("herdr.pull-requests")]).toEqual(before);
    // ...a space-meta doc event re-reads it and tells subscribers...
    let tag = "own";
    peer.on("doc.get", (params: any) => ({ value: params.name === "herdr.space-meta" ? { v: 1, tag: params.on ?? (tag = "changed") } : params.name === "herdr-app" ? documentFixture : null, version: 2 }));
    changes = 0;
    peer.event(1, 3, "doc", "", { name: "herdr.space-meta", version: 5 });
    await settle();
    expect(s.state.meta[""]).toEqual({ v: 1, tag: "changed" });
    expect(tag).toBe("changed");
    expect(changes).toBeGreaterThan(0);
    // ...and the legacy name counts as well; pull-requests read as nothing when the doc is gone.
    peer.event(1, 4, "doc", "", { name: "ofir.pull-requests", version: 2 });
    await settle();
    expect(s.state.prs).toBeUndefined();
    expect(peer.methods()).not.toContain("doc.set");
    s.stop();
  });

  it("a doc event that names no document, and a missed one, re-read space-meta and prs too; a failed read keeps the last value", async () => {
    const { connect, peers } = ssh((p) => {
      p.on("doc.get", (params: any) => ({ value: params.name === "herdr.space-meta" ? { v: 1, n: 1 } : null, version: 1 }));
    });
    const s = session(connect);
    s.start();
    await settle();
    expect(s.state.meta).toEqual({ "": { v: 1, n: 1 } });
    const peer = peers[0];
    peer.on("doc.get", (params: any) => ({ value: params.name === "herdr.space-meta" ? { v: 1, n: 2 } : null, version: 1 }));
    peer.data(1, JSON.stringify({ method: "event", params: { seq: 2, type: "doc" } }) + "\n");
    await settle();
    expect(s.state.meta[""]).toEqual({ v: 1, n: 2 });
    peer.on("doc.get", (params: any) => { if (params.name !== "herdr-app") throw new Error("boom"); return { value: documentFixture, version: 1 }; });
    peer.data(1, JSON.stringify({ method: "missed", params: { seq: 9, terminals: [] } }) + "\n");
    await settle();
    expect(s.state.meta[""]).toEqual({ v: 1, n: 2 });
    s.stop();
  });

  it("applies events, and re-reads the layout on a doc event or missed, never writing it", async () => {
    const { connect, peers } = ssh(undefined);
    const s = session(connect);
    s.start();
    await settle();
    const peer = peers[0];
    peer.event(1, 2, "created", "t2", agent("t2", "blocked", 1, 0));
    expect(s.state.rows.map((r) => [r.address, r.group])).toEqual([["t2", "needs-you"], ["t1", "working"]]);
    let version = 3;
    peer.on("doc.get", () => ({ value: { spaces: [{ id: "x", name: "new space", tabs: [] }] }, version: ++version }));
    peer.data(1, JSON.stringify({ method: "event", params: { seq: 3, type: "doc" } }) + "\n");
    await settle();
    expect(s.state.layout.spaces.map((x) => x.name)).toEqual(["new space"]);
    peer.data(1, JSON.stringify({ method: "missed", params: { seq: 9, terminals: [agent("t9", "idle", 0)] } }) + "\n");
    await settle();
    expect(s.state.terminals.map((t) => t.address)).toEqual(["t9"]);
    expect(docNamesAsked(peer).filter((n) => n === "herdr-app").length).toBe(3);
    expect(peer.methods()).not.toContain("doc.set");
    s.stop();
  });

  it("applies events that arrive with the subscribe reply", async () => {
    const { connect } = ssh((p) => {
      p.on("events.subscribe", (_x, pe) => {
        pe.event(1, 1, "title", "t1", { title: "early" });
        pe.event(1, 0, "title", "t1", { title: "older than the snapshot" });
        return { channel: 1, seq: 0, terminals: [agent("t1", "working", 1, 1)] };
      });
    });
    const s = session(connect);
    s.start();
    await settle();
    expect(s.state.terminals[0].title).toBe("early");
    s.stop();
  });

  it("shows unreachable with a retry scheduled, and the other statuses", async () => {
    for (const [step, kind] of [["fail-unreachable", "unreachable"], ["fail-missing", "missing-core"], ["fail-other", "error"]] as const) {
      const s = session(ssh(step).connect);
      s.start();
      await settle();
      expect(s.state.status.kind).toBe(kind);
      s.stop();
    }
  });

  it("shows core too old, and opens no subscription", async () => {
    const t = new FakeTransport();
    const peer = new FakePeer(t, goodHello({ version: "0.0.9" }));
    const s = session(async () => t);
    s.start();
    await settle();
    expect(s.state.status).toEqual({ kind: "too-old", have: "0.0.9", need: "0.1.11" });
    expect(peer.calls).toEqual([]);
    expect(s.connectedCore).toBeUndefined();
    s.stop();
  });

  it("retries with growing delays, capped, then resets on success", async () => {
    const { connect } = ssh("fail-unreachable", "fail-unreachable", "fail-unreachable", "fail-unreachable", "fail-unreachable", "fail-unreachable", "fail-unreachable", undefined);
    const s = session(connect);
    s.start();
    await settle();
    expect(connect).toHaveBeenCalledTimes(1);
    const times = [1000, 2000, 4000, 8000, 16000, 30000];
    for (let i = 0; i < times.length; i++) {
      await vi.advanceTimersByTimeAsync(times[i] - 1);
      expect(connect).toHaveBeenCalledTimes(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(connect).toHaveBeenCalledTimes(i + 2);
    }
    await vi.advanceTimersByTimeAsync(30000); // the cap holds
    expect(connect).toHaveBeenCalledTimes(8);
    expect(s.state.status.kind).toBe("connected");
    s.stop();
  });

  it("on a drop: unreachable, then reconnects, resubscribes from scratch and tells views to reattach", async () => {
    const { connect, peers } = ssh(undefined, (p) => {
      p.on("events.subscribe", () => ({ channel: 1, seq: 40, terminals: [agent("t1", "idle", 2, 2), agent("t7", "working", 0)] }));
    });
    const s = session(connect);
    const reattach = vi.fn();
    s.onReattach(reattach);
    s.start();
    await settle();
    const epoch = s.state.epoch;
    expect(reattach).not.toHaveBeenCalled();
    peers[0].transport.drop("socket closed");
    expect(s.state.status).toEqual({ kind: "unreachable", reason: "connection lost" });
    expect(s.state.terminals.length).toBe(1); // last known stays
    expect(s.connectedCore).toBeUndefined();
    await vi.advanceTimersByTimeAsync(999);
    expect(connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(s.state.status.kind).toBe("connected");
    expect(peers[1].methods().filter((m) => m !== "doc.get")).toEqual(["events.subscribe", "machine.list"]);
    expect(docNamesAsked(peers[1])[0]).toBe("herdr-app");
    expect(s.state.terminals.map((t) => t.address)).toEqual(["t1", "t7"]);
    expect(s.state.epoch).toBe(epoch + 1);
    expect(reattach).toHaveBeenCalledOnce();
    // The old connection's events are ignored; the new one's apply.
    peers[1].event(1, 41, "title", "t7", { title: "fresh" });
    expect(s.state.terminals[1].title).toBe("fresh");
    s.stop();
  });

  it("retries right away when the app becomes visible, and restarts the backoff", async () => {
    const vis = new FakeVisibility();
    const { connect } = ssh("fail-unreachable", "fail-unreachable", "fail-unreachable", undefined);
    const s = session(connect, { visibility: vis });
    s.start();
    await settle();
    await vi.advanceTimersByTimeAsync(1000); // second failure: the next wait is 2 s
    expect(connect).toHaveBeenCalledTimes(2);
    vis.set(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(connect).toHaveBeenCalledTimes(2); // hidden: no retry
    vis.set(true);
    await settle();
    expect(connect).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000); // backoff restarted at 1 s
    expect(connect).toHaveBeenCalledTimes(4);
    expect(s.state.status.kind).toBe("connected");
    s.stop();
  });

  it("recovers when the socket died in the background without telling anyone", async () => {
    const vis = new FakeVisibility();
    const { connect, peers } = ssh(undefined, undefined);
    const s = session(connect, { visibility: vis });
    s.start();
    await settle();
    vis.set(false);
    peers[0].reply = () => {}; // a dead socket: calls get no reply
    vis.set(true);
    expect(peers[0].methods()).toContain("server.status");
    await vi.advanceTimersByTimeAsync(5001);
    await vi.advanceTimersByTimeAsync(1000);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(s.state.status.kind).toBe("connected");
    s.stop();
  });

  it("an error reply to the visibility probe counts as alive", async () => {
    const vis = new FakeVisibility();
    const { connect, peers } = ssh(undefined);
    peers.length = 0;
    const s = session(connect, { visibility: vis });
    s.start();
    await settle();
    peers[0].handlers.delete("server.status"); // an older core: unknown method
    vis.set(false);
    vis.set(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(connect).toHaveBeenCalledTimes(1);
    s.stop();
  });

  it("gives up an attempt that hangs, and tries again", async () => {
    const { connect } = ssh("hang", undefined);
    const s = session(connect, { attemptTimeoutMs: 10000 });
    s.start();
    await vi.advanceTimersByTimeAsync(10001);
    expect(s.state.status).toEqual({ kind: "unreachable", reason: "timed out" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.state.status.kind).toBe("connected");
    s.stop();
  });

  it("closes a connection that finishes after its attempt timed out", async () => {
    let release!: (t: FakeTransport) => void;
    const t = new FakeTransport();
    new FakePeer(t);
    const connect = vi.fn(() => new Promise<FakeTransport>((r) => { release = r; }));
    const s = session(connect, { attemptTimeoutMs: 1000 });
    s.start();
    await vi.advanceTimersByTimeAsync(1001);
    release(t);
    await settle();
    expect(t.closed).toBe(true);
    s.stop();
  });

  it("retry() tries now; stop() ends it all", async () => {
    const { connect } = ssh("fail-other", undefined);
    const s = session(connect);
    s.start();
    await settle();
    s.retry();
    await settle();
    expect(s.state.status.kind).toBe("connected");
    s.stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("calls go to the current core and fail while not connected", async () => {
    const { connect } = ssh(undefined);
    const s = session(connect);
    await expect(s.call("doc.get")).rejects.toThrow("not connected");
    s.start();
    await settle();
    await expect(s.call("doc.get")).resolves.toMatchObject({ version: 3 });
    s.stop();
  });

  it("the seen writer writes through the session while a terminal is open", async () => {
    const { connect, peers } = ssh((p) => {
      p.on("events.subscribe", () => ({ channel: 1, seq: 0, terminals: [agent("t1", "idle", 5, 4)] }));
      p.on("terminal.label", () => ({}));
    });
    const s = session(connect);
    s.start();
    await settle();
    expect(s.state.rows[0].group).toBe("done");
    s.seen.open("t1");
    expect(peers[0].calls.at(-1)).toEqual({ method: "terminal.label", params: { terminal: "t1", labels: { "herdr.seen": "5" } } });
    expect(s.state.rows[0].group).toBe("idle");
    s.stop();
  });

  it("backgrounding the page stops seen writes", async () => {
    const vis = new FakeVisibility();
    const { connect, peers } = ssh((p) => {
      p.on("events.subscribe", () => ({ channel: 1, seq: 0, terminals: [agent("t1", "working", 1, 1)] }));
      p.on("terminal.label", () => ({}));
    });
    const s = session(connect, { visibility: vis });
    s.start();
    await settle();
    s.seen.open("t1");
    vis.set(false);
    peers[0].event(1, 1, "turn", "t1", { turn: 2 });
    expect(peers[0].methods()).not.toContain("terminal.label");
    vis.set(true);
    expect(peers[0].calls.find((c) => c.method === "terminal.label")!.params).toEqual({ terminal: "t1", labels: { "herdr.seen": "2" } });
    s.stop();
  });
});

describe("the manager", () => {
  it("runs a session per machine, keeps them in step with the store, and merges the inbox", async () => {
    const store = new MachineStore(new MemoryStorage());
    store.add(config);
    store.add({ ...config, id: "m2", name: "mac" });
    const peers = new Map<string, FakePeer>();
    const connectFor = vi.fn(async (c: MachineConfig) => {
      const t = new FakeTransport();
      const p = new FakePeer(t, goodHello());
      p.on("events.subscribe", () => ({ channel: 1, seq: 0, terminals: [agent(`t${c.id === "m1" ? 1 : 2}`, c.id === "m1" ? "working" : "blocked", 1, 1)] }));
      peers.set(c.id, p);
      return t;
    });
    const m = new MachineManager({ store, connect: connectFor });
    const changed = vi.fn();
    m.subscribe(changed);
    await settle();
    expect(m.list().map((s) => s.config.name)).toEqual(["vps", "mac"]);
    expect(m.inbox().map((r) => [r.machineName, r.group])).toEqual([["mac", "needs-you"], ["vps", "working"]]);
    expect(m.inbox("m1").map((r) => r.machineName)).toEqual(["vps"]);
    expect(changed).toHaveBeenCalled();
    store.setPref("inbox.machine", "m1");
    store.remove("m2");
    expect(m.list().map((s) => s.config.id)).toEqual(["m1"]);
    expect(peers.get("m2")!.transport.closed).toBe(true);
    store.add({ ...config, id: "m3", name: "new" });
    await settle();
    expect(m.get("m3")!.state.status.kind).toBe("connected");
    m.dispose();
    expect(peers.get("m1")!.transport.closed).toBe(true);
  });

  it("one machine unreachable leaves the others working", async () => {
    const store = new MachineStore(new MemoryStorage());
    store.add(config);
    store.add({ ...config, id: "m2", name: "mac" });
    const m = new MachineManager({
      store,
      connect: async (c) => {
        if (c.id === "m1") throw new UnreachableError("down");
        const t = new FakeTransport();
        new FakePeer(t);
        return t;
      },
    });
    await settle();
    expect(m.get("m1")!.state.status.kind).toBe("unreachable");
    expect(m.get("m2")!.state.status.kind).toBe("connected");
    m.dispose();
  });
});

describe("agents forwarded by a computer's core", () => {
  /** mac forwards mb-air's t3 and vps's t9; mb-air is also added directly (its own t3). */
  function setup(direct: "up" | "down" | "absent") {
    const store = new MachineStore(new MemoryStorage());
    store.add({ ...config, id: "host:mac", name: "mac", source: "host" });
    if (direct !== "absent") store.add({ ...config, id: "host:mb-air", name: "mb-air", host: "mb-air.ts.net", source: "host" });
    const peers = new Map<string, FakePeer>();
    const m = new MachineManager({
      store,
      connect: async (c) => {
        if (c.id === "host:mb-air" && direct === "down") throw new UnreachableError("down");
        const t = new FakeTransport();
        const p = new FakePeer(t, goodHello());
        const terminals = c.id === "host:mac"
          ? [agent("t1", "working", 1, 1), agent("mb-air/t3", "blocked", 2, 1), agent("vps/t9", "idle", 1, 1)]
          : [agent("t3", "blocked", 2, 1)];
        p.on("events.subscribe", () => ({ channel: 1, seq: 0, terminals }));
        peers.set(c.id, p);
        return t;
      },
    });
    return { store, m, peers };
  }
  const rows = (m: MachineManager, id?: string) => m.inbox(id).map((r) => `${r.machineId}:${r.address}${r.origin ? ` (${r.origin})` : ""}`);

  it("drops the forwarded copy of an agent whose machine is connected directly", async () => {
    const { m } = setup("up");
    await settle();
    expect(rows(m)).toEqual(["host:mb-air:t3", "host:mac:t1", "host:mac:vps/t9 (vps)"]);
    expect(rows(m, "host:mac")).toEqual(["host:mac:t1", "host:mac:vps/t9 (vps)"]);
    m.dispose();
  });

  it("keeps the forwarded copy when that machine is down, or not added", async () => {
    const down = setup("down");
    await settle();
    expect(rows(down.m)).toEqual(["host:mac:mb-air/t3 (mb-air)", "host:mac:t1", "host:mac:vps/t9 (vps)"]);
    down.m.dispose();
    const absent = setup("absent");
    await settle();
    expect(rows(absent.m)).toEqual(["host:mac:mb-air/t3 (mb-air)", "host:mac:t1", "host:mac:vps/t9 (vps)"]);
    absent.m.dispose();
  });

  it("brings the forwarded copy back when the direct connection drops", async () => {
    const { m, peers } = setup("up");
    await settle();
    expect(rows(m)).not.toContain("host:mac:mb-air/t3 (mb-air)");
    peers.get("host:mb-air")!.transport.drop();
    await settle();
    expect(rows(m)).toContain("host:mac:mb-air/t3 (mb-air)");
    m.dispose();
  });

  it("resolves a push link's machine (id, host:<name> or name), sending a forwarded address to the direct machine when connected", async () => {
    const up = setup("up");
    await settle();
    const r = (machine: string, address: string) => { const x = up.m.resolve(machine, address); return x && `${x.session.config.id}:${x.address}`; };
    expect(r("mac", "t1")).toBe("host:mac:t1");
    expect(r("host:mac", "t1")).toBe("host:mac:t1");
    expect(r("mac", "mb-air/t3")).toBe("host:mb-air:t3");
    expect(r("mac", "vps/t9")).toBe("host:mac:vps/t9");
    expect(r("nope", "t1")).toBeUndefined();
    up.m.dispose();
    const down = setup("down");
    await settle();
    expect(down.m.resolve("mac", "mb-air/t3")).toMatchObject({ address: "mb-air/t3" });
    expect(down.m.resolve("mac", "mb-air/t3")!.session.config.id).toBe("host:mac");
    down.m.dispose();
  });

  it("store.replace swaps the list in one change", () => {
    const store = new MachineStore(new MemoryStorage());
    store.add({ ...config, id: "a" });
    store.rememberFolder("a", "/x");
    const changed = vi.fn();
    store.subscribe(changed);
    store.replace([{ ...config, id: "b" }]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(store.list().map((x) => x.id)).toEqual(["b"]);
    expect(store.recentFolders("a")).toEqual([]);
  });
});
