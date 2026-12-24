/**
 * `/api/mdp/:machine/:address/<path>` (design D3): the viewer daemon's session data API for one agent's session,
 * and nothing else. `<path>` is the viewer's own session-API path (`index`, `t/3?rev=2`, `events?since=5`, ...).
 *
 * - An allow-list maps each path to `/api/s/<sid>/...`; the session is the terminal's own (`sessionOf` of the
 *   core's record), never anything the phone sends. Anything else is a 404 with no daemon contact.
 * - The daemon's token is added here and never reaches the phone; only a few response headers pass back.
 * - Reads and the event stream are piped (no whole-response buffering); the upstream request ends when the
 *   phone's connection does.
 * - `POST attachments?name=` is the one raw upload: the body is not JSON and has its own limit (20 MiB + 64 KiB, `413`
 *   past it); it is read whole (so a retry or a 401 re-discovery can send it again), then sent to the daemon.
 *   `GET attachments/<id>` is piped like `blob`, with the headers that make the file safe to show.
 * - Writes (`draft`, `submit`, `stop`, `controls`, `asks/<id>/answer`, `agents/<id>/stop`) need the header `X-Request-Id`; a retry with the same id within
 *   10 minutes gets the first answer and sends nothing again. The body is limited like the host's other POSTs (64 KiB).
 */
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import { pipeline } from "node:stream";
import { HttpError, type ApiRequest } from "../router.ts";
import { actionsOf } from "../data/actions/common.ts";
import type { DataContext } from "../data/features.ts";
import { MdpUnavailable, type MdpClient } from "./client.ts";
import { sessionOf, coreAddress, whereIs } from "./session.ts";

const ASK_ID = /^[A-Za-z0-9._:@-]{1,200}$/;
/** An agent's id as the viewer daemon checks it (subagent-view D5): a teammate's address has an `@`; never a `/` or a leading `.`. */
const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/;
/** What a response from the daemon may carry back to the phone. */
const PASS_HEADERS = ["content-type", "etag", "cache-control", "content-encoding", "x-mdp-truncated"];
/** Passed back for an attachment read only: how to present the file, and what it may do. */
const ATTACHMENT_HEADERS = ["content-disposition", "content-security-policy", "x-content-type-options", "content-length"];
const MAX_WRITE_ANSWER = 1024 * 1024;
/** An upload: 20 MiB of file and a little for the daemon to count against. */
export const MAX_UPLOAD = 20 * 1024 * 1024 + 64 * 1024;
const MAX_UPLOAD_ANSWER = 1024;
const DRAIN_MS = 30_000;

interface Allowed {
  /** Under `/api/s/<sid>/`. */
  sub: string;
  /** Query parameters that pass. */
  query: string[];
  /** Content-addressed: its cache lifetime stays as the daemon says. */
  blob?: boolean;
  /** Also passes `content-disposition`, `content-security-policy`, `x-content-type-options` and `content-length` back. */
  attachment?: boolean;
  stream?: boolean;
  /** A revision named in the path (`t/3.2`). */
  rev?: string;
}

/** The phone's path (and method) to the daemon's; null when it is not one of the session data routes. */
export function allow(method: string, path: string): Allowed | null {
  if (method === "GET") {
    if (path === "index") return { sub: "index", query: [] };
    if (path === "events") return { sub: "events", query: ["since"], stream: true };
    if (path === "draft") return { sub: "draft", query: [] };
    if (path === "file") return { sub: "file", query: ["path"] };
    if (path === "search") return { sub: "search", query: ["q", "in"] };
    // The composer's controls (mode, model, effort), its slash commands, the files a `@` can name, and the conversation's words for completion.
    if (path === "controls") return { sub: "controls", query: [] };
    if (path === "commands") return { sub: "commands", query: [] };
    if (path === "paths") return { sub: "paths", query: ["q", "limit"] };
    if (path === "words") return { sub: "words", query: [] };
    // `t/<n>` with `?rev=<r>` (the viewer's own form), or `t/<n>.<r>`.
    let m = /^t\/(\d{1,9})(?:\.(\d{1,9}))?$/.exec(path);
    if (m) return { sub: `t/${m[1]}`, query: ["rev"], ...(m[2] ? { rev: m[2] } : {}) };
    // The review's change routes (viewer protocol 1.1): a turn's changes, a file's changes, the worktree's git diff.
    m = /^changes\/t\/(\d{1,9})(?:\.(\d{1,9}))?$/.exec(path);
    if (m) return { sub: `changes/t/${m[1]}`, query: ["rev", "path", "full", "ctx"], ...(m[2] ? { rev: m[2] } : {}) };
    if (path === "changes/file") return { sub: "changes/file", query: ["path", "ctx"] };
    if (path === "git") return { sub: "git", query: ["base"] };
    if (path === "git/file") return { sub: "git/file", query: ["base", "path", "full", "ctx"] };
    // The session's agents (subagent-view D6, D9): the list, one agent, one of its runs (`a/<id>/r/<k>` with `?rev=<r>`, or `a/<id>/r/<k>.<r>`),
    // and the agent's changes. Runs are not blobs, so an immutable answer is revalidated like a turn's.
    if (path === "agents") return { sub: "agents", query: [] };
    m = /^a\/([^/]+)$/.exec(path);
    if (m && AGENT_ID.test(m[1]!)) return { sub: `a/${m[1]}`, query: ["rev"] };
    m = /^a\/([^/]+)\/r\/(\d{1,9})(?:\.(\d{1,9}))?$/.exec(path);
    if (m && AGENT_ID.test(m[1]!)) return { sub: `a/${m[1]}/r/${m[2]}`, query: ["rev"], ...(m[3] ? { rev: m[3] } : {}) };
    m = /^changes\/a\/([^/]+)$/.exec(path);
    if (m && AGENT_ID.test(m[1]!)) return { sub: `changes/a/${m[1]}`, query: ["rev", "path", "full", "ctx"] };
    m = /^blob\/([0-9a-f]{40})$/.exec(path);
    if (m) return { sub: `blob/${m[1]}`, query: ["full"], blob: true };
    m = /^attachments\/([0-9a-f]{32})$/.exec(path);
    if (m) return { sub: `attachments/${m[1]}`, query: [], blob: true, attachment: true };
    return null;
  }
  if (method === "POST") {
    if (path === "attachments") return { sub: "attachments", query: ["name"] };
    if (path === "draft" || path === "submit" || path === "stop" || path === "controls") return { sub: path, query: [] };
    const m = /^asks\/([^/]+)\/answer$/.exec(path);
    if (m && ASK_ID.test(m[1]!)) return { sub: `asks/${m[1]}/answer`, query: [] };
    // Stop one agent (subagent-view D8), next to `stop`: the body is `{from?}`; the daemon de-duplicates on X-Request-Id too.
    const a = /^agents\/([^/]+)\/stop$/.exec(path);
    if (a && AGENT_ID.test(a[1]!)) return { sub: `agents/${a[1]}/stop`, query: [] };
  }
  return null;
}

/** The etag the phone sees names the session, so a terminal that later runs another session never revalidates into stale turns. */
export const tagOut = (sid: string, etag: string): string => etag.replace(/^(W\/)?"(.*)"$/, (_m, w, inner) => `${w ?? ""}"${sid}~${inner}"`);
export function tagIn(sid: string, header: string | undefined): string | undefined {
  if (!header) return undefined;
  const mine = header.split(",").map((t) => t.trim()).flatMap((t) => {
    const m = /^(W\/)?"([^"]*)"$/.exec(t);
    return m && m[2]!.startsWith(`${sid}~`) ? [`${m[1] ?? ""}"${m[2]!.slice(sid.length + 1)}"`] : [];
  });
  return mine.length ? mine.join(", ") : undefined;
}

function backHeaders(sid: string, blob: boolean, h: IncomingHttpHeaders, attachment = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of attachment ? [...PASS_HEADERS, ...ATTACHMENT_HEADERS] : PASS_HEADERS) { const v = h[k]; if (typeof v === "string") out[k] = v; }
  if (out.etag) out.etag = tagOut(sid, out.etag);
  // Immutable is for content-addressed blobs; a turn's URL names the terminal, not the session.
  if (!blob && out["cache-control"] && /immutable/.test(out["cache-control"])) out["cache-control"] = "private, max-age=0, must-revalidate";
  return out;
}

const fail = (e: unknown): HttpError => {
  if (e instanceof MdpUnavailable) return new HttpError(503, `the viewer is unavailable: ${e.message}`, {});
  return new HttpError(502, `the viewer daemon did not answer: ${(e as Error).message}`);
};

/** An answer to a write that is not kept for a retry: a daemon error, so the same request may run again. */
class Uncached extends Error {
  constructor(readonly status: number, readonly headers: Record<string, string>, readonly body: Buffer) { super("uncached"); }
}

interface Written { status: number; headers: Record<string, string>; body: Buffer }

export function registerProxy(ctx: DataContext, client: MdpClient): void {
  const actions = actionsOf(ctx);
  const thisMachine = ctx.exec.thisMachine;

  /** The phone's request resolved to the terminal's own session and the daemon's path (or the HttpError that says why not). */
  const resolve = (req: ApiRequest) => {
    let path: string, machine: string, address: string;
    try {
      path = decodeURIComponent(req.params.path!);
      machine = decodeURIComponent(req.params.machine!);
      address = decodeURIComponent(req.params.address!);
    } catch { throw new HttpError(400, "bad path"); }
    const rule = allow(req.method, path);
    if (!rule) throw new HttpError(404, "not found");

    const terminal = ctx.host.core.lines?.live().find((t) => t.address === coreAddress(machine, address, thisMachine));
    if (!terminal) throw new HttpError(404, `no terminal ${address}`);
    const sid = sessionOf(terminal);
    if (!sid) throw new HttpError(404, "that terminal has no Claude session");
    const on = whereIs(terminal.address, thisMachine).machine;

    const params = new URLSearchParams();
    for (const k of rule.query) { const v = req.query.get(k); if (v !== null) params.set(k, v); }
    if (rule.rev) params.set("rev", rule.rev);
    const target = `/api/s/${sid}/${rule.sub}${params.size ? `?${params}` : ""}`;
    const headers: Record<string, string> = { "x-mdp": "1" };
    for (const k of ["accept", "accept-encoding", "last-event-id"]) { const v = req.headers[k]; if (typeof v === "string") headers[k] = v; }
    const inm = tagIn(sid, req.headers["if-none-match"]);
    if (inm) headers["if-none-match"] = inm;

    return { rule, on, sid, target, headers };
  };

  const handler = async (req: ApiRequest, res: ServerResponse): Promise<void> => {
    const { rule, on, sid, target, headers } = resolve(req);
    if (req.method === "POST") return write(req, res, { on, sid, target, headers });

    const gone = new AbortController();
    res.on("close", () => gone.abort());
    let up;
    try { up = await client.request(on, { method: "GET", path: target, headers }, gone.signal); } catch (e) { if (gone.signal.aborted) return; throw fail(e); }
    if (gone.signal.aborted) { up.body.destroy(); return; }
    res.writeHead(up.status, { ...backHeaders(sid, !!rule.blob, up.headers, !!rule.attachment), ...(rule.stream ? { "X-Accel-Buffering": "no" } : {}) });
    if (rule.stream) res.flushHeaders();
    pipeline(up.body, res, () => { up.body.destroy(); });
  };

  /** The raw body, up to `limit`; past it the rest is read and thrown away (the phone sees the 413, not a reset) and it throws. */
  async function readBody(req: ApiRequest, limit: number): Promise<Buffer> {
    const src = req.raw;
    const tooLarge = () => new HttpError(413, "request body too large", { Connection: "close" });
    const declared = Number(req.headers["content-length"] ?? 0);
    const chunks: Buffer[] = [];
    let size = 0;
    let over = declared > limit;
    const stop = setTimeout(() => src.destroy(), DRAIN_MS);
    stop.unref?.();
    try {
      for await (const c of src) {
        if (over) continue;
        size += (c as Buffer).length;
        if (size > limit) { over = true; chunks.length = 0; continue; }
        chunks.push(c as Buffer);
      }
    } finally { clearTimeout(stop); }
    if (over) throw tooLarge();
    return Buffer.concat(chunks);
  }

  async function upload(req: ApiRequest, res: ServerResponse): Promise<void> {
    const { on, sid, target, headers } = resolve(req);
    const requestId = req.headers["x-request-id"];
    if (typeof requestId !== "string" || !requestId || requestId.length > 200) throw new HttpError(400, "X-Request-Id is required", { Connection: "close" });
    const body = await readBody(req, MAX_UPLOAD);
    const type = req.headers["content-type"];
    let out: Written;
    try {
      out = await actions.once(req, requestId, async () => {
        const up = await client.request(on, { method: "POST", path: target, headers: { ...headers, ...(typeof type === "string" ? { "content-type": type } : {}) }, body });
        const chunks: Buffer[] = [];
        let n = 0;
        for await (const c of up.body) { n += (c as Buffer).length; if (n > MAX_UPLOAD_ANSWER) { up.body.destroy(); throw new Error("the answer is too large"); } chunks.push(c as Buffer); }
        const r = { status: up.status, headers: backHeaders(sid, false, up.headers), body: Buffer.concat(chunks) };
        if (r.status >= 500) throw new Uncached(r.status, r.headers, r.body);
        return r;
      });
    } catch (e) {
      if (e instanceof Uncached) out = { status: e.status, headers: e.headers, body: e.body };
      else throw fail(e);
    }
    res.writeHead(out.status, { ...out.headers, "Content-Length": String(out.body.length) }).end(out.body);
  }

  async function write(req: ApiRequest, res: ServerResponse, o: { on: string; sid: string; target: string; headers: Record<string, string> }): Promise<void> {
    const requestId = req.headers["x-request-id"];
    if (typeof requestId !== "string" || !requestId || requestId.length > 200) throw new HttpError(400, "X-Request-Id is required");
    const body = JSON.stringify(req.body === undefined ? {} : req.body);
    let out: Written;
    try {
      out = await actions.once(req, requestId, async () => {
        const up = await client.request(o.on, { method: "POST", path: o.target, headers: { ...o.headers, "content-type": "application/json" }, body });
        const chunks: Buffer[] = [];
        let n = 0;
        for await (const c of up.body) { n += (c as Buffer).length; if (n > MAX_WRITE_ANSWER) { up.body.destroy(); throw new Error("the answer is too large"); } chunks.push(c as Buffer); }
        const r = { status: up.status, headers: backHeaders(o.sid, false, up.headers), body: Buffer.concat(chunks) };
        // A daemon error may be fixed by a retry (no waiter, a restart); only a real answer is kept for the 10 minutes.
        if (r.status >= 500) throw new Uncached(r.status, r.headers, r.body);
        return r;
      });
    } catch (e) {
      if (e instanceof Uncached) out = { status: e.status, headers: e.headers, body: e.body };
      else throw fail(e);
    }
    res.writeHead(out.status, { ...out.headers, "Content-Length": String(out.body.length) }).end(out.body);
  }

  // Before the generic POST route, which would parse the body as JSON: the router takes the first match.
  ctx.addRawRoute("POST", /^\/api\/mdp\/(?<machine>[^/]+)\/(?<address>[^/]+)\/(?<path>attachments)$/, upload, { rawBody: true });
  ctx.addRawRoute("GET", /^\/api\/mdp\/(?<machine>[^/]+)\/(?<address>[^/]+)\/(?<path>.+)$/, handler);
  ctx.addRawRoute("POST", /^\/api\/mdp\/(?<machine>[^/]+)\/(?<address>[^/]+)\/(?<path>.+)$/, handler);
}
