import qrcode from "qrcode-terminal";
import type { CliContext, StartInfo } from "../cli-types.ts";
import type { Host } from "../host.ts";
import { tailscalePath } from "../bins.ts";
import type { CommandRunner } from "../runner.ts";
import type { State } from "../state.ts";

/** What `start` added to `tailscale serve`, so `stop` removes only that. */
export interface ServeRecord {
  port: number;
  path: string;
  target: string;
  addedAt: string;
}

const HTTPS_PORT = 443;
const ALT_PORT = 8443;
const PATH = "/";

export const serveFile = (state: State) =>
  state.file<ServeRecord | null>("serve.json", {
    default: () => null,
    validate: (raw) => {
      if (raw === null) return null;
      const r = raw as Partial<ServeRecord>;
      if (!r || typeof r.port !== "number" || typeof r.path !== "string" || typeof r.target !== "string" || typeof r.addedAt !== "string") throw new Error("expected {port, path, target, addedAt}");
      return r as ServeRecord;
    },
  });

export const targetFor = (port: number): string => `http://127.0.0.1:${port}`;
export const publicUrl = (dnsName: string, httpsPort: number): string => `https://${dnsName.replace(/\.$/, "")}${httpsPort === 443 ? "" : `:${httpsPort}`}`;

export const addArgs = (httpsPort: number, target: string): string[] => ["serve", "--bg", `--https=${httpsPort}`, target];
export const offArgs = (httpsPort: number, path: string): string[] => ["serve", `--https=${httpsPort}`, ...(path === "/" ? [] : [`--set-path=${path}`]), "off"];

export type Analysis =
  | { kind: "unknown"; reason: string }
  | { kind: "funnel" }
  | { kind: "free" }
  | { kind: "ours" }
  | { kind: "taken"; what: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sameTarget = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/**
 * Reads the `serve status --json` and `funnel status --json` documents. Anything that
 * does not look like what tailscale 1.106 prints is "unknown": the caller changes nothing.
 */
export function analyze(serve: unknown, funnel: unknown, httpsPort: number, path: string, target: string): Analysis {
  for (const [name, doc] of [["serve", serve], ["funnel", funnel]] as const) {
    if (!isObj(doc)) return { kind: "unknown", reason: `\`tailscale ${name} status --json\` did not print a JSON object` };
    for (const key of ["TCP", "Web", "AllowFunnel"]) if (key in doc && !isObj(doc[key])) return { kind: "unknown", reason: `\`${key}\` in the ${name} status is not an object` };
  }
  const s = serve as Record<string, any>;
  const f = funnel as Record<string, any>;
  const onPort = (k: string) => k.endsWith(`:${httpsPort}`);
  for (const doc of [s, f]) {
    for (const [k, v] of Object.entries(doc.AllowFunnel ?? {})) if (onPort(k) && v === true) return { kind: "funnel" };
  }
  const webKeys = Object.keys(s.Web ?? {}).filter(onPort);
  let handler: unknown;
  for (const k of webKeys) {
    const web = s.Web[k];
    if (!isObj(web) || (web.Handlers !== undefined && !isObj(web.Handlers))) return { kind: "unknown", reason: `\`Web.${k}\` has an unexpected shape` };
    const h = (web.Handlers ?? {})[path];
    if (h !== undefined) handler = h;
  }
  if (handler !== undefined) {
    if (!isObj(handler)) return { kind: "unknown", reason: "a serve handler has an unexpected shape" };
    if (typeof handler.Proxy === "string") return sameTarget(handler.Proxy, target) ? { kind: "ours" } : { kind: "taken", what: `a proxy to ${handler.Proxy}` };
    const kind = Object.keys(handler)[0];
    if (!kind) return { kind: "unknown", reason: "a serve handler is empty" };
    return { kind: "taken", what: `a ${kind.toLowerCase()} handler` };
  }
  const tcp = (s.TCP ?? {})[String(httpsPort)];
  if (tcp !== undefined) {
    if (!isObj(tcp)) return { kind: "unknown", reason: `\`TCP.${httpsPort}\` has an unexpected shape` };
    if (!tcp.HTTPS) return { kind: "taken", what: "a TCP forwarder" };
  }
  return { kind: "free" };
}

interface Status { serve: unknown; funnel: unknown }

/** Both status documents, or a reason they could not be read. */
async function readStatus(run: CommandRunner, bin: string): Promise<Status | { error: string }> {
  const out: unknown[] = [];
  for (const sub of ["serve", "funnel"]) {
    const r = await run(bin, [sub, "status", "--json"], { timeoutMs: 10000 });
    if (r.code !== 0) return { error: `\`tailscale ${sub} status --json\` failed${(r.stderr || r.error) ? `: ${(r.stderr || r.error)!.trim()}` : ""}` };
    try { out.push(r.stdout.trim() === "" ? {} : JSON.parse(r.stdout)); } catch { return { error: `\`tailscale ${sub} status --json\` did not print JSON` }; }
  }
  return { serve: out[0], funnel: out[1] };
}

export interface ServeDeps {
  run: CommandRunner;
  state: State;
  bin: string;
  dnsName: string;
  /** The host's local port. */
  port: number;
  out: (text: string) => void;
  qr?: (url: string) => void;
  now?: () => Date;
}

/** The command as a person would type it: `tailscale ...` when it is on PATH, else the quoted full path. */
const shellCmd = (bin: string, args: string[]) => `${bin.endsWith("/tailscale") || bin === "tailscale" ? "tailscale" : JSON.stringify(bin)} ${args.join(" ")}`;

export function printQr(url: string, out: (t: string) => void): void {
  qrcode.generate(url, { small: true }, (q: string) => out(q + "\n"));
}

/** Publishes `127.0.0.1:port` on the tailnet. Returns the URL it is reachable at, or null when nothing was published. */
export async function setupServe(d: ServeDeps): Promise<{ url: string } | null> {
  const target = targetFor(d.port);
  const file = serveFile(d.state);
  const status = await readStatus(d.run, d.bin);
  const manual = (reason: string) => {
    d.out(`tailscale serve: ${reason}. Nothing was changed. To publish it yourself, run:\n  ${shellCmd(d.bin, addArgs(HTTPS_PORT, target))}\n`);
    return null;
  };
  if ("error" in status) return manual(status.error);
  const a = analyze(status.serve, status.funnel, HTTPS_PORT, PATH, target);
  switch (a.kind) {
    case "unknown":
      return manual(`could not understand the Tailscale serve state (${a.reason})`);
    case "funnel":
      d.out(`tailscale serve: refusing to publish: Tailscale Funnel is on for port ${HTTPS_PORT}, which would expose this to the internet. Turn it off (\`tailscale funnel ${HTTPS_PORT} off\`) or use another port, then run start again.\n`);
      return null;
    case "taken": {
      const url = publicUrl(d.dnsName, ALT_PORT);
      const altUsed = analyze(status.serve, status.funnel, ALT_PORT, PATH, target);
      d.out(`tailscale serve: https port ${HTTPS_PORT} already serves ${a.what} at ${PATH}, so nothing was changed in Tailscale.\n`);
      if (altUsed.kind === "free" || altUsed.kind === "ours") d.out(`To use port ${ALT_PORT} instead, run:\n  ${shellCmd(d.bin, addArgs(ALT_PORT, target))}\nIt would be reachable at ${url}\n`);
      else d.out(`Port ${ALT_PORT} is in use too; pick another HTTPS port (443, 8443 or 10000) and run:\n  ${shellCmd(d.bin, addArgs(ALT_PORT, target))}\n`);
      return null;
    }
    case "ours":
      d.out(`tailscale serve: ${publicUrl(d.dnsName, HTTPS_PORT)} already points at ${target}; reusing it.\n`);
      break;
    case "free": {
      const r = await d.run(d.bin, addArgs(HTTPS_PORT, target), { timeoutMs: 20000 });
      if (r.code !== 0) return manual(`\`${shellCmd(d.bin, addArgs(HTTPS_PORT, target))}\` failed${(r.stderr || r.error) ? ` (${(r.stderr || r.error)!.trim()})` : ""}`);
      file.save({ port: HTTPS_PORT, path: PATH, target, addedAt: (d.now?.() ?? new Date()).toISOString() });
      break;
    }
  }
  const url = publicUrl(d.dnsName, HTTPS_PORT);
  d.out(`Open on your phone (same tailnet): ${url}\n`);
  (d.qr ?? ((u) => printQr(u, d.out)))(url);
  return { url };
}

/** Removes only what serve.json recorded, then clears it. Safe to call twice. */
export async function teardownServe(d: { run: CommandRunner; state: State; bin: string; out: (t: string) => void }): Promise<void> {
  const file = serveFile(d.state);
  const rec = file.load();
  if (!rec) return;
  const status = await readStatus(d.run, d.bin);
  const keep = (why: string) => d.out(`tailscale serve: ${why}; leaving it and keeping serve.json. Remove it yourself if you want:\n  ${shellCmd(d.bin, offArgs(rec.port, rec.path))}\n`);
  if ("error" in status) return keep(`could not read the serve state (${status.error})`);
  const a = analyze(status.serve, status.funnel, rec.port, rec.path, rec.target);
  if (a.kind === "unknown") return keep(`the serve state has an unknown shape (${a.reason})`);
  if (a.kind === "ours") {
    const r = await d.run(d.bin, offArgs(rec.port, rec.path), { timeoutMs: 20000 });
    if (r.code !== 0) return keep(`\`serve off\` failed${(r.stderr || r.error) ? ` (${(r.stderr || r.error)!.trim()})` : ""}`);
    d.out(`tailscale serve: removed the entry for ${rec.target} on https port ${rec.port}.\n`);
  } else if (a.kind === "free") {
    d.out("tailscale serve: our entry is already gone.\n");
  } else {
    d.out(`tailscale serve: the handler at port ${rec.port} ${rec.path} is no longer ours (it was changed since start), so it was left alone.\n`);
  }
  file.save(null);
}

/** `start` hook: publish after the checks passed. */
export async function serveOnStarted(ctx: CliContext, info: StartInfo, over: Partial<ServeDeps> = {}): Promise<{ url?: string } | void> {
  if (!info.report.ok("tailscale") || !info.report.ok("https")) return;
  const details = info.report.results.find((r) => r.id === "tailscale")?.details as { binary?: string; dnsName?: string } | undefined;
  if (!details?.binary || !details.dnsName) return;
  const r = await setupServe({ run: ctx.runner, state: ctx.state, bin: details.binary, dnsName: details.dnsName, port: ctx.port, out: ctx.io.out, ...over });
  return r ?? undefined;
}

/** `stop` hook. */
export async function serveOnStopping(ctx: CliContext): Promise<void> {
  const bin = tailscalePath({ env: ctx.env });
  if (!bin) return;
  await teardownServe({ run: ctx.runner, state: ctx.state, bin, out: ctx.io.out });
}

/** Host module: also tears down when the host stops by signal or by a service manager. */
export function tailscaleModule(host: Host): void {
  host.onStopping(async () => {
    const bin = tailscalePath({ env: host.env });
    if (!bin) return;
    await teardownServe({ run: host.runner, state: host.state, bin, out: host.log });
  });
}
