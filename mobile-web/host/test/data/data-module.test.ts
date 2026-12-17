import { describe, expect, it } from "vitest";
import { dataOf } from "../../src/data/index.ts";
import { features } from "../../src/data/features.ts";
import { modules } from "../../src/modules/index.ts";
import { dataModule } from "../../src/data/index.ts";
import { emptyMachine } from "../helpers.ts";
import { dataHost, execScript } from "./helpers.ts";

const TOOLS = { "git --version": "git version 2.43.0", "gh --version": "gh version 2.45.0", "gh auth status": "", "ez --version": "ez 1.5.0", "fr --version": "fr 2.20.0" };
const machine = () => ({ ...emptyMachine(), remotes: [{ name: "devbox", state: "connected", installed: [] as string[], spaces: [] as never[] }] });

describe("data module", () => {
  it("is in the module list, and features.ts exports an array of functions", () => {
    expect(modules).toContain(dataModule);
    expect(Array.isArray(features)).toBe(true);
  });

  it("requires a device token on the snapshot and the stream, and runs no command without one", async () => {
    const h = await dataHost({ runner: TOOLS });
    expect((await h.get("/api/data/snapshot", null)).status).toBe(401);
    expect((await h.get("/api/data/snapshot", "nope")).status).toBe(401);
    expect((await h.get("/api/data/events", null)).status).toBe(401);
    expect(h.runner.calls).toEqual([]);
  });

  it("snapshot has seq, machine, tools (with shared detection), machineTools and the actions features registered", async () => {
    const h = await dataHost({
      machine: machine(), runner: TOOLS, scripts: { "machine.exec": execScript({ "on:devbox /home/dev/.cargo/bin/fr --version": "fr 2.20.0" }) },
      features: [(ctx) => { ctx.addAction("new-space"); ctx.addAction("agent"); ctx.addAction("agent"); }],
    });
    const { status, json } = await h.get("/api/data/snapshot");
    expect(status).toBe(200);
    expect(json).toMatchObject({
      machine: "testbox", actions: ["new-space", "agent"],
      tools: { ez: { ok: true, state: "available" }, fr: { ok: true }, gh: { ok: true }, git: { ok: true } },
      machineTools: { testbox: { reachable: true }, devbox: { reachable: true } },
      agents: {}, places: {}, jobs: [], creates: [], watches: [],
    });
    expect(typeof json.seq).toBe("number");
  });

  it("with no feature the actions list is empty (no hand list)", async () => {
    const h = await dataHost({ runner: TOOLS, features: [] });
    expect((await h.get("/api/data/snapshot")).json.actions).toEqual([]);
  });

  it("a feature gets host, hub, exec, tools and device-authenticated routes", async () => {
    const h = await dataHost({
      runner: TOOLS,
      features: [(ctx) => {
        expect(ctx.host).toBeTruthy();
        ctx.addRoute("GET", "/api/data/hello", () => ({ hi: ctx.exec.thisMachine }));
      }],
    });
    expect((await h.get("/api/data/hello", null)).status).toBe(401);
    expect((await h.get("/api/data/hello")).json).toEqual({ hi: "testbox" });
    expect(dataOf(h.host)!.routes).toEqual(expect.arrayContaining(["GET /api/data/snapshot", "GET /api/data/events", "GET /api/data/hello"]));
  });

  it("the stream starts with the snapshot, then a tools event, then hub changes with increasing seq", async () => {
    const h = await dataHost({ runner: TOOLS });
    const s = await h.stream("/api/data/events");
    const [snap] = await s.next();
    expect(snap!.event).toBe("snapshot");
    h.data.hub.publish("agent", "testbox/t1", { title: "x" });
    const rest = await s.next(2);
    expect(rest.map((e) => e.event).sort()).toEqual(["agent", "tools"]);
    const seqs = [snap!.data.seq, ...rest.map((e) => e.data.seq)];
    expect(Math.max(...seqs)).toBeGreaterThan(snap!.data.seq);
    // a second stream starts with a full snapshot that includes the agent
    const s2 = await h.stream("/api/data/events");
    const [snap2] = await s2.next();
    expect(snap2!.data.agents["testbox/t1"]).toEqual({ title: "x" });
  });

  it("answers the status provider", async () => {
    const h = await dataHost({ runner: TOOLS });
    const st = await h.host.statusObject();
    expect(st).toMatchObject({ dataStreams: 0, dataActive: false });
  });

  it("stays under 1 MiB with 500 fake agents", async () => {
    const h = await dataHost({ runner: TOOLS });
    for (let i = 0; i < 500; i++) {
      h.data.hub.publish("agent", `testbox/t${i}`, {
        title: `Agent ${i} working on a task`, model: "claude-opus-5", context: { used: 1234, max: 200000 }, branch: "feat/some-branch", folder: `/Users/me/work/project-${i}`,
        subagents: [{ id: "a1", name: "explore", state: "running" }], shells: [], lineage: { forks: 1 },
      });
    }
    const r = await fetch(`${h.base}/api/data/snapshot`, { headers: { Authorization: `Bearer ${h.token}` } });
    const text = await r.text();
    expect(Object.keys(JSON.parse(text).agents)).toHaveLength(500);
    expect(Buffer.byteLength(text)).toBeLessThan(1024 * 1024);
  });
});
