import { fileURLToPath } from "node:url";
import { hcPath } from "./bins.ts";
import { runChecks, type CheckReport } from "./checks.ts";
import { Control } from "./control.ts";
import { CoreLink } from "./core-link.ts";
import { DEFAULT_PORT, Http } from "./http.ts";
import { defaultRunner, type CommandRunner } from "./runner.ts";
import { defaultSpawn, spawnTransport, type SpawnFn, type TransportFactory } from "./spawn-transport.ts";
import { State } from "./state.ts";
import type { Backoff } from "../../app/src/core";

/** mobile-web/app/dist, from src/ or dist/ of the host alike. */
export const DEFAULT_DIST = fileURLToPath(new URL("../../app/dist", import.meta.url));
export const HOST_VERSION = "0.0.0";

export type StatusProvider = () => Record<string, unknown> | Promise<Record<string, unknown>>;

/** Where modules add fields to `status` (they appear at the top level of the status object). */
export class StatusRegistry {
  private providers = new Map<string, StatusProvider>();
  add(name: string, provider: StatusProvider): void { this.providers.set(name, provider); }
  async collect(): Promise<{ fields: Record<string, unknown>; errors: Record<string, string> }> {
    const fields: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const [name, p] of this.providers) {
      try { Object.assign(fields, await p()); } catch (e) { errors[name] = (e as Error).message; }
    }
    return { fields, errors };
  }
}

/** A module wires itself into the host: routes, control commands, status fields, shutdown work. */
export type HostModule = (host: Host) => void | Promise<void>;

export interface HostOptions {
  state?: State;
  env?: NodeJS.ProcessEnv;
  /** Default 8077. */
  port?: number;
  dist?: string;
  runner?: CommandRunner;
  /** A new connection to the local core. Default: spawn `hc connect`. */
  coreTransport?: TransportFactory;
  /** Starts a long-lived child (the bridge to a machine's port). Default: `child_process.spawn` with piped stdio. */
  spawn?: SpawnFn;
  coreBackoff?: Backoff;
  /** Default: timestamped line to stdout (which `start` points at host.log). */
  log?: (line: string) => void;
  modules?: HostModule[];
}

/** The running host process: the pieces and the registries modules extend. */
export class Host {
  readonly state: State;
  readonly env: NodeJS.ProcessEnv;
  readonly runner: CommandRunner;
  readonly dist: string;
  readonly http: Http;
  readonly control: Control;
  readonly core: CoreLink;
  readonly status = new StatusRegistry();
  readonly coreTransport: TransportFactory;
  readonly spawn: SpawnFn;
  readonly log: (line: string) => void;
  readonly startedAt = Date.now();
  private modules: HostModule[];
  private _url: string | null = null;
  private _lastError: string | null = null;
  private closers: (() => void | Promise<void>)[] = [];
  private stopping: Promise<void> | undefined;
  private resolveDone!: () => void;
  /** Resolves after shutdown finished. */
  readonly done = new Promise<void>((resolve) => { this.resolveDone = resolve; });

  constructor(opts: HostOptions = {}) {
    this.env = opts.env ?? process.env;
    this.state = opts.state ?? new State({ env: this.env });
    this.runner = opts.runner ?? defaultRunner;
    this.dist = opts.dist ?? this.env.HERDR_MOBILE_DIST ?? DEFAULT_DIST;
    this.log = opts.log ?? ((line) => console.log(`${new Date().toISOString()} ${line}`));
    this.spawn = opts.spawn ?? defaultSpawn;
    this.coreTransport = opts.coreTransport ?? (() => spawnTransport(this.env.HERDR_MOBILE_HC ?? hcPath({ env: this.env }) ?? "hc", ["connect"]));
    this.modules = opts.modules ?? [];
    this.http = new Http({ dist: this.dist, port: opts.port ?? (Number(this.env.HERDR_MOBILE_PORT) || DEFAULT_PORT), log: this.log });
    this.control = new Control(this.state.path("control.sock"));
    this.core = new CoreLink({ transport: this.coreTransport, ...(opts.coreBackoff ? { backoff: opts.coreBackoff } : {}), log: this.log });
    this.registerBuiltins();
  }

  /** The public https URL, once whoever publishes it (tailscale setup) called `setUrl`. */
  get url(): string | null { return this._url; }
  setUrl(url: string | null): void { this._url = url; }

  get lastError(): string | null { return this._lastError; }
  /** Remembers an error for `status` and logs it. */
  reportError(e: unknown): void {
    this._lastError = (e as Error)?.message ?? String(e);
    this.log(`error: ${this._lastError}`);
  }

  /** `fn` runs once at shutdown (before the server closes), in registration order. Failures are logged, not thrown. */
  onStopping(fn: () => void | Promise<void>): void { this.closers.push(fn); }

  /** The start checks with this host's runner and core transport. */
  runChecks(): Promise<CheckReport> {
    return runChecks({ run: this.runner, coreTransport: this.coreTransport, dist: this.dist, bins: { env: this.env } });
  }

  /** Starts everything: state, control socket (refuses a second host), modules, HTTP, core link. */
  async start(): Promise<void> {
    this.state.ensure();
    await this.control.listen();
    try {
      for (const m of this.modules) await m(this);
      const { port } = await this.http.listen();
      this.log(`listening on 127.0.0.1:${port}`);
    } catch (e) {
      await this.control.close();
      throw e;
    }
    this.core.start();
  }

  /** Runs the shutdown once: onStopping hooks, link, HTTP, socket. */
  shutdown(): Promise<void> {
    this.stopping ??= (async () => {
      for (const fn of this.closers) {
        try { await fn(); } catch (e) { this.log(`stopping hook failed: ${(e as Error).message}`); }
      }
      this.core.stop();
      await this.http.close();
      await this.control.close();
      this.resolveDone();
    })();
    return this.stopping;
  }

  private registerBuiltins(): void {
    this.control.add("status", () => this.statusObject());
    this.control.add("set-url", ({ args }) => {
      const url = (args as { url?: unknown } | null)?.url;
      this.setUrl(typeof url === "string" ? url : null);
    });
    this.control.add("stop", () => {
      // Answer first; the socket closes during shutdown.
      setTimeout(() => void this.shutdown(), 20);
      return { stopping: true };
    });
  }

  async statusObject(): Promise<Record<string, unknown>> {
    const { fields, errors } = await this.status.collect();
    return {
      version: HOST_VERSION,
      pid: process.pid,
      startedAt: this.startedAt,
      uptimeMs: Date.now() - this.startedAt,
      url: this.url,
      port: this.http.port,
      core: { state: this.core.state, version: this.core.version, error: this.core.lastError },
      // Pairing and push replace these through status providers.
      devices: 0,
      push: false,
      lastError: this.lastError,
      ...fields,
      ...(Object.keys(errors).length ? { providerErrors: errors } : {}),
    };
  }
}
