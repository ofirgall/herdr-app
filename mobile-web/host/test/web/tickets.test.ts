import { describe, expect, it } from "vitest";
import { TICKET_TTL_MS, GRANT_TTL_MS } from "../../src/web/grants.ts";
import { rawRequest, startUpstream, webHarness } from "./helpers.ts";

const redeem = (h: Awaited<ReturnType<typeof webHarness>>, ticketUrl: string) => rawRequest(h.web.proxy.port, new URL(ticketUrl).pathname + new URL(ticketUrl).search);

describe("POST /api/web/open", () => {
  it("needs a device token", async () => {
    const h = await webHarness({ urls: ["http://localhost:5174/"] });
    const r = await fetch(`${h.base}/api/web/open`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ machine: "mac", url: "http://localhost:5174/" }) });
    expect(r.status).toBe(401);
    const bad = await fetch(`${h.base}/api/web`, { headers: { Authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
  });

  it("answers 400 for a bad body or url", async () => {
    const h = await webHarness({ urls: ["http://localhost:5174/"] });
    const { token } = h.addDevice();
    for (const body of [{}, { machine: "mac" }, { url: "http://localhost:1/" }, { machine: "mac", url: 5 }, { machine: "", url: "http://localhost:1/" }, { machine: "mac", url: "not a url" }]) {
      const r = await fetch(`${h.base}/api/web/open`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(typeof (await r.json()).error).toBe("string");
    }
  });

  it("answers 403 for a port or url the layout does not name, and for non-localhost hosts", async () => {
    const h = await webHarness({ urls: ["http://localhost:5174/", "http://example.com/doc", "file:///tmp/a.html", "http://192.168.1.5:3000/"] });
    const { token } = h.addDevice();
    const cases: [string, string][] = [
      ["mac", "http://localhost:22/"], // a port that no web pane names
      ["mac", "http://localhost:5175/"],
      ["mac", "http://localhost:5174/other"], // another path is another page
      ["mac", "http://example.com/doc"], // named in the layout, but not localhost
      ["mac", "http://192.168.1.5:3000/"],
      ["mac", "file:///tmp/a.html"],
      ["unknown-box", "http://localhost:5174/"], // a machine the core does not list
    ];
    for (const [machine, url] of cases) {
      const r = await h.open(token, machine, url);
      expect(r.status, url).toBe(403);
      expect(typeof r.body.error).toBe("string");
    }
    expect(h.web.grants.size).toEqual({ tickets: 0, grants: 0 });
  });

  it("accepts localhost, 127.0.0.1 and [::1] urls that the layout names", async () => {
    const urls = ["http://localhost:5174/d/notes", "http://127.0.0.1:5175/", "http://[::1]:5176/x?y=1"];
    const h = await webHarness({ urls });
    const { token } = h.addDevice();
    for (const u of urls) expect((await h.open(token, "mac", u)).status, u).toBe(200);
    // The same page spelled another way is still that page.
    expect((await h.open(token, "mac", "http://127.0.0.1:5175")).status).toBe(200);
  });

  it("finds web panes in splits, stacks and floating blocks", async () => {
    const nested = { spaces: [{ id: "s", tabs: [{ id: "t", root: { type: "row", children: [
      { type: "stack", children: [{ type: "block", content: { terminal: "t1" } }, { type: "block", content: { mod: "@web", props: { url: "http://localhost:3001/" } } }] },
      { type: "block", content: { terminal: "t2" }, floating: [{ type: "block", content: { mod: "@web", props: { url: "http://localhost:3002/" } } }] },
    ] } }] }] };
    const h = await webHarness({ readLayout: async () => nested });
    const { token } = h.addDevice();
    expect((await h.open(token, "mac", "http://localhost:3001/")).status).toBe(200);
    expect((await h.open(token, "mac", "http://localhost:3002/")).status).toBe(200);
    expect((await h.open(token, "mac", "http://localhost:3003/")).status).toBe(403);
  });

  it("answers 409 when the web origin is unavailable, and GET /api/web says so", async () => {
    const h = await webHarness({ urls: ["http://localhost:5174/"], publicOrigin: null });
    const { token } = h.addDevice();
    const r = await h.open(token, "mac", "http://localhost:5174/");
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("unavailable");
    const info = await (await fetch(`${h.base}/api/web`, { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(info).toMatchObject({ available: false, origin: null });
    expect(typeof info.reason).toBe("string");
  });

  it("a published host that never heard of the web origin says to restart; set-web makes it available", async () => {
    const h = await webHarness({ urls: ["http://localhost:5174/"], published: true });
    const { token } = h.addDevice();
    expect((await h.open(token, "mac", "http://localhost:5174/")).status).toBe(409);
    expect(h.web.info().reason).toContain("herdr-mobile start");
    const { controlCall } = await import("../../src/control.ts");
    await controlCall(h.host.control.socketPath, "set-web", { origin: "https://mac.tail1234.ts.net:8444" }, {});
    const r = await h.open(token, "mac", "http://localhost:5174/");
    expect(r.status).toBe(200);
    expect(r.body.url.startsWith("https://mac.tail1234.ts.net:8444/__herdr/open?t=")).toBe(true);
    await controlCall(h.host.control.socketPath, "set-web", { origin: null, reason: "https port 8444 already serves a proxy to http://127.0.0.1:9" }, {});
    const off = await h.open(token, "mac", "http://localhost:5174/");
    expect(off.status).toBe(409);
    expect(off.body.error).toContain("8444");
  });

  it("GET /api/web: available with the origin; plain runs use the local listener", async () => {
    const h = await webHarness({ urls: [] });
    const { token } = h.addDevice();
    const info = await (await fetch(`${h.base}/api/web`, { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(info).toEqual({ available: true, origin: `http://127.0.0.1:${h.web.proxy.port}` });
    expect(await h.host.statusObject()).toMatchObject({ web: { available: true, origin: info.origin, listenPort: h.web.proxy.port } });
  });

  it("answers 502 when herdr-core is down", async () => {
    const h = await webHarness({ urls: ["http://localhost:5174/"], readLayout: async () => { throw new Error("not connected"); } });
    const { token } = h.addDevice();
    const r = await h.open(token, "mac", "http://localhost:5174/");
    expect(r.status).toBe(502);
  });
});

describe("tickets and grants", () => {
  it("a ticket works once; the second redeem is 401 and sets no cookie", async () => {
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/`;
    const h = await webHarness({ urls: [url] });
    const { token } = h.addDevice();
    const { body } = await h.open(token, "mac", url);
    const first = await redeem(h, body.url);
    expect(first.status).toBe(302);
    const second = await redeem(h, body.url);
    expect(second.status).toBe(401);
    expect(second.headers["set-cookie"]).toBeUndefined();
    expect(up.seen).toEqual([]);
  });

  it("a ticket expires after 60 s", async () => {
    let now = 1_000_000;
    const h = await webHarness({ urls: ["http://localhost:5174/"], now: () => now });
    const { token } = h.addDevice();
    const { body } = await h.open(token, "mac", "http://localhost:5174/");
    now += TICKET_TTL_MS - 1;
    const early = await h.open(token, "mac", "http://localhost:5174/");
    expect((await redeem(h, early.body.url)).status).toBe(302);
    now += 2;
    expect((await redeem(h, body.url)).status).toBe(401);
  });

  it("a grant lasts 12 hours, then 401", async () => {
    let now = 1_000_000;
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/`;
    const h = await webHarness({ urls: [url], now: () => now });
    const { token } = h.addDevice();
    const cookie = await h.grant(token, "mac", url);
    const get = () => rawRequest(h.web.proxy.port, "/", { Cookie: `herdr-web=${cookie}` });
    now += GRANT_TTL_MS - 1000;
    expect((await get()).status).toBe(200);
    now += 2000;
    expect((await get()).status).toBe(401);
  });

  it("no cookie, a wrong cookie, a ticket as a cookie, and a malformed ticket all get 401", async () => {
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/`;
    const h = await webHarness({ urls: [url] });
    const { token } = h.addDevice();
    const { body } = await h.open(token, "mac", url);
    const t = new URL(body.url).searchParams.get("t")!;
    const port = h.web.proxy.port;
    expect((await rawRequest(port, "/")).status).toBe(401);
    expect((await rawRequest(port, "/", { Cookie: "herdr-web=nope" })).status).toBe(401);
    expect((await rawRequest(port, "/", { Cookie: `herdr-web=${t}` })).status).toBe(401); // a ticket is not a grant
    expect((await rawRequest(port, "/__herdr/open?t=")).status).toBe(401);
    expect((await rawRequest(port, "/__herdr/open")).status).toBe(401);
    expect(up.seen).toEqual([]);
  });

  it("the redirect only goes to a path on the web origin", async () => {
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/`;
    const h = await webHarness({ urls: [url] });
    const { token } = h.addDevice();
    for (const to of ["//evil.example/x", "https://evil.example/", "/\\evil.example", "relative"]) {
      const { body } = await h.open(token, "mac", url);
      const t = new URL(body.url).searchParams.get("t")!;
      const r = await rawRequest(h.web.proxy.port, `/__herdr/open?t=${t}&to=${encodeURIComponent(to)}`);
      expect(r.headers.location, to).toBe("/");
    }
  });
});
