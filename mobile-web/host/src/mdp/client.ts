/**
 * The host's HTTP client to a machine's viewer daemon (design D1). `dial(machine)` gives a byte stream
 * to the daemon's loopback port: a local socket for this computer, and for a remote machine the same
 * tunnel web panes use (`routeCommand` + `bridge` over ssh or the machine's `--via` line). On it, Node's
 * `http.request` sends `Host: 127.0.0.1:<port>` and `Authorization: Bearer <token>`.
 *
 * One keep-alive pool per machine (so one tunnel serves many requests); an idle tunnel closes after 60 s.
 * A refused connection or a 401 runs `--ensure` again and retries once (always for a read; for a write only
 * when nothing can have been delivered: refused, or a 401).
 */
import { Agent, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import type { Duplex } from "node:stream";
import { bridge, routeCommand, type MachineRoute } from "../web/bridge.ts";
import { childDuplex, dialLocal } from "../web/upstream.ts";
import type { SpawnFn } from "../spawn-transport.ts";
import type { MdpLinks } from "./link.ts";

export const IDLE_MS = 60_000;
export const LOOPBACK = "127.0.0.1";

export interface ClientOptions {
  links: MdpLinks;
  spawn: SpawnFn;
  /** The machine's route (`machine.list`'s target and via), or undefined when the core does not know it. */
  route: (machine: string) => Promise<MachineRoute | undefined>;
  /** ssh ControlPath folder (one ssh connection for all channels). */
  controlDir?: () => string;
  idleMs?: number;
  log?: (line: string) => void;
}

export interface DaemonRequest {
  method: "GET" | "POST";
  /** The daemon's path with its query, e.g. `/api/s/abc/index`. */
  path: string;
  headers?: OutgoingHttpHeaders;
  body?: string | Buffer;
}

export interface DaemonResponse {
  status: number;
  headers: IncomingMessage["headers"];
  /** The body, to read or pipe; destroying it ends the request (and an event stream upstream). */
  body: IncomingMessage;
}

export class MdpUnavailable extends Error {
  constructor(message: string, readonly kind: "missing" | "unreachable") { super(message); }
}

/** An agent whose sockets close after `idleMs` with no request on them; its connections are made by `make` (async: the route is read first). */
class IdleAgent extends Agent {
  private timers = new Map<Duplex, ReturnType<typeof setTimeout>>();
  constructor(private make: () => Promise<Duplex>, private idle: number) { super({ keepAlive: true }); }
  // The Agent accepts a connection delivered through the callback.
  override createConnection(_opts: unknown, cb?: (err: Error | null, s: Duplex) => void): any {
    this.make().then((s) => cb?.(null, s), (e) => cb?.(e as Error, undefined as never));
    return undefined;
  }
  override keepSocketAlive(socket: Duplex): any {
    const ok = (super.keepSocketAlive(socket as never) as unknown) !== false;
    if (ok) {
      const t = setTimeout(() => socket.destroy(), this.idle);
      t.unref?.();
      this.timers.set(socket, t);
    }
    return ok;
  }
  override reuseSocket(socket: Duplex, req: never): void {
    clearTimeout(this.timers.get(socket));
    this.timers.delete(socket);
    super.reuseSocket(socket as never, req);
  }
  closeAll(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.destroy();
  }
}

export class MdpClient {
  private pools = new Map<string, { agent: IdleAgent; port: number }>();

  constructor(private o: ClientOptions) {}

  /** A byte stream to the daemon at `port` on `machine`. */
  async dial(machine: string, port: number): Promise<Duplex> {
    if (machine === this.o.links.thisMachine) return dialLocal(LOOPBACK, port);
    const route = await this.o.route(machine);
    if (!route) throw new MdpUnavailable(`${machine} has no route`, "unreachable");
    const { cmd, args } = routeCommand(route, bridge(LOOPBACK, port), this.o.controlDir?.());
    let tail = "";
    const child = this.o.spawn(cmd, args);
    const d = childDuplex(child, (t) => { tail = (tail + t).slice(-500); });
    // A bridge that cannot reach the port exits at once: that is a refused connection.
    d.once("bridge-exit", (code: number) => d.destroy(Object.assign(new Error(`${machine}: bridge exited ${code}${tail.trim() ? `: ${tail.trim().split("\n").pop()}` : ""}`), { code: "ECONNREFUSED" })));
    return d;
  }

  private agentFor(machine: string, port: number): IdleAgent {
    const have = this.pools.get(machine);
    if (have && have.port === port) return have.agent;
    have?.agent.closeAll();
    const agent = new IdleAgent(async () => this.dial(machine, port), this.o.idleMs ?? IDLE_MS);
    this.pools.set(machine, { agent, port });
    return agent;
  }

  private send(machine: string, port: number, token: string, r: DaemonRequest, signal?: AbortSignal): Promise<DaemonResponse> {
    return new Promise((resolve, reject) => {
      const body = r.body === undefined ? undefined : typeof r.body === "string" ? Buffer.from(r.body) : r.body;
      const headers: OutgoingHttpHeaders = {
        ...(r.headers ?? {}),
        host: `${LOOPBACK}:${port}`,
        authorization: `Bearer ${token}`,
        ...(body ? { "content-length": String(body.length) } : {}),
      };
      const req = httpRequest({ agent: this.agentFor(machine, port), method: r.method, path: r.path, headers, host: LOOPBACK, port }, (res) => resolve({ status: res.statusCode ?? 502, headers: res.headers, body: res }));
      req.on("error", reject);
      if (signal) {
        if (signal.aborted) req.destroy(new Error("aborted"));
        else signal.addEventListener("abort", () => req.destroy(new Error("aborted")), { once: true });
      }
      req.end(body);
    });
  }

  /**
   * One request to the daemon of `machine`, with its token. Throws `MdpUnavailable` when there is no daemon to
   * ask (mdp missing, unreachable), or the connection error when the daemon failed twice.
   */
  async request(machine: string, r: DaemonRequest, signal?: AbortSignal): Promise<DaemonResponse> {
    let info = await this.o.links.ensure(machine);
    for (let attempt = 0; ; attempt++) {
      if (info.state === "missing" || info.state === "unreachable") throw new MdpUnavailable(info.reason, info.state);
      if (info.state !== "up") throw new MdpUnavailable("the viewer daemon is not known yet", "unreachable");
      try {
        const res = await this.send(machine, info.port, info.token, r, signal);
        if (res.status !== 401 || attempt > 0) return res;
        res.body.resume();
        this.o.log?.(`mdp: ${machine}: 401, discovering the daemon again`);
      } catch (e) {
        const refused = (e as NodeJS.ErrnoException).code === "ECONNREFUSED";
        if (signal?.aborted || attempt > 0 || (r.method !== "GET" && !refused)) {
          if (!signal?.aborted) void this.o.links.refresh(machine);
          throw e;
        }
        this.o.log?.(`mdp: ${machine}: ${(e as Error).message}, discovering the daemon again`);
      }
      info = await this.o.links.refresh(machine);
    }
  }

  close(): void {
    for (const p of this.pools.values()) p.agent.closeAll();
    this.pools.clear();
  }
}
