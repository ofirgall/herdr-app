/**
 * The exec seam (design D2). One way to run a command on this computer or on a machine the core
 * reaches: this computer goes through `host.runner` (no core round trip, works with the core down,
 * no 600 s cap); a remote machine goes through the core's `machine.exec {argv, on, cwd, env, timeout}`.
 * An unknown machine is refused (404) before any `machine.exec`.
 *
 * `machine.exec` answers `{code, stdout, stderr}` with `stdout` base64 (the core is byte-safe;
 * the desktop's web pane decodes it the same way), so the remote form decodes it here.
 */
import { HttpError } from "../router.ts";
import type { CommandRunner } from "../runner.ts";
import type { CoreLink } from "../core-link.ts";

export interface ExecResult {
  /** Exit code; null when it could not start or was killed. */
  code: number | null;
  stdout: string;
  stderr: string;
  /** `ENOENT`, `timeout`, or the core's message. */
  error?: string;
}

export interface ExecOptions {
  /** A machine name from `machine.list`; absent or this computer's own name runs here. */
  machine?: string;
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  input?: string;
}

/** `argv[0]` is the program. */
export type Exec = (argv: string[], opts?: ExecOptions) => Promise<ExecResult>;

/** The mods' shape (`exec(cmd, args, opts)`), so shared functions take it unchanged. `opts.on` names a machine. */
export type ModExec = (cmd: string, args: string[], opts?: { on?: string; cwd?: string; env?: Record<string, string>; timeoutMs?: number; input?: string }) => Promise<{ stdout: string; stderr: string; code: number }>;

export interface ExecSeam {
  exec: Exec;
  /** The mods' adapter over `exec`. A failure to start gives code 127 (as a shell would). */
  modExec: ModExec;
  /** This computer's machine name. */
  thisMachine: string;
  /** Machines the core lists now (cached for 10 s); empty when the core is down. */
  machines(): Promise<MachineInfo[]>;
  /** Throws a 404 `HttpError` for a name that is neither this computer nor listed. Returns undefined for this computer. */
  resolve(machine: string | undefined | null): Promise<string | undefined>;
  /** Reads a file on a machine: `fs` is the caller's for this computer, `file.read` for a remote one. */
  readRemoteFile(machine: string, path: string): Promise<string | null>;
}

export interface MachineInfo { name: string; state: string; why?: string }

export interface ExecDeps {
  runner: CommandRunner;
  core: Pick<CoreLink, "call">;
  thisMachine: string;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
}

const LIST_TTL_MS = 10_000;
const MAX_REMOTE_TIMEOUT_S = 600;

export function makeExec(deps: ExecDeps): ExecSeam {
  const now = deps.now ?? Date.now;
  let listed: { at: number; machines: MachineInfo[] } | null = null;

  async function machines(): Promise<MachineInfo[]> {
    if (listed && now() - listed.at < LIST_TTL_MS) return listed.machines;
    try {
      const r = await deps.core.call<{ machines?: unknown[] }>("machine.list", {});
      const list = (r?.machines ?? []).flatMap((m): MachineInfo[] => {
        const o = m as { name?: unknown; state?: unknown; why?: unknown };
        return typeof o?.name === "string" ? [{ name: o.name, state: typeof o.state === "string" ? o.state : "connected", ...(typeof o.why === "string" ? { why: o.why } : {}) }] : [];
      });
      listed = { at: now(), machines: list };
      return list;
    } catch {
      return [];
    }
  }

  async function resolve(machine: string | undefined | null): Promise<string | undefined> {
    if (!machine || machine === deps.thisMachine) return undefined;
    if ((await machines()).some((m) => m.name === machine)) return machine;
    throw new HttpError(404, `${machine} is not a machine this computer knows`);
  }

  const exec: Exec = async (argv, opts = {}) => {
    if (!argv.length || argv.some((a) => typeof a !== "string")) throw new Error("exec needs an argv of strings");
    const on = await resolve(opts.machine);
    if (!on) {
      // The runner has no cwd option: `cd` in a tiny sh, which `exec`s the program itself.
      const [cmd, args] = opts.cwd ? ["sh", ["-c", 'cd "$0" && exec "$@"', opts.cwd, ...argv]] as const : [argv[0]!, argv.slice(1)] as const;
      const r = await deps.runner(cmd, [...args], {
        ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
        ...(opts.input !== undefined ? { input: opts.input } : {}),
        ...(opts.env ? { env: { ...(deps.env ?? process.env), ...opts.env } } : {}),
      });
      return { code: r.code, stdout: r.stdout, stderr: r.stderr, ...(r.error ? { error: r.error } : {}) };
    }
    const timeout = Math.min(MAX_REMOTE_TIMEOUT_S, Math.max(1, Math.ceil((opts.timeoutMs ?? 20_000) / 1000)));
    try {
      const r = await deps.core.call<{ code?: number | null; stdout?: string; stderr?: string }>(
        "machine.exec",
        { argv, on, ...(opts.cwd ? { cwd: opts.cwd } : {}), ...(opts.env ? { env: opts.env } : {}), timeout },
        (timeout + 5) * 1000,
      );
      return { code: typeof r?.code === "number" ? r.code : null, stdout: fromB64(r?.stdout), stderr: r?.stderr ?? "" };
    } catch (e) {
      return { code: null, stdout: "", stderr: "", error: (e as Error).message };
    }
  };

  const modExec: ModExec = async (cmd, args, opts = {}) => {
    const { on, ...rest } = opts;
    const r = await exec([cmd, ...args], { ...rest, ...(on ? { machine: on } : {}) });
    return { stdout: r.stdout, stderr: r.error && !r.stderr ? r.error : r.stderr, code: r.code ?? 127 };
  };

  async function readRemoteFile(machine: string, path: string): Promise<string | null> {
    const on = await resolve(machine);
    if (!on) throw new Error("readRemoteFile is for a remote machine");
    try {
      const r = await deps.core.call<{ content?: string; data?: string; text?: string } | string>("file.read", { path, on });
      if (typeof r === "string") return r;
      const v = r?.text ?? r?.content ?? r?.data;
      return typeof v === "string" ? v : null;
    } catch {
      return null;
    }
  }

  return { exec, modExec, thisMachine: deps.thisMachine, machines, resolve, readRemoteFile };
}

function fromB64(s: string | undefined): string {
  return s ? Buffer.from(s, "base64").toString("utf8") : "";
}
