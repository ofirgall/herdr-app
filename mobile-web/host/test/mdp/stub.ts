/**
 * A stand-in for the viewer daemon (claude-markdown-viewer `src/daemon`): the session data routes, the all-sessions
 * ask stream, the Bearer + Host checks, and a record of what reached it. Nothing here is the real daemon.
 */
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { createHash } from "node:crypto";
import { afterEach } from "vitest";

export interface Seen { method: string; url: string; headers: IncomingHttpHeaders; body: string;
  /** The exact bytes (`body` is their UTF-8 reading). */
  raw: Buffer }

export const HASH = "0123456789abcdef0123456789abcdef01234567";

/** The daemon's one-line summary of an ask (`summarize` in its ask-registry). */
function summarize(kind: string, payload: any): string {
  const first = payload?.questions?.[0];
  const s = kind === "question" ? first?.question ?? "" : kind === "plan" ? "Plan approval" : kind === "permission" ? [payload?.tool, payload?.summary || payload?.input].filter(Boolean).join(": ") : payload?.message ?? "";
  return String(s).replace(/\s+/g, " ").trim() || kind;
}

const stubs: StubDaemon[] = [];
afterEach(async () => { for (const s of stubs.splice(0)) await s.close(); });

export class StubDaemon {
  port = 0;
  readonly token: string;
  readonly seen: Seen[] = [];
  /** Sessions the daemon knows. */
  readonly known = new Set<string>();
  /** Open asks per session, with their payloads (what the session index lists). */
  readonly asks = new Map<string, any[]>();
  /** Event streams that are open now (`events`), and how many ended. */
  readonly streams = new Set<ServerResponse>();
  readonly askStreams = new Set<ServerResponse>();
  streamsClosed = 0;
  /** The `Last-Event-ID` header of each event stream request that reached the daemon ('' when none). */
  readonly lastEventIds: string[] = [];
  /** Answers by route name: `[status, body]`. */
  answers: Record<string, [number, unknown]> = {};
  /** A 401 for the next N requests (a daemon restarted with a new token). */
  rejectNext = 0;
  /** Stored attachments by `<sid>/<id>`: what `POST attachments` kept. */
  readonly attachments = new Map<string, { bytes: Buffer; name: string; type: string }>();
  private server: Server;
  private sockets = new Set<Socket>();

  constructor(token = "daemon-secret-token") {
    this.token = token;
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => { const raw = Buffer.concat(chunks); this.handle(req.method!, req.url!, req.headers, raw.toString("utf8"), res, raw); });
    });
    this.server.on("connection", (s) => { this.sockets.add(s); s.on("close", () => this.sockets.delete(s)); });
  }

  async start(): Promise<this> {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as AddressInfo).port;
    stubs.push(this);
    return this;
  }

  /** What `mdp daemon --ensure` prints for this daemon. */
  ensureJson(extra: Record<string, unknown> = {}): string {
    return JSON.stringify({ port: this.port, token: this.token, version: "1.1.0", protocol: { major: 1, minor: 0 }, ...extra }) + "\n";
  }

  ask(session: string, a: { id: string; kind: string; payload?: unknown; answerable?: boolean; summary?: string }): void {
    const full = { id: a.id, kind: a.kind, payload: a.payload ?? null, answerable: a.answerable ?? true, openedAt: Date.now(), state: "open" };
    this.asks.set(session, [...(this.asks.get(session) ?? []), full]);
    const summary = { id: a.id, kind: a.kind, answerable: full.answerable, openedAt: full.openedAt, summary: a.summary ?? summarize(a.kind, a.payload) };
    for (const r of this.askStreams) r.write(`event: ask\ndata: ${JSON.stringify({ session, ask: summary })}\n\n`);
  }

  askDone(session: string, id: string, by = "terminal"): void {
    this.asks.set(session, (this.asks.get(session) ?? []).filter((a) => a.id !== id));
    for (const r of this.askStreams) r.write(`event: ask-done\ndata: ${JSON.stringify({ session, id, by })}\n\n`);
  }

  /** Writes an SSE event to every session event stream. */
  emit(event: string, data: unknown, id?: number): void {
    for (const r of this.streams) r.write(`${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  /** What reached the daemon, without the host's own background checks (`status`, the ask stream). */
  get requests(): Seen[] { return this.seen.filter((s) => !/\/status$|^\/api\/asks\/events$/.test(s.url.split("?")[0]!)); }

  /** The requests that reached a route (the path before `?`). */
  hits(pattern: RegExp): Seen[] { return this.seen.filter((s) => pattern.test(s.url.split("?")[0]!)); }

  private handle(method: string, url: string, headers: IncomingHttpHeaders, body: string, res: ServerResponse, raw: Buffer): unknown {
    this.seen.push({ method, url, headers, body, raw });
    const json = (status: number, v: unknown, h: Record<string, string> = {}) =>
      res.writeHead(status, { "Content-Type": "application/json", ...h }).end(JSON.stringify(v));
    if (headers.host !== `127.0.0.1:${this.port}`) return json(403, { error: "bad host" });
    if (headers.authorization !== `Bearer ${this.token}` || this.rejectNext > 0) { if (this.rejectNext > 0) this.rejectNext--; return json(401, { error: "unauthorized" }); }
    if (headers.origin !== undefined) return json(403, { error: "bearer with origin" });
    const path = url.split("?")[0]!;
    const q = new URL(url, "http://x").searchParams;

    if (path === "/api/asks/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": hi\n\n");
      for (const [session, list] of this.asks) for (const a of list) res.write(`event: ask\ndata: ${JSON.stringify({ session, ask: { id: a.id, kind: a.kind, answerable: a.answerable, openedAt: a.openedAt, summary: summarize(a.kind, a.payload) } })}\n\n`);
      this.askStreams.add(res);
      res.on("close", () => this.askStreams.delete(res));
      return;
    }
    const m = /^\/api\/s\/([^/]+)\/(.+)$/.exec(path);
    if (!m) return json(404, { error: "not found" });
    const [, sid, rest] = m as unknown as [string, string, string];
    const given = this.answers[`${method} ${rest.replace(/^(asks\/)[^/]+/, "$1:id")}`];
    if (given) return json(given[0], given[1]);

    if (method === "GET" && rest === "status") return json(200, { known: this.known.has(sid), live: true, title: null });
    if (!this.known.has(sid)) return json(404, { error: "unknown session" });
    if (method === "GET" && rest === "index") return json(200, { seq: 3, title: "t", turns: [], asks: this.asks.get(sid) ?? [], protocol: { major: 1, minor: 0 } }, { ETag: '"3"', "Cache-Control": "no-cache", "Set-Cookie": "mdp=leak; Path=/" });
    if (method === "GET" && rest === "events") {
      this.lastEventIds.push(String(headers["last-event-id"] ?? ""));
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write(`event: index\nid: 3\ndata: ${JSON.stringify({ since: q.get("since") })}\n\n`);
      this.streams.add(res);
      res.on("close", () => { this.streams.delete(res); this.streamsClosed++; });
      return;
    }
    if (method === "GET" && /^t\/\d+$/.test(rest)) return json(200, { n: 1, rev: 7, sealed: true, items: [] }, { ETag: '"7"', "Cache-Control": q.get("rev") ? "public, max-age=31536000, immutable" : "no-cache" });
    // The review routes: echo the route and the query the daemon saw.
    if (method === "GET" && (/^changes\/t\/\d+$/.test(rest) || rest === "changes/file" || rest === "git" || rest === "git/file")) return json(200, { route: rest, query: Object.fromEntries(q) }, { ETag: '"c1"', "Cache-Control": q.get("rev") ? "public, max-age=31536000, immutable" : "no-cache" });
    // The agent routes (subagent-view): echo the route and the query the daemon saw; a run or agent at an explicit rev is `immutable` like a sealed one.
    if (method === "GET" && (rest === "agents" || /^a\/[^/]+(\/r\/\d+)?$/.test(rest) || /^changes\/a\/[^/]+$/.test(rest))) return json(200, { route: rest, query: Object.fromEntries(q) }, { ETag: '"a1"', "Cache-Control": q.get("rev") ? "public, max-age=31536000, immutable" : "no-cache" });
    if (method === "POST" && /^agents\/[^/]+\/stop$/.test(rest)) return json(200, { result: "stopped", route: rest });
    if (method === "GET" && rest === `blob/${HASH}`) { res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=31536000, immutable", "X-MDP-Truncated": "99999", "Set-Cookie": "k=v" }).end("blob text"); return; }
    if (method === "GET" && rest === "file") return json(200, { path: q.get("path") });
    if (method === "GET" && rest === "search") return json(200, { q: q.get("q"), in: q.get("in"), hits: [] });
    if (method === "GET" && rest === "draft") return json(200, { text: "", rev: 0 });
    if (method === "GET" && ["controls", "commands", "paths"].includes(rest)) return json(200, { ok: true, route: rest });
    if (method === "GET" && rest === "words") {
      if (headers["if-none-match"] === '"w1"') return res.writeHead(304, { ETag: '"w1"' }).end();
      return json(200, { rev: 1, words: ["allowList"] }, { ETag: '"w1"' });
    }
    // The attachments (viewer daemon: raw body, 20 MiB cap, JSON errors; reads carry the safe-to-show headers).
    if (method === "POST" && rest === "attachments") {
      if (raw.length > 20 * 1024 * 1024) return json(413, { error: "too_large", message: "over 20 MiB" });
      const id = createHash("sha256").update(raw).digest("hex").slice(0, 32);
      const name = q.get("name") ?? "";
      const type = String(headers["content-type"] ?? "application/octet-stream");
      this.attachments.set(`${sid}/${id}`, { bytes: raw, name, type });
      return json(201, { id, name, kind: type.startsWith("image/") ? "image" : "file", mediaType: type, size: raw.length });
    }
    const att = method === "GET" ? /^attachments\/([0-9a-f]{32})$/.exec(rest) : null;
    if (att) {
      const f = this.attachments.get(`${sid}/${att[1]}`);
      if (!f) return json(404, { error: "not_found" });
      res.writeHead(200, { "Content-Type": f.type, "Content-Length": String(f.bytes.length), "Content-Disposition": `inline; filename="${f.name}"`, "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable", "Set-Cookie": "k=v", "X-Secret": "no" }).end(f.bytes);
      return;
    }
    if (method === "POST" && (rest === "draft" || rest === "submit" || rest === "stop" || rest === "controls" || /^asks\/[^/]+\/answer$/.test(rest))) return json(200, { ok: true, route: rest });
    json(404, { error: "no route" });
  }

  async close(): Promise<void> {
    for (const r of [...this.streams, ...this.askStreams]) r.destroy();
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}
