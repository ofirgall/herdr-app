// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { demoHostFetch } from "../../src/demo/host";

const auth = { authorization: "Bearer demo-x" };
const host = demoHostFetch({ machines: () => [], excluded: () => [] });
const get = async (p: string) => host(p, { headers: auth });

describe("demo chats", () => {
  it("vps answers after 2 s with 3 agents and 2 accounts among its chats; mac has no fr", async () => {
    const t0 = Date.now();
    const vps = await (await get("/api/chats?machine=vps")).json();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1900);
    expect(new Set(vps.sessions.map((s: any) => s.agent)).size).toBe(3);
    expect(new Set(vps.sessions.map((s: any) => s.account)).size).toBe(2);
    expect(vps.sessions.every((s: any) => s.machine === "vps")).toBe(true);
    const mac = await get("/api/chats?machine=mac");
    expect(mac.status).toBe(503);
    expect((await mac.json())).toMatchObject({ unavailable: "fr", machine: "mac" });
  });

  it("a query filters, adds snippets and previews give turns; resume answers a terminal, focus for an open chat and fr's error", async () => {
    const found = await (await get("/api/chats?machine=studio&q=pairing&agent=claude")).json();
    expect(found.sessions.map((s: any) => s.id)).toEqual(["c-pair-1"]);
    expect(found.sessions[0].snippet).toContain("pairing");
    const p = await (await get("/api/chats/studio/c-pair-1")).json();
    expect(p.turns.some((t: any) => t.role === "user")).toBe(true);
    const post = (id: string) => host("/api/actions/resume", { method: "POST", headers: auth, body: JSON.stringify({ requestId: "r1", machine: "studio", id }) });
    expect(await (await post("c-pair-1")).json()).toMatchObject({ machine: "studio", terminal: expect.any(String) });
    expect(await (await post("c-open-1")).json()).toEqual({ machine: "studio", focus: "t12" });
    const err = await post("c-notes-1");
    expect(err.status).toBe(409);
    expect((await err.json()).error).toBe("fr has no resume command for pi");
  });
});
