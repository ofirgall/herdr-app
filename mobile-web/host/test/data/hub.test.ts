import { describe, expect, it } from "vitest";
import { DataHub } from "../../src/data/hub.ts";
import type { StreamSink } from "../../src/router.ts";

function sink(backlog = 0) {
  const sent: { event: string; data: any }[] = [];
  const s = { sent, closed: false, backlog, buffered: () => s.backlog, send: (event: string, data: unknown) => { sent.push({ event, data }); return !s.closed; }, close: () => { s.closed = true; } };
  return s as typeof s & StreamSink;
}

describe("DataHub", () => {
  it("sends a new subscriber the snapshot first", () => {
    const hub = new DataHub({ base: () => ({ machine: "m", actions: ["a"] }) });
    hub.publish("agent", "m/t1", { title: "x" });
    const s = sink();
    hub.subscribe(s);
    expect(s.sent[0]!.event).toBe("snapshot");
    expect(s.sent[0]!.data).toMatchObject({ seq: 1, machine: "m", actions: ["a"], agents: { "m/t1": { title: "x" } }, places: {}, jobs: [], creates: [], watches: [], prPoller: { holder: null } });
  });

  it("publishing the same value twice sends one event; a change sends again with a larger seq", () => {
    const hub = new DataHub();
    const s = sink();
    hub.subscribe(s);
    expect(hub.publish("agent", "a", { n: 1 })).toBe(true);
    expect(hub.publish("agent", "a", { n: 1 })).toBe(false);
    expect(hub.publish("agent", "a", { n: 2 })).toBe(true);
    const ev = s.sent.filter((e) => e.event === "agent");
    expect(ev.map((e) => e.data)).toEqual([{ seq: 1, key: "a", value: { n: 1 } }, { seq: 2, key: "a", value: { n: 2 } }]);
  });

  it("removing sends agent-gone once; list and singleton kinds show in the snapshot", () => {
    const hub = new DataHub();
    const s = sink();
    hub.subscribe(s);
    hub.publish("agent", "a", { n: 1 });
    expect(hub.publish("agent", "a", undefined)).toBe(true);
    expect(hub.publish("agent", "a", undefined)).toBe(false);
    expect(s.sent.map((e) => e.event)).toEqual(["snapshot", "agent", "agent-gone"]);
    hub.publish("create", "c1", { id: "c1", state: "creating" });
    hub.publish("jobs", null, [{ id: "j" }]);
    hub.publish("tools", null, { tools: { ez: { ok: true } }, machineTools: { m: { reachable: true } } });
    expect(hub.snapshot()).toMatchObject({ creates: [{ id: "c1" }], jobs: [{ id: "j" }], tools: { ez: { ok: true } }, machineTools: { m: { reachable: true } } });
    expect(s.sent.at(-1)).toMatchObject({ event: "tools", data: { tools: { ez: { ok: true } } } });
  });

  it("emit sends an event the snapshot does not keep", () => {
    const hub = new DataHub();
    const s = sink();
    hub.subscribe(s);
    hub.emit("job-done", { id: "j1" });
    expect(s.sent.at(-1)).toEqual({ event: "job-done", data: { seq: 1, id: "j1" } });
    expect(JSON.stringify(hub.snapshot())).not.toContain("j1");
  });

  it("closes a sink more than 1 MiB behind and stops sending to it", () => {
    const hub = new DataHub();
    const slow = sink();
    const fine = sink();
    hub.subscribe(slow);
    hub.subscribe(fine);
    slow.backlog = 1024 * 1024 + 1;
    hub.publish("agent", "a", { n: 1 });
    expect(slow.closed).toBe(true);
    expect(slow.sent.map((e) => e.event)).toEqual(["snapshot"]);
    expect(fine.sent.map((e) => e.event)).toEqual(["snapshot", "agent"]);
    expect(hub.subscribers).toBe(1);
    hub.publish("agent", "a", { n: 2 });
    expect(slow.sent).toHaveLength(1);
  });

  it("unsubscribe stops events", () => {
    const hub = new DataHub();
    const s = sink();
    const off = hub.subscribe(s);
    off();
    hub.publish("agent", "a", {});
    expect(s.sent).toHaveLength(1);
  });
});
