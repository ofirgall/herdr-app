/**
 * "Open now" search (design: Search tab): every word of the query must appear in a space (name, folder,
 * branch, machine), tab, terminal (name, program, title, address) or web pane of a connected machine.
 * Pure; the old Spaces find box's `matches` lives here now.
 */
import type { AgentRow, Group } from "../core/labels";
import type { TerminalRecord } from "../core/events";
import type { Layout, SpaceInfo, TabInfo } from "../core/layout";
import { programOf } from "../core/labels";
import { spaceTitle } from "./space-title";
import { classifyWebUrl } from "../host/web";

/** Every word appears somewhere in the text (case ignored; `words` already lowercase). */
export function matches(words: string[], ...text: (string | undefined)[]): boolean {
  const hay = text.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

export const queryWords = (query: string): string[] => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

export interface SearchMachine {
  id: string;
  name: string;
  layout: Layout;
  terminals: readonly TerminalRecord[];
  rows: readonly AgentRow[];
  /** Branch per space id (from the host or space-meta), when known. */
  branches?: Readonly<Record<string, string>>;
}

export type OpenKind = "space" | "agent" | "terminal" | "tab" | "web";

export interface OpenResult {
  /** Unique across machines. */
  key: string;
  kind: OpenKind;
  name: string;
  subtitle: string;
  /** The status mark: the agent's group, a space's most urgent group, "plain" for none. */
  group: Group | "plain";
  machineId: string;
  machine: string;
  space?: string;
  tab?: string;
  address?: string;
  /** A web pane's page. */
  url?: string;
  /** A web pane's block id. */
  webId?: string;
}

const KIND_ORDER: OpenKind[] = ["space", "agent", "tab", "terminal", "web"];
const URGENCY: Group[] = ["needs-you", "working", "done", "idle"];

/** `/Users/me/x` or `/home/me/x` as `~/x`. */
export function tildePath(path: string): string {
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/^\/root(?=\/|$)/, "~");
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export interface OpenSearchOptions {
  /** "Hide agent text": titles are neither shown nor matched. */
  hideText?: boolean;
}

/**
 * The results for a query across machines, spaces first, then agents, tabs, terminals and web panes,
 * each in layout order. An empty query finds nothing.
 */
export function searchOpen(machines: readonly SearchMachine[], query: string, opts: OpenSearchOptions = {}): OpenResult[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const out: OpenResult[] = [];
  for (const m of machines) {
    const recs = new Map(m.terminals.map((t) => [t.address, t]));
    const rows = new Map(m.rows.map((r) => [r.address, r]));
    const title = (a: string) => (opts.hideText ? "" : recs.get(a)?.title || rows.get(a)?.title || "");
    // spaces of other machines read through this core carry their own machine name
    const machineOf = (s: SpaceInfo) => s.machine ?? m.name;
    for (const space of m.layout.spaces) {
      const machine = machineOf(space);
      const spaceName = spaceTitle(space, recs);
      const base = { machineId: m.id, machine, space: space.id };
      const addrs = space.tabs.flatMap((t) => t.terminals);
      const groups = addrs.map((a) => rows.get(a)?.group).filter((g): g is Group => !!g);
      const group: Group | "plain" = URGENCY.find((g) => groups.includes(g)) ?? "plain";
      const branch = m.branches?.[space.id] ?? "";
      if (matches(words, spaceName, space.folder, branch, machine)) {
        const bits = [branch, space.folder ? tildePath(space.folder) : "", `@${machine}`, plural(space.tabs.length, "tab")].filter(Boolean);
        out.push({ ...base, key: `${m.id}|space|${space.id}`, kind: "space", name: spaceName, subtitle: bits.join(" "), group });
      }
      for (const tab of space.tabs) {
        const tabName = tab.name || "tab";
        if (matches(words, tab.name)) {
          const tg = tab.terminals.map((a) => rows.get(a)?.group).filter((g): g is Group => !!g);
          out.push({ ...base, tab: tab.id, key: `${m.id}|tab|${space.id}|${tab.id}`, kind: "tab", name: tabName,
            subtitle: `${spaceName} · ${plural(tab.terminals.length, "terminal")}`, group: URGENCY.find((g) => tg.includes(g)) ?? "plain" });
        }
        for (const a of tab.terminals) {
          const rec = recs.get(a);
          const row = rows.get(a);
          const t = title(a);
          const program = row?.program || (rec ? programOf(rec) : "");
          const name = row ? row.program || "agent" : t || program || "terminal";
          if (!matches(words, name, program, t, a)) continue;
          const sub = [spaceName, tabName, t].filter(Boolean).join(" · ");
          out.push({ ...base, tab: tab.id, address: a, key: `${m.id}|term|${a}`, kind: row ? "agent" : "terminal", name, subtitle: sub, group: row?.group ?? "plain" });
        }
        for (const w of tab.webs ?? []) {
          const label = classifyWebUrl(w.url).label;
          if (!matches(words, w.url, label, "web")) continue;
          out.push({ ...base, tab: tab.id, key: `${m.id}|web|${space.id}|${tab.id}|${w.id}`, kind: "web", name: label, subtitle: `${spaceName} · ${tabName}`,
            group: "plain", url: w.url, webId: w.id });
        }
      }
    }
  }
  // stable: kinds in order, layout order within
  return out.map((r, i) => [r, i] as const).sort((a, b) => KIND_ORDER.indexOf(a[0].kind) - KIND_ORDER.indexOf(b[0].kind) || a[1] - b[1]).map(([r]) => r);
}

export type { TabInfo };
