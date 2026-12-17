/**
 * Running subagents and background shells of agents, fed by whatever knows them (the host's agent
 * peek, a later task). The tree draws the lines under an agent from here; nothing here is required:
 * an agent without an entry simply has no chips.
 */
import { signal } from "@preact/signals";
import { DONE_LINGER_MS } from "@herdr/agent-model/subagents.js";

export interface ActivityLine {
  id: string;
  kind: "subagent" | "shell";
  /** `running`, or an ended state: `done`, `failed`, `interrupted`, `killed`... */
  state: string;
  description: string;
  /** Subagent type; the pill shows when it is not `general-purpose`. */
  agentKind?: string;
  /** A shell that watches (`~`) rather than runs (`$`). */
  monitor?: boolean;
  startedMs?: number;
  endedMs?: number;
}

export const activity = signal<ReadonlyMap<string, readonly ActivityLine[]>>(new Map());

export const activityKey = (machineId: string, address: string) => `${machineId}/${address}`;

export function setActivity(machineId: string, address: string, lines: readonly ActivityLine[]): void {
  const next = new Map(activity.value);
  if (lines.length) next.set(activityKey(machineId, address), lines);
  else next.delete(activityKey(machineId, address));
  activity.value = next;
}

/** Finished items linger 30 s (as on the desktop), then go. */
export function visibleLines(lines: readonly ActivityLine[] | undefined, now: number): ActivityLine[] {
  return (lines ?? []).filter((l) => l.state === "running" || l.endedMs === undefined || now - l.endedMs < DONE_LINGER_MS);
}

export const running = (lines: readonly ActivityLine[], kind: ActivityLine["kind"]) => lines.filter((l) => l.kind === kind && l.state === "running").length;
