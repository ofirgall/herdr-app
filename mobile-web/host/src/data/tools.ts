/**
 * Which optional tools work (design A3, D3/D3b): ez and fr through the shared model's
 * `makeTools` (per machine), gh and git through the host's own check on this computer.
 * Everything is mapped to the snapshot's `{ok, state, reason, version, minimum}` and cached
 * for 5 minutes (a failed start can `invalidate`).
 */
import { homedir } from "node:os";
import { compareVersions } from "@herdr/agent-model/tools.js";
import type { ToolResult, ToolState } from "@herdr/agent-model/tools.js";
import { makeTools } from "./conventions.ts";
import type { ExecSeam } from "./exec.ts";

export interface ToolFact {
  ok: boolean;
  state: ToolState;
  reason?: string;
  version?: string;
  minimum?: string;
}

/** `mdp` (the viewer daemon) is absent in a host build without the conversation module. */
export interface Tools { ez: ToolFact; fr: ToolFact; gh: ToolFact; git: ToolFact; mdp?: ToolFact }
export interface MachineTool { reachable: boolean; fr: ToolFact | null; mdp?: ToolFact | null }
export interface ToolsSnapshot { tools: Tools; machineTools: Record<string, MachineTool> }

/** `git worktree list --porcelain` needs 2.7. */
export const GIT_MINIMUM = "2.7.0";
export const GH_MINIMUM = "2.0.0";
export const TOOLS_TTL_MS = 5 * 60 * 1000;

export const toFact = (r: ToolResult): ToolFact => ({
  ok: r.state === "available",
  state: r.state,
  ...(r.hint ? { reason: r.hint } : {}),
  ...(r.version ? { version: r.version } : {}),
  ...(r.minimum ? { minimum: r.minimum } : {}),
});

export interface ToolsDeps {
  seam: ExecSeam;
  /** This computer's home (for ez and fr under `~/.cargo/bin`). Default: the OS home. */
  home?: string;
  now?: () => number;
  /** The login shell's PATH is tried for gh and git when the plain name is not found. Default `$SHELL`, else `sh`. */
  shell?: string;
  /** The viewer daemon links: `mdp` is reported for this computer and every connected machine. */
  mdp?: { fact(machine: string): Promise<ToolFact> };
}

export interface DataTools {
  /** ez, fr, gh, git on this computer (cached). */
  local(): Promise<Tools>;
  /** `local()` plus fr on every machine of `machine.list`. */
  snapshot(): Promise<ToolsSnapshot>;
  /** fr on a machine as the shared model detects it (cached per machine). */
  get(tool: "ez" | "fr", machine?: string): Promise<ToolResult>;
  /** A machine's home and `<state>` folder. */
  machine: ReturnType<typeof makeTools>["machine"];
  /** Forces a new probe after a call failed to start. */
  invalidate(tool: "ez" | "fr", machine?: string): void;
}

export function makeDataTools(deps: ToolsDeps): DataTools {
  const now = deps.now ?? Date.now;
  const { seam } = deps;
  const shared = makeTools({ exec: seam.modExec, home: deps.home ?? homedir(), now });
  let cached: { at: number; tools: Tools } | null = null;
  let pending: Promise<Tools> | null = null;

  async function viaLoginShell(name: string): Promise<string | null> {
    const r = await seam.exec([deps.shell ?? process.env.SHELL ?? "sh", "-lc", `command -v ${name}`], { timeoutMs: 5000 });
    const path = r.code === 0 ? r.stdout.trim().split("\n").pop()?.trim() : "";
    return path && path.startsWith("/") ? path : null;
  }

  /** Version of `name` on this computer's PATH or its login shell's. */
  async function probe(name: string, minimum: string): Promise<{ fact: ToolFact; path: string | null }> {
    let path: string | null = name;
    let r = await seam.exec([name, "--version"], { timeoutMs: 8000 });
    if (r.code === null || r.code === 127) {
      path = await viaLoginShell(name);
      r = path ? await seam.exec([path, "--version"], { timeoutMs: 8000 }) : r;
      if (!path) return { path: null, fact: { ok: false, state: "missing", reason: `${name} is not installed or not on the host's PATH.`, minimum } };
    }
    if (r.code !== 0) return { path, fact: { ok: false, state: "broken", reason: `${name} --version failed${r.stderr ? `: ${r.stderr.trim().split("\n")[0]}` : ""}`, minimum } };
    const version = readVersion(r.stdout);
    if (!version) return { path, fact: { ok: false, state: "broken", reason: `could not read the version of ${name}`, minimum } };
    if (compareVersions(version, minimum) < 0) return { path, fact: { ok: false, state: "too-old", version, minimum, reason: `${name} ${version} is older than ${minimum}.` } };
    return { path, fact: { ok: true, state: "available", version, minimum } };
  }

  async function probeAll(): Promise<Tools> {
    const [ez, fr, git, ghProbe] = await Promise.all([shared.get("ez"), shared.get("fr"), probe("git", GIT_MINIMUM), probe("gh", GH_MINIMUM)]);
    let gh = ghProbe.fact;
    if (gh.ok) {
      const auth = await seam.exec([ghProbe.path ?? "gh", "auth", "status"], { timeoutMs: 8000 });
      if (auth.code !== 0) gh = { ...gh, ok: false, state: "broken", reason: "gh is not logged in: run `gh auth login`." };
    }
    return { ez: toFact(ez), fr: toFact(fr), gh, git: git.fact };
  }

  async function local(): Promise<Tools> {
    if (cached && now() - cached.at < TOOLS_TTL_MS) return cached.tools;
    pending ??= probeAll().then((tools) => { cached = { at: now(), tools }; return tools; }).finally(() => { pending = null; });
    return pending;
  }

  async function snapshot(): Promise<ToolsSnapshot> {
    const base = await local();
    const mdpHere = deps.mdp ? await deps.mdp.fact(seam.thisMachine) : undefined;
    const tools: Tools = { ...base, ...(mdpHere ? { mdp: mdpHere } : {}) };
    const machineTools: Record<string, MachineTool> = { [seam.thisMachine]: { reachable: true, fr: tools.fr, ...(mdpHere ? { mdp: mdpHere } : {}) } };
    const remotes = (await seam.machines()).filter((m) => m.name !== seam.thisMachine);
    await Promise.all(remotes.map(async (m) => {
      if (m.state !== "connected") return void (machineTools[m.name] = { reachable: false, fr: null, ...(deps.mdp ? { mdp: null } : {}) });
      const mdp = deps.mdp ? await deps.mdp.fact(m.name) : undefined;
      try {
        machineTools[m.name] = { reachable: true, fr: toFact(await shared.get("fr", m.name)), ...(mdp ? { mdp } : {}) };
      } catch (e) {
        machineTools[m.name] = { reachable: true, fr: { ok: false, state: "broken", reason: (e as Error).message }, ...(mdp ? { mdp } : {}) };
      }
    }));
    return { tools, machineTools };
  }

  return {
    local, snapshot,
    get: (tool, machine) => shared.get(tool, machine && machine !== seam.thisMachine ? machine : undefined),
    machine: (on) => shared.machine(on && on !== seam.thisMachine ? on : undefined),
    invalidate: (tool, machine) => { shared.invalidate(tool, machine && machine !== seam.thisMachine ? machine : undefined); if (!machine || machine === seam.thisMachine) cached = null; },
  };
}

/** `X.Y.Z` from `git version 2.43.0`, `gh version 2.45.0 (2024-03-01)` and the like. */
function readVersion(stdout: string): string | null {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(stdout);
  return m ? `${m[1]}.${m[2]}.${m[3] ?? "0"}` : null;
}
