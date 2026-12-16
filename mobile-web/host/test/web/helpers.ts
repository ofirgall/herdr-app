import { spawn as nodeSpawn } from "node:child_process";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { afterEach } from "vitest";
import { FakeCore, webBlock } from "../../../app/src/demo/fake-core";
import type { DemoRemote } from "../../../app/src/demo/fake-core";
import { CORE_MIN_VERSION } from "../../../app/src/core";
import { Host } from "../../src/host.ts";
import { createPairing } from "../../src/pairing/pair.ts";
import { DeviceStore } from "../../src/pairing/devices.ts";
import { State } from "../../src/state.ts";
import type { SpawnFn } from "../../src/spawn-transport.ts";
import { startWeb, type Web, type WebOptions } from "../../src/web/index.ts";
import { fakeSsh } from "../pairing/helpers.ts";
import { makeDist, tmpDir, tmpHome } from "../helpers.ts";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Seen { method: string; url: string; headers: IncomingHttpHeaders }

/** A page server on 127.0.0.1: SSE, chunked and plain routes, a WebSocket echo, and a record of what reached it. */
export interface Upstream {
  port: number;
  seen: Seen[];
  /** When the SSE route finished writing (ms since epoch), set at the end of each /sse response. */
  sseEndedAt: number[];
  wsMessages: string[];
  close(): Promise<void>;
}

const servers: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.close(); });

/** `keep`: not closed after each test (for files whose tests share one setup; close it yourself). */
export async function startUpstream(keep = false): Promise<Upstream> {
  const up: Upstream = { port: 0, seen: [], sseEndedAt: [], wsMessages: [], close: async () => {} };
  const sockets = new Set<import("node:net").Socket>();
  const server: Server = createServer((req, res) => {
    up.seen.push({ method: req.method!, url: req.url!, headers: req.headers });
    const path = req.url!.split("?")[0];
    if (path === "/sse") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write("data: first\n\n");
      setTimeout(() => res.write("data: second\n\n"), 400);
      setTimeout(() => { up.sseEndedAt.push(Date.now()); res.end("data: last\n\n"); }, 1500);
    } else if (path === "/chunked") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.write("chunk-1;");
      setTimeout(() => res.end("chunk-2"), 800);
    } else if (path === "/headers" || path.startsWith("/headers/")) {
      res.writeHead(200, {
        "Content-Type": "text/html", "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; img-src *",
        "Set-Cookie": ["herdr-web=evil; Path=/", "sid=1; Path=/"],
      });
      res.end(JSON.stringify({ headers: req.headers, url: req.url, method: req.method }));
    } else if (path === "/redirect") {
      res.writeHead(302, { Location: `http://${req.headers.host}/landed` }).end();
    } else if (path === "/big") {
      res.writeHead(200, { "Content-Type": "application/octet-stream" }).end(Buffer.alloc(1_000_000, 7));
    } else if (path === "/post") {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => res.writeHead(200).end(Buffer.concat(chunks)));
    } else res.writeHead(200, { "Content-Type": "text/plain" }).end(`page ${req.url}`);
  });
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws, req) => {
    up.seen.push({ method: "UPGRADE", url: req.url!, headers: req.headers });
    ws.send("hello from server");
    ws.on("message", (m) => { up.wsMessages.push(String(m)); ws.send(`echo:${m}`); });
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  up.port = (server.address() as AddressInfo).port;
  up.close = async () => {
    for (const w of wss.clients) w.terminate();
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => server.close(() => r()));
  };
  if (!keep) servers.push(up);
  return up;
}

export const PHONE_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPlaceholderKeyForTests test";

export interface WebHarness {
  host: Host;
  web: Web;
  core: FakeCore;
  /** The app origin (device API). */
  base: string;
  /** The web listener, local. */
  webBase: string;
  addDevice(name?: string): { id: string; token: string; name: string };
  /** POST /api/web/open as a device. */
  open(token: string, machine: string, url: string): Promise<{ status: number; body: any }>;
  /** Opens a page: ticket, redeem, returns the cookie value. */
  grant(token: string, machine: string, url: string): Promise<string>;
}

export interface HarnessOptions extends WebOptions {
  /** URLs of `@web` blocks on this computer's layout. */
  urls?: string[];
  remotes?: DemoRemote[];
  spawn?: SpawnFn;
  /** Starts the host with `url` set, as after a tailscale publish. */
  published?: boolean;
}

export async function webHarness(o: HarnessOptions = {}): Promise<WebHarness> {
  const { urls = [], remotes, spawn, published, ...webOpts } = o;
  const core = new FakeCore({
    version: CORE_MIN_VERSION, installed: [], terminals: [], ...(remotes ? { remotes } : {}),
    spaces: [{ id: "s1", name: "docs", folder: "/home/me/docs", tabs: [{ id: "c1", name: "preview", root: { id: "r1", type: "row", children: urls.map((u, i) => webBlock(`w${i}`, u)) } }] }],
  });
  const ssh = fakeSsh();
  const host = new Host({
    state: new State({ dir: tmpHome() }), dist: makeDist(), port: 0, log: (l) => { if (process.env.WEBDBG) console.log(l); },
    env: { HOME: tmpDir("wh-"), PATH: process.env.PATH, HERDR_MOBILE_HC: "/nonexistent/hc" },
    runner: ssh.runner, coreTransport: () => core.connect(), ...(spawn ? { spawn } : {}),
    modules: [(h) => { createPairing(h); }, async (h) => { web = await startWeb(h, { machineName: "mac", ...webOpts }); }],
  });
  let web!: Web;
  await host.start();
  servers.push({ close: () => host.shutdown() });
  if (published) host.setUrl("https://mac.tail1234.ts.net");
  if (!(await host.core.whenConnected(5000))) throw new Error("core did not connect");
  const base = `http://127.0.0.1:${host.http.port}`;
  const webBase = `http://127.0.0.1:${web.proxy.port}`;
  const devices = new DeviceStore(host.state);
  const h: WebHarness = {
    host, web, core, base, webBase,
    addDevice(name = "phone") {
      const { device, token } = devices.create({ name, publicKeyLine: PHONE_KEY, fingerprint: `SHA256:${name}` });
      return { id: device.id, token, name: device.name };
    },
    async open(token, machine, url) {
      const r = await fetch(`${base}/api/web/open`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ machine, url }) });
      return { status: r.status, body: await r.json() };
    },
    async grant(token, machine, url) {
      const r = await h.open(token, machine, url);
      if (r.status !== 200) throw new Error(`open: ${r.status} ${JSON.stringify(r.body)}`);
      const redeemed = await rawRequest(web.proxy.port, new URL(r.body.url).pathname + new URL(r.body.url).search);
      const cookie = /herdr-web=([^;]+)/.exec(String(redeemed.headers["set-cookie"] ?? ""))?.[1];
      if (!cookie) throw new Error(`no cookie: ${redeemed.status}`);
      return cookie;
    },
  };
  return h;
}

export interface Raw { status: number; headers: IncomingHttpHeaders; body: Buffer }

/** One request to 127.0.0.1:port with the exact path and headers given (fetch rewrites both). */
export function rawRequest(port: number, path: string, headers: Record<string, string> = {}, method = "GET", body?: string | Buffer): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers: { connection: "close", ...headers }, agent: false }, (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** A request whose chunks and arrival times are kept, for the streaming assertions. */
export function streamRequest(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; chunks: { at: number; text: string }[]; endedAt: number; startedAt: number }> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const chunks: { at: number; text: string }[] = [];
    const req = httpRequest({ host: "127.0.0.1", port, path, headers, agent: false }, (res) => {
      res.on("data", (c: Buffer) => chunks.push({ at: Date.now(), text: c.toString() }));
      res.on("end", () => resolve({ status: res.statusCode!, chunks, endedAt: Date.now(), startedAt }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** A fake `ssh` for the host's spawn: runs the remote command line locally (`sh -c <line>`), as sshd would. Other commands run for real. */
export function fakeSshSpawn(calls: { cmd: string; args: string[] }[] = [], opts: { behavior?: "run" | "fail" | "hang" } = {}): SpawnFn {
  return (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd !== "ssh") return nodeSpawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    const line = args[args.length - 1]!;
    if (opts.behavior === "fail") return nodeSpawn("sh", ["-c", "echo 'ssh: connect to host mb-air port 22: No route to host' >&2; exit 255"], { stdio: ["pipe", "pipe", "pipe"] });
    if (opts.behavior === "hang") return nodeSpawn("sh", ["-c", "exec sleep 30"], { stdio: ["pipe", "pipe", "pipe"] });
    return nodeSpawn("sh", ["-c", line], { stdio: ["pipe", "pipe", "pipe"] });
  };
}
