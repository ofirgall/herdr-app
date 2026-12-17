import type { TerminalRecord } from "../../src/core/events";
import type { Layout, SpaceInfo } from "../../src/core/layout";
import type { SessionLike } from "../../src/model/tree-inputs";
import type { GroupNode, MachineNode, MoreNode, PendingNode, SpaceNode } from "../../src/model/tree-types";

export const agent = (address: string, state: string, extra: Partial<TerminalRecord> = {}): TerminalRecord => ({
  address, state: "live", title: "", status: { state, app: "claude-code" }, turn: 0, labels: { "herdr.seen": "0" }, ...extra,
});

export const shell = (address: string, extra: Partial<TerminalRecord> = {}): TerminalRecord => ({ address, state: "live", title: "", labels: {}, ...extra });

/** A space with one tab per terminal list (`[["t1","t2"],["t3"]]`). */
export const space = (id: string, name: string, tabs: string[][] = [], machine?: string): SpaceInfo => ({
  id, name, folder: `/work/${name}`, ...(machine ? { machine } : {}),
  tabs: tabs.map((terminals, i) => ({ id: `${id}-tab${i}`, name: "", terminals })),
});

export const layoutOf = (...spaces: SpaceInfo[]): Layout => ({ version: 1, spaces });

/** `meta` may be given as this core's document alone; the session keeps it by machine (`""`). */
export const session = ({ meta: given, ...over }: Omit<Partial<SessionLike>, "meta"> & { meta?: unknown } = {}): SessionLike => ({
  id: "m1", name: "mbp", status: { kind: "connected" }, terminals: [], layout: layoutOf(),
  ...(given === undefined ? {} : { meta: Object.prototype.hasOwnProperty.call(given, "") ? (given as Record<string, unknown>) : { "": given } }),
  ...over,
});

export const meta = (spaces: Record<string, unknown> = {}, groups: unknown[] = []) => ({ v: 1, spaces, groups });

/** Every space card in a machine's subtree, depth first. */
export function spacesIn(node: { children: any[]; rows?: any[] }): (SpaceNode | PendingNode)[] {
  const out: (SpaceNode | PendingNode)[] = [];
  const walk = (list: any[]) => {
    for (const c of list) {
      if (c.kind === "space" || c.kind === "pending") { out.push(c); walk(c.children); }
      else if (c.kind === "group") walk(c.children);
    }
  };
  walk(node.children);
  return out;
}

export const names = (list: { kind: string; name?: string }[]) => list.map((n) => (n.kind === "more" ? "more" : n.name));
export type { GroupNode, MachineNode, MoreNode };
