import { afterEach, describe, expect, it } from "vitest";
import { Backoff } from "../../app/src/core";
import { agent } from "../../app/src/demo/fake-core";
import { FakeCore } from "../../app/src/demo/fake-core";
import { CoreLink, type CoreEvent } from "../src/core-link.ts";
import { spawnTransport } from "../src/spawn-transport.ts";
import type { Transport } from "../../app/src/transport";
import { emptyMachine } from "./helpers.ts";

const links: CoreLink[] = [];
afterEach(() => { for (const l of links.splice(0)) l.stop(); });

function until(cond: () => boolean, ms = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const end = Date.now() + ms;
    const tick = () => (cond() ? resolve() : Date.now() > end ? reject(new Error("timed out")) : setTimeout(tick, 10));
    tick();
  });
}

function link(core: FakeCore, transports: Transport[] = []): CoreLink {
  const l = new CoreLink({
    transport: () => { const t = core.connect(); transports.push(t); return t; },
    backoff: new Backoff(10, 40, () => 0),
  });
  links.push(l);
  return l;
}

describe("CoreLink", () => {
  it("connects, exposes hello and the terminals snapshot, and answers calls", async () => {
    const core = new FakeCore({ ...emptyMachine(), terminals: [agent("t1", "claude", "/p", "working")] });
    const l = link(core);
    const states: string[] = [];
    const events: CoreEvent[] = [];
    l.onState((s) => states.push(s));
    l.onEvents((e) => events.push(e));
    l.start();
    expect(await l.whenConnected(3000)).toBe(true);
    expect(states).toEqual(["connecting", "connected"]);
    expect(l.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(events[0]!.type).toBe("snapshot");
    expect(l.lines!.live().map((t) => t.address)).toEqual(["t1"]);
    expect(await l.call("server.status")).toEqual({ ok: true });
  });

  it("delivers event changes through the same EventLines", async () => {
    const core = new FakeCore({ ...emptyMachine(), terminals: [agent("t1", "claude", "/p", "working")] });
    const l = link(core);
    const changes: CoreEvent[] = [];
    l.onEvents((e) => { if (e.type === "changes") changes.push(e); });
    l.start();
    await l.whenConnected(3000);
    core.setStatus("t1", "blocked");
    await until(() => changes.length > 0);
    expect(changes[0]!.lines).toBe(l.lines);
    expect(String(l.lines!.live()[0]!.status.state)).toBe("blocked");
  });

  it("reconnects with a fresh snapshot after the core drops, and keeps receiving events", async () => {
    const core = new FakeCore({ ...emptyMachine(), terminals: [agent("t1", "claude", "/p", "working")] });
    const transports: Transport[] = [];
    const l = link(core, transports);
    const events: CoreEvent[] = [];
    const states: string[] = [];
    l.onEvents((e) => events.push(e));
    l.onState((s) => states.push(s));
    l.start();
    await l.whenConnected(3000);
    transports[0]!.close(); // the fake core goes away
    await until(() => states.includes("disconnected"));
    expect(l.lastError).toMatch(/lost/);
    await l.call("server.status").then(() => { throw new Error("should reject"); }, (e) => expect(e.message).toMatch(/not connected/));
    await until(() => l.state === "connected" && transports.length === 2);
    expect(events.filter((e) => e.type === "snapshot")).toHaveLength(2);
    expect(l.lastError).toBeNull();
    core.setStatus("t1", "blocked");
    await until(() => events.some((e) => e.type === "changes"));
  });

  it("keeps retrying while the core can't be reached, and recovers", async () => {
    const core = fakeCoreLater();
    const l = new CoreLink({ transport: core.transport, backoff: new Backoff(10, 20, () => 0) });
    links.push(l);
    l.start();
    await until(() => core.attempts >= 3);
    expect(l.state).not.toBe("connected");
    expect(l.lastError).toBeTruthy();
    core.up();
    expect(await l.whenConnected(3000)).toBe(true);
  });

  it("stop ends the connection and does not reconnect", async () => {
    const core = fakeCoreLater();
    core.up();
    const l = new CoreLink({ transport: core.transport, backoff: new Backoff(10, 20, () => 0) });
    links.push(l);
    l.start();
    await l.whenConnected(3000);
    l.stop();
    expect(l.state).toBe("stopped");
    const n = core.attempts;
    await new Promise((r) => setTimeout(r, 100));
    expect(core.attempts).toBe(n);
  });

  it("a missing hc binary is reported, not thrown", async () => {
    const l = new CoreLink({ transport: () => spawnTransport("/nonexistent/herdr-test-hc", ["connect"]), backoff: new Backoff(10, 20, () => 0) });
    links.push(l);
    l.start();
    await until(() => l.lastError !== null);
    expect(l.lastError).toMatch(/not found|hc/i);
  });
});

/** A transport factory that fails until `up()`: a core that is not running yet. */
function fakeCoreLater() {
  const core = new FakeCore(emptyMachine());
  const state = { attempts: 0, running: false };
  return {
    get attempts() { return state.attempts; },
    up() { state.running = true; },
    transport: (): Transport => {
      state.attempts++;
      if (state.running) return core.connect();
      return {
        write() {}, onData() {}, onStderr(cb) { setTimeout(() => cb(new TextEncoder().encode("herdr-core is not running")), 0); },
        onClose(cb) { setTimeout(() => cb("exited 1"), 5); }, close() {},
      };
    },
  };
}
