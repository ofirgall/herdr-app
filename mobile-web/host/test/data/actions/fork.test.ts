import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agent } from "../../../../app/src/demo/fake-core";
import { forkFeatureWith } from "../../../src/data/actions/fork.ts";
import { TRANSCRIPT_PARENT, actionHost, fixture, type Fixture } from "./fixture.ts";
import { waitFor } from "../helpers.ts";

type H = Awaited<ReturnType<typeof actionHost>>["h"];

/** A terminal.run script that creates the fork's terminal; its transcript label shows after `labelAfterMs` (never: null). */
function forkRun(getH: () => H, labelAfterMs: number | null) {
  return (p: any) => {
    const h = getH();
    const address = "t20";
    const t = agent(address, "claude-code", p.cwd ?? "/", "working", { labels: { ...p.labels } });
    h.fake.m.terminals.push(t);
    h.fake.event("created", address, h.fake.record(t));
    const child = /HERDR_FORK_SESSION=([0-9a-f-]+)/.exec(p.argv.join(" "))?.[1];
    if (labelAfterMs !== null) {
      setTimeout(() => {
        t.labels = { ...t.labels, "claude.transcript": `/x/projects/-app/${child}.jsonl` };
        h.fake.event("labels", address, { labels: t.labels, record: h.fake.record(t) });
      }, labelAfterMs);
    }
    return { address };
  };
}

async function setup(labelAfterMs: number | null, o: { modes?: string; fx?: Fixture; waitMs?: number } = {}) {
  const fx = o.fx ?? fixture();
  if (o.modes) {
    mkdirSync(join(fx.home, ".local", "state", "herdr-app"), { recursive: true });
    writeFileSync(join(fx.home, ".local", "state", "herdr-app", "claude-sessions.tsv"), o.modes);
  }
  let hh!: H;
  const sent: any[] = [];
  const { h } = await actionHost({
    fx, features: [forkFeatureWith({ waitMs: o.waitMs ?? 2000, promptWaitMs: 5 })],
    scripts: { "terminal.run": forkRun(() => hh, labelAfterMs), "terminal.send": (p: any) => { sent.push(p); return {}; } },
  });
  hh = h;
  return { h, fx, sent };
}

describe("POST /api/actions/fork", () => {
  it("is declared in the snapshot's actions", async () => {
    const { h } = await setup(null);
    expect((await h.get("/api/data/snapshot")).json.actions).toEqual(["fork"]);
  });

  it("forks as a tab of the parent's space, named after the parent's tab, in the parent's folder, and answers {terminal, session, space}", async () => {
    const { h, fx, sent } = await setup(30, { modes: `${TRANSCRIPT_PARENT}\tbare\n` });
    const r = await h.post("/api/actions/fork", { requestId: "1", address: "t3", message: "try the other approach" });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ terminal: "t20", space: "s2" });
    const child = r.json.session as string;
    expect(child).toMatch(/^[0-9a-f-]{36}$/);
    const [p] = h.core.callsOf("terminal.run");
    const argv = p.argv.slice(4) as string[];
    // modes say "bare": no kv wrapper, the message rides as an argument, the new session id is ours.
    expect(argv).toEqual(expect.arrayContaining(["claude", "--resume", TRANSCRIPT_PARENT, "--fork-session", "--session-id", child, "try the other approach"]));
    expect(argv).not.toContain("kv");
    expect(argv).toContain(`HERDR_FORKED_FROM=${TRANSCRIPT_PARENT}`);
    expect(p).toMatchObject({ keep: true, cwd: join(fx.home, "app"), labels: { "herdr.space": "s2", "herdr.tab.name": "main ⑂", "herdr.seen": "0" } });
    expect(p.labels["herdr.tab"]).toMatch(/^m/);
    for (const k of ["herdr.fresh", "herdr.placed", "herdr.space.name", "herdr.space.parent"]) expect(p.labels).not.toHaveProperty(k);
    expect(p).not.toHaveProperty("on");
    expect(sent).toEqual([]);
    expect(h.core.callsOf("doc.set")).toEqual([]);
  });

  it("a sidekick fork (no mode recorded) gets its message typed in after the label shows, not as an argument", async () => {
    const { h, sent } = await setup(30);
    const r = await h.post("/api/actions/fork", { requestId: "1", address: "t3", message: "go on" });
    expect(r.status).toBe(200);
    const argv = h.core.callsOf("terminal.run")[0].argv.slice(4) as string[];
    expect(argv).toEqual(expect.arrayContaining(["kv", "--ai", "--"]));
    expect(argv).not.toContain("go on");
    expect(sent).toEqual([{ terminal: "t20", text: "go on" }]);
  });

  it("a numbered parent tab gets the plain fork name", async () => {
    const { h } = await setup(10);
    // t4 is in tab "7" and has no transcript; give it one.
    const t4 = h.fake.find("t4")!;
    t4.labels["claude.transcript"] = `/x/projects/-app/${TRANSCRIPT_PARENT}.jsonl`;
    h.fake.event("labels", "t4", { labels: t4.labels, record: h.fake.record(t4) });
    await waitFor(() => h.host.core.lines?.live().find((t) => t.address === "t4")?.labels?.["claude.transcript"]);
    expect((await h.post("/api/actions/fork", { requestId: "1", address: "t4" })).status).toBe(200);
    expect(h.core.callsOf("terminal.run")[0].labels["herdr.tab.name"]).toBe("⑂ fork");
  });

  it("409 'No Claude chat to fork here' without a transcript; nothing starts", async () => {
    const { h } = await setup(null);
    const r = await h.post("/api/actions/fork", { requestId: "1", address: "t4" });
    expect(r).toMatchObject({ status: 409, json: { error: "No Claude chat to fork here" } });
    expect(h.core.callsOf("terminal.run")).toEqual([]);
  });

  it("504 when no terminal shows the fork's transcript in time, naming the terminal that was started, and no message is sent", async () => {
    const { h, sent } = await setup(null, { waitMs: 150 });
    const r = await h.post("/api/actions/fork", { requestId: "1", address: "t3", message: "hello" });
    expect(r).toMatchObject({ status: 504, json: { error: "The fork did not start within 30 s: its message was not sent", terminal: "t20" } });
    expect(sent).toEqual([]);
  });

  it("a retried requestId runs once; a timed-out one runs again", async () => {
    const ok = await setup(10);
    const body = { requestId: "same", address: "t3" };
    const a = await ok.h.post("/api/actions/fork", body);
    expect((await ok.h.post("/api/actions/fork", body)).json).toEqual(a.json);
    expect(ok.h.core.callsOf("terminal.run")).toHaveLength(1);
    const slow = await setup(null, { waitMs: 80 });
    expect((await slow.h.post("/api/actions/fork", body)).status).toBe(504);
    expect((await slow.h.post("/api/actions/fork", body)).status).toBe(504);
    expect(slow.h.core.callsOf("terminal.run")).toHaveLength(2);
  });

  it("is tab-only and for this computer: unknown fields (split, argv) are 400, a remote terminal is 400, an unknown one 404", async () => {
    const { h } = await setup(null);
    expect((await h.post("/api/actions/fork", { requestId: "1", address: "t3", split: "right" })).status).toBe(400);
    expect((await h.post("/api/actions/fork", { requestId: "2", address: "t3", argv: ["x"] })).json.error).toBe('Unknown field "argv".');
    expect((await h.post("/api/actions/fork", { requestId: "3", machine: "devbox", address: "devbox/t8" })).status).toBe(400);
    expect((await h.post("/api/actions/fork", { requestId: "4", address: "t77" })).status).toBe(404);
    expect(h.core.callsOf("terminal.run")).toEqual([]);
  });
});
