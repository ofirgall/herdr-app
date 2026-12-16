/**
 * The web origin's server: redeems tickets, then streams requests and WebSocket upgrades to the
 * port a grant names. Plain `http`, nothing buffered, no compression: headers go out as soon as they
 * arrive and every chunk is flushed. It never serves the app and never sees the device token.
 */
import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";
import { Grants, type Scope } from "./grants.ts";

export const COOKIE = "herdr-web";
export const OPEN_PATH = "/__herdr/open";

export interface ProxyOptions {
  grants: Grants;
  /** A new connection to the grant's port (directly, or through a machine's bridge). */
  dial: (scope: Scope) => Duplex;
  /** No byte from a remote machine within this time gives a 502 page. Default 10 s. */
  connectTimeoutMs?: number;
  /** Whether the cookie is `Secure` (https origins). */
  secure: () => boolean;
  /** Ports a Host header may name: the web origin's and the local listener's. */
  hostPorts: () => number[];
  port?: number;
  host?: string;
  log?: (line: string) => void;
}

const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Names a hop-by-hop header lists in `Connection`. */
function connectionNames(h: string | string[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const v of Array.isArray(h) ? h : h ? [h] : []) for (const n of v.split(",")) if (n.trim()) out.add(n.trim().toLowerCase());
  return out;
}

/** `herdr-web=...` out of a Cookie header; the rest of the cookies, as the page's server should see them. */
function splitCookie(header: string | string[] | undefined): { grant: string | null; rest: string } {
  const parts = (Array.isArray(header) ? header.join("; ") : header ?? "").split(";").map((p) => p.trim()).filter(Boolean);
  let grant: string | null = null;
  const rest: string[] = [];
  for (const p of parts) {
    const i = p.indexOf("=");
    if (p.slice(0, i < 0 ? p.length : i).trim() === COOKIE) grant ??= i < 0 ? "" : p.slice(i + 1).trim();
    else rest.push(p);
  }
  return { grant, rest: rest.join("; ") };
}

/** The request as the page's own server should see it: no grant cookie, no Authorization, no hop-by-hop headers, Host and Origin as the url names them. */
export function upstreamHeaders(req: IncomingMessage, scope: Scope, upgrade: boolean): OutgoingHttpHeaders {
  const drop = connectionNames(req.headers.connection);
  const out: OutgoingHttpHeaders = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || k === "authorization" || k === "cookie" || k === "host" || k === "expect") continue;
    if (HOP.has(k) || drop.has(k)) continue;
    out[k] = v;
  }
  const { rest } = splitCookie(req.headers.cookie);
  if (rest) out.cookie = rest;
  out.host = scope.authority;
  const self = `http://${scope.authority}`;
  if (typeof req.headers.origin === "string") out.origin = self;
  if (typeof req.headers.referer === "string") {
    try { const r = new URL(req.headers.referer); out.referer = `${self}${r.pathname}${r.search}`; } catch { delete out.referer; }
  }
  if (upgrade) { out.connection = "Upgrade"; out.upgrade = req.headers.upgrade; } else out.connection = "close";
  return out;
}

/** CSP with its `frame-ancestors` directive removed (the page is the person's own server, shown in the app). */
function stripFrameAncestors(csp: string): string {
  return csp.split(";").filter((d) => !/^\s*frame-ancestors(\s|$)/i.test(d)).join(";").trim();
}

export class WebProxy {
  readonly server: Server;
  private opts: ProxyOptions;
  private sockets = new Set<Duplex>();

  constructor(opts: ProxyOptions) {
    this.opts = opts;
    this.server = createServer((req, res) => {
      try { this.handle(req, res); } catch (e) { this.fail(res, 500, "Something went wrong in the Herdr host.", e); }
    });
    this.server.on("upgrade", (req, socket, head) => {
      try { this.upgrade(req, socket as Socket, head); } catch (e) { this.opts.log?.(`web: ${(e as Error).message}`); socket.destroy(); }
    });
    // Streams (server-sent events) run as long as they like.
    this.server.requestTimeout = 0;
    this.server.keepAliveTimeout = 5000;
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.opts.port ?? 0, this.opts.host ?? "127.0.0.1", () => { this.server.off("error", reject); resolve(); });
    });
    return this.port;
  }

  get port(): number { return (this.server.address() as AddressInfo | null)?.port ?? 0; }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    if (!this.server.listening) return;
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  // ---- checks shared by requests and upgrades ---------------------------------------------

  /** Null when the request may proceed, else the status and text to refuse with. */
  private refuse(req: IncomingMessage): [number, string] | null {
    // Routing is by grant only. A request that names another target (absolute-form) or a Host on another port is refused.
    if (!req.url || !req.url.startsWith("/")) return [400, "Absolute-form requests are not accepted here."];
    const host = req.headers.host;
    if (host) {
      const m = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(host.trim());
      if (!m) return [421, "Not this host."];
      const name = m[1]!.toLowerCase();
      if (m[2] !== undefined) { if (!this.opts.hostPorts().includes(Number(m[2]))) return [421, "Not this port."]; }
      else if (LOOPBACK.has(name)) return [421, "Not this port."];
    }
    return null;
  }

  private grantOf(req: IncomingMessage): { scope: Scope; maxAgeS: number } | null {
    const { grant } = splitCookie(req.headers.cookie);
    return grant ? this.opts.grants.lookup(grant) : null;
  }

  private cookie(value: string, maxAgeS: number): string {
    return `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeS}${this.opts.secure() ? "; Secure" : ""}`;
  }

  private text(res: ServerResponse, status: number, body: string, extra: Record<string, string> = {}): void {
    if (res.headersSent) return void res.destroy();
    const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Herdr</title><body style="font:16px system-ui;margin:2em"><p>${esc(body)}</p>`;
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(page), Connection: "close", ...extra }).end(page);
  }

  private fail(res: ServerResponse, status: number, body: string, e?: unknown): void {
    if (e) this.opts.log?.(`web: ${(e as Error).message || (e as NodeJS.ErrnoException).code || e}`);
    this.text(res, status, body);
  }

  // ---- requests ------------------------------------------------------------------------------

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const refused = this.refuse(req);
    if (refused) return this.text(res, refused[0], refused[1]);
    const url = new URL(req.url!, "http://web.invalid");
    if (url.pathname === OPEN_PATH) return this.redeem(url, res);
    if (url.pathname.startsWith("/__herdr/")) return this.text(res, 404, "Not found.");
    const g = this.grantOf(req);
    if (!g) return this.text(res, 401, "This page needs a fresh link. Open it again from the Herdr app.");
    this.forward(req, res, g.scope, g.maxAgeS);
  }

  private redeem(url: URL, res: ServerResponse): void {
    const r = this.opts.grants.redeem(url.searchParams.get("t") ?? "");
    if (!r) return this.text(res, 401, "This link was used or has expired. Open the page again from the Herdr app.");
    let to = url.searchParams.get("to") ?? "/";
    // Only a path on this origin: never `//host` or a scheme.
    if (!to.startsWith("/") || to.startsWith("//") || to.startsWith("/\\")) to = "/";
    res.writeHead(302, { Location: to, "Set-Cookie": this.cookie(r.grant, r.maxAgeS), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Length": "0" }).end();
  }

  private forward(req: IncomingMessage, res: ServerResponse, scope: Scope, maxAgeS: number): void {
    const remote = !scope.local;
    let done = false;
    const ureq = httpRequest({
      method: req.method, path: req.url, headers: upstreamHeaders(req, scope, false),
      // No `agent`: with a createConnection of our own, http uses it directly (`agent: false` would ignore it).
      createConnection: () => this.track(this.opts.dial(scope)) as unknown as Socket,
    });
    const gone = () => (remote ? `${scope.machine} can't be reached.` : `Nothing answers on ${scope.authority}.`);
    const timer = remote ? setTimeout(() => { if (!done) { done = true; ureq.destroy(); this.text(res, 502, gone()); } }, this.opts.connectTimeoutMs ?? 10000) : undefined;
    const end = () => { done = true; clearTimeout(timer); };
    ureq.on("response", (ures) => {
      if (done) return void ures.destroy();
      end();
      const headers: string[] = [];
      const drop = connectionNames(ures.headers.connection);
      const self = `http://${scope.authority}`;
      for (let i = 0; i < ures.rawHeaders.length; i += 2) {
        const k = ures.rawHeaders[i]!, v = ures.rawHeaders[i + 1]!, l = k.toLowerCase();
        if (HOP.has(l) || drop.has(l) || l === "x-frame-options") continue;
        if (l === "set-cookie" && v.split("=")[0]!.trim() === COOKIE) continue; // a page must not replace its grant
        if (l === "location" && v.startsWith(self)) { headers.push(k, v.slice(self.length) || "/"); continue; }
        if (l === "content-security-policy" || l === "content-security-policy-report-only") {
          const csp = stripFrameAncestors(v);
          if (csp) headers.push(k, csp);
          continue;
        }
        headers.push(k, v);
      }
      headers.push("Set-Cookie", this.cookie(splitCookie(req.headers.cookie).grant ?? "", maxAgeS));
      res.writeHead(ures.statusCode ?? 502, ures.statusMessage ?? "", headers);
      res.flushHeaders();
      ures.on("error", () => res.destroy());
      ures.pipe(res);
    });
    ureq.on("error", (e) => {
      if (res.headersSent) { if (!res.writableEnded) res.destroy(); return; }
      end();
      this.fail(res, 502, gone(), e);
    });
    res.on("close", () => { end(); ureq.destroy(); });
    req.on("aborted", () => ureq.destroy());
    req.pipe(ureq);
  }

  // ---- WebSocket and other upgrades -----------------------------------------------------

  private deny(socket: Socket, status: number, text: string): void {
    socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }

  private upgrade(req: IncomingMessage, socket: Socket, head: Buffer): void {
    socket.on("error", () => {});
    const refused = this.refuse(req);
    if (refused) return this.deny(socket, refused[0], "Refused");
    const g = this.grantOf(req);
    if (!g) return this.deny(socket, 401, "Unauthorized");
    const scope = g.scope;
    let done = false;
    const ureq = httpRequest({
      method: req.method, path: req.url, headers: upstreamHeaders(req, scope, true),
      createConnection: () => this.track(this.opts.dial(scope)) as unknown as Socket,
    });
    const timer = scope.local ? undefined : setTimeout(() => { if (!done) { done = true; ureq.destroy(); this.deny(socket, 502, "Bad Gateway"); } }, this.opts.connectTimeoutMs ?? 10000);
    const end = () => { done = true; clearTimeout(timer); };
    ureq.on("upgrade", (ures, usocket, uhead) => {
      if (done) return void usocket.destroy();
      end();
      usocket.on("error", () => socket.destroy());
      let raw = `HTTP/1.1 ${ures.statusCode} ${ures.statusMessage ?? ""}\r\n`;
      for (let i = 0; i < ures.rawHeaders.length; i += 2) raw += `${ures.rawHeaders[i]}: ${ures.rawHeaders[i + 1]}\r\n`;
      socket.write(raw + "\r\n");
      if (uhead.length) socket.write(uhead);
      if (head.length) usocket.write(head);
      usocket.pipe(socket);
      socket.pipe(usocket);
      socket.on("close", () => usocket.destroy());
      usocket.on("close", () => socket.destroy());
    });
    // The server answered without switching protocols (a 4xx): pass that on and close.
    ureq.on("response", (ures) => {
      if (done) return void ures.destroy();
      end();
      let raw = `HTTP/1.1 ${ures.statusCode} ${ures.statusMessage ?? ""}\r\n`;
      for (let i = 0; i < ures.rawHeaders.length; i += 2) if (!HOP.has(ures.rawHeaders[i]!.toLowerCase())) raw += `${ures.rawHeaders[i]}: ${ures.rawHeaders[i + 1]}\r\n`;
      socket.write(raw + "Connection: close\r\n\r\n");
      ures.pipe(socket);
    });
    ureq.on("error", () => { if (!done) { end(); this.deny(socket, 502, "Bad Gateway"); } else socket.destroy(); });
    socket.on("close", () => { end(); ureq.destroy(); });
    ureq.end();
  }

  private track(d: Duplex): Duplex {
    this.sockets.add(d);
    d.on("close", () => this.sockets.delete(d));
    d.on("error", () => {});
    return d;
  }
}
