import { describe, expect, it } from "vitest";
import { agentFeature } from "../../../src/data/actions/agent.ts";
import { actionHost } from "./fixture.ts";

const run = (h: Awaited<ReturnType<typeof actionHost>>["h"]) => h.core.callsOf("terminal.run");

describe("POST /api/actions/agent", () => {
  it("is declared in the snapshot's actions", async () => {
    const { h } = await actionHost({ features: [agentFeature] });
    expect((await h.get("/api/data/snapshot")).json.actions).toEqual(["agent"]);
  });

  it("starts the default tile with the task in the space's folder, as a new tab of the terminal's space", async () => {
    const { h, fx } = await actionHost({ features: [agentFeature], settings: { on_new_space: "claude" } });
    const r = await h.post("/api/actions/agent", { requestId: "1", machine: "testbox", address: "t4", tile: "default", task: "fix the login test" });
    expect(r).toMatchObject({ status: 200, json: { terminal: "t20", space: "s2" } });
    const [p] = run(h);
    expect(p.argv.slice(4)).toEqual(["claude", "fix the login test"]);
    expect(p).toMatchObject({ keep: true, cwd: `${fx.home}/app`, labels: { "herdr.space": "s2", "herdr.seen": "0" } });
    expect(p).not.toHaveProperty("on");
    expect(p.labels["herdr.tab"]).toMatch(/^m/);
    for (const k of ["herdr.fresh", "herdr.placed", "herdr.tab.name", "herdr.space.name", "herdr.space.parent"]) expect(p.labels).not.toHaveProperty(k);
  });

  it("without on_new_space the first agent is the default tile; a plain terminal tile takes no task", async () => {
    const { h } = await actionHost({ features: [agentFeature] });
    const ok = await h.post("/api/actions/agent", { requestId: "1", address: "t3", tile: "claude", task: "hi" });
    expect(ok.status).toBe(200);
    expect(run(h)[0].argv.slice(4)).toEqual(["claude", "hi"]);
    const bad = await h.post("/api/actions/agent", { requestId: "2", address: "t3", tile: "terminal", task: "hi" });
    expect(bad).toMatchObject({ status: 400, json: { error: "This choice can't take a first message. Pick an agent, or clear the message." } });
    expect((await h.post("/api/actions/agent", { requestId: "3", address: "t3", tile: "nope" })).status).toBe(400);
    expect(run(h)).toHaveLength(1);
  });

  it("takes the space id from the terminal's herdr.space label, else from the pane showing it in the layout", async () => {
    const { h, fx } = await actionHost({ features: [agentFeature] });
    // t5 carries herdr.space=s3 (and the layout agrees); t3 has no label: the layout says s2.
    expect((await h.post("/api/actions/agent", { requestId: "1", address: "t5", tile: "claude" })).json.space).toBe("s3");
    expect((await h.post("/api/actions/agent", { requestId: "2", address: "t3", tile: "claude" })).json.space).toBe("s2");
    const [a, b] = run(h);
    expect(a.labels["herdr.space"]).toBe("s3");
    expect(a.cwd).toBe(`${fx.home}/other`);
    expect(b.labels["herdr.space"]).toBe("s2");
  });

  it("a label wins over the layout even when the layout has no such space (cwd from the terminal)", async () => {
    const fx = (await import("./fixture.ts")).fixture();
    fx.machine.terminals.find((t) => t.address === "t4")!.labels["herdr.space"] = "m-elsewhere";
    const { h } = await actionHost({ features: [agentFeature], fx });
    const r = await h.post("/api/actions/agent", { requestId: "1", address: "t4", tile: "claude" });
    expect(r.json.space).toBe("m-elsewhere");
    expect(run(h)[0].cwd).toBe(`${fx.home}/app`);
  });

  it("an unknown address is a 404 and starts nothing", async () => {
    const { h } = await actionHost({ features: [agentFeature] });
    const r = await h.post("/api/actions/agent", { requestId: "1", address: "t99", tile: "claude" });
    expect(r).toMatchObject({ status: 404, json: { error: "No terminal t99" } });
    expect(run(h)).toEqual([]);
  });

  it("a remote machine's terminal starts there, in its own layout's space", async () => {
    const { h } = await actionHost({ features: [agentFeature] });
    const r = await h.post("/api/actions/agent", { requestId: "1", machine: "devbox", address: "devbox/t8", tile: "claude", task: "go" });
    expect(r).toMatchObject({ status: 200, json: { terminal: "devbox/t20", space: "r1" } });
    expect(run(h)[0]).toMatchObject({ on: "devbox", cwd: "/home/dev/code", labels: { "herdr.space": "r1" } });
    expect((await h.post("/api/actions/agent", { requestId: "2", machine: "nowhere", address: "t1", tile: "claude" })).status).toBe(404);
  });

  it("rejects unknown fields (400) and runs a retried requestId once; never writes a document or asks for focus", async () => {
    const { h } = await actionHost({ features: [agentFeature] });
    expect((await h.post("/api/actions/agent", { requestId: "1", address: "t3", tile: "claude", argv: ["x"] })).status).toBe(400);
    const body = { requestId: "same", address: "t3", tile: "claude" };
    const a = await h.post("/api/actions/agent", body);
    expect((await h.post("/api/actions/agent", body)).json).toEqual(a.json);
    expect(run(h)).toHaveLength(1);
    expect(h.core.calls.map((c) => c.method)).not.toContain("doc.set");
    expect((await h.post("/api/actions/agent", body, null)).status).toBe(401);
  });
});
