import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";

/** A paired phone, as pairing's `authenticateDevice` returns it. Pairing may add fields. */
export interface Device {
  id: string;
  name: string;
  [k: string]: unknown;
}

export type Auth = "device" | "open";

export interface ApiRequest {
  method: string;
  /** Pathname without the query. */
  path: string;
  /** `:name` segments of the pattern (or named groups of a RegExp). */
  params: Record<string, string>;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  /** Parsed JSON body; undefined when the body was empty or the method has none. */
  body: unknown;
  /** Set on `auth: "device"` routes. */
  device: Device | null;
  remoteAddress: string | undefined;
  raw: IncomingMessage;
}

/** Return a value (sent as JSON, 200), `reply(...)` for another status, or throw `HttpError`. */
export type ApiHandler = (req: ApiRequest) => unknown | Promise<unknown>;

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly headers: Record<string, string> = {}) {
    super(message);
    this.name = "HttpError";
  }
}

/** A non-200 or no-content answer from a handler. */
export class Reply {
  constructor(readonly status: number, readonly body?: unknown, readonly headers: Record<string, string> = {}) {}
}
export const reply = (status: number, body?: unknown, headers?: Record<string, string>): Reply => new Reply(status, body, headers);

/** Where a stream handler writes. `send` returns false once the stream is closed. */
export interface StreamSink {
  /** One SSE event: `event: <name>` and `data: <JSON>`. */
  send(event: string, data: unknown): boolean;
  /** Ends the response. */
  close(): void;
  /** Bytes written but not yet taken by the client (the slow-consumer check). */
  buffered(): number;
}

/**
 * Runs once per stream, after auth. Send events through `sink` (also right away) and return the
 * unsubscribe, which runs when the client or the host closes the stream. Throw `HttpError` to refuse.
 */
export type StreamHandler = (req: ApiRequest, sink: StreamSink) => (() => void) | Promise<() => void>;

/**
 * A route that writes its own response (a pass-through: any status, headers and a streamed body).
 * It runs after auth, with the JSON body parsed as for `add` (unless the route is added with `rawBody`: then `body` is
 * undefined and the handler reads `req.raw` itself, with its own size limit). A thrown `HttpError` before the first
 * byte is answered as JSON; after that the handler owns the response.
 */
export type RawHandler = (req: ApiRequest, res: ServerResponse) => void | Promise<void>;

interface Route {
  method: string;
  matcher: (path: string) => Record<string, string> | null;
  handler: ApiHandler;
  auth: Auth;
  stream?: StreamHandler;
  raw?: RawHandler;
  /** The body is left unread on `req.raw` (an upload the handler streams or limits itself). */
  rawBody?: boolean;
}

function compile(pattern: string | RegExp): Route["matcher"] {
  if (pattern instanceof RegExp) {
    return (path) => {
      const m = pattern.exec(path);
      return m ? { ...(m.groups ?? {}) } : null;
    };
  }
  const want = pattern.split("/");
  return (path) => {
    const got = path.split("/");
    if (got.length !== want.length) return null;
    const params: Record<string, string> = {};
    for (let i = 0; i < want.length; i++) {
      const w = want[i]!;
      if (w.startsWith(":")) {
        let v: string;
        try { v = decodeURIComponent(got[i]!); } catch { return null; }
        if (!v) return null;
        params[w.slice(1)] = v;
      } else if (w !== got[i]) return null;
    }
    return params;
  };
}

export type Match =
  | { kind: "found"; route: Route; params: Record<string, string> }
  | { kind: "method"; allow: string[] }
  | { kind: "none" };

/** Where modules register their `/api` routes. */
export class Router {
  private routes: Route[] = [];

  /**
   * `path` is exact (`/api/machines`), has `:params` (`/api/pair/:id`), or is a RegExp (named groups become params).
   * `auth: "device"` requires a valid bearer token; `"open"` is for pairing and health only.
   * The default is "device", so a forgotten option fails closed.
   */
  add(method: string, path: string | RegExp, handler: ApiHandler, opts: { auth?: Auth } = {}): void {
    this.routes.push({ method: method.toUpperCase(), matcher: compile(path), handler, auth: opts.auth ?? "device" });
  }

  /**
   * A GET route that answers `text/event-stream` and stays open. It goes through the same
   * device auth as `add` (fetch with `Authorization: Bearer`, never a token in the URL).
   */
  addStream(path: string | RegExp, handler: StreamHandler): void {
    this.routes.push({ method: "GET", matcher: compile(path), handler: () => undefined, auth: "device", stream: handler });
  }

  /** Like `add` with `auth: "device"`, for a handler that writes the response itself. */
  addRaw(method: string, path: string | RegExp, handler: RawHandler, opts: { rawBody?: boolean } = {}): void {
    this.routes.push({ method: method.toUpperCase(), matcher: compile(path), handler: () => undefined, auth: "device", raw: handler, ...(opts.rawBody ? { rawBody: true } : {}) });
  }

  match(method: string, path: string): Match {
    const allow: string[] = [];
    for (const route of this.routes) {
      const params = route.matcher(path);
      if (!params) continue;
      if (route.method === method) return { kind: "found", route, params };
      allow.push(route.method);
    }
    return allow.length ? { kind: "method", allow } : { kind: "none" };
  }
}
