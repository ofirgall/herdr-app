import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CliContext } from "../cli-types.ts";
import { lastLines } from "../logs.ts";
import { MAC_LABEL, SYSTEMD_UNIT, buildPlist, buildUnit, type ServiceSpec } from "./units.ts";

export interface ServiceDeps {
  platform?: NodeJS.Platform;
  home?: string;
  uid?: number;
  execPath?: string;
  /** Absolute path of the cli script the service runs. Default: this package's src/cli.ts. */
  cliPath?: string;
  /** tsx's cli, put between the runtime and a `.ts` script. Default: resolved from node_modules. */
  tsxCli?: string | null;
  /** How long to wait for the host to appear or go away. Default 15 s. */
  waitMs?: number;
}

const CARRIED = ["HERDR_MOBILE_HOME", "HERDR_MOBILE_PORT", "HERDR_MOBILE_WEB_PORT", "HERDR_MOBILE_WEB_LISTEN_PORT", "HERDR_MOBILE_HC", "HERDR_MOBILE_DIST", "PATH"];

const resolved = (d: ServiceDeps) => ({
  platform: d.platform ?? process.platform,
  home: d.home ?? homedir(),
  uid: d.uid ?? process.getuid?.() ?? 0,
  waitMs: d.waitMs ?? 15000,
});

export const plistPath = (home: string) => join(home, "Library", "LaunchAgents", `${MAC_LABEL}.plist`);
export const unitPath = (home: string) => join(home, ".config", "systemd", "user", `${SYSTEMD_UNIT}.service`);

export function serviceSpec(ctx: CliContext, d: ServiceDeps = {}): ServiceSpec {
  const cliPath = d.cliPath ?? fileURLToPath(new URL("../cli.ts", import.meta.url));
  let tsxCli = d.tsxCli;
  if (tsxCli === undefined) {
    try { tsxCli = createRequire(import.meta.url).resolve("tsx/cli"); } catch { tsxCli = null; }
  }
  const env: Record<string, string> = {};
  for (const k of CARRIED) if (ctx.env[k]) env[k] = ctx.env[k]!;
  if (ctx.flags.port !== undefined) env.HERDR_MOBILE_PORT = String(ctx.flags.port);
  if (ctx.flags.webPort !== undefined) env.HERDR_MOBILE_WEB_PORT = String(ctx.flags.webPort);
  return {
    args: [d.execPath ?? process.execPath, ...(cliPath.endsWith(".ts") && tsxCli ? [tsxCli] : []), cliPath, "run"],
    env,
    logPath: ctx.state.path("host.log"),
  };
}

async function waitFor(cond: () => Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return cond();
}

const said = (r: { stderr: string; stdout: string; error?: string }) => (r.stderr || r.stdout || r.error || "").trim();

/** Writes and loads the per-user service, then waits for the host's control socket. Returns an exit code. */
export async function installService(ctx: CliContext, deps: ServiceDeps = {}): Promise<number> {
  const { platform, home, uid, waitMs } = resolved(deps);
  const { io, runner } = ctx;
  if (platform !== "darwin" && platform !== "linux") {
    io.err(`--service is not supported on ${platform}.\n`);
    return 1;
  }
  ctx.state.ensure();
  const spec = serviceSpec(ctx, deps);
  const down = () => waitFor(async () => !(await ctx.running()), waitMs);
  if (platform === "darwin") {
    const file = plistPath(home);
    const domain = `gui/${uid}`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, buildPlist(spec));
    if ((await runner("launchctl", ["print", `${domain}/${MAC_LABEL}`])).code === 0) {
      await runner("launchctl", ["bootout", `${domain}/${MAC_LABEL}`]);
      await down();
    }
    if (await ctx.running()) {
      io.err("a host started without --service is running. Run `herdr-mobile stop` first, then `start --service`.\n");
      return 1;
    }
    const r = await runner("launchctl", ["bootstrap", domain, file]);
    if (r.code !== 0) {
      io.err(`launchctl bootstrap failed: ${said(r)}\n`);
      return 1;
    }
  } else {
    const file = unitPath(home);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, buildUnit(spec));
    if (await ctx.running() && (await runner("systemctl", ["--user", "is-active", "--quiet", SYSTEMD_UNIT])).code !== 0) {
      io.err("a host started without --service is running. Run `herdr-mobile stop` first, then `start --service`.\n");
      return 1;
    }
    const wasActive = (await runner("systemctl", ["--user", "is-active", "--quiet", SYSTEMD_UNIT])).code === 0;
    await runner("systemctl", ["--user", "daemon-reload"]);
    const r = await runner("systemctl", ["--user", "enable", "--now", SYSTEMD_UNIT]);
    if (r.code !== 0) {
      io.err(`systemctl enable failed: ${said(r)}\n`);
      return 1;
    }
    if (wasActive) await runner("systemctl", ["--user", "restart", SYSTEMD_UNIT]);
  }
  if (!(await waitFor(() => ctx.running(), waitMs))) {
    let tail = "";
    try { tail = lastLines(readFileSync(spec.logPath, "utf8"), 15); } catch { /* no log */ }
    io.err(`the service was installed but the host did not answer in time. Log (${spec.logPath}):\n${tail}`);
    return 1;
  }
  io.out(`Installed the ${platform === "darwin" ? "LaunchAgent" : "systemd user unit"} ${platform === "darwin" ? plistPath(home) : unitPath(home)}; it starts at login.\n`);
  return 0;
}

/** Unloads and removes the service. The host stops through SIGTERM, which runs its onStopping steps. */
export async function uninstallService(ctx: CliContext, deps: ServiceDeps = {}): Promise<number> {
  const { platform, home, uid, waitMs } = resolved(deps);
  const { io, runner } = ctx;
  if (platform !== "darwin" && platform !== "linux") {
    io.err(`--service is not supported on ${platform}.\n`);
    return 1;
  }
  let file: string;
  if (platform === "darwin") {
    file = plistPath(home);
    const r = await runner("launchctl", ["bootout", `gui/${uid}/${MAC_LABEL}`]);
    if (r.code !== 0) io.out(`launchctl bootout: ${said(r) || `exit ${r.code}`} (not loaded?)\n`);
  } else {
    file = unitPath(home);
    const r = await runner("systemctl", ["--user", "disable", "--now", SYSTEMD_UNIT]);
    if (r.code !== 0) io.out(`systemctl disable: ${said(r) || `exit ${r.code}`} (not installed?)\n`);
  }
  let removed = false;
  try { rmSync(file); removed = true; } catch { /* absent */ }
  if (platform === "linux") await runner("systemctl", ["--user", "daemon-reload"]);
  const gone = await waitFor(async () => !(await ctx.running()), waitMs);
  io.out(`${removed ? `Removed ${file}.\n` : "No service file to remove.\n"}${gone ? "herdr-mobile stopped.\n" : "herdr-mobile still answers after the service was unloaded.\n"}`);
  return gone ? 0 : 1;
}
