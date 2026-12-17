/**
 * Inbox rows that are not agents (ux-spec 2.3): ez jobs that failed, and watched commands that
 * finished. Dismissals and the failed jobs are kept on this device (small prefs), because a toast
 * is missed when the phone is in a pocket.
 */
import { CMD, DONE, parseDone } from "@herdr/agent-model/notify.js";
import { locate, type MachineSession, type TerminalRecord } from "../core";
import type { MachineStore } from "../core";
import type { HostCreate, JobFailed } from "../host/api";

export const DISMISSED_PREF = "inbox.dismissed";
export const FAILED_JOBS_PREF = "inbox.failed-jobs";
const MAX_DISMISSED = 200;
const MAX_JOBS = 20;

/** A failed ez job the phone keeps until dismissed. */
export interface FailedJob {
  id: string;
  name: string;
  error: string;
  /** ez's log file on the host's computer; View log is hidden without one. */
  log?: string;
  repo?: string;
  at: number;
}

/** A watched command that finished (`notify.done` / `notify.cmd` labels). */
export interface WatchedDone {
  /** Identifies this finish for dismissal: machine, address and the hook's sequence number. */
  key: string;
  machineId: string;
  address: string;
  title: string;
  cmd: string;
  exit: number;
  at?: number;
}

function readList<T>(raw: string | undefined): T[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

export const dismissedKeys = (store: Pick<MachineStore, "getPref">): Set<string> =>
  new Set(readList<unknown>(store.getPref(DISMISSED_PREF)).filter((x): x is string => typeof x === "string"));

export function dismiss(store: Pick<MachineStore, "getPref" | "setPref">, key: string): void {
  const list = [...dismissedKeys(store).add(key)].slice(-MAX_DISMISSED);
  store.setPref(DISMISSED_PREF, JSON.stringify(list));
  // A dismissed job leaves the stored list too.
  if (key.startsWith("job:")) {
    const id = key.slice(4);
    const left = storedJobs(store).filter((j) => j.id !== id);
    store.setPref(FAILED_JOBS_PREF, left.length ? JSON.stringify(left) : undefined);
  }
}

export function storedJobs(store: Pick<MachineStore, "getPref">): FailedJob[] {
  return readList<any>(store.getPref(FAILED_JOBS_PREF))
    .filter((j) => j && typeof j.id === "string" && typeof j.name === "string")
    .map((j) => ({ id: j.id, name: j.name, error: typeof j.error === "string" ? j.error : "", ...(typeof j.log === "string" && j.log ? { log: j.log } : {}), ...(typeof j.repo === "string" ? { repo: j.repo } : {}), at: typeof j.at === "number" ? j.at : 0 }));
}

/** The failed jobs the host reports now (`creates` failed, a `job-failed` event) as stored entries. */
export function failedNow(creates: readonly HostCreate[], last: ({ type: string } & Partial<JobFailed>) | undefined, now: number): FailedJob[] {
  const out: FailedJob[] = [];
  for (const c of creates) {
    if (c.state !== "failed") continue;
    out.push({ id: c.id, name: c.name || c.branch, error: c.error ?? "", ...(c.log ? { log: c.log } : {}), repo: c.repo, at: now });
  }
  if (last?.type === "job-failed" && last.id && !out.some((j) => j.id === last.id)) {
    out.push({ id: last.id, name: last.name || "worktree", error: last.error ?? "", ...(last.log ? { log: last.log } : {}), ...(last.repoPath ? { repo: last.repoPath } : {}), at: now });
  }
  return out;
}

/** Adds jobs not yet stored (and not dismissed); returns whether anything changed. */
export function rememberJobs(store: Pick<MachineStore, "getPref" | "setPref">, jobs: readonly FailedJob[]): boolean {
  const have = storedJobs(store);
  const gone = dismissedKeys(store);
  const fresh = jobs.filter((j) => !have.some((h) => h.id === j.id) && !gone.has(`job:${j.id}`));
  if (!fresh.length) return false;
  store.setPref(FAILED_JOBS_PREF, JSON.stringify([...have, ...fresh].slice(-MAX_JOBS)));
  return true;
}

/** "space|tab" for a terminal, else the terminal's address. */
function titleOf(session: MachineSession, address: string): string {
  const at = locate(session.state.layout, address);
  return at ? `${at.space.name}|${at.tab.name}` : address;
}

/** Watched commands that finished, from the terminals' labels, minus dismissed ones. */
export function watchedDone(sessions: readonly MachineSession[], dismissed: ReadonlySet<string>): WatchedDone[] {
  const out: WatchedDone[] = [];
  for (const s of sessions) {
    for (const t of s.state.terminals as readonly TerminalRecord[]) {
      const done = parseDone(t.labels?.[DONE]);
      if (!done) continue;
      const exit = Number(done.status);
      if (!Number.isFinite(exit)) continue;
      const key = `cmd:${s.config.id}/${t.address}:${done.seq}`;
      if (dismissed.has(key)) continue;
      out.push({ key, machineId: s.config.id, address: t.address, title: titleOf(s, t.address), cmd: t.labels?.[CMD] ?? "", exit });
    }
  }
  return out;
}

/** "just test finished (exit 1)". */
export const commandLine = (w: Pick<WatchedDone, "cmd" | "exit">): string =>
  w.cmd ? `${w.cmd} finished (exit ${w.exit})` : `finished (exit ${w.exit})`;
