import { describe, expect, it } from "vitest";
import { EventLines, agentSince } from "../../src/core/events";

const enc = new TextEncoder();
const bytes = (s: string) => enc.encode(s);
const event = (seq: number, kind: string, terminal: string, data: unknown = {}) =>
  JSON.stringify({ method: "event", params: { seq, type: kind, terminal, data } }) + "\n";
const rec = (a: string) => ({ address: a, state: "live", title: "", labels: {}, status: null });
const addresses = (l: EventLines) => l.live().map((t) => t.address);

describe("the event stream", () => {
  it("applies session events: set, replace, remove", () => {
    const lines = new EventLines({ seq: 1, terminals: [rec("t1")] });
    expect(lines.push(bytes(event(2, "session", "t1", { session: { agent: "claude", id: "a" } }))).terminals).toBe(true);
    expect(lines.live()[0].session).toEqual({ agent: "claude", id: "a" });
    lines.push(bytes(event(3, "session", "t1", { session: { agent: "claude", id: "b" } })));
    expect(lines.live()[0].session?.id).toBe("b");
    lines.push(bytes(event(4, "session", "t1", { session: null })));
    expect("session" in lines.live()[0]).toBe(false);
  });

  it("keeps the terminals as the core has them", () => {
    const lines = new EventLines({ seq: 5, terminals: [rec("t1")] });
    expect(addresses(lines)).toEqual(["t1"]);
    expect(lines.push(bytes(event(5, "title", "t1", { title: "old" }))).terminals).toBe(false); // not newer than the snapshot
    const got = lines.push(bytes(event(6, "created", "t2", rec("t2")) + event(7, "title", "t1", { title: "hi" })));
    expect(got).toEqual({ terminals: true, docs: false, docNames: [], docsUnnamed: false });
    expect(addresses(lines)).toEqual(["t1", "t2"]);
    expect(lines.live()[0].title).toBe("hi");
    lines.push(bytes(event(8, "status", "t2", { status: { state: "working" }, records: {}, reported: true })));
    lines.push(bytes(event(9, "foreground", "t2", { pid: 7, name: "vim", argv: ["vim"], cwd: "/src" })));
    expect(lines.live()[1].status.state).toBe("working");
    expect(lines.live()[1].foreground!.cwd).toBe("/src");
    lines.push(bytes(event(10, "finished", "t1", { reason: "exited", exit_code: 0, signal: null, finished_ms: 1 })));
    expect(addresses(lines)).toEqual(["t2"]); // finished: no longer live
    expect(lines.all().find((t) => t.address === "t1")).toMatchObject({ state: "finished", exit_code: 0 });
    lines.push(bytes(event(11, "removed", "t2")));
    expect(addresses(lines)).toEqual([]);
    const missed = JSON.stringify({ method: "missed", params: { seq: 20, terminals: [rec("t9")] } }) + "\n";
    expect(lines.push(bytes(missed))).toEqual({ terminals: true, docs: true, docNames: [], docsUnnamed: true });
    expect(addresses(lines)).toEqual(["t9"]);
    expect(lines.push(bytes(JSON.stringify({ method: "event", params: { seq: 21, type: "doc" } }) + "\n")).docs).toBe(true);
  });

  it("applies each kind of change", () => {
    const lines = new EventLines({ seq: 0, terminals: [{ ...rec("t1"), pid: 4, turn: 0 }] });
    let seq = 0;
    const push = (kind: string, data: unknown, t = "t1") => lines.push(bytes(event(++seq, kind, t, data)));
    push("turn", { turn: 3 });
    push("size", { cols: 100, rows: 30 });
    push("keep", { keep: true });
    push("labels", { labels: { "herdr.seen": "2" } });
    expect(lines.live()[0]).toMatchObject({ turn: 3, cols: 100, rows: 30, keep: true, labels: { "herdr.seen": "2" } });
    push("foreground", { argv: ["x"] });
    push("finished", { reason: "exited", exit_code: 2, signal: null, finished_ms: 9 });
    expect(lines.all()[0]).not.toHaveProperty("foreground");
    push("lost", {});
    expect(lines.all()[0]).toMatchObject({ state: "live", pid: null });
    push("restarted", { ...rec("t1"), turn: 0 });
    expect(lines.all()[0].turn).toBe(0);
    expect(push("title", { title: "x" }, "t404").terminals).toBe(false);
    expect(push("nonsense", {}).terminals).toBe(false);
  });

  it("does not change records in place", () => {
    const lines = new EventLines({ seq: 0, terminals: [rec("t1")] });
    const before = lines.all();
    const first = before[0];
    lines.push(bytes(event(1, "title", "t1", { title: "new" })));
    expect(first.title).toBe("");
    expect(lines.all()).not.toBe(before);
    expect(lines.all()[0].title).toBe("new");
  });

  it("agent times follow state words and support older cores", () => {
    let clock = 1000;
    const lines = new EventLines({ terminals: [
      { address: "t1", state: "live", status: { state: "working" }, status_ms: 123 },
      { address: "remote/t1", state: "live", status: { state: "working" } },
    ] }, { now: () => clock });
    const at = (i: number) => agentSince(lines.all()[i]);
    expect(at(0)).toBe(123);
    expect(at(1)).toBeUndefined();
    const status = (address: string, data: unknown) => expect(lines.apply({ terminal: address, type: "status", data })).toBe(true);
    status("t1", { status: { state: "working", app: "pi" } });
    expect(at(0)).toBe(123);
    status("t1", { status: { state: "idle" }, status_ms: 456 });
    expect(at(0)).toBe(456);
    clock = 2000;
    status("remote/t1", { status: { state: "blocked" } });
    expect(at(1)).toBe(2000);
    expect(lines.apply({ terminal: "remote/t1", type: "labels", data: { record: { address: "remote/t1", state: "live", status: { state: "blocked" }, labels: { "herdr.seen": "1" } } } })).toBe(true);
    expect(at(1)).toBe(2000);
    expect(lines.apply({ terminal: "t1", type: "labels", data: { record: { address: "t1", state: "live", status: { state: "idle" }, status_ms: 455, labels: { "herdr.seen": "1" } } } })).toBe(true);
    expect(at(0)).toBe(456);
  });

  it("a seen write stays known under a later, lower one", () => {
    const labels = (seq: number, seen: string) => event(seq, "labels", "t1", { labels: { "herdr.seen": seen } });
    const lines = new EventLines({ seq: 1, terminals: [{ address: "t1", state: "live", labels: {} }] });
    expect(lines.takeSeen()).toEqual({ seen: new Map(), resynced: true }); // a snapshot: can't tell
    // Ours (5), then another client's mark unread (4), in one drain.
    lines.push(bytes(labels(2, "5") + labels(3, "4")));
    expect(lines.live()[0].labels!["herdr.seen"]).toBe("4");
    expect(lines.takeSeen()).toEqual({ seen: new Map([["t1", 5]]), resynced: false });
    expect(lines.takeSeen()).toEqual({ seen: new Map(), resynced: false });
    lines.push(bytes(JSON.stringify({ method: "missed", params: { seq: 9, terminals: [] } }) + "\n"));
    expect(lines.takeSeen().resynced).toBe(true); // missed: can't tell
  });

  it("parent addresses match the viewing core's terminal addresses", () => {
    const lines = new EventLines({ terminals: [
      { address: "beta/t2", state: "live", parent: "host-local/t1" },
      { address: "beta/t3", state: "live", parent: "host-alpha/t4" },
      { address: "beta/t6", state: "live", parent: "t7" },
      { address: "t10", state: "live", parent: "alpha-id/t4" },
      { address: "t11", state: "live", parent: "local-id/t1" },
      { address: "t12", state: "live", parent: "alpha/t4" },
      { address: "t13", state: "live", parent: "unknown/t1" },
      { address: "t14", state: "live", parent: null },
      { address: "t15", state: "live", parent: "shared-host/t4" },
      { address: "t16", state: "live", parent: "beta/t4" },
    ] });
    const hello = { core: { id: "local-id", name: "host-local" } };
    const machines = { machines: [
      { name: "alpha", id: "alpha-id", host: "host-alpha" },
      { name: "beta", id: "beta-id", host: "host-beta" },
      { name: "gamma", id: "gamma-id", host: "shared-host" },
      { name: "delta", id: "delta-id", host: "shared-host" },
      { name: "epsilon", id: "epsilon-id", host: "beta" },
    ] };
    expect(lines.liveFor(hello, machines).map((t) => t.parent)).toEqual([
      "t1", "alpha/t4", "t7", "alpha/t4", "t1", "alpha/t4", "unknown/t1", null, "shared-host/t4", "beta/t4",
    ]);
  });

  it("document and missed events survive arbitrary frame boundaries", () => {
    for (const line of ['{"method":"event","params":{"type":"doc"}}\n', '{"method":"missed","params":{"terminals":[]}}\n']) {
      const b = bytes(line);
      for (let at = 1; at < b.length; at++) {
        const lines = new EventLines();
        expect(lines.push(b.slice(0, at)).docs).toBe(false);
        expect(lines.push(b.slice(at)).docs).toBe(true);
        expect(lines.push(bytes("")).docs).toBe(false); // nothing left pending
      }
      const lines = new EventLines();
      let refresh = false;
      for (let i = 0; i < b.length; i += 3) refresh ||= lines.push(b.slice(i, i + 3)).docs;
      expect(refresh).toBe(true);
    }
    const old = new EventLines();
    old.push(bytes('{"method":"mis'));
    const replacement = new EventLines();
    expect(replacement.push(bytes('{"method":"missed"}\n')).docs).toBe(true);
  });

  it("splits event lines across frames and survives bad lines", () => {
    const lines = new EventLines({ seq: 0, terminals: [rec("t1")] });
    const all = bytes("garbage\n" + event(1, "title", "t1", { title: "é" }) + event(2, "turn", "t1", { turn: 2 }));
    for (let i = 0; i < all.length; i += 5) lines.push(all.slice(i, i + 5));
    expect(lines.live()[0]).toMatchObject({ title: "é", turn: 2 });
  });

  it("applies an event with no seq, and drops one at or below the current seq", () => {
    const lines = new EventLines({ seq: 3, terminals: [rec("t1")] });
    lines.push(bytes(event(3, "title", "t1", { title: "no" })));
    expect(lines.live()[0].title).toBe("");
    lines.push(bytes(JSON.stringify({ method: "event", params: { type: "title", terminal: "t1", data: { title: "yes" } } }) + "\n"));
    expect(lines.live()[0].title).toBe("yes");
  });

  it("reports the names of changed documents, and when a change names none", () => {
    const lines = new EventLines({ seq: 0, terminals: [] });
    const doc = (seq: number, data?: unknown) => JSON.stringify({ method: "event", params: { seq, type: "doc", data } }) + "\n";
    expect(lines.push(bytes(doc(1, { name: "herdr.space-meta", version: 2 })))).toEqual({ terminals: false, docs: true, docNames: ["herdr.space-meta"], docsUnnamed: false });
    expect(lines.push(bytes(doc(2, { name: "ofir.pull-requests" }) + doc(3)))).toEqual({ terminals: false, docs: true, docNames: ["ofir.pull-requests"], docsUnnamed: true });
  });
});

