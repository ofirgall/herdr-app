import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import { agent } from "../../../app/src/demo/fake-core";
import { Conversations, POLL_MS } from "../../src/mdp/conversation.ts";
import { AgentFacts } from "../../src/mdp/facts.ts";
import { DataHub } from "../../src/data/hub.ts";
import { isClaude, sessionOf, whereIs, coreAddress } from "../../src/mdp/session.ts";
import { MdpLinks } from "../../src/mdp/link.ts";
import { waitFor } from "../data/helpers.ts";
import { ScriptedCore, agentRecord } from "../push/push-helpers.ts";
import { claude, mdpHost } from "./harness.ts";
import { StubDaemon } from "./stub.ts";

const fact = (h: { data: { hub: DataHub } }, key: string) => h.data.hub.get("agent", key) as any;

describe("sessionOf", () => {
  const rec = (o: Record<string, unknown>) => agentRecord("t1", "idle", o as never);
  it("takes the core's session field, else the claude.transcript label's base name", () => {
    expect(sessionOf(rec({ session: { agent: "claude", id: "abc-1" } }))).toBe("abc-1");
    expect(sessionOf(rec({ labels: { "claude.transcript": "/home/me/.claude/projects/-w/def-2.jsonl" } }))).toBe("def-2");
    expect(sessionOf(rec({ session: { agent: "claude", id: "abc-1" }, labels: { "claude.transcript": "/home/me/.claude/projects/-w/def-2.jsonl" } }))).toBe("abc-1");
  });
  it("ignores another agent's session, an unusable label and an odd id", () => {
    expect(sessionOf(rec({ session: { agent: "codex", id: "abc" } }))).toBeNull();
    expect(sessionOf(rec({ labels: { "claude.transcript": "/etc/passwd" } }))).toBeNull();
    expect(sessionOf(rec({ labels: { "claude.transcript": "/h/projects/../x.jsonl" } }))).toBeNull();
    expect(sessionOf(rec({ session: { agent: "claude", id: "../../etc" } }))).toBeNull();
    expect(sessionOf(rec({}))).toBeNull();
  });
  it("knows Claude by the agent model's program or the session field; machines by the address prefix", () => {
    expect(isClaude(rec({ status: { state: "idle", app: "claude-code" } }))).toBe(true);
    expect(isClaude(rec({ status: { state: "idle", app: "codex" } }))).toBe(false);
    expect(isClaude(rec({ status: { state: "idle", app: "codex" }, session: { agent: "claude", id: "x" } }))).toBe(true);
    expect(whereIs("t3", "mac")).toEqual({ machine: "mac", address: "t3", key: "mac/t3" });
    expect(whereIs("devbox/t3", "mac")).toEqual({ machine: "devbox", address: "devbox/t3", key: "devbox/t3" });
    expect(coreAddress("devbox", "t3", "mac")).toBe("devbox/t3");
    expect(coreAddress("mac", "devbox/t3", "mac")).toBe("devbox/t3");
    expect(coreAddress("mac", "t3", "mac")).toBe("t3");
  });
});

describe("conversation on the hub's agents", () => {
  it("a Claude agent with a session on a machine with mdp: available", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    const h = await mdpHost({ daemon: d });
    await waitFor(() => fact(h, "testbox/t1")?.conversation?.available === true);
    expect(fact(h, "testbox/t1")).toMatchObject({ session: "sess-1", conversation: { available: true }, asks: [] });
    const snap: any = h.data.hub.snapshot();
    expect(snap.agents["testbox/t1"].conversation).toEqual({ available: true });
  });

  it("gives every reason: not-claude, no-session, no-mdp, unreachable", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    const h = await mdpHost({ daemon: d, terminals: [claude("t1", "sess-1"), agent("t2", "codex", "/w", "idle"), claude("t3", null), claude("t4", "sess-unknown")] });
    await waitFor(() => fact(h, "testbox/t1")?.conversation?.available === true && fact(h, "testbox/t4"));
    expect(fact(h, "testbox/t2").conversation).toEqual({ available: false, reason: "not-claude" });
    expect(fact(h, "testbox/t3").conversation).toEqual({ available: false, reason: "no-session" });
    expect(fact(h, "testbox/t4").conversation).toEqual({ available: false, reason: "no-session" }); // the daemon does not know it (yet)

    const none = await mdpHost({ daemon: null, terminals: [claude("t1", "sess-1")] });
    await waitFor(() => fact(none, "testbox/t1")?.conversation?.reason === "no-mdp");
    const broken = await mdpHost({ ensureFails: { code: 1, stderr: "boom" }, terminals: [claude("t1", "sess-1")] });
    await waitFor(() => fact(broken, "testbox/t1")?.conversation?.reason === "unreachable");
  });

  it("every agent has a summary, with empty transcript fields for one the transcript tracker does not follow", async () => {
    const d = await new StubDaemon().start();
    const h = await mdpHost({ daemon: d, terminals: [agent("t2", "codex", "/w", "idle")] });
    await waitFor(() => fact(h, "testbox/t2"));
    expect(fact(h, "testbox/t2")).toMatchObject({ title: null, subagents: [], shells: [], running: { subagents: 0, shells: 0 }, lineage: { parent: 0, forks: 0 }, asks: [] });
  });

  it("a remote machine's agents are keyed machine/address and use that machine's daemon", async () => {
    const d = await new StubDaemon().start();
    const r = await new StubDaemon().start();
    r.known.add("sess-r");
    const h = await mdpHost({ daemon: d, remote: r, spawn: (await import("../web/helpers.ts")).fakeSshSpawn() });
    await waitFor(() => fact(h, "devbox/t1")?.conversation?.available === true);
    expect(fact(h, "devbox/t1").session).toBe("sess-r");
    expect(fact(h, "testbox/t1").conversation).toEqual({ available: false, reason: "no-session" }); // sess-1 is unknown to this daemon
  });

  it("devbox without mdp: no conversations there, and the tools say so with an install hint, while this computer is fine", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    const h = await mdpHost({ daemon: d, remote: null });
    await waitFor(() => fact(h, "devbox/t1")?.conversation?.reason === "no-mdp");
    await waitFor(() => fact(h, "testbox/t1")?.conversation?.available === true);
    const s = (await h.get("/api/data/snapshot")).json;
    expect(s.tools.mdp).toMatchObject({ ok: true, state: "available", version: "1.1.0" });
    expect(s.machineTools.testbox.mdp).toMatchObject({ ok: true });
    expect(s.machineTools.devbox.mdp).toMatchObject({ ok: false, state: "missing" });
    expect(s.machineTools.devbox.mdp.reason).toMatch(/not installed/);
    expect(s.machineTools.devbox.mdp.reason).toMatch(/mdp/);
  });

  it("the label fallback names the session when the core gives no session field", async () => {
    const d = await new StubDaemon().start();
    d.known.add("from-label");
    const h = await mdpHost({ daemon: d, terminals: [claude("t1", null, { labels: { "claude.transcript": "/home/me/.claude/projects/-w/from-label.jsonl" } })] });
    await waitFor(() => fact(h, "testbox/t1")?.conversation?.available === true);
    expect(fact(h, "testbox/t1").session).toBe("from-label");
  });

  it("follows a session that becomes known, and a daemon that goes away and comes back", async () => {
    const d = await new StubDaemon().start();
    let current: StubDaemon | null = d;
    const h = await mdpHost({ daemon: () => current, pollMs: 100, terminals: [claude("t1", "sess-1")] });
    await waitFor(() => fact(h, "testbox/t1")?.conversation?.reason === "no-session");
    d.known.add("sess-1");
    await waitFor(() => fact(h, "testbox/t1").conversation.available === true, 3000);
    // the daemon restarts on another port
    const d2 = await new StubDaemon().start();
    d2.known.add("sess-1");
    current = d2;
    await d.close();
    await waitFor(() => d2.seen.length > 0 && fact(h, "testbox/t1").conversation.available === true, 5000);
    expect(d2.askStreams.size).toBe(1); // the ask follower moved with the link
  });

  it("the snapshot only gains keys: an app that predates the conversation fields reads what it always read", async () => {
    const d = await new StubDaemon().start();
    const h = await mdpHost({ daemon: d });
    await waitFor(() => fact(h, "testbox/t1"));
    const s = await h.stream("/api/data/events");
    const [snap] = await s.next();
    // The shape an app that predates the conversation fields reads is unchanged: it only gains keys.
    expect(Object.keys(snap!.data.agents["testbox/t1"])).toEqual(expect.arrayContaining(["session", "title", "model", "subagents", "shells", "running", "lineage", "conversation", "asks"]));
  });
});

describe("the conversation tracker alone", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** A client whose `status` answers come from `known`, counting the asks. */
  function rig(known: { v: boolean }) {
    const requests: string[] = [];
    const client = {
      request: async (_m: string, r: { path: string }) => {
        requests.push(r.path);
        return { status: 200, headers: {}, body: Object.assign(Readable.from([Buffer.from(JSON.stringify({ known: known.v }))]), {}) };
      },
    };
    const links = new MdpLinks({ exec: async () => ({ code: 0, stdout: JSON.stringify({ port: 1, token: "t", protocol: { major: 1, minor: 0 } }), stderr: "" }), thisMachine: "mac" });
    const hub = new DataHub();
    const facts = new AgentFacts(hub);
    const core = new ScriptedCore([agentRecord("t1", "idle", { session: { agent: "claude", id: "s1" } })]);
    const c = new Conversations({ core: core as never, thisMachine: "mac", links, client: client as never, facts, asks: () => undefined });
    return { c, hub, core, requests, links };
  }

  it("asks again every 5 seconds while the session is unknown, and the change shows within 5 s", async () => {
    expect(POLL_MS).toBe(5000);
    const known = { v: false };
    const { c, hub, requests, links } = rig(known);
    c.start();
    await vi.advanceTimersByTimeAsync(10);
    expect((hub.get("agent", "mac/t1") as any).conversation).toEqual({ available: false, reason: "no-session" });
    const n = requests.length;
    known.v = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(requests.length).toBeGreaterThan(n);
    expect((hub.get("agent", "mac/t1") as any).conversation).toEqual({ available: true });
    const m = requests.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(requests.length).toBe(m); // known: no more asking
    c.stop(); links.stop();
  });

  it("an agent that goes away leaves the hub", async () => {
    const { c, hub, core, links } = rig({ v: true });
    c.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(hub.get("agent", "mac/t1")).toBeDefined();
    (core as any).remove("t1");
    expect(hub.get("agent", "mac/t1")).toBeUndefined();
    c.stop(); links.stop();
  });

  it("a new session in the same terminal (the session field changes) is asked about at once", async () => {
    const known = { v: true };
    const { c, hub, core, requests, links } = rig(known);
    c.start();
    await vi.advanceTimersByTimeAsync(10);
    expect((hub.get("agent", "mac/t1") as any).session).toBe("s1");
    known.v = false;
    (core as any).change({ type: "session", terminal: "t1", data: { session: { agent: "claude", id: "s2" } } });
    await vi.advanceTimersByTimeAsync(1_100);
    expect(requests.at(-1)).toBe("/api/s/s2/status");
    expect(hub.get("agent", "mac/t1")).toMatchObject({ session: "s2", conversation: { available: false, reason: "no-session" } });
    c.stop(); links.stop();
  });
});
