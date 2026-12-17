/**
 * One link per machine to its markdown viewer daemon (design D1): `mdp daemon --ensure` finds (or
 * starts) the daemon and prints `{port, token, version, protocol}`. This computer runs it locally,
 * a remote machine through the core's `machine.exec`; the argv is fixed, so this is not a generic exec.
 *
 * States: `unknown` (not asked yet), `up`, `missing` (no `mdp` on the machine's PATH) and `unreachable`
 * (it did not answer, answered nonsense, or is too old). A failure is retried with a backoff of 5 s, 30 s,
 * then 2 min; a request that fails on a refused connection or a 401 re-runs `--ensure` once (`refresh`).
 */
import type { ExecResult, ExecOptions } from "../data/exec.ts";
import type { ToolFact } from "../data/tools.ts";

export interface Protocol { major: number; minor: number }
/** The data protocol major this host speaks (viewer `PROTOCOL.major`). */
export const PROTOCOL_MAJOR = 1;

export type LinkInfo =
  | { state: "unknown" }
  | { state: "up"; port: number; token: string; version: string | null; protocol: Protocol }
  | { state: "missing"; reason: string }
  | { state: "unreachable"; reason: string };

export type Ensurer = (argv: string[], opts?: ExecOptions) => Promise<ExecResult>;

export interface LinksOptions {
  /** Runs a fixed argv on a machine (`undefined`: this computer). The exec seam's `exec`. */
  exec: Ensurer;
  /** This computer's machine name. */
  thisMachine: string;
  /** `--run-dir` for this computer's daemon (a scratch daemon for live checks). */
  runDir?: string;
  /** Retry delays after a failure, ms. Default 5 s, 30 s, 2 min (the last repeats). */
  backoffMs?: number[];
  now?: () => number;
  log?: (line: string) => void;
}

export const BACKOFF_MS = [5_000, 30_000, 120_000];
const ENSURE_TIMEOUT_MS = 25_000;
const FACT_WAIT_MS = 3_000;

interface Slot {
  info: LinkInfo;
  failures: number;
  inflight: Promise<LinkInfo> | null;
  retry: ReturnType<typeof setTimeout> | undefined;
  /** Not before this time (ms) does a plain `ensure` try again. */
  notBefore: number;
  wanted: boolean;
}

/** The text a missing `mdp` gets in the snapshot's tools. */
export const INSTALL_HINT =
  "mdp (the Claude markdown viewer) is not installed or not on the PATH. Install it with dots' `mdp` package, or clone ofirgall/claude-markdown-viewer and link its dist/mdp.mjs as ~/.local/bin/mdp.";

const same = (a: LinkInfo, b: LinkInfo) => JSON.stringify(a) === JSON.stringify(b);

/** A shell that finds `mdp` where the host service's own PATH may not (a launchd or systemd PATH has no ~/.local/bin). */
const SH_FALLBACK = ["sh", "-c", 'export PATH="$HOME/.local/bin:$PATH"; exec mdp daemon --ensure'];

function notFound(r: ExecResult): boolean {
  return r.error === "ENOENT" || r.code === 127 || (r.code === null && !r.error && /not found|no such file/i.test(r.stderr));
}

export function parseEnsure(stdout: string): LinkInfo {
  const lines = stdout.trim().split("\n").map((l) => l.trim()).filter(Boolean);
  let v: any;
  for (const line of lines.reverse()) { try { v = JSON.parse(line); break; } catch { /* a log line */ } }
  if (!v || typeof v !== "object" || !Number.isInteger(v.port) || typeof v.token !== "string" || !v.token) {
    return { state: "unreachable", reason: "mdp daemon --ensure printed no port and token" };
  }
  const p = v.protocol;
  if (!p || !Number.isInteger(p.major)) return { state: "unreachable", reason: "the viewer is too old (no protocol): update mdp" };
  if (p.major !== PROTOCOL_MAJOR) return { state: "unreachable", reason: `the viewer speaks protocol ${p.major}, this host ${PROTOCOL_MAJOR}: update the older one` };
  return { state: "up", port: v.port, token: v.token, version: typeof v.version === "string" ? v.version : null, protocol: { major: p.major, minor: Number.isInteger(p.minor) ? p.minor : 0 } };
}

export class MdpLinks {
  private slots = new Map<string, Slot>();
  private listeners = new Set<(machine: string, info: LinkInfo) => void>();
  private now: () => number;
  private stopped = false;

  constructor(private o: LinksOptions) {
    this.now = o.now ?? Date.now;
  }

  get thisMachine(): string { return this.o.thisMachine; }

  private slot(machine: string): Slot {
    let s = this.slots.get(machine);
    if (!s) { s = { info: { state: "unknown" }, failures: 0, inflight: null, retry: undefined, notBefore: 0, wanted: false }; this.slots.set(machine, s); }
    return s;
  }

  /** What is known now, with no work. */
  get(machine: string): LinkInfo { return this.slots.get(machine)?.info ?? { state: "unknown" }; }

  /** Machines asked for so far. */
  machines(): string[] { return [...this.slots.keys()]; }

  onChange(fn: (machine: string, info: LinkInfo) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /**
   * The machine's link, running `--ensure` when it was never tried, or its backoff is over. Calls overlap into
   * one run. A failed link is retried on its own (backoff) for as long as the machine is wanted.
   */
  ensure(machine: string): Promise<LinkInfo> {
    const s = this.slot(machine);
    s.wanted = true;
    if (s.inflight) return s.inflight;
    if (s.info.state === "up") return Promise.resolve(s.info);
    if (s.info.state !== "unknown" && this.now() < s.notBefore) return Promise.resolve(s.info);
    return this.run(machine, s);
  }

  /**
   * After a refused connection or a 401: `--ensure` again, now (once at a time). A daemon that is still the
   * same answers with the same port and token and nothing changes.
   */
  refresh(machine: string): Promise<LinkInfo> {
    const s = this.slot(machine);
    s.wanted = true;
    return s.inflight ?? this.run(machine, s);
  }

  /**
   * The snapshot's `tools.mdp` of a machine: asks the machine (once; later from what is known), waiting at most
   * 3 s so a slow machine does not hold the snapshot back.
   */
  async fact(machine: string): Promise<ToolFact> {
    let info = this.get(machine);
    if (info.state === "unknown") {
      info = await Promise.race([this.ensure(machine), new Promise<LinkInfo>((r) => { const t = setTimeout(() => r(this.get(machine)), FACT_WAIT_MS); t.unref?.(); })]);
    }
    if (info.state === "up") return { ok: true, state: "available", ...(info.version ? { version: info.version } : {}) };
    if (info.state === "missing") return { ok: false, state: "missing", reason: info.reason };
    return { ok: false, state: "broken", reason: "reason" in info ? info.reason : "the viewer daemon is being looked for" };
  }

  stop(): void {
    this.stopped = true;
    for (const s of this.slots.values()) clearTimeout(s.retry);
  }

  private run(machine: string, s: Slot): Promise<LinkInfo> {
    const p = this.discover(machine).then((info) => this.settle(machine, s, info)).finally(() => { s.inflight = null; });
    s.inflight = p;
    return p;
  }

  private async discover(machine: string): Promise<LinkInfo> {
    try { return await this.discoverOn(machine); } catch (e) {
      // The exec seam refuses a machine the core does not (yet) list.
      return { state: "unreachable", reason: `mdp daemon --ensure could not run: ${(e as Error).message}` };
    }
  }

  private async discoverOn(machine: string): Promise<LinkInfo> {
    const on = machine === this.o.thisMachine ? undefined : machine;
    const argv = ["mdp", "daemon", "--ensure", ...(on === undefined && this.o.runDir ? ["--run-dir", this.o.runDir] : [])];
    let r = await this.o.exec(argv, { ...(on ? { machine: on } : {}), timeoutMs: ENSURE_TIMEOUT_MS });
    if (notFound(r)) {
      const fb = on === undefined && this.o.runDir ? [...SH_FALLBACK.slice(0, 2), `${SH_FALLBACK[2]} --run-dir '${this.o.runDir.replace(/'/g, "'\\''")}'`] : SH_FALLBACK;
      r = await this.o.exec(fb, { ...(on ? { machine: on } : {}), timeoutMs: ENSURE_TIMEOUT_MS });
      if (notFound(r)) return { state: "missing", reason: INSTALL_HINT };
    }
    if (r.code !== 0) {
      const why = (r.error ?? r.stderr.trim().split("\n").pop() ?? "").slice(0, 200);
      return { state: "unreachable", reason: `mdp daemon --ensure failed${r.code !== null ? ` (${r.code})` : ""}${why ? `: ${why}` : ""}` };
    }
    return parseEnsure(r.stdout);
  }

  private settle(machine: string, s: Slot, info: LinkInfo): LinkInfo {
    clearTimeout(s.retry);
    s.retry = undefined;
    if (info.state === "up") { s.failures = 0; s.notBefore = 0; }
    else {
      const steps = this.o.backoffMs ?? BACKOFF_MS;
      const wait = steps[Math.min(s.failures, steps.length - 1)]!;
      s.failures++;
      s.notBefore = this.now() + wait;
      if (!this.stopped && s.wanted) {
        s.retry = setTimeout(() => { s.retry = undefined; if (!this.stopped) void this.ensure(machine); }, wait);
        s.retry.unref?.();
      }
    }
    const changed = !same(s.info, info);
    s.info = info;
    if (changed) {
      this.o.log?.(`mdp: ${machine}: ${info.state === "up" ? `daemon on port ${info.port}` : `${info.state}${"reason" in info ? `: ${info.reason}` : ""}`}`);
      for (const fn of [...this.listeners]) { try { fn(machine, info); } catch (e) { this.o.log?.(`mdp: listener: ${(e as Error).message}`); } }
    }
    return info;
  }
}
