/**
 * Host facts shaped for the tree (design D5, task 3.4): checkouts for `gitSource`, subagent and shell
 * lines for `activity`, creating rows and watched commands for `treeHost`. Pure functions of the
 * store's values and the sessions; the host's machine names are the phone's (stored machine name, or
 * the `on` name of a reached machine, whose addresses and space ids are qualified `<machine>/<id>`).
 */
import type { ActivityLine } from "../ui/rows/activity";
import { originOf } from "../core/labels";
import type { GitInfoLike, GitSource, HostTree, CreatingInput } from "../model/tree-inputs";
import type { AgentSummary, Place, RunningJob, SubagentOrShell } from "./api";
import { FAILED_MS, agentKey, placeKey, type CreateFact } from "./data";

/** What the feeds read of a session (a `MachineSession`'s config and state fit). */
export interface FeedSession {
  config: { id: string; name: string };
  state: {
    layout: { spaces: readonly { id: string; folder: string; machine?: string | null }[] };
    remotes?: readonly { name: string }[];
  };
}

/** `<machine>/<address>` the way the host keys a terminal of this session. */
export function hostKeys(session: { config: { name: string } }, address: string): string {
  return originOf(address) ? address : agentKey(session.config.name, address);
}

const gitInfo = (p: Place | undefined): GitInfoLike | null => {
  if (!p || !("branch" in p)) return null;
  return { repo: p.repo, linked: p.linked, branch: p.branch, ahead: p.ahead, behind: p.behind };
};

/** Where the checkouts are: a space's by its folder, an agent's by the folder its summary reports. */
export function buildGitSource(
  facts: { agents: Readonly<Record<string, AgentSummary>>; places: Readonly<Record<string, Place>> },
  sessions: readonly FeedSession[],
): GitSource {
  const spaces = new Map<string, { machine: string; folder: string }>();
  for (const s of sessions) for (const sp of s.state.layout.spaces) if (!spaces.has(sp.id)) spaces.set(sp.id, { machine: sp.machine ?? s.config.name, folder: sp.folder });
  return {
    space(id) {
      const at = spaces.get(id);
      return at ? gitInfo(facts.places[placeKey(at.machine, at.folder)]) : null;
    },
    agent(address) {
      for (const s of sessions) {
        const key = hostKeys(s, address);
        const sum = facts.agents[key];
        if (!sum?.folder) continue;
        const machine = key.slice(0, key.indexOf("/"));
        return gitInfo(facts.places[placeKey(machine, sum.folder)]);
      }
      return null;
    },
    top(id, folder) {
      const at = spaces.get(id);
      const p = at && folder ? facts.places[placeKey(at.machine, folder)] : undefined;
      return p && "top" in p && p.top ? p.top : undefined;
    },
  };
}

const toLine = (kind: ActivityLine["kind"], x: SubagentOrShell): ActivityLine => ({
  id: x.id, kind, state: x.state, description: x.description,
  ...(kind === "subagent" && x.kind && x.kind !== "subagent" ? { agentKind: x.kind } : {}),
  ...(kind === "shell" && x.kind === "monitor" ? { monitor: true } : {}),
  ...(x.startedAt != null ? { startedMs: x.startedAt } : {}),
  ...(x.endedAt != null ? { endedMs: x.endedAt } : {}),
});

export interface ActivityFeed { machineId: string; address: string; lines: ActivityLine[] }

/** Subagents and shells per phone terminal (session id + address), from the agent summaries. */
export function buildActivity(agents: Readonly<Record<string, AgentSummary>>, sessions: readonly FeedSession[]): ActivityFeed[] {
  const out: ActivityFeed[] = [];
  for (const [key, sum] of Object.entries(agents)) {
    const lines = [...(sum.subagents ?? []).map((x) => toLine("subagent", x)), ...(sum.shells ?? []).map((x) => toLine("shell", x))];
    if (!lines.length) continue;
    const at = key.indexOf("/");
    if (at < 0) continue;
    const machine = key.slice(0, at);
    const local = key.slice(at + 1);
    for (const s of sessions) {
      if (s.config.name === machine) out.push({ machineId: s.config.id, address: local, lines });
      else if (s.state.remotes?.some((r) => r.name === machine)) out.push({ machineId: s.config.id, address: key, lines });
    }
  }
  return out;
}

/** Creating rows (creates, then jobs no create covers) and the watched commands. */
export function buildTreeHost(
  facts: { creates: readonly CreateFact[]; jobs: readonly RunningJob[]; watches: readonly string[] },
  sessions: readonly FeedSession[],
  now: number,
): HostTree {
  const creating: CreatingInput[] = [];
  for (const c of facts.creates) {
    if (c.state === "ready") continue;
    const failed = c.state === "failed";
    if (failed && (c.failedAt === undefined || now - c.failedAt >= FAILED_MS)) continue;
    creating.push({ id: c.id, name: c.name || c.branch, repo: c.repo, ...(failed ? { failed: true } : {}) });
  }
  for (const j of facts.jobs) {
    const covered = facts.creates.some((c) => c.repo === j.repoPath && (c.name === j.name || c.branch === j.name));
    if (!covered) creating.push({ id: `job:${j.id}`, name: j.name, repo: j.repoPath, ...(j.stage ? { stage: j.stage } : {}) });
  }
  const watched = new Set(facts.watches);
  return {
    ...(creating.length ? { creating } : {}),
    ...(watched.size ? { watched: (address: string) => sessions.some((s) => watched.has(hostKeys(s, address))) } : {}),
  };
}
