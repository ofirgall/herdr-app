import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { startRelay, type RelayHandle } from "../../relay/src/relay.ts";
import { HttpError, Reply, Router, type ApiRequest, type Device } from "./router.ts";
import { serveStatic } from "./static.ts";

export const DEFAULT_PORT = 8077;
export const DEFAULT_ALLOW = ["127.0.0.1:22"];

export interface HttpOptions {
  /** The built app (mobile-web/app/dist). */
  dist: string;
  /** Default 8077. 0 picks a free port. */
  port?: number;
  /** Default 127.0.0.1. Never change it to a public address. */
  host?: string;
  /** Request body limit for JSON, bytes. Default 64 KiB. */
  bodyLimit?: number;
  connectTimeoutMs?: number;
  log?: (line: string) => void;
}

export type AuthenticateDevice = (token: string) => Device | null | Promise<Device | null>;

/** The one HTTP server: static app, `/api` router, relay at `/ssh`. */
export class Http {
  readonly router = new Router();
  readonly server: Server;
  private authenticate: AuthenticateDevice = () => null;
  private allow: () => string[] = () => DEFAULT_ALLOW;
  private relay: RelayHandle | undefined;
  private bodyLimit: number;
  private dist: string;
  private opts: HttpOptions;

  constructor(opts: HttpOptions) {
    this.opts = opts;
    this.dist = opts.dist;
    this.bodyLimit = opts.bodyLimit ?? 64 * 1024;
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        this.opts.log?.(`http: ${(e as Error).stack ?? e}`);
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "internal error" }));
      });
    });
    this.router.add("GET", "/api/health", () => ({ ok: true }), { auth: "open" });
  }

  /** Pairing installs this: token (from `Authorization: Bearer`, or the relay's subprotocol) -> device, or null. */
  setAuthenticator(fn: AuthenticateDevice): void { this.authenticate = fn; }

  /** The machine list installs this: the `host:port` targets the relay may connect to, read per connection. */
  setAllow(fn: () => string[]): void { this.allow = fn; }

  authenticateDevice(token: string): Promise<Device | null> {
    return Promise.resolve().then(() => this.authenticate(token)).then((d) => d ?? null, () => null);
  }

  /** Starts listening (127.0.0.1) and mounts the relay. Register routes before or after; both work. */
  async listen(): Promise<{ port: number }> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.opts.port ?? DEFAULT_PORT, this.opts.host ?? "127.0.0.1", () => {
        this.server.off("error", reject);
        resolve();
      });
    });
    this.relay = await startRelay({
      server: this.server,
      path: "/ssh",
      authorize: async (token) => (await this.authenticateDevice(token)) !== null,
      allow: () => this.allow(),
      connectTimeoutMs: this.opts.connectTimeoutMs ?? 10000,
      ...(this.opts.log ? { log: this.opts.log } : {}),
    });
    return { port: (this.server.address() as AddressInfo).port };
  }

  /** The port asked for (0 = any); `port` is the one it listens on. */
  get configuredPort(): number { return this.opts.port ?? DEFAULT_PORT; }

  get port(): number { return (this.server.address() as AddressInfo | null)?.port ?? 0; }

  async close(): Promise<void> {
    await this.relay?.close();
    this.relay = undefined;
    if (!this.server.listening) return;
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (path === "/api" || path.startsWith("/api/")) return this.api(req, res, url);
    if (path === "/ssh") {
      // A WebSocket upgrade never reaches here (the relay takes it).
      res.writeHead(426, { Upgrade: "websocket", "Content-Type": "text/plain" }).end("websocket only\n");
      return;
    }
    await serveStatic(this.dist, req, res, path);
  }

  private async api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = req.method ?? "GET";
    try {
      const m = this.router.match(method, url.pathname);
      if (m.kind === "none") throw new HttpError(404, "not found");
      if (m.kind === "method") throw new HttpError(405, "method not allowed", { Allow: m.allow.join(", ") });
      let device: Device | null = null;
      if (m.route.auth === "device") {
        const auth = req.headers.authorization ?? "";
        const token = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
        device = token ? await this.authenticateDevice(token) : null;
        if (!device) throw new HttpError(401, "unauthorized", { "WWW-Authenticate": "Bearer" });
      }
      const body = method === "GET" || method === "HEAD" ? undefined : await readJson(req, this.bodyLimit);
      const out = await m.route.handler({
        method, path: url.pathname, params: m.params, query: url.searchParams, headers: req.headers,
        body, device, remoteAddress: req.socket.remoteAddress, raw: req,
      } satisfies ApiRequest);
      send(res, out instanceof Reply ? out : new Reply(200, out));
    } catch (e) {
      if (e instanceof HttpError) send(res, new Reply(e.status, { error: e.message }, e.headers));
      else throw e;
    }
  }
}

function send(res: ServerResponse, r: Reply): void {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...r.headers };
  if (r.body === undefined) return void res.writeHead(r.status === 200 ? 204 : r.status, headers).end();
  const text = JSON.stringify(r.body);
  res.writeHead(r.status, { ...headers, "Content-Type": "application/json; charset=utf-8", "Content-Length": String(Buffer.byteLength(text)) }).end(text);
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) throw new HttpError(413, "request body too large", { Connection: "close" });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, "request body too large", { Connection: "close" });
    chunks.push(c as Buffer);
  }
  if (!size) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}
