/**
 * The Chats tab's inputs: glue between the machine sessions, the host's recent-chats feed and the shared
 * model (`@herdr/agent-model/conversations.js` `build`). No list logic lives here: this only turns what
 * the app holds into the model's `MachineInput`s, one per machine slot.
 *
 * A SLOT is a machine the phone can list conversations of: each connected core (its own machine, `on` null,
 * addresses without a prefix) and each machine that core reaches (`on` = its name, addresses `<name>/tN`).
 * A machine reached by a core AND stored on this phone is one slot (the directly connected one).
 */
import { build, type MachineInput } from "@herdr/agent-model/conversations.js";
import { parseForks } from "@herdr/agent-model/lineage.js";
import { cwdOf, groupOf, programOf, statusWord, type MachineSession, type TerminalRecord } from "../core";
import type { ChatRow as FrRow, RecentChats } from "../host/api";

export { build };

export interface Slot {
  /** The machine's name (the model's `machine`, and the host's name for it). */
  name: string;
  /** The stored machine whose core carries it (what `connectedCore`, terminal routes and doc writes use). */
  sessionId: string;
  /** `on` for `doc.get`/`doc.set`: null for the core's own machine. */
  on: string | null;
  /** Reachable now: its core is connected (and, for a reached machine, the core says it is). */
  online: boolean;
  terminals: readonly TerminalRecord[];
}

/** What the phone keeps per slot between updates (and offline). */
export interface SlotCache {
  /** The `herdr.conversations` value last read or written (null: never written). */
  doc: unknown | null;
  /** fr's recent sessions, the forks file text and the repo of each folder, as the host last answered. */
  recent?: { sessions: FrRow[]; lineage: string; repos: Record<string, string>; gone?: string[]; days: number; at: number };
  /** Why there is no fr list ("fr is not installed on vps"), when there is none. */
  note?: string;
}

const own = (t: TerminalRecord) => !t.address.includes("/");

/** Every machine slot of the connected and last-known sessions, in the order the phone lists machines. */
export function slotsOf(sessions: readonly MachineSession[]): Slot[] {
  const names = new Set(sessions.map((s) => s.config.name));
  const out: Slot[] = [];
  for (const s of sessions) {
    const up = s.state.status.kind === "connected";
    out.push({ name: s.config.name, sessionId: s.config.id, on: null, online: up, terminals: s.state.terminals.filter(own) });
    for (const r of s.state.remotes) {
      if (names.has(r.name) || out.some((o) => o.name === r.name)) continue;
      out.push({ name: r.name, sessionId: s.config.id, on: r.name, online: up && r.connected, terminals: s.state.terminals.filter((t) => t.address.startsWith(`${r.name}/`)) });
    }
  }
  return out;
}

/** The core's idle word made seen-aware like the Inbox: "done" while its last turn is not yet looked at (`herdr.seen`). */
const chatStatus = (t: TerminalRecord, word: string | null): string | null => (word === "idle" || word === "done" ? groupOf(t) : word);

/** A running agent terminal as the model reads it. Subagents (`parent`) are activity rows, never conversations. */
export function chatTerminal(t: TerminalRecord) {
  const raw = statusWord(t.status);
  const word = chatStatus(t, raw);
  const program = programOf(t);
  return {
    address: t.address, status: word, title: t.title ?? "", labels: t.labels ?? {},
    ...(t.session ? { session: t.session } : {}), folder: cwdOf(t), agent: program || "agent",
    ...(t.session || raw ? { program: { agent: true, key: program || "agent" } } : {}),
  };
}

/** The model's input for one slot from what the phone holds. */
export function machineInput(slot: Slot, cache: SlotCache | undefined): MachineInput {
  const repos = cache?.recent?.repos ?? {};
  return {
    name: slot.name,
    online: slot.online,
    terminals: slot.terminals.filter((t) => t.state === "live" && !t.parent && (t.session || statusWord(t.status))).map(chatTerminal),
    sessions: cache?.recent?.sessions ?? [],
    lineage: parseForks(cache?.recent?.lineage ?? ""),
    doc: cache?.doc ?? null,
    repoOf: (folder: string) => repos[folder] ?? null,
  };
}

export interface ChatsView {
  cards: ReturnType<typeof build>["cards"];
  index: ReturnType<typeof build>["index"];
  machines: ReturnType<typeof build>["machines"];
}

/** The cards for every slot: one call to the shared model. */
export function chatsView(slots: readonly Slot[], caches: ReadonlyMap<string, SlotCache>, o: { now: number; days: number; expanded: Iterable<string>; more: Record<string, number> }): ChatsView {
  return build({ machines: slots.map((s) => machineInput(s, caches.get(s.name))), now: o.now, days: o.days, expanded: o.expanded, more: o.more });
}

export type { RecentChats };
