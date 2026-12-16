/**
 * Web panes end to end, in process: the real Host with every module of `src/modules/index.ts`, a fake phone that pairs
 * over HTTP and the control socket, a fake core whose layout has an `@web` block naming a local SSE server, and the
 * web listener the host starts. Faked: tailscale, ssh and the core. Nothing real is reached.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIN_VERSION } from "../../../app/src/core";
import { FakeCore, webBlock } from "../../../app/src/demo/fake-core";
import { controlCall } from "../../src/control.ts";
import { Host } from "../../src/host.ts";
import { modules } from "../../src/modules/index.ts";
import { State } from "../../src/state.ts";
import { makeDist } from "../helpers.ts";
import { fakeSsh, newKey } from "../pairing/helpers.ts";
import { rawRequest, startUpstream, streamRequest, type Upstream } from "../web/helpers.ts";

describe("web walkthrough: pair, open a web pane, stream through the web origin, revoke", () => {
  const root = mkdtempSync(join(tmpdir(), "ww-"));
  const home = join(root, "h");
  let host: Host;
  let upstream: Upstream;
  let base: string;
  let webPort: number;
  let token: string;
  let ticketUrl: string;
  let cookie: string;
  const url = () => `http://127.0.0.1:${upstream.port}/d/notes`;

  const api = (path: string, init: RequestInit & { token?: string } = {}) =>
    fetch(base + path, { ...init, headers: { "Content-Type": "application/json", ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...init.headers } });

  beforeAll(async () => {
    mkdirSync(home);
    upstream = await startUpstream(true);
    const core = new FakeCore({
      version: CORE_MIN_VERSION, installed: [], terminals: [],
      spaces: [{ id: "s1", name: "docs", folder: "/home/me/docs", tabs: [{ id: "c1", name: "preview", root: { id: "r1", type: "row", children: [webBlock("w1", url())] } }] }],
    });
    host = new Host({
      state: new State({ dir: join(root, "s") }), dist: makeDist(), port: 0, log: () => {},
      env: { HOME: home, PATH: process.env.PATH, HERDR_MOBILE_HC: "/nonexistent/hc", HERDR_MOBILE_WEB_LISTEN_PORT: "0" },
      runner: fakeSsh().runner, coreTransport: () => core.connect(), modules,
    });
    await host.start();
    expect(await host.core.whenConnected(5000)).toBe(true);
    base = `http://127.0.0.1:${host.http.port}`;
    webPort = ((await host.statusObject()).web as { listenPort: number }).listenPort;
  });

  afterAll(async () => {
    await host?.shutdown();
    await upstream?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("1. a fake phone pairs and gets a device token", async () => {
    const events: { name: string; data: any }[] = [];
    const run = controlCall(host.control.socketPath, "pair", {}, { onEvent: (name, data) => { events.push({ name, data }); }, onAsk: async () => "y" });
    const code = await new Promise<string>((resolve) => { const t = setInterval(() => { const w = events.find((e) => e.name === "waiting"); if (w) { clearInterval(t); resolve(w.data.code); } }, 5); });
    const { id } = await (await api("/api/pair", { method: "POST", body: JSON.stringify({ code, publicKeyLine: newKey("web-e2e"), deviceName: "e2e-phone" }) })).json();
    let polled: any;
    do { await new Promise((r) => setTimeout(r, 10)); polled = await (await api(`/api/pair/${id}`)).json(); } while (polled.state === "waiting");
    await run;
    expect(polled.state).toBe("paired");
    token = polled.deviceToken;
    expect(token).toMatch(/\S{20,}/);
  });

  it("2. the app asks whether web panes are available, then for a ticket for the page the layout names", async () => {
    const info = await (await api("/api/web", { token })).json();
    expect(info).toEqual({ available: true, origin: `http://127.0.0.1:${webPort}` });
    expect((await host.statusObject()).web).toMatchObject({ origin: info.origin });

    // A page the layout does not name is refused.
    expect((await api("/api/web/open", { method: "POST", token, body: JSON.stringify({ machine: (await machineName()), url: `http://127.0.0.1:${upstream.port}/other` }) })).status).toBe(403);

    const r = await api("/api/web/open", { method: "POST", token, body: JSON.stringify({ machine: await machineName(), url: url() }) });
    expect(r.status).toBe(200);
    ticketUrl = (await r.json()).url;
    expect(ticketUrl).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${webPort}/__herdr/open\\?t=[\\w-]+&to=${encodeURIComponent("/d/notes")}$`));
  });

  it("3. the ticket opens the page; events stream through the web origin while the upstream is still writing", async () => {
    const u = new URL(ticketUrl);
    const red = await rawRequest(webPort, u.pathname + u.search);
    expect(red.status).toBe(302);
    expect(red.headers.location).toBe("/d/notes");
    cookie = /herdr-web=([^;]+)/.exec(String(red.headers["set-cookie"]))![1]!;
    const page = await rawRequest(webPort, "/d/notes", { Cookie: `herdr-web=${cookie}` });
    expect(page.body.toString()).toBe("page /d/notes");

    const t = await streamRequest(webPort, "/sse", { Cookie: `herdr-web=${cookie}` });
    const first = t.chunks.find((x) => x.text.includes("first"))!;
    expect(first.at).toBeLessThan(upstream.sseEndedAt.at(-1)! - 800);
    expect(t.chunks.map((x) => x.text).join("")).toContain("data: last");
  });

  it("4. a second redeem of the ticket fails with 401", async () => {
    const u = new URL(ticketUrl);
    const again = await rawRequest(webPort, u.pathname + u.search);
    expect(again.status).toBe(401);
    expect(again.headers["set-cookie"]).toBeUndefined();
    // The cookie from the first redeem still works.
    expect((await rawRequest(webPort, "/d/notes", { Cookie: `herdr-web=${cookie}` })).status).toBe(200);
  });

  it("5. after revoke the cookie gets 401, and the device token is refused", async () => {
    await controlCall(host.control.socketPath, "revoke", { name: "e2e-phone" }, {});
    expect((await rawRequest(webPort, "/d/notes", { Cookie: `herdr-web=${cookie}` })).status).toBe(401);
    expect((await api("/api/web", { token })).status).toBe(401);
    expect((await api("/api/web/open", { method: "POST", token, body: JSON.stringify({ machine: await machineName(), url: url() }) })).status).toBe(401);
  });

  const machineName = async () => (await import("../../src/machine-name.ts")).thisMachineName();
});
