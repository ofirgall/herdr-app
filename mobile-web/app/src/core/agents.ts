/** Checking which agents a machine has, and starting one there. */
import type { Core, Display } from "./core";
import type { MachineSession } from "./machines";

// ------------------------------------------------- the login-shell wrappers (src/remote_shell.rs)

const quote = (s: string) => s.replace(/'/g, "'\\''");

/** Select the shell there, not ours: load its login and interactive profiles, keep arguments literal. */
function inShell(posix: string, fish: string, fallback: string, args: string[]): string[] {
  const script = `shell=\${SHELL:-/bin/sh}
case "\${shell##*/}" in
  fish) exec "$shell" -lic '${quote(fish)}' "$shell" "$@" ;;
  sh|bash|zsh|dash|ksh) exec "$shell" -lic '${quote(posix)}' "$shell" "$@" ;;
  *) exec sh -c '${quote(fallback)}' sh "$@" ;;
esac`;
  // The command stays at argv[4..].
  return ["sh", "-c", script, "sh", ...args];
}

/** The argv that prints `herdr-has:<name>` for each of `commands` the machine's shell can run. */
export function checkArgv(commands: string[]): string[] {
  const posix = `for c; do unalias -- "$c" 2>/dev/null; command -v "$c" >/dev/null 2>&1 && printf 'herdr-has:%s\\n' "$c"; done; printf '\\nherdr-check-complete\\n'`;
  const fish = `for c in $argv[2..]; command -v $c >/dev/null 2>&1; and printf 'herdr-has:%s\\n' $c; end; printf '\\nherdr-check-complete\\n'`;
  return inShell(posix, fish, posix, commands);
}

/** The argv that runs `command` in the machine's login shell and leaves that shell open when it ends. */
export function launchArgv(command: string[]): string[] {
  return inShell(`"$@"; exec "$0" -li`, "command $argv[2..]; exec $argv[1] -li", `"$@"; exec "\${SHELL:-sh}" -i`, command);
}

/** What `terminal.run` should start for each agent Herdr ships (defaults/programs.json `run`). */
export const AGENT_COMMANDS: Record<string, string[]> = {
  claude: ["claude"],
  codex: ["codex", "--no-daemon"],
  pi: ["pi"],
};

// ------------------------------------------------- a running core

type Host = Core | MachineSession;

function coreOf(host: Host): Core {
  if ("connectedCore" in host) {
    const core = host.connectedCore;
    if (!core) throw new Error("not connected to this machine");
    return core;
  }
  return host;
}

export interface ExecResult {
  /** Exit code, when the core said. */
  code?: number;
  out: string;
}

/** Runs an argv on the machine and returns what it printed. Swappable for tests. */
export type ExecFn = (argv: string[]) => Promise<ExecResult>;

const dec = new TextDecoder();

/**
 * Runs `argv` in a kept core terminal (`terminal.run`), reads its screen
 * until the stream closes, and removes it. Output is a terminal's: lines end
 * in CRLF and an interactive shell may print its own things around ours.
 * `on`: a machine the core reaches, to run it there.
 */
export function terminalExec(core: Core, timeoutMs = 30000, on?: string): ExecFn {
  return async (argv) => {
    const size = { cols: 200, rows: 50 };
    const address = qualified(await core.run({ argv, size, on }), on);
    let channel: number | undefined;
    let out = "";
    let finish!: (r: ExecResult) => void;
    let fail!: (e: Error) => void;
    const done = new Promise<ExecResult>((res, rej) => { finish = res; fail = rej; });
    const timer = setTimeout(() => fail(new Error("the agent check took too long")), timeoutMs);
    try {
      const attached = await core.attach(address, size, (item) => {
        if (item.kind === "data") out += dec.decode(item.bytes, { stream: true });
        else if (item.kind === "closed") finish({ code: typeof item.payload?.exit_code === "number" ? item.payload.exit_code : undefined, out });
        else fail(new Error("lost the core"));
      });
      channel = attached.channel;
      core.credit(channel, 1024 * 1024);
      return await done;
    } finally {
      clearTimeout(timer);
      if (channel !== undefined) core.detach(channel);
      core.call("terminal.kill", { terminal: address }).catch(() => {});
    }
  };
}

/** Which names appear as `herdr-has:` lines in `out`, or throws when the probe did not finish. */
export function parseCheck(commands: string[], result: ExecResult): string[] {
  const clean = (l: string) => l.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim();
  const complete = result.out.split("\n").some((l) => clean(l) === "herdr-check-complete");
  if ((result.code !== undefined && result.code !== 0) || !complete) {
    throw new Error(`could not check installed agents (exit ${result.code ?? "unknown"})`);
  }
  const found = new Set(result.out.split("herdr-has:").slice(1).map((s) => s.split(/\s/)[0]));
  return commands.filter((c) => found.has(c));
}

/** The address of a terminal started with `on`, as this core names it (`mb-air/t9`). */
function qualified(address: string, on?: string | null): string {
  return on && !address.startsWith(`${on}/`) ? `${on}/${address}` : address;
}

/**
 * The subset of `commands` the machine's login shell can run (in the order given). `on`: a
 * machine the core reaches (`machine.list`), checked there through it.
 */
export async function checkInstalled(host: Host, commands: string[], exec?: ExecFn, on?: string): Promise<string[]> {
  if (!commands.length) return [];
  const run = exec ?? terminalExec(coreOf(host), undefined, on);
  return parseCheck(commands, await run(checkArgv(commands)));
}

export interface StartAgentOptions {
  /** `claude`, `codex`, `pi` (see `AGENT_COMMANDS`) or any other command name. */
  program: string;
  cwd: string;
  /** The first message: appended as one argument. */
  prompt?: string;
  cols: number;
  rows: number;
  display?: Display;
  /**
   * `herdr.space` / `herdr.tab` labels: ids of the desktop layout's space/tab to
   * show it in (the desktop adopts labeled terminals into its layout).
   */
  space?: string;
  tab?: string;
  /** A machine the core reaches (`machine.list`): the agent starts there, through this core. */
  on?: string;
}

/**
 * Starts the agent in a kept core terminal in `cwd` and returns its address (`mb-air/t9` with
 * `on`). `space`/`tab` are the ids in that machine's own document. The caller remembers the
 * folder (`MachineStore.rememberFolder`).
 */
export async function startAgent(host: Host, o: StartAgentOptions): Promise<string> {
  const core = coreOf(host);
  const command = [...(AGENT_COMMANDS[o.program] ?? [o.program])];
  const prompt = o.prompt?.trim();
  if (prompt) command.push(prompt);
  const labels: Record<string, string> = { "herdr.seen": "0" };
  if (o.space) labels["herdr.space"] = o.space;
  if (o.tab) labels["herdr.tab"] = o.tab;
  const address = await core.run({ argv: launchArgv(command), cwd: o.cwd || null, labels, on: o.on || null, size: { cols: o.cols, rows: o.rows }, display: o.display });
  return qualified(address, o.on);
}
