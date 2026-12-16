import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { formatChecks, runChecks } from "./checks.ts";
import { cliHooks, extraCommands } from "./commands/index.ts";
import type { CliCommand, CliContext, CliFlags, CliHooks, CliIo } from "./cli-types.ts";
import { ControlError, ControlUnavailable, controlAlive, controlCall, type ControlCallOptions } from "./control.ts";
import { DEFAULT_DIST, Host } from "./host.ts";
import { DEFAULT_PORT } from "./http.ts";
import { hcPath } from "./bins.ts";
import { lastLines, tailLog } from "./logs.ts";
import { modules } from "./modules/index.ts";
import { DEFAULT_WEB_PORT } from "./tailscale/serve.ts";
import { installService, uninstallService, type ServiceDeps } from "./service/install.ts";
import { defaultRunner, type CommandRunner } from "./runner.ts";
import { spawnTransport, type TransportFactory } from "./spawn-transport.ts";
import { State } from "./state.ts";

export const USAGE = `herdr-mobile: host-side tool for Herdr mobile web

usage: herdr-mobile <command> [options]

commands:
`;

export interface CliDeps {
  env?: NodeJS.ProcessEnv;
  io?: CliIo;
  runner?: CommandRunner;
  coreTransport?: TransportFactory;
  dist?: string;
  state?: State;
  hooks?: CliHooks;
  /** The command that starts `run` in the background. Default: this same script and runtime. */
  runCommand?: { cmd: string; args: string[] };
  /** How long `start` waits for the host to answer. Default 15 s. */
  startTimeoutMs?: number;
  /** Overrides for `--service` (platform, home, uid, paths). Tests inject them. */
  service?: ServiceDeps;
}

export function nodeIo(): CliIo {
  return {
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    readLine: (prompt) =>
      new Promise((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        let answered = false;
        rl.question(prompt, (a) => { answered = true; rl.close(); resolve(a); });
        rl.once("close", () => { if (!answered) resolve(null); });
      }),
  };
}

export function parseArgs(argv: string[]): { command: string | undefined; args: string[]; flags: CliFlags } {
  const flags: CliFlags = { service: false, follow: false, lines: 50, json: false };
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--port") flags.port = Number(argv[++i]);
    else if (a.startsWith("--port=")) flags.port = Number(a.slice(7));
    else if (a === "--web-port") flags.webPort = Number(argv[++i]);
    else if (a.startsWith("--web-port=")) flags.webPort = Number(a.slice(11));
    else if (a === "--service") flags.service = true;
    else if (a === "-f" || a === "--follow") flags.follow = true;
    else if (a === "-n" || a === "--lines") flags.lines = Number(argv[++i]) || 50;
    else if (a === "--json") flags.json = true;
    else args.push(a);
  }
  return { command: args.shift(), args, flags };
}

export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

const KNOWN = new Set(["version", "pid", "startedAt", "uptimeMs", "url", "port", "core", "devices", "push", "lastError", "providerErrors", "web"]);

export function formatStatus(s: any): string {
  const core = s.core ?? {};
  const lines = [
    `herdr-mobile ${s.version} (pid ${s.pid}), up ${formatDuration(Number(s.uptimeMs) || 0)}`,
    `URL: ${s.url ?? `not published (local http://127.0.0.1:${s.port})`}`,
    `core: ${core.state}${core.version ? `, herdr-core ${core.version}` : ""}${core.error ? ` (${core.error})` : ""}`,
    `paired devices: ${s.devices}`,
    `push: ${s.push ? "on" : "off"}`,
    `last error: ${s.lastError ?? "none"}`,
  ];
  if (s.web) lines.splice(2, 0, `web origin: ${s.web.origin ?? `off (${s.web.reason ?? "unavailable"})`}`);
  for (const [k, v] of Object.entries(s)) if (!KNOWN.has(k)) lines.push(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  if (s.providerErrors) lines.push(`status provider errors: ${JSON.stringify(s.providerErrors)}`);
  return lines.join("\n") + "\n";
}

/** Runs the host in this process until it is told to stop. */
export const runCommand: CliCommand = {
  name: "run",
  summary: "run the host in the foreground",
  async run(ctx) {
    const host = new Host({ state: ctx.state, env: ctx.env, port: ctx.port, dist: ctx.dist, runner: ctx.runner, coreTransport: ctx.coreTransport, modules });
    try {
      await host.start();
    } catch (e) {
      ctx.io.err(`herdr-mobile: ${(e as Error).message}\n`);
      return 1;
    }
    const quit = () => void host.shutdown();
    process.once("SIGINT", quit);
    process.once("SIGTERM", quit);
    process.on("unhandledRejection", (e) => host.reportError(e));
    await host.done;
    process.off("SIGINT", quit);
    process.off("SIGTERM", quit);
    return 0;
  },
};

async function waitFor(cond: () => Promise<boolean>, timeoutMs: number, everyMs = 100): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return false;
}

function selfCommand(): { cmd: string; args: string[] } {
  // Same runtime flags (tsx loaders included) and script, with `run`.
  return { cmd: process.execPath, args: [...process.execArgv, process.argv[1] ?? fileURLToPath(import.meta.url), "run"] };
}

export function startCommand(deps: CliDeps = {}): CliCommand {
  return {
    name: "start",
    summary: "check, start the host in the background and publish it",
    async run(ctx) {
      const { io } = ctx;
      const report = await runChecks({ run: ctx.runner, coreTransport: ctx.coreTransport, dist: ctx.dist, bins: { env: ctx.env } });
      io.out(`Checks:\n${formatChecks(report)}\n`);
      if (!report.allOk) io.out("Some checks failed; continuing with the parts that do not need them.\n");
      ctx.state.ensure();
      const alreadyRunning = await ctx.running();
      if (ctx.flags.service) {
        const code = await installService(ctx, deps.service);
        if (code !== 0) return code;
      } else if (alreadyRunning) io.out("herdr-mobile is already running.\n");
      else {
        const logPath = ctx.state.path("host.log");
        const fd = openSync(logPath, "a", 0o600);
        const how = deps.runCommand ?? selfCommand();
        const args = [...how.args, ...(ctx.flags.port !== undefined ? ["--port", String(ctx.flags.port)] : [])];
        let exited: number | null | undefined;
        const child = spawn(how.cmd, args, { detached: true, stdio: ["ignore", fd, fd], env: ctx.env });
        child.on("exit", (code) => { exited = code; });
        child.on("error", (e) => io.err(`could not start the host: ${e.message}\n`));
        child.unref();
        closeSync(fd);
        await waitFor(async () => exited !== undefined || (await ctx.running()), deps.startTimeoutMs ?? 15000);
        if (exited !== undefined || !(await ctx.running())) {
          let tail = "";
          try { tail = lastLines(readFileSync(logPath, "utf8"), 15); } catch { /* no log */ }
          io.err(`the host did not start${exited !== undefined ? ` (exited ${exited})` : " in time"}. Log (${logPath}):\n${tail}`);
          return 1;
        }
      }
      let url = ((await ctx.call<any>("status")) ?? {}).url as string | null;
      const info = { url, report, alreadyRunning };
      for (const hook of (deps.hooks ?? cliHooks).onStarted) {
        try {
          const r = await hook(ctx, { ...info, url });
          if (r && typeof r.url === "string") {
            url = r.url;
            await ctx.call("set-url", { url });
          }
        } catch (e) {
          io.err(`start step failed: ${(e as Error).message}\n`);
        }
      }
      io.out(url ? `herdr-mobile is running at ${url}\n` : `herdr-mobile is running locally on http://127.0.0.1:${ctx.port} (not published on the tailnet).\n`);
      return 0;
    },
  };
}

export function stopCommand(deps: CliDeps = {}): CliCommand {
  return {
    name: "stop",
    summary: "stop the host and undo what start published",
    async run(ctx) {
      const running = await ctx.running();
      // Hooks first, while the host still answers (they may read its state).
      for (const hook of (deps.hooks ?? cliHooks).onStopping) {
        try { await hook(ctx); } catch (e) { ctx.io.err(`stop step failed: ${(e as Error).message}\n`); }
      }
      if (ctx.flags.service) return uninstallService(ctx, deps.service);
      if (!running) {
        ctx.io.out("herdr-mobile is not running.\n");
        return 0;
      }
      await ctx.call("stop");
      const gone = await waitFor(async () => !(await ctx.running()), 10000);
      ctx.io.out(gone ? "herdr-mobile stopped.\n" : "herdr-mobile was asked to stop but still answers.\n");
      return gone ? 0 : 1;
    },
  };
}

export const statusCommand: CliCommand = {
  name: "status",
  summary: "uptime, URL, core, devices, push, last error",
  async run(ctx) {
    if (!(await ctx.running())) {
      ctx.io.out("herdr-mobile is not running.\n");
      return 1;
    }
    const s = await ctx.call("status");
    ctx.io.out(ctx.flags.json ? JSON.stringify(s, null, 2) + "\n" : formatStatus(s));
    return 0;
  },
};

export const logsCommand: CliCommand = {
  name: "logs",
  summary: "show host.log (-f to follow, -n N lines)",
  async run(ctx) {
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once("SIGINT", stop);
    await tailLog(ctx.state.path("host.log"), { lines: ctx.flags.lines, follow: ctx.flags.follow, out: ctx.io.out, signal: abort.signal });
    process.off("SIGINT", stop);
    return 0;
  },
};

export function commandsFor(deps: CliDeps = {}): CliCommand[] {
  return [runCommand, startCommand(deps), stopCommand(deps), statusCommand, logsCommand, ...extraCommands];
}

export async function main(argv: string[] = process.argv.slice(2), deps: CliDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const io = deps.io ?? nodeIo();
  const { command, args, flags } = parseArgs(argv);
  const commands = commandsFor(deps);
  const cmd = commands.find((c) => c.name === command);
  if (!cmd) {
    io.out(USAGE + commands.map((c) => `  ${c.name.padEnd(10)}${c.summary}`).join("\n") + "\n");
    return command && command !== "help" && command !== "--help" ? 2 : 0;
  }
  if (process.platform === "win32") {
    io.err("herdr-mobile does not support Windows hosts yet.\n");
    return 1;
  }
  const state = deps.state ?? new State({ env });
  const socketPath = state.path("control.sock");
  const ctx: CliContext = {
    io, env, state, socketPath,
    runner: deps.runner ?? defaultRunner,
    coreTransport: deps.coreTransport ?? (() => spawnTransport(env.HERDR_MOBILE_HC ?? hcPath({ env }) ?? "hc", ["connect"])),
    dist: deps.dist ?? env.HERDR_MOBILE_DIST ?? DEFAULT_DIST,
    flags,
    port: flags.port ?? (Number(env.HERDR_MOBILE_PORT) || DEFAULT_PORT),
    webPort: flags.webPort || Number(env.HERDR_MOBILE_WEB_PORT) || DEFAULT_WEB_PORT,
    running: () => controlAlive(socketPath),
    call: (name, a, opts: ControlCallOptions = {}) =>
      controlCall(socketPath, name, a, {
        onAsk: async (prompt) => (await io.readLine(prompt)) ?? "",
        ...opts,
      }),
  };
  try {
    return await cmd.run(ctx, args);
  } catch (e) {
    if (e instanceof ControlUnavailable) io.err("herdr-mobile is not running. Start it with `herdr-mobile start`.\n");
    else if (e instanceof ControlError) io.err(`herdr-mobile: ${e.message}\n`);
    else io.err(`herdr-mobile: ${(e as Error).message}\n`);
    return 1;
  }
}

if (process.argv[1] && (import.meta.url === new URL(process.argv[1], "file://").href || process.argv[1].endsWith("cli.ts") || process.argv[1].endsWith("cli.js"))) {
  main().then((code) => { process.exitCode = code; });
}
