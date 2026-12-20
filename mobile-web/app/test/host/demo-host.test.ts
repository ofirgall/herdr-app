// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { demoHostFetch } from "../../src/demo/host";
import { demoRoutes, handleDemoRoute, reply } from "../../src/demo/host-routes";

const auth = { authorization: "Bearer demo-x" };
const host = (o: { dataDown?: boolean } = {}) => demoHostFetch({ machines: () => [], excluded: () => [], ...o });

describe("demo host data", () => {
  it("serves the snapshot and a stream that begins with it", async () => {
    const f = host();
    const s = await f("/api/data/snapshot", { headers: auth });
    expect(s.status).toBe(200);
    expect((await s.json()).actions).toContain("resume");
    const e = await f("/api/data/events", { headers: auth });
    const reader = e.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first.startsWith("event: snapshot\ndata: ")).toBe(true);
    await reader.cancel();
  });

  it("?datadown: every data route answers 404, the rest still works", async () => {
    const f = host({ dataDown: true });
    for (const p of ["/api/data/snapshot", "/api/data/events", "/api/agents/vps/t1/peek", "/api/chats", "/api/actions/fork", "/api/new-space/options"]) {
      expect((await f(p, { headers: auth })).status, p).toBe(404);
    }
    expect((await f("/api/push/prefs", { headers: auth })).status).toBe(200);
  });

  it("the demo route registry answers its routes and leaves unknown ones to the host", async () => {
    expect(Array.isArray(demoRoutes)).toBe(true);
    expect(await handleDemoRoute({ method: "GET", path: "/api/nothing", url: new URL("http://x/api/nothing"), body: {} })).toBeUndefined();
    expect(reply(200, { ok: true }).status).toBe(200);
    expect(demoRoutes.length).toBeGreaterThan(0);
    expect((await host()("/api/nothing", { headers: auth })).status).toBe(404);
  });

  // The demo conversation's agents (subagent-view 7.3). The demo state is the module's, so the Stop case runs last.
  describe("the demo conversation's agents", () => {
    const get = async (p: string) => { const r = await host()(`/api/mdp/vps/t1/${p}`, { headers: auth }); return { r, body: await r.json() }; };

    it("the index says how many agents there are, and agents lists them with their summaries", async () => {
      const { body: idx } = await get("index");
      expect(idx.agents).toEqual({ total: 2, running: 1 });
      const { r, body } = await get("agents");
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-cache");
      expect(body.agents.map((a: { id: string; status: string; turn: number }) => [a.id, a.status, a.turn])).toEqual([["a-demo-audit", "completed", 1], ["a-demo-explore", "running", 2]]);
      expect(body.agents[1]).toMatchObject({ kind: "subagent", background: false, runs: 1, sealed: false, live: { k: 1 } });
      expect(body.agents[0]).toMatchObject({ background: true, runs: 2, sealed: true, edits: 2, durationMs: 250_000 });
    });

    it("a/<id> answers the summary and the run list; a run answers as a turn, immutable only when sealed with a rev", async () => {
      const { r, body } = await get("a/a-demo-audit");
      expect(r.status).toBe(200);
      expect(body.runList.map((x: { n: number; sealed: boolean }) => [x.n, x.sealed])).toEqual([[1, true], [2, true]]);
      expect((await get("a/a-demo-audit?rev=5")).r.headers.get("cache-control")).toContain("immutable");
      const run = await get("a/a-demo-audit/r/2?rev=5");
      expect(run.body).toMatchObject({ n: 2, sealed: true, items: [{ kind: "text" }] });
      expect(run.r.headers.get("cache-control")).toContain("immutable");
      const live = await get("a/a-demo-explore/r/1");
      expect(live.body.sealed).toBe(false);
      expect(live.r.headers.get("cache-control")).toBe("no-store");
      expect((await get("a/nobody")).r.status).toBe(404);
      expect((await get("a/a-demo-audit/r/3")).r.status).toBe(404);
    });

    it("the event stream starts with the agents and no id, and Stop ends the running agent, sends its summary and counts it", async () => {
      const f = host();
      const e = await f("/api/mdp/vps/t1/events", { headers: auth });
      const reader = e.body!.getReader();
      const dec = new TextDecoder();
      let text = "";
      const until = async (needle: string) => { for (let i = 0; i < 100 && !text.includes(needle); i++) { const { value } = await reader.read(); if (value) text += dec.decode(value); } expect(text).toContain(needle); };
      await until("event: agents");
      expect(text).toContain('event: agents\ndata: {"agents":[');
      expect(text).not.toContain("id:");
      const stop = (id: string) => f(`/api/mdp/vps/t1/agents/${id}/stop`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "{}" });
      expect((await (await stop("a-demo-explore")).json())).toEqual({ result: "stopped" });
      await until('"status":"stopped"');
      expect(text).toContain("event: agent\ndata: {\"id\":\"a-demo-explore\"");
      expect(text).not.toContain("id: ");
      await reader.cancel();
      expect((await stop("a-demo-explore")).status).toBe(200);
      expect(await (await stop("a-demo-explore")).json()).toEqual({ result: "not-running" });
      expect((await (await stop("a-demo-audit")).json())).toEqual({ result: "not-running" });
      expect((await stop("nobody")).status).toBe(404);
      expect((await get("index")).body.agents).toEqual({ total: 2, running: 0 });
      expect((await get("a/a-demo-explore")).body).toMatchObject({ status: "stopped", sealed: true });
    });
  });
});
