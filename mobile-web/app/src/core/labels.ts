/**
 * What the agents' labels mean (docs/labels.md): grouping, sorting, and the
 * writers of `herdr.seen` and `herdr.pinned`.
 *
 * An AGENT is a live terminal whose `status` report carries a state word, as on
 * the desktop (`window.rs` `terminals_listed` takes the word with
 * `hc::status_word`; `Model::status` gives None, "not an agent", without one).
 */
import { agentSince, statusWord, type TerminalRecord } from "./events";
import { locate, type Layout } from "./layout";

export type Group = "needs-you" | "working" | "done" | "idle";
export const GROUP_ORDER: readonly Group[] = ["needs-you", "working", "done", "idle"];
export const SEEN = "herdr.seen";
export const PINNED = "herdr.pinned";

export function isAgent(t: TerminalRecord): boolean {
  return t.state === "live" && !!statusWord(t.status);
}

/** The `herdr.seen` label as a number; undefined when missing or not a number (a missing label is not 0). */
export function seenLabel(t: TerminalRecord): number | undefined {
  const raw = t.labels?.[SEEN];
  return typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : undefined;
}

export function isPinned(t: TerminalRecord): boolean {
  const v = t.labels?.[PINNED];
  return typeof v === "string" && v !== "";
}

/**
 * needs-you: blocked/error. working: working. Otherwise done when `turn` is
 * above `herdr.seen` (or, with no label, when a turn has finished), else idle.
 * `seen`: a value of ours not yet echoed back by the core; it wins over the label.
 */
export function groupOf(t: TerminalRecord, seen?: number): Group {
  const word = statusWord(t.status);
  if (word === "blocked" || word === "error") return "needs-you";
  if (word === "working") return "working";
  const turn = typeof t.turn === "number" ? t.turn : 0;
  const s = seen ?? seenLabel(t);
  return (s === undefined ? turn > 0 : turn > s) ? "done" : "idle";
}

// Agent names Herdr ships (defaults/programs.json `match`), so `claude-code` shows as `claude`.
const ALIASES: Record<string, string> = {
  "claude-code": "claude", agent: "cursor", "cursor-agent": "cursor", "github-copilot": "copilot",
  "grok-build": "grok", agy: "antigravity", "kimi-code": "kimi", kimicodecli: "kimi", "kiro-cli": "kiro",
  qodercli: "qoder", "oh-my-pi": "omp",
};
const SHELLS = new Set(["zsh", "bash", "fish", "sh", "dash", "nu", "pwsh", "powershell", "cmd", "elvish", "xonsh", "tcsh", "csh", "ksh", "ion"]);

const baseName = (s: string) => s.split(/[/\\]/).filter(Boolean).pop()?.replace(/^-+/, "").replace(/\.exe$/i, "") ?? s;

/**
 * The program an agent runs: its own report (`status.app`), else the command
 * it runs (`foreground.argv`, else `argv`; the shell wrapper Herdr starts
 * agents with is looked through). "" when unknown.
 */
export function programOf(t: TerminalRecord): string {
  const app = typeof t.status?.app === "string" ? t.status.app.trim() : "";
  const name = (s: string) => ALIASES[s.toLowerCase()] ?? s.toLowerCase();
  if (app) return name(app);
  let argv: string[] = (t.foreground?.argv?.length ? t.foreground.argv : t.argv) ?? [];
  if (argv.length > 4 && SHELLS.has(baseName(argv[0])) && argv[1].startsWith("-") && argv[1].endsWith("c") && argv[2].includes('"$@"')) {
    argv = argv.slice(4);
  }
  return argv.length ? name(baseName(argv[0])) : "";
}

/** The folder a terminal's program runs in. */
export function cwdOf(t: TerminalRecord): string {
  return t.foreground?.cwd ?? t.cwd ?? "";
}

export interface AgentRow {
  machineId: string;
  machineName: string;
  address: string;
  group: Group;
  pinned: boolean;
  /** The status word: working, blocked, error, idle, done... */
  status: string;
  program: string;
  title: string;
  cwd: string;
  /** Last path part of `cwd`. */
  folder: string;
  /** The layout's space holding it, if the layout is known. */
  space?: string;
  /** What to show as "where": the space's name, else the folder. */
  place: string;
  /** Since when it has had this status, ms (undefined: unknown). */
  since?: number;
  turn: number;
  seen?: number;
  /** A sub-agent started by another terminal. */
  child: boolean;
  /**
   * For a forwarded terminal (`mb-air/t3` on the computer's core): the machine it runs on,
   * `mb-air`. The row still belongs to `machineId`, whose core forwards it.
   */
  origin?: string;
  record: TerminalRecord;
}

/** The machine an agent runs on, as the inbox names it: `mb-air` for a forwarded one, else its stored machine's name. */
export const rowMachine = (r: Pick<AgentRow, "origin" | "machineName">): string => r.origin ?? r.machineName;

/** `mb-air` for a forwarded address `mb-air/t3`; undefined for a local one. */
export function originOf(address: string): string | undefined {
  const slash = address.indexOf("/");
  return slash > 0 ? address.slice(0, slash) : undefined;
}

export interface RowContext {
  layout?: Layout;
  /** Our not-yet-echoed seen writes (`SeenWriter.pendingSeen`). */
  pendingSeen?: (address: string) => number | undefined;
}

/** The inbox rows of one machine's terminals (agents only), unsorted. */
export function agentRows(machine: { id: string; name: string }, terminals: readonly TerminalRecord[], ctx: RowContext = {}): AgentRow[] {
  return terminals.filter(isAgent).map((t) => {
    const cwd = cwdOf(t);
    const folder = baseName(cwd);
    const space = ctx.layout ? locate(ctx.layout, t.address)?.space.name || undefined : undefined;
    const pending = ctx.pendingSeen?.(t.address);
    return {
      machineId: machine.id, machineName: machine.name, address: t.address,
      group: groupOf(t, pending), pinned: isPinned(t), status: statusWord(t.status) ?? "",
      program: programOf(t), title: typeof t.title === "string" ? t.title : "", cwd, folder, space,
      place: space ?? folder, since: agentSince(t), turn: typeof t.turn === "number" ? t.turn : 0,
      seen: pending ?? seenLabel(t), child: typeof t.parent === "string" && t.parent !== "",
      ...(originOf(t.address) ? { origin: originOf(t.address) } : {}), record: t,
    };
  });
}

/** Groups in order needs-you, working, done, idle; pinned first within a group; then most recent `since`. */
export function compareRows(a: AgentRow, b: AgentRow): number {
  return (
    GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
    Number(b.pinned) - Number(a.pinned) ||
    (b.since ?? 0) - (a.since ?? 0) ||
    rowMachine(a).localeCompare(rowMachine(b)) ||
    a.address.localeCompare(b.address, undefined, { numeric: true })
  );
}

export function sortRows(rows: readonly AgentRow[]): AgentRow[] {
  return [...rows].sort(compareRows);
}

/** Splits sorted rows into the four groups (empty groups included). */
export function groupRows(rows: readonly AgentRow[]): Record<Group, AgentRow[]> {
  const out: Record<Group, AgentRow[]> = { "needs-you": [], working: [], done: [], idle: [] };
  for (const r of sortRows(rows)) out[r.group].push(r);
  return out;
}

export type CallFn = (method: string, params: unknown) => Promise<unknown>;

/**
 * Writes `herdr.seen` for the terminals a person is looking at, and
 * `herdr.pinned`/mark unread on request. One per machine; feed it the live
 * records after every change (`update`).
 *
 * A terminal is looked at when `open(address)` was called for it, the app is
 * `foreground` and (the UI says) it is `visible`. Per terminal and per turn it
 * writes at most once, only to raise the value (or when the label is missing),
 * decided when the turn counter changes (the `turn` event), when it opens, or
 * when the app comes back to the foreground. Mark unread is the one lower write
 * and is not overruled by the still-open screen.
 */
export class SeenWriter {
  private opened = new Set<string>();
  private foreground = true;
  private visible = true;
  /** The turn we already decided on, per terminal. */
  private decided = new Map<string, number>();
  private pending = new Map<string, { value: number; base?: number; acked: boolean }>();
  private latest = new Map<string, TerminalRecord>();

  /** `onChange`: our not-yet-echoed values changed (re-derive rows with `pendingSeen`). */
  constructor(
    private call: CallFn,
    private onError: (what: string, e: unknown) => void = () => {},
    private onChange: () => void = () => {},
  ) {}

  /** The app (page) is in the foreground. */
  setForeground(on: boolean): void {
    if (on === this.foreground) return;
    this.foreground = on;
    if (on) this.lookAgain();
  }

  /** The terminals' screen is showing (false: another screen covers it). */
  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    if (on) this.lookAgain();
  }

  /** A terminal is on screen. */
  open(address: string): void {
    this.opened.add(address);
    this.decided.delete(address);
    this.evaluate(address);
  }

  close(address: string): void {
    this.opened.delete(address);
    this.decided.delete(address);
  }

  /** Our write that the core hasn't echoed yet, for `groupOf`/`agentRows`. */
  pendingSeen = (address: string): number | undefined => this.pending.get(address)?.value;

  /** After events were applied: `live` is the current list of records. */
  update(live: readonly TerminalRecord[]): void {
    const now = new Set<string>();
    for (const t of live) {
      now.add(t.address);
      this.latest.set(t.address, t);
      const p = this.pending.get(t.address);
      if (p) {
        const label = seenLabel(t);
        if (label === p.value || (p.acked && label !== p.base)) this.pending.delete(t.address);
      }
    }
    for (const a of [...this.latest.keys()]) {
      if (!now.has(a)) { this.latest.delete(a); this.pending.delete(a); this.decided.delete(a); }
    }
    for (const a of this.opened) this.evaluate(a);
  }

  /** Drops what was learned (the connection was replaced). */
  reset(): void {
    this.latest.clear();
    this.pending.clear();
    this.decided.clear();
  }

  /** Mark unread: `herdr.seen = turn - 1`. False when there is nothing to mark (turn 0 or unknown). */
  markUnread(address: string): boolean {
    const t = this.latest.get(address);
    const turn = typeof t?.turn === "number" ? t.turn : 0;
    if (!t || turn <= 0) return false;
    if (this.opened.has(address)) this.decided.set(address, turn);
    this.write(address, turn - 1);
    return true;
  }

  /**
   * Mark seen: `herdr.seen = turn`, raising only. False when there is nothing to mark (turn 0 or unknown);
   * true also when the label already says seen. An open terminal is not written over again for this turn.
   */
  markSeen(address: string): boolean {
    const t = this.latest.get(address);
    const turn = typeof t?.turn === "number" ? t.turn : 0;
    if (!t || turn <= 0) return false;
    if (this.opened.has(address)) this.decided.set(address, turn);
    const seen = this.pending.get(address)?.value ?? seenLabel(t);
    if (seen === undefined || seen < turn) this.write(address, turn);
    return true;
  }

  pin(address: string): Promise<unknown> {
    return this.call("terminal.label", { terminal: address, labels: { [PINNED]: "1" } });
  }

  unpin(address: string): Promise<unknown> {
    return this.call("terminal.label", { terminal: address, labels: { [PINNED]: "" } });
  }

  private lookAgain(): void {
    for (const a of this.opened) this.decided.delete(a);
    for (const a of this.opened) this.evaluate(a);
  }

  private evaluate(address: string): void {
    if (!this.foreground || !this.visible) return;
    const t = this.latest.get(address);
    if (!t || !isAgent(t)) return;
    const turn = typeof t.turn === "number" ? t.turn : 0;
    if (this.decided.get(address) === turn) return;
    this.decided.set(address, turn);
    const seen = this.pending.get(address)?.value ?? seenLabel(t);
    if (seen !== undefined && seen >= turn) return;
    this.write(address, turn);
  }

  private write(address: string, value: number): void {
    const t = this.latest.get(address);
    const entry = { value, base: t ? seenLabel(t) : undefined, acked: false };
    this.pending.set(address, entry);
    this.onChange();
    this.call("terminal.label", { terminal: address, labels: { [SEEN]: String(value) } }).then(
      () => { entry.acked = true; },
      (e) => {
        if (this.pending.get(address) === entry) { this.pending.delete(address); this.onChange(); }
        if (this.decided.get(address) !== undefined) this.decided.delete(address);
        this.onError(`seen label for ${address}`, e);
      },
    );
  }
}
