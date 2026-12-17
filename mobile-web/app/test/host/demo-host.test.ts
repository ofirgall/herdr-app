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

  it("the route registry answers what a handler claims and leaves the rest", async () => {
    expect(Array.isArray(demoRoutes)).toBe(true);
    expect(Array.isArray(demoRoutes)).toBe(true);
    expect(await handleDemoRoute({ method: "GET", path: "/api/nothing", url: new URL("http://x/api/nothing"), body: {} })).toBeUndefined();
    expect(reply(200, { ok: true }).status).toBe(200);
    expect(demoRoutes.length).toBeGreaterThan(0);
    expect((await host()("/api/nothing", { headers: auth })).status).toBe(404);
  });

});
