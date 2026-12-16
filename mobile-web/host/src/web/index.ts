/**
 * Web panes for the phone: the second origin (a streaming proxy to a `localhost` port that a web pane in
 * the layout names), the ticket API on the app origin, and the grants that tie them together.
 * Pages never run on the app's origin. See ../../README.md ("Web origin").
 */
import { mkdirSync } from "node:fs";
import type { Duplex } from "node:stream";
import type { Host } from "../host.ts";
import { thisMachineName } from "../machine-name.ts";
import { onDeviceRevoked } from "../pairing/pair.ts";
import { HttpError } from "../router.ts";
import { DEFAULT_PORT } from "../http.ts";
import { serveWebFile } from "../tailscale/serve.ts";
import { bridge, routeCommand, type MachineRoute } from "./bridge.ts";
import { Grants, type Scope } from "./grants.ts";
import { loopbackTarget, sameUrl, webUrls } from "./layout.ts";
import { WebProxy, OPEN_PATH } from "./proxy.ts";
import { childDuplex, dialLocal } from "./upstream.ts";

export interface WebOptions {
  /** The local listener's port: `HERDR_MOBILE_WEB_LISTEN_PORT`, else the app port + 1 (8078); 0 picks a free one. */
  listenPort?: number;
  /**
   * The web origin the phone opens (`https://<tailnet name>:8444`). Set here for tests; otherwise `start` tells the
   * host (control command `set-web`), or it is read from the `serve-web.json` record, or, with nothing
   * published at all, it is the local listener.
   */
  publicOrigin?: string | null;
  now?: () => number;
  /** A remote machine that gives no byte within this time gets a 502 page. Default 10 s. */
  connectTimeoutMs?: number;
  /** The machine's `herdr-app` layout document value (`doc.get`). `machine` is null for this computer. */
  readLayout?: (machine: string | null) => Promise<unknown>;
  /** `machine.list`'s machines. */
  listMachines?: () => Promise<{ name: string; target?: string; via?: boolean }[]>;
  /** This computer's machine name. */
  machineName?: string;
}

export interface WebInfo { available: boolean; origin: string | null; reason?: string }

const isString = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export class Web {
  readonly grants: Grants;
  readonly proxy: WebProxy;
  private explicit: { origin: string | null; reason?: string } | undefined;
  private listenError: string | null = null;
  private listening = false;
  private machineName: string;

  constructor(readonly host: Host, private opts: WebOptions = {}) {
    this.grants = new Grants(opts.now);
    this.machineName = opts.machineName ?? thisMachineName();
    if (opts.publicOrigin !== undefined) this.explicit = { origin: opts.publicOrigin, ...(opts.publicOrigin === null ? { reason: "no web origin" } : {}) };
    const env = host.env.HERDR_MOBILE_WEB_LISTEN_PORT;
    const appPort = Number(host.env.HERDR_MOBILE_PORT) || DEFAULT_PORT;
    const configured = opts.listenPort ?? (env !== undefined && env !== "" ? Number(env) : host.http.configuredPort === 0 ? 0 : (host.http.configuredPort || appPort) + 1);
    this.proxy = new WebProxy({
      grants: this.grants,
      dial: (scope) => this.dial(scope),
      secure: () => (this.info().origin ?? "").startsWith("https:"),
      hostPorts: () => this.hostPorts(),
      port: configured,
      ...(opts.connectTimeoutMs !== undefined ? { connectTimeoutMs: opts.connectTimeoutMs } : {}),
      log: host.log,
    });
  }

  // ---- origin ------------------------------------------------------------------------------

  /** `start` publishes (or fails to publish) the web port and tells the host. */
  setOrigin(origin: string | null, reason?: string): void {
    this.explicit = { origin, ...(origin === null ? { reason: reason ?? "the web origin is not published" } : {}) };
  }

  info(): WebInfo {
    if (!this.listening) return { available: false, origin: null, reason: this.listenError ?? "the web listener is not running" };
    const e = this.explicit;
    if (e) return e.origin ? { available: true, origin: e.origin } : { available: false, origin: null, reason: e.reason ?? "the web origin is not published" };
    let recorded: string | undefined;
    try { recorded = serveWebFile(this.host.state).load()?.url; } catch { /* a corrupt record is `status`'s to report */ }
    if (recorded) return { available: true, origin: recorded };
    // Nothing published: a plain run (tests, or before `start` finished), where the local listener is the origin.
    if (this.host.url === null) return { available: true, origin: `http://127.0.0.1:${this.proxy.port}` };
    return { available: false, origin: null, reason: "this host was started without the web origin; run `herdr-mobile start` again" };
  }

  private hostPorts(): number[] {
    const ports = [this.proxy.port];
    const o = this.info().origin;
    if (o) { try { const u = new URL(o); ports.push(u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80); } catch { /* none */ } }
    return ports;
  }

  async listen(): Promise<void> {
    try {
      await this.proxy.listen();
      this.listening = true;
      this.host.log(`web origin listening on 127.0.0.1:${this.proxy.port}`);
    } catch (e) {
      this.listenError = `the web listener could not start (${(e as Error).message}); set HERDR_MOBILE_WEB_LISTEN_PORT to a free port`;
      this.host.log(`web: ${this.listenError}`);
    }
  }

  // ---- upstream ----------------------------------------------------------------------------

  private controlDir(): string {
    const dir = this.host.state.path("tunnels");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  private dial(scope: Scope): Duplex {
    if (scope.local || !scope.route) return dialLocal(scope.host, scope.port);
    const { cmd, args } = routeCommand(scope.route, bridge(scope.host, scope.port), this.controlDir());
    let tail = "";
    const child = this.host.spawn(cmd, args);
    return childDuplex(child, (t) => { tail = (tail + t).slice(-500); if (/\S/.test(t)) this.host.log(`web: ${scope.machine}: ${tail.trim().split("\n").pop()}`); });
  }

  // ---- tickets -----------------------------------------------------------------------------

  private async layout(machine: string | null): Promise<unknown> {
    if (this.opts.readLayout) return this.opts.readLayout(machine);
    const r: any = await this.host.core.call("doc.get", { name: "herdr-app", on: machine }, 8000);
    return r?.value;
  }

  private async machines(): Promise<{ name: string; target?: string; via?: boolean }[]> {
    if (this.opts.listMachines) return this.opts.listMachines();
    const r: any = await this.host.core.call("machine.list", {}, 8000);
    return Array.isArray(r?.machines) ? r.machines : [];
  }

  /** `POST /api/web/open`. */
  async open(deviceId: string, body: unknown): Promise<{ url: string }> {
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    if (!isString(b.machine) || !isString(b.url) || b.machine.length > 200 || b.url.length > 4096) throw new HttpError(400, "expected {machine, url}");
    try { new URL(b.url); } catch { throw new HttpError(400, "url is not a URL"); }
    const info = this.info();
    if (!info.available || !info.origin) throw new HttpError(409, `web pages are unavailable: ${info.reason ?? "no web origin"}`);

    const target = loopbackTarget(b.url);
    if ("error" in target) throw new HttpError(403, target.error);

    const local = b.machine === this.machineName;
    let route: MachineRoute | undefined;
    if (!local) {
      let list;
      try { list = await this.machines(); } catch (e) { throw new HttpError(502, `herdr-core can't be reached: ${(e as Error).message}`); }
      const m = list.find((x) => x?.name === b.machine);
      if (!m) throw new HttpError(403, `${b.machine} is not a machine this computer knows`);
      if (!isString(m.target)) throw new HttpError(502, `${b.machine} has no route`);
      route = { target: m.target, via: m.via === true };
    }
    let doc: unknown;
    try { doc = await this.layout(local ? null : b.machine); } catch (e) {
      throw new HttpError(502, `${b.machine}'s layout can't be read: ${(e as Error).message}`);
    }
    if (!webUrls(doc).some((u) => sameUrl(u, b.url as string))) throw new HttpError(403, "no web pane in that machine's layout shows this url");

    const ticket = this.grants.issueTicket({
      deviceId, machine: b.machine, local, host: target.host, port: target.port, authority: target.authority, ...(route ? { route } : {}),
    });
    return { url: `${info.origin}${OPEN_PATH}?t=${ticket}&to=${encodeURIComponent(target.pathAndQuery)}` };
  }
}

export function createWeb(host: Host, opts: WebOptions = {}): Web {
  const web = new Web(host, opts);
  const r = host.http.router;
  r.add("GET", "/api/web", () => web.info());
  r.add("POST", "/api/web/open", (req) => web.open(String(req.device!.id), req.body));
  onDeviceRevoked(host, (d) => web.grants.revokeDevice(d.id));
  host.control.add("set-web", ({ args }) => {
    const a = (args ?? {}) as { origin?: unknown; reason?: unknown };
    web.setOrigin(typeof a.origin === "string" ? a.origin : null, typeof a.reason === "string" ? a.reason : undefined);
  });
  host.status.add("web", () => ({ web: { ...web.info(), listenPort: web.proxy.port || null } }));
  host.onStopping(() => web.proxy.close());
  return web;
}

/** Registered in modules/index.ts. The listener starts with the host (before HTTP listens); a failure to bind is reported in `status`, not fatal. */
export async function startWeb(host: Host, opts: WebOptions = {}): Promise<Web> {
  const web = createWeb(host, opts);
  await web.listen();
  return web;
}

export const webModule = async (host: Host): Promise<void> => { await startWeb(host); };
