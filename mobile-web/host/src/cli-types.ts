import type { CheckReport } from "./checks.ts";
import type { ControlCallOptions } from "./control.ts";
import type { CommandRunner } from "./runner.ts";
import type { State } from "./state.ts";
import type { TransportFactory } from "./spawn-transport.ts";

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
  /** Reads one line from the person at the terminal (null at end of input). */
  readLine(prompt: string): Promise<string | null>;
}

export interface CliFlags {
  /** `--port N` */
  port?: number;
  /** `--service` */
  service: boolean;
  /** `-f` / `--follow` */
  follow: boolean;
  /** `-n N` / `--lines N` */
  lines: number;
  /** `--json` */
  json: boolean;
  /** `--web-port N`: the https port of the web origin on the tailnet (default 8444). */
  webPort?: number;
}

export interface CliContext {
  io: CliIo;
  env: NodeJS.ProcessEnv;
  state: State;
  socketPath: string;
  runner: CommandRunner;
  coreTransport: TransportFactory;
  dist: string;
  flags: CliFlags;
  /** The host process's port (flag, env or default). */
  port: number;
  /** The https port of the web origin (flag, `HERDR_MOBILE_WEB_PORT` or 8444). */
  webPort: number;
  /** Whether a host answers on the control socket. */
  running(): Promise<boolean>;
  /**
   * Runs a control command on the running host. Questions from the host are asked
   * at the terminal (`io.readLine`); `opts.onAsk` overrides that; `opts.onEvent` receives events.
   */
  call<T = unknown>(cmd: string, args?: unknown, opts?: ControlCallOptions): Promise<T>;
}

/** A CLI subcommand. `args` are the positional words after the command name (flags removed). Return the exit code. */
export interface CliCommand {
  name: string;
  summary: string;
  run(ctx: CliContext, args: string[]): Promise<number>;
}

export interface StartInfo {
  /** The URL the host reports, null when nobody published one yet. */
  url: string | null;
  report: CheckReport;
  /** `start` found a host already running and did not spawn another. */
  alreadyRunning: boolean;
}

/**
 * Called by the CLI process, in order. `onStarted` runs after the host answers on the
 * socket; return `{url}` to publish the URL (sent to the host with `set-url` and printed).
 * `onStopping` runs before `stop` asks the host to exit, while it still answers.
 * Not run when the host is stopped by a signal or a service manager: put work that must
 * happen then in `host.onStopping` inside a module.
 */
export interface CliHooks {
  onStarted: ((ctx: CliContext, info: StartInfo) => Promise<{ url?: string } | void>)[];
  onStopping: ((ctx: CliContext) => Promise<void>)[];
}
