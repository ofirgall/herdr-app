import { createServer, type Server } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { Http } from "../src/http.ts";
import { HttpError, reply } from "../src/router.ts";
import { cacheControl } from "../src/static.ts";
import { makeDist } from "./helpers.ts";

let http: Http;
let base: string;
const extra: Server[] = [];

beforeEach(async () => {
  http = new Http({ dist: makeDist(), port: 0, bodyLimit: 1024, log: () => {} });
  await http.listen();
  base = `http://127.0.0.1:${http.port}`;
});
afterEach(async () => {
  await http.close();
  for (const s of extra.splice(0)) s.close();
});

describe("static files", () => {
  it.each([
    ["/", "text/html; charset=utf-8"],
    ["/sw.js", "text/javascript; charset=utf-8"],
    ["/manifest.webmanifest", "application/manifest+json; charset=utf-8"],
    ["/assets/index-abc123.js", "text/javascript; charset=utf-8"],
    ["/assets/index-abc123.css", "text/css; charset=utf-8"],
    ["/icon.svg", "image/svg+xml"],
    ["/icon-192.png", "image/png"],
    ["/assets/font-abc123.woff2", "font/woff2"],
  ])("%s has the right MIME", async (path, type) => {
    const r = await fetch(base + path);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe(type);
  });

  it("caches the shell never and hashed assets for a year", async () => {
    for (const p of ["/", "/index.html", "/sw.js", "/manifest.webmanifest"]) {
      expect((await fetch(base + p)).headers.get("cache-control")).toBe("no-cache");
    }
    // the app compares its build with this file to offer an update
    expect(cacheControl("/version.json")).toBe("no-cache");
    expect((await fetch(base + "/assets/index-abc123.js")).headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect((await fetch(base + "/icon-192.png")).headers.get("cache-control")).toBe("public, max-age=86400");
  });

  it("falls back to index.html for extension-less unknown paths", async () => {
    const r = await fetch(base + "/some/deep/link");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("<title>app</title>");
    expect(r.headers.get("cache-control")).toBe("no-cache");
  });

  it("404s for a missing file with an extension, and for a missing asset", async () => {
    expect((await fetch(base + "/nope.js")).status).toBe(404);
    expect((await fetch(base + "/assets/gone-123.js")).status).toBe(404);
  });

  it("does not serve outside dist", async () => {
    const r = await fetch(base + "/..%2f..%2fpackage.json");
    expect([200, 404]).toContain(r.status);
    if (r.status === 200) expect(r.headers.get("content-type")).toContain("text/html");
    expect((await fetch(base + "/%2e%2e/%2e%2e/package.json")).status).toBe(404);
  });

  it("HEAD works and POST is refused", async () => {
    const h = await fetch(base + "/sw.js", { method: "HEAD" });
    expect(h.status).toBe(200);
    expect(await h.text()).toBe("");
    expect((await fetch(base + "/", { method: "POST" })).status).toBe(405);
  });
});

describe("api", () => {
  it("/api/health is open", async () => {
    const r = await fetch(base + "/api/health");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("unknown /api routes are 404 JSON, never the app", async () => {
    const r = await fetch(base + "/api/nothing");
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "not found" });
    expect((await fetch(base + "/api")).status).toBe(404);
  });

  it("a wrong method on a known path is 405 with Allow", async () => {
    const r = await fetch(base + "/api/health", { method: "POST" });
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("GET");
  });

  it("device routes need a valid bearer token (default auth is device)", async () => {
    http.router.add("GET", "/api/me", (req) => ({ id: req.device!.id }));
    http.setAuthenticator((t) => (t === "good" ? { id: "d1", name: "phone" } : null));
    expect((await fetch(base + "/api/me")).status).toBe(401);
    const bad = await fetch(base + "/api/me", { headers: { Authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toBe("Bearer");
    expect((await fetch(base + "/api/me", { headers: { Authorization: "Basic good" } })).status).toBe(401);
    const ok = await fetch(base + "/api/me", { headers: { Authorization: "Bearer good" } });
    expect(await ok.json()).toEqual({ id: "d1" });
  });

  it("the stub authenticator rejects everything, and a throwing one is a 401", async () => {
    http.router.add("GET", "/api/x", () => 1);
    expect((await fetch(base + "/api/x", { headers: { Authorization: "Bearer anything" } })).status).toBe(401);
    http.setAuthenticator(() => { throw new Error("boom"); });
    expect((await fetch(base + "/api/x", { headers: { Authorization: "Bearer anything" } })).status).toBe(401);
  });

  it("open routes need no token, get params, query and a parsed body", async () => {
    http.router.add("POST", "/api/pair/:id", (req) => ({ id: req.params.id, q: req.query.get("a"), body: req.body }), { auth: "open" });
    const r = await fetch(base + "/api/pair/a%20b?a=1", { method: "POST", body: JSON.stringify({ k: 2 }), headers: { "content-type": "application/json" } });
    expect(await r.json()).toEqual({ id: "a b", q: "1", body: { k: 2 } });
  });

  it("handlers choose statuses with reply() and HttpError", async () => {
    http.router.add("POST", "/api/made", () => reply(201, { ok: 1 }), { auth: "open" });
    http.router.add("GET", "/api/none", () => reply(204), { auth: "open" });
    http.router.add("GET", "/api/teapot", () => { throw new HttpError(418, "short and stout"); }, { auth: "open" });
    http.router.add("GET", "/api/crash", () => { throw new Error("secret detail"); }, { auth: "open" });
    expect((await fetch(base + "/api/made", { method: "POST" })).status).toBe(201);
    expect((await fetch(base + "/api/none")).status).toBe(204);
    const t = await fetch(base + "/api/teapot");
    expect([t.status, await t.json()]).toEqual([418, { error: "short and stout" }]);
    const c = await fetch(base + "/api/crash");
    expect(c.status).toBe(500);
    expect(await c.text()).not.toContain("secret");
  });

  it("limits the body size and rejects bad JSON", async () => {
    http.router.add("POST", "/api/in", (req) => req.body, { auth: "open" });
    const big = await fetch(base + "/api/in", { method: "POST", body: JSON.stringify({ x: "a".repeat(2000) }) });
    expect(big.status).toBe(413);
    const bad = await fetch(base + "/api/in", { method: "POST", body: "{nope" });
    expect(bad.status).toBe(400);
    const ok = await fetch(base + "/api/in", { method: "POST", body: JSON.stringify({ x: 1 }) });
    expect(await ok.json()).toEqual({ x: 1 });
  });
});

function wsStatus(url: string, protocols: string[]): Promise<number | "open"> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, protocols);
    ws.on("unexpected-response", (_req, res) => { resolve(res.statusCode ?? 0); ws.terminate(); });
    ws.on("open", () => { resolve("open"); ws.close(); });
    ws.on("error", () => {});
  });
}

describe("relay at /ssh", () => {
  it("is mounted: no token is 401, a rejected token is 401", async () => {
    const url = `ws://127.0.0.1:${http.port}/ssh?host=127.0.0.1&port=22`;
    expect(await wsStatus(url, ["herdr-relay"])).toBe(401);
    expect(await wsStatus(url, ["herdr-relay", "token.nope"])).toBe(401);
  });

  it("authorize delegates to the device authenticator; allow to the provider (default 127.0.0.1:22)", async () => {
    const echo = createServer((s) => s.pipe(s));
    extra.push(echo);
    await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
    const echoPort = (echo.address() as { port: number }).port;
    http.setAuthenticator((t) => (t === "good" ? { id: "d", name: "n" } : null));
    const url = `ws://127.0.0.1:${http.port}/ssh?host=127.0.0.1&port=${echoPort}`;
    expect(await wsStatus(url, ["herdr-relay", "token.good"])).toBe(403); // not allowed by default
    http.setAllow(() => [`127.0.0.1:${echoPort}`]);
    const echoed = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(url, ["herdr-relay", "token.good"]);
      ws.on("open", () => ws.send(Buffer.from("hello")));
      ws.on("message", (d) => { resolve(String(d)); ws.close(); });
      ws.on("error", reject);
    });
    expect(echoed).toBe("hello");
  });

  it("a plain GET /ssh is 426, other paths are unaffected", async () => {
    expect((await fetch(base + "/ssh")).status).toBe(426);
    expect((await fetch(base + "/ssh2")).status).toBe(200); // SPA fallback
    expect((await fetch(base + "/")).status).toBe(200);
  });
});
