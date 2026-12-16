import { connect } from "node:net";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Core, CoreMismatchError, MissingCoreError, UnreachableError, checkHello, describeMismatch } from "../../app/src/core";
import { tailscalePath, type BinDeps } from "./bins.ts";
import type { CommandRunner } from "./runner.ts";
import type { TransportFactory } from "./spawn-transport.ts";

export type CheckId = "tailscale" | "https" | "core" | "sshd" | "dist";

export interface CheckResult {
  id: CheckId;
  ok: boolean;
  /** What was checked, one short line ("Tailscale is running"). */
  title: string;
  /** What is wrong, when it isn't ok. */
  message?: string;
  /** What to do about it, when it isn't ok. */
  fix?: string;
  /** Facts for later steps: the tailscale check puts `{ binary, dnsName, certDomains }` here. */
  details?: Record<string, unknown>;
}

export interface CheckReport {
  results: CheckResult[];
  /** Whether the check passed (false for unknown ids). Use it to skip the parts that need a failed check. */
  ok(id: CheckId): boolean;
  allOk: boolean;
}

export interface CheckDeps {
  run: CommandRunner;
  /** A new connection to the local core, as for CoreLink. */
  coreTransport: TransportFactory;
  platform?: NodeJS.Platform;
  /** Whether 127.0.0.1:port accepts a connection. Default: a TCP connect with timeout. */
  probeTcp?: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
  dist: string;
  bins?: BinDeps;
  sshPort?: number;
}

export const tcpProbe = (host: string, port: number, timeoutMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    const s = connect({ host, port });
    const done = (v: boolean) => { s.destroy(); resolve(v); };
    s.setTimeout(timeoutMs, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });

export async function checkTailscale(deps: CheckDeps): Promise<CheckResult[]> {
  const bin = tailscalePath(deps.bins);
  const notRunning = (message: string, fix: string): CheckResult[] => [
    { id: "tailscale", ok: false, title: "Tailscale is running and logged in", message, fix },
    { id: "https", ok: false, title: "Tailscale HTTPS is available", message: "not checked: Tailscale is not ready", fix: "Fix the Tailscale problem above first." },
  ];
  if (!bin) {
    return notRunning(
      "Tailscale was not found (no `tailscale` on PATH, no Tailscale.app).",
      "Install Tailscale from https://tailscale.com/download and log in, then run start again.",
    );
  }
  const r = await deps.run(bin, ["status", "--json"], { timeoutMs: 10000 });
  let status: any;
  try { status = JSON.parse(r.stdout); } catch { status = undefined; }
  if (!status || typeof status !== "object") {
    const said = (r.stderr || r.error || "").trim();
    return notRunning(
      `\`tailscale status\` gave no usable answer${said ? `: ${said}` : ""}.`,
      "Open the Tailscale app or run `tailscale up`, then run start again.",
    );
  }
  if (status.BackendState !== "Running") {
    const state = String(status.BackendState ?? "unknown");
    const fix = state === "NeedsLogin" || state === "NoState"
      ? "Log in: run `tailscale up` (or open the Tailscale app and sign in)."
      : "Turn Tailscale on: run `tailscale up` (or switch it on in the Tailscale app).";
    return notRunning(`Tailscale is not running (state: ${state}).`, fix);
  }
  const dnsName = typeof status.Self?.DNSName === "string" ? status.Self.DNSName.replace(/\.$/, "") : "";
  if (!dnsName) {
    return notRunning("Tailscale is up but this computer has no MagicDNS name.", "Enable MagicDNS at https://login.tailscale.com/admin/dns, then run start again.");
  }
  const certDomains: string[] = Array.isArray(status.CertDomains) ? status.CertDomains.filter((d: unknown) => typeof d === "string") : [];
  const details = { binary: bin, dnsName, certDomains };
  const https: CheckResult = certDomains.length
    ? { id: "https", ok: true, title: "Tailscale HTTPS is available", details }
    : {
        id: "https", ok: false, title: "Tailscale HTTPS is available",
        message: "HTTPS certificates are not enabled for this tailnet (phones need https to install the app and get push).",
        fix: "Turn on HTTPS Certificates at https://login.tailscale.com/admin/dns, then run start again.",
        details,
      };
  return [{ id: "tailscale", ok: true, title: `Tailscale is running (${dnsName})`, details }, https];
}

export async function checkCore(deps: CheckDeps): Promise<CheckResult> {
  const title = "herdr-core answers and is a supported version";
  const fail = (message: string, fix: string): CheckResult => ({ id: "core", ok: false, title, message, fix });
  let core: Core;
  try {
    core = await Core.connect(deps.coreTransport(), { helloTimeoutMs: 8000, skipCheck: true });
  } catch (e) {
    if (e instanceof MissingCoreError) {
      return fail("`hc` was not found (not on PATH, not in ~/.local/bin).", "Install Herdr 2 so `hc` is on your PATH (or in ~/.local/bin).");
    }
    const message = e instanceof UnreachableError || e instanceof CoreMismatchError ? e.message : (e as Error).message;
    return fail(`could not reach herdr-core: ${message}`, "Start the Herdr app (or herdr-core), then run start again.");
  }
  const hello = core.hello;
  core.close();
  const mismatch = checkHello(hello);
  if (mismatch) return fail(describeMismatch(mismatch), mismatch.kind === "newer" ? "Update the Herdr mobile host (git pull)." : "Update Herdr on this computer.");
  return { id: "core", ok: true, title: `herdr-core ${hello?.version ?? ""} is supported`.replace("  ", " "), details: { version: hello?.version } };
}

export async function checkSshd(deps: CheckDeps): Promise<CheckResult> {
  const probe = deps.probeTcp ?? tcpProbe;
  const port = deps.sshPort ?? 22;
  const title = `sshd accepts connections on 127.0.0.1:${port}`;
  if (await probe("127.0.0.1", port, 2000)) return { id: "sshd", ok: true, title };
  const platform = deps.platform ?? process.platform;
  const fix = platform === "darwin"
    ? "Turn on System Settings → General → Sharing → Remote Login."
    : platform === "linux"
      ? "Install and start the OpenSSH server, for example `sudo systemctl enable --now ssh` (the unit is `sshd` on some distributions)."
      : "Install and start an SSH server on this computer.";
  return { id: "sshd", ok: false, title, message: `nothing listens on 127.0.0.1:${port}, so the phone cannot open a shell on this computer.`, fix };
}

export function checkDist(deps: CheckDeps): CheckResult {
  const title = "the app is built";
  if (existsSync(join(deps.dist, "index.html"))) return { id: "dist", ok: true, title };
  return {
    id: "dist", ok: false, title,
    message: `${join(deps.dist, "index.html")} does not exist.`,
    fix: "Build the app: `cd mobile-web/app && npm ci && npm run build`.",
  };
}

/** Runs every check (in parallel; none throws). */
export async function runChecks(deps: CheckDeps): Promise<CheckReport> {
  const [ts, core, sshd] = await Promise.all([checkTailscale(deps), checkCore(deps), checkSshd(deps)]);
  const results = [...ts, core, sshd, checkDist(deps)];
  return { results, ok: (id) => results.some((r) => r.id === id && r.ok), allOk: results.every((r) => r.ok) };
}

/** The lines `start` prints for a report. */
export function formatChecks(report: CheckReport): string {
  return report.results
    .map((r) => (r.ok ? `  ok    ${r.title}` : `  FAIL  ${r.title}\n        ${r.message ?? ""}\n        Fix: ${r.fix ?? ""}`))
    .join("\n");
}
