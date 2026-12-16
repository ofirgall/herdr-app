import { connect } from "node:net";
import WebSocket from "ws";
import { describe, expect, it } from "vitest";
import { controlCall } from "../../src/control.ts";
import { rawRequest, startUpstream, streamRequest, webHarness } from "./helpers.ts";

const ORIGIN_HTTPS = "https://mac.tail1234.ts.net:8444";

async function page(urlPath = "/headers") {
  const up = await startUpstream();
  const url = `http://127.0.0.1:${up.port}/`;
  const h = await webHarness({ urls: [url] });
  const dev = h.addDevice();
  const cookie = await h.grant(dev.token, "mac", url);
  return { up, h, dev, cookie, port: h.web.proxy.port, c: { Cookie: `herdr-web=${cookie}` }, url, urlPath };
}

describe("web origin: separation and the cookie", () => {
  it("the ticket redirects with a cookie that is HttpOnly, SameSite=Lax, Path=/ (no Secure on the plain-http test origin)", async () => {
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/d/notes?x=1`;
    const h = await webHarness({ urls: [url] });
    const dev = h.addDevice();
    const r = await h.open(dev.token, "mac", url);
    expect(r.status).toBe(200);
    expect(r.body.url).toBe(`http://127.0.0.1:${h.web.proxy.port}/__herdr/open?t=${new URL(r.body.url).searchParams.get("t")}&to=${encodeURIComponent("/d/notes?x=1")}`);
    const red = await rawRequest(h.web.proxy.port, new URL(r.body.url).pathname + new URL(r.body.url).search);
    expect(red.status).toBe(302);
    expect(red.headers.location).toBe("/d/notes?x=1");
    const cookie = String(red.headers["set-cookie"]);
    expect(cookie).toMatch(/^herdr-web=[\w-]{20,}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=43200$/);
  });

  it("on an https origin the cookie is Secure too", async () => {
    const up = await startUpstream();
    const url = `http://localhost:${up.port}/`;
    const h = await webHarness({ urls: [url], publicOrigin: ORIGIN_HTTPS });
    const dev = h.addDevice();
    const r = await h.open(dev.token, "mac", url);
    expect(r.body.url.startsWith(`${ORIGIN_HTTPS}/__herdr/open?t=`)).toBe(true);
    // What tailscale serve forwards: the tailnet name and the web port in Host.
    const red = await rawRequest(h.web.proxy.port, new URL(r.body.url).pathname + new URL(r.body.url).search, { Host: "mac.tail1234.ts.net:8444" });
    expect(red.status).toBe(302);
    expect(String(red.headers["set-cookie"])).toBe(`${String(red.headers["set-cookie"]).split(";")[0]}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200; Secure`);
    // And pages work through that Host.
    const cookie = String(red.headers["set-cookie"]).split(";")[0]!;
    const p = await rawRequest(h.web.proxy.port, "/x", { Host: "mac.tail1234.ts.net:8444", Cookie: cookie });
    expect(p.status).toBe(200);
    expect(p.body.toString()).toBe("page /x");
  });

  it("proxied pages are never served on the app origin", async () => {
    const { up, h, cookie } = await page();
    const before = up.seen.length;
    for (const p of ["/headers", "/d/notes", "/sse"]) {
      const r = await rawRequest(h.host.http.port, p, { Cookie: `herdr-web=${cookie}` });
      expect(r.body.toString()).not.toContain("page /");
      expect(r.headers["x-frame-options"]).toBeUndefined();
    }
    expect(up.seen.length).toBe(before);
    // The web listener never serves the app either.
    const r = await rawRequest(h.web.proxy.port, "/index.html");
    expect(r.status).toBe(401);
    expect(r.body.toString()).not.toContain("<title>app</title>");
  });

  it("the web listener does not answer the API or the relay", async () => {
    const { h, cookie, up } = await page();
    const r = await rawRequest(h.web.proxy.port, "/api/health", { Cookie: `herdr-web=${cookie}` });
    // /api/health on the page's own server (the test server answers every path): the host's handler never ran.
    expect(r.body.toString()).toBe("page /api/health");
    expect(up.seen.at(-1)!.url).toBe("/api/health");
  });
});

describe("web origin: what is forwarded and what comes back", () => {
  it("strips the grant cookie and Authorization, keeps other cookies, sets Host as the url names it, keeps path and query unchanged", async () => {
    const { up, port, h, cookie } = await page();
    const path = "/headers/a%2Fb/c%20d?x=1&y=%20z&x=2";
    const r = await rawRequest(port, path, {
      Cookie: `theme=dark; herdr-web=${cookie}; other=1`, Authorization: "Bearer secret-token", "Proxy-Authorization": "x",
      Origin: h.webBase, Referer: `${h.webBase}/prev?q=1`, "X-Custom": "kept",
    });
    expect(r.status).toBe(200);
    const seen = JSON.parse(r.body.toString());
    expect(seen.url).toBe("/headers/a%2Fb/c%20d?x=1&y=%20z&x=2");
    expect(seen.headers.cookie).toBe("theme=dark; other=1");
    expect(JSON.stringify(seen.headers)).not.toContain(cookie);
    expect(seen.headers.authorization).toBeUndefined();
    expect(seen.headers["proxy-authorization"]).toBeUndefined();
    expect(seen.headers["x-custom"]).toBe("kept");
    expect(seen.headers.host).toBe(`127.0.0.1:${up.port}`);
    expect(seen.headers.origin).toBe(`http://127.0.0.1:${up.port}`);
    expect(seen.headers.referer).toBe(`http://127.0.0.1:${up.port}/prev?q=1`);
    expect(seen.headers.connection).toBe("close");
  });

  it("a request with only the grant cookie sends no Cookie header at all", async () => {
    const { port, c } = await page();
    const r = await rawRequest(port, "/headers", c);
    expect(JSON.parse(r.body.toString()).headers.cookie).toBeUndefined();
  });

  it("drops X-Frame-Options and frame-ancestors, a page's own herdr-web cookie, and rewrites an absolute Location; keeps the rest", async () => {
    const { up, port, c } = await page();
    const r = await rawRequest(port, "/headers", c);
    expect(r.headers["x-frame-options"]).toBeUndefined();
    expect(r.headers["content-security-policy"]).toBe("default-src 'self'; img-src *");
    const cookies = (r.headers["set-cookie"] ?? []) as string[];
    expect(cookies.some((x) => x.startsWith("sid=1"))).toBe(true);
    expect(cookies.filter((x) => x.startsWith("herdr-web=")).every((x) => !x.includes("evil"))).toBe(true);
    const red = await rawRequest(port, "/redirect", c);
    expect(red.status).toBe(302);
    expect(red.headers.location).toBe("/landed");
    expect(up.seen.at(-1)!.headers.host).toBe(`127.0.0.1:${up.port}`);
  });

  it("passes request and response bodies through unchanged, with no content-encoding added", async () => {
    const { port, c } = await page();
    const big = await rawRequest(port, "/big", { ...c, "Accept-Encoding": "gzip, br" });
    expect(big.body.length).toBe(1_000_000);
    expect(big.body.every((b) => b === 7)).toBe(true);
    expect(big.headers["content-encoding"]).toBeUndefined();
    const body = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 251));
    const post = await rawRequest(port, "/post", { ...c, "Content-Type": "application/octet-stream" }, "POST", body);
    expect(Buffer.compare(post.body, body)).toBe(0);
  });

  it("a port nothing listens on gives a 502 page, not a hang", async () => {
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/`;
    const h = await webHarness({ urls: [url] });
    const dev = h.addDevice();
    const cookie = await h.grant(dev.token, "mac", url);
    await up.close();
    const r = await rawRequest(h.web.proxy.port, "/", { Cookie: `herdr-web=${cookie}` });
    expect(r.status).toBe(502);
    expect(r.body.toString()).toContain(`Nothing answers on 127.0.0.1:${up.port}`);
  });
});

describe("web origin: streaming", () => {
  it("a server-sent event reaches the client before the upstream response ends", async () => {
    const { up, port, c } = await page();
    const t = await streamRequest(port, "/sse", c);
    expect(t.status).toBe(200);
    const first = t.chunks.find((x) => x.text.includes("first"))!;
    const second = t.chunks.find((x) => x.text.includes("second"))!;
    const upstreamEnded = up.sseEndedAt[0]!;
    expect(first.at).toBeLessThan(upstreamEnded - 800); // well before the response finished (1.5 s)
    expect(first.at - t.startedAt).toBeLessThan(500);
    expect(second.at).toBeLessThan(upstreamEnded - 300);
    expect(second.at - first.at).toBeGreaterThan(250); // not coalesced into one write
    expect(t.chunks.map((x) => x.text).join("")).toBe("data: first\n\ndata: second\n\ndata: last\n\n");
  });

  it("a chunked body streams: the first chunk arrives before the second is written", async () => {
    const { port, c } = await page();
    const t = await streamRequest(port, "/chunked", c);
    expect(t.chunks[0]!.text).toBe("chunk-1;");
    expect(t.chunks[0]!.at - t.startedAt).toBeLessThan(400);
    expect(t.endedAt - t.chunks[0]!.at).toBeGreaterThan(500);
    expect(t.chunks.map((x) => x.text).join("")).toBe("chunk-1;chunk-2");
  });

  it("a WebSocket upgrade echoes both ways, with the path and query unchanged", async () => {
    const { up, port, c, cookie } = await page();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/hmr/socket?token=abc&n=1`, { headers: { ...c, Authorization: "Bearer nope", Origin: `http://127.0.0.1:${port}` } });
    const got: string[] = [];
    ws.on("message", (m) => got.push(String(m)));
    await new Promise<void>((resolve, reject) => { ws.once("open", () => resolve()); ws.once("error", reject); });
    ws.send("ping 1");
    await new Promise<void>((resolve) => { const t = setInterval(() => { if (got.includes("echo:ping 1")) { clearInterval(t); resolve(); } }, 5); });
    expect(got).toEqual(["hello from server", "echo:ping 1"]);
    expect(up.wsMessages).toEqual(["ping 1"]);
    const seen = up.seen.find((s) => s.method === "UPGRADE")!;
    expect(seen.url).toBe("/hmr/socket?token=abc&n=1");
    expect(seen.headers.cookie).toBeUndefined();
    expect(seen.headers.authorization).toBeUndefined();
    expect(JSON.stringify(seen.headers)).not.toContain(cookie);
    expect(seen.headers.host).toBe(`127.0.0.1:${up.port}`);
    ws.close();
  });

  it("a WebSocket without a grant is refused with 401 and reaches nothing", async () => {
    const { up, port } = await page();
    const before = up.seen.length;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/hmr`);
    const status = await new Promise<number>((resolve) => { ws.once("unexpected-response", (_r, res) => resolve(res.statusCode!)); ws.once("error", () => {}); });
    expect(status).toBe(401);
    expect(up.seen.length).toBe(before);
  });
});

describe("web origin: pinned to the grant", () => {
  it("a Host header or absolute-form request naming another port is refused, and nothing reaches that port", async () => {
    const a = await startUpstream();
    const b = await startUpstream();
    const url = `http://127.0.0.1:${a.port}/`;
    const h = await webHarness({ urls: [url] });
    const dev = h.addDevice();
    const cookie = await h.grant(dev.token, "mac", url);
    const port = h.web.proxy.port;
    const c = { Cookie: `herdr-web=${cookie}` };

    for (const host of [`127.0.0.1:${b.port}`, "127.0.0.1:22", "localhost:22", "localhost", "127.0.0.1", "[::1]:22"]) {
      const r = await rawRequest(port, "/who", { ...c, Host: host });
      expect(r.status, host).toBe(421);
    }
    // A Host on the web origin's own port still works.
    expect((await rawRequest(port, "/who", { ...c, Host: `127.0.0.1:${port}` })).body.toString()).toBe("page /who");

    // Absolute-form: the request line names another target.
    const raw = (target: string) => new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1", () => s.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: herdr-web=${cookie}\r\nConnection: close\r\n\r\n`));
      let out = "";
      s.on("data", (d) => { out += d; });
      s.on("close", () => resolve(out));
    });
    expect((await raw(`http://127.0.0.1:${b.port}/who`)).startsWith("HTTP/1.1 400")).toBe(true);
    expect((await raw(`http://127.0.0.1:22/`)).startsWith("HTTP/1.1 400")).toBe(true);
    expect(b.seen).toEqual([]);
    expect(a.seen.filter((s) => s.url === "/who").length).toBe(1);
  });

  it("two pages: each grant reaches only its own port", async () => {
    const a = await startUpstream();
    const b = await startUpstream();
    const ua = `http://127.0.0.1:${a.port}/`, ub = `http://127.0.0.1:${b.port}/`;
    const h = await webHarness({ urls: [ua, ub] });
    const dev = h.addDevice();
    const ca = await h.grant(dev.token, "mac", ua);
    const cb = await h.grant(dev.token, "mac", ub);
    await rawRequest(h.web.proxy.port, "/one", { Cookie: `herdr-web=${ca}` });
    await rawRequest(h.web.proxy.port, "/two", { Cookie: `herdr-web=${cb}` });
    expect(a.seen.map((s) => s.url)).toEqual(["/one"]);
    expect(b.seen.map((s) => s.url)).toEqual(["/two"]);
  });

  it("reserved paths other than the ticket are 404", async () => {
    const { port, c, up } = await page();
    expect((await rawRequest(port, "/__herdr/other", c)).status).toBe(404);
    expect(up.seen.some((s) => s.url.startsWith("/__herdr"))).toBe(false);
  });
});

describe("web origin: revoke", () => {
  it("a revoked device's cookie and unspent ticket stop working at once; another device's grant keeps working", async () => {
    const up = await startUpstream();
    const url = `http://127.0.0.1:${up.port}/`;
    const h = await webHarness({ urls: [url] });
    const a = h.addDevice("alpha");
    const b = h.addDevice("beta");
    const ca = await h.grant(a.token, "mac", url);
    const cb = await h.grant(b.token, "mac", url);
    const pending = await h.open(a.token, "mac", url); // a ticket not yet opened
    const port = h.web.proxy.port;
    expect((await rawRequest(port, "/x", { Cookie: `herdr-web=${ca}` })).status).toBe(200);

    await controlCall(h.host.control.socketPath, "revoke", { name: "alpha" }, {});
    expect((await rawRequest(port, "/x", { Cookie: `herdr-web=${ca}` })).status).toBe(401);
    expect((await rawRequest(port, new URL(pending.body.url).pathname + new URL(pending.body.url).search)).status).toBe(401);
    expect((await rawRequest(port, "/x", { Cookie: `herdr-web=${cb}` })).status).toBe(200);
    expect((await h.open(a.token, "mac", url)).status).toBe(401);
    expect(h.web.grants.size.grants).toBe(1);
  });
});
